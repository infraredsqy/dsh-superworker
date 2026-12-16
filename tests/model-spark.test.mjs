/* The spark pool's reading: what the panel projects from `.superworker/sparks.json`.
 *
 * Invariants only: the pool's words, the order a reader meets it in, the association a
 * promotion recorded (verbatim, and only on a promoted row), and the rule that no moment or count is
 * invented. What a spark never does is also pinned here: it does not enter the graph — no node
 * appears, no column holds one, however many sparks are parked.
 *
 *   node --test tests/model-spark.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readProject, readSparks } from '../src/model/index.ts'
import { AT, record, spark } from './helpers/record-fixtures.mjs'

/** The pool at AT, built from the shared fixtures: `sparks` keyed by id. */
const pool = (...entries) => readSparks(Object.fromEntries(entries.map((one) => [one.id, one])), AT)

test('an empty pool is an empty reading: no rows, and every count a zero that means zero', () => {
  const { rows, census } = pool()
  assert.deepEqual(rows, [])
  assert.deepEqual(census, { total: 0, open: 0, promoted: 0, done: 0, dropped: 0 })
})

test('the order is open first (newest first), then promoted, then done, then dropped, and filtering never re-sorts', () => {
  const { rows } = pool(
    spark({ id: 'dropped', status: 'dropped', created_at: '2026-03-20T00:00:00.000Z' }),
    spark({ id: 'done', status: 'done', created_at: '2026-03-18T00:00:00.000Z' }),
    spark({ id: 'old', created_at: '2026-03-01T00:00:00.000Z' }),
    spark({ id: 'new', created_at: '2026-03-10T00:00:00.000Z' }),
    spark({ id: 'promoted', status: 'promoted', promoted_to: 'node-1', created_at: '2026-03-25T00:00:00.000Z' }),
  )
  assert.deepEqual(rows.map((one) => one.id), ['new', 'old', 'promoted', 'done', 'dropped'])
  assert.deepEqual(rows.map((one) => one.state), ['open', 'open', 'promoted', 'done', 'dropped'])
})

test('a word outside the vocabulary reads as open — nobody has closed it — and the record is not repaired', () => {
  const { rows } = pool(spark({ id: 'odd', status: 'parked' }))
  assert.equal(rows[0].state, 'open')
})

test('a promotion carries what it became verbatim; a done or dropped spark carries no association at all', () => {
  const { rows } = pool(
    spark({ id: 'by-node', status: 'promoted', promoted_to: '6f0a1c2e-1234' }),
    spark({ id: 'by-cycle', status: 'promoted', promoted_to: 'the-next-cycle' }),
    spark({ id: 'finished', status: 'done', promoted_to: 'stale-node' }),
    spark({ id: 'gone', status: 'dropped', promoted_to: 'stale-node' }),
  )
  const byId = Object.fromEntries(rows.map((one) => [one.id, one]))
  assert.equal(byId['by-node'].promotedTo, '6f0a1c2e-1234')
  assert.equal(byId['by-cycle'].promotedTo, 'the-next-cycle')
  assert.equal('promotedTo' in byId.finished, false, 'a spark finished outside the pipeline claims no association')
  assert.equal('promotedTo' in byId.gone, false, 'a set-aside spark claims no association')
})

test('no moment is invented: an unreadable created_at is null, sorts last inside its group, and is never 0', () => {
  const { rows } = pool(
    spark({ id: 'unreadable', created_at: 'not a moment' }),
    spark({ id: 'future', created_at: '2026-12-01T00:00:00.000Z' }),
    spark({ id: 'real', created_at: '2026-03-01T00:00:00.000Z' }),
  )
  const byId = Object.fromEntries(rows.map((one) => [one.id, one]))
  assert.equal(byId.unreadable.createdAt, null)
  /* A moment that had not happened by the moment being read is not a moment of this reading. */
  assert.equal(byId.future.createdAt, null)
  assert.equal(byId.real.createdAt instanceof Date, true)
  assert.deepEqual(rows.map((one) => one.id), ['real', 'unreadable', 'future'])
})

test('an absent title or note is absent, never an empty string standing in', () => {
  const { rows } = pool({ id: 'bare', status: 'open', created_at: '2026-03-01T00:00:00.000Z' })
  assert.equal('title' in rows[0], false)
  assert.equal('note' in rows[0], false)
  /* The tool parks an empty note; an empty string is no note when the reading is drawn. */
  const { rows: withEmpty } = pool(spark({ note: '' }))
  assert.equal('note' in withEmpty[0], false)
})

test('the census counts each state once and totals the pool', () => {
  const { census } = pool(
    spark({ id: 'a' }),
    spark({ id: 'b' }),
    spark({ id: 'c', status: 'promoted', promoted_to: 'node-1' }),
    spark({ id: 'e', status: 'done' }),
    spark({ id: 'd', status: 'dropped' }),
  )
  assert.deepEqual(census, { total: 5, open: 2, promoted: 1, done: 1, dropped: 1 })
})

test('sparks never enter the graph: parking them changes no node, column, edge or unassigned cell', () => {
  const planted = {
    nodes: { n1: { title: 'a cell', mode: 'auto', status: 'todo', dependencies: [] } },
  }
  const without = readProject(record(planted))
  const withSparks = readProject(record({
    ...planted,
    sparks: { s1: spark({ id: 's1' }), s2: spark({ id: 's2', status: 'promoted', promoted_to: 'n1' }) },
  }))
  assert.deepEqual(withSparks.nodeById, without.nodeById)
  assert.deepEqual(withSparks.columns, without.columns)
  assert.deepEqual(withSparks.graph, without.graph)
  assert.deepEqual(withSparks.unassigned, without.unassigned)
  assert.equal(withSparks.sparks.rows.length, 2, 'the pool is read beside the graph, not into it')
})
