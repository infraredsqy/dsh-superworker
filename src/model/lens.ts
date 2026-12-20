/**
 * The map's lens readings: which cells stand on the page at one lens, which lines the lens list
 * names and how many cells each draws, and which cells the page carries without standing on.
 *
 * Pure record readings — no DOM, no drawing: the same input always gives the same answer, and the
 * client's drawing arithmetic (`map-layout.ts`) consumes them. The list's sections read the lines
 * in this same order, so the two drawings never disagree about which line is where.
 */
import type { CycleReading, NodeReading, ProjectReading } from './contract.ts'
import { byDelivery, readMilestones } from './milestones.ts'
import { belongsTo, isAdrift, ownersOf } from './reading.ts'

/**
 * The two base lenses, as the reader names them: "recent" keeps the page on the work still moving
 * (or, once nothing is, on what was delivered last), "all" takes the record whole. The base is
 * remembered in the browser tab like the tab is; which single line is picked is the pane's own
 * state and is never remembered.
 */
export type LensBase = 'recent' | 'all'

/**
 * How many cards the recent lens draws once everything is delivered: the delivered lines are walked
 * back, newest first, until about this many cards stand on the page. A budget on what one page
 * draws, not on what it can read — "all" is one press away in the lens.
 */
export const RECENT_BUDGET = 30

/**
 * Which cells stand on the page at one lens.
 *
 * A picked line is answered first, and whole: every cell it colors in or holds is here, whatever
 * its state — a lens that dropped half of the line it was asked for would be no read. A line the
 * record wrote no `nodes` set for (an older delivered line that states its cells by the `path[]`
 * it walked) is read off the milestones' own attribution, the same reading the achievements card
 * is built on, so it still draws whole.
 *
 * With no line picked, "all" is the record as it stands. "Recent" is the day's work: while
 * anything is still moving — a line not archived, or an adrift cell that has not come out — the
 * page is exactly that work. A line in play that colors nothing in and holds nothing is no day's
 * work: it falls to the delivered walk below rather than standing an empty page.
 *
 * Once everything is delivered, the page walks back through the delivered lines, newest delivery
 * first, taking each line whole until {@link RECENT_BUDGET} is met. The newest line is always
 * taken, and a line is never cut in half: half a pipeline's drawing says nothing about its shape.
 * Cells no line owns stay off the page — "all" is where they are looked for.
 */
export function lensNodesOf(project: ProjectReading, base: LensBase, scope: string | null): readonly NodeReading[] {
  if (scope !== null) {
    const owned = project.nodes.filter((node) => belongsTo(node, scope))
    if (owned.length > 0) return owned
    const milestone = readMilestones(project).find((one) => one.cycleId === scope)
    if (milestone === undefined) return []
    const stood = new Set(milestone.nodeIds)
    return project.nodes.filter((node) => stood.has(node.id))
  }
  if (base === 'all') return project.nodes

  const open = project.cycles.filter((cycle) => cycle.state !== 'archived')
  const adrift = project.nodes.filter((node) => isAdrift(node))
  if (open.length > 0 || adrift.length > 0) {
    const lines = new Set(open.map((cycle) => cycle.id))
    const moving = project.nodes.filter((node) =>
      node.ownedBy.some((id) => lines.has(id))
      || node.heldBy.some((id) => lines.has(id))
      || isAdrift(node))
    if (moving.length > 0) return moving
  }
  const kept = new Set<string>()
  let count = 0
  for (const milestone of byDelivery(readMilestones(project))) {
    if (kept.size > 0 && count + milestone.count > RECENT_BUDGET) break
    for (const id of milestone.nodeIds) kept.add(id)
    count += milestone.count
  }
  return project.nodes.filter((node) => kept.has(node.id))
}

/**
 * The lines in the order the page reads them: the lines still in play in the record's own order,
 * then the delivered ones, newest delivery first. The lens list and the ledger's sections read
 * their lines in this one order, so the two drawings never disagree about which line is where.
 */
export function lensCyclesOf(project: ProjectReading): readonly CycleReading[] {
  return [
    ...project.cycles.filter((cycle) => cycle.state !== 'archived'),
    ...byDelivery(readMilestones(project)).flatMap((milestone) => {
      const cycle = project.cycleById[milestone.cycleId]
      return cycle === undefined ? [] : [cycle]
    }),
  ]
}

/**
 * The lens list's rows, in the order the page reads them: the lines still in play first, in the
 * record's own order, then the delivered ones, newest delivery first.
 */
export function lensRowsOf(project: ProjectReading): readonly {
  readonly cycle: CycleReading
  /** How many cells focusing this line draws: the same answer `lensNodesOf` gives for it. */
  readonly count: number
}[] {
  const count = new Map<string, number>()
  for (const node of project.nodes) {
    for (const owner of ownersOf(node)) count.set(owner, (count.get(owner) ?? 0) + 1)
  }
  /* A line the record wrote no coloring for owns no cell by `ownersOf`'s read: its count is the
   * milestone's own attribution — the same answer the lens draws for the line's scope. Only an
   * archived line lands on this fallback: the fold names no line still in play. */
  const folded = new Map(readMilestones(project).map((milestone) => [milestone.cycleId, milestone.count]))
  const row = (cycle: CycleReading): { readonly cycle: CycleReading; readonly count: number } =>
    ({ cycle, count: count.get(cycle.id) ?? folded.get(cycle.id) ?? 0 })
  return lensCyclesOf(project).map(row).filter((one) => one.count > 0)
}

/**
 * The cards the page draws but does not stand on: what "all" holds and "recent" leaves out.
 *
 * The reading is "recent"'s own answer, whatever lens the page is on: which cells the day stands on
 * is a fact of the record, so a card does not change rank when the reader presses "all" — the wider
 * lens draws the cards the narrow one leaves out, and those must not take the page's attention.
 *
 * Two cards are never behind the day: a gate, because a cell that wants a person wants one wherever
 * it stands; and nothing at all under a picked line, because the reader asked for that line whole,
 * its finished cells included.
 */
export function behindOf(project: ProjectReading, scope: string | null): ReadonlySet<string> {
  if (scope !== null) return new Set()
  const day = new Set(lensNodesOf(project, 'recent', null).map((node) => node.id))
  const behind = new Set<string>()
  for (const node of project.nodes) {
    if (day.has(node.id) || node.gate !== null) continue
    behind.add(node.id)
  }
  return behind
}
