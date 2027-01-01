/**
 * The overview's flight fact: which windows joined and the shift each entrance starts from — read
 * once on the joining beat and kept for the span it flies, so a re-measure under a window in the
 * air never re-aims it. The ties a child grows from are the same links the drawing draws.
 */
import * as React from 'react'
import type { BriefRow, OverviewReading, OverviewWindow } from '../../model/index.ts'
import { layoutBirth, layoutLinks, BORN_BASE_W, BORN_SCALE, type OverviewBox, type OverviewLinkItem, type OverviewPlacement } from './overview-geom.ts'
import type { OverviewMode } from '../seams/prefs.ts'
import { useTimedMarks, type TimedMarks } from './timed-marks.ts'
import { withoutKey } from '../shared/store.ts'
import type { Flight, OverviewTie } from './overview-motion.ts'

export interface OverviewFlights {
  readonly flying: ReadonlyMap<string, Flight>
  readonly joined: TimedMarks
  readonly joining: boolean
  readonly links: readonly OverviewTie[]
  readonly births: ReadonlyMap<string, { readonly x: number; readonly y: number }>
  readonly resetFlights: () => void
  readonly forgetFlights: (ids: Iterable<string>) => void
}

export function useOverviewFlights(options: {
  readonly reading: OverviewReading
  /** The children this page draws; a child on another page is not on this stage. */
  readonly children: readonly OverviewWindow[]
  readonly mode: OverviewMode
  readonly brief: ReadonlyMap<string, readonly BriefRow[]>
  readonly placement: OverviewPlacement
  readonly boxOf: (id: string) => OverviewBox | undefined
  readonly windowsRef: React.RefObject<Map<string, OverviewWindow>>
  readonly boxesRef: React.RefObject<Map<string, OverviewBox>>
  readonly leavingIds: readonly string[]
  readonly currentIds: ReadonlySet<string>
  readonly arrivedNow: readonly string[]
}): OverviewFlights {
  const { reading, children: shown, mode, brief, placement, boxOf, windowsRef, boxesRef, leavingIds, currentIds, arrivedNow } = options
  /* The flight each window is already flying, read once on the beat it joins and never re-read while
   * it travels.
   *
   * A flight's start frame is a difference against the box the window stands in, so re-reading it on
   * every beat re-aims a flight already in the air: the stage's own reading moves under it while it
   * plays — the child's first rows land and its box grows, the parent's feed writes the next row and
   * the anchor rises — and each of those is the geometry saying something new about where the window
   * *ends*, never about where it came from. The reader saw exactly that: a window that flew out,
   * jumped back to the row it started from, and flew out again. The source point is the joining
   * beat's reading of the line; the shift and the size are that one beat's, and the mark is dropped
   * with the join mark itself (the enter span below).
   *
   * The mark is taken by the beat's capture effect (below), on the joining beat's own drawing —
   * the only drawing whose box is the one the window arrives at. Taken a beat later, the window
   * already stands where it belongs and the shift reads as nothing: the entrance played with a zero
   * translate, which is a window that simply appears. The map itself lives in state: the render
   * reads what is already flying, and the effects are what record and drop the flights. */
  const [flying, setFlying] = React.useState<ReadonlyMap<string, Flight>>(() => new Map())

  /* The windows inside their entrance's span: the mark is held for exactly that long (the note at
   * `arrivedNow` says why the *arrival* is not read from this). The flight's aim dies with the mark:
   * the aim was read on the joining beat, and a flight outliving its entrance has nothing left to aim. */
  const joined = useTimedMarks((id) => { setFlying((stood) => withoutKey(stood, id)) })

  /* The join's own room: a window arriving re-seats everyone else around it in the same beat, and
   * the survivors spend that move on the way — the same spend a fold's close-up gets (`is-settle`).
   * The mark is read during the very render that first draws the joiner, so the transition stands on
   * the panes in the commit that changes their boxes; `joined` then holds it for the entrance's own
   * span, so a redraw mid-entrance cannot strip the travel mid-flight. A wholesale replacement
   * substitutes one whole cast for another and arrives in nothing — `arrivedNow` is empty there by
   * design — and a hand-over arrives whole instead, by the stage's own appearance (`is-first`):
   * one cast replacing another has no source point, so nothing of it travels. */
  const joining = arrivedNow.length > 0 || joined.held.size > 0

  /* The ties from a dispatch row to the window it opened: one per child the field draws, paired by
   * the row's own call id — the reading hands the child that id and nothing is guessed from a
   * neighbour. When every drawn child finds its visible dispatch row each tie leaves from that row;
   * when any drawn child lacks a visible anchor (missing id or scrolled off the feed), the whole
   * group falls back to evenly spaced anchors centred on the main window's right edge. A pane on
   * its way out keeps its tie for the breath it still stands, so the line leaves with the pane
   * rather than a beat early. */
  const links = React.useMemo((): readonly OverviewTie[] => {
    const main = reading.main
    if (main === null) return []
    const items: OverviewLinkItem[] = []
    /* The lines the main window is drawn with: the concise drawing folds the dispatch row into the
     * step it belongs to, so a tie leaves from that step's line. The row's place among the rows is
     * still what finds it — the line is then the one covering that place — and a missing row or
     * line leaves that item unanchored so the group falls back together. */
    const lines = mode === 'brief' ? (brief.get(main.id) ?? []) : null
    const lineOf = (rowIndex: number): number => lines === null
      ? rowIndex
      : lines.findIndex((one) => rowIndex >= one.from && rowIndex <= one.to)
    const add = (id: string, window: OverviewWindow | undefined, box: OverviewBox | undefined): void => {
      if (window === undefined || box === undefined) return
      const callId = window.dispatchCallId
      const rowIndex = callId === undefined ? -1 : main.rows.findIndex((row) => row.callId === callId)
      const line = rowIndex < 0 ? -1 : lineOf(rowIndex)
      items.push({ id, child: box, rowIndex: line < 0 ? undefined : line })
    }
    shown.forEach((child) => {
      const box = boxOf(child.id)
      if (box !== undefined) add(child.id, child, box)
    })
    for (const id of leavingIds) {
      if (currentIds.has(id)) continue
      add(id, windowsRef.current.get(id), boxOf(id) ?? boxesRef.current.get(id))
    }
    return layoutLinks({
      main: placement.main,
      items,
      rowCount: lines === null ? main.rows.length : lines.length,
    })
  }, [reading, shown, placement, boxOf, leavingIds, currentIds, brief, mode])

  /* Which windows joined on this beat, and the point each grew from — the line's own leaving point,
   * so the tie and the growth agree by construction. The main window is never one of them: it is the
   * conversation this pane is about, so it was already there and has nowhere to arrive from. A child
   * whose row is off the feed has no source either, and is simply drawn. */
  const births = React.useMemo((): ReadonlyMap<string, { readonly x: number; readonly y: number }> => {
    const out = new Map<string, { readonly x: number; readonly y: number }>()
    for (const { id, link } of links) {
      const born = layoutBirth({ main: false, link })
      if (born !== undefined) out.set(id, born)
    }
    return out
  }, [links])

  /* The shift and the size a window's flight starts at, read off the joining beat and kept for the
   * span it plays (`flying` above).
   *
   * The mark is taken the first time a window is drawn while its entrance is still owed — on the
   * arrival's own beat, or on the first beat after it that the reading knows where the window came
   * from. A child is listed the moment its session exists, while the dispatch row that anchors it is
   * written when the tool that started it answers, a few frames later: the source is not always
   * there on the arrival. Once taken, the aim is never re-read, so a re-measure under the flight
   * cannot re-aim it. The capture is this layout effect's own move — the render only reads what is
   * already flying — and it lands before the paint, so the frame the joiner is first drawn in is
   * the frame that carries the flight. */
  React.useLayoutEffect(() => {
    for (const one of shown) {
      if (flying.has(one.id)) continue
      if (!arrivedNow.includes(one.id) && !joined.held.has(one.id)) continue
      const box = boxOf(one.id)
      if (box === undefined) continue
      const born = births.get(one.id)
      if (born === undefined) continue
      setFlying((stood) => {
        if (stood.has(one.id)) return stood
        const next = new Map(stood)
        next.set(one.id, {
          dx: Math.round(born.x - box.left),
          dy: Math.round(born.y - box.top),
          s: Math.min(BORN_SCALE, BORN_BASE_W / Math.max(1, box.width)),
        })
        return next
      })
    }
  }, [shown, arrivedNow, flying, joined.held, births, boxOf])

  const resetFlights = React.useCallback((): void => {
    setFlying((stood) => (stood.size === 0 ? stood : new Map<string, Flight>()))
  }, [])
  const forgetFlights = React.useCallback((ids: Iterable<string>): void => {
    const list = [...ids]
    setFlying((stood) => {
      const next = new Map(stood)
      let changed = false
      for (const id of list) if (next.delete(id)) changed = true
      return changed ? next : stood
    })
  }, [])

  return { flying, joined, joining, links, births, resetFlights, forgetFlights }
}
