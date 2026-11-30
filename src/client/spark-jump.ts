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
 * that happens to make it. Whichever of the two the record can seat, the map can
 * read: a line ask lands as that line's scope, a cell ask as its line's scope
 * with the cell in focus — the lens draws a picked line whole whatever its state.
 */
import type { ProjectReading } from '../model/index.ts'

/** What a press asks the overview to read: one cell, or one line. */
export type JumpTarget =
  | { readonly kind: 'node'; readonly id: string }
  | { readonly kind: 'cycle'; readonly id: string }

/** Which of the two the association names in this record; `null` when it names neither. */
export function sparkTargetOf(project: ProjectReading, promotedTo: string): JumpTarget | null {
  if (project.nodeById[promotedTo] !== undefined) return { kind: 'node', id: promotedTo }
  if (project.cycleById[promotedTo] !== undefined) return { kind: 'cycle', id: promotedTo }
  return null
}
