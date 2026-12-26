/**
 * The host half's own machine discovery: the door-record scan and the loopback `/health` and
 * `/models` probes, kept out of the engine package so the engine source never opens a socket — the
 * words layer answers the `hosts` word through the injected `WordsIO.hostsProbe` seam, and
 * `answerHandleOf` hands this implementation in. The shared record-location spellings come from the
 * engine's one path reader.
 */
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { isJsonObject, tryParseObject } from './try-parse.ts'
import { loopbackRequest, pidIsAlive } from './loopback.ts'
import {
  globalDoorsDir,
  legacyDshDoorsDir,
  sidecarDiscoveryPaths,
  type DiscoveredHost,
  type HostModel,
  type HostModelsReading,
  type HostsProbe,
  type ProbedHost,
} from 'superworker-core'

const PROBE_TIMEOUT_MS = 2000

export const CODEX_AUTH_FAILURE = 'host-auth-failed: Codex rejected the door token'

/** A `/models` query may wait for the host's own bounded listing (6 s) plus its own transport; 8 s tops it. */
const MODELS_TIMEOUT_MS = 8000

/** One probe's loopback URL: an IPv6 literal rides in brackets, the way a URL spells it. */
export function loopbackUrlOf(address: string, port: number, path: string): string {
  const host = address.includes(':') ? `[${address}]` : address
  return `http://${host}:${port}${path}`
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function loopbackAddressOf(value: unknown): string | null {
  const address = nonEmptyString(value)
  if (address === null) return null
  return address === '127.0.0.1' || address === '::1' || address === 'localhost' ? address : null
}

async function readJsonSafe(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    return tryParseObject(await readFile(filePath, 'utf8'))
  } catch {
    return null
  }
}

/** One door record as the scanner needs it, before its own `/health` is asked. */
interface DoorCandidate {
  readonly pid: number
  readonly port: number
  readonly token: string
  readonly address: string
  /** The host name the record itself carries when it is a name (not the loopback address). */
  readonly namedHost: string | null
  readonly startedAt: string
}

/**
 * One discovery record, read tolerantly: the kind is required only for the legacy locations, whose
 * shape was pinned before the unified directory existed; a record in the unified directory is judged
 * by the fields every door carries (`pid`, `port`, `token`), never by its host kind — that is what
 * lets a host this engine has never heard of join the scan without a core change.
 */
function candidateOf(
  record: Record<string, unknown> | null,
  requireKind: string | null,
  fallbackHost: string | null,
): DoorCandidate | null {
  if (record === null) return null
  if (requireKind !== null && record['kind'] !== requireKind) return null
  const pid = record['pid']
  const port = record['port']
  const token = record['token']
  if (
    typeof pid !== 'number' ||
    !Number.isInteger(pid) ||
    pid < 1 ||
    typeof port !== 'number' ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    typeof token !== 'string' ||
    token.length === 0
  ) {
    return null
  }
  const declaredAddress = loopbackAddressOf(record['address'])
  const legacyHost = loopbackAddressOf(record['host'])
  const address = declaredAddress ?? legacyHost ?? (record['address'] === undefined ? '127.0.0.1' : null)
  if (address === null) return null
  const recordHost = nonEmptyString(record['host'])
  const namedHost = recordHost !== null && legacyHost === null ? recordHost : null
  return {
    pid,
    port,
    token,
    address,
    namedHost: namedHost ?? fallbackHost,
    startedAt: nonEmptyString(record['startedAt']) ?? '',
  }
}

/**
 * The one reader of a default-model field: a bare word is the id itself (the label falls back to
 * it), and an object is read for its `id` and `label` (a missing label reads as the id), with the
 * object form's optional default effort beside them. Anything else — an array, a number, an object
 * without an id — states no default. The `/health` probe and the `/models` reading both ask it, so
 * the field cannot read two ways.
 */
function defaultModelOf(value: unknown): {
  readonly id: string
  readonly label: string
  readonly efforts?: readonly string[]
  readonly defaultEffort?: string
} | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    const id = nonEmptyString(value)
    return id === null ? null : { id, label: id }
  }
  if (!isJsonObject(value)) return null
  const held = value
  const id = nonEmptyString(held['id'])
  if (id === null) return null
  return {
    id,
    label: nonEmptyString(held['label']) ?? id,
    ...effortsOf(held['efforts']),
    ...defaultEffortOf(held['defaultEffort']),
  }
}

/** The reasoning-level words one metadata cell states, in the order it states them; absent when the cell is not a list of non-empty words. */
function effortsOf(value: unknown): { readonly efforts?: readonly string[] } {
  if (!Array.isArray(value)) return {}
  const efforts = value.map(nonEmptyString).filter((word): word is string => word !== null)
  return efforts.length > 0 ? { efforts } : {}
}

/** The one default-effort word a metadata cell states; absent when it is not a non-empty word. */
function defaultEffortOf(value: unknown): { readonly defaultEffort?: string } {
  const effort = nonEmptyString(value)
  return effort === null ? {} : { defaultEffort: effort }
}

/**
 * One probed host with the label (and the default effort, when /health states one) its default
 * model rode in on: `/health` may answer the default-model field as `{ id, label, defaultEffort }`,
 * or as the bare route id with the effort named beside it at the body's top level, and the degraded
 * `/models` reading owes that metadata back — not the id twice, and not a default effort dropped on
 * the way. The engine's `ProbedHost` carries the id alone (it is what the words layer prints), so
 * the label and the effort travel beside the capability, and only this half's degraded reading asks
 * for them.
 */
type LabeledProbedHost = ProbedHost & { readonly defaultModelLabel?: string; readonly defaultModelEffort?: string }

async function probeCandidate(candidate: DoorCandidate, codexDispatch = false): Promise<LabeledProbedHost | null> {
  if (!pidIsAlive(candidate.pid)) return null
  let health: { status: number; text: string }
  try {
    health = await loopbackRequest(loopbackUrlOf(candidate.address, candidate.port, '/health'), {
      token: candidate.token,
      timeoutMs: PROBE_TIMEOUT_MS,
    })
  } catch {
    return null
  }
  if (codexDispatch && (health.status === 401 || health.status === 403)) {
    throw new Error(CODEX_AUTH_FAILURE)
  }
  if (health.status !== 200) return null
  const body = tryParseObject(health.text)
  if (body === null) return null
  if (body['ok'] !== true || body['pid'] !== candidate.pid) return null
  if (codexDispatch && (
    body['protocolVersion'] !== '1' || body['host'] !== 'codex' ||
    !Array.isArray(body['capabilities']) || !body['capabilities'].includes('models')
  )) return null
  const host = nonEmptyString(body['host']) ?? candidate.namedHost
  if (host === null) return null
  // The one default-model reader (`defaultModelOf`): the id is what the capability carries, and
  // the label (and the stated default effort) ride beside the probed host (`LabeledProbedHost`)
  // for the degraded /models reading.
  const defaultModel = defaultModelOf(body['defaultModel'])
  /* The effort rides beside its model in either wire spelling: the object form names it inside the
   * cell, the bare-id form at the body's top level — the cell's own word wins, the loose one is
   * read only when the cell named none, and a body that names no model carries no effort at all. */
  const defaultModelEffort =
    defaultModel?.defaultEffort ??
    (defaultModel === null ? undefined : defaultEffortOf(body['defaultEffort']).defaultEffort)
  const capabilities = Array.isArray(body['capabilities'])
    ? (body['capabilities'] as unknown[]).map(nonEmptyString).filter((word): word is string => word !== null)
    : []
  const requireExplicitModel =
    typeof body['requireExplicitModel'] === 'boolean' ? (body['requireExplicitModel'] as boolean) : null
  return {
    capability: {
      host,
      pid: candidate.pid,
      port: candidate.port,
      modelFormat: nonEmptyString(body['modelFormat']),
      defaultModel: defaultModel?.id ?? null,
      capabilities,
      requireExplicitModel,
    },
    ...(defaultModel === null ? {} : { defaultModelLabel: defaultModel.label }),
    ...(defaultModelEffort === undefined ? {} : { defaultModelEffort }),
    token: candidate.token,
    address: candidate.address,
    startedAt: candidate.startedAt,
  }
}

type ProcessEnvLike = { readonly [name: string]: string | undefined }

async function jsonFilesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.json')).map((name) => join(dir, name))
  } catch {
    return []
  }
}

/** An open must identify exactly one live Codex door. Never probe other hosts or choose by recency. */
export async function codexDoor(homeDir?: string, env: ProcessEnvLike = process.env): Promise<ProbedHost> {
  const paths = await jsonFilesIn(globalDoorsDir(homeDir, env))
  const probes = await Promise.all(paths.map(async (path) => {
    const record = await readJsonSafe(path)
    if (record?.['host'] !== 'codex' || record['protocolVersion'] !== '1') return null
    const candidate = candidateOf(record, 'superworker-door', null)
    if (candidate === null || candidate.token.trim() === '' || !Number.isFinite(Date.parse(candidate.startedAt))) return null
    return probeCandidate(candidate, true)
  }))
  const doors = probes.filter((host): host is LabeledProbedHost => host !== null)
  if (doors.length === 0) throw new Error('host-offline: no verified Codex door. Start the shared Codex desktop entry.')
  if (doors.length > 1) throw new Error('codex-ambiguous: multiple Codex doors are live. Keep one shared desktop entry open.')
  const door = doors[0]!
  if (!door.capability.capabilities.includes('auto-start')) {
    throw new Error('codex-auto-start-required: update the shared Codex desktop to a version that starts the first turn')
  }
  return door
}

/**
 * Every door record this machine holds, from the unified directory plus the two legacy locations
 * (the old DSH door directory and the Antigravity sidecar discovery files). A record double-written
 * to both locations has the same pid, port and token, so that shape is folded once before any
 * `/health` request is made; the host/process/port key folds the rest after the probes.
 */
async function collectCandidates(home: string, homeDir: string | undefined, env: ProcessEnvLike): Promise<DoorCandidate[]> {
  const byIdentity = new Map<string, DoorCandidate>()
  const add = (candidate: DoorCandidate | null): void => {
    if (candidate === null) return
    const key = `${candidate.pid}:${candidate.port}:${candidate.token}`
    if (!byIdentity.has(key)) byIdentity.set(key, candidate)
  }

  // The one reader of the unified directory (`globalDoorsDir`), handed the env the caller injected:
  // the two switches it reads (`SW_DOORS_DIR`, `SUPERWORKER_HOME_DIR`) are spelled in `env.ts` alone.
  const unifiedDoorsDir = globalDoorsDir(homeDir, env)

  for (const file of await jsonFilesIn(unifiedDoorsDir)) {
    add(candidateOf(await readJsonSafe(file), null, null))
  }

  const explicitDshFile = nonEmptyString(env.SW_DSH_DOOR_FILE)
  if (explicitDshFile !== null) {
    add(candidateOf(await readJsonSafe(explicitDshFile), 'superworker-dsh-door', 'dsh'))
  } else {
    const explicitDshDir = nonEmptyString(env.SW_DSH_DOORS_DIR)
    const dshHome = nonEmptyString(env.DSH_HOME)
    // The legacy DSH door directory is the one spelling the host half's own door writer shares
    // (`legacyDshDoorsDir`); only the home under it differs by side — this reader takes the injected
    // env's DSH_HOME, else `<home>/.dsh`, while the writer pins this process's own home.
    const dshDoorsDir =
      explicitDshDir ?? legacyDshDoorsDir(dshHome !== null ? dshHome : join(home, '.dsh'))
    for (const file of await jsonFilesIn(dshDoorsDir)) {
      add(candidateOf(await readJsonSafe(file), 'superworker-dsh-door', 'dsh'))
    }
  }

  const explicitSidecar = nonEmptyString(env.SW_SIDECAR_DISCOVERY_FILE)
  const sidecarFiles =
    explicitSidecar !== null ? [explicitSidecar] : sidecarDiscoveryPaths(home)
  for (const file of sidecarFiles) {
    add(candidateOf(await readJsonSafe(file), 'superworker-sidecar', 'antigravity'))
  }

  return [...byIdentity.values()]
}

export async function discoverProbedHosts(
  homeDir?: string,
  env: ProcessEnvLike = process.env,
): Promise<ProbedHost[]> {
  const home = homeDir ?? nonEmptyString(env.HOME) ?? nonEmptyString(env.USERPROFILE) ?? homedir()
  const candidates = await collectCandidates(home, homeDir, env)
  const probed = (await Promise.all(candidates.map((candidate) => probeCandidate(candidate)))).filter(
    (item): item is ProbedHost => item !== null,
  )
  probed.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
  const seen = new Set<string>()
  const out: ProbedHost[] = []
  for (const host of probed) {
    const key = `${host.capability.host}:${host.capability.pid}:${host.capability.port}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(host)
  }
  return out
}

export async function discoverOnlineHosts(
  homeDir?: string,
  env: ProcessEnvLike = process.env,
): Promise<DiscoveredHost[]> {
  return (await discoverProbedHosts(homeDir, env)).map((host) => host.capability)
}

function modelsOf(value: unknown): HostModel[] {
  if (!Array.isArray(value)) return []
  const out: HostModel[] = []
  for (const entry of value as unknown[]) {
    if (!isJsonObject(entry)) continue
    const held = entry as Record<string, unknown>
    const id = nonEmptyString(held['id'])
    if (id === null) continue
    const group = nonEmptyString(held['group'])
    out.push({
      id,
      label: nonEmptyString(held['label']) ?? id,
      ...(group === null ? {} : { group }),
      ...effortsOf(held['efforts']),
      ...defaultEffortOf(held['defaultEffort']),
    })
  }
  return out
}

/**
 * Ask one host for its live model list, only that host. A host that does not serve `/models`
 * (or refuses the answer) degrades to what its `/health` already said: its default model and the
 * format hint, with `supported: false` and `complete: false`.
 */
export async function fetchHostModels(host: ProbedHost, timeoutMs: number = MODELS_TIMEOUT_MS): Promise<HostModelsReading> {
  const capability = host.capability
  /* The label and the stated default effort the probe stored beside the id (see
   * {@link LabeledProbedHost}): the degraded answer carries what /health said about this model,
   * not the id twice and not an effort dropped on the way. */
  const labeled = host as LabeledProbedHost
  const degraded = (detail: string): HostModelsReading => ({
    host: capability.host,
    supported: false,
    defaultModel:
      capability.defaultModel === null
        ? null
        : {
            id: capability.defaultModel,
            label: labeled.defaultModelLabel ?? capability.defaultModel,
            ...(labeled.defaultModelEffort === undefined ? {} : { defaultEffort: labeled.defaultModelEffort }),
          },
    models: [],
    complete: false,
    modelFormat: capability.modelFormat,
    requireExplicitModel: capability.requireExplicitModel,
    detail,
  })
  let answer: { status: number; text: string }
  try {
    answer = await loopbackRequest(loopbackUrlOf(host.address, capability.port, '/models'), {
      token: host.token,
      timeoutMs,
    })
  } catch (error) {
    return degraded(`GET /models did not answer: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (answer.status === 404) return degraded('the host does not implement GET /models')
  if (capability.host === 'codex' && (answer.status === 401 || answer.status === 403)) {
    return degraded(CODEX_AUTH_FAILURE)
  }
  if (answer.status !== 200) return degraded(`GET /models answered HTTP ${answer.status}`)
  /* This parse keeps its own try: invalid JSON and a non-object body are two different degraded
   * reasons on this wire, not one "nothing usable here". */
  let parsed: unknown
  try {
    parsed = JSON.parse(answer.text)
  } catch {
    return degraded('GET /models returned invalid JSON')
  }
  if (!isJsonObject(parsed)) return degraded('GET /models returned a non-object body')
  const body = parsed
  if (body['ok'] !== true) return degraded('GET /models refused the query')
  if (capability.host === 'codex' && (body['host'] !== 'codex' || body['protocolVersion'] !== '1')) {
    return degraded('GET /models returned an incompatible Codex catalog')
  }
  return {
    host: nonEmptyString(body['host']) ?? capability.host,
    supported: true,
    defaultModel: defaultModelOf(body['defaultModel']),
    models: modelsOf(body['models']),
    complete: body['complete'] === true,
    modelFormat: capability.modelFormat,
    requireExplicitModel: capability.requireExplicitModel,
  }
}

/**
 * The host half's own discovery probe: `answerHandleOf` injects this through `WordsIO.hostsProbe`
 * so the `hosts` word discovers through the host's implementation, never through an engine module.
 */
export const hostsProbe: HostsProbe = {
  discover: discoverProbedHosts,
  fetchModels: fetchHostModels,
}
