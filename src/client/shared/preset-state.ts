/**
 * Shared starter-preset state, adjustment diffing, and switch-preview calculations.
 *
 * Pure TypeScript with no JSX and no DOM so settings views, the tour, and unit tests all compute
 * the same effective diffs, kept independent overrides, and overwrite-cost answers. The host's
 * `presetMode` reading remains the authoritative match; the field map below mirrors the engine's
 * starter preset table and is pinned against it by the unit suite.
 */
import type { ConfigEntry, ConfigLayer, SuperworkerConfigReading } from '../../host/project-config.ts'
import { configText } from './config-rows.ts'

export type PresetName = 'general' | 'code'

/** The knobs governed by the starter presets, plus the knob naming the chosen base preset. */
export const PRESET_CONTROLLED_KEYS = ['code', 'node_review_rounds', 'worktree_mode'] as const
export type PresetControlledKey = (typeof PRESET_CONTROLLED_KEYS)[number]

export const GLOBAL_PRESET_KEYS = [
  ...PRESET_CONTROLLED_KEYS,
  'starter_preset',
] as const

const GLOBAL_PRESET_KEY_SET: ReadonlySet<string> = new Set<string>(GLOBAL_PRESET_KEYS)

/**
 * Target values each preset writes on the global layer (`null` means unset / auto by repo).
 * Mirrors `STARTER_PRESETS` in `superworker-core` without importing the engine into the client.
 */
export const PRESET_TARGETS: Readonly<Record<PresetName, Readonly<Record<PresetControlledKey, string | null>>>> = {
  code: { code: 'on', node_review_rounds: 'unlimited', worktree_mode: null },
  general: { code: 'off', node_review_rounds: '0', worktree_mode: 'off' },
}

export interface PresetAdjustment {
  readonly key: string
  readonly controlled: true
  readonly current: string | null
  readonly target: string | null
  readonly layer: ConfigLayer | null
}

export interface IndependentOverride {
  readonly key: string
  readonly controlled: false
  readonly entry: ConfigEntry
}

export interface PresetAdjustments {
  readonly basis: PresetName
  readonly controlled: readonly PresetAdjustment[]
  readonly independent: readonly IndependentOverride[]
  readonly total: number
}

export interface PresetChange {
  readonly key: PresetControlledKey
  readonly from: string | null
  readonly to: string | null
}

export interface PresetPreview {
  readonly target: PresetName
  readonly changes: readonly PresetChange[]
  readonly kept: number
  readonly projectedEntries: Readonly<Record<string, ConfigEntry>>
}

/**
 * Whether switching the machine's starter preset carries an overwrite cost:
 * `true` when the landed reading is custom (`presetMode === null`) or any preset key already lives
 * explicitly in the `global` layer. Independent non-preset settings never trigger overwrite cost.
 */
export function presetSwitchHasCost(reading: SuperworkerConfigReading | null): boolean {
  if (reading === null || !reading.ok) return false
  if (reading.presetMode === null) return true
  return GLOBAL_PRESET_KEYS.some((key) => reading.entries[key]?.layer === 'global')
}

/**
 * Read a controlled key's effective value on the global layer.
 * Mirrors `effectiveGlobalStarterFields` in `superworker-core`: when `worktree_mode` is not pinned
 * on the global layer, it resolves to `null` (auto by repo) under `code === 'on'` and to `'off'`
 * under `code !== 'on'`.
 */
export function globalControlledValue(
  entries: Readonly<Record<string, ConfigEntry>>,
  key: PresetControlledKey,
): string | null {
  const entry = entries[key]
  if (entry === undefined) return null
  if (key === 'worktree_mode' && entry.layer !== 'global') {
    const codeText = configText(entries['code'])
    return codeText === 'on' ? null : 'off'
  }
  const text = configText(entry)
  return text.length === 0 ? null : text
}

/**
 * Choose which preset card acts as the comparison basis: the active preset when matched, else the
 * last matched basis remembered in the session, else `starter_preset` from the reading, else
 * `general` (the factory default).
 */
export function comparisonBasisOf(
  reading: SuperworkerConfigReading | null,
  remembered: PresetName | null,
): PresetName {
  if (reading !== null && reading.ok) {
    if (reading.presetMode === 'code' || reading.presetMode === 'general') return reading.presetMode
  }
  if (remembered !== null) return remembered
  const declared = reading !== null && reading.ok ? configText(reading.entries['starter_preset']) : ''
  return declared === 'code' ? 'code' : 'general'
}

/** Whether a non-preset entry carries an explicit global-layer override (including per-host model cells). */
function isIndependentGlobalOverride(key: string, entry: ConfigEntry): boolean {
  if (GLOBAL_PRESET_KEY_SET.has(key)) return false
  if (entry.sources !== undefined) {
    return Object.values(entry.sources).some((layer) => layer === 'global')
  }
  return entry.layer === 'global'
}

/** Collect all preset-controlled deviations from `basis` and all independent global-layer overrides. */
export function presetAdjustmentsOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  basis: PresetName,
): PresetAdjustments {
  const targets = PRESET_TARGETS[basis]
  const controlled: PresetAdjustment[] = []
  for (const key of PRESET_CONTROLLED_KEYS) {
    const current = globalControlledValue(entries, key)
    const target = targets[key]
    if (current !== target) {
      controlled.push({
        key,
        controlled: true,
        current,
        target,
        layer: entries[key]?.layer ?? null,
      })
    }
  }
  const independent: IndependentOverride[] = []
  for (const [key, entry] of Object.entries(entries)) {
    if (isIndependentGlobalOverride(key, entry)) {
      independent.push({ key, controlled: false, entry })
    }
  }
  return {
    basis,
    controlled,
    independent,
    total: controlled.length + independent.length,
  }
}

/** Compute the exact field changes, kept independent override count, and projected entries for a preset switch. */
export function presetPreviewOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  target: PresetName,
): PresetPreview {
  const targets = PRESET_TARGETS[target]
  const changes: PresetChange[] = []
  const projected: Record<string, ConfigEntry> = { ...entries }

  for (const key of PRESET_CONTROLLED_KEYS) {
    const from = globalControlledValue(entries, key)
    const to = targets[key]
    if (from !== to) {
      changes.push({ key, from, to })
    }
    const existing = entries[key]
    if (to === null) {
      // Unsetting `worktree_mode` returns it to auto/default; drop from global override layer in projection.
      if (existing !== undefined) {
        projected[key] = { ...existing, value: 'off', layer: 'builtin' }
      }
    } else {
      projected[key] = existing !== undefined
        ? { ...existing, value: to, layer: 'global' }
        : { value: to, layer: 'global' }
    }
  }

  let kept = 0
  for (const [key, entry] of Object.entries(entries)) {
    if (isIndependentGlobalOverride(key, entry)) kept += 1
  }

  return {
    target,
    changes,
    kept,
    projectedEntries: projected,
  }
}
