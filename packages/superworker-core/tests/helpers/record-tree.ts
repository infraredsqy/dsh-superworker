import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';

/**
 * The disk reads the suites assert with: the record tree's node directories, the temp files an
 * atomic write leaves (or must not leave), the bytes of one file, the byte-unchanged assertion
 * every refusal pins, and the one directory walk the per-file snapshots share.
 */

/** The node directories on disk (`<record>/nodes/`, names only, sorted); a record dir with no `nodes/` reads as none. */
export function nodeDirs(root: string): string[] {
  const dir = join(root, '.superworker', 'nodes');
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

/** The `.tmp` files sitting in one directory, names only: what an atomic write cleans up after itself. */
export function tmpFiles(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith('.tmp'));
}

/** One file's bytes, or null when it is absent: the `before` half of `expectRecordUnchanged`. */
export function recordBytes(path: string): Buffer | null {
  return existsSync(path) ? readFileSync(path) : null;
}

/**
 * The named records are still the bytes they were: a refused call must not rewrite one byte, and a
 * file absent before the call counts as unchanged when it is absent after it too. One path with its
 * own snapshot, or a list of paths with the snapshots in the same order.
 */
export function expectRecordUnchanged(
  paths: string | readonly string[],
  before: Buffer | null | readonly (Buffer | null)[],
): void {
  const list = Array.isArray(paths) ? [...paths] : [paths];
  const was = Array.isArray(before) ? [...before] : [before];
  for (const [index, path] of list.entries()) {
    expect(recordBytes(path), `${path} moved`).toEqual(was[index]);
  }
}

/** One walked entry: its path relative to the walk root (forward slashes), its full path, and whether it is a directory. */
export interface WalkEntry {
  readonly rel: string;
  readonly full: string;
  readonly directory: boolean;
}

/**
 * Walk a directory depth-first, handing every entry — files and directories both — to the visitor,
 * each level's names sorted so the walk order is one this machine's locale does not choose.
 */
export function walkTree(root: string, visit: (entry: WalkEntry) => void): void {
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const full = join(dir, entry.name);
      visit({ rel, full, directory: entry.isDirectory() });
      if (entry.isDirectory()) walk(full, rel);
    }
  };
  walk(root, '');
}
