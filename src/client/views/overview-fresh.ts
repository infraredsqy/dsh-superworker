/**
 * The overview's fresh-row fact: the feed's end carries a settled row this window has never shown.
 * The row's own moment (`at`, the record's) is the identity the judgment reads, so an update of the
 * newest row's words keeps the identity and redraws in place rather than replaying the entrance.
 */
import * as React from 'react'
import type { OverviewReading } from '../../model/index.ts'
import { useTimedMarks, type TimedMarks } from './timed-marks.ts'
import { FRESH_SPAN_MS, rowKeyOf } from './overview-motion.ts'

export interface OverviewFresh {
  readonly freshMarks: TimedMarks
  readonly lastRowKeyRef: React.RefObject<Map<string, string>>
}

export function useOverviewFresh(options: {
  readonly reading: OverviewReading
}): OverviewFresh {
  const { reading } = options
  /* Fresh row: the feed's end carries a settled row this window has never shown. The row's own
   * moment (`at`, the record's) is the identity the judgment reads, so an update of the newest
   * row's words — a tail settling into its row, a correction landing — keeps the identity and
   * redraws in place, where replaying the entrance read as a one-frame blink. The mark is held for
   * its span and shed by a timer, the way `joined` is: a set that mirrored each beat would strip
   * the mark on the quiet beat between two arrivals, and the class coming back would restart the
   * animation from its first frame. The comparison runs in an effect and lands in the registry's
   * marks, never while drawing: a host's double render (StrictMode) would run the comparison twice
   * and the second pass would find the row it recorded itself. The ref is the effect's own memory;
   * the registry commits what the beat saw. */
  const lastRowKeyRef = React.useRef<Map<string, string>>(new Map())
  const freshMarks = useTimedMarks()
  React.useEffect(() => {
    const arrived = new Set<string>()
    for (const one of [reading.main, ...reading.children]) {
      if (one === null) continue
      const settled = one.rows.filter((row) => row.live !== true)
      const newest = settled[settled.length - 1]
      const key = newest === undefined ? '' : rowKeyOf(newest)
      const was = lastRowKeyRef.current.get(one.id)
      if (was !== undefined && key !== '' && key !== was) arrived.add(one.id)
      if (key !== '') lastRowKeyRef.current.set(one.id, key)
    }
    if (arrived.size === 0) return
    freshMarks.hold(arrived, FRESH_SPAN_MS)
  }, [reading])
  return { freshMarks, lastRowKeyRef }
}
