/* The map's delivered end state: when the record whole is delivered — every cell completed with no
 * gate standing — the drawing wears it (`is-delivered` on the map root), the newest actual
 * delivery takes the one anchor card (`is-latest`, never both anchor and join), the cells two
 * distinct prerequisites flow into wear the join (`is-join`, and the wires into them `to-join`),
 * and a record that is not delivered — a cell reopened, one still owed, or no cells at all —
 * wears none of it. Presentation only: the drawing keeps its skin, its lens and its gestures.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/` without that build
 * and this file skips itself, saying so.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm
 * test` holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm
 * test` is the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-delivered.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'

/** Five delivered cells: n4 is both a join and the newest delivery, n5 a join that is not. */
const deliveredRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the root', mode: 'auto', status: 'completed', completed_at: '2026-01-01T08:00:00.000Z', dependencies: [] },
      n2: { title: 'the left road', mode: 'auto', status: 'completed', completed_at: '2026-01-01T09:00:00.000Z', dependencies: ['n1'] },
      n3: { title: 'the right road', mode: 'auto', status: 'completed', completed_at: '2026-01-01T09:30:00.000Z', dependencies: ['n1'] },
      n4: { title: 'the newest delivery', mode: 'auto', status: 'completed', completed_at: '2026-01-01T10:00:00.000Z', dependencies: ['n2', 'n3'] },
      n5: { title: 'a join, not the newest', mode: 'auto', status: 'completed', completed_at: '2026-01-01T09:50:00.000Z', dependencies: ['n2', 'n3'] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [{ id: 'c1', updated_at: '2026-01-02T00:00:00.000Z', nodes: ['n1', 'n2', 'n3', 'n4', 'n5'], holding: [], path: [] }],
  }),
})

/** The same record with one cell taken back into work: the ending must be gone. */
const reopenedRecord = () => {
  const opened = deliveredRecord()
  const nodes = JSON.parse(opened['.superworker/ideas.json'])
  nodes.nodes.n5.status = 'todo'
  delete nodes.nodes.n5.completed_at
  opened['.superworker/ideas.json'] = json(nodes)
  return opened
}

/** A delivered record big enough that 「近期」 leaves an older line off the page: its cells are the day's past. */
const deliveredBeyondBudget = () => {
  const line = (prefix, count, day) => {
    const ids = Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`)
    return {
      ids,
      nodes: Object.fromEntries(ids.map((id, i) => [
        id,
        {
          title: `cell ${id}`,
          mode: 'auto',
          status: 'completed',
          completed_at: `${day}T00:${String(i + 1).padStart(2, '0')}:00.000Z`,
          dependencies: i === 0 ? [] : [`${prefix}${i}`],
        },
      ])),
      cycle: { id: prefix, nodes: ids, holding: [], path: [] },
    }
  }
  const a = line('a', 18, '2026-01-01')
  const b = line('b', 16, '2026-01-02')
  /* One join in the oldest line: two roads of that line flow into one extra cell, so a card can be
   * the day's past and a delivered join at once. */
  a.nodes.ax = { title: 'cell ax', mode: 'auto', status: 'completed', completed_at: '2026-01-01T00:20:00.000Z', dependencies: ['a2', 'a3'] }
  a.cycle.nodes.push('ax')
  const c = line('c', 4, '2026-01-03')
  return {
    '.superworker/ideas.json': json({ nodes: { ...a.nodes, ...b.nodes, ...c.nodes } }),
    '.superworker/state.json': json({ cycles: [a.cycle, b.cycle, c.cycle] }),
  }
}

const mapOf = (container) => container.querySelector('#pane-nodes .superworker-map')
const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
const canvasOf = (container) => container.querySelector('#pane-nodes .superworker-canvas')

/** Open the node page on its map, the way the board opens it. */
async function boardMap(record, extra = {}) {
  const mounted = await mountBuiltPanel({ record, ...extra })
  const control = await mounted.openView('pane-nodes')
  assert.notEqual(control, undefined, 'the board pane did not open')
  assert.notEqual(mapOf(mounted.container), null, 'the map is not on the page')
  return mounted
}

test('the delivered record dresses the ending: anchor on the newest, joins beside it, wires into them', { skip: bundleSkip }, async () => {
  const mounted = await boardMap(deliveredRecord())
  try {
    const container = mounted.container
    const map = mapOf(container)
    assert.equal(map.classList.contains('is-delivered'), true, 'the record whole is delivered, and the drawing says so')
    assert.equal(map.classList.contains('is-flow'), true, 'the ending dresses the drawing; it does not choose the skin')

    assert.equal(cardOf(container, 'n4').classList.contains('is-latest'), true, 'the newest actual completion is the anchor')
    assert.equal(cardOf(container, 'n4').classList.contains('is-join'), false, 'the anchor rule wins: no second frame on the same card')
    assert.equal(cardOf(container, 'n5').classList.contains('is-join'), true, 'two roads in make a join')
    assert.equal(cardOf(container, 'n5').classList.contains('is-latest'), false)
    assert.equal(cardOf(container, 'n2').classList.contains('is-latest'), false, 'an ordinary delivered card takes neither')
    assert.equal(cardOf(container, 'n2').classList.contains('is-join'), false)
    assert.equal(cardOf(container, 'n2').classList.contains('is-done'), true, 'the delivered state bit still says what the cell is')

    const joins = [...container.querySelectorAll('#pane-nodes .superworker-mwire.to-join')]
    assert.deepEqual(joins.map((wire) => wire.getAttribute('data-to')).sort(), ['n4', 'n4', 'n5', 'n5'],
      'every wire into a join says so, the anchor\'s roads included')
    assert.equal(container.querySelectorAll('#pane-nodes .superworker-mwire.is-live, #pane-nodes .superworker-mwire.is-pending').length, 0,
      'a delivered record has no work a wire could promise or point at')

    /* The ending is presentation only: the drawing still answers the reader's hand. */
    const camera = canvasOf(container).getAttribute('style')
    await mounted.act(async () => {
      cardOf(container, 'n1').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
    })
    await mounted.settle()
    assert.notEqual(canvasOf(container).getAttribute('style'), camera, 'a press still moves the camera to the card pressed')
    assert.equal(mapOf(container).classList.contains('is-delivered'), true, 'and the ending wears through it')
  } finally {
    await mounted.unmount()
  }
})

test('the ending holds where the day has moved on: a join behind the day keeps its delivered frame', { skip: bundleSkip }, async () => {
  /* 「全部」 stands on the record whole, so the budget's leftovers are drawn — as the day's past. */
  const mounted = await boardMap(deliveredBeyondBudget(), {
    sessionStorageSeed: { 'dsh-superworker.view-memory': JSON.stringify({ mapLens: 'all' }) },
  })
  try {
    const container = mounted.container
    assert.equal(mapOf(container).classList.contains('is-delivered'), true)
    assert.equal(cardOf(container, 'a1').classList.contains('is-behind'), true, 'the budget left the oldest line behind the day')
    assert.equal(cardOf(container, 'ax').classList.contains('is-behind'), true, 'the join sits in that past')
    assert.equal(cardOf(container, 'ax').classList.contains('is-join'), true, 'and still wears the delivered join: the ending is not swallowed by the past')
    assert.equal(cardOf(container, 'c4').classList.contains('is-latest'), true, 'the newest actual delivery of the whole record is the anchor')
    assert.equal(cardOf(container, 'c4').classList.contains('is-behind'), false, 'what the day fell back to is not its past')
  } finally {
    await mounted.unmount()
  }
})

test('a cell taken back into work withdraws the ending at once', { skip: bundleSkip }, async () => {
  const mounted = await boardMap(reopenedRecord())
  try {
    const container = mounted.container
    assert.equal(mapOf(container).classList.contains('is-delivered'), false, 'one cell still owed, no ending')
    assert.equal(container.querySelectorAll('#pane-nodes .superworker-mnode.is-latest, #pane-nodes .superworker-mnode.is-join').length, 0,
      'no anchor and no join where the record has not ended')
    assert.equal(container.querySelectorAll('#pane-nodes .superworker-mwire.to-join').length, 0, 'and no join wires either')
    assert.equal(cardOf(container, 'n5').classList.contains('is-todo'), true, 'the reopened cell reads as the work it is again')
  } finally {
    await mounted.unmount()
  }
})

test('an empty record draws no delivered map', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: {} })
  try {
    const container = mounted.container
    /* With no cells the node pane collapses to one sentence — there is no map to end, and no
     * 「没有节点却已交付」 reading anywhere on the page either. */
    await mounted.openView('pane-nodes')
    assert.equal(container.querySelectorAll('.superworker-map.is-delivered').length, 0)
    assert.equal(container.querySelectorAll('.superworker-mnode.is-latest, .superworker-mnode.is-join').length, 0)
    assert.equal(container.querySelectorAll('.superworker-mwire.to-join').length, 0)
  } finally {
    await mounted.unmount()
  }
})
