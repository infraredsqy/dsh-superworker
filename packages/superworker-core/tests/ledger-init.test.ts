import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isLedgerInitialized } from '../src/initledger';
import { open } from '../src/open';
import { recordPaths } from '../src/paths';

/**
 * init without git: the bottom line, and the degraded attachments.
 *
 * Whatever the environment — no git, not a checkout, a `.git` nobody can ask about — `init` lays the
 * four layout files down and the directory is a superworker workspace when it returns. The four layout files
 * are LF on every platform (machine-read bytes must match across machines), the engine creates no
 * repository of `.superworker`'s own, and every attachment that did not happen is one sentence of `warnings`
 * instead of an exception.
 */

/** The expected bytes of `.superworker/.gitignore` (the init constant verbatim, LF). */
const GITIGNORE = [
  "# This tool's own machinery: where dispatch lands, worktrees, the temp files a node produces.",
  'meta/',
  'worktrees/',
  'temp/',
  '',
].join('\n');

/**
 * The expected bytes of `.superworker/.gitattributes`: the line endings are ours, every JSON under the directory
 * is a record and goes to the driver, and the layout's own settings file steps out of that line by name.
 */
const GITATTRIBUTES = [
  "# The line endings of these files are ours: every record is written with LF, and no machine's",
  '# core.autocrlf has any business rewriting that.',
  '** -text',
  '',
  '# Records merge entry-wise, not line by line; the driver is sw-merge-ledger, and that command is',
  "# registered in each machine's git config (ledger.register). Every JSON under this directory is a",
  '# record and goes to the driver -- the settings file is one setting, not a table of entries, so it',
  '# steps out of that line explicitly.',
  '*.json merge=superworker',
  'config.json -merge',
  '',
].join('\n');

const LAYOUT_FILES = ['.gitignore', '.gitattributes', 'AGENTS.md', 'config.json'];

/**
 * The document a fresh (or force-reset) config.json lands with under the factory starter preset
 * (`code`, the machine's default for new workspaces): the preset's three fields, the record writers'
 * byte rule (two-space JSON, LF, no trailing newline).
 */
const CODE_PRESET_CONFIG = [
  '{',
  '  "code": "off",',
  '  "node_review_rounds": 0,',
  '  "review_auto": "off",',
  '  "answer": "plain",',
  '  "worktree_mode": "off"',
  '}',
].join('\n');

let root: string;
/** The machine layer's home, walled into the temp root: init's preset read never sees the real machine's. */
let home: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-init-'));
  home = join(root, '_home');
  mkdirSync(home, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  home = undefined!;
});

describe('ledger.init: the bottom line holds in an environment without git', () => {
  it('the four layout files land, LF on every platform, and no repository of .superworker is created', async () => {
    const superworker = open(root);
    const report = await superworker.ledger.init({ homeDir: home });
    expect(report.written).toEqual(LAYOUT_FILES);
    expect(readFileSync(join(root, '.superworker', '.gitignore'), 'utf8')).toBe(GITIGNORE);
    expect(readFileSync(join(root, '.superworker', '.gitattributes'), 'utf8')).toBe(GITATTRIBUTES);
    // The starter preset's fields land explicitly into the fresh config.json — the project is
    // decoupled from the global starter preset from birth — in the one byte rule of a record
    // (`src/jsonio.ts`): two-space JSON, LF, no trailing newline.
    expect(report.preset).toEqual({ name: 'general', applied: 'written' });
    expect(readFileSync(join(root, '.superworker', 'config.json'), 'utf8')).toBe(CODE_PRESET_CONFIG);
    expect(readFileSync(join(root, '.superworker', 'AGENTS.md'), 'utf8')).toContain('# .superworker usage note');
    for (const name of LAYOUT_FILES) {
      expect(readFileSync(join(root, '.superworker', name), 'utf8'), name).not.toContain('\r\n');
    }
    expect(existsSync(join(root, '.superworker', '.git'))).toBe(false);
    expect(existsSync(join(root, '.superworker', 'nodes'))).toBe(false);
  });

  it('the directory is a superworker workspace afterwards: the engine recognises it and doctor has no complaint', async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    expect(isLedgerInitialized(recordPaths(root))).toBe(true);
    const records = (await superworker.conductor.doctor()).checks.find((check) => check.name === 'records')!;
    expect(records.ok).toBe(true);
    expect(records.detail).toContain('all in place');
  });

  it('each attachment it could not do is one sentence of warnings, and init still resolves', async () => {
    const superworker = open(root);
    const report = await superworker.ledger.init();
    expect(report.ownRepo).toBe('skipped-no-git');
    expect(report.exclude).toBe('skipped-not-a-checkout');
    expect(report.mergeDriver).toBe('skipped-no-config');
    expect(report.warnings).toHaveLength(3);
    for (const line of report.warnings) {
      expect(line.endsWith('.')).toBe(true);
      expect(line.length).toBeGreaterThan(20);
    }
    const said = report.warnings.join('\n');
    expect(said).toContain('git init .superworker');
    expect(said).toContain('info/exclude');
    expect(said).toContain('merge driver');
  });

  it('a `.git` directory on disk that nobody can ask about: "not a checkout", never guessed from the shape', async () => {
    // The cell "the project is a checkout on disk, and git cannot answer": a real `.git` directory
    // is there, no runner was handed in, so nothing may be inferred from the directory's shape —
    // and nothing of that directory is touched.
    const gitDir = join(root, '.git');
    mkdirSync(join(gitDir, 'objects'), { recursive: true });
    writeFileSync(join(gitDir, 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
    const headBefore = readFileSync(join(gitDir, 'HEAD'), 'utf8');

    const superworker = open(root);
    const report = await superworker.ledger.init();
    expect(report.exclude).toBe('skipped-not-a-checkout');
    expect(report.mergeDriver).toBe('skipped-no-config');
    expect(report.ownRepo).toBe('skipped-no-git');
    expect(report.written).toEqual(LAYOUT_FILES);
    expect(readFileSync(join(gitDir, 'HEAD'), 'utf8')).toBe(headBefore);
    // No runner means no `git init .superworker` can be run either: the asked-for repository stays a reading and
    // an advice, and no `.superworker/.git` appears.
    expect(existsSync(join(root, '.superworker', '.git'))).toBe(false);
    expect(readFileSync(join(root, '.superworker', '.gitignore'), 'utf8')).toBe(GITIGNORE);
  });

  it('a `.git` pointer file (a linked worktree) with no runner: the same reading, and the pointer is not followed', async () => {
    // The other shape a checkout takes on disk: a `.git` file naming the real directory. Without a
    // runner the engine still does not read that line — git knows where the checkout is, not this
    // engine — so the reading is the same, and the pointer file keeps its bytes.
    const pointer = 'gitdir: /somewhere/else/.git/worktrees/w\n';
    writeFileSync(join(root, '.git'), pointer, 'utf8');

    const report = await open(root).ledger.init();
    expect(report.exclude).toBe('skipped-not-a-checkout');
    expect(report.mergeDriver).toBe('skipped-no-config');
    expect(report.ownRepo).toBe('skipped-no-git');
    expect(report.written).toEqual(LAYOUT_FILES);
    expect(readFileSync(join(root, '.git'), 'utf8')).toBe(pointer);
    expect(existsSync(join(root, '.superworker', '.git'))).toBe(false);
  });

  it('idempotent: a second run writes nothing at all and changes no byte', async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    const before = hashTree(join(root, '.superworker'));
    const second = await superworker.ledger.init();
    expect(second.written).toEqual([]);
    expect(hashTree(join(root, '.superworker'))).toBe(before);
  });

  it('nothing to land: a run with config.json in place takes no lock and answers at once', async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    const recordDir = join(root, '.superworker');
    // A lock file nobody holds: taking the lock would mean waiting out the whole ten-second limit.
    const lock = join(recordDir, 'meta', 'ledger.lock');
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, '', 'utf8');

    const started = Date.now();
    const second = await superworker.ledger.init();
    const elapsedMs = Date.now() - started;

    expect(second.written).toEqual([]);
    expect(elapsedMs).toBeLessThan(2_000);
    // The lock was never taken: the stale file is still exactly where the dead holder left it.
    expect(existsSync(lock)).toBe(true);
  });

  it('only what is broken is rewritten: a hand-broken layout file is repaired by the next run', async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    const recordDir = join(root, '.superworker');
    writeFileSync(join(recordDir, '.gitignore'), 'someone broke it\n', 'utf8');
    writeFileSync(join(recordDir, 'AGENTS.md'), 'someone broke it\n', 'utf8');
    const repaired = await superworker.ledger.init();
    expect(repaired.written.sort()).toEqual(['.gitignore', 'AGENTS.md'].sort());
    expect(readFileSync(join(recordDir, '.gitignore'), 'utf8')).toBe(GITIGNORE);
    expect(readFileSync(join(recordDir, 'AGENTS.md'), 'utf8')).toContain('# .superworker usage note');
  });

  it('a layout file deleted by hand comes back; the rest is left alone', async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    const recordDir = join(root, '.superworker');
    rmSync(join(recordDir, '.gitattributes'));
    const repaired = await superworker.ledger.init();
    expect(repaired.written).toEqual(['.gitattributes']);
    expect(readFileSync(join(recordDir, '.gitattributes'), 'utf8')).toBe(GITATTRIBUTES);
  });

  it('a layout written by an older generation is swept out: re-running init drops the per-name merge lines and the note naming that record', async () => {
    // A project init-ed while the layout still named records one by one carries the old bytes: the layout is
    // repaired whenever the bytes differ, so the next run puts the pattern line back and takes the per-name lines
    // (and the note naming that record) out.
    const superworker = open(root);
    await superworker.ledger.init();
    const recordDir = join(root, '.superworker');
    const olderGeneration = GITATTRIBUTES.replace(
      '*.json merge=superworker',
      [
        'ideas.json merge=superworker',
        'state.json merge=superworker',
        'instructions.json merge=superworker',
        'signals/** merge=superworker',
      ].join('\n'),
    );
    writeFileSync(join(recordDir, '.gitattributes'), olderGeneration, 'utf8');
    writeFileSync(join(recordDir, 'AGENTS.md'), 'a note: instructions.json is a record here\n', 'utf8');
    const swept = await superworker.ledger.init();
    expect(swept.written.sort()).toEqual(['.gitattributes', 'AGENTS.md']);
    expect(readFileSync(join(recordDir, '.gitattributes'), 'utf8')).toBe(GITATTRIBUTES);
    expect(readFileSync(join(recordDir, '.gitattributes'), 'utf8')).not.toContain('instructions.json');
    expect(readFileSync(join(recordDir, 'AGENTS.md'), 'utf8')).not.toContain('instructions.json');
  });

  it('config.json written by hand is never cleared by default; only force resets it, and both modes are idempotent', async () => {
    const superworker = open(root);
    await superworker.ledger.init({ homeDir: home });
    const recordDir = join(root, '.superworker');
    writeFileSync(join(recordDir, 'config.json'), '{"my_knob": 42}\n', 'utf8');
    const untouched = await superworker.ledger.init({ homeDir: home });
    expect(readFileSync(join(recordDir, 'config.json'), 'utf8')).toBe('{"my_knob": 42}\n');
    expect(untouched.written).toEqual([]);
    // Re-init on an existing project config keeps the preset out as well: the landing is the fresh
    // workspace's act, not a repeat.
    expect(untouched.preset).toEqual({ name: 'general', applied: 'kept' });

    const forced = await superworker.ledger.init({ force: true, homeDir: home });
    // Force is the repeat of the fresh act: the preset's fields land again, and what a person wrote
    // is gone.
    expect(readFileSync(join(recordDir, 'config.json'), 'utf8')).toBe(CODE_PRESET_CONFIG);
    expect(forced.written).toEqual(['config.json']);
    expect(forced.preset).toEqual({ name: 'general', applied: 'written' });
    const before = hashTree(recordDir);
    await superworker.ledger.init({ force: true, homeDir: home });
    expect(hashTree(recordDir)).toBe(before);
  });
});

/** Hash of the whole tree (relative path + content fed to sha256 one after another); the measure of byte-level idempotency. */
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
