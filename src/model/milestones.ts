/**
 * The milestones: the delivered lines, folded — one reading per line, made of the facts a card
 * standing in for a whole phase is made of.
 *
 * A line is archived when its subgraph is fully delivered and nothing is held; that verdict is the
 * reading's own (`CycleReading.state`), and it is asked once here rather than again wherever a card
 * is drawn. What is left to state is which cells the line owns, how many of them, when the last of
 * them was delivered, and which outside cells the line as a whole waits on and is waited on by.
 *
 * The edges are aggregated per outside cell: a phase that consumed a dozen prerequisite edges reads
 * as one relation to the neighbour, which is the whole reason a milestone is worth drawing.
 *
 * Two lines may both color the same cell in, and a cell may be colored in by a line that is still
 * in play. It then belongs to no milestone: a milestone stands for the cells whose every line is
 * over, so a phase's card can never swallow a cell the current work still needs. A cell two
 * delivered lines both colored in lands on the earlier one, so it is counted once.
 *
 * Nothing here formats a word, judges a position, or fills a gap: a milestone whose cells carry no
 * delivery moment has `completedAt: null`, and one that owns no cell at all is not a milestone.
 */
import type { MilestoneReading, ProjectReading } from './contract.ts'
import { field } from './fields.ts'

/**
 * Every archived line that still owns a cell, in record order.
 * @param project - The reading at one moment; its cycles, cells and edges are the whole input.
 */
export function readMilestones(project: ProjectReading): readonly MilestoneReading[] {
  const archived = project.cycles.filter((cycle) => cycle.state === 'archived')
  if (archived.length === 0) return []
  const over = new Set(archived.map((cycle) => cycle.id))

  /* Which milestone each cell lands on: a cell every one of whose lines is over, on the first
   * archived line that colored it in. */
  const claimed = new Map<string, string>()
  for (const cycle of archived) {
    for (const node of project.nodes) {
      if (claimed.has(node.id) || !node.ownedBy.includes(cycle.id)) continue
      if (!node.ownedBy.every((id) => over.has(id))) continue
      claimed.set(node.id, cycle.id)
    }
  }

  /* The line's relations to the cells outside it, one entry per outside cell. An edge inside one
   * line is that line's own business: it is folded into the card, not drawn out of it. */
  const up = new Map<string, string[]>()
  const down = new Map<string, string[]>()
  const add = (into: Map<string, string[]>, key: string, value: string): void => {
    const held = into.get(key)
    if (held === undefined) into.set(key, [value])
    else if (!held.includes(value)) held.push(value)
  }
  for (const edge of project.graph.edges) {
    const waiting = claimed.get(edge.to)
    const owed = claimed.get(edge.from)
    if (waiting !== undefined && waiting !== owed) add(up, waiting, edge.from)
    if (owed !== undefined && owed !== waiting) add(down, owed, edge.to)
  }

  const out: MilestoneReading[] = []
  for (const cycle of archived) {
    const nodeIds = project.nodes
      .filter((node) => claimed.get(node.id) === cycle.id)
      .map((node) => node.id)
    /* A line that owns nothing has nothing to fold: drawing its card would put an empty box on the
     * page, and its name is not a reading of any cell. */
    if (nodeIds.length === 0) continue
    out.push({
      cycleId: cycle.id,
      /* The line's own work kind, said once on the card: read off the cycle reading the card folds,
       * never judged again here. */
      kind: cycle.kind,
      nodeIds,
      count: nodeIds.length,
      completedAt: lastDeliveryOf(nodeIds, project),
      up: up.get(cycle.id) ?? [],
      down: down.get(cycle.id) ?? [],
      ...field('title', cycle.title),
    })
  }
  return out
}

/** The latest delivery among these cells; `null` when not one of them was delivered at a known moment. */
function lastDeliveryOf(nodeIds: readonly string[], project: ProjectReading): Date | null {
  let last: Date | null = null
  for (const id of nodeIds) {
    const at = project.nodeById[id]?.completedAt ?? null
    if (at !== null && (last === null || at.getTime() > last.getTime())) last = at
  }
  return last
}

/**
 * The milestones in the order the past is read: latest delivery first, and a line whose cells carry
 * no delivery moment stands last — the list never invents a moment to place one. Equals keep the
 * record's own order: the sort is stable, so two lines delivered at the same moment read in record
 * order, exactly as {@link readMilestones} handed them over.
 * @param milestones - The reading at one moment, in record order.
 */
export function byDelivery(milestones: readonly MilestoneReading[]): readonly MilestoneReading[] {
  return [...milestones].sort((left, right) => {
    if (left.completedAt === null || right.completedAt === null) {
      return left.completedAt === right.completedAt ? 0 : left.completedAt === null ? 1 : -1
    }
    return right.completedAt.getTime() - left.completedAt.getTime()
  })
}
