/**
 * Which sparks the pane draws: one filter, written where it can be held to without a DOM.
 *
 * The pool's reading carries every spark in reading order (the model layer's job); this is the one
 * decision on top of it — an idea that was turned into graph work or set aside is no longer a
 * candidate for the next plan, so the pane opens on what still waits on a decision and draws the
 * closed history only when the reader asked for it. The order is the reading's own and is never
 * re-sorted here: filtering shows fewer rows, it does not reorder them.
 */
import type { SparkPoolReading, SparkReading } from '../model/index.ts'

export function visibleSparkRows(pool: SparkPoolReading, showClosed: boolean): readonly SparkReading[] {
  return showClosed ? pool.rows : pool.rows.filter((row) => row.state === 'open')
}

/** How many sparks the filter is holding back: the whole pool minus the rows that would be drawn. */
export function hiddenSparkCount(pool: SparkPoolReading, showClosed: boolean): number {
  return pool.rows.length - visibleSparkRows(pool, showClosed).length
}

/**
 * Whether the pool holds any closed spark at all — promoted or set aside, whatever the filter
 * says. This is the band's own fact: the lean/full switch and its census are a choice about
 * history, and a pool with no history offers no choice to draw.
 */
export function hasClosedSparks(pool: SparkPoolReading): boolean {
  return pool.census.promoted > 0 || pool.census.dropped > 0
}
