import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isRecordError } from '../src/errors';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * The cycle command surface: creating, starting, coloring, pause/resume, claim exclusion, path and
 * retry, cycle-level policy. Only invariants are locked — a refusal that should happen has a reason
 * (parallel cap, nothing ready, claim and coloring exclusivity), the timestamps that should move
 * move, and the derived states (pointer, pause, archive) land only where the spec says.
 */

let root: string;
let superworker: ReturnType<typeof open>;

/** The seconds-form timestamp: 2026-…T…:…:…Z. */
const SECONDS_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

/** The pristine template, built once for the whole file; every case copies it in (`makePristineRig`). */
let pristine: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-cycle-cmd-pristine-');
});

beforeEach(() => {
  root = pristine.fresh('superworker-cycle-cmd-');
  superworker = open(root);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  superworker = undefined!;
});

afterAll(() => {
  pristine.cleanup();
});

async function addNode(title: string, options: { mode?: 'auto' | 'checkpoint' | 'manual'; dependsOn?: string } = {}) {
  const node = await superworker.ledger.dag.add({ title, mode: options.mode });
  if (options.dependsOn !== undefined) {
    await superworker.ledger.dag.link(node.id, options.dependsOn);
  }
  return node;
}

describe('create: making a cycle', () => {
  it('a cycle carries no kind any more: the key is retired, and only what was stated lands', async () => {
    const plain = await superworker.ledger.cycles.create({ id: 'main' });
    expect(plain.nodes).toBeUndefined();
    expect(plain.holding).toEqual([]);
    expect('kind' in plain).toBe(false);
    // Creating never writes one, and a record an older hand wrote still carrying one reads as
    // usual: the retired word rides through the view as data, and the on-disk bytes keep it —
    // a read neither throws nor takes it out of the record.
    const statePath = join(root, '.superworker', 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.cycles[0].kind = 'legacy';
    writeFileSync(statePath, JSON.stringify(state, null, 2));

    const shown = await superworker.ledger.cycles.show('main');
    expect(shown.kind).toBe('legacy');
    expect((await superworker.ledger.cycles.policies('main')).when_shelved).toBe('stop');
    expect(JSON.parse(readFileSync(statePath, 'utf8')).cycles[0].kind).toBe('legacy');
    const second = await superworker.ledger.cycles.create({ id: 'second' });
    expect('kind' in second).toBe(false);
  });

  it('a duplicate name is refused; creating a second cycle succeeds directly without any gate', async () => {
    await superworker.ledger.cycles.create({ id: 'main' });
    await expect(superworker.ledger.cycles.create({ id: 'main' })).rejects.toThrow('already exists');
    const second = await superworker.ledger.cycles.create({ id: 'second' });
    expect(second.id).toBe('second');
    expect('status' in second).toBe(false);
  });
});

describe('start: make a cycle, color its opening nodes in, and pin the ready ones', () => {
  it('a start with nothing to color refuses, and not a character of state.json is written', async () => {
    await expect(superworker.ledger.cycles.start({ id: 'main', nodes: [] })).rejects.toThrow('colors and pins');
    expect(existsSync(join(root, '.superworker', 'state.json'))).toBe(false);
  });

  it('a start naming a delivered node refuses, and the line never comes into being', async () => {
    const done = await addNode('already done');
    await superworker.ledger.dag.setStatus(done.id, 'completed');
    await expect(superworker.ledger.cycles.start({ id: 'main', nodes: [done.id] }))
      .rejects.toThrow('already delivered');
    expect(existsSync(join(root, '.superworker', 'state.json'))).toBe(false);
  });

  it('an unknown opening node refuses the whole start', async () => {
    await expect(superworker.ledger.cycles.start({ id: 'main', nodes: ['no-such-node'] }))
      .rejects.toThrow('not found');
    expect(existsSync(join(root, '.superworker', 'state.json'))).toBe(false);
  });

  it('none of the opening nodes is ready yet: the start refuses and names the direction', async () => {
    const hub = await addNode('hub');
    const leaf = await addNode('leaf', { dependsOn: hub.id });
    // The leaf waits on the hub: coloring only the leaf in leaves nothing ready to pin.
    await expect(superworker.ledger.cycles.start({ id: 'main', nodes: [leaf.id] })).rejects.toThrow('is ready yet');
    expect(existsSync(join(root, '.superworker', 'state.json'))).toBe(false);
  });

  it('parallel cap: as many ready slots as parallel allows are pinned in one go by rank, and the node with more dependents ranks first', async () => {
    const hub = await addNode('hub');
    const leaf = await addNode('leaf', { dependsOn: hub.id });
    const extra = await addNode('side item');
    // What is ready is the hub and the spare (the leaf waits for the hub); the hub has dependents,
    // so its importance score is higher and it ranks first. All four nodes are colored in; the
    // not-ready leaf stays colored but unpinned.
    const started = await superworker.ledger.cycles.start({
      id: 'main',
      nodes: [hub.id, leaf.id, extra.id],
      parallel: 2,
    });
    expect(started.holding.map((item) => item.id)).toEqual([hub.id, extra.id]);
    expect(started.holding.every((item) => item.since === started.created_at)).toBe(true);
    expect(started.nodes).toEqual([hub.id, leaf.id, extra.id]);
    expect(started.policies).toEqual({ parallel: 2 });
  });

  it('parallel defaults to one; a non-positive integer is refused; the cap is a ceiling, not a quota, so as many as remain are pinned', async () => {
    const first = await addNode('first item');
    const secondNode = await addNode('second item');
    const started = await superworker.ledger.cycles.start({ id: 'main', nodes: [first.id, secondNode.id] });
    // When two rows tie (same score) the rank falls to the on-disk key order; the cap defaults to
    // one, so either of them is the one pinned.
    expect(started.holding).toHaveLength(1);
    expect([first.id, secondNode.id]).toContain(started.holding[0]!.id);
    expect(started.policies).toBeUndefined();
    const spare = await addNode('the leftover item');
    const second = await superworker.ledger.cycles.start({ id: 'next', nodes: [spare.id], parallel: 5 });
    // What another cycle holds does not enter the ranking; the fresh spare is the one pinned.
    const held = started.holding[0]!.id;
    expect(second.holding).toHaveLength(1);
    expect(second.holding.map((item) => item.id)).toEqual([spare.id]);
    expect(second.holding.map((item) => item.id)).not.toContain(held);
    await expect(superworker.ledger.cycles.start({ id: 'bad', nodes: [first.id], parallel: 0 }))
      .rejects.toThrow('at least 1');
    await expect(superworker.ledger.cycles.start({ id: 'worse', nodes: [first.id], parallel: 1.5 }))
      .rejects.toThrow('takes a positive integer');
  });

  it('the chain answers for a line that states no width: the project layer widens the opening pin, and a line that states its own wins', async () => {
    const first = await addNode('first item');
    const secondNode = await addNode('second item');
    const third = await addNode('third item');
    await superworker.config.set('parallel', 3, { project: true });
    const started = await superworker.ledger.cycles.start({
      id: 'main',
      nodes: [first.id, secondNode.id, third.id],
    });
    expect(started.holding).toHaveLength(3);
    // No line slot is written: the width rides the chain, and the line account carries no copy of it.
    expect(started.policies).toBeUndefined();
    expect([first.id, secondNode.id, third.id]).toEqual(
      expect.arrayContaining(started.holding.map((item) => item.id)),
    );
    expect((await superworker.ledger.cycles.policies('main')).parallel).toBe(3);

    // The line's own slot is the narrowest word: it covers the project layer.
    const spare = await addNode('the leftover item');
    const next = await superworker.ledger.cycles.start({ id: 'next', nodes: [spare.id], parallel: 1 });
    expect(next.holding).toHaveLength(1);
    expect(next.policies).toEqual({ parallel: 1 });
    expect(spare.id).toBeTruthy();
  });

  it('the subgraph is the picking range: a ready node outside it stays out of the ranking, and the start pins only its own', async () => {
    const outside = await addNode('outside ring item');
    const inside = await addNode('in ring item');
    const started = await superworker.ledger.cycles.start({ id: 'main', nodes: [inside.id] });
    expect(started.holding).toHaveLength(1);
    expect(started.holding[0]!.id).toBe(inside.id);
    expect(started.nodes).toEqual([inside.id]);
    // The outside node stays unassigned: colored into nothing, held by nobody.
    expect((await superworker.ledger.dag.list()).find((row) => row.id === outside.id)!.unassigned).toBe(true);
  });

  it('a node another cycle is holding stays out of the ranking', async () => {
    const held = await addNode('the claimed one');
    const first = await superworker.ledger.cycles.start({ id: 'first', nodes: [held.id] });
    expect(first.holding.map((item) => item.id)).toEqual([held.id]);
    const free = await addNode('the empty one');
    const spare = await addNode('one more item');
    // The second line colors both the free node and its own spare in; the pin takes exactly one
    // of them (both tie at zero, and the tie keeps the on-disk order — ideas.json is sorted by
    // uuid, so which of the two heads the order is up to the ids). The held node of the first line
    // is nowhere in it, and the first line's hand is untouched.
    const startedThird = await superworker.ledger.cycles.start({ id: 'third', nodes: [free.id, spare.id] });
    expect(startedThird.holding).toHaveLength(1);
    expect([free.id, spare.id]).toContain(startedThird.holding[0]!.id);
    expect((await superworker.ledger.cycles.show('first')).holding.map((item) => item.id)).toEqual([held.id]);
  });

  it('starting writes the default-line pointer; an unknown pointer reads as none', async () => {
    const node = await addNode('the one to run');
    await superworker.ledger.cycles.start({ id: 'main', nodes: [node.id] });
    const statePath = join(root, '.superworker', 'state.json');
    expect(JSON.parse(readFileSync(statePath, 'utf8')).current).toBe('main');
    expect((await superworker.ledger.cycles.current())!.id).toBe('main');
    // The pointer names the line even when it holds nothing: the default is explicit.
    await superworker.ledger.cycles.close('main', { node: node.id, result: 'completed' });
    expect((await superworker.ledger.cycles.current())!.id).toBe('main');
    // A hand-edited pointer naming a line that is not there falls back to the derivation.
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.current = 'ghost';
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    expect(await superworker.ledger.cycles.current()).toBeNull();
  });
});

describe('current: derived from holding (no persisted status or pointer)', () => {
  it('current returns the single cycle holding nodes; empty cycles return null', async () => {
    const n1 = await addNode('task one');
    expect(await superworker.ledger.cycles.current()).toBeNull();
    await superworker.ledger.cycles.create({ id: 'main' });
    expect(await superworker.ledger.cycles.current()).toBeNull();
    await superworker.ledger.cycles.hold('main', n1.id);
    expect((await superworker.ledger.cycles.current())!.id).toBe('main');
    await superworker.ledger.cycles.close('main', { node: n1.id, result: 'completed' });
    expect(await superworker.ledger.cycles.current()).toBeNull();
  });

  it('two cycles holding nodes at once: current refuses to pick on the caller\'s behalf', async () => {
    const n1 = await addNode('one');
    const n2 = await addNode('two');
    await superworker.ledger.cycles.create({ id: 'a' });
    await superworker.ledger.cycles.create({ id: 'b' });
    await superworker.ledger.cycles.hold('a', n1.id);
    await superworker.ledger.cycles.hold('b', n2.id);
    await expect(superworker.ledger.cycles.current()).rejects.toThrow('several running cycles');
  });
});

describe('hold: claiming', () => {
  it('a claim lands in the registered list and since records the moment; re-claiming it yourself does not duplicate (restart semantics)', async () => {
    const node = await addNode('to do');
    await superworker.ledger.cycles.create({ id: 'main' });
    const first = await superworker.ledger.cycles.hold('main', node.id);
    expect(first.holding).toEqual([{ id: node.id, since: expect.stringMatching(SECONDS_SHAPE) }]);
    const again = await superworker.ledger.cycles.hold('main', node.id);
    expect(again.holding).toEqual(first.holding);
    expect(again.updated_at >= first.updated_at).toBe(true);
  });

  it('claim exclusion holds across cycles: a node colored into someone else\'s subgraph cannot be taken', async () => {
    const node = await addNode('the only one');
    await superworker.ledger.cycles.create({ id: 'a' });
    await superworker.ledger.cycles.hold('a', node.id);
    await superworker.ledger.cycles.create({ id: 'b' });
    // The claim colored it into a's subgraph, so b's refusal names the coloring first — one unfinished
    // node, one line, by subgraph and by claim alike.
    await expect(superworker.ledger.cycles.hold('b', node.id))
      .rejects.toThrow(/already colored into cycle "a"|already held by cycle "a"/);
    // A node colored but not held refuses the same way.
    const spare = await addNode('the colored one');
    await superworker.ledger.cycles.attach('a', spare.id);
    await expect(superworker.ledger.cycles.hold('b', spare.id))
      .rejects.toThrow('already colored into cycle "a"');
  });

  it('a delivered node refuses the claim: the one delivered refusal every work-taking verb gives', async () => {
    const node = await addNode('already done');
    await superworker.ledger.dag.setStatus(node.id, 'completed');
    await superworker.ledger.cycles.create({ id: 'a' });
    await expect(superworker.ledger.cycles.hold('a', node.id)).rejects.toThrow('already delivered');
  });

  it('a node that is not on the graph refuses the claim', async () => {
    await superworker.ledger.cycles.create({ id: 'a' });
    await expect(superworker.ledger.cycles.hold('a', 'ghost-node')).rejects.toThrow('not found');
  });

  it('a cycle not on the books: the claim is refused', async () => {
    const node = await addNode('unowned');
    await expect(superworker.ledger.cycles.hold('ghost', node.id)).rejects.toThrow('not found in state.json');
  });
});

describe('close: closing and the path', () => {
  it('the verdict enters path (who, from when to when, and the result), and the claim drops with it', async () => {
    const node = await addNode('one step');
    await superworker.ledger.cycles.create({ id: 'main' });
    const held = await superworker.ledger.cycles.hold('main', node.id);
    const closed = await superworker.ledger.cycles.close('main', { node: node.id, result: 'completed' });
    expect(closed.holding).toEqual([]);
    expect(closed.path).toHaveLength(1);
    expect(closed.path[0]).toEqual({
      node: node.id,
      started_at: held.holding[0]!.since,
      ended_at: expect.stringMatching(SECONDS_SHAPE),
      result: 'completed',
    });
    expect(closed.updated_at).toBe(closed.path[0]!.ended_at);
  });

  it('a node not in hand cannot be closed; a verdict outside the result vocabulary is refused; the cycle records do not move', async () => {
    const node = await addNode('another project');
    await superworker.ledger.cycles.create({ id: 'main' });
    await expect(superworker.ledger.cycles.close('main', { node: node.id, result: 'completed' }))
      .rejects.toThrow('is not holding');
    await superworker.ledger.cycles.hold('main', node.id);
    await expect(superworker.ledger.cycles.close('main', { node: node.id, result: 'ok' as 'completed' }))
      .rejects.toThrow('result must be one of');
    expect((await superworker.ledger.cycles.show('main')).path).toEqual([]);
  });

  it('a node not in hand is the coded refusal (not_holding), the same error the settle gate and the ticket gate throw', async () => {
    const node = await addNode('not in hand');
    await superworker.ledger.cycles.create({ id: 'main' });
    const refusal = await superworker.ledger.cycles
      .close('main', { node: node.id, result: 'completed' })
      .catch((error: unknown) => error);
    expect(isRecordError(refusal, 'not_holding')).toBe(true);
    if (isRecordError(refusal, 'not_holding')) {
      expect(refusal.message).toContain('is not holding');
      expect(refusal.path).toContain('state.json');
    }
    expect((await superworker.ledger.cycles.show('main')).path).toEqual([]);
  });

  it('a retry is legal: the same node enters path again and again, one step per run', async () => {
    const node = await addNode('rework');
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.hold('main', node.id);
    await superworker.ledger.cycles.close('main', { node: node.id, result: 'failed' });
    await superworker.ledger.cycles.hold('main', node.id);
    const second = await superworker.ledger.cycles.close('main', { node: node.id, result: 'completed' });
    expect(second.path).toHaveLength(2);
    expect(second.path.map((step) => step.result)).toEqual(['failed', 'completed']);
    expect(second.path.every((step) => step.node === node.id)).toBe(true);
  });
});

describe('retry: a retry only clears the ticket', () => {
  it('the old ticket is taken down and rewritten as a six-key pending ticket; the cycle record is not changed by a character', async () => {
    const node = await addNode('to rerun');
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.hold('main', node.id);
    const signalPath = join(root, '.superworker', 'signals', 'main', `${node.id}.json`);
    mkdirSync(dirname(signalPath), { recursive: true });
    writeFileSync(signalPath, JSON.stringify({
      cycle: 'main', node: node.id, status: 'failed', summary: 'last time failed', outputs: {}, timestamp: '2026-01-01T00:00:00Z',
    }), 'utf8');
    const before = await superworker.ledger.cycles.show('main');
    const after = await superworker.ledger.cycles.retry('main', node.id);
    expect(after.holding).toEqual(before.holding);
    expect(after.updated_at).toBe(before.updated_at);
    const ticket = JSON.parse(readFileSync(signalPath, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(ticket)).toEqual(['cycle', 'node', 'status', 'summary', 'outputs', 'timestamp']);
    expect(ticket.status).toBe('pending');
    expect(ticket.summary).toBe('Node restarted (previous signal cleared)');
    expect(ticket.timestamp).toMatch(SECONDS_SHAPE);
  });

  it('the retry ticket carries the sentence the caller gave; without one the fixed note stays', async () => {
    const node = await addNode('reissued ticket');
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.hold('main', node.id);
    const signalPath = join(root, '.superworker', 'signals', 'main', `${node.id}.json`);

    await superworker.ledger.cycles.retry('main', node.id, { summary: 'redo it' });
    expect((JSON.parse(readFileSync(signalPath, 'utf8')) as Record<string, unknown>).summary)
      .toBe('redo it');

    // The fixed note is what a retry without a sentence leaves, and an empty string reads the same way.
    await superworker.ledger.cycles.retry('main', node.id);
    expect((JSON.parse(readFileSync(signalPath, 'utf8')) as Record<string, unknown>).summary)
      .toBe('Node restarted (previous signal cleared)');
    await superworker.ledger.cycles.retry('main', node.id, { summary: '' });
    expect((JSON.parse(readFileSync(signalPath, 'utf8')) as Record<string, unknown>).summary)
      .toBe('Node restarted (previous signal cleared)');
  });

  it('node defaults to the one in hand; empty-handed and with nothing walked, there is nothing to retry', async () => {
    const node = await addNode('in-hand item');
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.hold('main', node.id);
    const retried = await superworker.ledger.cycles.retry('main');
    expect(retried.holding.map((item) => item.id)).toEqual([node.id]);
    expect(existsSync(join(root, '.superworker', 'signals', 'main', `${node.id}.json`))).toBe(true);

    await superworker.ledger.cycles.close('main', { node: node.id, result: 'completed' });
    const walked = await superworker.ledger.cycles.retry('main');
    expect(existsSync(join(root, '.superworker', 'signals', 'main', `${node.id}.json`))).toBe(true);
    expect(walked.path).toHaveLength(1);
    await superworker.ledger.cycles.retry('main', node.id);
    await expect(superworker.ledger.cycles.retry('other')).rejects.toThrow('not found in state.json');
  });

  it('retry naming a node the line never claimed: not_holding, and no ticket lands under the stranger name', async () => {
    const node = await addNode('claimed work');
    const stranger = await addNode('stranger work');
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.hold('main', node.id);

    await expect(superworker.ledger.cycles.retry('main', stranger.id)).rejects.toThrow(/not holding/);
    expect(existsSync(join(root, '.superworker', 'signals', 'main', `${stranger.id}.json`))).toBe(false);
    // A spelling the graph has never heard of is refused before anything moves, too.
    await expect(superworker.ledger.cycles.retry('main', 'zzzzzzzz')).rejects.toThrow(/not found/);
    expect(existsSync(join(root, '.superworker', 'signals', 'main', 'zzzzzzzz.json'))).toBe(false);

    // The caller's prefix spelling lands the pending ticket under the graph's own id.
    await superworker.ledger.cycles.retry('main', node.id.slice(0, 8));
    expect(existsSync(join(root, '.superworker', 'signals', 'main', `${node.id}.json`))).toBe(true);
  });
});

describe('policy: the cycle\'s own policies', () => {
  it('the effective set = the defaults underneath plus what the cycle wrote: writing one entry returns the whole effective set', async () => {
    await superworker.ledger.cycles.create({ id: 'main' });
    expect(await superworker.ledger.cycles.setPolicy('main', 'parallel', 3)).toEqual({
      when_shelved: 'stop',
      parallel: 3,
    });
    expect(await superworker.ledger.cycles.setPolicy('main', 'when_shelved', 'continue')).toEqual({
      when_shelved: 'continue',
      parallel: 3,
    });
    const shown = await superworker.ledger.cycles.show('main');
    expect(shown.policies).toEqual({ parallel: 3, when_shelved: 'continue' });
  });

  it('model: the route is a host-keyed map on the line layer, cleared by off, and its absence is no route at all', async () => {
    await superworker.ledger.cycles.create({ id: 'main' });
    // The route is carried whole, under the host that serves it; the engine never splits or judges it,
    // so the write takes whatever route it is handed and the opener is the only reader that parses one.
    expect(await superworker.ledger.cycles.setPolicy('main', 'model', { dsh: 'zai/glm-5.4' })).toEqual({
      when_shelved: 'stop',
      parallel: 1,
      model: { dsh: 'zai/glm-5.4' },
    });
    expect((await superworker.ledger.cycles.show('main')).policies).toEqual({ model: { dsh: 'zai/glm-5.4' } });
    // A line can name two harnesses at once: the entries are per host, and neither is the other's word.
    expect(
      await superworker.ledger.cycles.setPolicy('main', 'model', {
        dsh: 'zai/glm-5.4',
        antigravity: 'hydrogen',
      }),
    ).toEqual({
      when_shelved: 'stop',
      parallel: 1,
      model: { dsh: 'zai/glm-5.4', antigravity: 'hydrogen' },
    });
    // Unlike the always-present keys this one has no default: clearing it leaves the effective set, and
    // the opener is what decides from there.
    expect(await superworker.ledger.cycles.setPolicy('main', 'model', 'off')).toEqual({
      when_shelved: 'stop',
      parallel: 1,
    });
    expect((await superworker.ledger.cycles.show('main')).policies).toEqual({});
    // A value that is neither a map nor a route is refused rather than stored mangled.
    await expect(superworker.ledger.cycles.setPolicy('main', 'model', 7)).rejects.toThrow('map of host name');
  });

  it('the number spellings are one gate on both sides: 1_000 written lands as 1000 and reads back the same', async () => {
    // The line policy's integer gate is the settings chain's own (`parseConfigValue`): a write
    // that takes a spelling is a read that takes it.
    await superworker.ledger.cycles.create({ id: 'main' });
    expect(await superworker.ledger.cycles.setPolicy('main', 'parallel', '1_000')).toEqual({
      when_shelved: 'stop',
      parallel: 1000,
    });
    expect((await superworker.ledger.cycles.policies('main')).parallel).toBe(1000);
    expect((await superworker.ledger.cycles.show('main')).policies).toEqual({ parallel: 1000 });
    // The range stays this layer's own boundary: below 1 is refused, and the refusal names the floor.
    await expect(superworker.ledger.cycles.setPolicy('main', 'parallel', 0)).rejects.toThrow('at least 1');
    await expect(superworker.ledger.cycles.setPolicy('main', 'parallel', 'many')).rejects.toThrow('positive integer');
  });

  it('a policy key this engine does not know is skipped as an unknown key: the line still reads, and the word is in no effective set', async () => {
    // A record another implementation wrote carries a word of its own in the same `policies` slot.
    // It stays on disk as data; the reading neither throws nor leaves it out of the line record.
    await superworker.ledger.cycles.create({ id: 'main' });
    const statePath = join(root, '.superworker', 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    state.cycles[0].policies = { parallel: 2, spawner: 'zcode' };
    writeFileSync(statePath, JSON.stringify(state, null, 2));

    expect(await superworker.ledger.cycles.policies('main')).toEqual({ when_shelved: 'stop', parallel: 2 });
    expect((await superworker.ledger.cycles.show('main')).policies).toEqual({ parallel: 2, spawner: 'zcode' });
    // Writing one key of the effective set goes through the same tolerant read: the old word is not
    // carried into the set it echoes back, and it is still there on the record, untouched.
    expect(await superworker.ledger.cycles.setPolicy('main', 'parallel', 3)).toEqual({
      when_shelved: 'stop',
      parallel: 3,
    });
    expect(JSON.parse(readFileSync(statePath, 'utf8')).cycles[0].policies).toEqual({
      parallel: 3,
      spawner: 'zcode',
    });
  });

  it('the write side checks: a word outside the vocabulary, a value that fails its kind, and a key with no name are all refused', async () => {
    await superworker.ledger.cycles.create({ id: 'main' });
    await expect(superworker.ledger.cycles.setPolicy('main', 'when_shelved', 'pause')).rejects.toThrow('must be one of');
    await expect(superworker.ledger.cycles.setPolicy('main', 'parallel', 'many')).rejects.toThrow('positive integer');
    await expect(superworker.ledger.cycles.setPolicy('main', 'spawner', 'dsh')).rejects.toThrow('unknown policy');
    await expect(superworker.ledger.cycles.setPolicy('main', 'max_agents', 2)).rejects.toThrow('unknown policy');
  });

  it('off / null clears one entry: the policies key stays (as an empty object) and the default shows again', async () => {
    await superworker.ledger.cycles.create({ id: 'main' });
    await superworker.ledger.cycles.setPolicy('main', 'parallel', 2);
    const cleared = await superworker.ledger.cycles.setPolicy('main', 'parallel', 'off');
    expect(cleared).toEqual({ when_shelved: 'stop', parallel: 1 });
    expect((await superworker.ledger.cycles.show('main')).policies).toEqual({});
    const nullCleared = await superworker.ledger.cycles.setPolicy('main', 'when_shelved', null);
    expect(nullCleared).toEqual({ when_shelved: 'stop', parallel: 1 });
  });
});

describe('list / show / current: the read side', () => {
  it('list gives every cycle in on-disk order; show names one; a ledger never init-ed is an empty ledger', async () => {
    await superworker.ledger.cycles.create({ id: 'first' });
    await superworker.ledger.cycles.create({ id: 'second' });
    const listed = await superworker.ledger.cycles.list();
    expect(listed.map((cycle) => cycle.id)).toEqual(['first', 'second']);
    expect((await superworker.ledger.cycles.show('second')).id).toBe('second');
    await expect(superworker.ledger.cycles.show('ghost')).rejects.toThrow('not found in state.json');
    await expect(superworker.ledger.cycles.hold('ghost', 'x')).rejects.toThrow('not found in state.json');
  });

  it('a line id this record does not have refuses with cycle_not_found, the same code the settings chain uses', async () => {
    await superworker.ledger.cycles.create({ id: 'main' });
    for (const call of [
      () => superworker.ledger.cycles.show('ghost'),
      () => superworker.ledger.cycles.policies('ghost'),
      () => superworker.ledger.cycles.rename('ghost', 'x'),
    ]) {
      const refusal = await call().then(
        () => {
          throw new Error('a call naming a line that is not there went through');
        },
        (error: unknown) => error as { code?: string; path?: string },
      );
      // One absence, one decidable answer: the code a caller branches on, and the record it is about.
      expect(refusal.code).toBe('cycle_not_found');
      expect(refusal.path).toBe(join(root, '.superworker', 'state.json'));
    }
  });

  it('a .superworker never init-ed: not a byte is written, and reading gives an empty ledger', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'superworker-cycle-bare-'));
    try {
      const barePf = open(bare);
      await expect(barePf.ledger.cycles.create({ id: 'main' })).rejects.toThrow('never init-ed');
      expect(existsSync(join(bare, '.superworker'))).toBe(false);
      expect(await barePf.ledger.cycles.list()).toEqual([]);
      expect(await barePf.ledger.cycles.current()).toBeNull();
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe('cycle list / cycle current: the machine layer answers at the words IO home', () => {
  it('the derived state reads the chain at the handed-in home: a global when_shelved=continue clears the waiting gate', async () => {
    const home = mkdtempSync(join(tmpdir(), 'superworker-cycle-home-'));
    try {
      await open(root, { homeDir: home }).config.set('when_shelved', 'continue', { global: true });

      // A line that walked a miss and holds nothing: with stop it derives `waiting`, with
      // continue (this home's machine layer) it derives `idle` — so the words can only answer
      // this way if they read the chain at this home, not at some other one.
      const node = await superworker.ledger.dag.add({ title: 'shelved mid-line' });
      await superworker.ledger.cycles.start({ id: 'main', nodes: [node.id] });
      await superworker.ledger.dag.setStatus(node.id, 'shelved');
      await superworker.ledger.cycles.close('main', { node: node.id, result: 'failed' });

      const listed = await answer(['cycle', 'list'], { root, homeDir: home });
      expect(listed.stdout).toContain('idle');
      expect(listed.stdout).not.toContain('waiting');
      const current = await answer(['cycle', 'current'], { root, homeDir: home });
      expect(current.stdout).toContain('No running cycles.');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('one id spelling: blanks around an id read the same everywhere', () => {
  it('a subgraph and a dependency edge name the graph id alike, blanks and all', async () => {
    const base = await superworker.ledger.dag.add({ title: 'named by both sides' });
    // The write side of a dependency edge: the node is registered from a spelling with blanks around it.
    const dependent = await superworker.ledger.dag.add({ title: 'depends on it', depends_on: [`  ${base.id}  `] });
    const ideas = JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')) as {
      nodes: Record<string, { dependencies: string[] }>;
    };
    expect(ideas.nodes[dependent.id]!.dependencies).toEqual([base.id]);
    // And the read side of a line's subgraph, which a hand-written or older record may carry padded:
    // the same normalization, so `show` cites the id the graph holds, once.
    writeFileSync(
      join(root, '.superworker', 'state.json'),
      JSON.stringify({
        cycles: [{
          id: 'padded',
          title: 'a line with a padded subgraph',
          nodes: [` ${base.id} `, `  ${base.id}  `],
          holding: [],
          path: [],
          created_at: '2020-01-01T00:00:00Z',
          updated_at: '2020-01-01T00:00:00Z',
        }],
      }, null, 2),
      'utf8',
    );
    const shown = await superworker.ledger.cycles.show('padded');
    expect(shown.nodes).toEqual([base.id]);
    const info = await superworker.ledger.dag.info(dependent.id);
    expect(info.depends_on).toEqual([{ id: base.id, title: 'named by both sides' }]);
  });

  it('the verbs that take ids on the line normalize them: a padded or repeated spelling lands once', async () => {
    const base = await superworker.ledger.dag.add({ title: 'taken in twice' });
    await superworker.ledger.cycles.create({ id: 'padded-writes' });
    const attached = await superworker.ledger.cycles.attach('padded-writes', [`  ${base.id}  `, base.id, '']);
    expect(attached.nodes).toEqual([base.id]);
    const claimed = await superworker.ledger.cycles.hold('padded-writes', [` ${base.id} `, base.id]);
    expect(claimed.holding).toEqual([{ id: base.id, since: claimed.holding[0]!.since }]);
    // Removal listing the same line padded and plain takes it away once, one removed view
    // (an empty line: a holding one refuses the removal, as everywhere).
    await superworker.ledger.cycles.create({ id: 'draft-line' });
    const removed = await superworker.ledger.cycles.remove([` draft-line `, 'draft-line']);
    expect(removed.map((cycle) => cycle.id)).toEqual(['draft-line']);
  });
});

describe('empty-cycle default pointer and cycle rm', () => {
  it('removing the only node of a started cycle clears current so unnamed plan does not stop_pipeline', async () => {
    const node = await superworker.ledger.dag.add({ title: 'only node' });
    await superworker.ledger.cycles.start({ id: 'ghost', title: 'started', nodes: [node.id] });
    expect((await superworker.ledger.cycles.current())?.id).toBe('ghost');

    await superworker.ledger.dag.remove(node.id);
    expect(await superworker.ledger.cycles.current()).toBeNull();
    const state = JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
      current?: string;
    };
    expect('current' in state).toBe(false);

    const plan = await superworker.conductor.next();
    expect(plan.action).toBe('ask_user');
  });

  it('a hand-crafted current pointer to an empty cycle falls back to the running cycle', async () => {
    const runningNode = await superworker.ledger.dag.add({ title: 'active work' });
    await superworker.ledger.cycles.start({ id: 'active', title: 'Active', nodes: [runningNode.id] });
    await superworker.ledger.cycles.create({ id: 'empty-shell', title: 'Empty' });

    const statePath = join(root, '.superworker', 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { current?: string };
    state.current = 'empty-shell';
    writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');

    expect((await superworker.ledger.cycles.current())?.id).toBe('active');
    const plan = await superworker.conductor.next();
    expect(plan.action).toBe('dispatch');
  });

  it('cycle rm removes unstarted cycles, returns colored nodes to unassigned, clears current, cleans sidecars, and allows id reuse', async () => {
    const coloredNode = await superworker.ledger.dag.add({ title: 'colored but unstarted' });
    await superworker.ledger.cycles.create({ id: 'draft', title: 'Draft' });
    await superworker.ledger.cycles.attach('draft', [coloredNode.id]);

    const sigDir = join(root, '.superworker', 'signals', 'draft');
    const launchDir = join(root, '.superworker', 'meta', 'launch', 'draft');
    const routeFile = join(root, '.superworker', 'meta', 'routes', 'draft.json');
    mkdirSync(sigDir, { recursive: true });
    mkdirSync(launchDir, { recursive: true });
    mkdirSync(dirname(routeFile), { recursive: true });
    writeFileSync(join(sigDir, `${coloredNode.id}.json`), '{}', 'utf8');
    writeFileSync(join(launchDir, 'prompt.txt'), 'hi', 'utf8');
    writeFileSync(routeFile, '{}', 'utf8');

    // Point current at draft to verify current cleanup too.
    const statePath = join(root, '.superworker', 'state.json');
    const before = JSON.parse(readFileSync(statePath, 'utf8')) as { current?: string };
    before.current = 'draft';
    writeFileSync(statePath, JSON.stringify(before, null, 2), 'utf8');

    const res = await answer(['cycle', 'rm', 'draft'], { root });
    expect(res.code ?? 0).toBe(0);
    expect(res.stdout).toContain('REMOVED: cycle "draft"');

    expect((await superworker.ledger.cycles.list()).map((c) => c.id)).toEqual([]);
    const after = JSON.parse(readFileSync(statePath, 'utf8')) as { current?: string };
    expect('current' in after).toBe(false);
    expect(existsSync(sigDir)).toBe(false);
    expect(existsSync(launchDir)).toBe(false);
    expect(existsSync(routeFile)).toBe(false);

    const listed = await superworker.ledger.dag.list();
    expect(listed.find((n) => n.id === coloredNode.id)?.unassigned).toBe(true);

    // Reusing the removed id succeeds cleanly.
    const recreated = await superworker.ledger.cycles.create({ id: 'draft', title: 'Draft 2' });
    expect(recreated.id).toBe('draft');
  });

  it('cycle rm is atomic across a batch and refuses holding, walked, or archived cycles', async () => {
    const n1 = await superworker.ledger.dag.add({ title: 'held node' });
    const n2 = await superworker.ledger.dag.add({ title: 'walked node' });
    const n3 = await superworker.ledger.dag.add({ title: 'archived node' });

    await superworker.ledger.cycles.create({ id: 'clean-a' });
    await superworker.ledger.cycles.create({ id: 'clean-b' });
    await superworker.ledger.cycles.start({ id: 'held', nodes: [n1.id] });

    await superworker.ledger.cycles.start({ id: 'walked', nodes: [n2.id] });
    await superworker.ledger.cycles.close('walked', { node: n2.id, result: 'failed' });

    await superworker.ledger.cycles.start({ id: 'archived', nodes: [n3.id] });
    await superworker.ledger.dag.setStatus(n3.id, 'completed');
    await superworker.ledger.cycles.close('archived', { node: n3.id, result: 'completed' });

    // Batch with one bad id removes nothing.
    await expect(superworker.ledger.cycles.remove(['clean-a', 'missing'])).rejects.toThrow('not found');
    expect((await superworker.ledger.cycles.list()).some((c) => c.id === 'clean-a')).toBe(true);

    // Refuses holding, walked, archived (including in a batch with clean-a).
    await expect(superworker.ledger.cycles.remove(['clean-a', 'held'])).rejects.toThrow('currently holding');
    await expect(superworker.ledger.cycles.remove(['clean-a', 'walked'])).rejects.toThrow('walked');
    await expect(superworker.ledger.cycles.remove(['clean-a', 'archived'])).rejects.toThrow('archived');
    expect((await superworker.ledger.cycles.list()).some((c) => c.id === 'clean-a')).toBe(true);

    // Batch of two clean cycles removes both in one write.
    const removed = await superworker.ledger.cycles.remove(['clean-a', 'clean-b']);
    expect(removed.map((c) => c.id)).toEqual(['clean-a', 'clean-b']);
    expect((await superworker.ledger.cycles.list()).some((c) => c.id === 'clean-a' || c.id === 'clean-b')).toBe(false);
  });
});
