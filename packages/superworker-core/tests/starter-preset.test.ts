import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { STARTER_PRESETS, effectiveGlobalStarterFields } from '../src/presets';
import { answer } from '../src/words/router';

/**
 * The starter presets and their landing: the two field tables a new workspace is born with, `init`
 * landing them explicitly into a fresh `config.json` (the machine's `starter_preset` setting, or the
 * named `--preset`), and the two invariants the decoupling rests on — a re-init never overwrites an
 * existing project config, and a later change of the global starter preset never reaches back into a
 * project that already landed.
 *
 * Engine work happens in a temp project root, and the machine layer is walled into a `_home` beside
 * it, so the real machine's `~/.superworker` keeps every byte.
 */

let root: string;
let home: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-preset-'));
  home = join(root, '_home');
  mkdirSync(home, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  home = undefined!;
});

/** The project config document as the JSON it is. */
function projectConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, '.superworker', 'config.json'), 'utf8')) as Record<string, unknown>;
}

/** Set the machine's `starter_preset` word by hand (the shape `config set starter_preset … --global` lands). */
function setGlobalPreset(name: string): void {
  mkdirSync(join(home, '.superworker'), { recursive: true });
  writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify({ starter_preset: name }), 'utf8');
}

describe('the two starter preset tables', () => {
  it('the `code` preset is the code-engineering starter, field for field', () => {
    expect(STARTER_PRESETS.code).toEqual({ code: 'on', node_review_rounds: 'unlimited' });
  });

  it('the `general` preset is the office starter: its representative field', () => {
    expect(STARTER_PRESETS.general).toMatchObject({ code: 'off' });
  });
});

describe('the effective starter fields are gated by the settings chain kinds', () => {
  /** A machine layer stating exactly these raw fields (the shape a hand edit or an older writer leaves). */
  function machineFields(fields: Record<string, unknown>): void {
    mkdirSync(join(home, '.superworker'), { recursive: true });
    writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify(fields), 'utf8');
  }

  it('legal values land as stated (`reuse` is a legal mode word)', async () => {
    machineFields({ code: 'off', node_review_rounds: 3, worktree_mode: 'reuse' });
    expect(await effectiveGlobalStarterFields(home)).toEqual({
      code: 'off',
      node_review_rounds: 3,
      worktree_mode: 'reuse',
    });
  });

  it('out-of-domain values answer as never stated, and an unknown mode word falls by the code branch', async () => {
    // A boolean is never a switch or a number; a negative rounds sits below the count's own floor;
    // both answer as "nothing stated here" and the preset's own fields stand.
    machineFields({ starter_preset: 'code', code: true, node_review_rounds: -2, worktree_mode: 'bogus' });
    expect(await effectiveGlobalStarterFields(home)).toEqual({ code: 'on', node_review_rounds: 'unlimited' });
    // With code off, a mode word outside the knob's vocabulary falls back to `off` instead of being omitted.
    machineFields({ code: 'off', worktree_mode: 'bogus' });
    expect(await effectiveGlobalStarterFields(home)).toEqual({
      code: 'off',
      node_review_rounds: 0,
      worktree_mode: 'off',
    });
  });

  it('wider chain spellings are taken: an integer string becomes the number, `unlimited` survives surrounding blanks', async () => {
    // The count gate reads the same spellings the settings chain reads (`parseConfigValue`), so a
    // hand-written `"5"` is the number and a padded `unlimited` is still the boundless word.
    machineFields({ node_review_rounds: '5' });
    expect((await effectiveGlobalStarterFields(home))['node_review_rounds']).toBe(5);
    machineFields({ node_review_rounds: '  unlimited  ' });
    expect((await effectiveGlobalStarterFields(home))['node_review_rounds']).toBe('unlimited');
  });
});

describe('init lands the starter preset into a fresh config.json', () => {
  it('without a named preset or a global setting, the factory default (`general`) lands', async () => {
    const report = await open(root).ledger.init({ homeDir: home });
    expect(report.preset).toEqual({ name: 'general', applied: 'written' });
    expect(projectConfig()).toEqual(STARTER_PRESETS.general);
  });

  it('the machine layer names the preset when the call names none', async () => {
    setGlobalPreset('code');
    const report = await open(root).ledger.init({ homeDir: home });
    expect(report.preset).toEqual({ name: 'code', applied: 'written' });
    expect(projectConfig()).toEqual(STARTER_PRESETS.code);
  });

  it('when the machine layer has custom starter fields, init snapshots those effective values', async () => {
    mkdirSync(join(home, '.superworker'), { recursive: true });
    writeFileSync(
      join(home, '.superworker', 'config.json'),
      JSON.stringify({ code: 'on', node_review_rounds: 2, answer: 'technical', review_auto: 'on' }),
      'utf8',
    );
    const report = await open(root).ledger.init({ homeDir: home });
    expect(report.preset).toEqual({ name: 'custom', applied: 'written' });
    expect(projectConfig()).toEqual({ code: 'on', node_review_rounds: 2 });
  });

  it('answer and review_auto in the machine layer do not affect starter preset matching', async () => {
    mkdirSync(join(home, '.superworker'), { recursive: true });
    writeFileSync(
      join(home, '.superworker', 'config.json'),
      JSON.stringify({ starter_preset: 'code', answer: 'plain', review_auto: 'off' }),
      'utf8',
    );
    const report = await open(root).ledger.init({ homeDir: home });
    expect(report.preset).toEqual({ name: 'code', applied: 'written' });
    expect(projectConfig()).toEqual(STARTER_PRESETS.code);
  });

  it('`sw init --preset general` lands the general fields and leaves the machine layer as it was', async () => {
    const said = await answer(['init', '--preset', 'general'], { root, homeDir: home });
    expect(said.code).toBe(0);
    expect(said.stdout).toContain('Starter preset: general');
    expect(projectConfig()).toEqual(STARTER_PRESETS.general);
    // The flag is this call's own choice: the machine's default for the *next* workspace is untouched.
    expect(existsSync(join(home, '.superworker', 'config.json'))).toBe(false);
  });

  it('`sw init --preset code` lands the code fields over a machine layer that names general', async () => {
    setGlobalPreset('general');
    const said = await answer(['init', '--preset', 'code'], { root, homeDir: home });
    expect(said.code).toBe(0);
    expect(projectConfig()).toEqual(STARTER_PRESETS.code);
  });

  it('a preset name the engine does not know is a usage refusal, and not one byte lands', async () => {
    const said = await answer(['init', '--preset', 'minimal'], { root, homeDir: home });
    expect(said.code).toBe(2);
    expect(said.stderr).toContain('--preset');
    expect(existsSync(join(root, '.superworker'))).toBe(false);
  });

  it('the words say when the preset landed and when it stayed out of the way', async () => {
    const first = await answer(['init'], { root, homeDir: home });
    expect(first.stdout).toContain('Starter preset: general (landed into config.json');
    const second = await answer(['init'], { root, homeDir: home });
    expect(second.stdout).toContain('Starter preset: not landed (config.json was already there');
  });
});

describe('the decoupling: an existing project config is never reached back into', () => {
  it('re-init keeps what the project states, whatever preset is in force now', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'code' });
    // The person states their own values afterwards; `config set` is the only writer from here on.
    writeFileSync(
      join(root, '.superworker', 'config.json'),
      JSON.stringify({ code: 'off', node_review_rounds: 3, note: 'mine' }),
      'utf8',
    );
    const second = await open(root).ledger.init({ homeDir: home, preset: 'general' });
    expect(second.preset).toEqual({ name: 'general', applied: 'kept' });
    expect(second.written).toEqual([]);
    expect(projectConfig()).toEqual({ code: 'off', node_review_rounds: 3, note: 'mine' });
  });

  it('switching the global starter preset later never rewrites an already landed project', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'code' });
    const before = readFileSync(join(root, '.superworker', 'config.json'), 'utf8');
    setGlobalPreset('general');
    const again = await open(root).ledger.init({ homeDir: home });
    expect(again.preset).toEqual({ name: 'general', applied: 'kept' });
    expect(readFileSync(join(root, '.superworker', 'config.json'), 'utf8')).toBe(before);
    // The same holds through the words: `sw init` after the switch changes nothing on disk.
    const said = await answer(['init'], { root, homeDir: home });
    expect(said.code).toBe(0);
    expect(readFileSync(join(root, '.superworker', 'config.json'), 'utf8')).toBe(before);
  });

  it('force is the repeat of the fresh act: the preset fields land again, and only then', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'code' });
    writeFileSync(join(root, '.superworker', 'config.json'), '{"code": "off"}', 'utf8');
    const forced = await open(root).ledger.init({ homeDir: home, preset: 'general', force: true });
    expect(forced.preset).toEqual({ name: 'general', applied: 'written' });
    expect(projectConfig()).toEqual(STARTER_PRESETS.general);
  });
});
