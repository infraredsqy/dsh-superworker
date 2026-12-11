import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';

/**
 * `RecordOpenOptions.pluginsDir`: the handle can be told which plugin folder to scan.
 *
 * The shipped set (`plugins/` in this package) answers through a handle that names that folder,
 * without a copy into the project. A handle that names nothing reads the folder it always read —
 * `<root>/plugins` (then `SUPERWORKER_PLUGINS_DIR`), which these temp projects do not have, so the
 * shipped set stays dead there exactly as before.
 *
 * Engine work happens in a temp project root; home is walled into `_home` inside it. The shipped
 * folder is only ever scanned and its implementation loaded in place.
 */

const SHIPPED = fileURLToPath(new URL('../plugins', import.meta.url));

let root: string;
let home: string;
let savedEnv: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-handle-plugins-'));
  home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  savedEnv = process.env.SUPERWORKER_PLUGINS_DIR;
  delete process.env.SUPERWORKER_PLUGINS_DIR;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  if (savedEnv === undefined) delete process.env.SUPERWORKER_PLUGINS_DIR;
  else process.env.SUPERWORKER_PLUGINS_DIR = savedEnv;
});

/** The handle over the temp project, naming the shipped folder (or not). */
function handle(named: boolean) {
  return open(root, {
    homeDir: home,
    ...(named ? { pluginsDir: SHIPPED } : {}),
  });
}

describe('the handle names the shipped plugin folder', () => {
  it('pluginCommands answers the shipped `issue` word; a handle naming nothing stays without it', async () => {
    const named = await handle(true).conductor.pluginCommands();
    expect(named.map((entry) => entry.name)).toContain('issue');

    const unnamed = await handle(false).conductor.pluginCommands();
    expect(unnamed.map((entry) => entry.name)).not.toContain('issue');
    expect(unnamed).toEqual([]);
  });

  it('the knobs the shipped set declares ride the same handle: on the list when named, off it when not', async () => {
    await handle(false).ledger.init();
    const named = await handle(true).config.keys();
    expect(named).toContain('issue_pool_weight_limit');
    expect(named).toContain('test_seconds_limit');

    const unnamed = await handle(false).config.keys();
    expect(unnamed).not.toContain('issue_pool_weight_limit');
    expect(unnamed).not.toContain('test_seconds_limit');
  });

  it('a person-level knob writes on both wide layers: the project layer overrides the machine one until it is unset', async () => {
    await handle(false).ledger.init();
    const superworker = handle(true);
    // `answer` takes both wide layers: the machine layer is the person's own default, the project layer
    // the per-project override. It stays a name the settings verbs take either way.
    expect(await superworker.config.keys()).toContain('answer');
    expect(await superworker.config.get('answer')).toEqual({ value: 'plain', source: 'project' });
    await superworker.config.unset('answer', { project: true });
    expect(await superworker.config.get('answer')).toEqual({ value: 'plain', source: 'builtin' });

    await superworker.config.set('answer', 'technical', { global: true });
    expect(await superworker.config.get('answer')).toEqual({ value: 'technical', source: 'global' });

    // The project layer states its own: it covers the machine layer, and dropping it lets the machine
    // layer show again.
    await superworker.config.set('answer', 'plain', { project: true });
    expect(await superworker.config.get('answer')).toEqual({ value: 'plain', source: 'project' });
    await superworker.config.unset('answer', { project: true });
    expect(await superworker.config.get('answer')).toEqual({ value: 'technical', source: 'global' });

    await superworker.config.unset('answer', { global: true });
    expect(await superworker.config.get('answer')).toEqual({ value: 'plain', source: 'builtin' });
  });

  it('when_shelved takes the line layer and the wide layers: the chain answers for a line that states none', async () => {
    await handle(false).ledger.init();
    const superworker = handle(true);
    expect(await superworker.config.keys()).toContain('when_shelved');
    expect(await superworker.config.keys({ cycle: 'c1' })).toContain('when_shelved');
    expect(await superworker.config.get('when_shelved')).toEqual({ value: 'stop', source: 'builtin' });

    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.config.set('when_shelved', 'continue', { global: true });
    expect(await superworker.config.get('when_shelved')).toEqual({ value: 'continue', source: 'global' });
    expect(await superworker.config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'continue', source: 'global' });

    await superworker.config.set('when_shelved', 'stop', { project: true });
    expect(await superworker.config.get('when_shelved')).toEqual({ value: 'stop', source: 'project' });
    expect(await superworker.config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'stop', source: 'project' });

    await superworker.config.set('when_shelved', 'continue', { cycle: 'c1' });
    expect(await superworker.config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'continue', source: 'cycle' });
  });

  it('the width knob takes the line layer and the wide layers: the chain answers for a line that states none', async () => {
    await handle(false).ledger.init();
    const superworker = handle(true);
    expect(await superworker.config.keys()).toContain('parallel');
    expect(await superworker.config.keys({ cycle: 'c1' })).toContain('parallel');
    // No layer speaks: the factory value answers, on the wide door and through a line alike.
    expect(await superworker.config.get('parallel')).toEqual({ value: 1, source: 'builtin' });

    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.config.set('parallel', 3, { project: true });
    expect(await superworker.config.get('parallel')).toEqual({ value: 3, source: 'project' });
    expect(await superworker.config.get('parallel', { cycle: 'c1' })).toEqual({ value: 3, source: 'project' });

    // The machine layer underneath: it shows where no project value stands, and the line slot covers both.
    await superworker.config.set('parallel', 2, { global: true });
    await superworker.config.unset('parallel', { project: true });
    expect(await superworker.config.get('parallel')).toEqual({ value: 2, source: 'global' });
    await superworker.config.set('parallel', 4, { cycle: 'c1' });
    expect(await superworker.config.get('parallel', { cycle: 'c1' })).toEqual({ value: 4, source: 'cycle' });
    await superworker.config.unset('parallel', { cycle: 'c1' });
    expect(await superworker.config.get('parallel', { cycle: 'c1' })).toEqual({ value: 2, source: 'global' });
  });
});

describe('the copy-the-plugins shape keeps working beside the option', () => {
  it('a project that carries its own `plugins/` folder reads it, as always', async () => {
    await handle(false).ledger.init();
    cpSync(join(SHIPPED, 'test-audit'), join(root, 'plugins', 'test-audit'), { recursive: true });
    const keys = await handle(false).config.keys();
    expect(keys).toContain('test_seconds_limit');
    expect(keys).not.toContain('issue_pool_weight_limit');
  });
});

describe('disabledPlugins filters plugins from scan, commands, and knobs', () => {
  it('omits disabled plugins from pluginCommands and config.keys while keeping the rest', async () => {
    await handle(false).ledger.init();
    const superworker = open(root, {
      homeDir: home,
      pluginsDir: SHIPPED,
      disabledPlugins: ['issue', 'review'],
    });
    const commands = await superworker.conductor.pluginCommands();
    expect(commands.map((entry) => entry.name)).not.toContain('issue');
    expect(commands.map((entry) => entry.name)).toContain('spark');

    const keys = await superworker.config.keys();
    expect(keys).not.toContain('issue_pool');
    expect(keys).not.toContain('review_auto');
    expect(keys).toContain('test_audit');
    expect(keys).toContain('file_split');
    expect(keys).toContain('answer');
  });
});
