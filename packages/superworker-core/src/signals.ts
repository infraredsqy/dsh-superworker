/**
 * Handoff tickets (`signals/<line>/<node>.json`) — the record layer's one reader and one writer.
 *
 * A ticket has one reading with three states, and every consumer (the settle gate, the planner and
 * the line's standing reading) asks this module instead of judging the file again:
 *
 * - `absent` — no ticket on disk, or the file holds something that is not a JSON object: the cell
 *   has said nothing;
 * - `pending` — a ticket still stating `pending` (the marker a re-run leaves): no verdict yet;
 * - `present` — a ticket stating anything else: the verdict cell to settle.
 *
 * The write side is one construction and landing too: the six-key shape (cycle / node / status /
 * summary / outputs / timestamp, in that key order, a byte contract the record format fixes), atomic,
 * and a second ticket for the same (line, node) overwrites the whole file.
 */

import { nowSeconds } from './clock.ts';
import { isJsonObject } from './fs-helpers.ts';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio.ts';
import { signalPath, type RecordPaths } from './paths.ts';
import type { HandoffRecord, NodeResult } from './types.ts';

/** One ticket's reading: absent (nothing usable on disk), pending (the re-run marker), or present (a verdict). */
export type HandoffTicketReading =
  | { readonly kind: 'absent' }
  | { readonly kind: 'pending'; readonly ticket: Record<string, unknown> }
  | { readonly kind: 'present'; readonly ticket: Record<string, unknown> };

/**
 * The one reading of one cell's handoff ticket: missing and non-object files read as `absent` alike,
 * `pending` is the re-run marker, and everything else is the verdict on disk. Unreadable bytes or
 * unparsable JSON refuse through `readJsonFile` (parse_failure / invalid_utf8), the same gate every
 * record read answers through.
 */
export async function readHandoffTicket(
  paths: RecordPaths,
  cycleId: string,
  nodeId: string,
): Promise<HandoffTicketReading> {
  const read = await readJsonFile(signalPath(paths, cycleId, nodeId), `signals/${cycleId}/${nodeId}.json`);
  if (read.kind !== 'present' || !isJsonObject(read.value)) return { kind: 'absent' };
  const ticket: Record<string, unknown> = read.value;
  return ticket.status === 'pending'
    ? { kind: 'pending', ticket }
    : { kind: 'present', ticket };
}

/**
 * The one construction and landing of a handoff ticket's six-key shape (`HandoffRecord`): the ticket
 * a session files (`conductor.handoff`) and the `pending` marker a re-run leaves (`cycles.retry`) both
 * come through here, so the shape cannot be spelled twice. The write is atomic, and a second ticket
 * for the same (line, node) is legitimate and overwrites the whole file. `outputs` left out lands the
 * empty object — a ticket always states the key.
 */
export async function writeHandoffTicket(
  paths: RecordPaths,
  cycleId: string,
  nodeId: string,
  cells: {
    /** The verdict word: one of a session's three results, or the `pending` mark a re-run leaves. */
    readonly status: NodeResult | 'pending';
    readonly summary: string;
    readonly outputs?: Record<string, unknown>;
  },
): Promise<HandoffRecord> {
  // The typed record names a session's verdicts; the re-run's `pending` rides the same six keys as
  // the word it is.
  const record: HandoffRecord = {
    cycle: cycleId,
    node: nodeId,
    status: cells.status as NodeResult,
    summary: cells.summary,
    outputs: cells.outputs ?? {},
    timestamp: nowSeconds(),
  };
  await atomicWriteJson(signalPath(paths, cycleId, nodeId), record, jsonOptionsForRecord('signal'));
  return record;
}
