/**
 * The landing spot of the spark pool, its vocabulary, and the read and write of its own record: this
 * plugin's own record layer.
 *
 * The pool lives with the rest of this project's records, at `<project root>/.superworker/sparks.json`:
 * clearing `temp/` does not touch it, and it travels with the project wherever the project goes.
 * **The pool belongs to this plugin, and whoever owns a record writes it.** The record base — the
 * byte format, the atomic landing, the reader, the record lock, the moments — is the engine's one
 * foundation, reached only through the seam the host hands in (`ctx.base`, see `src/plugins/base.ts`
 * in the engine): every call below takes that `base` beside the project root and keeps none of the
 * mechanics here. What is left in this layer is the pool's own: its landing path, its lock path
 * (`<root>/.superworker/meta/sparks.lock`, deliberately not the record tree's `ledger.lock`, not the
 * issue pool's lock, not the instruction account's — each record gets its own lock, and no operation
 * holds two of them), its vocabulary, and the read and write of its own fields (the pool's shape
 * checks and the `sparks` table).
 *
 * **The record's shape is the one the merge driver can merge without knowing whose it is.** A
 * top-level `version` beside one collection (`sparks`), every entry carrying its own `id` under it:
 * that is exactly the shape `.superworker/.gitattributes` sends through the entry-wise merge
 * (`*.json merge=superworker`), so two machines' sparks come back together one entry at a time and
 * the layout files need no entry for a plugin record. A spark's `id` is a uuid, minted here, so two
 * machines never mint the same one and an entry that survives one side's merge is always the entry
 * that side wrote.
 *
 * The pool's bytes are the base's `writeJson` with the deep key sort — the same byte rules as the
 * engine's own records (two-space indent, non-ASCII as it is, deeply sorted keys, LF on every
 * platform, no trailing newline), and a write is atomic.
 *
 * The moment a record carries (`created_at`) is the engine's seconds-shape timestamp, taken from the
 * seam's `nowSeconds` — the pool does not keep a clock of its own.
 *
 * The runtime hands in the base of a relative path as well: always resolved from the project root
 * `root` the host hands in (a plugin is given no working directory).
 */
import { join } from 'node:path';

// The record directory's name is spelled here because a plugin's tool file cannot import the engine's constant.
const RECORD_DIR_NAME = '.superworker';

export function sparksPath(root) {
  return join(root, RECORD_DIR_NAME, 'sparks.json');
}

/**
 * Where the pool's cross-process lock lands: `<root>/.superworker/meta/sparks.lock`.
 *
 * Deliberately not a lock that already belongs to another record: the two protocols can never stand
 * in for each other, and no operation ends up holding both. The protocol itself is the engine's one
 * record lock, taken through the seam's `withLock` (exclusive creation, a 50 ms probe, a 10 s limit,
 * a decidable `lock_timeout` naming the path).
 */
export function sparksLockPath(root) {
  return join(root, RECORD_DIR_NAME, 'meta', 'sparks.lock');
}

/**
 * What a spark stands at: not turned into graph work yet, turned into a node or a cycle, or set aside.
 *
 * The three words are the record's own; a hand-edited word outside them is read by the projection
 * that draws it (`src/model/spark.ts`), not repaired here.
 */
export const VALID_STATUSES = Object.freeze(['open', 'promoted', 'dropped']);

/** The line ending of the text a command hands back to a person (stdout only); a record on disk is LF on every platform. */
export const EOL = process.platform === 'win32' ? '\r\n' : '\n';

// ═══ Reading and writing ═════════════════════════════════════════════════════

/**
 * Read the pool: absent means an empty pool; bad bytes and unparsable text are the base's decidable
 * errors handed up as they are (`invalid_utf8` / `parse_failure`) and are never repaired
 * automatically. A file that parses but is not one pool reports here: this shape is the pool's own.
 */
export async function readSparks(root, base) {
  const path = sparksPath(root);
  const reading = await base.readJson(path, 'sparks.json');
  if (reading.kind === 'missing') return { version: 1, sparks: {} };
  const data = reading.value;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('sparks.json is not an object (one pool per file)');
  }
  const sparks = data.sparks;
  if (sparks === undefined) data.sparks = {};
  else if (sparks === null || typeof sparks !== 'object' || Array.isArray(sparks)) {
    throw new Error('sparks.json holds no "sparks" table');
  }
  return data;
}

/** Write the whole pool: the base's atomic landing, the pool's own byte habit (deeply sorted keys). */
export async function writeSparks(root, data, base) {
  await base.writeJson(sparksPath(root), data, { sortKeys: true });
}

// ═══ One read-modify-write at a time, in this process and across processes ═══

/**
 * Run one pool "read → change → write" exclusively, through the seam's record lock under the pool's
 * own lock path: inside this process, same-path bodies queue on a promise chain; across processes,
 * the lock file (`sparksLockPath`) is held from the snapshot through the write, so a second process
 * writing the same pool waits instead of overwriting.
 *
 * A body must not take the lock again for the same pool; nothing in this folder calls one command
 * from inside another, so nothing ever would. The reading verb stays out of the lock: a write lands
 * atomically, so a read never needs it and must not wait behind a write.
 */
export function withSparksLock(root, body, base) {
  return base.withLock(sparksLockPath(root), body, { label: 'spark pool' });
}

// ═══ Small pieces ════════════════════════════════════════════════════════════

export function missingSpark(id) {
  return new Error(`spark "${id}" not found`);
}
