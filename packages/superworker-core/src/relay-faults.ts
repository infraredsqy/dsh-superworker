import { nowSeconds } from './clock';
import { isJsonObject, messageOf } from './fs-helpers';
import { short } from './graph';
import { recordPaths, relayFaultPath } from './paths';
import { clearSlot, readSlotDir, recordSlot } from './slot-store';
import type { SlotRecord } from './slot-store';
import type { SecondsTimestamp } from './types';

/**
 * Per-node latest background relay fault: one ephemeral machine-local file under
 * `<record>/meta/relay-faults/<node>.json` that records why the last automated handoff or recovery
 * failed, without appending history or bloating `ideas.json` / `state.json`. This module keeps the
 * record's shape and its parse; the disk protocol — lock, read → count+1 → atomic write, fast-path
 * clear, skip-corrupted enumeration — is the slot store's one reading (`slot-store.ts`).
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
  /**
   * The failure's account, as the caller has it. The writer flattens this to one line (every
   * newline and control/whitespace run becomes one space) and hard-truncates it, so a stack or
   * a page of prose can never ride into the slot — whoever calls, one shape lands.
   */
  readonly detail?: string;
  readonly source: string;
  readonly host?: string;
}

const FAULT_VERSION = 1;
const FAULT_SUFFIX = '.json';

/** The hard ceiling of one relay-fault `detail` line: beyond this the account is cut, not kept. */
export const RELAY_FAULT_DETAIL_LIMIT = 240;

/**
 * The one shape a `detail` lands in: flattened to a single line — every newline, control
 * character or whitespace run collapsed to one space — then hard-truncated to the limit.
 */
export function flattenRelayFaultDetail(detail: string): string {
  const flat = detail.replace(/[\p{C}\s]+/gu, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > RELAY_FAULT_DETAIL_LIMIT ? chars.slice(0, RELAY_FAULT_DETAIL_LIMIT).join('') : flat;
}

function parseFault(raw: unknown, expectedNode?: string): RelayFaultRecord | null {
  if (!isJsonObject(raw)) return null;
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

/** The slot record view the shared write primitive grows: the fault's own counter. */
type FaultSlot = RelayFaultRecord & SlotRecord;

/**
 * Overwrite the node's single relay-fault slot with the latest failure, incrementing `count`.
 * The ledger lock, the counter read and the atomic landing are the slot store's one protocol.
 */
export async function recordRelayFault(projectRoot: string, input: RelayFaultInput): Promise<RelayFaultRecord> {
  const paths = recordPaths(projectRoot);
  const file = relayFaultPath(paths, input.node);
  const detail = input.detail === undefined ? undefined : flattenRelayFaultDetail(input.detail);
  return recordSlot<FaultSlot>(
    paths,
    file,
    (raw) => parseFault(raw, input.node),
    (previousCount) => ({
      v: FAULT_VERSION,
      node: input.node,
      cycle: input.cycle,
      code: input.code,
      ...(detail === undefined || detail === '' ? {} : { detail }),
      source: input.source,
      ...(input.host !== undefined && input.host !== '' ? { host: input.host } : {}),
      count: previousCount + 1,
      at: nowSeconds(),
    }),
  );
}

/**
 * Wash out the node's relay-fault slot once a dispatch succeeds or the node settles. Fast-paths
 * when no fault file exists so normal dispatches take no ledger lock; the removal is the slot
 * store's clear (the foundation's `unlinkWithRetry` under the ledger lock).
 */
export async function clearRelayFault(projectRoot: string, nodeId: string): Promise<void> {
  const paths = recordPaths(projectRoot);
  await clearSlot(paths, relayFaultPath(paths, nodeId));
}

/**
 * The wash a success rides, in its never-failing spelling: a clear the disk refuses (a brief
 * Windows standoff past the retry cadence) folds into one WARNING line on the warnings the caller
 * is already carrying — the slot is machine-local observability beside the receipt or the settled
 * record, never a failure of the call that succeeded, and the next clean trigger of the same node
 * washes it. The one construction behind the dispatch's wash and the settle's, so a wording change
 * lands once.
 */
export async function washRelayFault(root: string, nodeId: string, warnings: string[]): Promise<void> {
  try {
    await clearRelayFault(root, nodeId);
  } catch (error) {
    warnings.push(`WARNING: relay fault clear for ${short(nodeId)} failed: ${messageOf(error)}`);
  }
}

/**
 * Read every valid relay-fault file under `<record>/meta/relay-faults/`, keyed by node id.
 * Missing directories or corrupted individual files are skipped silently.
 */
export async function readRelayFaults(projectRoot: string): Promise<Record<string, RelayFaultRecord>> {
  const paths = recordPaths(projectRoot);
  const faults = await readSlotDir(paths.relayFaultsDir, FAULT_SUFFIX, parseFault);
  const out: Record<string, RelayFaultRecord> = {};
  for (const fault of faults) out[fault.node] = fault;
  return out;
}
