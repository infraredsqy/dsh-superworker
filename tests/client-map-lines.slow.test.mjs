/* The map's line numbers and legend, on the built panel: they name the lines that own the cells the
 * page actually draws, never every line the record holds. The lens list remains the full door to
 * every line, including the delivered ones a recent page leaves out, and a single line on the page
 * draws neither numbers nor a legend while an unowned cell still says it is unassigned. What is
 * pinned is which line names stand beside which cells — never the paint of the legend.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane and `SW_SLOW=1 npm test` runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-lines.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'
import { zh } from '../src/client/locales/zh.ts'

/**
 * Two open lines that share one cell, an unowned cell still to do, and a delivered line whose cell
 * the recent page leaves out. The delivered line is real: its cell is completed and colored in.
 */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      live: { title: 'owned live cell', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] },
      shared: { title: 'the shared cell', mode: 'auto', status: 'todo', created_at: '2026-01-02T00:00:00.000Z', dependencies: ['live'] },
      held: { title: 'the held cell', mode: 'auto', status: 'todo', created_at: '2026-01-03T00:00:00.000Z', dependencies: [] },
      free: { title: 'the unowned cell', mode: 'auto', status: 'todo', created_at: '2026-01-04T00:00:00.000Z', dependencies: [] },
      old: { title: 'the delivered cell', mode: 'auto', status: 'completed', created_at: '2026-01-05T00:00:00.000Z', completed_at: '2026-01-06T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c1', title: 'live line', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-07T00:00:00.000Z',
        nodes: ['live', 'shared'], holding: [{ id: 'held', since: '2026-01-07T00:00:00.000Z' }], path: [],
      },
      {
        id: 'c2', title: 'second live line', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-07T00:00:00.000Z',
        nodes: ['shared'], holding: [], path: [],
      },
      {
        id: 'c3', title: 'delivered line', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-06T00:00:00.000Z',
        nodes: ['old'], holding: [], path: [],
      },
    ],
  }),
})

/** The same record with one open line: the other lines the record holds are only history. */
const singleLine = () => {
  const base = record()
  const state = JSON.parse(base['.superworker/state.json'])
  state.cycles = state.cycles.filter((cycle) => cycle.id !== 'c2')
  return { ...base, '.superworker/state.json': json(state) }
}

const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
const legendRows = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mcycles .superworker-mcycle')]
const legendNames = (container) => legendRows(container).map((row) => row.querySelector('.superworker-mcycle-name')?.textContent)
const refsOf = (container, id) => [...(cardOf(container, id)?.querySelectorAll('.superworker-mcyc b') ?? [])]
  .map((number) => number.textContent)
const lensList = (container) => [...container.querySelectorAll('#pane-nodes .superworker-lens-item')]
  .map((row) => [row.getAttribute('data-cycle'), row.querySelector('.superworker-lens-title')?.textContent])

test('a multi-line page names only the lines that own its drawn cells, and numbers them in the lens order', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const { container } = mounted
    assert.deepEqual(legendNames(container), ['live line', 'second live line'],
      'the delivered line owns nothing this page draws, so the legend leaves it out')
    assert.deepEqual(refsOf(container, 'live'), ['1'], 'a cell owned by the first line prints its legend number')
    assert.deepEqual(refsOf(container, 'shared'), ['1', '2'], 'a shared cell prints one number per line that owns it')
    assert.deepEqual(refsOf(container, 'held'), ['1'], 'a cell held by a line prints that line')
    assert.deepEqual(refsOf(container, 'free'), [], 'an unowned cell prints no line number')
    assert.equal(cardOf(container, 'free')?.querySelector('.superworker-munowned')?.textContent, zh['map.cycle.unassigned'],
      'the unowned cell still says it is unassigned')
    assert.equal(cardOf(container, 'old'), null, 'the delivered line’s cell is not on the recent page')

    /* The full lens list is the other question: every line the record holds stays reachable there. */
    await press(mounted, container.querySelector('#pane-nodes #map-lens'))
    assert.deepEqual(lensList(container), [
      ['c1', 'live line'], ['c2', 'second live line'], ['c3', 'delivered line'],
    ], 'the lens list still names every line, including the delivered one')
  })
})

test('a single line on the page draws no numbers and no legend, while the lens list still reaches every line', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: singleLine(), mode: 'map' }, async (mounted) => {
    const { container } = mounted
    assert.equal(cardOf(container, 'live') !== null && cardOf(container, 'shared') !== null && cardOf(container, 'held') !== null,
      true, 'the one open line’s cells are drawn')
    assert.deepEqual(legendRows(container), [], 'one owning line has nothing to tell apart: no legend')
    for (const id of ['live', 'shared', 'held']) {
      assert.deepEqual(refsOf(container, id), [], `${id} prints no line number when only one line owns the page`)
    }
    assert.equal(cardOf(container, 'free')?.querySelector('.superworker-munowned')?.textContent, zh['map.cycle.unassigned'],
      'an unowned cell still says so even beside a single line')

    await press(mounted, container.querySelector('#pane-nodes #map-lens'))
    assert.deepEqual(lensList(container), [
      ['c1', 'live line'], ['c3', 'delivered line'],
    ], 'the lens list still reaches the delivered line the page does not draw')
  })
})

test('picking a delivered line scopes the page to that one line, which then draws no numbers or legend', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const { container } = mounted
    await press(mounted, container.querySelector('#pane-nodes #map-lens'))
    const delivered = lensList(container).find(([id]) => id === 'c3')
    assert.notEqual(delivered, undefined, 'the delivered line is reachable in the lens list')
    await press(mounted, container.querySelector('#pane-nodes .superworker-lens-item[data-cycle="c3"]'))

    assert.notEqual(cardOf(container, 'old'), null, 'the picked delivered line draws its own cell whole')
    assert.equal(cardOf(container, 'live'), null, 'cells outside the picked line leave the page')
    assert.deepEqual(legendRows(container), [], 'one picked line draws no legend')
    assert.deepEqual(refsOf(container, 'old'), [], 'its cell prints no number')

    await press(mounted, container.querySelector('#pane-nodes #map-lens'))
    assert.deepEqual(lensList(container).map(([id]) => id), ['c1', 'c2', 'c3'],
      'the lens list still reaches the other lines while one delivered line is picked')
  })
})
