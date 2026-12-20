/**
 * Browser-pure helpers for the machine-level model routing roster (`~/.superworker/roster.json`).
 * Mirrors the display-width and cap invariants enforced by `superworker-core/src/roster.ts`.
 */

export const ROSTER_MAX_ENTRIES = 20
export const ROSTER_MAX_WIDTH = 200

export interface RosterEntryView {
  readonly host: string
  readonly model: string
  readonly note: string
}

export interface RosterReading {
  readonly maxEntries: number
  readonly maxWidth: number
  readonly policy: string
  readonly entries: readonly RosterEntryView[]
  readonly hosts: readonly string[]
}

export interface RosterHostModel {
  readonly id: string
  readonly label: string
  readonly group?: string
}

export interface RosterModelsReading {
  readonly host: string
  readonly supported: boolean
  readonly models: readonly RosterHostModel[]
}

function isWideCodePoint(code: number): boolean {
  return (
    code >= 0x1100 && (
      code <= 0x115f ||
      code === 0x2329 || code === 0x232a ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x2fffd) ||
      (code >= 0x30000 && code <= 0x3fffd)
    )
  )
}

function isZeroWidthCodePoint(code: number): boolean {
  return (
    (code >= 0x0300 && code <= 0x036f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0xfe00 && code <= 0xfe0f) ||
    code === 0xfeff
  )
}

/** CJK-fair display width: wide/fullwidth = 2, zero-width/combining = 0, others = 1. */
export function rosterDisplayWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)
    if (code === undefined) continue
    if (isZeroWidthCodePoint(code)) continue
    width += isWideCodePoint(code) ? 2 : 1
  }
  return width
}
