/**
 * The answer-reading vocabulary every road shares: tolerant JSON field readers, the error message
 * reader, and the bounded one-line form an LS answer body rides in as evidence.
 */
export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function asText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One line, bounded: an LS answer body rides in a refusal as evidence, never in full. */
export function bound(text: string, cap = DETAIL_BODY_CAP): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length <= cap ? oneLine : `${oneLine.slice(0, cap)}…`
}

/** How many characters of an LS answer body ride in a refusal detail. */
export const DETAIL_BODY_CAP = 300
