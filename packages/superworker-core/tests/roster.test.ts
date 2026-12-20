import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answer,
  open,
  readRoster,
  removeRosterEntry,
  ROSTER_MAX_ENTRIES,
  ROSTER_MAX_WIDTH,
  rosterDisplayWidth,
  setRosterEntry,
  setRosterPolicy,
} from '../src';
import type { WordsIO } from '../src/words/types';

function makeIo(root: string, homeDir: string): WordsIO {
  return { root, homeDir };
}

let root: string;
let home: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sw-roster-root-'));
  home = mkdtempSync(join(tmpdir(), 'sw-roster-home-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

describe('rosterDisplayWidth', () => {
  it('counts CJK/fullwidth as 2, ASCII as 1, and combining marks as 0', () => {
    expect(rosterDisplayWidth('abc')).toBe(3);
    expect(rosterDisplayWidth('你好')).toBe(4);
    expect(rosterDisplayWidth('A中，b')).toBe(6);
    expect(rosterDisplayWidth('e\u0301')).toBe(1);
    expect(rosterDisplayWidth('😀')).toBe(2);
  });
});

describe('roster storage and anti-bloat validation', () => {
  it('defaults to empty with no built-in entries or policy', async () => {
    const empty = await readRoster(home);
    expect(empty).toEqual({ policy: '', entries: [] });
  });

  it('replaces whole entries per (host, model) without duplicating', async () => {
    await setRosterEntry({ host: 'host-a', model: 'model-x', note: 'first note' }, home);
    await setRosterEntry({ host: 'host-a', model: 'model-y', note: 'second note' }, home);
    const updated = await setRosterEntry({ host: 'host-a', model: 'model-x', note: 'replaced note' }, home);
    expect(updated.entries).toEqual([
      { host: 'host-a', model: 'model-x', note: 'replaced note' },
      { host: 'host-a', model: 'model-y', note: 'second note' },
    ]);
    const removed = await removeRosterEntry({ host: 'host-a', model: 'model-x' }, home);
    expect(removed.entries).toEqual([
      { host: 'host-a', model: 'model-y', note: 'second note' },
    ]);
  });

  it('refuses newlines, empty notes, and text exceeding display width limit', async () => {
    await expect(setRosterEntry({ host: 'host-a', model: 'm', note: 'line1\nline2' }, home)).rejects.toThrow(/single line/i);
    await expect(setRosterEntry({ host: 'host-a', model: 'm', note: '   ' }, home)).rejects.toThrow(/empty/i);
    await expect(setRosterEntry({ host: 'host-a', model: 'm', note: 'a'.repeat(ROSTER_MAX_WIDTH + 1) }, home)).rejects.toThrow(/display width/i);
    await expect(setRosterEntry({ host: 'host-a', model: 'm', note: '中'.repeat(ROSTER_MAX_WIDTH / 2 + 1) }, home)).rejects.toThrow(/display width/i);
    await expect(setRosterPolicy('中'.repeat(ROSTER_MAX_WIDTH / 2 + 1), home)).rejects.toThrow(/display width/i);

    // Exact boundary succeeds for both ASCII and CJK
    await setRosterEntry({ host: 'host-a', model: 'm-en', note: 'a'.repeat(ROSTER_MAX_WIDTH) }, home);
    await setRosterEntry({ host: 'host-a', model: 'm-zh', note: '中'.repeat(ROSTER_MAX_WIDTH / 2) }, home);
    await setRosterPolicy('策'.repeat(ROSTER_MAX_WIDTH / 2), home);
    const saved = await readRoster(home);
    expect(saved.entries).toHaveLength(2);
    expect(rosterDisplayWidth(saved.policy)).toBe(ROSTER_MAX_WIDTH);
  });

  it('refuses adding more than ROSTER_MAX_ENTRIES while still allowing in-place replacement', async () => {
    for (let i = 0; i < ROSTER_MAX_ENTRIES; i += 1) {
      await setRosterEntry({ host: 'host-a', model: `m-${i}`, note: `note ${i}` }, home);
    }
    await expect(setRosterEntry({ host: 'host-a', model: 'm-overflow', note: 'too many' }, home)).rejects.toThrow(/limit reached/i);
    const replaced = await setRosterEntry({ host: 'host-a', model: 'm-0', note: 'updated 0' }, home);
    expect(replaced.entries).toHaveLength(ROSTER_MAX_ENTRIES);
    expect(replaced.entries[0]!.note).toBe('updated 0');
  });

  it('rejects NUL bytes in host/model and Unicode line separators', async () => {
    await expect(setRosterEntry({ host: 'host\0a', model: 'm', note: 'ok' }, home)).rejects.toThrow(/NUL/i);
    await expect(setRosterEntry({ host: 'host-a', model: 'm\x001', note: 'ok' }, home)).rejects.toThrow(/NUL/i);
    await expect(setRosterEntry({ host: 'host-a', model: 'm', note: 'a\u2028b' }, home)).rejects.toThrow(/single line/i);
    await expect(setRosterPolicy('a\u2029b', home)).rejects.toThrow(/single line/i);
  });

  it('returns an empty roster on corrupt JSON or invalid UTF-8 bytes during reads', async () => {
    const dir = join(home, '.superworker');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'roster.json'), '{not-json', 'utf8');
    expect(await readRoster(home)).toEqual({ policy: '', entries: [] });
    writeFileSync(join(dir, 'roster.json'), Buffer.from([0xff, 0xfe, 0xfd]));
    expect(await readRoster(home)).toEqual({ policy: '', entries: [] });
  });
});

describe('roster words and config describe integration', () => {
  it('works without an initialized project directory', async () => {
    const io = makeIo(root, home);
    const empty = await answer(['roster', 'list'], io);
    expect(empty.code).toBe(0);
    expect(empty.stdout).toMatch(/empty/i);

    const setRes = await answer(['roster', 'set', '--host', 'host-a', '--model', 'model-1', '--note', 'fast daily option'], io);
    expect(setRes.code).toBe(0);

    const polRes = await answer(['roster', 'policy', '--text', 'prefer low-cost option first'], io);
    expect(polRes.code).toBe(0);

    const jsonRes = await answer(['roster', 'list', '--json'], io);
    expect(jsonRes.code).toBe(0);
    expect(JSON.parse(jsonRes.stdout)).toMatchObject({
      maxEntries: ROSTER_MAX_ENTRIES,
      maxWidth: ROSTER_MAX_WIDTH,
      policy: 'prefer low-cost option first',
      entries: [{ host: 'host-a', model: 'model-1', note: 'fast daily option' }],
    });

    const clearRes = await answer(['roster', 'policy', '--clear'], io);
    expect(clearRes.code).toBe(0);
    expect((await readRoster(home)).policy).toBe('');

    const rmRes = await answer(['roster', 'rm', '--host', 'host-a', '--model', 'model-1'], io);
    expect(rmRes.code).toBe(0);
    expect((await readRoster(home)).entries).toEqual([]);
  });

  it('refuses oversized notes via roster set with exit code 2', async () => {
    const res = await answer(['roster', 'set', '--host', 'host-a', '--model', 'm', '--note', '字'.repeat(101)], makeIo(root, home));
    expect(res.code).toBe(2);
    expect(res.stderr).toMatch(/display width/i);
  });

  it('includes roster block in config describe only when non-empty and omitted for named single-key queries', async () => {
    const sw = open(root, { homeDir: home });
    await sw.ledger.init();
    const io = makeIo(root, home);

    const before = await answer(['config', 'describe'], io);
    expect(before.code).toBe(0);
    expect(before.stdout).not.toContain('roster:');

    await setRosterPolicy('prefer option a', home);
    await setRosterEntry({ host: 'host-a', model: 'model-1', note: 'general tasks' }, home);

    const after = await answer(['config', 'describe'], io);
    expect(after.code).toBe(0);
    expect(after.stdout).toContain('roster:');
    expect(after.stdout).toContain('policy: prefer option a');
    expect(after.stdout).toContain('host-a / model-1 — general tasks');

    const single = await answer(['config', 'describe', 'max_agents'], io);
    expect(single.code).toBe(0);
    expect(single.stdout).not.toContain('roster:');
  });
});
