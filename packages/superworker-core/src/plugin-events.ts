import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nowSeconds } from './clock';
import { isJsonObject } from './fs-helpers';
import { pluginEventPath, recordPaths } from './paths';
import { clearSlot, readSlotDir, recordSlot } from './slot-store';
import type { SlotRecord } from './slot-store';
import type { SecondsTimestamp } from './types';

/**
 * Per (cycle, plugin) latest degradation event: one machine-local slot under
 * `<record>/meta/plugin-events/<cycle>/<plugin>.json` that records the last time a plugin's
 * insert was skipped or fell back because its routed host answered no preflight. One slot per
 * pair, overwritten in place — never appended to — so repeated events only grow `count` and
 * refresh `at`, and the store stays bounded no matter how often a line closes. This module keeps
 * the record's shape and its parse; the disk protocol — lock, read → count+1 → atomic write,
 * fast-path clear, skip-corrupted enumeration — is the slot store's one reading (`slot-store.ts`).
 *
 * A degradation is not a dispatch fault: it never enters `meta/relay-faults/`. It rides its own
 * store so a notification consumer later has a clean data plane, and the fields are closed —
 * no `why`, no prose of any kind; the recognizable WARNING line on the round's warnings stays
 * the human-facing account.
 *
 * A slot washes out on its own when the same plugin next triggers cleanly in the same cycle
 * (the caller dismisses it after a landing that needed no degradation), and a consumer may
 * dismiss it explicitly.
 */
export interface PluginEventRecord {
  readonly v: 1;
  readonly kind: 'skipped' | 'fallback';
  readonly cycle: string;
  readonly plugin: string;
  /** The host the plugin's route named — the one that was offline. */
  readonly targetHost: string;
  /** Where the node really opens; a fallback's cell, never a skip's. */
  readonly actualHost?: string;
  readonly reason: 'host_offline';
  /** The node whose close asked this offer (the drain seam: the first sink it hangs behind). */
  readonly node: string;
  readonly count: number;
  readonly at: SecondsTimestamp;
}

export interface PluginEventInput {
  readonly kind: 'skipped' | 'fallback';
  readonly cycle: string;
  readonly plugin: string;
  readonly targetHost: string;
  readonly actualHost?: string;
  readonly node: string;
}

const EVENT_VERSION = 1;
const EVENT_SUFFIX = '.json';

function parseEvent(raw: unknown): PluginEventRecord | null {
  if (!isJsonObject(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.v !== EVENT_VERSION) return null;
  const kind = record.kind;
  const cycle = record.cycle;
  const plugin = record.plugin;
  const targetHost = record.targetHost;
  const reason = record.reason;
  const node = record.node;
  const at = record.at;
  if (kind !== 'skipped' && kind !== 'fallback') return null;
  if (typeof cycle !== 'string' || cycle === '') return null;
  if (typeof plugin !== 'string' || plugin === '') return null;
  if (typeof targetHost !== 'string' || targetHost === '') return null;
  if (reason !== 'host_offline') return null;
  if (typeof node !== 'string') return null;
  if (typeof at !== 'string' || at === '') return null;
  // `actualHost` belongs to a fallback alone: a skip carrying one is not this record's shape.
  const actualHost = typeof record.actualHost === 'string' && record.actualHost !== '' ? record.actualHost : undefined;
  if (kind === 'skipped' && actualHost !== undefined) return null;
  const count = typeof record.count === 'number' && Number.isInteger(record.count) && record.count > 0 ? record.count : 1;
  return {
    v: EVENT_VERSION,
    kind,
    cycle,
    plugin,
    targetHost,
    ...(actualHost === undefined ? {} : { actualHost }),
    reason: 'host_offline',
    node,
    count,
    at: at as SecondsTimestamp,
  };
}

/** The slot record view the shared write primitive grows: the event's own counter. */
type EventSlot = PluginEventRecord & SlotRecord;

/**
 * Overwrite the (cycle, plugin) slot with the latest degradation, incrementing `count` and
 * refreshing `at`; the kind may change between events, the slot is the same one either way. The
 * ledger lock, the counter read and the atomic landing are the slot store's one protocol.
 */
export async function recordPluginEvent(projectRoot: string, input: PluginEventInput): Promise<PluginEventRecord> {
  const paths = recordPaths(projectRoot);
  const file = pluginEventPath(paths, input.cycle, input.plugin);
  return recordSlot<EventSlot>(
    paths,
    file,
    parseEvent,
    (previousCount) => ({
      v: EVENT_VERSION,
      kind: input.kind,
      cycle: input.cycle,
      plugin: input.plugin,
      targetHost: input.targetHost,
      ...(input.kind === 'fallback' && input.actualHost !== undefined && input.actualHost !== ''
        ? { actualHost: input.actualHost }
        : {}),
      reason: 'host_offline',
      node: input.node,
      count: previousCount + 1,
      at: nowSeconds(),
    }),
  );
}

/**
 * Wash out one (cycle, plugin) slot — the auto-clear a clean trigger rides and the explicit
 * dismiss primitive a consumer calls. The fast path and the locked removal are the slot store's
 * clear (`clearSlot`): a clean round takes no ledger lock, and the removal is the foundation's
 * own retry protocol.
 */
export async function dismissPluginEvent(projectRoot: string, cycleId: string, plugin: string): Promise<void> {
  const paths = recordPaths(projectRoot);
  await clearSlot(paths, pluginEventPath(paths, cycleId, plugin));
}

/**
 * Read every valid degradation-event slot under `<record>/meta/plugin-events/`, sorted by cycle
 * then plugin. Missing directories or corrupted individual files are skipped silently. The
 * per-cycle directory reading is the slot store's enumeration; this loop is only the store's
 * second axis (one directory of slots per cycle).
 */
export async function readPluginEvents(projectRoot: string): Promise<PluginEventRecord[]> {
  const paths = recordPaths(projectRoot);
  let cycles: string[];
  try {
    cycles = (await readdir(paths.pluginEventsDir)).sort();
  } catch {
    return [];
  }
  const out: PluginEventRecord[] = [];
  for (const cycle of cycles) {
    // One unreadable cycle directory reads as empty (`readSlotDir`), never breaks the rest.
    const events = await readSlotDir(join(paths.pluginEventsDir, cycle), EVENT_SUFFIX, parseEvent);
    out.push(...events);
  }
  return out;
}
