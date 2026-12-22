/* The last-done reading: the one delivered line the record says finished last, in the facts a
 * fresh-completion card is made of. Invariants only — the past is read latest-first, a line the
 * record gave no moment for cannot be placed, and every field the record did not write stays
 * absent rather than filled in.
 *
 *   node --test tests/model-stage-last-done.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readLastDone, readProject } from '../src/model/index.ts'
import { cycle, node, record } from './helpers/record-fixtures.mjs'

function step(id, started, ended, result) {
  return { node: id, started_at: started, ended_at: ended, result }
}

test('no delivered line with a completed step: the reading is null, not an empty card', () => {
  const nothing = readLastDone(readProject(record({
    nodes: { w: node() },
    cycles: [cycle({ id: 'live', nodes: ['w'] })],
  })))
  assert.equal(nothing, null, 'a line still in play is no completion')

  const colorless = readLastDone(readProject(record({
    nodes: { d: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [cycle({ id: 'quiet', nodes: ['d'] })],
  })))
  assert.equal(colorless, null, 'a line archived by its coloring alone wrote no completed step')
})

test('the one delivered line: its last completed step, its session, its measured time', () => {
  const reading = readProject(record({
    nodes: {
      a: node({ title: 'first cell', status: 'completed', completed_at: '2026-03-10T08:30:00.000Z' }),
      b: node({ title: 'last cell', dsh_session: 'session-9', status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [cycle({
      id: 'c1',
      title: 'the line',
      nodes: ['a', 'b'],
      path: [
        step('a', '2026-03-10T08:00:00.000Z', '2026-03-10T08:30:00.000Z', 'completed'),
        step('b', '2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z', 'completed'),
      ],
    })],
  }))

  assert.deepEqual(readLastDone(reading), {
    cycleId: 'c1',
    title: 'the line',
    lastNodeId: 'b',
    lastNodeTitle: 'last cell',
    lastNodeSessionId: 'session-9',
    completedCount: 2,
    elapsedSeconds: 5400,
    endedAt: new Date('2026-03-10T10:00:00.000Z'),
  })
})

test('the line that finished last wins, whatever order the record keeps them in', () => {
  const reading = readProject(record({
    nodes: {
      e: node({ status: 'completed', completed_at: '2026-03-10T08:10:00.000Z' }),
      l: node({ status: 'completed', completed_at: '2026-03-10T09:30:00.000Z' }),
      s: node({ status: 'completed' }),
    },
    cycles: [
      cycle({ id: 'late', nodes: ['l'], path: [step('l', '2026-03-10T09:00:00.000Z', '2026-03-10T09:30:00.000Z', 'completed')] }),
      cycle({ id: 'early', nodes: ['e'], path: [step('e', '2026-03-10T08:00:00.000Z', '2026-03-10T08:10:00.000Z', 'completed')] }),
      cycle({ id: 'unplaced', nodes: ['s'] }),
    ],
  }))
  const last = readLastDone(reading)

  assert.equal(last.cycleId, 'late')
  assert.equal(last.endedAt.getTime(), Date.parse('2026-03-10T09:30:00.000Z'))
})

test('two lines completed at the same moment: the record\'s own order stands', () => {
  const reading = readProject(record({
    nodes: {
      a: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      b: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      cycle({ id: 'first', nodes: ['a'], path: [step('a', '2026-03-10T08:00:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] }),
      cycle({ id: 'second', nodes: ['b'], path: [step('b', '2026-03-10T08:30:00.000Z', '2026-03-10T09:00:00.000Z', 'completed')] }),
    ],
  }))

  assert.equal(readLastDone(reading).cycleId, 'first', 'the line the record wrote down first is the one the past puts first')
})

test('failed steps take part in nothing: not in the count, not as the last cell', () => {
  const reading = readProject(record({
    nodes: {
      a: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      b: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [cycle({
      id: 'c1',
      nodes: ['a', 'b'],
      path: [
        step('a', '2026-03-10T08:00:00.000Z', '2026-03-10T08:30:00.000Z', 'failed'),
        step('b', '2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z', 'completed'),
      ],
    })],
  }))
  const last = readLastDone(reading)

  assert.equal(last.completedCount, 1)
  assert.equal(last.lastNodeId, 'b')
  assert.equal(last.elapsedSeconds, 3600)
})

test('what the record did not write stays absent: no session, no title, no measure, no cell', () => {
  const reading = readProject(record({
    nodes: {
      plain: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      titleless: node({ status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [cycle({
      nodes: ['plain', 'titleless'],
      path: [
        /* No start moment: the step has no measure, and the line has no time reading. */
        { node: 'plain', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' },
        /* No cell named: the step cannot be the last one. */
        { ended_at: '2026-03-10T10:00:00.000Z', result: 'completed' },
      ],
    })],
  }))
  const last = readLastDone(reading)

  assert.equal(Object.hasOwn(last, 'title'), false, 'a line the record titled nothing wears no title')
  assert.equal(Object.hasOwn(last, 'lastNodeTitle'), false)
  assert.equal(Object.hasOwn(last, 'lastNodeSessionId'), false, 'a cell the record opened nowhere names no session')
  assert.equal(last.lastNodeId, null, 'a step that named no cell is not the last one')
  assert.equal(last.elapsedSeconds, null, 'no measured step is no time reading, never a 0')
  assert.equal(last.endedAt.getTime(), Date.parse('2026-03-10T10:00:00.000Z'), 'the completion\'s own moment is still the record\'s')
  assert.equal(last.completedCount, 2)
})
