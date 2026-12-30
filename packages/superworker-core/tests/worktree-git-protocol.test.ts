/**
 * Real temporary Git repository verification for the pure-Git dirty-main-tree fork,
 * path-scoped concurrent commit, ignored-asset protection, and mid-flight recovery rules
 * documented in `plugins/pipeline/skills/.../sw-conduct/`.
 *
 * Gated on `SW_SLOW=1` because every case spawns real `git` subprocesses against isolated
 * temporary repositories (never touching this checkout).
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';
import { SLOW } from './helpers/slow';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

interface GitOut {
  code: number;
  stdout: string;
  stderr: string;
}

function git(cwd: string, args: readonly string[]): Promise<GitOut> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', ...args],
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout, stderr) => {
        resolve({
          code: error === null ? 0 : (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1),
          stdout: stdout ?? '',
          stderr: stderr ?? '',
        });
      },
    );
  });
}

async function mustGit(cwd: string, args: readonly string[]): Promise<string> {
  const res = await git(cwd, args);
  if (res.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${res.code}):\nstdout: ${res.stdout}\nstderr: ${res.stderr}`);
  }
  return res.stdout;
}

async function withIndexLockRetry(fn: () => Promise<GitOut>, attempts = 25): Promise<GitOut> {
  let last: GitOut = { code: 1, stdout: '', stderr: '' };
  for (let i = 0; i < attempts; i += 1) {
    last = await fn();
    if (last.code === 0) return last;
    if (!last.stderr.includes('index.lock') && !last.stderr.includes('Another git process')) {
      return last;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  return last;
}

function writeRel(root: string, rel: string, content: string): void {
  const full = join(root, ...rel.split('/'));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, 'utf8');
}

function readRel(root: string, rel: string): string {
  return readFileSync(join(root, ...rel.split('/')), 'utf8');
}

async function initTempRepo(): Promise<{ root: string; home: string; branch: string }> {
  const root = mkdtempSync(join(tmpdir(), 'sw-git-wt-'));
  tempDirs.push(root);
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });

  await mustGit(root, ['init', '-b', 'main']);
  await mustGit(root, ['config', 'user.name', 'SW Test']);
  await mustGit(root, ['config', 'user.email', 'sw-test@example.invalid']);
  await mustGit(root, ['config', 'core.autocrlf', 'false']);

  writeRel(root, '.gitignore', 'models/*.glb\nmodels/**/*.glb\n_home/\n');
  writeRel(root, 'dirty-unrelated.txt', 'base dirty\n');
  writeRel(root, 'staged-unrelated.txt', 'base staged\n');
  writeRel(root, 'tools/plugin-a/old.txt', 'to rename\n');
  writeRel(root, 'tools/plugin-a/delete-me.txt', 'to delete\n');
  writeRel(root, 'tools/plugin-a/mod.txt', 'base mod\n');
  writeRel(root, 'tools/plugin-b/b.txt', 'base b\n');
  writeRel(root, 'tools/edit-a/a.txt', 'base a\n');
  writeRel(root, 'tools/edit-b/b.txt', 'base b\n');

  await mustGit(root, ['add', '.']);
  await mustGit(root, ['commit', '-m', 'chore: initial commit']);

  // Seed a permanently dirty main tree + an unrelated staged file + an unrelated untracked file.
  writeRel(root, 'dirty-unrelated.txt', 'local wip by another agent\n');
  writeRel(root, 'staged-unrelated.txt', 'external agent staged edit\n');
  await mustGit(root, ['add', 'staged-unrelated.txt']);
  writeRel(root, 'untracked-unrelated.txt', 'scratch file\n');

  return { root, home, branch: 'main' };
}

function splitNul(buf: Buffer): string[] {
  return buf.toString('utf8').split('\0').filter((s) => s.length > 0);
}

/** Read commit SHAs strictly from `branch` history (never `:/<msg>`, which searches all refs including worktree branches). */
async function branchCommitsBySubject(root: string, branch: string, count: number): Promise<Map<string, string>> {
  const out = await mustGit(root, ['log', `-n`, String(count), '--format=%H%x09%s', branch]);
  const map = new Map<string, string>();
  for (const line of out.split(/\r?\n/)) {
    if (!line) continue;
    const [sha, ...rest] = line.split('\t');
    map.set(rest.join('\t'), sha!);
  }
  return map;
}

async function commitPaths(root: string, sha: string): Promise<string[]> {
  const raw = await mustGit(root, ['diff-tree', '--no-commit-id', '--no-renames', '--name-only', '-r', sha]);
  return raw.split(/\r?\n/).filter(Boolean).sort();
}

describe.skipIf(!SLOW)('pure-Git dirty-main-tree worktree & concurrent commit protocol', () => {
  it('forks from a dirty main tree, merges back with Chinese/space/rename/delete paths via --output and --only, and preserves unrelated dirty + staged files', async () => {
    const { root, home, branch } = await initTempRepo();
    const superworker = open(root, { homeDir: home });
    await superworker.ledger.init();

    // Confirm fork works cleanly while main tree has dirty tracked, staged, and untracked files.
    const wt = join(root, '.superworker', 'worktrees', 'a1b2c3d4');
    await mustGit(root, ['worktree', 'add', wt, '-b', 'sw/a1b2c3d4']);

    // Exercise Chinese + space path, add, modify, rename, delete.
    const cnFile = 'tools/剪辑台/输出 配置.txt';
    writeRel(wt, cnFile, 'chinese path content\n');
    writeRel(wt, 'tools/plugin-a/mod.txt', 'updated mod\n');
    await mustGit(wt, ['mv', 'tools/plugin-a/old.txt', 'tools/plugin-a/renamed 文件.txt']);
    await mustGit(wt, ['rm', 'tools/plugin-a/delete-me.txt']);
    await mustGit(wt, ['add', '-A']);
    await mustGit(wt, ['commit', '-m', 'feat: plugin-a changes']);
    await mustGit(wt, ['merge', branch]);

    // Fast-forward ancestor check must succeed.
    expect((await git(root, ['merge-base', '--is-ancestor', 'HEAD', 'sw/a1b2c3d4'])).code).toBe(0);

    // Export binary NUL list directly via git --output.
    const nulPath = join(root, '.superworker', 'nodes', 'test-node', 'temp', 'land-paths.nul');
    mkdirSync(dirname(nulPath), { recursive: true });
    await mustGit(root, ['diff', '--no-renames', '--name-only', '-z', `--output=${nulPath}`, 'HEAD..sw/a1b2c3d4']);
    const expectedPaths = splitNul(readFileSync(nulPath)).sort();
    expect(expectedPaths).toEqual([
      'tools/plugin-a/delete-me.txt',
      'tools/plugin-a/mod.txt',
      'tools/plugin-a/old.txt',
      'tools/plugin-a/renamed 文件.txt',
      cnFile,
    ].sort());

    // Squash (fast-forward only) + literal path-scoped commit.
    await mustGit(root, ['merge', '--squash', '--ff-only', '--no-overwrite-ignore', 'sw/a1b2c3d4']);
    await mustGit(root, [
      '--literal-pathspecs',
      'commit',
      '--only',
      `--pathspec-from-file=${nulPath}`,
      '--pathspec-file-nul',
      '-m',
      'feat: plugin-a changes',
    ]);

    // Verify exact committed file set.
    const committedRaw = await mustGit(root, ['diff-tree', '--no-commit-id', '--no-renames', '--name-only', '-r', 'HEAD']);
    const committed = committedRaw.split(/\r?\n/).filter(Boolean).sort();
    expect(committed).toEqual(expectedPaths);

    // Verify unrelated dirty, untracked, AND external staged files are completely untouched.
    expect(readRel(root, 'dirty-unrelated.txt')).toBe('local wip by another agent\n');
    expect(readRel(root, 'untracked-unrelated.txt')).toBe('scratch file\n');
    const cached = (await mustGit(root, ['diff', '--cached', '--name-only'])).trim();
    expect(cached).toBe('staged-unrelated.txt');
    expect(readRel(root, 'staged-unrelated.txt')).toBe('external agent staged edit\n');
  });

  it('refuses to overwrite gitignored local assets during merge --squash --no-overwrite-ignore', async () => {
    const { root } = await initTempRepo();
    const assetRel = 'models/character/body.glb';
    const sentinel = 'LOCAL_100GB_ASSET_SENTINEL_BYTES_DO_NOT_OVERWRITE';
    writeRel(root, assetRel, sentinel);

    // Verify it is really ignored.
    expect((await git(root, ['check-ignore', '-q', assetRel])).code).toBe(0);

    const wt = join(root, '.superworker', 'worktrees', 'ign00001');
    await mustGit(root, ['worktree', 'add', wt, '-b', 'sw/ign00001']);
    writeRel(wt, assetRel, 'WORKTREE_OVERWRITE_ATTEMPT');
    await mustGit(wt, ['add', '-f', assetRel]);
    await mustGit(wt, ['commit', '-m', 'feat: force-add asset']);

    const mergeRes = await git(root, ['merge', '--squash', '--ff-only', '--no-overwrite-ignore', 'sw/ign00001']);
    expect(mergeRes.code).not.toBe(0);
    expect(readRel(root, assetRel)).toBe(sentinel);

    // Also verify overlapping dirty tracked and untracked files are refused with zero bytes overwritten.
    const wtDirty = join(root, '.superworker', 'worktrees', 'drt00001');
    await mustGit(root, ['worktree', 'add', wtDirty, '-b', 'sw/drt00001']);
    writeRel(wtDirty, 'dirty-unrelated.txt', 'OVERWRITE_DIRTY\n');
    writeRel(wtDirty, 'untracked-unrelated.txt', 'OVERWRITE_UNTRACKED\n');
    await mustGit(wtDirty, ['add', 'dirty-unrelated.txt', 'untracked-unrelated.txt']);
    await mustGit(wtDirty, ['commit', '-m', 'feat: collide']);
    const collideRes = await git(root, ['merge', '--squash', '--ff-only', '--no-overwrite-ignore', 'sw/drt00001']);
    expect(collideRes.code).not.toBe(0);
    expect(readRel(root, 'dirty-unrelated.txt')).toBe('local wip by another agent\n');
    expect(readRel(root, 'untracked-unrelated.txt')).toBe('scratch file\n');

    // Verify --ff-only refuses a 3-way merge when main advances on the same file (no conflict markers written).
    const wtFf = join(root, '.superworker', 'worktrees', 'ff000001');
    await mustGit(root, ['worktree', 'add', wtFf, '-b', 'sw/ff000001']);
    writeRel(wtFf, 'tools/plugin-a/mod.txt', 'wt conflicting edit\n');
    await mustGit(wtFf, ['add', 'tools/plugin-a/mod.txt']);
    await mustGit(wtFf, ['commit', '-m', 'feat: wt edit']);
    writeRel(root, 'tools/plugin-a/mod.txt', 'main advanced edit\n');
    await mustGit(root, ['--literal-pathspecs', 'commit', '--only', '-m', 'feat: main advance', '--', 'tools/plugin-a/mod.txt']);
    const ffRes = await git(root, ['merge', '--squash', '--ff-only', '--no-overwrite-ignore', 'sw/ff000001']);
    expect(ffRes.code).not.toBe(0);
    expect(readRel(root, 'tools/plugin-a/mod.txt')).toBe('main advanced edit\n');

    // Empty HEAD..sw/<id> diff produces a 0-byte land-paths.nul (must be skipped before commit --only).
    const wtEmpty = join(root, '.superworker', 'worktrees', 'emp00001');
    await mustGit(root, ['worktree', 'add', wtEmpty, '-b', 'sw/emp00001']);
    const emptyNul = join(root, '.superworker', 'nodes', 'emp-node', 'temp', 'land-paths.nul');
    mkdirSync(dirname(emptyNul), { recursive: true });
    await mustGit(root, ['diff', '--no-renames', '--name-only', '-z', `--output=${emptyNul}`, 'HEAD..sw/emp00001']);
    expect(readFileSync(emptyNul).length).toBe(0);
  });

  it('keeps bracketed literal paths isolated from glob matches in both off and fork commits', async () => {
    const { root, branch } = await initTempRepo();
    writeRel(root, 'shot[1].txt', 'base bracket\n');
    writeRel(root, 'shot1.txt', 'base plain\n');
    await mustGit(root, ['add', 'shot[1].txt', 'shot1.txt']);
    await mustGit(root, ['commit', '-m', 'chore: add shot files']);

    // Off-mode CLI pathspec: committing shot[1].txt must NOT sweep in shot1.txt.
    writeRel(root, 'shot[1].txt', 'off edit bracket\n');
    writeRel(root, 'shot1.txt', 'other agent edit plain\n');
    await mustGit(root, ['--literal-pathspecs', 'commit', '--only', '-m', 'feat: off bracket', '--', 'shot[1].txt']);
    expect(await commitPaths(root, 'HEAD')).toEqual(['shot[1].txt']);
    expect(readRel(root, 'shot1.txt')).toBe('other agent edit plain\n');

    // Fork-mode NUL pathspec-from-file: committing shot[1].txt must NOT sweep in shot1.txt.
    const wt = join(root, '.superworker', 'worktrees', 'lit00001');
    await mustGit(root, ['worktree', 'add', wt, '-b', 'sw/lit00001']);
    writeRel(wt, 'shot[1].txt', 'fork edit bracket\n');
    await mustGit(wt, ['add', 'shot[1].txt']);
    await mustGit(wt, ['commit', '-m', 'feat: fork bracket']);
    await mustGit(wt, ['merge', '--no-edit', branch]);
    const nulPath = join(root, '.superworker', 'nodes', 'lit-node', 'temp', 'land-paths.nul');
    mkdirSync(dirname(nulPath), { recursive: true });
    await mustGit(root, ['diff', '--no-renames', '--name-only', '-z', `--output=${nulPath}`, 'HEAD..sw/lit00001']);
    await mustGit(root, ['merge', '--squash', '--ff-only', '--no-overwrite-ignore', 'sw/lit00001']);
    await mustGit(root, [
      '--literal-pathspecs',
      'commit',
      '--only',
      `--pathspec-from-file=${nulPath}`,
      '--pathspec-file-nul',
      '-m',
      'feat: fork bracket',
    ]);
    expect(await commitPaths(root, 'HEAD')).toEqual(['shot[1].txt']);
    expect(readRel(root, 'shot1.txt')).toBe('other agent edit plain\n');
  });

  it('keeps intent-to-add new files out of another agent plain commit and rolls back cleanly on failed commit --only', async () => {
    const { root } = await initTempRepo();
    const myNew = 'tools/edit-a/intent-only.txt';
    writeRel(root, myNew, 'mine\n');
    await mustGit(root, ['--literal-pathspecs', 'add', '-N', '--', myNew]);

    // External agent runs plain `git commit` while only `staged-unrelated.txt` is staged.
    await mustGit(root, ['commit', '-m', 'chore: external commit']);
    expect(await commitPaths(root, 'HEAD')).toEqual(['staged-unrelated.txt']);

    // Failed commit --only on a non-existent path -> rollback only `-N` entries; disk bytes stay intact.
    const bad = await git(root, ['--literal-pathspecs', 'commit', '--only', '-m', 'feat: bad', '--', 'tools/edit-a/does-not-exist.txt']);
    expect(bad.code).not.toBe(0);
    await mustGit(root, ['--literal-pathspecs', 'reset', '--', myNew]);
    expect(readRel(root, myNew)).toBe('mine\n');
    expect((await mustGit(root, ['diff', '--cached', '--name-only'])).trim()).toBe('');
  });

  it('detects in-progress git operations via git rev-parse --git-path', async () => {
    const { root } = await initTempRepo();
    const mergeHeadRel = (await mustGit(root, ['rev-parse', '--git-path', 'MERGE_HEAD'])).trim();
    const mergeHeadPath = resolve(root, mergeHeadRel);
    expect(existsSync(mergeHeadPath)).toBe(false);
    // Simulate an active merge marker without touching repo history.
    writeFileSync(mergeHeadPath, '0'.repeat(40) + '\n', 'utf8');
    expect(existsSync(mergeHeadPath)).toBe(true);
    rmSync(mergeHeadPath, { force: true });
    expect(existsSync(mergeHeadPath)).toBe(false);
  });

  it('supports concurrent interleaved off-mode commits without cross-contamination', async () => {
    const { root, branch } = await initTempRepo();

    writeRel(root, 'tools/edit-a/a.txt', 'a-edit\n');
    writeRel(root, 'tools/edit-a/new-a.txt', 'a-new\n');
    writeRel(root, 'tools/edit-b/b.txt', 'b-edit\n');
    writeRel(root, 'tools/edit-b/new-b.txt', 'b-new\n');

    const runOffCommit = async (newFile: string, files: string[], msg: string): Promise<void> => {
      const addRes = await withIndexLockRetry(() => git(root, ['--literal-pathspecs', 'add', '-N', '--', newFile]));
      if (addRes.code !== 0) throw new Error(`add -N failed: ${addRes.stderr}`);
      const commitRes = await withIndexLockRetry(() =>
        git(root, ['--literal-pathspecs', 'commit', '--only', '-m', msg, '--', ...files]),
      );
      if (commitRes.code !== 0) throw new Error(`commit --only failed: ${commitRes.stderr}`);
    };

    // Real concurrent Promise.all hitting the exact same main repo & index.
    await Promise.all([
      runOffCommit('tools/edit-a/new-a.txt', ['tools/edit-a/a.txt', 'tools/edit-a/new-a.txt'], 'feat: edit-a'),
      runOffCommit('tools/edit-b/new-b.txt', ['tools/edit-b/b.txt', 'tools/edit-b/new-b.txt'], 'feat: edit-b'),
    ]);

    const commits = await branchCommitsBySubject(root, branch, 2);
    expect([...commits.keys()].sort()).toEqual(['feat: edit-a', 'feat: edit-b']);

    // Check each commit on main contains strictly its own files.
    expect(await commitPaths(root, commits.get('feat: edit-a')!)).toEqual(['tools/edit-a/a.txt', 'tools/edit-a/new-a.txt']);
    expect(await commitPaths(root, commits.get('feat: edit-b')!)).toEqual(['tools/edit-b/b.txt', 'tools/edit-b/new-b.txt']);

    // Unrelated dirty and staged files remain intact.
    expect(readRel(root, 'dirty-unrelated.txt')).toBe('local wip by another agent\n');
    expect((await mustGit(root, ['diff', '--cached', '--name-only'])).trim()).toBe('staged-unrelated.txt');
  });

  it('supports concurrent fork-mode squash merge-backs with zero cross-contamination when re-merged on exit advance', async () => {
    const { root, branch } = await initTempRepo();
    const wtA = join(root, '.superworker', 'worktrees', 'forka001');
    const wtB = join(root, '.superworker', 'worktrees', 'forkb001');
    await mustGit(root, ['worktree', 'add', wtA, '-b', 'sw/forka001']);
    await mustGit(root, ['worktree', 'add', wtB, '-b', 'sw/forkb001']);

    writeRel(wtA, 'tools/plugin-a/mod.txt', 'from fork A\n');
    writeRel(wtA, 'tools/plugin-a/added-a.txt', 'added by A\n');
    await mustGit(wtA, ['add', '-A']);
    await mustGit(wtA, ['commit', '-m', 'feat: fork-a']);

    writeRel(wtB, 'tools/plugin-b/b.txt', 'from fork B\n');
    writeRel(wtB, 'tools/plugin-b/added-b.txt', 'added by B\n');
    await mustGit(wtB, ['add', '-A']);
    await mustGit(wtB, ['commit', '-m', 'feat: fork-b']);

    const landFork = async (wt: string, ref: string, id: string, msg: string): Promise<void> => {
      const nulPath = join(root, '.superworker', 'nodes', id, 'temp', 'land-paths.nul');
      mkdirSync(dirname(nulPath), { recursive: true });
      for (let attempt = 0; attempt < 6; attempt += 1) {
        await mustGit(wt, ['merge', '--no-edit', branch]);
        const anc = await git(root, ['merge-base', '--is-ancestor', 'HEAD', ref]);
        if (anc.code !== 0) continue;
        await mustGit(root, ['diff', '--no-renames', '--name-only', '-z', `--output=${nulPath}`, `HEAD..${ref}`]);
        const mergeRes = await withIndexLockRetry(() =>
          git(root, ['merge', '--squash', '--ff-only', '--no-overwrite-ignore', ref]),
        );
        if (mergeRes.code !== 0) {
          const stillAnc = await git(root, ['merge-base', '--is-ancestor', 'HEAD', ref]);
          if (stillAnc.code !== 0 || mergeRes.stderr.includes('index.lock') || mergeRes.stderr.includes('Another git process')) {
            await new Promise((r) => setTimeout(r, 30));
            continue;
          }
          throw new Error(`unexpected merge failure for ${ref}: ${mergeRes.stderr}`);
        }
        const commitRes = await withIndexLockRetry(() =>
          git(root, ['--literal-pathspecs', 'commit', '--only', `--pathspec-from-file=${nulPath}`, '--pathspec-file-nul', '-m', msg]),
        );
        if (commitRes.code === 0) return;
      }
      throw new Error(`failed to land ${ref}`);
    };

    await Promise.all([
      landFork(wtA, 'sw/forka001', 'n-a', 'feat: fork-a'),
      landFork(wtB, 'sw/forkb001', 'n-b', 'feat: fork-b'),
    ]);

    const commits = await branchCommitsBySubject(root, branch, 2);
    expect([...commits.keys()].sort()).toEqual(['feat: fork-a', 'feat: fork-b']);
    expect(await commitPaths(root, commits.get('feat: fork-a')!)).toEqual(['tools/plugin-a/added-a.txt', 'tools/plugin-a/mod.txt']);
    expect(await commitPaths(root, commits.get('feat: fork-b')!)).toEqual(['tools/plugin-b/added-b.txt', 'tools/plugin-b/b.txt']);
    expect(readRel(root, 'dirty-unrelated.txt')).toBe('local wip by another agent\n');
    expect((await mustGit(root, ['diff', '--cached', '--name-only'])).trim()).toBe('staged-unrelated.txt');
  });

  it('distinguishes an active registered worktree from an orphan directory after switching cycle to off', async () => {
    const { root, home } = await initTempRepo();
    const pluginsDir = fileURLToPath(new URL('../plugins', import.meta.url));
    const io: WordsIO = {
      root,
      homeDir: home,
      pluginsDir,
      language: 'en',
      env: {},
    };
    const superworker = open(root, { homeDir: home });
    await superworker.ledger.init();
    const node = await superworker.ledger.dag.add({ title: 'mid-flight node' });
    await superworker.ledger.cycles.start({ id: 'c1', nodes: [node.id] });
    await answer(['config', 'set', 'worktree_mode', 'fork', '--cycle', 'c1'], io);

    const shortId = node.id.slice(0, 8);
    const activeWt = join(root, '.superworker', 'worktrees', shortId);
    const orphanDir = join(root, '.superworker', 'worktrees', 'deadbeef');
    await mustGit(root, ['worktree', 'add', activeWt, '-b', `sw/${shortId}`]);
    mkdirSync(orphanDir, { recursive: true });
    writeRel(orphanDir, 'leftover.txt', 'orphan');

    // Switch cycle mode to off while node worktree is still registered.
    await answer(['config', 'set', 'worktree_mode', 'off', '--cycle', 'c1'], io);
    const desc = (await answer(['config', 'describe', '--node', node.id, 'worktree_mode'], io)).stdout;
    expect(desc).toMatch(/value: off \(from cycle c1\)/u);
    expect(desc).not.toContain('git-and-worktree.md');

    // Authoritative git worktree list still identifies the active worktree and NOT the orphan directory.
    const wtList = await mustGit(root, ['worktree', 'list', '--porcelain']);
    expect(wtList).toContain(`sw/${shortId}`);
    expect(wtList).not.toContain('deadbeef');
    expect(existsSync(orphanDir)).toBe(true);
  });
});
