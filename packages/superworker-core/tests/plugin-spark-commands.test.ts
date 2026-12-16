import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The surface under test is this plugin folder's own implementation (the very files the host
// loads by path).
import { main as spark } from '../plugins/spark/tools/commands.mjs';
import { entryTableKey } from '../src/ledgermerge/generic';
import { pluginBase, type PluginBase } from '../src/plugins/base';

/**
 * Pins the spark command surface's invariants — the closed states, the association a promotion
 * records, the reading order, the decidable refusals, the merge record shape — not formatting
 * details. Engine operations always land in a temp dir, and the context carries the record base the
 * way the host hands it in, so the plugin's layer runs exactly as the runtime runs it.
 */

interface Ctx {
  root: string;
  base: PluginBase;
}

let root: string;
let ctx: Ctx;

const POOL = () => join(root, '.superworker', 'sparks.json');

function poolData(): { version?: unknown; sparks: Record<string, Record<string, unknown>> } {
  return JSON.parse(readFileSync(POOL(), 'utf8'));
}

function seed(entries: Record<string, Record<string, unknown>>): void {
  mkdirSync(join(root, '.superworker'), { recursive: true });
  writeFileSync(POOL(), JSON.stringify({ version: 1, sparks: entries }, null, 2), 'utf8');
}

/** One hand-laid record: only the cells the verbs really read. */
function row(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'x',
    title: 'x',
    note: '',
    status: 'open',
    promoted_to: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

async function out(argv: string[]): Promise<string> {
  return String(await (spark as (argv: string[], ctx: Ctx) => Promise<unknown>)(argv, ctx));
}

async function err(argv: string[]): Promise<Error & { code?: number }> {
  try {
    await out(argv);
  } catch (error) {
    return error as Error & { code?: number };
  }
  throw new Error(`expected ${argv.join(' ')} to throw`);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-spark-cmd-'));
  ctx = { root, base: pluginBase() };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('add: one parked idea, no graph work', () => {
  it('mints a uuid, parks it open with no association, and stamps it with the seconds shape', async () => {
    const text = await out(['add', 'a long-term idea']);
    const data = poolData();
    const ids = Object.keys(data.sparks);
    expect(ids).toHaveLength(1);
    const id = ids[0]!;
    expect(text).toContain(`Spark created: ${id}`);
    const stored = data.sparks[id]!;
    expect(stored.id).toBe(id);
    expect(stored.title).toBe('a long-term idea');
    expect(stored.status).toBe('open');
    expect(stored.promoted_to).toBeNull();
    expect(stored.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    // Parking one is not graph work: no node table is written beside it.
    expect(() => readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')).toThrow();
  });

  it('keeps a note when one is given, and an empty title is a refused line', async () => {
    await out(['add', 'with a note', '--note', 'why it was parked']);
    expect(Object.values(poolData().sparks)[0]!.note).toBe('why it was parked');
    const refused = await err(['add', '   ']);
    expect(refused.code).toBe(2);
    expect(refused.message).toContain('a spark needs a title');
  });

  it('--json answers the record itself, so a caller follows up with the id without parsing prose', async () => {
    const said = JSON.parse(await out(['add', 'one idea', '--json'])) as Record<string, unknown>;
    expect(said.status).toBe('open');
    expect(said.title).toBe('one idea');
    expect(Object.keys(poolData().sparks)).toEqual([String(said.id)]);
  });
});

describe('list: the pool in reading order', () => {
  it('open first (newest first), then promoted, then done, then dropped; --all puts the whole pool back; --status narrows to one state', async () => {
    seed({
      old: row({ id: 'old', title: 'older', created_at: '2026-01-01T00:00:00Z' }),
      newer: row({ id: 'newer', title: 'newer', created_at: '2026-02-01T00:00:00Z' }),
      became: row({ id: 'became', title: 'became a node', status: 'promoted', promoted_to: 'node-7', created_at: '2026-03-01T00:00:00Z' }),
      finished: row({ id: 'finished', title: 'finished outside', status: 'done', created_at: '2026-03-15T00:00:00Z' }),
      setaside: row({ id: 'setaside', title: 'set aside', status: 'dropped', created_at: '2026-04-01T00:00:00Z' }),
    });
    const rows = JSON.parse(await out(['list', '--all', '--json'])) as { id: string }[];
    expect(rows.map((one) => one.id)).toEqual(['newer', 'old', 'became', 'finished', 'setaside']);
    const promotedOnly = JSON.parse(await out(['list', '--status', 'promoted', '--json'])) as { id: string }[];
    expect(promotedOnly.map((one) => one.id)).toEqual(['became']);
    // The default view is the open sparks: the closed ones are one parenthesized line, not rows.
    const text = await out(['list']);
    expect(text).toContain('newer  open  newer');
    expect(text).not.toContain('became a node');
    expect(text).toContain('(hidden 3 closed spark(s): 1 promoted, 1 done, 1 dropped; pass --all or --status promoted / done / dropped to see them)');
    const whole = await out(['list', '--all']);
    expect(whole).toContain('became  promoted  became a node  -> node-7');
    expect(whole).toContain('finished  done  finished outside');
    expect(whole).toContain('setaside  dropped  set aside');
    expect(whole).not.toContain('hidden');
    // A value outside the words is a refused line, not a filtered pool.
    const refused = await err(['list', '--status', 'maybe']);
    expect(refused.code).toBe(2);
    expect(refused.message).toContain('valid: done, dropped, open, promoted');
  });

  it('an absent pool is an empty pool, in both spellings', async () => {
    expect(JSON.parse(await out(['list', '--json']))).toEqual([]);
    expect((await out(['list'])).trim()).toBe('No sparks.');
  });

  it('a word outside the vocabulary is read as open — nobody has closed it', async () => {
    seed({ odd: row({ id: 'odd', title: 'odd one', status: 'parked-elsewhere' }) });
    const rows = JSON.parse(await out(['list', '--json'])) as { status: string }[];
    expect(rows[0]!.status).toBe('parked-elsewhere');
    expect((await out(['list'])).trim()).toContain('odd  open  odd one');
  });
});

describe('promote: what it became is the caller\'s word, stored verbatim', () => {
  it('records a node id or a cycle name and changes nothing else', async () => {
    seed({
      n: row({ id: 'n', title: 'into a node', note: 'a note', created_at: '2026-01-01T00:00:00Z' }),
      c: row({ id: 'c', title: 'into a cycle' }),
    });
    await out(['promote', 'n', '--node', '6f0a1c2e-1234']);
    await out(['promote', 'c', '--cycle', 'the-next-cycle']);
    const data = poolData().sparks;
    expect(data.n!.status).toBe('promoted');
    expect(data.n!.promoted_to).toBe('6f0a1c2e-1234');
    expect(data.n!.title).toBe('into a node');
    expect(data.n!.note).toBe('a note');
    expect(data.n!.created_at).toBe('2026-01-01T00:00:00Z');
    expect(data.c!.promoted_to).toBe('the-next-cycle');
    // The record shape a follow-up read relies on: one entry under the id it repeats.
    expect(data.n!.id).toBe('n');
  });

  it('refuses a line with no target, or with both, before anything is written', async () => {
    seed({ one: row({ id: 'one' }) });
    const neither = await err(['promote', 'one']);
    expect(neither.code).toBe(2);
    expect(neither.message).toContain('--node <node-id> or --cycle <cycle-name>');
    const both = await err(['promote', 'one', '--node', 'n1', '--cycle', 'c1']);
    expect(both.code).toBe(2);
    expect(both.message).toContain('give one of the two');
    expect(poolData().sparks.one!.status).toBe('open');
    expect(poolData().sparks.one!.promoted_to).toBeNull();
  });

  it('an unknown id, a second promotion and a dropped spark are decidable refusals', async () => {
    seed({
      live: row({ id: 'live' }),
      done: row({ id: 'done', status: 'promoted', promoted_to: 'node-1' }),
      gone: row({ id: 'gone', status: 'dropped' }),
      finished: row({ id: 'finished', status: 'done' }),
    });
    const unknown = await err(['promote', 'nope', '--node', 'n1']);
    expect(unknown.message).toBe('spark "nope" not found');
    expect(unknown.code).toBeUndefined();
    const again = await err(['promote', 'done', '--node', 'n2']);
    expect(again.message).toContain('is already promoted (to "node-1")');
    const dropped = await err(['promote', 'gone', '--node', 'n2']);
    expect(dropped.message).toContain('is dropped: a dropped spark is not promoted');
    const finished = await err(['promote', 'finished', '--node', 'n2']);
    expect(finished.message).toContain('is done: a done spark is not promoted');
    expect(poolData().sparks.live!.status).toBe('open');
  });
});

describe('done: finished outside the pipeline, association cleared', () => {
  it('marks it done, clears its association, and refuses a second done or a closed pool', async () => {
    seed({
      live: row({ id: 'live', promoted_to: 'stale-node' }),
      done: row({ id: 'done', status: 'done' }),
      promoted: row({ id: 'promoted', status: 'promoted', promoted_to: 'node-1' }),
      dropped: row({ id: 'dropped', status: 'dropped' }),
    });
    expect((await out(['done', 'live'])).trim()).toBe('Spark done: live');
    expect(poolData().sparks.live!.status).toBe('done');
    expect(poolData().sparks.live!.promoted_to).toBeNull();
    expect((await err(['done', 'live'])).message).toContain('is already done');
    expect((await err(['done', 'promoted'])).message).toContain('is already promoted (to "node-1")');
    expect((await err(['done', 'dropped'])).message).toContain('is dropped: a dropped spark is not done');
    expect((await err(['done', 'nope'])).message).toBe('spark "nope" not found');
    expect((await err(['drop', 'done'])).message).toContain('is done: a done spark is not dropped');
  });
});

describe('drop: set aside, association cleared', () => {
  it('marks it dropped and writes no association; a second drop and an unknown id are refusals', async () => {
    seed({ live: row({ id: 'live' }), done: row({ id: 'done', status: 'promoted', promoted_to: 'node-1' }) });
    expect((await out(['drop', 'live'])).trim()).toBe('Spark dropped: live');
    expect(poolData().sparks.live!.status).toBe('dropped');
    expect(poolData().sparks.live!.promoted_to).toBeNull();
    expect((await err(['drop', 'live'])).message).toContain('is already dropped');
    expect((await err(['drop', 'nope'])).message).toBe('spark "nope" not found');
    expect((await err(['drop', 'done'])).message).toContain('is already promoted (to "node-1")');
  });
});

describe('the record the merge driver reads', () => {
  it('one top-level version beside a sparks table, every entry repeating the id it is keyed by', async () => {
    await out(['add', 'first']);
    await out(['add', 'second']);
    const data = poolData();
    expect(data.version).toBe(1);
    expect(Object.keys(data).sort()).toEqual(['sparks', 'version']);
    for (const [id, entry] of Object.entries(data.sparks)) expect(entry.id).toBe(id);
    /* The merge driver's own reading of that shape: one entry table, keyed by `sparks`. That is the
     * anonymous rule `.superworker/.gitattributes` sends every record through, so two machines' pools
     * merge entry by entry and the layout files need no entry for this record. */
    expect(entryTableKey(data)).toBe('sparks');
  });

  it('the bytes are the record rule: sorted keys, LF, no trailing newline', async () => {
    await out(['add', 'one']);
    const bytes = readFileSync(POOL(), 'utf8');
    expect(bytes.endsWith('\n')).toBe(false);
    expect(bytes.includes('\r')).toBe(false);
    expect(bytes.indexOf('"created_at"')).toBeLessThan(bytes.indexOf('"id"'));
  });
});

describe('the usage page', () => {
  it('names the five verbs and the two target flags', async () => {
    const page = await out(['help']);
    for (const verb of ['add', 'list', 'promote', 'done', 'drop']) expect(page).toContain(verb);
    expect(page).toContain('--node');
    expect(page).toContain('--cycle');
    expect(page).toContain('--all');
    expect(page).toContain(`<root>/.superworker/sparks.json`);
  });
});
