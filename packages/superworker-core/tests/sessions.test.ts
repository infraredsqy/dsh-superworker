import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { sessionNotePath, recordPaths } from '../src/paths';
import { createSessionsNamespace, type SessionShow, type SessionsNamespace } from '../src/sessions';
import type { SessionNoteRecord } from '../src/types';

/**
 * The session notes face: list gives the whole book, show gives one node's page, and note writes
 * entries with the host that opened them. Valid non-empty host strings (e.g. `dsh`, `antigravity`,
 * `zcode`) are preserved on both write and read; missing, empty, or invalid hosts default to `dsh`
 * for backward compatibility with legacy records.
 */

let root: string;
let sessions: SessionsNamespace;

function notePath(node: string): string {
  return sessionNotePath(recordPaths(root), node);
}

/** Write one session note in the on-disk shape (the host side's job). */
function writeNote(node: string, body: unknown): void {
  mkdirSync(join(root, '.superworker', 'meta', 'sessions'), { recursive: true });
  writeFileSync(notePath(node), JSON.stringify(body, null, 2));
}

/** Write a graph in the on-disk shape: only the ids matter here, the node field values are irrelevant to this test. */
function writeGraph(ids: string[]): void {
  const nodes: Record<string, unknown> = {};
  for (const id of ids) nodes[id] = { title: id, dependencies: [] };
  mkdirSync(join(root, '.superworker'), { recursive: true });
  writeFileSync(join(root, '.superworker', 'ideas.json'), JSON.stringify({ nodes }, null, 2));
}

const NODE_A = '11111111-1111-4111-8111-111111111111';
const NODE_B = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-sessions-'));
  sessions = createSessionsNamespace(root);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  sessions = undefined!;
});

describe('show: one page for one node', () => {
  let node: string;

  beforeEach(async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    node = (await superworker.ledger.dag.add({ title: 'A' })).id;
  });

  /** One page as `show` hands it back: the node and its title in front of the note body. */
  const page = (nodeId: string, note: SessionNoteRecord, title = 'A'): SessionShow => ({
    node: nodeId,
    title,
    ...note,
  });

  it('with nothing written, both lists are empty and nothing throws', async () => {
    expect(await sessions.show(node)).toEqual(page(node, { v: 1, discussion: [], run: [] }));
  });

  it('both lists read back separately, preserving valid non-empty host, timestamp and source', async () => {
    writeNote(node, {
      v: 1,
      discussion: [{ session: 'dsh-1', host: 'dsh', at: '2026-01-01T00:00:00Z' }],
      run: [{ session: 'sess_z', host: 'zcode', at: null, source: 'ledger' }],
    });
    expect(await sessions.show(node)).toEqual(page(node, {
      v: 1,
      discussion: [{ session: 'dsh-1', host: 'dsh', at: '2026-01-01T00:00:00Z' }],
      run: [{ session: 'sess_z', host: 'zcode', at: null, source: 'ledger' }],
    }));
  });

  it('the written host is preserved as recorded, whatever the host name or id shape', async () => {
    writeNote(node, {
      v: 1,
      discussion: [{ session: 'sess_looks_like_zcode', host: 'dsh', at: null }],
      run: [{ session: 'plain-id', host: 'antigravity', at: null }],
    });
    expect(await sessions.show(node)).toEqual(page(node, {
      v: 1,
      discussion: [{ session: 'sess_looks_like_zcode', host: 'dsh', at: null }],
      run: [{ session: 'plain-id', host: 'antigravity', at: null }],
    }));
  });

  it('a note with an unknown version reads as never written', async () => {
    writeNote(node, { v: 2, discussion: [{ session: 'x', host: 'dsh', at: null }], run: [] });
    expect(await sessions.show(node)).toEqual(page(node, { v: 1, discussion: [], run: [] }));
  });

  it('an unreadable note reads as never written, without throwing', async () => {
    mkdirSync(join(root, '.superworker', 'meta', 'sessions'), { recursive: true });
    writeFileSync(notePath(node), '{ this is not JSON');
    expect(await sessions.show(node)).toEqual(page(node, { v: 1, discussion: [], run: [] }));
  });

  it('entries that make no sense are dropped; a missing, empty, or invalid host defaults to dsh; an unreadable timestamp becomes null', async () => {
    writeNote(node, {
      v: 1,
      discussion: [
        { host: 'dsh', at: '2026-01-01T00:00:00Z' },
        'not an object',
        { session: 'sess_abc', at: 5 },
        { session: 'sess_empty_host', host: '   ', at: null },
        { session: 'sess_bad_host', host: 123, at: null },
        { session: 'plain-id', at: '2026-01-01T00:00:00Z', source: 7 },
      ],
      run: 'not a list',
    });
    expect(await sessions.show(node)).toEqual(page(node, {
      v: 1,
      discussion: [
        { session: 'sess_abc', host: 'dsh', at: null },
        { session: 'sess_empty_host', host: 'dsh', at: null },
        { session: 'sess_bad_host', host: 'dsh', at: null },
        { session: 'plain-id', host: 'dsh', at: '2026-01-01T00:00:00Z' },
      ],
      run: [],
    }));
  });

  it('a valid non-empty host outside dsh is preserved on read', async () => {
    writeNote(node, {
      v: 1,
      discussion: [
        { session: 's1', host: 'dsh', at: null },
        { session: 's2', host: 'codex', at: null },
      ],
      run: [{ session: 's3', host: 'antigravity', at: null }],
    });
    expect(await sessions.show(node)).toEqual(page(node, {
      v: 1,
      discussion: [
        { session: 's1', host: 'dsh', at: null },
        { session: 's2', host: 'codex', at: null },
      ],
      run: [{ session: 's3', host: 'antigravity', at: null }],
    }));
  });

  it('ids accept the full form and a unique prefix; ambiguous and unrecognised ones are rejected', async () => {
    writeGraph(['aaaa1111-1111-4111-8111-111111111111', 'aaaa2222-2222-4222-8222-222222222222', NODE_B]);
    expect(await sessions.show(NODE_B.slice(0, 4)))
      .toEqual(page(NODE_B, { v: 1, discussion: [], run: [] }, NODE_B));
    await expect(sessions.show('aaaa')).rejects.toThrow('matches multiple nodes');
    await expect(sessions.show('cccc')).rejects.toThrow('not found');
  });
});

describe('list: the whole book of session notes', () => {
  it('no session notes gives an empty list', async () => {
    expect(await sessions.list()).toEqual([]);
  });

  it('sorted by node id, and a note with nothing readable never enters the list', async () => {
    writeNote(NODE_B, { v: 1, discussion: [], run: [{ session: 'r-b', host: 'dsh', at: null }] });
    writeNote(NODE_A, { v: 1, discussion: [{ session: 'd-a', host: 'dsh', at: null }], run: [] });
    writeNote('33333333-3333-4333-8333-333333333333', { v: 1, discussion: [], run: [] });
    mkdirSync(join(root, '.superworker', 'meta', 'sessions'), { recursive: true });
    writeFileSync(notePath('44444444-4444-4444-8444-444444444444'), '{');
    const rows = await sessions.list();
    expect(rows.map((row) => row.node)).toEqual([NODE_A, NODE_B]);
    expect(rows[0]!.note.discussion).toEqual([{ session: 'd-a', host: 'dsh', at: null }]);
    expect(rows[1]!.note.run).toEqual([{ session: 'r-b', host: 'dsh', at: null }]);
  });

  it('one file naming a non-dsh host word preserves it in list and show', async () => {
    writeNote(NODE_A, { v: 1, discussion: [{ session: 's', host: 'codex', at: null }], run: [] });
    writeNote(NODE_B, { v: 1, discussion: [{ session: 'd', host: 'dsh', at: null }], run: [] });
    const rows = await sessions.list();
    expect(rows.map((row) => row.node)).toEqual([NODE_A, NODE_B]);
    expect(rows[0]!.note.discussion).toEqual([{ session: 's', host: 'codex', at: null }]);
    writeGraph([NODE_A, NODE_B]);
    expect((await sessions.show(NODE_A)).discussion).toEqual([{ session: 's', host: 'codex', at: null }]);
  });
});

describe('note: the one writer on the session book', () => {
  it('appends one entry under the role it is told, and answers true when the file changed', async () => {
    expect(await sessions.note(NODE_A, 'run', 'session-run-1')).toBe(true);
    const note = JSON.parse(readFileSync(notePath(NODE_A), 'utf8'));
    expect(note.v).toBe(1);
    expect(note.discussion).toEqual([]);
    expect(note.run).toHaveLength(1);
    expect(note.run[0]).toMatchObject({ session: 'session-run-1', host: 'dsh' });
    expect(note.run[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  it('the same session noted twice lands once: the second call answers false and writes nothing', async () => {
    expect(await sessions.note(NODE_A, 'run', 'session-run-1')).toBe(true);
    const before = readFileSync(notePath(NODE_A), 'utf8');
    expect(await sessions.note(NODE_A, 'run', 'session-run-1')).toBe(false);
    expect(readFileSync(notePath(NODE_A), 'utf8')).toBe(before);
  });

  it('records an explicit host such as antigravity on disk and preserves it on read', async () => {
    writeGraph([NODE_A]);
    expect(await sessions.note(NODE_A, 'run', 'ag-session-1', 'antigravity')).toBe(true);
    const note = JSON.parse(readFileSync(notePath(NODE_A), 'utf8'));
    expect(note.run).toHaveLength(1);
    expect(note.run[0]).toMatchObject({ session: 'ag-session-1', host: 'antigravity' });
    expect((await sessions.show(NODE_A)).run[0]!.host).toBe('antigravity');
    expect((await sessions.list())[0]!.note.run[0]!.host).toBe('antigravity');
  });

  it('normalizes empty or whitespace-only host on write to dsh', async () => {
    expect(await sessions.note(NODE_A, 'run', 'session-empty', '')).toBe(true);
    expect(await sessions.note(NODE_A, 'run', 'session-blank', '   ')).toBe(true);
    const note = JSON.parse(readFileSync(notePath(NODE_A), 'utf8'));
    expect(note.run.map((entry: { host: string }) => entry.host)).toEqual(['dsh', 'dsh']);
  });

  it('uses open({ drivingHost }) as default host when sessions.note omits host', async () => {
    const agHandle = open(root, { drivingHost: 'antigravity' });
    expect(await agHandle.sessions.note(NODE_A, 'run', 'ag-default-1')).toBe(true);
    const note = JSON.parse(readFileSync(notePath(NODE_A), 'utf8'));
    expect(note.run[0]).toMatchObject({ session: 'ag-default-1', host: 'antigravity' });
  });

  it('preserves existing host entries on carry-forward rewrite and read', async () => {
    const talked = { session: 'sess_talk', host: 'zcode', at: '2026-01-01T00:00:00Z', source: 'ledger' };
    writeGraph([NODE_A]);
    writeNote(NODE_A, { v: 1, discussion: [talked], run: [] });
    expect((await sessions.show(NODE_A)).discussion).toEqual([talked]);

    expect(await sessions.note(NODE_A, 'run', 'session-run-1', 'antigravity')).toBe(true);
    const text = readFileSync(notePath(NODE_A), 'utf8');
    const note = JSON.parse(text);
    expect(note.discussion).toEqual([talked]);
    expect(text).toContain('"host": "zcode"');
    expect(note.run).toEqual([
      { session: 'session-run-1', host: 'antigravity', at: expect.any(String) },
    ]);
    const shown = await sessions.show(NODE_A);
    expect(shown.discussion[0]!.host).toBe('zcode');
    expect(shown.run[0]!.host).toBe('antigravity');
  });
});

describe('session notes travel with their node', () => {
  it('remove takes the session note away with it', async () => {
    const superworker = open(root);
    await superworker.ledger.init();
    const node = (await superworker.ledger.dag.add({ title: 'C' })).id;
    writeNote(node, { v: 1, discussion: [{ session: 's', host: 'dsh', at: null }], run: [] });
    expect(existsSync(notePath(node))).toBe(true);
    await superworker.ledger.dag.remove(node);
    expect(existsSync(notePath(node))).toBe(false);
    expect(await sessions.list()).toEqual([]);
  });
});
