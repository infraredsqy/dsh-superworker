/* The map's placement and its camera (src/client/map-layout.ts): behaviour only — which card comes
 * first, which island a card lands in and on which row, where the camera stands, which cards stay in
 * ink, which delivered lines fold into a milestone, and where an opened history's box stands. The one
 * sheet rule the box's anchor lives in is read here too, because `top` means the same edge on both
 * sides of it and a sheet that moves the panel vertically is the other half of that promise.
 * No snapshots, no pixel values beyond the geometry the engine states itself.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readMilestones, readProject } from '../src/model/index.ts'
import { node, record } from './helpers/record-fixtures.mjs'
import {
  CARD_H,
  CARD_W,
  COL_GAP,
  FOCUS_SCALE,
  ISLAND_GAP,
  MILESTONE_PREFIX,
  PAD,
  ROW_GAP,
  TITLE_AT,
  clampView,
  emphasisOf,
  fitView,
  focusView,
  foldMilestones,
  HISTORY_EDGE,
  HISTORY_GAP,
  HISTORY_MIN_H,
  historyBox,
  historyLeft,
  lodOf,
  panBounds,
  panView,
  place,
  rankedOf,
  rubberView,
  wirePath,
  zoomAt,
} from '../src/client/map-layout.ts'

/** The reading a case starts from, cut at the fixture's moment. */
function readingOf(parts) {
  return readProject(record(parts))
}

/** The drawn ids of one placement, column by column. */
const columnsOf = (placement) => placement.columns.map((column) => [...column])

/**
 * A drawing stated by hand: a grid of `w` columns by `h` rows on the page's own pitch.
 *
 * The camera tests ask where a camera stands over a drawing of a given size, and nothing about how
 * the record became that drawing. Building the placement directly keeps those two questions apart,
 * so a change in the placement rules cannot quietly rewrite what a camera test was measuring.
 */
function grid(w, h) {
  const pos = {}
  const columns = []
  for (let c = 0; c < w; c += 1) {
    const column = []
    for (let r = 0; r < h; r += 1) {
      const id = `c${String(c)}r${String(r)}`
      column.push(id)
      pos[id] = { x: PAD + c * (CARD_W + COL_GAP) + CARD_W / 2, y: PAD + r * (CARD_H + ROW_GAP) + CARD_H / 2 }
    }
    columns.push(column)
  }
  return {
    drawn: [],
    columns,
    pos,
    width: PAD * 2 + w * CARD_W + (w - 1) * COL_GAP,
    height: PAD * 2 + h * CARD_H + (h - 1) * ROW_GAP,
    up: {},
    down: {},
  }
}

test('triage: a gate waiting on someone first, then in hand, ready, still waiting, settled last', () => {
  const reading = readingOf({
    nodes: {
      waiting: node({ dependencies: ['pending'] }),
      pending: node(),
      ready: node(),
      done: node({ completed_at: '2026-03-10T09:00:00.000Z' }),
      held: node(),
      gate: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-10T10:00:00.000Z' }),
    },
    cycles: [{ id: 'w', holding: [{ id: 'held', since: '2026-03-10T08:00:00.000Z' }], path: [] }],
  })

  assert.deepEqual(
    rankedOf(reading.nodes).map((item) => item.id),
    ['gate', 'held', 'pending', 'ready', 'waiting', 'done'],
    'the human gate first, in hand second, ready third, waiting fourth, delivered last: the map answers "who still owes" first',
  )
})

test('triage: within a rank, the most recent moment first; the same moment keeps the record\'s own order', () => {
  const reading = readingOf({
    nodes: {
      older: node({ completed_at: '2026-03-10T08:00:00.000Z' }),
      newest: node({ completed_at: '2026-03-10T11:00:00.000Z' }),
      middle: node({ completed_at: '2026-03-10T09:00:00.000Z' }),
      twinA: node(),
      twinB: node(),
    },
  })

  assert.deepEqual(
    rankedOf(reading.nodes).map((item) => item.id),
    ['twinA', 'twinB', 'newest', 'middle', 'older'],
    'not started sorts before delivered; within the delivered rank, moments run newest first, and cells with no moment keep the order the record gave',
  )
})

/* The card's own moment is no longer asked here: which moment a card speaks of is the model's
 * `stampAt` (pinned in `model-reading`), and this page only orders by it. */

test('an empty page: no cell, or one cell, gets a placement right away, no spinning', () => {
  const empty = place({ nodes: [], edges: [] })

  assert.deepEqual(empty.columns, [])
  assert.equal(empty.drawn.length, 0)
  assert.equal(empty.width, PAD * 2 + CARD_W, 'an empty page still has one cell of width, so the camera has somewhere to land')

  const reading = readingOf({ nodes: { only: node() } })
  assert.deepEqual(columnsOf(place({ nodes: reading.nodes, edges: [] })), [['only']])
})

test('columns: a cell\'s depth is its deepest prerequisite plus one; a prerequisite the record lacks takes no column', () => {
  const reading = readingOf({
    nodes: {
      root: node(),
      deep: node({ dependencies: ['root'] }),
      orphan: node({ dependencies: ['gone', 'root'] }),
    },
  })

  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  assert.deepEqual(columnsOf(placement), [['root'], ['deep', 'orphan']], 'both owe only root, both stand in the second column')
})

test('placement: the first column sits on the left padding, one cell per slot, one cell of space between columns', () => {
  const reading = readingOf({ nodes: { a: node(), b: node({ dependencies: ['a'] }) } })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  assert.deepEqual(placement.pos['a'], { x: PAD + CARD_W / 2, y: PAD + CARD_H / 2 })
  assert.deepEqual(placement.pos['b'], { x: PAD + CARD_W + COL_GAP + CARD_W / 2, y: PAD + CARD_H / 2 })
  assert.equal(placement.width, PAD * 2 + CARD_W * 2 + COL_GAP)
  assert.equal(placement.height, PAD * 2 + CARD_H)
})

test('placement: a short column centers in its own height, not pinned to the top row', () => {
  const reading = readingOf({
    nodes: {
      root: node(),
      one: node({ dependencies: ['root'] }),
      two: node({ dependencies: ['root'] }),
      three: node({ dependencies: ['root'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  assert.equal(placement.pos['root'].y, placement.pos['two'].y, 'one cell in the column, standing in the middle of the three-cell column')
  assert.ok(placement.pos['one'].x > placement.pos['root'].x, 'all three are in the right-hand column')
  assert.equal(placement.height, PAD * 2 + CARD_H * 3 + ROW_GAP * 2, 'the drawing height is set by the longest column')
})

test('islands: cards owing each other nothing do not crowd into one slot, each island keeps its own lane', () => {
  const reading = readingOf({
    nodes: {
      a: node(),
      b: node({ dependencies: ['a'] }),
      c: node(),
      d: node({ dependencies: ['c'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const ids = Object.keys(placement.pos)

  for (const left of ids) {
    for (const right of ids) {
      if (left === right) continue
      const dx = Math.abs(placement.pos[left].x - placement.pos[right].x)
      const dy = Math.abs(placement.pos[left].y - placement.pos[right].y)
      assert.ok(dx >= CARD_W - 1e-9 || dy >= CARD_H - 1e-9, `${left} and ${right} do not overlap`)
    }
  }

  /* The two chains have nothing between them, so the second starts a whole island's ground to the
   * right of the first instead of renting rows off it. */
  assert.equal(placement.pos['c'].x - placement.pos['a'].x, CARD_W * 2 + COL_GAP + ISLAND_GAP,
    'exactly one island gap of ground between the two islands, no more, no less')
  assert.equal(placement.pos['c'].y, placement.pos['a'].y, 'the two-cell islands each get a row, neither waits on the other')
})

test('islands: an island that still owes work sorts above one that is all delivered', () => {
  const reading = readingOf({
    nodes: {
      settled: node({ completed_at: '2026-03-10T09:00:00.000Z' }),
      open: node(),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  assert.ok(placement.pos['open'].y < placement.pos['settled'].y, 'the upper band is the one still owing work')
})

test('soft clusters: cells of one cycle take one run of rows on a layer, cycles in id order, unclaimed cells tail, and every wire still points right', () => {
  const reading = readingOf({
    nodes: {
      root: node(),
      /* The record interleaves the two lines and the unclaimed cell on purpose, and names the
         cycles so the record's order (`b` first) disagrees with the ids' order: the seed has to
         regroup by the cluster and let the id order win. */
      b1: node({ dependencies: ['root'] }),
      a1: node({ dependencies: ['root'] }),
      b2: node({ dependencies: ['root'] }),
      a2: node({ dependencies: ['root'] }),
      free: node({ dependencies: ['root'] }),
    },
    cycles: [
      { id: 'b', nodes: ['b1', 'b2'] },
      { id: 'a', nodes: ['a1', 'a2'] },
    ],
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  assert.deepEqual(placement.columns[0], ['root'])
  assert.deepEqual(placement.columns[1], ['a1', 'a2', 'b1', 'b2', 'free'],
    'one run per cycle on the layer, runs in the cycle ids\' own order, a card no line claimed last')
  for (const id of ['a1', 'a2', 'b1', 'b2', 'free']) {
    assert.equal(placement.pos[id].x - placement.pos['root'].x, CARD_W + COL_GAP,
      `${id} still stands exactly one column right of its prerequisite: clustering moves nothing across a layer`)
  }
})

test('the placement is pure: the same reading placed twice agrees item for item', () => {
  const reading = readingOf({
    nodes: {
      root: node(),
      r1: node({ dependencies: ['root'] }),
      r2: node({ dependencies: ['root'] }),
      r3: node({ dependencies: ['r1', 'r2'] }),
      farRoot: node(),
      far: node({ dependencies: ['farRoot'] }),
      settled: node({ completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      { id: 'w', nodes: ['r1', 'r3'] },
      { id: 'v', nodes: ['r2'] },
    ],
  })
  const first = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const second = place({ nodes: reading.nodes, edges: reading.graph.edges })

  assert.deepEqual(second, first, 'two calls, one drawing: no pass of the solver may decide on its own')
})

test('row solving: cells of one chain land on the same row, no edge runs diagonally', () => {
  const ids = ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6']
  const reading = readingOf({
    nodes: Object.fromEntries(ids.map((id, index) => [id, node(index === 0 ? {} : { dependencies: [ids[index - 1]] })])),
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  for (const edge of reading.graph.edges) {
    assert.equal(placement.pos[edge.from].y, placement.pos[edge.to].y, `${edge.from} → ${edge.to} is a flat line`)
  }
  assert.equal(placement.height, PAD * 2 + CARD_H, 'seven slots in one line, so the drawing is one cell high')
})

test('cap: only the first N cells can be drawn, and the focus with its direct neighbours is always on the drawing', () => {
  const reading = readingOf({
    nodes: {
      first: node(),
      second: node(),
      third: node(),
      fourth: node({ dependencies: ['third'] }),
    },
  })
  const withFocus = place({ nodes: reading.nodes, edges: reading.graph.edges, cap: 1, focus: 'fourth' })
  const ids = withFocus.drawn.map((item) => item.id).sort()
  assert.deepEqual(ids, ['first', 'fourth', 'third'], 'the capped cells are still drawn; the focus is added in, and so is the cell it owes')
  assert.ok(withFocus.pos['fourth'].x > withFocus.pos['third'].x, 'an added cell still takes its own column')
})

test('wires: out of the previous cell\'s right edge, into the next cell\'s left edge', () => {
  const path = wirePath({ x: 100, y: 40 }, { x: 600, y: 90 })
  const pieces = path.split(',')

  assert.match(path, /^M(\d+(\.\d+)?) 40C/u)
  assert.equal(path.slice(1).split(' ')[0], String(100 + CARD_W / 2), 'the start is the prerequisite cell\'s right edge')
  assert.equal(pieces[pieces.length - 1].trim().split(' ')[0], String(600 - CARD_W / 2), 'the end is the waiting cell\'s left edge')
})

test('inking: the focus, what it owes, what owes it, plus its own hit scope', () => {
  const reading = readingOf({
    nodes: {
      before: node({ completed_at: '2026-03-10T09:00:00.000Z' }),
      focus: node({ dependencies: ['before'] }),
      after: node({ dependencies: ['focus'] }),
      elsewhere: node(),
      gate: node({ mode: 'manual', status: 'todo' }),
    },
    cycles: [{ id: 'w', nodes: ['elsewhere'], path: [{ node: 'elsewhere', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] }],
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const global = emphasisOf(placement, 'focus', null)

  assert.deepEqual([...global.lit].sort(), ['after', 'before', 'focus', 'gate'].sort(),
    'the global kind lights the whole workspace\'s human gates, plus the focus and its direct neighbours')
  assert.equal(global.ahead.size, 0, 'global has no "future nodes" kind')

  const scoped = emphasisOf(placement, 'focus', 'w')
  assert.deepEqual([...scoped.lit].sort(), ['focus', 'elsewhere'].sort(),
    'with a cycle selected, what lights is every cell its subgraph colors in, plus the cell the reader pressed; gates and neighbours are no longer lit on their own')
})

test('inking: with a cycle selected, its cells are fully lit, unlined cells one step lower, other cycles take neither kind', () => {
  const reading = readingOf({
    nodes: {
      mine: node(),
      future: node(),
      other: node(),
      gate: node({ mode: 'manual', status: 'todo' }),
    },
    cycles: [
      { id: 'w', nodes: ['mine'], path: [{ node: 'mine', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] },
      { id: 'v', nodes: ['other', 'gate'], path: [
        { node: 'other', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' },
        { node: 'gate', started_at: '2026-03-10T09:00:00.000Z', ended_at: '2026-03-10T10:00:00.000Z', result: 'completed' },
      ] },
    ],
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const emphasis = emphasisOf(placement, 'mine', 'w')

  assert.ok(emphasis.lit.has('mine'), 'this cycle\'s cells are all inked')
  assert.ok(emphasis.ahead.has('future'), 'a cell no cycle owns yet is this cycle\'s future: one step lower')
  assert.ok(!emphasis.lit.has('other') && !emphasis.ahead.has('other'), 'cells of other cycles take neither kind')
  assert.ok(!emphasis.lit.has('gate') && !emphasis.ahead.has('gate'), 'another cycle\'s gate does not light just because it is a gate')
  assert.ok(emphasisOf(placement, 'mine', null).lit.has('gate'), 'back to global, the gates are in the ink again')
})

test('inking: a cell the cycle is holding lights with it, and one held by another cycle is not a future', () => {
  const reading = readingOf({
    nodes: {
      inhand: node(),
      elsewhere: node(),
      future: node(),
    },
    cycles: [
      { id: 'w', holding: ['inhand'] },
      { id: 'v', holding: ['elsewhere'] },
    ],
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const emphasis = emphasisOf(placement, 'future', 'w')

  assert.ok(emphasis.lit.has('inhand'), 'the held cell is this cycle\'s own work: inked, wearing its frame')
  assert.ok(!emphasis.ahead.has('inhand'), 'the held cell is not a future of this cycle')
  assert.ok(!emphasis.lit.has('elsewhere') && !emphasis.ahead.has('elsewhere'), 'a cell held by another cycle takes neither kind')
})

test('fit view: the whole drawing in the viewport, margin on the smaller side, the drawing centered on screen', () => {
  const placement = grid(6, 3)
  const size = { w: 1200, h: 760 }
  const view = fitView(size, placement)

  assert.ok(view.s <= 1, 'fit view never zooms in')
  assert.ok(placement.width * view.s <= size.w + 0.5 && placement.height * view.s <= size.h + 0.5, 'the whole drawing is in the viewport')
  assert.equal(view.tx, (size.w - placement.width * view.s) / 2, 'the smaller side centers: left and right are equally wide')
  assert.equal(view.ty, (size.h - placement.height * view.s) / 2)
})

test('the camera stays on the drawing: a direction where the drawing is larger is clamped to the edge, a smaller one centers', () => {
  const size = { w: 400, h: 300 }
  const big = grid(8, 8)
  const wide = clampView({ s: 1, tx: 999, ty: 999 }, size, big)

  assert.equal(wide.tx, 0, 'dragging to the far left puts the drawing\'s left edge against the viewport')
  assert.equal(wide.ty, 0)
  assert.equal(clampView({ s: 1, tx: -9999, ty: -9999 }, size, big).tx, size.w - big.width)
  assert.equal(clampView({ s: 1, tx: -9999, ty: -9999 }, size, big).ty, size.h - big.height)

  const small = clampView({ s: 1, tx: 999, ty: 999 }, { w: 900, h: 700 }, grid(1, 1))
  assert.equal(small.tx, (900 - (PAD * 2 + CARD_W)) / 2, 'a direction smaller than the viewport centers, not pinned to the edge')
  assert.equal(small.ty, (700 - (PAD * 2 + CARD_H)) / 2)
})

test('pan: an edge cell of the drawing can be dragged to the viewport\'s middle, both ends reachable', () => {
  const placement = grid(1, 10)
  const size = { w: 900, h: 700 }
  const box = panBounds(size, placement, 1)
  const top = panView({ s: 1, tx: 0, ty: size.h / 2 - placement.pos['c0r0'].y }, size, placement)
  const bottom = panView({ s: 1, tx: 0, ty: size.h / 2 - placement.pos['c0r9'].y }, size, placement)

  assert.ok(placement.height > size.h, 'this drawing is taller than the viewport: under the old rule an edge cell could never reach the middle')
  assert.ok(Math.abs(placement.pos['c0r0'].y + top.ty - size.h / 2) < 1e-9, 'the topmost cell stands in the middle')
  assert.ok(Math.abs(placement.pos['c0r9'].y + bottom.ty - size.h / 2) < 1e-9, 'the bottommost cell stands in the middle too')
  assert.ok(top.ty <= box.maxY && bottom.ty >= box.minY, 'both positions are within the pan range, no need to cross the boundary')
})

test('pan: likewise across, both end cells reach the middle; positions further out get clamped', () => {
  const placement = grid(6, 1)
  const size = { w: 900, h: 640 }
  const first = panView({ s: 1, tx: size.w / 2 - placement.pos['c0r0'].x, ty: 0 }, size, placement)
  const last = panView({ s: 1, tx: size.w / 2 - placement.pos['c5r0'].x, ty: 0 }, size, placement)
  const beyond = panView({ s: 1, tx: 99999, ty: -99999 }, size, placement)
  const box = panBounds(size, placement, 1)

  assert.ok(Math.abs(placement.pos['c0r0'].x + first.tx - size.w / 2) < 1e-9, 'the first cell stands in the middle')
  assert.ok(Math.abs(placement.pos['c5r0'].x + last.tx - size.w / 2) < 1e-9, 'the last cell stands in the middle')
  assert.equal(beyond.tx, box.maxX, 'dragged outward, it stops at the head of the pan range')
  assert.equal(beyond.ty, box.minY, 'dragged upward, it stops at the head of the pan range')
})

test('rubber band: crossing the edge gives only a small stretch, shorter the further it is pulled, and letting go lands exactly on the boundary', () => {
  const placement = grid(6, 6)
  const size = { w: 900, h: 640 }
  const box = panBounds(size, placement, 1)
  const pull = (by) => rubberView({ s: 1, tx: box.maxX + by, ty: box.minY - by }, size, placement)
  const small = pull(120)
  const large = pull(1200)

  assert.ok(small.tx > box.maxX && small.tx < box.maxX + 120, 'past the edge it still moves, but slower than the pointer')
  assert.ok(large.tx > small.tx, 'the further it is pulled, the more it gives')
  assert.ok(large.tx - box.maxX < size.w * 0.22, 'the stretch is capped, the drawing is not dragged entirely out of the viewport')
  assert.ok(large.ty < box.minY && box.minY - large.ty < size.h * 0.22, 'the same damping in both directions')
  assert.deepEqual(panView({ s: 1, tx: small.tx, ty: small.ty }, size, placement),
    { s: 1, tx: box.maxX, ty: box.minY }, 'letting go returns it to the boundary')
})

test('wheel: after zooming, the point under the pointer stays the same point', () => {
  const before = { s: 0.8, tx: 40, ty: 12 }
  const at = { x: 220, y: 140 }
  const canvasBefore = { x: (at.x - before.tx) / before.s, y: (at.y - before.ty) / before.s }
  const after = zoomAt(before, at, before.s * 1.5)

  assert.ok(Math.abs((at.x - after.tx) / after.s - canvasBefore.x) < 1e-9)
  assert.ok(Math.abs((at.y - after.ty) / after.s - canvasBefore.y) < 1e-9)
  assert.equal(zoomAt(before, at, 100).s, 2.4, 'zooming in is capped')
  assert.equal(zoomAt(before, at, 0.0001).s, 0.1, 'zooming out has a floor')
})

test('focus view: this cell stands in the viewport\'s middle, and the drawing\'s first and last columns reach the middle too', () => {
  const placement = grid(12, 1)
  const size = { w: 900, h: 980 }
  const screen = (focus) => {
    const view = focusView(size, placement, focus)
    return { x: placement.pos[focus].x * view.s + view.tx, y: placement.pos[focus].y * view.s + view.ty }
  }

  for (const column of placement.columns) {
    const at = screen(column[0])
    assert.ok(Math.abs(at.x - size.w / 2) < 1e-6, `${column[0]} stands in the horizontal middle`)
    assert.ok(Math.abs(at.y - size.h / 2) < 1e-6, `${column[0]} stands in the vertical middle`)
  }

  /* The reach is what makes that true at the drawing's own edge: held to the drawing's box instead,
   * the camera is pulled back to the drawing's left edge and the card lands a whole card off the
   * middle. */
  const want = {
    s: FOCUS_SCALE,
    tx: size.w / 2 - placement.pos['c0r0'].x * FOCUS_SCALE,
    ty: size.h / 2 - placement.pos['c0r0'].y * FOCUS_SCALE,
  }
  const held = clampView(want, size, placement)
  assert.equal(held.tx, 0, 'clamped to the drawing\'s own edge: to put the first column in the middle the camera is pulled back to the drawing\'s left edge')
  assert.ok(Math.abs(placement.pos['c0r0'].x * held.s + held.tx - size.w / 2) > CARD_W / 3,
    'the first column then falls on a left-hand strip — exactly the landing this attempt avoids')
})

test('focus view: the camera centers the cell itself, while the ring\'s middle sits off to one side', () => {
  const reading = readingOf({
    nodes: {
      root: node(),
      one: node({ dependencies: ['root'] }),
      two: node({ dependencies: ['root'] }),
      three: node({ dependencies: ['root'] }),
      after: node({ dependencies: ['one'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const size = { w: 900, h: 980 }
  const view = focusView(size, placement, 'root')
  const at = placement.pos['root'].x * view.s + view.tx
  /* The ring is root and the three cards it feeds: its middle stands a whole column to the right. */
  const middle = ((placement.pos['root'].x - CARD_W / 2) + (placement.pos['one'].x + CARD_W / 2)) / 2 * view.s + view.tx

  assert.ok(middle - at > CARD_W * 0.5, 'the ring\'s middle is most of a cell to its right: centering there would keep this cell off the middle')
})

test('focus view: when the viewport cannot hold a whole cell, the camera narrows until this cell fits neatly', () => {
  const placement = grid(3, 1)
  const narrow = focusView({ w: 300, h: 260 }, placement, 'c2r0')
  const short = focusView({ w: 1200, h: 100 }, placement, 'c2r0')

  assert.equal(narrow.s, (300 - 48) / CARD_W, 'the narrow side narrows by exactly a whole cell plus its own margin')
  assert.equal(short.s, (100 - 48) / CARD_H, 'the short side likewise')
  assert.ok(narrow.s < FOCUS_SCALE && short.s < FOCUS_SCALE, 'both are smaller than the focus scale')
  assert.deepEqual(focusView({ w: 1200, h: 700 }, placement, null), fitView({ w: 1200, h: 700 }, placement), 'with no cell focused, it falls back to the fit view')
})

test('level of detail: each scale reads at its own step, and the two thresholds are those numbers', () => {
  assert.equal(lodOf(0.3), 'dot')
  assert.equal(lodOf(TITLE_AT), 'mid')
  assert.equal(lodOf(0.8), 'mid')
  assert.equal(lodOf(0.92), 'full')
})

/* ---- Milestones: the delivered lines, folded ----------------------------- */

/*
 * A record with two delivered lines and live work between them:
 *
 *   outside ─┬→ a1 ─→ a3        A = the first phase, its three cells delivered
 *            └→ a2 ─→ b1        B = the second phase, one cell delivered
 *                 ↑     ↑
 *                 └─────┘        (b1 waits on a2, so the two phases are related)
 *   live waits on b1, and shared is colored in by A and by a line still in play
 */
function phaseReading() {
  return readingOf({
    nodes: {
      outside: node(),
      a1: node({ completed_at: '2026-03-10T09:00:00.000Z', dependencies: ['outside'] }),
      a2: node({ completed_at: '2026-03-10T11:00:00.000Z', dependencies: ['outside'] }),
      a3: node({ completed_at: '2026-03-10T10:00:00.000Z', dependencies: ['a1'] }),
      b1: node({ completed_at: '2026-03-10T11:30:00.000Z', dependencies: ['a2'] }),
      live: node({ dependencies: ['b1'] }),
      shared: node({ completed_at: '2026-03-10T08:00:00.000Z' }),
    },
    cycles: [
      { id: 'first', title: 'phase one', nodes: ['a1', 'a2', 'a3', 'shared'] },
      { id: 'second', title: 'phase two', nodes: ['b1'] },
      /* Still in play: it holds one cell, and it shares a delivered one with the first phase. */
      { id: 'now', nodes: ['shared', 'live'] },
    ],
  })
}

test('milestones: a line is one only once it is archived, and only while it still stands for a cell', () => {
  const reading = phaseReading()
  const milestones = readMilestones(reading)

  assert.deepEqual(milestones.map((one) => one.cycleId), ['first', 'second'],
    'the two delivered lines are the milestones; the live one is not, and a line that only walked nodes owns no cell to fold')
  assert.equal(milestones[0].title, 'phase one', 'a milestone carries the line\'s own title')
  assert.deepEqual([...milestones[0].nodeIds].sort(), ['a1', 'a2', 'a3'],
    'the cell the live line also colors in stays out of the phase\'s card: the current work still needs it')
  assert.equal(milestones[0].count, 3)
  assert.deepEqual(milestones[1].nodeIds, ['b1'])

  /* A line the record wrote no coloring for stands for the cells its own path walked — the older
   * shape of a line, and a delivered one is not left off the past because of it. One that walked
   * nothing (and colored nothing) still owns nothing: there is no card to draw. */
  const walked = readingOf({
    nodes: { only: node({ completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [{ id: 'old', path: [{ node: 'only', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-10T09:00:00.000Z', result: 'completed' }] }],
  })
  assert.deepEqual(readMilestones(walked).map((one) => one.nodeIds), [['only']],
    'a line that colored nothing in but walked a delivered cell stands for that cell')
  const empty = readingOf({
    nodes: { other: node({ completed_at: '2026-03-10T09:00:00.000Z' }) },
    cycles: [{ id: 'old' }],
  })
  assert.deepEqual(readMilestones(empty), [], 'a line that colored and walked nothing has no cells to stand for')
})

test('milestones: the completion moment is the last of its cells, and a phase whose cells carry none says so', () => {
  const milestones = readMilestones(phaseReading())

  assert.equal(milestones[0].completedAt?.toISOString(), '2026-03-10T11:00:00.000Z',
    'the latest delivery among its cells, not the first and not the line\'s own update')
  assert.equal(milestones[1].completedAt?.toISOString(), '2026-03-10T11:30:00.000Z')

  /* The record wrote no delivery moment for either cell: the card has none, and no moment is made up. */
  const silent = readingOf({
    nodes: { x: node({ status: 'completed' }), y: node({ status: 'completed' }) },
    cycles: [{ id: 'p', title: 'silent', nodes: ['x', 'y'] }],
  })
  assert.deepEqual(readMilestones(silent).map((one) => one.completedAt), [null])
})

test('milestones: the edges crossing the line\'s boundary are gathered per outside cell, its own edges dropped', () => {
  const [first, second] = readMilestones(phaseReading())

  assert.deepEqual(first.up, ['outside'], 'two cells of the phase wait on the same neighbour: one relation, stated once')
  assert.deepEqual(first.down, ['b1'], 'a cell of the next phase waits on this one')
  assert.deepEqual(second.up, ['a2'], 'and the next phase waits on it')
  assert.deepEqual(second.down, ['live'], 'while this phase is what the live work waits on')
  assert.ok(!first.up.includes('a1'), 'an edge inside the phase is folded into the card, never drawn out of it')
})

test('the switch off: a delivered phase and the cells only it holds leave the drawing, wires and all', () => {
  const reading = phaseReading()
  const fold = foldMilestones({ nodes: reading.nodes, edges: reading.graph.edges, milestones: readMilestones(reading), show: false })

  assert.deepEqual(fold.cards, [], 'off is no card at all, not an empty one')
  assert.deepEqual(fold.nodes.map((one) => one.id).sort(), ['live', 'outside', 'shared'],
    'the work still in play stays — including the delivered cell a live line colors in')
  for (const edge of fold.edges) {
    for (const end of [edge.from, edge.to]) {
      assert.ok(fold.nodes.some((one) => one.id === end), `${end} is drawn, so no wire may hang on it`)
    }
  }
  assert.deepEqual(fold.edges.map((edge) => `${edge.from}→${edge.to}`), [], 'the only edge left was b1 → live, whose other end left with its phase')
})

test('the switch on: each phase is one card, and a dozen edges between two phases read as one wire', () => {
  const reading = phaseReading()
  const milestones = readMilestones(reading)
  const fold = foldMilestones({ nodes: reading.nodes, edges: reading.graph.edges, milestones, show: true })
  const first = `${MILESTONE_PREFIX}first`
  const second = `${MILESTONE_PREFIX}second`

  assert.deepEqual(fold.cards.map((one) => one.id), [first, second])
  assert.deepEqual(fold.cards[0].nodeIds, ['a1', 'a2', 'a3'], 'a card carries the cells a reader opens it to see')
  assert.equal(fold.cards[0].count, 3)
  assert.deepEqual(fold.nodes.map((one) => one.id).sort(), ['live', 'outside', 'shared'],
    'the folded cells have no card of their own, and the shared one never folds')
  assert.deepEqual(fold.edges.map((edge) => `${edge.from}→${edge.to}`), [
    `outside→${first}`,
    `${first}→${second}`,
    `${second}→live`,
  ], 'depends_on direction: a wire runs from the prerequisite to what waits on it; the phase-to-phase relation is one wire whatever its cell count')
})

test('placement: a milestone is a member of the drawing, one column right of what it waits on', () => {
  const reading = phaseReading()
  const fold = foldMilestones({ nodes: reading.nodes, edges: reading.graph.edges, milestones: readMilestones(reading), show: true })
  const placement = place({ nodes: fold.nodes, edges: fold.edges, milestones: fold.cards })
  const first = `${MILESTONE_PREFIX}first`

  assert.equal(placement.cards.length, 2)
  assert.deepEqual(placement.pos[first], { x: PAD + CARD_W + COL_GAP + CARD_W / 2, y: placement.pos[first].y },
    'the phase stands in the second column: the outside cell it waits on takes the first')
  assert.deepEqual(placement.up[first], ['outside'], 'the card keeps the wire it came with')
  assert.deepEqual(placement.down[first], [`${MILESTONE_PREFIX}second`], 'and the one that leaves it')

  /* A cap is a ceiling on the work a page draws, never on its landmarks. */
  const capped = place({ nodes: fold.nodes, edges: fold.edges, cap: 1, milestones: fold.cards })
  assert.equal(capped.cards.length, 2, 'both phases are still drawn under a cap of one cell')
  assert.ok(capped.pos[first] !== undefined)
})

test('a phase picked as the scope lights its own card', () => {
  const reading = phaseReading()
  const fold = foldMilestones({ nodes: reading.nodes, edges: reading.graph.edges, milestones: readMilestones(reading), show: true })
  const placement = place({ nodes: fold.nodes, edges: fold.edges, milestones: fold.cards })
  const first = `${MILESTONE_PREFIX}first`

  assert.ok(emphasisOf(placement, null, 'first').lit.has(first), 'the line the reader picked is the one in ink')
  assert.ok(!emphasisOf(placement, null, 'second').lit.has(first), 'another line\'s phase is not')
})

test('an opened history: under its card while the room holds the rows, above it when it does not, inside the field either way', () => {
  const page = { w: 1280, h: 720 }

  /* These cases pin where the box lands, not how the drawing happens to fill it: `top` is the
   * panel's own top edge on both sides, and that is what the sheet reads (it moves the panel on
   * neither axis vertically). A box that came back with the other edge as its anchor — the mistake
   * that put most of an eleven-row history above the field — fails these by a whole panel height. */

  /* A card with the page under it: the rows hang off its foot edge, all of them at their own height. */
  const below = historyBox(page, 100, 196, 200)
  assert.equal(below.above, false, 'a card this high has room for its rows below it, so the panel does not move')
  assert.equal(below.maxHeight, 200, 'the rows are given their own height, not the page\'s')
  assert.equal(below.top, 196 + HISTORY_GAP, 'the panel hangs off the card\'s foot edge')
  assert.ok(below.top >= 0 && below.top + below.maxHeight <= page.h, 'and the box stands inside the field')

  /* A card on the lowest shelf — where every delivered phase stands, the placement sorting the open
     islands first: the room under it is the page's margin, so the rows fold up over the card instead
     of running off the bottom, which is what a fixed 320px box did. */
  const phase = historyBox(page, 600, 696, 258)
  assert.equal(phase.above, true, 'the room below the lowest card cannot hold the rows')
  assert.equal(phase.maxHeight, 258, 'the rows above it are given their own height, not the page\'s')
  assert.ok(phase.top >= 0, 'the box\'s top edge is inside the field')
  assert.ok(phase.top + phase.maxHeight <= 600 - HISTORY_GAP, 'and its foot edge stops at the card\'s head edge')

  /* The same side with a list longer than the room above it: the box holds at the room the field
     has instead of reaching past its top edge. */
  const tall = historyBox(page, 600, 696, 4000)
  assert.equal(tall.above, true, 'still the side with the room')
  assert.ok(tall.top >= 0, 'the box\'s top edge is inside the field')
  assert.ok(tall.top + tall.maxHeight <= 600 - HISTORY_GAP, 'its foot edge is still the card\'s head edge')
  assert.ok(tall.maxHeight <= 4000, 'and it never claims more rows than the content has')

  /* A page too short for the rows on either side: the panel keeps a readable box, held inside the
     field, and its own rows scroll. */
  const tiny = historyBox({ w: 400, h: 120 }, 10, 110, 300)
  assert.equal(tiny.maxHeight, HISTORY_MIN_H, 'the least a history is worth opening at')
  assert.ok(tiny.top >= 0 && tiny.top + tiny.maxHeight <= 120, 'and that box is still held inside the field')
})

test('an opened history is held inside the field across it too', () => {
  const page = { w: 1280, h: 720 }
  /* The sheet's own width, stated here as the case's input: the clamp takes whatever the page
   * measured, never a number of its own. */
  const PANEL_W = 340

  assert.equal(historyLeft(page, 640, PANEL_W), 640, 'a card with room on both sides keeps the panel centred on it')

  /* A card near either edge: the panel is wider than the gap to that edge, so the centre is pulled
   * in by what the field can give. What is pinned is the panel's own edges, not its centring. */
  const atLeft = historyLeft(page, 40, PANEL_W)
  const atRight = historyLeft(page, 1240, PANEL_W)
  assert.equal(atLeft - PANEL_W / 2, HISTORY_EDGE, 'the panel near the left edge keeps the field\'s own margin')
  assert.equal(atRight + PANEL_W / 2, page.w - HISTORY_EDGE, 'and the one near the right edge keeps it on that side')
  assert.ok(atLeft > 40 && atRight < 1240, 'the panel gives up its centring rather than the rows')

  /* A field too narrow to hold the panel at all takes it centred: the least lopsided stand there is. */
  assert.equal(historyLeft({ w: 300, h: 400 }, 40, PANEL_W), 150, 'a field narrower than the panel centres it')

  /* The width handed in is the one measured, so a wider panel is clamped by its own width. */
  assert.equal(historyLeft(page, 40, 600) - 300, HISTORY_EDGE, 'a wider panel keeps the same margin')
})

test('an opened history\'s own top edge is the anchor the sheet reads too', () => {
  /* The box says where the panel's top edge goes, and the sheet is the other half of that one anchor:
   * a `translateY` on the panel — round 2's `translate(-50%, -100%)`, worn as a class by the side that
   * folded up — puts the whole box a panel-height above where it was measured, and the rows land
   * outside the field while every assertion above still holds. The two halves are checked together
   * here because a sheet that reads `top` as another edge is exactly how they drifted. */
  const sheet = readFileSync(new URL('../src/client/styles/map.css', import.meta.url), 'utf8')
  /* Every rule that draws the panel itself — its own box and any rule a side-class adds, since that is
   * where the round-2 transform lived. Its rows' rules are another object and are skipped. */
  const rules = [...sheet.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    .filter((rule) => /\.superworker-mhistory(?![\w-])/u.test(rule.selector))
  assert.ok(rules.length > 0, 'the panel\'s own rule is missing from map.css')
  for (const rule of rules) {
    assert.equal(/translateY|-100%/u.test(rule.body), false,
      `the sheet moves the panel vertically (${rule.selector}): \`top\` is the panel's top edge on both sides`)
  }
})

/* ---- The spotlight: a line pointed at, not picked ------------------------ */

test('spotlight: the pointed line\'s cells light — owned or merely held — nothing is ahead, and a wire only when both its ends belong', () => {
  const reading = readingOf({
    nodes: {
      owned: node(),
      wired: node({ dependencies: ['owned'] }),
      held: node(),
      other: node(),
      gate: node({ mode: 'manual', status: 'todo', dependencies: ['held'] }),
    },
    cycles: [
      { id: 'w', nodes: ['owned', 'wired'], holding: ['held'] },
      { id: 'v', nodes: ['other'] },
    ],
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  const spot = emphasisOf(placement, null, null, 'w')

  assert.deepEqual([...spot.lit].sort(), ['held', 'owned', 'wired'],
    'owned and held alike: the same ownersOf answer the card\'s own tag prints')
  assert.equal(spot.ahead.size, 0, 'a pointing hand asks where the line stands, not what the next work is')
  const bothLit = reading.graph.edges.filter((edge) => spot.lit.has(edge.from) && spot.lit.has(edge.to))
  assert.deepEqual(bothLit.map((edge) => `${edge.from}→${edge.to}`), ['owned→wired'],
    'a wire takes ink only when both of its ends belong to the line')
  assert.ok(!spot.lit.has('gate') && !spot.lit.has('other'),
    'a gate on another road and another line\'s cell keep out of the ink')

  assert.deepEqual(emphasisOf(placement, null, null, 'ghost'), emphasisOf(placement, null, null),
    'a line the page holds nothing of says nothing: the page keeps its own reading')
})

test('spotlight: a delivered line pointed at lights its milestone card and the cells it still shares', () => {
  const reading = phaseReading()
  const fold = foldMilestones({ nodes: reading.nodes, edges: reading.graph.edges, milestones: readMilestones(reading), show: true })
  const placement = place({ nodes: fold.nodes, edges: fold.edges, milestones: fold.cards })
  const spot = emphasisOf(placement, null, null, 'first')

  assert.ok(spot.lit.has(`${MILESTONE_PREFIX}first`), 'the line\'s own card takes ink')
  assert.ok(spot.lit.has('shared'), 'a cell two lines colored in lights for the line being pointed at')
  assert.ok(!spot.lit.has(`${MILESTONE_PREFIX}second`), 'another line\'s card stays dark')
})

test('the adrift frame: the dash is the whole change — no colour, no width, nothing but the line\'s shape', () => {
  const sheet = readFileSync(new URL('../src/client/styles/map.css', import.meta.url), 'utf8')
  const rules = [...sheet.replace(/\/\*[\s\S]*?\*\//gu, '').matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    .filter((rule) => /\.superworker-mnode\.is-unassigned/u.test(rule.selector))
  assert.equal(rules.length, 1, 'one rule says what adrift means on a frame')
  for (const rule of rules) {
    assert.match(rule.body, /border-style:\s*dashed/u, 'the line goes dashed')
    assert.doesNotMatch(rule.body, /color|width/u, 'the colour and the width stay the state\'s own')
  }
})
