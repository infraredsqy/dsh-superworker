/* The spark pane's own judgements, held without a DOM: which rows the page draws, and whether the
 * pool holds closed history for the band to stand over.
 *
 * The platform switch ("show closed sparks") is the only thing that decides whether
 * the closed history joins the parked ideas, and it is held to here without a DOM: the function is
 * the pane's whole judgement, the model layer already ordered the rows, and filtering shows fewer
 * rows without re-sorting them. The default is the one that matters: with the switch off, a closed
 * spark (promoted, done, dropped) is not on the page at all. The band's fact is the other one: the
 * lean/full pair and its census stand only while a closed spark exists — a pool with no history
 * offers no choice to draw.
 *
 *   node --test tests/client-spark-rows.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readSparks } from '../src/model/index.ts'
import {
  LONG_SPARK_NOTE_CHARS,
  LONG_SPARK_TITLE_CHARS,
  filterSparkRows,
  hasClosedSparks,
  hiddenSparkCount,
  isLongSpark,
  resolveSparkFocusId,
  sparkActionSnippet,
  sparkSearchTokens,
  visibleSparkRows,
} from '../src/client/views/spark-rows.ts'
import { AT, spark } from './helpers/record-fixtures.mjs'

const POOL = readSparks(Object.fromEntries([
  spark({ id: 'parked-1', created_at: '2026-03-02T00:00:00.000Z' }),
  spark({ id: 'became', status: 'promoted', promoted_to: 'node-1', created_at: '2026-03-05T00:00:00.000Z' }),
  spark({ id: 'finished', status: 'done', created_at: '2026-03-07T00:00:00.000Z' }),
  spark({ id: 'parked-2', created_at: '2026-03-04T00:00:00.000Z' }),
  spark({ id: 'set-aside', status: 'dropped', created_at: '2026-03-06T00:00:00.000Z' }),
].map((one) => [one.id, one])), AT)

test('with the switch off the page holds only the parked ideas — a closed spark does not appear', () => {
  const rows = visibleSparkRows(POOL, false)
  assert.deepEqual(rows.map((one) => one.id), ['parked-2', 'parked-1'])
  assert.ok(rows.every((one) => one.state === 'open'))
})

test('with the switch on the page holds the whole pool, in the reading order it already had', () => {
  const rows = visibleSparkRows(POOL, true)
  assert.deepEqual(rows, POOL.rows)
  assert.deepEqual(rows.map((one) => one.id), ['parked-2', 'parked-1', 'became', 'finished', 'set-aside'])
})

test('the count the band says is exactly what the switch is holding back', () => {
  assert.equal(hiddenSparkCount(POOL, true), 0)
  assert.equal(hiddenSparkCount(POOL, false), POOL.census.promoted + POOL.census.done + POOL.census.dropped)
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

test('the band fact: a pool with closed history has some, and a pool of parked ideas alone has none', () => {
  assert.equal(hasClosedSparks(POOL), true, 'the mixed pool holds a promoted and a dropped spark')
  assert.equal(hasClosedSparks(readSparks({ s1: spark({ id: 's1' }) }, AT)), false, 'parked ideas alone are no history')
  assert.equal(hasClosedSparks(readSparks({}, AT)), false, 'an empty pool has no history either way')
  assert.equal(hasClosedSparks(readSparks({
    gone: spark({ id: 'gone', status: 'dropped', created_at: '2026-03-02T00:00:00.000Z' }),
    more: spark({ id: 'more', created_at: '2026-03-03T00:00:00.000Z' }),
  }, AT)), true, 'one set-aside spark is history, whatever else is parked')
  assert.equal(hasClosedSparks(readSparks({
    finished: spark({ id: 'finished', status: 'done', created_at: '2026-03-02T00:00:00.000Z' }),
    more: spark({ id: 'more', created_at: '2026-03-03T00:00:00.000Z' }),
  }, AT)), true, 'one spark finished outside the pipeline is history too')
})

test('filterSparkRows supports multi-term search across title, note, id, and promoted target without reordering', () => {
  assert.deepEqual(sparkSearchTokens('  '), [])
  assert.deepEqual(sparkSearchTokens('Alpha  NODE-1'), ['alpha', 'node-1'])

  const rich = readSparks({
    s1: spark({ id: 'sp-alpha', title: 'Margin bookmarks', note: 'Jump by color', created_at: '2026-03-02T00:00:00.000Z' }),
    s2: spark({ id: 'sp-beta', title: 'Dual page view', note: 'For scanned PDFs', status: 'promoted', promoted_to: 'node-42', created_at: '2026-03-05T00:00:00.000Z' }),
  }, AT)
  assert.deepEqual(filterSparkRows(rich, { query: 'margin color', showClosed: false }).map((r) => r.id), ['sp-alpha'])
  assert.deepEqual(filterSparkRows(rich, { query: 'node-42', showClosed: false }), [])
  assert.deepEqual(filterSparkRows(rich, { query: 'node-42', showClosed: true }).map((r) => r.id), ['sp-beta'])
  assert.deepEqual(filterSparkRows(rich, { query: 'sp-alpha', showClosed: true }).map((r) => r.id), ['sp-alpha'])
})

test('isLongSpark, resolveSparkFocusId, and sparkActionSnippet enforce predictable bounds', () => {
  const short = readSparks({ s1: spark({ id: 's1', title: 'Short idea', note: 'Brief note' }) }, AT).rows[0]
  const longTitle = readSparks({ s1: spark({ id: 's1', title: 'x'.repeat(LONG_SPARK_TITLE_CHARS + 1) }) }, AT).rows[0]
  const longNote = readSparks({ s1: spark({ id: 's1', title: 'Ok', note: 'y'.repeat(LONG_SPARK_NOTE_CHARS + 1) }) }, AT).rows[0]
  assert.equal(isLongSpark(short), false)
  assert.equal(isLongSpark(longTitle), true)
  assert.equal(isLongSpark(longNote), true)

  assert.equal(resolveSparkFocusId(POOL.rows, 'became'), 'became')
  assert.equal(resolveSparkFocusId(POOL.rows, 'missing'), POOL.rows[0].id)
  assert.equal(resolveSparkFocusId([], 'became'), null)
  assert.equal(sparkActionSnippet(short, 6), 'Short …')
})
