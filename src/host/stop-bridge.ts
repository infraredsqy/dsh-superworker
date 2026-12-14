/**
 * The external stop bridge: how a session this host dispatched onto an external harness tells the
 * pipeline its round is over, and how the pipeline carries on even when the telling is missed.
 *
 * A session on an external host never reaches this host's event bus — there is no `turn/end` and
 * no `session/disposed` for a conversation another app owns — so the two triggers the relay listens
 * to are unreachable there, and without a replacement a line parked on such a cell would wait for
 * a person forever. The replacement is two roads to the same judge:
 *
 * - **The callback door.** A lightweight loopback listener this bridge owns (plain `node:http`,
 *   bound to `127.0.0.1` on an ephemeral port). It is protected by a credential this bridge mints
 *   for itself at install — 32 random bytes, compared timing-safe — and the outside world learns
 *   it from a discovery file the registration writes beside the record's session notes, the way
 *   the Antigravity hub publishes its own door (`hub_<port>.json` carries the app's CSRF token).
 *   A knock that fails the credential is refused; a knock naming a session that is not in the
 *   bridge's table is ignored; and a knock carrying `fullyIdle` anything but `true` is ignored
 *   too — a round with background work still out fires an intermediate stop, and treating it as
 *   the cell's completion would close a node that is still running (the Phase 0 probe's hard
 *   boundary). Only a registered, fully idle knock reaches the relay's judge.
 * - **The poll.** A low-frequency timer over the same table: each registered session is probed
 *   (the real probe walks the hub and reads the conversation's `runState`), an idle reading or a
 *   gone session judges once, and a poll that answered after a refused advance keeps the entry so
 *   the next tick retries. This is the兜底, not the prompt road: the cadence is deliberately low,
 *   because a healthy closure never needs it.
 *
 * One registration is one dispatched cell's watch: the entry leaves the table when the judge
 * consumed its completion notice (a leg opened, the line parked, or the plan saying wait — a
 * conversation on an external host answers one prompt and its one fully idle stop is its whole
 * notice budget on this road), and stays only while the advance refused, so the fallback can try
 * again. The bridge answers `ignored` to anything it did not judge, so a caller can tell the
 * difference without this module leaking more than the decision.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { conversationRunState, discoverHub } from './antigravity-adapter/hub.ts'
import { defaultAntigravityDeps, type AntigravityDeps } from './antigravity-adapter/machine.ts'
import { discoverSidecar, sidecarSessionPhase, sidecarSessionState } from './antigravity-adapter/sidecar.ts'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { judgeExternalStop, type ExternalStopNotice } from './relay.ts'
import { boundedErrorTextOf, dispatchHostOf, logLineOf, messageOf } from './seams.ts'

/** The cookie the door demands: the self-signed token this bridge minted at install. */
export const STOP_COOKIE = 'sw_stop'

/** The one path the door answers; anything else is a 404, not a looser match. */
export const STOP_PATH = '/superworker/stop'

/** The poll's factory cadence: low on purpose — the callback is the prompt road, the poll is the fallback. */
export const DEFAULT_POLL_INTERVAL_MS = 30_000

/** Where the discovery file sits under a workspace root, beside the record's own meta files. */
export const STOP_DISCOVERY_SEGMENTS = ['.superworker', 'meta', 'stop-callback.json'] as const

/** One callback body's cap: a completion notice is a handful of fields, and a listener reads no essays. */
const BODY_CAP = 64 * 1024

/**
 * What the door answers one knock. `action` is the decision: `settled` — the judge carried the
 * line on (a leg opened, or the line parked), `wait` — the judge read the plan and it says wait,
 * `refused` — the judge could not run the advance, `ignored` — the knock was not this bridge's
 * business (an unregistered session, or a stop with background work still out). `reason` rides on
 * `ignored` answers, and nothing else is guessed.
 */
export interface StopCallbackAnswer {
  readonly ok: boolean
  readonly action: 'settled' | 'wait' | 'refused' | 'ignored'
  readonly reason?: string
}

/** The phase a poll's probe reads off one external session: the runState's mapping, plus gone and unreachable. */
export type ExternalPhase = 'idle' | 'running' | 'cancelling' | 'other' | 'gone' | 'unreachable'

/** One probe: what the poll asks per registered session. An answer is a phase, never a throw. */
export type ExternalProbe = (sessionId: string) => Promise<ExternalPhase>

/**
 * The wiring one install hands the relay: the relay's routed seam calls {@link register} the moment
 * a dispatch opens on the external host, and reads `adapterDeps` to build that same routed adapter —
 * so a test's stand-in machine seams reach both the opens and the door through one object.
 */
export interface ExternalStopHandle {
  readonly register: (sessionId: string, workspaceRoot: string, cycle: string, node: string) => void
  readonly adapterDeps?: AntigravityDeps
}

/** What a caller may tune per install; everything absent takes its factory answer. */
export interface StopBridgeDeps {
  /** The poll cadence. Absent is {@link DEFAULT_POLL_INTERVAL_MS}. */
  readonly pollIntervalMs?: number
  /** The probe the poll asks. Absent is the real road ({@link antigravityProbeOf}). */
  readonly probe?: ExternalProbe
  /** The machine seams the routed adapter and the real probe speak through. Absent reads the real machine. */
  readonly antigravityDeps?: AntigravityDeps
}

/** One installed bridge: the relay's handle, plus what a caller (and a test) reads back. */
export interface InstalledStopBridge extends ExternalStopHandle {
  /** The loopback port the door took, `undefined` until it is listening — and for good when the listener failed. */
  readonly portOf: () => number | undefined
  /** The self-signed token. Production learns it from the discovery file; this field exists for a test's cookie. */
  readonly token: string
  readonly dispose: () => void
}

/** One registered cell's watch: where the record lives and which line the session works. */
interface WatchedSession {
  readonly root: string
  readonly cycle: string
  readonly node: string
}

/**
 * The upstream words one knock carries besides the fact of the stop, as this
 * door parses them: `terminationReason` when it is a non-empty string, and the
 * `error` text bounded at the boundary — the outside world's words, so the
 * outside world does not write this host's memory or its log lines whole.
 * Nothing here is guessed: a knock that names neither judges exactly as it
 * always has.
 */
function noticeOf(parsed: Record<string, unknown>): ExternalStopNotice {
  const reason = parsed['terminationReason']
  const error = parsed['error']
  return {
    ...(typeof reason === 'string' && reason.trim().length > 0 ? { terminationReason: reason.trim() } : {}),
    ...(typeof error === 'string' && error.length > 0 ? { error: boundedErrorTextOf(error) } : {}),
  }
}

/** The judge's three answers, mapped from the relay's own judge. */
type BridgeJudgeOutcome = 'settled' | 'wait' | 'refused'

/**
 * The real probe: the sidecar road first — a session the control plane tracks is readable there
 * even when the app's own hub is down — then the hub walk, read exactly as before. On the sidecar
 * road the registry's state word is mapped through the adapter's own vocabulary; a skipped sidecar
 * (no file, dead pid, failed probe) falls through to the hub, and an auth refusal is `unreachable`
 * — the poll never reads a question it could not ask, or could not authenticate, as an answer
 * about the session, and a 404 is the one reading that may say gone (the adapter's own rule,
 * borrowed verbatim on both roads).
 */
export function antigravityProbeOf(deps: AntigravityDeps): ExternalProbe {
  return async (sessionId) => {
    const sidecar = await discoverSidecar(deps)
    if (sidecar.ok) {
      const state = await sidecarSessionState(deps, sidecar.sidecar, sessionId)
      if (state.ok) return sidecarSessionPhase(state.session.state)
      return state.state === 'gone' ? 'gone' : 'unreachable'
    }
    if (sidecar.code === 'sidecar-unauthorized') return 'unreachable'
    const hub = await discoverHub(deps)
    if (!hub.ok) return 'unreachable'
    const state = await conversationRunState(deps, hub.hub, sessionId)
    if (state.ok) return state.phase
    return state.state === 'gone' ? 'gone' : 'unreachable'
  }
}

/** The discovery file's content: the door and the word to knock with, nothing about any one session. */
interface StopDiscovery {
  readonly kind: 'superworker-stop-callback'
  readonly port: number
  readonly path: string
  readonly cookie: string
  readonly token: string
}

/**
 * Publish the door beside the record's session notes, the way the hub publishes its own: a hook on
 * the outside reads this file to learn where the door is and what to knock with. Written on every
 * registration — the content only changes when the bridge itself was reinstalled, and a file a
 * hand deleted heals on the next dispatch.
 */
async function writeDiscoveryFile(root: string, door: StopDiscovery): Promise<void> {
  await mkdir(join(root, ...STOP_DISCOVERY_SEGMENTS.slice(0, -1)), { recursive: true })
  await writeFile(join(root, ...STOP_DISCOVERY_SEGMENTS), JSON.stringify(door), 'utf8')
}

/** The named cookie out of a request's cookie header, when the header carries one. */
function cookieTokenOf(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined
  for (const part of header.split(';')) {
    const cell = part.trim()
    const at = cell.indexOf('=')
    if (at <= 0 || cell.slice(0, at) !== name) continue
    return cell.slice(at + 1).trim()
  }
  return undefined
}

/** The credential check: equal length first, then a timing-safe compare — a wrong token learns nothing about the right one. */
function credentialMatches(given: string, token: string): boolean {
  const left = Buffer.from(given, 'utf8')
  const right = Buffer.from(token, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** One request body, as text; `undefined` when the request broke or blew the cap mid-read. */
function bodyOf(request: IncomingMessage, cap: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    let text = ''
    let settled = false
    const give = (value: string | undefined): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      text += chunk
      if (text.length > cap) {
        text = ''
        give(undefined)
        request.destroy()
      }
    })
    request.on('end', () => give(text))
    request.on('error', () => give(undefined))
    request.on('close', () => give(undefined))
  })
}

/** One JSON answer, unless the socket already went away. */
function respond(response: ServerResponse, status: number, payload: StopCallbackAnswer): void {
  if (response.writableEnded) return
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(payload))
}

/** One knock, judged. Every refusal is specific, and only a registered fully idle knock reaches the judge. */
async function handleStop(
  request: IncomingMessage,
  response: ServerResponse,
  door: { readonly ctx: Context; readonly token: string; readonly table: BoundedMap<string, WatchedSession> },
): Promise<void> {
  const path = request.url?.split('?')[0] ?? ''
  if (path !== STOP_PATH) return respond(response, 404, { ok: false, action: 'ignored', reason: 'no-such-path' })
  if (request.method !== 'POST') return respond(response, 405, { ok: false, action: 'ignored', reason: 'method-not-carried' })
  const given = cookieTokenOf(request.headers.cookie, STOP_COOKIE)
  if (given === undefined || !credentialMatches(given, door.token)) {
    return respond(response, 403, { ok: false, action: 'ignored', reason: 'bad-credentials' })
  }
  const raw = await bodyOf(request, BODY_CAP)
  if (raw === undefined) return respond(response, 400, { ok: false, action: 'ignored', reason: 'bad-request' })
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return respond(response, 400, { ok: false, action: 'ignored', reason: 'bad-request' })
  }
  const sessionId = typeof parsed['sessionId'] === 'string' ? parsed['sessionId'] : ''
  if (sessionId.length === 0) return respond(response, 400, { ok: false, action: 'ignored', reason: 'bad-request' })
  const entry = door.table.get(sessionId)
  if (entry === undefined) {
    logLineOf(door.ctx, 'info', `external stop ignored ${sessionId}: session not registered`)
    return respond(response, 200, { ok: true, action: 'ignored', reason: 'session-not-registered' })
  }
  /* The probe's hard boundary: a stop with background work still out is the round's middle. Ignore
   * it and keep the watch — the fully idle stop at the round's true end is the one that judges. */
  if (parsed['fullyIdle'] !== true) {
    logLineOf(door.ctx, 'info', `external stop ignored ${sessionId}: not fully idle, the watch stays`)
    return respond(response, 200, { ok: true, action: 'ignored', reason: 'not-fully-idle' })
  }
  /* The notice rides after the gate: an errored round still owes this door its fully idle stop,
   * and only a judged knock hands the upstream words to the relay's judge. */
  const outcome = await judgeExternalStop(door.ctx, sessionId as SessionId, entry.root, entry.cycle, noticeOf(parsed), entry.node)
  /* The notice is consumed unless the advance refused: a settled or wait answer is the judge's own
   * word on this round's completion, and a conversation on an external host has no further rounds
   * for this line in Phase 1 — keeping the watch would only re-judge an already judged notice. */
  if (outcome !== 'refused') door.table.delete(sessionId)
  const line = outcome === 'settled'
    ? `external stop settled ${sessionId} on ${entry.cycle}`
    : outcome === 'wait'
      ? `external stop heard ${sessionId}, the plan says wait`
      : `external stop could not advance ${entry.cycle}, the watch stays`
  logLineOf(door.ctx, outcome === 'refused' ? 'warn' : 'info', line)
  return respond(response, 200, { ok: true, action: outcome })
}

/** One poll tick: probe every watched session, and let an idle or gone reading judge once. */
async function tickPoll(
  table: BoundedMap<string, WatchedSession>,
  probe: ExternalProbe,
  judge: (sessionId: string) => Promise<BridgeJudgeOutcome>,
): Promise<void> {
  if (table.size === 0) return
  for (const sessionId of table.keysSnapshot()) {
    let phase: ExternalPhase
    try {
      phase = await probe(sessionId)
    } catch (error) {
      logLineOf(undefined, 'warn', `external stop poll probe failed for ${sessionId}: ${messageOf(error)}`)
      phase = 'unreachable'
    }
    if (phase !== 'idle' && phase !== 'gone') continue
    const outcome = await judge(sessionId)
    /* A gone session's watch is over whatever the judge said — there is no session left to watch.
     * An idle session keeps its watch past a refused advance, so the next tick retries. */
    if (phase === 'gone' || outcome !== 'refused') table.delete(sessionId)
  }
}

/**
 * Arm the bridge: the door, the poll, and the table they both judge through. When the routing knob
 * names the external host (`antigravity`), the listener and poll arm eagerly at install; when the
 * factory (`dsh`) is in force, the bridge stays completely inert (no listener, no token, no timer)
 * until a node- or cycle-level `host: antigravity` dispatch calls {@link InstalledStopBridge.register},
 * at which point it arms lazily and flushes the discovery file once bound.
 */
export function installStopBridge(ctx: Context, config?: unknown, deps: StopBridgeDeps = {}): InstalledStopBridge {
  const table = new BoundedMap<string, WatchedSession>(PER_ROOT_STATE_CAP)
  const pendingRoots = new Set<string>()
  let token = ''
  let port: number | undefined
  let armed = false
  let disposed = false
  let server: Server | undefined
  let timer: ReturnType<typeof setInterval> | undefined

  const publishDiscovery = (root: string, boundPort: number): void => {
    void writeDiscoveryFile(root, { kind: 'superworker-stop-callback', port: boundPort, path: STOP_PATH, cookie: STOP_COOKIE, token })
      .catch((error: unknown) => {
        logLineOf(ctx, 'warn', `external stop discovery file not written for ${root}: ${messageOf(error)}`)
      })
  }

  const arm = (): void => {
    if (armed || disposed) return
    armed = true
    token = randomBytes(32).toString('base64url')
    const probe = deps.probe ?? antigravityProbeOf(deps.antigravityDeps ?? defaultAntigravityDeps())
    const activeServer = createServer((request, response) => {
      void handleStop(request, response, { ctx, token, table }).catch((error: unknown) => {
        logLineOf(ctx, 'warn', `external stop door failed one knock: ${messageOf(error)}`)
        respond(response, 500, { ok: false, action: 'refused', reason: 'door-error' })
      })
    })
    server = activeServer
    /* A listener that cannot come up is a log line, not a broken install: the poll still runs, and
     * the door comes back with the next install. */
    activeServer.on('error', (error: unknown) => {
      logLineOf(ctx, 'warn', `external stop door failed: ${messageOf(error)}`)
    })
    activeServer.listen(0, '127.0.0.1', () => {
      if (disposed) return
      const address = activeServer.address()
      port = typeof address === 'object' && address !== null ? address.port : undefined
      if (port === undefined) return
      for (const root of pendingRoots) publishDiscovery(root, port)
      pendingRoots.clear()
    })
    activeServer.unref()
    const judge = async (sessionId: string): Promise<BridgeJudgeOutcome> => {
      const entry = table.get(sessionId)
      if (entry === undefined) return 'settled'
      /* The poll carries no notice — it reads a runState, not the app's own words — but it hands
       * the watch's node down, so a judge that wants to re-dispatch the cell can name it. */
      return judgeExternalStop(ctx, sessionId as SessionId, entry.root, entry.cycle, undefined, entry.node)
    }
    timer = setInterval(() => {
      void tickPoll(table, probe, judge).catch((error: unknown) => {
        logLineOf(ctx, 'warn', `external stop poll failed: ${messageOf(error)}`)
      })
    }, deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)
    timer.unref()
  }

  if (dispatchHostOf(config) === 'antigravity') arm()

  return {
    ...(deps.antigravityDeps === undefined ? {} : { adapterDeps: deps.antigravityDeps }),
    register: (sessionId, workspaceRoot, cycle, node) => {
      if (disposed || sessionId.length === 0 || cycle.length === 0) return
      arm()
      table.set(sessionId, { root: workspaceRoot, cycle, node })
      if (port === undefined) {
        pendingRoots.add(workspaceRoot)
        return
      }
      publishDiscovery(workspaceRoot, port)
    },
    portOf: () => port,
    get token() {
      return token
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      if (timer !== undefined) clearInterval(timer)
      table.clear()
      pendingRoots.clear()
      server?.close()
    },
  }
}
