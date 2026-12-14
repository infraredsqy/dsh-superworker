/**
 * The inbound local door: the loopback control plane a foreign harness's sidecar knocks on to
 * open and drive sessions on this host — the DSH half of the reverse dispatch.
 *
 * The symmetry is the point: the Antigravity sidecar publishes a per-process discovery file
 * (atomic write, bearer token, exit cleanup) that this host's adapter reads, and this door is the
 * mirror image — this process publishes `<dshHome>/superworker/doors/<pid>.json`, the sidecar
 * reads it. One instance per process, by the file name: the pid is the door's identity, the
 * token is minted fresh per start (32 random bytes, compared timing-safe, never shared with the
 * stop bridge and never derived from any host credential), and the listener binds `127.0.0.1` on
 * an ephemeral port — loopback only, because a door that mints sessions is not a service the
 * local network may reach.
 *
 * The door is opt-in and hot: the line's `inboundDoor` switch (closed by factory) is re-read live,
 * so turning it on starts the listener and publishes the file without a restart, and turning it
 * off closes the listener and takes the file back — only this process's own file,
 * even when the directory holds neighbors (other instances) or zombies (a crashed process's
 * residue, left for the reader's own pid liveness check). A hard exit that outruns the graceful
 * path is caught by the process exit hook, which takes the same one file back.
 *
 * The five verbs ride this host's in-process seams (`dsh-adapter.ts`), and the door speaks only
 * for sessions it minted itself: its open records the sessions it created in a bounded table, and
 * `wake` / `status` / `stop` / `usage` refuse any session id that table does not hold — a foreign
 * harness's reach ends at the sessions it opened, never the user's own conversations. `open`
 * carries `{ cwd, prompt, model? }` and requires the record tree: a workspace without
 * `.superworker/` is refused by name, the same gate the sidecar's own executor applies before it
 * opens anything. Answers share one envelope: `200 { ok: true, protocolVersion, … }` for what a
 * verb carried — `status` and `usage` nest their readings under `reading` (status's
 * `{ session, state }`, usage's `{ session, input, cacheRead, output }` with all four counts
 * finite numbers, zeros when the journal's adapters reported none — a zero reading, not an
 * estimate) — and `200 { ok: false, code, detail? }` for what it refused, `code` the one word
 * source (`no_record_directory` / `session_unknown` / `open_failed` / `verb_refused`, and the
 * transport words on the status-coded refusals). A refusal is an answer, not a transport fault.
 * The transport's own failures keep HTTP's words: `401` before anything else runs (every route
 * demands the bearer token, `/health` included), `404` for no such path, `405` for a method a
 * route does not carry, `400` for a body that is not the route's shape, `413` past the body cap.
 * A hot restart (off then on) is a new door life: the sessions table starts empty, and the
 * discovery file's fresh token and port are what the next reader follows.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { unlinkSync } from 'node:fs'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { RECORD_DIR_NAME } from 'superworker-core'
import {
  canonicalRootOf,
  inboundDoorEnabledOf,
  logLineOf,
  messageOf,
  profileNameOf,
  subscribeVolatile,
} from './seams.ts'
import { dshHomeOf } from './skill-paths.ts'
import {
  dshSessionStatus,
  dshSessionStop,
  dshSessionUsage,
  dshSessionWake,
  openDispatchSession,
} from './dsh-adapter.ts'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { PANEL_PREF_FIELDS } from './settings-fields.ts'

/** The kind word the discovery file carries: the mirror of the sidecar's own `superworker-sidecar`. */
export const DOOR_KIND = 'superworker-dsh-door'

/** The door protocol's version, as the discovery file and every answer carry it. */
export const DOOR_PROTOCOL_VERSION = '1'

/** The only address the door binds: a door that mints sessions never leaves the loopback. */
export const DOOR_HOST = '127.0.0.1'

/** Where the per-process discovery files sit under the DSH home. */
export const DOORS_SEGMENTS = ['superworker', 'doors'] as const

/** One request body's cap: an open carries a prompt, not an essay (the sidecar's own bound). */
const BODY_CAP = 1_000_000

/** The seconds shape the discovery contract pins `startedAt` to (the sidecar's own spelling). */
const startedAtNow = (): string => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

/** One answer, as every route spells it: the HTTP status and the envelope body. */
interface Answer {
  readonly status: number
  readonly body: Record<string, unknown>
}

/** The discovery file's content: the door, the word to knock with, and nothing about any session. */
export interface DoorDiscovery {
  readonly kind: typeof DOOR_KIND
  readonly protocolVersion: typeof DOOR_PROTOCOL_VERSION
  readonly pid: number
  readonly profile: string
  readonly port: number
  readonly host: typeof DOOR_HOST
  readonly token: string
  readonly startedAt: string
}

/** The sessions this door minted, by id, with the root each was opened under: the whole reach the other verbs have. */
type DoorSessions = BoundedMap<string, string>

/** What one knock is judged against: the door's own facts, and the table it opened its sessions into. */
interface DoorHandle {
  readonly ctx: Context
  readonly token: string
  readonly profile: string
  readonly port: number
  readonly startedAt: string
  readonly startedAtMs: number
  readonly sessions: DoorSessions
}

/** The discovery file's path: the process's own, by name. */
export function doorFileOf(dshHome: string = dshHomeOf(), pid: number = process.pid): string {
  return join(dshHome, ...DOORS_SEGMENTS, `${pid}.json`)
}

/**
 * Publish the discovery file, atomically: the directory is ensured, the content lands in a
 * side-by-side temp file, and one rename puts it under the door's own name — a reader is never
 * handed a half-written file to parse.
 */
async function writeDoorFile(file: string, door: DoorDiscovery): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(tmp, `${JSON.stringify(door, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

/**
 * Take one discovery file back, only when it is still ours: the content must name this process's
 * own pid, this door's kind, and this door's own token before the unlink runs. A file that names
 * someone else — a pid reuse or token rotation that let another process claim this name between
 * our write and our close — is left in place and reported, because deleting a door we did not open
 * would strand its reader. A file that cannot be read at all is ours by process (we wrote it, and
 * a truncated residue still sits on our name), so it goes too.
 */
async function removeOwnDoorFile(file: string, token: string): Promise<boolean> {
  let own = true
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>
    own = parsed['pid'] === process.pid && parsed['kind'] === DOOR_KIND && parsed['token'] === token
  } catch {
    own = true
  }
  if (!own) return false
  try {
    await unlink(file)
  } catch {
    /* the discovery file is already gone */
  }
  return true
}

/** The discovery files this process wrote and has not taken back yet: the exit hook's list. */
const ownFiles = new Set<string>()

let exitArmed = false

/**
 * The hard-exit backstop: one process exit hook, registered once, taking every discovery file
 * this process still holds back synchronously. The graceful path (a close, a dispose) is the
 * road this half expects; the hook is what a process that dies without one still owes.
 */
function armExitCleanup(): void {
  if (exitArmed) return
  exitArmed = true
  process.on('exit', () => {
    for (const file of ownFiles) {
      try {
        unlinkSync(file)
      } catch {
        /* already taken back by the graceful path */
      }
    }
  })
}

/** The credential check: equal length first, then a timing-safe compare — a wrong token learns nothing about the right one. */
function credentialMatches(given: string, token: string): boolean {
  const left = Buffer.from(given, 'utf8')
  const right = Buffer.from(token, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The bearer token out of a request's authorization header, when the header carries one. */
function bearerTokenOf(headers: IncomingMessage['headers']): string | undefined {
  const raw = headers.authorization
  if (typeof raw !== 'string') return undefined
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim())
  return match === null || match === undefined ? undefined : (match[1] ?? undefined)
}

/**
 * One request body, read whole: the text, and whether it blew the cap. A body past the cap is
 * drained, not cut — the socket stays open so the answer (`413`) can actually leave, the way a
 * refusal that is meant to be read must.
 */
function bodyOf(request: IncomingMessage, cap: number): Promise<{ readonly text: string | undefined; readonly tooLarge: boolean }> {
  return new Promise((resolve) => {
    let text = ''
    let tooLarge = false
    let settled = false
    const give = (): void => {
      if (settled) return
      settled = true
      resolve({ text: tooLarge ? undefined : text, tooLarge })
    }
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      if (!tooLarge) text += chunk
      if (text.length > cap) {
        tooLarge = true
        text = ''
      }
    })
    request.on('end', give)
    request.on('error', give)
    request.on('close', give)
  })
}

/** One JSON answer, unless the socket already went away. */
function respond(response: ServerResponse, answer: Answer): void {
  if (response.writableEnded) return
  response.writeHead(answer.status, { 'content-type': 'application/json' })
  response.end(JSON.stringify(answer.body))
}

/** What a verb carried: the shared envelope, version first. */
const carried = (body: Record<string, unknown>): Answer => ({
  status: 200,
  body: { ok: true, protocolVersion: DOOR_PROTOCOL_VERSION, ...body },
})

/** What a verb refused: still an answer — the envelope says no, `code` the one word and `detail` the reason. */
const refusedAnswer = (code: string, detail?: string): Answer => ({
  status: 200,
  body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code, ...(detail === undefined ? {} : { detail }) },
})

const badRequest = (code: string): Answer => ({
  status: 400,
  body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code },
})

/** The routes the door carries; anything else is a 404, not a looser match. */
const DOOR_PATHS = ['/health', '/open', '/wake', '/status', '/stop', '/usage'] as const

/** One non-empty string field off a parsed body, or `undefined` when the body does not carry one. */
function fieldOf(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

/** Parse one POST body: the object the verbs read, or the answer that refuses it. */
function bodyParsed(text: string | undefined): { readonly ok: true; readonly body: Record<string, unknown> } | { readonly ok: false; readonly answer: Answer } {
  if (text === undefined) return { ok: false, answer: badRequest('invalid_body') }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, answer: badRequest('invalid_json') }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, answer: badRequest('invalid_body') }
  return { ok: true, body: parsed as Record<string, unknown> }
}

/**
 * The open verb: validate the call, gate on the record tree, and open through the host's own
 * dispatch road. A session that comes out is remembered in the door's table — that entry is the
 * whole of what the other four verbs may reach.
 */
async function doorOpen(handle: DoorHandle, body: Record<string, unknown>): Promise<Answer> {
  const cwd = fieldOf(body, 'cwd')
  const prompt = fieldOf(body, 'prompt')
  const model = body['model']
  if (cwd === undefined || prompt === undefined || (model !== undefined && typeof model !== 'string')) {
    return badRequest('invalid_body')
  }
  const root = await canonicalRootOf(cwd)
  let recordDir
  try {
    recordDir = await stat(join(root, RECORD_DIR_NAME))
  } catch {
    recordDir = undefined
  }
  if (recordDir === undefined || !recordDir.isDirectory()) {
    return refusedAnswer('no_record_directory', `the workspace at ${root} holds no ${RECORD_DIR_NAME}/ directory to open a session in`)
  }
  const opened = await openDispatchSession(handle.ctx, root, prompt, model)
  if (!opened.ok) {
    return refusedAnswer('open_failed', `${opened.code}${opened.detail === undefined ? '' : `: ${opened.detail}`}`)
  }
  handle.sessions.set(opened.session, root)
  return carried({ sessionId: opened.session, state: 'created', cwd: root })
}

/**
 * The session one verb call names: it must be a well-formed id, and it must be one this door
 * minted. A stranger is refused as an answer — the door's reach ends at its own sessions, and a
 * refusal says so rather than probing the host's other conversations.
 */
function doorSessionOf(handle: DoorHandle, body: Record<string, unknown>): { readonly sessionId: string } | Answer {
  const sessionId = fieldOf(body, 'sessionId')
  if (sessionId === undefined) return badRequest('invalid_body')
  if (handle.sessions.get(sessionId) === undefined) {
    return refusedAnswer('session_unknown', `the session ${sessionId} is not one this door opened`)
  }
  return { sessionId }
}

/** One verb outcome, as the door's envelope: the reading carried, or the refusal named. */
function verbAnswer<T>(
  outcome: { readonly ok: true; readonly reading: T } | { readonly ok: false; readonly code: string; readonly detail?: string },
  withReading: (reading: T) => Record<string, unknown>,
): Answer {
  if (outcome.ok) return carried(withReading(outcome.reading))
  return refusedAnswer('verb_refused', `${outcome.code}${outcome.detail === undefined ? '' : `: ${outcome.detail}`}`)
}

/** One knock, judged: auth, route, method, body, verb — each refusal specific, none of them guessed. */
async function handleDoorCall(
  handle: DoorHandle,
  method: string | undefined,
  url: string | undefined,
  headers: IncomingMessage['headers'],
  bodyText: string | undefined,
  tooLarge: boolean,
): Promise<Answer> {
  const given = bearerTokenOf(headers)
  if (given === undefined || !credentialMatches(given, handle.token)) {
    return { status: 401, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'unauthorized' } }
  }
  const path = url?.split('?')[0] ?? ''
  if (!(DOOR_PATHS as readonly string[]).includes(path)) {
    return { status: 404, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'no_such_path' } }
  }
  if (path === '/health') {
    if (method !== 'GET') {
      return { status: 405, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'method_not_allowed' } }
    }
    return carried({
      kind: DOOR_KIND,
      pid: process.pid,
      profile: handle.profile,
      port: handle.port,
      startedAt: handle.startedAt,
      uptimeMs: Date.now() - handle.startedAtMs,
    })
  }
  if (method !== 'POST') {
    return { status: 405, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'method_not_allowed' } }
  }
  if (tooLarge) {
    return { status: 413, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'payload_too_large' } }
  }
  if (bodyText === undefined) return badRequest('invalid_body')
  const parsed = bodyParsed(bodyText)
  if (!parsed.ok) return parsed.answer
  const body = parsed.body
  switch (path) {
    case '/open':
      return doorOpen(handle, body)
    case '/wake': {
      const named = doorSessionOf(handle, body)
      if (!('sessionId' in named)) return named
      const message = fieldOf(body, 'message')
      if (message === undefined) return badRequest('invalid_body')
      return verbAnswer(await dshSessionWake(handle.ctx, named.sessionId, message), () => ({}))
    }
    case '/status': {
      const named = doorSessionOf(handle, body)
      if (!('sessionId' in named)) return named
      return verbAnswer(await dshSessionStatus(handle.ctx, named.sessionId), (reading) => ({
        reading: {
          session: reading.session,
          state: reading.state,
          ...(typeof reading.running === 'boolean' ? { running: reading.running } : {}),
        },
      }))
    }
    case '/stop': {
      const named = doorSessionOf(handle, body)
      if (!('sessionId' in named)) return named
      return verbAnswer(await dshSessionStop(handle.ctx, named.sessionId), () => ({}))
    }
    case '/usage': {
      const named = doorSessionOf(handle, body)
      if (!('sessionId' in named)) return named
      return verbAnswer(await dshSessionUsage(handle.ctx, named.sessionId), (reading) => ({
        /* The four counts are the envelope's own contract, fixed and finite: a journal whose
         * adapters reported nothing reads as a zero reading here — reported, not estimated. */
        reading: {
          session: reading.session ?? named.sessionId,
          input: reading.input ?? 0,
          cacheRead: reading.cacheRead ?? 0,
          output: reading.output ?? 0,
        },
      }))
    }
    default:
      return { status: 404, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'no_such_path' } }
  }
}

/** The one door this process carries: one pid, one file, one listener. */
interface ActiveDoor {
  readonly server: Server
  readonly token: string
  readonly profile: string
  readonly port: number
  readonly file: string
  readonly startedAt: string
  readonly startedAtMs: number
  readonly sessions: DoorSessions
}

let active: ActiveDoor | undefined

/** How many installed lines currently want the door: the shared door closes when the last one stops wanting it. */
let holders = 0

/** The door's own start/stop chain: two switches never interleave a start with a stop. */
let ops: Promise<unknown> = Promise.resolve()

function enqueue(step: () => Promise<void>): Promise<void> {
  const mine = ops.then(step, step)
  ops = mine.then(() => undefined, () => undefined)
  return mine
}

/**
 * Bring the door up: mint the token, bind the loopback port, then — listening, so the port is
 * real — publish the discovery file atomically. A knock that arrives in the sliver between the
 * two is answered by the handle guard, and a start that fails anywhere closes what it opened and
 * throws: the switch's caller logs the line and the door stays closed, to be opened by the next
 * toggle rather than by a half-alive listener.
 */
async function openDoor(ctx: Context): Promise<void> {
  if (active !== undefined) return
  const token = randomBytes(32).toString('base64url')
  const profile = profileNameOf(ctx)
  const startedAtMs = Date.now()
  const startedAt = startedAtNow()
  const sessions: DoorSessions = new BoundedMap(PER_ROOT_STATE_CAP)
  let handle: DoorHandle | undefined
  const server: Server = createServer((request, response) => {
    const held = handle
    if (held === undefined) {
      respond(response, { status: 500, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'door_error' } })
      return
    }
    void bodyOf(request, BODY_CAP)
      .then(({ text, tooLarge }) => handleDoorCall(held, request.method, request.url, request.headers, text, tooLarge))
      .then(
        (answer) => respond(response, answer),
        (error: unknown) => {
          logLineOf(ctx, 'warn', `inbound door failed one knock: ${messageOf(error)}`)
          respond(response, { status: 500, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'door_error' } })
        },
      )
  })
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, DOOR_HOST, () => resolveListen())
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const file = doorFileOf()
  handle = { ctx, token, profile, port, startedAt, startedAtMs, sessions }
  const discovery: DoorDiscovery = {
    kind: DOOR_KIND,
    protocolVersion: DOOR_PROTOCOL_VERSION,
    pid: process.pid,
    profile,
    port,
    host: DOOR_HOST,
    token,
    startedAt,
  }
  try {
    await writeDoorFile(file, discovery)
  } catch (error) {
    server.close()
    throw new Error(`the inbound door discovery file at ${file} could not be written: ${messageOf(error)}`)
  }
  active = { server, token, profile, port, file, startedAt, startedAtMs, sessions }
  ownFiles.add(file)
  armExitCleanup()
  server.unref()
  logLineOf(ctx, 'info', `inbound door listening on ${DOOR_HOST}:${port} (profile ${profile}), discovery at ${file}`)
}

/**
 * Take the door down: close the listener, take this process's own discovery file back (a foreign
 * file under our name is left and named in one warn line), and retire the sessions table — the
 * next start is a new door life.
 */
async function closeDoor(ctx: Context): Promise<void> {
  const held = active
  active = undefined
  if (held === undefined) return
  held.server.close()
  ownFiles.delete(held.file)
  const removed = await removeOwnDoorFile(held.file, held.token)
  if (!removed) {
    logLineOf(ctx, 'warn', `the file at ${held.file} no longer names this door's own discovery and was left in place`)
  }
  logLineOf(ctx, 'info', `inbound door closed (port ${held.port}); discovery at ${held.file} taken back`)
}

/** What installing the door hands back: the readings a caller (and a test) takes, and the undo. */
export interface InstalledInboundDoor {
  /** The loopback port the door took, `undefined` while it is closed. */
  readonly portOf: () => number | undefined
  /** The bearer token in force, `undefined` while it is closed — the discovery file is where production learns it. */
  readonly tokenOf: () => string | undefined
  /** The discovery file's path, `undefined` while it is closed. */
  readonly fileOf: () => string | undefined
  /** Give this install's want back; the shared door closes when the last want is gone. */
  readonly dispose: () => void
}

/** The switch poll's cadence: low on purpose — a flip becomes live within one interval, and a timer this cheap is not a second door. */
export const DEFAULT_DOOR_POLL_MS = 2_000

/** What an install may tune; everything absent takes its factory answer. */
export interface InboundDoorDeps {
  /** How often the install re-reads the line's switch. Absent is {@link DEFAULT_DOOR_POLL_MS}. */
  readonly pollIntervalMs?: number
}

/**
 * Arm the door behind the line's `inboundDoor` switch: closed by factory, hot on both edges, and
 * owned by the context's lifecycle through the disposer the entry effects. Two installs in one
 * process share the one door (one pid, one file), so a reload that stacks installs before the old
 * one lets go cannot tear the discovery file out from under a live listener — the door closes
 * when the last want is gone.
 *
 * The hot edge re-reads the switch, because that is what the volatile config protocol offers: a
 * resolved volatile field is a stable `{ get }` reference the runtime commits updates into — there
 * is no change callback to subscribe to, so an event subscription fires only on a host (or a
 * stand-in) that carries one, and the poll is the road a real deployment's settings write rides.
 * A flip becomes live within one interval; a timer this cheap is not a second door.
 */
export function installInboundDoor(ctx: Context, config?: unknown, deps: InboundDoorDeps = {}): InstalledInboundDoor {
  let counted = false
  const settle = (wanted: boolean): void => {
    if (wanted && !counted) {
      counted = true
      holders += 1
      void enqueue(() => openDoor(ctx)).catch((error: unknown) => {
        logLineOf(ctx, 'warn', `the inbound door did not come up: ${messageOf(error)}`)
      })
      return
    }
    if (!wanted && counted) {
      counted = false
      holders = Math.max(0, holders - 1)
      if (holders === 0) {
        void enqueue(() => closeDoor(ctx)).catch((error: unknown) => {
          logLineOf(ctx, 'warn', `the inbound door did not close cleanly: ${messageOf(error)}`)
        })
      }
    }
  }
  const offVolatile = subscribeVolatile(config, PANEL_PREF_FIELDS.inboundDoor, () => {
    settle(inboundDoorEnabledOf(config))
  })
  const timer = setInterval(() => {
    settle(inboundDoorEnabledOf(config))
  }, deps.pollIntervalMs ?? DEFAULT_DOOR_POLL_MS)
  timer.unref()
  settle(inboundDoorEnabledOf(config))
  return {
    portOf: () => active?.port,
    tokenOf: () => active?.token,
    fileOf: () => active?.file,
    dispose: () => {
      clearInterval(timer)
      if (typeof offVolatile === 'function') offVolatile()
      settle(false)
    },
  }
}
