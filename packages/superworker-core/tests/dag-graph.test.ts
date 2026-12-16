import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { jsonOptionsForRecord } from '../src/jsonio';
import { nodeReady, graphTables, rankScores } from '../src/graph';

/**
 * Graph invariants: whole-graph validation (cycles / dangling / duplicate edges), the upstream and
 * downstream closure, the ordering rule (urgency times importance, completed sinks to the bottom),
 * readiness and filtering. Cycles, dangling references and duplicate edges are states the API
 * cannot produce (link rejects on the spot, remove tears edges apart, a duplicate edge is a no-op),
 * so those cases plant ideas.json straight into a temp project and validate what a hand merge wrote.
 */

let root: string;
let superworker: ReturnType<typeof open>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-dag-graph-'));
  superworker = open(root);
  return superworker.ledger.init();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  superworker = undefined!;
});

/** Plant the node table straight into ideas.json in the on-disk format (depth-sorted keys, platform line ending, no trailing newline). */
async function plantNodes(nodes: Record<string, unknown>): Promise<void> {
  const path = join(root, '.superworker', 'ideas.json');
  const { atomicWriteJson } = await import('../src/jsonio');
  await atomicWriteJson(path, { nodes }, jsonOptionsForRecord('ideas'));
}

describe('validate: the whole-graph check', () => {
  it('a clean graph is ok, with every status counted', async () => {
    const a = await superworker.ledger.dag.add({ title: 'A' });
    const b = await superworker.ledger.dag.add({ title: 'B' });
    await superworker.ledger.dag.setStatus(b.id, 'completed');
    await superworker.ledger.dag.setStatus(a.id, 'shelved');
    const report = await superworker.ledger.dag.validate();
    expect(report).toMatchObject({ ok: true, total: 2, status_counts: { shelved: 1, completed: 1 }, problems: [] });
    // Isolation is a name only: ok never turns red.
    expect(report.isolated).toEqual([a.id, b.id].sort());
  });

  it('a cycle reports FAIL, ok turns false, and the path starts and ends on the same node', async () => {
    const a = 'aaaaaaaa-1111-4111-8111-111111111111';
    const b = 'bbbbbbbb-2222-4222-8222-222222222222';
    await plantNodes({
      [a]: nodeOf('A', [b]),
      [b]: nodeOf('B', [a]),
    });
    const report = await superworker.ledger.dag.validate();
    expect(report.ok).toBe(false);
    expect(report.problems).toHaveLength(1);
    // The check rides in its own field (`kind`); the sentence is display only (`text`).
    expect(report.problems[0]!.kind).toBe('no_cycles');
    expect(report.problems[0]!.text).toContain('cycle detected');
    expect(report.problems[0]!.text).toMatch(/cycle detected: .+ → .+ → .+/);
  });

  it('each dangling reference reports FAIL, naming both sides', async () => {
    const a = 'aaaaaaaa-1111-4111-8111-111111111111';
    const ghost = 'cccccccc-3333-4333-8333-333333333333';
    await plantNodes({ [a]: nodeOf('A', [ghost]) });
    const report = await superworker.ledger.dag.validate();
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([
      { kind: 'no_dangling', text: `FAIL  check=no_dangling  node=${a}  references=${ghost}` },
    ]);
  });

  it('a duplicate edge reports FAIL: a record a hand merge wrote wrong does not slip through', async () => {
    const a = 'aaaaaaaa-1111-4111-8111-111111111111';
    const b = 'bbbbbbbb-2222-4222-8222-222222222222';
    await plantNodes({
      [a]: nodeOf('A', []),
      [b]: { ...nodeOf('B', [a, a]) },
    });
    const report = await superworker.ledger.dag.validate();
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([
      { kind: 'no_duplicate_edges', text: `FAIL  check=no_duplicate_edges  node=${b}  references=${a}` },
    ]);
  });

  it('isolation is found: a node with neither dependencies nor dependents comes back named, and ok stays green', async () => {
    const a = 'aaaaaaaa-1111-4111-8111-111111111111';
    const b = 'bbbbbbbb-2222-4222-8222-222222222222';
    const iso = 'dddddddd-4444-4444-8444-444444444444';
    await plantNodes({
      [a]: nodeOf('A', [b]),
      [b]: nodeOf('B', []),
      [iso]: nodeOf('island', []),
    });
    const report = await superworker.ledger.dag.validate();
    expect(report.ok).toBe(true);
    expect(report.problems).toEqual([]);
    // Only the island counts as isolated: b has no dependencies, but it does have a dependent (a points an edge at it).
    expect(report.isolated).toEqual([iso]);
  });

  it('a cycle and a dangling reference are reported together', async () => {
    const a = 'aaaaaaaa-1111-4111-8111-111111111111';
    const b = 'bbbbbbbb-2222-4222-8222-222222222222';
    const ghost = 'cccccccc-3333-4333-8333-333333333333';
    await plantNodes({
      [a]: nodeOf('A', [b, ghost]),
      [b]: nodeOf('B', [a]),
    });
    const report = await superworker.ledger.dag.validate();
    expect(report.problems).toHaveLength(2);
    expect(report.problems.some((problem) => problem.kind === 'no_cycles')).toBe(true);
    expect(report.problems.some((problem) => problem.kind === 'no_dangling')).toBe(true);
  });

  it('an edge to an inherited key (toString) is a phantom edge: validate names it, and the node reads ready', async () => {
    // A name every object inherits (`toString`) is not a member: the dangling check reports the
    // edge, where a bare `in` would read the borrowed key as a member and stall readiness forever.
    const a = 'aaaaaaaa-1111-4111-8111-111111111111';
    await plantNodes({ [a]: nodeOf('A', ['toString']) });
    const report = await superworker.ledger.dag.validate();
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([
      { kind: 'no_dangling', text: `FAIL  check=no_dangling  node=${a}  references=toString` },
    ]);
    // A dangling dependency counts as delivered: the phantom edge does not stall the line.
    expect((await superworker.ledger.dag.info(a)).ready).toBe(true);
  });
});

describe('context: the transitive upstream and downstream closure', () => {
  it('a chain and a diamond: depth starts at 1 and each side follows its own edges', async () => {
    const a = await superworker.ledger.dag.add({ title: 'groundwork' });
    const b = await superworker.ledger.dag.add({ title: 'middle layer', depends_on: [a.id] });
    const c = await superworker.ledger.dag.add({ title: 'top layer', depends_on: [b.id] });
    const d = await superworker.ledger.dag.add({ title: 'side branch', depends_on: [a.id] });

    const up = await superworker.ledger.dag.context(c.id);
    expect(up.upstream).toEqual([
      { id: b.id, title: 'middle layer', status: 'todo', depth: 1 },
      { id: a.id, title: 'groundwork', status: 'todo', depth: 2 },
    ]);
    expect(up.downstream).toEqual([]);

    const mid = await superworker.ledger.dag.context(b.id);
    expect(mid.upstream).toEqual([{ id: a.id, title: 'groundwork', status: 'todo', depth: 1 }]);
    expect(mid.downstream).toEqual([{ id: c.id, title: 'top layer', status: 'todo', depth: 1 }]);

    // Downstream de-queues breadth first: the first layer follows on-disk (sorted id) order, later
    // layers append as found; depth follows the edge.
    const base = await superworker.ledger.dag.context(a.id);
    expect(base.upstream).toEqual([]);
    expect(base.downstream.map((entry) => entry.id)).toEqual([...[b.id, d.id].sort(), c.id]);
    expect(base.downstream.find((entry) => entry.id === b.id)).toEqual(
      { id: b.id, title: 'middle layer', status: 'todo', depth: 1 },
    );
    expect(base.downstream.find((entry) => entry.id === c.id)).toEqual(
      { id: c.id, title: 'top layer', status: 'todo', depth: 2 },
    );
    expect(base.downstream.find((entry) => entry.id === d.id)).toEqual(
      { id: d.id, title: 'side branch', status: 'todo', depth: 1 },
    );
  });

  it('a dangling reference is listed as (unknown) and the closure does not blow up', async () => {
    const a = await superworker.ledger.dag.add({ title: 'dangling an edge' });
    const ghost = 'cccccccc-3333-4333-8333-333333333333';
    const data = JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')) as {
      nodes: Record<string, unknown>;
    };
    (data.nodes[a.id] as { dependencies: string[] }).dependencies.push(ghost);
    const { atomicWriteJson } = await import('../src/jsonio');
    await atomicWriteJson(join(root, '.superworker', 'ideas.json'), data, jsonOptionsForRecord('ideas'));

    const context = await superworker.ledger.dag.context(a.id);
    expect(context.upstream).toEqual([
      { id: ghost, title: '(unknown)', status: '(unknown)', depth: 1 },
    ]);
  });
});

describe('list: the ordering rule and filtering', () => {
  it('importance times urgency: completed and shelved sink, and readiness and scores go only to nodes that can run', async () => {
    const a = await superworker.ledger.dag.add({ title: 'groundwork' });
    const b = await superworker.ledger.dag.add({ title: 'middle layer', depends_on: [a.id] });
    const c = await superworker.ledger.dag.add({ title: 'top layer', depends_on: [a.id, b.id] });

    const rows = await superworker.ledger.dag.list();
    // More dependents means more important; scores exist only on runnable nodes.
    expect(rows.map((row) => row.id)).toEqual([a.id, b.id, c.id]);
    expect(rows.map((row) => row.importance_score)).toEqual([2, 1, 0]);
    // Urgency: the fewer unfinished dependencies a node waits behind, the more urgent it is.
    expect(rows.map((row) => row.urgency_level)).toEqual([2, 1, 0]);

    await superworker.ledger.dag.setStatus(a.id, 'completed');
    const after = await superworker.ledger.dag.list();
    // The completed base and the todo top tie at (0,0); the tie breaks on on-disk (uuid) order.
    const rowOf = (rows: Awaited<ReturnType<typeof superworker.ledger.dag.list>>, id: string) =>
      rows.find((row) => row.id === id)!;
    expect(after[0]!.id).toBe(b.id);
    expect(rowOf(after, a.id).importance_score).toBeUndefined();
    expect(rowOf(after, a.id).urgency_level).toBeUndefined();
    expect(rowOf(after, c.id).importance_score).toBe(0);
    expect(rowOf(after, c.id).urgency_level).toBe(0);
    expect(rowOf(after, b.id).ready).toBe(true);
    expect(rowOf(after, a.id).ready).toBe(false);
    expect(rowOf(after, c.id).ready).toBe(false);

    // The shelved node holds a normalised top urgency yet emits no score; the top reads (0,0) too —
    // a three-way tie, resolved by on-disk node order.
    await superworker.ledger.dag.setStatus(b.id, 'shelved');
    const shelved = await superworker.ledger.dag.list();
    expect(shelved.map((row) => row.id)).toEqual([...[a.id, b.id, c.id].sort()]);
    expect(shelved.find((row) => row.id === b.id)!.urgency_level).toBeUndefined();
    expect(shelved.find((row) => row.id === c.id)!.urgency_level).toBe(0);
    expect(shelved.every((row) => row.ready === false)).toBe(true);
  });

  it('ready, status and limit each filter on their own; an unfinished node no line owns reads unassigned', async () => {
    const a = await superworker.ledger.dag.add({ title: 'first work' });
    const b = await superworker.ledger.dag.add({ title: 'second work' });
    const c = await superworker.ledger.dag.add({ title: 'delivered work' });
    await superworker.ledger.dag.setStatus(c.id, 'completed');

    const ready = await superworker.ledger.dag.list({ ready: true });
    expect(ready.map((row) => row.id).sort()).toEqual([a.id, b.id].sort());

    expect((await superworker.ledger.dag.list({ status: ['todo'] })).map((row) => row.id).sort())
      .toEqual([a.id, b.id].sort());
    expect((await superworker.ledger.dag.list({ status: ['completed'] })).map((row) => row.id))
      .toEqual([c.id]);

    // Ownership is about work still to run: the delivered row does not read `unassigned`.
    const listed = await superworker.ledger.dag.list();
    expect(listed.find((row) => row.id === a.id)!.unassigned).toBe(true);
    expect(listed.find((row) => row.id === b.id)!.unassigned).toBe(true);
    expect(listed.find((row) => row.id === c.id)!.unassigned).toBeUndefined();

    const limited = await superworker.ledger.dag.list({ limit: 1 });
    expect(limited).toHaveLength(1);
    // The default limit 0 means everything.
    expect(await superworker.ledger.dag.list()).toHaveLength(3);
  });

  it('legacy tag keys are ignored on the read side, and a line sees only its own subgraph', async () => {
    // Retired tag cells (leading blanks, blank-only, real words) all read as nothing: no retired
    // tag may route a pick again; ownership is the line's own `nodes` set.
    const padded = 'aaaaaaaa-1111-4111-8111-111111111111';
    const blanks = 'bbbbbbbb-2222-4222-8222-222222222222';
    const other = 'cccccccc-3333-4333-8333-333333333333';
    await plantNodes({
      [padded]: { ...nodeOf('tag with blanks', []), tags: [' coding'] },
      [blanks]: { ...nodeOf('blank-only tags', []), tags: ['  '] },
      [other]: { ...nodeOf('another scope', []), tags: ['writing'] },
    });

    const rows = await superworker.ledger.dag.list();
    expect(rows.map((row) => row.id).sort()).toEqual([padded, blanks, other].sort());
    for (const row of rows) expect(row.tags).toBeUndefined();

    // A line colors two in: its picks come out of that set only.
    const line = await superworker.ledger.cycles.start({ id: 'c1', nodes: [padded, blanks], parallel: 2 });
    expect(line.holding.map((held) => held.id).sort()).toEqual([padded, blanks].sort());
    expect(line.nodes).toEqual([padded, blanks]);
  });

  it('importance runs before urgency: more dependents outranks more urgent', async () => {
    // Two readings disagree: base holds the most dependents (importance 3) and the top urgency (2);
    // middle has importance 2 but urgency 1; the isolated head is urgent (2) with importance 0; the
    // two leaves are the least urgent (0) with nothing depending on them.
    const base = 'aaaaaaaa-1111-4111-8111-111111111111';
    const middle = 'bbbbbbbb-2222-4222-8222-222222222222';
    const leafA = 'cccccccc-3333-4333-8333-333333333333';
    const leafB = 'dddddddd-4444-4444-8444-444444444444';
    const alone = 'eeeeeeee-5555-4555-8555-555555555555';
    await plantNodes({
      [base]: nodeOf('groundwork', []),
      [middle]: nodeOf('middle layer', [base]),
      [leafA]: nodeOf('top layer A', [middle]),
      [leafB]: nodeOf('top layer B', [middle]),
      [alone]: nodeOf('island', []),
    });

    const rows = await superworker.ledger.dag.list();
    expect(rows.map((row) => row.id)).toEqual([base, middle, alone, leafA, leafB]);
    expect(rows.map((row) => row.importance_score)).toEqual([3, 2, 0, 0, 0]);
    expect(rows.map((row) => row.urgency_level)).toEqual([2, 1, 2, 0, 0]);
    // The discriminating pair: importance (middle first) outranks urgency (alone first) —
    // middle stays above the isolated head.
    expect(rows.findIndex((row) => row.id === middle)).toBeLessThan(
      rows.findIndex((row) => row.id === alone),
    );
  });

  it('the summary skeleton: weight appears only when it really has content', async () => {
    const plain = await superworker.ledger.dag.add({ title: 'bare node' });
    const light = await superworker.ledger.dag.add({ title: 'light node', weight: 'light' });
    const rows = await superworker.ledger.dag.list();
    const plainRow = rows.find((row) => row.id === plain.id)!;
    const lightRow = rows.find((row) => row.id === light.id)!;
    expect(plainRow.weight).toBeUndefined();
    expect(lightRow.weight).toBe('light');
  });
});

describe('ready: an absent status reads todo, in every reader', () => {
  /**
   * The criterion `api.md` states — "a node with no status reads `todo`" — as a disk can carry it:
   * no `status` key at all, or one written as `null`; both are todo, both ready. A word outside the
   * three states is not todo and not ready. Every reader of ready (listing, detail, the line's own
   * ranking, the plan) must answer this way, or the flow's two sides disagree about who can run.
   */
  it('list, info, the line ranking and the plan answer the same about a status-less node', async () => {
    const bare = 'aaaaaaaa-1111-4111-8111-111111111111'; // no status key
    const nulled = 'bbbbbbbb-2222-4222-8222-222222222222'; // status: null
    const odd = 'cccccccc-3333-4333-8333-333333333333'; // a word outside the three states
    const done = 'dddddddd-4444-4444-8444-444444444444'; // completed
    const child = 'eeeeeeee-5555-4555-8555-555555555555'; // waits on the status-less node
    await plantNodes({
      [bare]: withoutStatus(nodeOf('no status', [])),
      [nulled]: { ...nodeOf('empty status', []), status: null },
      [odd]: { ...nodeOf('unknown status word', []), status: 'waiting' },
      [done]: { ...nodeOf('already completed', []), status: 'completed' },
      [child]: nodeOf('the one waiting on the statusless node', [bare]),
    });

    const rows = await superworker.ledger.dag.list();
    const readyOf = (id: string) => rows.find((row) => row.id === id)!.ready;
    expect(readyOf(bare)).toBe(true);
    expect(readyOf(nulled)).toBe(true);
    // Only an absent cell reads todo, never any cell at all.
    expect(readyOf(odd)).toBe(false);
    expect(readyOf(done)).toBe(false);
    // The dependency side reads an absent status as todo too, so the child is not delivered.
    expect(readyOf(child)).toBe(false);

    for (const [id, wanted] of [
      [bare, true],
      [nulled, true],
      [odd, false],
      [done, false],
      [child, false],
    ] as const) {
      expect((await superworker.ledger.dag.info(id)).ready).toBe(wanted);
    }

    // The line's own ranking (what `cycles start` pins) answers the same: both read todo and are
    // pinnable; starting refuses delivered work, so the line colors the other four in.
    const line = await superworker.ledger.cycles.start({
      id: 'c1',
      nodes: [bare, nulled, odd, child],
      parallel: 2,
    });
    expect(line.holding.map((held) => held.id)).toEqual([bare, nulled]);

    // The plan hands the head of the pinned list to dispatch.
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(plan.action).toBe('dispatch');
    if (plan.action !== 'dispatch') return;
    expect(plan.node_id).toBe(bare);
  });

  it('a cell with no reading at all is not ready', () => {
    // The other end of the criterion: an id the table does not hold never counts as runnable.
    expect(nodeReady('ffffffff-6666-4666-8666-666666666666', {})).toBe(false);
  });
});

/** The same node record with the `status` cell taken off: a hand merge can leave the key out entirely. */
function withoutStatus(node: Record<string, unknown>): Record<string, unknown> {
  const copy = { ...node };
  delete copy.status;
  return copy;
}

/** The smallest node record in on-disk shape (key order is left to the writer's sorting). */
function nodeOf(title: string, dependencies: string[]): Record<string, unknown> {
  return {
    title,
    status: 'todo',
    mode: 'auto',
    dependencies,
    created_at: '2026-01-01T00:00:00.000000Z',
    updated_at: '2026-01-01T00:00:00.000000Z',
  };
}

describe('rankScores: the pair a caller hands in has to describe the table in hand', () => {
  /** A three-step chain: the leaf is the urgent end, the base the important one. */
  const chain = (): Record<string, Record<string, unknown>> => ({
    base: nodeOf('the base', ['middle']),
    middle: nodeOf('the middle', ['leaf']),
    leaf: nodeOf('the leaf', []),
  });

  it('a pair from another graph is not trusted: the ranking is rebuilt from the nodes given, and says so', () => {
    const tables = graphTables(chain() as never);
    // A different graph sharing none of the ids: trusting its edges would order this one by
    // another table's shape, silently.
    const foreign = graphTables({ only: nodeOf('a stranger', []) } as never);
    const honest = rankScores(chain() as never);
    const borrowed = rankScores(chain() as never, foreign);
    expect(borrowed.tablesFrom).toBe('rebuilt');
    expect(borrowed.urgency).toEqual(honest.urgency);
    expect(borrowed.importance).toEqual(honest.importance);
    expect(honest.urgency.leaf!).toBeGreaterThan(honest.urgency.base!);
    // A pair built from this very table is taken as given.
    expect(rankScores(chain() as never, tables).tablesFrom).toBe('given');
  });
});
