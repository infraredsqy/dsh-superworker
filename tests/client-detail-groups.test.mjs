/* The list's groups: one section per line, in the order the reader meets them.
 *
 * The list is the drawing the reader falls back to, so what is locked here are the invariants a
 * reader leans on: the lines still in play lead in the record's own order, the delivered lines
 * follow in the order the past is read, the cells no line owns close the page in one section of
 * their own, and every cell of the record stands in at least one section — a page the reader
 * cannot find a cell in is not the record's whole reading. Inside a section the cells stand in the
 * model's triage order, and the section's default face is its own reading: the past folds, the work
 * in hand does not.
 *
 *   node --test tests/client-detail-groups.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readProject } from '../src/model/index.ts'
import { detailGroupsOf } from '../src/client/detail-groups.ts'
import { cycle, node, record } from './helpers/record-fixtures.mjs'

/** A delivered line's own steps, so the line is over: its cells walked and delivered. */
const walked = (ids, startedAt, endedAt) =>
  ids.map((id) => ({ node: id, started_at: startedAt, ended_at: endedAt, result: 'completed' }))

const iso = (group) => (group.deliveredAt === null ? null : group.deliveredAt.toISOString())
const idsOf = (groups) => groups.map((group) => (group.cycle === null ? null : group.cycle.id))
const cellIds = (groups) => groups.flatMap((group) => group.nodes.map((one) => one.id))

test('the sections read in the reader\'s order: the work in play first, the delivered lines newest first, the unowned last', () => {
  const reading = readProject(record({
    nodes: {
      /* One live line's cells, in a record order nothing to do with the triage order. */
      a1: node({ status: 'completed', completed_at: '2026-03-08T09:00:00.000Z' }),
      a5: node({ dependencies: ['a2'] }),
      a4: node({ dependencies: ['a1'] }),
      a2: node({}),
      a3: node({ status: 'shelved' }),
      /* Two delivered lines, the older one first in the record so the order is really the past's. */
      b1: node({ status: 'completed', completed_at: '2026-03-09T10:00:00.000Z' }),
      b2: node({ status: 'completed', completed_at: '2026-03-08T10:00:00.000Z' }),
      c1: node({ status: 'completed', completed_at: '2026-03-09T18:00:00.000Z' }),
      /* Two cells no line owns: one still owed, one settled long ago. */
      o1: node({ status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
      o2: node({}),
    },
    cycles: [
      cycle({ id: 'c-alpha', nodes: ['a1', 'a5', 'a4', 'a2', 'a3'], holding: [{ id: 'a2', since: '2026-03-10T11:00:00.000Z' }], path: walked(['a1'], '2026-03-08T08:00:00.000Z', '2026-03-08T09:00:00.000Z') }),
      cycle({ id: 'c-old', nodes: ['b1', 'b2'], path: walked(['b1', 'b2'], '2026-03-08T09:30:00.000Z', '2026-03-09T10:00:00.000Z') }),
      cycle({ id: 'c-new', nodes: ['c1'], path: walked(['c1'], '2026-03-09T17:00:00.000Z', '2026-03-09T18:00:00.000Z') }),
    ],
  }))

  const groups = detailGroupsOf(reading, null)
  assert.deepEqual(idsOf(groups), ['c-alpha', 'c-new', 'c-old', null],
    'the live line leads, the delivered lines follow newest delivery first, the unowned close the page')
  assert.deepEqual(iso(groups[1]), '2026-03-09T18:00:00.000Z', 'the newer delivery names its moment')
  assert.deepEqual(iso(groups[2]), '2026-03-09T10:00:00.000Z', 'the older delivery names its moment')

  /* The reading is whole: every cell of the record is findable in at least one section. */
  assert.deepEqual(cellIds(groups).sort(), ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'b2', 'c1', 'o1', 'o2'],
    'every cell of the record stands in a section')

  /* The default face is the section's own reading: the past folds, the work in hand does not. */
  assert.deepEqual(groups.map((group) => group.folded), [false, true, true, false],
    'an archived line stands folded; the live line and an unowned section still holding work stand open')
})

test('inside a section the cells stand in the triage order, and the unowned section folds only once nothing is owed', () => {
  const reading = readProject(record({
    nodes: {
      a1: node({ status: 'completed', completed_at: '2026-03-08T09:00:00.000Z' }),
      a5: node({ dependencies: ['a2'] }),
      a4: node({ dependencies: ['a1'] }),
      a2: node({}),
      a3: node({ status: 'shelved' }),
      o1: node({ status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
      o2: node({}),
    },
    cycles: [
      cycle({ id: 'c-alpha', nodes: ['a1', 'a5', 'a4', 'a2', 'a3'], holding: [{ id: 'a2', since: '2026-03-10T11:00:00.000Z' }], path: walked(['a1'], '2026-03-08T08:00:00.000Z', '2026-03-08T09:00:00.000Z') }),
    ],
  }))

  const groups = detailGroupsOf(reading, null)
  assert.deepEqual(groups[0].nodes.map((one) => one.id), ['a3', 'a2', 'a4', 'a5', 'a1'],
    'a person\'s wait first, the line\'s hand next, what may start, what still owes, the settled last')
  assert.deepEqual(groups[1].nodes.map((one) => one.id), ['o2', 'o1'],
    'the unowned section reads in the same triage order')
  assert.equal(groups[1].folded, false, 'a cell still owed keeps the section open')
})

test('a cell two lines color in stands in each line\'s section; a delivered line with no cell of its own draws none', () => {
  const reading = readProject(record({
    nodes: {
      shared: node({ status: 'completed', completed_at: '2026-03-08T09:00:00.000Z' }),
      rerun: node({ status: 'completed', completed_at: '2026-03-09T09:00:00.000Z' }),
      fresh: node({}),
    },
    cycles: [
      cycle({ id: 'c-live', nodes: ['shared', 'rerun', 'fresh'], holding: [{ id: 'fresh', since: '2026-03-10T11:00:00.000Z' }], path: walked(['shared'], '2026-03-08T08:00:00.000Z', '2026-03-08T09:00:00.000Z') }),
      /* The delivered rerun colored the first cell in a second time: the cell is the live line's
       * as much as the rerun's, and the rerun owns no cell exclusively. */
      cycle({ id: 'c-again', nodes: ['shared'], path: walked(['shared'], '2026-03-09T08:00:00.000Z', '2026-03-09T09:00:00.000Z') }),
    ],
  }))

  const groups = detailGroupsOf(reading, null)
  assert.deepEqual(idsOf(groups), ['c-live'],
    'the rerun names no section of its own: the past is read where the past owns a cell')
  assert.deepEqual(groups[0].nodes.map((one) => one.id), ['fresh', 'shared', 'rerun'],
    'the cell the rerun colored in twice stands with its live line\'s own work, in the triage order')
})

test('a cell two drawing lines both claim stands in both sections, and the reader can act on it in each', () => {
  const reading = readProject(record({
    nodes: {
      shared: node({ status: 'completed', completed_at: '2026-03-09T12:00:00.000Z' }),
      own1: node({ status: 'completed', completed_at: '2026-03-09T15:00:00.000Z' }),
      live1: node({}),
    },
    cycles: [
      /* The live line still colors the delivered cell in (a re-run in progress): both lines draw a
       * section, so the cell is both lines' to show. */
      cycle({ id: 'c-now', nodes: ['shared', 'live1'], holding: [{ id: 'live1', since: '2026-03-10T11:00:00.000Z' }] }),
      cycle({ id: 'c-past', nodes: ['shared', 'own1'], path: walked(['own1'], '2026-03-09T14:00:00.000Z', '2026-03-09T15:00:00.000Z') }),
    ],
  }))

  const groups = detailGroupsOf(reading, null)
  assert.deepEqual(idsOf(groups), ['c-now', 'c-past'], 'both lines draw their own section')
  assert.deepEqual(groups[0].nodes.map((one) => one.id), ['live1', 'shared'], 'the live line reads its hand first, the shared cell with it')
  assert.deepEqual(groups[1].nodes.map((one) => one.id), ['shared', 'own1'], 'the delivered line reads the shared cell among its own')
  assert.equal(groups[0].nodes.some((one) => one.id === 'shared') && groups[1].nodes.some((one) => one.id === 'shared'),
    true, 'the shared cell is readable in each line\'s section')
})

test('under one scope the page holds that line\'s section; a line with no cell draws nothing at any scope', () => {
  const reading = readProject(record({
    nodes: {
      a1: node({ status: 'completed', completed_at: '2026-03-08T09:00:00.000Z' }),
      a2: node({}),
      stray: node({}),
    },
    cycles: [
      cycle({ id: 'c-alpha', nodes: ['a1', 'a2'], holding: [{ id: 'a2', since: '2026-03-10T11:00:00.000Z' }], path: walked(['a1'], '2026-03-08T08:00:00.000Z', '2026-03-08T09:00:00.000Z') }),
      /* A line that colors nothing in: on no page does an empty box stand for it. */
      cycle({ id: 'c-empty', nodes: [], holding: [] }),
    ],
  }))

  assert.deepEqual(idsOf(detailGroupsOf(reading, null)), ['c-alpha', null],
    'the empty line names no section over the whole workspace either')
  const scoped = detailGroupsOf(reading, 'c-alpha')
  assert.deepEqual(idsOf(scoped), ['c-alpha'], 'the scope is a filter: one line, one section')
  assert.deepEqual(scoped[0].nodes.map((one) => one.id), ['a2', 'a1'], 'the section holds the line\'s own cells')
  assert.equal(scoped.length, 1, 'no trailing section stands under a scope: an unowned cell is not in the line')
})
