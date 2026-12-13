/**
 * The Antigravity implementation of the harness adapter contract (`harness-adapter.ts`): how the
 * Antigravity desktop app on this machine opens the sessions the pipeline drives — with no Python
 * and no CLI wrapper, straight through the app's own language-server door (the hub road).
 *
 * The door is found, not configured: the app drops a `hub_<port>.json` discovery file under
 * `~/.gemini/antigravity/daemon/` carrying `pid / httpPort / httpsPort / lsVersion / csrfToken`,
 * and it never cleans the old ones up — one app restart adds a file, and a dead file's pid number
 * can even be recycled by an unrelated process. Discovery therefore walks the files newest to
 * oldest and validates each candidate along the one chain that leaves no trap open: the pid must
 * be a live process, the `httpPort` must actually be listened by *that* pid, `/healthz` must
 * answer 200 with no credentials at all, and a `ListConversations` call bearing the file's
 * `csrfToken` must answer 200 — the last step is what proves the listener is this file's language
 * server and not a squatter. The first candidate that survives the whole chain is the hub; when
 * none survives, the refusal names the directory and every candidate's own reason, so an offline
 * app says what it means instead of hanging.
 *
 * Every loopback call rides this module's own HTTP seam, which is plain `node:http` with
 * `agent: false` — Node's HTTP client never consults `http_proxy` / `https_proxy` /
 * `NODE_USE_ENV_PROXY`, so a shell that routes the wider internet through a proxy cannot hijack
 * requests aimed at 127.0.0.1. Going through `fetch` here would silently inherit exactly that
 * proxy chain; that is the one environment trap this seam exists to close.
 *
 * The session a dispatch opens is bound to an Antigravity project, and the project is found by
 * mapping the workspace root over `~/.gemini/config/projects/*.json` — each project that was ever
 * opened in the app carries its folder as `projectResources.resources[].gitFolder.folderUri` (a
 * `file://` URI whose drive colon arrives percent-encoded, e.g. `file:///c%3A/Users/...`). A
 * worktree lives inside its main checkout, so the mapping matches containment, not equality: the
 * deepest project folder that holds the root wins. A root no project claims is a refusal with the
 * fix in its sentence — the folder has to be opened in the app once — because dispatching into a
 * guessed project would open work in somebody else's workspace.
 *
 * `open` posts `CreateConversation` with the prompt (and the model when the dispatch names one, in
 * the platform's own id spelling — this adapter does not translate the engine's `provider/model`
 * routes) and answers the receipt the moment the conversation id comes back: the run starts with
 * the prompt, and how the round goes is the conversation's business, never this call's answer.
 * `status` reads `GetConversation`'s `runState` off the live hub. The contract's other three verbs
 * stay not-carried here on purpose: waking needs the send-message road that must never be pointed
 * at a conversation that has not run once (it would only queue, and hang), stopping needs the
 * sidecar door the app itself must hold open, and usage sums the run transcript — each is later
 * work with its own seam, not a fabricated reading here.
 */
import { spawn } from 'node:child_process'
import { readdir as nodeReaddir, readFile as nodeReadFile, stat as nodeStat } from 'node:fs/promises'
import http from 'node:http'
import { homedir as nodeHomedir } from 'node:os'
import { resolve as nodeResolve, sep } from 'node:path'
import type { DispatchRequest, OpenedSession } from 'superworker-core'
import type {
  HarnessAdapter,
  HarnessSessionRef,
  HarnessStatusReading,
  HarnessUsageReading,
  HarnessVerbOutcome,
} from './harness-adapter.ts'

/** Where the app drops its hub discovery files, under the machine's home. */
const HUB_DIR_SEGMENTS = ['.gemini', 'antigravity', 'daemon'] as const

/** Where the app keeps one config file per project ever opened in it, under the machine's home. */
const PROJECT_DIR_SEGMENTS = ['.gemini', 'config', 'projects'] as const

/** One hub discovery file's content: the fields this adapter reads, verbatim as the app writes them. */
export interface AntigravityHub {
  /** The file the hub came from, as evidence in refusals and logs. */
  readonly path: string
  readonly pid: number
  readonly httpPort: number
  readonly httpsPort?: number
  readonly lsVersion?: string
  readonly csrfToken: string
}

/** One answer of the loopback HTTP seam: the status line's code, and the whole body as text. */
export interface LoopbackResponse {
  readonly status: number
  readonly text: string
}

/** What the loopback HTTP seam is told: the method, headers, a UTF-8 body, and its own timeout. */
export interface LoopbackRequestInit {
  readonly method?: string
  readonly headers?: Record<string, string>
  readonly body?: string
  readonly timeoutMs?: number
}

/**
 * The seams an adapter call reads the machine through. The defaults touch the real machine (home
 * directory, files, process liveness, the listening-port table, loopback HTTP); a caller — the
 * unit suite, a future embedding — hands its own stand-ins instead, so no test ever reads this
 * machine's home or speaks through a real proxy chain.
 */
export interface AntigravityDeps {
  readonly homedir: () => string
  readonly readdir: (dir: string) => Promise<string[]>
  readonly readText: (path: string) => Promise<string>
  readonly mtimeMs: (path: string) => Promise<number>
  /** Whether the pid names a live process (`EPERM` counts as live: alive, just not ours to signal). */
  readonly pidIsAlive: (pid: number) => boolean
  /** One snapshot of this machine's listening TCP ports, mapped to the pids that hold them. */
  readonly listeningPorts: () => Promise<Map<number, readonly number[]>>
  readonly request: (url: string, init?: LoopbackRequestInit) => Promise<LoopbackResponse>
}

export interface AntigravityDepsOptions {
  /** Per-call timeout of the default loopback HTTP seam; the module's own default is 2s. */
  readonly timeoutMs?: number
}

/** The loopback calls are local answers, not downloads: two seconds is already generous. */
const DEFAULT_REQUEST_TIMEOUT_MS = 2000

/** Hub files are never cleaned up by the app; validating is cheap but the walk stays bounded. */
const HUB_CANDIDATE_CAP = 64

/** How many of a discovery walk's per-candidate refusals ride in the refusal detail. */
const DETAIL_REASON_CAP = 8

/** How many characters of an LS answer body ride in a refusal detail. */
const DETAIL_BODY_CAP = 300

/**
 * The default loopback HTTP seam: plain `node:http`, `agent: false`, one request one socket. This
 * is the line the proxy environment cannot cross — Node's HTTP client reads no proxy variable, so
 * a shell with `NODE_USE_ENV_PROXY=1` and an `https_proxy` pointing somewhere else still reaches
 * the loopback listener directly. `fetch` would not: its global dispatcher honors those variables.
 */
export function loopbackRequest(url: string, init: LoopbackRequestInit = {}): Promise<LoopbackResponse> {
  const timeoutMs = init.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const payload = init.body === undefined ? undefined : Buffer.from(init.body, 'utf8')
  return new Promise<LoopbackResponse>((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: init.method ?? 'GET',
        agent: false,
        timeout: timeoutMs,
        headers: {
          ...(payload === undefined ? {} : { 'content-length': String(payload.length) }),
          ...init.headers,
        },
      },
      (response) => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          text += chunk
        })
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text }))
        response.on('error', reject)
      },
    )
    request.on('timeout', () => {
      request.destroy(new Error(`loopback request timed out after ${timeoutMs}ms: ${url}`))
    })
    request.on('error', reject)
    if (payload !== undefined) request.write(payload)
    request.end()
  })
}

/** One child answer of the listening-port readers: stdout as text, or nothing when the reader failed. */
function childStdout(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let settled = false
    const finish = (text: string) => {
      if (settled) return
      settled = true
      resolve(text)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(stdout)
    }, DEFAULT_REQUEST_TIMEOUT_MS)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      stdout += text
    })
    child.on('error', () => {
      clearTimeout(timer)
      finish('')
    })
    child.on('close', () => {
      clearTimeout(timer)
      finish(stdout)
    })
  })
}

/** One port with every pid the snapshot saw holding it in LISTENING state. */
function noteListener(ports: Map<number, number[]>, port: number, pid: number): void {
  if (!Number.isFinite(port) || !Number.isFinite(pid)) return
  const held = ports.get(port)
  if (held === undefined) ports.set(port, [pid])
  else if (!held.includes(pid)) held.push(pid)
}

/** Windows' `netstat -ano`: one line per socket, the LISTENING ones carry the owning pid in column five. */
async function listeningPortsByNetstat(): Promise<Map<number, number[]>> {
  const ports = new Map<number, number[]>()
  for (const line of (await childStdout('netstat', ['-ano'])).split(/\r?\n/)) {
    const cells = line.trim().split(/\s+/)
    if (cells.length < 5 || cells[3] !== 'LISTENING') continue
    const local = cells[1]
    if (local === undefined) continue
    noteListener(ports, Number(local.slice(local.lastIndexOf(':') + 1)), Number(cells[4]))
  }
  return ports
}

/** Everything else speaks lsof: `-Fpn` prints one `p<pid>` line per process and one `n<address>` per socket. */
async function listeningPortsByLsof(): Promise<Map<number, number[]>> {
  const ports = new Map<number, number[]>()
  let holder: number | undefined
  for (const line of (await childStdout('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])).split('\n')) {
    if (line.startsWith('p')) {
      const pid = Number(line.slice(1))
      holder = Number.isFinite(pid) ? pid : undefined
    } else if (line.startsWith('n') && holder !== undefined) {
      const address = line.slice(1)
      noteListener(ports, Number(address.slice(address.lastIndexOf(':') + 1)), holder)
    }
  }
  return ports
}

/**
 * The default seams: the real home, the real files, the real process table — and the real loopback
 * seam, so the no-proxy invariant above holds for every call made through the defaults.
 */
export function defaultAntigravityDeps(options: AntigravityDepsOptions = {}): AntigravityDeps {
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  return {
    homedir: () => nodeHomedir(),
    readdir: (dir) => nodeReaddir(dir),
    readText: (path) => nodeReadFile(path, 'utf8'),
    mtimeMs: async (path) => (await nodeStat(path)).mtimeMs,
    pidIsAlive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM'
      }
    },
    listeningPorts: () => (process.platform === 'win32' ? listeningPortsByNetstat() : listeningPortsByLsof()),
    request: (url, init) => loopbackRequest(url, { ...init, timeoutMs: init?.timeoutMs ?? timeoutMs }),
  }
}

/** One hub candidate's refusal: the file and its own reason, in the order the walk met them. */
interface HubCandidateRefusal {
  readonly file: string
  readonly reason: string
}

/** One walked candidate, before validation: its file, its mtime, its parsed content when it parses. */
interface HubCandidate {
  readonly path: string
  readonly file: string
  readonly mtimeMs: number
}

export type HubDiscovery =
  | { readonly ok: true; readonly hub: AntigravityHub }
  | { readonly ok: false; readonly code: 'no-alive-hub'; readonly detail: string }

/**
 * Find the one alive hub: walk `~/.gemini/antigravity/daemon/hub_*.json` newest to oldest and hand
 * back the first file that survives the whole validation chain — live pid, the port held by that
 * pid, an unauthenticated `/healthz` 200, an authenticated `ListConversations` 200. The refusal
 * names the directory and every candidate's own reason, so "the app is not running" is said in
 * those words instead of as a bare timeout.
 */
export async function discoverHub(deps: AntigravityDeps): Promise<HubDiscovery> {
  const dir = joinUnder(deps.homedir(), [...HUB_DIR_SEGMENTS])
  let names: string[]
  try {
    names = await deps.readdir(dir)
  } catch (error) {
    return {
      ok: false,
      code: 'no-alive-hub',
      detail: `the Antigravity hub directory does not exist under ${dir} (${messageOf(error)}) — start the Antigravity desktop app first`,
    }
  }
  const candidates: HubCandidate[] = []
  for (const name of names) {
    if (!/^hub_\d+\.json$/.test(name)) continue
    const path = joinUnder(dir, [name])
    let mtimeMs: number
    try {
      mtimeMs = await deps.mtimeMs(path)
    } catch {
      continue
    }
    candidates.push({ path, file: name, mtimeMs })
  }
  candidates.sort((first, second) => second.mtimeMs - first.mtimeMs)
  const held = candidates.slice(0, HUB_CANDIDATE_CAP)
  const dropped = candidates.length - held.length
  const refusals: HubCandidateRefusal[] = []
  const refuse = (file: string, reason: string) => {
    if (refusals.length < DETAIL_REASON_CAP) refusals.push({ file, reason })
  }

  /* One listening-port snapshot serves the whole walk: every candidate asks it whether its own
   * httpPort is really held by its own pid — the check that closes the recycled-pid trap. */
  let ports: Map<number, readonly number[]> | undefined
  if (held.length > 0) ports = await deps.listeningPorts()

  for (const candidate of held) {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(await deps.readText(candidate.path)) as Record<string, unknown>
    } catch {
      refuse(candidate.file, 'unreadable')
      continue
    }
    const pid = asNumber(parsed['pid'])
    const httpPort = asNumber(parsed['httpPort'])
    const csrfToken = asText(parsed['csrfToken'])
    if (pid === undefined || httpPort === undefined || csrfToken === undefined || csrfToken.length === 0) {
      refuse(candidate.file, 'malformed')
      continue
    }
    if (!deps.pidIsAlive(pid)) {
      refuse(candidate.file, 'pid-dead')
      continue
    }
    const holders = ports?.get(httpPort)
    if (holders === undefined || !holders.includes(pid)) {
      refuse(candidate.file, 'port-not-listened-by-pid')
      continue
    }
    const health = await deps.request(`http://127.0.0.1:${httpPort}/healthz`, { timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS })
    if (health.status !== 200) {
      refuse(candidate.file, `healthz-${health.status}`)
      continue
    }
    const listed = await conversationCall(deps, { httpPort, csrfToken }, 'ListConversations', {})
    if (listed.status !== 200) {
      refuse(candidate.file, `list-${listed.status}`)
      continue
    }
    const httpsPort = asNumber(parsed['httpsPort'])
    const lsVersion = asText(parsed['lsVersion'])
    return {
      ok: true,
      hub: {
        path: candidate.path,
        pid,
        httpPort,
        ...(httpsPort === undefined ? {} : { httpsPort }),
        ...(lsVersion === undefined ? {} : { lsVersion }),
        csrfToken,
      },
    }
  }
  const reasons = refusals.map((refusal) => `${refusal.file} ${refusal.reason}`).join('; ')
  return {
    ok: false,
    code: 'no-alive-hub',
    detail:
      `no alive Antigravity hub under ${dir}: ${candidates.length} hub file(s) on disk` +
      (dropped > 0 ? `, ${dropped} past the ${HUB_CANDIDATE_CAP}-candidate cap` : '') +
      (reasons.length > 0 ? ` — ${reasons}` : ' — none found') +
      '; start the Antigravity desktop app first',
  }
}

/** One project config's mapping candidate: the project id, its name when the config says one, and its folder. */
interface ProjectFolder {
  readonly projectId: string
  readonly folder: string
}

export type ProjectMapping =
  | { readonly ok: true; readonly projectId: string }
  | { readonly ok: false; readonly code: 'project-not-mapped'; readonly detail: string }

/**
 * Map the workspace root to an Antigravity project id by containment: a project config counts only
 * through `gitFolder.folderUri`, and the deepest folder holding the root wins — the worktree a
 * dispatch opens sits inside its main checkout, so the checkout's own project is the answer. A
 * folder the app has never had open has no config, no id, and no guess to fall back on: the
 * refusal says so and names the one fix.
 */
export async function projectIdForRoot(deps: AntigravityDeps, workspaceRoot: string): Promise<ProjectMapping> {
  const dir = joinUnder(deps.homedir(), [...PROJECT_DIR_SEGMENTS])
  const rootKey = folderKey(workspaceRoot)
  const claimed: ProjectFolder[] = []
  let configs = 0
  let gitFolders = 0
  let names: string[]
  try {
    names = await deps.readdir(dir)
  } catch (error) {
    return {
      ok: false,
      code: 'project-not-mapped',
      detail: `no Antigravity project maps ${workspaceRoot}: the project config directory ${dir} does not exist (${messageOf(error)}) — open the folder in the Antigravity app once, then dispatch again`,
    }
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(await deps.readText(joinUnder(dir, [name]))) as Record<string, unknown>
    } catch {
      continue
    }
    configs += 1
    const id = asText(parsed['id']) ?? name.slice(0, -'.json'.length)
    const resources = parsed['projectResources'] as { resources?: unknown } | undefined
    if (!Array.isArray(resources?.resources)) continue
    for (const resource of resources.resources) {
      const gitFolder = resource as { gitFolder?: { folderUri?: unknown } } | null | undefined
      const folderUri = asText(gitFolder?.gitFolder?.folderUri)
      if (folderUri === undefined) continue
      gitFolders += 1
      const folder = folderKey(folderUri)
      if (folder.length > 0 && folderHolds(folder, rootKey)) claimed.push({ projectId: id, folder })
    }
  }
  /* Deepest folder wins: sorting by key length puts the most specific claim first, and equal keys
   * stay deterministic through the project id. */
  claimed.sort((first, second) => second.folder.length - first.folder.length || first.projectId.localeCompare(second.projectId))
  const winner = claimed[0]
  if (winner !== undefined) return { ok: true, projectId: winner.projectId }
  return {
    ok: false,
    code: 'project-not-mapped',
    detail:
      `no Antigravity project maps ${workspaceRoot}: ${configs} project config(s) under ${dir}, ${gitFolders} carrying a gitFolder.folderUri, none containing it` +
      ' — open the folder in the Antigravity app once, then dispatch again',
  }
}

/** The raw runState answer of one conversation, with the phase the vocabulary maps to. */
export type ConversationRunState =
  | { readonly ok: true; readonly runState: string; readonly phase: 'idle' | 'running' | 'cancelling' | 'other' }
  | { readonly ok: false; readonly state: 'gone' | 'unreachable'; readonly detail: string }

/**
 * Read one conversation's runState off the live hub: the raw string as the LS spells it
 * (`RUN_STATE_IDLE` / `RUN_STATE_RUNNING` / `RUN_STATE_CANCELLING` on today's builds) plus the
 * phase that spelling maps to. A 404 is the one answer that may read as gone — the LS said the
 * conversation is not there; every other failure is unreachable, never gone.
 */
export async function conversationRunState(
  deps: AntigravityDeps,
  hub: Pick<AntigravityHub, 'httpPort' | 'csrfToken'>,
  conversationId: string,
): Promise<ConversationRunState> {
  let answer: LoopbackResponse
  try {
    answer = await conversationCall(deps, hub, 'GetConversation', { conversationId })
  } catch (error) {
    return { ok: false, state: 'unreachable', detail: messageOf(error) }
  }
  if (answer.status === 404) return { ok: false, state: 'gone', detail: bound(answer.text) }
  if (answer.status !== 200) return { ok: false, state: 'unreachable', detail: `GetConversation answered ${answer.status}: ${bound(answer.text)}` }
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(answer.text) as Record<string, unknown>
  } catch {
    return { ok: false, state: 'unreachable', detail: `GetConversation answered unparseable body: ${bound(answer.text)}` }
  }
  const state = parsed['state'] as { runState?: unknown } | undefined
  const runState = asText(state?.runState) ?? asText(parsed['runState'])
  if (runState === undefined) return { ok: false, state: 'unreachable', detail: `GetConversation named no runState: ${bound(answer.text)}` }
  return { ok: true, runState, phase: phaseOfRunState(runState) }
}

/** Map the LS's raw runState spelling to the phase it names; an unknown spelling stays honest as `other`. */
export function phaseOfRunState(runState: string): 'idle' | 'running' | 'cancelling' | 'other' {
  /* The LS spells the vocabulary `RUN_STATE_<PHASE>` — the prefix itself contains `RUN`, so the
   * phase is matched after it is stripped (a bare `<PHASE>` spelling matches the same way). */
  const phase = runState.toUpperCase().replace(/^RUN_STATE_/, '')
  if (phase.startsWith('CANCELL')) return 'cancelling'
  if (phase.startsWith('RUN')) return 'running'
  if (phase.startsWith('IDLE')) return 'idle'
  return 'other'
}

/** One ConversationService call through the hub's httpPort, with the CSRF header the LS demands. */
async function conversationCall(
  deps: AntigravityDeps,
  hub: Pick<AntigravityHub, 'httpPort' | 'csrfToken'>,
  method: 'CreateConversation' | 'GetConversation' | 'ListConversations',
  body: unknown,
): Promise<LoopbackResponse> {
  return deps.request(`http://127.0.0.1:${hub.httpPort}/product.v1.ConversationService/${method}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'connect-protocol-version': '1',
      'x-antigravity-csrf-token': hub.csrfToken,
    },
    body: JSON.stringify(body),
  })
}

/** The conversation id out of a CreateConversation answer, tolerant of the LS's envelope spelling. */
function conversationIdOf(text: string): string | undefined {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(text) as Record<string, unknown>
  } catch {
    return undefined
  }
  const conversation = parsed['conversation'] as { id?: unknown } | undefined
  return asText(conversation?.id) ?? asText(parsed['id'])
}

export interface AntigravityAdapterOptions {
  /** The workspace the dispatch works: the root whose project the session is bound to. */
  readonly workspaceRoot: string
  /** Stand-in machine seams; absent reads the real machine through {@link defaultAntigravityDeps}. */
  readonly deps?: AntigravityDeps
}

/** The one answer a verb this harness does not carry returns: the contract's own refusal, naming the verb. */
function notCarried<Reading>(verb: string): HarnessVerbOutcome<Reading> {
  return { ok: false, code: 'verb-not-carried', detail: verb }
}

/**
 * The Antigravity harness adapter for one workspace root: `open` is the hub road above, `status`
 * reads the live hub's runState, and the verbs the platform cannot answer from outside — wake,
 * stop, usage — refuse by name rather than fabricate. The engine seams hang on the same
 * {@link HarnessAdapter} the DSH adapter answers, so a line can route to either host without the
 * engine learning which one took the cell.
 */
export function antigravityAdapterOf(options: AntigravityAdapterOptions): HarnessAdapter {
  const deps = options.deps ?? defaultAntigravityDeps()
  const workspaceRoot = options.workspaceRoot
  return {
    async open(request: DispatchRequest): Promise<OpenedSession> {
      /* A drill is answered before anything is probed: no hub walk, no create, no note. */
      if (request.dryRun === true) return { host: 'drill' }
      const cycle = request.cycle ?? ''
      const node = request.node ?? ''
      if (cycle.length === 0 || node.length === 0) {
        throw new Error('the dispatch request named no cell (cycle and node are both required here)')
      }
      if (request.prompt.trim().length === 0) throw new Error(`prompt-missing: ${cycle}/${node}`)
      const hub = await discoverHub(deps)
      if (!hub.ok) throw new Error(`${hub.code}: ${hub.detail}`)
      const project = await projectIdForRoot(deps, workspaceRoot)
      if (!project.ok) throw new Error(`${project.code}: ${project.detail}`)
      const payload: Record<string, unknown> = {
        title: `superworker ${cycle}/${node}`,
        tags: ['superworker', cycle, node],
        projectId: project.projectId,
        prompt: [{ text: request.prompt }],
      }
      /* The model rides verbatim in the platform's own id spelling; an id the LS does not know is
       * its own refusal to pass through, not something this adapter guesses around. */
      if (request.model !== undefined) payload['model'] = request.model
      let answer: LoopbackResponse
      try {
        answer = await conversationCall(deps, hub.hub, 'CreateConversation', payload)
      } catch (error) {
        throw new Error(`open-failed: CreateConversation could not reach the hub at 127.0.0.1:${hub.hub.httpPort} — ${messageOf(error)}`)
      }
      if (answer.status !== 200) {
        throw new Error(`open-failed: CreateConversation answered ${answer.status}: ${bound(answer.text)}`)
      }
      const conversationId = conversationIdOf(answer.text)
      if (conversationId === undefined) {
        throw new Error(`open-failed: CreateConversation named no conversation id: ${bound(answer.text)}`)
      }
      return { sessionId: conversationId, host: 'antigravity' }
    },

    async status(ref: HarnessSessionRef): Promise<HarnessVerbOutcome<HarnessStatusReading>> {
      const hub = await discoverHub(deps)
      /* The hub dying between open and status is not the session dying: it is this call having no
       * road to ask on, which is a refusal — never a fabricated "gone". */
      if (!hub.ok) return { ok: false, code: 'verb-refused', detail: hub.detail }
      const state = await conversationRunState(deps, hub.hub, ref.sessionId)
      if (state.ok) return { ok: true, reading: { session: ref.sessionId, state: 'alive' } }
      if (state.state === 'gone') return { ok: true, reading: { session: ref.sessionId, state: 'gone' } }
      return { ok: false, code: 'verb-refused', detail: state.detail }
    },

    /* Waking would send a follow-up message, which must never be pointed at a conversation that has
     * not run its first round yet (it only queues there, and hangs); stopping would need the cancel
     * road the app's sidecar holds; usage sums the run transcript. Each is its own later seam. */
    wake: async (_ref: HarnessSessionRef, _message: string) => notCarried<undefined>('wake'),
    stop: async (_ref: HarnessSessionRef) => notCarried<undefined>('stop'),
    usage: async () => notCarried<HarnessUsageReading>('usage'),
  }
}

/** Join segments under a base the way the platform spells paths. */
function joinUnder(base: string, segments: readonly string[]): string {
  let path = base
  for (const segment of segments) path = `${path}${sep}${segment}`
  return path
}

/** One folder's comparison key: file URIs decoded, drive-colon spellings flattened, separators native, case folded where the platform folds case. */
function folderKey(value: string): string {
  let text = value.trim()
  if (text.toLowerCase().startsWith('file://')) text = text.slice('file://'.length)
  try {
    text = decodeURIComponent(text)
  } catch {
    /* A malformed percent escape stays as written: still a usable plain path below. */
  }
  /* `file:///c%3A/...` decodes to `/c:/...` — the slash before a drive letter is URI furniture, not path. */
  const driveForm = /^\/([A-Za-z]:\/)/.exec(text)
  if (driveForm !== null) text = text.slice(1)
  const resolved = nodeResolve(text)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Whether `folder` is the root itself or an ancestor of it. */
function folderHolds(folder: string, root: string): boolean {
  return root === folder || root.startsWith(folder + sep)
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One line, bounded: an LS answer body rides in a refusal as evidence, never in full. */
function bound(text: string, cap = DETAIL_BODY_CAP): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length <= cap ? oneLine : `${oneLine.slice(0, cap)}…`
}
