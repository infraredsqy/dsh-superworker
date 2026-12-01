/**
 * The merge driver's registration: the one absolute-form command string this package writes and
 * reads, its reading against this machine, and the two `git config --local` keys — the mechanical
 * layer `register` and the migration both land through.
 */
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GitRunner } from '../git.ts';
import { isFileThere, messageOf } from '../fs-helpers.ts';
import { configKeyArgs, configValueOf, type CheckoutProbe } from './git-facts.ts';

/** How the merge driver's two keys read this time. */
export type MergeDriverReading =
  /** The two keys were written now: there was no registration, or the one there did not answer this machine. */
  | 'written'
  /** A registration this machine really answers was already there and was left exactly as it was. */
  | 'kept'
  /** No writable git config (no runner, not a checkout, or git refused). */
  | 'skipped-no-config';

// ── the merge driver's registration string ───────────────────────────────────

/** The args git hands a merge driver, in its own order — one array, and both the command string and the reading pattern are built from it. */
const MERGE_DRIVER_ARGS = ['%O', '%A', '%B', '%P'] as const;

/** The same args as they appear in the driver string. */
const MERGE_DRIVER_ARGS_TEXT = MERGE_DRIVER_ARGS.join(' ');

/** The built entry the absolute form points at (a sibling of `dist/index.mjs`). */
const MERGE_DRIVER_PRODUCT = 'merge-ledger.mjs';

/**
 * The built entry the absolute form points at. Three shapes are shipped or run, and the entry sits
 * beside this module in only the first of them:
 *
 * - the engine product itself (`dist/index.mjs`): its sibling `merge-ledger.mjs`;
 * - the host bundle (`lib/host/index.js`, which inlines this module): the entry did not come along,
 *   and the package carries it where the publishing surface lists it,
 *   `packages/superworker-core/dist/`;
 * - run from source (a test importing `src/`): the product `pnpm build` lays in the package's `dist/`
 *   — two directories above this module's own folder inside `src/`.
 *
 * The first candidate that is a file here wins. When none is, the first is named as it stands: a
 * driver string that points at nothing is worth seeing spelled out rather than guessed around.
 */
function mergeLedgerProductPath(): string {
  const here = fileURLToPath(import.meta.url);
  const dir = dirname(here);
  const candidates = basename(here).endsWith('.ts')
    ? [resolve(dir, '..', '..', 'dist', MERGE_DRIVER_PRODUCT)]
    : [
        join(dir, MERGE_DRIVER_PRODUCT),
        resolve(dir, '..', '..', 'packages', 'superworker-core', 'dist', MERGE_DRIVER_PRODUCT),
      ];
  return candidates.find((candidate) => isFileThere(candidate)) ?? candidates[0]!;
}

/**
 * The string written into `merge.superworker.driver`, in the one form this package writes and reads:
 * `process.execPath` (node) plus this package's built entry, both quoted — a Windows node path has
 * spaces in it, and git splits the driver string on spaces. The registration names no command on
 * `PATH`: a form that depends on what a machine happens to have installed answers on one machine and
 * dies on the next, and a registration spelled out in full is one the reader can actually judge.
 */
export function mergeDriverCommand(): string {
  return `"${process.execPath}" "${mergeLedgerProductPath()}" ${MERGE_DRIVER_ARGS_TEXT}`;
}

/**
 * The absolute form this package writes: the quoted node path, the quoted built entry, then git's args —
 * the args spelled from `MERGE_DRIVER_ARGS`, the same array the command string is built from. A second
 * literal copy of `%O %A %B %P` here would let a change of order (or one arg more) go unrecognised by the
 * reader, and the registration a person's machine really answers would be judged dead and rewritten.
 */
const ABSOLUTE_FORM = new RegExp(`^"([^"]+)" "([^"]+)" ${MERGE_DRIVER_ARGS_TEXT}$`);

/** The absolute form as this machine reads it: its shape, the two paths it names, and which of them are not here. */
export interface AbsoluteFormReading {
  /** Whether the string has the shape this package writes (two quoted paths, then git's args). */
  readonly shaped: boolean;
  /** The two quoted paths in order (the interpreter first, this package's built entry second); empty when it is not shaped. */
  readonly paths: readonly string[];
  /** The quoted paths that are not files on this machine; empty when it is shaped and both are there. */
  readonly missing: readonly string[];
}

/**
 * Read an absolute-form registration against this machine. The absolute form is the only form this
 * package writes; a registration is only worth the green cell when the thing it names can actually
 * be answered here, so the interpreter **and** the built entry both have to be present. A moved
 * checkout leaves both paths behind, and the string that pointed at them is dead — it must not be
 * certified as "works on this machine".
 */
export function readAbsoluteForm(driver: string): AbsoluteFormReading {
  const match = ABSOLUTE_FORM.exec(driver);
  if (match === null) return { shaped: false, paths: [], missing: [] };
  const paths = [match[1]!, match[2]!];
  const missing = paths.filter((path) => !isFileThere(path));
  return { shaped: true, paths, missing };
}

/**
 * Whether this machine really answers one registered driver string: the absolute form only, with
 * both quoted paths files here. One predicate for the writer and the doctor, so what is written and
 * what is judged cannot describe two different forms — anything else on the key is dead, whatever
 * once wrote it.
 */
export function driverRunsHere(driver: string): boolean {
  const absolute = readAbsoluteForm(driver);
  return absolute.shaped && absolute.missing.length === 0;
}

// ── the two attachments git writes ───────────────────────────────────────────

interface MergeDriverOutcome {
  readonly reading: MergeDriverReading;
  /** The command `merge.superworker.driver` holds after this run, or null when the registration was skipped. */
  readonly command: string | null;
  readonly warning?: string;
}

/**
 * Write the two keys through `git config --local`, and nothing else: git owns the config file's
 * locking, atomicity and every other section in it, so the engine writes no config byte itself.
 * The first key that comes back non-zero is the failure, named with git's own first stderr line.
 * Exported because the migration re-registers the same pair, through the same one writer.
 */
export async function writeMergeDriverKeys(
  root: string,
  git: GitRunner,
  command: string,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly detail: string }> {
  const name = 'superworker ledger three-way merge';
  const wroteName = await git.run(root, ['config', '--local', 'merge.superworker.name', name]);
  const wroteDriver = await git.run(root, [
    'config',
    '--local',
    'merge.superworker.driver',
    command,
  ]);
  const failed = [wroteName, wroteDriver].find((result) => result.code !== 0);
  if (failed === undefined) return { ok: true };
  const detail = failed.stderr.trim().split(/\r?\n/)[0] ?? '';
  return {
    ok: false,
    detail: `git config exited ${failed.code}${detail === '' ? '' : ` (${detail})`}`,
  };
}

/**
 * Register the merge driver through `git config --local`: git owns the config file's locking,
 * atomicity and every other section in it, so the engine writes no config byte itself.
 *
 * The registration is read first. One this machine really answers is left exactly as it is — an
 * existing working driver is not rewritten behind a person's back, and re-running `init` therefore
 * has no side effect on it. Only a missing or dead registration is replaced, with the command computed now.
 */
export async function writeMergeDriver(
  root: string,
  probe: CheckoutProbe,
): Promise<MergeDriverOutcome> {
  if (probe.kind !== 'checkout') {
    return {
      reading: 'skipped-no-config',
      command: null,
      warning:
        `The merge driver was not registered because ${probe.note}, so two branches that both changed ` +
        'a record come back as a plain git conflict.',
    };
  }
  try {
    const read = await probe.git.run(root, configKeyArgs('merge.superworker.driver'));
    const registered = configValueOf(read) ?? '';
    if (registered !== '' && driverRunsHere(registered)) {
      // Already there and answerable here: kept byte for byte, and the report says which string it is.
      return { reading: 'kept', command: registered };
    }
    const command = mergeDriverCommand();
    const wrote = await writeMergeDriverKeys(root, probe.git, command);
    if (!wrote.ok) {
      return {
        reading: 'skipped-no-config',
        command: null,
        warning:
          `The merge driver was not registered: ${wrote.detail}. Two branches that both changed a record ` +
          'come back as a plain git conflict.',
      };
    }
    return { reading: 'written', command };
  } catch (error) {
    return {
      reading: 'skipped-no-config',
      command: null,
      warning: `The merge driver was not registered: git could not be run (${messageOf(error)}).`,
    };
  }
}
