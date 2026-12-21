/* Hybrid connector-line layout for the overview stage:
 * - When every drawn child finds its visible dispatch row, keep each exact per-row anchor.
 * - When any drawn child is unanchored or scrolled off the visible feed, place all drawn children
 *   on evenly spaced anchors centred on the main window's right edge, ordered top-to-bottom.
 *
 *   node --test tests/client-overview-links.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LINK_EDGE_PAD,
  LINK_FALLBACK_GAP,
  layoutLink,
  layoutLinks,
} from '../src/client/views/overview-geom.ts'

const MAIN = { left: 100, top: 40, width: 400, height: 300, rowsRoom: 5 }
const CHILD_X = MAIN.left + MAIN.width + 100

function childBox(top, height = 80, left = CHILD_X, width = 300) {
  return { left, top, width, height, rowsRoom: 2 }
}

test('keeps exact per-row anchors when every drawn child is visible and anchored', () => {
  const c1 = childBox(50)
  const c2 = childBox(180)
  const result = layoutLinks({
    main: MAIN,
    rowCount: 4,
    items: [
      { id: 'c1', child: c1, rowIndex: 1 },
      { id: 'c2', child: c2, rowIndex: 3 },
    ],
  })
  assert.deepEqual(
    result.map((one) => one.id),
    ['c1', 'c2'],
  )
  const e1 = layoutLink({ main: MAIN, child: c1, rowIndex: 1, rowCount: 4, gap: 100 })
  const e2 = layoutLink({ main: MAIN, child: c2, rowIndex: 3, rowCount: 4, gap: 100 })
  assert.deepEqual(result[0].link, e1)
  assert.deepEqual(result[1].link, e2)
})

test('centres a single unanchored child on the main right edge', () => {
  const midY = MAIN.top + MAIN.height / 2
  const child = childBox(midY - 40, 80)
  const result = layoutLinks({
    main: MAIN,
    rowCount: 4,
    items: [{ id: 'c1', child, rowIndex: undefined }],
  })
  assert.equal(result.length, 1)
  assert.equal(result[0].link.fromX, MAIN.left + MAIN.width)
  assert.equal(result[0].link.fromY, midY)
  assert.equal(result[0].link.toY, midY)
  assert.equal(result[0].link.d, `M${MAIN.left + MAIN.width} ${midY} H${child.left}`)
})

test('falls back to centred spacing for all children when one row scrolled off the top', () => {
  const topChild = childBox(60, 60)
  const bottomChild = childBox(240, 60)
  const midY = MAIN.top + MAIN.height / 2
  // rowCount = 8 > rowsRoom = 5, so rowIndex 1 is scrolled off the top while rowIndex 7 is visible.
  const result = layoutLinks({
    main: MAIN,
    rowCount: 8,
    items: [
      { id: 'bottom', child: bottomChild, rowIndex: 7 },
      { id: 'top', child: topChild, rowIndex: 1 },
    ],
  })
  assert.deepEqual(result.map((one) => one.id), ['top', 'bottom'])
  assert.equal(result[0].link.fromY, midY - LINK_FALLBACK_GAP / 2)
  assert.equal(result[1].link.fromY, midY + LINK_FALLBACK_GAP / 2)
  assert.ok(result[0].link.toY < result[1].link.toY)
})

test('switches whole group to centred spacing when any child lacks a dispatch anchor', () => {
  const cTop = childBox(40, 60)
  const cMid = childBox(150, 60)
  const cBot = childBox(260, 60)
  const midY = MAIN.top + MAIN.height / 2
  const result = layoutLinks({
    main: MAIN,
    rowCount: 5,
    items: [
      { id: 'top', child: cTop, rowIndex: 4 },
      { id: 'mid', child: cMid, rowIndex: undefined },
      { id: 'bot', child: cBot, rowIndex: 2 },
    ],
  })
  assert.deepEqual(result.map((one) => one.id), ['top', 'mid', 'bot'])
  assert.deepEqual(
    result.map((one) => one.link.fromY),
    [midY - LINK_FALLBACK_GAP, midY, midY + LINK_FALLBACK_GAP],
  )
})

test('clamps fallback spacing inside the main window on a short box with many children', () => {
  const shortMain = { left: 100, top: 20, width: 400, height: 80, rowsRoom: 0 }
  const items = [0, 1, 2, 3, 4].map((i) => ({
    id: `c${i}`,
    child: childBox(i * 40, 30),
    rowIndex: undefined,
  }))
  const result = layoutLinks({ main: shortMain, rowCount: 0, items })
  assert.equal(result.length, 5)
  assert.equal(result[0].link.fromY, shortMain.top + LINK_EDGE_PAD)
  assert.equal(result[4].link.fromY, shortMain.top + shortMain.height - LINK_EDGE_PAD)
  for (let i = 1; i < result.length; i += 1) {
    assert.ok(result[i].link.fromY > result[i - 1].link.fromY)
  }
})

test('ignores non-drawable children without triggering fallback for anchored ones', () => {
  const visible = childBox(120)
  const hidden = { left: CHILD_X, top: 200, width: 0, height: 80, rowsRoom: 0 }
  const overlapping = { left: MAIN.left + MAIN.width - 10, top: 200, width: 200, height: 80, rowsRoom: 1 }
  const result = layoutLinks({
    main: MAIN,
    rowCount: 3,
    items: [
      { id: 'visible', child: visible, rowIndex: 2 },
      { id: 'hidden', child: hidden, rowIndex: undefined },
      { id: 'overlapping', child: overlapping, rowIndex: undefined },
    ],
  })
  assert.equal(result.length, 1)
  assert.equal(result[0].id, 'visible')
  assert.deepEqual(
    result[0].link,
    layoutLink({ main: MAIN, child: visible, rowIndex: 2, rowCount: 3, gap: 100 }),
  )
})
