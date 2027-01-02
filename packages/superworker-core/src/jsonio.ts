import { mkdir, open, readFile, rename } from 'node:fs/promises';
import * as fsPromises from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { RecordError } from './errors.ts';
import {
  RETRY_ATTEMPTS,
  RETRY_BASE_MS,
  isBusyPath,
  isJsonObject,
  isMissingPath,
  messageOf,
  sleep,
  tryUnlinkWithRetry,
} from './fs-helpers.ts';

/**
 * The only reader and the only writer of `.superworker` records. The reading:
 *
 * - **the bytes of one record on disk**: two-space indent; non-ASCII written as it is
 *   (Chinese text in a record stays readable); **LF on every platform** (machine-read bytes
 *   must be the same byte for byte whichever machine wrote them, otherwise a merge of two
 *   sides that say the same thing would still rewrite the whole file); no trailing newline;
 *   key order is given by the caller — the writers of ideas.json and issues.json sort keys
 *   deeply (each writer's own habit), the other records land in construction order. Which
 *   record is sorted is in `jsonOptionsForRecord`.
 * - **a write is atomic**: the temporary file lands in the target's own directory (a
 *   cross-directory rename leaves half a file on the way), created exclusively, written out
 *   and fsynced, then renamed into place; when the rename meets a process that is reading,
 *   it backs off and retries in small steps (within a limit). Any step failing: the
 *   temporary file is cleared, the original file stays as it was, the error is thrown as it
 *   is — a reader sees either the old record or the new one, never half of one.
 * - **a read has only three readings**: present (`kind: 'present'`); missing
 *   (`kind: 'missing'`, whether that counts as empty is up to the caller); unparsable
 *   (throws `RecordError`, the code is decidable, never repaired automatically). A read
 *   tolerates unknown fields: whatever parses is handed back, no validation, no rewriting.
 */

/**
 * The platform line ending. Only the text products a **person** reads follow the platform (the
 * dispatch prompt, the run doc, the `started` marker); everything a machine reads — the records
 * and the four layout files — is LF on every platform, which `jsonBytes` writes as it is.
 */
export const EOL = process.platform === 'win32' ? '\r\n' : '\n';

const encoder = new TextEncoder();

/** Byte-strict UTF-8 decoding: a bad byte reports at once; a byte order mark stays in the text (and fails parsing just the same). */
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * The bytes of UTF-8 text exactly as it stands — no newline rewriting: the one encoder behind every
 * byte writer of this engine (the records, the layout files, the exclude file), so a text that
 * `utf8Text` reads back is the same text and the same bytes.
 */
export function utf8Bytes(text: string): Uint8Array {
  return encoder.encode(text);
}

/**
 * Strict UTF-8 decoding, the pair of `utf8Bytes`: a bad byte reports at once rather than turning into
 * a replacement character, and a byte order mark stays in the text (so it fails parsing just the
 * same). The one decoder behind the record reader (`recordValueOf`) and the exclude file's read
 * (`initledger.updateExcludeFile`): what these bytes are, and what they say, cannot be judged two
 * ways — valid UTF-8 round-trips byte for byte through the encoder above.
 */
export function utf8Text(bytes: Uint8Array): string {
  return strictUtf8.decode(bytes);
}

/**
 * One text with every line ending it already carries read as one break: `\r\n`, a doubled `\r\r\n`
 * (what rewriting an already-CRLF text produces when the rule is a bare `\n` → `EOL`), and a lone `\r`
 * all become `\n`. The one place the newline rule is applied downwards, so the writer below and the
 * record spelling beside it cannot disagree about what a line break is.
 */
function lfText(text: string): string {
  return text.replace(/\r+\n|\r/gu, '\n');
}

/**
 * The bytes of a text product a person reads (the dispatch prompt, the run doc, the `started` marker):
 * the text with its line endings normalized to the platform's (`EOL`), encoded as UTF-8 — the same
 * convention the record writer follows, in one spelling. Every text face lands through here, so the
 * newline rule has one home. A text that already carries CRLF is normalized, never doubled: the answer
 * is one `EOL` per line break, whatever spelling came in.
 */
export function textBytes(text: string): Uint8Array {
  return utf8Bytes(lfText(text).replace(/\n/gu, EOL));
}

/**
 * The bytes of one record's text (a node's `spec.md`): the same normalization, written back as LF —
 * a record is LF in every platform, so the same text lands byte for byte the same whichever machine
 * the plugin ran on. The one spelling beside `textBytes`, and the only difference between them is
 * which line ending a line break gets.
 */
export function recordTextBytes(text: string): Uint8Array {
  return utf8Bytes(lfText(text));
}

export interface JsonBytesOptions {
  /** Sort keys deeply (compared by code point). */
  readonly sortKeys?: boolean;
}

/** The key-order reading of the records this engine writes: which record's writer sorts keys, checked one by one. */
export type RecordKind =
  | 'state'
  | 'ideas'
  | 'issues'
  | 'signal'
  | 'session-note';

/**
 * Give the key-order options of one record kind when landing: the issue pool and the graph sort keys, the
 * rest keep construction order. A name outside this engine's own list keeps construction order too — the
 * merge driver hands in the kind words of its own table (`src/ledgermerge/`), and the byte rule is one rule
 * for every name.
 */
export function jsonOptionsForRecord(record: RecordKind | string): JsonBytesOptions {
  return record === 'ideas' || record === 'issues' ? { sortKeys: true } : {};
}

/** Keys are compared by code point, not in UTF-16 code unit order. */
function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a);
  const right = Array.from(b);
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i++) {
    const difference = (left[i]?.codePointAt(0) ?? 0) - (right[i]?.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    // The rebuilt table is an own-key table (`Object.create(null)`), like the one reading of the node
    // table: a key spelling `__proto__` is an ordinary key here too, so assigning it creates a cell
    // instead of setting a prototype — with a plain `{}` that cell never reaches `JSON.stringify` and
    // the record lands without it.
    const sorted: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(source).sort(compareCodePoints)) {
      sorted[key] = sortDeep(source[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * The bytes of one record on disk — exactly the block `atomicWriteJson` lands.
 * A caller that has to tell whether a write would change the file (the merge driver
 * later) takes the bytes from here instead of spelling a second serialization itself.
 *
 * The bytes are LF on every platform: the same record written on two machines has to be the
 * same bytes, so that "both sides are byte-identical, nothing to do" can hold at merge time.
 */
export function jsonBytes(value: unknown, options: JsonBytesOptions = {}): Uint8Array {
  const ordered = options.sortKeys === true ? sortDeep(value) : value;
  const text = JSON.stringify(ordered, null, 2);
  if (text === undefined) {
    throw new TypeError('the value jsonBytes received does not serialize to JSON (undefined / function / symbol)');
  }
  return utf8Bytes(text);
}

/** The reading of one record: present, or missing. Unparsable throws `RecordError`, see the module head. */
export type JsonRead =
  | {
      readonly kind: 'present';
      readonly value: unknown;
      /** The on-disk literal of every top-level JSON number, handed back only under the `numberLiterals` option (the integer reading of disk uses it to tell `4` from `4.0`). */
      readonly numberLiterals?: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'missing' };

export interface ReadJsonFileOptions {
  /**
   * Hand back the raw on-disk literal of every top-level JSON number as well. A JS number has
   * no integer/float distinction, `JSON.parse('4.0')` is just 4; the on-disk text is the only
   * evidence that tells an "integer" from a "decimal spelling".
   */
  readonly numberLiterals?: boolean;
}

/** The mark of a top-level JSON number: the literal hangs on a private symbol key JSON cannot spell, and recognising the mark is recognising the number. */
const numberLiteralMark = Symbol('superworker.jsonNumberLiteral');

type MarkedNumber = { readonly [numberLiteralMark]: string };

function isMarkedNumber(value: unknown): value is MarkedNumber {
  return typeof value === 'object' && value !== null && numberLiteralMark in value;
}

/**
 * The on-disk literal of every top-level JSON number (`{"a": 4.0}` → `{a: '4.0'}`). Parsing
 * uses a reviver that hangs each number leaf's original literal (`JSON.parse`'s third argument
 * `context.source`) on the mark, and only the root object's own cells are taken — a
 * configuration layer file is a flat object, so the root level is enough and nested cells are
 * not taken.
 */
function topLevelNumberLiterals(text: string): Record<string, string> {
  const annotated = JSON.parse(
    text,
    ((_key: string, value: unknown, context?: { readonly source?: string }) => {
      if (typeof value === 'number' && typeof context?.source === 'string') {
        return { [numberLiteralMark]: context.source };
      }
      return value;
    }) as (this: unknown, key: string, value: unknown) => unknown,
  ) as unknown;
  const out: Record<string, string> = {};
  if (!isJsonObject(annotated)) return out;
  for (const [key, cell] of Object.entries(annotated as Record<string, unknown>)) {
    if (isMarkedNumber(cell)) out[key] = cell[numberLiteralMark];
  }
  return out;
}

/**
 * The value of one record taken from bytes already in hand: the strict decode and the parse
 * `readJsonFile` performs, with its two decidable errors (`invalid_utf8` / `parse_failure`).
 *
 * Exported because a reader that has to keep the bytes it read parses those same bytes here instead
 * of reading the file a second time: the merge driver's three sides decide on the bytes (does the
 * merged result differ from `%A`?) *and* on the parsed record, and one read is the only way the two
 * cannot come from two different moments of the file.
 */
export function recordValueOf(
  bytes: Uint8Array,
  path: string,
  label: string = path,
  options: ReadJsonFileOptions = {},
): { readonly value: unknown; readonly numberLiterals?: Readonly<Record<string, string>> } {
  let text: string;
  try {
    text = utf8Text(bytes);
  } catch (error) {
    throw new RecordError('invalid_utf8', path, `${label} is not valid UTF-8: ${messageOf(error)}`, {
      cause: error,
    });
  }
  try {
    const value = JSON.parse(text) as unknown;
    if (options.numberLiterals !== true) return { value };
    return { value, numberLiterals: topLevelNumberLiterals(text) };
  } catch (error) {
    throw new RecordError('parse_failure', path, `${label} parse failure: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

/**
 * Read one record. `label` is the name the caller shows people (`state.json`,
 * `signals/<line>/<node>.json`); errors name it, and the path itself is the default.
 */
export async function readJsonFile(
  path: string,
  label: string = path,
  options: ReadJsonFileOptions = {},
): Promise<JsonRead> {
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (isMissingPath(error)) return { kind: 'missing' };
    throw error;
  }
  return { kind: 'present', ...recordValueOf(bytes, path, label, options) };
}

/**
 * Land a block of bytes onto `path` as a whole: readers see only the old record or the new one.
 * The temporary file shares the target's directory, is created exclusively, renamed after fsync;
 * on failure it is cleared away and the original error is handed out.
 */
export async function atomicWriteBytes(path: string, payload: Uint8Array): Promise<void> {
  await landTemp(path, payload, (tmp) => renameWithRetry(tmp, path), false);
}

export async function atomicWriteJson(
  path: string,
  value: unknown,
  options: JsonBytesOptions = {},
): Promise<void> {
  await atomicWriteBytes(path, jsonBytes(value, options));
}

/** The participants of one record transaction: the record files it writes, and the directories whose listings tell what its body laid down. */
export interface RecordTransactionOptions {
  /** The record files the round writes: each one's bytes are taken before the body runs and put back by byte if it throws. */
  readonly files: readonly string[];
  /**
   * The directories the round may add names to (a node directory, with the session note beside it): a
   * name that appeared during the round is the round's own, and `discard` takes it away on rollback.
   */
  readonly dirs?: readonly string[];
  /**
   * The caller's own removal of one name the round added. The record files are restored by their
   * snapshots; a directory and whatever hangs beside it are not records, so the caller that knows the
   * shape of its own tree removes them.
   */
  readonly discard?: (name: string) => void | Promise<void>;
}

/** The bytes of one file, or null when it is not there (nothing to put back). */
async function snapshotBytes(path: string): Promise<Uint8Array | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

/**
 * The names in one directory, for the rollback readings of `recordTransaction`: an absent directory
 * reads as an empty listing (the round added nothing there, because there was nothing there to add
 * to), and a location that is not a directory at all — a plain file where a directory is expected —
 * fails loudly through `readdirSync` (`ENOTDIR`) instead of quietly reading as "no names".
 *
 * The probe before `readdirSync` is `existsSync`, deliberately not `isOccupied` or
 * `isDirectoryThere` (`fs-helpers.ts`): routing this through `isOccupied` would turn a permission
 * error into a throw where the rollback only needs "did names appear", and `isDirectoryThere` would
 * read a file at that location as an empty listing — the ENOTDIR a rollback should never hide. The
 * two readings stay apart until one three-state reading (absent / occupied / unreadable) can be
 * handed to both.
 */
function listingOf(dir: string): Set<string> {
  if (!existsSync(dir)) return new Set();
  return new Set(readdirSync(dir, { withFileTypes: true }).map((entry) => entry.name));
}

/**
 * Run one round of record writes as a transaction: the named record files are snapshotted before the
 * body runs, the named directories' listings are taken with them, and a body that throws puts the files
 * back by byte and hands every name the body added to `discard` — no half record is left behind.
 *
 * The rollback is a round of its own: every snapshot's restore and every discarded name is attempted,
 * each one on its own — a step that fails is collected and the round goes on, so one stuck file cannot
 * leave the rest of the transaction standing half-rolled-back. When the round is done and something did
 * fail along it, one aggregate error is thrown with the body's own error as its `cause`: the reason the
 * transaction rolled back is the error a reader needs first, and a disk failure of the rollback must
 * never take its place. A rollback that completes cleanly hands out the body's error as it is.
 *
 * The rollback list is the caller's declaration, not a hand-kept list inside the round: a round that
 * grows another landing point names its files and directories in one place, and the restore covers them
 * all without a second edit.
 */
export async function recordTransaction<T>(
  options: RecordTransactionOptions,
  body: () => Promise<T>,
): Promise<T> {
  const snapshots: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const path of options.files) {
    const bytes = await snapshotBytes(path);
    if (bytes !== null) snapshots.push({ path, bytes });
  }
  const listings = (options.dirs ?? []).map((dir) => ({ dir, names: listingOf(dir) }));
  try {
    return await body();
  } catch (error) {
    const failures: string[] = [];
    for (const snap of snapshots) {
      try {
        await atomicWriteBytes(snap.path, snap.bytes);
      } catch (restoreError) {
        failures.push(`restore ${snap.path}: ${messageOf(restoreError)}`);
      }
    }
    for (const { dir, names } of listings) {
      let current: Set<string>;
      try {
        current = listingOf(dir);
      } catch (listError) {
        failures.push(`list ${dir}: ${messageOf(listError)}`);
        continue;
      }
      for (const name of current) {
        if (names.has(name)) continue;
        try {
          await options.discard?.(name);
        } catch (discardError) {
          failures.push(`discard ${join(dir, name)}: ${messageOf(discardError)}`);
        }
      }
    }
    if (failures.length > 0) {
      throw new Error(
        'the transaction failed, and its rollback did not finish cleanly — the original failure ' +
          'is the cause, and these rollback steps failed too:\n' +
          failures.map((line) => `  - ${line}`).join('\n'),
        { cause: error },
      );
    }
    throw error;
  }
}

/**
 * Land a block of bytes onto `path` by **exclusive creation**: the file either appears whole (the
 * first writer wins) or, when it is already there, is not touched by one byte and Node's own
 * `EEXIST` is handed out — the disk's decidable "already there" (the caller branches on the code;
 * the foundation adds no vocabulary of its own).
 *
 * The landing is a same-directory temporary file written out and synced, then hard-linked onto the
 * target name: the link is the moment the file comes into existence, so a reader sees either the
 * old nothing or the whole new file, never half of one, and two creators racing on one target name
 * cannot both win — the second link reports `EEXIST` and its temporary file is cleared. This is
 * the run doc's landing (`<record>/nodes/<node>/run.md`): the first dispatch preparation sets it up,
 * and whatever a live session has written into it since is never overwritten.
 */
export async function exclusiveCreateBytes(path: string, payload: Uint8Array): Promise<void> {
  // The self-contained Node declarations (`src/node-runtime.d.ts`) do not carry the hard link yet;
  // the widened view stays local to this landing until the declaration learns it.
  const linkIntoPlace = fsPromises as typeof fsPromises & {
    link(from: string, to: string): Promise<void>;
  };
  await landTemp(path, payload, (tmp) => linkIntoPlace.link(tmp, path));
}

/**
 * The one landing a block of bytes onto `path` goes through: the temporary file sits in the target's
 * own directory (a cross-directory rename leaves half a file on the way), is created exclusively,
 * written out and fsynced; `place` is the one step that differs between the two landings — a rename
 * onto the target (atomic write) or a hard link onto it (exclusive creation). The temporary file is
 * cleared either way once `place` is done (after a rename it is already gone), and on any failure the
 * handle is closed, the temporary file is cleared and the original error is handed out as it is — the
 * original record stays as it was, and a reader sees either the old file or the new one, never half.
 *
 * The temporary name's rule, the fsync moment and the failure cleanup therefore have one home: a
 * hardening of any of them lands for both writers at once instead of one of them keeping half the fix.
 */
async function landTemp(
  path: string,
  payload: Uint8Array,
  place: (tmp: string) => Promise<void>,
  cleanupAfterPlace = true,
): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  const tmp = join(dir, tempName(basename(path)));
  try {
    handle = await open(tmp, 'wx');
    await handle.writeFile(payload);
    // Test-only opt-out for fast-lane fixtures (`tools/test-all.mjs`); production and SW_SLOW=1 always fsync.
    if (process.env.SW_SKIP_FSYNC !== '1') await handle.sync();
    await handle.close();
    handle = undefined;
    await place(tmp);
  } catch (error) {
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch {
        // A handle that will not close goes away with the process; a failed cleanup must not cover
        // the original error that is about to be handed out.
      }
    }
    await discardTemp(tmp);
    throw error;
  }
  if (cleanupAfterPlace) await discardTemp(tmp);
}

let tempSequence = 0;

function tempName(target: string): string {
  tempSequence += 1;
  const entropy = `${Date.now().toString(36)}-${tempSequence}-${Math.random().toString(36).slice(2, 10)}`;
  return `.${target}.${entropy}.tmp`;
}

/** A rename meeting a process that is reading (a brief standoff on Windows) backs off and retries. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (!isBusyPath(error) || attempt >= RETRY_ATTEMPTS) throw error;
      await sleep(RETRY_BASE_MS * attempt);
    }
  }
}

/**
 * Clear a leftover temporary file: the foundation's one removal protocol, in its never-throwing
 * spelling (`fs-helpers.tryUnlinkWithRetry`) — absent counts as cleared, a brief standoff (EPERM,
 * EACCES, EBUSY) backs off and retries, and if it will not clear it is left in place: the original
 * error is the thing to hand out. Leaving a `.<name>.<entropy>.tmp` behind is silent, so it must
 * not be given up on the first busy reading.
 */
async function discardTemp(tmp: string): Promise<void> {
  await tryUnlinkWithRetry(tmp);
}
