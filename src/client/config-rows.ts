/**
 * The reading face of the settings view: how known keys are described (display name, caption,
 * control kind, the category it belongs in); the rows themselves grow out of the `config list`
 * reading, dropdown candidates included — those are the engine's own declaration, handed in with
 * the reading, and this side spells none of them.
 *
 * No JSX and no DOM here, so it can be measured standalone where no browser is installed. The tool
 * is the single source of settings keys, so this file does not declare "which keys the tool has":
 * every key in the reading gets a row — registered keys are described per this table, unregistered
 * ones show the key name directly with a text box; keys absent from the reading get no row here —
 * nothing is drawn for what does not exist.
 *
 * A row's category is part of its description here, not a reading-time guess: the settings page
 * stands an index down its left edge, one line per category, and each line's count is how many rows
 * that category holds.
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

/** The categories the index names, in the order they stand there. `line` is the pane's own category — one line picked at its head, not keys of the wide reading. */
export type ConfigGroup = 'general' | 'issue' | 'test' | 'review' | 'split' | 'line'

export const CONFIG_GROUPS: readonly ConfigGroup[] = ['general', 'issue', 'test', 'review', 'split', 'line']

/** Each category's name, as a dictionary key. */
export const GROUP_WORDS: Readonly<Record<ConfigGroup, WordKey>> = {
  general: 'config.group.general',
  issue: 'config.group.issue',
  test: 'config.group.test',
  review: 'config.group.review',
  split: 'config.group.split',
  line: 'config.group.line',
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
  /** The category whose section this row stands in. */
  readonly group: ConfigGroup
  /** Only the dropdown kind has it, and only because the reading grew it there: the words the engine's declaration accepts, in the order the engine states them. */
  readonly options?: readonly string[]
}

/**
 * How known keys are described, in the order readers meet them. The candidates a dropdown offers are
 * not described here: they are the engine's own declaration, handed in with the reading and grown
 * onto the row where {@link configRowsOf} lays the table out. A key the declaration gives no
 * vocabulary to falls back to a text box there — so the table also keeps no copy that could drift
 * from the engine's word list.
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
    group: 'general',
  },
  test_tier: {
    key: 'test_tier',
    name: 'config.row.test_tier.name',
    caption: 'config.row.test_tier.caption',
    kind: 'pick',
    group: 'general',
  },
  max_agents: {
    key: 'max_agents',
    name: 'config.row.max_agents.name',
    caption: 'config.row.max_agents.caption',
    kind: 'num',
    group: 'general',
  },
  parallel: {
    key: 'parallel',
    name: 'config.row.parallel.name',
    caption: 'config.row.parallel.caption',
    kind: 'num',
    group: 'general',
  },
  model: {
    key: 'model',
    name: 'config.row.model.name',
    caption: 'config.row.model.caption',
    kind: 'model',
    group: 'general',
  },
  issue_repair: {
    key: 'issue_repair',
    name: 'config.row.issue_repair.name',
    caption: 'config.row.issue_repair.caption',
    kind: 'toggle',
    group: 'issue',
  },
  issue_pool: {
    key: 'issue_pool',
    name: 'config.row.issue_pool.name',
    caption: 'config.row.issue_pool.caption',
    kind: 'toggle',
    group: 'issue',
  },
  issue_pool_weight_limit: {
    key: 'issue_pool_weight_limit',
    name: 'config.row.issue_pool_weight_limit.name',
    caption: 'config.row.issue_pool_weight_limit.caption',
    kind: 'num',
    group: 'issue',
  },
  test_audit: {
    key: 'test_audit',
    name: 'config.row.test_audit.name',
    caption: 'config.row.test_audit.caption',
    kind: 'toggle',
    group: 'test',
  },
  test_seconds_limit: {
    key: 'test_seconds_limit',
    name: 'config.row.test_seconds_limit.name',
    caption: 'config.row.test_seconds_limit.caption',
    kind: 'num',
    group: 'test',
  },
  review_auto: {
    key: 'review_auto',
    name: 'config.row.review_auto.name',
    caption: 'config.row.review_auto.caption',
    kind: 'toggle',
    group: 'review',
  },
  max_review_rounds: {
    key: 'max_review_rounds',
    name: 'config.row.max_review_rounds.name',
    caption: 'config.row.max_review_rounds.caption',
    kind: 'num',
    group: 'review',
  },
  file_split: {
    key: 'file_split',
    name: 'config.row.file_split.name',
    caption: 'config.row.file_split.caption',
    kind: 'toggle',
    group: 'split',
  },
  split_line_threshold: {
    key: 'split_line_threshold',
    name: 'config.row.split_line_threshold.name',
    caption: 'config.row.split_line_threshold.caption',
    kind: 'num',
    group: 'split',
  },
  answer: {
    key: 'answer',
    name: 'config.row.answer.name',
    caption: 'config.row.answer.caption',
    kind: 'pick',
    group: 'general',
  },
}

/** The caption under unregistered keys: the key name is already in the name cell, so this only says who judges the value. */
const UNREGISTERED_CAPTION: WordKey = 'config.unregistered-caption'

/**
 * The line's own rows, in the order readers meet them: the knobs the engine declares for the line
 * layer (the order the engine declares them), then any plugin knob the declaration lets a line carry,
 * in the reading's order. Names and captions are dictionary keys; the plugin knobs keep the names the
 * project rows use — the same knob, one name — and speak line-flavored captions.
 */
const KNOWN_LINE_ROWS: Readonly<Record<string, ConfigRow>> = {
  kind: {
    key: 'kind',
    name: 'config.line.row.kind.name',
    caption: 'config.line.row.kind.caption',
    kind: 'pick',
    group: 'line',
  },
  when_shelved: {
    key: 'when_shelved',
    name: 'config.line.row.when_shelved.name',
    caption: 'config.line.row.when_shelved.caption',
    kind: 'pick',
    group: 'line',
  },
  parallel: {
    key: 'parallel',
    name: 'config.line.row.parallel.name',
    caption: 'config.line.row.parallel.caption',
    kind: 'num',
    group: 'line',
  },
  model: {
    key: 'model',
    name: 'config.line.row.model.name',
    caption: 'config.line.row.model.caption',
    kind: 'model',
    group: 'line',
  },
}

/** The plugin knobs a line may carry, with the line-flavored caption each speaks under the line picker. */
const KNOWN_LINE_PLUGIN_CAPTIONS: Readonly<Record<string, WordKey>> = {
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
 * Grow the line category's rows out of a line reading: only keys the declaration lets a line carry
 * get rows, the engine's own line-layer knobs in their declared order first, the plugin knobs after,
 * and a key this table does not know drawn last with a text box — the same fallback the project rows
 * keep.
 * @param entries - The key to "value + layer (+ candidates, layers)" table read out of `config list --cycle`.
 */
export function lineRowsOf(entries: Readonly<Record<string, ConfigEntry>>): readonly ConfigRow[] {
  const rows: ConfigRow[] = []
  for (const known of Object.values(KNOWN_LINE_ROWS)) {
    const entry = entries[known.key]
    if (!takesLineLayer(entry)) continue
    rows.push(known.kind === 'pick' ? pickRowOf(known, entry?.options) : known)
  }
  for (const [key, entry] of Object.entries(entries)) {
    if (!takesLineLayer(entry) || KNOWN_LINE_ROWS[key] !== undefined) continue
    const known = KNOWN_CONFIG_ROWS[key]
    if (known === undefined) {
      rows.push({ key, name: null, caption: UNREGISTERED_CAPTION, kind: 'text', group: 'line' })
      continue
    }
    // A plugin knob keeps the name the project rows use — the same knob, one name — and speaks the
    // line-flavored caption.
    const line: ConfigRow = { ...known, caption: KNOWN_LINE_PLUGIN_CAPTIONS[key] ?? known.caption, group: 'line' }
    rows.push(known.kind === 'pick' ? pickRowOf(line, entry?.options) : line)
  }
  return rows
}

/**
 * Which category an unregistered key falls under: its prefix is the only thing this side knows
 * about it, and `issue_` / `test_` are the two plugins' own naming — a key they add later files
 * itself under the same category its siblings stand in.
 * @param key - A key printed by the tool that this table does not describe.
 */
export function groupOfUnregistered(key: string): ConfigGroup {
  if (key.startsWith('issue_')) return 'issue'
  if (key.startsWith('test_')) return 'test'
  if (key.startsWith('review_') || key.startsWith('max_review_')) return 'review'
  if (key.startsWith('split_')) return 'split'
  return 'general'
}

/**
 * Grow this view's rows out of a reading: only keys present in the reading get rows, none are added.
 *
 * Registered keys are laid out per {@link KNOWN_CONFIG_ROWS}, in its order too (the order readers
 * recognize, and one that does not wobble with the order the tool prints); a dropdown row's
 * candidates are the entry's own options, so the words offered are the engine's declaration and
 * nothing else. An unregistered key follows, in reading order, showing the key name directly with a
 * text box — the write side does not filter keys, and the tool judges whether a value is valid.
 * @param entries - The key to "value + layer (+ candidates)" table read out of `config list`.
 */
export function configRowsOf(entries: Readonly<Record<string, ConfigEntry>>): readonly ConfigRow[] {
  const rows: ConfigRow[] = []
  for (const known of Object.values(KNOWN_CONFIG_ROWS)) {
    const entry = entries[known.key]
    if (entry === undefined) continue
    rows.push(known.kind === 'pick' ? pickRowOf(known, entry.options) : known)
  }
  for (const key of Object.keys(entries)) {
    if (KNOWN_CONFIG_ROWS[key] === undefined) {
      rows.push({ key, name: null, caption: UNREGISTERED_CAPTION, kind: 'text', group: groupOfUnregistered(key) })
    }
  }
  return rows
}

/**
 * The dropdown row a reading grows: the candidates are the entry's own, handed in by the host from
 * the engine's declaration — this side keeps no list to compare against. A key the declaration gives
 * no vocabulary to has nothing to offer a dropdown, so the row falls back to a text box instead of
 * drawing a control with no words in it.
 */
function pickRowOf(known: ConfigRow, options: readonly string[] | undefined): ConfigRow {
  return options !== undefined && options.length > 0 ? { ...known, options } : { ...known, kind: 'text' }
}

export interface ConfigSection {
  readonly group: ConfigGroup
  readonly rows: readonly ConfigRow[]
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
  const unset = held.length === 0 || held === '-'
  if (unset) return { value: '', unset: true, extra: null }
  const offered = routes.some((route) => `${route.provider}/${route.model}` === held)
  return { value: held, unset: false, extra: offered ? null : held }
}

/**
 * The page under the index: one section per category that has at least one row, in the index's own
 * order. An empty category is not drawn — no head over nothing, and no line in the index to a place
 * with nothing in it.
 * @param entries - The key to "value + layer" table read out of `config list`.
 */
export function configSectionsOf(entries: Readonly<Record<string, ConfigEntry>>): readonly ConfigSection[] {
  const rows = configRowsOf(entries)
  return CONFIG_GROUPS
    .map((group) => ({ group, rows: rows.filter((row) => row.group === group) }))
    .filter((section) => section.rows.length > 0)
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

/**
 * The four words for the layer tag at the end of a row, on the same terms as the panel's other word
 * tables: keys, not words.
 *
 * The default layer reads as "default": the factory copy nobody has changed. The global layer is
 * the instruction ledger's own "global" — one word for one fact, spelled once. The line layer says
 * the category's own word: the same word the index and the section head say, so a reader never
 * learns two words for one place.
 */
export const LAYER_WORDS: Readonly<Record<ConfigLayer, WordKey>> = {
  default: 'config.layer.default',
  cycle: 'config.layer.cycle',
  project: 'config.layer.project',
  global: 'common.global',
}