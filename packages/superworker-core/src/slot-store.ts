import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isFileThere, unlinkWithRetry } from './fs-helpers';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio';
import { withLedgerLock } from './ledgerlock';
import type { RecordPaths } from './paths';

/**
 * The (key, slot) store protocol — one machine-local slot file per key, overwritten in place,
 * never appended to — that the bounded observability stores share (`meta/relay-faults/` and
 * `meta/plugin-events/`). The protocol has one home here and the record shapes stay with their
 * own modules: a slot's fields and its parse live beside the verb that writes it, and this layer
 * takes the shape-agnostic halves — the parse and the construction are handed in, the paths are
 * the caller's — so the disk reading cannot drift between the two stores again:
 *
 * - **record**: inside the ledger lock, read the previous slot, take its `count` (an unreadable
 *   or unparsable previous reads as no previous), build the next record, land it atomically.
 *   Repeats only grow `count`; nothing else on disk moves.
 * - **clear**: the fast-path first (`isFileThere`), so a clean round takes no ledger lock; the
 *   removal itself is the foundation's own (`unlinkWithRetry`) — a brief Windows standoff
 *   (EPERM/EBUSY) backs off and retries instead of throwing over a slot that is gone a moment later.
 * - **list**: one directory read, entries in name order, unknown suffixes and empty keys skipped,
 *   corrupted individual files skipped silently — one bad slot never breaks the reading of the rest.
 */

/** The one cell every slot record carries and the record protocol grows: how many times it fired. */
export interface SlotRecord {
  readonly count: number;
}

/**
 * Record one slot: the ledger lock held through the whole read → count+1 → atomic write, the
 * previous slot's own parse judging what it reads (a shape that is not this record's is no
 * previous), the caller's construction building the record that lands and is handed back.
 */
export async function recordSlot<T extends SlotRecord>(
  paths: RecordPaths,
  file: string,
  parse: (raw: unknown) => T | null,
  construct: (previousCount: number) => T,
): Promise<T> {
  return withLedgerLock(paths, async () => {
    let previousCount = 0;
    try {
      const read = await readJsonFile(file);
      const existing = read.kind === 'present' ? parse(read.value) : null;
      if (existing !== null) previousCount = existing.count;
    } catch {
      // Unreadable or missing previous slot resets the counter cleanly.
    }
    const next = construct(previousCount);
    await atomicWriteJson(file, next, jsonOptionsForRecord(file));
    return next;
  });
}

/**
 * Clear one slot. Fast-paths when no slot exists so a clean round takes no ledger lock, and the
 * removal under the lock is the foundation's own removal protocol (see the module head).
 */
export async function clearSlot(paths: RecordPaths, file: string): Promise<void> {
  if (!isFileThere(file)) return;
  await withLedgerLock(paths, async () => {
    await unlinkWithRetry(file);
  });
}

/**
 * Read every valid slot under one directory, in name order, keyed by the file name with its
 * suffix cut (the slot's key). Missing directories read as empty; corrupted individual files are
 * skipped silently. The parse takes the key beside the raw value — a store that binds a slot to
 * its own name (the relay faults' per-node binding) checks it there.
 */
export async function readSlotDir<T>(
  dir: string,
  suffix: string,
  parse: (raw: unknown, key: string) => T | null,
): Promise<T[]> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }
  const out: T[] = [];
  for (const name of entries.sort()) {
    if (!name.endsWith(suffix)) continue;
    const key = name.slice(0, -suffix.length);
    if (key === '') continue;
    try {
      const read = await readJsonFile(join(dir, name));
      const parsed = read.kind === 'present' ? parse(read.value, key) : null;
      if (parsed !== null) out.push(parsed);
    } catch {
      // One corrupted slot file never breaks the reading of the rest.
    }
  }
  return out;
}
