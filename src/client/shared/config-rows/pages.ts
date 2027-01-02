/**
 * The reading face's page assembly: which rows a scope draws, in which block — the project page,
 * the narrow line and node pages, and the plugin pair assembly every page shares.
 */
import type { ConfigEntry } from '../../../host/project-config.ts'
import { dependencyGateOf, KIT_KNOB_KEYS, type ConfigGate, type ConfigScope } from './scope.ts'
import { CONFIG_PLUGINS, type ConfigPlugin } from './plugin.ts'
import {
  KNOWN_CONFIG_ROWS,
  KNOWN_LINE_ROWS,
  KNOWN_NODE_ROWS,
  LINE_COMMON_KEYS,
  PROJECT_COMMON_KEYS,
  PROJECT_REVIEW_KEYS,
  PROJECT_SETTINGS_KEYS,
  captionFor,
  unregisteredRow,
  type ConfigPage,
  type ConfigPlug,
  type ConfigPluginPair,
  type ConfigRow,
} from './rows.ts'
import { overriddenOn, takesEveryLayer, takesLineLayer, takesNodeLayer, takesProjectLayer } from './readings.ts'
import { hasConfiguredHost } from './routes.ts'
import { configGroupsOf } from './groups.ts'
/** What one plugin's two rows read off the chain, before either is drawn. */
interface PluginReading {
  readonly switchKey: string
  readonly switchEntry: ConfigEntry | undefined
  readonly limitKey: string
  readonly limitEntry: ConfigEntry | undefined
  readonly plug: ConfigPlug
}

/**
 * The switch key the reading carries for this plugin: its own declaration's spellings, first one
 * present wins. `null` when the reading prints none of them — a plugin this reading cannot show.
 */
function switchKeyOf(plugin: ConfigPlugin, entries: Readonly<Record<string, ConfigEntry>>): string | null {
  for (const key of plugin.switches) {
    if (entries[key] !== undefined) return key
  }
  return null
}

/**
 * One plugin's reading, grown from the chain: the pair of knobs, whether the switch is on, and
 * whether the plugin's parent stands in the way. Every printed plugin is asked on every page — a
 * plugin's dependency is its own `requires`, which the reading's `plugin` and `requires` cells
 * carry — so there is no per-page asking judgment left to make here.
 */
function pluginReadingOf(
  plugin: ConfigPlugin,
  entries: Readonly<Record<string, ConfigEntry>>,
): PluginReading | null {
  const switchKey = switchKeyOf(plugin, entries)
  if (switchKey === null) return null
  const switchEntry = entries[switchKey]
  const limitEntry = entries[plugin.limit]
  const on = switchEntry?.value === 'on'
  const gate = dependencyGateOf(switchKey, switchEntry, entries)
  const plug: ConfigPlug = { switchKey, limitKey: plugin.limit, on, gated: gate !== undefined }
  return { switchKey, switchEntry, limitKey: plugin.limit, limitEntry, plug }
}

/** One described row carrying the candidates its reading grew, or falling back to a text box when the declaration states none. */
function rowFor(known: ConfigRow, entry: ConfigEntry | undefined): ConfigRow {
  if (known.kind !== 'pick') return known
  const options = entry?.options
  return options !== undefined && options.length > 0 ? { ...known, options } : { ...known, kind: 'text' }
}

/** Lay the gate a row's own reading states onto the row: a closed gate draws grayed with its dependency word. */
function withGate(row: ConfigRow, entry: ConfigEntry | undefined, entries: Readonly<Record<string, ConfigEntry>>): ConfigRow {
  const gate = dependencyGateOf(row.key, entry, entries)
  return gate === undefined ? row : { ...row, gate }
}

/** The kit switch row: the plugin's name and sentence, one name under both scopes. */
function pluginSwitchRowOf(reading: PluginReading, scope: ConfigScope): ConfigRow {
  const base = KNOWN_CONFIG_ROWS[reading.switchKey] ?? unregisteredRow(reading.switchKey)
  const caption = captionFor(reading.switchKey, base.caption, scope)
  return rowFor({ ...base, caption, plug: reading.plug }, reading.switchEntry)
}

/** The plugin's limit row: the numeric knob it fires on, with the line-flavored sentence on the line page. */
function pluginLimitRowOf(reading: PluginReading, scope: ConfigScope): ConfigRow {
  const base = KNOWN_CONFIG_ROWS[reading.limitKey] ?? unregisteredRow(reading.limitKey)
  const caption = captionFor(reading.limitKey, base.caption, scope)
  return rowFor({ ...base, caption, plug: reading.plug }, reading.limitEntry)
}

/** What one plugin's shared assembly lays out for a page: the pair, what hangs beside it, and the advanced block's half. */
interface PluginAssembly {
  readonly reading: PluginReading
  /** The switch row; a parented plugin's rows wear the parent's gate while the parent is off. */
  readonly switchRow: ConfigRow
  /** The limit row, when the switch is on and the reading states the limit on this page's layer. */
  readonly limitRow: ConfigRow | null
  /** The extras and routing rows, in drawn order; `thresholdRows` carries them beside the limit. */
  readonly extraRows: readonly ConfigRow[]
  /** The limit followed by the extras and routing rows: what the page folds into its advanced block. */
  readonly thresholdRows: readonly ConfigRow[]
}

/** The module card's pair for one assembled plugin: the extras ride along only when any drew. */
function pluginPairOf(plugin: ConfigPlugin, assembly: PluginAssembly): ConfigPluginPair {
  const { switchRow, limitRow, extraRows } = assembly
  return { pluginId: plugin.id, switchRow, limitRow, ...(extraRows.length > 0 ? { extraRows } : {}) }
}

/**
 * One plugin's row assembly, written once for every page: the switch and limit pair, the extras,
 * and the routing trio, judged off the chain and filtered by the page's own layer test — the
 * project page hands in {@link takesEveryLayer}, a narrow page its own. The keys the assembly
 * draws or hides are claimed in `placed` either way, so a page's leftover pass never refiles
 * them; where each row lands is the page's alone to decide.
 */
function pluginAssemblyOf(
  plugin: ConfigPlugin,
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  takesLayer: (entry: ConfigEntry | undefined) => boolean,
  placed: Set<string>,
): PluginAssembly | null {
  const switchKey = switchKeyOf(plugin, entries)
  if (switchKey === null) return null
  /* A standalone inspection speaks only where its declaration hands this page's layer a row; a
   * parented plugin's switch is the kit block's row, claimed or dropped there already. */
  if (plugin.parent === undefined && !takesLayer(entries[switchKey])) return null
  const reading = pluginReadingOf(plugin, entries)
  if (reading === null) return null
  const parentGate: ConfigGate | undefined = plugin.parent !== undefined && reading.plug.gated
    ? { knob: plugin.parent }
    : undefined
  const gated = (row: ConfigRow): ConfigRow => (parentGate === undefined ? row : { ...row, gate: parentGate })
  const switchRow = gated(pluginSwitchRowOf(reading, scope))
  if (plugin.parent === undefined) placed.add(switchKey)
  placed.add(reading.limitKey)
  const thresholdRows: ConfigRow[] = []
  let limitRow: ConfigRow | null = null
  const limitEntry = entries[reading.limitKey]
  if (reading.plug.on && limitEntry !== undefined && takesLayer(limitEntry)) {
    limitRow = gated(pluginLimitRowOf(reading, scope))
    thresholdRows.push(limitRow)
  }
  const extraRows: ConfigRow[] = []
  for (const extraKey of plugin.extras ?? []) {
    placed.add(extraKey)
    const extraEntry = entries[extraKey]
    if (reading.plug.on && extraEntry !== undefined && takesLayer(extraEntry)) {
      const extraRow = gated(leftoverRowOf(extraKey, extraEntry, scope))
      extraRows.push(extraRow)
      thresholdRows.push(extraRow)
    }
  }
  if (plugin.routing !== undefined) {
    const { host, model, onOffline } = plugin.routing
    placed.add(host)
    placed.add(model)
    placed.add(onOffline)
    const routeKeys = hasConfiguredHost(entries, host) ? [host, model, onOffline] : [host, model]
    if (reading.plug.on) {
      for (const routeKey of routeKeys) {
        const routeEntry = entries[routeKey]
        if (routeEntry === undefined || !takesLayer(routeEntry)) continue
        const routeRow = gated(leftoverRowOf(routeKey, routeEntry, scope))
        extraRows.push(routeRow)
        thresholdRows.push(routeRow)
      }
    }
  }
  return { reading, switchRow, limitRow, extraRows, thresholdRows }
}

/** The rows named by a key list, in the list's order: a key absent from the reading gets no row. */
function rowsOfKeys(
  keys: readonly string[],
  entries: Readonly<Record<string, ConfigEntry>>,
  describe: (key: string) => ConfigRow | undefined,
): ConfigRow[] {
  const rows: ConfigRow[] = []
  for (const key of keys) {
    const entry = entries[key]
    if (entry === undefined) continue
    const known = describe(key)
    if (known === undefined) continue
    rows.push(rowFor(known, entry))
  }
  return rows
}

/** The kit block's rows for one scope: the kit's own knobs, then the parented plugins' switches, each gated off the chain it was read from. The knobs speak the line-flavored caption under the line picker. */
function kitRowsOf(entries: Readonly<Record<string, ConfigEntry>>, scope: ConfigScope): readonly ConfigRow[] {
  const knobs = rowsOfKeys(KIT_KNOB_KEYS, entries, (key) => {
    const known = KNOWN_CONFIG_ROWS[key]
    if (known === undefined) return undefined
    return { ...known, caption: captionFor(key, known.caption, scope) }
  }).map((row) => withGate(row, entries[row.key], entries))
  const switches: ConfigRow[] = []
  for (const plugin of CONFIG_PLUGINS) {
    if (plugin.parent === undefined) continue
    const reading = pluginReadingOf(plugin, entries)
    if (reading === null) continue
    const row = pluginSwitchRowOf(reading, scope)
    switches.push(reading.plug.gated ? { ...row, gate: { knob: plugin.parent } } : row)
  }
  return [...knobs, ...switches]
}

/** The per-node review rows for one scope: the node's own convergence knobs, distinct from the drained-line acceptance. */
function reviewRowsOf(entries: Readonly<Record<string, ConfigEntry>>, scope: ConfigScope): readonly ConfigRow[] {
  return rowsOfKeys(PROJECT_REVIEW_KEYS, entries, (key) => {
    const known = KNOWN_CONFIG_ROWS[key]
    if (known === undefined) return undefined
    return { ...known, caption: captionFor(key, known.caption, scope) }
  }).map((row) => withGate(row, entries[row.key], entries))
}

/**
 * The page that key does not fit anywhere else on: a key this table knows but the scope has no place
 * for, and every key it does not know at all. Drawn with the table's description where there is one,
 * so nothing a reading printed is dropped.
 */
function leftoverRowOf(key: string, entry: ConfigEntry, scope: ConfigScope): ConfigRow {
  if (scope !== 'project') {
    const narrow = scope === 'node' ? KNOWN_NODE_ROWS[key] : KNOWN_LINE_ROWS[key]
    if (narrow !== undefined) return rowFor(narrow, entry)
    const known = KNOWN_CONFIG_ROWS[key]
    if (known !== undefined) return rowFor({ ...known, caption: captionFor(key, known.caption, scope) }, entry)
    return rowFor(unregisteredRow(key), entry)
  }
  const known = KNOWN_CONFIG_ROWS[key]
  return rowFor(known ?? unregisteredRow(key), entry)
}

/** Whether any row of these lives on the layer the page edits. */
function anyOverridden(rows: readonly ConfigRow[], entries: Readonly<Record<string, ConfigEntry>>, scope: ConfigScope): boolean {
  return rows.some((row) => overriddenOn(entries[row.key], scope))
}

/**
 * This project's page: the frequent settings, the code kit's block, the per-node review block, the
 * standalone inspection switch, and the folded block of initialisation settings plus the enabled
 * plugins' limits. Every key the reading prints lands in exactly one of them.
 * @param entries - The key to "value + layer (+ candidates, layers)" table read out of `config list`.
 */
export function projectPageOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  const scope: ConfigScope = 'project'
  const placed = new Set<string>([...PROJECT_COMMON_KEYS, ...PROJECT_SETTINGS_KEYS, ...KIT_KNOB_KEYS, ...PROJECT_REVIEW_KEYS])
  const common = rowsOfKeys(PROJECT_COMMON_KEYS, entries, (key) => KNOWN_CONFIG_ROWS[key])
  const kit = kitRowsOf(entries, scope)
  for (const row of kit) placed.add(row.key)
  const review = reviewRowsOf(entries, scope)
  const plugins: ConfigRow[] = []
  const thresholds: ConfigRow[] = []
  const kitPlugins: ConfigPluginPair[] = []
  let acceptance: ConfigPluginPair | null = null
  for (const plugin of CONFIG_PLUGINS) {
    const assembly = pluginAssemblyOf(plugin, entries, scope, takesEveryLayer, placed)
    if (assembly === null) continue
    thresholds.push(...assembly.thresholdRows)
    if (plugin.parent !== undefined) {
      kitPlugins.push(pluginPairOf(plugin, assembly))
      continue
    }
    plugins.push(assembly.switchRow)
    if (assembly.reading.switchKey === 'review_auto') {
      acceptance = { pluginId: plugin.id, switchRow: assembly.switchRow, limitRow: assembly.limitRow }
    }
  }
  const settings = rowsOfKeys(PROJECT_SETTINGS_KEYS, entries, (key) => KNOWN_CONFIG_ROWS[key])
  const leftovers = Object.entries(entries)
    .filter(([key, entry]) => !placed.has(key) && takesProjectLayer(entry))
    .map(([key, entry]) => leftoverRowOf(key, entry, scope))
  const rows = [...settings, ...leftovers]
  const kitSwitch = kit.find((row) => row.key === 'code') ?? null
  const kitKnobs = kit.filter((row) => row.key === 'test_tier' || row.key === 'doc_sync')
  const page = {
    scope,
    common,
    kit,
    review,
    plugins,
    advanced: {
      rows,
      thresholds,
      touched: anyOverridden([...rows, ...thresholds], entries, scope),
    },
    modules: {
      kitSwitch,
      kitKnobs,
      kitPlugins,
      reviewRows: review,
      acceptance,
      generalRows: rows,
    },
  }
  return { ...page, groups: configGroupsOf(page) }
}

/**
 * This line's page: the engine's own line knobs first, then the folded block holding the kit's rows,
 * the per-node review rows, the switches of the plugins that take a line statement, the keys no
 * other block took, and the enabled plugins' limits — the line's own statements of them, or nothing
 * where it inherits.
 *
 * Only keys the declaration lets a line carry get a row here: a wide-only knob is not a line setting,
 * and drawing it would offer a write the tool refuses.
 * @param entries - The key to "value + layer (+ candidates, layers)" table read out of `config list --cycle`.
 */
function narrowPageOf(
  scope: 'line' | 'node',
  entries: Readonly<Record<string, ConfigEntry>>,
  takesLayer: (entry: ConfigEntry | undefined) => boolean,
): ConfigPage {
  const placed = new Set<string>(LINE_COMMON_KEYS)
  const common = rowsOfKeys(LINE_COMMON_KEYS, entries, (key) => (scope === 'node' ? KNOWN_NODE_ROWS[key] : KNOWN_LINE_ROWS[key]))
    .filter((row) => scope === 'line' || takesLayer(entries[row.key]))
  /* The kit and the per-node review rows lead the fold, each under its own subhead; a key that takes
   * the narrow layer but is not drawn there is a leftover, whatever block it sits under on the wide
   * page. */
  const kit = kitRowsOf(entries, scope).filter((row) => takesLayer(entries[row.key]))
  const review = reviewRowsOf(entries, scope).filter((row) => takesLayer(entries[row.key]))
  for (const row of [...kit, ...review]) placed.add(row.key)
  const rows: ConfigRow[] = []
  const thresholds: ConfigRow[] = []
  const kitPlugins: ConfigPluginPair[] = []
  let acceptance: ConfigPluginPair | null = null
  for (const plugin of CONFIG_PLUGINS) {
    const assembly = pluginAssemblyOf(plugin, entries, scope, takesLayer, placed)
    if (assembly === null) continue
    thresholds.push(...assembly.thresholdRows)
    if (plugin.parent !== undefined) {
      /* The pair stands only where the kit block can carry the switch; the assembly claimed the
       * plugin's keys either way, so the leftover pass does not refile them. */
      if (takesLayer(entries[assembly.reading.switchKey])) kitPlugins.push(pluginPairOf(plugin, assembly))
      continue
    }
    rows.push(assembly.switchRow)
    if (assembly.reading.switchKey === 'review_auto') {
      acceptance = { pluginId: plugin.id, switchRow: assembly.switchRow, limitRow: assembly.limitRow }
    }
  }
  const leftovers: ConfigRow[] = []
  for (const [key, entry] of Object.entries(entries)) {
    if (placed.has(key) || !takesLayer(entry)) continue
    placed.add(key)
    const row = leftoverRowOf(key, entry, scope)
    rows.push(row)
    leftovers.push(row)
  }
  const kitSwitch = kit.find((row) => row.key === 'code') ?? null
  const kitKnobs = kit.filter((row) => row.key === 'test_tier' || row.key === 'doc_sync')
  const page = {
    scope,
    common,
    kit,
    review,
    plugins: [],
    advanced: {
      rows,
      thresholds,
      touched: anyOverridden(
        scope === 'line'
          ? [...kit, ...review, ...rows, ...thresholds]
          : [...common, ...kit, ...review, ...rows, ...thresholds],
        entries,
        scope,
      ),
    },
    modules: {
      kitSwitch,
      kitKnobs,
      kitPlugins,
      reviewRows: review,
      acceptance,
      generalRows: leftovers,
    },
  }
  return { ...page, groups: configGroupsOf(page) }
}

export function linePageOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  return narrowPageOf('line', entries, takesLineLayer)
}

/**
 * This node's page: only keys whose declaration accepts the `node` layer, laid out through the
 * same module cards and plugin routing pairs as the line page.
 */
export function nodePageOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  return narrowPageOf('node', entries, takesNodeLayer)
}

/**
 * The page in the scope handed in. One call so a caller that draws all scopes reads one signature.
 * @param scope - Which page: this project's defaults, one line's chain, or one node's chain.
 * @param entries - The table read out of `config list` (or `--cycle` / `--node`).
 */
export function configPageOf(scope: ConfigScope, entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  if (scope === 'line') return linePageOf(entries)
  if (scope === 'node') return nodePageOf(entries)
  return projectPageOf(entries)
}
