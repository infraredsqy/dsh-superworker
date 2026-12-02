/**
 * The reading face of the settings view: how known keys are described (display name, caption,
 * control kind, the smallest number they take); the pages themselves grow out of the `config list`
 * reading, dropdown candidates included — those are the engine's own declaration, handed in with
 * the reading, and this side spells none of them.
 *
 * No JSX and no DOM here, so it can be measured standalone where no browser is installed. The tool
 * is the single source of settings keys, so this file does not declare "which keys the tool has":
 * every key in the reading gets a row — registered keys are described per this table, unregistered
 * ones show the key name directly with a text box; keys absent from the reading get no row here —
 * nothing is drawn for what does not exist.
 *
 * A page is read in one of two scopes, and the scope decides what the rows are: the project's own
 * defaults (`config list`) or the chain one line can see (`config list --cycle`). The frequent rows
 * stand first; the four automatic-inspection plugins stand together as switches, each pair grown
 * from the declaration (the switch and the limit it fires on); and everything a reader sets once
 * at project birth — plus the enabled plugins' limits — folds into the advanced block. A plugin
 * whose switch is off hides its limit row: nothing is asked of a plugin that is not on.
 *
 * The names a row carries are dictionary KEYS, never the words themselves: which language they read
 * in is decided where the row is drawn, by the translator handed to {@link rowWords}.
 */
import type { ConfigEntry, ConfigLayer } from '../host/project-config.ts'
import type { ModelRoute } from '../host/seams.ts'
import type { Translate } from './locale.ts'
import type { WordKey } from './locales/index.ts'

/**
 * How a row's value is held. Every kind draws a control the tool can answer:
 * the write road judges, and a refusal returns the control to its place.
 *
 * `model` is the one kind whose candidates are not a declaration but a live reading of the host: the
 * routes it can open a session on, handed in with the reading (`SuperworkerConfigReading.routes`). It
 * draws as a picker with the value spelled `provider/model`, and its "nothing stated" choice is the
 * chain below this layer.
 */
export type ControlKind = 'pick' | 'num' | 'toggle' | 'text' | 'model'

/**
 * The scope a page is read in: this project's defaults, or the chain one line sees.
 *
 * The scope decides two things and nothing else does. Which layer is "the layer being edited" (the
 * project's own, or that line's), so "this row is overridden here" has one answer per page; and what
 * an empty commit means — the project page's knob always has a layer below it, the line page's does
 * not, so only the line page can take an entry off by clearing its control.
 */
export type ConfigScope = 'project' | 'line'

/** Each scope's own word, as a dictionary key. */
export const SCOPE_WORDS: Readonly<Record<ConfigScope, WordKey>> = {
  project: 'config.scope.project',
  line: 'config.scope.line',
}

/** The word a numeric box takes for "no bound": the engine's own spelling, carried as data and never translated. */
export const UNLIMITED_VALUE = 'unlimited'

/**
 * The plugins a project can turn on, as the two knobs each declares: the switch that enables it and
 * the numeric limit it fires on. The list is this table's — the same table that names the knobs —
 * because a reading cannot pair a switch with its limit: the declaration states each knob on its
 * own, and no cell says "these two are one plugin". The pairing is what the 自动巡检 block is made
 * of, so it is stated once, beside the row table it names.
 *
 * `switches` is a list because the issue plugin once declared the older key `issue_repair`: a
 * reading prints one switch or the other, never both, and the first one present is the plugin's.
 */
export interface ConfigPlugin {
  /** The switch keys this plugin has been declared under, oldest last; the first one present in a reading wins. */
  readonly switches: readonly string[]
  /** The numeric limit the plugin fires on. */
  readonly limit: string
}

export const CONFIG_PLUGINS: readonly ConfigPlugin[] = [
  { switches: ['issue_pool', 'issue_repair'], limit: 'issue_pool_weight_limit' },
  { switches: ['test_audit'], limit: 'test_seconds_limit' },
  { switches: ['review_auto'], limit: 'max_review_rounds' },
  { switches: ['file_split'], limit: 'split_line_threshold' },
]

/**
 * What a switch or a limit row knows about the plugin it belongs to: both rows of one plugin carry
 * the same view, so the switch can warn and offer the recommended value, and the limit row can say
 * why it is asked for.
 */
export interface ConfigPlug {
  /** The switch key in force in this reading (one of the plugin's declared spellings). */
  readonly switchKey: string
  /** The limit key the switch fires on. */
  readonly limitKey: string
  /** The switch in force says on. */
  readonly on: boolean
  /**
   * Whether the declaration asks this plugin on the page in hand: the project page asks every
   * plugin (the project's defaults apply to whatever lines run under them); a line page asks only a
   * plugin whose `applies_to` names the line's kind. A declaration stating no `applies_to` is asked
   * on every line, `none` included — the engine's own reading of the cell.
   */
  readonly asked: boolean
  /** The line kinds the declaration subscribes to, as the engine spells them; empty means every kind. */
  readonly kinds: readonly string[]
  /** The chain states no limit for this plugin: the warning and the one-press fill both read it. */
  readonly limitUnset: boolean
  /** The limit the declaration recommends, as the text a box takes; `null` when it states none. */
  readonly recommended: string | null
  /** On, asked, and no limit stated anywhere in the chain: the row warns, and the folded block says so. */
  readonly warning: boolean
}

export interface ConfigRow {
  readonly key: string
  /**
   * The name in the label cell, as a dictionary key.
   *
   * `null` for a key this table does not know: that key has no name of its own to translate — the key
   * name is a word out of the records, and it is printed as it stands in every language.
   */
  readonly name: WordKey | null
  /** The one sentence under the name, as a dictionary key. */
  readonly caption: WordKey
  readonly kind: ControlKind
  /** Only the dropdown kind has it, and only because the reading grew it there: the words the engine's declaration accepts, in the order the engine states them. */
  readonly options?: readonly string[]
  /** A numeric row's smallest accepted whole number; absent means 1. */
  readonly min?: number
  /**
   * A numeric row whose empty box states {@link UNLIMITED_VALUE} on the layer it edits instead of
   * taking the entry off: the review round cap, whose "leave it blank for no limit" is a value the
   * engine carries, not an absence.
   */
  readonly blankUnlimited?: true
  /** The automatic-inspection plugin this switch or limit row belongs to; absent on ordinary rows. */
  readonly plug?: ConfigPlug
}

/** The advanced block of one page: the rows folded under its head, and the enabled plugins' limits inside it. */
export interface ConfigAdvanced {
  /** The ordinary rows of the folded block: the project's initialisation settings, or the line's plugin switches, plus any key this table does not describe. */
  readonly rows: readonly ConfigRow[]
  /** The limits of the plugins that are on. A plugin that is off hides its limit row. */
  readonly thresholds: readonly ConfigRow[]
  /**
   * At least one row inside the block lives on the scope's own layer: folded, the head says so in the
   * override ink instead of hiding the fact that a value inside was set here.
   */
  readonly touched: boolean
}

/** One scope's page, as the view draws it. */
export interface ConfigPage {
  readonly scope: ConfigScope
  /** The frequent rows: what a reader changes week to week. */
  readonly common: readonly ConfigRow[]
  /** The automatic-inspection switches, in their own block. Empty on the line page, which folds them into `advanced`. */
  readonly plugins: readonly ConfigRow[]
  readonly advanced: ConfigAdvanced
  /** A plugin is on, asked, and states no limit: the folded head warns while a limit is missing. */
  readonly warning: boolean
}

/**
 * How known keys are described, in the order readers meet them. The candidates a dropdown offers are
 * not described here: they are the engine's own declaration, handed in with the reading and grown
 * onto the row where the page is laid out. A key the declaration gives no vocabulary to falls back to
 * a text box there — so the table also keeps no copy that could drift from the engine's word list.
 *
 * `issue_repair` is the older reading of the two issue switches: tools that print it still get a
 * name and a sentence here, and a reading prints one switch or the other, never both.
 */
export const KNOWN_CONFIG_ROWS: Readonly<Record<string, ConfigRow>> = {
  worktree_mode: {
    key: 'worktree_mode',
    name: 'config.row.worktree_mode.name',
    caption: 'config.row.worktree_mode.caption',
    kind: 'pick',
  },
  test_tier: {
    key: 'test_tier',
    name: 'config.row.test_tier.name',
    caption: 'config.row.test_tier.caption',
    kind: 'pick',
  },
  answer: {
    key: 'answer',
    name: 'config.row.answer.name',
    caption: 'config.row.answer.caption',
    kind: 'pick',
  },
  model: {
    key: 'model',
    name: 'config.row.model.name',
    caption: 'config.row.model.caption',
    kind: 'model',
  },
  max_agents: {
    key: 'max_agents',
    name: 'config.row.max_agents.name',
    caption: 'config.row.max_agents.caption',
    kind: 'num',
  },
  parallel: {
    key: 'parallel',
    name: 'config.row.parallel.name',
    caption: 'config.row.parallel.caption',
    kind: 'num',
  },
  issue_repair: {
    key: 'issue_repair',
    name: 'config.row.issue_repair.name',
    caption: 'config.row.issue_repair.caption',
    kind: 'toggle',
  },
  issue_pool: {
    key: 'issue_pool',
    name: 'config.row.issue_pool.name',
    caption: 'config.row.issue_pool.caption',
    kind: 'toggle',
  },
  issue_pool_weight_limit: {
    key: 'issue_pool_weight_limit',
    name: 'config.row.issue_pool_weight_limit.name',
    caption: 'config.row.issue_pool_weight_limit.caption',
    kind: 'num',
  },
  test_audit: {
    key: 'test_audit',
    name: 'config.row.test_audit.name',
    caption: 'config.row.test_audit.caption',
    kind: 'toggle',
  },
  test_seconds_limit: {
    key: 'test_seconds_limit',
    name: 'config.row.test_seconds_limit.name',
    caption: 'config.row.test_seconds_limit.caption',
    kind: 'num',
  },
  review_auto: {
    key: 'review_auto',
    name: 'config.row.review_auto.name',
    caption: 'config.row.review_auto.caption',
    kind: 'toggle',
  },
  max_review_rounds: {
    key: 'max_review_rounds',
    name: 'config.row.max_review_rounds.name',
    caption: 'config.row.max_review_rounds.caption',
    kind: 'num',
    min: 0,
    blankUnlimited: true,
  },
  file_split: {
    key: 'file_split',
    name: 'config.row.file_split.name',
    caption: 'config.row.file_split.caption',
    kind: 'toggle',
  },
  split_line_threshold: {
    key: 'split_line_threshold',
    name: 'config.row.split_line_threshold.name',
    caption: 'config.row.split_line_threshold.caption',
    kind: 'num',
  },
}

/** The frequent rows of the project page, in the order readers meet them. */
export const PROJECT_COMMON_KEYS: readonly string[] = ['model', 'max_agents', 'parallel']

/** The project's initialisation settings: set once when the project is born, then left alone. */
export const PROJECT_SETTINGS_KEYS: readonly string[] = ['worktree_mode', 'test_tier', 'answer']

/** The frequent rows of a line's page, in the order readers meet them. */
export const LINE_COMMON_KEYS: readonly string[] = ['kind', 'model', 'parallel', 'when_shelved']

/** The caption under unregistered keys: the key name is already in the name cell, so this only says who judges the value. */
const UNREGISTERED_CAPTION: WordKey = 'config.unregistered-caption'

/** A key this table does not describe: the record's own word as the name, a text box as the control. */
function unregisteredRow(key: string): ConfigRow {
  return { key, name: null, caption: UNREGISTERED_CAPTION, kind: 'text' }
}

/**
 * The line's own rows, in the order readers meet them: the knobs the engine declares for the line
 * layer (the order the engine declares them), each speaking the line-flavored caption.
 */
const KNOWN_LINE_ROWS: Readonly<Record<string, ConfigRow>> = {
  kind: {
    key: 'kind',
    name: 'config.line.row.kind.name',
    caption: 'config.line.row.kind.caption',
    kind: 'pick',
  },
  model: {
    key: 'model',
    name: 'config.line.row.model.name',
    caption: 'config.line.row.model.caption',
    kind: 'model',
  },
  parallel: {
    key: 'parallel',
    name: 'config.line.row.parallel.name',
    caption: 'config.line.row.parallel.caption',
    kind: 'num',
  },
  when_shelved: {
    key: 'when_shelved',
    name: 'config.line.row.when_shelved.name',
    caption: 'config.line.row.when_shelved.caption',
    kind: 'pick',
  },
}

/** The plugin knobs a line may carry, with the line-flavored caption each speaks under the line picker. */
const KNOWN_LINE_PLUGIN_CAPTIONS: Readonly<Record<string, WordKey>> = {
  issue_repair: 'config.line.row.issue_pool.caption',
  issue_pool: 'config.line.row.issue_pool.caption',
  issue_pool_weight_limit: 'config.line.row.issue_pool_weight_limit.caption',
  test_audit: 'config.line.row.test_audit.caption',
  test_seconds_limit: 'config.line.row.test_seconds_limit.caption',
  review_auto: 'config.line.row.review_auto.caption',
  max_review_rounds: 'config.line.row.max_review_rounds.caption',
  file_split: 'config.line.row.file_split.caption',
  split_line_threshold: 'config.line.row.split_line_threshold.caption',
}

/** Whether this key's declaration lets a line carry it: the reading hands the layers the engine declared. */
function takesLineLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers?.includes('cycle') ?? false
}

/**
 * Whether a reading states a value at all: the tool prints its own dash for an unset cell, and a free
 * word can also be the empty string; both say "nobody on this chain said anything".
 */
function unstated(value: string | undefined): boolean {
  return value === undefined || value.length === 0 || value === '-'
}

/**
 * Whether this row's value lives on the layer the page edits: the page's override ink and its reset
 * text button both read it.
 * @param entry - The row's reading; undefined when the reading does not hold the key.
 * @param scope - The page in hand: `project` edits the project layer, `line` the picked line's.
 */
export function overriddenOn(entry: ConfigEntry | undefined, scope: ConfigScope): boolean {
  const layer: ConfigLayer = scope === 'project' ? 'project' : 'cycle'
  return entry !== undefined && entry.layer === layer
}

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

/** The line's kind as the chain reads it: `code` when nobody stated one (the engine's own default). */
function kindOf(entries: Readonly<Record<string, ConfigEntry>>): string {
  const held = entries['kind']?.value
  return unstated(held) ? 'code' : (held as string)
}

/** The value a plugin's limit declaration recommends, as the text a box takes; `null` when it states none. */
function recommendedText(value: ConfigEntry['recommended']): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return String(value)
}

/**
 * One plugin's reading, grown from the chain: the pair of knobs, whether the switch is on, whether the
 * declaration asks it on this page, and whether the chain states a limit at all.
 */
function pluginReadingOf(
  plugin: ConfigPlugin,
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
): PluginReading | null {
  const switchKey = switchKeyOf(plugin, entries)
  if (switchKey === null) return null
  const switchEntry = entries[switchKey]
  const limitEntry = entries[plugin.limit]
  const kinds = switchEntry?.applies_to ?? limitEntry?.applies_to ?? []
  const asked = scope === 'project' || kinds.length === 0 || kinds.includes(kindOf(entries))
  const limitUnset = unstated(limitEntry?.value)
  const on = switchEntry?.value === 'on'
  const warning = on && asked && limitUnset && limitEntry !== undefined
  const plug: ConfigPlug = {
    switchKey,
    limitKey: plugin.limit,
    on,
    asked,
    kinds,
    limitUnset,
    recommended: recommendedText(limitEntry?.recommended),
    warning,
  }
  return { switchKey, switchEntry, limitKey: plugin.limit, limitEntry, plug }
}

/** One described row carrying the candidates its reading grew, or falling back to a text box when the declaration states none. */
function rowFor(known: ConfigRow, entry: ConfigEntry | undefined): ConfigRow {
  if (known.kind !== 'pick') return known
  const options = entry?.options
  return options !== undefined && options.length > 0 ? { ...known, options } : { ...known, kind: 'text' }
}

/** The automatic-inspection switch row: the plugin's name and sentence, one name under both scopes. */
function pluginSwitchRowOf(reading: PluginReading, scope: ConfigScope): ConfigRow {
  const base = KNOWN_CONFIG_ROWS[reading.switchKey] ?? unregisteredRow(reading.switchKey)
  const caption = scope === 'line' ? KNOWN_LINE_PLUGIN_CAPTIONS[reading.switchKey] ?? base.caption : base.caption
  return rowFor({ ...base, caption, plug: reading.plug }, reading.switchEntry)
}

/** The plugin's limit row: the numeric knob it fires on, with the line-flavored sentence on the line page. */
function pluginLimitRowOf(reading: PluginReading, scope: ConfigScope): ConfigRow {
  const base = KNOWN_CONFIG_ROWS[reading.limitKey] ?? unregisteredRow(reading.limitKey)
  const caption = scope === 'line' ? KNOWN_LINE_PLUGIN_CAPTIONS[reading.limitKey] ?? base.caption : base.caption
  return rowFor({ ...base, caption, plug: reading.plug }, reading.limitEntry)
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

/**
 * The page that key does not fit anywhere else on: a key this table knows but the scope has no place
 * for, and every key it does not know at all. Drawn with the table's description where there is one,
 * so nothing a reading printed is dropped.
 */
function leftoverRowOf(key: string, entry: ConfigEntry, scope: ConfigScope): ConfigRow {
  if (scope === 'line') {
    const line = KNOWN_LINE_ROWS[key]
    if (line !== undefined) return rowFor(line, entry)
    const pluginCaption = KNOWN_LINE_PLUGIN_CAPTIONS[key]
    const known = KNOWN_CONFIG_ROWS[key]
    if (known !== undefined) return rowFor(pluginCaption === undefined ? known : { ...known, caption: pluginCaption }, entry)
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
 * This project's page: the frequent settings, the four inspection switches, and the folded block of
 * initialisation settings plus the enabled plugins' limits. Every key the reading prints lands in
 * exactly one of them.
 * @param entries - The key to "value + layer (+ candidates, layers)" table read out of `config list`.
 */
export function projectPageOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  const scope: ConfigScope = 'project'
  const placed = new Set<string>([...PROJECT_COMMON_KEYS, ...PROJECT_SETTINGS_KEYS])
  const common = rowsOfKeys(PROJECT_COMMON_KEYS, entries, (key) => KNOWN_CONFIG_ROWS[key])
  const plugins: ConfigRow[] = []
  const thresholds: ConfigRow[] = []
  let warning = false
  for (const plugin of CONFIG_PLUGINS) {
    const reading = pluginReadingOf(plugin, entries, scope)
    if (reading === null) continue
    placed.add(reading.switchKey)
    plugins.push(pluginSwitchRowOf(reading, scope))
    if (reading.plug.warning) warning = true
    /* A switch that is off hides its limit: nothing is asked of a plugin that will not fire. The
     * key stays claimed either way, so an off plugin's limit is not misfiled as an unknown setting. */
    if (!reading.plug.on) {
      placed.add(reading.limitKey)
      continue
    }
    if (reading.limitEntry === undefined) continue
    placed.add(reading.limitKey)
    thresholds.push(pluginLimitRowOf(reading, scope))
  }
  const settings = rowsOfKeys(PROJECT_SETTINGS_KEYS, entries, (key) => KNOWN_CONFIG_ROWS[key])
  const leftovers = Object.entries(entries)
    .filter(([key]) => !placed.has(key))
    .map(([key, entry]) => leftoverRowOf(key, entry, scope))
  const rows = [...settings, ...leftovers]
  return {
    scope,
    common,
    plugins,
    advanced: {
      rows,
      thresholds,
      touched: anyOverridden([...rows, ...thresholds], entries, scope),
    },
    warning,
  }
}

/**
 * This line's page: the engine's own line knobs first, then the folded block holding the inspection
 * switches (line statements of the same four plugins), the keys no other block took, and the enabled
 * plugins' limits — the line's own statements of them, or nothing where it inherits.
 *
 * Only keys the declaration lets a line carry get a row here: a wide-only knob is not a line setting,
 * and drawing it would offer a write the tool refuses.
 * @param entries - The key to "value + layer (+ candidates, layers)" table read out of `config list --cycle`.
 */
export function linePageOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  const scope: ConfigScope = 'line'
  const placed = new Set<string>(LINE_COMMON_KEYS)
  const common = rowsOfKeys(LINE_COMMON_KEYS, entries, (key) => KNOWN_LINE_ROWS[key])
  const rows: ConfigRow[] = []
  const thresholds: ConfigRow[] = []
  let warning = false
  for (const plugin of CONFIG_PLUGINS) {
    const switchKey = switchKeyOf(plugin, entries)
    if (switchKey === null || !takesLineLayer(entries[switchKey])) continue
    const reading = pluginReadingOf(plugin, entries, scope)
    if (reading === null) continue
    placed.add(reading.switchKey)
    /* The line page folds the switches into the advanced block: setting a line's inspection
     * statement is the rare errand, while reading the line's common knobs is the ordinary one. */
    rows.push(pluginSwitchRowOf(reading, scope))
    if (reading.plug.warning) warning = true
    placed.add(reading.limitKey)
    if (!reading.plug.on || reading.limitEntry === undefined) continue
    if (!takesLineLayer(reading.limitEntry)) continue
    thresholds.push(pluginLimitRowOf(reading, scope))
  }
  for (const [key, entry] of Object.entries(entries)) {
    if (placed.has(key) || !takesLineLayer(entry)) continue
    placed.add(key)
    rows.push(leftoverRowOf(key, entry, scope))
  }
  return {
    scope,
    common,
    plugins: [],
    advanced: {
      rows,
      thresholds,
      touched: anyOverridden([...rows, ...thresholds], entries, scope),
    },
    warning,
  }
}

/**
 * The page in the scope handed in. One call so a caller that draws both scopes reads one signature.
 * @param scope - Which page: this project's defaults, or the chain one line sees.
 * @param entries - The table read out of `config list` (or `config list --cycle`).
 */
export function configPageOf(scope: ConfigScope, entries: Readonly<Record<string, ConfigEntry>>): ConfigPage {
  return scope === 'line' ? linePageOf(entries) : projectPageOf(entries)
}

/**
 * The two words one row prints, in the reader's language.
 *
 * The translator comes in as the first argument rather than being reached for, so a caller can hand
 * in whichever language is in force; see `words.ts` for the same discipline.
 *
 * An unregistered key has no name of its own to translate: its name is the key itself, which is a
 * word out of the records and reads the same in every language.
 * @param t - The translator for the language in force.
 * @param row - The row whose words are wanted.
 */
export function rowWords(t: Translate, row: ConfigRow): { readonly name: string; readonly caption: string } {
  return { name: row.name === null ? row.key : t(row.name), caption: t(row.caption) }
}

/**
 * One provider's routes, in the order the host listed them: what a grouped picker needs, and nothing
 * more. Lives here rather than in the component because it is a reading of the host's answer, and
 * because this file is measurable where no browser is installed.
 *
 * The value is the route as the engine carries it (`provider/model`), the label the provider's own
 * name for the model: an id makes a poor thing to read, and a name makes a poor thing to store.
 */
export interface RouteGroup {
  readonly provider: string
  readonly name: string
  readonly models: readonly { readonly value: string; readonly name: string }[]
}

/**
 * Fold the host's flat route list into the groups a picker draws, keeping the host's own order — both
 * the provider order and, inside a provider, the order it advertised its models in. A provider that
 * appears twice in the list keeps one group; the routes are appended, never re-sorted.
 * @param routes - The routes handed in with the read, already de-duplicated by the host.
 */
export function routeGroupsOf(routes: readonly ModelRoute[]): readonly RouteGroup[] {
  const groups: RouteGroup[] = []
  const at = new Map<string, number>()
  for (const route of routes) {
    const value = `${route.provider}/${route.model}`
    const index = at.get(route.provider)
    if (index === undefined) {
      at.set(route.provider, groups.length)
      groups.push({ provider: route.provider, name: route.providerName, models: [{ value, name: route.name }] })
      continue
    }
    const held = groups[index]
    if (held !== undefined) groups[index] = { ...held, models: [...held.models, { value, name: route.name }] }
  }
  return groups
}

/**
 * The route a row's reading names, and whether it stands outside the catalogue: the picker needs both
 * — the value to select, and whether it must add that value as an option of its own.
 *
 * The tool prints an unstated reading as its own dash, and a free-word knob can also hold the empty
 * word; both say "nobody on this layer said anything", which is the picker's "follow the layer below".
 */
export function routeState(
  entry: ConfigEntry | undefined,
  routes: readonly ModelRoute[],
): { readonly value: string; readonly unset: boolean; readonly extra: string | null } {
  const held = entry?.value ?? ''
  const unset = unstated(held)
  if (unset) return { value: '', unset: true, extra: null }
  const offered = routes.some((route) => `${route.provider}/${route.model}` === held)
  return { value: held, unset: false, extra: offered ? null : held }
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
  const value = entry?.value ?? ''
  if (value.length === 0) return { value: '', extra: null }
  return options.includes(value) ? { value, extra: null } : { value, extra: value }
}
