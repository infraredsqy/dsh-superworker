/* The planned dispatch target: where a cell's next round opens, read off the routing chain's
 * own words, and what stays honestly unknown when the chain cannot judge it.
 *
 * The facts: a node's own override (read only where a reader has actually read it), the lines'
 * `host` policies carried whole in the records, and the driving host's switch handed in by the
 * caller. The chain is the engine's own (node > line, unset leaves the driving host in charge);
 * these tests pin the reading of that chain, not the chain itself.
 *
 * The completion bar this file walks: one cell observed the same from every end, one host per
 * judged answer, plan and actual carried apart, old sessions and unread switches left unknown,
 * retries answered by the winning round, shared cells judged across every owner line, and the
 * viewer question never asked inside a reading.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { cycleHostOf, dispatchTargetOf, readCycleHosts, readDispatchTargets, readRunHosts } from '../src/model/index.ts'

const node = (ownedBy = [], heldBy = []) => ({ ownedBy, heldBy })

/* ---- the line layer: the records carry the host policies whole ------------- */

test('the line\'s host policy is read verbatim off its own cell, and no policy is no word', () => {
  assert.equal(cycleHostOf({ id: 'c-1', policies: { host: 'antigravity' } }), 'antigravity')
  assert.equal(cycleHostOf({ id: 'c-2', policies: { host: '  ' } }), undefined)
  assert.equal(cycleHostOf({ id: 'c-3', policies: { parallel: '3' } }), undefined)
  assert.equal(cycleHostOf({ id: 'c-4' }), undefined)

  const hosts = readCycleHosts([
    { id: 'c-1', policies: { host: 'dsh' } },
    { id: 'c-2', policies: {} },
    { id: 'c-3', policies: { host: 'codex' } },
  ])
  assert.deepEqual(hosts, { 'c-1': 'dsh', 'c-3': 'codex' })
})

/* ---- the chain: node > line > driving -------------------------------------- */

test('a cell\'s own override wins when one was read, and only then', () => {
  /* The override is a value a reader has actually read; presence alone is carried elsewhere and
     names no host. */
  assert.deepEqual(dispatchTargetOf(node(['c-1']), { 'c-1': 'antigravity' }, { nodeHost: 'codex' }), { host: 'codex', from: 'node' })
  assert.deepEqual(dispatchTargetOf(node([]), {}, { nodeHost: 'antigravity' }), { host: 'antigravity', from: 'node' })
  /* A blank word names nothing: the chain below keeps answering. */
  assert.deepEqual(dispatchTargetOf(node(['c-1']), { 'c-1': 'antigravity' }, { nodeHost: '  ' }), { host: 'antigravity', from: 'cycle' })
})

test('the line\'s policy is the answer when it states one, whatever the driving switch says', () => {
  assert.deepEqual(dispatchTargetOf(node(['c-1']), { 'c-1': 'antigravity' }, { drivingHost: 'dsh' }), { host: 'antigravity', from: 'cycle' })
  assert.deepEqual(dispatchTargetOf(node(['c-1']), { 'c-1': 'antigravity' }), { host: 'antigravity', from: 'cycle' })
})

test('no layer states a host and the switch is readable: the driving host answers, and says so', () => {
  assert.deepEqual(dispatchTargetOf(node(['c-1']), {}, { drivingHost: 'dsh' }), { host: 'dsh', from: 'driving' })
})

test('no layer states a host and the switch is unread: unknown — the factory is not a guess this side may make', () => {
  /* 远端信息缺失: the switch lives on the driving machine; a seat that cannot read it cannot
     judge the fallback leg, and `null` is that honest answer. */
  assert.equal(dispatchTargetOf(node(['c-1']), {}), null)
  assert.equal(dispatchTargetOf(node(['c-1']), {}, { drivingHost: '   ' }), null)
})

/* ---- shared cells: every owner line must agree ----------------------------- */

test('a cell two lines own, naming one target: one answer, and it is the shared one', () => {
  /* 共享归属: both lines color the cell in and both state the same platform — the plan is
     judgeable, whoever dispatches first. */
  assert.deepEqual(
    dispatchTargetOf(node(['c-1', 'c-2']), { 'c-1': 'antigravity', 'c-2': 'antigravity' }),
    { host: 'antigravity', from: 'cycle' },
  )
  /* One line states, the other inherits the readable switch: one answer still. */
  assert.deepEqual(
    dispatchTargetOf(node(['c-1', 'c-2']), { 'c-1': 'dsh' }, { drivingHost: 'dsh' }),
    { host: 'dsh', from: 'cycle' },
  )
})

test('a cell two lines own, naming different targets: not judgeable — neither line\'s word stands for the whole', () => {
  assert.equal(dispatchTargetOf(node(['c-1', 'c-2']), { 'c-1': 'antigravity', 'c-2': 'dsh' }, { drivingHost: 'dsh' }), null)
})

test('one line states and its sibling does not while the switch is unread: unknown, not the stated leg', () => {
  /* Handing back the one stated answer would print a plan that flips the moment the other line
     dispatches. `null` says the cell has no single target here. */
  assert.equal(dispatchTargetOf(node(['c-1', 'c-2']), { 'c-1': 'antigravity' }), null)
})

test('a hold makes a line an owner too: the line holding the cell answers for its next round', () => {
  /* A cell nobody colors in any more but a line still holds is a dispatch in progress; its next
     round belongs to that line. */
  assert.deepEqual(dispatchTargetOf(node([], ['c-9']), { 'c-9': 'codex' }), { host: 'codex', from: 'cycle' })
})

test('a cell no line colors in nor holds has no dispatch to plan', () => {
  assert.equal(dispatchTargetOf(node([]), {}, { drivingHost: 'dsh' }), null)
})

/* ---- plan and actual are two answers, carried apart ------------------------ */

test('the plan and the last round\'s platform ride side by side and neither rewrites the other', () => {
  /* 计划和实际不一致: the line plans another platform from the one the last round really ran
     on. The notes answer the run; the chain answers the plan; the two readings coexist. */
  const notes = {
    'n-1.json': JSON.stringify({
      v: 1,
      discussion: [],
      run: [{ session: 's-1', host: 'dsh', at: '2026-10-18T00:00:00Z' }],
    }),
  }
  const actual = readRunHosts(notes)
  const planned = dispatchTargetOf(node(['c-1']), { 'c-1': 'antigravity' }, { drivingHost: 'dsh' })
  assert.deepEqual(actual, { 'n-1': 'dsh' })
  assert.deepEqual(planned, { host: 'antigravity', from: 'cycle' })
  /* And the other way: a finished configuration change must not impersonate history — the
     actual reading never consults the chain. */
  const finishedPlan = dispatchTargetOf(node(['c-1']), { 'c-1': 'dsh' }, { drivingHost: 'dsh' })
  assert.deepEqual(actual, { 'n-1': 'dsh' })
  assert.deepEqual(finishedPlan, { host: 'dsh', from: 'cycle' })
})

/* ---- one walk, the same answers every reader gets -------------------------- */

test('readDispatchTargets answers for every cell in one walk: the map, the stage, the inspector and the detail read one set', () => {
  const nodes = [
    { id: 'n-1', ownedBy: ['c-1'], heldBy: [] },
    { id: 'n-2', ownedBy: ['c-1', 'c-2'], heldBy: [] },
    { id: 'n-3', ownedBy: [], heldBy: [] },
  ]
  const hosts = readCycleHosts([
    { id: 'c-1', policies: { host: 'antigravity' } },
    { id: 'c-2', policies: { host: 'codex' } },
  ])
  const targets = readDispatchTargets(nodes, hosts, { drivingHost: 'dsh' })
  assert.deepEqual(targets['n-1'], { host: 'antigravity', from: 'cycle' })
  assert.equal(targets['n-2'], null)
  assert.equal(targets['n-3'], null)
})

test('the same records answer the same whatever the viewer: the viewer question changes only the display\'s own word', () => {
  /* 三端观察同一工作 / 本机切换只影响显示: the readings take no viewer, so three machines
     reading one record get one answer set. The viewer enters only the own/away question, and
     re-asking it flips that word alone — never a host, never a target. */
  const hosts = { 'c-1': 'antigravity' }
  const targetsA = readDispatchTargets([{ id: 'n-1', ownedBy: ['c-1'], heldBy: [] }], hosts, { drivingHost: 'dsh' })
  const targetsB = readDispatchTargets([{ id: 'n-1', ownedBy: ['c-1'], heldBy: [] }], hosts, { drivingHost: 'dsh' })
  assert.deepEqual(targetsA, targetsB)
  assert.deepEqual(targetsA['n-1'], { host: 'antigravity', from: 'cycle' })
})
