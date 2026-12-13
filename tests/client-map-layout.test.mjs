/* The map's placement and its camera (src/client/map-layout.ts): behaviour only — which card comes
 * first, which island a card lands in and on which row, where the camera stands, which cards stay in
 * ink, and which cells the lens puts on the page. No snapshots, no pixel values beyond the geometry
 * the engine states itself.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readProject } from '../src/model/index.ts'
import { node, record } from './helpers/record-fixtures.mjs'
import {
  CARD_H,
  CARD_W,
  COL_GAP,
  FOCUS_SCALE,
  ISLAND_GAP,
  PAD,
  RECENT_BUDGET,
  ROW_GAP,
  TITLE_AT,
  behindOf,
  clampView,
  emphasisOf,
  fitView,
  focusView,
  lensNodesOf,
  lensRowsOf,
  lodOf,
  panBounds,
  panView,
  place,
  rankedOf,
  rubberView,
  wirePath,
  wirePathThrough,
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
    routes: {},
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

/* Which moment a card speaks of is the model's `stampAt` (pinned in `model-reading`); this page
 * only orders by it. */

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

test('wires: a wire with no reserved slots is the plain wire', () => {
  assert.equal(wirePathThrough({ x: 100, y: 40 }, { x: 600, y: 90 }, []), wirePath({ x: 100, y: 40 }, { x: 600, y: 90 }))
})

test('wires: a wire that spans columns owns a slot per crossed column, and no card of the crossed column shares its row', () => {
  const reading = readingOf({
    nodes: {
      root: node(),
      mid: node({ dependencies: ['root'] }),
      helper: node({ dependencies: ['root'] }),
      far: node({ dependencies: ['root', 'helper'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  const slots = placement.routes['root>far']
  assert.equal(slots?.length, 1, 'one column stands between root and far, so the wire owns one slot')
  assert.equal(slots[0].x, placement.pos['far'].x - (CARD_W + COL_GAP), 'the slot sits in the column the wire crosses')
  for (const id of ['mid', 'helper']) {
    assert.ok(Math.abs(slots[0].y - placement.pos[id].y) >= CARD_H - 1e-9,
      `the slot's row is the wire's own: no card of the crossed column shares it (${id})`)
  }
})

test('wires: one slot per crossed column, in the wire\'s own order, when it spans several', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const reading = readingOf({
    nodes: Object.fromEntries(ids.map((id, index) => [
      id,
      node(index === 0 ? {} : index < 4 ? { dependencies: [ids[index - 1]] } : { dependencies: ['a', 'd'] }),
    ])),
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  const slots = placement.routes['a>e']
  assert.equal(slots?.length, 3, 'a→e crosses three columns, so it owns three slots')
  for (let i = 1; i < slots.length; i += 1) {
    assert.equal(slots[i].x - slots[i - 1].x, CARD_W + COL_GAP, 'slots stand one column apart, in the wire\'s own order')
  }
})

test('wires: the drawn route crosses no card, on a drawing whose plain wire would cut one', () => {
  /* The incident's own shape: a wire from the first column to the third, with two cards parked in
   * the column it crosses. The slots give the wire its own row there, so no sample of the drawn
   * path lands inside any card. */
  const reading = readingOf({
    nodes: {
      root: node(),
      mid: node({ dependencies: ['root'] }),
      helper: node({ dependencies: ['root'] }),
      far: node({ dependencies: ['root', 'helper'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  const walk = (x1, y1, x2, y2) => {
    const found = []
    const bend = Math.max(36, (x2 - x1) * 0.5)
    for (let i = 0; i <= 240; i += 1) {
      const t = i / 240, u = 1 - t
      found.push([
        u * u * u * x1 + 3 * u * u * t * (x1 + bend) + 3 * u * t * t * (x2 - bend) + t * t * t * x2,
        u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2,
      ])
    }
    return found
  }
  const drawn = reading.graph.edges.map((edge) => {
    const slots = placement.routes[`${edge.from}>${edge.to}`] ?? []
    const from = placement.pos[edge.from]
    const to = placement.pos[edge.to]
    const samples = []
    let x = from.x + CARD_W / 2
    let y = from.y
    for (const slot of slots) {
      samples.push(...walk(x, y, slot.x - CARD_W / 2, slot.y))
      for (let i = 1; i <= 16; i += 1) samples.push([slot.x - CARD_W / 2 + (CARD_W * i) / 16, slot.y])
      x = slot.x + CARD_W / 2
      y = slot.y
    }
    samples.push(...walk(x, y, to.x - CARD_W / 2, to.y))
    return { from: edge.from, to: edge.to, samples }
  })

  for (const item of reading.nodes) {
    const at = placement.pos[item.id]
    const rx1 = at.x - CARD_W / 2 - 3, rx2 = at.x + CARD_W / 2 + 3
    const ry1 = at.y - CARD_H / 2 - 3, ry2 = at.y + CARD_H / 2 + 3
    for (const wire of drawn) {
      if (wire.from === item.id || wire.to === item.id) continue
      assert.ok(!wire.samples.some(([x, y]) => x >= rx1 && x <= rx2 && y >= ry1 && y <= ry2),
        `no sample of the ${wire.from}→${wire.to} wire lands inside ${item.id}`)
    }
  }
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

test('focus view: a drawing that fits stands whole inside the frame\'s margins, so the line\'s first card is never cut', () => {
  /* The topology ask lands on a two-column line — the very drawing a spark's or an achievement's
   * press is answered with, the focused card the far one. A drawing that fits is stood whole, with
   * the frame's margin at either edge; only a drawing too large to fit is cut, and there the
   * focused card leads. */
  const line = grid(2, 1)
  const edgeOf = (placement, view) => (placement.pos[placement.columns[0][0]].x - CARD_W / 2) * view.s + view.tx

  const roomy = focusView({ w: 1280, h: 720 }, line, 'c1r0')
  assert.equal(roomy.s, FOCUS_SCALE, 'the line fits at the focus scale, so nothing is zoomed')
  assert.ok(edgeOf(line, roomy) >= 48, `the first column's card stands inside the frame's margin, not half outside it (${String(edgeOf(line, roomy))})`)
  assert.ok(roomy.tx + line.width * roomy.s <= 1280 - 48, 'and the drawing\'s right edge keeps the same margin')

  /* A narrow viewport cannot hold the drawing at the focus scale: the camera steps back to the whole
   * drawing, but never below the scale its cards\' titles are still legible at. */
  const narrow = focusView({ w: 720, h: 560 }, line, 'c1r0')
  assert.ok(narrow.s < FOCUS_SCALE && narrow.s >= TITLE_AT, `the narrow frame steps back to a legible whole-drawing scale (${String(narrow.s)})`)
  assert.ok(edgeOf(line, narrow) >= 48, `and the first column is still whole inside the frame (${String(edgeOf(line, narrow))})`)

  /* A drawing too large to fit keeps the focus zoom: the reader asked for one card, and the rest is
   * cut at the frame's faded edge — a page of dots would be no read. */
  const wide = grid(12, 1)
  const zoomed = focusView({ w: 1280, h: 720 }, wide, 'c6r0')
  assert.equal(zoomed.s, FOCUS_SCALE, 'a drawing that cannot fit keeps the focus scale')
  assert.ok(Math.abs(wide.pos.c6r0.x * zoomed.s + zoomed.tx - 640) < 1e-6, 'and the focused card stands in the frame\'s middle')
})

test('focus view: a viewport a hair wider than the drawing still stands the drawing whole, never the focused card alone', () => {
  /* The whole-drawing scale is a division, and the budget it was measured against is that same scale
   * multiplied back out — which rounds, so the whole-drawing answer can be skipped by one unit in
   * the last place at some widths and a column cut. The band is pinned rather than one happy width,
   * and its two edges (the first width that fits, the last one before the scale stops rounding up)
   * are in it. */
  const line = grid(2, 1)
  const edgeOf = (view, column, side) => (line.pos[line.columns[column][0]].x + (side * CARD_W) / 2) * view.s + view.tx
  for (const w of [1081, 1082, 1087, 1093, 1098, 1099, 1104, 1110, 1115, 1116]) {
    const view = focusView({ w, h: 720 }, line, 'c1r0')
    assert.ok(view.s >= TITLE_AT, `${w}: the drawing stands at a scale its cards' titles are still legible at`)
    assert.ok(edgeOf(view, 0, -1) >= 48, `${w}: the left column's card stands inside the frame's margin (${String(edgeOf(view, 0, -1))})`)
    assert.ok(edgeOf(view, 1, 1) <= w - 48 + 1e-9, `${w}: and the drawing's right edge keeps the same margin (${String(edgeOf(view, 1, 1))})`)
  }

  /* The height-bound half of the same rounding: the same product over the vertical budget, where the
   * first row is the one a skipped whole-drawing answer crops. */
  const column = grid(1, 2)
  const topOf = (view) => (column.pos[column.columns[0][0]].y - CARD_H / 2) * view.s + view.ty
  for (const h of [330, 337]) {
    const view = focusView({ w: 1100, h }, column, 'c0r1')
    assert.ok(topOf(view) >= 48, `${h}: the first row stands inside the frame's margin (${String(topOf(view))})`)
  }
})

test('level of detail: a card at the title scale reads its words, so the tier maps by the named constant', () => {
  assert.equal(lodOf(TITLE_AT), 'mid')
})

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
