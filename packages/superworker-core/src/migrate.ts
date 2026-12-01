import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { GitRunner } from './git.ts';
import { isExistingPath, isFileThere, messageOf } from './fs-helpers.ts';
import {
  mergeDriverCommand,
  probeCheckout,
  repairLayoutFile,
  updateExcludeFile,
  withExcludeLine,
  writeMergeDriverKeys,
} from './initledger.ts';
import { exclusiveCreateBytes } from './jsonio.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { LEGACY_DIR_NAME, legacyRecordDir, migrationPreconditions, migrationRefusalSentence } from './legacy.ts';
import type { MigrationRefusal } from './legacy.ts';
import { RECORD_DIR_NAME, configIn, globalConfigPath, globalHomeDir, recordPaths } from './paths.ts';
import type { RecordPaths } from './paths.ts';

/**
 * `migrate`: the one act that moves a workspace's records from the old record directory to
 * `.superworker/`. The move is generation-labelled because a move is judged against the writer that
 * laid the records down, not guessed from the files: `0.1.0` is the one generation this engine
 * knows, the records 0.1.x wrote.
 *
 * The reading:
 *
 * - **The refusals are not spelled here.** `migrationPreconditions` is the one reading of "may this
 *   workspace's records move", shared with `doctor`, so the two words cannot disagree about a
 *   workspace. `absent` is the quiet answer — a migrated workspace runs again as empty work — and
 *   the other five throw, each sentence pointing at an agent rather than at a hand edit.
 * - **The rename is the bottom line, the rest are attachments.** The directory moves first, in one
 *   atomic step; every step after works on the new location, and a step that does not happen is one
 *   sentence of `warnings` — the same shape `init` reports in, and never a rollback.
 * - **The attachments reuse the writers `init` uses.** The exclude line goes through the same strict
 *   reader and line splicer (a file this engine cannot re-encode is not rewritten); the record
 *   directory's own `.gitattributes` is brought to the current constant bytes; the driver is
 *   re-registered in the absolute form; the machine layer's settings are **copied**, never moved (an
 *   install that has not moved yet keeps answering where it always did), and a settings file already
 *   at the new home is kept, because it is newer than anything migration may add.
 * - **A record another module owns is handed to that module, never written from here.** The issue
 *   pool's `plan_path` values follow the directory, but the pool belongs to the issue plugin: the
 *   migration reads no byte of it and writes none, it hands the two directory names to the pool's own
 *   writer (the `poolPlanPaths` seam), which counts the values still naming the old one and repoints
 *   them under its own lock (`<record>/meta/issues.lock`). What comes back is reported: how many still
 *   named it, how many were repointed. The same reading keeps the machine layer out of the project
 *   tree's lock — the copy holds `<home>`'s own record lock, taken after the project tree's is released.
 * - **The migrated tree is a record tree like any other once it has moved.** The steps that write
 *   into it run under its own record lock, the same protocol every engine writer holds; the rename
 *   itself runs before that lock exists to hold, and the preconditions are what gate it. One operation
 *   never holds two locks: every step that acts on another record runs after this tree's lock is
 *   released, in sequence.
 */

/** One generation this engine can move: the word a person types, and the one line about what a workspace of that generation holds. */
export interface KnownGeneration {
  readonly id: string;
  readonly label: string;
}

/**
 * The generations this engine moves, in the order they are printed. A second entry lands only with
 * its own writer's reading — a move is judged against the generation that wrote the records, and a
 * generation nobody can read is a refusal, not a guess.
 */
export const KNOWN_GENERATIONS: readonly KnownGeneration[] = [
  { id: '0.1.0', label: 'the records 0.1.x wrote' },
];

/** What one hand-over of the issue pool's plan paths read and did. */
export interface PlanPathHandoverReading {
  /** How many `plan_path` values still named the old record directory when the pool's own writer was asked. */
  readonly pending: number;
  /** How many of those the pool's writer repointed under its own lock. */
  readonly rewritten: number;
}

/**
 * The issue pool's `plan_path` step, handed in by the layer that owns that record.
 *
 * The pool belongs to the issue plugin (`rules.md`, the ownership rule), whose writer holds
 * `<record>/meta/issues.lock` — so the migration never reads nor writes `issues.json`: it hands over
 * the two record-directory names, and the implementor counts the values still naming the old one and
 * repoints them in the pool's own byte contract, under that lock. The two numbers come back to be
 * reported; a throw is one warning sentence, never a failed migration.
 */
export type PlanPathHandover = (change: {
  readonly from: string;
  readonly to: string;
}) => Promise<PlanPathHandoverReading>;

/** The choices of `migrate`. */
export interface LedgerMigrateOptions {
  /** The git capability; without it the two git-side attachments are skipped and named in `warnings`. */
  readonly git?: GitRunner;
  /** The machine layer's home; absent, it resolves the way every home does (`paths.globalHomeDir`). */
  readonly homeDir?: string;
  /**
   * The issue pool's own writer (`PlanPathHandover`). Not handed in — a caller that does not hold the
   * pool, such as a test or another embedder — the pool is not looked at, and the report says so in
   * `warnings` instead of reading `issues.json` behind its owner's back.
   */
  readonly poolPlanPaths?: PlanPathHandover;
}

/** How the exclude attachment read this time. */
export type MigrationExcludeReading =
  /** The old line is out and the new one is in place (written now, or already there). */
  | 'written'
  /** Nothing was moved, so no line was looked at. */
  | 'skipped'
  /** No git to ask, not a checkout, or git would not say where the file or this project is. */
  | 'skipped-not-a-checkout'
  /** The file was found and could not be rewritten; `warnings` names the file and the failure. */
  | 'failed';

/** How the record directory's own `.gitattributes` read this time. */
export type MigrationGitAttributesReading =
  /** The bytes differ from the current constant body, and the current body was written. */
  | 'rewritten'
  /** The file already carries the current bytes, so nothing was written. */
  | 'unchanged'
  /** Nothing was moved, so the file was not looked at. */
  | 'skipped'
  /** The file could not be rewritten; `warnings` names why, and the old attribute may still be in force. */
  | 'failed';

/**
 * How the merge driver's re-registration read this time. `kept` is not among the readings: a
 * migration writes the registration, because the registration a 0.1.x machine holds answers the old
 * attribute's name and is exactly what this step replaces.
 */
export type MigrationDriverReading =
  /** The two keys were written now. */
  | 'written'
  /** Nothing was moved, so no registration was written. */
  | 'skipped'
  /** No writable git config (no runner, or git refused); `warnings` names it. */
  | 'skipped-no-config';

/** How the machine layer's settings read this time. */
export type MigrationMachineLayerReading =
  /** The source was there, the target was not, and the copy landed. */
  | 'copied'
  /** A settings file is already at the new home; the old copy was left alone. */
  | 'skipped-target-present'
  /** The old machine layer held no settings file; there is nothing this machine carried to copy. */
  | 'skipped-no-source'
  /** Nothing was moved, so the machine layer was not looked at. */
  | 'skipped'
  /** The copy failed; the old machine layer is untouched, and `warnings` names why. */
  | 'failed';

/** What `migrate` hands back: what it moved, what it skipped, and why — the same shape `init` reports in. */
export interface MigrationReport {
  /** The generation this run acted on; empty when the call named none and nothing was done. */
  generation: string;
  /** Whether the records moved. False: the call named no generation, or the workspace has nothing left to move. */
  moved: boolean;
  /** The generations this engine moves, handed back for the call that named none. */
  known?: readonly KnownGeneration[];
  /** The directory the records moved out of; present only when `moved`. */
  from?: string;
  /** The directory the records answer under now; present only when `moved`. */
  to?: string;
  exclude: MigrationExcludeReading;
  gitattributes: MigrationGitAttributesReading;
  mergeDriver: MigrationDriverReading;
  /** The command `merge.superworker.driver` holds after this run; null when it could not be written. */
  mergeDriverCommand: string | null;
  machineLayer: MigrationMachineLayerReading;
  /**
   * How many `plan_path` values in the issue pool still named the old record directory when the pool's
   * own writer was asked; 0 when there were none, or when no pool writer was handed in.
   */
  planPathsPending: number;
  /** How many of those the pool's own writer repointed under its own lock (`meta/issues.lock`); 0 the same way. */
  planPathsRewritten: number;
  /** One sentence per attachment that did not happen: what was not done, why, and what the workspace is like without it. */
  warnings: string[];
}

/** One attachment's outcome: its reading, and the one sentence a failed or skipped attachment leaves. */
interface Step<Reading> {
  readonly reading: Reading;
  readonly warning?: string;
}

/** The driver step's outcome carries the command that was written, so a caller can print what is in force. */
interface DriverStep extends Step<MigrationDriverReading> {
  readonly command: string | null;
}

/** The issue pool step's outcome carries the two numbers the pool's own writer answered. */
interface PlanPathStep {
  readonly pending: number;
  readonly rewritten: number;
  readonly warning?: string;
}

/**
 * Move a workspace's records from the old record directory to `.superworker/`. Without a generation
 * nothing is read and nothing is written — the report only carries the known generations for the
 * caller to print; with an unknown one the call throws, again without moving a byte.
 */
export async function migrateLedger(
  root: string,
  generation?: string,
  options: LedgerMigrateOptions = {},
): Promise<MigrationReport> {
  if (generation === undefined) {
    return quietReport('', KNOWN_GENERATIONS);
  }
  if (!KNOWN_GENERATIONS.some((entry) => entry.id === generation)) {
    throw new Error(
      `unknown generation ${JSON.stringify(generation)}: this engine moves ` +
        `${KNOWN_GENERATIONS.map((entry) => entry.id).join(', ')} — name one of those, or run ` +
        '`migrate` with no generation to see the list. Nothing was moved.',
    );
  }
  const reading = await migrationPreconditions(root, options.git);
  if (!reading.ready) {
    if (reading.refusal === 'absent') return quietReport(generation);
    throw refusalError(root, reading.refusal);
  }
  // The bottom line: one atomic step, all or nothing. Everything after works on the new location,
  // and the record tree's writers hold its lock there from this point on.
  await rename(reading.legacyDir, reading.recordDir);
  const paths: RecordPaths = recordPaths(root);
  // The project tree's own lock covers the steps that write into this tree, and only those: the two
  // steps below act on records of their own (the machine layer's file, the issue pool), each under its
  // own lock and in sequence — one operation never holds two locks.
  const inside = await withLedgerLock(paths, async () => ({
    exclude: await moveExcludeLine(root, options.git),
    gitattributes: await repairDriverAttributes(paths),
    driver: await registerMigratedDriver(root, options.git),
  }));
  const warnings: string[] = [];
  for (const step of [inside.exclude, inside.gitattributes, inside.driver]) {
    if (step.warning !== undefined) warnings.push(step.warning);
  }
  const machineLayer = await copyMachineLayer(options.homeDir);
  if (machineLayer.warning !== undefined) warnings.push(machineLayer.warning);
  const planPaths = await handOverPlanPaths(options.poolPlanPaths);
  if (planPaths.warning !== undefined) warnings.push(planPaths.warning);
  return {
    generation,
    moved: true,
    from: reading.legacyDir,
    to: reading.recordDir,
    exclude: inside.exclude.reading,
    gitattributes: inside.gitattributes.reading,
    mergeDriver: inside.driver.reading,
    mergeDriverCommand: inside.driver.command,
    machineLayer: machineLayer.reading,
    planPathsPending: planPaths.pending,
    planPathsRewritten: planPaths.rewritten,
    warnings,
  };
}

/**
 * The report a run hands back when it acts on nothing: every cell skipped, no warnings, and the
 * known generations for the caller that named none. A migrated workspace reads exactly this, which
 * is what makes re-running a migration empty work rather than a second move.
 */
function quietReport(generation: string, known?: readonly KnownGeneration[]): MigrationReport {
  return {
    generation,
    moved: false,
    ...(known === undefined ? {} : { known }),
    exclude: 'skipped',
    gitattributes: 'skipped',
    mergeDriver: 'skipped',
    mergeDriverCommand: null,
    machineLayer: 'skipped',
    planPathsPending: 0,
    planPathsRewritten: 0,
    warnings: [],
  };
}

/**
 * The error a refused migration throws. Each sentence names the fact that stopped the move and hands
 * the job to an agent: every one of these refusals is a judgement or a removal this engine must not
 * make, and talking a person into a hand edit is how a record tree gets hurt. The fact per refusal
 * is the one table `legacy.ts` keeps beside the refusal type — the same sentences the doctor's
 * record-directory cell says — and this side folds in only its own closing clause.
 */
function refusalError(root: string, refusal: MigrationRefusal): Error {
  const sentence = migrationRefusalSentence(refusal, {
    oldDir: legacyRecordDir(root),
    newDir: join(root, RECORD_DIR_NAME),
  });
  return new Error(
    `${sentence} — consult an agent rather than editing anything by hand; nothing was moved.`,
  );
}

// ── the exclude line ─────────────────────────────────────────────────────────

/**
 * Switch the project repository's `info/exclude` to the new directory: the old line out, the new
 * line in. The reader, the splicer, the byte rules and the failure sentences are the one exclude
 * flow (`initledger.updateExcludeFile`) — nothing here re-reads the file or re-encodes it by hand.
 * The old spelling is taken out in both forms it is written in: the root-anchored one for a project
 * at the repository root, the prefixed one for a project that sits deeper.
 */
async function moveExcludeLine(
  root: string,
  git: GitRunner | undefined,
): Promise<Step<MigrationExcludeReading>> {
  const outcome = await updateExcludeFile(root, await probeCheckout(root, git), {
    lineNames: [RECORD_DIR_NAME, LEGACY_DIR_NAME],
    requiredLine: RECORD_DIR_NAME,
    rewrite: (current, lines) => {
      const withoutRootForm = withExcludeLine(current, `/${LEGACY_DIR_NAME}/`, false).text;
      const oldLine = lines[LEGACY_DIR_NAME];
      const withoutOld =
        oldLine === null ? withoutRootForm : withExcludeLine(withoutRootForm, oldLine, false).text;
      return withExcludeLine(withoutOld, lines[RECORD_DIR_NAME]!, true).text;
    },
    wording: {
      goal: `the new record directory (${RECORD_DIR_NAME}/) is not kept out of the project repository`,
      tail: 'the old line is still there',
    },
  });
  return {
    reading: outcome.reading,
    ...(outcome.warning === undefined ? {} : { warning: outcome.warning }),
  };
}

// ── the record directory's own .gitattributes ────────────────────────────────

/**
 * Bring the record directory's own `.gitattributes` to the current constant bytes. The driver's
 * attribute moved with the rename, and the constant body is the only spelling of the new one — the
 * same repair rule `init` applies to the file: rewritten when the bytes differ, untouched when they
 * match, so a migrated directory and an init-ed one carry the same file.
 */
async function repairDriverAttributes(paths: RecordPaths): Promise<Step<MigrationGitAttributesReading>> {
  try {
    return { reading: (await repairLayoutFile(paths, '.gitattributes')) ? 'rewritten' : 'unchanged' };
  } catch (error) {
    return {
      reading: 'failed',
      warning:
        `The record directory's .gitattributes could not be rewritten (${messageOf(error)}): until it names ` +
        'the current driver, a merge of records between two branches comes back as a plain git conflict.',
    };
  }
}

// ── the merge driver's registration ──────────────────────────────────────────

/**
 * Re-register the merge driver for the new attribute name, in the absolute form — the one form this
 * package writes. The two keys are written unconditionally: a registration is kept only when this
 * machine really answers it, and the registration a 0.1.x machine holds answers the old attribute's
 * name, which is exactly what this step replaces.
 */
async function registerMigratedDriver(root: string, git: GitRunner | undefined): Promise<DriverStep> {
  if (git === undefined) {
    return {
      reading: 'skipped-no-config',
      command: null,
      warning:
        'The merge driver was not re-registered because no git was handed to the engine: two branches that both ' +
        'changed a record come back as a plain git conflict until `register` runs.',
    };
  }
  const command = mergeDriverCommand();
  try {
    const wrote = await writeMergeDriverKeys(root, git, command);
    if (!wrote.ok) {
      return {
        reading: 'skipped-no-config',
        command: null,
        warning:
          `The merge driver was not re-registered: ${wrote.detail}. Two branches that both changed a record ` +
          'come back as a plain git conflict.',
      };
    }
    return { reading: 'written', command };
  } catch (error) {
    return {
      reading: 'skipped-no-config',
      command: null,
      warning: `The merge driver was not re-registered: git could not be run (${messageOf(error)}).`,
    };
  }
}

// ── the machine layer ────────────────────────────────────────────────────────

/**
 * Copy the machine layer's settings to the new home. **Copy, never move, and never onto what is
 * already there**: the old machine layer keeps answering for an install that has not moved yet, and
 * a settings file at the new home is somebody's newer writing, not a leftover to overwrite. The
 * landing is the record foundation's exclusive creation, so two runs racing on one target cannot
 * both write it.
 *
 * `<home>/.superworker/` is a record directory of its own, and this is its writer's step: the whole
 * read → create runs under **that** directory's lock (`<home>/.superworker/meta/ledger.lock`) — the
 * same protocol a project tree's writers hold, its own file, never the project tree's (the caller runs
 * this after the project tree's lock is released, so the two are held in sequence, never nested).
 *
 * The presence gate outside the lock is a plain filesystem read: a home with nothing to copy is not
 * given `<home>/.superworker/meta/` just by a migration running (the same reason `init` gates its
 * config landing). The gate asks again inside the lock, so the copy acts on an answer that still holds.
 */
async function copyMachineLayer(homeDir?: string): Promise<Step<MigrationMachineLayerReading>> {
  const home = globalHomeDir(homeDir);
  // The old home's spelling comes from `paths.ts`'s one machine-layer builder; the current name's from
  // `globalConfigPath`. No directory layout is spelled here.
  const source = configIn(home, LEGACY_DIR_NAME);
  const target = globalConfigPath(homeDir);
  if (isFileThere(target)) return { reading: 'skipped-target-present' };
  if (!isFileThere(source)) return { reading: 'skipped-no-source' };
  return withLedgerLock(recordPaths(home), async () => {
    if (isFileThere(target)) return { reading: 'skipped-target-present' };
    if (!isFileThere(source)) return { reading: 'skipped-no-source' };
    let bytes: Uint8Array;
    try {
      bytes = await readFile(source);
    } catch (error) {
      return {
        reading: 'failed',
        warning:
          `The machine layer's settings were not copied: ${source} could not be read (${messageOf(error)}). ` +
          'The old machine layer is untouched, and the settings fall back to the factory defaults until the copy lands.',
      };
    }
    try {
      await exclusiveCreateBytes(target, bytes);
      return { reading: 'copied' };
    } catch (error) {
      if (isExistingPath(error)) return { reading: 'skipped-target-present' };
      return {
        reading: 'failed',
        warning:
          `The machine layer's settings were not copied: ${target} could not be written (${messageOf(error)}). ` +
          'The old machine layer is untouched, and the settings fall back to the factory defaults until the copy lands.',
      };
    }
  });
}

// ── the issue pool's plan paths ──────────────────────────────────────────────

/**
 * Hand the pool's `plan_path` step to the layer that owns that record and report what it answered.
 *
 * **No byte of `issues.json` is read or written here.** The pool belongs to the issue plugin: its
 * values name directories this migration is moving, so the change is handed to its own writer
 * (`LedgerMigrateOptions.poolPlanPaths`), which counts the values still naming the old directory and
 * repoints them in the pool's byte contract under `meta/issues.lock`. What the engine reports is that
 * reading: how many were pending, how many were repointed — and, when no writer was handed in or the
 * writer failed, one warning naming what the workspace is like without the step (a `plan_path` still
 * naming the old directory is a directory the pipeline would recreate).
 */
async function handOverPlanPaths(handover: PlanPathHandover | undefined): Promise<PlanPathStep> {
  const consequence =
    'a plan_path still naming the old directory makes the pipeline recreate it — consult an agent.';
  if (handover === undefined) {
    return {
      pending: 0,
      rewritten: 0,
      warning:
        'The issue pool was not asked about its plan paths: the pool belongs to the issue plugin, and no pool ' +
        `writer was handed to the migration, so nothing of it was read or written; ${consequence}`,
    };
  }
  let reading: PlanPathHandoverReading;
  try {
    reading = await handover({ from: LEGACY_DIR_NAME, to: RECORD_DIR_NAME });
  } catch (error) {
    return {
      pending: 0,
      rewritten: 0,
      warning: `The issue pool's plan paths were not repointed: its own writer failed (${messageOf(error)}); ${consequence}`,
    };
  }
  const pending = Number.isFinite(reading.pending) ? reading.pending : 0;
  const rewritten = Number.isFinite(reading.rewritten) ? reading.rewritten : 0;
  if (pending <= rewritten) return { pending, rewritten };
  return {
    pending,
    rewritten,
    warning:
      `The issue pool's plan paths were only partly repointed: ${pending - rewritten} of ${pending} value(s) ` +
      `still name the old directory after its writer ran; ${consequence}`,
  };
}
