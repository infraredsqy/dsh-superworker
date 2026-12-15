import { readdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { globalDoorsDir } from '../paths';
import { pyIndented, run } from './out';

/** One online host, read off its own `/health` self-description. */
export interface HostCapability {
  readonly host: string;
  readonly pid: number;
  readonly port: number;
  readonly modelFormat: string | null;
  readonly modelExample: string | null;
  readonly defaultModel: string | null;
  /** The capabilities the host advertises in `/health`; an empty list means it named none. */
  readonly capabilities: readonly string[];
  /** Whether the host refuses an open that names no model; `null` when the host states neither way. */
  readonly requireExplicitModel: boolean | null;
}

/** One model route a host lists for its `/models` query. */
export interface HostModel {
  readonly id: string;
  readonly label: string;
  readonly group?: string;
}

/** The answer of one targeted `GET /models` query, or its graceful fallback when the host lacks it. */
export interface HostModelsReading {
  readonly host: string;
  /** Whether the host served `/models`; `false` is the degraded reading built off `/health`. */
  readonly supported: boolean;
  readonly defaultModel: { readonly id: string; readonly label: string } | null;
  readonly models: readonly HostModel[];
  readonly complete: boolean;
  readonly modelFormat: string | null;
  readonly modelExample: string | null;
  readonly requireExplicitModel: boolean | null;
  /** Why the degraded answer was taken, when `/models` itself did not answer. */
  readonly detail?: string;
}

const PROBE_TIMEOUT_MS = 2000;

/** A `/models` query may wait for the host's own bounded listing (6 s) plus its own transport; 8 s tops it. */
const MODELS_TIMEOUT_MS = 8000;

function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string })?.code === 'EPERM';
  }
}

function loopbackGet(
  address: string,
  port: number,
  path: string,
  token: string,
  timeoutMs: number = PROBE_TIMEOUT_MS,
): Promise<{ status: number; text: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = http.request(
      {
        host: address,
        port,
        path,
        method: 'GET',
        agent: false,
        headers: {
          authorization: `Bearer ${token}`,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: string[] = [];
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => chunks.push(chunk));
        res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, text: chunks.join('') }));
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function loopbackAddressOf(value: unknown): string | null {
  const address = nonEmptyString(value);
  if (address === null) return null;
  return address === '127.0.0.1' || address === '::1' || address === 'localhost' ? address : null;
}

async function readJsonSafe(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** One door record as the scanner needs it, before its own `/health` is asked. */
interface DoorCandidate {
  readonly pid: number;
  readonly port: number;
  readonly token: string;
  readonly address: string;
  /** The host name the record itself carries when it is a name (not the loopback address). */
  readonly namedHost: string | null;
  readonly startedAt: string;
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
  if (record === null) return null;
  if (requireKind !== null && record['kind'] !== requireKind) return null;
  const pid = record['pid'];
  const port = record['port'];
  const token = record['token'];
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
    return null;
  }
  const declaredAddress = loopbackAddressOf(record['address']);
  const legacyHost = loopbackAddressOf(record['host']);
  const address = declaredAddress ?? legacyHost ?? (record['address'] === undefined ? '127.0.0.1' : null);
  if (address === null) return null;
  const recordHost = nonEmptyString(record['host']);
  const namedHost = recordHost !== null && legacyHost === null ? recordHost : null;
  return {
    pid,
    port,
    token,
    address,
    namedHost: namedHost ?? fallbackHost,
    startedAt: nonEmptyString(record['startedAt']) ?? '',
  };
}

/** One candidate after its own `/health` answered: the capability, and the credential it needs for `/models`. */
interface ProbedHost {
  readonly capability: HostCapability;
  readonly token: string;
  readonly address: string;
  readonly startedAt: string;
}

async function probeCandidate(candidate: DoorCandidate): Promise<ProbedHost | null> {
  if (!pidIsAlive(candidate.pid)) return null;
  let health: { status: number; text: string };
  try {
    health = await loopbackGet(candidate.address, candidate.port, '/health', candidate.token);
  } catch {
    return null;
  }
  if (health.status !== 200) return null;
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(health.text) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    body = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (body['ok'] !== true || body['pid'] !== candidate.pid) return null;
  const host = nonEmptyString(body['host']) ?? candidate.namedHost;
  if (host === null) return null;
  const rawDefault = body['defaultModel'];
  const defaultModel =
    nonEmptyString(rawDefault) ??
    (rawDefault !== null && typeof rawDefault === 'object' && !Array.isArray(rawDefault)
      ? nonEmptyString((rawDefault as Record<string, unknown>)['id'])
      : null);
  const capabilities = Array.isArray(body['capabilities'])
    ? (body['capabilities'] as unknown[]).map(nonEmptyString).filter((word): word is string => word !== null)
    : [];
  const requireExplicitModel =
    typeof body['requireExplicitModel'] === 'boolean' ? (body['requireExplicitModel'] as boolean) : null;
  return {
    capability: {
      host,
      pid: candidate.pid,
      port: candidate.port,
      modelFormat: nonEmptyString(body['modelFormat']),
      modelExample: nonEmptyString(body['modelExample']),
      defaultModel,
      capabilities,
      requireExplicitModel,
    },
    token: candidate.token,
    address: candidate.address,
    startedAt: candidate.startedAt,
  };
}

type ProcessEnvLike = { readonly [name: string]: string | undefined };

async function jsonFilesIn(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => name.endsWith('.json')).map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/**
 * Every door record this machine holds, from the unified directory plus the two legacy locations
 * (the old DSH door directory and the Antigravity sidecar discovery files). A record double-written
 * to both locations has the same pid, port and token, so that shape is folded once before any
 * `/health` request is made; the host/process/port key folds the rest after the probes.
 */
async function collectCandidates(home: string, homeDir: string | undefined, env: ProcessEnvLike): Promise<DoorCandidate[]> {
  const byIdentity = new Map<string, DoorCandidate>();
  const add = (candidate: DoorCandidate | null): void => {
    if (candidate === null) return;
    const key = `${candidate.pid}:${candidate.port}:${candidate.token}`;
    if (!byIdentity.has(key)) byIdentity.set(key, candidate);
  };

  const unifiedDoorsDir =
    env === process.env
      ? globalDoorsDir(homeDir)
      : nonEmptyString(env.SW_DOORS_DIR) ??
        join(homeDir ?? nonEmptyString(env.SUPERWORKER_HOME_DIR) ?? home, '.superworker', 'doors');

  for (const file of await jsonFilesIn(unifiedDoorsDir)) {
    add(candidateOf(await readJsonSafe(file), null, null));
  }

  const explicitDshFile = nonEmptyString(env.SW_DSH_DOOR_FILE);
  if (explicitDshFile !== null) {
    add(candidateOf(await readJsonSafe(explicitDshFile), 'superworker-dsh-door', 'dsh'));
  } else {
    const explicitDshDir = nonEmptyString(env.SW_DSH_DOORS_DIR);
    const dshHome = nonEmptyString(env.DSH_HOME);
    const dshDoorsDir =
      explicitDshDir ?? (dshHome !== null ? join(dshHome, 'superworker', 'doors') : join(home, '.dsh', 'superworker', 'doors'));
    for (const file of await jsonFilesIn(dshDoorsDir)) {
      add(candidateOf(await readJsonSafe(file), 'superworker-dsh-door', 'dsh'));
    }
  }

  const explicitSidecar = nonEmptyString(env.SW_SIDECAR_DISCOVERY_FILE);
  const sidecarFiles =
    explicitSidecar !== null
      ? [explicitSidecar]
      : [
          join(home, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker', 'sidecar-discovery.json'),
          join(home, '.gemini', 'config', 'plugins', 'antigravity-superworker', 'data', 'sidecar-discovery.json'),
        ];
  for (const file of sidecarFiles) {
    add(candidateOf(await readJsonSafe(file), 'superworker-sidecar', 'antigravity'));
  }

  return [...byIdentity.values()];
}

async function discoverProbedHosts(
  homeDir?: string,
  env: ProcessEnvLike = process.env,
): Promise<ProbedHost[]> {
  const home = homeDir ?? nonEmptyString(env.HOME) ?? nonEmptyString(env.USERPROFILE) ?? homedir();
  const candidates = await collectCandidates(home, homeDir, env);
  const probed = (await Promise.all(candidates.map((candidate) => probeCandidate(candidate)))).filter(
    (item): item is ProbedHost => item !== null,
  );
  probed.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
  const seen = new Set<string>();
  const out: ProbedHost[] = [];
  for (const host of probed) {
    const key = `${host.capability.host}:${host.capability.pid}:${host.capability.port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(host);
  }
  return out;
}

export async function discoverOnlineHosts(
  homeDir?: string,
  env: ProcessEnvLike = process.env,
): Promise<HostCapability[]> {
  return (await discoverProbedHosts(homeDir, env)).map((host) => host.capability);
}

function defaultModelOf(value: unknown): { readonly id: string; readonly label: string } | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const id = nonEmptyString(value);
    return id === null ? null : { id, label: id };
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const held = value as Record<string, unknown>;
  const id = nonEmptyString(held['id']);
  if (id === null) return null;
  return { id, label: nonEmptyString(held['label']) ?? id };
}

function modelsOf(value: unknown): HostModel[] {
  if (!Array.isArray(value)) return [];
  const out: HostModel[] = [];
  for (const entry of value as unknown[]) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const held = entry as Record<string, unknown>;
    const id = nonEmptyString(held['id']);
    if (id === null) continue;
    const group = nonEmptyString(held['group']);
    out.push({
      id,
      label: nonEmptyString(held['label']) ?? id,
      ...(group === null ? {} : { group }),
    });
  }
  return out;
}

/**
 * Ask one host for its live model list, only that host. A host that does not serve `/models`
 * (or refuses the answer) degrades to what its `/health` already said: its default model and the
 * format hint, with `supported: false` and `complete: false`.
 */
export async function fetchHostModels(host: ProbedHost, timeoutMs: number = MODELS_TIMEOUT_MS): Promise<HostModelsReading> {
  const capability = host.capability;
  const degraded = (detail: string): HostModelsReading => ({
    host: capability.host,
    supported: false,
    defaultModel: capability.defaultModel === null ? null : { id: capability.defaultModel, label: capability.defaultModel },
    models: [],
    complete: false,
    modelFormat: capability.modelFormat,
    modelExample: capability.modelExample,
    requireExplicitModel: capability.requireExplicitModel,
    detail,
  });
  let answer: { status: number; text: string };
  try {
    answer = await loopbackGet(host.address, capability.port, '/models', host.token, timeoutMs);
  } catch (error) {
    return degraded(`GET /models did not answer: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (answer.status === 404) return degraded('the host does not implement GET /models');
  if (answer.status !== 200) return degraded(`GET /models answered HTTP ${answer.status}`);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(answer.text) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return degraded('GET /models returned a non-object body');
    body = parsed as Record<string, unknown>;
  } catch {
    return degraded('GET /models returned invalid JSON');
  }
  if (body['ok'] !== true) return degraded('GET /models refused the query');
  return {
    host: nonEmptyString(body['host']) ?? capability.host,
    supported: true,
    defaultModel: defaultModelOf(body['defaultModel']),
    models: modelsOf(body['models']),
    complete: body['complete'] === true,
    modelFormat: capability.modelFormat,
    modelExample: capability.modelExample,
    requireExplicitModel: capability.requireExplicitModel,
  };
}

function hostLines(host: HostCapability, lines: string[], indent: string): void {
  if (host.modelFormat !== null) lines.push(`${indent}modelFormat:  ${host.modelFormat}`);
  if (host.modelExample !== null) lines.push(`${indent}modelExample: ${host.modelExample}`);
  lines.push(`${indent}defaultModel: ${host.defaultModel ?? '(host default)'}`);
  if (host.capabilities.length > 0) lines.push(`${indent}capabilities: ${host.capabilities.join(', ')}`);
  if (host.requireExplicitModel !== null) {
    lines.push(`${indent}requireExplicitModel: ${host.requireExplicitModel}`);
  }
}

function modelLabelOf(model: { readonly id: string; readonly label: string }): string {
  return model.label === model.id ? model.id : `${model.label} (${model.id})`;
}

export const hostsVerb = run('hosts', async (call) => {
  const { values, io } = call;
  const probed = await discoverProbedHosts(io.homeDir);
  const hosts = probed.map((entry) => entry.capability);
  const wanted = typeof values.models === 'string' && values.models.trim().length > 0 ? values.models.trim() : undefined;

  if (wanted !== undefined) {
    const target = probed.find((entry) => entry.capability.host === wanted);
    if (target === undefined) {
      if (values.json === true) {
        return { stdout: pyIndented({ hosts: [], models: null }) };
      }
      return { stdout: `no online host named ${wanted} was discovered on this machine.` };
    }
    const reading = await fetchHostModels(target);
    if (values.json === true) {
      return { stdout: pyIndented({ hosts: [target.capability], models: reading }) };
    }
    const lines: string[] = [`Online host ${target.capability.host} (pid ${target.capability.pid}, port ${target.capability.port}):`];
    hostLines(target.capability, lines, '  ');
    if (reading.supported) {
      lines.push('  models:');
      if (reading.models.length === 0) lines.push('    (no models reported)');
      for (const model of reading.models) {
        lines.push(`    ${model.id}  ${model.label}${model.group === undefined ? '' : `  [${model.group}]`}`);
      }
      if (reading.defaultModel !== null) lines.push(`  defaultModel: ${modelLabelOf(reading.defaultModel)}`);
      lines.push(`  complete: ${reading.complete}`);
    } else {
      lines.push('  models: unavailable (falling back to /health)');
      if (reading.detail !== undefined) lines.push(`  detail: ${reading.detail}`);
      if (reading.defaultModel !== null) lines.push(`  defaultModel: ${modelLabelOf(reading.defaultModel)}`);
      if (reading.modelFormat !== null) lines.push(`  modelFormat: ${reading.modelFormat}`);
      if (reading.modelExample !== null) lines.push(`  modelExample: ${reading.modelExample}`);
    }
    return { stdout: lines.join('\n') };
  }

  if (values.json === true) {
    return { stdout: pyIndented({ hosts }) };
  }
  if (hosts.length === 0) {
    return {
      stdout: 'no online superworker hosts discovered on this machine.',
    };
  }
  const lines: string[] = ['Online hosts:'];
  for (const h of hosts) {
    lines.push(`  ${h.host}  (pid ${h.pid}, port ${h.port})`);
    hostLines(h, lines, '    ');
  }
  return { stdout: lines.join('\n') };
});
