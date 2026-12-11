import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { STARTER_PRESETS, globalStarterPreset, starterPresetStanding } from '../src/presets';
import { createConfigNamespace } from '../src/config';

/**
 * The read-only standing of one project against the starter presets: the structured facts a host
 * reads — whether the project's explicit preset fields differ from the current global starter
 * preset, whether the project config lacks an explicit `code` setting, and whether the config file
 * is there but unreadable — plus the names behind them. Every case writes a config by hand (the
 * shapes a person, an init, or an older generation leaves on disk) and only reads back.
 */

let root: string;
let home: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-preset-standing-'));
  home = join(root, '_home');
  mkdirSync(home, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  home = undefined!;
});

function writeProjectConfig(text: string): void {
  mkdirSync(join(root, '.superworker'), { recursive: true });
  writeFileSync(join(root, '.superworker', 'config.json'), text, 'utf8');
}

function writeHomeConfig(values: Record<string, unknown>): void {
  mkdirSync(join(home, '.superworker'), { recursive: true });
  writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify(values), 'utf8');
}

describe('starterPresetStanding: the facts, read only', () => {
  it('a project stating the global preset exactly: no drift, no missing code, and the preset named', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'general' });
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing).toEqual({
      globalPreset: 'general',
      globalFields: STARTER_PRESETS.general,
      projectPreset: 'general',
      differsFromGlobal: false,
      missingCode: false,
      configUnreadable: false,
    });
  });

  it('a project stating the other preset: drift is read, and the project still states its own preset whole', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'code' });
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.globalPreset).toBe('general');
    expect(standing.projectPreset).toBe('code');
    expect(standing.differsFromGlobal).toBe(true);
    expect(standing.missingCode).toBe(false);
  });

  it('the drift follows the global preset in force: a machine switched to code matches a code project', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'code' });
    writeHomeConfig({ starter_preset: 'code' });
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.globalPreset).toBe('code');
    expect(standing.differsFromGlobal).toBe(false);
    expect(standing.projectPreset).toBe('code');
  });

  it('an empty project config — the shape an older generation init left — differs and lacks the explicit code setting', async () => {
    writeProjectConfig('{}');
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.differsFromGlobal).toBe(true);
    expect(standing.missingCode).toBe(true);
    expect(standing.projectPreset).toBeNull();
  });

  it('a project config that is not there states nothing, exactly like an empty one', async () => {
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.differsFromGlobal).toBe(true);
    expect(standing.missingCode).toBe(true);
    expect(standing.projectPreset).toBeNull();
    // Absent is the legacy shape a migration hint may name: the file is not there, not unreadable.
    expect(standing.configUnreadable).toBe(false);
  });

  it('a code value stated without the other preset fields: the explicit code counts, the rest still drifts', async () => {
    writeProjectConfig('{"code": "on"}');
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.missingCode).toBe(false);
    expect(standing.differsFromGlobal).toBe(true);
    expect(standing.projectPreset).toBeNull();
  });

  it('a code value the switch kind does not take is no explicit code setting', async () => {
    writeProjectConfig('{"code": "yes"}');
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.missingCode).toBe(true);
  });

  it('a project config that cannot be parsed states nothing, and the reading says the file is there but unreadable', async () => {
    writeProjectConfig('not json at all');
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.missingCode).toBe(true);
    expect(standing.differsFromGlobal).toBe(true);
    expect(standing.projectPreset).toBeNull();
    // The third fact: present, but no document could be taken from it — the state a hint over it
    // would misreport, and the reader that acts on a hint asks this one first.
    expect(standing.configUnreadable).toBe(true);
  });

  it('a config file that parses but states no object reads the same way: there, and unreadable', async () => {
    writeProjectConfig('{"also": "an object"}');
    expect((await starterPresetStanding(root, { homeDir: home })).configUnreadable).toBe(false);
    writeProjectConfig('[1,2]');
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.configUnreadable).toBe(true);
    expect(standing.missingCode).toBe(true);
  });

  it('a machine layer that is absent or unparsable answers the factory default', async () => {
    expect(await globalStarterPreset(join(home, 'nowhere'))).toBe('general');
    writeHomeConfig({ starter_preset: 'code' });
    expect(await globalStarterPreset(home)).toBe('code');
    writeFileSync(join(home, '.superworker', 'config.json'), '::{ broken', 'utf8');
    expect(await globalStarterPreset(home)).toBe('general');
  });

  it('the code table with worktree_mode pinned off reads custom on both sides: one matcher answers the project side and the global side alike', async () => {
    // The global side really holds this shape (code on, worktree_mode pinned), and a project can
    // state the same table. The matcher's own guard — a table carrying worktree_mode is not the
    // code preset — has to be the one rule, or the same fields read `code` on one side and custom
    // on the other and the standing contradicts itself.
    writeHomeConfig({ starter_preset: 'code', worktree_mode: 'off' });
    writeProjectConfig(JSON.stringify({ ...STARTER_PRESETS.code, worktree_mode: 'off' }));
    const standing = await starterPresetStanding(root, { homeDir: home });
    expect(standing.globalFields).toEqual({ ...STARTER_PRESETS.code, worktree_mode: 'off' });
    expect(standing.globalPreset).toBeNull();
    expect(standing.projectPreset).toBe(standing.globalPreset);
  });

  it('the machine knob is the one fact in one place: what the settings chain writes, the standing reads', async () => {
    const config = createConfigNamespace(root, { homeDir: home });
    await config.set('starter_preset', 'code', { global: true });
    expect(await globalStarterPreset(home)).toBe('code');
    expect(await config.get('starter_preset', { global: true })).toEqual({ value: 'code', source: 'global' });
    // The two presets the knob names are the tables the landing lands.
    expect(STARTER_PRESETS.general).toEqual({ code: 'off', node_review_rounds: 0, review_auto: 'off', answer: 'plain', worktree_mode: 'off' });
    expect(readFileSync(join(home, '.superworker', 'config.json'), 'utf8')).toContain('"starter_preset": "code"');
  });
});
