/**
 * The overview's motion facts, written once: the spans each mark stands for, the names the
 * registries hold them under, and the identities the cast and its flights are compared by.
 *
 * Every motion station reads its span from here, so a timing change lands in one place and no
 * subject can drift from the mark that says it. The types here are the shapes that cross between
 * the cast, the flights and the hand-over — the one vocabulary their hooks and panes share.
 */
import type { OverviewRow, OverviewWindow } from '../../model/index.ts'
import type { OverviewBox, OverviewLink } from './overview-geom.ts'

/**
 * What one press on a window may do: the map's own two hands (`CardGo`), asked of a session instead
 * of a node — a window *is* a conversation, and whether this machine can open it is the panel's
 * reading (`panel.tsx`), never this drawing's.
 */
export interface WindowGo {
  /** Where the window's conversation goes, or null when this machine cannot open it: a window that stays a drawing. */
  targetOf(session: string): string | null
  open(target: string): void
}

/**
 * A settled row's identity: the record's moment, the row's kind and the call it folds, one string
 * that both the feed's keys and the fresh judgment read, so the two can never disagree about which
 * row is which. A row without a moment (a live tail is not an event of its own) says nothing.
 */
export function rowKeyOf(row: OverviewRow): string {
  return row.at === undefined ? '' : `${row.at}:${row.kind}:${row.callId ?? ''}`
}

/** How long the leave's fold runs, and a breath past it before the page loses the pane. The fold
 * itself lives in the sheet. */
export const LEAVE_SPAN_MS = 380

/** How long the survivors take to reach the numbers the folded window freed. A fold says one window
 * left the set; the room closing up is that same fact seen in the rest of the stage, so it is spent
 * rather than snapped — but only here, on a leave's own account, never on a re-measure. */
export const SETTLE_SPAN_MS = 200

/** How long the entrance runs. The mark is held for exactly this span: an entrance is a beat, and a
 * window that kept the mark would replay its growth every time anything else redrew the stage. */
export const ENTER_SPAN_MS = 260

/** How long a fresh row wears its mark: the entrance's own span, so a beat that lands between two
 * arrivals cannot strip the mark mid-animation. */
export const FRESH_SPAN_MS = 240

/** How long the opening's growth is spent for: a breath past the sheet's own expansion, so a second
 *  batch of rows landing right behind the first belongs to the same growth rather than snapping. */
export const GROW_SPAN_MS = 360

/** How long a window may stand in its provisional box at the longest. A window that never reads a row
 *  is written off after this: what the opening waits for is the panel's own read of the sessions, and
 *  that is over by now — a re-measure after it must never be spent. */
export const OPENING_MAX_MS = 3000

/** How far the opening's shed timer waits past the deadline it was set for: a draw in between sheds
 *  the mark first, so the timer is the backstop that ends the wait, never the thing that cuts the
 *  growth short. */
export const OPENING_PAD_MS = 40

/** The single marks' names in the shared registry: the stage's own arrival, the hand-over's, and the
 *  room closing up when a fold has run. */
export const STAGE_MARK = 'stage'
export const HAND_MARK = 'hand'
export const SETTLE_MARK = 'settle'
/** The closing page's fold in its own registry: one page, one span. */
export const PAST_MARK = 'past'

/**
 * One window of a page the stage is closing: the reading it last drew with and the box it stood in,
 * kept for the fold's span. It is a copy, not a reference to the live maps — those move on with the
 * reading, and a folding page must keep the shape the reader was looking at.
 */
export interface PastPane {
  readonly id: string
  readonly window: OverviewWindow
  readonly box: OverviewBox
  readonly main: boolean
}

/** The shift and the size a window's flight starts at, read once on the joining beat and kept for
 * the entrance's span. */
export interface Flight {
  readonly dx: number
  readonly dy: number
  readonly s: number
}

/** One slot in the column's cast: the window it stands for and the rows it is measured over. */
export interface CastEntry {
  readonly id: string
  readonly rows: number
}

/** One window's opening: when it first stood, and when the rows it waited on landed. */
export interface OpeningRecord {
  readonly at: number
  rowsAt?: number
}

/** A tie from a dispatch row to the window it opened. */
export interface OverviewTie {
  readonly id: string
  readonly link: OverviewLink
}

/** How one cast's entry is compared with another list's: the id the window stands at and the rows it
 *  was drawn with, which is the whole of what a cast entry says. */
export function sameCastRow(
  one: { readonly id: string; readonly rows: number },
  other: { readonly id: string; readonly rows: number },
): boolean {
  return one.id === other.id && one.rows === other.rows
}
