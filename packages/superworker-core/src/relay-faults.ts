import { readdir, rm } from 'node:fs/promises';
import { nowSeconds } from './clock';
import { isMissingPath } from './fs-helpers';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio';
import { withLedgerLock } from './ledgerlock';
import { recordPaths, relayFaultPath } from './paths';
import type { SecondsTimestamp } from './types';

/**
 * Per-node latest background relay fault: one ephemeral machine-local file under
 * `<record>/meta/relay-faults/<node>.json` that records why the last automated handoff or recovery
 * failed, without appending history or bloating `ideas.json` / `state.json`.
 */
export interface RelayFaultRecord {
  readonly v: 1;
  readonly node: string;
  readonly cycle: string;
  readonly code: string;
  readonly detail?: string;
  readonly source: string;
  readonly host?: string;
  readonly count: number;
  readonly at: SecondsTimestamp;
}

export interface RelayFaultInput {
  readonly node: string;
  readonly cycle: string;
  readonly code: string;
  readonly detail?: string;
  readonly source: string;
  readonly host?: string;
}

const FAULT_VERSION = 1;
const FAULT_SUFFIX = '.json';

function parseFault(raw: unknown, expectedNode?: string): RelayFaultRecord | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.v !== FAULT_VERSION) return null;
  const node = record.node;
  const cycle = record.cycle;
  const code = record.code;
  const source = record.source;
  const at = record.at;
  if (typeof node !== 'string' || node === '') return null;
  if (expectedNode !== undefined && node !== expectedNode) return null;
  if (typeof cycle !== 'string' || cycle === '') return null;
  if (typeof code !== 'string' || code === '') return null;
  if (typeof source !== 'string' || source === '') return null;
  if (typeof at !== 'string' || at === '') return null;
  const count = typeof record.count === 'number' && Number.isInteger(record.count) && record.count > 0 ? record.count : 1;
  return {
    v: FAULT_VERSION,
    node,
    cycle,
    code,
    ...(typeof record.detail === 'string' && record.detail !== '' ? { detail: record.detail } : {}),
    source,
    ...(typeof record.host === 'string' && record.host !== '' ? { host: record.host } : {}),
    count,
    at: at as SecondsTimestamp,
  };
}

/**
 * Overwrite the node's single relay-fault slot with the latest failure, incrementing `count`.
 */
export async function recordRelayFault(projectRoot: string, input: RelayFaultInput): Promise<RelayFaultRecord> {
  const paths = recordPaths(projectRoot);
  const file = relayFaultPath(paths, input.node);
  return withLedgerLock(paths, async () => {
    let prevCount = 0;
    try {
      const read = await readJsonFile(file);
      const existing = read.kind === 'present' ? parseFault(read.value, input.node) : null;
      if (existing !== null) prevCount = existing.count;
    } catch {
      // Unreadable or missing previous fault resets the counter cleanly.
    }
    const next: RelayFaultRecord = {
      v: FAULT_VERSION,
      node: input.node,
      cycle: input.cycle,
      code: input.code,
      ...(input.detail !== undefined && input.detail !== '' ? { detail: input.detail } : {}),
      source: input.source,
      ...(input.host !== undefined && input.host !== '' ? { host: input.host } : {}),
      count: prevCount + 1,
      at: nowSeconds(),
    };
    await atomicWriteJson(file, next, jsonOptionsForRecord(file));
    return next;
  });
}

/**
 * Wash out the node's relay-fault slot once a dispatch succeeds or the node settles.
 * Fast-paths when no fault file exists so normal dispatches take no ledger lock.
 */
export async function clearRelayFault(projectRoot: string, nodeId: string): Promise<void> {
  const paths = recordPaths(projectRoot);
  const file = relayFaultPath(paths, nodeId);
  if (isMissingPath(file)) return;
  await withLedgerLock(paths, async () => {
    await rm(file, { force: true });
  });
}

/**
 * Read every valid relay-fault file under `<record>/meta/relay-faults/`, keyed by node id.
 * Missing directories or corrupted individual files are skipped silently.
 */
export async function readRelayFaults(projectRoot: string): Promise<Record<string, RelayFaultRecord>> {
  const paths = recordPaths(projectRoot);
  let entries: string[];
  try {
    entries = await readdir(paths.relayFaultsDir);
  } catch {
    return {};
  }
  const out: Record<string, RelayFaultRecord> = {};
  for (const name of entries.sort()) {
    if (!name.endsWith(FAULT_SUFFIX)) continue;
    const nodeId = name.slice(0, -FAULT_SUFFIX.length);
    if (nodeId === '') continue;
    try {
      const read = await readJsonFile(relayFaultPath(paths, nodeId));
      const parsed = read.kind === 'present' ? parseFault(read.value, nodeId) : null;
      if (parsed !== null) out[nodeId] = parsed;
    } catch {
      // One corrupted fault file never breaks the reading of the rest.
    }
  }
  return out;
}
