/**
 * The answer-reading vocabulary every road shares: tolerant JSON field readers, the error message
 * reader, and the bounded one-line form an LS answer body rides in as evidence. The message reader
 * and the non-empty string reader are the seam's one spelling (`seams.ts`), cited here rather than
 * written a second time — this directory's roads read both through this vocabulary.
 */
import { messageOf, nonEmpty } from '../seams.ts'

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** The non-empty string reader, under this file's name for it. */
export { nonEmpty as asText }

/** The error-message reader, under this file's name for it. */
export { messageOf }

/** One line, bounded: an LS answer body rides in a refusal as evidence, never in full. */
export function bound(text: string, cap = DETAIL_BODY_CAP): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length <= cap ? oneLine : `${oneLine.slice(0, cap)}…`
}

/** How many characters of an LS answer body ride in a refusal detail. */
export const DETAIL_BODY_CAP = 300
