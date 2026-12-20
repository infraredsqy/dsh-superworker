import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answer } from '../src/index';
import { mergeDriverCommand, readAbsoluteForm } from '../src/initledger';
import { LEGACY_DIR_NAME, legacyRecordDir } from '../src/legacy';
import { open } from '../src/open';
import { RECORD_DIR_NAME, globalConfigPath } from '../src/paths';
import { pluginBase } from '../src/plugins/base';
import { repointPlanPaths } from '../plugins/issue/tools/storage.mjs';
import { git, gitRunner as realGit } from './helpers/git-runner';
import { SLOW, SLOW_IT_TIMEOUT } from './helpers/slow';

/**
 * `migrate` end to end on a workspace staged the way 0.1.x left it: the rename is the bottom line
 * and the five attachments follow — the exclude line switches names, the record tree's
 * `.gitattributes` returns to the current constant, the driver is re-registered in one absolute
 * form, the machine layer's settings are **copied** (never moved, never onto what is there), and
 * the pool's `plan_path` values are repointed through the pool's own writer, which the caller
 * hands in (`LedgerMigrateOptions.poolPlanPaths`): the migration reads no byte of `issues.json`.
 *
 * The move is judged, not attempted: each refusal leaves the old tree in place and hands the job
 * to an agent; an unknown generation is refused before any read.
 *
 * Fixtures are staged through the engine's own `init` (run, then the directory renamed) and the
 * exclude line and attributes re-spelled afterwards to stand for the older generation's bytes.
 */

let root: string;
let homes: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-migrate-'));
  homes = [];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  root = undefined!;
});

interface Staged {
  project: string;
  /** The repository's `info/exclude`, spelled by the older generation with the old name's line. */
  excludePath: string;
  home?: string;
}

function row(overrides: Record<string, unknown>): Record<string, unknown> {
  return { id: 'x', title: 'a ticket', severity: 'P3', status: 'open', plan_path: null, ...overrides };
}

/**
 * A workspace as 0.1.x left it: init-ed through the engine and renamed to the old directory name,
 * exclude line with the old name, stale `.gitattributes` bytes, and a pool with two plan paths
 * under the old directory (one root-anchored, one nested), one look-alike prefix, and prose
 * naming the old directory.
 */
async function stageGeneration010(options: { prefix?: string; home?: boolean } = {}): Promise<Staged> {
  const project = options.prefix === undefined ? root : join(root, options.prefix);
  await git(root, 'init', '-b', 'master');
  if (options.prefix !== undefined) mkdirSync(project, { recursive: true });
  // No repository of the record tree's own: it stays plain files, so the tracked refusal below
  // can really stage it into the index.
  await open(project).ledger.init({ git: realGit, ownRepo: false });
  renameSync(join(project, RECORD_DIR_NAME), legacyRecordDir(project));

  const excludePath = join(root, '.git', 'info', 'exclude');
  const anchor = options.prefix === undefined ? '' : `${options.prefix}/`;
  writeFileSync(excludePath, `/${anchor}${LEGACY_DIR_NAME}/\n`, 'utf8');

  // Stale `.gitattributes` bytes: any non-constant content must do — the repair writes the constant.
  writeFileSync(join(legacyRecordDir(project), '.gitattributes'), 'stale attributes of the old generation\n', 'utf8');

  const poolDir = join(legacyRecordDir(project), 'issues');
  mkdirSync(poolDir, { recursive: true });
  writeFileSync(
    join(poolDir, 'issues.json'),
    JSON.stringify({
      version: 1,
      issues: {
        moved_root: row({ plan_path: `${LEGACY_DIR_NAME}/plan/a.md` }),
        moved_nested: row({ plan_path: `docs/${LEGACY_DIR_NAME}/plan/b.md` }),
        kept_prefix: row({ plan_path: `${LEGACY_DIR_NAME}notes/keep.md` }),
        free_text: row({
          title: `the old directory ${LEGACY_DIR_NAME}/ is named in prose`,
          description: `${LEGACY_DIR_NAME}/ everywhere`,
        }),
      },
    }, null, 2),
    'utf8',
  );

  if (options.home === true) {
    const home = mkdtempSync(join(tmpdir(), 'superworker-migrate-home-'));
    homes.push(home);
    mkdirSync(join(home, LEGACY_DIR_NAME), { recursive: true });
    writeFileSync(join(home, LEGACY_DIR_NAME, 'config.json'), '{"session_host_override":"on"}', 'utf8');
    return { project, excludePath, home };
  }
  return { project, excludePath };
}

/** Whole-tree sha256 over relative path + content in sequence: the "not a byte moved" measure. */
function hashTree(dir: string): string {
  const hash = createHash('sha256');
  const walk = (current: string, prefix: string): void => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else {
        hash.update(`${prefix}${name}\n`);
        hash.update(readFileSync(full));
      }
    }
  };
  walk(dir, '');
  return hash.digest('hex');
}

/**
 * The pool's own writer, handed in the way the word surface hands the door over: the migration
 * gives the two directory names out and reads no byte of the pool itself.
 */
function poolHandover(project: string): (change: { readonly from: string; readonly to: string }) => Promise<{
  readonly pending: number;
  readonly rewritten: number;
}> {
  const base = pluginBase();
  return async (change) => repointPlanPaths(project, change, base);
}

describe('the six steps, end to end on a real checkout', () => {
  // The real-git cases run in the slow tier: wall time is git spawns plus fsynced moves, a
  // function of machine load, so each slow case carries the shared slow-tier budget instead of
  // the 5s default.
  it.skipIf(!SLOW)('the tree moves, the exclude line and the attributes follow, the driver is re-registered, the machine layer is copied, the plan paths are repointed by the pool\'s own writer', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010({ home: true });
    const report = await open(staged.project).ledger.migrate('0.1.0', {
      git: realGit,
      homeDir: staged.home,
      poolPlanPaths: poolHandover(staged.project),
    });

    expect(report.moved).toBe(true);
    expect(report.from).toBe(legacyRecordDir(staged.project));
    expect(report.to).toBe(join(staged.project, RECORD_DIR_NAME));
    expect(existsSync(legacyRecordDir(staged.project))).toBe(false);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(true);
    expect(report.exclude).toBe('written');
    const exclude = readFileSync(staged.excludePath, 'utf8');
    expect(exclude).toContain(`/${RECORD_DIR_NAME}/`);
    expect(exclude).not.toContain(`/${LEGACY_DIR_NAME}/`);
    expect(report.gitattributes).toBe('rewritten');
    const attributes = readFileSync(join(staged.project, RECORD_DIR_NAME, '.gitattributes'), 'utf8');
    expect(attributes).not.toBe('stale attributes of the old generation\n');
    for (const line of attributes.split('\n').filter((one) => one.includes('merge='))) {
      expect(line).toContain('merge=superworker');
    }
    expect(report.mergeDriver).toBe('written');
    expect(report.mergeDriverCommand).toBe(mergeDriverCommand());
    const registered = (await git(staged.project, 'config', '--local', '--get', 'merge.superworker.driver')).trim();
    expect(registered).toBe(mergeDriverCommand());
    expect(readAbsoluteForm(registered).missing).toEqual([]);
    expect(report.machineLayer).toBe('copied');
    expect(readFileSync(globalConfigPath(staged.home), 'utf8')).toBe('{"session_host_override":"on"}');
    expect(readFileSync(join(staged.home, LEGACY_DIR_NAME, 'config.json'), 'utf8'))
      .toBe('{"session_host_override":"on"}');
    expect(report.planPathsPending).toBe(2);
    expect(report.planPathsRewritten).toBe(2);
    const pool = JSON.parse(
      readFileSync(join(staged.project, RECORD_DIR_NAME, 'issues', 'issues.json'), 'utf8'),
    ) as { issues: Record<string, Record<string, unknown>> };
    expect(pool.issues.moved_root!.plan_path).toBe(`${RECORD_DIR_NAME}/plan/a.md`);
    expect(pool.issues.moved_nested!.plan_path).toBe(`docs/${RECORD_DIR_NAME}/plan/b.md`);
    expect(pool.issues.kept_prefix!.plan_path).toBe(`${LEGACY_DIR_NAME}notes/keep.md`);
    expect(pool.issues.free_text!.title).toBe(`the old directory ${LEGACY_DIR_NAME}/ is named in prose`);
    expect(pool.issues.free_text!.description).toBe(`${LEGACY_DIR_NAME}/ everywhere`);
    // The staging guarantees success, so no attachment warns.
    expect(report.warnings).toEqual([]);
  });

  it.skipIf(!SLOW)('a project deeper in the repository: the prefixed exclude line moves the same way', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010({ prefix: 'packages/app' });
    const report = await open(staged.project).ledger.migrate('0.1.0', { git: realGit });
    expect(report.exclude).toBe('written');
    const exclude = readFileSync(staged.excludePath, 'utf8');
    expect(exclude).toContain('/packages/app/.superworker/');
    expect(exclude).not.toContain(`/packages/app/${LEGACY_DIR_NAME}/`);
  });

  it.skipIf(!SLOW)('the machine layer keeps what is already at the new home: skipped, both files keep their own bytes', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010({ home: true });
    const target = globalConfigPath(staged.home);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, '{"newer_writing":true}', 'utf8');

    const report = await open(staged.project).ledger.migrate('0.1.0', { git: realGit, homeDir: staged.home });
    expect(report.machineLayer).toBe('skipped-target-present');
    // A settings file already at the new home is newer writing, not a leftover: copy never moves,
    // and never onto what is there.
    expect(readFileSync(target, 'utf8')).toBe('{"newer_writing":true}');
    expect(readFileSync(join(staged.home, LEGACY_DIR_NAME, 'config.json'), 'utf8'))
      .toBe('{"session_host_override":"on"}');
  });

  it('no git handed in: the directory still moves, and the two git-side attachments are named in warnings', async () => {
    // Without git the move still happens; the git-side attachments degrade to warnings.
    const home = mkdtempSync(join(tmpdir(), 'superworker-migrate-home-'));
    homes.push(home);
    await open(root).ledger.init();
    renameSync(join(root, RECORD_DIR_NAME), legacyRecordDir(root));

    const report = await open(root).ledger.migrate('0.1.0', { homeDir: home });
    expect(report.moved).toBe(true);
    expect(report.exclude).toBe('skipped-not-a-checkout');
    expect(report.mergeDriver).toBe('skipped-no-config');
    // The two git-side sentences plus the pool's: with no writer handed in, the migration reports
    // the untaken step rather than reading `issues.json` behind its owner's back.
    expect(report.warnings).toHaveLength(3);
    const said = report.warnings.join('\n');
    expect(said).toContain('not kept out of the project repository');
    expect(said).toContain('merge driver');
    expect(said).toContain('The issue pool was not asked about its plan paths');
    // An empty walled home has no old settings to copy.
    expect(report.machineLayer).toBe('skipped-no-source');
    expect(existsSync(join(root, RECORD_DIR_NAME, 'issues', 'issues.json'))).toBe(false);
    expect(report.planPathsPending).toBe(0);
    expect(report.planPathsRewritten).toBe(0);
  });

  it('the pool is the owner\'s to write: without a writer handed in, its bytes are not read and not touched', async () => {
    const home = mkdtempSync(join(tmpdir(), 'superworker-migrate-home-'));
    homes.push(home);
    await open(root).ledger.init();
    renameSync(join(root, RECORD_DIR_NAME), legacyRecordDir(root));
    const poolDir = join(legacyRecordDir(root), 'issues');
    mkdirSync(poolDir, { recursive: true });
    const staged = JSON.stringify({ version: 1, issues: { one: row({ plan_path: `${LEGACY_DIR_NAME}/plan/a.md` }) } }, null, 2);
    writeFileSync(join(poolDir, 'issues.json'), staged, 'utf8');

    const report = await open(root).ledger.migrate('0.1.0', { homeDir: home });
    expect(report.moved).toBe(true);
    // With no pool writer handed in, the file travelled byte for byte with the rename and the
    // report names the step that did not happen.
    expect(readFileSync(join(root, RECORD_DIR_NAME, 'issues', 'issues.json'), 'utf8')).toBe(staged);
    expect(report.planPathsPending).toBe(0);
    expect(report.planPathsRewritten).toBe(0);
    expect(report.warnings.join('\n')).toContain('The issue pool was not asked about its plan paths');
  });
});

describe('a plain file where the new record directory would go', () => {
  it('both-present: the move refuses, and the file keeps every byte', async () => {
    // The precondition asks whether anything is at the new name, not whether it is a directory:
    // a file somebody else put there must not be tidied away by the move.
    const home = mkdtempSync(join(tmpdir(), 'superworker-migrate-home-'));
    homes.push(home);
    await open(root).ledger.init();
    renameSync(join(root, RECORD_DIR_NAME), legacyRecordDir(root));
    const occupied = join(root, RECORD_DIR_NAME);
    const content = 'SOMEONES FILE, NOT A RECORD DIRECTORY\n';
    writeFileSync(occupied, content, 'utf8');

    await expect(open(root).ledger.migrate('0.1.0', { homeDir: home })).rejects.toThrow(
      /both .* are here/,
    );
    expect(statSync(occupied).isFile()).toBe(true);
    expect(readFileSync(occupied, 'utf8')).toBe(content);
    expect(existsSync(legacyRecordDir(root))).toBe(true);
  });
});

describe('idempotence and the two quiet answers', () => {
  it.skipIf(!SLOW)('a second run is empty work: not a byte moves anywhere', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010({ home: true });
    const superworker = open(staged.project);
    await superworker.ledger.migrate('0.1.0', { git: realGit, homeDir: staged.home });
    const treeBefore = hashTree(join(staged.project, RECORD_DIR_NAME));
    const excludeBefore = readFileSync(staged.excludePath, 'utf8');
    const homeBefore = hashTree(staged.home);

    const again = await superworker.ledger.migrate('0.1.0', { git: realGit, homeDir: staged.home });
    expect(again.moved).toBe(false);
    expect(again.exclude).toBe('skipped');
    expect(again.gitattributes).toBe('skipped');
    expect(again.mergeDriver).toBe('skipped');
    expect(again.mergeDriverCommand).toBeNull();
    expect(again.machineLayer).toBe('skipped');
    expect(again.planPathsRewritten).toBe(0);
    expect(again.warnings).toEqual([]);
    expect(again.known).toBeUndefined();
    expect(hashTree(join(staged.project, RECORD_DIR_NAME))).toBe(treeBefore);
    expect(readFileSync(staged.excludePath, 'utf8')).toBe(excludeBefore);
    expect(hashTree(staged.home)).toBe(homeBefore);
  });

  it('a workspace with nothing under the old name: empty work, not an error', async () => {
    const report = await open(root).ledger.migrate('0.1.0', { git: realGit });
    expect(report.moved).toBe(false);
    expect(report.exclude).toBe('skipped');
    expect(report.warnings).toEqual([]);
    expect(existsSync(join(root, RECORD_DIR_NAME))).toBe(false);
  });

  it.skipIf(!SLOW)('no generation named: the known generations come back and nothing is done', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010();
    const excludeBefore = readFileSync(staged.excludePath, 'utf8');

    const report = await open(staged.project).ledger.migrate(undefined, { git: realGit });
    expect(report.generation).toBe('');
    expect(report.moved).toBe(false);
    expect(report.known?.map((entry) => entry.id)).toEqual(['0.1.0']);
    for (const entry of report.known ?? []) expect(typeof entry.label).toBe('string');
    expect(existsSync(legacyRecordDir(staged.project))).toBe(true);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(false);
    expect(readFileSync(staged.excludePath, 'utf8')).toBe(excludeBefore);
  });

  it.skipIf(!SLOW)('an unknown generation: refused with the known ones named, and nothing moved', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010();
    const excludeBefore = readFileSync(staged.excludePath, 'utf8');

    let caught: unknown;
    try {
      await open(staged.project).ledger.migrate('9.9.9', { git: realGit });
    } catch (error) {
      caught = error;
    }
    const message = (caught as Error).message;
    expect(message).toContain('unknown generation');
    expect(message).toContain('0.1.0');
    expect(message).toContain('Nothing was moved');
    expect(existsSync(legacyRecordDir(staged.project))).toBe(true);
    expect(readFileSync(staged.excludePath, 'utf8')).toBe(excludeBefore);
  });
});

describe.skipIf(!SLOW)('the five refusals: each names the fact that stopped the move, hands the job to an agent, and moves nothing', () => {
  /** Run the migration expecting the refusal named by `pattern`; the old tree stands, nothing moved. */
  async function expectRefusal(project: string, pattern: RegExp): Promise<string> {
    let caught: unknown;
    try {
      await open(project).ledger.migrate('0.1.0', { git: realGit });
    } catch (error) {
      caught = error;
    }
    const message = (caught as Error).message;
    expect(message).toMatch(pattern);
    // Every refusal points at an agent, not a hand edit, and says nothing was moved.
    expect(message).toContain('consult an agent');
    expect(message).toContain('nothing was moved');
    expect(existsSync(legacyRecordDir(project))).toBe(true);
    return message;
  }

  it('both record directories on disk: both-present', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010();
    mkdirSync(join(staged.project, RECORD_DIR_NAME), { recursive: true });
    await expectRefusal(staged.project, /both .* are here/);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(true);
  });

  it('the old tree carries no init marks: unrecognizable', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010();
    rmSync(join(legacyRecordDir(staged.project), '.gitignore'));
    await expectRefusal(staged.project, /does not carry the marks/);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(false);
  });

  it('the old tree tracked by the project git: tracked-by-git', { timeout: SLOW_IT_TIMEOUT }, async () => {
    // Renaming a tracked directory would half-remove it from git history, hence the refusal; the
    // fixture stages real tracking (`git add -f` through the ignore).
    const staged = await stageGeneration010();
    await git(root, 'add', '-f', LEGACY_DIR_NAME);
    await expectRefusal(staged.project, /tracked by this project's git/);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(false);
  });

  it('the record lock is held in the old tree: locked', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010();
    const lock = join(legacyRecordDir(staged.project), 'meta', 'ledger.lock');
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, '', 'utf8');
    await expectRefusal(staged.project, /record lock/);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(false);
  });

  it('a parallel-mode worktree is checked out in the old tree: worktrees', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const staged = await stageGeneration010();
    const worktree = join(legacyRecordDir(staged.project), 'worktrees', 'dead1o2e');
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(worktree, 'README'), 'a checked-out worktree\n', 'utf8');
    await expectRefusal(staged.project, /worktree/);
    expect(existsSync(join(staged.project, RECORD_DIR_NAME))).toBe(false);
  });
});

const SHIPPED_PLUGINS = fileURLToPath(new URL('../plugins/', import.meta.url));

/**
 * The word surface's own seam (`words/verbs.ts`, `poolPlanPathsOf`): the plugin folder is scanned,
 * `plan_paths_moved` is taken off every usable folder, and the counts those doors answer are summed
 * into the report. The engine-level cases above hand the writer in directly and never walk this path.
 */
describe('the word surface finds the pool writer through the plugin door', () => {
  /** init, rename to the old name, and a pool with two old-directory paths plus one look-alike prefix. */
  async function stagePool(): Promise<{ readonly home: string; readonly pool: string }> {
    await open(root).ledger.init();
    renameSync(join(root, RECORD_DIR_NAME), legacyRecordDir(root));
    const poolDir = join(legacyRecordDir(root), 'issues');
    mkdirSync(poolDir, { recursive: true });
    const pool = JSON.stringify(
      {
        version: 1,
        issues: {
          moved_root: row({ plan_path: `${LEGACY_DIR_NAME}/plan/a.md` }),
          moved_nested: row({ plan_path: `docs/${LEGACY_DIR_NAME}/plan/b.md` }),
          kept_prefix: row({ plan_path: `${LEGACY_DIR_NAME}notes/keep.md` }),
        },
      },
      null,
      2,
    );
    writeFileSync(join(poolDir, 'issues.json'), pool, 'utf8');
    const home = mkdtempSync(join(tmpdir(), 'superworker-migrate-home-'));
    homes.push(home);
    return { home, pool };
  }

  it('a shipped folder handed in: the door is found, 2/2 comes back, and the pool follows the rename', async () => {
    const staged = await stagePool();
    const answered = await answer(['migrate', '0.1.0'], {
      root,
      homeDir: staged.home,
      pluginsDir: SHIPPED_PLUGINS,
    });
    expect(answered.code).toBe(0);
    expect(answered.stdout).toContain('Issue pool: 2 plan_path value(s)');
    expect(answered.stdout).toContain('repointed 2 of them');
    const pool = JSON.parse(
      readFileSync(join(root, RECORD_DIR_NAME, 'issues', 'issues.json'), 'utf8'),
    ) as { issues: Record<string, Record<string, unknown>> };
    expect(pool.issues.moved_root!.plan_path).toBe(`${RECORD_DIR_NAME}/plan/a.md`);
    expect(pool.issues.moved_nested!.plan_path).toBe(`docs/${RECORD_DIR_NAME}/plan/b.md`);
    expect(pool.issues.kept_prefix!.plan_path).toBe(`${LEGACY_DIR_NAME}notes/keep.md`);
  });

  it('a folder carrying no door: the pool keeps every byte and one WARNING names the step', async () => {
    const staged = await stagePool();
    const empty = join(root, '_empty_plugins');
    mkdirSync(empty);
    const answered = await answer(['migrate', '0.1.0'], {
      root,
      homeDir: staged.home,
      pluginsDir: empty,
    });
    expect(answered.code).toBe(0);
    expect(answered.stdout).toContain('Warning: The issue pool was not asked about its plan paths');
    expect(readFileSync(join(root, RECORD_DIR_NAME, 'issues', 'issues.json'), 'utf8')).toBe(staged.pool);
  });
});
