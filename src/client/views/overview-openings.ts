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
  /** Windows still waiting for their first rows within the opening window: drawn open with placeholders instead of flat. */
  readonly provisional: ReadonlySet<string>
  readonly openings: React.RefObject<Map<string, OpeningRecord>>
  readonly openingMarks: TimedMarks
}

function emptyRowIds(reading: OverviewReading): string[] {
  const out: string[] = []
  if (reading.main !== null && reading.main.rows.length === 0) out.push(reading.main.id)
  for (const one of reading.children) {
    if (one.rows.length === 0) out.push(one.id)
  }
  return out
}

export function useOverviewOpenings(options: {
  readonly reading: OverviewReading
  readonly currentIds: ReadonlySet<string>
}): OverviewOpenings {
  const { reading, currentIds } = options
  /* A window's first box is a provisional open one: when the panel opens, session events may still
   * be loading from disk or network, so a window with no rows yet stands open at full capacity with
   * placeholder lines instead of collapsing to a flat bar and expanding later. If the session turns
   * out to have fewer rows (or none after the opening timeout), it shrinks smoothly into place. */
  const openings = React.useRef<Map<string, OpeningRecord>>(new Map())
  /* The windows inside their opening, published as state: the render reads the set, and this
   * layout effect is what re-reads the clock and the deadlines — the drawing never asks
   * `Date.now()` while it draws, so both passes of a double render answer the same beat with the
   * same set. The layout phase keeps the arm on the pane before the paint, exactly where the
   * render wrote it before. */
  const [opening, setOpening] = React.useState<ReadonlySet<string>>(() => new Set<string>(currentIds))
  const [provisional, setProvisional] = React.useState<ReadonlySet<string>>(() => new Set<string>(emptyRowIds(reading)))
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
    const prov: string[] = []
    const deadlines = new Map<string, number>()
    for (const id of currentIds) {
      let held = openings.current.get(id)
      if (held === undefined) {
        held = { at: now }
        openings.current.set(id, held)
      }
      if (held.rowsAt === undefined && (rowsIn.get(id) ?? 0) > 0) held.rowsAt = now
      const isProv = held.rowsAt === undefined && now - held.at < OPENING_MAX_MS
      if (isProv) prov.push(id)
      const isOpen = held.rowsAt === undefined
        ? now - held.at < OPENING_MAX_MS + GROW_SPAN_MS
        : now - held.rowsAt < GROW_SPAN_MS
      if (!isOpen) continue
      open.push(id)
      /* Wake up right when the provisional wait expires (so an empty window shrinks) or when the
       * growth/shrink span ends (so the transition class sheds). */
      const until = held.rowsAt !== undefined
        ? held.rowsAt + GROW_SPAN_MS
        : now - held.at < OPENING_MAX_MS
          ? held.at + OPENING_MAX_MS
          : held.at + OPENING_MAX_MS + GROW_SPAN_MS
      deadlines.set(id, until + OPENING_PAD_MS)
    }
    /* The span running out is what sheds the mark: a class left standing would spend the next
     * change too, and only the opening's growth is allowed to travel. */
    openingMarks.holdUntil(open, (id) => deadlines.get(id) ?? now)
    setOpening((stood) => (sameList([...stood], open) ? stood : new Set<string>(open)))
    setProvisional((stood) => (sameList([...stood], prov) ? stood : new Set<string>(prov)))
  }, [reading, currentIds, openingBeat])
  return { opening, provisional, openings, openingMarks }
}
