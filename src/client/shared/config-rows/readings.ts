/**
 * How one reading is read: which layers a key's declaration accepts, the text a cell spells, the
 * per-host sources of a host-keyed cell, whether a value lives on the layer being edited, and
 * the dropdown state a pick draws.
 */
import type { ConfigValue } from 'superworker-core'
import type { ConfigEntry, ConfigLayer } from '../../../host/project-config.ts'
import type { ConfigScope } from './scope.ts'
/** Whether this key's declaration lets a line carry it: the reading hands the layers the engine declared. */
export function takesLineLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers?.includes('cycle') ?? false
}

/** Whether this key's declaration lets a node carry it: the reading hands the layers the engine declared. */
export function takesNodeLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers?.includes('node') ?? false
}

/** Whether this key's declaration lets the project layer carry it; an unreadable declaration keeps the row so nothing is dropped. */
export function takesProjectLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers === undefined || entry.layers.includes('project')
}

/** The project page's layer test: the layer it edits is the wide one, so every printed key is at home. */
export function takesEveryLayer(_entry: ConfigEntry | undefined): boolean {
  return true
}

/**
 * Whether a reading states a value at all: the tool prints its own dash for an unset cell, and a free
 * word can also be the empty string; both say "nobody on this chain said anything".
 */
export function unstated(value: string | undefined): boolean {
  return value === undefined || value.length === 0 || value === '-'
}

/**
 * A scalar reading spelled as the text a control takes.
 *
 * The engine hands typed values (a count is a number, a switch is the word `on` / `off`), and every
 * control on these pages speaks text, so this is the one place the two meet. A table spells empty: a
 * caller asking one string of a host-keyed cell is asking the wrong question, and `routeMapOf` is where
 * that question belongs.
 */
export function configText(entry: ConfigEntry | undefined): string {
  const value = entry?.value
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return ''
  return String(value)
}

/**
 * One cell's layer per host: the per-host map when the engine printed one, else the single layer the
 * cell states under every host it names.
 *
 * A host-keyed cell's entries can come from different layers at once — a line stating its own harness's
 * route while the project keeps the other harness's — so "which layer is this row on" has one answer
 * per host. Handing the cell's single `layer` word to every host would credit each of them with the
 * narrowest layer that said anything, which for most of them is a layer that said nothing about them.
 */
export function sourcesOf(entry: ConfigEntry | undefined, localHost?: string): Readonly<Record<string, ConfigLayer>> {
  if (entry === undefined) return {}
  if (entry.sources !== undefined) return entry.sources
  const value = entry.value
  const layer = entry.layer
  if (layer === null) return {}
  if (typeof value === 'string') {
    /* Legacy single-word route cells belong to the driving host alone. */
    if (localHost === undefined || unstated(value)) return {}
    return { [localHost]: layer }
  }
  if (value === null || typeof value !== 'object') return {}
  const out: Record<string, ConfigLayer> = {}
  for (const host of Object.keys(value)) out[host] = layer
  return out
}

/** Which layer stated one host's entry of a host-keyed cell; `null` when this host's entry came from nowhere. */
export function sourceOfHost(entry: ConfigEntry | undefined, host: string, localHost?: string): ConfigLayer | null {
  return sourcesOf(entry, localHost)[host] ?? null
}

/**
 * Whether this row's value lives on the layer the page edits: the page's override ink and its reset
 * text button both read it.
 * @param entry - The row's reading; undefined when the reading does not hold the key.
 * @param scope - The page in hand: `project` edits the project layer, `line` the picked line's.
 */
export function overriddenOn(
  entry: ConfigEntry | undefined,
  scope: ConfigScope,
  globalEntry?: ConfigEntry | undefined,
): boolean {
  if (entry === undefined) return false
  if (scope === 'node') return entry.layer === 'node'
  if (scope === 'line') return entry.layer === 'cycle'
  if (entry.layer !== 'project') return false
  /* The project page's own rule: an entry identical to the machine layer's is the machine's word
   * showing through, not this project's, and it carries no reset. Values are compared in their own
   * types, so a table equals a table by content and a scalar by value. */
  if (globalEntry !== undefined && sameValue(entry.value, globalEntry.value)) return false
  return true
}

/** Whether two readings hold the same value: compared as JSON, since a value may be a scalar or a table. */
function sameValue(left: ConfigValue | null, right: ConfigValue | null): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null)
}

export interface PickState {
  /** The option that should be selected; an empty string when nothing matches (left blank). */
  readonly value: string
  /** The off-list entry: a value present in the reading but not among the options, promoted to an option; `null` when none. */
  readonly extra: string | null
}

/**
 * Which dropdown option to pick: when the reading has no value for the key, none is chosen (left
 * blank) rather than defaulting to the first option.
 *
 * A controlled select with a `value` matching no option falls back to the first one by the
 * browser's own hand — `worktree_mode` would land on its first declared word and `test_tier` on
 * its first, exactly the two keys' factory default words, leaving the reader unable to tell
 * "absent from the record" from "the record says that word". Nothing is drawn for what does not
 * exist: this function blocks that move up front, leaving the select blank when there is no value.
 * When the value exists in the reading but not among the options handed in (a word the engine's
 * declaration grew since the reading was laid out), it is not hidden: it is promoted to an option
 * on the spot, keeping the view consistent with the record.
 */
export function pickState(entry: ConfigEntry | undefined, options: readonly string[]): PickState {
  const value = configText(entry)
  if (value.length === 0) return { value: '', extra: null }
  return options.includes(value) ? { value, extra: null } : { value, extra: value }
}
