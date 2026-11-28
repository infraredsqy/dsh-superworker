/* The spark pane's one filter: which rows the page draws.
 *
 * The platform switch ("show promoted and dropped sparks") is the only thing that decides whether
 * the closed history joins the parked ideas, and it is held to here without a DOM: the function is
 * the pane's whole judgement, the model layer already ordered the rows, and filtering shows fewer
 * rows without re-sorting them. The default is the one that matters: with the switch off, a promoted
 * or dropped spark is not on the page at all.
 *
 *   node --test tests/client-spark-rows.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readSparks } from '../src/model/index.ts'
import { hiddenSparkCount, visibleSparkRows } from '../src/client/spark-rows.ts'
import { AT, spark } from './helpers/record-fixtures.mjs'

const POOL = readSparks(Object.fromEntries([
  spark({ id: 'parked-1', created_at: '2026-03-02T00:00:00.000Z' }),
  spark({ id: 'became', status: 'promoted', promoted_to: 'node-1', created_at: '2026-03-05T00:00:00.000Z' }),
  spark({ id: 'parked-2', created_at: '2026-03-04T00:00:00.000Z' }),
  spark({ id: 'set-aside', status: 'dropped', created_at: '2026-03-06T00:00:00.000Z' }),
].map((one) => [one.id, one])), AT)

test('with the switch off the page holds only the parked ideas — a promoted or dropped spark does not appear', () => {
  const rows = visibleSparkRows(POOL, false)
  assert.deepEqual(rows.map((one) => one.id), ['parked-2', 'parked-1'])
  assert.ok(rows.every((one) => one.state === 'open'))
})

test('with the switch on the page holds the whole pool, in the reading order it already had', () => {
  const rows = visibleSparkRows(POOL, true)
  assert.deepEqual(rows, POOL.rows)
  assert.deepEqual(rows.map((one) => one.id), ['parked-2', 'parked-1', 'became', 'set-aside'])
})

test('the count the band says is exactly what the switch is holding back', () => {
  assert.equal(hiddenSparkCount(POOL, true), 0)
  assert.equal(hiddenSparkCount(POOL, false), POOL.census.promoted + POOL.census.dropped)
  assert.equal(hiddenSparkCount(POOL, false), 2)
})

test('a pool with nothing closed has nothing held back, and an empty pool is empty either way', () => {
  const parkedOnly = readSparks({ s1: spark({ id: 's1' }) }, AT)
  assert.equal(hiddenSparkCount(parkedOnly, false), 0)
  assert.deepEqual(visibleSparkRows(parkedOnly, false).map((one) => one.id), ['s1'])

  const empty = readSparks({}, AT)
  assert.deepEqual(visibleSparkRows(empty, false), [])
  assert.deepEqual(visibleSparkRows(empty, true), [])
  assert.equal(hiddenSparkCount(empty, false), 0)
})
