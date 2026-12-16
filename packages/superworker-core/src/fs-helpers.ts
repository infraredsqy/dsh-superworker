import { statSync } from 'node:fs';
import { rm, unlink } from 'node:fs/promises';

/**
 * Small helpers for disk and waiting: the retry cadence, and telling Node error codes apart.
 *
 * The backoff cadence (removing a file and waiting a while share the same limit and
 * interval): small steps within the limit, past the limit the error is handed out
 * as it is, never silently continued.
 */

/** Base of the retry backoff: after the n-th failure wait `RETRY_BASE_MS * n` milliseconds before trying again. */
export const RETRY_BASE_MS = 50;

/** Total attempts of the same step (the first one included). */
export const RETRY_ATTEMPTS = 4;

/** Wait a while as such (the cadence of backoff retries); it continues by itself when the time is up. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

/** The code of a Node disk error (`ENOENT`, `EEXIST`, `EPERM` …); no code means an empty answer. */
export function errorCodeOf(error: unknown): string | undefined {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

/**
 * The one line an error answer carries: an error's message as a sentence, whatever was thrown. The
 * one spelling for every sentence that names a failure, so the record IO foundation and its readers
 * cannot drift into two wordings of the same throw.
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether a value is a JSON object: not null, an object, and not an array. The one shape reading of
 * "this cell is a table" — records, declarations, tickets, layer files and plugin answers all ask it
 * — so the tree cannot drift into two spellings of the same judgement (an array or a bare word is
 * not an object anywhere). Only the shape question is shared here: each caller keeps its own
 * tolerance for what a shape that is not an object means (some swallow it, some throw).
 */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether two byte strings are the same: length first, then byte by byte. The one reading behind
 * both "is the file already the bytes we would write" (the layout repair) and "would the merged
 * result rewrite the file" (the merge driver) — one comparison, so the two judgements cannot change
 * their strictness separately.
 */
export function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/** This step failed because the target was absent all along (even the enclosing directory is only a plain file). */
export function isMissingPath(error: unknown): boolean {
  const code = errorCodeOf(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** This step failed because another process is holding the target right now (a brief standoff on Windows). */
export function isBusyPath(error: unknown): boolean {
  const code = errorCodeOf(error);
  return code === 'EPERM' || code === 'EACCES';
}

/** This step failed because the target is already there (an exclusive creation met an existing file). */
export function isExistingPath(error: unknown): boolean {
  return errorCodeOf(error) === 'EEXIST';
}

/**
 * A path as it is shown and compared: backslashes folded to forward slashes. The one spelling of
 * "a path a person reads" — the layout's spec path, the merge driver's verdict, its record-tree
 * lookup and the exclude line all take it from here, so a path compared in two places cannot be
 * compared by two spellings.
 */
export function toPosixSlashes(path: string): string {
  return path.replace(/\\/gu, '/');
}

/** The same path cut into segments: the folded spelling above, split on `/`. */
export function splitPosixSlashes(path: string): string[] {
  return toPosixSlashes(path).split('/');
}

/**
 * Whether this location is a file. The reading is the same everywhere it is asked — is a layout file
 * in place, is the old directory one `init` laid down, is a settings file at the new home — so it is
 * written once:
 *
 * - a path that is not there answers "no such file" (`ENOENT` / `ENOTDIR`, an absent directory
 *   included): a cell that was never written is an answer, not a failure;
 * - any other disk error is thrown as it is: a permission or a handle that stops the question is not
 *   the same fact as an absent file, and folding it into "no" is how a writer rewrites what it could
 *   not read.
 */
export function isFileThere(path: string): boolean {
  return statsSay(path, (stats) => stats.isFile());
}

/** Whether this location is a directory, by the one reading above: absent answers "no", every other disk error is thrown. */
export function isDirectoryThere(path: string): boolean {
  return statsSay(path, (stats) => stats.isDirectory());
}

/**
 * Whether anything is at this location at all — a file, a directory, whatever the name holds. The
 * question a caller asks when the name itself is the fact: is the new record directory free to land
 * (a plain file there is not free either), is this position occupied before an answer is asked about
 * it. `isFileThere` / `isDirectoryThere` answer a narrower question and must not stand in for this
 * one — a file where a directory is expected would read as "nothing there".
 */
export function isOccupied(path: string): boolean {
  return statsSay(path, () => true);
}

function statsSay(path: string, reading: (stats: ReturnType<typeof statSync>) => boolean): boolean {
  try {
    return reading(statSync(path));
  } catch (error) {
    if (isMissingPath(error)) return false;
    throw error;
  }
}

/**
 * The standoff readings a removal retries on: both spellings of the standoff code `isBusyPath` takes
 * (some runtimes report "another process holds it" as a PermissionError; Node on Windows spells the
 * same share violation `EBUSY`). Every removal in the record IO foundation reads it from here, so no
 * second list can drift shorter than this one.
 */
export function isBusyRemoval(error: unknown): boolean {
  return isBusyPath(error) || errorCodeOf(error) === 'EBUSY';
}

/**
 * Remove a record file:
 * absent counts as removed already; on a standoff it backs off and retries at the step's
 * own cadence, and if the standoff is still there once the limit is reached the error is
 * handed out as it is. The standoff readings come from `isBusyRemoval` above.
 */
export async function unlinkWithRetry(path: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await unlink(path);
      return;
    } catch (error) {
      if (isMissingPath(error)) return;
      if (!isBusyRemoval(error) || attempt >= RETRY_ATTEMPTS) throw error;
      await sleep(RETRY_BASE_MS * attempt);
    }
  }
}

/**
 * Remove a whole directory tree, on the same reading as the file removal above: absent counts as
 * removed already; a standoff (another process still holding a file inside the tree, or the
 * directory itself) backs off at the step's own cadence and is retried, and if it is still there
 * once the limit is reached the error is handed out as it is.
 *
 * A record's directory is not a record — it goes only after the records that named it have landed
 * — but on Windows a directory that is still held throws `EPERM` / `EBUSY` rather than disappearing,
 * and a caller reading that as "nothing happened" would be wrong about the record that already
 * moved. So the deletion reads the standoff the way every other removal here does, instead of
 * trusting `force` (which only swallows `ENOENT`).
 */
export async function rmDirWithRetry(path: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await rm(path, { recursive: true, force: true });
      return;
    } catch (error) {
      if (isMissingPath(error)) return;
      if (!isBusyRemoval(error) || attempt >= RETRY_ATTEMPTS) throw error;
      await sleep(RETRY_BASE_MS * attempt);
    }
  }
}

/**
 * The same removal in its never-throwing spelling, for a leftover nobody is waiting on: a temporary
 * file the caller is about to hand out the *original* error over. Absent counts as cleared, a
 * standoff is retried at the same cadence over the same readings (it is the loop above), and once
 * the limit is reached the file is left where it is — a second error must not cover the first, and
 * the next write to that directory's record lands beside it.
 */
export async function tryUnlinkWithRetry(path: string): Promise<void> {
  try {
    await unlinkWithRetry(path);
  } catch {
    // Deliberately silent: see the paragraph above.
  }
}
