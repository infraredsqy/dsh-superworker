/**
 * Project-layer starter-preset reading: what the active combination effectively is, which settings
 * deviate from the comparison basis, and the exact writes applying a preset would make. The tables
 * and the global-layer arithmetic stay in `preset-state.ts`; this module only applies them to the
 * project chain, where a write lands on the project layer and `auto` worktree mode is inherited.
 */
import type { ConfigEntry, SuperworkerConfigReading } from '../../../host/project-config.ts'
import type { PanelHost } from '../../views/notice.tsx'
import {
  PRESET_CONTROLLED_KEYS,
  PRESET_TARGETS,
  type PresetControlledKey,
  type PresetName,
} from '../preset-state.ts'
import { KNOWN_CONFIG_ROWS, unregisteredRow, type ConfigRow } from './rows.ts'
import { configText } from './readings.ts'
import { rowStatedOn } from './routes.ts'
import { LOCAL_HOST } from './row-words.ts'

export type PresetValue = string | null

export interface ProjectPresetAdjustment {
  readonly key: PresetControlledKey
  readonly current: PresetValue
  readonly target: PresetValue
}

export interface ProjectIndependentOverride {
  readonly key: string
  readonly row: ConfigRow
}

export interface ProjectPresetAdjustments {
  readonly basis: PresetName
  readonly controlled: readonly ProjectPresetAdjustment[]
  readonly independent: readonly ProjectIndependentOverride[]
  readonly total: number
}

export interface ProjectPresetWrite {
  readonly key: PresetControlledKey
  /** `null` takes the project's entry off so the layer below (including `auto`) answers again. */
  readonly value: PresetValue
}

export interface ProjectPresetChange {
  readonly key: PresetControlledKey
  readonly from: PresetValue
  readonly to: PresetValue
}

export interface ProjectPresetPlan {
  readonly target: PresetName
  readonly writes: readonly ProjectPresetWrite[]
  /** Effective changes only: a write that pins an already-effective value is not a visible change. */
  readonly changes: readonly ProjectPresetChange[]
  readonly projectedEntries: Readonly<Record<string, ConfigEntry>>
  /** Independent project overrides the apply leaves untouched. */
  readonly kept: number
}

/**
 * One controlled key's effective value on the project chain. A worktree mode that no layer pinned is
 * `auto`: under the code preset it reads as "no explicit mode" (`null`), under any other as `off`.
 */
export function effectiveProjectPresetValue(
  entries: Readonly<Record<string, ConfigEntry>>,
  key: PresetControlledKey,
): PresetValue {
  const entry = entries[key]
  if (entry === undefined) return null
  if (key === 'worktree_mode' && (entry.layer === 'builtin' || entry.layer === null)) {
    return configText(entries['code']) === 'on' ? null : 'off'
  }
  const text = configText(entry)
  return text.length === 0 ? null : text
}

/** The preset the effective controlled combination reads as, or `null` when it is a custom combination. */
export function projectPresetModeOf(entries: Readonly<Record<string, ConfigEntry>>): PresetName | null {
  for (const name of ['code', 'general'] as const) {
    const targets = PRESET_TARGETS[name]
    if (PRESET_CONTROLLED_KEYS.every((key) => effectiveProjectPresetValue(entries, key) === targets[key])) return name
  }
  return null
}

/**
 * The comparison basis for a project page: its matched mode, else the last matched basis this
 * session remembered, else the machine's starter preset standing on the reading, else the factory
 * default.
 */
export function projectComparisonBasisOf(
  reading: SuperworkerConfigReading | null,
  remembered: PresetName | null,
): PresetName {
  if (reading !== null && reading.ok) {
    const match = projectPresetModeOf(reading.entries)
    if (match !== null) return match
  }
  if (remembered !== null) return remembered
  if (reading !== null && reading.ok && reading.preset !== undefined) {
    const global = reading.preset.globalPreset
    if (global === 'code' || global === 'general') return global
  }
  return 'general'
}

/** What the layer below the project says for a mode the project is about to stop stating. */
function inheritedWorktreeOf(globalEntries?: Readonly<Record<string, ConfigEntry>>): PresetValue {
  const entry = globalEntries?.['worktree_mode']
  if (entry === undefined || entry.layer === 'builtin' || entry.layer === null) return null
  const text = configText(entry)
  return text.length === 0 ? null : text
}

/** Which non-preset rows live on the project layer (the independent overrides an apply keeps). */
export function projectIndependentOverridesOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  host: PanelHost = LOCAL_HOST,
  globalEntries?: Readonly<Record<string, ConfigEntry>>,
): readonly ProjectIndependentOverride[] {
  const controlled: ReadonlySet<string> = new Set(PRESET_CONTROLLED_KEYS)
  const out: ProjectIndependentOverride[] = []
  for (const key of Object.keys(entries)) {
    if (controlled.has(key) || key === 'starter_preset') continue
    const row = KNOWN_CONFIG_ROWS[key] ?? unregisteredRow(key)
    if (rowStatedOn(row, entries, 'project', host, globalEntries?.[key])) out.push({ key, row })
  }
  return out
}

/** Controlled deviations from the basis plus the independent project overrides, for the adjustments list. */
export function projectPresetAdjustmentsOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  basis: PresetName,
  host: PanelHost = LOCAL_HOST,
  globalEntries?: Readonly<Record<string, ConfigEntry>>,
): ProjectPresetAdjustments {
  const targets = PRESET_TARGETS[basis]
  const controlled: ProjectPresetAdjustment[] = []
  for (const key of PRESET_CONTROLLED_KEYS) {
    const current = effectiveProjectPresetValue(entries, key)
    const target = targets[key]
    if (current !== target) controlled.push({ key, current, target })
  }
  const independent = projectIndependentOverridesOf(entries, host, globalEntries)
  return { basis, controlled, independent, total: controlled.length + independent.length }
}

/**
 * What applying one preset to this project would write and change. Only the preset-controlled keys
 * are touched; independent overrides are kept. A `null` target means "stop stating it on the
 * project" — the layer below answers, which is the only honest reading of `auto` under the code
 * preset. A non-null target is pinned on the project layer unless it is already stated there.
 */
export function projectPresetPlanOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  target: PresetName,
  host: PanelHost = LOCAL_HOST,
  globalEntries?: Readonly<Record<string, ConfigEntry>>,
): ProjectPresetPlan {
  const targets = PRESET_TARGETS[target]
  const writes: ProjectPresetWrite[] = []
  const changes: ProjectPresetChange[] = []
  const projected: Record<string, ConfigEntry> = { ...entries }
  const inheritedWorktree = inheritedWorktreeOf(globalEntries)
  for (const key of PRESET_CONTROLLED_KEYS) {
    const wanted = targets[key]
    const entry = entries[key]
    const current = effectiveProjectPresetValue(entries, key)
    let next: PresetValue
    if (wanted === null) {
      if (entry?.layer === 'project') writes.push({ key, value: null })
      next = key === 'worktree_mode' ? inheritedWorktree : null
      projected[key] = entry !== undefined
        ? { ...entry, value: next ?? 'off', layer: next === null || next === undefined ? 'builtin' : 'global' }
        : { value: next ?? 'off', layer: next === null || next === undefined ? 'builtin' : 'global' }
    } else {
      if (entry?.layer !== 'project' || configText(entry) !== String(wanted)) {
        writes.push({ key, value: String(wanted) })
      }
      next = String(wanted)
      projected[key] = entry !== undefined
        ? { ...entry, value: wanted, layer: 'project' }
        : { value: wanted, layer: 'project' }
    }
    if (current !== next) changes.push({ key, from: current, to: next })
  }
  return {
    target,
    writes,
    changes,
    projectedEntries: projected,
    kept: projectIndependentOverridesOf(entries, host, globalEntries).length,
  }
}
