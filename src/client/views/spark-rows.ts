/**
 * Which sparks the pane draws: filtering, search, long-text detection, and focus stability written
 * where they can be held without a DOM. An idea turned into graph work or set aside is no longer a
 * candidate for the next plan, so the pane opens on what still waits on a decision and draws the
 * closed history only when the reader asks for it. The order is the reading's own and is never
 * re-sorted here: filtering shows fewer rows, it does not reorder them.
 */
import type { SparkPoolReading, SparkReading } from '../../model/index.ts'

/** Maximum cards mounted per render pass before showing a progressive expand button. */
export const SPARK_SLICE_STEP = 60

/** Thresholds above which a writable card clamps its text and offers a full-text modal. */
export const LONG_SPARK_TITLE_CHARS = 48
export const LONG_SPARK_NOTE_CHARS = 90
export const LONG_SPARK_NOTE_LINES = 3

export interface SparkFilter {
  readonly query: string
  readonly showClosed: boolean
}

export function visibleSparkRows(pool: SparkPoolReading, showClosed: boolean): readonly SparkReading[] {
  return showClosed ? pool.rows : pool.rows.filter((row) => row.state === 'open')
}

export function hiddenSparkCount(pool: SparkPoolReading, showClosed: boolean): number {
  return pool.rows.length - visibleSparkRows(pool, showClosed).length
}

/**
 * Whether the pool holds any closed spark at all — promoted, finished outside the pipeline or set
 * aside, whatever the filter says. The lean/full switch and its census are a choice about history,
 * and a pool with no history offers no choice to draw.
 */
export function hasClosedSparks(pool: SparkPoolReading): boolean {
  return pool.census.promoted > 0 || pool.census.done > 0 || pool.census.dropped > 0
}

/** Split a search query into lower-cased whitespace-delimited tokens. */
export function sparkSearchTokens(query: string): readonly string[] {
  const trimmed = query.trim().toLowerCase()
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/u)
}

/** Whether a spark row matches all active search tokens. */
export function matchesSpark(
  row: SparkReading,
  tokens: readonly string[],
  extraText?: string,
): boolean {
  if (tokens.length === 0) return true
  const haystack = [
    row.title ?? '',
    row.note ?? '',
    row.id,
    row.promotedTo ?? '',
    extraText ?? '',
  ].join(' ').toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/** Filter spark rows preserving the model's exact order. */
export function filterSparkRows(
  pool: SparkPoolReading,
  filter: SparkFilter,
  extraOf?: (row: SparkReading) => string,
): readonly SparkReading[] {
  const visible = visibleSparkRows(pool, filter.showClosed)
  const tokens = sparkSearchTokens(filter.query)
  if (tokens.length === 0) return visible
  return visible.filter((row) => matchesSpark(row, tokens, extraOf?.(row)))
}

/** Whether a spark card warrants clamping behind a full-text modal in writable mode. */
export function isLongSpark(row: SparkReading): boolean {
  const title = row.title ?? ''
  const note = row.note ?? ''
  if (title.length > LONG_SPARK_TITLE_CHARS) return true
  if (note.length > LONG_SPARK_NOTE_CHARS) return true
  return note.split('\n').length > LONG_SPARK_NOTE_LINES
}

/** Keep the currently focused spark id when still visible; otherwise fall back to the first visible card. */
export function resolveSparkFocusId(
  rows: readonly SparkReading[],
  pickedId: string | null,
): string | null {
  if (pickedId !== null && rows.some((row) => row.id === pickedId)) return pickedId
  return rows[0]?.id ?? null
}

/** Short single-line snippet for accessible action labels. */
export function sparkActionSnippet(row: SparkReading, maxChars = 28): string {
  const clean = (row.title ?? row.id).replace(/\s+/gu, ' ').trim()
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}…`
}
