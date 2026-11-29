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

/** Where a promoted spark's association leads: one cell, or one line. */
export type SparkTarget =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'cycle'; readonly id: string }

/** Which of the two the association names in this record; `null` when it names neither. */
export function sparkTargetOf(project: ProjectReading, promotedTo: string): SparkTarget | null {
  if (project.nodeById[promotedTo] !== undefined) return { kind: 'node', id: promotedTo }
  if (project.cycleById[promotedTo] !== undefined) return { kind: 'cycle', id: promotedTo }
  return null
}
