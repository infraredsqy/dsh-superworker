/* The map's model readings (src/model): the lens — which cells stand on the page at all — and what
 * the page holds behind the day. The lens answers before the placement, so the cases pin the
 * answer itself — which ids come back — and never where they land; the drawing arithmetic those
 * ids feed is the client half's own (`client-map-layout.test.mjs`).
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { RECENT_BUDGET, behindOf, drawnRowsOf, lensNodesOf, lensRowsOf, readProject } from '../src/model/index.ts'
import { node, record } from './helpers/record-fixtures.mjs'

/** The reading a case starts from, cut at the fixture's moment. */
function readingOf(parts) {
  return readProject(record(parts))
}

/* ---- The lens: what stands on the page -----------------------------------
 *
 * The lens answers "which cells stand here at all" before the placement, so the cases pin the
 * answer itself — which ids come back — and never where they land. One reading feeds every case;
 * only the lens and the picked line move.
 */

/*
 * One line still in play coloring `live` in and holding `held`, one delivered line whose cell is
 * fully handed in, one adrift cell still to do, and one adrift cell delivered.
 */
function lensReading() {
  return readProject(record({
    nodes: {
      'past-1': node({ id: 'past-1', title: 'a delivered cell', status: 'completed', completed_at: '2026-03-02T00:00:00.000Z' }),
      live: node({ id: 'live', title: 'a live cell', status: 'todo' }),
      held: node({ id: 'held', title: 'a held cell', status: 'todo' }),
      freeTodo: node({ id: 'freeTodo', title: 'adrift, still to do' }),
      doneFree: node({ id: 'doneFree', title: 'adrift, delivered', status: 'completed', completed_at: '2026-03-01T00:00:00.000Z' }),
    },
    cycles: [
      { id: 'w', nodes: ['live'], holding: [{ id: 'held', since: '2026-03-03T00:00:00.000Z' }], path: [] },
      { id: 'past', nodes: ['past-1'], holding: [], path: [] },
    ],
  }))
}

test('the recent lens: the work still in play — the live lines\' cells whole, the adrift ones that owe something — and nothing else', () => {
  const ids = lensNodesOf(lensReading(), 'recent', null).map((one) => one.id).sort()

  assert.deepEqual(ids, ['freeTodo', 'held', 'live'],
    'the line in play owns live and holds held; the adrift cell that still owes work is the day\'s too')
  assert.ok(!ids.includes('past-1'), 'the delivered line\'s own cell waits for 「全部」 or its own scope')
  assert.ok(!ids.includes('doneFree'), 'a delivered cell no line owns is history, not the day\'s work')
})

/** A delivered line of `n` whole cells, delivered over minute `i` of its day. */
function deliveredLine(prefix, n, day) {
  const ids = Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)
  return {
    ids,
    nodes: Object.fromEntries(ids.map((id, i) => [
      id,
      node({ id, status: 'completed', completed_at: `${day}T00:${String(i + 1).padStart(2, '0')}:00.000Z` }),
    ])),
    cycle: { id: prefix, nodes: ids, holding: [], path: [] },
  }
}

test('the recent lens, nothing left in play: the delivered lines walk back newest first, whole lines only, to about the budget', () => {
  const oldest = deliveredLine('a', 12, '2026-03-01')
  const middle = deliveredLine('b', 14, '2026-03-02')
  const newest = deliveredLine('c', 10, '2026-03-03')
  const reading = readProject(record({
    nodes: { ...oldest.nodes, ...middle.nodes, ...newest.nodes, orphan: node({ id: 'orphan', status: 'completed', completed_at: '2026-03-02T12:00:00.000Z' }) },
    cycles: [oldest.cycle, middle.cycle, newest.cycle],
  }))

  const ids = lensNodesOf(reading, 'recent', null).map((one) => one.id)
  assert.deepEqual(ids.map((id) => id[0]).sort(), [...Array(14).fill('b'), ...Array(10).fill('c')],
    'the two newest lines make 24 whole cells; the oldest line would pass the budget, so no cell of it is drawn')
  assert.equal(ids.length, 24)
  assert.ok(!ids.includes('orphan'), 'a delivered cell no line owns is not history the budget spends itself on')
  assert.ok(!ids.some((id) => id.startsWith('a')), 'the line that would pass the budget is left whole for 「全部」, never cut')

  /* A line alone longer than the budget is still taken whole: the newest delivery is the page's
   * answer, and half a pipeline's drawing would say nothing about its shape. */
  const giant = deliveredLine('g', RECENT_BUDGET + 12, '2026-03-04')
  const whole = lensNodesOf(readProject(record({ nodes: giant.nodes, cycles: [giant.cycle] })), 'recent', null)
  assert.equal(whole.length, RECENT_BUDGET + 12, 'the newest delivered line is never cut to fit the budget')
})

test('the all lens: the record as it stands, nothing taken out', () => {
  assert.deepEqual(
    lensNodesOf(lensReading(), 'all', null).map((one) => one.id).sort(),
    ['doneFree', 'freeTodo', 'held', 'live', 'past-1'],
    'every cell the record holds, delivered or not, owned or not',
  )
})

test('a picked line: its own cells whole, and nothing of any other line', () => {
  const reading = lensReading()

  assert.deepEqual(lensNodesOf(reading, 'recent', 'w').map((one) => one.id).sort(), ['held', 'live'],
    'the line\'s owned cell and its held cell, whatever their state')
  assert.deepEqual(lensNodesOf(reading, 'all', 'past').map((one) => one.id), ['past-1'],
    'a delivered line picked reads whole too — the picked line, not the lens, decides')
})

test('the lens list: the work\'s lines first, the delivered after, and a line with no cells is no row', () => {
  const old = deliveredLine('o', 4, '2026-03-01')
  const reading = readProject(record({
    nodes: { ...old.nodes, live: node({ id: 'live', status: 'todo' }) },
    cycles: [{ id: 'empty', holding: [], path: [] }, { id: 'later', nodes: ['live'], holding: [], path: [] }, old.cycle],
  }))

  const rows = lensRowsOf(reading)
  assert.deepEqual(rows.map((one) => one.cycle.id), ['later', 'o'],
    'the line in play leads, the delivered line follows; the line with no cells draws no row')
  assert.deepEqual(rows.map((one) => one.count), [1, 4], 'a row counts the cells focusing that line draws')
})

test('the lines named on a drawn page: only the lines that own a cell the page draws, in the lens list\'s order', () => {
  const reading = lensReading()
  const recent = lensNodesOf(reading, 'recent', null)
  const all = lensNodesOf(reading, 'all', null)

  assert.deepEqual(drawnRowsOf(reading, recent).map((one) => [one.cycle.id, one.count]), [['w', 2]],
    'the delivered line is in the record and in the lens list, but owns nothing the recent page draws')
  assert.deepEqual(drawnRowsOf(reading, all).map((one) => [one.cycle.id, one.count]), [['w', 2], ['past', 1]],
    'the all page draws the delivered line\'s cell, so the line is named there')
  assert.deepEqual(drawnRowsOf(reading, lensNodesOf(reading, 'recent', 'past')).map((one) => one.cycle.id), ['past'],
    'a picked delivered line names itself on its own page')
  assert.deepEqual(drawnRowsOf(reading, []), [], 'a page that draws nothing names no line')
})

test('a shared cell names every line that owns it, and a cell no line owns names none', () => {
  const shared = readProject(record({
    nodes: { shared: node(), adrift: node() },
    cycles: [
      { id: 'later', nodes: ['shared'], holding: [], path: [] },
      { id: 'earlier', nodes: ['shared'], holding: [], path: [] },
    ],
  }))
  const page = lensNodesOf(shared, 'all', null)

  assert.deepEqual(drawnRowsOf(shared, page).map((one) => [one.cycle.id, one.count]), [['later', 1], ['earlier', 1]],
    'both owning lines are named, in the lens order, each counting the shared cell once')
  assert.ok(page.some((one) => one.id === 'adrift') && drawnRowsOf(shared, page).every((one) => one.cycle.id !== 'adrift'),
    'the unowned cell contributes no row of its own')
})

test('the recent lens, a day with an in-play line and nothing to draw in it: the delivered work answers', () => {
  const old = deliveredLine('o', 3, '2026-03-01')
  const reading = readProject(record({
    nodes: old.nodes,
    cycles: [{ id: 'fresh', holding: [], path: [] }, old.cycle],
  }))
  assert.deepEqual(lensNodesOf(reading, 'recent', null).map((one) => one.id), ['o1', 'o2', 'o3'],
    'a line declared but holding nothing is no day\'s work: the page falls back to the last delivered line instead of standing an empty ground')
  assert.deepEqual(lensNodesOf(reading, 'recent', 'fresh').map((one) => one.id), [],
    'the empty line picked whole still draws nothing: there are no cells to invent')
})

test('a picked line the record wrote no coloring for: the cells its path walked read whole', () => {
  /* An older delivered line that predates the subgraph schema: its cells are stated by the path[]
   * it walked, and no cell carries its id in ownedBy — the coloring read alone would draw nothing. */
  const reading = readingOf({
    nodes: {
      walked: node({ id: 'walked', status: 'completed', completed_at: '2026-03-02T00:00:00.000Z' }),
      untouched: node({ id: 'untouched' }),
    },
    cycles: [
      { id: 'old', holding: [], path: [{ node: 'walked', started_at: '2026-03-01T00:00:00.000Z', ended_at: '2026-03-02T00:00:00.000Z', result: 'completed' }] },
    ],
  })

  assert.deepEqual(lensNodesOf(reading, 'recent', 'old').map((one) => one.id), ['walked'],
    'the topology ask draws the walked cell whole, and no cell of another line')
  assert.deepEqual(lensRowsOf(reading).map((one) => [one.cycle.id, one.count]), [['old', 1]],
    'the lens list names the line with the same count the lens draws for it, instead of dropping the row as ownerless')
})

/* ---- What the page holds behind the day ----------------------------------
 *
 * The "recent" lens (`map.lens.recent`) is the day the record stands on; the "all" lens
 * (`map.lens.all`) is the record whole, so the wider lens draws the cards the narrower one leaves
 * out. What is pinned here is which of those are drawn as the record's past — a rank read off the
 * day itself, so it does not move when the lens does.
 */

test('behind the day: the delivered past is drawn behind it, and a picked line stands on the whole of what the reader asked for', () => {
  const reading = lensReading()

  assert.deepEqual([...behindOf(reading, null)].sort(), ['doneFree', 'past-1'],
    'the delivered line\'s cell and the delivered adrift one: drawn under 「全部」, not the day\'s work')
  assert.equal(behindOf(reading, 'w').size, 0,
    'a picked line is one subject and no past: the reader asked for that line whole')
})

test('behind the day, nothing in play: the newest delivery stays the page\'s subject and the older line is its past', () => {
  const oldest = deliveredLine('a', 12, '2026-03-01')
  const middle = deliveredLine('b', 14, '2026-03-02')
  const newest = deliveredLine('c', 10, '2026-03-03')
  const reading = readProject(record({
    nodes: { ...oldest.nodes, ...middle.nodes, ...newest.nodes, orphan: node({ id: 'orphan', status: 'completed', completed_at: '2026-03-02T12:00:00.000Z' }) },
    cycles: [oldest.cycle, middle.cycle, newest.cycle],
  }))
  const behind = behindOf(reading, null)

  assert.ok(!behind.has('c1') && !behind.has('b1'),
    'what the record delivered last is what 「近期」 falls back to, so it keeps the page\'s ink')
  assert.ok(behind.has('a1'), 'the line the budget left for 「全部」 is the record\'s past')
  assert.ok(behind.has('orphan'), 'a delivered cell no line owns is past too')
})
