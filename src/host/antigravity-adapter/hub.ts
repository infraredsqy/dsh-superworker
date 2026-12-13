/**
 * The hub road: discovery's newest-first validation chain over the app's `hub_*.json` files, the
 * optional configured launch with its discovery polls, and the ConversationService calls with the
 * runState reading a dispatched cell polls through.
 */
import { DEFAULT_REQUEST_TIMEOUT_MS, type AntigravityDeps, type LoopbackResponse } from './machine.ts'
import { HUB_DIR_SEGMENTS, joinUnder } from './paths.ts'
import { asNumber, asText, bound, messageOf } from './reading.ts'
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
export async function ensureHub(deps: AntigravityDeps, launchCommand: string | undefined): Promise<HubDiscovery> {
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

/** Hub files are never cleaned up by the app; validating is cheap but the walk stays bounded. */
const HUB_CANDIDATE_CAP = 64

/** How many of a discovery walk's per-candidate refusals ride in the refusal detail. */
const DETAIL_REASON_CAP = 8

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
export async function conversationCall(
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
export function conversationIdOf(text: string): string | undefined {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(text) as Record<string, unknown>
  } catch {
    return undefined
  }
  const conversation = parsed['conversation'] as { id?: unknown } | undefined
  return asText(conversation?.id) ?? asText(parsed['id'])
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
