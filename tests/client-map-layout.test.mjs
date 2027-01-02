/* The map's placement and its camera (src/client/views/map-layout.ts): behaviour only — which card comes
 * first, which island a card lands in and on which row, where the camera stands, and which cards
 * stay in ink. No snapshots, no pixel values beyond the geometry the engine states itself. The
 * readings that decide what stands on the page at all — the lens and the day behind it — are the
 * model half's own (`model-map-lens.test.mjs`).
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
  FULL_AT,
  FOCUS_SCALE,
  ISLAND_GAP,
  PAD,
  ROW_GAP,
  TITLE_AT,
  clampView,
  emphasisOf,
  fitView,
  followView,
  focusView,
  INSPECTOR_GAP,
  inspectorRoomOf,
  lodOf,
  panBounds,
  panView,
  place,
  rankedOf,
  revealIn,
  revealView,
  rubberView,
  REVEAL_MARGIN,
  SCALE_MAX,
  SCALE_MIN,
  wireStateOf,
  wirePath,
  wirePathThrough,
  ZOOM_STEP_PCT,
  canZoom,
  zoomAt,
  zoomAnchorOf,
  zoomPercentOf,
  zoomStepNext,
} from '../src/client/views/map-layout.ts'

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

  assert.equal(placement.columns[1].length, 3, 'all three dependents share the second column')
  assert.equal(placement.pos['root'].y, placement.pos[placement.columns[1][1]].y, 'one cell in the column, standing in the middle of the three-cell column')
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

/* ---- The zoom control's hands: the camera's scale, stepped in the percents it prints ---- */

test('zoom hands: one press moves the percent reading one step of its own, and never past the bounds', () => {
  const landed = (s, direction) => Math.max(SCALE_MIN, Math.min(SCALE_MAX, zoomStepNext(s, direction)))

  assert.equal(zoomPercentOf(0.987), 99, 'the reading is whole percents, not the raw scale')
  assert.equal(zoomPercentOf(landed(1, 1)) - zoomPercentOf(1), ZOOM_STEP_PCT, 'a press up reads ten points higher')
  assert.equal(zoomPercentOf(landed(1.234, -1)) - zoomPercentOf(1.234), -ZOOM_STEP_PCT, 'a press down reads ten points lower')
  assert.equal(zoomPercentOf(landed(SCALE_MIN, -1)), zoomPercentOf(SCALE_MIN), 'below the floor the step lands on the floor')
  assert.equal(zoomPercentOf(landed(SCALE_MAX, 1)), zoomPercentOf(SCALE_MAX), 'past the ceiling the step lands on the ceiling')
})

test('zoom hands: a hand resting on its own bound stands down, and a drifted scale near it too', () => {
  assert.equal(canZoom(1, 1), true, 'mid-range, both hands answer')
  assert.equal(canZoom(1, -1), true)
  assert.equal(canZoom(SCALE_MIN, -1), false, 'the floor holds its own hand down')
  assert.equal(canZoom(SCALE_MIN, 1), true, 'the floor leaves the other hand up')
  assert.equal(canZoom(SCALE_MAX, 1), false, 'the ceiling holds its own hand down')
  assert.equal(canZoom(SCALE_MAX, -1), true)
  assert.equal(canZoom(SCALE_MIN + 1e-10, -1), false, 'a wheel-drifted floor still holds its hand down: the step would clamp straight back')
  assert.equal(canZoom(SCALE_MAX - 1e-10, 1), false, 'and the same at the ceiling')
})

test('zoom hands: with a card selected and on screen, a step anchors on the card\'s own point', () => {
  const placement = grid(6, 6)
  const size = { w: 900, h: 640 }
  const focus = 'c3r3'
  /* A camera panned so the selected card sits clearly off the viewport's centre. */
  const view = { s: 0.5, tx: 700 - placement.pos[focus].x * 0.5, ty: 150 - placement.pos[focus].y * 0.5 }
  const projectionOf = (one) => ({
    x: placement.pos[focus].x * one.s + one.tx,
    y: placement.pos[focus].y * one.s + one.ty,
  })

  const anchor = zoomAnchorOf(view, size, placement, focus)
  assert.deepEqual(anchor, projectionOf(view), 'the hand stands on the selected card\'s projected point')

  /* The invariant the anchor exists for: the card holds its place while the reading steps. */
  const stepped = zoomAt(view, anchor, zoomStepNext(view.s, 1))
  const held = projectionOf(stepped)
  assert.ok(Math.abs(held.x - anchor.x) < 1e-6 && Math.abs(held.y - anchor.y) < 1e-6, 'the selected card keeps its place under the step')

  /* The centre anchor the old code stood on would have slid the same card: this case tells the two apart. */
  const centre = zoomAt(view, { x: size.w / 2, y: size.h / 2 }, zoomStepNext(view.s, 1))
  const slid = projectionOf(centre)
  assert.ok(Math.abs(slid.x - anchor.x) > 1 || Math.abs(slid.y - anchor.y) > 1, 'a step anchored at the centre moves the card the card anchor holds')
})

test('zoom hands: no card in hand — or its projection off screen — anchors on the viewport\'s centre', () => {
  const placement = grid(6, 6)
  const size = { w: 900, h: 640 }
  const centre = { x: size.w / 2, y: size.h / 2 }
  const view = { s: 0.5, tx: -2000, ty: -1500 }

  assert.deepEqual(zoomAnchorOf(view, size, placement, null), centre, 'no card in hand, the camera\'s own centre')
  assert.deepEqual(zoomAnchorOf(view, size, placement, 'nowhere'), centre, 'a card that is not placed, the centre too')
  /* The selected card panned off the right edge: its projection has left the screen, so the centre answers. */
  const gone = { s: 1, tx: size.w + 10 - placement.pos.c5r0.x, ty: size.h / 2 - placement.pos.c5r0.y }
  assert.ok(gone.tx + placement.pos.c5r0.x > size.w, 'the case is the one it names: the projection is past the right edge')
  assert.deepEqual(zoomAnchorOf(gone, size, placement, 'c5r0'), centre, 'a selected card off screen hands the anchor back to the centre')
})

/** One card's whole box on screen under a camera, read off the engine's own placement. */
const boxOnScreen = (view, placement, id) => {
  const at = placement.pos[id]
  return {
    left: at.x * view.s + view.tx - (CARD_W / 2) * view.s,
    right: at.x * view.s + view.tx + (CARD_W / 2) * view.s,
    top: at.y * view.s + view.ty - (CARD_H / 2) * view.s,
    bottom: at.y * view.s + view.ty + (CARD_H / 2) * view.s,
  }
}

const insideView = (box, size, margin = 0) =>
  box.left >= margin - 1e-6 && box.right <= size.w - margin + 1e-6
  && box.top >= margin - 1e-6 && box.bottom <= size.h - margin + 1e-6

test('zoom reset: a selected card the step would hang off an edge is brought whole, while one already whole keeps its place', () => {
  const placement = grid(6, 1)
  const size = { w: 800, h: 600 }
  const selected = 'c0r0'
  const fitted = fitView(size, placement)
  const reset = zoomAt(fitted, zoomAnchorOf(fitted, size, placement, selected), 1)

  assert.equal(reset.s, 1, 'the percent hand stepped back to 100%')
  assert.equal(insideView(boxOnScreen(reset, placement, selected), size), false,
    'the starting camera is the old failure: the selected card\'s projection is on screen but its box hangs off an edge')

  const kept = revealView(reset, size, placement, selected)
  assert.equal(kept.s, 1, 'the reset never changes the scale it just set')
  assert.equal(insideView(boxOnScreen(kept, placement, selected), size, REVEAL_MARGIN), true,
    'the selected card stands whole with the reveal margin around it')
  assert.equal(revealView(kept, size, placement, selected), kept, 'a card already whole moves no camera at all')
  assert.equal(revealView(kept, size, placement, null), kept, 'no card selected, no camera move')
})

test('keyboard travel: the focused card and the selected card both stand whole, stepping back only when they cannot both fit', () => {
  const placement = grid(8, 1)
  const size = { w: 1160, h: 849 }
  const selected = 'c0r0'
  const far = 'c7r0'
  const atFocus = focusView(size, placement, selected)
  const next = followView(atFocus, size, placement, far, selected)

  assert.ok(boxOnScreen(atFocus, placement, far).left > size.w, 'the far card starts outside the viewport')
  assert.ok(next.s < atFocus.s, 'two cards that cannot both fit at the focus scale step the camera back')
  assert.equal(insideView(boxOnScreen(next, placement, far), size, REVEAL_MARGIN), true, 'the keyboard\'s card stands whole')
  assert.equal(insideView(boxOnScreen(next, placement, selected), size, REVEAL_MARGIN), true, 'the selected card stays whole too')

  const roomy = grid(2, 1)
  const roomySize = { w: 1000, h: 600 }
  const overview = focusView(roomySize, roomy, 'c0r0')
  assert.equal(insideView(boxOnScreen(overview, roomy, 'c0r0'), roomySize, REVEAL_MARGIN), true, 'the fixture has both cards in view')
  assert.equal(followView(overview, roomySize, roomy, 'c1r0', 'c0r0'), overview, 'both already whole: the camera does not move')
  assert.equal(followView(atFocus, size, placement, null, selected), atFocus, 'no card focused: no camera move')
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
  /* A frame that would hold the whole drawing stands it whole (the branch above), so this case
   * reads a frame the drawing cannot fit whole — the situation where the focus has to lead. */
  const size = { w: 430, h: 980 }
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

test('level of detail: far below the title scale, mid at it, near at the full-card scale', () => {
  assert.equal(lodOf(TITLE_AT - 0.01), 'far')
  assert.equal(lodOf(TITLE_AT), 'mid')
  assert.equal(lodOf(FULL_AT - 0.01), 'mid')
  assert.equal(lodOf(FULL_AT), 'near')
})

test('the card\'s box and the semantic zoom\'s thresholds are the redesign\'s own parameters', () => {
  assert.equal(CARD_W, 360, 'the card is 360 wide')
  assert.equal(CARD_H, 104, 'and 104 high')
  assert.equal(TITLE_AT, 0.32, 'titles appear past a third of the way in')
  assert.equal(FULL_AT, 0.7, 'and the whole card at seven tenths')
  assert.equal(FOCUS_SCALE, 1, 'the focus stands at the card\'s own size')
})

/* ---- Wire states: what a wire says about the work it feeds ---------------- */

test('wire states: a running target is live, an unstarted one is pending, never both', () => {
  const reading = readingOf({
    nodes: {
      held: node(),
      owed: node({ dependencies: ['held'] }),
      gated: node({ mode: 'manual', status: 'todo' }),
      delivered: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [{ id: 'w', holding: [{ id: 'held', since: '2026-03-10T08:00:00.000Z' }] }],
  })
  const byId = new Map(reading.nodes.map((item) => [item.id, item]))

  assert.equal(byId.get('held')?.running, true, 'the fixture holds one cell in hand')
  assert.equal(wireStateOf(byId.get('held'), false), 'live', 'a cell in hand is a live target, its state notwithstanding')
  assert.equal(wireStateOf(byId.get('owed'), false), 'pending', 'a cell nothing has taken up yet is a pending target')
  assert.equal(wireStateOf(byId.get('gated'), false), null, 'a person\'s gate is neither: its wire keeps the plain relation')
  assert.equal(wireStateOf(byId.get('delivered'), false), null, 'a delivered cell is neither')
  assert.equal(wireStateOf(byId.get('owed'), true), null, 'a relay fault on the target takes the promise off its wire')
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

test('inspector room: a side-docked panel leaves the width beside it, a foot-docked one the height above it', () => {
  const size = { w: 1160, h: 849 }
  /* A panel standing at the right edge, a little in from the top: the room is the field to its left. */
  assert.deepEqual(inspectorRoomOf(size, { left: 748, top: 48, width: 400, height: 780 }), { w: 748 - INSPECTOR_GAP, h: 849 },
    'a side-docked panel narrows the camera to the field beside it')
  /* A panel docked across the foot: the room is the field above it. */
  assert.deepEqual(inspectorRoomOf(size, { left: 12, top: 450, width: 1136, height: 387 }), { w: 1160, h: 450 - INSPECTOR_GAP },
    'a foot-docked panel shortens the camera to the field above it')
  assert.equal(inspectorRoomOf(size, null), null, 'no panel, no reduced room: the camera keeps the whole field')
  assert.equal(inspectorRoomOf({ w: 0, h: 0 }, { left: 100, top: 50, width: 80, height: 80 }), null,
    'an unmeasured field asks for no room')
  assert.equal(inspectorRoomOf(size, { left: 6, top: 10, width: 400, height: 400 }), null,
    'a panel that leaves less than the gap asks for no room rather than a negative one')
})

test('revealIn: the selected card enters the room by the least pan, keeping the scale, and an inside card moves nothing', () => {
  const placement = grid(8, 1)
  const size = { w: 1160, h: 849 }
  const focus = 'c3r0'
  const centred = focusView(size, placement, focus)
  const area = { w: 1160 - 406 - INSPECTOR_GAP, h: 849 }
  const card = boxOnScreen(centred, placement, focus)
  assert.ok(card.right > area.w, 'the case starts with the card under the panel seat: its right edge lies past the room')

  const moved = revealIn(centred, area, placement, focus)
  assert.equal(moved.s, centred.s, 'the reveal pans only: the scale stays exactly where it was')
  assert.equal(moved.ty, centred.ty, 'the card already stood whole vertically: no vertical move')
  assert.ok(moved.tx < centred.tx, 'the card moved left, out from under the panel')
  assert.equal(insideView(boxOnScreen(moved, placement, focus), area, REVEAL_MARGIN), true,
    'the card now stands whole inside the room with the reveal margin around it')

  const again = revealIn(moved, area, placement, focus)
  assert.equal(again, moved, 'a card already whole in the room moves no camera at all')
  assert.equal(revealIn(moved, area, placement, null), moved, 'no card in hand, no camera move')
  assert.equal(revealIn(moved, area, placement, 'nowhere'), moved, 'an unplaced card, no camera move')

  /* The same rule on a foot-docked panel: the room is shorter, so the card moves up. */
  const short = { w: 1160, h: 420 }
  const low = focusView(size, placement, focus)
  const raised = revealIn(low, short, placement, focus)
  assert.equal(raised.s, low.s, 'a foot-docked reveal keeps the scale too')
  assert.ok(raised.ty <= low.ty, 'the card rose toward the room above the panel')
  assert.equal(insideView(boxOnScreen(raised, placement, focus), short, REVEAL_MARGIN), true,
    'the card stands whole inside the room above the panel')
})

/* ---- Complex irregular DAG invariants: avoidance, stability, shuffle, cycles ---- */

/** Sample one rendered wire path (Bezier curves + flat slot stretches) into `[x, y]` points. */
function sampleRoutedWire(from, to, slots) {
  const pts = []
  const seg = (x1, y1, x2, y2, steps = 48) => {
    const bend = Math.max(36, (x2 - x1) * 0.5)
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps
      const u = 1 - t
      pts.push([
        u * u * u * x1 + 3 * u * u * t * (x1 + bend) + 3 * u * t * t * (x2 - bend) + t * t * t * x2,
        u * u * u * y1 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y2,
      ])
    }
  }
  if (slots.length === 0 && Math.abs(from.x - to.x) < 1e-6) {
    const x1 = from.x + CARD_W / 2
    if (Math.abs(from.y - to.y) < 1e-6) {
      const out = x1 + Math.min(48, COL_GAP * 0.44)
      const r = 22
      for (let i = 0; i <= 48; i += 1) {
        const t = i / 48
        const u = 1 - t
        pts.push([
          u * u * u * x1 + 3 * u * u * t * out + 3 * u * t * t * out + t * t * t * x1,
          u * u * u * (from.y - r) + 3 * u * u * t * (from.y - r) + 3 * u * t * t * (from.y + r) + t * t * t * (from.y + r),
        ])
      }
      return pts
    }
    const reach = Math.min(COL_GAP * 0.5, Math.max(32, Math.abs(to.y - from.y) * 0.22))
    for (let i = 0; i <= 48; i += 1) {
      const t = i / 48
      const u = 1 - t
      pts.push([
        u * u * u * x1 + 3 * u * u * t * (x1 + reach) + 3 * u * t * t * (x1 + reach) + t * t * t * x1,
        u * u * u * from.y + 3 * u * u * t * from.y + 3 * u * t * t * to.y + t * t * t * to.y,
      ])
    }
    return pts
  }
  let x = from.x + CARD_W / 2
  let y = from.y
  for (const slot of slots) {
    seg(x, y, slot.x - CARD_W / 2, slot.y)
    for (let i = 1; i <= 12; i += 1) pts.push([slot.x - CARD_W / 2 + (CARD_W * i) / 12, slot.y])
    x = slot.x + CARD_W / 2
    y = slot.y
  }
  seg(x, y, to.x - CARD_W / 2, to.y)
  return pts
}

function assertGeometrySound(placement, edges, label) {
  const ids = Object.keys(placement.pos)
  for (let i = 0; i < ids.length; i += 1) {
    const a = placement.pos[ids[i]]
    for (let j = i + 1; j < ids.length; j += 1) {
      const b = placement.pos[ids[j]]
      assert.ok(
        Math.abs(a.x - b.x) >= CARD_W - 1e-6 || Math.abs(a.y - b.y) >= CARD_H - 1e-6,
        `${label}: cards ${ids[i]} and ${ids[j]} must not overlap`,
      )
    }
  }
  const drawn = edges.filter((edge) => placement.pos[edge.from] !== undefined && placement.pos[edge.to] !== undefined)
  for (const edge of drawn) {
    const from = placement.pos[edge.from]
    const to = placement.pos[edge.to]
    assert.ok(to.x >= from.x - 1e-6, `${label}: wire ${edge.from}→${edge.to} must never travel backwards`)
    const slots = placement.routes[`${edge.from}>${edge.to}`] ?? []
    const pts = sampleRoutedWire(from, to, slots)
    for (const id of ids) {
      if (id === edge.from || id === edge.to) continue
      const at = placement.pos[id]
      const rx1 = at.x - CARD_W / 2 - 3
      const rx2 = at.x + CARD_W / 2 + 3
      const ry1 = at.y - CARD_H / 2 - 3
      const ry2 = at.y + CARD_H / 2 + 3
      assert.ok(
        !pts.some(([px, py]) => px >= rx1 && px <= rx2 && py >= ry1 && py <= ry2),
        `${label}: wire ${edge.from}→${edge.to} must not pierce non-endpoint card ${id}`,
      )
    }
  }
}

test('complex DAG: skip-layer wires, fan-in/fan-out, and parallel slots keep every card clear and every wire intact', () => {
  const reading = readingOf({
    nodes: {
      r0: node({ status: 'completed', completed_at: '2026-03-10T08:00:00.000Z' }),
      r1: node({ status: 'completed', completed_at: '2026-03-10T08:05:00.000Z' }),
      a0: node({ dependencies: ['r0'] }),
      a1: node({ dependencies: ['r0'] }),
      a2: node({ dependencies: ['r1'] }),
      b0: node({ dependencies: ['a0'] }),
      b1: node({ dependencies: ['a1'] }),
      b2: node({ dependencies: ['a2'] }),
      c0: node({ dependencies: ['b0'] }),
      c1: node({ dependencies: ['b1'] }),
      c2: node({ dependencies: ['b2'] }),
      s0: node({ dependencies: ['r0', 'c2'] }),
      s1: node({ dependencies: ['r1', 'c0'] }),
      s2: node({ dependencies: ['a1', 'c1'] }),
      s3: node({ dependencies: ['r0', 'r1', 'c0', 'c1', 'c2'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  assertGeometrySound(placement, reading.graph.edges, 'skip-layer')
  assert.equal(placement.routes['r0>s3']?.length, 3, 'long skip wire keeps one reserved slot per crossed column')
  assert.equal(placement.routes['r1>s1']?.length, 3, 'second long skip wire also keeps one slot per crossed column')
  for (const [key, slots] of Object.entries(placement.routes)) {
    for (const slot of slots) {
      for (const id of Object.keys(placement.pos)) {
        const at = placement.pos[id]
        if (Math.abs(at.x - slot.x) > 1e-6) continue
        assert.ok(Math.abs(at.y - slot.y) >= CARD_H - 1e-6, `${key}: slot keeps full card-height clearance from ${id}`)
      }
    }
  }
})

test('stability: status refreshes and shuffled input order leave an unchanged topology anchored', () => {
  const reading = readingOf({
    nodes: {
      r0: node({ status: 'completed', completed_at: '2026-03-10T08:00:00.000Z' }),
      r1: node({ status: 'completed', completed_at: '2026-03-10T08:05:00.000Z' }),
      a0: node({ dependencies: ['r0'] }),
      a1: node({ dependencies: ['r0'] }),
      a2: node({ dependencies: ['r1'] }),
      b0: node({ dependencies: ['a0', 'a2'] }),
      b1: node({ dependencies: ['a1'] }),
      s0: node({ dependencies: ['r0', 'b0', 'b1'] }),
      s1: node({ dependencies: ['r1', 'b0'] }),
      soloOpen: node(),
      soloDone: node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' }),
    },
    cycles: [
      { id: 'c1', nodes: ['r0', 'a0', 'a1', 'b0', 's0'] },
      { id: 'c2', nodes: ['r1', 'a2', 'b1', 's1'] },
    ],
  })
  const basePlacement = place({ nodes: reading.nodes, edges: reading.graph.edges })

  /* Status refresh: flip running/ready/timestamps without changing whether any island holds open work. */
  const refreshed = reading.nodes.map((item) => (
    item.id === 'a0' || item.id === 'b0'
      ? { ...item, running: true, ready: false, stampAt: new Date('2026-03-10T11:59:00.000Z') }
      : item.id === 'r0'
        ? { ...item, stampAt: new Date('2026-03-10T10:30:00.000Z') }
        : item
  ))
  const afterRefresh = place({ nodes: refreshed, edges: reading.graph.edges })
  assert.deepEqual(afterRefresh.pos, basePlacement.pos, 'status refresh moves no card')
  assert.deepEqual(afterRefresh.routes, basePlacement.routes, 'status refresh moves no wire slot')

  /* Deterministic input shuffling across multiple seeds. */
  const shuffle = (list, seed) => {
    const out = [...list]
    let state = seed
    for (let i = out.length - 1; i > 0; i -= 1) {
      state = (state * 16807) % 2147483647
      const j = state % (i + 1)
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
  for (const seed of [17, 42, 1337, 9973]) {
    const shuffled = place({
      nodes: shuffle(reading.nodes, seed),
      edges: shuffle(reading.graph.edges, seed + 1),
    })
    assert.deepEqual(shuffled.pos, basePlacement.pos, `seed ${String(seed)}: shuffled input places every card identically`)
    assert.deepEqual(shuffled.routes, basePlacement.routes, `seed ${String(seed)}: shuffled input routes every slot identically`)
  }
})

test('islands: many disconnected islands pack compactly while keeping open work above delivered work', () => {
  const nodes = {
    openA: node(),
    openB: node({ dependencies: ['openA'] }),
    openC: node({ dependencies: ['openB'] }),
    doneA: node({ status: 'completed', completed_at: '2026-03-10T08:00:00.000Z' }),
    doneB: node({ dependencies: ['doneA'], status: 'completed', completed_at: '2026-03-10T08:30:00.000Z' }),
  }
  for (let i = 0; i < 10; i += 1) {
    nodes[`sOpen${String(i)}`] = node()
    nodes[`sDone${String(i)}`] = node({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' })
  }
  const reading = readingOf({ nodes })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  assertGeometrySound(placement, reading.graph.edges, 'many-islands')

  const openMaxY = Math.max(...reading.nodes.filter((n) => n.state !== 'completed').map((n) => placement.pos[n.id].y))
  const doneMinY = Math.min(...reading.nodes.filter((n) => n.state === 'completed').map((n) => placement.pos[n.id].y))
  assert.ok(openMaxY < doneMinY, 'every open island stands strictly above every delivered island')

  const singleRowWidth = 10 * CARD_W + 9 * COL_GAP
  assert.ok(placement.width < singleRowWidth, 'many islands wrap onto compact shelves instead of forming one wide ribbon')
})

test('cycles: a three-node cycle and self-loop keep their edges outside every sibling card', () => {
  const reading = readingOf({
    nodes: {
      pre: node({ status: 'completed', completed_at: '2026-03-10T08:00:00.000Z' }),
      cycA: node({ dependencies: ['pre', 'cycC', 'cycA'] }),
      cycB: node({ dependencies: ['cycA'] }),
      cycC: node({ dependencies: ['cycB'] }),
      post: node({ dependencies: ['cycC'] }),
    },
  })
  const placement = place({ nodes: reading.nodes, edges: reading.graph.edges })
  assertGeometrySound(placement, reading.graph.edges, 'cycles')
  assert.equal(placement.pos['cycA'].x, placement.pos['cycB'].x, 'cycle members share one column')
  assert.equal(placement.pos['cycB'].x, placement.pos['cycC'].x, 'all three cycle members share one column')
  assert.match(wirePath(placement.pos['cycA'], placement.pos['cycA']), /^M[^ ]+ [^ ]+C/u, 'self-loop emits a valid SVG path')
})
