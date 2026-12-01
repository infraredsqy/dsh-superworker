import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { NextPlan } from '../src/conductor';
import { open } from '../src/open';
import { main as instruction } from '../plugins/instruction/tools/commands.mjs';
import { pluginBase } from '../src/plugins/base';
import { projectRootOf } from '../src/words/out';
import { replayCase } from './helpers/corpus';
import { hashDirectory } from './helpers/hash-dir.ts';

/**
 * `conductor.next`: a plan that can be read, explained and not executed.
 *
 * This file pins the faces a byte comparison cannot reach: a scene built from the public verbs (the
 * seam from records to plan), the mutual exclusion of `running` and `ready`, cycle width and the two
 * cycle policies, and the "read only" boundary itself. What is locked is the criterion (who enters
 * the ready set, why it stops, where it stops), not the shape of the implementation. The replayer's
 * own mechanism self-check replays `plan-tie-stable-order` from `fixtures/` (input material only).
 */

const fixturesDir = fileURLToPath(new URL('./fixtures', import.meta.url));
const roots: string[] = [];

function freshRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'superworker-plan-'));
  roots.push(root);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Lay down a handoff signal (the write side has no verb for it yet, so the test lays it itself). */
function putSignal(root: string, cycle: string, node: string, status: string, summary = 'done'): void {
  const path = join(root, '.superworker', 'signals', cycle, `${node}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      { cycle, node, status, summary, outputs: {}, timestamp: '2026-01-01T00:00:03Z' },
      null,
      2,
    ),
    'utf8',
  );
}

/** The plan's action word, narrowed for the tests that read node_id / reason off the plan. */
function actionOf(plan: NextPlan): string {
  return plan.action;
}

describe('planning: readiness criterion and picking', () => {
  it('no cycle yet: answers no_cycle and says that opening one needs a human intent', async () => {
    const root = freshRoot();
    await open(root).ledger.init();
    const plan = await open(root).conductor.next();
    expect(actionOf(plan)).toBe('no_cycle');
    if (plan.action !== 'no_cycle') return;
    expect(plan.cycle).toBeNull();
    expect(plan.note).toContain('needs human intent');
  });

  it('cycle named, hands empty, one ready node in the graph: open_node names it', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const node = await superworker.ledger.dag.add({ title: 'write it' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [node.id]);
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.node_id).toBe(node.id);
    expect(plan.nodes).toEqual([node.id]);
    expect(plan.settling).toBe(true);
  });

  it('running and ready exclude each other: a node another cycle holds cannot be picked, and the reason names that cycle', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const busy = await superworker.ledger.dag.add({ title: 'busy elsewhere' });
    const mine = await superworker.ledger.dag.add({ title: 'mine', depends_on: [busy.id] });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [busy.id, mine.id]);
    // The hand-built state a legacy ledger (or a half-finished merge) can carry: the claim table
    // says c2 holds the node while c1's subgraph still colors it in. Exclusivity is enforced at the
    // coloring gate, so this shape only arises on records written around it — the reading stays
    // safe: the plan never offers a node somebody else holds, and the reason names that cycle.
    const statePath = join(root, '.superworker', 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
      cycles: Array<Record<string, unknown>>;
    };
    state.cycles.push({
      id: 'c2',
      title: 'the other line',
      holding: [{ id: busy.id, since: null }],
      path: [],
      created_at: '2020-01-01T00:00:00Z',
      updated_at: '2020-01-01T00:00:00Z',
    });
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('stop_pipeline');
    if (plan.action !== 'stop_pipeline') return;
    expect(plan.reason).toContain('another cycle already occupies');
    expect(plan.reason).toContain(busy.id);
    // The node itself is still todo: who works on it is a property of the cycle, so the three states do not move.
    expect((await superworker.ledger.dag.get(mine.id))!.status).toBe('todo');
  });

  it('a node whose dependency has not delivered stays out of the ready set: the chain head is picked, downstream waits', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const first = await superworker.ledger.dag.add({ title: 'first' });
    const second = await superworker.ledger.dag.add({ title: 'second', depends_on: [first.id] });
    const third = await superworker.ledger.dag.add({ title: 'third', depends_on: [second.id] });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [first.id, second.id, third.id]);
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.node_id).toBe(first.id);
    expect(plan.nodes).toEqual([first.id]);
  });

  it('a hand-edited cycles table with entries that cannot be line records is read past, not crashed on', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const node = await superworker.ledger.dag.add({ title: 'write it' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [node.id]);
    const records = JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
      cycles: unknown[];
    };
    writeFileSync(
      join(root, '.superworker', 'state.json'),
      JSON.stringify({ cycles: [null, 'junk', [], ...records.cycles] }, null, 2),
      'utf8',
    );
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.node_id).toBe(node.id);
  });

  it('ties: equally scored rows are settled by the graph ordering (it takes the first row of that ordering)', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const beta = await superworker.ledger.dag.add({ title: 'beta' });
    const alpha = await superworker.ledger.dag.add({ title: 'alpha' });
    const gamma = await superworker.ledger.dag.add({ title: 'gamma' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [beta.id, alpha.id, gamma.id]);
    const head = (await superworker.ledger.dag.list({ ready: true }))[0]!;
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.node_id).toBe(head.id);
  });

  it('the subgraph is the picking range: a ready node outside it is invisible to the pick and stays unassigned', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const drawing = await superworker.ledger.dag.add({ title: 'drawing' });
    const mine = await superworker.ledger.dag.add({ title: 'mine' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [mine.id]);
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action === 'open_node') expect(plan.node_id).toBe(mine.id);
    // The node outside the subgraph is nobody's work: named in the listing, scheduled by nothing.
    const rows = await superworker.ledger.dag.list();
    expect(rows.find((row) => row.id === drawing.id)!.unassigned).toBe(true);
    expect(rows.find((row) => row.id === mine.id)!.unassigned).toBeUndefined();
  });

  it('cycle width: a cycle with parallel=2 picks both ready nodes at once, in graph order', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const one = await superworker.ledger.dag.add({ title: 'one' });
    const two = await superworker.ledger.dag.add({ title: 'two' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [one.id, two.id]);
    await superworker.ledger.cycles.setPolicy('c1', 'parallel', 2);
    const order = (await superworker.ledger.dag.list({ ready: true })).map((row) => row.id);
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.nodes).toEqual(order.slice(0, 2));
  });

  it('cycle width: a line that states none takes the width the chain answers for — the project layer widens the pick', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const one = await superworker.ledger.dag.add({ title: 'one' });
    const two = await superworker.ledger.dag.add({ title: 'two' });
    const three = await superworker.ledger.dag.add({ title: 'three' });
    const four = await superworker.ledger.dag.add({ title: 'four' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [one.id, two.id, three.id, four.id]);
    await superworker.config.set('parallel', 3, { project: true });
    const order = (await superworker.ledger.dag.list({ ready: true })).map((row) => row.id);
    const plan = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.nodes).toEqual(order.slice(0, 3));
  });
});

describe('planning: when to stop', () => {
  it('when_shelved=stop: it stops when nothing is delivered, and the shelved node goes to attention', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const slips = await superworker.ledger.dag.add({ title: 'slips' });
    await superworker.ledger.dag.add({ title: 'next' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.hold('c1', slips.id);
    putSignal(root, 'c1', slips.id, 'failed', 'it broke');
    const plan = await open(root).conductor.next({ after: slips.id });
    expect(actionOf(plan)).toBe('stop_pipeline');
    if (plan.action !== 'stop_pipeline') return;
    expect(plan.reason).toContain('this node did not deliver (failed): it broke');
    expect(plan.attention.map((item) => item.node_id)).toEqual([slips.id]);
  });

  it('when_shelved=continue: it keeps picking after a miss and the slot is filled on the spot', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const slips = await superworker.ledger.dag.add({ title: 'slips' });
    const next = await superworker.ledger.dag.add({ title: 'next' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [slips.id, next.id]);
    await superworker.ledger.cycles.hold('c1', slips.id);
    await superworker.ledger.cycles.setPolicy('c1', 'when_shelved', 'continue');
    putSignal(root, 'c1', slips.id, 'failed', 'it broke');
    const plan = await open(root).conductor.next({ after: slips.id });
    expect(actionOf(plan)).toBe('open_node');
    if (plan.action !== 'open_node') return;
    expect(plan.node_id).toBe(next.id);
  });

  it('the plan and the close say the same sentence when the subgraph waits on a dependency, each with its own tail', async () => {
    // One body, one home: the closing answer is the sentence alone, and the plan's stop reason is that
    // same sentence plus what unblocks the pick. A second copy would let the two drift apart.
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const blocker = await superworker.ledger.dag.add({ title: 'the shelved blocker' });
    await superworker.ledger.dag.setStatus(blocker.id, 'shelved');
    const waiting = await superworker.ledger.dag.add({ title: 'waits on it', depends_on: [blocker.id] });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [blocker.id, waiting.id]);
    const planned = await open(root).conductor.next({ cycle: 'c1' });
    expect(actionOf(planned)).toBe('stop_pipeline');
    if (planned.action !== 'stop_pipeline') return;
    const body =
      `this cycle's subgraph still has 2 unfinished node(s) waiting on their dependencies: ` +
      `${blocker.id.slice(0, 8)}, ${waiting.id.slice(0, 8)}.`;
    expect(planned.reason).toBe(`${body} Deliver the blockers (on this line or another) and it picks again.`);

    // The same blocked subgraph read from a close: the node in hand is delivered, nothing is ready
    // behind it, and nothing else is held — the closing answer is the same body, with no tail of its own.
    const closed = await superworker.ledger.dag.add({ title: 'the node being closed' });
    await superworker.ledger.cycles.hold('c1', closed.id);
    putSignal(root, 'c1', closed.id, 'completed');
    const settled = await open(root).conductor.next({ after: closed.id });
    expect(actionOf(settled)).toBe('stop_pipeline');
    if (settled.action !== 'stop_pipeline') return;
    expect(settled.reason).toBe(body);
  });

  it('the stop point reads the node mode: checkpoint stops at its close, manual closes and opens the next one', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const round = await superworker.ledger.dag.add({ title: 'round', mode: 'checkpoint' });
    const next = await superworker.ledger.dag.add({ title: 'next' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [round.id, next.id]);
    await superworker.ledger.cycles.hold('c1', round.id);
    putSignal(root, 'c1', round.id, 'completed');
    const stopped = await open(root).conductor.next({ after: round.id });
    expect(actionOf(stopped)).toBe('stop_pipeline');
    if (stopped.action === 'stop_pipeline') {
      expect(stopped.reason).toContain('node mode=checkpoint');
      expect(stopped.reason).toContain('say continue');
    }
    // Switch the cell to manual: the gate goes back into the session and this close step opens the next one.
    await superworker.ledger.dag.update(round.id, { mode: 'manual' });
    const carried = await open(root).conductor.next({ after: round.id });
    expect(actionOf(carried)).toBe('open_node');
    if (carried.action === 'open_node') expect(carried.node_id).toBe(next.id);
  });

  it('a checkpoint stops the line even when the line is wide enough to fill a slot: the gate is a person, a free slot cannot answer for them', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    /* Both conditions that used to hide the gate, together: the line is two wide, and closing the
     * gate frees exactly one slot with a cell ready to take it. Before the fix the slot was filled
     * and `stopCriterion` was never asked, so a `parallel: 2` line ran straight through a checkpoint
     * without a word to anybody -- measured end to end, not argued from the shape of the code.
     *
     * The cell that fills the slot is wired BEHIND the gate on purpose: this close reads as delivered
     * (`assumeCompleted`), and that is the one way a dependent turns ready at the instant the close is
     * judged. A cell that owed nothing to this close would sit ready anyway. */
    const round = await superworker.ledger.dag.add({ title: 'the gate', mode: 'checkpoint' });
    const sibling = await superworker.ledger.dag.add({ title: 'the sibling' });
    const behind = await superworker.ledger.dag.add({ title: 'behind the gate', dependencies: [round.id] });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.setPolicy('c1', 'parallel', 2);
    /* The gate and one other cell in hand: one slot sits open while the gate closes. */
    await superworker.ledger.cycles.hold('c1', round.id);
    await superworker.ledger.cycles.hold('c1', sibling.id);
    putSignal(root, 'c1', round.id, 'completed');
    const stopped = await open(root).conductor.next({ after: round.id });
    expect(actionOf(stopped)).toBe('stop_pipeline');
    if (stopped.action === 'stop_pipeline') {
      expect(stopped.reason).toContain('node mode=checkpoint');
      expect(stopped.reason).toContain('say continue');
    }
    /* The same close on a one-wide line still stops, so the fix did not trade one width for the
     * other. */
    await superworker.ledger.cycles.setPolicy('c1', 'parallel', 1);
    const narrow = await open(root).conductor.next({ after: round.id });
    expect(actionOf(narrow)).toBe('stop_pipeline');
    if (narrow.action === 'stop_pipeline') expect(narrow.reason).toContain('node mode=checkpoint');
    expect(behind.id).toBeTruthy();
  });

  it("a line's own stop_after_nodes tightens the stop: 'walk two nodes then stop' stops at the 2nd, and keeps walking before that", async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const first = await superworker.ledger.dag.add({ title: 'first round' });
    const second = await superworker.ledger.dag.add({ title: 'second round' });
    const next = await superworker.ledger.dag.add({ title: 'next' });
    // One round is done: one step in the path, and the graph marks that step as delivered the same way the write side does. The next pick is colored in too, so the line carries on when the count allows.
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [first.id, second.id, next.id]);
    await superworker.ledger.cycles.hold('c1', first.id);
    await superworker.ledger.cycles.close('c1', { node: first.id, result: 'completed' });
    await superworker.ledger.dag.setStatus(first.id, 'completed');
    await superworker.ledger.cycles.hold('c1', second.id);
    putSignal(root, 'c1', second.id, 'completed');
    // The count is the line's own policy key: writing it is `config set --cycle`, and the planner reads it off the same record.
    const written = await superworker.ledger.cycles.setPolicy('c1', 'stop_after_nodes', 2);
    expect(written.stop_after_nodes).toBe(2);
    const stopped = await open(root).conductor.next({ after: second.id });
    expect(actionOf(stopped)).toBe('stop_pipeline');
    if (stopped.action === 'stop_pipeline') {
      expect(stopped.reason).toBe('stop_after_nodes=2: stop after 2 nodes');
    }
    // The same line asked for 3: the count has not been reached, so it picks the next one.
    await superworker.ledger.cycles.setPolicy('c1', 'stop_after_nodes', 3);
    const carried = await open(root).conductor.next({ after: second.id });
    expect(actionOf(carried)).toBe('open_node');
    if (carried.action === 'open_node') expect(carried.node_id).toBe(next.id);
    // `off` drops the count: no stop point of the line's own left.
    await superworker.ledger.cycles.setPolicy('c1', 'stop_after_nodes', 'off');
    const withoutCount = await open(root).conductor.next({ after: second.id });
    expect(actionOf(withoutCount)).toBe('open_node');
  });

  it('the count sits under the node mode: a checkpoint node stops at its own gate even when the line asks for more', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const round = await superworker.ledger.dag.add({ title: 'round', mode: 'checkpoint' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.hold('c1', round.id);
    await superworker.ledger.cycles.setPolicy('c1', 'stop_after_nodes', 99);
    putSignal(root, 'c1', round.id, 'completed');
    const stopped = await open(root).conductor.next({ after: round.id });
    expect(actionOf(stopped)).toBe('stop_pipeline');
    if (stopped.action === 'stop_pipeline') {
      // The mode speaks first: the line's count can add a stop point, never take the checkpoint gate away.
      expect(stopped.reason).toContain('node mode=checkpoint');
      expect(stopped.reason).not.toContain('stop_after_nodes');
    }
  });

  it('an entry in the instruction account no longer stops the plan: the count is the line policy, not the record', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const first = await superworker.ledger.dag.add({ title: 'first round' });
    const second = await superworker.ledger.dag.add({ title: 'second round' });
    const next = await superworker.ledger.dag.add({ title: 'next' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [first.id, second.id, next.id]);
    await superworker.ledger.cycles.hold('c1', first.id);
    await superworker.ledger.cycles.close('c1', { node: first.id, result: 'completed' });
    await superworker.ledger.dag.setStatus(first.id, 'completed');
    await superworker.ledger.cycles.hold('c1', second.id);
    putSignal(root, 'c1', second.id, 'completed');
    // A boundary entry written through the plugin's own command surface: it is on disk, and the plan does not read it.
    await instruction(
      ['add', '--text', 'stop after two nodes', '--scope', 'global', '--target', 'boundary', '--stop-after-nodes', '2'],
      { root, base: pluginBase(), projectRootOf },
    );
    const listed = JSON.parse(
      String(await instruction(['list', '--all', '--json'], { root, base: pluginBase(), projectRootOf })),
    ) as Array<{
      target: string;
      stop_after_nodes?: number;
    }>;
    expect(listed).toHaveLength(1);
    expect(listed[0]!.target).toBe('boundary');
    expect(listed[0]!.stop_after_nodes).toBe(2);
    const carried = await open(root).conductor.next({ after: second.id });
    expect(actionOf(carried)).toBe('open_node');
    if (carried.action === 'open_node') expect(carried.node_id).toBe(next.id);
  });

  it('derived stop gates: pickNext and advance stop on unapproved checkpoint, shelved stop, and stop_after_nodes even when independent nodes are ready', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const gate = await superworker.ledger.dag.add({ title: 'checkpoint round', mode: 'checkpoint' });
    const flaky = await superworker.ledger.dag.add({ title: 'flaky round' });
    const extra = await superworker.ledger.dag.add({ title: 'independent ready node' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.attach('c1', [gate.id, flaky.id, extra.id]);

    // 1. Unapproved checkpoint blocks pickNext & advance until dag.approve is called.
    await superworker.ledger.cycles.hold('c1', gate.id);
    putSignal(root, 'c1', gate.id, 'completed');
    await superworker.conductor.settle({ cycle: 'c1', node: gate.id });
    const blockedCp = await superworker.conductor.next({ cycle: 'c1' });
    expect(actionOf(blockedCp)).toBe('stop_pipeline');
    if (blockedCp.action === 'stop_pipeline') {
      expect(blockedCp.reason).toContain('mode=checkpoint');
      expect(blockedCp.reason).toContain(`dag approve ${gate.id}`);
    }
    const advCp = await superworker.conductor.advance({ cycle: 'c1' });
    expect(advCp.pinned).toEqual([]);
    await superworker.ledger.dag.approve(gate.id);
    const afterApprove = await superworker.conductor.next({ cycle: 'c1' });
    expect(actionOf(afterApprove)).toBe('open_node');

    // 2. Shelved stop blocks pickNext & advance until dag.revive (or when_shelved=continue).
    await superworker.ledger.cycles.hold('c1', flaky.id);
    putSignal(root, 'c1', flaky.id, 'failed');
    await superworker.conductor.settle({ cycle: 'c1', node: flaky.id });
    const blockedShelved = await superworker.conductor.next({ cycle: 'c1' });
    expect(actionOf(blockedShelved)).toBe('stop_pipeline');
    if (blockedShelved.action === 'stop_pipeline') {
      expect(blockedShelved.reason).toContain('shelved');
      expect(blockedShelved.reason).toContain(`dag revive ${flaky.id}`);
    }
    await superworker.ledger.dag.revive(flaky.id);
    const afterRevive = await superworker.conductor.next({ cycle: 'c1' });
    expect(actionOf(afterRevive)).toBe('open_node');

    // 3. stop_after_nodes blocks pickNext & advance until raised or cleared.
    await superworker.ledger.cycles.setPolicy('c1', 'stop_after_nodes', 2);
    const blockedCap = await superworker.conductor.next({ cycle: 'c1' });
    expect(actionOf(blockedCap)).toBe('stop_pipeline');
    if (blockedCap.action === 'stop_pipeline') {
      expect(blockedCap.reason).toContain('stop_after_nodes=2');
    }
    await superworker.ledger.cycles.setPolicy('c1', 'stop_after_nodes', 'off');
    const afterUnset = await superworker.conductor.next({ cycle: 'c1' });
    expect(actionOf(afterUnset)).toBe('open_node');
    expect(extra.id).toBeTruthy();
  });
});

describe('planning: read only', () => {
  it('asked any number of times, the record directory does not lose a byte', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const slips = await superworker.ledger.dag.add({ title: 'slips' });
    const next = await superworker.ledger.dag.add({ title: 'next', mode: 'checkpoint' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.hold('c1', slips.id);
    putSignal(root, 'c1', slips.id, 'completed');
    const before = hashDirectory(join(root, '.superworker'));
    const plan = await open(root).conductor.next();
    await open(root).conductor.next({ after: slips.id });
    await open(root).conductor.next({ after: next.id, decision: 'stop', note: 'done for now' });
    expect(hashDirectory(join(root, '.superworker'))).toBe(before);
    // The ticket is already on disk and the node is not closed yet: that stable state reads as
    // "wait", and it offers the one command that closes it.
    expect(actionOf(plan)).toBe('wait');
    if (plan.action === 'wait') expect(plan.close_with).toContain(slips.id);
  });

  it('the query names a line and a closing rehearsal, and nothing that would make it write', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    const slips = await superworker.ledger.dag.add({ title: 'slips' });
    await superworker.ledger.cycles.create({ id: 'c1' });
    await superworker.ledger.cycles.hold('c1', slips.id);
    putSignal(root, 'c1', slips.id, 'completed');
    const before = hashDirectory(join(root, '.superworker'));
    const rehearsal = await superworker.conductor.next({ cycle: 'c1', after: slips.id });
    expect(rehearsal.cycle).toBe('c1');
    expect(hashDirectory(join(root, '.superworker'))).toBe(before);
  });

  it('a cycle with an empty subgraph reports why it picks nothing instead of claiming the DAG has no ready node left', async () => {
    const root = freshRoot();
    const superworker = open(root);
    await superworker.ledger.init();
    await superworker.ledger.dag.add({ title: 'unassigned work' });
    await superworker.ledger.cycles.create({ id: 'fresh-empty' });
    const freshPlan = await open(root).conductor.next({ cycle: 'fresh-empty' });
    expect(actionOf(freshPlan)).toBe('stop_pipeline');
    if (freshPlan.action === 'stop_pipeline') {
      expect(freshPlan.reason).toContain('cycle "fresh-empty" has no nodes in its subgraph');
      expect(freshPlan.reason).not.toContain('the DAG has no ready node left');
    }

    // Legacy cycle: no `nodes` key, non-empty `path` with an unfinished step (so it is not archived).
    const unfinished = await superworker.ledger.dag.add({ title: 'unfinished legacy step' });
    const statePath = join(root, '.superworker', 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { cycles: Array<Record<string, unknown>> };
    state.cycles.push({
      id: 'legacy-half',
      title: 'legacy half',
      holding: [],
      path: [{ node: unfinished.id, outcome: 'failed', at: '2026-01-01T00:00:00Z' }],
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    const legacyPlan = await open(root).conductor.next({ cycle: 'legacy-half' });
    expect(actionOf(legacyPlan)).toBe('stop_pipeline');
    if (legacyPlan.action === 'stop_pipeline') {
      expect(legacyPlan.reason).toContain('cycle "legacy-half" walked 1 step(s) but colors no nodes into its subgraph');
      expect(legacyPlan.reason).not.toContain('the DAG has no ready node left');
    }
  });
});

describe('corpus mechanism self-check: a corrupted plan expectation must go red', () => {
  it('with node_title in the plan changed, the replayer points at the first difference', async () => {
    const copy = mkdtempSync(join(tmpdir(), 'superworker-plan-selfcheck-'));
    try {
      cpSync(join(fixturesDir, 'plan-tie-stable-order'), join(copy, 'plan-tie-stable-order'), {
        recursive: true,
      });
      const expectedPath = join(copy, 'plan-tie-stable-order', 'expected', 'return.json');
      const original = readFileSync(expectedPath, 'utf8');
      const marker = '"node_title": "beta"';
      expect(original).toContain(marker);
      writeFileSync(expectedPath, original.replace(marker, '"node_title": "BETA"'), 'utf8');
      const result = await replayCase(join(copy, 'plan-tie-stable-order'));
      expect(result.ok).toBe(false);
      expect(result.problems.join('\n')).toContain('the first difference');
      expect(result.problems.join('\n')).toContain('return.json');
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});