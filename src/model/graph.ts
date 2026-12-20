/**
 * The dependency reading: who blocks whom.
 *
 * A node's layer number takes the longest path: it stands one layer to the
 * right of its deepest prerequisite. A dependency pointing at something no
 * longer on the books is skipped here — a prerequisite that cannot be placed
 * blocks nobody. Data that loops back (a self-edge, or nodes owing one another
 * in a ring) cannot be climbed — a member would have to stand to the left of
 * itself — so the ring's members share one layer, one to the right of the
 * deepest prerequisite feeding the ring from outside, and the ring's own
 * edges close flat.
 */
import type { DepsReading, GraphEdge, GraphReading, NodeReading } from './contract.ts'
import { asList } from './fields.ts'

/**
 * Each id's depth: the longest prerequisite path that stays inside `ids`.
 *
 * The one longest-path walk in this repo. A prerequisite outside `ids` is skipped rather than
 * counted — the universe is the caller's, and what it does not hold cannot stand to anyone's left.
 * A loop in the data is unclimbable — a member would have to stand to the left of itself — so the
 * members of one loop share a single depth, read off the prerequisites that feed the loop from
 * outside (0 when nothing does); the loop's own edges add nothing, and no span ever runs backward.
 *
 * @param ids - The ids to place, in the caller's own order.
 * @param up - Each id's prerequisites; an id absent from the map has none.
 */
export function depthsOf(ids: readonly string[], up: ReadonlyMap<string, readonly string[]>): Map<string, number> {
  const inside = new Set(ids)
  const links = new Map<string, readonly string[]>()
  for (const id of ids) links.set(id, asList<string>(up.get(id)).filter((prerequisite) => inside.has(prerequisite)))

  /* Who reaches whom through prerequisites, per id: an id that reaches itself sits on a loop. */
  const reaches = new Map<string, ReadonlySet<string>>()
  for (const id of ids) {
    const seen = new Set<string>()
    const pending = [...(links.get(id) ?? [])]
    while (pending.length > 0) {
      const next = pending.pop() as string
      if (seen.has(next)) continue
      seen.add(next)
      pending.push(...(links.get(next) ?? []))
    }
    reaches.set(id, seen)
  }

  /* One loop, one key — its first member in the caller's own order: the loop's members place and
   * read as one. Members are one another's reachable-and-back, so every member of a loop finds
   * the same set and the same key; an id off a loop is its own key. */
  const seatOf = new Map<string, number>()
  for (const [seat, id] of ids.entries()) seatOf.set(id, seat)
  const loopOf = new Map<string, string>()
  for (const id of ids) {
    const seen = reaches.get(id)
    if (seen === undefined || !seen.has(id)) continue
    let key = id
    for (const other of seen) {
      const back = reaches.get(other)
      const seat = seatOf.get(other)
      if (back === undefined || !back.has(id) || seat === undefined) continue
      if (seat < (seatOf.get(key) ?? Number.MAX_SAFE_INTEGER)) key = other
    }
    loopOf.set(id, key)
  }

  /* What feeds each loop (or lone id) from the left: its members' prerequisites that live
   * outside it. The loop's own edges feed nothing — a loop cannot stand to the left of itself —
   * so what follows it reads the loop at the one layer its feeders earned. */
  const feeds = new Map<string, Set<string>>()
  for (const id of ids) {
    const own = loopOf.get(id) ?? id
    const held = feeds.get(own) ?? new Set<string>()
    for (const prerequisite of links.get(id) ?? []) {
      const from = loopOf.get(prerequisite) ?? prerequisite
      if (from !== own) held.add(from)
    }
    feeds.set(own, held)
  }

  /* The longest path over those feeds alone. The feeds form no loop by construction — two groups
   * feeding each other would reach each other and be one loop — so this walk needs no stop. */
  const layerOf = new Map<string, number>()
  const walk = (own: string): number => {
    const held = layerOf.get(own)
    if (held !== undefined) return held
    let deepest = 0
    for (const from of feeds.get(own) ?? []) deepest = Math.max(deepest, walk(from) + 1)
    layerOf.set(own, deepest)
    return deepest
  }
  for (const id of ids) walk(loopOf.get(id) ?? id)

  const depth = new Map<string, number>()
  for (const id of ids) depth.set(id, layerOf.get(loopOf.get(id) ?? id) ?? 0)
  return depth
}

export function readGraph(nodes: readonly NodeReading[]): GraphReading {
  const depends = new Map<string, readonly string[]>()
  for (const node of nodes) depends.set(node.id, asList<string>(node.dependencies))

  const ids = nodes.map((node) => node.id)
  const depth = depthsOf(ids, depends)

  let maxDepth = -1
  for (const node of nodes) maxDepth = Math.max(maxDepth, depth.get(node.id) ?? 0)

  const layers: NodeReading[][] = []
  for (let level = 0; level <= maxDepth; level += 1) layers.push([])
  for (const node of nodes) layers[depth.get(node.id) ?? 0]?.push(node)

  const edges: GraphEdge[] = []
  for (const node of nodes) {
    const to = node.id
    for (const from of asList<string>(node.dependencies)) {
      if (!depends.has(from)) continue
      /* Every edge steps right (span at least 1) except a loop's own edge, which closes flat at
       * 0 — its two ends share the loop's one layer. Nothing runs backward, so a drawing can
       * wire each span as it stands. */
      edges.push({ from, to, span: (depth.get(to) ?? 0) - (depth.get(from) ?? 0) })
    }
  }

  return { layers, maxDepth, edges }
}

/**
 * What a node answers on the dependency field: ready to start, or how many
 * prerequisites are still owed.
 *
 * Ready-to-start trusts only the reading's own value — a running node's state
 * is also `todo` and its owed prerequisites may be down to none; assembling
 * the answer from other fields would print a node currently in someone's
 * hands as ready to start. Completed, running, and shelved nodes owe no such
 * answer and say nothing.
 *
 * The wording is the client's (`src/client/shared/words.ts`): this hands over the two
 * facts and nothing else.
 */
export function readDeps(node: NodeReading): DepsReading | null {
  if (node.ready) return { ready: true, count: null }
  if (node.state !== 'todo' || node.running || node.openDependencies.length === 0) return null
  return { ready: false, count: node.openDependencies.length }
}
