/**
 * The sidecar control plane: the stable discovery contract the plugin's sidecar writes, discovery's
 * pid-and-health validation chain over it, and the session roads it opens — the registry reads, the
 * phase mapping, and the open/wake/stop verbs ridden through the control plane.
 */
import type { DispatchRequest, OpenedSession } from 'superworker-core'
import type { HarnessVerbOutcome } from '../harness-adapter.ts'
import { DEFAULT_REQUEST_TIMEOUT_MS, type AntigravityDeps, type LoopbackResponse } from './machine.ts'
import { brainTranscriptPath, joinUnder } from './paths.ts'
import { POLICY_KEY } from './preflight.ts'
import { asNumber, asText, bound, messageOf } from './reading.ts'
import { REWORK_MARKER, verbRefused } from './verbs.ts'
/* ── The sidecar control plane: the stable discovery file and the roads it opens. ── */

/** Where Antigravity's hosted plugin writes `PLUGIN_DATA`, under the machine's home. */
const HOSTED_SIDECAR_DATA_SEGMENTS = ['.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker'] as const

/** Legacy/standalone data directory under the installed plugin tree, under the machine's home. */
const LEGACY_SIDECAR_DATA_SEGMENTS = ['.gemini', 'config', 'plugins', 'antigravity-superworker', 'data'] as const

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

/** Candidate discovery file paths: the caller's explicit file when named, else hosted `plugin_data` then legacy `data/`. */
function sidecarDiscoveryPaths(home: string, discoveryFile?: string): readonly string[] {
  if (discoveryFile !== undefined) return [discoveryFile]
  return [
    joinUnder(home, [...HOSTED_SIDECAR_DATA_SEGMENTS, SIDECAR_DISCOVERY_FILE]),
    joinUnder(home, [...LEGACY_SIDECAR_DATA_SEGMENTS, SIDECAR_DISCOVERY_FILE]),
  ]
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
 * Read one discovery candidate and validate it along the chain that leaves no trap open: the
 * file must parse to the contract's shape, its pid must be a live process, and a `GET /health`
 * bearing the file's token must answer 200 with the envelope's `ok` and *this file's* pid. A file
 * that is absent, unreadable, malformed, pid-dead, or probe-failed is a skip (`no-sidecar`) whose
 * detail names the file and its own reason — the hub road proceeds, and a residual file a crashed
 * sidecar left behind can never route a dispatch into a dead port. A token that is missing from
 * the file, or one the process refuses (401), is `sidecar-unauthorized`: the control plane's first
 * gate is auth, so a call that cannot authenticate is answered with the error and the fix, never
 * by quietly re-opening the session on the undocumented hub channel.
 */
async function probeSidecarAt(deps: AntigravityDeps, path: string): Promise<SidecarDiscovery> {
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

/**
 * Discover the live Antigravity superworker sidecar across the hosted `plugin_data` location and
 * the legacy/standalone plugin `data/` location. Returns immediately on a live sidecar or an auth
 * refusal (`sidecar-unauthorized`); falls through `no-sidecar` skips so a stale file in one place
 * does not shadow a live sidecar in the other.
 */
export async function discoverSidecar(deps: AntigravityDeps, discoveryFile?: string): Promise<SidecarDiscovery> {
  let lastSkip: SidecarDiscovery | undefined
  for (const path of sidecarDiscoveryPaths(deps.homedir(), discoveryFile)) {
    const verdict = await probeSidecarAt(deps, path)
    if (verdict.ok || verdict.code === 'sidecar-unauthorized') return verdict
    if (lastSkip === undefined || !verdict.detail.startsWith('no readable sidecar discovery file')) {
      lastSkip = verdict
    }
  }
  return (
    lastSkip ?? {
      ok: false,
      code: 'no-sidecar',
      detail: 'no readable sidecar discovery file — the hub road proceeds',
    }
  )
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
export async function openThroughSidecar(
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
export async function wakeThroughSidecar(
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
export async function stopThroughSidecar(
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
