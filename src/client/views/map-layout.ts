/**
 * The map's drawing and its camera, as pure functions: no DOM, no React, no clock of its own.
 *
 * The reading comes in whole (nodes + edges) and one placement comes out — which columns there are,
 * where each card sits, who owes whom — and the camera is arithmetic over that placement, so both
 * halves are measured without a browser.
 *
 * A placement rather than a force simulation, so the same record gives the same picture on every
 * open: the record is split into its dependency islands, each island is laid out on its own, and
 * the islands are packed as blocks — two cards that owe one another cannot be separated by cards
 * that have nothing to do with them.
 *
 * Which cells stand on the page at all is the lens's question, answered in the model layer's lens
 * readings (`src/model/lens.ts`) before the placement, so the lens and the geometry stay
 * apart — the lens answers "what stands on the page", the placement answers "where".
 */
import type { LensBase, NodeReading } from '../../model/index.ts'
import { belongsTo, depthsOf, ownersOf, rankOf } from '../../model/index.ts'

/** One card's box, in canvas pixels. */
export const CARD_W = 360
export const CARD_H = 104

/** The card's corner radius: the box's own rounding, and the hold ring's inner edge. */
export const CARD_RADIUS = 14

/**
 * The hold ring's geometry outside the card's outer border box ({@link CARD_W} × {@link CARD_H},
 * corner {@link CARD_RADIUS}). Both halves start at top-center and meet at bottom-center, so SVG
 * `pathLength` advances strictly uniformly by arc length along every edge and corner.
 */
const HOLD_OUT = 3.5
const HOLD_PAD = 12
export const HOLD_RING = (() => {
  const r = CARD_RADIUS + HOLD_OUT
  const xL = -HOLD_OUT
  const xR = CARD_W + HOLD_OUT
  const yT = -HOLD_OUT
  const yB = CARD_H + HOLD_OUT
  const xC = CARD_W / 2
  const xTL = xL + r
  const xTR = xR - r
  const yTL = yT + r
  const yBL = yB - r
  return {
    viewBox: `${String(-HOLD_PAD)} ${String(-HOLD_PAD)} ${String(CARD_W + HOLD_PAD * 2)} ${String(CARD_H + HOLD_PAD * 2)}`,
    left: `${String(-(HOLD_PAD + 1))}px`,
    top: `${String(-(HOLD_PAD + 1))}px`,
    width: `${String(CARD_W + HOLD_PAD * 2)}px`,
    height: `${String(CARD_H + HOLD_PAD * 2)}px`,
    track: `M ${xC} ${yT} H ${xTR} A ${r} ${r} 0 0 1 ${xR} ${yTL} V ${yBL} A ${r} ${r} 0 0 1 ${xTR} ${yB} H ${xTL} A ${r} ${r} 0 0 1 ${xL} ${yBL} V ${yTL} A ${r} ${r} 0 0 1 ${xTL} ${yT} Z`,
    right: `M ${xC} ${yT} H ${xTR} A ${r} ${r} 0 0 1 ${xR} ${yTL} V ${yBL} A ${r} ${r} 0 0 1 ${xTR} ${yB} H ${xC}`,
    leftPath: `M ${xC} ${yT} H ${xTL} A ${r} ${r} 0 0 0 ${xL} ${yTL} V ${yBL} A ${r} ${r} 0 0 0 ${xTL} ${yB} H ${xC}`,
  }
})()

/** The space between two columns, and between two cards of one column. */
export const COL_GAP = 110
export const ROW_GAP = 52

/** The blank margin around the drawing: without it a card at the edge loses its frame against the page. */
export const PAD = 56

/** The ground kept between two islands of one shelf, and between two shelves. */
export const ISLAND_GAP = 160
export const BAND_GAP = 220

/**
 * How wide one shelf may get before the next island starts a new one: wide enough for the widest
 * islands this record draws plus one more. Past it the overview turns into a sideways ribbon that
 * says nothing about the work.
 */
export const SHELF_LIMIT = 6600

/**
 * How many cards one page draws at most: the triage order's first N, then the focus's own
 * neighbours. A ceiling on what this page draws, not on what it can read.
 */
export const CAP = 1000

/**
 * The two sizes at which a card's words can be read, as camera scales. Above the first, the title
 * is legible; above the second, the caption row is too. Below them the card keeps its box and its
 * frame, and the words leave — the same drawing, read from further away.
 */
export const TITLE_AT = 0.32
export const FULL_AT = 0.7

export const SCALE_MIN = 0.1
export const SCALE_MAX = 2.4

/** How close the camera stands to the focus: the card itself, at its own size. */
export const FOCUS_SCALE = 1

/** The margin kept around the focused card when the viewport is too small for it at {@link FOCUS_SCALE}. */
const FOCUS_MARGIN = 48

/**
 * How long a column may get before the ordering drops the adjacent-swap pass and keeps only the
 * barycentre order: past this size the barycentre alone decides and the swaps would only cost time.
 */
const TRANSPOSE_LIMIT = 40

/** Vertical half-extent reserved for a virtual long-wire slot, and space between parallel slots. */
const CHANNEL_HALF = 6
const CHANNEL_GAP = 20

/**
 * Island packing targets: small bands stay side-by-side on one shelf; wider bands wrap toward a
 * balanced canvas aspect rather than stretching into a sideways ribbon.
 */
const SINGLE_ROW_MAX = 2600
const INTRA_BAND_GAP = 140
const PACK_ASPECT = 1.6
const PACK_STEPS_MAX = 64

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly w: number
  readonly h: number
}

/** The camera: a scale and where the drawing's origin lands. */
export interface View {
  readonly s: number
  readonly tx: number
  readonly ty: number
}

/**
 * One wire of the drawing: who owes whom, as two ends rather than a graph edge — the lens filters
 * the cells before the placement, and a wire is drawn only when both of its ends are still on the
 * page.
 */
export interface Wire {
  readonly from: string
  readonly to: string
}

/** The two lenses, in the order the lens control stands them (the words themselves live with the lens readings). */
export const LENS_BASES: readonly LensBase[] = ['recent', 'all']

/** What one page holds once placed: the cards, where they sit, and who owes whom among them. */
export interface Placement {
  /** The cells drawn as their own cards, in the order the page ranks them. */
  readonly drawn: readonly NodeReading[]
  /** The drawing's columns, left to right, by the order they sit on the page. Ids, top to bottom. */
  readonly columns: readonly (readonly string[])[]
  /** Where each drawn card's centre sits. */
  readonly pos: Readonly<Record<string, Point>>
  /** The slots each long wire owns, keyed `from>to`: the wire is drawn through them in order. */
  readonly routes: Readonly<Record<string, readonly Point[]>>
  /** The drawing's own box, margin included. */
  readonly width: number
  readonly height: number
  /** Each card's prerequisites, restricted to the drawn set. */
  readonly up: Readonly<Record<string, readonly string[]>>
  /** Each card's dependents, restricted to the drawn set. */
  readonly down: Readonly<Record<string, readonly string[]>>
}

export interface PlaceInput {
  readonly nodes: readonly NodeReading[]
  readonly edges: readonly Wire[]
  /** How many cards to draw at most; {@link CAP} when absent. */
  readonly cap?: number | undefined
  /** The card in focus: it and its direct neighbours are always drawn, capped or not. */
  readonly focus?: string | null | undefined
}

/**
 * The triage order: rank first, the more recent moment next, and the record's own order last so
 * that two cards of one rank and one moment never swap places between opens. Rank and moment are
 * the model's judgment ({@link rankOf}, the reading's own `stampAt`); this page's own rule is the
 * consequence — open work outranks delivered work, because the map answers "what wants a hand now".
 */
export function rankedOf(nodes: readonly NodeReading[]): readonly NodeReading[] {
  const recordOrder = new Map(nodes.map((node, index) => [node.id, index]))
  return [...nodes].sort((left, right) => rankOf(left) - rankOf(right)
    || (right.stampAt?.getTime() ?? 0) - (left.stampAt?.getTime() ?? 0)
    || (recordOrder.get(left.id) ?? 0) - (recordOrder.get(right.id) ?? 0))
}

/** Who owes whom, both ways, over the given edges. */
function neighboursOf(edges: readonly Wire[]): {
  readonly up: Map<string, string[]>
  readonly down: Map<string, string[]>
} {
  const up = new Map<string, string[]>()
  const down = new Map<string, string[]>()
  const push = (into: Map<string, string[]>, key: string, value: string): void => {
    const held = into.get(key)
    if (held === undefined) into.set(key, [value])
    else if (!held.includes(value)) held.push(value)
  }
  for (const edge of edges) {
    push(up, edge.to, edge.from)
    push(down, edge.from, edge.to)
  }
  return { up, down }
}

/**
 * The islands of the drawing: one set per connected component of the dependency edges.
 *
 * A card that owes nothing and is owed nothing is an island of one — not a degenerate case: an item
 * nobody has linked yet is exactly the work waiting for someone to say where it belongs, and it
 * belongs on the page on its own.
 */
function islandsOf(ids: readonly string[], edges: readonly Wire[]): string[][] {
  const parent = new Map(ids.map((id) => [id, id]))
  const find = (id: string): string => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root) as string
    let walk = id
    while (parent.get(walk) !== root) {
      const next = parent.get(walk) as string
      parent.set(walk, root)
      walk = next
    }
    return root
  }
  for (const edge of edges) {
    if (!parent.has(edge.from) || !parent.has(edge.to)) continue
    const left = find(edge.from)
    const right = find(edge.to)
    if (left !== right) parent.set(left, right)
  }
  const groups = new Map<string, string[]>()
  for (const id of ids) {
    const root = find(id)
    const held = groups.get(root)
    if (held === undefined) groups.set(root, [id])
    else held.push(id)
  }
  return [...groups.values()]
}

/* Islands are laid out on their own, so "how deep inside this island" is asked of one island at a
 * time: the model's longest-path walk ({@link depthsOf}) with the island's members as the universe.
 * A prerequisite the island is not drawing is skipped — a column measures distance from this
 * island's left edge, not from the whole record's. */

/** The middle of a set of rows, or `null` when the card has no neighbour to follow. */
function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const half = sorted.length >> 1
  return sorted.length % 2 === 1 ? (sorted[half] as number) : ((sorted[half - 1] as number) + (sorted[half] as number)) / 2
}

/** One island laid out on its own: where its cards sit, and the box they fill. */
interface Island {
  readonly pos: Readonly<Record<string, Point>>
  /** This island's long wires' slots, keyed `from>to`, each slot at its own centre. */
  readonly routes: Readonly<Record<string, Point[]>>
  readonly width: number
  readonly height: number
  /** How many of its cards still owe someone something. */
  readonly open: number
  /** Smallest member id by code-unit order: keeps packing order independent of status and input order. */
  readonly minId: string
}

/** Deterministic code-unit comparison. */
function codeBefore(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

/**
 * The cluster seed's order over one layer: a claimed id before another by code-unit order — the
 * same order every open — and a card no line claimed after every claimed one.
 */
function clusterBefore(left: string | undefined, right: string | undefined): number {
  if (left === right) return 0
  if (left === undefined) return 1
  if (right === undefined) return -1
  return left < right ? -1 : 1
}

/** One entry in a column of an island: either a real card or a virtual slot owned by a long wire. */
interface LayerItem {
  readonly d: number
  readonly group: string | undefined
  readonly key: string
  readonly real: boolean
  readonly id?: string
  readonly edgeKey?: string
  readonly prev: LayerItem[]
  readonly next: LayerItem[]
  i: number
  scoreKey: number
  min: number
  y: number
  near: LayerItem[]
}

/**
 * Lay one island out in its own columns and rows, from its own top-left corner.
 *
 * Columns are depth, as everywhere on this page: a card stands one column right of its deepest
 * prerequisite (cycle members share one column). Rows are seeded purely by cycle and id so status
 * refreshes and shuffled input never rearrange an unchanged topology. Ordering compares deterministic
 * barycentre and median sweeps with Fenwick-tree crossing counts and local adjacent swaps. Vertical
 * coordinates are then solved by pool-adjacent-violators isotonic regression — optimal weighted
 * alignment with no fan-in/fan-out traversal bias — while reserving full card-height clearance
 * between cards and long-wire channels and packing parallel channels tightly.
 */
function layoutIsland(
  members: readonly string[],
  edges: readonly Wire[],
  up: ReadonlyMap<string, readonly string[]>,
  open: ReadonlySet<string>,
  cluster: ReadonlyMap<string, string>,
): Island {
  const inside = new Set(members)
  const depth = depthsOf(members, up)
  let maxDepth = 0
  for (const id of members) maxDepth = Math.max(maxDepth, depth.get(id) ?? 0)
  const layers: LayerItem[][] = Array.from({ length: maxDepth + 1 }, () => [])
  const addItem = (d: number, group: string | undefined, key: string, extra: { real: true; id: string } | { real: false; edgeKey: string }): LayerItem => {
    const item: LayerItem = {
      d,
      group,
      key,
      prev: [],
      next: [],
      i: 0,
      scoreKey: 0,
      min: 0,
      y: 0,
      near: [],
      ...extra,
    }
    ;(layers[d] as LayerItem[]).push(item)
    return item
  }

  const cards = new Map<string, LayerItem>()
  for (const id of members) {
    cards.set(id, addItem(depth.get(id) ?? 0, cluster.get(id), id, { real: true, id }))
  }

  /* Virtual slots give every wire spanning two or more columns its own flat lane across every
   * crossed column, so crossing reduction and straightening both see the wire's full chain of hops.
   * Same-column cycle edges (`span === 0`) are excluded from layer ordering and routed on the right
   * edge by {@link wirePath}. */
  const link = (a: LayerItem, b: LayerItem): void => {
    a.next.push(b)
    b.prev.push(a)
  }
  const slotItems = new Map<string, LayerItem[]>()
  const seenEdges = new Set<string>()
  for (const edge of edges) {
    if (!inside.has(edge.from) || !inside.has(edge.to)) continue
    const edgeKey = `${edge.from}>${edge.to}`
    if (seenEdges.has(edgeKey)) continue
    seenEdges.add(edgeKey)
    let prev = cards.get(edge.from) as LayerItem
    const target = cards.get(edge.to) as LayerItem
    if (target.d <= prev.d) continue
    const slots: LayerItem[] = []
    for (let d = prev.d + 1; d < target.d; d += 1) {
      const slot = addItem(d, prev.group, `${edgeKey}#${String(d - prev.d)}`, { real: false, edgeKey })
      slots.push(slot)
      link(prev, slot)
      prev = slot
    }
    if (slots.length > 0) slotItems.set(edgeKey, slots)
    link(prev, target)
  }

  const indexLayer = (layer: LayerItem[]): void => {
    for (let i = 0; i < layer.length; i += 1) (layer[i] as LayerItem).i = i
  }
  const seed = layers.map((layer) =>
    [...layer].sort((left, right) => clusterBefore(left.group, right.group) || codeBefore(left.key, right.key)),
  )

  /* Count inversions between two adjacent items' neighbour lists: swapping neighbours changes no
   * crossing pair involving any third item in the column. */
  const inversions = (left: readonly LayerItem[], right: readonly LayerItem[]): number => {
    let count = 0
    for (let i = 0; i < left.length; i += 1) {
      const ai = (left[i] as LayerItem).i
      for (let j = 0; j < right.length; j += 1) {
        if (ai > (right[j] as LayerItem).i) count += 1
      }
    }
    return count
  }
  const pairCost = (a: LayerItem, b: LayerItem): number =>
    inversions(a.prev, b.prev) + inversions(a.next, b.next)

  const transposePass = (layer: LayerItem[], forward: boolean): void => {
    if (layer.length > TRANSPOSE_LIMIT) return
    for (let round = 0; round < 4; round += 1) {
      let moved = false
      for (let j = 0; j < layer.length - 1; j += 1) {
        const i = forward ? j : layer.length - 2 - j
        const a = layer[i] as LayerItem
        const b = layer[i + 1] as LayerItem
        if (pairCost(a, b) > pairCost(b, a)) {
          layer[i] = b
          layer[i + 1] = a
          b.i = i
          a.i = i + 1
          moved = true
        }
      }
      if (!moved) break
    }
  }

  const sweep = (forward: boolean, mode: 'mean' | 'median' | 'both'): void => {
    const start = forward ? 0 : layers.length - 1
    const end = forward ? layers.length : -1
    const step = forward ? 1 : -1
    for (let d = start; d !== end; d += step) {
      const layer = layers[d] as LayerItem[]
      if (layer.length <= 1) continue
      const prevLayer = d > 0 ? (layers[d - 1] as LayerItem[]) : undefined
      const nextLayer = d + 1 < layers.length ? (layers[d + 1] as LayerItem[]) : undefined
      for (const item of layer) {
        let values: number[]
        if (mode === 'both') {
          values = []
          const prevLen = prevLayer?.length ?? 1
          const nextLen = nextLayer?.length ?? 1
          for (const other of item.prev) values.push((other.i + 0.5) / prevLen)
          for (const other of item.next) values.push((other.i + 0.5) / nextLen)
        } else {
          const adj = forward ? item.prev : item.next
          const refLen = (forward ? prevLayer?.length : nextLayer?.length) ?? 1
          values = adj.map((other) => (other.i + 0.5) / refLen)
        }
        if (values.length === 0) {
          item.scoreKey = (item.i + 0.5) / layer.length
        } else if (mode === 'median') {
          item.scoreKey = medianOf(values) as number
        } else {
          let sum = 0
          for (const v of values) sum += v
          item.scoreKey = sum / values.length
        }
      }
      layer.sort((left, right) => left.scoreKey - right.scoreKey || left.i - right.i)
      indexLayer(layer)
      transposePass(layer, forward)
    }
  }

  /* Fenwick-tree bilayer crossing count: O(E log V) per adjacent pair of columns. */
  const crossingsBetween = (left: readonly LayerItem[], right: readonly LayerItem[]): number => {
    const tree = new Int32Array(right.length + 1)
    let count = 0
    let seen = 0
    for (const item of left) {
      for (const target of item.next) {
        count += seen
        for (let idx = target.i + 1; idx > 0; idx -= idx & -idx) count -= tree[idx] as number
      }
      for (const target of item.next) {
        for (let idx = target.i + 1; idx < tree.length; idx += idx & -idx) tree[idx] = (tree[idx] as number) + 1
        seen += 1
      }
    }
    return count
  }

  const extent = (item: LayerItem): number => (item.real ? CARD_H / 2 : CHANNEL_HALF)
  /* Real-to-real keeps the full card pitch; real-to-channel keeps CARD_H centre distance (matching
   * ROW_GAP clearance from the card border); parallel channels pack tightly. */
  const gap = (a: LayerItem, b: LayerItem): number =>
    a.real && b.real ? CARD_H + ROW_GAP : a.real || b.real ? CARD_H : CHANNEL_GAP

  interface LayoutCandidate {
    readonly score: readonly [number, number, number, number]
    readonly cuts: number
    readonly height: number
    readonly order: LayerItem[][]
  }

  const measure = (): LayoutCandidate => {
    let cuts = 0
    let breaks = 0
    let span = 0
    let height = 0
    for (let d = 0; d < layers.length; d += 1) {
      const layer = layers[d] as LayerItem[]
      indexLayer(layer)
      if (d > 0) cuts += crossingsBetween(layers[d - 1] as LayerItem[], layer)
      let h = extent(layer[0] as LayerItem) + extent(layer[layer.length - 1] as LayerItem)
      let prior: string | undefined
      for (let i = 0; i < layer.length; i += 1) {
        const item = layer[i] as LayerItem
        if (i > 0) h += gap(layer[i - 1] as LayerItem, item)
        if (item.real) {
          if (prior !== undefined && prior !== item.group) breaks += 1
          prior = item.group
        }
        if (d + 1 < layers.length) {
          const nextLen = (layers[d + 1] as LayerItem[]).length
          for (const target of item.next) {
            span += Math.abs((item.i + 0.5) / layer.length - (target.i + 0.5) / nextLen)
          }
        }
      }
      height = Math.max(height, h)
    }
    return { score: [cuts, breaks, height, span], cuts, height, order: layers.map((layer) => [...layer]) }
  }

  const pickBetter = (held: LayoutCandidate, next: LayoutCandidate): LayoutCandidate => {
    for (let k = 0; k < next.score.length; k += 1) {
      if (next.score[k] !== held.score[k]) {
        return (next.score[k] as number) < (held.score[k] as number) ? next : held
      }
    }
    return held
  }

  const loadOrder = (order: readonly (readonly LayerItem[])[]): void => {
    for (let d = 0; d < order.length; d += 1) {
      layers[d] = [...(order[d] as readonly LayerItem[])]
      indexLayer(layers[d] as LayerItem[])
    }
  }

  loadOrder(seed)
  let best = measure()
  for (const mode of ['mean', 'median'] as const) {
    for (const first of [0, 1] as const) {
      loadOrder(seed)
      for (let pass = 0; pass < 8; pass += 1) {
        sweep(pass % 2 === first, mode)
        best = pickBetter(best, measure())
      }
    }
  }
  if (best.cuts > 0 && members.length <= 80) {
    loadOrder(best.order)
    for (let pass = 0; pass < 6; pass += 1) {
      sweep(pass % 2 === 0, 'both')
      best = pickBetter(best, measure())
    }
  }

  const { order, height } = best
  const colSlack: number[] = []
  for (const layer of order) {
    let y = extent(layer[0] as LayerItem)
    for (let i = 0; i < layer.length; i += 1) {
      const item = layer[i] as LayerItem
      if (i > 0) y += gap(layer[i - 1] as LayerItem, item)
      item.min = y
      item.near = [...item.prev, ...item.next]
    }
    const slack = Math.max(0, height - y - extent(layer[layer.length - 1] as LayerItem))
    colSlack.push(slack)
    for (const item of layer) item.y = item.min + slack / 2
  }

  /* Subtract minimum offsets so the remaining shifts must be nondecreasing; pool adjacent violating
   * blocks before clamping so neither side of a fan wins by traversal order. */
  const straighten = (layer: readonly LayerItem[], slack: number): number => {
    if (slack === 0) return 0
    const blocks: { lo: number; hi: number; sum: number; mass: number }[] = []
    for (let i = 0; i < layer.length; i += 1) {
      const item = layer[i] as LayerItem
      let sum = 0
      let mass = 0
      for (const other of item.near) {
        const w = other.real === item.real ? 2 : 1
        mass += w
        sum += w * (other.y - item.min)
      }
      const block = { lo: i, hi: i, sum, mass }
      while (blocks.length > 0 && (blocks[blocks.length - 1] as { sum: number }).sum * block.mass > block.sum * (blocks[blocks.length - 1] as { mass: number }).mass) {
        const left = blocks.pop() as { lo: number; sum: number; mass: number }
        block.lo = left.lo
        block.sum += left.sum
        block.mass += left.mass
      }
      blocks.push(block)
    }
    let delta = 0
    for (const block of blocks) {
      const shift = block.mass === 0 ? slack / 2 : Math.max(0, Math.min(slack, block.sum / block.mass))
      for (let i = block.lo; i <= block.hi; i += 1) {
        const item = layer[i] as LayerItem
        const next = item.min + shift
        delta = Math.max(delta, Math.abs(next - item.y))
        item.y = next
      }
    }
    return delta
  }
  for (let round = 0; round < 24; round += 1) {
    let movement = 0
    for (let j = 0; j < order.length; j += 1) {
      const index = round % 2 === 1 ? order.length - j - 1 : j
      movement = Math.max(movement, straighten(order[index] as LayerItem[], colSlack[index] as number))
    }
    if (movement < 0.1) break
  }

  /* Round to integers while strictly preserving minimum clearances between adjacent items. */
  let finalHeight = height
  for (const layer of order) {
    for (let i = 0; i < layer.length; i += 1) {
      const item = layer[i] as LayerItem
      item.y = Math.round(item.y)
      if (i > 0) {
        const floor = (layer[i - 1] as LayerItem).y + gap(layer[i - 1] as LayerItem, item)
        if (item.y < floor) item.y = floor
      }
    }
    const last = layer[layer.length - 1] as LayerItem
    finalHeight = Math.max(finalHeight, last.y + extent(last))
  }

  const pos: Record<string, Point> = {}
  for (const id of members) {
    const item = cards.get(id) as LayerItem
    pos[id] = {
      x: item.d * (CARD_W + COL_GAP) + CARD_W / 2,
      y: item.y,
    }
  }
  const routes: Record<string, Point[]> = {}
  for (const [edgeKey, slots] of slotItems) {
    routes[edgeKey] = slots.map((slot) => ({
      x: slot.d * (CARD_W + COL_GAP) + CARD_W / 2,
      y: slot.y,
    }))
  }

  const minId = [...members].sort(codeBefore)[0] ?? ''
  return {
    pos,
    routes,
    width: order.length * CARD_W + (order.length - 1) * COL_GAP,
    height: finalHeight,
    open: members.filter((id) => open.has(id)).length,
    minId,
  }
}

interface PackedCell {
  readonly island: Island
  readonly left: number
  readonly top: number
}

interface PackedBand {
  readonly cells: readonly PackedCell[]
  readonly width: number
  readonly height: number
}

/**
 * Pack one band of islands (either all open or all delivered): deterministic order by height, width,
 * and smallest member id (never by changing open count). Small bands stay side-by-side on a single
 * shelf; larger bands wrap toward a balanced canvas aspect ratio.
 */
function packBand(items: readonly Island[], targetAspect: number = PACK_ASPECT): PackedBand {
  if (items.length === 0) return { cells: [], width: 0, height: 0 }
  const sorted = [...items].sort((left, right) =>
    right.height - left.height
    || right.width - left.width
    || codeBefore(left.minId, right.minId),
  )
  const lower = Math.max(...sorted.map((island) => island.width))
  const total = sorted.reduce((sum, island) => sum + island.width, 0) + (sorted.length - 1) * ISLAND_GAP
  if (sorted.length <= 2 || total <= SINGLE_ROW_MAX) {
    let x = 0
    let height = 0
    const cells = sorted.map((island) => {
      const cell: PackedCell = { island, left: x, top: 0 }
      x += island.width + ISLAND_GAP
      height = Math.max(height, island.height)
      return cell
    })
    return { cells, width: total, height }
  }

  const step = Math.max(CARD_W / 2, (total - lower) / PACK_STEPS_MAX)
  let best: { width: number; height: number; cost: number; cells: PackedCell[] } | null = null
  for (let limit = lower; limit <= total + step; limit += step) {
    let left = 0
    let top = 0
    let rowH = 0
    let width = 0
    const cells: PackedCell[] = []
    for (const island of sorted) {
      if (left > 0 && left + island.width > limit) {
        top += rowH + INTRA_BAND_GAP
        left = 0
        rowH = 0
      }
      cells.push({ island, left, top })
      rowH = Math.max(rowH, island.height)
      width = Math.max(width, left + island.width)
      left += island.width + ISLAND_GAP
    }
    const height = top + rowH
    const cost = Math.max(width / targetAspect, height)
    if (best === null || cost < best.cost || (cost === best.cost && width * height < best.width * best.height)) {
      best = { width, height, cost, cells }
    }
    if (width / targetAspect > best.cost || height <= width / targetAspect) break
  }
  const chosen = best as NonNullable<typeof best>
  return { cells: chosen.cells, width: chosen.width, height: chosen.height }
}

/**
 * Place the drawing.
 *
 * The record is cut into its dependency islands, each island is laid out on its own, and the islands
 * are packed as blocks: inside an island the horizontal axis is one the record really has (a card
 * stands one column right of its deepest prerequisite) and the vertical axis is typography, and an
 * island's rows are not lent to another island's cards — a chain reads as a chain however much
 * unrelated work the record holds.
 *
 * Islands that still hold open work stand above the finished ones: the page is read from the top
 * left, and the top of the page is where someone is wanted.
 */
export function place(input: PlaceInput): Placement {
  const cap = input.cap ?? CAP
  const focus = input.focus ?? null
  const { up, down } = neighboursOf(input.edges)
  const ranked = rankedOf(input.nodes)

  /* The drawn set: the triage order's first N, then the focus and its direct neighbours — a card in
   * focus whose prerequisite is outside the cap would otherwise hang on nothing. */
  const drawn: NodeReading[] = ranked.slice(0, cap)
  const have = new Set(drawn.map((node) => node.id))
  if (focus !== null && !have.has(focus)) {
    const held = input.nodes.find((node) => node.id === focus)
    if (held !== undefined) {
      drawn.unshift(held)
      have.add(held.id)
    }
  }
  if (focus !== null) {
    for (const id of [...(up.get(focus) ?? []), ...(down.get(focus) ?? [])]) {
      if (have.has(id)) continue
      const held = input.nodes.find((node) => node.id === id)
      if (held === undefined) continue
      drawn.unshift(held)
      have.add(held.id)
    }
  }
  const inside = new Set(drawn.map((node) => node.id))
  /* Geometry depends only on topology and ids: sorting ids and edges by code unit ensures status
   * refreshes and shuffled input never rearrange cards inside an island. */
  const stableIds = [...inside].sort(codeBefore)
  const stableWires = input.edges
    .filter((edge) => inside.has(edge.from) && inside.has(edge.to))
    .sort((left, right) => codeBefore(left.from, right.from) || codeBefore(left.to, right.to))
  const stableGraph = neighboursOf(stableWires)
  /* The cluster seed's key: the first line that colored the card in — the one a reader would name
   * for it. A card no line claimed carries no key and tails the layer. */
  const cluster = new Map<string, string>()
  for (const node of drawn) {
    const mine = node.ownedBy[0]
    if (mine !== undefined) cluster.set(node.id, mine)
  }
  const open = new Set(drawn.filter((node) => node.state !== 'completed').map((node) => node.id))

  const islands = islandsOf(stableIds, stableWires)
    .map((members) => layoutIsland(members, stableWires, stableGraph.up, open, cluster))

  const openIslands = islands.filter((island) => island.open > 0)
  const doneIslands = islands.filter((island) => island.open === 0)
  const bandAspect = openIslands.length > 0 && doneIslands.length > 0 ? PACK_ASPECT * 1.4 : PACK_ASPECT
  const bands = [packBand(openIslands, bandAspect), packBand(doneIslands, bandAspect)]
    .filter((band) => band.cells.length > 0)

  const pos: Record<string, Point> = {}
  const routes: Record<string, Point[]> = {}
  let top = PAD
  let width = PAD * 2 + CARD_W
  for (const band of bands) {
    for (const { island, left, top: bandTop } of band.cells) {
      for (const [id, at] of Object.entries(island.pos)) {
        pos[id] = { x: PAD + left + at.x, y: top + bandTop + at.y }
      }
      for (const [key, slots] of Object.entries(island.routes)) {
        routes[key] = slots.map((slot) => ({ x: PAD + left + slot.x, y: top + bandTop + slot.y }))
      }
    }
    width = Math.max(width, band.width + PAD * 2)
    top += band.height + BAND_GAP
  }
  const height = Math.max(PAD * 2 + CARD_H, top - BAND_GAP + PAD)

  /* The columns the drawing reads in: one per distinct x, top to bottom. Islands share no x axis, so
   * a column can hold cards from one island only; this is the shape a reader sees, not a grid. */
  const byX = new Map<number, { id: string; y: number }[]>()
  for (const [id, point] of Object.entries(pos)) {
    const held = byX.get(point.x)
    if (held === undefined) byX.set(point.x, [{ id, y: point.y }])
    else held.push({ id, y: point.y })
  }
  const columns = [...byX.keys()].sort((left, right) => left - right)
    .map((x) => (byX.get(x) ?? []).sort((left, right) => left.y - right.y).map((entry) => entry.id))

  return {
    drawn,
    columns,
    pos,
    routes,
    width,
    height,
    /* Restricted to what is drawn: the emphasis set and the wire set are both read off this. */
    up: Object.fromEntries([...up].filter(([id]) => pos[id] !== undefined).map(([id, list]) => [id, list.filter((other) => pos[other] !== undefined)])),
    down: Object.fromEntries([...down].filter(([id]) => pos[id] !== undefined).map(([id, list]) => [id, list.filter((other) => pos[other] !== undefined)])),
  }
}

/** One cubic stretch with the wire's horizontal ease out of and into whatever it touches. */
const wireSegment = (x1: number, y1: number, x2: number, y2: number): string => {
  const bend = Math.max(36, (x2 - x1) * 0.5)
  return `C${String(x1 + bend)} ${String(y1)},${String(x2 - bend)} ${String(y2)},${String(x2)} ${String(y2)}`
}

/** One wire: from the right edge of a prerequisite to the left edge of what waits on it.
 * Same-column cycle edges loop cleanly inside the empty right gap so they never cut through cards
 * sharing that column. */
export function wirePath(from: Point, to: Point): string {
  const x1 = from.x + CARD_W / 2
  if (Math.abs(from.x - to.x) < 1e-6) {
    if (Math.abs(from.y - to.y) < 1e-6) {
      const out = x1 + Math.min(48, COL_GAP * 0.44)
      const r = 22
      return `M${String(x1)} ${String(from.y - r)}C${String(out)} ${String(from.y - r)},${String(out)} ${String(from.y + r)},${String(x1)} ${String(from.y + r)}`
    }
    const span = Math.abs(to.y - from.y)
    const reach = Math.min(COL_GAP * 0.5, Math.max(32, span * 0.22))
    return `M${String(x1)} ${String(from.y)}C${String(x1 + reach)} ${String(from.y)},${String(x1 + reach)} ${String(to.y)},${String(x1)} ${String(to.y)}`
  }
  return `M${String(x1)} ${String(from.y)}${wireSegment(x1, from.y, to.x - CARD_W / 2, to.y)}`
}

/**
 * One wire drawn through the slots it owns: an ease into a slot's left edge, flat across the slot
 * at the slot's own row, an ease out of its right edge. Inside a slot the wire runs at exactly one
 * height across exactly one column — the column the slot reserved — and every ease lives in a
 * column gap where no card stands, so the drawn wire touches nothing it does not own.
 */
export function wirePathThrough(from: Point, to: Point, slots: readonly Point[]): string {
  if (slots.length === 0) return wirePath(from, to)
  let x = from.x + CARD_W / 2
  let y = from.y
  let d = `M${String(x)} ${String(y)}`
  for (const slot of slots) {
    d += wireSegment(x, y, slot.x - CARD_W / 2, slot.y)
    d += `L${String(slot.x + CARD_W / 2)} ${String(slot.y)}`
    x = slot.x + CARD_W / 2
    y = slot.y
  }
  d += wireSegment(x, y, to.x - CARD_W / 2, to.y)
  return d
}

/**
 * How loudly each card speaks on this page.
 *
 * `lit` is the reading the page is about; `ahead` is one step below it and exists only once a line
 * is picked. No card outside a picked line wears a frame — a frame is this card's own state — so
 * the ranks are carried by ink and ground instead: the picked line in full, the work no line has
 * picked up yet in the middle, everything else dim.
 */
export interface Emphasis {
  /** Full ink: the focus's ring, or every card the picked line owns — the one in its hand included. */
  readonly lit: ReadonlySet<string>
  /** One step down: cards no line owns yet. Empty unless a line is picked. */
  readonly ahead: ReadonlySet<string>
}

/**
 * What the page holds in ink, at one scope.
 *
 * With the whole workspace in scope: the focus and its ring plus every gate — the triage's own
 * reading. With one line picked: the line's own cards, and a gate on another line is not — except
 * the card the reader pressed, which stays in ink wherever it belongs, because a press that changes
 * nothing on the card being looked at would be a control that does not answer.
 *
 * A spotlight is pointing at a line rather than picking one: every cell the line owns or holds takes
 * ink, with no "ahead" of its own, and membership is the same `ownersOf` answer the card's own tag
 * prints. A spotlight that lights nothing — the line is not on this page — says nothing about the
 * page, which keeps its own reading rather than dimming into an empty answer.
 */
export function emphasisOf(placement: Placement, focus: string | null, scope: string | null, spotlight: string | null = null): Emphasis {
  if (spotlight !== null) {
    const lit = new Set<string>()
    for (const node of placement.drawn) {
      if (ownersOf(node).includes(spotlight)) lit.add(node.id)
    }
    if (lit.size > 0) return { lit, ahead: new Set<string>() }
  }
  if (scope === null) {
    const lit = new Set<string>()
    if (focus !== null && placement.pos[focus] !== undefined) {
      lit.add(focus)
      for (const id of placement.up[focus] ?? []) lit.add(id)
      for (const id of placement.down[focus] ?? []) lit.add(id)
    }
    for (const node of placement.drawn) {
      if (node.gate !== null) lit.add(node.id)
    }
    return { lit, ahead: new Set<string>() }
  }

  const lit = new Set<string>()
  const ahead = new Set<string>()
  for (const node of placement.drawn) {
    /* Whether this card belongs to the picked line is the model's one answer (`belongsTo`: every
     * line that has walked it, a re-run included, or the line holding it now) — the same criterion
     * the detail's sections and the line's own parked count read. `ahead` stays "no line has picked
     * up yet". */
    if (belongsTo(node, scope)) lit.add(node.id)
    else if (ownersOf(node).length === 0 && node.id !== focus) ahead.add(node.id)
  }
  if (focus !== null && placement.pos[focus] !== undefined) lit.add(focus)
  return { lit, ahead }
}

/**
 * What a wire says about the work it feeds, from the target's own reading: a cell in hand is a
 * running target, a cell nothing has taken up yet is an unstarted one, and anything else — a
 * person's gate, a delivered cell, a relay fault — is neither, its wire staying the plain
 * relation. The running question is asked first, so a target can never wear both readings at
 * once: one wire, one word about its far end.
 */
export type WireState = 'live' | 'pending'

export function wireStateOf(target: NodeReading, fault: boolean): WireState | null {
  if (target.running) return 'live'
  if (target.state === 'todo' && target.gate === null && !fault) return 'pending'
  return null
}

/**
 * The camera that keeps the drawing inside the viewport: a drawing smaller than the viewport is
 * centred on it, a larger one is held against its edges.
 *
 * Without this, a focus near the drawing's edge leaves half the viewport showing nothing, and a
 * reader who sees an empty ground concludes the drawing is gone.
 */
export function clampView(view: View, size: Size, placement: Placement): View {
  const width = placement.width * view.s
  const height = placement.height * view.s
  const tx = width <= size.w ? (size.w - width) / 2 : Math.min(0, Math.max(size.w - width, view.tx))
  const ty = height <= size.h ? (size.h - height) / 2 : Math.min(0, Math.max(size.h - height, view.ty))
  return tx === view.tx && ty === view.ty ? view : { s: view.s, tx, ty }
}

/** The range one axis of the camera may travel, in screen pixels. */
export interface Bounds {
  readonly minX: number
  readonly maxX: number
  readonly minY: number
  readonly maxY: number
}

/**
 * Where a camera the reader moves may stand: the drawing's own edges, or as far as it takes to put
 * the first or last card on either axis in the middle of the viewport. That second term is what
 * makes every card reachable without a zoom-out-and-back-in dance; it is scaled by the camera, so
 * zoomed in it is a small part of the viewport and zoomed out it is a nudge.
 *
 * A card is a box, not a point: the reach is measured to its centre, and never past the middle of
 * the viewport — a wide viewport does not hand the drawing a half-screen of travel for free.
 */
export function panBounds(size: Size, placement: Placement, s: number): Bounds {
  const width = placement.width * s
  const height = placement.height * s
  const edgeX = Math.min(PAD + CARD_W / 2, placement.width / 2, size.w / 2) * s
  const edgeY = Math.min(PAD + CARD_H / 2, placement.height / 2, size.h / 2) * s
  return {
    minX: Math.min(size.w - width, size.w / 2 - width + edgeX),
    maxX: Math.max(0, size.w / 2 - edgeX),
    minY: Math.min(size.h - height, size.h / 2 - height + edgeY),
    maxY: Math.max(0, size.h / 2 - edgeY),
  }
}

/** The camera held inside {@link panBounds}: where a drag comes to rest. */
export function panView(view: View, size: Size, placement: Placement): View {
  const box = panBounds(size, placement, view.s)
  const tx = Math.min(box.maxX, Math.max(box.minX, view.tx))
  const ty = Math.min(box.maxY, Math.max(box.minY, view.ty))
  return tx === view.tx && ty === view.ty ? view : { s: view.s, tx, ty }
}

/**
 * How far past an edge a drag may still pull, as a fraction of the viewport, and how much of the
 * pull it gives back before that. The page is elastic but not soft: past the edge it gives a little,
 * then holds, and the moment the pointer lets go it comes back to the edge. A hard stop reads as
 * "the page is finished"; this reads as "the edge is there".
 */
export const RUBBER_REACH = 0.22
export const RUBBER_GIVE = 0.55

/** One axis of a pull past its end: linear while it is small, asymptotic as it grows, so it never
 * goes further than the reach however fast the pointer throws the page. */
function rubber(over: number, reach: number): number {
  return (over * reach * RUBBER_GIVE) / (reach + over * RUBBER_GIVE)
}

/** The camera during a drag: held inside {@link panBounds}, and past it by {@link rubber}'s damped give. */
export function rubberView(view: View, size: Size, placement: Placement): View {
  const box = panBounds(size, placement, view.s)
  const reachX = size.w * RUBBER_REACH
  const reachY = size.h * RUBBER_REACH
  const tx = view.tx > box.maxX
    ? box.maxX + rubber(view.tx - box.maxX, reachX)
    : view.tx < box.minX ? box.minX - rubber(box.minX - view.tx, reachX) : view.tx
  const ty = view.ty > box.maxY
    ? box.maxY + rubber(view.ty - box.maxY, reachY)
    : view.ty < box.minY ? box.minY - rubber(box.minY - view.ty, reachY) : view.ty
  return tx === view.tx && ty === view.ty ? view : { s: view.s, tx, ty }
}

/** How long the page takes to come back from the rubber: quick enough to read as a snap. */
export const SETTLE_MS = 240

/**
 * The curve the page comes back on: an ease-out that runs a few percent past its rest and settles.
 * A cut straight back to the edge reads as the pointer having been let go of; a little overshoot
 * reads as the page having been pulled.
 */
export function settleAt(t: number): number {
  const left = t - 1
  return 1 + left * left * (2 * left + 1)
}

/** The whole drawing, small enough to fit: the overview. */
export function fitView(size: Size, placement: Placement): View {
  const s = Math.max(SCALE_MIN, Math.min(1, Math.min(size.w / placement.width, size.h / placement.height) * 0.96))
  return clampView({ s, tx: (size.w - placement.width * s) / 2, ty: (size.h - placement.height * s) / 2 }, size, placement)
}

/**
 * The camera at the focus: the focused card itself in the middle of the viewport, at
 * {@link FOCUS_SCALE}.
 *
 * The card is aimed at, not its ring, so the same card lands in the same spot from one open to the
 * next. The camera is held by {@link panView}, not the drawing's own edges, so the page travels as
 * far as it takes to put this card in the middle — the same reach a drag answers to. The card is
 * shrunk only when the viewport cannot hold it whole at that scale, so what the reader came to look
 * at is never a card cut in half by the frame's own edge.
 *
 * A drawing that fits the viewport whole — at a scale its titles are still legible — is stood whole
 * inside the frame's margins rather than offset until the focused card is exactly centred: centring
 * the card alone pushes the other column of a two-column line half out of the frame.
 */
export function focusView(size: Size, placement: Placement, focus: string | null): View {
  const at = focus === null ? undefined : placement.pos[focus]
  if (focus === null || at === undefined) return fitView(size, placement)

  const roomy = Math.min(FOCUS_SCALE, (size.w - FOCUS_MARGIN) / CARD_W, (size.h - FOCUS_MARGIN) / CARD_H)
  const whole = Math.min((size.w - 2 * FOCUS_MARGIN) / placement.width, (size.h - 2 * FOCUS_MARGIN) / placement.height)
  /* Stepping back to the whole drawing is only a read while its cards still print their titles; below
   * that the page is a field of dots, and the focus's own scale is the answer. */
  const s = Math.max(SCALE_MIN, whole >= TITLE_AT ? Math.min(roomy, whole) : roomy)
  const wanted: View = { s, tx: size.w / 2 - at.x * s, ty: size.h / 2 - at.y * s }
  /* `fits` is answered against `whole` as computed, never by multiplying the budget scale back out:
   * that rounds, a viewport a hair narrower than the drawing comes out one unit short of its own
   * budget, and the whole-drawing answer is skipped — exactly the crop this branch exists to stop. */
  const fits = s <= whole
  const kept = fits
    ? {
      s,
      tx: Math.min(size.w - FOCUS_MARGIN - placement.width * s, Math.max(FOCUS_MARGIN, wanted.tx)),
      ty: Math.min(size.h - FOCUS_MARGIN - placement.height * s, Math.max(FOCUS_MARGIN, wanted.ty)),
    }
    : wanted
  return panView(kept, size, placement)
}

/**
 * Zoom one step around a point of the viewport: the ground under that point stays under it.
 *
 * Zooming around the viewport's centre instead would slide whatever the reader was looking at out
 * from under the pointer, which is the one thing a wheel is expected not to do.
 */
export function zoomAt(view: View, at: Point, next: number): View {
  const s = Math.max(SCALE_MIN, Math.min(SCALE_MAX, next))
  return {
    s,
    tx: at.x - (at.x - view.tx) * (s / view.s),
    ty: at.y - (at.y - view.ty) * (s / view.s),
  }
}

/**
 * The zoom control's one step: ten percentage points on the percent scale, whatever the camera
 * stood at — the reading a wheel drifts continuously is stepped in the units the control prints.
 */
export const ZOOM_STEP_PCT = 10

/** The percent reading the zoom control prints: the camera's scale, in whole percents. */
export function zoomPercentOf(s: number): number {
  return Math.round(s * 100)
}

/** The scale one press of a zoom hand lands on, before the camera's own clamp. */
export function zoomStepNext(s: number, direction: 1 | -1): number {
  return (zoomPercentOf(s) + direction * ZOOM_STEP_PCT) / 100
}

/**
 * Whether a zoom hand still has road: a press must be able to move the scale, so a hand resting
 * on its own bound — or a wheel-drifted scale the step would clamp straight back — is disabled
 * rather than left out answering nothing.
 */
export function canZoom(s: number, direction: 1 | -1): boolean {
  const next = Math.max(SCALE_MIN, Math.min(SCALE_MAX, zoomStepNext(s, direction)))
  return Math.abs(next - s) > 1e-9
}

/**
 * The point a zoom hand stands on: the selected card's own projected point while a card is selected
 * and that projection is on screen — the card the reader is reading holds its place under the step —
 * and the viewport's centre otherwise, the point the camera faces when no card is there to hold.
 *
 * The anchor is the card's own placed point — the same point a focus camera centres — so the card
 * a reader stepped towards stays where they were reading it.
 */
export function zoomAnchorOf(view: View, size: Size, placement: Placement, focus: string | null): Point {
  const at = focus === null ? undefined : placement.pos[focus]
  if (at !== undefined) {
    const x = view.tx + at.x * view.s
    const y = view.ty + at.y * view.s
    if (x > 0 && x < size.w && y > 0 && y < size.h) return { x, y }
  }
  return { x: size.w / 2, y: size.h / 2 }
}

/** The breathing room a camera reveal keeps between the viewport's edge and a card's own box. */
export const REVEAL_MARGIN = 16

/** One box in the field's own coordinates: the inspector's seat while it is open. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The gap a camera reveal keeps between the selected card and the inspector that owns the edge. */
export const INSPECTOR_GAP = 12

/**
 * The field the drawing may use while the inspector is open: the panel stands on one edge, and the
 * camera works in the rectangle left beside it. The wider opening wins — a side-docked panel leaves
 * the room to its left, a foot-docked one the room above it — so the same rule serves both docks
 * without knowing which breakpoint chose them. A field or panel with no measured box yields `null`,
 * leaving the camera on the whole viewport (the engine reports zero boxes before layout).
 */
export function inspectorRoomOf(size: Size, panel: Box | null, gap: number = INSPECTOR_GAP): Size | null {
  if (panel === null || size.w <= 0 || size.h <= 0 || panel.width <= 0 || panel.height <= 0) return null
  if (panel.left >= panel.top) {
    const w = Math.floor(panel.left - gap)
    return w > 0 ? { w, h: size.h } : null
  }
  const h = Math.floor(panel.top - gap)
  return h > 0 ? { w: size.w, h } : null
}

/** One card's box on screen under a camera, in viewport pixels. */
function cardOnScreen(at: Point, view: View): { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } {
  return {
    left: at.x * view.s + view.tx - (CARD_W / 2) * view.s,
    top: at.y * view.s + view.ty - (CARD_H / 2) * view.s,
    right: at.x * view.s + view.tx + (CARD_W / 2) * view.s,
    bottom: at.y * view.s + view.ty + (CARD_H / 2) * view.s,
  }
}

/**
 * The camera that brings the selected card's whole box inside `area` by panning only: the same
 * minimal move {@link revealView} makes, against the available rectangle rather than the whole
 * field. It never changes the scale and never clamps: its caller decides whether the view is
 * allowed to rest there (the field's own pan bounds still hold a drag).
 */
export function revealIn(view: View, area: Size, placement: Placement, focus: string | null, margin: number = REVEAL_MARGIN): View {
  const at = focus === null ? undefined : placement.pos[focus]
  if (at === undefined) return view
  const box = cardOnScreen(at, view)
  const width = box.right - box.left
  const height = box.bottom - box.top
  const goalX = area.w >= 2 * margin + width
    ? Math.min(Math.max((box.left + box.right) / 2, margin + width / 2), area.w - margin - width / 2)
    : area.w / 2
  const goalY = area.h >= 2 * margin + height
    ? Math.min(Math.max((box.top + box.bottom) / 2, margin + height / 2), area.h - margin - height / 2)
    : area.h / 2
  const dx = goalX - (box.left + box.right) / 2
  const dy = goalY - (box.top + box.bottom) / 2
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return view
  return { s: view.s, tx: view.tx + dx, ty: view.ty + dy }
}

/**
 * The camera that brings the selected card's whole box back into the viewport, without changing the
 * scale and without moving a card that already stands whole with {@link REVEAL_MARGIN} around it.
 *
 * The percent hand's reset to 100% can land a selected card that sat near an edge of an overview
 * half outside the viewport, because a projection on screen is not the same as a card that fits.
 * A card too large for the room is centred on its axis: its middle is the only part that can be
 * kept whole.
 */
export function revealView(view: View, size: Size, placement: Placement, focus: string | null, margin: number = REVEAL_MARGIN): View {
  const moved = revealIn(view, size, placement, focus, margin)
  if (moved === view) return view
  return panView(moved, size, placement)
}

/**
 * The camera after keyboard travel lands on `target`: `target` and the card `selected` both stand
 * whole inside the viewport, since the reader's keyboard and their selection are two readings of
 * the same page. Nothing moves while both already stand whole; at the same scale the camera pans
 * the least it can, and only when the two cards cannot both stand at that scale does the camera
 * step back until they can. A missing or unplaced `target` leaves the camera alone.
 */
export function followView(
  view: View,
  size: Size,
  placement: Placement,
  target: string | null,
  selected: string | null = null,
  margin: number = REVEAL_MARGIN,
): View {
  const targetAt = target === null ? undefined : placement.pos[target]
  if (targetAt === undefined) return view
  const selectedAt = selected === null || selected === target ? undefined : placement.pos[selected]
  const points: Point[] = selectedAt === undefined ? [targetAt] : [targetAt, selectedAt]
  const boxes = points.map((at) => cardOnScreen(at, view))
  const inside = (box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }): boolean =>
    box.left >= margin - 1e-9 && box.right <= size.w - margin + 1e-9
    && box.top >= margin - 1e-9 && box.bottom <= size.h - margin + 1e-9
  if (boxes.every(inside)) return view
  const roomW = size.w - 2 * margin
  const roomH = size.h - 2 * margin
  if (roomW <= 0 || roomH <= 0) return view
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const at of points) {
    minX = Math.min(minX, at.x - CARD_W / 2)
    maxX = Math.max(maxX, at.x + CARD_W / 2)
    minY = Math.min(minY, at.y - CARD_H / 2)
    maxY = Math.max(maxY, at.y + CARD_H / 2)
  }
  const fit = Math.max(SCALE_MIN, Math.min(view.s, roomW / (maxX - minX), roomH / (maxY - minY)))
  if (fit < view.s - 1e-9) {
    const centred: View = {
      s: fit,
      tx: size.w / 2 - ((minX + maxX) / 2) * fit,
      ty: size.h / 2 - ((minY + maxY) / 2) * fit,
    }
    return panView(centred, size, placement)
  }
  const tx = Math.min(size.w - margin - maxX * view.s, Math.max(margin - minX * view.s, view.tx))
  const ty = Math.min(size.h - margin - maxY * view.s, Math.max(margin - minY * view.s, view.ty))
  return panView({ s: view.s, tx, ty }, size, placement)
}

/** Which reading a card shows at this camera scale: near (the whole card), mid (one title line and the platform), far (outline and platform only). */
export type Lod = 'far' | 'mid' | 'near'

export function lodOf(s: number): Lod {
  /* The tier is judged on the percent the control prints, so the reading and the drawing never
   * disagree at a rounded boundary: 70% is near, 69% is mid. */
  const shown = zoomPercentOf(s) / 100
  if (shown < TITLE_AT) return 'far'
  if (shown < FULL_AT) return 'mid'
  return 'near'
}
