import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { GitResult, GitRunner } from './git.ts';
import { messageOf } from './fs-helpers.ts';
import { RECORD_DIR_NAME, recordPaths, type RecordPaths } from './paths.ts';
import {
  effectiveGlobalStarterFields,
  matchStarterPreset,
  starterFieldsBody,
  starterPresetBody,
  STARTER_PRESET_NAMES,
  type StarterPresetName,
} from './presets.ts';
import { syncExclude, type ExcludeReading } from './initledger/exclude.ts';
import { probeCheckout, saysTracked, trackedDirArgs } from './initledger/git-facts.ts';
import { writeLayoutFiles } from './initledger/layout.ts';
import { writeMergeDriver, type MergeDriverReading } from './initledger/merge-driver.ts';

/**
 * `init` and `register`: the one-shot setup action that lays down `.superworker/`, and the two keys that
 * register the merge driver with git.
 *
 * The reading:
 *
 * - **The bottom line first, and unconditional.** Four layout files land — `.superworker/.gitignore`,
 *   `.superworker/.gitattributes`, `.superworker/AGENTS.md` and `.superworker/config.json` (the last one only when absent, or
 *   under `force`) — so that when `init` returns, the directory is a superworker workspace whatever the
 *   environment: no git, not a checkout, `git init` failing, all alike. Layout files are LF on every
 *   platform and are rewritten from the constants whenever their bytes differ (a hand-broken one is
 *   repaired by re-running, an intact one is not touched at all); every write is atomic. A
 *   `config.json` this run lays down carries the starter preset's fields explicitly (the one named,
 *   or the machine's `starter_preset` setting), so the project is decoupled from the global starter
 *   preset from birth; an existing one is never overwritten.
 * - **The attachments after it, best-effort.** Three things are nice to have and never the
 *   condition of "this is a superworker project": a repository of `.superworker`'s own, one `info/exclude` line that
 *   keeps `.superworker` out of the project repository, and the merge driver's two keys in the project's git
 *   config. Each one that does not happen is named in one sentence of `warnings` — never a throw,
 *   never a rollback.
 * - **The records stay out of the project repository, and a tracked directory is an error.** The
 *   exclude line is the one layout there is; a record directory the project's git tracks is refused
 *   by `init` outright, because taking records back out of a repository's history is a person's
 *   decision, and no flag of this action is allowed to make it for them.
 * - **git is asked, never guessed at.** All directory-layout knowledge of git (where
 *   `info/exclude` lives, where the repository root is, whether this is a checkout at all) goes
 *   through the injected `GitRunner`. No `.git` file is parsed by hand. A repository of `.superworker`'s own
 *   is given when the caller asks for one (`ownRepo`, the default), and
 *   the giving is one `git init --quiet` through the same runner; an existing one is never touched.
 *   Without a runner the git-side attachments are skipped and said so, and a `git init` git refuses
 *   leaves one warning.
 * - **The merge driver is registered in the absolute form, and read before it is written.** A
 *   registration this machine really answers — the one form, both quoted paths files here — is left
 *   exactly as it is (re-running `init` must not silently rewrite a working driver, a string a person
 *   may have chosen on purpose), and the reading says so. Only a missing or dead registration is
 *   replaced, with the command computed at write time: the quoted node path plus this package's built
 *   entry, both absolute — no form of the registration depends on what a machine happens to have on
 *   `PATH`, so the one string a person can read is the one string the doctor's predicate can judge.
 *   The command now in force is handed back with the report, so a caller prints what was really
 *   written or kept.
 *
 * The file is the one door to that work and is assembled from four focused modules: the layout table
 * and its landing (`initledger/layout.ts`), the git facts (`initledger/git-facts.ts`), the exclude
 * line (`initledger/exclude.ts`) and the merge driver's registration (`initledger/merge-driver.ts`).
 * What they hand outwards is re-exported here; a caller imports from this entry, not from a module
 * underneath it.
 */

// ── the surface, from the four modules it is assembled out of ────────────────

export {
  INIT_MARKERS,
  LAYOUT_FILE_NAMES,
  assertLedgerInitialized,
  carriesInitMarks,
  isLedgerInitialized,
  repairLayoutFile,
} from './initledger/layout.ts';
export {
  CHECKOUT_PROBE_ARGS,
  configKeyArgs,
  configValueOf,
  gitPathOf,
  isCheckoutAnswer,
  probeCheckout,
  saysTracked,
  trackedDirArgs,
  type CheckoutProbe,
} from './initledger/git-facts.ts';
export {
  excludeLineFor,
  splitExcludeLines,
  updateExcludeFile,
  withExcludeLine,
  type ExcludeLine,
  type ExcludeOutcome,
  type ExcludeReading,
  type ExcludeUpdateOptions,
  type ExcludeWording,
} from './initledger/exclude.ts';
export {
  driverRunsHere,
  mergeDriverCommand,
  readAbsoluteForm,
  writeMergeDriverKeys,
  type AbsoluteFormReading,
  type MergeDriverReading,
} from './initledger/merge-driver.ts';

// ── the choices ──────────────────────────────────────────────────────────────

/** The choices of `init`. */
export interface LedgerInitOptions {
  /**
   * Besides the default action, reset `.superworker/config.json` to the way a fresh init lands it —
   * the starter preset's fields — so what a person
   * wrote is cleared: use it sparingly. The layout files are rewritten from the constants whenever
   * they differ by default, and force does not govern them.
   */
  readonly force?: boolean;
  /**
   * Whether `.superworker` should have a repository of its own: one `git init --quiet` in the record
   * directory, run through the injected runner, when it has none yet. The default is yes, and an
   * existing one is never touched.
   */
  readonly ownRepo?: boolean;
  /** The git capability; without it the git-side attachments are skipped and named in `warnings`. */
  readonly git?: GitRunner;
  /**
   * The starter preset a fresh (or force-reset) `config.json` carries: its three fields land
   * explicitly, so the project is decoupled from the global starter preset from birth. Absent, the
   * machine's own setting answers (`starter_preset`, factory default: see `DEFAULT_STARTER_PRESET`).
   * An existing `config.json` is
   * never touched by the landing — re-running `init` never overwrites it.
   */
  readonly preset?: StarterPresetName;
  /** The home of the machine layer, where the global starter preset setting is read from when `preset` names none. */
  readonly homeDir?: string;
}

/** The choices of `register`. */
export interface LedgerRegisterOptions {
  /** The git capability; without it registration is skipped silently (the same reading as "not a checkout"). */
  readonly git?: GitRunner;
}

/**
 * How `.superworker`'s own repository reads this time. Four readings: what was there, and whether this run
 * was the one that gave it.
 */
export type OwnRepoReading =
  /** No `.superworker/.git` was there, one was asked for, and `git init --quiet` created it now. */
  | 'created'
  /** `.superworker/.git` is there. The engine created nothing this time and removes nothing. */
  | 'present'
  /** No `.superworker/.git`, and one was not asked for: plain files, on purpose. */
  | 'skipped'
  /** No `.superworker/.git`, one was asked for, and no git was handed in: `git init .superworker` stays the person's move. */
  | 'skipped-no-git';

/**
 * How the starter preset landed this time: which preset was in force, and whether it landed at all.
 * `written` — the run landed `config.json` (absent, or under `force`), and the document carries the
 * preset's fields. `kept` — `config.json` was already there, and the landing never touches an
 * existing project config: the project stays as it was set up, whatever the machine's starter preset
 * names now.
 */
export interface InitPresetReading {
  readonly name: StarterPresetName | 'custom';
  readonly applied: 'written' | 'kept';
}

/** What `init` hands back: what it did, and what it could not do and why. */
export interface InitReport {
  /** The layout files this run really wrote (a file whose bytes already match is left alone). */
  written: string[];
  ownRepo: OwnRepoReading;
  exclude: ExcludeReading;
  mergeDriver: MergeDriverReading;
  /** The command `merge.superworker.driver` holds after this run — written now, or the registration that was kept; null when nothing could be registered. */
  mergeDriverCommand: string | null;
  /** The starter preset in force for this run, and whether its fields landed into `config.json`. */
  preset: InitPresetReading;
  /** One sentence per attachment that did not happen: what was not done, why, and what `.superworker` is like without it. */
  warnings: string[];
}

// ── init's own two git-side steps ───────────────────────────────────────────

interface OwnRepoOutcome {
  readonly reading: OwnRepoReading;
  readonly warning?: string;
}

/**
 * Settle `.superworker`'s own repository: create one when the caller asked for it and there is none yet, and
 * otherwise only report what is there. The whole look is one presence question — `existsSync`
 * answers `false` on any error instead of throwing — so the reading has no "unknown" state; the one
 * `git init` goes through the injected runner, never a process of the engine's own.
 *
 * This probe deliberately does not go through `isOccupied` (`fs-helpers.ts`), even though the
 * question is the same one: that reading throws on a permission or handle error, which would turn
 * "this directory's repository cannot be looked at" into a failed `init` over a step whose whole
 * job is a best-effort attachment. The two readings answer different questions — "is the records'
 * own repository there" tolerates an unreadable answer as "not there", which the caller states
 * with its own sentence and advice — and they stay apart until a single three-state reading
 * (absent / occupied / unreadable) can be handed to both.
 */
async function settleOwnRepo(
  paths: RecordPaths,
  ownRepo: boolean,
  git: GitRunner | undefined,
): Promise<OwnRepoOutcome> {
  const dotGit = join(paths.recordDir, '.git');
  if (existsSync(dotGit)) return { reading: 'present' };
  if (!ownRepo) return { reading: 'skipped' };
  const advice =
    'The records are one local copy until then: `git clean -xdf` would take the history with it.';
  if (git === undefined) {
    return {
      reading: 'skipped-no-git',
      warning:
        'No git was handed to the engine, so this directory has no repository of its own: run ' +
        `\`git init .superworker\` by hand once git is available. ${advice}`,
    };
  }
  try {
    const done = await git.run(paths.recordDir, ['init', '--quiet']);
    if (done.code === 0) return { reading: 'created' };
    const detail = done.stderr.trim().split(/\r?\n/u)[0] ?? '';
    return {
      reading: 'skipped',
      warning:
        `\`git init\` failed: ${detail === '' ? `git exited ${done.code}` : detail}. ${advice}`,
    };
  } catch (error) {
    return {
      reading: 'skipped',
      warning: `\`git init\` failed: git could not be run (${messageOf(error)}). ${advice}`,
    };
  }
}

/**
 * The one gate `init` refuses on: a record directory the project's git tracks. The records belong to
 * the machine that runs the pipeline, and taking them back out of a repository's history is a
 * person's decision — so the error hands the job to an agent instead of naming git's own commands,
 * and lands no byte. A git that cannot be asked is not this gate: outside a checkout there is
 * nothing to track with, and the doctor's tracked cell names the state where one appears.
 */
async function refuseTrackedRecordDir(root: string, git: GitRunner | undefined): Promise<void> {
  if (git === undefined) return;
  let listing: GitResult;
  try {
    listing = await git.run(root, trackedDirArgs(RECORD_DIR_NAME));
  } catch {
    return;
  }
  if (saysTracked(listing)) {
    throw new Error(
      `${join(root, RECORD_DIR_NAME)} is tracked by this project's git: the records belong to the ` +
        'machine that runs the pipeline, and taking them back out of the repository\'s history is not ' +
        'this engine\'s call — consult an agent. Nothing was written.',
    );
  }
}

// ── the two verbs ────────────────────────────────────────────────────────────

/**
 * `register`: write the merge driver's two keys into this project's git config — or keep a registration
 * this machine already answers — and hand back the command now in force (null when git cannot be asked,
 * or this is not a checkout: nothing was registered, so there is no string to claim).
 */
export async function registerLedger(
  root: string,
  options: LedgerRegisterOptions = {},
): Promise<string | null> {
  const probe = await probeCheckout(root, options.git);
  if (probe.kind !== 'checkout') return null;
  const outcome = await writeMergeDriver(root, probe);
  return outcome.command;
}

/**
 * Set up the `.superworker/` record directory for a project: the four layout files first (the bottom line,
 * true in every environment), then the three best-effort attachments, each failure named in
 * `warnings` instead of thrown. Idempotent: re-running it never does anything twice. A record
 * directory the project's git tracks is the one refusal — it stops `init` before a byte lands.
 *
 * A fresh (or force-reset) `config.json` lands with the starter preset's fields — the one named, or
 * the machine's `starter_preset` setting when none was — so the project states them explicitly from
 * birth and no later change of the global starter preset reaches back into it. An existing
 * `config.json` is never overwritten by this landing.
 */
export async function initLedger(
  root: string,
  options: LedgerInitOptions = {},
): Promise<InitReport> {
  await refuseTrackedRecordDir(root, options.git);
  const paths = recordPaths(root);
  mkdirSync(paths.recordDir, { recursive: true });

  const landing = await starterLandingFor(options);
  const written = await writeLayoutFiles(paths, options.force === true, landing.body);

  const warnings: string[] = [];
  const probe = await probeCheckout(root, options.git);

  const ownRepo = await settleOwnRepo(paths, options.ownRepo !== false, options.git);
  if (ownRepo.warning !== undefined) warnings.push(ownRepo.warning);

  const exclude = await syncExclude(root, probe);
  if (exclude.warning !== undefined) warnings.push(exclude.warning);

  const mergeDriver = await writeMergeDriver(root, probe);
  if (mergeDriver.warning !== undefined) warnings.push(mergeDriver.warning);

  return {
    written,
    ownRepo: ownRepo.reading,
    exclude: exclude.reading,
    mergeDriver: mergeDriver.reading,
    mergeDriverCommand: mergeDriver.command,
    preset: {
      name: landing.name,
      applied: written.includes('config.json') ? 'written' : 'kept',
    },
    warnings,
  };
}

/**
 * The starter configuration this init lands: the named preset when `--preset` was passed, else
 * the machine's actual effective global starter fields (which may be a built-in preset or custom).
 */
async function starterLandingFor(
  options: LedgerInitOptions,
): Promise<{ readonly name: StarterPresetName | 'custom'; readonly body: string }> {
  const named = options.preset;
  if (named !== undefined) {
    if (!STARTER_PRESET_NAMES.includes(named)) {
      throw new TypeError(
        `unknown starter preset ${JSON.stringify(named)}: the presets are ${STARTER_PRESET_NAMES.join(', ')}`,
      );
    }
    return { name: named, body: starterPresetBody(named) };
  }
  const fields = await effectiveGlobalStarterFields(options.homeDir);
  return { name: matchStarterPreset(fields) ?? 'custom', body: starterFieldsBody(fields) };
}
