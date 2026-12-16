/**
 * The state ledger's record-layer primitives: the one reading and writing of `state.json` and the
 * claim readers every consumer shares. This module keeps only record-shape dependencies (errors,
 * record IO, paths, frozen types) — the settings chain and the cycles verbs both depend on it, and
 * it depends on neither: the settings chain no longer imports the cycles verbs, the cycles verbs
 * depend one way on the settings chain, and no module cycle remains.
 *
 * - the whole document is carried through (`data`), and its `cycles` table is normalized into line
 *   records in place: a missing or non-list table is empty, and an entry that is not a line record
 *   is dropped, so a hand-edited or half-merged record cannot crash one reader while another looks
 *   past it. A document whose top level is not a JSON object is refused, never read as empty.
 * - the claim readers accept both on-disk roster shapes: the canonical `[{ id, since }]` and the
 *   old bare id string, read as `since: null`.
 */

import { RecordError } from './errors.ts';
import { isJsonObject } from './fs-helpers.ts';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio.ts';
import type { RecordPaths } from './paths.ts';
import type { CycleHolding, CycleRecord } from './types.ts';

/** The reading of state.json the whole engine shares: the whole document, and its `cycles` table normalized into line records. */
export interface StateLedger {
  data: Record<string, unknown>;
  cycles: CycleRecord[];
}

function isCycleRecord(value: unknown): value is CycleRecord {
  return isJsonObject(value);
}

/**
 * The one reading of state.json — the record tree's lines table — for the whole engine: the cycles
 * verbs and the settings chain both ask it, so "where the table is, how an entry is recognized, what
 * a bad shape reads as" is written here once.
 *
 * The whole document is handed back (the lines own only the `cycles` table, every other top-level key
 * is carried back as it was), and the table is normalized in place: a missing or non-list `cycles` is
 * an empty table, and entries that are not line records are dropped — which keeps a hand-edited table
 * from crashing one reader while the other looks past it.
 *
 * One shape is refused rather than normalized: a document whose top level is not a JSON object is not
 * a record at all. Reading it as an empty table would hand every reader "nothing is held", and a reader
 * that acts on that (the temp sweep) would delete what a line holds — so the gate is here, once.
 */
export async function readStateLedger(paths: RecordPaths): Promise<StateLedger> {
  const read = await readJsonFile(paths.stateJson, 'state.json');
  const document = read.kind === 'present' ? read.value : {};
  if (!isJsonObject(document)) {
    throw new RecordError(
      'parse_failure',
      paths.stateJson,
      'state.json is not an object with a cycles list; refusing to read it as a record',
    );
  }
  const data = document as Record<string, unknown>;
  if (!Array.isArray(data.cycles)) data.cycles = [];
  const table = data.cycles as unknown[];
  for (let index = table.length - 1; index >= 0; index -= 1) {
    if (!isCycleRecord(table[index])) table.splice(index, 1);
  }
  return { data, cycles: table as CycleRecord[] };
}

/** One line by exact id — never a prefix guess for the caller; not on the table answers `undefined`. */
export function findCycleRecord(ledger: StateLedger, cycleId: string): CycleRecord | undefined {
  return ledger.cycles.find((record) => record.id === cycleId);
}

/**
 * Find one line by the exact id the caller named, and refuse `cycle_not_found` when the account does
 * not hold it — the one finding-and-refusing for every caller that names a line: the cycles verbs, the
 * settings chain's cycle layer and the conductor's line reader. The code is the error table's; the
 * sentence is written here, once, so one absence has one answer wherever a caller meets it.
 */
export function cycleRecordOrRefuse(paths: RecordPaths, ledger: StateLedger, cycleId: string): CycleRecord {
  const record = findCycleRecord(ledger, cycleId);
  if (record === undefined) {
    throw new RecordError('cycle_not_found', paths.stateJson, `cycle "${cycleId}" not found in state.json`);
  }
  return record;
}

/**
 * Write state.json back: the whole document as it was, only the lines table changed, in construction
 * order (state is not sorted). The one spelling of that write — every line verb and the graph layer's
 * split (which changes the account under its own lock) come through here.
 */
export async function writeStateLedger(paths: RecordPaths, ledger: StateLedger): Promise<void> {
  await atomicWriteJson(paths.stateJson, ledger.data, jsonOptionsForRecord('state'));
}

/**
 * The roster a line holds, canonical shape: `[{id, since}]`; the old on-disk shape (a bare id string)
 * reads as since null. **The one reading of "what a claim looks like on disk"** — the line verbs read it
 * through `holdingIds`, and the plugin seam's `readCycles` cell hands a plugin's storage the table with
 * every roster already turned through this, so a plugin never judges the two shapes a second time.
 */
export function cycleHoldingOf(record: CycleRecord): CycleHolding[] {
  const holding = record.holding;
  if (!Array.isArray(holding)) return [];
  const out: CycleHolding[] = [];
  for (const item of holding) {
    if (isJsonObject(item) && typeof (item as CycleHolding).id === 'string' && (item as CycleHolding).id !== '') {
      out.push({ id: (item as CycleHolding).id, since: (item as CycleHolding).since ?? null });
    } else if (typeof item === 'string' && item !== '') {
      out.push({ id: item, since: null });
    }
  }
  return out;
}

/** The ids of the nodes one line holds right now, read through the roster's one canonical shape. */
export function holdingIds(record: CycleRecord): string[] {
  return cycleHoldingOf(record).map((item) => item.id);
}

/** The ids of the nodes one line holds right now, accepting both on-disk shapes — the canonical one and a bare id string (the single exit of the read side). */
export function cycleHoldingIds(record: CycleRecord): string[] {
  return holdingIds(record);
}

/**
 * The node ids every line holds right now, as one set: the `holding` ids of all lines through the one
 * claim reader (`cycleHoldingIds`). The temp sweep and the `dag list` marks read the same answer from
 * here, so the aggregation is not spelled a second time.
 */
export function holdingIdsOfAll(cycles: readonly CycleRecord[]): ReadonlySet<string> {
  const held = new Set<string>();
  for (const record of cycles) {
    for (const id of cycleHoldingIds(record)) held.add(id);
  }
  return held;
}

/** The lines holding one node right now, read through the same claim reader: both on-disk shapes count. */
export function holdingCycles(ledger: StateLedger, nodeId: string): CycleRecord[] {
  return ledger.cycles.filter((record) => holdingIds(record).includes(nodeId));
}
