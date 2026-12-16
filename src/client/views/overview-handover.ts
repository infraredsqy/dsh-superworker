/**
 * The overview's hand-over fact: a page that left the line and a line that went on without it.
 *
 * The page the stage is closing is built from the boxes and readings the previous beat last drew
 * with, which is why the build runs ahead of the beat's own ref publication; the closure holds the
 * frozen page for its fold's span and the page that replaces it grows where it stands.
 */
import * as React from 'react'
import type { OverviewReading, OverviewWindow } from '../../model/index.ts'
import type { OverviewBox } from './overview-geom.ts'
import type { TimedMarks } from './timed-marks.ts'
import { useTimedMarks } from './timed-marks.ts'
import {
  ENTER_SPAN_MS,
  HAND_MARK,
  LEAVE_SPAN_MS,
  PAST_MARK,
  type CastEntry,
  type PastPane,
} from './overview-motion.ts'

export interface OverviewHandover {
  readonly past: readonly PastPane[]
  readonly appearing: boolean
}

export function useOverviewHandover(options: {
  readonly reading: OverviewReading
  readonly marks: TimedMarks
  readonly mainBefore: string | undefined
  readonly castBefore: readonly CastEntry[]
  readonly swappedMain: boolean
  readonly windowsRef: React.RefObject<Map<string, OverviewWindow>>
  readonly boxesRef: React.RefObject<Map<string, OverviewBox>>
  readonly arrivalNow: boolean
  readonly stageEntered: boolean
}): OverviewHandover {
  const {
    reading, marks, mainBefore, castBefore, swappedMain, windowsRef, boxesRef,
    arrivalNow, stageEntered,
  } = options
  /* The one replacement that is not a wholesale one: **the line handed the stage on**. The page the
   * reader was reading is a step that finished and left the line — its conversation stopped, the
   * record delivered it — and the stage now stands where the line went, on the step still being
   * worked. That is the same line's next page, so it is closed and opened rather than swapped: the
   * page folds away in the boxes it last drew in, and the page arriving grows where it stands.
   * Another record under the pane never reaches this drawing at all: the panel hands the stage a
   * fresh element for it, so the page before it is cut rather than closed, and none of its marks
   * outlive the record they belonged to. */
  const pastWindow = mainBefore === undefined ? undefined : windowsRef.current.get(mainBefore)
  const handedOn = swappedMain && reading.mainFrom === 'line' && pastWindow?.settled === true
  /* The page being closed, at the boxes and readings it last drew with: built by the hand-over's
   * own layout effect, while the refs still name the previous cast, and kept in state for the
   * fold's span — the step now being worked pushes frames constantly, and a redraw must not blink
   * the fold away. The verdict is not repeated on it: that page's reading is one beat old, and what
   * it came to is said by the page the stage now stands on. The build runs after the commit but
   * before the paint, so the fold is on the page in the very frame the stage moves; nothing is
   * written while drawing — the render reads the page from state, the effect is what records it. */
  const [past, setPast] = React.useState<readonly PastPane[]>([])
  /* The page holds for the fold's span, then goes: the expiry is what empties it, and the redraw
   * that reads the emptied page is the registry's own. */
  const pastMarks = useTimedMarks(() => { setPast([]) })
  const handEntered = marks.held.has(HAND_MARK)
  React.useLayoutEffect(() => {
    if (!handedOn) return undefined
    const out: PastPane[] = []
    const remember = (id: string, main: boolean): void => {
      const window = windowsRef.current.get(id)
      const box = boxesRef.current.get(id)
      if (window !== undefined && box !== undefined) out.push({ id, window, box, main })
    }
    if (mainBefore !== undefined) remember(mainBefore, true)
    for (const { id } of castBefore) if (id !== mainBefore) remember(id, false)
    setPast(out)
    pastMarks.hold([PAST_MARK], LEAVE_SPAN_MS)
    /* The page a hand-over opens: every window of it grows where it stands, the way the panel's own
     * opening does. Nothing travels from the page being closed — one cast replacing another has no
     * source point, and the only true motion there is the old page folding under the new one. */
    marks.hold([HAND_MARK], ENTER_SPAN_MS)
    return undefined
  }, [handedOn])
  const appearing = arrivalNow || stageEntered || handEntered || handedOn
  return { past, appearing }
}
