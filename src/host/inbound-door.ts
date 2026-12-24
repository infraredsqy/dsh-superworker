/**
 * The inbound local door: the loopback control plane a foreign harness's sidecar knocks on to
 * open and drive sessions on this host — the DSH half of the reverse dispatch.
 *
 * The symmetry is the point: the Antigravity sidecar publishes a per-process discovery file
 * (atomic write, bearer token, exit cleanup) that this host's adapter reads, and this door is the
 * mirror image — this process publishes both its legacy `<dshHome>/superworker/doors/<pid>.json`
 * and its unified `<home>/.superworker/doors/dsh-<pid>.json`, so the sidecar and any later host
 * read the same door. One instance per process, by the file name: the pid is the door's identity, the
 * token is minted fresh per start (32 random bytes, compared timing-safe, never shared with another
 * door and never derived from any host credential), and the listener binds `127.0.0.1` on
 * an ephemeral port — loopback only, because a door that mints sessions is not a service the
 * local network may reach.
 *
 * The door is hot, and open is its factory state: the line's `inboundDoor` switch (open by
 * factory — the settings field's own default, and a missing value reads open too) is re-read
 * live, so turning it off closes the listener and takes the file back without a restart, and
 * turning it on starts them again — only this process's own file is taken back,
 * even when the directory holds neighbors (other instances) or zombies (a crashed process's
 * residue, left for the reader's own pid liveness check). A hard exit that outruns the graceful
 * path is caught by the process exit hook, which takes the same one file back.
 *
 * Open by factory ships safely beside its own complement: the `requireExplicitModel` rule is on
 * by factory too, so an open through this door that names no model is refused (`model_required`)
 * rather than answered with this host's default — an open door is not an open invitation to
 * spend this host's quota.
 *
 * The door carries three interfaces only — `GET /health`, `GET /models` and `POST /open` — the
 * same open/health/models set the external route keeps, with no completion callback. `/open`
 * carries `{ cwd, prompt, model?, effort? }` — the thinking effort riding only beside the model it
 * is bound to — and requires the record tree: a workspace without
 * `.superworker/` is refused by name, the same gate the sidecar's own executor applies before it
 * opens anything. Answers share one envelope: `200 { ok: true, protocolVersion, … }` for what a
 * call carried — the open answer names the session it created — and
 * `200 { ok: false, code, detail? }` for what it refused, `code` the one word source
 * (`no_record_directory` / `open_failed` / `model_required` / `invalid_body`, and the transport
 * words on the status-coded refusals). A refusal is an answer, not a transport fault.
 * The transport's own failures keep HTTP's words: `401` before anything else runs (every route
 * demands the bearer token, `/health` included), `404` for no such path, `405` for a method a
 * route does not carry, `400` for a body that is not the route's shape, `413` past the body cap.
 * A hot restart (off then on) is a new door life: the discovery file's fresh token and port are
 * what the next reader follows.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { RECORD_DIR_NAME, globalDoorPath, legacyDshDoorsDir } from 'superworker-core'
import { chainOf } from './chain.ts'
import { startedAtNow } from './started-at.ts'
import {
  canonicalRootOf,
  logLineOf,
  messageOf,
  modelSelectionOf,
  profileNameOf,
  routeIdOf,
  nonEmpty,
} from './seams.ts'
import { modelCatalogOf } from './model-catalog.ts'
import { isJsonObject } from './try-parse.ts'
import { inboundDoorEnabledOf, requireExplicitModelOf, subscribeVolatile } from './settings-readers.ts'
import { dshHomeOf } from './skill-paths.ts'
import { openDispatchSession } from './dsh-adapter.ts'
import { PANEL_PREF_FIELDS } from './settings-fields.ts'

/** The kind word the discovery file carries: the mirror of the sidecar's own `superworker-sidecar`. */
export const DOOR_KIND = 'superworker-dsh-door'

/** The kind word a unified-door file carries: one generic shape every host's door shares. */
export const UNIFIED_DOOR_KIND = 'superworker-door'

/** The host name this door answers with in its own records and answers. */
export const DOOR_HOST_NAME = 'dsh'

/** The door protocol's version, as the discovery file and every answer carry it. */
export const DOOR_PROTOCOL_VERSION = '1'

/** The only address the door binds: a door that mints sessions never leaves the loopback. */
export const DOOR_HOST = '127.0.0.1'

/** One request body's cap, counted in UTF-8 bytes: an open carries a prompt, not an essay (the sidecar's own bound). */
const BODY_CAP = 1_000_000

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

/**
 * The unified-door file's content: the same facts in the shared shape — `host` names the host
 * (`dsh`), the loopback address is its own field, and the kind is the generic door word, so a
 * future host joins the one directory without this engine knowing its name.
 */
export interface UnifiedDoorDiscovery {
  readonly kind: typeof UNIFIED_DOOR_KIND
  readonly protocolVersion: typeof DOOR_PROTOCOL_VERSION
  readonly host: typeof DOOR_HOST_NAME
  readonly pid: number
  readonly profile: string
  readonly address: typeof DOOR_HOST
  readonly port: number
  readonly token: string
  readonly startedAt: string
}

/** What one knock is judged against: the door's own facts. */
interface DoorHandle {
  readonly ctx: Context
  readonly token: string
  readonly profile: string
  readonly port: number
  readonly startedAt: string
  readonly startedAtMs: number
  readonly config: unknown
  readonly modelsTimeoutMs: number | undefined
}

/** The discovery file's path: the process's own, by name, inside the legacy DSH door directory — the
 * one spelling the engine's `hosts` scan reads (`legacyDshDoorsDir`), shared rather than mirrored. */
export function doorFileOf(dshHome: string = dshHomeOf(), pid: number = process.pid): string {
  return join(legacyDshDoorsDir(dshHome), `${pid}.json`)
}

/** The unified-door file's path: `<doors>/dsh-<pid>.json`, beside every other host's door. */
export function unifiedDoorFileOf(homeDir?: string, pid: number = process.pid): string {
  return globalDoorPath(DOOR_HOST_NAME, pid, homeDir)
}

/**
 * Publish the discovery file, atomically: the directory is ensured, the content lands in a
 * side-by-side temp file, and one rename puts it under the door's own name — a reader is never
 * handed a half-written file to parse.
 */
async function writeDoorFile(file: string, door: DoorDiscovery | UnifiedDoorDiscovery): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(tmp, `${JSON.stringify(door, null, 2)}\n`, 'utf8')
  await rename(tmp, file)
}

/** Whether a parsed discovery file names this door: our pid, our kind word, our token — all three. A body that cannot be read as an object throws here, and the callers' catch judges that ours: we wrote that name, so whatever sits on it goes with us. */
function ownsDoorFile(parsed: unknown, token: string, kind: string): boolean {
  const held = parsed as Record<string, unknown>
  return held['pid'] === process.pid && held['kind'] === kind && held['token'] === token
}

/**
 * Take one discovery file back, only when it is still ours: the content must name this process's
 * own pid, this door's kind, and this door's own token before the unlink runs. A file that names
 * someone else — a pid reuse or token rotation that let another process claim this name between
 * our write and our close — is left in place and reported, because deleting a door we did not open
 * would strand its reader. A file that cannot be read at all is ours by process (we wrote it, and
 * a truncated residue still sits on our name), so it goes too.
 */
async function removeOwnDoorFile(file: string, token: string, kind: string = DOOR_KIND): Promise<boolean> {
  let own = true
  try {
    own = ownsDoorFile(JSON.parse(await readFile(file, 'utf8')), token, kind)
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

/** The synchronous twin of the ownership check: the exit hook cannot await a read. */
function removeOwnDoorFileSync(file: string, token: string, kind: string): void {
  let own = true
  try {
    own = ownsDoorFile(JSON.parse(readFileSync(file, 'utf8')), token, kind)
  } catch {
    own = true
  }
  if (!own) return
  try {
    unlinkSync(file)
  } catch {
    /* the discovery file is already gone */
  }
}

/** The discovery files this process wrote and has not taken back yet, with the credentials that prove ownership. */
const ownFiles = new Map<string, { readonly token: string; readonly kind: string }>()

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
    for (const [file, owner] of ownFiles) {
      removeOwnDoorFileSync(file, owner.token, owner.kind)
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
 * One request body, read whole: the text, and whether it blew the cap. The cap is the body's UTF-8
 * byte size — the wire's own measure, and the one the `413` answers for — so multi-byte text
 * cannot slip past it by counting light. A body past the cap is drained, not cut — the socket
 * stays open so the answer (`413`) can actually leave, the way a refusal that is meant to be read
 * must.
 */
function bodyOf(request: IncomingMessage, cap: number): Promise<{ readonly text: string | undefined; readonly tooLarge: boolean }> {
  return new Promise((resolve) => {
    let text = ''
    let size = 0
    let tooLarge = false
    let settled = false
    const give = (): void => {
      if (settled) return
      settled = true
      resolve({ text: tooLarge ? undefined : text, tooLarge })
    }
    request.setEncoding('utf8')
    request.on('data', (chunk: string) => {
      if (tooLarge) return
      text += chunk
      size += Buffer.byteLength(chunk, 'utf8')
      if (size > cap) {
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
const DOOR_PATHS = ['/health', '/models', '/open'] as const

/** The capabilities `/health` advertises: the model listing route this door adds. */
const DOOR_CAPABILITIES = ['models'] as const

/** One non-empty string field off a parsed body, or `undefined` when the body does not carry one: a whitespace-only field names nothing, and the value rides as it came. */
function fieldOf(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  return typeof value === 'string' && nonEmpty(value.trim()) !== undefined ? value : undefined
}

/** Parse one POST body: the object the verbs read, or the answer that refuses it. */
function bodyParsed(text: string | undefined): { readonly ok: true; readonly body: Record<string, unknown> } | { readonly ok: false; readonly answer: Answer } {
  if (text === undefined) return { ok: false, answer: badRequest('invalid_body') }
  /* This parse keeps its own try: a parse failure and a wrong shape are two different answers on
   * this wire (`invalid_json` / `invalid_body`), not one "nothing usable here". */
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, answer: badRequest('invalid_json') }
  }
  if (!isJsonObject(parsed)) return { ok: false, answer: badRequest('invalid_body') }
  return { ok: true, body: parsed }
}

/**
 * The open interface: validate the call, gate on the record tree, and open through the host's own
 * dispatch road. The open answer names the session it created; the door keeps no further
 * per-session interface.
 */
async function doorOpen(handle: DoorHandle, body: Record<string, unknown>): Promise<Answer> {
  const cwd = fieldOf(body, 'cwd')
  const prompt = fieldOf(body, 'prompt')
  const model = body['model']
  const effort = body['effort']
  if (cwd === undefined || prompt === undefined || (model !== undefined && typeof model !== 'string') || (effort !== undefined && typeof effort !== 'string')) {
    return badRequest('invalid_body')
  }
  /* The shape is valid, the policy comes next and the workspace is checked last: a host whose
   * requireExplicitModel is on refuses an unnamed open by name, before any tree is read or any
   * session is minted. On is the factory (`settings-fields.ts`), the same factory that opens this
   * door — so an external open that names no model is refused rather than spending this host's
   * quota on whichever default happens to be configured, and turning it off is a deployment's own
   * decision to let unnamed opens through. The gate stays the model's own: an effort names nothing
   * without the route it is bound to, so an effort-only request is refused the same way and never
   * opens on the strength alone. */
  if (requireExplicitModelOf(handle.config) && (typeof model !== 'string' || model.trim().length === 0)) {
    return refusedAnswer(
      'model_required',
      'this host requires an explicit model on opens through the inbound door; name the model to run on, or turn requireExplicitModel off on the receiving host',
    )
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
  const opened = await openDispatchSession(handle.ctx, root, prompt, model, effort)
  if (!opened.ok) {
    return refusedAnswer('open_failed', `${opened.code}${opened.detail === undefined ? '' : `: ${opened.detail}`}`)
  }
  return carried({ sessionId: opened.session, state: 'created', cwd: root })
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
    const sel = modelSelectionOf(handle.ctx)
    const defaultModel = routeIdOf(sel?.provider, sel?.model)
    const defaultEffort = defaultModel === undefined ? undefined : nonEmpty(sel?.reasoningEffort)
    return carried({
      kind: DOOR_KIND,
      host: DOOR_HOST_NAME,
      modelFormat: '<provider>/<model>',
      ...(defaultModel === undefined ? {} : { defaultModel }),
      /* The deployment's own default effort rides beside its route, so a caller that follows the
       * host default can follow the whole selection; absent when the deployment named none. */
      ...(defaultEffort === undefined ? {} : { defaultEffort }),
      capabilities: [...DOOR_CAPABILITIES],
      requireExplicitModel: requireExplicitModelOf(handle.config),
      pid: process.pid,
      profile: handle.profile,
      port: handle.port,
      startedAt: handle.startedAt,
      uptimeMs: Date.now() - handle.startedAtMs,
    })
  }
  if (path === '/models') {
    if (method !== 'GET') {
      return { status: 405, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'method_not_allowed' } }
    }
    const catalog = await modelCatalogOf(handle.ctx, { ...(handle.modelsTimeoutMs === undefined ? {} : { timeoutMs: handle.modelsTimeoutMs }) })
    return carried({
      host: DOOR_HOST_NAME,
      defaultModel: catalog.defaultModel,
      models: catalog.models,
      complete: catalog.complete,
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
  if (path === '/open') {
    return doorOpen(handle, body)
  }
  return { status: 404, body: { ok: false, protocolVersion: DOOR_PROTOCOL_VERSION, code: 'no_such_path' } }
}

/** The one door this process carries: one pid, two discovery files (the unified one and the legacy one), one listener. */
interface ActiveDoor {
  readonly server: Server
  readonly token: string
  readonly profile: string
  readonly port: number
  readonly file: string
  readonly unifiedFile: string
  readonly startedAt: string
  readonly startedAtMs: number
}

let active: ActiveDoor | undefined

/** How many installed lines currently want the door: the shared door closes when the last one stops wanting it. */
let holders = 0

/**
 * The door's own start/stop chain: two switches never interleave a start with a stop, and a start
 * that failed does not poison the line for the next toggle. The chain idiom is the shared factory's
 * ({@link chainOf}); what this file owns is the one door's scope of it.
 */
const enqueue = chainOf()

/**
 * Bring the door up: mint the token, bind the loopback port, then — listening, so the port is
 * real — publish the discovery file atomically. A knock that arrives in the sliver between the
 * two is answered by the handle guard, and a start that fails anywhere closes what it opened and
 * throws: the switch's caller logs the line and the door stays closed, to be opened by the next
 * toggle rather than by a half-alive listener.
 */
async function openDoor(
  ctx: Context,
  config: unknown,
  deps: InboundDoorDeps,
  file: string,
  unifiedFile: string,
): Promise<void> {
  if (active !== undefined) return
  const token = randomBytes(32).toString('base64url')
  const profile = profileNameOf(ctx)
  const startedAtMs = Date.now()
  const startedAt = startedAtNow()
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
  handle = { ctx, token, profile, port, startedAt, startedAtMs, config, modelsTimeoutMs: deps.modelsTimeoutMs }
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
  const unifiedDiscovery: UnifiedDoorDiscovery = {
    kind: UNIFIED_DOOR_KIND,
    protocolVersion: DOOR_PROTOCOL_VERSION,
    host: DOOR_HOST_NAME,
    pid: process.pid,
    profile,
    address: DOOR_HOST,
    port,
    token,
    startedAt,
  }
  const written: Array<{ readonly file: string; readonly kind: string }> = []
  try {
    await writeDoorFile(file, discovery)
    written.push({ file, kind: DOOR_KIND })
    await writeDoorFile(unifiedFile, unifiedDiscovery)
    written.push({ file: unifiedFile, kind: UNIFIED_DOOR_KIND })
  } catch (error) {
    server.close()
    for (const entry of written) await removeOwnDoorFile(entry.file, token, entry.kind)
    throw new Error(`the inbound door discovery files at ${file} and ${unifiedFile} could not be written: ${messageOf(error)}`)
  }
  active = { server, token, profile, port, file, unifiedFile, startedAt, startedAtMs }
  ownFiles.set(file, { token, kind: DOOR_KIND })
  ownFiles.set(unifiedFile, { token, kind: UNIFIED_DOOR_KIND })
  armExitCleanup()
  server.unref()
  logLineOf(ctx, 'info', `inbound door listening on ${DOOR_HOST}:${port} (profile ${profile}), discovery at ${file} and ${unifiedFile}`)
}

/**
 * Take the door down: close the listener, take this process's own discovery files back from both
 * locations (a foreign file under our name is left and named in one warn line); the next start is
 * a new door life.
 */
async function closeDoor(ctx: Context): Promise<void> {
  const held = active
  active = undefined
  if (held === undefined) return
  held.server.close()
  for (const entry of [
    { file: held.file, kind: DOOR_KIND },
    { file: held.unifiedFile, kind: UNIFIED_DOOR_KIND },
  ]) {
    ownFiles.delete(entry.file)
    const removed = await removeOwnDoorFile(entry.file, held.token, entry.kind)
    if (!removed) {
      logLineOf(ctx, 'warn', `the file at ${entry.file} no longer names this door's own discovery and was left in place`)
    }
  }
  logLineOf(ctx, 'info', `inbound door closed (port ${held.port}); discovery at ${held.file} and ${held.unifiedFile} taken back`)
}

/** What installing the door hands back: the readings a caller (and a test) takes, and the undo. */
export interface InstalledInboundDoor {
  /** The loopback port the door took, `undefined` while it is closed. */
  readonly portOf: () => number | undefined
  /** The bearer token in force, `undefined` while it is closed — the discovery file is where production learns it. */
  readonly tokenOf: () => string | undefined
  /** The discovery file's path, `undefined` while it is closed. */
  readonly fileOf: () => string | undefined
  /** The unified-door file's path (`<doors>/dsh-<pid>.json`), `undefined` while it is closed. */
  readonly unifiedFileOf: () => string | undefined
  /** Give this install's want back; the shared door closes when the last want is gone. */
  readonly dispose: () => void
}

/** The switch poll's cadence: low on purpose — a flip becomes live within one interval, and a timer this cheap is not a second door. */
export const DEFAULT_DOOR_POLL_MS = 2_000

/** What an install may tune; everything absent takes its factory answer. */
export interface InboundDoorDeps {
  /** How often the install re-reads the line's switch. Absent is {@link DEFAULT_DOOR_POLL_MS}. */
  readonly pollIntervalMs?: number
  /** The total time a `GET /models` query waits before answering `complete: false`. Absent is the host's own 6 s. */
  readonly modelsTimeoutMs?: number
}

/**
 * Arm the door behind the line's `inboundDoor` switch: open by factory (the switch's own default;
 * an explicit `false` is what closes it), hot on both edges, and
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
  /* Both discovery paths are settled when the switch is armed, not when the asynchronous start
   * reaches its write: the environment a test pinned for this install stays the one the files land
   * under even if the test's after-hook has already put the machine's switches back by then. */
  const legacyFile = doorFileOf()
  const unifiedFile = unifiedDoorFileOf()
  let counted = false
  const settle = (wanted: boolean): void => {
    if (wanted && !counted) {
      counted = true
      holders += 1
      void enqueue(() => openDoor(ctx, config, deps, legacyFile, unifiedFile)).catch((error: unknown) => {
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
    unifiedFileOf: () => active?.unifiedFile,
    dispose: () => {
      clearInterval(timer)
      if (typeof offVolatile === 'function') offVolatile()
      settle(false)
    },
  }
}
