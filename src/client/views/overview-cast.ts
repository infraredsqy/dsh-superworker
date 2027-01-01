/**
 * The overview's cast fact: which windows the stage holds, which just left (kept for their fold's
 * span), and the column's order and boxes measured over them. The drawing reads these facts; the
 * done-pass below publishes the beat's box and window refs and advances the previous-cast memory
 * after the commit.
 */
import * as React from 'react'
import type { BriefRow, OverviewReading, OverviewWindow } from '../../model/index.ts'
import { briefRowsOf } from '../../model/index.ts'
import {
  READING_CAPACITY,
  layoutOverview,
  layoutSpill,
  type OverviewBox,
  type OverviewPlacement,
  type OverviewSpill,
  type StageSize,
} from './overview-geom.ts'
import type { OverviewMode } from '../seams/prefs.ts'
import { useTimedMarks, type TimedMarks } from './timed-marks.ts'
import { sameList, withoutKey } from '../shared/store.ts'
import {
  ENTER_SPAN_MS,
  LEAVE_SPAN_MS,
  SETTLE_MARK,
  SETTLE_SPAN_MS,
  sameCastRow,
  type CastEntry,
  type OpeningRecord,
} from './overview-motion.ts'

/** No concise lines at all: what the pane holds while the full drawing is in front. One frozen map,
 *  so the switch between the two drawings is one comparison and the memos below keep their identity. */
const NO_BRIEF: ReadonlyMap<string, readonly BriefRow[]> = new Map()

export interface OverviewCast {
  readonly brief: ReadonlyMap<string, readonly BriefRow[]>
  readonly linesOf: (window: OverviewWindow) => readonly BriefRow[] | null
  readonly mainRows: number
  readonly currentIds: ReadonlySet<string>
  readonly mainId: string | undefined
  readonly arrivedOnce: React.RefObject<Set<string>>
  readonly heldIds: ReadonlySet<string>
  readonly heldMain: string | undefined
  readonly leaving: TimedMarks
  readonly boxesRef: React.RefObject<Map<string, OverviewBox>>
  readonly windowsRef: React.RefObject<Map<string, OverviewWindow>>
  readonly swappedMain: boolean
  readonly castBefore: readonly CastEntry[]
  readonly mainBefore: string | undefined
  readonly gone: readonly string[]
  readonly leavingIds: readonly string[]
  readonly arrivedNow: readonly string[]
  readonly cast: readonly CastEntry[]
  readonly placement: OverviewPlacement
  readonly boxOf: (id: string) => OverviewBox | undefined
  readonly spill: OverviewSpill | undefined
  readonly settling: boolean
  readonly setHeldIds: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>
  readonly setHeldMain: React.Dispatch<React.SetStateAction<string | undefined>>
}

/**
 * The cast over the reading of one moment: the concise drawing's lines, the rows each window is
 * measured over, the ids the previous beat held, and the leave mark a vanished window keeps for its
 * fold's span. The diff is read during the render (`arrivedNow`, `leavingIds`) and the previous
 * beat's ids advance after the commit; the two are never asked to be the same thing.
 */
export function useOverviewCast(options: {
  readonly reading: OverviewReading
  /** The children this page draws; a child on another page is not on this stage. */
  readonly children: readonly OverviewWindow[]
  /** How many children the reading holds in all — the pager counts these, not only this page's. */
  readonly childTotal: number
  readonly mode: OverviewMode
  readonly stage: StageSize
  readonly marks: TimedMarks
  readonly currentIds: ReadonlySet<string>
  readonly provisional: ReadonlySet<string>
}): OverviewCast {
  const { reading, children: shown, childTotal, mode, stage, marks, currentIds, provisional } = options
  /* The concise drawing's lines, per window, off the very rows the full drawing draws: folded once
   * per beat, and the switch picks which list is counted. `running` is the window's own liveness — a
   * conversation that stopped has no open step, so its last line says what it did rather than what it
   * is on. The fold is the model's (`briefRowsOf`), so both drawings read one reading and this pane
   * only decides which one it stands in front. */
  const brief = React.useMemo((): ReadonlyMap<string, readonly BriefRow[]> => {
    if (mode !== 'brief') return NO_BRIEF
    const out = new Map<string, readonly BriefRow[]>()
    for (const one of [reading.main, ...shown]) {
      if (one === null) continue
      out.set(one.id, briefRowsOf({ rows: one.rows, running: one.settled !== true }))
    }
    return out
  }, [reading, mode])

  /* How many lines each window the reading holds is drawn with — the number every box is measured
   * over. The geometry reads row counts and nothing else, so the concise drawing needs no new layout:
   * a step that fits in one line is a window one line tall. */
  const drawn = React.useMemo((): ReadonlyMap<string, number> => {
    const out = new Map<string, number>()
    for (const one of [reading.main, ...shown]) {
      if (one === null) continue
      if (provisional.has(one.id) && one.rows.length === 0) {
        out.set(one.id, READING_CAPACITY)
      } else {
        out.set(one.id, mode === 'brief' ? (brief.get(one.id)?.length ?? one.rows.length) : one.rows.length)
      }
    }
    return out
  }, [reading, brief, mode, provisional])

  /** The lines one window is drawn with, or null when it is drawn whole. A window the reading has
   *  dropped is folded here: it is still on the stage for its fold's span, and a pane that changed
   *  drawing halfway out is the one thing the leave animation may never show. */
  const linesOf = React.useCallback((window: OverviewWindow): readonly BriefRow[] | null => {
    if (mode !== 'brief') return null
    return brief.get(window.id) ?? briefRowsOf({ rows: window.rows, running: window.settled !== true })
  }, [mode, brief])

  const mainRows = reading.main === null ? 0 : (drawn.get(reading.main.id) ?? reading.main.rows.length)

  /* The conversation this pane is about. A different one on a later beat is not a set that lost a
   * window: the whole cast is another one, every pane stands for something else now. Nothing is held
   * to fold there — a fold says "one window left this set", and no such window left; without this the
   * switch played every old pane's fold at once, which is the contraction a reader saw. */
  const mainId = reading.main?.id

  /* The windows that have already arrived on this stage. An entrance is played for a window's
   * arrival, and a window that is still standing has already arrived: a reading that drops it for a
   * beat — the session list's two projections disagreeing about a child's running bit while its
   * scope is being made, a seat falling out of the five-window cap and back — is no second arrival,
   * and playing one said the window had just come when the reader was still looking at it. The name
   * leaves this set when the window's fold has run, which is the moment the stage really lost it;
   * the beat's own effect records the arrival after the commit, and the render reads the set as the
   * previous beat left it — the answer the entrance's first frame needs. */
  const arrivedOnce = React.useRef<Set<string>>(new Set())
  /* The ids and the subject the previous beat drew with, held in state: the render reads them as
   * they stand and diffs them against this beat's reading, and the effect below advances them after
   * the commit. Both passes of a double render read the same previous beat, so the difference is
   * the difference — not whatever the first pass happened to note. */
  const [heldIds, setHeldIds] = React.useState<ReadonlySet<string>>(() => currentIds)
  const [heldMain, setHeldMain] = React.useState<string | undefined>(() => mainId)
  /* The row counts of the windows that have just left, read off their frozen readings at the beat
   * they left: a held slot the previous cast never named — a window that arrived while an earlier
   * fold was already in flight, and left before the stage drew a foldless beat again — measures the
   * column from these. The layout effect at the cast fills them before the paint, so the fold's
   * first frame never re-measures without the slot. */
  const [heldRows, setHeldRows] = React.useState<ReadonlyMap<string, number>>(() => new Map())

  /* Leave: the ids that vanished keep their last box for the leave's span, then the page loses them.
   * The comparison is the previous beat's ids (state, above) against this one's: the drawing reads
   * state, and the beat's effect advances it — they are never asked to be the same thing.
   *
   * The same diff says which windows arrived, which is what an entrance is played for — and that one
   * is read during the render, not published from here (the note at `arrivedNow` says why). The
   * entrance needs no state of its own: its mark lives in `joined`, and the registry is what takes
   * the mark away when the span has run. */
  const leaving = useTimedMarks((id) => {
    /* The fold has run: the stage has really lost this window, so a later return is a new arrival
     * and may fly again. The room closing up is that same fact seen in the rest of the stage, raised
     * in the same breath as the removal — the render that hands out the freed boxes carries the
     * mark, so the close-up spends on the way rather than snapping after it. */
    arrivedOnce.current.delete(id)
    setHeldRows((stood) => withoutKey(stood, id))
    marks.hold([SETTLE_MARK], SETTLE_SPAN_MS)
  })

  /* The order the column last drew with no fold in flight: what a held window's slot is read from,
   * and — on a hand-over — the page the stage is closing. Declared here, above the drawing's own
   * beats, because that page has to be readable on the very render the stage moves. It lives in
   * state, and the layout effect at the cast is what writes it after the commit — the render reads
   * the cast the previous beat drew with, and the cast it just drew becomes the next render's
   * previous one. */
  const [castOrder, setCastOrder] = React.useState<readonly CastEntry[]>([])
  /* The cast and the subject the stage drew with before this render: the render reads them as the
   * previous page, and the beat's effect below advances them after the commit. */
  const castBefore = castOrder
  const mainBefore = heldMain

  /* The last box and the last reading each id drew from: what a leaving pane has to draw with.
   * Written by the layout effect at the cast, after the commit — the render reads whatever the
   * previous beat left, which is exactly what its diffs and its folding pages are owed. */
  const boxesRef = React.useRef<Map<string, OverviewBox>>(new Map())
  const windowsRef = React.useRef<Map<string, OverviewWindow>>(new Map())

  /* Whether the stage's subject changed under this render: another conversation on the stage is
   * another cast, not a set that lost a window. A person's pick and a changed seat keep the instant
   * swap — those are asks, and a page a reader did not ask for is not closed under their hand. */
  const swappedMain = heldMain !== mainId

  /* The windows that left on THIS beat, read during render rather than from the leave state.
   *
   * `heldIds` is advanced inside the effect below, so at this point it still names the previous beat:
   * the difference is exactly the windows the reading just dropped. Waiting for the effect to publish
   * the same fact would give one painted frame in which the column had already re-measured without
   * the folding window — the pane would blink out, the survivors would jump, and the fold would then
   * play in a room that had already moved. Reading it here means the very first render after the
   * reading changes already holds the slot, so no such frame is ever painted. The memo keeps the
   * answer stable across a beat's redraws: same previous beat, same difference, same array.
   *
   * A **changed main window** is asked first: another conversation on the stage is another cast, not
   * a set that lost a window, so nothing this beat is gone — every pane of the old cast is simply
   * gone. The effect below drops the hold for the same reason, but it lands after this render, so a
   * diff that still named the old windows would paint one folded pane of the step the reader just
   * left — which is exactly the tear a switch shows as a window flying out of the stage. */
  const gone = React.useMemo(
    () => (swappedMain ? [] : [...heldIds].filter((id) => !currentIds.has(id))),
    [swappedMain, heldIds, currentIds],
  )
  const leavingIds = React.useMemo(
    () => {
      const out = [...leaving.held]
      for (const id of gone) if (!out.includes(id)) out.push(id)
      return out
    },
    [leaving.held, gone],
  )

  /* The windows that arrived on THIS beat, read the same way and for the same reason — the other
   * direction of the one difference above, against the same state.
   *
   * An entrance is a motion from a place the window does not stand in yet, so it has to be on the
   * pane in the very frame that first draws the window at the box it lands on. Publishing the
   * arrival from the effect below instead printed that frame without the mark, and the window stood
   * at its final box; the mark then arrived on the next frame, when the box was the one it had
   * already been drawn at, so the flight was aimed from the window's own box and the entrance played
   * nothing. So the beat's arrivals are read here, where `heldIds` still names the previous beat, and
   * the effect below only holds the mark for its span afterwards.
   *
   * A window already named in `arrivedOnce` is no arrival: the reading lost it for a beat and handed
   * it back, and that window has been standing the whole time. A replaced cast arrives whole in
   * nothing — another conversation's windows were here before this pane was. The ref is read, never
   * written, while drawing — the beat's effect records the arrivals after the commit — so both
   * passes of a double render read the same difference. */
  const arrivedNow = React.useMemo(
    () => (swappedMain
      ? []
      : [...currentIds].filter((id) => !heldIds.has(id) && !arrivedOnce.current.has(id))),
    [swappedMain, currentIds, heldIds],
  )

  /* The cast the column is measured over: the reading's children, plus the ones still folding, held
   * in the slot each one stood in. A fold is a window on its way out — it is still on the stage while
   * it plays, so its ground is still taken. Measuring the column without it the instant the reading
   * drops the window re-measured every survivor on the fold's own first frame: the pane shrank in a
   * room that had already moved around it, which is the tear a reader saw. */
  const cast = React.useMemo((): readonly CastEntry[] => {
    const live = shown.map((one) => ({ id: one.id, rows: drawn.get(one.id) ?? one.rows.length }))
    const held = leavingIds.filter((id) => !live.some((one) => one.id === id))
    if (held.length === 0) return live
    const out: CastEntry[] = []
    for (const { id, rows } of castBefore) {
      const now = live.find((one) => one.id === id)
      if (now !== undefined) { out.push(now); continue }
      if (!held.includes(id)) continue
      out.push({ id, rows })
    }
    for (const one of live) if (!out.some((kept) => kept.id === one.id)) out.push(one)
    /* A window still folding that the previous cast never named: one that arrived while an earlier fold was
     * already in flight, so it was never live on a beat with nothing leaving, and every rebuild since
     * has walked a list it is not on. It is drawn, so it has to be measured — the column's count is
     * what decides whether the field seats a children column at all, and a cast that leaves it out
     * tells the geometry this stage has no children while a child is still standing on it. The field
     * then measures the room with the column gone, the main window takes the box it stands in when it
     * is alone, and the folding pane keeps the box it drew its last measured beat in: the two are drawn
     * on top of each other, which is a frame no single layout produced and no reading describes. Its
     * slot goes last on purpose: it was never anywhere in this order, and a window on its way out does
     * not get to push a survivor along. The row count comes from `heldRows`, the state the beat it
     * left captured — this memo reads state alone, never the refs. */
    for (const id of held) {
      if (out.some((kept) => kept.id === id)) continue
      const rows = heldRows.get(id)
      if (rows !== undefined) out.push({ id, rows })
    }
    return out
  }, [shown, leavingIds, castBefore, heldRows, drawn])

  /* The row counts of the windows that have just left, read off their frozen readings while the refs
   * still name the beat they left on: the cast's last loop draws a held slot the previous cast never
   * named from these. The effect lands before the paint, so the fold's first frame measures the
   * column with the slot already standing. */
  React.useLayoutEffect(() => {
    const landed = new Map<string, number>()
    for (const id of heldIds) {
      if (currentIds.has(id)) continue
      const window = windowsRef.current.get(id)
      if (window !== undefined) {
        /* The count the slot is measured in is the one this pane draws with: a window folding out of
         * a concise stage takes a concise slot, or the survivors would re-measure around a window one
         * line taller than the one being drawn. */
        landed.set(id, mode === 'brief'
          ? briefRowsOf({ rows: window.rows, running: window.settled !== true }).length
          : window.rows.length)
      }
    }
    if (landed.size === 0) return
    setHeldRows((stood) => {
      let changed = false
      const next = new Map(stood)
      for (const [id, rows] of landed) {
        if (next.get(id) === rows) continue
        next.set(id, rows)
        changed = true
      }
      return changed ? next : stood
    })
  }, [currentIds, heldIds, mode])

  /* The order the column last drew with no fold in flight: what a held window's slot is read from.
   * Written after the commit — the render above read the previous cast, and this cast becomes the
   * next render's previous one. Identity is kept when the list says the same thing, so a beat that
   * changed no row re-renders nothing extra. */
  React.useLayoutEffect(() => {
    if (leavingIds.length !== 0) return
    const next = cast.map((one) => ({ id: one.id, rows: one.rows }))
    setCastOrder((stood) => (sameList(stood, next, sameCastRow) ? stood : next))
  }, [leavingIds, cast])

  const childRows = React.useMemo(() => cast.map((one) => one.rows), [cast])
  /* The rail's own count, not the column's: the lane is kept for the line's switch, and a stage that
   * draws no child at all still keeps it while there is a second step to move to. */
  const legCount = reading.legs.length
  const placement = React.useMemo(
    () => layoutOverview({ stage, mainRows, childRows, legCount, childTotal }),
    [stage, mainRows, childRows, legCount, childTotal],
  )
  /* Where a window stands, by id: the cast is the column's own order, so a survivor keeps the box it
   * drew with and a folded window keeps the one it is folding in. */
  const boxOf = React.useCallback(
    (id: string): OverviewBox | undefined => {
      const index = cast.findIndex((one) => one.id === id)
      return index < 0 ? undefined : placement.children[index]
    },
    [cast, placement],
  )

  /* The windows the five-window cap folded away: counted above the column, and not drawn at all when
   * there are none, when the column did not stand, or when the stage leaves no ground above it. */
  const spill = React.useMemo(
    () => layoutSpill({ children: placement.children, hiddenChildren: reading.hiddenChildren }),
    [placement, reading.hiddenChildren],
  )

  /* When the last fold has run, the room closes up: the survivors take the numbers the folded window
   * freed, and they spend that on the way rather than snapping to it. This is the leave's own second
   * half, not a re-measure — a stage that changed for another reason still takes its new numbers at
   * once, exactly as the sheet's own note asks.
   *
   * The mark is raised inside the leave's own expiry, in the same batch as the removal, so the render
   * that hands out the new boxes is the render that carries `is-settle`. Setting it from an effect
   * instead would land one paint too late: the boxes would already have snapped by the time the
   * transition arrived, and the transition would have nothing left to spend. */
  const settling = marks.held.has(SETTLE_MARK)

  return {
    brief, linesOf, mainRows, currentIds, mainId, arrivedOnce, heldIds, heldMain, leaving,
    boxesRef, windowsRef, swappedMain, castBefore, mainBefore, gone, leavingIds, arrivedNow,
    cast, placement, boxOf, spill, settling, setHeldIds, setHeldMain,
  }
}

/**
 * The beat's own publication and advance: the box and reading each id drew from are recorded after
 * the commit, and the previous-cast memory advances — arrivals join, departures leave, a replaced
 * subject drops what was held. The hand-over's build reads these refs from the previous beat, so
 * this hook is declared after it.
 */
export function useOverviewCastCommit(options: {
  readonly reading: OverviewReading
  /** The children this page drew: the only children whose boxes this beat records. */
  readonly children: readonly OverviewWindow[]
  readonly placement: OverviewPlacement
  readonly boxesRef: React.RefObject<Map<string, OverviewBox>>
  readonly windowsRef: React.RefObject<Map<string, OverviewWindow>>
  readonly currentIds: ReadonlySet<string>
  readonly mainId: string | undefined
  readonly heldIds: ReadonlySet<string>
  readonly mainBefore: string | undefined
  readonly arrivedNow: readonly string[]
  readonly arrivedOnce: React.RefObject<Set<string>>
  readonly leaving: TimedMarks
  readonly joined: TimedMarks
  readonly openings: React.RefObject<Map<string, OpeningRecord>>
  readonly openingMarks: TimedMarks
  readonly lastRowKeyRef: React.RefObject<Map<string, string>>
  readonly setHeldIds: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>
  readonly setHeldMain: React.Dispatch<React.SetStateAction<string | undefined>>
  readonly resetFlights: () => void
  readonly forgetFlights: (ids: Iterable<string>) => void
}): void {
  const {
    reading, children, placement, boxesRef, windowsRef, currentIds, mainId, heldIds, mainBefore,
    arrivedNow, arrivedOnce, leaving, joined, openings, openingMarks, lastRowKeyRef,
    setHeldIds, setHeldMain, resetFlights, forgetFlights,
  } = options

  /* The box and the reading each id drew from on this beat: a leaving pane reads them back below,
   * and the cast reads a held window's row count from the beat it left. Written by the layout
   * effect, after the commit — the render reads whatever the previous beat left, which is exactly
   * what its diffs and its folding pages are owed; the hand-over's own build runs ahead of this
   * effect for that reason. */
  React.useLayoutEffect(() => {
    if (reading.main !== null) {
      boxesRef.current.set(reading.main.id, placement.main)
      windowsRef.current.set(reading.main.id, reading.main)
    }
    children.forEach((one, i) => {
      const box = placement.children[i]
      if (box === undefined) return
      boxesRef.current.set(one.id, box)
      windowsRef.current.set(one.id, one)
    })
  }, [reading, children, placement])

  React.useEffect(() => {
    setHeldIds((stood) => (sameList([...stood], [...currentIds]) ? stood : currentIds))
    /* A replaced set has nothing to leave: drop what was held, say nothing, and draw the new cast. */
    const swappedNow = mainBefore !== mainId
    setHeldMain(mainId)
    if (swappedNow) {
      leaving.end()
      joined.end()
      arrivedOnce.current.clear()
      resetFlights()
      return
    }
    /* The beat's arrivals — read during the render above, so the drawing that first stands these
     * windows already carries their entrance — hold their mark for the entrance's own span, then
     * shed it. Without the span the mark would be dropped on the next render: the growth would be
     * cancelled mid-frame by whatever redrew the stage, which is every pushed frame. */
    if (arrivedNow.length > 0) {
      for (const id of arrivedNow) arrivedOnce.current.add(id)
      joined.hold(arrivedNow, ENTER_SPAN_MS)
    }
    /* A window back before its span ran keeps standing: its leave is cancelled, not replayed. */
    leaving.shed(currentIds)
    const gone = [...heldIds].filter((id) => !currentIds.has(id))
    if (gone.length === 0) return
    /* A window on its way out keeps no join mark: it is leaving, not arriving, and a return before
     * its fold has run is the same window standing again — the mark's absence is what keeps that
     * return from playing the arrival a second time. Its opening is over too: a window that comes
     * back is read again, and its rows arrive with it. */
    for (const id of gone) {
      openings.current.delete(id)
      lastRowKeyRef.current.delete(id)
    }
    forgetFlights(gone)
    joined.shed(gone)
    openingMarks.shed(gone)
    /* The fold is armed for the leave's own span. Its expiry is what really loses the window — a
     * later return is a new arrival, and the room closing up is raised in the same breath (the
     * leave's own note above) — so the shed there is the mark's one way out. */
    leaving.hold(gone, LEAVE_SPAN_MS)
  }, [currentIds, mainId])
}
