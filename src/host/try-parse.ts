/**
 * The host half's one tolerant JSON reading: parse without throwing, and judge object shape once.
 *
 * Every reader here that meets text which may not be JSON — a door record, a control-plane
 * envelope, a metadata answer — used to spell its own `try { JSON.parse } catch { answer nothing }`,
 * each with a slightly different shape judgment beside it. This module is the one spelling: the
 * parse answers `null` when the text does not parse, and the object judgment is the one predicate
 * every shape check shares. What a caller then reads off the value stays the caller's own judgment.
 */

/**
 * Whether a parsed JSON value is an object this half reads fields off: not null, not an array —
 * the one shape judgment, shared by every reader that answers "not an object, then nothing".
 */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Parse one JSON text tolerantly: the parsed value as `unknown`, or `null` when the text does not
 * parse. A JSON text of `null` answers `null` too — no caller of this reading treats a bare null as
 * data, and one answer for "nothing usable here" keeps the call sites flat.
 */
export function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * Parse one JSON text and keep only an object: the record as `unknown`-valued fields, or `null`
 * when the text does not parse or parses to anything but an object (an array included).
 */
export function tryParseObject(text: string): Record<string, unknown> | null {
  const parsed = tryParseJson(text)
  return isJsonObject(parsed) ? parsed : null
}
