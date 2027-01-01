/**
 * The nameplate's meta line as ordered facts, not markup: host first, then the state word, the
 * reading, and the fault word. Each fact appears only when there is something to say; a
 * conversation the record names no host for draws none, and nothing here guesses one.
 */
import { hostLabel } from '../shared/hosts.ts'

export type NameplateMetaKind = 'host' | 'state' | 'readings' | 'fault'

export interface NameplateMetaItem {
  readonly kind: NameplateMetaKind
  readonly text: string
}

const spoken = (word: string | null | undefined): string => {
  const trimmed = (word ?? '').trim()
  return trimmed.length === 0 ? '' : trimmed
}

export function nameplateMetaOf(input: {
  readonly host?: string | undefined
  readonly stateWord?: string | null | undefined
  readonly readings?: string | null | undefined
  readonly faultWord?: string | null | undefined
}): readonly NameplateMetaItem[] {
  const items: NameplateMetaItem[] = []
  const host = spoken(input.host)
  if (host.length > 0) items.push({ kind: 'host', text: hostLabel(host) })
  const state = spoken(input.stateWord)
  if (state.length > 0) items.push({ kind: 'state', text: state })
  const readings = spoken(input.readings)
  if (readings.length > 0) items.push({ kind: 'readings', text: readings })
  const fault = spoken(input.faultWord)
  if (fault.length > 0) items.push({ kind: 'fault', text: fault })
  return items
}
