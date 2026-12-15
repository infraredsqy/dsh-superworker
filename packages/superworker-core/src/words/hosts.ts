import { readdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pyIndented, run } from './out';

export interface HostCapability {
  readonly host: string;
  readonly pid: number;
  readonly port: number;
  readonly modelFormat: string | null;
  readonly modelExample: string | null;
  readonly defaultModel: string | null;
}

const PROBE_TIMEOUT_MS = 2000;

function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as { code?: string })?.code === 'EPERM';
  }
}

function loopbackGet(port: number, path: string, token: string): Promise<{ status: number; text: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        agent: false,
        headers: {
          authorization: `Bearer ${token}`,
        },
        timeout: PROBE_TIMEOUT_MS,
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

async function probeDoorRecord(
  record: Record<string, unknown> | null,
  expectedKind: string,
  fallbackHost: string,
): Promise<HostCapability | null> {
  if (record === null || record['kind'] !== expectedKind) return null;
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
  if (!pidIsAlive(pid)) return null;
  let health: { status: number; text: string };
  try {
    health = await loopbackGet(port, '/health', token);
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
  if (body['ok'] !== true || body['pid'] !== pid) return null;
  return {
    host: nonEmptyString(body['host']) ?? fallbackHost,
    pid,
    port,
    modelFormat: nonEmptyString(body['modelFormat']),
    modelExample: nonEmptyString(body['modelExample']),
    defaultModel: nonEmptyString(body['defaultModel']),
  };
}

type ProcessEnvLike = { readonly [name: string]: string | undefined };

async function probeAntigravityHost(home: string, env: ProcessEnvLike): Promise<HostCapability | null> {
  const explicit = nonEmptyString(env.SW_SIDECAR_DISCOVERY_FILE);
  const candidates = explicit !== null
    ? [explicit]
    : [
        join(home, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker', 'sidecar-discovery.json'),
        join(home, '.gemini', 'config', 'plugins', 'antigravity-superworker', 'data', 'sidecar-discovery.json'),
      ];
  for (const file of candidates) {
    const cap = await probeDoorRecord(await readJsonSafe(file), 'superworker-sidecar', 'antigravity');
    if (cap !== null) return cap;
  }
  return null;
}

async function probeDshHost(home: string, env: ProcessEnvLike): Promise<HostCapability | null> {
  const explicitFile = nonEmptyString(env.SW_DSH_DOOR_FILE);
  if (explicitFile !== null) {
    return probeDoorRecord(await readJsonSafe(explicitFile), 'superworker-dsh-door', 'dsh');
  }
  const explicitDir = nonEmptyString(env.SW_DSH_DOORS_DIR);
  const dshHome = nonEmptyString(env.DSH_HOME);
  const doorsDir = explicitDir ?? (dshHome !== null ? join(dshHome, 'superworker', 'doors') : join(home, '.dsh', 'superworker', 'doors'));
  let entries: string[];
  try {
    entries = (await readdir(doorsDir)).filter((name) => name.endsWith('.json'));
  } catch {
    return null;
  }
  const records: Array<{ startedAt: string; record: Record<string, unknown> }> = [];
  for (const name of entries) {
    const record = await readJsonSafe(join(doorsDir, name));
    if (record === null || record['kind'] !== 'superworker-dsh-door') continue;
    const startedAt = nonEmptyString(record['startedAt']) ?? '';
    records.push({ startedAt, record });
  }
  records.sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
  for (const { record } of records) {
    const cap = await probeDoorRecord(record, 'superworker-dsh-door', 'dsh');
    if (cap !== null) return cap;
  }
  return null;
}

export async function discoverOnlineHosts(
  homeDir?: string,
  env: ProcessEnvLike = process.env,
): Promise<HostCapability[]> {
  const home = homeDir ?? nonEmptyString(env.HOME) ?? nonEmptyString(env.USERPROFILE) ?? homedir();
  const results = await Promise.all([probeAntigravityHost(home, env), probeDshHost(home, env)]);
  return results.filter((item): item is HostCapability => item !== null);
}

export const hostsVerb = run('hosts', async (call) => {
  const { values, io } = call;
  const hosts = await discoverOnlineHosts(io.homeDir);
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
    if (h.modelFormat !== null) lines.push(`    modelFormat:  ${h.modelFormat}`);
    if (h.modelExample !== null) lines.push(`    modelExample: ${h.modelExample}`);
    lines.push(`    defaultModel: ${h.defaultModel ?? '(host default)'}`);
  }
  return { stdout: lines.join('\n') };
});
