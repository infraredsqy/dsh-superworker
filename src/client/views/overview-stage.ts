/**
 * The overview stage's own two facts: its measured box and its arrival.
 *
 * The pane behind another tab measures as nothing; the first box that is the stage's own is the
 * arrival, and its mark is raised in the same frame the windows are first drawn at their real
 * boxes. The timed-mark registry lives here too, because the arrival is the first mark the stage
 * arms and the other stations share it.
 */
import * as React from 'react'
import type { StageSize } from './overview-geom.ts'
import { useTimedMarks, type TimedMarks } from './timed-marks.ts'
import { ENTER_SPAN_MS, STAGE_MARK } from './overview-motion.ts'

/** The stage before it has been measured: no box at all, which is what a pane behind another tab
 *  has. State and guard start on the same object, so the first measurement of a hidden pane is the
 *  no-change the guard is there to recognise. */
const NO_STAGE: StageSize = { width: 0, height: 0 }

export interface OverviewStage {
  readonly bodyRef: React.RefObject<HTMLDivElement | null>
  readonly stage: StageSize
  /** Whether the stage has been measured yet — the gate every window waits behind. */
  readonly measured: boolean
  /** The timed-mark registry the motion stations share. */
  readonly marks: TimedMarks
  /** Whether the stage's own arrival mark is standing. */
  readonly stageEntered: boolean
  /** Whether this render is the one that first draws the windows at their real boxes. */
  readonly arrivalNow: boolean
}

/**
 * The stage's box, read off the pane.
 *
 * The comparison stands here, ahead of `setState`, and may not move back into its updater: an
 * updater that answers with the state it was handed still has to be queued for React to learn
 * that, and a commit ending with an update pending is exactly what React counts against its
 * nested-update limit. Since this runs on every commit, an unguarded measure counts itself up once
 * per commit on a stage that has not moved at all, and the fifty-first is a
 * `Maximum update depth exceeded`, which the slot boundary answers by retiring the whole
 * panel — a blank cell, and no way back but a reload.
 */
export function useOverviewStage(): OverviewStage {
  const bodyRef = React.useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = React.useState<StageSize>(NO_STAGE)
  /** The box the stage's state was last fed — the same two numbers, held outside it, because they are
   *  what decides whether a measurement may speak at all. */
  const heldStage = React.useRef<StageSize>(NO_STAGE)
  const measure = React.useCallback((): void => {
    const el = bodyRef.current
    if (el === null) return
    const width = el.clientWidth
    const height = el.clientHeight
    if (heldStage.current.width === width && heldStage.current.height === height) return
    heldStage.current = { width, height }
    setStage(heldStage.current)
  }, [])
  /* Measured on every drawing: a pane shown for the first time, or a stage that moved between
   * beats, must not keep the previous beat's boxes. The observer below covers the sizes that move
   * while nothing re-renders. */
  React.useLayoutEffect(measure)
  React.useEffect(() => {
    const el = bodyRef.current
    if (el === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  /**
   * Whether this stage has been measured yet — and it is the gate every window waits behind.
   *
   * An unmeasured stage is `{ 0, 0 }`, which is not a small stage but the absence of one: the pane
   * is mounted inside a tab that may still be `hidden`, so its first render has no box to lay out
   * against. The geometry answers that with a zero-width window at the origin, and drawing it spent
   * one painted frame with the whole cast standing in the stage's top-left corner — the sliver every
   * window was read flying out of. Nothing is drawn until the numbers are the stage's own, so the
   * first frame the reader ever sees already has every window in its place.
   */
  const measured = stage.width > 0 && stage.height > 0

  /* The stage's own arrival — the panel opening, or a reader coming back to this tab.
   *
   * It is read during the render that first draws the windows at their real boxes, because that is
   * the only frame the growth may start on. The fact lives in state, not in a note the render
   * writes as it draws: both passes of a double render (StrictMode) read the same answer, so the
   * committed frame is the frame the arrival belongs to. The layout effect below publishes it and
   * arms the mark — running after the commit but before the paint, its update still lands in that
   * frame, so a pushed frame dropping the class for one render cannot restart the growth from its
   * first keyframe.
   *
   * The hold is shed once the span has run: left standing, it would answer for every window that
   * joins the stage later, and a child's own flight from its dispatch row would never play. */
  const [stageArrived, setStageArrived] = React.useState(false)
  const arrivalNow = measured && !stageArrived

  /* The marks that stand alone share one registry: the stage's own arrival, the hand-over's, and
   * the room closing up when a fold has run. Each declares its id and its span below; the registry
   * runs the timers, sheds the marks when their spans have run, and clears them at the unmount. */
  const marks = useTimedMarks()
  const stageEntered = marks.held.has(STAGE_MARK)
  React.useLayoutEffect(() => {
    if (!measured) {
      /* A pane behind another tab measures as nothing: the arrival is un-said, so coming back plays it again. */
      if (stageArrived) setStageArrived(false)
      return undefined
    }
    if (!arrivalNow) return undefined
    setStageArrived(true)
    marks.hold([STAGE_MARK], ENTER_SPAN_MS)
    return undefined
  }, [arrivalNow, measured, stageArrived])

  return { bodyRef, stage, measured, marks, stageEntered, arrivalNow }
}
