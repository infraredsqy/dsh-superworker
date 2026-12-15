/**
 * The reader's place in the panel, remembered for one browser tab.
 *
 * This is not configuration: it is where the reader was, and it does not travel between machines.
 * `sessionStorage` already scopes one store to one browser tab, so all panels in a tab share one
 * namespaced key and no workspace component belongs in it. A tab that offers no storage has no
 * memory at all — every mount starts from the factory defaults.
 */
import {
  MAP_LENS_BASES,
  NODE_MODES,
  OVERVIEW_MODES,
  PANEL_PREF_DEFAULTS,
  VIEW_IDS,
  type MapLens,
  type NodeMode,
  type OverviewMode,
  type ViewId,
} from '../host/settings-fields.ts'
import { clampConfigWidth } from './prefs.ts'

/** The one key this browser tab's remembered view lives under. */
export const VIEW_MEMORY_KEY = 'dsh-superworker.view-memory'

/** What a tab remembers: page-level view state and nothing the pane keeps to itself. */
export interface ViewMemory {
  readonly lastTab: ViewId
  readonly nodeMode: NodeMode
  readonly overviewMode: OverviewMode
  readonly mapLens: MapLens
  readonly otherStates: boolean
  readonly closedSparks: boolean
  readonly archived: boolean
  readonly configWidth: number
}

/** A fresh mount's landing, before the tab has remembered anything. */
export const VIEW_MEMORY_DEFAULTS: ViewMemory = Object.freeze({
  lastTab: PANEL_PREF_DEFAULTS.lastTab,
  nodeMode: PANEL_PREF_DEFAULTS.nodeMode,
  overviewMode: PANEL_PREF_DEFAULTS.overviewMode,
  mapLens: PANEL_PREF_DEFAULTS.mapLens,
  otherStates: PANEL_PREF_DEFAULTS.showOtherStates,
  closedSparks: PANEL_PREF_DEFAULTS.showClosedSparks,
  archived: PANEL_PREF_DEFAULTS.showArchived,
  configWidth: PANEL_PREF_DEFAULTS.configWidth,
})

/** The slice of the browser's storage this module needs. */
export interface ViewMemoryStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function defaultStorage(): ViewMemoryStorage | null {
  try {
    return (globalThis as { readonly sessionStorage?: ViewMemoryStorage | null }).sessionStorage ?? null
  } catch {
    return null
  }
}

function storageOf(explicit: ViewMemoryStorage | null | undefined): ViewMemoryStorage | null {
  return explicit === undefined ? defaultStorage() : explicit
}

function fieldValue<K extends keyof ViewMemory>(field: K, raw: unknown): ViewMemory[K] {
  switch (field) {
    case 'lastTab':
      return (VIEW_IDS.includes(raw as ViewId) ? raw : VIEW_MEMORY_DEFAULTS.lastTab) as ViewMemory[K]
    case 'nodeMode':
      return (NODE_MODES.includes(raw as NodeMode) ? raw : VIEW_MEMORY_DEFAULTS.nodeMode) as ViewMemory[K]
    case 'overviewMode':
      return (OVERVIEW_MODES.includes(raw as OverviewMode) ? raw : VIEW_MEMORY_DEFAULTS.overviewMode) as ViewMemory[K]
    case 'mapLens':
      return (MAP_LENS_BASES.includes(raw as MapLens) ? raw : VIEW_MEMORY_DEFAULTS.mapLens) as ViewMemory[K]
    case 'otherStates':
      return (typeof raw === 'boolean' ? raw : VIEW_MEMORY_DEFAULTS.otherStates) as ViewMemory[K]
    case 'closedSparks':
      return (typeof raw === 'boolean' ? raw : VIEW_MEMORY_DEFAULTS.closedSparks) as ViewMemory[K]
    case 'archived':
      return (typeof raw === 'boolean' ? raw : VIEW_MEMORY_DEFAULTS.archived) as ViewMemory[K]
    case 'configWidth':
      return (typeof raw === 'number' && Number.isFinite(raw)
        ? clampConfigWidth(raw)
        : VIEW_MEMORY_DEFAULTS.configWidth) as ViewMemory[K]
  }
}

function rawRecord(storage: ViewMemoryStorage): Readonly<Record<string, unknown>> | null {
  try {
    const text = storage.getItem(VIEW_MEMORY_KEY)
    if (text === null) return null
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Readonly<Record<string, unknown>>
      : null
  } catch {
    return null
  }
}

/**
 * Read the tab's remembered view, field by field. A missing, unreadable or invalid field falls back
 * to the factory default on its own; nothing here reads the settings document.
 */
export function readViewMemory(storage?: ViewMemoryStorage | null): ViewMemory {
  const held = storageOf(storage)
  if (held === null) return VIEW_MEMORY_DEFAULTS
  const raw = rawRecord(held)
  if (raw === null) return VIEW_MEMORY_DEFAULTS
  return {
    lastTab: fieldValue('lastTab', raw.lastTab),
    nodeMode: fieldValue('nodeMode', raw.nodeMode),
    overviewMode: fieldValue('overviewMode', raw.overviewMode),
    mapLens: fieldValue('mapLens', raw.mapLens),
    otherStates: fieldValue('otherStates', raw.otherStates),
    closedSparks: fieldValue('closedSparks', raw.closedSparks),
    archived: fieldValue('archived', raw.archived),
    configWidth: fieldValue('configWidth', raw.configWidth),
  }
}

/**
 * Write one field through, leaving every other remembered field as the tab stored it. A pick that
 * leaves the effective value where it was is not a write at all; a storage that refuses the read
 * or the write leaves the tab with no memory rather than an in-memory shadow of one.
 */
export function rememberView<K extends keyof ViewMemory>(
  field: K,
  value: ViewMemory[K],
  storage?: ViewMemoryStorage | null,
): void {
  const held = storageOf(storage)
  if (held === null) return
  const raw = rawRecord(held)
  if (fieldValue(field, raw?.[field]) === value) return
  try {
    held.setItem(VIEW_MEMORY_KEY, JSON.stringify({ ...(raw ?? {}), [field]: value }))
  } catch {
    /* No storage, no memory: the screen keeps the value it already shows, and the next mount starts
       from the factory defaults. */
  }
}
