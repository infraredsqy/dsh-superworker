/**
 * The record directory's layout: the one table the four layout files come from, the landing that
 * writes them, and the two readings of "deliberately set up" (`init`'s marks, the doctor's check).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { bytesEqual, isDirectoryThere, isFileThere } from '../fs-helpers.ts';
import { atomicWriteBytes, utf8Bytes } from '../jsonio.ts';
import { withLedgerLock } from '../ledgerlock.ts';
import type { RecordPaths } from '../paths.ts';

/**
 * `.superworker/.gitignore`: where the three machine pieces go (dispatch, worktrees, a node's temp).
 * Written with LF like every other file a machine reads.
 */
const GITIGNORE_BODY = [
  "# This tool's own machinery: where dispatch lands, worktrees, the temp files a node produces.",
  'meta/',
  'worktrees/',
  'temp/',
  '',
].join('\n');

/**
 * `.superworker/.gitattributes`: the line endings of these files are ours, and every record under the directory
 * merges entry-wise rather than line by line.
 *
 * The record line is a pattern, not a list of names: a record the driver is handed is recognised by its own shape
 * (the four it names, then the anonymous one-collection-of-`id`-entries rule), so a record that changes hands — one
 * did, from the engine to a plugin — keeps merging without this file being edited again. The one file that steps out
 * is the layout's own settings: `config.json` is one setting, not a table of entries. Handed to the driver it is
 * none of the four records and not the anonymous one-collection shape either, so the driver rejects it (exit 2, not
 * a byte written); `-merge` steps it out here instead, and git leaves the two settings to a person.
 */
const GITATTRIBUTES_BODY = [
  '# The line endings of these files are ours: every record is written with LF, and no machine\'s',
  '# core.autocrlf has any business rewriting that.',
  '** -text',
  '',
  '# Records merge entry-wise, not line by line; the driver is sw-merge-ledger, and that command is',
  '# registered in each machine\'s git config (ledger.register). Every JSON under this directory is a',
  '# record and goes to the driver -- the settings file is one setting, not a table of entries, so it',
  '# steps out of that line explicitly.',
  '*.json merge=superworker',
  'config.json -merge',
  '',
].join('\n');

/** `.superworker/AGENTS.md`: how to use this directory. The engine writes it at init time and the project carries it along. */
const LEDGER_AGENTS_BODY = [
  '# .superworker usage note',
  '',
  '> This file (`.superworker/AGENTS.md`) must not exceed 100 lines.',
  '> This file is written and maintained by this tool at `init` time. **To change it, ask the user first** -- once they have said "go ahead", then touch it.',
  '',
  'This directory is the superworker pipeline\'s ledger: `ideas.json`, `state.json` and',
  '`signals/` are the pipeline\'s records, and `nodes/<uuid>/` holds the spec and the deliverable of',
  'each slot (DAG node).',
  '',
  '- Records are read and written only through the pipeline\'s words (`dag …`, `plan`); hand-editing the JSON is forbidden, and so is reading `ideas.json` raw -- use the tool\'s list / plan output.',
  '- Process artifacts belonging to one slot (probes, raw output, self-check scripts) go in `.superworker/nodes/<uuid>/temp/`, which is temporary and not committed: do not submit them as deliverables.',
  '- Everything else temporary goes in `.tmp/` at the workspace root.',
  '- `meta/`, `worktrees/` and `nodes/<id>/temp/` are kept out of the repository by `.gitignore`; do not move anything from inside them out by hand and commit it.',
  '',
].join('\n');

/**
 * `.superworker/config.json` as the layout table's own body: an empty object, LF, no trailing newline — the record
 * writers' own byte rule (`src/jsonio.ts`). It is the spelling without a starter preset: `init` hands in the
 * preset's document instead (`writeLayoutFiles`' `configBody`), and this one stays for a caller that asks for
 * the table's own body. A trailing newline would give this one record two byte readings.
 */
const EMPTY_CONFIG_BODY = '{}';

/**
 * The layout files, and the one table they come from: the name, the bytes, whether the file is an **init
 * marker** (the presence of the markers is what `isLedgerInitialized` reads), and whether it lands only
 * when absent. The writing, the init gate and the doctor's check of the layout all derive from here, so a
 * fifth layout file is added in one place and lands in all three at once.
 *
 * `.superworker/config.json` is the one file with a rule of its own: it is a record a person edits, so init lands it
 * only when it is absent (`force` is the one way to reset it), while the three constant files are repaired
 * whenever their bytes differ.
 */
interface LayoutFile {
  readonly name: string;
  readonly body: string;
  /** Whether this file's presence is part of "this `.superworker` was deliberately set up". */
  readonly initMarker: boolean;
  /** Land it only when the file is absent (or `force` was asked for): never to repair its bytes. */
  readonly onlyWhenAbsent?: boolean;
}

const LAYOUT_FILES: readonly LayoutFile[] = [
  { name: '.gitignore', body: GITIGNORE_BODY, initMarker: true },
  { name: '.gitattributes', body: GITATTRIBUTES_BODY, initMarker: true },
  { name: 'AGENTS.md', body: LEDGER_AGENTS_BODY, initMarker: false },
  { name: 'config.json', body: EMPTY_CONFIG_BODY, initMarker: false, onlyWhenAbsent: true },
];

/** Every layout file's name, in the order they land: what `init` lays down and what the doctor checks for. */
export const LAYOUT_FILE_NAMES: readonly string[] = LAYOUT_FILES.map((file) => file.name);

/**
 * The two marks init lands: only with these two files present does this `.superworker` count as deliberately set up.
 * Derived from the layout table above — a mark is a column of that table, not a second list of names.
 */
const INIT_MARKERS: readonly string[] = LAYOUT_FILES.filter((file) => file.initMarker).map(
  (file) => file.name,
);
/** The marks, under their own name: a legacy record directory is recognised by the same two files. */
export { INIT_MARKERS };

/**
 * Whether one record directory carries every init mark (`INIT_MARKERS`) — the one reading of
 * "deliberately set up", asked of this project tree's record directory and of the old directory a
 * migration may move. The marks are the layout table's own column, so a third mark lands in both
 * readings at once.
 */
export function carriesInitMarks(dir: string): boolean {
  return INIT_MARKERS.every((marker) => isFileThere(join(dir, marker)));
}

/** Whether this record directory counts as init-ed: the directory is there and both marks are there — a pure filesystem question, git is never asked. */
export function isLedgerInitialized(paths: RecordPaths): boolean {
  return isDirectoryThere(paths.recordDir) && carriesInitMarks(paths.recordDir);
}

/** The one gate the verbs that change records share: refuse when never init-ed, landing no byte and creating no directory. */
export function assertLedgerInitialized(paths: RecordPaths): void {
  if (isLedgerInitialized(paths)) return;
  throw new Error(
    `${paths.recordDir} was never init-ed (missing ${INIT_MARKERS.join(' or ')}). Ask \`init\` first.`,
  );
}

/**
 * Whether the layout file is already the bytes this run would write: the file's own bytes read in,
 * compared by the foundation's one byte reading (`fs-helpers.bytesEqual`); a file that cannot be
 * read is simply not a match.
 */
async function bytesMatch(path: string, payload: Uint8Array): Promise<boolean> {
  try {
    return bytesEqual(await readFile(path), payload);
  } catch {
    return false;
  }
}

/**
 * Land the layout files from the one table: the three constant files whenever their bytes differ,
 * `.superworker/config.json` only when absent (or `force`).
 *
 * `configBody` is the document a fresh (or force-reset) `config.json` lands with — `init` hands in
 * the starter preset's fields, so a workspace is born with them stated (and stays decoupled from the
 * global starter preset afterwards); absent, the table's own empty object lands. The bytes rule is
 * the record writers' own either way, so the document `init` lays down and the one `config set`
 * rewrites are the same shape.
 *
 * The config.json landing is a read → change → write of a record like any other, so it goes through the
 * record tree's lock, and whether the file is there is read **inside** that lock: a `config set` another
 * process is running right now is either finished (the file exists, and init leaves it alone) or not
 * started (the document lands first, and that write then queues behind). Without the lock, init could
 * look between a `set`'s read and its write and put the whole document back.
 *
 * The lock is taken only when this run really has that write to do: a run with nothing to land on
 * config.json (every second `init`) answers at once instead of queueing behind a `config set` that holds
 * the lock, or waiting out a lock file a dead holder left behind. The gate outside the lock is a plain
 * filesystem read; the one inside asks again, so the write acts on an answer that still holds. When the
 * lock is needed it is taken around the whole landing, so a lock nobody can get leaves no half of the
 * layout behind: nothing lands, and the directory does not read as init-ed.
 */
export async function writeLayoutFiles(
  paths: RecordPaths,
  force: boolean,
  configBody?: string,
): Promise<string[]> {
  const written: string[] = [];
  const gated = LAYOUT_FILES.filter((file) => file.onlyWhenAbsent === true);

  /** The one landing, in table order: the constant files, then the ones that only land when absent. */
  const land = async (): Promise<void> => {
    for (const file of LAYOUT_FILES) {
      const path = join(paths.recordDir, file.name);
      const payload = utf8Bytes(
        file.name === 'config.json' && configBody !== undefined ? configBody : file.body,
      );
      if (file.onlyWhenAbsent === true) {
        // `force` is the one way to reset what a person wrote; without it an existing config.json is never touched.
        if (!force && isFileThere(path)) continue;
      } else if (await bytesMatch(path, payload)) continue;
      await atomicWriteBytes(path, payload);
      written.push(file.name);
    }
  };

  if (force || gated.some((file) => !isFileThere(join(paths.recordDir, file.name)))) {
    await withLedgerLock(paths, land);
  } else {
    await land();
  }
  return written;
}

/**
 * Bring one constant layout file's bytes current, under the same rule the whole landing applies:
 * written when its bytes differ, untouched when they match. `name` must be one of the layout table's
 * constant names — the migration asks for the one file whose driver attribute moves with a directory
 * rename, and the constant body is the only spelling of the new attribute there is.
 */
export async function repairLayoutFile(paths: RecordPaths, name: string): Promise<boolean> {
  const file = LAYOUT_FILES.find((entry) => entry.name === name);
  if (file === undefined || file.onlyWhenAbsent === true) return false;
  const path = join(paths.recordDir, file.name);
  const payload = utf8Bytes(file.body);
  if (await bytesMatch(path, payload)) return false;
  await atomicWriteBytes(path, payload);
  return true;
}
