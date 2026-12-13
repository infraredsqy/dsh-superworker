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
   * Since the Phase 3 sidecar this road is the fallback, not the preference. The Antigravity
   * plugin's own sidecar writes a stable machine-local `sidecar-discovery.json` — pid, loopback
   * port, bearer token, protocol version — when its control plane starts listening, and removes
   * it at exit. Discovery reads that one file and validates it along the same no-trap chain: the
   * pid must be a live process, and a `GET /health` bearing the file's token must answer the
   * envelope's `ok` with *this file's* pid — the token proves the listener is the sidecar the
   * file names, and the pid closes the recycled-pid trap. A file that is absent, unreadable,
   * malformed, pid-dead, or probe-failed is a skip whose detail names the reason, and the hub road
   * above proceeds unchanged — a deployment without the sidecar reads exactly as before. When a
   * sidecar survives the chain it takes the roads: `open` registers the workspace and creates the
   * session through the control plane, `wake` and `status` and `stop` ride the session endpoints
   * (the controlled cancel the hub never had), and the brain-transcript `usage` needs no road at
   * all. The one skip that is not a skip is the bearer token: a file without a usable token, or a
   * 401 from the control plane, is answered as an auth error — never by silently re-opening the
   * work on the undocumented hub channel.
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
 * `status` reads `GetConversation`'s `runState` off the live hub. `wake` is the platform's one
 * plain send-message road — the app's own `agentapi` CLI, addressed with the hub's port and token —
   * and it guards the two conversations a message must never be dropped on: one that has not run its
   * first round (no brain transcript yet — the message would only queue there and hang forever) and
 * one that is not idle; the delivered text is marked as a pipeline rework so the system-injected
 * `[Message]` states where it came from. `usage` reads the conversation's `transcript_full.jsonl`
 * straight off the brain directory — no model call, the transcript's own token counts are the
   * reading — and refuses rather than fabricates when the file is missing or broken. `stop` rides
   * the sidecar's `/sessions/stop` when that road is taken, and stays not-carried on the hub road —
   * an outside process holding no cancel of its own.
 *
 * The brain directory is where the app keeps one log tree per conversation ever run on this
 * machine — `brain/<id>/.system_generated/logs/transcript_full.jsonl` under the same
 * `~/.gemini/antigravity/` root the hub files sit in. Both `wake`'s ran-once guard and `usage`'s
 * sums read it through the same file seams discovery reads the hub files with; a root that does
 * not exist is the honest refusal, never a guessed path.
 *
 * When no hub is alive and the settings name a launch command, `open` and `wake` pull the app up
 * through it (hidden child, no console window) and poll discovery on an interval inside a bounded
 * timeout; the poll *is* the `/healthz` road, every round re-walking the same validation chain.
 * With no command configured the offline refusal above stays the whole answer.
 *
 * Every dispatch this adapter lets through first walks one permission preflight (the B4 guard):
 * before a conversation is created — and before a rework message is dropped into one — the adapter
 * reads the `commandExecutionPolicy` in force through the app's own `agentapi
 * get-conversation-metadata` road. A new session inherits the person's preset, and no conversation
 * exists yet to ask, so `open` reads the policy off a conversation the hub's list already names —
 * the validation walk's own `ListConversations` answer, no second call; `wake` asks the target
 * conversation's own metadata, which is the exact fact. A policy the module knows as unattended
 * (`TURBO`) passes in silence; a policy word that is clearly an approval-requiring value is said
 * out loud in a structured `warn` line, and the dispatch then follows the configured handling:
 * the factory `warn` dispatches anyway, `refuse` refuses it by name before any session or message
 * exists. Every reading without an effective value to judge — CLI missing, LS unreachable, the
 * key absent, or the empty word the machine records as "no explicit policy" — warns and degrades
 * to allow in both handlings: the refusal is for policies, not for machines that said nothing,
 * and the one thing the preflight never does is block the host on its own account.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readdir as nodeReaddir, readFile as nodeReadFile, stat as nodeStat } from 'node:fs/promises'
import http from 'node:http'
import { homedir as nodeHomedir } from 'node:os'
import { resolve as nodeResolve, sep } from 'node:path'
import type { DispatchRequest, OpenedSession } from 'superworker-core'
import type { AntigravityApprovalHandling } from './settings-fields.ts'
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

/** Where the app keeps one log tree per conversation ever run, under the machine's home. */
const BRAIN_DIR_SEGMENTS = ['.gemini', 'antigravity', 'brain'] as const

/** Where the app installs its `agentapi` CLI, under the machine's home. */
const CLI_DIR_SEGMENTS = ['.gemini', 'antigravity', 'bin'] as const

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

/** What one hidden child run answers: its exit code (`null` when it was killed or never spawned), and both channels as text. */
export interface ChildRunAnswer {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

/** What one hidden child run is told: extra environment entries layered over the process's own. */
export interface ChildRunOptions {
  readonly env?: Record<string, string>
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
  /**
   * Run one command as a hidden child and wait for it to finish — the road the wake's `agentapi`
   * send rides. A child that cannot start at all throws; one that runs and exits non-zero answers
   * its code, and the verb turns that into a refusal with the channels as evidence.
   */
  readonly runHidden: (command: string, args: readonly string[], options?: ChildRunOptions) => Promise<ChildRunAnswer>
  /**
   * Launch one command detached and answer as soon as the process exists — the road the configured
   * app pull-up rides. Hidden the same way: no console window pops on any platform.
   */
  readonly launchDetached: (command: string) => Promise<void>
  /** The launch poll's wait between rounds; the real seam sleeps, a stand-in answers at once. */
  readonly delay: (ms: number) => Promise<void>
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
 * How long a configured launch may take to open a hub: the app is a GUI program whose language
 * server is ready when it is ready, so the bound is generous — sixty seconds, polled every two
 * (thirty attempts). The spec named no number, so this is the module's own default; it is a
 * constant here on purpose, not a second settings knob beside the launch command itself.
 */
const LAUNCH_READY_TIMEOUT_MS = 60_000

/** The interval between a launch's discovery polls; each poll re-walks the whole validation chain. */
const LAUNCH_POLL_INTERVAL_MS = 2_000

/** The attempt count the two numbers above fold into — the loop's bound, so a stubbed delay in a
 * test answers the same attempt count a real two-second cadence would spend. */
const LAUNCH_POLL_ATTEMPTS = Math.ceil(LAUNCH_READY_TIMEOUT_MS / LAUNCH_POLL_INTERVAL_MS)

/** One send-message's cap on the CLI child: the call is a loopback answer, but the CLI is a real
 * process startup (a `.bat` launcher into Node) — an order above the loopback seam's two seconds. */
const SEND_TIMEOUT_MS = 10_000

/** The marker every wake delivers ahead of its instruction, so a message the app injects as a
 * system `[Message]` still says who sent it — the pipeline's rework road, not the person typing. */
const REWORK_MARKER =
  '[superworker rework] This message arrives from the superworker dispatch relay as a rework ' +
  'instruction for this conversation — it was not typed in the app.'

/** The one CLI command the preflight reads a conversation's effective configuration through — the
 * road the cross-harness probes measured answering the session-effective keys, the policy among
 * them, to an outside process carrying the hub's address and token. */
const METADATA_COMMAND = 'get-conversation-metadata'

/** The key the preflight searches the metadata answer for, at any depth. */
const POLICY_KEY = 'commandExecutionPolicy'

/** The live LS terminal auto-execution key (authoritative in Antigravity `staticConfig`). */
const AUTO_EXECUTION_POLICY_KEY = 'autoExecutionPolicy'

/** How deep the policy search descends into the metadata answer before it gives up looking. */
const POLICY_SEARCH_DEPTH_CAP = 12

/**
 * The policies this module knows as unattended — a session on one runs its commands without ever
 * asking a person, so an unattended pipeline on it cannot stall on an approval. The words are the
 * measured vocabulary, not a guess; a spelling that is not listed here is treated as needing
 * approval (said out loud, never silently), so an unknown future word fails loud rather than
 * letting a node hang. This list is the one place to extend.
 */
export const UNATTENDED_COMMAND_POLICIES: readonly string[] = [
  'TURBO',
  'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER',
  'JETSKI_MODE_TURBO',
]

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
    runHidden: (command, args, childOptions) => runHiddenChild(command, args, childOptions),
    launchDetached: (command) => launchDetachedProcess(command),
    delay: (ms) => delayMs(ms),
  }
}

/**
 * The default hidden-child seam: `windowsHide: true` on every platform, the caller's environment
 * layered over the process's own, both channels collected, and one timeout that kills the child
 * and answers what it had said — a hung send is a refusal, not a wedged dispatch.
 *
 * On Windows the app's CLI is a `.bat` wrapper, and Node refuses to spawn a batch file directly
 * (EINVAL), while `shell: true` would push the arguments through `cmd.exe`'s expansion — a rework
 * message naming `%PATH%` would arrive expanded and a multiline instruction would not survive the
 * line. The wrapper the app ships is one quoted executable line carrying fixed words and `%*`, so
 * the seam reads the wrapper once and spawns the executable it names directly, fixed words in
 * front: argv escaping stays Node's own. A wrapper of any other shape falls back to the
 * `cmd.exe /d /s /c` road, quoted — slow and expansion-prone, but a road.
 */
function runHiddenChild(command: string, args: readonly string[], options?: ChildRunOptions): Promise<ChildRunAnswer> {
  return new Promise<ChildRunAnswer>((resolve, reject) => {
    const { file, argv } = childRoadOf(command, args)
    const child = spawn(file, argv, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...options?.env },
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (answer: ChildRunAnswer) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(answer)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ code: null, stdout, stderr: `${stderr}${args[0] ?? command} timed out after ${SEND_TIMEOUT_MS}ms`.trim() })
    }, SEND_TIMEOUT_MS)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      stdout += text
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (text: string) => {
      stderr += text
    })
    child.on('error', (error: Error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      finish({ code, stdout, stderr })
    })
  })
}

/**
 * One CLI invocation's real road: the command itself, except a Windows batch wrapper, which is
 * resolved once to the executable its text names ({@link batchTargetOfText}), falling back to the
 * quoted `cmd.exe` road when the wrapper says something else.
 */
function childRoadOf(command: string, args: readonly string[]): { readonly file: string; readonly argv: readonly string[] } {
  if (process.platform !== 'win32' || !/\.(bat|cmd)$/i.test(command)) return { file: command, argv: [...args] }
  let target: ReturnType<typeof batchTargetOfText>
  try {
    target = batchTargetOfText(readFileSync(command, 'utf8'))
  } catch {
    target = undefined
  }
  if (target !== undefined) return { file: target.file, argv: [...target.fixedArgs, ...args] }
  return {
    file: process.env.comspec ?? 'cmd.exe',
    argv: ['/d', '/s', '/c', [command, ...args].map((arg) => `"${arg.replaceAll('"', '""')}"`).join(' ')],
  }
}

/**
 * One batch wrapper's target, read off its own text: the first live line's quoted executable, with
 * the fixed words it carries in front of `%*` — `undefined` when the text is not that shape (no
 * quoted executable to spawn directly).
 */
export function batchTargetOfText(text: string): { readonly file: string; readonly fixedArgs: readonly string[] } | undefined {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('@') || line.toLowerCase().startsWith('rem ')) continue
    const quoted = /^"([^"]+)"/.exec(line)
    if (quoted === null) continue
    const exe = quoted[1]
    if (exe === undefined) continue
    const fixed = line.slice(quoted[0].length).trim().replace(/%\*$/, '').trim()
    return { file: exe, fixedArgs: fixed.length > 0 ? fixed.split(/\s+/) : [] }
  }
  return undefined
}

/**
 * The default detached-launch seam: through the shell (the command is the person's own line, args
 * and quoting included), hidden, detached and unref'd — the app outlives this call, and the answer
 * is the moment the process exists, not the moment the app is ready (that is the poll's answer).
 */
function launchDetachedProcess(command: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    try {
      const child = spawn(command, { shell: true, windowsHide: true, detached: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/** The default wait: a real sleep that never holds the host's exit open past its own tick. */
function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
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
  | { readonly ok: true; readonly hub: AntigravityHub; readonly conversationIds: readonly string[] }
  | { readonly ok: false; readonly code: 'no-alive-hub'; readonly detail: string }

/**
 * Find the one alive hub: walk `~/.gemini/antigravity/daemon/hub_*.json` newest to oldest and hand
 * back the first file that survives the whole validation chain — live pid, the port held by that
 * pid, an unauthenticated `/healthz` 200, an authenticated `ListConversations` 200. The refusal
 * names the directory and every candidate's own reason, so "the app is not running" is said in
 * those words instead of as a bare timeout. The surviving answer also carries the conversation ids
 * the validation list named — the same call the chain already made, parsed once more for the
 * preflight — so `open` can read the standing preset without a second request.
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
      conversationIds: conversationIdsOfList(listed.text),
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

/**
 * Find the hub, and when none is alive and the settings name a launch command, pull the app up and
 * poll for it: the launch is one detached hidden child, and every poll re-walks discovery's whole
 * validation chain (live pid, port held by that pid, `/healthz` without credentials, authenticated
 * `ListConversations`) — so "ready" is never an assumption, it is a hub that survived the same
 * chain a cold one must. The bound is {@link LAUNCH_READY_TIMEOUT_MS}; past it the refusal carries
 * the launch story and the walk's last own reason. A failed launch, or no command configured,
 * answers the plain offline refusal — the one thing this never does is pretend the app came up.
 */
async function ensureHub(deps: AntigravityDeps, launchCommand: string | undefined): Promise<HubDiscovery> {
  const first = await discoverHub(deps)
  const command = launchCommand?.trim()
  if (first.ok || command === undefined || command.length === 0) return first
  try {
    await deps.launchDetached(command)
  } catch (error) {
    return {
      ok: false,
      code: 'no-alive-hub',
      detail: `the configured launch command failed before any hub appeared (${messageOf(error)}); ${first.detail}`,
    }
  }
  let last: HubDiscovery = first
  for (let attempt = 0; attempt < LAUNCH_POLL_ATTEMPTS; attempt += 1) {
    await deps.delay(LAUNCH_POLL_INTERVAL_MS)
    last = await discoverHub(deps)
    if (last.ok) return last
  }
  return {
    ok: false,
    code: 'no-alive-hub',
    detail:
      `the launched Antigravity app opened no hub within ${Math.round(LAUNCH_READY_TIMEOUT_MS / 1000)}s ` +
      `of ${LAUNCH_POLL_ATTEMPTS} polls; ${last.detail}`,
  }
}

/* ── The sidecar control plane: the stable discovery file and the roads it opens. ── */

/** Where the installed Antigravity plugin's sidecar keeps its data directory, under the machine's home. */
const SIDECAR_DATA_SEGMENTS = ['.gemini', 'config', 'plugins', 'antigravity-superworker', 'data'] as const

/** The discovery file's name, as the sidecar writes it atomically at startup and removes at exit. */
const SIDECAR_DISCOVERY_FILE = 'sidecar-discovery.json'

/** The seconds-shape moment the contract pins `startedAt` to. */
const SIDECAR_STARTED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

/** The bearer token's floor, as the contract pins it (a fresh sidecar writes far more). */
const SIDECAR_TOKEN_MIN_LENGTH = 16

/** One sidecar discovery file's content: the fields this adapter reads, verbatim as the contract pins them. */
export interface AntigravitySidecar {
  /** The file the sidecar came from, as evidence in refusals and logs. */
  readonly path: string
  readonly protocolVersion: string
  readonly pid: number
  readonly port: number
  readonly token: string
  readonly startedAt: string
}

export type SidecarDiscovery =
  | { readonly ok: true; readonly sidecar: AntigravitySidecar }
  | {
      readonly ok: false
      /**
       * `no-sidecar`: the file is absent, unreadable, malformed, pid-dead, or failed the health
       * probe — a skip, and the hub road proceeds. `sidecar-unauthorized`: the bearer token is
       * missing from the file or refused by the process — an auth refusal, answered as an error,
       * never by a silent fall-back to the hub road.
       */
      readonly code: 'no-sidecar' | 'sidecar-unauthorized'
      readonly detail: string
    }

/** The discovery file's path: the caller's explicit file when named, else the plugin's data directory under the home. */
function sidecarDiscoveryPath(home: string, discoveryFile?: string): string {
  return discoveryFile ?? joinUnder(home, [...SIDECAR_DATA_SEGMENTS, SIDECAR_DISCOVERY_FILE])
}

/** Whether one `/health` body is this sidecar's health envelope: `ok` true, and the file's own pid. */
function sidecarHealthOk(text: string, pid: number): boolean {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return false
  }
  if (parsed === null || typeof parsed !== 'object') return false
  const record = parsed as Record<string, unknown>
  return record['ok'] === true && record['pid'] === pid
}

/**
 * Read the sidecar's discovery file and validate it along the chain that leaves no trap open: the
 * file must parse to the contract's shape, its pid must be a live process, and a `GET /health`
 * bearing the file's token must answer 200 with the envelope's `ok` and *this file's* pid. A file
 * that is absent, unreadable, malformed, pid-dead, or probe-failed is a skip (`no-sidecar`) whose
 * detail names the file and its own reason — the hub road proceeds, and a residual file a crashed
 * sidecar left behind can never route a dispatch into a dead port. A token that is missing from
 * the file, or one the process refuses (401), is `sidecar-unauthorized`: the control plane's first
 * gate is auth, so a call that cannot authenticate is answered with the error and the fix, never
 * by quietly re-opening the session on the undocumented hub channel.
 */
export async function discoverSidecar(deps: AntigravityDeps, discoveryFile?: string): Promise<SidecarDiscovery> {
  const path = sidecarDiscoveryPath(deps.homedir(), discoveryFile)
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(await deps.readText(path)) as Record<string, unknown>
  } catch (error) {
    return {
      ok: false,
      code: 'no-sidecar',
      detail: `no readable sidecar discovery file at ${path} (${messageOf(error)}) — the hub road proceeds`,
    }
  }
  const protocolVersion = asText(parsed['protocolVersion'])
  const pid = asNumber(parsed['pid'])
  const port = asNumber(parsed['port'])
  const startedAt = asText(parsed['startedAt'])
  const sound =
    parsed['kind'] === 'superworker-sidecar' &&
    parsed['plugin'] === 'antigravity-superworker' &&
    protocolVersion !== undefined &&
    /^\d+$/.test(protocolVersion) &&
    pid !== undefined &&
    Number.isInteger(pid) &&
    pid >= 1 &&
    port !== undefined &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65_535 &&
    parsed['host'] === '127.0.0.1' &&
    startedAt !== undefined &&
    SIDECAR_STARTED_AT_PATTERN.test(startedAt)
  if (!sound) {
    return {
      ok: false,
      code: 'no-sidecar',
      detail: `the sidecar discovery file at ${path} is not the contract's shape — the hub road proceeds`,
    }
  }
  const token = parsed['token']
  if (typeof token !== 'string' || token.length < SIDECAR_TOKEN_MIN_LENGTH) {
    return {
      ok: false,
      code: 'sidecar-unauthorized',
      detail:
        `sidecar-auth: the discovery file at ${path} carries no usable bearer token (the contract demands at least ` +
        `${SIDECAR_TOKEN_MIN_LENGTH} characters) — the control plane refuses unauthenticated calls by design; fix or remove the file`,
    }
  }
  if (!deps.pidIsAlive(pid)) {
    return {
      ok: false,
      code: 'no-sidecar',
      detail: `the sidecar discovery file at ${path} names dead pid ${pid} — a stale file; the hub road proceeds`,
    }
  }
  let health: LoopbackResponse
  try {
    health = await deps.request(`http://127.0.0.1:${port}/health`, {
      headers: { authorization: `Bearer ${token}` },
      timeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    })
  } catch (error) {
    return {
      ok: false,
      code: 'no-sidecar',
      detail: `the sidecar health probe at 127.0.0.1:${port} failed (${messageOf(error)}) — the hub road proceeds`,
    }
  }
  if (health.status === 401) {
    return {
      ok: false,
      code: 'sidecar-unauthorized',
      detail:
        `sidecar-auth: the health probe at 127.0.0.1:${port} answered 401 unauthorized — the token in ${path} does not ` +
        'match the process holding the port; fix or remove the file rather than fall back silently',
    }
  }
  if (health.status !== 200 || !sidecarHealthOk(health.text, pid)) {
    return {
      ok: false,
      code: 'no-sidecar',
      detail:
        `the sidecar health probe at 127.0.0.1:${port} answered ` +
        `${health.status === 200 ? 'a body that is not this sidecar\'s health envelope' : health.status} — the hub road proceeds`,
    }
  }
  return { ok: true, sidecar: { path, protocolVersion, pid, port, token, startedAt } }
}

/** One sidecar control-plane call: the bearer header rides on every route, as the contract demands. */
async function sidecarCall(
  deps: AntigravityDeps,
  sidecar: Pick<AntigravitySidecar, 'port' | 'token'>,
  method: 'GET' | 'POST',
  route: string,
  body?: unknown,
): Promise<LoopbackResponse> {
  return deps.request(`http://127.0.0.1:${sidecar.port}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${sidecar.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

/** The one auth sentence, spelled once: what call, which port, which file, and the fix. */
function sidecarAuthRefusal(
  call: string,
  sidecar: Pick<AntigravitySidecar, 'port' | 'path'>,
  answer?: LoopbackResponse,
): string {
  return (
    `sidecar-auth: ${call} at 127.0.0.1:${sidecar.port} ` +
    `${answer === undefined ? 'cannot be authenticated' : `answered ${answer.status} unauthorized`} — ` +
    `the bearer token in ${sidecar.path} does not match the process holding the port; fix or remove the discovery file`
  )
}

/** One control-plane answer body, as the envelope record, or `undefined` when it is not one. */
function envelopeOf(text: string): Record<string, unknown> | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined
}

/** The sidecar's session states, as the frozen contract spells them. */
export type SidecarSessionState = 'created' | 'running' | 'idle' | 'stopping' | 'stopped' | 'failed' | 'unknown'

const SIDECAR_SESSION_STATES: readonly SidecarSessionState[] = [
  'created',
  'running',
  'idle',
  'stopping',
  'stopped',
  'failed',
  'unknown',
]

/** One sidecar-tracked session, as the frozen contract spells it. */
export interface SidecarSessionRecord {
  readonly id: string
  readonly project: string
  readonly state: SidecarSessionState
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly lastPrompt?: string
}

/** The session record an envelope carries, when it parses to the contract's shape. */
function sessionRecordOf(value: unknown): SidecarSessionRecord | undefined {
  if (value === null || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const id = asText(record['id'])
  const project = asText(record['project'])
  const state = asText(record['state'])
  if (id === undefined || project === undefined || state === undefined) return undefined
  if (!SIDECAR_SESSION_STATES.includes(state as SidecarSessionState)) return undefined
  const createdAt = asText(record['createdAt'])
  const updatedAt = asText(record['updatedAt'])
  const lastPrompt = asText(record['lastPrompt'])
  return {
    id,
    project,
    state: state as SidecarSessionState,
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(lastPrompt === undefined ? {} : { lastPrompt }),
  }
}

/** The registered project path an envelope names, when it answers one. */
function registeredProjectPathOf(envelope: Record<string, unknown>): string | undefined {
  if (envelope['ok'] !== true) return undefined
  const project = envelope['project']
  if (project === null || typeof project !== 'object') return undefined
  return asText((project as Record<string, unknown>)['path'])
}

/** One session's reading off the sidecar road, in the hub road's own gone/unreachable vocabulary. */
export type SidecarSessionReading =
  | { readonly ok: true; readonly session: SidecarSessionRecord }
  | { readonly ok: false; readonly state: 'gone' | 'unreachable'; readonly detail: string }

/**
 * Read one session's state off the sidecar road (`GET /sessions/status`). A 404 is the one answer
 * that may read as gone — the registry said the session is not there; a 401 is an auth refusal
 * carried in the detail, never a reading about the session; every other failure is unreachable.
 */
export async function sidecarSessionState(
  deps: AntigravityDeps,
  sidecar: Pick<AntigravitySidecar, 'path' | 'port' | 'token'>,
  sessionId: string,
): Promise<SidecarSessionReading> {
  let answer: LoopbackResponse
  try {
    answer = await sidecarCall(deps, sidecar, 'GET', `/sessions/status?sessionId=${encodeURIComponent(sessionId)}`)
  } catch (error) {
    return {
      ok: false,
      state: 'unreachable',
      detail: `the sidecar status call at 127.0.0.1:${sidecar.port} could not be reached — ${messageOf(error)}`,
    }
  }
  if (answer.status === 401) return { ok: false, state: 'unreachable', detail: sidecarAuthRefusal('the status call', sidecar, answer) }
  if (answer.status === 404) return { ok: false, state: 'gone', detail: bound(answer.text) }
  if (answer.status !== 200) {
    return { ok: false, state: 'unreachable', detail: `the sidecar status call answered ${answer.status}: ${bound(answer.text)}` }
  }
  const envelope = envelopeOf(answer.text)
  const session = envelope === undefined ? undefined : sessionRecordOf(envelope['session'])
  if (envelope === undefined || envelope['ok'] !== true || session === undefined) {
    return {
      ok: false,
      state: 'unreachable',
      detail: `the sidecar status call answered a body that is not the session envelope: ${bound(answer.text)}`,
    }
  }
  return { ok: true, session }
}

/**
 * Map a sidecar session state onto the poll probe's phase vocabulary. `stopped` is the one state
 * that reads as gone — the sidecar says the session ended. `failed` never reads as a finished
 * round (the error-aware door is the road that carries failures with their reason; a poll that
 * cannot report the reason must not fabricate a completion), and `created` is a round still in its
 * first motion — both stay `other` with the word the sidecar itself cannot judge.
 */
export function sidecarSessionPhase(state: SidecarSessionState): 'idle' | 'running' | 'cancelling' | 'gone' | 'other' {
  switch (state) {
    case 'running':
      return 'running'
    case 'idle':
      return 'idle'
    case 'stopping':
      return 'cancelling'
    case 'stopped':
      return 'gone'
    default:
      return 'other'
  }
}

/** What one envelope's answer came to after the auth and shape checks: the record, or the refusal sentence. */
type EnvelopeVerdict =
  | { readonly ok: true; readonly envelope: Record<string, unknown> }
  | { readonly ok: false; readonly detail: string }

/** One POST endpoint's answer, judged once: auth, transport, status, envelope — the checks every session route shares. */
async function sidecarPostVerdict(
  deps: AntigravityDeps,
  sidecar: Pick<AntigravitySidecar, 'path' | 'port' | 'token'>,
  call: string,
  route: string,
  body: unknown,
): Promise<EnvelopeVerdict> {
  let answer: LoopbackResponse
  try {
    answer = await sidecarCall(deps, sidecar, 'POST', route, body)
  } catch (error) {
    return { ok: false, detail: `${call} at 127.0.0.1:${sidecar.port} could not be reached — ${messageOf(error)}` }
  }
  if (answer.status === 401) return { ok: false, detail: sidecarAuthRefusal(call, sidecar, answer) }
  const envelope = envelopeOf(answer.text)
  if (answer.status !== 200 || envelope === undefined || envelope['ok'] !== true) {
    const word = envelope === undefined ? undefined : asText(envelope['error'])
    return {
      ok: false,
      detail: `${call} answered ${answer.status}${word === undefined ? `: ${bound(answer.text)}` : ` and refused: ${word}`}`,
    }
  }
  return { ok: true, envelope }
}

/**
 * Open through the sidecar: register the workspace (the control plane takes the path itself — the
 * project mapping is the sidecar's business now), then create the session with the prompt and the
 * model verbatim. The B4 preflight has no reading to judge on this channel — the frozen contract
 * carries no policy road — so the degrade is said out loud and taken, exactly the answer an
 * unreadable policy always gets. Once the sidecar road is taken its outcomes never fall back
 * silently: a refusal here is the dispatch's answer.
 */
async function openThroughSidecar(
  deps: AntigravityDeps,
  sidecar: AntigravitySidecar,
  workspaceRoot: string,
  request: DispatchRequest,
  subject: string,
  logWarn: ((line: string) => void) | undefined,
): Promise<OpenedSession> {
  logWarn?.(
    `antigravity dispatch preflight: ${subject} channel=sidecar ${POLICY_KEY} unreadable ` +
      '(the sidecar control plane carries no policy road) — continuing dispatch (safe degrade)',
  )
  const register = await sidecarPostVerdict(deps, sidecar, 'the sidecar project registration', '/projects/register', { path: workspaceRoot })
  if (!register.ok) throw new Error(`open-failed: ${register.detail}`)
  const projectPath = registeredProjectPathOf(register.envelope) ?? workspaceRoot
  const payload: Record<string, unknown> = { project: projectPath, prompt: request.prompt }
  /* The model rides verbatim in the platform's own id spelling, exactly as the hub road passes it. */
  if (request.model !== undefined) payload['model'] = request.model
  const answer = await sidecarPostVerdict(deps, sidecar, 'the sidecar session create', '/sessions/create', payload)
  if (!answer.ok) throw new Error(`open-failed: ${answer.detail}`)
  const session = sessionRecordOf(answer.envelope['session'])
  if (session === undefined) {
    throw new Error(`open-failed: the sidecar session create named no session: ${bound(JSON.stringify(answer.envelope))}`)
  }
  return { sessionId: session.id, host: 'antigravity' }
}

/**
 * Wake through the sidecar: the same guards as the hub road, each asked of the road actually
 * taken — the session must still be held (a 404 from the status call is the one gone), it must be
 * idle (the registry's state word), and it must have run its first round (the brain transcript is
 * the receipt, and the sidecar's executor drives the same app on this machine). The delivered text
 * carries the rework marker ahead of the instruction, exactly as the hub road's message does.
 */
async function wakeThroughSidecar(
  deps: AntigravityDeps,
  sidecar: AntigravitySidecar,
  sessionId: string,
  message: string,
): Promise<HarnessVerbOutcome<undefined>> {
  const state = await sidecarSessionState(deps, sidecar, sessionId)
  if (!state.ok && state.state === 'gone') {
    return verbRefused<undefined>(`the session is gone from the sidecar (${bound(state.detail)}) — nothing to wake`)
  }
  if (!state.ok) return { ok: false, code: 'verb-refused', detail: state.detail }
  if (state.session.state !== 'idle') {
    return verbRefused<undefined>(
      `the session is ${state.session.state}, not idle — waking it now would only queue the message behind the running round`,
    )
  }
  const transcriptPath = brainTranscriptPath(deps.homedir(), sessionId)
  try {
    await deps.mtimeMs(transcriptPath)
  } catch {
    return verbRefused<undefined>(
      `the session has never run its first round (no transcript at ${transcriptPath}) — a plain message would only queue there forever`,
    )
  }
  const answer = await sidecarPostVerdict(deps, sidecar, 'the sidecar wake', '/sessions/wake', {
    sessionId,
    prompt: `${REWORK_MARKER}\n\n${message}`,
  })
  if (!answer.ok) return verbRefused<undefined>(answer.detail)
  return { ok: true, reading: undefined }
}

/**
 * Stop through the sidecar: the controlled cancel (`POST /sessions/stop`), the one stop road this
 * adapter carries. The sidecar's own answer is the truth — its refusal word rides verbatim (the
 * default executor's `stop_unsupported` is the roadmap's known B3 limit, not a success), and a
 * session it does not hold is refused, never read as stopped.
 */
async function stopThroughSidecar(
  deps: AntigravityDeps,
  sidecar: AntigravitySidecar,
  sessionId: string,
): Promise<HarnessVerbOutcome<undefined>> {
  const answer = await sidecarPostVerdict(deps, sidecar, 'the sidecar stop', '/sessions/stop', { sessionId })
  if (!answer.ok) return verbRefused<undefined>(answer.detail)
  const session = sessionRecordOf(answer.envelope['session'])
  if (session === undefined) {
    return verbRefused<undefined>(`the sidecar stop answered no session: ${bound(JSON.stringify(answer.envelope))}`)
  }
  return { ok: true, reading: undefined }
}

/** One conversation's brain transcript: the file the app writes every model step's token counts into. */
function brainTranscriptPath(home: string, conversationId: string): string {
  return joinUnder(home, [...BRAIN_DIR_SEGMENTS, conversationId, '.system_generated', 'logs', 'transcript_full.jsonl'])
}

/** The app's own `agentapi` CLI, the one road a plain (non-sidecar) message can ride. */
function agentCliPath(home: string): string {
  return joinUnder(home, [...CLI_DIR_SEGMENTS, process.platform === 'win32' ? 'agentapi.bat' : 'agentapi'])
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

/** Whether a `commandExecutionPolicy` word names an unattended policy (see {@link UNATTENDED_COMMAND_POLICIES}). */
export function isUnattendedCommandPolicy(policy: string): boolean {
  return UNATTENDED_COMMAND_POLICIES.includes(policy.trim().toUpperCase())
}

/**
 * The conversation ids a `ListConversations` answer names, read tolerantly: the envelope spelling
 * the LS ships today (`conversations[].id`) first, then the shapes a wrapper could put around the
 * same fact (`conversationId`, a nested `conversation.id`). An answer that parses to none — an
 * empty hub, a foreign shape — is an empty list, never a guess.
 */
export function conversationIdsOfList(listText: string): readonly string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(listText)
  } catch {
    return []
  }
  const conversations = (parsed as { conversations?: unknown } | null | undefined)?.conversations
  if (!Array.isArray(conversations)) return []
  const ids: string[] = []
  for (const entry of conversations) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const conversation = record['conversation'] as Record<string, unknown> | undefined
    const id = asText(record['id']) ?? asText(record['conversationId']) ?? asText(conversation?.['id'])
    if (id !== undefined && !ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * The command execution policy a metadata answer carries, read tolerantly up to
 * {@link POLICY_SEARCH_DEPTH_CAP}:
 * 1. `autoExecutionPolicy` (non-empty string or wrapped `{ policy | value | mode }`): the
 *    authoritative terminal auto-execution policy in live Antigravity `staticConfig` (at depth 9).
 * 2. `activeTags` containing a `jetski_mode_*` tag (e.g. `jetski_mode_turbo`) when
 *    `autoExecutionPolicy` is absent.
 * 3. `commandExecutionPolicy` (including `""` when present as empty string — the machine records
 *    "no explicit policy" as `""`, and the preflight decides what an empty word is worth).
 * An answer without any of these keys, an unparseable body, or `staticConfig: null` returns
 * `undefined`: the preflight says so and degrades, never inventing a policy word.
 */
export function commandPolicyOf(metadataText: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(metadataText)
  } catch {
    return undefined
  }
  const autoPolicy = nonEmptyPolicyByKey(parsed, AUTO_EXECUTION_POLICY_KEY, 0)
  if (autoPolicy !== undefined) return autoPolicy
  const jetskiTag = jetskiModeTagIn(parsed, 0)
  if (jetskiTag !== undefined) return jetskiTag
  return policyValueIn(parsed, POLICY_KEY, 0)
}

/** Extract a string policy word from a direct string or `{ policy | value | mode }` wrapper. */
function readPolicyField(direct: unknown): string | undefined {
  if (typeof direct === 'string') return direct.trim()
  if (direct !== null && typeof direct === 'object') {
    for (const field of ['policy', 'value', 'mode'] as const) {
      const held = (direct as Record<string, unknown>)[field]
      if (typeof held === 'string') return held.trim()
    }
  }
  return undefined
}

/** Search `node` up to {@link POLICY_SEARCH_DEPTH_CAP} for a non-empty policy under `key`. */
function nonEmptyPolicyByKey(node: unknown, key: string, depth: number): string | undefined {
  if (depth > POLICY_SEARCH_DEPTH_CAP || node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = nonEmptyPolicyByKey(item, key, depth + 1)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const record = node as Record<string, unknown>
  if (key in record) {
    const val = readPolicyField(record[key])
    if (val !== undefined && val.length > 0) return val
  }
  for (const child of Object.values(record)) {
    const hit = nonEmptyPolicyByKey(child, key, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** Search `node` up to {@link POLICY_SEARCH_DEPTH_CAP} for an `activeTags` entry starting with `jetski_mode_`. */
function jetskiModeTagIn(node: unknown, depth: number): string | undefined {
  if (depth > POLICY_SEARCH_DEPTH_CAP || node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = jetskiModeTagIn(item, depth + 1)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const record = node as Record<string, unknown>
  const tags = record['activeTags']
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag === 'string' && tag.trim().toLowerCase().startsWith('jetski_mode_')) {
        return tag.trim()
      }
    }
  }
  for (const child of Object.values(record)) {
    const hit = jetskiModeTagIn(child, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** One level of the policy search (see {@link commandPolicyOf}). */
function policyValueIn(node: unknown, key: string, depth: number): string | undefined {
  if (depth > POLICY_SEARCH_DEPTH_CAP || node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = policyValueIn(item, key, depth + 1)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const record = node as Record<string, unknown>
  if (key in record) {
    const val = readPolicyField(record[key])
    if (val !== undefined) return val
  }
  for (const child of Object.values(record)) {
    const hit = policyValueIn(child, key, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** What one conversation's metadata reading came to: the policy word, or why none could be read. */
export type CommandPolicyReading =
  | { readonly ok: true; readonly policy: string; readonly unattended: boolean }
  | { readonly ok: false; readonly detail: string }

/**
 * Read one conversation's effective `commandExecutionPolicy` off the hub, through the app's own
 * `agentapi` CLI — the road a plain outside process is measured to use, addressed with the hub's
 * port and token exactly as the wake's send is. Every way the reading can fail (CLI absent, child
 * unrunnable, non-zero exit, body without the key) is a refusal that names what happened; the
 * caller warns and degrades on it, and nothing here throws.
 */
export async function conversationCommandPolicy(
  deps: AntigravityDeps,
  hub: Pick<AntigravityHub, 'httpPort' | 'csrfToken'>,
  conversationId: string,
): Promise<CommandPolicyReading> {
  const cli = agentCliPath(deps.homedir())
  try {
    await deps.mtimeMs(cli)
  } catch {
    return {
      ok: false,
      detail: `the agentapi CLI was not found at ${cli} — the Antigravity app installs it beside its hub`,
    }
  }
  let answer: ChildRunAnswer
  try {
    answer = await deps.runHidden(cli, [METADATA_COMMAND, conversationId], {
      env: { ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hub.httpPort}`, ANTIGRAVITY_CSRF_TOKEN: hub.csrfToken },
    })
  } catch (error) {
    return { ok: false, detail: `${METADATA_COMMAND} could not run (${messageOf(error)})` }
  }
  if (answer.code !== 0) {
    const evidence = answer.stderr.length > 0 ? answer.stderr : answer.stdout
    return { ok: false, detail: `${METADATA_COMMAND} answered ${answer.code ?? 'no exit'}: ${bound(evidence)}` }
  }
  const policy = commandPolicyOf(answer.stdout)
  if (policy === undefined) {
    return { ok: false, detail: `the metadata answer named no ${POLICY_KEY}: ${bound(answer.stdout)}` }
  }
  return { ok: true, policy, unattended: isUnattendedCommandPolicy(policy) }
}

/** What one preflight settled: whether the dispatch may proceed, and the refusal sentence when it may not. */
interface ApprovalPreflight {
  readonly proceed: boolean
  readonly refusal?: string
}

/** The settings words the preflight reads: how to act on an approval-requiring policy, and where its warning lines go. */
interface ApprovalPreflightOptions {
  readonly approvalHandling?: AntigravityApprovalHandling
  readonly logWarn?: (line: string) => void
}

/**
 * The dispatch preflight: read the policy in force, and let the dispatch through or refuse it by
 * the configured handling. `asked` is the conversation whose metadata stands in for the fact —
 * the target itself for a wake, a conversation the hub's list names for an open (a new session
 * inherits the person's preset, and no conversation of its own exists yet). An unattended policy
 * passes in silence; a policy word that is clearly an approval-requiring value warns through the
 * host log and then follows the handling — the factory `warn` dispatches anyway, `refuse` refuses
 * with the fix in the sentence. Every reading without an effective value to judge — the query
 * failing, the key absent, or the empty word the machine records as "no explicit policy" — warns
 * and degrades to allow in **both** handlings: the refusal is for policies, not for machines that
 * said nothing. The preflight is a guard, never a second way for a dispatch to die on a hiccup.
 */
async function dispatchApprovalPreflight(
  deps: AntigravityDeps,
  hub: Pick<AntigravityHub, 'httpPort' | 'csrfToken'>,
  asked: string | undefined,
  subject: string,
  options: ApprovalPreflightOptions,
): Promise<ApprovalPreflight> {
  const warn = (line: string) => options.logWarn?.(line)
  if (asked === undefined || asked.trim().length === 0) {
    warn(
      `antigravity dispatch preflight: ${subject} asked=none ${POLICY_KEY} unreadable ` +
        `(the hub's list names no conversation to read the standing preset off) — continuing dispatch (safe degrade)`,
    )
    return { proceed: true }
  }
  const reading = await conversationCommandPolicy(deps, hub, asked)
  if (!reading.ok) {
    warn(
      `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY} unreadable ` +
        `(${reading.detail}) — continuing dispatch (safe degrade)`,
    )
    return { proceed: true }
  }
  /* The empty word: the query succeeded but names no effective policy this module could judge —
   * the machine records "no explicit policy" exactly so. It rides the same safe-degrade road the
   * unreadable readings ride, in both handlings: `refuse` acts only on a policy value that is
   * clearly an approval-requiring word, never on a machine that said nothing. */
  if (reading.policy.trim().length === 0) {
    warn(
      `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY}=${JSON.stringify(reading.policy)} ` +
        `(the conversation records no explicit policy) — continuing dispatch (safe degrade)`,
    )
    return { proceed: true }
  }
  if (reading.unattended) return { proceed: true }
  if ((options.approvalHandling ?? 'warn') === 'refuse') {
    warn(
      `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY}=${JSON.stringify(reading.policy)} ` +
        `requires-manual-approval handling=refuse — dispatch refused`,
    )
    return {
      proceed: false,
      refusal:
        `approval-required: the conversation's ${POLICY_KEY} is ${JSON.stringify(reading.policy)}, which is not a policy ` +
        `this module knows as unattended (${UNATTENDED_COMMAND_POLICIES.join(', ')}) — ` +
        `a session on it sits on a manual command approval the pipeline cannot answer. ` +
        `Set antigravityApprovalHandling to "warn" in the panel settings to dispatch anyway.`,
    }
  }
  warn(
    `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY}=${JSON.stringify(reading.policy)} ` +
      `requires-manual-approval handling=warn — dispatching anyway`,
  )
  return { proceed: true }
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
  /**
   * The command that may pull the desktop app back up when a call finds no alive hub, exactly as
   * the settings spell it. Absent or blank is "never launch": the offline refusal stays the whole
   * answer. Read off the settings by the seam (`antigravityLaunchCommandOf` in `seams.ts`), never
   * guessed here.
   */
  readonly launchCommand?: string
  /**
   * The sidecar discovery file to read, when the default location (the installed plugin's data
   * directory under the home) does not hold it. Absent reads the default path off the machine
   * seams; the sidecar itself spells that factory layout.
   */
  readonly sidecarDiscoveryFile?: string
  /**
   * What a dispatch does when the preflight reads a policy word that is clearly an
   * approval-requiring value: `warn` (the factory) says so in the log and dispatches anyway,
   * `refuse` says so and refuses. A reading without an effective value (the empty word, the key
   * absent, the query failing) rides the safe-degrade road in both handlings. Read off the
   * settings by the seam (`antigravityApprovalHandlingOf` in `seams.ts`); absent is the factory.
   */
  readonly approvalHandling?: AntigravityApprovalHandling
  /**
   * Where the preflight's warning lines go — the host's logger, as the caller wires it. Absent
   * (a bare adapter, a test rig) the warnings are still decided, only not written anywhere.
   */
  readonly logWarn?: (line: string) => void
}

/** The one answer a verb this harness does not carry returns: the contract's own refusal, naming the verb. */
function notCarried<Reading>(verb: string): HarnessVerbOutcome<Reading> {
  return { ok: false, code: 'verb-not-carried', detail: verb }
}

/**
 * The Antigravity harness adapter for one workspace root, on the road discovery chose: when the
 * sidecar control plane is alive (`open` registers the workspace and creates the session through
 * it, `wake` and `status` and `stop` ride its session endpoints, and the status reading names the
 * `sidecar` channel); otherwise the hub road above — with the optional configured launch command
 * pulling the app back up when no hub is alive, the permission preflight standing between the
 * mapped project and the create, `status` reading the live hub's runState (the reading names the
 * `hub` channel), `wake` the guarded plain send-message road with the same preflight asked of the
 * target's own metadata, and `stop` refusing by name rather than fabricate. `usage` sums the
 * brain transcript off disk either way — that road needs no channel.
 * The engine seams hang on the same
 * {@link HarnessAdapter} the DSH adapter answers, so a line can route to either host without the
 * engine learning which one took the cell.
 */
export function antigravityAdapterOf(options: AntigravityAdapterOptions): HarnessAdapter {
  const deps = options.deps ?? defaultAntigravityDeps()
  const workspaceRoot = options.workspaceRoot
  const launchCommand = options.launchCommand
  const sidecarDiscoveryFile = options.sidecarDiscoveryFile
  const approvalHandling = options.approvalHandling
  const logWarn = options.logWarn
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
      /* The sidecar road first: a control plane that survives the discovery chain takes the open.
       * An auth refusal is the dispatch's answer; every other skip falls through to the hub road. */
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) {
        return openThroughSidecar(deps, sidecar.sidecar, workspaceRoot, request, `cell=${cycle}/${node}`, logWarn)
      }
      if (sidecar.code === 'sidecar-unauthorized') throw new Error(sidecar.detail)
      const hub = await ensureHub(deps, launchCommand)
      if (!hub.ok) throw new Error(`${hub.code}: ${hub.detail}`)
      const project = await projectIdForRoot(deps, workspaceRoot)
      if (!project.ok) throw new Error(`${project.code}: ${project.detail}`)
      /* The permission preflight runs last before the create, so a refusal it would add never
       * masks the structural refusals above: when it refuses, nothing exists to clean up. */
      const preflight = await dispatchApprovalPreflight(
        deps,
        hub.hub,
        hub.conversationIds[0],
        `cell=${cycle}/${node}`,
        { ...(approvalHandling === undefined ? {} : { approvalHandling }), ...(logWarn === undefined ? {} : { logWarn }) },
      )
      if (!preflight.proceed) throw new Error(preflight.refusal)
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
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) {
        const state = await sidecarSessionState(deps, sidecar.sidecar, ref.sessionId)
        if (state.ok) {
          return {
            ok: true,
            reading: { session: ref.sessionId, state: state.session.state === 'stopped' ? 'gone' : 'alive', channel: 'sidecar' },
          }
        }
        if (state.state === 'gone') return { ok: true, reading: { session: ref.sessionId, state: 'gone', channel: 'sidecar' } }
        return { ok: false, code: 'verb-refused', detail: state.detail }
      }
      if (sidecar.code === 'sidecar-unauthorized') return { ok: false, code: 'verb-refused', detail: sidecar.detail }
      const hub = await discoverHub(deps)
      /* The hub dying between open and status is not the session dying: it is this call having no
       * road to ask on, which is a refusal — never a fabricated "gone". */
      if (!hub.ok) return { ok: false, code: 'verb-refused', detail: hub.detail }
      const state = await conversationRunState(deps, hub.hub, ref.sessionId)
      if (state.ok) return { ok: true, reading: { session: ref.sessionId, state: 'alive', channel: 'hub' } }
      if (state.state === 'gone') return { ok: true, reading: { session: ref.sessionId, state: 'gone', channel: 'hub' } }
      return { ok: false, code: 'verb-refused', detail: state.detail }
    },

    /**
      * Wake one conversation with its next instruction — the rework road. Four guards stand before
      * one byte is sent, each the difference between a round that starts and a message that hangs
      * in a queue forever: the conversation must still be there, it must be idle, and it must have
      * run its first round (the brain transcript is the receipt), and the permission preflight
      * must let the instruction through (a conversation whose policy asks for a manual approval
      * would take the message and then sit on the approval). The delivered text carries the rework
      * marker ahead of the instruction, because the app injects plain outside messages as a system
      * `[Message]` — the model should know the words came from the pipeline, not the person.
     */
    async wake(ref: HarnessSessionRef, message: string): Promise<HarnessVerbOutcome<undefined>> {
      if (ref.sessionId.trim().length === 0) return verbRefused<undefined>('wake names no conversation id')
      if (message.trim().length === 0) return verbRefused<undefined>('wake carries no message')
      /* The sidecar road first, the same choice open makes; an auth refusal is the wake's answer,
       * every other skip falls through to the hub road below. */
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) return wakeThroughSidecar(deps, sidecar.sidecar, ref.sessionId, message)
      if (sidecar.code === 'sidecar-unauthorized') return { ok: false, code: 'verb-refused', detail: sidecar.detail }
      const hub = await ensureHub(deps, launchCommand)
      if (!hub.ok) return { ok: false, code: 'verb-refused', detail: hub.detail }
      const state = await conversationRunState(deps, hub.hub, ref.sessionId)
      if (!state.ok && state.state === 'gone') {
        return verbRefused<undefined>(`the conversation is gone from the hub (${bound(state.detail)}) — nothing to wake`)
      }
      if (!state.ok) return { ok: false, code: 'verb-refused', detail: state.detail }
      if (state.phase !== 'idle') {
        return verbRefused<undefined>(
          `the conversation is ${state.runState}, not idle — waking it now would only queue the message behind the running round`,
        )
      }
      const transcriptPath = brainTranscriptPath(deps.homedir(), ref.sessionId)
      try {
        await deps.mtimeMs(transcriptPath)
      } catch {
        return verbRefused<undefined>(
          `the conversation has never run its first round (no transcript at ${transcriptPath}) — a plain message would only queue there forever`,
        )
      }
      const cli = agentCliPath(deps.homedir())
      try {
        await deps.mtimeMs(cli)
      } catch {
        return verbRefused<undefined>(`the agentapi CLI was not found at ${cli} — the Antigravity app installs it beside its hub`)
      }
      /* The same preflight, asked of this conversation's own metadata — the exact fact, not the
       * standing preset a new session would inherit. It runs after the guards above (a conversation
       * that cannot be woken at all is refused before the policy is read) and before the send. */
      const preflight = await dispatchApprovalPreflight(
        deps,
        hub.hub,
        ref.sessionId,
        'wake',
        { ...(approvalHandling === undefined ? {} : { approvalHandling }), ...(logWarn === undefined ? {} : { logWarn }) },
      )
      if (!preflight.proceed) return verbRefused<undefined>(preflight.refusal ?? 'the preflight refused the wake')
      let answer: ChildRunAnswer
      try {
        answer = await deps.runHidden(cli, ['send-message', ref.sessionId, `${REWORK_MARKER}\n\n${message}`], {
          env: { ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hub.hub.httpPort}`, ANTIGRAVITY_CSRF_TOKEN: hub.hub.csrfToken },
        })
      } catch (error) {
        return verbRefused<undefined>(`send-message could not run (${messageOf(error)})`)
      }
      if (answer.code !== 0) {
        const evidence = answer.stderr.length > 0 ? answer.stderr : answer.stdout
        return verbRefused<undefined>(`send-message answered ${answer.code ?? 'no exit'}: ${bound(evidence)}`)
      }
      return { ok: true, reading: undefined }
    },

    stop: async (ref: HarnessSessionRef) => {
      /* The stop road is the sidecar's: when a control plane is alive the cancel rides it, and on
       * the hub road the verb stays the contract's own not-carried refusal. */
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) return stopThroughSidecar(deps, sidecar.sidecar, ref.sessionId)
      if (sidecar.code === 'sidecar-unauthorized') return { ok: false, code: 'verb-refused', detail: sidecar.detail }
      return notCarried<undefined>('stop')
    },

    /**
     * Sum one conversation's spend straight off its brain transcript — the zero-token road: no
     * model call, no hub call, the file's own per-step counts are the reading. A missing or broken
     * transcript is a refusal that names the file and the line, never a fabricated zero: a run
     * this adapter cannot read is not a run that cost nothing.
     */
    async usage(ref?: HarnessSessionRef): Promise<HarnessVerbOutcome<HarnessUsageReading>> {
      const sessionId = ref?.sessionId.trim() ?? ''
      if (sessionId.length === 0) {
        return verbRefused<HarnessUsageReading>(
          "usage without a session is not carried here — the brain transcript is one conversation's, so name the session",
        )
      }
      const path = brainTranscriptPath(deps.homedir(), sessionId)
      let text: string
      try {
        text = await deps.readText(path)
      } catch (error) {
        return verbRefused<HarnessUsageReading>(
          `the transcript is missing or unreadable at ${path} (${messageOf(error)}) — no reading is fabricated from an absent run`,
        )
      }
      let input = 0
      let cacheRead = 0
      let output = 0
      const lines = text.split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        const line = (lines[index] ?? '').trim()
        if (line.length === 0) continue
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          return verbRefused<HarnessUsageReading>(
            `the transcript is unparseable at ${path} line ${index + 1} — refusing rather than summing a partial run`,
          )
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return verbRefused<HarnessUsageReading>(
            `the transcript step at ${path} line ${index + 1} is not an object — refusing rather than guessing`,
          )
        }
        const step = parsed as Record<string, unknown>
        for (const [field, running] of [['input_tokens', () => input], ['cache_read_tokens', () => cacheRead], ['output_tokens', () => output]] as const) {
          const counted = sumTokenCount(running(), step[field], field)
          if (typeof counted === 'string') return verbRefused<HarnessUsageReading>(counted.replaceAll('<line>', String(index + 1)))
          if (field === 'input_tokens') input = counted
          else if (field === 'cache_read_tokens') cacheRead = counted
          else output = counted
        }
      }
      return { ok: true, reading: { session: sessionId, input, cacheRead, output } }
    },
  }
}

/**
 * One token field folded into its running total. A step that names no count (the transcript's
 * non-model lines) adds nothing; a count that names nonsense — negative, or not a finite number —
 * is corruption, and the answer is the refusal sentence with the line number standing in for
 * `<line>`, not a quietly dropped value.
 */
function sumTokenCount(total: number, value: unknown, field: string): number | string {
  if (value === undefined) return total
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return `the transcript step at line <line> names an unreadable ${field} count (${JSON.stringify(value)}) — refusing rather than summing a broken run`
  }
  return total + value
}

/** The one answer a carried verb gives when it refuses this call: the contract's own refusal, with the reason verbatim. */
function verbRefused<Reading>(detail: string): HarnessVerbOutcome<Reading> {
  return { ok: false, code: 'verb-refused', detail }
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
