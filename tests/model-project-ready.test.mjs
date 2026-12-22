/* The launchable lines' summary: which lines the record itself calls idle with an undelivered
 * subgraph cell, and what each one's first move would be. Invariants only — the exclusions are
 * the record's own five words, the counts are the subgraph's own facts, and nothing is invented
 * for a cell the plan has not reached yet.
 *
 *   node --test tests/model-project-ready.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readProject, readReadyCycles } from '../src/model/index.ts'
import { AT, cycle, node, record } from './helpers/record-fixtures.mjs'

function step(id, started, ended, result) {
  return { node: id, started_at: started, ended_at: ended, result }
}

test('an empty record: no line is waiting to be launched', () => {
  assert.deepEqual(readReadyCycles(readProject(record())), [])
})

test('a single-node line: one cell in the first wave, one cell in all', () => {
  const reading = readProject(record({
    nodes: { a: node() },
    cycles: [cycle({ title: 'a one-cell line', nodes: ['a'] })],
  }))

  assert.deepEqual(readReadyCycles(reading), [
    { id: 'c1', firstWave: 1, totalNodes: 1, checkpoints: 0, title: 'a one-cell line' },
  ])

  const untitled = readProject(record({ nodes: { a: node() }, cycles: [cycle({ nodes: ['a'] })] }))
  assert.equal(Object.hasOwn(readReadyCycles(untitled)[0], 'title'), false, 'a line the record titled nothing wears no title')
})

test('the first wave counts only the cells that may start now, not the whole subgraph', () => {
  const reading = readProject(record({
    nodes: {
      readyA: node(),
      blocked: node({ dependencies: ['readyA'] }),
      readyB: node(),
      held: node(),
      depDone: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      cycle({ nodes: ['readyA', 'blocked', 'readyB', 'held', 'depDone'] }),
      cycle({ id: 'c2', holding: [{ id: 'held', since: '2026-03-10T11:00:00.000Z' }] }),
    ],
  }))
  const [line] = readReadyCycles(reading)

  assert.equal(line.firstWave, 2, 'two cells start now: prerequisites delivered and nobody holding')
  assert.equal(line.totalNodes, 5, 'the subgraph counts whole, delivered cells included')
  assert.equal(line.checkpoints, 0)
})

test('checkpoints count the undelivered checkpoint-mode cells, delivered ones excluded', () => {
  const reading = readProject(record({
    nodes: {
      ahead: node({ mode: 'checkpoint' }),
      delivered: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
      plain: node(),
    },
    cycles: [cycle({ nodes: ['ahead', 'delivered', 'plain'] })],
  }))
  const [line] = readReadyCycles(reading)

  assert.equal(line.checkpoints, 1, 'the stop a person will be asked at, as the plan laid it down')
})

test('only idle lines are offered: running, gate-held, paused and delivered lines stay out', () => {
  const reading = readProject(record({
    nodes: {
      idleA: node(),
      idleB: node(),
      run: node(),
      park: node({ status: 'shelved', updated_at: '2026-03-10T11:00:00.000Z' }),
      pausedCell: node(),
      done: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      cycle({ id: 'z-idle', nodes: ['idleB'] }),
      cycle({ id: 'a-idle', nodes: ['idleA'] }),
      cycle({ id: 'running', nodes: ['run'], holding: [{ id: 'run', since: '2026-03-10T11:00:00.000Z' }] }),
      cycle({ id: 'waiting', nodes: ['park'], path: [step('park', '2026-03-10T09:00:00.000Z', '2026-03-10T10:00:00.000Z', 'failed')] }),
      cycle({ id: 'paused', nodes: ['pausedCell'], paused: true }),
      cycle({ id: 'archived', nodes: ['done'] }),
    ],
  }))

  assert.deepEqual(
    readReadyCycles(reading).map((one) => one.id),
    ['z-idle', 'a-idle'],
    'the record\'s own five words decide, in record order',
  )
})

test('a line the record gave no coloring for is not offered as a line to launch', () => {
  const reading = readProject(record({
    nodes: { walked: node() },
    cycles: [cycle({ path: [step('walked', '2026-03-10T09:00:00.000Z', null, null)] })],
  }))

  assert.deepEqual(readReadyCycles(reading), [], 'the record names no subgraph, so the summary states no line')
})
