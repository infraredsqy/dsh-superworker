/**
 * The shared foundation of the three-way merge: the three-way decision, the field-by-field walk of one record, the
 * entry-by-entry walk of one table, the union rules of append-style records, and the two questions "which record is
 * this" and "how does a decision get said out loud".
 *
 * Nothing here knows the fields of any one record; the engines beside it are the ones that recognise fields.
 * The one table of every record the driver handles (`RECORD_KINDS`) lives here, so "which record is this", "what is
 * it called" and "where does it land" are read from one row each, not spelled out again in every arm that asks.
 *
 * The decision reading (fixed point by point):
 *
 *   ours == theirs          both sides agree, take it, not a problem
 *   ours == base            only the other side changed it, take the other side
 *   theirs == base          only this side changed it, take this side
 *   both changed, differently  `UNDECIDED`, the engine sets the rule, and with no rule it records a conflict for a
 *                              person to judge
 *
 * A record becomes a problem only when both sides changed the same field to two different values: a field only one
 * side touched is asked about by nobody.
 */

import { splitPosixSlashes, toPosixSlashes } from '../fs-helpers';
import { IDEAS_FILE_NAME, SIGNALS_DIR_NAME, STATE_FILE_NAME } from '../paths';

/**
 * The file name of the one record the driver merges that this engine no longer owns: the standing user
 * instruction account belongs to its own plugin folder (`plugins/instruction/`), which writes it and keeps
 * its lock, so the engine's own layout module does not name it. The driver still has to recognise the file
 * it is called on, and that spelling lives here, beside the kind table that reads it.
 */
const INSTRUCTIONS_FILE_NAME = 'instructions.json';

/** The kind words of a record: graph (nodes) / lines / instructions / handoff ticket. */
export const KIND_IDEAS = 'ideas';
export const KIND_STATE = 'state';
export const KIND_INSTRUCTIONS = 'instructions';
export const KIND_SIGNAL = 'signal';

/**
 * The fifth kind, and the one rule it carries: a record nobody named, recognised by the one shape the driver
 * can merge without knowing whose record it is — one collection key, every entry carrying its own `id` — joined
 * on that id.
 *
 * The word is also the merge strategy a plugin may state in its declaration (`plugins/types.ts`): the two are
 * one rule seen from two sides, so the declaration vocabulary reads this constant instead of spelling it again.
 */
export const KIND_BY_ENTRY = 'by-entry';

/**
 * The merge strategies this driver implements, in the order they are named to a person. A plugin declaration
 * may name one of these and nothing else; a strategy that is not here is one the driver has no rule for.
 */
export const MERGE_STRATEGIES: readonly string[] = [KIND_BY_ENTRY];

/** A file the driver touches is one of the four records it names, or a record recognised by the shape below. */
export type MergeKind =
  | typeof KIND_IDEAS
  | typeof KIND_STATE
  | typeof KIND_INSTRUCTIONS
  | typeof KIND_SIGNAL
  | typeof KIND_BY_ENTRY;

/**
 * One record kind, whole: what it is called, the file it lands in, the table it carries, how one of its entries is
 * named on a conflict line, and how its own content is recognised when no file name is there.
 *
 * Every arm that asks "which record is this" reads this table: a fifth record is a row here (plus its engine in the
 * driver's dispatch, which cannot sit in this table — the engines read this file). The last row is not a record
 * anybody names: it is the fallback, a shape the driver can merge without knowing who wrote it.
 */
export interface RecordKindRow {
  readonly kind: MergeKind;
  /** The file name this record lands under (the engine's layout names two of them; the instruction account's is this folder's own constant), or null for a record with no fixed file (the handoff tickets, and the shape-recognised fallback). */
  readonly fileName: string | null;
  /** The collection key this record carries, or null for a record that is a single entry (a ticket) or whose collection key is only known once its content is read (the fallback). */
  readonly collectionKey: string | null;
  /** How one table row of this record is named on a conflict line. */
  readonly entryLabel: (key: string) => string;
  /** How this record's content recognises itself: a table by its collection key, a ticket by "a status, and nothing collected underneath", the fallback by "one collection key, every entry with its own id". */
  readonly shapedLike: (data: Record<string, unknown>) => boolean;
}

export const RECORD_KINDS: ReadonlyArray<RecordKindRow> = [
  {
    kind: KIND_IDEAS,
    fileName: IDEAS_FILE_NAME,
    collectionKey: 'nodes',
    entryLabel: (key) => `Node ${key.slice(0, 8)}`,
    shapedLike: (data) => 'nodes' in data,
  },
  {
    kind: KIND_STATE,
    fileName: STATE_FILE_NAME,
    collectionKey: 'cycles',
    entryLabel: (key) => `cycle '${key}'`,
    shapedLike: (data) => 'cycles' in data,
  },
  {
    kind: KIND_INSTRUCTIONS,
    fileName: INSTRUCTIONS_FILE_NAME,
    collectionKey: 'instructions',
    entryLabel: (key) => `instruction ${key}`,
    shapedLike: (data) => 'instructions' in data,
  },
  {
    kind: KIND_SIGNAL,
    fileName: null,
    collectionKey: null,
    entryLabel: () => 'note',
    shapedLike: (data) => Boolean(data['status']) && ('timestamp' in data || 'outputs' in data),
  },
  {
    kind: KIND_BY_ENTRY,
    fileName: null,
    collectionKey: null,
    entryLabel: (key) => `entry ${key}`,
    shapedLike: (data) => entryTableKey(data) !== null,
  },
];

/** The row of one kind; every `MergeKind` has one (a missing row is a programming error, not a record a person wrote). */
export function kindRow(kind: MergeKind): RecordKindRow {
  const row = RECORD_KINDS.find((each) => each.kind === kind);
  if (row === undefined) throw new Error(`merge-ledger: no table row for ${String(kind)}`);
  return row;
}

/** The three outcomes the driver hands back: merged / needs a person / a usage or read error. */
export const EXIT_OK = 0;
export const EXIT_CONFLICT = 1;
export const EXIT_USAGE = 2;

/** This key is not in the record at all. JSON's null is a legitimate value (`cycle` and `resolved_at` are null most of the time). */
export const MISSING: unique symbol = Symbol('superworker.merge.missing');
export type Missing = typeof MISSING;

/** One side deleted this entry: it only appears as a value on a conflict line. */
export const DELETED: unique symbol = Symbol('superworker.merge.deleted');
export type Deleted = typeof DELETED;

/** The "cannot tell" the three-way decision hands back. It, too, must not be mixed up with null. */
export const UNDECIDED: unique symbol = Symbol('superworker.merge.undecided');
export type Undecided = typeof UNDECIDED;

/** How one record table reads: identity → entry, keeping the on-disk order. */
export type EntryIndex = Map<string, unknown>;

/** The judge of one field in one record: it takes the three sides' values and hands back the winner (or `MISSING`: this key is dropped). */
export type FieldResolver = (
  key: string,
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
) => unknown;

/** The judge of one entry in one table. `label` is the name used on the conflict line. */
export type EntryResolver = (
  label: string,
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
  report: MergeReport,
) => unknown;

/**
 * Read one on-disk table as "identity → entry"; a shape it cannot recognise reads as an empty table.
 *
 * A record's reader is `indexBy` with its own one-cell "how is this entry's identity taken" (`nodes` also accepts a
 * hand-written `uuid`), so the three list-or-mapping readings cannot drift apart on what an entry without an
 * identity means.
 */
export type IndexReader = (value: unknown) => EntryIndex;

// ═══════════════════════════════════════════════════════════════════════════════
//  which record this is
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Which record a path is, recognised by file name.
 *
 * `name` is git's `%P` (the path in the repository, carried as the fourth argument by the driver configuration) or
 * the real path when a person runs it by hand. Handoff tickets are kept in `signals/<line>/<node>.json`, recognised
 * by directory name.
 */
export function kindOf(name: string | null | undefined): MergeKind | null {
  if (name === null || name === undefined || name === '') return null;
  const parts = splitPosixSlashes(String(name));
  const base = parts[parts.length - 1] ?? '';
  for (const row of RECORD_KINDS) {
    if (row.fileName !== null && base === row.fileName) return row.kind;
  }
  if (base.endsWith('.json') && parts.slice(0, -1).includes(SIGNALS_DIR_NAME)) return KIND_SIGNAL;
  return null;
}

/**
 * The record's own shape, for the occasions when there is no file name to recognise.
 *
 * Under git there often is no name: `%O`/`%A`/`%B` are its temporary files. The three collection files each carry
 * that collection key, so they cannot be mistaken; a handoff ticket is the record that "has a status and no
 * collection underneath"; and the last row is the shape the driver can merge without knowing whose record it is
 * (one collection key of `id`-carrying entries, see `entryTableKey`). Everything else is refused, not guessed.
 *
 * The tables are asked first: a collection key is a stronger signature than a ticket's own shape, so a ticket-shaped
 * side does not name a record that another side says is a table. The fallback is asked last of all: a shape somebody
 * else's own row recognises is never merged as an anonymous table.
 */
export function kindFromShape(...sides: unknown[]): MergeKind | null {
  for (const data of sides) {
    if (!isRecord(data)) continue;
    for (const row of RECORD_KINDS) {
      if (row.collectionKey !== null && row.shapedLike(data)) return row.kind;
    }
  }
  for (const data of sides) {
    if (!isRecord(data)) continue;
    for (const row of RECORD_KINDS) {
      if (row.collectionKey === null && row.shapedLike(data)) return row.kind;
    }
  }
  return null;
}

/**
 * The one collection key of a record the four named kinds do not recognise, or null when its shape is not the one
 * this driver merges anonymously.
 *
 * The shape: a JSON object with one key holding a **collection of entries, and every entry carrying its own `id`**
 * (a non-empty string). Either spelling of a collection is this shape — a list of entries, or a table keyed by the
 * id that each entry repeats under it (the issue pool is laid down as a table). That is as far as the driver can
 * see: which table it is, what an entry means and whether a missing entry was deleted are all things only the
 * record's owner knows, and this rule asks about none of them (see `entries.ts`).
 *
 * One collection does not read as this shape when its table key is not the `id` the entry carries: the file then
 * names one row twice and differently, and the driver cannot tell which of the two its owner addresses rows by.
 *
 * Two collections do not read as this shape either (which table would the record be?), and neither does an empty
 * one (nothing in the file says what it is): the driver refuses those, it does not guess.
 */
export function entryTableKey(data: unknown): string | null {
  if (!isRecord(data)) return null;
  let found: string | null = null;
  for (const [key, value] of Object.entries(data)) {
    if (!isEntryTable(value)) continue;
    if (found !== null) return null;
    found = key;
  }
  return found;
}

/**
 * The collection key the three sides of one merge agree on, and what each of them named on its own.
 *
 * `entryTableKey` reads **one** side, and one side is not enough once the three disagree: a file where this side's
 * table is `items` and the other side's is `rows` states two identities for its one record, and there is no basis
 * for picking either name. Picking this side's would carry the other side's whole table over as an ordinary field,
 * leaving a merged record that is neither side's shape and that this driver would refuse the next time it saw it;
 * picking the other's would drop this side's entries. So a disagreement is not a merge at all: it reads as a shape
 * the driver does not recognise, and it is refused like every other one — the names each side gave are said out
 * loud, and nothing is guessed.
 *
 * A side that names no single collection (its own file has two, or none, or the collection is empty) takes no part
 * in the comparison: only the names actually given have to be one name.
 */
export interface EntryShapeReading {
  /** The one collection key every side that names one agrees on; null when no side names one, or two names were given. */
  readonly key: string | null;
  /** What each side names on its own (null: that side gives no single collection). */
  readonly base: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
}

export function entryShapeOf(base: unknown, ours: unknown, theirs: unknown): EntryShapeReading {
  const reading: EntryShapeReading = {
    key: null,
    base: entryTableKey(base),
    ours: entryTableKey(ours),
    theirs: entryTableKey(theirs),
  };
  const named = [...new Set([reading.base, reading.ours, reading.theirs])].filter(
    (key): key is string => key !== null,
  );
  return { ...reading, key: named.length === 1 ? named[0]! : null };
}

/** The `id` one entry carries (a non-empty string), or null when it carries none this driver could join on. */
export function entryIdOf(entry: unknown): string | null {
  if (!isRecord(entry)) return null;
  const id = entry['id'];
  return typeof id === 'string' && id !== '' ? id : null;
}

/**
 * Whether one field is a collection of entries that each carry their own `id`: a list, or a table keyed by that id.
 *
 * A table key repeats the entry's own `id`, so the two are one identity said twice. When they disagree the file
 * states two identities for one row; keying the merged result by the entry's `id` would then rename a row of a
 * record the driver does not own, so that shape is not this one at all and is refused with the rest.
 */
function isEntryTable(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length > 0 && value.every((entry) => entryIdOf(entry) !== null);
  }
  if (!isRecord(value)) return false;
  const rows = Object.entries(value);
  return rows.length > 0 && rows.every(([key, entry]) => entryIdOf(entry) === key);
}

// ═══════════════════════════════════════════════════════════════════════════════
//  how a decision gets said out loud
// ═══════════════════════════════════════════════════════════════════════════════

/** The verdict of one merge: the decisions said to a person (the ones `--dry-run` prints) and the conflict lines (which always go to stderr). */
export class MergeReport {
  readonly kind: MergeKind;
  readonly path: string;
  readonly decisions: string[] = [];
  readonly conflicts: string[] = [];

  constructor(kind: MergeKind, path: string) {
    this.kind = kind;
    this.path = displayPath(path);
  }

  /**
   * The record's own file name, taken off the path git gave. The named records answer with the name the kind
   * table holds; a record recognised by its shape alone has none, and a conflict line still has to say which file
   * a person should open.
   */
  get name(): string {
    const parts = this.path.split('/');
    return parts[parts.length - 1] ?? '?';
  }

  decide(what: string): void {
    this.decisions.push(`  ${what}`);
  }

  conflict(entry: string, field: string, ours: unknown, theirs: unknown, note = ''): void {
    const tail = note ? ` (${note})` : '';
    this.conflicts.push(
      `merge-ledger: conflict [${this.path}] ${entry} field ${field}: ` +
        `ours=${fmt(ours)} theirs=${fmt(theirs)}${tail}`,
    );
  }
}

/** How a path is spelled in the verdict: forward slashes, a question mark by default. */
export function displayPath(path: string | null | undefined): string {
  return path ? toPosixSlashes(String(path)) : '?';
}

/** How a value is said on a conflict line: a missing key, a deletion, or its JSON. */
export function fmt(value: unknown): string {
  if (value === MISSING) return '<no such field>';
  if (value === DELETED) return '<deleted on this side>';
  const text = JSON.stringify(value) ?? String(value);
  return text.length <= 120 ? text : `${text.slice(0, 117)}...`;
}

/** The name of one record on a conflict line. */
export function entryLabel(kind: MergeKind, key: string): string {
  return kindRow(kind).entryLabel(key);
}

// ═══════════════════════════════════════════════════════════════════════════════
//  the three-way decision
// ═══════════════════════════════════════════════════════════════════════════════

/** A JSON object: records and entries both look like this (arrays and null are counted separately). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Use a record as a dictionary: hand back an empty record when there is no object in hand. */
export function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** Take one field; when the key is not there it is `MISSING` (an explicit null is a legitimate value). */
export function get(obj: unknown, key: string): unknown {
  if (!isRecord(obj)) return MISSING;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : MISSING;
}

/** Whether two on-disk values are equal: objects and arrays are compared by content, and key order is not a difference. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === MISSING || b === MISSING || a === DELETED || b === DELETED) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => sameValue(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const aKeys = Object.keys(a);
    if (aKeys.length !== Object.keys(b).length) return false;
    return aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameValue(a[key], b[key]));
  }
  return false;
}

/**
 * The first half every engine shares: `UNDECIDED` means the two sides really did change the same field to two
 * values. A field only one side changed is asked about by nobody.
 */
export function threeWay(
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
): unknown {
  if (sameValue(oursValue, theirsValue)) return oursValue;
  if (sameValue(oursValue, baseValue)) return theirsValue;
  if (sameValue(theirsValue, baseValue)) return oursValue;
  return UNDECIDED;
}

/** Did both sides change this field to different values? */
export function bothChanged(baseValue: unknown, oursValue: unknown, theirsValue: unknown): boolean {
  return threeWay(baseValue, oursValue, theirsValue) === UNDECIDED;
}

/** Text comparison: timestamps and ids are ASCII, so comparing by code point is comparing as strings. */
function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** The merged key order: this side's order, followed by the keys only the other side has. */
export function keyOrder(...objs: unknown[]): string[] {
  const out: string[] = [];
  for (const obj of objs) {
    if (!isRecord(obj)) continue;
    for (const key of Object.keys(obj)) {
      if (!out.includes(key)) out.push(key);
    }
  }
  return out;
}

/**
 * The union of two list-shaped cells: ours kept whole and in order, then every entry of theirs that
 * ours does not already hold. `same` is the one judgement of "already holds" the caller states — a
 * set of ids compares by identity, a list of arbitrary values compares by value (`sameValue`) — so
 * the rule "ours all stay, theirs appends what is new" is written once instead of once per record.
 */
export function unionList<T>(
  ours: readonly T[],
  theirs: readonly T[],
  same: (mine: T, other: T) => boolean,
): T[] {
  const out: T[] = [...ours];
  for (const entry of theirs) {
    if (!out.some((kept) => same(kept, entry))) out.push(entry);
  }
  return out;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  one record, one table
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * One record, field by field.
 *
 * `resolve` judges one ordinary field; a field it answers `MISSING` for is absent by design: either one side
 * deleted the key, or the rule declined to judge it.
 */
export function mergeMapping(
  base: unknown,
  ours: unknown,
  theirs: unknown,
  resolve: FieldResolver,
): Record<string, unknown> {
  // The accumulator is an own-key table (`Object.create(null)`): a field spelling `__proto__` must land as a cell.
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keyOrder(ours, theirs)) {
    const value = resolve(key, get(base, key), get(ours, key), get(theirs, key));
    if (value !== MISSING) out[key] = value;
  }
  return out;
}

/**
 * One table read as "identity → entry".
 *
 * `identity` says how one entry's own identity is taken — the one cell each record fills in (lines and instructions
 * read `id`, the graph also accepts a hand-written `uuid`). An entry with no identity (`undefined`, `null` or the
 * empty string) is left out: an identity that addresses nothing must not land in the merged result as a row keyed by
 * nothing. A hand-written mapping is taken as it is, its own keys being the identities.
 */
export function indexBy(
  items: unknown,
  identity: (entry: Record<string, unknown>) => unknown,
): EntryIndex {
  const out: EntryIndex = new Map();
  if (isRecord(items)) {
    for (const [key, entry] of Object.entries(items)) out.set(key, entry);
    return out;
  }
  if (Array.isArray(items)) {
    for (const entry of items) {
      if (!isRecord(entry)) continue;
      const id = identity(entry);
      if (id === undefined || id === null || id === '') continue;
      out.set(String(id), entry);
    }
  }
  return out;
}

/**
 * One table, three-way merged entry by entry: the union of keys, keeping this side's order.
 *
 * A key only one side has is taken whole from that side — there is no field on the other side to compare.
 *
 * `propagateDelete` decides **what an absence means**. With it off (lines, instructions) an absence is "this side
 * never had it": the entry comes back, because neither side's engine has a command that deletes it, so reviving it
 * costs nothing. With it on (the graph: `ledger.dag.remove` is a command a person really uses) base decides:
 *
 *   base has it, one side deleted it, the other left it alone   -> deleted (not in the result)
 *   base has it, one side deleted it, the other edited it       -> a conflict (delete vs edit)
 *   base never had it                                           -> the side that has it added it
 *   both sides deleted it                                       -> deleted
 */
export function mergeEntries(
  base: unknown,
  ours: unknown,
  theirs: unknown,
  report: MergeReport,
  resolveEntry: EntryResolver,
  indexOf: IndexReader,
  propagateDelete = false,
): EntryIndex {
  const baseIndex = indexOf(base);
  const oursIndex = indexOf(ours);
  const theirsIndex = indexOf(theirs);
  const merged: EntryIndex = new Map();
  const keys = [...oursIndex.keys()];
  for (const key of theirsIndex.keys()) {
    if (!oursIndex.has(key)) keys.push(key);
  }
  for (const key of keys) {
    const label = entryLabel(report.kind, key);
    if (oursIndex.has(key) && theirsIndex.has(key)) {
      merged.set(
        key,
        resolveEntry(label, baseIndex.get(key), oursIndex.get(key), theirsIndex.get(key), report),
      );
    } else if (oursIndex.has(key)) {
      keepOrDelete(merged, key, label, baseIndex, oursIndex.get(key), report, propagateDelete, true);
    } else {
      keepOrDelete(merged, key, label, baseIndex, theirsIndex.get(key), report, propagateDelete, false);
    }
  }
  if (propagateDelete) {
    for (const key of baseIndex.keys()) {
      if (!oursIndex.has(key) && !theirsIndex.has(key)) {
        report.decide(
          `${entryLabel(report.kind, key)}: both sides deleted it -> drop it from the result`,
        );
      }
    }
  }
  return merged;
}

/** An entry only one side has: either an addition, or a deletion the other side has to answer. */
function keepOrDelete(
  merged: EntryIndex,
  key: string,
  label: string,
  baseIndex: EntryIndex,
  survivor: unknown,
  report: MergeReport,
  propagateDelete: boolean,
  oursSide: boolean,
): void {
  const side = oursSide ? 'ours' : 'theirs';
  const other = oursSide ? 'theirs' : 'ours';
  const fromBase = baseIndex.get(key);
  if (!propagateDelete || fromBase === undefined) {
    report.decide(`${label}: only ${side} has it -> take ${side}`);
    merged.set(key, survivor);
    return;
  }
  if (sameValue(survivor, fromBase)) {
    report.decide(
      `${label}: ${other} deleted it, ${side} left it alone -> deleted (drop it from the result)`,
    );
    return;
  }
  report.conflict(
    label,
    '(the whole record)',
    survivor,
    DELETED,
    `${other} deleted it, ${side} edited it: delete vs edit collided`,
  );
  merged.set(key, survivor);
}

/**
 * One table inside a record file: its collection key, how its entries merge, how they are read off the three sides,
 * and whether the merged result goes back as a list.
 *
 * `key` is this slot's collection key (`nodes` / `cycles` / `instructions`, or `removed` in the instruction record —
 * the one record that carries two tables), `indexOf` reads that field as "identity → entry", `asList` says whether
 * that field is list-shaped on disk, and `propagateDelete` belongs to `mergeEntries`.
 */
export interface CollectionSlot {
  readonly key: string;
  readonly resolveEntry: EntryResolver;
  readonly indexOf: IndexReader;
  readonly propagateDelete?: boolean;
  readonly asList?: boolean;
}

/*
 * The file's name on a conflict line comes from the kind table (`kindRow(report.kind).fileName`) for the records it
 * names; a record recognised by shape alone falls back to the file git named, so no caller spells the name a second
 * time.
 */
export interface MergeCollectionOptions {
  readonly slots: readonly CollectionSlot[];
  readonly after?: (
    merged: Record<string, unknown>,
    ours: unknown,
    theirs: unknown,
    report: MergeReport,
  ) => void;
}

export function mergeCollection(
  base: unknown,
  ours: unknown,
  theirs: unknown,
  report: MergeReport,
  options: MergeCollectionOptions,
): Record<string, unknown> {
  const label = kindRow(report.kind).fileName ?? report.name;
  // Own-key accumulator, like `mergeMapping`'s: a field spelling `__proto__` must land as a cell.
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const field of keyOrder(ours, theirs)) {
    const slot = options.slots.find((each) => each.key === field);
    if (slot !== undefined) {
      const entries = mergeEntries(
        get(base, field),
        get(ours, field),
        get(theirs, field),
        report,
        slot.resolveEntry,
        slot.indexOf,
        slot.propagateDelete === true,
      );
      out[field] = slot.asList === true ? [...entries.values()] : Object.fromEntries(entries);
    } else {
      out[field] = plainField(
        label,
        field,
        get(base, field),
        get(ours, field),
        get(theirs, field),
        report,
      );
    }
  }
  // Own-key table as well: the cells copied in here may spell `__proto__`, and on a plain `{}` that copy would set the prototype.
  const merged: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(out)) {
    if (value !== MISSING) merged[key] = value;
  }
  options.after?.(merged, ours, theirs, report);
  return merged;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  the field rules
// ═══════════════════════════════════════════════════════════════════════════════

/** A field the rule table gives no rule for: only one side changed it, take that side; both changed it, and a person has to judge. */
export function plainField(
  label: string,
  key: string,
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
  report: MergeReport,
): unknown {
  const got = threeWay(baseValue, oursValue, theirsValue);
  if (got !== UNDECIDED) return got;
  const note =
    baseValue === MISSING
      ? 'both sides added this entry, with different content'
      : 'both sides changed this field and the rule table has no basis for trimming it';
  report.conflict(label, key, oursValue, theirsValue, note);
  return MISSING;
}

/** A metadata timestamp (`updated_at` / `created_at`): the other side's value must not be lost, so the later or the earlier one is taken. */
export function stampField(
  label: string,
  key: string,
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
  report: MergeReport,
  pick: 'max' | 'min',
): unknown {
  const got = threeWay(baseValue, oursValue, theirsValue);
  if (got !== UNDECIDED) return got;
  if (typeof oursValue !== 'string' || typeof theirsValue !== 'string') {
    report.conflict(
      label,
      key,
      oursValue,
      theirsValue,
      'the timestamp is not a string; cannot pick one',
    );
    return MISSING;
  }
  const keepOurs = pick === 'max' ? oursValue >= theirsValue : oursValue <= theirsValue;
  return keepOurs ? oursValue : theirsValue;
}

/** One moment read off a record: a non-empty string is a moment, anything else means that side carries none. */
export function stampOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Which side of the merge: this one, or the other one. */
export type Side = 'ours' | 'theirs';

/** The two moments, as each side's own reader handed them over (an absent key and a cleared one are not the same thing to a note). */
export interface Moments {
  readonly ours: unknown;
  readonly theirs: unknown;
}

/** Which side's moment is later, and that moment. */
export interface Winner {
  readonly side: Side;
  readonly later: string;
  readonly moments: Moments;
}

/**
 * Why two moments cannot order the two sides: both carry the same one, one side carries none at all (`ours` / `theirs`
 * — an explicitly cleared moment), neither does (`none`), or one side's value is not a moment to begin with (`other`:
 * the key is absent, or it holds something that is not a string).
 */
export type Unorderable = 'same' | 'ours' | 'theirs' | 'none' | 'other';

/**
 * The rule "the side that wrote later wins, whole": the two moments order the sides, the later side's value is taken,
 * and two moments that cannot be ordered are a person's call.
 *
 * The record fills in two cells only — how it reads one side's moment (`stampOf`, handed the entry itself), and the
 * sentences it says (`winnerNote`, `cannotOrderNote`). Everything else — which side is later, what happens when neither
 * can be ordered, that nothing is guessed — is decided once, here.
 */
export interface NewerSideOptions {
  /** How one side's moment is read: a string is a moment, anything else means that side carries none (a reader that treats an empty string as "nothing was written" hands back `null`). */
  readonly stampOf: (entry: unknown) => unknown;
  /** What is said when the moments do order the two sides. */
  readonly winnerNote: (label: string, key: string, winner: Winner) => string;
  /** What is said when they do not; `at` says why, and `moments` are the two readings. */
  readonly cannotOrderNote: (label: string, key: string, at: Unorderable, moments: Moments) => string;
}

export function newerSideWins(
  label: string,
  key: string,
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
  entries: { readonly ours: unknown; readonly theirs: unknown },
  report: MergeReport,
  options: NewerSideOptions,
): unknown {
  const got = threeWay(baseValue, oursValue, theirsValue);
  if (got !== UNDECIDED) return got;

  const moments: Moments = {
    ours: options.stampOf(entries.ours),
    theirs: options.stampOf(entries.theirs),
  };
  const oursStamp = typeof moments.ours === 'string' ? moments.ours : null;
  const theirsStamp = typeof moments.theirs === 'string' ? moments.theirs : null;
  if (oursStamp !== null && theirsStamp !== null && oursStamp !== theirsStamp) {
    const side: Side = oursStamp > theirsStamp ? 'ours' : 'theirs';
    const winner: Winner = { side, later: side === 'ours' ? oursStamp : theirsStamp, moments };
    report.decide(options.winnerNote(label, key, winner));
    return side === 'ours' ? oursValue : theirsValue;
  }
  const at: Unorderable =
    oursStamp !== null && theirsStamp !== null
      ? 'same'
      : moments.ours === null && moments.theirs === null
        ? 'none'
        : moments.ours === null
          ? 'ours'
          : moments.theirs === null
            ? 'theirs'
            : 'other';
  report.conflict(label, key, oursValue, theirsValue, options.cannotOrderNote(label, key, at, moments));
  return MISSING;
}

/** The rule on one field of an append-style record: when one side is a prefix of the other take the longer one, when both have tails take the union, and when the same thing disagrees it is a conflict. */
export interface ExtendOrUnionOptions {
  /** What makes two elements **the same thing** (in the line account it is the node id). */
  readonly identity: (mark: Record<string, unknown>) => unknown;
  /** Whether two elements sharing one identity are the same act (the line's path compares `result` only). */
  readonly sameAct: (previous: Record<string, unknown>, mark: Record<string, unknown>) => boolean;
  /** What orders the two tails in the union (a timestamp). */
  readonly orderBy: (mark: Record<string, unknown>) => string;
  /** How that one disagreement is said out loud; both elements are records. */
  readonly sameNote?: (
    tag: string,
    previous: Record<string, unknown>,
    mark: Record<string, unknown>,
  ) => string;
}

export function extendOrUnion(
  label: string,
  key: string,
  baseValue: unknown,
  oursValue: unknown,
  theirsValue: unknown,
  report: MergeReport,
  options: ExtendOrUnionOptions,
): unknown {
  const got = threeWay(baseValue, oursValue, theirsValue);
  if (got !== UNDECIDED) return got;
  if (!Array.isArray(oursValue) || !Array.isArray(theirsValue)) {
    report.conflict(label, key, oursValue, theirsValue, 'not a list, cannot trim');
    return MISSING;
  }
  const ours = oursValue;
  const theirs = theirsValue;
  let shared = 0;
  while (shared < ours.length && shared < theirs.length && sameValue(ours[shared], theirs[shared])) {
    shared += 1;
  }
  if (shared === ours.length || shared === theirs.length) {
    const longer = ours.length >= theirs.length ? ours : theirs;
    report.decide(
      `${label}: ${key} one side is a prefix of the other -> take the longer one ` +
        `(${longer.length} items)`,
    );
    return longer;
  }
  const seen = new Map<string, Record<string, unknown>>();
  for (const mark of [...ours.slice(shared), ...theirs.slice(shared)]) {
    if (!isRecord(mark)) {
      report.conflict(
        label,
        key,
        oursValue,
        theirsValue,
        `an item in ${key} is not an object; cannot trim`,
      );
      return MISSING;
    }
    const tag = String(options.identity(mark));
    const previous = seen.get(tag);
    if (previous !== undefined && !options.sameAct(previous, mark)) {
      report.conflict(
        label,
        key,
        previous,
        mark,
        options.sameNote
          ? options.sameNote(tag, previous, mark)
          : 'the same item has different content on the two sides',
      );
      return MISSING;
    }
    if (previous === undefined) seen.set(tag, mark);
  }
  const tail = [...seen.values()].sort((left, right) =>
    compareText(options.orderBy(left), options.orderBy(right)),
  );
  report.decide(
    `${label}: ${key} both sides appended after the common prefix -> ` +
      `union ordered by stamp (${tail.length} items)`,
  );
  return [...ours.slice(0, shared), ...tail];
}
