/* The model layer's reading segment: invariants only — how the four readings are computed, what
 * readings are given at the edges, and what stays blank when the record has no such moment.
 * When a sample changes the assertions follow; no layout and no snapshots are locked.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { ownersOf, readAchievements, readMilestones, readProject } from '../src/model/index.ts'
import { AT, cycle, node, record } from './helpers/record-fixtures.mjs'

function step(id, started, ended, result) {
  return { node: id, started_at: started, ended_at: ended, result }
}

const ids = (list) => list.map((item) => item.id)
const nodesOf = (list) => list.map((item) => item.node)

test('an empty record: all four readings are empty, and it says nothing', () => {
  const reading = readProject(record())

  assert.deepEqual(reading.nodes, [])
  assert.deepEqual(reading.cycles, [])
  assert.deepEqual(reading.instructions, [])
  assert.deepEqual(reading.columns, { completed: [], running: [], shelved: [], todo: [], ready: [], blocked: [] })
})

test('what comes in is not a moment: it is reported on the spot', () => {
  assert.throws(() => readProject(record({ at: new Date('not a moment') })), TypeError)
})

test('running follows the cycle record\'s holding relation: the card\'s own word stays not started', () => {
  const reading = readProject(record({
    nodes: { n1: node() },
    cycles: [cycle({ holding: [{ id: 'n1', since: '2026-03-10T11:00:00.000Z' }] })],
  }))
  const n1 = reading.nodeById.n1

  assert.equal(n1.state, 'todo', 'a card a cycle is working on still reads not started')
  assert.equal(n1.running, true)
  assert.deepEqual(n1.heldBy, ['c1'])
  assert.deepEqual(ids(reading.columns.running), ['n1'])
  assert.deepEqual(reading.columns.todo, [], 'a running cell is not in the not-started column')
  assert.equal(n1.heldSince.getTime(), Date.parse('2026-03-10T11:00:00.000Z'))
  assert.equal(n1.startedAt, null, 'the step has not started: the record has no such moment')
  assert.equal(n1.elapsedSeconds, null, 'no moment means no duration, never 0')
})

test('ready needs all three criteria', () => {
  const reading = readProject(record({
    nodes: {
      done: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      r1: node({ dependencies: ['done'] }),
      s1: node({ status: 'shelved', dependencies: ['done'] }),
      h1: node({ dependencies: ['done'] }),
      w1: node({ dependencies: ['nope'] }),
    },
    cycles: [cycle({ holding: [{ id: 'h1', since: '2026-03-10T11:00:00.000Z' }] })],
  }))

  assert.deepEqual(ids(reading.columns.ready), ['r1'], 'prerequisites delivered and no one holding it: only then is it ready')
  assert.equal(reading.nodeById.s1.ready, false, 'without the first: a parked cell waiting on a person is not dressed up as ready')
  assert.equal(reading.nodeById.h1.ready, false, 'without the third: one in someone else\'s hand is not dressed up as ready')
  assert.equal(reading.nodeById.w1.ready, false, 'without the second: undelivered prerequisites mean not ready')
  assert.deepEqual(reading.nodeById.w1.openDependencies, ['nope'], 'a dependency the record lacks counts as undelivered')
})

test('a single parked node waiting on a person: the shelved column holds exactly one, everything else is empty', () => {
  const reading = readProject(record({
    nodes: { only: node({ status: 'shelved', updated_at: '2026-03-09T00:00:00.000Z' }) },
  }))
  const only = reading.nodeById.only

  assert.deepEqual(ids(reading.columns.shelved), ['only'])
  assert.deepEqual(reading.columns.completed, [])
  assert.deepEqual(reading.columns.running, [])
  assert.deepEqual(reading.columns.todo, [])
  assert.equal(only.state, 'shelved')
  assert.equal(only.gate.kind, 'shelved', 'the gate says only which kind, its name is the client\'s word')
  assert.equal(only.parkedSince, null, 'no verdict step means no such moment')
})

test('one node failed then delivered: it reads delivered, not parked waiting on a person', () => {
  const reading = readProject(record({
    nodes: { n: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }) },
    cycles: [cycle({
      path: [
        step('n', '2026-03-09T08:00:00.000Z', '2026-03-09T09:00:00.000Z', 'failed'),
        step('n', '2026-03-10T08:00:00.000Z', '2026-03-10T10:00:00.000Z', 'completed'),
      ],
    })],
  }))
  const n = reading.nodeById.n

  assert.equal(n.state, 'completed')
  assert.equal(n.gate, null, 'a delivered auto cell needs no person')
  assert.deepEqual(ids(reading.columns.completed), ['n'])
  assert.deepEqual(reading.columns.shelved, [], 'the later successful step brought it back out of the parked state')
  assert.equal(n.steps.length, 2)
  assert.equal(n.seconds, 3600, 'its own step is the first the record walked')
})

test('one node failed, the rerun settled on completed, and the cell has no delivery moment: it reads not started', () => {
  /* `updated_at` is later than the moment of reading, so this word was not written yet at that
   * time: status can only be judged from the steps walked, and the last step to settle brought
   * back completed. */
  const reading = readProject(record({
    nodes: { n: node({ status: 'completed', updated_at: '2026-03-10T13:00:00.000Z' }) },
    cycles: [cycle({
      path: [
        step('n', '2026-03-09T08:00:00.000Z', '2026-03-09T09:00:00.000Z', 'failed'),
        step('n', '2026-03-10T08:00:00.000Z', '2026-03-10T10:00:00.000Z', 'completed'),
      ],
    })],
  }))
  const n = reading.nodeById.n

  assert.equal(n.state, 'todo', 'the last step to settle brought back completed, so the cell is back in play')
  assert.equal(n.ready, true, 'prerequisites delivered, nobody holding it, so it is ready')
  assert.equal(n.gate, null, 'a cell back in play needs no person')
  assert.equal(n.parkedSince, null, 'no parking here means no such moment')
  assert.deepEqual(ids(reading.columns.todo), ['n'])
  assert.deepEqual(reading.columns.shelved, [], 'the earlier run\'s verdict is overwritten by the rerun')
  assert.deepEqual(ids(reading.columns.ready), ['n'])
})

test('the older holding spelling: the single-valued current_node / current_started_at on the cycle is read too', () => {
  const old = readProject(record({
    nodes: { n1: node() },
    cycles: [cycle({ current_node: 'n1', current_started_at: '2026-03-10T11:00:00.000Z' })],
  }))
  const n1 = old.nodeById.n1

  assert.equal(n1.state, 'todo', 'the card\'s own word still reads not started')
  assert.equal(n1.running, true)
  assert.deepEqual(n1.heldBy, ['c1'])
  assert.equal(n1.heldSince.getTime(), Date.parse('2026-03-10T11:00:00.000Z'))
  assert.deepEqual(old.cycleById.c1.holding, [{ nodeId: 'n1', since: new Date('2026-03-10T11:00:00.000Z') }])
  assert.deepEqual(ids(old.columns.running), ['n1'])

  /* That moment has not been picked up yet: the record writes it later on. */
  const later = readProject(record({
    nodes: { n1: node() },
    cycles: [cycle({ current_node: 'n1', current_started_at: '2026-03-10T13:00:00.000Z' })],
  }))

  assert.equal(later.nodeById.n1.running, false)
  assert.deepEqual(later.nodeById.n1.heldBy, [])
  assert.equal(later.nodeById.n1.heldSince, null, 'the record has no such moment: empty, nothing made up')
  assert.deepEqual(later.cycleById.c1.holding, [])
})

test('moment cutting: the record\'s own word counts only once written by that moment', () => {
  const nodes = { n: node({ status: 'todo', updated_at: '2026-03-10T11:30:00.000Z' }) }
  const cycles = [cycle({ path: [step('n', '2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z', 'failed')] })]

  const early = readProject(record({ nodes, cycles, at: new Date('2026-03-10T11:00:00.000Z') }))
  const late = readProject(record({ nodes, cycles }))

  assert.equal(early.nodeById.n.state, 'shelved', 'the word "not started" is not yet written at that moment, so it reads from the verdict step')
  assert.equal(early.nodeById.n.parkedSince.getTime(), Date.parse('2026-03-10T10:00:00.000Z'))
  assert.equal(late.nodeById.n.state, 'todo', 'the word is written: the record says it is back in play')
})

test('delivery reads its own moment: not yet reached means not yet delivered', () => {
  const early = readProject(record({
    nodes: { n: node({ status: 'completed', completed_at: '2026-03-10T13:00:00.000Z' }) },
    at: new Date('2026-03-10T12:00:00.000Z'),
  }))
  const word = readProject(record({ nodes: { n: node({ status: 'completed' }) } }))

  assert.equal(early.nodeById.n.state, 'todo')
  assert.equal(early.nodeById.n.completedAt, null, 'that moment has not arrived, so the reading has no such moment')
  assert.equal(word.nodeById.n.state, 'completed', 'with no delivery moment in the record at all, its own word is what counts')
})

test('the human gate: one word + that moment, and a cell needing nobody has no such word', () => {
  const shelved = readProject(record({
    nodes: { s: node({ status: 'shelved', updated_at: '2026-03-10T11:00:00.000Z' }) },
    cycles: [cycle({ path: [step('s', '2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z', 'stopped')] })],
  }))
  assert.deepEqual(shelved.nodeById.s.gate, {
    kind: 'shelved', since: new Date('2026-03-10T10:00:00.000Z'),
  })

  /* That word was not written yet at that moment (its last modification is later than the moment
   * of reading): read from the verdict step. */
  const bySteps = readProject(record({
    nodes: { s: node({ updated_at: '2026-03-10T13:00:00.000Z' }) },
    cycles: [cycle({ path: [step('s', '2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z', 'failed')] })],
  }))
  assert.equal(bySteps.nodeById.s.state, 'shelved')
  assert.equal(bySteps.nodeById.s.gate.kind, 'shelved')
  assert.equal(bySteps.nodeById.s.gate.since.getTime(), Date.parse('2026-03-10T10:00:00.000Z'))

  const manual = readProject(record({
    nodes: { m: node({ mode: 'manual' }) },
    cycles: [cycle({ path: [step('m', '2026-03-10T09:00:00.000Z', null, null)] })],
  }))
  assert.equal(manual.nodeById.m.gate.kind, 'manual')
  assert.equal(Object.hasOwn(manual.nodeById.m.gate, 'word'), false, 'the gate no longer carries a word: the kind alone says which')
  assert.equal(manual.nodeById.m.gate.since.getTime(), Date.parse('2026-03-10T09:00:00.000Z'))

  const hand = readProject(record({ nodes: { m: node({ mode: 'manual' }) } }))
  assert.equal(hand.nodeById.m.gate.kind, 'manual')
  assert.equal(hand.nodeById.m.gate.since, null, 'the record has no such moment: empty, nothing made up')

  /* A checkpoint's gate: delivered, this delivery not approved, and no dependent picked up at or
   * after the delivery. With no dependent at all, nothing proves the checkpoint released the line. */
  const checkpoint = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:20:00.000Z' }) },
    cycles: [cycle({ path: [step('cp', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] })],
  }))
  assert.equal(checkpoint.nodeById.cp.gate.kind, 'checkpoint', 'delivered and nobody approved it: the gate stays lit')
  assert.equal(Object.hasOwn(checkpoint.nodeById.cp.gate, 'word'), false, 'the gate no longer carries a word: the kind alone says which')
  assert.equal(
    checkpoint.nodeById.cp.gate.since.getTime(),
    Date.parse('2026-03-10T09:20:00.000Z'),
    'that moment is the delivery moment; when the step settled is irrelevant',
  )

  const approved = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z', approved_at: '2026-03-10T10:00:00.000Z' }) },
  }))
  assert.equal(approved.nodeById.cp.gate, null, 'approved after delivery: this delivery was approved, so the gate is gone')

  const approvedEarly = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T10:00:00.000Z', approved_at: '2026-03-10T09:00:00.000Z' }) },
  }))
  assert.equal(approvedEarly.nodeById.cp.gate.kind, 'checkpoint', 'a redelivery moves the delivery moment past that approval: the old approval does not count, the gate is back')
  assert.equal(approvedEarly.nodeById.cp.gate.since.getTime(), Date.parse('2026-03-10T10:00:00.000Z'))

  const moved = readProject(record({
    nodes: {
      cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      after: node({ status: 'completed', completed_at: '2026-03-10T10:30:00.000Z' }),
    },
    cycles: [cycle({
      path: [
        step('cp', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed'),
        step('after', '2026-03-10T10:00:00.000Z', '2026-03-10T10:30:00.000Z', 'completed'),
      ],
    })],
  }))
  assert.equal(moved.nodeById.cp.gate.kind, 'checkpoint', 'a cycle moving on to a node that does not depend on it proves nothing: the gate stands')
  assert.equal(moved.nodeById.after.gate, null, 'an auto cell needs no person')

  const shapes = readProject(record({
    nodes: {
      late: node({
        mode: 'checkpoint', status: 'completed',
        completed_at: '2026-03-10T09:00:44Z', approved_at: '2026-03-10T09:00:44.500000Z',
      }),
      early: node({
        mode: 'checkpoint', status: 'completed',
        completed_at: '2026-03-10T09:00:44.500000Z', approved_at: '2026-03-10T09:00:44Z',
      }),
    },
  }))
  assert.equal(shapes.nodeById.late.gate, null, 'two moment shapes mixed: an approval half a second later counts as approved by moment comparison')
  assert.equal(shapes.nodeById.early.gate.kind, 'checkpoint', 'an approval half a second earlier would read backwards under string comparison; by moment it is unapproved')

  const undated = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed' }) },
  }))
  assert.equal(undated.nodeById.cp.gate.kind, 'checkpoint', 'delivery said but no delivery moment: there is no delivery to approve, so the gate stays lit')
  assert.equal(undated.nodeById.cp.gate.since, null, 'the record has no such moment: empty, nothing made up')

  const running = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint' }) },
  }))
  assert.equal(running.nodeById.cp.gate, null, 'a checkpoint not yet delivered: the gate is not on it')
})

/* The rehearsal: approved in conversation and carried out by `advance`, the delivery has no
 * `approved_at` on disk. A dependent cannot start before its dependency was delivered, so the
 * dependent's pickup is the record's own proof the checkpoint released the line. */
test('the rehearsal: a checkpoint with no approved_at, its dependent picked up after the delivery: the gate is closed', () => {
  const reading = readProject(record({
    nodes: {
      cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-11-19T14:57:02.000Z' }),
      dep: node({ dependencies: ['cp'] }),
    },
    cycles: [cycle({
      path: [
        step('cp', '2026-11-19T14:00:00.000Z', '2026-11-19T14:57:02.000Z', 'completed'),
        step('dep', '2026-11-19T17:51:21.000Z', null, null),
      ],
    })],
    at: new Date('2026-11-19T18:00:00.000Z'),
  }))

  assert.equal(reading.nodeById.cp.gate, null, 'a dependent started after the delivery: the checkpoint no longer holds the line')
})

test('a dependent a cycle takes hold of after the delivery: the gate is closed by the wait alone', () => {
  const reading = readProject(record({
    nodes: {
      cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-11-19T14:57:02.000Z' }),
      dep: node({ dependencies: ['cp'] }),
    },
    cycles: [cycle({ holding: [{ id: 'dep', since: '2026-11-19T17:51:21.000Z' }] })],
    at: new Date('2026-11-19T18:00:00.000Z'),
  }))

  assert.equal(reading.nodeById.cp.gate, null, 'a dependent a cycle holds after the delivery: the pickup proves the block was released')
})

test('a dependent picked up before the delivery proves nothing: the checkpoint gate stands', () => {
  const reading = readProject(record({
    nodes: {
      cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:20:00.000Z' }),
      dep: node({ dependencies: ['cp'] }),
    },
    cycles: [cycle({ path: [step('dep', '2026-03-10T08:00:00.000Z', null, null)] })],
  }))

  assert.equal(reading.nodeById.cp.gate.kind, 'checkpoint', 'a pickup that cannot be after the delivery says nothing: the gate stands')
})

/* ---- What the card's one moment is of --------------------------------------
 * The stamp's moment is picked by the reading's own priority chain, and which transition it names
 * is judged by that same chain, in the same pass — the drawing reads the pair and never picks
 * among the moments a second time. */

test('the stamp names which of the card\'s moments it is, by the same chain that picked it', () => {
  const reading = readProject(record({
    nodes: {
      fresh: node({ created_at: '2026-03-01T00:00:00.000Z' }),
      taken: node({ created_at: '2026-03-01T00:00:00.000Z' }),
      walked: node({ created_at: '2026-03-01T00:00:00.000Z', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      parked: node({ created_at: '2026-03-01T00:00:00.000Z', status: 'shelved', updated_at: '2026-03-10T11:00:00.000Z' }),
    },
    cycles: [cycle({
      holding: [{ id: 'taken', since: '2026-03-10T11:00:00.000Z' }],
      path: [
        step('walked', '2026-03-10T08:00:00.000Z', '2026-03-10T09:30:00.000Z', 'completed'),
        step('parked', '2026-03-10T09:00:00.000Z', '2026-03-10T09:30:00.000Z', 'failed'),
      ],
    })],
  }))
  const byId = reading.nodeById

  assert.equal(byId.fresh.stampKind, 'added', 'never walked, never held: the plan taking it in is the news')
  assert.equal(byId.fresh.stampAt.getTime(), Date.parse('2026-03-01T00:00:00.000Z'))
  assert.equal(byId.taken.stampKind, 'started', 'a line holds it: the pick-up is the news')
  assert.equal(byId.taken.stampAt.getTime(), Date.parse('2026-03-10T11:00:00.000Z'))
  assert.equal(byId.walked.stampKind, 'delivered', 'the round came to rest: the delivery is the news')
  assert.equal(byId.walked.stampAt.getTime(), Date.parse('2026-03-10T09:30:00.000Z'), 'the step\'s own close is the delivery\'s moment, the chain\'s own pick')
  assert.equal(byId.parked.stampKind, 'shelved', 'the verdict came back not delivered: the parking is the news')
  assert.equal(byId.parked.stampAt.getTime(), Date.parse('2026-03-10T09:30:00.000Z'), 'that moment is the verdict\'s own end')

  /* Delivered with no step on disk at all: the delivery moment itself is the chain's pick. */
  const silent = readProject(record({
    nodes: { n: node({ status: 'completed', completed_at: '2026-03-09T00:00:00.000Z' }) },
  }))
  assert.equal(silent.nodeById.n.stampKind, 'delivered')
  assert.equal(silent.nodeById.n.stampAt.getTime(), Date.parse('2026-03-09T00:00:00.000Z'))
})

test('a waiting checkpoint\'s stamp is its delivery; a manual cell\'s stamp is the round it started', () => {
  const waiting = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:20:00.000Z' }) },
    cycles: [cycle({ path: [step('cp', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] })],
  }))
  assert.equal(waiting.nodeById.cp.stampKind, 'delivered', 'the gate stands on the delivery, so the stamp is the delivery')
  assert.equal(waiting.nodeById.cp.stampAt.getTime(), Date.parse('2026-03-10T09:20:00.000Z'))

  const manual = readProject(record({
    nodes: { m: node({ mode: 'manual', created_at: '2026-03-01T00:00:00.000Z' }) },
    cycles: [cycle({ holding: [{ id: 'm', since: '2026-03-10T11:00:00.000Z' }], path: [step('m', '2026-03-10T11:30:00.000Z', null, null)] })],
  }))
  assert.equal(manual.nodeById.m.stampKind, 'started', 'a manual cell in someone\'s hands: the round it started is the news')
  assert.equal(manual.nodeById.m.stampAt.getTime(), Date.parse('2026-03-10T11:30:00.000Z'))
})

test('a checkpoint the line has not reached is ahead; delivered to a person, or released, is not', () => {
  const ahead = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', created_at: '2026-03-01T00:00:00.000Z' }) },
  }))
  assert.equal(ahead.nodeById.cp.checkpointAhead, true, 'checkpoint mode, no gate, not delivered: the promise stands')

  const inHand = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', created_at: '2026-03-01T00:00:00.000Z' }) },
    cycles: [cycle({ holding: [{ id: 'cp', since: '2026-03-10T11:00:00.000Z' }] })],
  }))
  assert.equal(inHand.nodeById.cp.checkpointAhead, true, 'being walked toward the checkpoint is still not having reached it')

  const parked = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'shelved', updated_at: '2026-03-10T11:00:00.000Z' }) },
    cycles: [cycle({ path: [step('cp', '2026-03-10T09:00:00.000Z', '2026-03-10T09:30:00.000Z', 'failed')] })],
  }))
  assert.equal(parked.nodeById.cp.checkpointAhead, false, 'a parked cell wears its shelved gate, not the promise')

  const waiting = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:20:00.000Z' }) },
  }))
  assert.equal(waiting.nodeById.cp.checkpointAhead, false, 'delivered and waiting on a person: the gate says it, not the promise')

  const released = readProject(record({
    nodes: { cp: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z', approved_at: '2026-03-10T10:00:00.000Z' }) },
  }))
  assert.equal(released.nodeById.cp.checkpointAhead, false, 'delivered and released: neither gate nor promise')

  const auto = readProject(record({ nodes: { n: node() } }))
  assert.equal(auto.nodeById.n.checkpointAhead, false, 'only a checkpoint mode promises a stop')
})

test('the cycle: what it holds, what steps it walked, who under it waits on a person', () => {
  const reading = readProject(record({
    nodes: {
      held: node(),
      walked: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      open: node(),
      parked: node(),
    },
    cycles: [cycle({
      holding: [{ id: 'held', since: '2026-03-10T11:00:00.000Z' }],
      path: [
        step('walked', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed'),
        step('open', '2026-03-10T11:30:00.000Z', null, null),
        step('parked', '2026-03-10T13:00:00.000Z', '2026-03-10T13:30:00.000Z', 'failed'),
      ],
    })],
  }))
  const c1 = reading.cycleById.c1

  assert.equal(c1.state, 'running')
  assert.deepEqual(c1.holding, [{ nodeId: 'held', since: new Date('2026-03-10T11:00:00.000Z') }])
  assert.deepEqual(nodesOf(c1.path), ['walked'], 'a step not yet settled at that moment does not count as walked')
  assert.equal(c1.lastStep.node, 'walked')
  assert.deepEqual(c1.parked, [], 'no one is parked at that moment')
})

test('the payload the data bridge hands in works as input directly', () => {
  const payload = {
    workspaceRoot: 'C:\\workspace-for-tests',
    recordPath: '.superworker',
    sources: { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'missing', sparks: 'missing' },
    nodes: { n1: node() },
    cycles: [cycle()],
    instructions: [],
    issues: {},
    sparks: {},
  }
  const reading = readProject({ ...payload, at: AT })

  assert.equal(reading.nodeById.n1.state, 'todo')
  assert.deepEqual(reading.cycles.map((item) => item.id), ['c1'])
})

test('the version that writes the session on the record itself: the session comes out as is, and unwritten cells have no such field', () => {
  const reading = readProject(record({
    nodes: {
      n1: node({ dsh_session: 'session-7' }),
      n2: node({ dsh_session: '' }),
      n3: node(),
    },
  }))

  assert.equal(reading.nodeById.n1.session, 'session-7')
  assert.equal(reading.nodeById.n2.session, undefined)
  assert.equal(reading.nodeById.n3.session, undefined)
})

test('a plugin source: the record\'s own inserted_by comes out as insertedBy, and a cell the plan named has no such field', () => {
  const reading = readProject(record({
    nodes: {
      laid: node({ inserted_by: 'review' }),
      blank: node({ inserted_by: '' }),
      plain: node(),
    },
  }))

  assert.equal(reading.nodeById.laid.insertedBy, 'review', 'the source is the record\'s own word, carried verbatim')
  assert.equal(Object.hasOwn(reading.nodeById.blank, 'insertedBy'), false, 'an empty cell counts as unwritten, like every other text field')
  assert.equal(Object.hasOwn(reading.nodeById.plain, 'insertedBy'), false, 'a node the plan itself named has no source: absent, never a default')
})

test('the retired work kind: no cycle reading carries it, whatever the record still says', () => {
  const art = readProject(record({ cycles: [cycle({ kind: 'art' })] }))
  const plain = readProject(record({ cycles: [cycle()] }))

  assert.equal(Object.hasOwn(art.cycleById.c1, 'kind'), false, 'the vocabulary is gone from the reading, not defaulted')
  assert.equal(Object.hasOwn(plain.cycleById.c1, 'kind'), false, 'a line that named no kind invents nothing either')
})

test('a milestone carries no work kind either: the retired word stops at the record', () => {
  const line = cycle({
    kind: 'doc',
    nodes: ['a'],
    path: [step('a', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')],
  })
  const delivered = { a: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }) }
  const [milestone] = readMilestones(readProject(record({ nodes: delivered, cycles: [line] })))

  assert.notEqual(milestone, undefined, 'the delivered line folds into a milestone')
  assert.equal(Object.hasOwn(milestone, 'kind'), false, 'the milestone projection drops the field with the rest of the vocabulary')
})

test('reading does not change the record handed to it', () => {
  const input = record({
    nodes: { n1: node({ dependencies: ['n2'] }), n2: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [cycle({ holding: [{ id: 'n1', since: '2026-03-10T11:00:00.000Z' }], path: [step('n2', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] })],
  })
  const snapshot = structuredClone(input)

  readProject(input)

  assert.deepEqual(input, snapshot, 'none of the five records nor the moment may be changed')
})

test('the unassigned list: an unfinished cell no subgraph colors in and no cycle holds; a colored or held one is out, and so is a delivered one', () => {
  const reading = readProject(record({
    nodes: {
      colored: node(),
      held: node(),
      free: node(),
      parkedFree: node({ status: 'shelved', updated_at: '2026-03-09T00:00:00.000Z' }),
      delivered: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [cycle({
      nodes: ['colored'],
      holding: [{ id: 'held', since: '2026-03-10T11:00:00.000Z' }],
    })],
  }))

  assert.deepEqual(ids(reading.unassigned), ['free', 'parkedFree'],
    'the not-started and the parked cells nobody owns, in record order')
  assert.deepEqual(ids(reading.unassigned), ids(reading.nodes.filter((one) => one.state !== 'completed' && ownersOf(one).length === 0)),
    'the list is the reading\'s own ownership criterion, not a second one')
  assert.equal(reading.nodeById.delivered.id, 'delivered')
  assert.deepEqual(ownersOf(reading.nodeById.delivered), [], 'an unowned cell is still unowned when it is delivered - it is simply no longer owed a line')
})

test('the unassigned list is empty when every unfinished cell has an owner: the page then has no gate to draw', () => {
  const reading = readProject(record({
    nodes: { a: node(), b: node() },
    cycles: [
      cycle({ nodes: ['a'] }),
      cycle({ id: 'c2', holding: [{ id: 'b', since: '2026-03-10T11:00:00.000Z' }] }),
    ],
  }))

  assert.deepEqual(reading.unassigned, [], 'nothing unassigned: an empty list, never a zero to print')
})

test('the unassigned reading follows an older line\'s walked steps and not its path: only coloring and claims assign', () => {
  const reading = readProject(record({
    nodes: { old: node() },
    cycles: [cycle({ path: [step('old', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] })],
  }))

  assert.deepEqual(ids(reading.unassigned), ['old'], 'a line that walked the cell but never colored it in owns nothing')
})

/* ---- What a delivered line measured ---------------------------------------
 * A line's time is the sum of the durations its own steps recorded over the cells it stands for. A
 * step the record wrote no duration for contributes nothing, and a line no step of which carried one
 * has no measurement at all — never a 0 that would read as "this took no time". */

/** A line over the given cells, with one step per cell at the given second offsets. */
function measuredLine(id, nodeIds, started, ended, result = 'completed') {
  return cycle({
    id,
    nodes: nodeIds,
    path: nodeIds.map((cell) => step(cell, started, ended, result)),
  })
}

test('a milestone\'s measured time: its own steps\' durations summed, and nothing invented for a step that wrote none', () => {
  const reading = readProject(record({
    nodes: {
      a1: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      a2: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
      b1: node({ status: 'completed', completed_at: '2026-03-10T11:00:00.000Z' }),
    },
    cycles: [
      /* 08:00→08:10 and 09:00→09:30: ten minutes plus thirty minutes, 2400 seconds in one sum. */
      cycle({
        id: 'phase',
        nodes: ['a1', 'a2'],
        path: [
          step('a1', '2026-03-10T08:00:00.000Z', '2026-03-10T08:10:00.000Z', 'completed'),
          step('a2', '2026-03-10T09:00:00.000Z', '2026-03-10T09:30:00.000Z', 'completed'),
        ],
      }),
      /* A step with no end moment: the record measured nothing, so it adds nothing. */
      cycle({ id: 'open', nodes: ['b1'], path: [step('b1', '2026-03-10T11:00:00.000Z', undefined, undefined)] }),
    ],
  }))

  const [phase, open] = readMilestones(reading)
  assert.equal(phase.seconds, 2400, 'the line\'s own two steps are summed; the card states one total, not a second arithmetic on the page')
  assert.equal(open.seconds, null, 'a line whose only step carries no end moment has no measurement: null, never 0')
})

test('a milestone\'s measured time counts only its own steps, and a line with no steps measures nothing at all', () => {
  const reading = readProject(record({
    nodes: {
      mine: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      theirs: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      quiet: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      /* The line's own step on its own cell, plus a long step it walked on someone else's cell: only
       * the first is this line's work over the cells it stands for. */
      cycle({
        id: 'mine',
        nodes: ['mine'],
        path: [
          step('mine', '2026-03-10T08:00:00.000Z', '2026-03-10T08:05:00.000Z', 'completed'),
          step('theirs', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed'),
        ],
      }),
      /* A line archived by its coloring alone: it wrote no step, so it has no time. */
      cycle({ id: 'quiet', nodes: ['quiet'] }),
    ],
  }))

  const byId = Object.fromEntries(readMilestones(reading).map((one) => [one.cycleId, one]))
  assert.equal(byId.mine.seconds, 300, 'a step on a cell this line does not stand for is not this line\'s time')
  assert.equal(byId.quiet.seconds, null, 'no step at all is no measurement, not an empty sum of zero')
})

test('a milestone\'s measured time reads a re-run cell once, the same first step the board reads for that cell', () => {
  /* A cell this line walked twice: the record keeps both walks, and only the first one is the cell's
   * own time — the reading `NodeReading.seconds` takes on the board. A milestone that summed both
   * would state a different figure for the same cell than the row it stands for. */
  const reading = readProject(record({
    nodes: { reran: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [
      cycle({
        id: 'twice',
        nodes: ['reran'],
        path: [
          step('reran', '2026-03-10T08:00:00.000Z', '2026-03-10T08:01:00.000Z', 'completed'),
          step('reran', '2026-03-10T09:00:00.000Z', '2026-03-10T09:02:00.000Z', 'completed'),
        ],
      }),
    ],
  }))

  const milestone = readMilestones(reading)[0]
  assert.equal(milestone.seconds, 60, 'the cell\'s first walk is its own time; the re-run does not add to it')
  assert.equal(reading.nodeById.reran.seconds, milestone.seconds,
    'the milestone and the cell it stands for state one figure for the same work')
})

test('the achievements reading: the delivered lines in the order the past is read, and the totals those readings come to', () => {
  const reading = readProject(record({
    nodes: {
      early: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      later: node({ status: 'completed', completed_at: '2026-03-10T11:00:00.000Z' }),
      /* Delivered by the record's own word with no delivery moment written: the line has no moment to
       * stand on, so it reads last. */
      silent: node({ status: 'completed' }),
      inPlay: node(),
    },
    cycles: [
      measuredLine('first', ['early'], '2026-03-10T08:00:00.000Z', '2026-03-10T08:10:00.000Z'),
      measuredLine('second', ['later'], '2026-03-10T10:00:00.000Z', '2026-03-10T10:20:00.000Z'),
      cycle({ id: 'third', nodes: ['silent'] }),
      cycle({ id: 'live', nodes: ['inPlay'] }),
    ],
  }))

  const achievements = readAchievements(reading)
  assert.deepEqual(achievements.milestones.map((one) => one.cycleId), ['second', 'first', 'third'],
    'latest delivery first, and the line with no moment of its own stands last — the page never sorts again')
  assert.equal(achievements.achievements, 3, 'one per delivered line, and nothing for the line still in play')
  assert.equal(achievements.nodes, 3, 'the cells those lines stand for, each counted once')
  assert.equal(achievements.seconds, 1800, 'the measured lines summed: 1200 + 600; the unmeasured one adds nothing')
})

test('the achievements reading: no delivered line is no totals, and no measured line means no time reading at all', () => {
  const nothing = readAchievements(readProject(record({
    nodes: { w: node() },
    cycles: [cycle({ id: 'live', nodes: ['w'] })],
  })))
  assert.deepEqual(nothing.milestones, [], 'nothing delivered: an empty list, and the page draws its one sentence')
  assert.equal(nothing.achievements, 0)
  assert.equal(nothing.nodes, 0)
  assert.equal(nothing.seconds, null, 'no delivered line is no time to state — never a 0 printed as one')

  const unmeasured = readAchievements(readProject(record({
    nodes: { a: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [cycle({ id: 'quiet', nodes: ['a'] })],
  })))
  assert.equal(unmeasured.achievements, 1, 'the line is delivered, so the plate still counts it')
  assert.equal(unmeasured.seconds, null, 'but it measured nothing: the time reading leaves rather than printing a 0')
  assert.equal(unmeasured.measuredLines, 0, 'no line carried a duration: the time reading covers none of them')
})

test('a delivered line the record wrote no coloring for is still delivered: its walked cells reach the chronicle and the plate', () => {
  /* The older shape of the record: a line states the cells it stood for by the `path[]` it walked,
   * with no `nodes` set beside it. Read off the coloring alone, every such line falls out of the
   * past — the page would say a record that delivered six phases delivered nothing. */
  const reading = readProject(record({
    nodes: {
      old1: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      old2: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
      fresh: node({ status: 'completed', completed_at: '2026-03-10T11:00:00.000Z' }),
    },
    cycles: [
      /* No `nodes` key at all: the cells are the ones its path walked. */
      cycle({
        id: 'legacy',
        title: 'a phase from before the coloring',
        path: [
          step('old1', '2026-03-10T08:00:00.000Z', '2026-03-10T08:10:00.000Z', 'completed'),
          step('old2', '2026-03-10T09:30:00.000Z', '2026-03-10T09:40:00.000Z', 'completed'),
        ],
      }),
      measuredLine('fresh-line', ['fresh'], '2026-03-10T10:30:00.000Z', '2026-03-10T10:35:00.000Z'),
    ],
  }))

  const achievements = readAchievements(reading)
  const legacy = achievements.milestones.find((one) => one.cycleId === 'legacy')
  assert.notEqual(legacy, undefined, 'a delivered line with no `nodes` set is a milestone all the same')
  assert.deepEqual([...legacy.nodeIds].sort(), ['old1', 'old2'], 'it stands for the cells its own path walked')
  assert.equal(legacy.title, 'a phase from before the coloring', 'and it wears its own title')
  assert.equal(legacy.seconds, 1200, 'the walked cells\' own durations, summed off the cells')
  assert.equal(achievements.achievements, 2, 'the plate counts both delivered lines')
  assert.equal(achievements.nodes, 3, 'and the cells the two of them stand for')
  assert.equal(achievements.seconds, 1500, '1200 from the walked line plus 300 from the colored one')
})

test('a cell another line colored in stays with that line, and a cell some line still walks is not folded into the past', () => {
  /* The fallback is not a second ownership rule: the record's coloring speaks first, and a cell a
   * line in play still walks is current work, not history. */
  const reading = readProject(record({
    nodes: {
      colored: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      walkedOnly: node({ status: 'completed', completed_at: '2026-03-10T11:00:00.000Z' }),
      shared: node({ status: 'completed', completed_at: '2026-03-10T11:40:00.000Z' }),
      pending: node(),
    },
    cycles: [
      /* Colored: this cell is this line's, even though the older line walked it too. */
      cycle({ id: 'colored-line', nodes: ['colored'], path: [step('colored', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] }),
      cycle({
        id: 'walking-line',
        path: [
          step('colored', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed'),
          step('walkedOnly', '2026-03-10T10:00:00.000Z', '2026-03-10T11:00:00.000Z', 'completed'),
          /* A cell a live line walks too: history does not swallow current work. */
          step('shared', '2026-03-10T11:30:00.000Z', '2026-03-10T11:40:00.000Z', 'completed'),
        ],
      }),
      /* Still in play — it colors in a cell it has not delivered, and it walks `shared` as well. */
      cycle({
        id: 'live',
        nodes: ['pending'],
        path: [step('shared', '2026-03-10T11:45:00.000Z', '2026-03-10T11:50:00.000Z', 'completed')],
      }),
    ],
  }))

  const byId = Object.fromEntries(readMilestones(reading).map((one) => [one.cycleId, one]))
  assert.deepEqual(byId['colored-line'].nodeIds, ['colored'], 'the coloring speaks first: the walked line does not take it')
  assert.deepEqual(byId['walking-line'].nodeIds, ['walkedOnly'], 'a walked cell a live line also walks stays out of the past')
  assert.equal(byId.live, undefined, 'a line still in play is not a milestone')
})

test('the milestones and the board state one figure per cell: a cell two lines walked reads its own first walk, cross-line', () => {
  /* A re-run across lines: A walked the cell at 60s, then its owning line B walked it at 120s. The
   * board says 60 (`NodeReading.seconds`), so the milestone standing for that cell says 60 too —
   * one cell, one figure, whichever line the reader is looking at. */
  const reading = readProject(record({
    nodes: { reran: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [
      cycle({ id: 'a', path: [step('reran', '2026-03-10T08:00:00.000Z', '2026-03-10T08:01:00.000Z', 'completed')] }),
      cycle({
        id: 'b',
        nodes: ['reran'],
        path: [step('reran', '2026-03-10T08:30:00.000Z', '2026-03-10T08:32:00.000Z', 'completed')],
      }),
    ],
  }))

  assert.equal(reading.nodeById.reran.seconds, 60, 'the board reads the cell\'s first walk, whoever walked it')
  const milestone = readMilestones(reading).find((one) => one.cycleId === 'b')
  assert.equal(milestone.seconds, 60, 'and the milestone over that cell states the same figure, not its own 120')
  assert.equal(readAchievements(reading).seconds, 60, 'the plate sums the same readings, so no third number appears')
})

test('the plate\'s time total says how much it covers, so a part-measured record cannot read as the whole', () => {
  /* Two delivered lines, one measured: the time is a subset\'s total, and the reading states how
   * much it covers rather than leaving the plate to imply "all of it". */
  const reading = readProject(record({
    nodes: {
      timed: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      silent: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [
      measuredLine('timed-line', ['timed'], '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z'),
      cycle({ id: 'silent-line', nodes: ['silent'] }),
    ],
  }))

  const achievements = readAchievements(reading)
  assert.equal(achievements.achievements, 2, 'both lines were delivered')
  assert.equal(achievements.nodes, 2, 'over the two cells they stand for')
  assert.equal(achievements.seconds, 3600, 'and only one of them measured anything')
  assert.equal(achievements.measuredLines, 1, 'which is what the time total covers: one line of two')
  assert.equal(achievements.measuredCells, 1, 'and one cell of the two the plate counts')
})

test('the plate\'s coverage is read per cell: a line measured over half its own cells covers half the record', () => {
  /* The scope has to be counted where the time is summed — the cells. A line whose two cells were
   * walked but only one of them timed is a "measured line" by the line count, while its total still
   * stands for half the work it claims; a plate reading its scope off the lines would speak for the
   * whole project over half a record. */
  const reading = readProject(record({
    nodes: {
      timed: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      untimed: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [
      cycle({
        id: 'half',
        nodes: ['timed', 'untimed'],
        path: [
          step('timed', '2026-03-10T08:00:00.000Z', '2026-03-10T08:10:00.000Z', 'completed'),
          /* A step with no end moment: the cell carries no duration, so nothing new is invented. */
          step('untimed', '2026-03-10T09:00:00.000Z', undefined, undefined),
        ],
      }),
    ],
  }))

  const achievements = readAchievements(reading)
  assert.equal(achievements.achievements, 1, 'one delivered line')
  assert.equal(achievements.nodes, 2, 'standing for two cells')
  assert.equal(achievements.seconds, 600, 'the timed cell\'s ten minutes, and nothing for the untimed one')
  assert.equal(achievements.measuredLines, 1, 'the line count says every line was measured')
  assert.equal(achievements.measuredCells, 1, 'but the time covers one of the two cells the plate counts')
})

/* ---- a list field written over: a non-array is no list to walk, and reads as unwritten ---- */

test('a dependencies field written over as an object or a string reads as unwritten: no phantom prerequisites, no throw', () => {
  const reading = readProject(record({
    nodes: {
      obj: node({ dependencies: { done: true } }),
      str: node({ dependencies: 'done' }),
    },
  }))

  assert.deepEqual(reading.nodeById.obj.dependencies, [], 'an object is no list to iterate: no TypeError out of the reading')
  assert.deepEqual(reading.nodeById.str.dependencies, [], 'a string is no list either: its characters are no cell ids')
  assert.deepEqual(reading.nodeById.str.openDependencies, [])
  assert.equal(reading.nodeById.str.ready, true, 'no readable prerequisite: the cell may start')
})

test('a holding written as a string reads as no holds: the id is not split into per-character claims', () => {
  const reading = readProject(record({
    nodes: { n1: node() },
    cycles: [cycle({ holding: 'n1' })],
  }))

  assert.deepEqual(reading.cycles[0].holding, [])
  assert.deepEqual(reading.nodeById.n1.heldBy, [], 'the id\'s characters are no cell claims')
  assert.equal(reading.nodeById.n1.running, false)
})

test('a path written as an object reads as no steps walked: nothing throws out of the reading', () => {
  const reading = readProject(record({
    nodes: { n1: node() },
    cycles: [cycle({ path: { 0: { node: 'n1', started_at: '2026-03-10T09:00:00.000Z', ended_at: '2026-03-10T09:10:00.000Z' } } })],
  }))

  assert.deepEqual(reading.cycles[0].path, [])
  assert.equal(reading.cycles[0].lastStep, null)
})
