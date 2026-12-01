/* Two judgments the panel needs before it can put words on the screen: whether the five sources all
 * landed on the same outcome, and which nodes a cycle's detail section collects. Plus the readings
 * the drawing layer consumes instead of judging again: a card's bucket, its place in the triage
 * order, the one moment it speaks of, which line owns it, and a line's own state word — the cycle
 * reading's `state` field, which no helper restates.
 *
 * What is locked are the criteria themselves — an empty set does not count as "all present", a line's
 * explicit `nodes` subgraph plus its claims is the whole ownership reading (the steps a cell walked
 * are a different fact), the delivered section orders newest completion first, and a line's state
 * follows the record's own order: paused, archived, running, waiting, idle.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { belongsTo, bucketOf, dispatchCycleOf, everySourceIs, nodesOf, ownersOf, rankOf, readProject } from '../src/model/index.ts'
import { cycle, node, record } from './helpers/record-fixtures.mjs'

function readingWithSources(sources) {
  return { sources: Object.fromEntries(['nodes', 'cycles', 'instructions', 'issues', 'sparks'].map((key) => [key, sources[key] ?? sources.all])) }
}

test('all five sources must land on the same outcome; with none at all it does not count as "all present"', () => {
  assert.equal(everySourceIs(readingWithSources({ all: 'missing' }), 'missing'), true)
  assert.equal(everySourceIs(readingWithSources({ all: 'unusable' }), 'unusable'), true)
  assert.equal(everySourceIs(readingWithSources({ all: 'read' }), 'read'), true)

  assert.equal(everySourceIs(readingWithSources({ nodes: 'missing', cycles: 'unusable' }), 'missing'), false, 'mixed outcomes are not "all present"')
  assert.equal(everySourceIs(readingWithSources({ nodes: 'read', cycles: 'missing' }), 'missing'), false, 'one source read is not "none"')

  assert.equal(everySourceIs({ sources: {} }, 'missing'), false, 'no source listed at all: not read yet, not "all present"')
  assert.equal(everySourceIs(readingWithSources({ all: 'missing' }), 'unusable'), false, 'an outcome that does not match does not match')
})

test('the detail collects cells: ones it colors in count, and the one it holds right now counts too', () => {
  const reading = readProject(record({
    nodes: {
      colored: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      held: node({ dependencies: [] }),
      other: node({ dependencies: [] }),
    },
    cycles: [
      cycle({
        nodes: ['colored'],
        holding: [{ id: 'held', since: '2026-03-10T11:00:00.000Z' }],
        path: [{ node: 'colored', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }],
      }),
      cycle({ id: 'c2', holding: [{ id: 'colored', since: '2026-03-10T11:30:00.000Z' }] }),
    ],
  }))
  const c1 = reading.cycleById.c1
  const idsOf = (key) => nodesOf(key, c1, reading).map((one) => one.id)

  assert.deepEqual(idsOf('done'), ['colored'], 'a cell its subgraph colors in counts as its own, even while another cycle holds it')
  assert.deepEqual(idsOf('run'), ['held'], 'the cell it holds right now counts in the running section')
  assert.deepEqual(idsOf('shelved'), [])
  assert.deepEqual(idsOf('ready'), [])
  assert.deepEqual(idsOf('wait'), [])
})

test('the whole workspace is the same filter with nothing taken out', () => {
  const reading = readProject(record({
    nodes: {
      walked: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      held: node({ dependencies: [] }),
      untouched: node({ dependencies: [] }),
      parked: node({ status: 'shelved' }),
    },
    cycles: [
      cycle({
        holding: [{ id: 'held', since: '2026-03-10T11:00:00.000Z' }],
        path: [{ node: 'walked', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }],
      }),
    ],
  }))
  const idsOf = (key) => nodesOf(key, null, reading).map((one) => one.id)

  /* A null scope is the whole workspace: the same sections, with no line's cells filtered out. The
   * section a cell belongs to is the reading's own answer, not this function's. */
  assert.deepEqual(idsOf('done'), ['walked'])
  assert.deepEqual(idsOf('run'), ['held'])
  assert.deepEqual(idsOf('shelved'), ['parked'])
  assert.deepEqual(idsOf('ready'), ['untouched'], 'nothing holds this one and it owes nobody: ready')
  assert.deepEqual(idsOf('wait'), [], 'no cell here is blocked on a prerequisite')
  /* Every cell of the record stands in exactly one section, whatever the scope. */
  const seen = ['shelved', 'run', 'ready', 'wait', 'done'].flatMap((key) => idsOf(key))
  assert.deepEqual(seen.sort(), ['held', 'parked', 'untouched', 'walked'], 'the sections together are the record')
})

test('which line a session opens under: the last line that owns the cell, never a line flag', () => {
  const reading = readProject(record({
    nodes: {
      owned: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      rerun: node({ status: 'todo', dependencies: [] }),
      untouched: node({ status: 'todo', dependencies: [] }),
    },
    cycles: [
      cycle({ nodes: ['owned', 'rerun'], path: [
        { node: 'owned', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' },
        { node: 'rerun', started_at: '2026-03-10T08:30:00.000Z', ended_at: '2026-03-10T08:45:00.000Z', result: 'completed' },
      ] }),
      /* The second line colored the second cell in again: it is the one that owns the cell now. */
      cycle({ id: 'c2', nodes: ['rerun'], path: [{ node: 'rerun', started_at: '2026-03-10T10:00:00.000Z', ended_at: '2026-03-10T10:30:00.000Z', result: 'completed' }] }),
    ],
  }))

  assert.equal(dispatchCycleOf(reading.nodeById.owned), 'c1')
  assert.deepEqual(reading.nodeById.rerun.ownedBy, ['c1', 'c2'], 'the subgraphs that color it in, in record order')
  assert.equal(dispatchCycleOf(reading.nodeById.rerun), 'c2', 'the last line that owns it, not the first')
  assert.equal(dispatchCycleOf(reading.nodeById.untouched), null, 'no line owns it: no line to open under')
  /* A line's own state word is a different question and is read nowhere here: a cell owned only by a
   * stopped line still names that line. */
  assert.equal(reading.nodeById.owned.cycleIds.includes('c2'), false)
  assert.deepEqual(reading.nodeById.owned.cycleIds, ['c1'], 'the walkers are still recorded, they just do not decide ownership')
})

test('the detail collects cells: the delivered section puts the newest completion first', () => {
  const reading = readProject(record({
    nodes: {
      early: node({ status: 'completed', completed_at: '2026-03-10T07:00:00.000Z' }),
      late: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [
      cycle({
        nodes: ['early', 'late'],
        path: [
          { node: 'early', started_at: '2026-03-10T06:00:00.000Z', ended_at: '2026-03-10T07:00:00.000Z', result: 'completed' },
          { node: 'late', started_at: '2026-03-10T09:00:00.000Z', ended_at: '2026-03-10T10:00:00.000Z', result: 'completed' },
        ],
      }),
    ],
  }))

  assert.deepEqual(
    nodesOf('done', reading.cycleById.c1, reading).map((one) => one.id),
    ['late', 'early'],
  )
})

test('the bucket reading: a cell that needs a person gates first, even while a cycle holds it', () => {
  const reading = readProject(record({
    nodes: {
      gated: node({ mode: 'manual' }),
      busyGate: node({ mode: 'manual' }),
      checkpoint: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [cycle({ holding: [{ id: 'busyGate', since: '2026-03-10T11:00:00.000Z' }] })],
  }))

  assert.equal(bucketOf(reading.nodeById.gated), 'gate', 'a not-started cell with a manual gate falls in the gate bucket')
  assert.equal(bucketOf(reading.nodeById.busyGate), 'gate', 'the gate beats running: the cycle holding it cannot change that bucket')
  assert.equal(bucketOf(reading.nodeById.checkpoint), 'gate', 'a delivered checkpoint not yet approved falls in the gate bucket')
})

test('the bucket reading: a parked verdict gets its own bucket, the rest follow what is in hand and the cell\'s own state', () => {
  const reading = readProject(record({
    nodes: {
      parked: node({ status: undefined }),
      busy: node(),
      idle: node(),
      done: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      cycle({
        holding: [{ id: 'busy', since: '2026-03-10T11:00:00.000Z' }],
        path: [{ node: 'parked', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'failed' }],
      }),
    ],
  }))

  assert.equal(bucketOf(reading.nodeById.parked), 'shelved', 'a verdict of failed parks it waiting for a person, in the shelved bucket')
  assert.equal(bucketOf(reading.nodeById.busy), 'run')
  assert.equal(bucketOf(reading.nodeById.idle), 'todo')
  assert.equal(bucketOf(reading.nodeById.done), 'done')
})

test('the triage rank: the buckets\' own order, splitting the not-started half into ready and still waiting', () => {
  const reading = readProject(record({
    nodes: {
      gated: node({ mode: 'manual' }),
      parked: node({ status: undefined }),
      busy: node(),
      ready: node(),
      waiting: node({ dependencies: ['ready'] }),
      done: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      cycle({
        holding: [{ id: 'busy', since: '2026-03-10T11:00:00.000Z' }],
        path: [{ node: 'parked', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'failed' }],
      }),
    ],
  }))

  assert.equal(rankOf(reading.nodeById.gated), 0, 'a cell that needs a person ranks first')
  assert.equal(rankOf(reading.nodeById.parked), 0, 'a parked cell ranks in the waiting tier too, whatever its delivery is right now')
  assert.equal(rankOf(reading.nodeById.busy), 1, 'in someone else\'s hands ranks next')
  assert.equal(rankOf(reading.nodeById.ready), 2, 'ready ranks third')
  assert.equal(rankOf(reading.nodeById.waiting), 3, 'still owing a prerequisite ranks fourth')
  assert.equal(rankOf(reading.nodeById.done), 4, 'settled ranks last')
})

test('a card\'s moment: the gate\'s before the hold\'s, the hold\'s before the step\'s end, the end before delivery, delivery before creation', () => {
  const reading = readProject(record({
    nodes: {
      gated: node({ mode: 'manual', created_at: '2026-03-10T06:00:00.000Z' }),
      held: node({ created_at: '2026-03-10T06:00:00.000Z' }),
      stepped: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z', created_at: '2026-03-10T06:00:00.000Z' }),
      created: node({ created_at: '2026-03-10T06:00:00.000Z' }),
      bare: node(),
    },
    cycles: [
      {
        id: 'c1',
        holding: [{ id: 'gated', since: '2026-03-10T07:00:00.000Z' }],
        path: [{ node: 'gated', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }],
      },
      {
        id: 'c2',
        holding: [{ id: 'held', since: '2026-03-10T07:00:00.000Z' }],
        path: [
          { node: 'held', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' },
          { node: 'stepped', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }))

  assert.equal(reading.nodeById.gated.stampAt?.toISOString(), '2026-03-10T08:00:00.000Z', 'the gate moment comes before the hold: 08:00 wins, the 07:00 hold does not step up')
  assert.equal(reading.nodeById.held.stampAt?.toISOString(), '2026-03-10T07:00:00.000Z', 'the hold moment comes before the step ends')
  assert.equal(reading.nodeById.stepped.stampAt?.toISOString(), '2026-03-10T09:00:00.000Z', 'the step ending comes before the delivery moment')
  assert.equal(reading.nodeById.created.stampAt?.toISOString(), '2026-03-10T06:00:00.000Z', 'a cell with nothing else falls to its creation moment')
  assert.equal(reading.nodeById.bare.stampAt, null, 'no moment at all is none, nothing else stands in')
})

test('which cycles a cell belongs to: the subgraphs that color it in plus the one holding it now; detail, blocked count and inking all read this one', () => {
  const reading = readProject(record({
    nodes: {
      carried: node({ status: undefined }),
      plain: node(),
    },
    cycles: [
      /* c1 holds the cell; c2 colored it in and a verdict parked it. */
      cycle({ id: 'c2', nodes: ['carried'], path: [{ node: 'carried', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'failed' }] }),
      cycle({ id: 'c1', holding: [{ id: 'carried', since: '2026-03-10T10:00:00.000Z' }] }),
    ],
  }))

  assert.deepEqual([...ownersOf(reading.nodeById.carried)], ['c2', 'c1'], 'the subgraph that colors it in first, the holding cycle takes a share too')
  assert.deepEqual([...ownersOf(reading.nodeById.plain)], [], 'no cycle colors it in and none holds it: it belongs to none')
  assert.deepEqual(reading.cycleById.c1.parked, ['carried'], 'a cycle holding it and with a parked verdict counts it in the blocked count')
  assert.deepEqual(nodesOf('shelved', reading.cycleById.c1, reading).map((one) => one.id), ['carried'],
    'the same criterion: the detail\'s shelved group and the blocked count name the same cell')
  assert.deepEqual(reading.cycleById.c2.parked, ['carried'], 'the cycle that colored it in records the same parking')
})

test('a cell two cycles walked but neither colored in: the steps say where it has been, not who owns it', () => {
  const reading = readProject(record({
    nodes: { rerun: node() },
    cycles: [
      /* c1 walked the cell first; c2 re-ran the same cell later and left it standing. */
      cycle({ id: 'c1', path: [{ node: 'rerun', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] }),
      cycle({ id: 'c2', path: [{ node: 'rerun', started_at: '2026-03-10T10:00:00.000Z', ended_at: '2026-03-10T11:00:00.000Z', result: 'completed' }] }),
    ],
  }))
  const one = reading.nodeById.rerun

  assert.deepEqual([...one.cycleIds], ['c1', 'c2'], 'both cycles walked this cell: the record counts both as having touched it')
  assert.deepEqual([...one.ownedBy], [], 'neither colored it into its subgraph: walking is not owning')
  assert.deepEqual([...ownersOf(one)], [], 'no cycle owns it and none holds it')
  assert.equal(belongsTo(one, 'c1'), false, 'a cell a line merely walked is not colored into it')
  assert.deepEqual(nodesOf('ready', reading.cycleById.c1, reading), [], 'the scope is the subgraph: a walked cell is not in it')
})

test('a cycle\'s state is the record\'s five words, in the record\'s own order: paused dominates, and archived is not idle', () => {
  const reading = readProject(record({
    nodes: {
      parked: node({ status: undefined }),
      busy: node(),
      gate: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      later: node(),
      done: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      held: node(),
    },
    cycles: [
      /* c1: nothing in hand, last step failed and the cell still shelved -> waiting. */
      cycle({ id: 'c1', nodes: ['parked'], path: [{ node: 'parked', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'failed' }] }),
      /* c2: holding a node -> running. */
      cycle({ id: 'c2', holding: [{ id: 'busy', since: '2026-03-10T10:00:00.000Z' }] }),
      /* c3: nothing in hand, last step an unapproved checkpoint, and its subgraph still owes work -> waiting. */
      cycle({ id: 'c3', nodes: ['gate', 'later'], path: [{ node: 'gate', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] }),
      /* c4: colored, held and walked nothing at all -> idle (there is nothing finished to have archived). */
      cycle({ id: 'c4' }),
      /* c5: its whole subgraph is delivered and nothing is held -> archived. */
      cycle({ id: 'c5', nodes: ['done'], path: [{ node: 'done', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] }),
      /* c6: the pause bit is on, and every other criterion points elsewhere -> paused wins. */
      cycle({ id: 'c6', paused: true, nodes: ['gate', 'later'], holding: [{ id: 'held', since: '2026-03-10T10:00:00.000Z' }], path: [{ node: 'gate', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] }),
    ],
  }))

  assert.equal(reading.cycleById.c1.state, 'waiting', 'stopped on a shelved last step -> waiting')
  assert.equal(reading.cycleById.c2.state, 'running', 'holding a node -> running')
  assert.equal(reading.cycleById.c3.state, 'waiting', 'stopped on an unapproved checkpoint -> waiting')
  assert.equal(reading.cycleById.c4.state, 'idle', 'nothing colored, nothing held, nothing walked -> idle')
  assert.equal(reading.cycleById.c5.state, 'archived', 'a fully delivered subgraph with nothing held -> archived')
  assert.equal(reading.cycleById.c6.state, 'paused', 'the pause bit dominates running and waiting alike')
})
