import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { warningsOf } from '../src/conductor';
import type { DispatchReceipt } from '../src/conductor';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { readRelayFaults, recordRelayFault } from '../src/relay-faults';
import { makeLab, stageTicketedLine, type PluginLab } from './helpers/plugin-lab';
import { expectRecordUnchanged, recordBytes, walkTree } from './helpers/record-tree';
import { expectRefused } from './helpers/rejection';
import { makePristineRig, type PristineRig } from './helpers/pristine';
import { SLOW, SLOW_IT_TIMEOUT } from './helpers/slow';
import { makeTempRoots } from './helpers/temp-roots';

/**
 * The dispatch-and-close loop the way the engine really runs it: dispatch opens a session and comes
 * back with a receipt (prepare → hand the node to the executor → the claim `started` lands) — the
 * node's result is not in it. The result arrives later, from the worker, as a ticket this test files
 * through `conductor.handoff`; `close` settles that ticket (the result enters path, the hold is
 * released, the node takes one of its three states, the line stops or refills a slot).
 *
 * The cells here: all three verdict words end to end (completed / failed / stopped; `pending` is the
 * blocker a rerun leaves behind), the traces of a retry and of a resume from a breakpoint,
 * transactionality (records agree after an injected failure), the claim rule (`already_open` is not
 * an executor call, a claim that cannot be written throws instead of passing for success), and
 * warnings read back out (warningsOf). The whole stage sits in a temp project root; the engine
 * starts no process and touches no network.
 */

const roots = makeTempRoots();

/** The pristine template, built once for the whole file; every case's lab copies it in (`makePristineRig`). */
let pristine: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-execute-pristine-');
});

afterAll(() => {
  pristine.cleanup();
});

function freshLab(prefix: string): PluginLab {
  const lab = makeLab(prefix);
  pristine.copyInto(lab.root);
  roots.keep(lab.root);
  return lab;
}

afterEach(() => {
  roots.cleanup();
});

/** A line with a successor: A is depended on by B — once A is delivered B becomes ready and close refills the slot. */
async function stageTwoNodeLine(lab: PluginLab): Promise<{ a: string; b: string }> {
  // Both are this line's work: a in hand, b colored in and waiting on a.
  const { ids } = await stageTicketedLine(lab, { titles: ['first slot', 'second slot'], staged: (all) => ({ nodes: all }) });
  await lab.superworker.ledger.dag.link(ids[1]!, ids[0]!);
  return { a: ids[0]!, b: ids[1]! };
}

/** One server-side line with a single node in hand. */
async function stageOneNodeLine(lab: PluginLab, title = 'the only slot'): Promise<string> {
  return (await stageTicketedLine(lab, { titles: [title] })).ids[0]!;
}

/**
 * Every file under `.superworker`, keyed by relative path, with its bytes and its modification time: a call
 * that writes nothing has to leave this exactly as it was. The dispatch papers live under
 * `.superworker/meta/`, which is why a plain hash of the records would not be enough here.
 */
function treeSnapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  walkTree(join(root, '.superworker'), (entry) => {
    if (entry.directory) out.set(`${entry.rel}/`, 'dir');
    else out.set(entry.rel, `${statSync(entry.full).mtimeMs}|${readFileSync(entry.full, 'utf8')}`);
  });
  return out;
}

/** The claim marker of one cell: `<record>/meta/launch/<line>/<node>/started`. */
function markerOf(root: string, cycle: string, node: string): string {
  return join(root, '.superworker', 'meta', 'launch', cycle, node, 'started');
}

/** The in-flight placeholder of one cell: `<record>/meta/launch/<line>/<node>/dispatching`. */
function dispatchingOf(root: string, cycle: string, node: string): string {
  return join(root, '.superworker', 'meta', 'launch', cycle, node, 'dispatching');
}

/** The pid of a process that has already exited: the stand-in for a dispatcher that died mid-flight. */
function deadPid(): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore', windowsHide: true });
    child.on('exit', () => resolve(child.pid!));
    child.on('error', reject);
  });
}

/** The prompt of one cell: `<record>/meta/launch/<line>/<node>/prompt.txt`. */
function promptOf(root: string, cycle: string, node: string): string {
  return join(root, '.superworker', 'meta', 'launch', cycle, node, 'prompt.txt');
}

describe('naming a cell by its short prefix: one resolved id everywhere', () => {
  it('dispatch by prefix opens the session the full id opens, and the claim spells the full id', async () => {
    const lab = freshLab('superworker-execute-prefix-');
    const a = await stageOneNodeLine(lab, 'prefix cell');
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    const receipt = await superworker.conductor.dispatch({ cycle: 'c1', node: a.slice(0, 8) });
    expect(receipt.action).toBe('opened');
    expect(receipt.node_id).toBe(a);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(true);
    expect(sim.dispatched).toEqual([
      { cycle: 'c1', node: a, role: 'execute', prompt: `/sw-conduct ${a} [pipeline]\n` },
    ]);
  });

  it('settle by prefix settles the held node (the gate reads the resolved id)', async () => {
    const lab = freshLab('superworker-execute-prefix-');
    const a = await stageOneNodeLine(lab, 'prefix settle');
    const superworker = open(lab.root);
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'completed', summary: 'done', outputs: {} });
    const settled = await superworker.conductor.settle({ cycle: 'c1', node: a.slice(0, 8) });
    expect(settled.path[0]).toMatchObject({ node: a, result: 'completed' });
  });
});

describe('the relay-fault wash: the settle names the node it actually closed', () => {
  it('close without a named node washes the fault of the node the settle really settled', async () => {
    const lab = freshLab('superworker-execute-faultwash-');
    const a = await stageOneNodeLine(lab, 'faulty slot');
    await recordRelayFault(lab.root, { node: a, cycle: 'c1', code: 'dispatch-failed', detail: 'boom', source: 'advance' });
    const superworker = open(lab.root, { executor: new SimulatedExecutor() });
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'completed', summary: 'done', outputs: {} });
    await superworker.conductor.close({ cycle: 'c1' });
    expect(await readRelayFaults(lab.root)).toEqual({});
  });
});

describe('the loop: a completed ticket end to end (the slot is refilled and the line keeps going)', () => {
  it('dispatch → the test files the ticket → close: the result enters path, the hold passes to the successor, the line stays in service', async () => {
    const lab = freshLab('superworker-execute-');
    const { a, b } = await stageTwoNodeLine(lab);
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    // The dispatch: the receipt says a session is open, not how the work went (the receipt and the
    // request body are the executor seam's own pins in executor.test.ts).
    await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(existsSync(join(lab.root, '.superworker', 'nodes', a, 'run.md'))).toBe(true);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(true);
    expect(existsSync(join(lab.root, '.superworker', 'signals', 'c1', `${a}.json`))).toBe(false);
    expect((await superworker.ledger.dag.get(a))!.status).toBe('todo');

    // The worker's result arrives as a ticket: six keys, a fixed shape; a second ticket for the same cell replaces the whole file.
    const ticket = await superworker.conductor.handoff({
      cycle: 'c1',
      node: a,
      status: 'completed',
      summary: 'the slot is done',
      outputs: { deliverable: '.superworker/nodes/x/sw-conduct.md' },
    });
    expect(Object.keys(ticket)).toEqual(['cycle', 'node', 'status', 'summary', 'outputs', 'timestamp']);
    expect(readFileSync(join(lab.root, '.superworker', 'signals', 'c1', `${a}.json`), 'utf8')).toContain('the slot is done');

    const settled = await superworker.conductor.close({ cycle: 'c1', node: a });
    expect(settled.holding.map((item) => item.id)).toEqual([b]);
    expect(settled.path).toHaveLength(1);
    expect(settled.path[0]).toMatchObject({ node: a, result: 'completed' });
    expect(settled.status).toBe('active');
    const nodeA = await superworker.ledger.dag.get(a);
    expect(nodeA!.status).toBe('completed');
    expect(typeof nodeA!.completed_at).toBe('string');
    // The loop closes: the next slot is in hand and no session has opened, so the plan answers that it should be dispatched.
    const plan = await superworker.conductor.next({ cycle: 'c1' });
    expect(plan.action).toBe('dispatch');
    if (plan.action === 'dispatch') expect(plan.node_id).toBe(b);
  });
});

describe('the loop: failed / stopped tickets end to end (shelved, and the line stops until a person comes)', () => {
  it.each(['failed', 'stopped'] as const)('%s: path records the result, the node lands on shelved, and no next node is pinned', async (status) => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'slips');
    const superworker = open(lab.root, { executor: new SimulatedExecutor() });

    expect((await superworker.conductor.dispatch({ cycle: 'c1' })).action).toBe('opened');
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status, summary: 'handed over nothing', outputs: {} });
    const settled = await superworker.conductor.close({ cycle: 'c1' });
    expect(settled.path[0]).toMatchObject({ node: a, result: status });
    expect(settled.holding).toEqual([]);
    expect((await superworker.ledger.dag.get(a))!.status).toBe('shelved');
    expect((await superworker.ledger.dag.get(a))!.completed_at).toBeUndefined();
  });

  it('when_shelved=continue: the slot is refilled even with nothing delivered, and the line keeps going (the node stays shelved)', async () => {
    const lab = freshLab('superworker-execute-');
    // The successor does not depend on the failed slot: a not being delivered does not keep b from being ready, so the line's continue policy can refill it.
    const a = (await lab.superworker.ledger.dag.add({ title: 'slips' })).id;
    const b = (await lab.superworker.ledger.dag.add({ title: 'independent next' })).id;
    lab.cycle('c1', [a], [a, b]);
    await lab.superworker.ledger.cycles.setPolicy('c1', 'when_shelved', 'continue');
    const superworker = open(lab.root, { executor: new SimulatedExecutor() });
    await superworker.conductor.dispatch({ cycle: 'c1' });
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'failed', summary: 'nothing', outputs: {} });
    const settled = await superworker.conductor.close({ cycle: 'c1' });
    expect(settled.holding.map((item) => item.id)).toEqual([b]);
    expect((await superworker.ledger.dag.get(a))!.status).toBe('shelved');
    expect((await superworker.ledger.dag.get(b))!.status).toBe('todo');
  });
});

describe('blockers and reruns: pending counts as a blocker, and the traces a rerun leaves', () => {
  it('a pending left by a rerun: close refuses it (nothing_to_settle) and not a byte moves; the plan answers wait', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'retry me');
    const superworker = open(lab.root, { executor: new SimulatedExecutor() });
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'failed', summary: 'first run', outputs: {} });
    const statePath = join(lab.root, '.superworker', 'state.json');
    const stateBefore = recordBytes(statePath);

    // Rerun: the old ticket is taken away and pending is written over it (the line book is untouched); pending is a blocker.
    await superworker.ledger.cycles.retry('c1', a);
    expectRecordUnchanged(statePath, stateBefore);
    const signal = JSON.parse(readFileSync(join(lab.root, '.superworker', 'signals', 'c1', `${a}.json`), 'utf8')) as { status: string };
    expect(signal.status).toBe('pending');

    await expectRefused(superworker.conductor.close({ cycle: 'c1' }), 'nothing_to_settle');
    expectRecordUnchanged(statePath, stateBefore);

    const plan = await superworker.conductor.next({ cycle: 'c1' });
    expect(plan.action).toBe('wait');
    // A dispatch does not pass a blocker either: the plan does not answer dispatch, and preparation refuses on the spot.
    await expect(superworker.conductor.dispatch({ cycle: 'c1' })).rejects.toThrow(/wait/);
  });

  it('no ticket yet (a breakpoint): close refuses; with the ticket down but the line unsettled (the trace of a resume) the plan points at the settle command', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'in flight');
    const superworker = open(lab.root, { executor: new SimulatedExecutor() });

    await superworker.conductor.dispatch({ cycle: 'c1' });
    // The session is out and no ticket is in: the plan waits for a ticket (sessionsWait), and close has nothing to settle.
    const planWhileFlying = await superworker.conductor.next({ cycle: 'c1' });
    expect(planWhileFlying.action).toBe('wait');
    await expect(superworker.conductor.close({ cycle: 'c1' })).rejects.toThrow(/nothing to settle/i);

    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'completed', summary: 'done', outputs: {} });
    const planTicketed = await superworker.conductor.next({ cycle: 'c1' });
    expect(planTicketed.action).toBe('wait');
    if (planTicketed.action === 'wait') {
      expect(planTicketed.close_with).toBe(`settle ${a}`);
    }
    const settled = await superworker.conductor.close({ cycle: 'c1' });
    expect(settled.path[0]).toMatchObject({ node: a, result: 'completed' });
  });

  it('the whole chain of a retry: revive → retry (a pending mark) → hold → blocker → a second ticket → path keeps two steps', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'redone slot');
    const superworker = open(lab.root, { executor: new SimulatedExecutor() });

    await superworker.conductor.dispatch({ cycle: 'c1' });
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'failed', summary: 'first run produced nothing', outputs: {} });
    await superworker.conductor.close({ cycle: 'c1' });
    expect((await superworker.ledger.dag.get(a))!.status).toBe('shelved');

    // Rerun: the node goes back to todo, the ticket becomes the pending rerun mark, and the hold is taken up again.
    await superworker.ledger.dag.revive(a);
    await superworker.ledger.cycles.retry('c1', a);
    await superworker.ledger.cycles.hold('c1', a);

    // pending is a blocker: the line cannot be settled; the second ticket is legal (it replaces the whole file) and settling records the second step.
    await expect(superworker.conductor.close({ cycle: 'c1' })).rejects.toThrow(/nothing to settle/i);
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'completed', summary: 'the redo delivered', outputs: {} });
    const settled = await superworker.conductor.close({ cycle: 'c1' });
    expect(settled.path.map((step) => step.result)).toEqual(['failed', 'completed']);
    expect(settled.holding).toEqual([]);
    expect((await superworker.ledger.dag.get(a))!.status).toBe('completed');
  });
});

describe('the claim: one session per cell, and a claim that cannot be written never passes for success', () => {
  it('already_open: the second dispatch of the same cell calls no executor and writes not a byte', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'first slot');
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    const first = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(first.action).toBe('opened');
    expect(first.session).toEqual({ sessionId: 'sess-1' });
    const before = treeSnapshot(lab.root);

    // The claim is on disk, so this cell is in flight already: the answer says so, and nothing else happens.
    const second = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(second).toEqual({
      action: 'already_open',
      cycle: 'c1',
      node_id: a,
      node_title: 'first slot',
      prompt: promptOf(lab.root, 'c1', a),
      prompt_text: `/sw-conduct ${a} [pipeline]\n`,
    });
    expect(second.session).toBeUndefined();
    expect(sim.dispatched).toHaveLength(1);
    expect(treeSnapshot(lab.root)).toEqual(before);
  });

  it.skipIf(!SLOW)('a claim that cannot be written throws, names the session id, and says a redispatch would open a second session', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'stamp blocked');
    const sim = new SimulatedExecutor(() => {
      // The injection lands exactly in the real timing seam: dispatch preparation has passed (it lets
      // the call through only with the claim absent), the request has gone to the executor, and the
      // claim is not written yet. At the instant the executor answers, the claim's landing spot is
      // occupied by a directory, so the atomic write cannot land on it (rename must blow up).
      mkdirSync(markerOf(lab.root, 'c1', a), { recursive: true });
      return 'open';
    });
    const superworker = open(lab.root, { executor: sim });

    let caught: unknown;
    try {
      await superworker.conductor.dispatch({ cycle: 'c1' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toContain('sess-1');
    expect(message).toContain('started');
    expect(message).toContain('claim');
    expect(message).toContain('second session');
    expect(existsSync(dispatchingOf(lab.root, 'c1', a))).toBe(false);
    expect(sim.dispatched).toEqual([
      { cycle: 'c1', node: a, role: 'execute', prompt: `/sw-conduct ${a} [pipeline]\n` },
    ]);
  });

  it('a receiver can settle and advance before the opener replies, without reviving the settled cell', async () => {
    const lab = freshLab('superworker-fast-settle-');
    const { a, b } = await stageTwoNodeLine(lab);
    const sim = new SimulatedExecutor();
    const receiver = open(lab.root, { executor: sim });
    const target = { cycle: 'c1', node: a };
    const sender = open(lab.root, {
      executor: {
        async dispatch() {
          expect(existsSync(dispatchingOf(lab.root, 'c1', a))).toBe(true);
          expect((await receiver.conductor.dispatch(target)).action).toBe('already_open');
          await receiver.conductor.handoff({ ...target, status: 'completed', summary: 'done' });
          await receiver.conductor.settle(target);
          await receiver.conductor.advance({ cycle: 'c1' });
          await recordRelayFault(lab.root, { ...target, code: 'later', source: 'relay' });
          return { sessionId: 'first' };
        },
      },
    });

    expect(await sender.conductor.dispatch(target)).toMatchObject({ action: 'opened', session: { sessionId: 'first' } });
    expect(existsSync(dispatchingOf(lab.root, 'c1', a))).toBe(false);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(false);
    expect((await readRelayFaults(lab.root))[a]?.code).toBe('later');
    expect(await sender.conductor.startedHolding({ cycle: 'c1' })).toEqual([b]);
    // A concurrent advance may still be walking an older plan with A on its dispatch list.
    expect((await receiver.conductor.dispatchPreview(target)).ready).toBe(false);
    expect((await receiver.conductor.dispatch(target)).action).toBe('already_open');
    expect(sim.dispatched.map((request) => request.node)).toEqual([b]);
  });

  it('an advance skips siblings already settled by the receiving host before the first reply', async () => {
    const lab = freshLab('superworker-fast-wave-');
    const { conductor, ledger } = lab.superworker;
    const a = (await ledger.dag.add({ title: 'first' })).id;
    const b = (await ledger.dag.add({ title: 'second' })).id;
    await ledger.cycles.start({ id: 'c1', nodes: [a, b], parallel: 2 });
    const calls: string[] = [];
    const sender = open(lab.root, {
      executor: {
        async dispatch({ node }) {
          calls.push(node!);
          await conductor.handoff({ cycle: 'c1', node, status: 'completed', summary: 'done' });
          await conductor.settle({ cycle: 'c1', node });
          await sender.conductor.advance({ cycle: 'c1' });
          return { sessionId: node };
        },
      },
    });
    const receipt = await sender.conductor.advance({ cycle: 'c1' });
    expect(receipt.failures).toBeUndefined();
    expect(calls.sort()).toEqual([a, b].sort());
    expect((await ledger.cycles.show('c1')).holding).toEqual([]);
    expect(await readRelayFaults(lab.root)).toEqual({});
  });

  it('a reopened hold on the same node cannot inherit the previous dispatch receipt', async () => {
    const lab = freshLab('superworker-fast-retry-');
    const a = await stageOneNodeLine(lab);
    const target = { cycle: 'c1', node: a };
    const { conductor, ledger } = lab.superworker;
    const sender = open(lab.root, {
      executor: {
        async dispatch() {
          await conductor.handoff({ ...target, status: 'failed', summary: 'retry' });
          await conductor.settle(target);
          await ledger.cycles.retry('c1', a, { drop: true });
          await ledger.cycles.hold('c1', a);
          return { sessionId: 'old' };
        },
      },
    });
    expect((await sender.conductor.dispatch(target)).action).toBe('opened');
    expect(await conductor.startedHolding({ cycle: 'c1' })).toEqual([]);
    const retry = open(lab.root, { executor: new SimulatedExecutor() });
    expect((await retry.conductor.dispatch(target)).action).toBe('opened');
  });

  it('a sibling settling leaves this opening valid and the pending send clears on success', async () => {
    const lab = freshLab('superworker-parallel-settle-');
    const a = await stageOneNodeLine(lab);
    const { conductor, ledger } = lab.superworker;
    const b = (await ledger.dag.add({ title: 'parallel sibling' })).id;
    await ledger.cycles.hold('c1', b);
    const target = { cycle: 'c1', node: a };
    const sender = open(lab.root, {
      executor: {
        async dispatch() {
          await conductor.handoff({ cycle: 'c1', node: b, status: 'completed', summary: 'done' });
          await conductor.settle({ cycle: 'c1', node: b });
          await recordRelayFault(lab.root, { ...target, code: 'codex-sending', source: 'advance', host: 'codex' });
          return { sessionId: 'first' };
        },
      },
    });
    expect((await sender.conductor.dispatch(target)).action).toBe('opened');
    expect(await conductor.startedHolding({ cycle: 'c1' })).toEqual([a]);
    expect(await readRelayFaults(lab.root)).toEqual({});
  });

  it('a vanished placeholder on a live hold reports the already opened session', async () => {
    const lab = freshLab('superworker-lost-claim-');
    const a = await stageOneNodeLine(lab);
    const executor = new SimulatedExecutor(() => {
      unlinkSync(dispatchingOf(lab.root, 'c1', a));
      return 'open';
    });
    await expect(open(lab.root, { executor }).conductor.dispatch({ cycle: 'c1' })).rejects.toThrow('sess-1');
  });

  it.each(['opened', 'failed'])('a late %s dispatch leaves a replacement placeholder intact', async (outcome) => {
    const lab = freshLab('superworker-replaced-claim-');
    const a = await stageOneNodeLine(lab);
    const placeholder = dispatchingOf(lab.root, 'c1', a);
    const replacement = `${process.pid} dispatching replacement\n`;
    const sender = open(lab.root, {
      executor: {
        async dispatch() {
          writeFileSync(placeholder, replacement);
          await recordRelayFault(lab.root, { cycle: 'c1', node: a, code: 'replacement', source: 'relay' });
          if (outcome === 'failed') throw new Error('open failed');
          return { sessionId: 'old' };
        },
      },
    });
    const receipt = sender.conductor.dispatch({ cycle: 'c1' });
    if (outcome === 'failed') await expect(receipt).rejects.toThrow('open failed');
    else expect((await receipt).action).toBe('opened');
    expect(readFileSync(placeholder, 'utf8')).toBe(replacement);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(false);
    expect((await readRelayFaults(lab.root))[a]?.code).toBe('replacement');
  });

  it('a never-settling executor cannot block already_open: the second call returns without waiting', async () => {
    const lab = freshLab('superworker-execute-');
    await stageOneNodeLine(lab, 'still running');
    // The session of an earlier dispatch is out: its claim is on disk, and the executor that opened it
    // is gone (a process that went away, a promise that never settles — the engine cannot tell).
    const opener = open(lab.root, { executor: new SimulatedExecutor() });
    expect((await opener.conductor.dispatch({ cycle: 'c1' })).action).toBe('opened');

    const hanging = new SimulatedExecutor('hang');
    const superworker = open(lab.root, { executor: hanging });
    // The bound is a failure sentinel, not a poll: the expected answer is a resolved promise, so there
    // is no event to hang on — if the hanging executor were consulted, this call would never settle.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const guard = new Promise<'blocked'>((resolve) => {
      timer = setTimeout(() => resolve('blocked'), 500);
    });
    try {
      const answer = await Promise.race([superworker.conductor.dispatch({ cycle: 'c1' }), guard]);
      expect(answer).not.toBe('blocked');
      expect((answer as DispatchReceipt).action).toBe('already_open');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    // The hanging executor was never consulted: an open session is read off the claim, not off the executor.
    expect(hanging.dispatched).toEqual([]);
  });

  it('a dispatch already in flight (its placeholder on disk): the second call opens no session and answers already_open', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'mid-flight cell');
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });
    // Another dispatch is mid-flight: it won the claim (its placeholder under the cell's launch
    // directory) and has not landed its `started` claim yet. On a reading alone both callers see
    // an unstarted cell — the placeholder is what keeps the second session from opening.
    mkdirSync(join(lab.root, '.superworker', 'meta', 'launch', 'c1', a), { recursive: true });
    writeFileSync(dispatchingOf(lab.root, 'c1', a), `${process.pid} dispatching\n`);

    const answer = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(answer.action).toBe('already_open');
    expect(answer.session).toBeUndefined();
    expect(sim.dispatched).toEqual([]);
    // The loser writes no claim of its own, and the placeholder it found is not consumed.
    expect(existsSync(dispatchingOf(lab.root, 'c1', a))).toBe(true);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(false);
  });

  it('two dispatches race on one unstarted cell: exactly one opens a session, the loser answers already_open', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'raced cell');
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });
    const answers = await Promise.all([
      superworker.conductor.dispatch({ cycle: 'c1' }),
      superworker.conductor.dispatch({ cycle: 'c1' }),
    ]);
    expect(answers.map((answer) => answer.action).sort()).toEqual(['already_open', 'opened']);
    // The executor was consulted once: one session, not two.
    expect(sim.dispatched).toHaveLength(1);
    // The winner's claim is on disk and no in-flight placeholder is left behind.
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(true);
    expect(existsSync(dispatchingOf(lab.root, 'c1', a))).toBe(false);
  });

  it.skipIf(!SLOW)('a placeholder whose dispatcher died mid-flight is reclaimed: the cell dispatches instead of staying already_open', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const lab = freshLab('superworker-execute-crash-');
    const a = await stageOneNodeLine(lab, 'crashed mid-flight cell');
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });
    // The dispatcher won the placeholder and died before its claim landed: the file names a pid
    // this machine no longer finds — the stale reading a dead holder gets under the engine's own
    // lock recovery convention — so the next claim takes the placeholder back and opens the cell
    // instead of leaving it to a hand-deleted file.
    mkdirSync(join(lab.root, '.superworker', 'meta', 'launch', 'c1', a), { recursive: true });
    writeFileSync(dispatchingOf(lab.root, 'c1', a), `${await deadPid()} dispatching 2020-01-01T00:00:00Z\n`);

    const answer = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(answer.action).toBe('opened');
    expect(sim.dispatched).toHaveLength(1);
    expect(existsSync(dispatchingOf(lab.root, 'c1', a))).toBe(false);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(true);
  });
});

describe('the two gates and naming', () => {
  it('close naming a node the line does not hold: not_holding, and nothing moved', async () => {
    const lab = freshLab('superworker-execute-');
    const a = (await lab.superworker.ledger.dag.add({ title: 'held' })).id;
    const stranger = (await lab.superworker.ledger.dag.add({ title: 'not held' })).id;
    lab.cycle('c1', [a]);
    const superworker = open(lab.root);
    const statePath = join(lab.root, '.superworker', 'state.json');
    const stateBefore = recordBytes(statePath);
    await expectRefused(superworker.conductor.close({ cycle: 'c1', node: stranger }), 'not_holding');
    expectRecordUnchanged(statePath, stateBefore);
  });

  it('handoff naming a node the line does not hold: not_holding, and no ticket is written', async () => {
    const lab = freshLab('superworker-execute-');
    const a = (await lab.superworker.ledger.dag.add({ title: 'held' })).id;
    const stranger = (await lab.superworker.ledger.dag.add({ title: 'elsewhere' })).id;
    lab.cycle('c1', [a]);
    const superworker = open(lab.root);
    await expectRefused(
      superworker.conductor.handoff({ cycle: 'c1', node: stranger, status: 'completed', summary: 'x', outputs: {} }),
      'not_holding',
    );
    expect(existsSync(join(lab.root, '.superworker', 'signals', 'c1', `${stranger}.json`))).toBe(false);
  });

  it('handoff does not take pending: the verdict vocabulary has three words, and pending is the mark a rerun verb leaves', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'held');
    const superworker = open(lab.root);
    await expect(
      superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'pending' as never, summary: 'x', outputs: {} }),
    ).rejects.toThrow(/status must be one of/);
  });

  it('handoff by a short id: the claim gate resolves like dispatch and settle, and the ticket lands under the full id', async () => {
    const lab = freshLab('superworker-execute-prefix-');
    const a = await stageOneNodeLine(lab, 'short cited');
    const superworker = open(lab.root);
    const ticket = await superworker.conductor.handoff({
      cycle: 'c1',
      node: a.slice(0, 8),
      status: 'completed',
      summary: 'done',
      outputs: {},
    });
    expect(ticket.node).toBe(a);
    expect(existsSync(join(lab.root, '.superworker', 'signals', 'c1', `${a}.json`))).toBe(true);
    expect(existsSync(join(lab.root, '.superworker', 'signals', 'c1', `${a.slice(0, 8)}.json`))).toBe(false);
  });
});

describe('transactionality: records agree after an injected failure', () => {
  it('the executor throws: no session opens, no claim lands and no record moves (the prepared material is still there, so the same cell can be dispatched again)', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'doomed slot');
    const sim = new SimulatedExecutor('throw');
    const superworker = open(lab.root, { executor: sim });
    const before = [
      recordBytes(join(lab.root, '.superworker', 'state.json')),
      recordBytes(join(lab.root, '.superworker', 'ideas.json')),
    ];
    await expect(superworker.conductor.dispatch({ cycle: 'c1' })).rejects.toThrow('opened no session');
    expectRecordUnchanged(
      [join(lab.root, '.superworker', 'state.json'), join(lab.root, '.superworker', 'ideas.json')],
      before,
    );
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(false);
    // The prepared material (the prompt) is already down: exactly what a person needs to dispatch the same cell again.
    expect(existsSync(promptOf(lab.root, 'c1', a))).toBe(true);
  });

  // The injection leans on the Windows read-only attribute: there a read-only target stops the atomic
  // write (it lands by rename). On a POSIX host rename only asks the directory for permission, so a
  // read-only ideas.json does not stop the write, and a read-only directory stops the state write
  // first — the failure this case needs cannot be placed between the two writes. The transaction it
  // pins is platform-neutral; the lever is not.
  it.skipIf(!SLOW || process.platform !== 'win32')('a failure in the middle of settling: the snapshot is put back and state.json keeps no half record', { timeout: SLOW_IT_TIMEOUT }, async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'half-settle');
    const superworker = open(lab.root);
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'completed', summary: 'done', outputs: {} });
    const before = [
      recordBytes(join(lab.root, '.superworker', 'state.json')),
      recordBytes(join(lab.root, '.superworker', 'ideas.json')),
    ];
    // The graph-marking step cannot write (ideas.json is read-only): the step is recorded and marking blows up — close rolls back as a whole.
    const ideasPath = join(lab.root, '.superworker', 'ideas.json');
    chmodSync(ideasPath, 0o444);
    try {
      await expect(superworker.conductor.close({ cycle: 'c1' })).rejects.toThrow();
      expectRecordUnchanged(
        [join(lab.root, '.superworker', 'state.json'), join(lab.root, '.superworker', 'ideas.json')],
        before,
      );
    } finally {
      chmodSync(ideasPath, 0o666);
    }
    // Settle it as usual once the permission is back: the transaction put the records where they were, so this slot settles as before.
    const settled = await superworker.conductor.close({ cycle: 'c1' });
    expect(settled.path[0]).toMatchObject({ node: a, result: 'completed' });
  });
});

describe('reading warnings out: warningsOf reads the WARNING attached to the returned value', () => {
  it('settling: a broken plugin folds into a warning and the main path carries on (settling and the good plugins still do their work)', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'held');
    lab.plugin('thrower', {
      name: 'thrower',
      summary: 'a close plugin that always fails',
      timing: 'close',
      action: 'insert',
    }, {
      'impl.mjs': 'export function offer() { throw new Error("boom"); }\n',
    });
    const superworker = open(lab.root);
    await superworker.conductor.handoff({ cycle: 'c1', node: a, status: 'completed', summary: 'done', outputs: {} });
    const settled = await superworker.conductor.close({ cycle: 'c1' });
    expect(settled.path[0]).toMatchObject({ node: a, result: 'completed' });
    const warnings = warningsOf(settled);
    expect(warnings.join('\n')).toContain('WARNING: plugin thrower failed');
    expect(warnings.join('\n')).toContain('boom');
  });

  it('dispatch: a broken gate on a green path folds into a warning and the receipt comes back as usual', async () => {
    const lab = freshLab('superworker-execute-');
    const a = await stageOneNodeLine(lab, 'held');
    lab.plugin('doorless', {
      name: 'doorless',
      summary: 'declares a dispatch gate but ships no check()',
      timing: 'dispatch',
      action: 'block',
    }, { 'impl.mjs': 'export const nothing = 1;\n' });
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });
    const receipt = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(receipt.action).toBe('opened');
    expect(receipt.node_id).toBe(a);
    expect(warningsOf(receipt).join('\n')).toContain('WARNING: plugin doorless has no check()');
  });
});

describe('retry and the claim: the ticket a rerun leaves, and what a dead session needs', () => {
  it('the default retry keeps the claim; `drop` clears the ticket and the claim so the cell opens again', async () => {
    const lab = freshLab('superworker-retry-claim-');
    const a = await stageOneNodeLine(lab);
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(true);

    // The default rerun rewrites the ticket as pending and leaves the claim: the session that took this
    // cell on is still out, so a second dispatch answers `already_open` without calling the executor.
    await superworker.ledger.cycles.retry('c1');
    expect(readFileSync(join(lab.root, '.superworker', 'signals', 'c1', `${a}.json`), 'utf8')).toContain('"pending"');
    const again = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(again.action).toBe('already_open');
    expect(sim.dispatched).toHaveLength(1);

    // `drop` is the rerun a dead session needs: the pending ticket and the claim both go, so the cell can
    // be handed to a fresh session instead of being stranded between "waiting" and "already open".
    await superworker.ledger.cycles.retry('c1', a, { drop: true });
    expect(existsSync(join(lab.root, '.superworker', 'signals', 'c1', `${a}.json`))).toBe(false);
    expect(existsSync(markerOf(lab.root, 'c1', a))).toBe(false);
    const opened = await superworker.conductor.dispatch({ cycle: 'c1' });
    expect(opened.action).toBe('opened');
    expect(sim.dispatched).toHaveLength(2);
  });
});

describe('the unnamed line with two running lines: a refusal that names them, never a silent first pick', () => {
  it('two lines holding nodes and no name: dispatch refuses with cycle_not_found naming both, and no session opens', async () => {
    const lab = freshLab('superworker-execute-');
    const n1 = (await lab.superworker.ledger.dag.add({ title: 'work for first' })).id;
    const n2 = (await lab.superworker.ledger.dag.add({ title: 'work for second' })).id;
    await lab.superworker.ledger.cycles.create({ id: 'first' });
    await lab.superworker.ledger.cycles.create({ id: 'second' });
    await lab.superworker.ledger.cycles.hold('first', n1);
    await lab.superworker.ledger.cycles.hold('second', n2);
    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    const refusal = await expectRefused(superworker.conductor.dispatch({}), 'cycle_not_found');
    expect(refusal.message).toContain('several running cycles');
    expect(refusal.message).toContain('first');
    expect(refusal.message).toContain('second');
    expect(sim.dispatched).toHaveLength(0);
    expect(existsSync(join(lab.root, '.superworker', 'meta', 'launch', 'first', n1, 'prompt.txt'))).toBe(false);
    expect(existsSync(markerOf(lab.root, 'first', n1))).toBe(false);
  });
});

describe('host inheritance: call > node > cycle > project > unset', () => {
  it('resolves host through config layers and forwards it on dispatchPreview, dispatch, and advance', async () => {
    const lab = freshLab('superworker-host-chain-');
    const nProject = (await lab.superworker.ledger.dag.add({ title: 'inherits project', mode: 'auto' })).id;
    const nCycle = (await lab.superworker.ledger.dag.add({ title: 'inherits cycle', mode: 'auto' })).id;
    const nNode = (await lab.superworker.ledger.dag.add({ title: 'overrides at node', mode: 'auto' })).id;
    await lab.superworker.ledger.cycles.create({ id: 'c1', nodes: [nProject, nCycle, nNode] });
    await lab.superworker.ledger.cycles.setPolicy('c1', 'parallel', 3);

    const sim = new SimulatedExecutor();
    const superworker = open(lab.root, { executor: sim });

    // Unset everywhere: preview carries no host.
    await superworker.ledger.cycles.hold('c1', nProject);
    expect((await superworker.conductor.dispatchPreview({ cycle: 'c1', node: nProject })).host).toBeUndefined();

    // The project layer states no host: a repository travels to machines that may not run that harness,
    // so "where this project's work goes" is the machine's own dispatch switch, not a file in the repo.
    await expect(superworker.config.set('host', 'dsh', { project: true })).rejects.toThrow('does not take the project layer');
    expect((await superworker.conductor.dispatchPreview({ cycle: 'c1', node: nProject })).host).toBeUndefined();

    // Cycle < node < call.
    await superworker.ledger.cycles.hold('c1', nCycle);
    await superworker.config.set('host', 'antigravity', { cycle: 'c1' });
    expect((await superworker.conductor.dispatchPreview({ cycle: 'c1', node: nCycle })).host).toBe('antigravity');

    await superworker.ledger.cycles.hold('c1', nNode);
    await superworker.config.set('host', 'dsh', { node: nNode });
    expect((await superworker.conductor.dispatchPreview({ cycle: 'c1', node: nNode })).host).toBe('dsh');
    expect((await superworker.conductor.dispatchPreview({ cycle: 'c1', node: nNode, host: 'antigravity' })).host).toBe('antigravity');

    // Clearing the cycle leaves nProject and nCycle unset, while nNode keeps its own override.
    await superworker.config.unset('host', { cycle: 'c1' });
    expect((await superworker.conductor.dispatchPreview({ cycle: 'c1', node: nProject })).host).toBeUndefined();

    await superworker.config.set('host', 'antigravity', { cycle: 'c1' });
    await superworker.conductor.advance({ cycle: 'c1' });
    expect(sim.dispatched).toHaveLength(3);
    const byNode = new Map(sim.dispatched.map((req) => [req.node, req.host]));
    expect(byNode.get(nProject)).toBe('antigravity');
    expect(byNode.get(nCycle)).toBe('antigravity');
    expect(byNode.get(nNode)).toBe('dsh');
  });
});
