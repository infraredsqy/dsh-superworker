import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { answer } from '../src/words/router';

/**
 * The two starter-preset migration cells of doctor: a line record still carrying the retired `kind`
 * key, and a project config with no explicit `code` setting. Each cell is green (an old record reads
 * fine; the chain answers from the factory cells until the project states its own), each appears only
 * when the state it names is here, and each detail is the one fixed hint sentence — spelled out here
 * verbatim, so a rewording is a red test and not a silent drift.
 */

let root: string;
let home: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-doctor-preset-'));
  home = join(root, '_home');
  mkdirSync(home, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  home = undefined!;
});

/** The fixed hint sentences, verbatim — the report must answer in exactly these words. */
const LEGACY_KIND_HINT =
  'Legacy cycle field "kind" detected; cycle.kind has been retired — manage code-engineering plugins via the "code" knob.';
const MISSING_CODE_HINT =
  'Project config has no explicit "code" setting; set "code" (on/off) or apply a starter preset to decouple from global defaults.';

/** The cells doctor names, in order. */
async function checkNames(): Promise<string[]> {
  return (await open(root, { homeDir: home }).conductor.doctor()).checks.map((check) => check.name);
}

describe('the config-code cell: only an init-ed project whose config lacks an explicit code setting gets one', () => {
  it('a fresh init lands the preset, and no cell appears', async () => {
    await open(root).ledger.init({ homeDir: home });
    const names = await checkNames();
    expect(names).not.toContain('config-code');
    expect(names).not.toContain('cycle-kind');
  });

  it('an empty project config — the shape an older generation left — earns the fixed hint', async () => {
    await open(root).ledger.init({ homeDir: home });
    writeFileSync(join(root, '.superworker', 'config.json'), '{}', 'utf8');
    const report = await open(root, { homeDir: home }).conductor.doctor();
    const check = report.checks.find((entry) => entry.name === 'config-code')!;
    expect(check.ok).toBe(true);
    expect(check.detail).toBe(MISSING_CODE_HINT);
    // A hint is not a red: the workspace works.
    expect(report.ok).toBe(true);
    // The cell sits with the record face, before the migration cells.
    expect(report.checks.map((entry) => entry.name)).toEqual([
      'plugins', 'knobs', 'commands', 'records', 'graph', 'cycles', 'config-code', 'merge-driver',
    ]);
  });

  it('a project config that cannot be parsed earns no hint: a guess over unreadable bytes is not a migration fact', async () => {
    await open(root).ledger.init({ homeDir: home });
    writeFileSync(join(root, '.superworker', 'config.json'), 'not json', 'utf8');
    const report = await open(root, { homeDir: home }).conductor.doctor();
    expect(report.checks.find((entry) => entry.name === 'config-code')).toBeUndefined();
    // The check-up still comes back, and no cell reds over the hint that was not given: the settings
    // verbs are what name an unparsable config, not the preset cells.
    expect(report.ok).toBe(true);
  });

  it('a config file that parses but states no object earns no hint either', async () => {
    await open(root).ledger.init({ homeDir: home });
    writeFileSync(join(root, '.superworker', 'config.json'), '[1,2]', 'utf8');
    const report = await open(root, { homeDir: home }).conductor.doctor();
    expect(report.checks.find((entry) => entry.name === 'config-code')).toBeUndefined();
  });

  it('a project that never ran init gets no cell: the records cell is the one that says to init', async () => {
    const names = await checkNames();
    expect(names).not.toContain('config-code');
    expect(names).toContain('records');
  });
});

describe('the cycle-kind cell: only a line record still carrying the retired key gets one', () => {
  it('a kind key on a line record earns the fixed hint, green, and the record still reads', async () => {
    await open(root).ledger.init({ homeDir: home });
    const state = join(root, '.superworker', 'state.json');
    writeFileSync(state, JSON.stringify({
      cycles: [{
        id: 'old-line',
        title: 'a line from before the retirement',
        kind: 'code',
        holding: [],
        path: [],
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:00Z',
      }],
    }, null, 2), 'utf8');
    const report = await open(root, { homeDir: home }).conductor.doctor();
    const check = report.checks.find((entry) => entry.name === 'cycle-kind')!;
    expect(check.ok).toBe(true);
    expect(check.detail).toBe(LEGACY_KIND_HINT);
    expect(report.ok).toBe(true);
    // The retired key does not red the cycles cell: the reading skips it as an unknown key.
    expect(report.checks.find((entry) => entry.name === 'cycles')!.ok).toBe(true);
  });

  it('a line record without the retired key earns no cell', async () => {
    await open(root).ledger.init({ homeDir: home, preset: 'general' });
    // A preset-landed workspace carries no line at all; an empty cycles table is the ordinary state.
    const names = await checkNames();
    expect(names).not.toContain('cycle-kind');
    expect(names).not.toContain('config-code');
  });

  it('both states together: the two hints sit in order, between the record cells and the migration cells', async () => {
    await open(root).ledger.init({ homeDir: home });
    writeFileSync(join(root, '.superworker', 'config.json'), '{}', 'utf8');
    writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({
      cycles: [{
        id: 'old-line',
        title: 'a line from before the retirement',
        kind: 'general',
        holding: [],
        path: [],
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:00Z',
      }],
    }, null, 2), 'utf8');
    const report = await open(root, { homeDir: home }).conductor.doctor();
    expect(report.checks.map((entry) => entry.name)).toEqual([
      'plugins', 'knobs', 'commands', 'records', 'graph', 'cycles', 'cycle-kind', 'config-code', 'merge-driver',
    ]);
    expect(report.checks.find((entry) => entry.name === 'cycle-kind')!.detail).toBe(LEGACY_KIND_HINT);
    expect(report.checks.find((entry) => entry.name === 'config-code')!.detail).toBe(MISSING_CODE_HINT);
    expect(report.ok).toBe(true);
  });

  it('the hints come through the words as ordinary cells', async () => {
    await open(root).ledger.init({ homeDir: home });
    writeFileSync(join(root, '.superworker', 'config.json'), '{}', 'utf8');
    const said = await answer(['doctor'], { root, homeDir: home });
    expect(said.code).toBe(0);
    expect(said.stdout).toContain(`✓ config-code: ${MISSING_CODE_HINT}`);
    expect(said.stdout).not.toContain('cycle-kind');
    expect(readFileSync(join(root, '.superworker', 'config.json'), 'utf8')).toBe('{}');
  });
});
