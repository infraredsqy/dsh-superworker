/**
 * What a promoted spark's association points at, read against the record at
 * hand.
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
 */
import type { ProjectReading } from '../model/index.ts'
import { ownersOf, readMilestones } from '../model/index.ts'
import { foldMilestones } from './map-layout.ts'

/** Where a promoted spark's association leads: one cell, or one line. */
export type SparkTarget =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'cycle'; readonly id: string }

/** Where a promoted spark's association can land right now: the board's map, or the milestones page. */
export type SparkLanding = 'board' | 'milestones'

/**
 * Whether the board can seat this ask as a card its map draws, read at this moment under this
 * milestone switch. The map's own fold is the judge — the same one the scope control asks — so a
 * landing here and a scope row there can never disagree: a cell must still be drawn as its own
 * card, and a line must still hold something of the drawing, its own cells or the milestone card
 * standing in for them. A line the switch took off the page, and a cell folded into its phase's
 * card, seat nowhere on the map; they land on the milestones page, where what they became still
 * stands.
 */
export function sparkLandingOf(project: ProjectReading, target: SparkTarget, show: boolean): SparkLanding {
  const fold = foldMilestones({
    nodes: project.nodes,
    edges: project.graph.edges,
    milestones: readMilestones(project),
    show,
  })
  if (target.kind === 'node') return fold.nodes.some((node) => node.id === target.id) ? 'board' : 'milestones'
  const seated = fold.cards.some((card) => card.cycleId === target.id)
    || fold.nodes.some((node) => ownersOf(node).includes(target.id))
  return seated ? 'board' : 'milestones'
}

/** Which of the two the association names in this record; `null` when it names neither. */
export function sparkTargetOf(project: ProjectReading, promotedTo: string): SparkTarget | null {
  if (project.nodeById[promotedTo] !== undefined) return { kind: 'node', id: promotedTo }
  if (project.cycleById[promotedTo] !== undefined) return { kind: 'cycle', id: promotedTo }
  return null
}
