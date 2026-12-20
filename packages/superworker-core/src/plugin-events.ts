import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { nowSeconds } from './clock';
import { isFileThere, isJsonObject, unlinkWithRetry } from './fs-helpers';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio';
import { withLedgerLock } from './ledgerlock';
import { pluginEventPath, recordPaths } from './paths';
import type { SecondsTimestamp } from './types';

/**
 * Per (cycle, plugin) latest degradation event: one machine-local slot under
 * `<record>/meta/plugin-events/<cycle>/<plugin>.json` that records the last time a plugin's
 * insert was skipped or fell back because its routed host answered no preflight. One slot per
 * pair, overwritten in place — never appended to — so repeated events only grow `count` and
 * refresh `at`, and the store stays bounded no matter how often a line closes.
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

/**
 * Overwrite the (cycle, plugin) slot with the latest degradation, incrementing `count` and
 * refreshing `at`; the kind may change between events, the slot is the same one either way.
 */
export async function recordPluginEvent(projectRoot: string, input: PluginEventInput): Promise<PluginEventRecord> {
  const paths = recordPaths(projectRoot);
  const file = pluginEventPath(paths, input.cycle, input.plugin);
  return withLedgerLock(paths, async () => {
    let prevCount = 0;
    try {
      const read = await readJsonFile(file);
      const existing = read.kind === 'present' ? parseEvent(read.value) : null;
      if (existing !== null) prevCount = existing.count;
    } catch {
      // Unreadable or missing previous event resets the counter cleanly.
    }
    const next: PluginEventRecord = {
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
      count: prevCount + 1,
      at: nowSeconds(),
    };
    await atomicWriteJson(file, next, jsonOptionsForRecord(file));
    return next;
  });
}

/**
 * Wash out one (cycle, plugin) slot — the auto-clear a clean trigger rides and the explicit
 * dismiss primitive a consumer calls. Fast-paths when no slot exists so a clean round takes no
 * ledger lock. The removal is the foundation's own (`unlinkWithRetry`): a brief Windows standoff
 * (EPERM/EBUSY) backs off and retries instead of throwing over a slot that is gone a moment later.
 */
export async function dismissPluginEvent(projectRoot: string, cycleId: string, plugin: string): Promise<void> {
  const paths = recordPaths(projectRoot);
  const file = pluginEventPath(paths, cycleId, plugin);
  if (!isFileThere(file)) return;
  await withLedgerLock(paths, async () => {
    await unlinkWithRetry(file);
  });
}

/**
 * Read every valid degradation-event slot under `<record>/meta/plugin-events/`, sorted by cycle
 * then plugin. Missing directories or corrupted individual files are skipped silently.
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
    let plugins: string[];
    try {
      plugins = (await readdir(join(paths.pluginEventsDir, cycle))).sort();
    } catch {
      // One unreadable cycle directory never breaks the reading of the rest.
      continue;
    }
    for (const name of plugins) {
      if (!name.endsWith(EVENT_SUFFIX)) continue;
      const plugin = name.slice(0, -EVENT_SUFFIX.length);
      if (plugin === '') continue;
      try {
        const read = await readJsonFile(pluginEventPath(paths, cycle, plugin));
        const parsed = read.kind === 'present' ? parseEvent(read.value) : null;
        if (parsed !== null) out.push(parsed);
      } catch {
        // One corrupted event file never breaks the reading of the rest.
      }
    }
  }
  return out;
}
