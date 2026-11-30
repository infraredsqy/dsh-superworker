/**
 * What a press on a promotion's own association points at, and where the overview can seat it.
 *
 * A promotion records what the spark became — a node id or a cycle name, the
 * caller's word stored verbatim (`packages/superworker-core/plugins/spark/`).
 * Whether that word is still one of this record's own is a reading: the pane
 * offers the jump only while the record can seat it, and a stale association
 * stays the static text it always was, never a press that lands nowhere.
 *
 * A word that names both is decided once, here: the node wins, because a
 * promoted association that happens to spell a line's id the same as a cell's
 * is far likelier to be the cell — node ids are the record's minted
 * addresses, line ids the reader's own words.
 *
 * The same two answers are what the achievements page hands the overview when a
 * delivered entry asks to see its own topology: one line to focus, read on the
 * overview's map. So the type is named for the ask rather than for the one pane
 * that happens to make it.
 */
import type { ProjectReading } from '../model/index.ts'
import { ownersOf, readMilestones } from '../model/index.ts'
import { foldMilestones } from './map-layout.ts'

/** What a press asks the overview to read: one cell, or one line. */
export type JumpTarget =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'cycle'; readonly id: string }

/**
 * Which of the overview's drawings can seat the ask right now: the map, or the delivered past.
 *
 * The map's own fold is the judge — the same one the board draws with — so a landing here and what
 * the map really draws can never disagree. The map stands on the work still in play, so a cell a
 * delivered phase swallowed, and a line with nothing left on the drawing, seat nowhere there: they
 * land on the achievements drawing instead, where what the promotion became still stands.
 */
export type JumpLanding = 'map' | 'milestones'

/**
 * Whether the overview's map can seat this ask as something it draws, read at this moment.
 *
 * A cell must still be drawn as its own card, and a line must still hold one of the map's cells.
 * The map stands on the work still in play, so a cell a delivered phase swallowed, and a line with
 * nothing left on that page, land on the achievements drawing instead — where what the promotion
 * became still stands.
 * @param project - The reading at one moment.
 * @param target - The association's own word, already resolved to the record.
 */
export function sparkLandingOf(project: ProjectReading, target: JumpTarget): JumpLanding {
  const fold = foldMilestones({
    nodes: project.nodes,
    edges: project.graph.edges,
    milestones: readMilestones(project),
    show: false,
  })
  if (target.kind === 'node') return fold.nodes.some((node) => node.id === target.id) ? 'map' : 'milestones'
  return fold.nodes.some((node) => ownersOf(node).includes(target.id)) ? 'map' : 'milestones'
}

/** Which of the two the association names in this record; `null` when it names neither. */
export function sparkTargetOf(project: ProjectReading, promotedTo: string): JumpTarget | null {
  if (project.nodeById[promotedTo] !== undefined) return { kind: 'node', id: promotedTo }
  if (project.cycleById[promotedTo] !== undefined) return { kind: 'cycle', id: promotedTo }
  return null
}
