/**
 * The overview's opening fact: a window's first box is provisional, measured over no rows, and it
 * reaches its real numbers a beat later. The mark covers that growth from the first beat the window
 * stands until the rows it waited for have landed and their growth has had its span — the one box
 * change after the stage's own arrival that is spent on the way rather than snapped.
 */
import * as React from 'react'
import type { OverviewReading } from '../../model/index.ts'
import { useTimedMarks, type TimedMarks } from './timed-marks.ts'
import { sameList } from '../shared/store.ts'
import { GROW_SPAN_MS, OPENING_MAX_MS, OPENING_PAD_MS, type OpeningRecord } from './overview-motion.ts'

export interface OverviewOpenings {
  readonly opening: ReadonlySet<string>
  readonly openings: React.RefObject<Map<string, OpeningRecord>>
  readonly openingMarks: TimedMarks
}

export function useOverviewOpenings(options: {
  readonly reading: OverviewReading
  readonly currentIds: ReadonlySet<string>
}): OverviewOpenings {
  const { reading, currentIds } = options
  /* A window's first box is a provisional one. The rows that fill it are its own conversation's, and
   * the pane cannot read them until the session windows are held open — so every window first stands
   * measured over nothing, a title line, and reaches its real numbers a beat later. That growth is
   * the one box change worth spending on the way: the panel opens with its windows expanding into
   * place instead of snapping from a flat bar to a full one (the sheet's own note says why only this
   * one bit of travel is allowed).
   *
   * So the mark covers a window's **opening**: it is on from the first beat the window stands, and it
   * stays until the rows it was waiting for have landed and their growth has had its span — a breath
   * past that, and the pane is drawn by the geometry alone, exactly like every window after its
   * opening. The arm has to be on the pane *before* the change it is there for: a commit that grows
   * the box with nothing to travel from is the jump this is here to end. A window that never reads a
   * row keeps the arm only as long as the opening could plausibly last, so a re-measure later is
   * never spent. */
  const openings = React.useRef<Map<string, OpeningRecord>>(new Map())
  /* The windows inside their opening, published as state: the render reads the set, and this
   * layout effect is what re-reads the clock and the deadlines — the drawing never asks
   * `Date.now()` while it draws, so both passes of a double render answer the same beat with the
   * same set. The layout phase keeps the arm on the pane before the paint, exactly where the
   * render wrote it before. */
  const [opening, setOpening] = React.useState<ReadonlySet<string>>(() => new Set<string>())
  /* An opening's shed is its timer's own: the expiry bumps this beat, the effect re-reads the
   * deadlines, and the redraw that drops the expired marks is the one that recomputed them. */
  const [openingBeat, setOpeningBeat] = React.useState(0)
  const openingMarks = useTimedMarks(() => setOpeningBeat((beat) => beat + 1))
  React.useLayoutEffect(() => {
    const rowsIn = new Map<string, number>()
    if (reading.main !== null) rowsIn.set(reading.main.id, reading.main.rows.length)
    for (const one of reading.children) rowsIn.set(one.id, one.rows.length)
    const now = Date.now()
    const open: string[] = []
    const deadlines = new Map<string, number>()
    for (const id of currentIds) {
      let held = openings.current.get(id)
      if (held === undefined) {
        held = { at: now }
        openings.current.set(id, held)
      }
      if (held.rowsAt === undefined && (rowsIn.get(id) ?? 0) > 0) held.rowsAt = now
      if (held.rowsAt === undefined ? now - held.at >= OPENING_MAX_MS : now - held.rowsAt >= GROW_SPAN_MS) continue
      open.push(id)
      /* The rows landing is what shortens this window's deadline, so the wait is re-read from the
       * deadline it was set for rather than only when there is none: a stale 3s wait would hold the
       * mark long past the opening and spend a re-measure the reader did not ask for. The deadline
       * carries the pad on it — a re-arm naming the waited-on moment idles, so a redraw under the
       * opening cannot restart the growth's span. */
      deadlines.set(id, (held.rowsAt === undefined ? held.at + OPENING_MAX_MS : held.rowsAt + GROW_SPAN_MS) + OPENING_PAD_MS)
    }
    /* The span running out is what sheds the mark: a class left standing would spend the next
     * change too, and only the opening's growth is allowed to travel. */
    openingMarks.holdUntil(open, (id) => deadlines.get(id) ?? now)
    setOpening((stood) => (sameList([...stood], open) ? stood : new Set<string>(open)))
  }, [reading, currentIds, openingBeat])
  return { opening, openings, openingMarks }
}
