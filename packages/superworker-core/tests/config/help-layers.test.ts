/**
 * `config` help and key enumeration: read verbs (`get` / `list` / `describe`) reflect the
 * inheritance chain up to the named layer, while write verbs (`set` / `unset`) reflect only the
 * knobs writable at the single target layer (defaulting to `project`). Both `--flag <id>` and
 * `--flag=<id>` work identically, and a directory without `.superworker` falls back to the full
 * built-in + bundled-plugin vocabulary for that scope rather than collapsing to three knobs.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_KNOBS } from '../../src/config';
import { SimulatedExecutor } from '../../src/executor';
import { answer } from '../../src/words/router';
import type { WordsIO } from '../../src/words/types';

const BUNDLED_PLUGINS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../plugins');

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWorkspace(pluginsDir?: string): { root: string; io: WordsIO } {
  const root = mkdtempSync(join(tmpdir(), 'superworker-config-help-'));
  dirs.push(root);
  return {
    root,
    io: {
      root,
      homeDir: join(root, '_home'),
      executor: new SimulatedExecutor(),
      openerAvailable: true,
      ...(pluginsDir === undefined ? {} : { pluginsDir }),
    },
  };
}

function helpKeyChoices(stdout: string): string[] {
  const match = stdout.match(/\{([a-z0-9_]+(?:,[a-z0-9_]+)*)\}/);
  expect(match, `expected key choice list in help output:\n${stdout}`).not.toBeNull();
  return match![1]!.split(',');
}

async function runHelp(io: WordsIO, argv: readonly string[]): Promise<string> {
  const res = await answer(argv, io);
  expect(res.code, `${argv.join(' ')} failed: ${res.stderr}`).toBe(0);
  return res.stdout;
}

describe('config help layer semantics', () => {
  it('distinguishes write layers from read inheritance chains inside a project', async () => {
    const { root, io } = makeWorkspace(BUNDLED_PLUGINS_DIR);
    await runHelp(io, ['init']);
    await runHelp(io, ['dag', 'add', 'node one']);
    const [nodeId] = Object.keys(JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')).nodes);
    await runHelp(io, ['cycle', 'start', 'c1', '--nodes', nodeId!]);

    // Default `set` / `unset` target the project layer: no global-only or narrow-only knobs.
    for (const verb of ['set', 'unset'] as const) {
      const stdout = await runHelp(io, ['config', verb, '--help']);
      const keys = helpKeyChoices(stdout);
      expect(keys).toEqual(expect.arrayContaining([
        'max_agents',
        'worktree_mode',
        'when_shelved',
        'parallel',
        'node_review_rounds',
        'on_review_limit',
        'model',
      ]));
      expect(keys).not.toContain('starter_preset');
      expect(keys).not.toContain('host');
      expect(stdout).toContain('host');
      expect(stdout).toContain('--node');
      expect(stdout).toContain('--cycle');
    }

    // `--global` write: includes `starter_preset` and (since the global layer opened) `model`;
    // `host` stays narrow-only — a host choice is never a machine-wide default.
    const setGlobal = helpKeyChoices(await runHelp(io, ['config', 'set', '--global', '--help']));
    expect(setGlobal).toContain('starter_preset');
    expect(setGlobal).toContain('max_agents');
    expect(setGlobal).toContain('model');
    expect(setGlobal).not.toContain('host');

    // `--cycle` write (space and `=` forms): excludes wide-only and global-only knobs.
    for (const args of [
      ['config', 'set', '--cycle', 'c1', '--help'],
      ['config', 'set', '--cycle=c1', '--help'],
      ['config', 'unset', '--cycle=c1', '--help'],
    ]) {
      const keys = helpKeyChoices(await runHelp(io, args));
      expect(keys).toEqual(expect.arrayContaining([
        'node_review_rounds',
        'on_review_limit',
        'when_shelved',
        'parallel',
        'model',
        'host',
      ]));
      expect(keys).not.toContain('max_agents');
      expect(keys).not.toContain('worktree_mode');
      expect(keys).not.toContain('starter_preset');
    }

    // `--node` write (space and `=` forms): excludes cycle/wide/global-only knobs.
    for (const args of [
      ['config', 'set', '--node', nodeId!, '--help'],
      ['config', 'set', `--node=${nodeId!}`, '--help'],
      ['config', 'unset', `--node=${nodeId!}`, '--help'],
    ]) {
      const keys = helpKeyChoices(await runHelp(io, args));
      expect(keys).toEqual(expect.arrayContaining([
        'node_review_rounds',
        'on_review_limit',
        'model',
        'host',
      ]));
      expect(keys).not.toContain('max_agents');
      expect(keys).not.toContain('worktree_mode');
      expect(keys).not.toContain('starter_preset');
      expect(keys).not.toContain('when_shelved');
      expect(keys).not.toContain('parallel');
    }

    // Read verbs (`get`) keep inheritance-chain semantics across scopes.
    const getWide = helpKeyChoices(await runHelp(io, ['config', 'get', '--help']));
    expect(getWide).toContain('starter_preset');
    expect(getWide).toContain('model');
    expect(getWide).not.toContain('host');

    const getCycle = helpKeyChoices(await runHelp(io, ['config', 'get', '--cycle=c1', '--help']));
    expect(getCycle).toEqual(expect.arrayContaining(['host', 'model', 'starter_preset', 'max_agents', 'parallel']));

    const getNode = helpKeyChoices(await runHelp(io, ['config', 'get', `--node=${nodeId!}`, '--help']));
    expect(getNode).toEqual(expect.arrayContaining(Object.keys(BUILTIN_KNOBS)));
  });

  it('preserves full built-in and bundled plugin knobs in fallback help without .superworker', async () => {
    const { io } = makeWorkspace(BUNDLED_PLUGINS_DIR);

    const setDefault = helpKeyChoices(await runHelp(io, ['config', 'set', '--help']));
    expect(setDefault.length).toBeGreaterThan(3);
    expect(setDefault).toEqual(expect.arrayContaining([
      'max_agents',
      'worktree_mode',
      'when_shelved',
      'parallel',
      'node_review_rounds',
      'on_review_limit',
      'model',
      'code',
    ]));
    expect(setDefault).not.toContain('starter_preset');
    expect(setDefault).not.toContain('host');

    // Even without pluginsDir, fallback still lists all 7 project-writable built-in knobs (not 3).
    const { io: bareIo } = makeWorkspace();
    const bareSetDefault = helpKeyChoices(await runHelp(bareIo, ['config', 'set', '--help']));
    expect(bareSetDefault).toEqual([
      'max_agents',
      'model',
      'node_review_rounds',
      'on_review_limit',
      'parallel',
      'when_shelved',
      'worktree_mode',
    ]);

    const setNode = helpKeyChoices(await runHelp(io, ['config', 'set', '--node=n1', '--help']));
    expect(setNode).toEqual(expect.arrayContaining(['host', 'model', 'node_review_rounds', 'on_review_limit']));
    expect(setNode).not.toContain('max_agents');
    expect(setNode).not.toContain('starter_preset');

    const setCycle = helpKeyChoices(await runHelp(io, ['config', 'set', '--cycle=c1', '--help']));
    expect(setCycle).toEqual(expect.arrayContaining(['host', 'model', 'parallel', 'when_shelved']));
    expect(setCycle).not.toContain('max_agents');
    expect(setCycle).not.toContain('starter_preset');

    const getWide = helpKeyChoices(await runHelp(io, ['config', 'get', '--help']));
    expect(getWide).toEqual(expect.arrayContaining(['starter_preset', 'max_agents', 'model', 'code']));
    expect(getWide).not.toContain('host');
  });

  it('documents every built-in knob and accurate layers in `config --help`', async () => {
    const { io } = makeWorkspace();
    const stdout = await runHelp(io, ['config', '--help']);
    for (const key of Object.keys(BUILTIN_KNOBS)) {
      expect(stdout).toContain(key);
    }
    expect(stdout).toContain('`model` takes all four (`node`, `cycle`, `project`, `global`');
    expect(stdout).toContain('`host` takes only the two narrow layers');
  });
});
