/**
 * The list's groups: the record's own lines, each read whole.
 *
 * The list is the ledger the reader falls back to when the map is too much, so it is organised the
 * way the work itself is — one section per line, the lines still in play on top in the record's own
 * order, the delivered lines after in the order the past is read (`byDelivery`), and the cells no
 * line owns in one trailing section. This is the same order the map's lens reads its rows in
 * (`lensRowsOf`), so the two drawings name the lines in one order and never disagree about which
 * line is where. A line with no cell draws no section: an empty box would be furniture, not a
 * reading.
 *
 * Within a section the cells stand in the model's own triage order (`rankOf`: a person's wait
 * first, then what a line is on, what may start, what still owes a prerequisite, and only then what
 * has settled). The sort is stable, so cells of one rank keep the record's order and two opens of
 * the same record read identically.
 *
 * A cell two lines both color in is two lines' cell: it stands in each line's section, and the row
 * it wears there is the same reading either way. `belongsTo` is the one ownership answer — the
 * explicit subgraphs plus the line holding the cell now — never a second judgment made here.
 *
 * The fold's default is the section's own reading, stated once here so the drawing only consumes
 * it: the record's past (an archived line) is folded until asked, the work in hand is open, and the
 * trailing section of cells no line owns follows its own work — folded only once nothing in it is
 * still owed.
 */
import type { CycleReading, NodeReading, ProjectReading } from '../model/index.ts'
import { belongsTo, byDelivery, rankOf, readMilestones } from '../model/index.ts'

/** One section of the list: a line's cells, or the cells no line owns. */
export interface DetailGroup {
  /** The line this section reads; `null` for the trailing section of cells no line colors in or holds. */
  readonly cycle: CycleReading | null
  /** The section's cells: the triage order first, the record's own order within one rank. */
  readonly nodes: readonly NodeReading[]
  /**
   * Whether this section is the record's past and so stands folded until the reader asks: an
   * archived line, or an orphan section none of whose cells is still owed.
   */
  readonly folded: boolean
  /** The archived line's last delivery; `null` when the section has no delivery to name. */
  readonly deliveredAt: Date | null
}

/**
 * The list's sections, in the order the reader meets them: the lines still in play in the record's
 * own order, then the delivered lines newest delivery first, then — when any cell is left that no
 * drawn line claims — one trailing section for them. Under a scope it is the same walk with the
 * scope's cells only, so the one line a reader asked for is the one section the page holds.
 * @param project - The reading at one moment; its cycles and cells are the whole input.
 * @param scope - The line to collect for; `null` for the whole workspace.
 */
export function detailGroupsOf(project: ProjectReading, scope: string | null): readonly DetailGroup[] {
  const inScope = (node: NodeReading): boolean => scope === null || belongsTo(node, scope)
  const byRank = (nodes: readonly NodeReading[]): readonly NodeReading[] =>
    [...nodes].sort((left, right) => rankOf(left) - rankOf(right))

  /* The delivered lines, in the order the past is read — the same list the lens rows read, so a
   * line the map can focus is a line the list can name, in the same place in both orders. */
  const delivered = byDelivery(readMilestones(project))
  const deliveredAt = new Map(delivered.map((milestone) => [milestone.cycleId, milestone.completedAt]))
  const ordered: readonly CycleReading[] = [
    ...project.cycles.filter((cycle) => cycle.state !== 'archived'),
    ...delivered.flatMap((milestone) => {
      const cycle = project.cycleById[milestone.cycleId]
      return cycle === undefined ? [] : [cycle]
    }),
  ]

  /* Every cell a drawn line claims, taken once: what is left after the walk is the trailing
   * section, whatever its ownership words say — a cell whose only line is not on this record is
   * still work the reader must be able to find, and the ledger is where it lands. */
  const claimed = new Set<string>()
  for (const cycle of ordered) {
    for (const node of project.nodes) {
      if (belongsTo(node, cycle.id)) claimed.add(node.id)
    }
  }

  const groups: DetailGroup[] = []
  for (const cycle of ordered) {
    const nodes = byRank(project.nodes.filter((node) => belongsTo(node, cycle.id) && inScope(node)))
    if (nodes.length === 0) continue
    groups.push({
      cycle,
      nodes,
      folded: cycle.state === 'archived',
      deliveredAt: deliveredAt.get(cycle.id) ?? null,
    })
  }

  const orphans = byRank(project.nodes.filter((node) => !claimed.has(node.id) && inScope(node)))
  if (orphans.length > 0) {
    groups.push({
      cycle: null,
      nodes: orphans,
      folded: orphans.every((node) => node.state === 'completed'),
      deliveredAt: null,
    })
  }
  return groups
}
