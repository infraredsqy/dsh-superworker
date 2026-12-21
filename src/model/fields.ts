/**
 * The records' fields: read out verbatim, then cut by "read up to which
 * moment".
 *
 * Moments are the records' verbatim text; not one is converted or rewritten
 * here. Unreadable (unwritten, or not a moment) means no such moment: `null`
 * is given, no 0 left behind, no default filled in. The one other moment
 * convention this layer reads — the session list's epoch-or-string — and the
 * log's one finite-number stamp guard, the one unknown→object guard, the one
 * non-array→no-list guard, and the one moment-text order live here too, one
 * copy each, so the readers that share them cannot drift apart.
 */

/** Given when that record field really holds a string; every other spelling counts as unwritten. */
export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Given when that value really holds a plain object: an array or `null` is no object to read fields off. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  return value as Record<string, unknown>
}

/**
 * What a list field reads as: the list itself when the record really holds one, an empty list
 * when it holds anything else. The records are read verbatim, and a list written over as an
 * object or a string is no list to walk — iterating it throws or splits into characters — so a
 * non-array counts as unwritten and reads as no list at all.
 */
export function asList<T = unknown>(value: unknown): readonly T[] {
  return Array.isArray(value) ? (value as readonly T[]) : []
}

export function toMoment(raw: unknown): Date | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  const ms = Date.parse(raw)
  return Number.isNaN(ms) ? null : new Date(ms)
}

/**
 * Which of two moment texts stands later: both parsed ({@link toMoment}) and compared as
 * timestamps, since one record writes the same moment in two shapes of text — millisecond
 * digits, precision, the offset's spelling — and the texts themselves do not sort. A parseable
 * moment always ranks above unparseable text (keeping the order transitive); only when neither
 * side parses does it fall back to the texts' own order. Equal moments (and equal texts) tie,
 * and the caller decides what a tie means.
 */
export function momentTextOrder(left: string, right: string): number {
  const leftAt = toMoment(left)
  const rightAt = toMoment(right)
  if (leftAt !== null && rightAt !== null) return leftAt.getTime() - rightAt.getTime()
  if (leftAt !== null) return 1
  if (rightAt !== null) return -1
  return left === right ? 0 : left < right ? -1 : 1
}

/**
 * A moment in the epoch-or-string convention: epoch milliseconds as they stand, a
 * moment string parsed to the same unit, anything else no moment at all (`null`,
 * never a 0 standing in for "the list said nothing"). The session list's own
 * `updatedAt` and the overview's reading moment speak it; the records' moment
 * fields stay text and go through {@link toMoment}.
 */
export function toEpoch(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.length > 0) {
    const ms = Date.parse(raw)
    if (!Number.isNaN(ms)) return ms
  }
  return null
}

/**
 * An event's own stamp when it really holds a finite number: every other spelling counts as
 * unstamped. The log's stamps are epoch milliseconds read as numbers alone — the epoch-or-string
 * convention ({@link toEpoch}) is the session list's and the reading's, not the events' — so a
 * stamp written as text or left unwritten is no moment here, and no reader re-decides it.
 */
export function toEpochStrict(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
}

export function happenedAt(moment: Date | null, at: Date): boolean {
  return moment !== null && moment.getTime() <= at.getTime()
}

/**
 * Cut by that moment: arrived means the moment itself; not yet arrived counts
 * as no such moment.
 *
 * The same field in the record may speak of something that had not yet
 * happened by the moment being read; the reading must not then contain a
 * moment that had not happened.
 */
export function cutAt(moment: Date | null, at: Date): Date | null {
  return happenedAt(moment, at) ? moment : null
}

/**
 * Whether that word was written down by the moment: for fields that carry a
 * last-modified moment.
 *
 * The record's own word was written by the record itself; only its own
 * last-modified moment can say when. With that moment unrecorded, the word
 * counts as long since written — a missing field must not discard what the
 * record itself said.
 */
export function writtenBy(moment: Date | null, at: Date): boolean {
  return moment === null || moment.getTime() <= at.getTime()
}

export function secondsBetween(from: Date | null, to: Date | null): number | null {
  if (from === null || to === null) return null
  return Math.round((to.getTime() - from.getTime()) / 1000)
}

/**
 * A field emitted only for a written string: unwritten (`undefined` or `null`)
 * means the field is absent, never an empty string standing in.
 */
export function field<K extends string>(key: K, value: string | null | undefined): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {}
  if (value !== undefined && value !== null) out[key] = value
  return out
}
