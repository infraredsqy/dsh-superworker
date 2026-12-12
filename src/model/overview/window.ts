/**
 * One window, built: the title, the two engine readings, the span it has run and
 * the rows it draws — off this reading's own index, never a second scan.
 *
 * What a window *is* is {@link OverviewWindow}'s; what it *means* is the state
 * judgment's (`state.ts`). This file only draws the box: a session's row as the
 * list holds it, its node, its derived moments and its fold, laid out as the one
 * shape the drawing reads.
 */
import { asRecord, field, secondsBetween, text } from '../fields.ts'
import type { OverviewEvent, OverviewRow } from '../overview-fold.ts'
import { capped, liveRowsOf } from '../overview-fold.ts'
import type { SuperworkerNode } from '../records.ts'
import type { OverviewJudgement } from './judgement.ts'
import { nodeIdOf } from './judgement.ts'
import type { ChildLinks, SessionDerived } from './per-session.ts'
import { derivedIn } from './per-session.ts'
import type { OverviewSessionRow, OverviewWindow } from './types.ts'

/**
 * The engine's weight word for light (`NodeWeight`, packages/superworker-core/src/types.ts:
 * "`light` is implemented by the conductor alone; `standard` takes the standard path. A
 * missing key means standard"). Only a written `light` ever lands on disk — the engine
 * writes standard back by taking the key off — so a node whose word is absent, or spells
 * anything else, is standard. This constant quotes that one word; the judgment stays the
 * engine's and is not re-derived here.
 */
const WEIGHT_LIGHT = 'light'

/**
 * The engine's own default mode word (`NodeMode`, packages/superworker-core/src/types.ts:
 * `auto` opens the next node by itself; the read side folds a missing key to `auto`).
 * Quoted, not re-written: when the engine's default moves, this is the line to move with it.
 */
const MODE_UNWRITTEN = 'auto'

/** The engine's own reading of weight: only `light` ever lands on disk, so anything unwritten or other is standard. */
function weightOf(node: SuperworkerNode | undefined): 'light' | 'standard' | null {
  if (node === undefined) return null
  return text(node.weight) === WEIGHT_LIGHT ? 'light' : 'standard'
}

function modeOf(node: SuperworkerNode | undefined): string | null {
  if (node === undefined) return null
  return text(node.mode) ?? MODE_UNWRITTEN
}

/**
 * The name the dispatching call gave a conversation, off DSH's own `subagent` projection of its log:
 * the `label` that call wrote for display — the sentence DSH's own subagent list prints as the
 * child's own line, and the one word every dispatch result names it by.
 *
 * A title is a name. The list's `displayTitle` is not one for a dispatched conversation: it is the
 * conversation's first prompt line, so a dispatch that opens with "read <path>, do as it says" is
 * titled with a path cut off mid-way — the one thing on the stage that says nothing about what the
 * window is.
 * The dispatcher's label is the same fact the dispatch row itself carries, so the seat and the row
 * that opened it read as one.
 *
 * Absent for a conversation nobody dispatched — a step of the line is named by its node, and wins
 * ahead of this — and for one whose projections have not been read yet, which keeps the list's own
 * label rather than an invented one.
 */
function dispatchLabelOf(row: OverviewSessionRow): string | null {
  const subagent = asRecord(asRecord(row.projectionValues)?.subagent)
  const label = text(subagent?.label)?.trim()
  return label === undefined || label.length === 0 ? null : label
}

function titleOf(row: OverviewSessionRow, node: SuperworkerNode | undefined): string | null {
  return text(node?.title) ?? dispatchLabelOf(row) ?? text(row.displayTitle) ?? null
}

function windowOf(
  id: string,
  row: OverviewSessionRow,
  node: SuperworkerNode | undefined,
  derived: SessionDerived,
  folded: readonly OverviewRow[],
  capacity: unknown,
  live: readonly OverviewEvent[] | undefined,
  at: Date | null,
): OverviewWindow {
  const startedAt = derived.startedAt
  return {
    id,
    title: titleOf(row, node),
    weight: weightOf(node),
    mode: modeOf(node),
    ...field('insertedBy', text(node?.inserted_by)),
    startedAt,
    /* A leg that is still moving is measured to the moment this reading was taken; one that stopped
       is measured to its own last word. Either way the number is a span this reading states, never a
       clock the drawing reads for itself. */
    elapsedSeconds: secondsBetween(startedAt, row.running === true ? at : derived.endedAt),
    /* The settled rows stand first in their existing shape; the streaming
       step's tails hang after them — at most two, and gone again once the
       step's message lands among the settled rows. */
    rows: [...capped(folded, capacity), ...liveRowsOf(live)],
  }
}

/**
 * What one window's building reads this reading: the list's rows, the record's
 * packet and the nodes' records verbatim, the room cut, the live chunks, the
 * moment, the per-session event index, and the once-per-session fold.
 */
export interface WindowContext {
  readonly rows: Readonly<Record<string, OverviewSessionRow>>
  /** The snapshot's parent links, scanned once by the reading and never re-read by a window. */
  readonly links: ChildLinks
  readonly judgement: OverviewJudgement | undefined
  readonly nodes: Readonly<Record<string, SuperworkerNode>> | undefined
  readonly capacity: unknown
  readonly live: Readonly<Record<string, readonly OverviewEvent[]>> | undefined
  readonly at: Date | null
  readonly derived: Readonly<Record<string, SessionDerived>>
  readonly folded: (id: string) => readonly OverviewRow[]
}

/**
 * The node a session works, read off this reading's own nodes: none, when the
 * packet names no node for it.
 */
function nodeForOf(
  id: string,
  judgement: OverviewJudgement | undefined,
  nodes: Readonly<Record<string, SuperworkerNode>> | undefined,
): SuperworkerNode | undefined {
  const node = nodeIdOf(judgement, id)
  return node === undefined ? undefined : nodes?.[node]
}

/** One session's window, off this reading's stock: its row as the list holds it, its node, its derived moments, its fold. */
export function windowFor(id: string, stock: WindowContext): OverviewWindow {
  return windowOf(
    id,
    stock.rows[id] ?? { id },
    nodeForOf(id, stock.judgement, stock.nodes),
    derivedIn(stock.derived, id),
    stock.folded(id),
    stock.capacity,
    stock.live?.[id],
    stock.at,
  )
}
