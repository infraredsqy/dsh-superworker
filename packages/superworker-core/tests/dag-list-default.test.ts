import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';

/**
 * `dag list` opens on the unfinished graph. `completed` nodes are history: they only pile up, and a
 * bare listing of a graph holding hundreds of them would pour all of it into the caller's context.
 * Two escape hatches put the history back — `--all` and an explicit `--status` — and the count the
 * default kept back is one sentence on stderr, never on stdout, whose JSON array is the contract every
 * caller parses.
 */

let root: string;
let superworker: ReturnType<typeof open>;

/** The fixture's nodes, by the name the assertions read them under. */
interface Fixture {
  readonly open: string;
  readonly openTagged: string;
  readonly parked: string;
  readonly done: string;
  readonly doneTagged: string;
}

let nodes: Fixture;

/**
 * The fixture graph, built once for the whole file: five nodes and their statuses are constants, so
 * one real build stands as the template and every case starts from a copy of it — byte for byte the
 * tree a fresh fixture build would land, without paying the writes again per case. A case that
 * writes (a line coloring a node in, a history piling up) cannot reach the next one.
 */
let pristineRoot: string;
let pristineRecords: string;

beforeAll(async () => {
  pristineRoot = mkdtempSync(join(tmpdir(), 'superworker-dag-list-tpl-'));
  const template = open(pristineRoot);
  await template.ledger.init();
  const openOne = await template.ledger.dag.add({ title: 'an open node' });
  const openTagged = await template.ledger.dag.add({ title: 'an open tagged node' });
  const parked = await template.ledger.dag.add({ title: 'a parked node' });
  const done = await template.ledger.dag.add({ title: 'a delivered node' });
  const doneTagged = await template.ledger.dag.add({ title: 'a delivered tagged node' });
  await template.ledger.dag.setStatus(parked.id, 'shelved');
  await template.ledger.dag.setStatus(done.id, 'completed');
  await template.ledger.dag.setStatus(doneTagged.id, 'completed');
  nodes = {
    open: openOne.id,
    openTagged: openTagged.id,
    parked: parked.id,
    done: done.id,
    doneTagged: doneTagged.id,
  };
  pristineRecords = join(pristineRoot, '.superworker');
});

function io(): WordsIO {
  return { root, homeDir: join(root, '_home'), executor: new SimulatedExecutor(), openerAvailable: true };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-dag-list-'));
  cpSync(pristineRecords, join(root, '.superworker'), { recursive: true });
  superworker = open(root);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  superworker = undefined!;
});

afterAll(() => {
  rmSync(pristineRoot, { recursive: true, force: true });
});

/** One word's answer, with the listing parsed off stdout. */
async function listing(argv: readonly string[]) {
  const result = await answer(argv, io());
  expect(result.code, `${argv.join(' ')} answered ${result.code}: ${result.stderr}`).toBe(0);
  const rows = JSON.parse(result.stdout) as Array<{ id: string; status: string }>;
  return { result, rows, ids: rows.map((row) => row.id).sort() };
}

describe('the default listing: unfinished nodes only', () => {
  it('leaves the completed history out, keeps stdout a plain JSON array, and names the count on stderr', async () => {
    const { result, rows, ids } = await listing(['dag', 'list']);
    expect(ids).toEqual([nodes.open, nodes.openTagged, nodes.parked].sort());
    expect(rows.every((row) => row.status !== 'completed')).toBe(true);
    // stdout is the array the callers parse: the note rides on the other stream, in its own words.
    expect(result.stdout).not.toContain('hidden');
    expect(result.stderr).toContain('2 completed node(s) hidden');
    expect(result.stderr).toContain('--all');
    expect(result.stderr).toContain('--status completed');
    expect(result.stderr).toContain('dag search');
  });

  it('nothing is hidden when there is no history: no note, stdout the same array', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'superworker-dag-list-empty-'));
    try {
      const bare = open(empty);
      await bare.ledger.init();
      await bare.ledger.dag.add({ title: 'the only node' });
      const answered = await answer(['dag', 'list'], { root: empty, homeDir: join(empty, '_home') });
      expect(answered.code).toBe(0);
      expect(JSON.parse(answered.stdout)).toHaveLength(1);
      expect(answered.stderr).toBe('');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('--limit caps the rows this line shows, not the count the default kept back', async () => {
    const { rows, result, ids } = await listing(['dag', 'list', '--limit', '2']);
    expect(rows).toHaveLength(2);
    expect(ids.every((id) => id !== nodes.done && id !== nodes.doneTagged)).toBe(true);
    expect(result.stderr).toContain('2 completed node(s) hidden');
  });

  it('--verbose grows the unfinished rows and hides the same way', async () => {
    const { rows, result } = await listing(['dag', 'list', '--verbose']);
    expect(rows.every((row) => row.status !== 'completed')).toBe(true);
    for (const row of rows as unknown as Array<Record<string, unknown>>) {
      expect(Array.isArray(row.deps)).toBe(true);
      expect(Array.isArray(row.dependents)).toBe(true);
    }
    expect(result.stderr).toContain('2 completed node(s) hidden');
  });

  it('--ready answers runnable nodes only, and the note stays away: no completed row could have shown', async () => {
    const { rows, result } = await listing(['dag', 'list', '--ready']);
    expect(rows.every((row) => row.status === 'todo')).toBe(true);
    expect(result.stderr).toBe('');
  });

  it('the unfinished rows read unassigned while no line owns them, and a line naming --cycle at add clears the mark', async () => {
    // No cycle colors anything in yet: the two unfinished todo rows are unassigned, the shelved one
    // is marked too (it is equally waiting for someone), the delivered ones are not.
    const bare = await listing(['dag', 'list']);
    const byId = new Map(bare.rows.map((row) => [row.id, row as unknown as Record<string, unknown>]));
    expect(byId.get(nodes.open)!.unassigned).toBe(true);
    expect(byId.get(nodes.openTagged)!.unassigned).toBe(true);
    expect(byId.get(nodes.parked)!.unassigned).toBe(true);

    // A line colors one of them in: that row loses the mark, the others keep it.
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.attach('main', nodes.open);
    const colored = await listing(['dag', 'list']);
    const coloredById = new Map(colored.rows.map((row) => [row.id, row as unknown as Record<string, unknown>]));
    expect(coloredById.get(nodes.open)!.unassigned).toBeUndefined();
    expect(coloredById.get(nodes.openTagged)!.unassigned).toBe(true);
    expect(coloredById.get(nodes.parked)!.unassigned).toBe(true);
  });
});

describe('the escape hatches: --all, -a, and an explicit --status', () => {
  it('--all lists every status and leaves no note', async () => {
    const { ids, result } = await listing(['dag', 'list', '--all']);
    expect(ids).toEqual([nodes.open, nodes.openTagged, nodes.parked, nodes.done, nodes.doneTagged].sort());
    expect(result.stderr).toBe('');
  });

  it('-a is the same flag', async () => {
    expect((await listing(['dag', 'list', '-a'])).ids).toEqual(
      [nodes.open, nodes.openTagged, nodes.parked, nodes.done, nodes.doneTagged].sort(),
    );
  });

  it('--status completed reads the history alone, and --status with every status reads all of it', async () => {
    const completed = await listing(['dag', 'list', '--status', 'completed']);
    expect(completed.ids).toEqual([nodes.done, nodes.doneTagged].sort());
    expect(completed.result.stderr).toBe('');

    const every = await listing(['dag', 'list', '--status', 'todo', 'shelved', 'completed']);
    expect(every.ids).toEqual([nodes.open, nodes.openTagged, nodes.parked, nodes.done, nodes.doneTagged].sort());
    expect(every.result.stderr).toBe('');
  });

  it('the `=` spelling is the same option: a word outside the choices is refused, and a legal one filters', async () => {
    // The choices the row declares are checked for both spellings of the option.
    const refused = await answer(['dag', 'list', '--status=bogus'], io());
    expect(refused.code).toBe(2);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toContain('usage:');
    expect(refused.stderr).toContain("argument --status: invalid choice: 'bogus' (choose from 'todo', 'shelved', 'completed')");

    const parkedOnly = await listing(['dag', 'list', '--status=shelved']);
    expect(parkedOnly.ids).toEqual([nodes.parked]);
    expect(parkedOnly.result.stderr).toBe('');

    // An empty `=` value is no status either.
    expect((await answer(['dag', 'list', '--status='], io())).code).toBe(2);

    // The `=` spelling binds exactly the value it carries; the word after it is the line's own
    // positional, not a second option value. Only the spaced spelling collects the words that follow.
    const bound = await answer(['dag', 'list', '--status=todo', 'shelved'], io());
    expect(bound.code).toBe(2);
    expect(bound.stderr).toContain('unrecognized arguments: shelved');
    const spaced = await listing(['dag', 'list', '--status', 'todo', 'shelved']);
    expect(spaced.ids).toEqual([nodes.open, nodes.openTagged, nodes.parked].sort());
  });

  it('an explicit --status outranks --all: the named statuses are what is listed', async () => {
    const { ids } = await listing(['dag', 'list', '--all', '--status', 'shelved']);
    expect(ids).toEqual([nodes.parked]);
  });
});

describe('a graph with a long history', () => {
  it(
    'a bare listing answers the open nodes only, however many completed ones sit behind them',
    // The suite's heaviest case: sixty sequential record writes (thirty adds, thirty completions),
    // each an fsynced atomic landing. Its wall time is a function of machine load, not of behavior —
    // under a fully saturated CPU it brushes the default 5s budget, so this one case carries its own.
    { timeout: 20_000 },
    async () => {
      for (let index = 0; index < 30; index += 1) {
        const node = await superworker.ledger.dag.add({ title: `delivered ${index}` });
        await superworker.ledger.dag.setStatus(node.id, 'completed');
      }
      const { rows, result } = await listing(['dag', 'list']);
      expect(rows).toHaveLength(3);
      expect(result.stderr).toContain('32 completed node(s) hidden');
      expect(Buffer.byteLength(result.stdout, 'utf8')).toBeLessThan(2000);
    },
  );
});

describe('the page', () => {
  it('reads the default out and names both escape hatches, with no stale claim of a default that includes history', async () => {
    const page = await answer(['dag', 'list', '--help'], io());
    expect(page.code).toBe(0);
    expect(page.stdout).toContain('unfinished graph');
    expect(page.stdout).toContain('--all');
    expect(page.stdout).toContain('-a');
    expect(page.stdout).not.toContain('Includes `completed` nodes at the end by default');
    expect(page.stdout).toMatch(/usage: dag list[\s\S]*?\[--all\]/u);
  });
});
