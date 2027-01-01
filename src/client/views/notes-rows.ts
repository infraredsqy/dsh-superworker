/**
 * Pure judgments over the instruction ledger reading: counting active vs archived entries,
 * grouping and filtering across scopes without reordering the model's order, deciding whether a
 * card warrants a full-text reader toggle, and resolving default focus and group expansion.
 * Keeping these DOM-free lets the fast test lane lock them directly.
 */
import type { CycleReading, InstructionGroupReading, InstructionReading } from '../../model/index.ts'
import { groupInstructions } from '../../model/index.ts'

/** Maximum rows mounted per expanded group before showing a progressive expand button. */
export const NOTE_SLICE_STEP = 60

/** Thresholds above which a writable card clamps its text and offers a full-text modal. */
export const LONG_NOTE_CHARS = 140
export const LONG_NOTE_LINES = 4

export interface NoteCounts {
  readonly total: number
  readonly standing: number
  readonly archived: number
  readonly inForce: number
  readonly outOfScope: number
}

export interface NoteFilter {
  readonly query: string
  readonly showArchived: boolean
}

export interface NoteGroupMeta {
  readonly kind: 'global' | 'cycle' | 'missing' | 'ungrouped'
  readonly cycle: CycleReading | undefined
  readonly cycleId: string | null
}

/** Tally the ledger's states without inventing missing numbers. */
export function noteCountsOf(entries: readonly InstructionReading[]): NoteCounts {
  let standing = 0
  let inForce = 0
  let outOfScope = 0
  for (const entry of entries) {
    if (entry.standing) {
      standing += 1
      if (entry.inForce) inForce += 1
      else outOfScope += 1
    }
  }
  return {
    total: entries.length,
    standing,
    archived: entries.length - standing,
    inForce,
    outOfScope,
  }
}

/** Split a search query into lower-cased whitespace-delimited tokens. */
export function notesSearchTokens(query: string): readonly string[] {
  const trimmed = query.trim().toLowerCase()
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/u)
}

/** Entries visible under the current lean/all filter, preserving record order. */
export function visibleInstructions(
  entries: readonly InstructionReading[],
  showArchived: boolean,
): readonly InstructionReading[] {
  return showArchived ? entries : entries.filter((entry) => entry.standing)
}

/** Whether an instruction matches all active search tokens. */
export function matchesInstruction(
  entry: InstructionReading,
  tokens: readonly string[],
  extraText?: string,
): boolean {
  if (tokens.length === 0) return true
  const haystack = [
    entry.text ?? '',
    entry.note ?? '',
    entry.id,
    entry.cycleId ?? '',
    extraText ?? '',
  ].join(' ').toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/** Filter and group instructions using the model's exact bucket and entry order. */
export function filterInstructionGroups(
  cycles: readonly CycleReading[],
  entries: readonly InstructionReading[],
  filter: NoteFilter,
  extraOf?: (entry: InstructionReading) => string,
): readonly InstructionGroupReading[] {
  const tokens = notesSearchTokens(filter.query)
  const visible = visibleInstructions(entries, filter.showArchived)
  const matched = tokens.length === 0
    ? visible
    : visible.filter((entry) => matchesInstruction(entry, tokens, extraOf?.(entry)))
  return groupInstructions(cycles, matched)
}

/** Classify a group key produced by `groupInstructions` into a structural scope kind. */
export function noteGroupMeta(groupKey: string, cycles: readonly CycleReading[]): NoteGroupMeta {
  if (groupKey === 'global') return { kind: 'global', cycle: undefined, cycleId: null }
  if (groupKey === 'cycle:') return { kind: 'ungrouped', cycle: undefined, cycleId: null }
  if (groupKey.startsWith('cycle:')) {
    const cycleId = groupKey.slice('cycle:'.length)
    const cycle = cycles.find((one) => one.id === cycleId)
    return cycle === undefined
      ? { kind: 'missing', cycle: undefined, cycleId }
      : { kind: 'cycle', cycle, cycleId }
  }
  return { kind: 'global', cycle: undefined, cycleId: null }
}

/** Whether an instruction text warrants clamping behind a full-text reader in writable mode. */
export function isLongNote(entry: InstructionReading): boolean {
  const text = entry.text ?? ''
  if (text.length > LONG_NOTE_CHARS) return true
  return text.split('\n').length > LONG_NOTE_LINES
}

/** Keep the currently focused instruction id when still visible; otherwise fall back to the first visible row. */
export function resolveNoteFocusId(
  groups: readonly InstructionGroupReading[],
  pickedId: string | null,
): string | null {
  if (pickedId !== null) {
    for (const group of groups) {
      if (group.entries.some((entry) => entry.id === pickedId)) return pickedId
    }
  }
  return groups[0]?.entries[0]?.id ?? null
}

/** Find which group key currently holds an instruction id, or `null` when absent. */
export function noteGroupKeyOf(
  groups: readonly InstructionGroupReading[],
  id: string | null,
): string | null {
  if (id === null) return null
  for (const group of groups) {
    if (group.entries.some((entry) => entry.id === id)) return group.key
  }
  return null
}

/**
 * Default expansion rule for a scope group:
 * - Active search expands matching groups so results are never hidden behind a fold.
 * - Explicit user toggles always win when not filtering.
 * - Otherwise every visible group starts expanded so standing and scope rules scan immediately.
 */
export function isNoteGroupExpanded(
  explicit: boolean | undefined,
  options: { readonly isFiltering: boolean; readonly hasFocus: boolean },
): boolean {
  if (options.isFiltering) return true
  if (explicit !== undefined) return explicit
  if (options.hasFocus) return true
  return true
}

/** First visible snippet for accessible action labels, trimmed to a single short line. */
export function noteActionSnippet(entry: InstructionReading, maxChars = 28): string {
  const clean = (entry.text ?? entry.id).replace(/\s+/gu, ' ').trim()
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars)}…`
}
