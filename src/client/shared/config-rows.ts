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
 * stand first; the code kit stands together — its own knobs and the plugins that declare it their
 * parent, each grayed with its dependency word while the parent is off; the per-node review rounds
 * stand in a group of their own, apart from the drained-line acceptance the inspection block holds;
 * and everything a reader sets once at project birth — plus the enabled plugins' limits — folds into
 * an advanced block that starts closed. A plugin whose switch is off hides its limit row: nothing is
 * asked of a plugin that is not on.
 *
 * The names a row carries are dictionary KEYS, never the words themselves: which language they read
 * in is decided where the row is drawn, by the translator handed to {@link rowWords}.
 */
import type { ConfigValue } from 'superworker-core'
import type { PluginEventRecord } from '../../host/contract.ts'
import type { ConfigEntry, ConfigLayer } from '../../host/project-config.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import type { Translate } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import type { PanelHost } from '../views/notice.tsx'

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
export type ConfigScope = 'project' | 'line' | 'node'

/** Each scope's own word, as a dictionary key. */
export const SCOPE_WORDS: Readonly<Record<ConfigScope, WordKey>> = {
  project: 'config.scope.project',
  line: 'config.scope.line',
  node: 'config.scope.node',
}

/** The word a numeric box takes for "no bound": the engine's own spelling, carried as data and never translated. */
export const UNLIMITED_VALUE = 'unlimited'

/**
 * The numeric rows that draw the plain box, not the stepped one. The test threshold counts seconds,
 * which may carry a decimal — a stepper says one whole step at a time, and a second cannot be
 * stepped; the split threshold is a line count a reader types outright. Every other whole-number
 * row wears the hands.
 */
export const PLAIN_NUM_KEYS: readonly string[] = ['test_seconds_limit', 'split_line_threshold']

/**
 * The words a pick control's candidates read as, knob by knob: the engine's own option words are
 * data (the reading hands them over with the declaration), and this table only says them in the
 * reader's language. One table for every page that draws a candidate list — the project's and a
 * line's settings, and the panel's section inside DSH's own settings — so the two can never grow
 * a knob's words apart. A knob or an option the table does not know is a word out of the records,
 * and it prints as it stands in every language.
 */
const ON_OFFLINE_OPTIONS: Readonly<Record<string, WordKey>> = {
  skip: 'config.option.on_offline.skip',
  fallback: 'config.option.on_offline.fallback',
  wait: 'config.option.on_offline.wait',
}

export const CONFIG_OPTION_WORDS: Readonly<Record<string, Readonly<Record<string, WordKey>>>> = {
  answer: {
    plain: 'config.option.answer.plain',
    technical: 'config.option.answer.technical',
  },
  on_review_limit: {
    stop: 'config.option.on_review_limit.stop',
    continue: 'config.option.on_review_limit.continue',
  },
  test_tier: {
    full: 'config.option.test_tier.full',
    minimal: 'config.option.test_tier.minimal',
  },
  when_shelved: {
    stop: 'config.option.when_shelved.stop',
    continue: 'config.option.when_shelved.continue',
  },
  worktree_mode: {
    off: 'config.option.worktree_mode.off',
    fork: 'config.option.worktree_mode.fork',
    reuse: 'config.option.worktree_mode.reuse',
  },
  test_audit_delete: {
    conservative: 'config.option.test_audit_delete.conservative',
    strict: 'config.option.test_audit_delete.strict',
  },
  issue_pool_on_offline: ON_OFFLINE_OPTIONS,
  test_audit_on_offline: ON_OFFLINE_OPTIONS,
  split_on_offline: ON_OFFLINE_OPTIONS,
}

/**
 * One candidate's word, in the reader's language: the shared table's entry when it states one, the
 * engine's own word otherwise. The translator comes in as the first argument rather than being
 * reached for, the same discipline `rowWords` keeps.
 */
export function localizedConfigOption(t: Translate, knob: string, option: string): string {
  const key = CONFIG_OPTION_WORDS[knob]?.[option]
  return key === undefined ? option : t(key)
}

/**
 * The two starter presets' names, as this side spells them: the words the standing's facts carry,
 * and the keys `words.ts` reads the readers' names from. The field tables themselves live on the
 * engine alone — the completion press runs on the host, off the engine's own table — so this side
 * states no second copy of them.
 */
export type StarterPresetName = 'code' | 'general'

/** Whether the kit's switch is in force on the chain a reading states: absent predates the kit, and gates nothing. */
function kitSwitchOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigEntry | undefined {
  return entries['code']
}

/**
 * The install switch keys each plugin id reads on the machine layer, first present wins (the issue
 * plugin's older spelling last) — the same spellings {@link CONFIG_PLUGINS} declares per plugin,
 * keyed by id for the reader that starts from the plugin id rather than the plugin's own entry.
 */
export const PLUGIN_SWITCH_KEYS: Readonly<Record<string, readonly string[]>> = {
  issue: ['issue_pool', 'issue_repair'],
  'file-split': ['file_split'],
  'test-audit': ['test_audit'],
}

/**
 * The dependency gate one row stands behind. A gate on a row says the parent it waits for is not
 * in force on this chain: the control draws grayed and carries the dependency word, because the
 * engine's own gate silences the plugin before it would ever fire.
 */
export interface ConfigGate {
  /** The parent knob the row waits for, as the record spells it. */
  readonly knob: string
}

/** Whether the row's own declaration lets the chain's parent gate close on it. */
export function dependencyGateOf(
  key: string,
  entry: ConfigEntry | undefined,
  entries: Readonly<Record<string, ConfigEntry>>,
): ConfigGate | undefined {
  if (key === 'code') return undefined
  const declared = entry?.requires
  if (declared !== undefined) {
    for (const parent of declared) {
      const knob = entries[parent]
      if (knob === undefined || knob.value !== 'on') return { knob: parent }
    }
    return undefined
  }
  /* The kit's own remaining knobs have no `requires` cell of their own — they are the kit — but
   * they are inert while the kit switch reads off, and the row says so the same way. A reading
   * that prints no kit switch predates the kit, and gate nothing. */
  if (KIT_KNOB_KEYS.includes(key)) {
    const kit = kitSwitchOf(entries)
    if (kit !== undefined && kit.value !== 'on') return { knob: 'code' }
  }
  return undefined
}

/**
 * The plugins a project can turn on, as the two knobs each declares: the switch that enables it and
 * the numeric limit it fires on. The list is this table's — the same table that names the knobs —
 * because a reading cannot pair a switch with its limit: the declaration states each knob on its
 * own, and no cell says "these two are one plugin". The pairing is what the blocks are made of, so
 * it is stated once, beside the row table it names.
 *
 * `switches` is a list because a plugin can be declared under more than one key spelling: a
 * reading prints one switch or the other, never both, and the first one present is the plugin's.
 *
 * `parent` names the kit the plugin hangs under (the declaration's own `requires`): such a plugin's
 * switch stands in the kit's block and grayed while that parent is off, instead of in the
 * inspection block.
 */
/**
 * The settings drawer's words for one plugin's card, as dictionary keys: the head's name and
 * sentence, the plugin switch row's own act words (a plugin's switch is labelled by what turning
 * it on does, not by the config row's name), and the capabilities and tag the card names beside
 * them. Declared here beside the knob pairing, so a new plugin states its whole card in one place
 * and the settings drawer grows out of this table instead of restating it.
 */
export interface ConfigPluginFace {
  /** The card head's name, as a dictionary key. */
  readonly title: WordKey
  /** The one sentence under the name, as a dictionary key. */
  readonly desc: WordKey
  /** The plugin switch row's words: what enabling the plugin does. */
  readonly act: { readonly name: WordKey; readonly desc: WordKey }
  /** The view tab and the skills the card's body names, when the plugin owns any. */
  readonly capability?: { readonly tab?: WordKey; readonly skills?: readonly string[] }
  /** The small tag beside the name, when the card carries one. */
  readonly tag?: 'experimental' | 'updated'
}

export interface ConfigPluginRouting {
  readonly host: string
  readonly model: string
  readonly onOffline: string
}

export interface ConfigPlugin {
  /** The settings drawer's id for this plugin's card (`data-module`), and the id the install toggles read. */
  readonly id: string
  /** The switch keys this plugin has been declared under, oldest last; the first one present in a reading wins. */
  readonly switches: readonly string[]
  /** The numeric limit the plugin fires on. */
  readonly limit: string
  /** Optional secondary knobs owned by the plugin, rendered inline beside its limit when enabled. */
  readonly extras?: readonly string[]
  /** Optional per-plugin routing trio; absent on anchor-bound plugins such as `review`. */
  readonly routing?: ConfigPluginRouting
  /** The parent kit the plugin's declaration hangs it under; absent on a standalone inspection. */
  readonly parent?: string
  /**
   * Whether the limit (and extras) wait for the plugin's own switch: grayed while the switch reads
   * off, because nothing is asked of a plugin that will not fire. Absent is yes — the review cap
   * is the node's own convergence and reads whether or not the auto-insertion is on.
   */
  readonly limitWhenOn?: boolean
  /** The card's words, as keys — see {@link ConfigPluginFace}. */
  readonly face: ConfigPluginFace
}

export const CONFIG_PLUGINS: readonly ConfigPlugin[] = [
  {
    id: 'issue',
    switches: ['issue_pool', 'issue_repair'],
    limit: 'issue_pool_weight_limit',
    routing: { host: 'issue_pool_host', model: 'issue_pool_model', onOffline: 'issue_pool_on_offline' },
    parent: 'code',
    face: {
      title: 'settings.plugin.issue.name',
      desc: 'settings.plugin.issue.desc',
      act: { name: 'settings.plugin.issue.act.name', desc: 'settings.plugin.issue.act.desc' },
      capability: { tab: 'view.issue', skills: ['/sw-issue-scan', '/sw-issue-discuss', '/sw-issue-repair'] },
    },
  },
  {
    id: 'test-audit',
    switches: ['test_audit'],
    limit: 'test_seconds_limit',
    extras: ['test_audit_delete', 'test_audit_split'],
    routing: { host: 'test_audit_host', model: 'test_audit_model', onOffline: 'test_audit_on_offline' },
    parent: 'code',
    face: {
      title: 'settings.plugin.test-audit.name',
      desc: 'settings.plugin.test-audit.desc',
      act: { name: 'settings.plugin.test-audit.act.name', desc: 'settings.plugin.test-audit.act.desc' },
      capability: { skills: ['/sw-test-audit'] },
      tag: 'updated',
    },
  },
  {
    id: 'review',
    switches: ['review_auto'],
    limit: 'max_review_rounds',
    limitWhenOn: false,
    face: {
      title: 'settings.plugin.review.name',
      desc: 'settings.plugin.review.desc',
      act: { name: 'settings.plugin.review.act.name', desc: 'settings.plugin.review.act.desc' },
      capability: { skills: ['/sw-review'] },
    },
  },
  {
    id: 'file-split',
    switches: ['file_split'],
    limit: 'split_line_threshold',
    routing: { host: 'split_host', model: 'split_model', onOffline: 'split_on_offline' },
    parent: 'code',
    face: {
      title: 'settings.plugin.file-split.name',
      desc: 'settings.plugin.file-split.desc',
      act: { name: 'settings.plugin.file-split.act.name', desc: 'settings.plugin.file-split.act.desc' },
      capability: { skills: ['/sw-split'] },
    },
  },
]

/**
 * The pluggable plugin ids that hang under the kit: the ids of the plugins whose `parent` is the
 * kit, off the one table rather than stated a second time. The settings drawer grays them while
 * the kit switch reads off, installed or not — a plugin that is not loaded prints no knob of its
 * own, so its declaration's `requires` cell cannot speak for it and the kit switch is the only
 * witness left.
 */
export const KIT_DEPENDENT_IDS: readonly string[] = CONFIG_PLUGINS
  .filter((plugin) => plugin.parent === 'code')
  .map((plugin) => plugin.id)

/**
 * What a switch or a limit row knows about the plugin it belongs to: both rows of one plugin carry
 * the same view of the plugin's state.
 */
export interface ConfigPlug {
  /** The switch key in force in this reading (one of the plugin's declared spellings). */
  readonly switchKey: string
  /** The limit key the switch fires on. */
  readonly limitKey: string
  /** The switch in force says on. */
  readonly on: boolean
  /** The parent kit is not in force: the rows draw grayed. */
  readonly gated: boolean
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
   * A count whose states are choices of their own: a pick names the states (the line's inherit
   * word, the floor's pass state where 0 is a real answer, the fixed word, no bound) and the
   * stepped box beside it states only the fixed count — the review round cap and the acceptance
   * cap, whose 0 / unlimited / unset answers the engine carries spelled as choices instead of a
   * convention a reader has to know.
   */
  readonly modeCount?: true
  /** The pick's word for a stated count: the review cap counts rounds, the acceptance cap states a ceiling. */
  readonly fixedWord?: WordKey
  /** The automatic-inspection plugin this switch or limit row belongs to; absent on ordinary rows. */
  readonly plug?: ConfigPlug
  /** The parent this row waits for is not in force: the control draws grayed with the dependency word. Absent when nothing gates the row. */
  readonly gate?: ConfigGate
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

export interface ConfigPluginPair {
  readonly pluginId?: string
  readonly switchRow: ConfigRow
  readonly limitRow: ConfigRow | null
  readonly extraRows?: readonly ConfigRow[]
}

export interface ConfigModules {
  readonly kitSwitch: ConfigRow | null
  readonly kitKnobs: readonly ConfigRow[]
  readonly kitPlugins: readonly ConfigPluginPair[]
  readonly reviewRows: readonly ConfigRow[]
  readonly acceptance: ConfigPluginPair | null
  readonly generalRows: readonly ConfigRow[]
}

/** One scope's page, as the view draws it. */
export interface ConfigPage {
  readonly scope: ConfigScope
  /** The frequent rows: what a reader changes week to week. */
  readonly common: readonly ConfigRow[]
  /** The code kit's own rows: the kit switch, its knobs, and the switches of the plugins that declare it their parent. */
  readonly kit: readonly ConfigRow[]
  /** The per-node review rows: the round cap and the on-limit action — the node's own convergence, not the drained-line acceptance. */
  readonly review: readonly ConfigRow[]
  /** The standalone inspection switches, in their own block. Empty on the line page, which folds them into `advanced`. */
  readonly plugins: readonly ConfigRow[]
  readonly advanced: ConfigAdvanced
  /** Structured module cards for the Project Defaults and Single Pipeline views. */
  readonly modules: ConfigModules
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
  code: {
    key: 'code',
    name: 'config.row.code.name',
    caption: 'config.row.code.caption',
    kind: 'toggle',
  },
  test_tier: {
    key: 'test_tier',
    name: 'config.row.test_tier.name',
    caption: 'config.row.test_tier.caption',
    kind: 'pick',
  },
  doc_sync: {
    key: 'doc_sync',
    name: 'config.row.doc_sync.name',
    caption: 'config.row.doc_sync.caption',
    kind: 'toggle',
  },
  answer: {
    key: 'answer',
    name: 'config.row.answer.name',
    caption: 'config.row.answer.caption',
    kind: 'pick',
  },
  node_review_rounds: {
    key: 'node_review_rounds',
    name: 'config.row.node_review_rounds.name',
    caption: 'config.row.node_review_rounds.caption',
    kind: 'num',
    min: 0,
    modeCount: true,
    fixedWord: 'config.count.fixed',
  },
  on_review_limit: {
    key: 'on_review_limit',
    name: 'config.row.on_review_limit.name',
    caption: 'config.row.on_review_limit.caption',
    kind: 'pick',
  },
  model: {
    key: 'model',
    name: 'config.row.model.name',
    caption: 'config.row.model.caption',
    kind: 'model',
  },
  host: {
    key: 'host',
    name: 'config.row.host.name',
    caption: 'config.row.host.caption',
    kind: 'text',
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
  when_shelved: {
    key: 'when_shelved',
    name: 'config.row.when_shelved.name',
    caption: 'config.row.when_shelved.caption',
    kind: 'pick',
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
  issue_pool_host: {
    key: 'issue_pool_host',
    name: 'config.row.issue_pool_host.name',
    caption: 'config.row.issue_pool_host.caption',
    kind: 'text',
  },
  issue_pool_model: {
    key: 'issue_pool_model',
    name: 'config.row.issue_pool_model.name',
    caption: 'config.row.issue_pool_model.caption',
    kind: 'model',
  },
  issue_pool_on_offline: {
    key: 'issue_pool_on_offline',
    name: 'config.row.issue_pool_on_offline.name',
    caption: 'config.row.issue_pool_on_offline.caption',
    kind: 'pick',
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
  test_audit_delete: {
    key: 'test_audit_delete',
    name: 'config.row.test_audit_delete.name',
    caption: 'config.row.test_audit_delete.caption',
    kind: 'pick',
  },
  test_audit_split: {
    key: 'test_audit_split',
    name: 'config.row.test_audit_split.name',
    caption: 'config.row.test_audit_split.caption',
    kind: 'toggle',
  },
  test_audit_host: {
    key: 'test_audit_host',
    name: 'config.row.test_audit_host.name',
    caption: 'config.row.test_audit_host.caption',
    kind: 'text',
  },
  test_audit_model: {
    key: 'test_audit_model',
    name: 'config.row.test_audit_model.name',
    caption: 'config.row.test_audit_model.caption',
    kind: 'model',
  },
  test_audit_on_offline: {
    key: 'test_audit_on_offline',
    name: 'config.row.test_audit_on_offline.name',
    caption: 'config.row.test_audit_on_offline.caption',
    kind: 'pick',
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
    min: 1,
    modeCount: true,
    fixedWord: 'config.count.custom',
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
  split_host: {
    key: 'split_host',
    name: 'config.row.split_host.name',
    caption: 'config.row.split_host.caption',
    kind: 'text',
  },
  split_model: {
    key: 'split_model',
    name: 'config.row.split_model.name',
    caption: 'config.row.split_model.caption',
    kind: 'model',
  },
  split_on_offline: {
    key: 'split_on_offline',
    name: 'config.row.split_on_offline.name',
    caption: 'config.row.split_on_offline.caption',
    kind: 'pick',
  },
}

/** The frequent rows of the project page, in the order readers meet them. */
export const PROJECT_COMMON_KEYS: readonly string[] = ['model', 'host', 'parallel', 'when_shelved', 'max_agents']

/** The code kit's own knobs, in the order readers meet them; the kit switch leads. */
export const KIT_KNOB_KEYS: readonly string[] = ['code', 'test_tier', 'doc_sync']

/**
 * The settings drawer's knob rows, declared rather than hand-drawn: one entry per knob a card asks
 * about, in the order the card asks. The row table (`KNOWN_CONFIG_ROWS`) still names each knob's
 * kind, bounds and count words; a declaration here adds only what the drawer says differently —
 * the words a drawer row carries instead of the config page's — and the one dependency inside the
 * core card: the on-limit pick waits for a round cap that is not zero.
 */
export interface SettingsKnobRow {
  /** The knob's key: the row table names its shape, and the reading hands its value. */
  readonly key: string
  /** The label word, when the drawer says it differently from the config page's row. */
  readonly label?: WordKey
  /** The sentence under the label, when the drawer says it differently. */
  readonly desc?: WordKey
  /** The pick may take the knob off its layer entirely: the unset choice joins the candidates. */
  readonly allowAutoUnset?: true
  /** Grayed while this knob's stated count reads zero: a row waiting on another row of its card. */
  readonly waitsForNonZero?: string
}

/** The core card's knobs, in the order the card asks. */
export const CORE_KNOB_ROWS: readonly SettingsKnobRow[] = [
  { key: 'answer', label: 'settings.answer.label', desc: 'settings.answer.desc' },
  { key: 'node_review_rounds', desc: 'settings.defaults.review-rounds.desc' },
  { key: 'on_review_limit', desc: 'settings.defaults.review-limit.desc', waitsForNonZero: 'node_review_rounds' },
  { key: 'max_agents' },
  { key: 'parallel' },
  { key: 'when_shelved' },
  { key: 'worktree_mode', allowAutoUnset: true },
]

/**
 * The kit card's own knobs — the kit's keys without the switch that leads them, derived off the
 * one table — in the order the card asks. Every one of them is inert while the kit switch reads
 * off, so the card draws the whole set grayed for exactly that reason; no row carries a gate of
 * its own.
 */
export const KIT_KNOB_ROWS: readonly SettingsKnobRow[] = KIT_KNOB_KEYS
  .filter((key) => key !== 'code')
  .map((key) => ({ key }))

/** The per-node review rows, in the order readers meet them: the node's own convergence, distinct from the drained-line acceptance. */
export const PROJECT_REVIEW_KEYS: readonly string[] = ['node_review_rounds', 'on_review_limit']

/** The project's initialisation settings: set once when the project is born, then left alone. */
export const PROJECT_SETTINGS_KEYS: readonly string[] = ['worktree_mode', 'answer']

/** The frequent rows of a line's page, in the order readers meet them. */
export const LINE_COMMON_KEYS: readonly string[] = ['model', 'host', 'parallel', 'when_shelved']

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
  model: {
    key: 'model',
    name: 'config.line.row.model.name',
    caption: 'config.line.row.model.caption',
    kind: 'model',
  },
  host: {
    key: 'host',
    name: 'config.line.row.host.name',
    caption: 'config.line.row.host.caption',
    kind: 'text',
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

/** The knobs a line may carry beyond its own three, with the line-flavored caption each speaks under the line picker: the kit's knobs, the per-node review knobs, and the plugin knobs. */
const KNOWN_LINE_CAPTIONS: Readonly<Record<string, WordKey>> = {
  code: 'config.line.row.code.caption',
  test_tier: 'config.line.row.test_tier.caption',
  doc_sync: 'config.line.row.doc_sync.caption',
  node_review_rounds: 'config.line.row.node_review_rounds.caption',
  on_review_limit: 'config.line.row.on_review_limit.caption',
  issue_repair: 'config.line.row.issue_pool.caption',
  issue_pool: 'config.line.row.issue_pool.caption',
  issue_pool_weight_limit: 'config.line.row.issue_pool_weight_limit.caption',
  issue_pool_host: 'config.line.row.issue_pool_host.caption',
  issue_pool_model: 'config.line.row.issue_pool_model.caption',
  issue_pool_on_offline: 'config.line.row.issue_pool_on_offline.caption',
  test_audit: 'config.line.row.test_audit.caption',
  test_seconds_limit: 'config.line.row.test_seconds_limit.caption',
  test_audit_delete: 'config.line.row.test_audit_delete.caption',
  test_audit_split: 'config.line.row.test_audit_split.caption',
  test_audit_host: 'config.line.row.test_audit_host.caption',
  test_audit_model: 'config.line.row.test_audit_model.caption',
  test_audit_on_offline: 'config.line.row.test_audit_on_offline.caption',
  review_auto: 'config.line.row.review_auto.caption',
  max_review_rounds: 'config.line.row.max_review_rounds.caption',
  file_split: 'config.line.row.file_split.caption',
  split_line_threshold: 'config.line.row.split_line_threshold.caption',
  split_host: 'config.line.row.split_host.caption',
  split_model: 'config.line.row.split_model.caption',
  split_on_offline: 'config.line.row.split_on_offline.caption',
}

/**
 * The node page's own captions: the same keys the line table names, each speaking the node
 * instead of the line. A node write lands on that node alone and an empty control follows the
 * chain below it (the line, then the project) — the line's copy says "that pipeline", which on a
 * node panel would misread a node write as a pipeline edit, so this table mirrors the line's key
 * set one for one and the two can never drift apart.
 */
const KNOWN_NODE_CAPTIONS: Readonly<Record<string, WordKey>> = {
  code: 'config.node.row.code.caption',
  test_tier: 'config.node.row.test_tier.caption',
  doc_sync: 'config.node.row.doc_sync.caption',
  node_review_rounds: 'config.node.row.node_review_rounds.caption',
  on_review_limit: 'config.node.row.on_review_limit.caption',
  issue_repair: 'config.node.row.issue_pool.caption',
  issue_pool: 'config.node.row.issue_pool.caption',
  issue_pool_weight_limit: 'config.node.row.issue_pool_weight_limit.caption',
  issue_pool_host: 'config.node.row.issue_pool_host.caption',
  issue_pool_model: 'config.node.row.issue_pool_model.caption',
  issue_pool_on_offline: 'config.node.row.issue_pool_on_offline.caption',
  test_audit: 'config.node.row.test_audit.caption',
  test_seconds_limit: 'config.node.row.test_seconds_limit.caption',
  test_audit_delete: 'config.node.row.test_audit_delete.caption',
  test_audit_split: 'config.node.row.test_audit_split.caption',
  test_audit_host: 'config.node.row.test_audit_host.caption',
  test_audit_model: 'config.node.row.test_audit_model.caption',
  test_audit_on_offline: 'config.node.row.test_audit_on_offline.caption',
  review_auto: 'config.node.row.review_auto.caption',
  max_review_rounds: 'config.node.row.max_review_rounds.caption',
  file_split: 'config.node.row.file_split.caption',
  split_line_threshold: 'config.node.row.split_line_threshold.caption',
  split_host: 'config.node.row.split_host.caption',
  split_model: 'config.node.row.split_model.caption',
  split_on_offline: 'config.node.row.split_on_offline.caption',
}

/**
 * The node page's frequent rows: the line rows' shape with the node's own sentences — the model
 * and the host keep the line table's names (a node's model is the local host's model, and the
 * node's host is the one this cell dispatches to), the two line-layer knobs that take no node
 * layer in the engine's declaration speak generic names here for a reading that widens them.
 */
const KNOWN_NODE_ROWS: Readonly<Record<string, ConfigRow>> = {
  model: {
    key: 'model',
    name: 'config.line.row.model.name',
    caption: 'config.node.row.model.caption',
    kind: 'model',
  },
  host: {
    key: 'host',
    name: 'config.line.row.host.name',
    caption: 'config.node.row.host.caption',
    kind: 'text',
  },
  parallel: {
    key: 'parallel',
    name: 'config.node.row.parallel.name',
    caption: 'config.node.row.parallel.caption',
    kind: 'num',
  },
  when_shelved: {
    key: 'when_shelved',
    name: 'config.line.row.when_shelved.name',
    caption: 'config.node.row.when_shelved.caption',
    kind: 'pick',
  },
}

/**
 * The caption one key speaks on a page: the table's own sentence on the project page, the
 * line-flavored one under a line picker, the node-flavored one on a node panel. Every row factory
 * takes this one road, so the pages cannot grow a key's sentence apart.
 */
function captionFor(key: string, known: WordKey, scope: ConfigScope): WordKey {
  if (scope === 'project') return known
  if (scope === 'node') return KNOWN_NODE_CAPTIONS[key] ?? known
  return KNOWN_LINE_CAPTIONS[key] ?? known
}

/** Whether this key's declaration lets a line carry it: the reading hands the layers the engine declared. */
function takesLineLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers?.includes('cycle') ?? false
}

/** Whether this key's declaration lets a node carry it: the reading hands the layers the engine declared. */
function takesNodeLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers?.includes('node') ?? false
}

/** Whether this key's declaration lets the project layer carry it; an unreadable declaration keeps the row so nothing is dropped. */
function takesProjectLayer(entry: ConfigEntry | undefined): boolean {
  return entry?.layers === undefined || entry.layers.includes('project')
}

/** The project page's layer test: the layer it edits is the wide one, so every printed key is at home. */
function takesEveryLayer(_entry: ConfigEntry | undefined): boolean {
  return true
}

/**
 * Whether a reading states a value at all: the tool prints its own dash for an unset cell, and a free
 * word can also be the empty string; both say "nobody on this chain said anything".
 */
function unstated(value: string | undefined): boolean {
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
export function sourcesOf(entry: ConfigEntry | undefined): Readonly<Record<string, ConfigLayer>> {
  if (entry === undefined) return {}
  if (entry.sources !== undefined) return entry.sources
  const value = entry.value
  if (value === null || typeof value !== 'object') return {}
  const layer = entry.layer
  if (layer === null) return {}
  const out: Record<string, ConfigLayer> = {}
  for (const host of Object.keys(value)) out[host] = layer
  return out
}

/** Which layer stated one host's entry of a host-keyed cell; `null` when this host's entry came from nowhere. */
export function sourceOfHost(entry: ConfigEntry | undefined, host: string): ConfigLayer | null {
  return sourcesOf(entry)[host] ?? null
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
  return {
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
  return {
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
const MODEL_ANTIGRAVITY_CAPTIONS: Readonly<Partial<Record<WordKey, WordKey>>> = {
  'config.row.model.caption': 'config.row.model.caption.antigravity',
  'config.line.row.model.caption': 'config.line.row.model.caption.antigravity',
  'config.node.row.model.caption': 'config.node.row.model.caption.antigravity',
}

/** The empty word that carries the host's own name, per host: the panel's own default, never another harness's. */
const MODEL_ANTIGRAVITY_EMPTY_WORDS: Readonly<Partial<Record<WordKey, WordKey>>> = {
  'config.model.host-default': 'config.model.host-default.antigravity',
}

/**
 * The word a scope's empty state reads for one host: the chain below this layer, as that scope
 * spells it — and where the word carries a host's name, this panel's own. The host comes in as the
 * plain word it is on the wire (a paired `*_host` value may name any harness); only the known
 * harness gets a word of its own.
 */
export function emptyWordOf(scope: ConfigScope, host: string = LOCAL_HOST): WordKey {
  const base: WordKey = scope === 'node'
    ? 'config.node.model.inherit'
    : scope === 'line'
      ? 'config.model.inherit'
      : 'config.model.host-default'
  return host === 'antigravity' ? MODEL_ANTIGRAVITY_EMPTY_WORDS[base] ?? base : base
}

const ROW_ANTIGRAVITY_NOTICES: Readonly<Partial<Record<string, WordKey>>> = {
  review_auto: 'config.row.review_auto.host-notice.antigravity',
}

export function rowCapabilityNote(key: string, host: PanelHost = LOCAL_HOST): WordKey | undefined {
  return host === 'antigravity' ? ROW_ANTIGRAVITY_NOTICES[key] : undefined
}

export function rowWords(t: Translate, row: ConfigRow, host: PanelHost = LOCAL_HOST): { readonly name: string; readonly caption: string } {
  const captionKey = host === 'antigravity' ? (MODEL_ANTIGRAVITY_CAPTIONS[row.caption] ?? row.caption) : row.caption
  return { name: row.name === null ? row.key : t(row.name), caption: t(captionKey) }
}

/**
 * The harness this panel is running inside. A route is a word only the host that serves it can read,
 * and this panel serves exactly one host's vocabulary: its own. Another harness's routes are typed by
 * hand rather than offered, because listing them would mean this product guessing at another's catalog.
 */
export const LOCAL_HOST = 'dsh'

/**
 * One layer's `model` cell as a host-keyed map.
 *
 * The engine stores a route per host — a route is a word only the host that serves it can read — and
 * prints that map as a table. The older one-word shape is read too: before routes were keyed, one word
 * stood for "the model" whole, and the engine still resolves such a word for the driving host alone.
 * The panel draws that same meaning.
 */
export function routeMapOf(entry: ConfigEntry | undefined, localHost: string = LOCAL_HOST): Readonly<Record<string, string>> {
  const held = entry?.value
  if (held === null || held === undefined) return {}
  if (typeof held === 'string') {
    /* The legacy one-word shape: the driving host's route, which is what the engine reads it as too.
     * The engine's old dash spelling for "nobody said anything" is not a route, so it names no host. */
    if (held.length === 0 || unstated(held)) return {}
    return { [localHost]: held }
  }
  if (typeof held !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [host, route] of Object.entries(held as Record<string, unknown>)) {
    if (typeof route === 'string' && route.length > 0) out[host] = route
    else if (route !== null && typeof route === 'object') {
      /* The bound entry (`{model, effort}`) reads as its model half here: every caller of this
       * map asks "which model does this host open on", and an effort bound beside it never
       * changes that answer — the effort has its own reader below. */
      const model = (route as { model?: unknown }).model
      if (typeof model === 'string' && model.length > 0) out[host] = model
    }
  }
  return out
}

/**
 * The host knob paired with a route knob: top-level `model` pairs with `host`, and plugin-owned
 * `*_model` pairs with the matching `*_host`.
 */
export function hostKeyOfModelKey(modelKey: string): string {
  if (modelKey === 'model') return 'host'
  if (modelKey.endsWith('_model')) return `${modelKey.slice(0, -'_model'.length)}_host`
  return 'host'
}

/** Whether a host knob currently states a concrete target host (non-empty and not the engine dash). */
export function hasConfiguredHost(
  entries: Readonly<Record<string, ConfigEntry>>,
  hostKey: string,
): boolean {
  const held = configText(entries[hostKey])
  return held.length > 0 && !unstated(held)
}

/**
 * Filter degradation events for one plugin card in the active scope: on a line page only that
 * line's events match; on the project page every cycle's events for that plugin are shown.
 */
export function pluginEventsFor(
  events: readonly PluginEventRecord[],
  pluginId: string,
  scope: ConfigScope,
  line: string | null,
): readonly PluginEventRecord[] {
  return events.filter((event) => (
    event.plugin === pluginId && (scope === 'project' || (line !== null && event.cycle === line))
  ))
}

/** The host whose route a `model` (or `*_model`) row writes: the paired `*_host` when stated, else this harness. */
export function modelHostOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  localHost: string = LOCAL_HOST,
  modelKey: string = 'model',
): string {
  if (modelKey === 'model' && scope === 'project') return localHost
  const held = configText(entries[hostKeyOfModelKey(modelKey)])
  return held.length === 0 || unstated(held) ? localHost : held
}

/** The route one host holds in a `model` cell, or the empty word when the cell names it not at all. */
export function routeOfHost(entry: ConfigEntry | undefined, host: string, localHost: string = LOCAL_HOST): string {
  return routeMapOf(entry, localHost)[host] ?? ''
}

/**
 * The `model` value this host's route should be written as: **this host's entry alone**, in the
 * engine's JSON spelling.
 *
 * Only the one entry, deliberately. The engine lays a written map onto the layer's *own* cell host by
 * host, so an entry this layer already stated for another host survives, and an entry it never
 * stated keeps following the layer below. Sending the whole map back — which is what the row's
 * reading happens to hold, since a reading is the merged chain — would copy every inherited entry
 * onto this layer, and the layer would stop following a project whose routes change later. That is
 * the same "an extra write nobody meant" trap, one layer over.
 */
export function withRouteOfHost(host: string, route: string): string {
  return JSON.stringify({ [host]: route })
}

/**
 * One host's bound selection: the model, and the thinking effort when one is stated beside it.
 * The engine binds the pair per host and never carries an effort across a model change, so the
 * reading hands both back together — a caller that shows "model at level" or writes "model plus
 * level" asks here, never at the bare-route map.
 */
export interface RouteSelection {
  readonly model: string
  readonly effort?: string
}

/** One layer's `model` cell as a host-keyed map of bound selections, the way {@link routeMapOf} reads the bare routes. */
export function selectionMapOf(entry: ConfigEntry | undefined, localHost: string = LOCAL_HOST): Readonly<Record<string, RouteSelection>> {
  const held = entry?.value
  if (held === null || held === undefined) return {}
  if (typeof held === 'string') {
    if (held.length === 0 || unstated(held)) return {}
    return { [localHost]: { model: held } }
  }
  if (typeof held !== 'object') return {}
  const out: Record<string, RouteSelection> = {}
  for (const [host, route] of Object.entries(held as Record<string, unknown>)) {
    if (typeof route === 'string') {
      if (route.length > 0) out[host] = { model: route }
      continue
    }
    if (route === null || typeof route !== 'object') continue
    const model = (route as { model?: unknown }).model
    if (typeof model !== 'string' || model.length === 0) continue
    const effort = (route as { effort?: unknown }).effort
    out[host] = typeof effort === 'string' && effort.trim().length > 0 ? { model, effort } : { model }
  }
  return out
}

/** One host's bound selection in a `model` cell, or `null` when the cell names that host not at all. */
export function selectionOfHost(entry: ConfigEntry | undefined, host: string, localHost: string = LOCAL_HOST): RouteSelection | null {
  return selectionMapOf(entry, localHost)[host] ?? null
}

/**
 * The `model` value a bound selection writes as: **this host's entry alone**, model and effort
 * one landed entry. Writing the bare route stays the "model at its own default effort" spelling
 * ({@link withRouteOfHost}); this one states the level beside it.
 */
export function withSelectionOfHost(host: string, model: string, effort?: string): string {
  return JSON.stringify({
    [host]: typeof effort === 'string' && effort.trim().length > 0 ? { model, effort } : { model },
  })
}

/**
 * Whether this page may offer a route picker at all: only for the host this panel itself runs on.
 * Another harness's routes are a vocabulary this host does not serve, and a panel that listed them
 * would be guessing at another product's model catalog — so that host's entry is a typed word instead.
 */
export function routesOfferableFor(host: string, localHost: string = LOCAL_HOST): boolean {
  return host === localHost
}

/**
 * Whether a `model` row is overridden **for one host** on the page's own layer: that host's entry is
 * stated on the layer the page edits, and not inherited from below.
 *
 * The plain {@link overriddenOn} question — "is this row's value from this page's layer" — is the
 * wrong one for a host-keyed cell. The layer may hold entries for other hosts while stating nothing
 * about this one, and a reset offered there would drop every entry at once (it takes the whole cell
 * off). Asking per host is what makes the row's own reset mean "this host goes back to following the
 * layer below", which is the only promise that button can keep.
 */
export function routeStatedOn(
  entry: ConfigEntry | undefined,
  scope: ConfigScope,
  host: string,
  globalEntry?: ConfigEntry | undefined,
  localHost: string = LOCAL_HOST,
): boolean {
  if (entry === undefined) return false
  /* The question is per host, so the answer is read per host: this host's entry must be the one the
   * page's own layer stated. Asking the cell's single `layer` word instead would credit this host with
   * a layer that spoke about a different host — the layer tag is the narrowest layer that said
   * anything, not the layer that said *this*. */
  const stated = sourceOfHost(entry, host)
  const expected = scope === 'node' ? 'node' : scope === 'line' ? 'cycle' : 'project'
  if (stated !== expected) return false
  const held = selectionOfHost(entry, host, localHost)
  if (held === null) return false
  /* The project page's own global rule (`overriddenOn`): an entry identical to the machine layer's is
   * the machine's word showing through, not this project's, and it carries no reset. Identical is the
   * bound pair whole — model and effort together: a bare route and the same model bound to a level
   * pick different levels in force, and only a difference of choice carries the row's reset. */
  if (scope === 'project' && globalEntry !== undefined) {
    const machine = selectionOfHost(globalEntry, host, localHost)
    if (machine !== null && machine.model === held.model && machine.effort === held.effort) return false
  }
  return true
}

/**
 * Whether one drawn row's value lives on the layer the page edits: the plain
 * {@link overriddenOn} question for most rows, the per-host {@link routeStatedOn} question for the
 * `model` kind. One answer per row, so the row's own drawing and the surfaces that count custom
 * rows (the node filter's verdicts) can never grow apart.
 */
export function rowStatedOn(
  row: ConfigRow,
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  host: PanelHost = LOCAL_HOST,
  globalEntry?: ConfigEntry | undefined,
): boolean {
  if (row.kind !== 'model') return overriddenOn(entries[row.key], scope, globalEntry)
  return routeStatedOn(entries[row.key], scope, modelHostOf(entries, scope, host, row.key), globalEntry, host)
}

/**
 * The effort suffixes the level-split hosts spell onto one base model's ids (`hydrogen-high`).
 * The folding is this panel's own interface reading — the record keeps the full id, and only
 * the picker folds the variants back into one entry with a level list.
 */
export const MODEL_EFFORT_SUFFIXES: readonly string[] = ['low', 'medium', 'high', 'xhigh']

/** One route id parsed as a level variant of a base model: the base id, and the level word the id carries. */
export function effortVariantOf(modelId: string): { readonly base: string; readonly effort: string } | null {
  const at = modelId.lastIndexOf('-')
  if (at <= 0) return null
  const effort = modelId.slice(at + 1).toLowerCase()
  return MODEL_EFFORT_SUFFIXES.includes(effort) ? { base: modelId.slice(0, at), effort } : null
}

/** One thinking-effort level a folded model offers: the level word, and the full route value the pick lands. */
export interface PickerLevel {
  readonly effort: string
  readonly value: string
}

/** One model entry the picker draws: a plain catalogue route, or the folded base of the level variants beside it. */
export interface PickerModel {
  /** The route value a plain model writes; on a folded model, its bare base route when the host lists one. */
  readonly value: string
  readonly name: string
  /** The levels the registry states for a plain route, in its own order; absent when it states none. */
  readonly efforts?: readonly string[]
  /** The level a plain model opens at when none is named; meaningful beside `efforts`. */
  readonly defaultEffort?: string
  /** The folded level variants, in the effort table's own order; present only on a folded model. */
  readonly levels?: readonly PickerLevel[]
  /** The bare base route beside the variants, when the host lists one: the level-free answer. */
  readonly defaultValue?: string
}

/** One provider's picker entries, in the host's own order — {@link routeGroupsOf}'s shape with the folding grown on. */
export interface PickerGroup {
  readonly provider: string
  readonly name: string
  readonly models: readonly PickerModel[]
}

/** The canonical order of the known level words; an unknown word ranks after every known one. */
function effortRankOf(effort: string): number {
  const at = MODEL_EFFORT_SUFFIXES.indexOf(effort)
  return at === -1 ? MODEL_EFFORT_SUFFIXES.length : at
}

/** The folded entry's display name: the bare base route's own name, else a variant's name with the level word stripped, else the base id. */
function foldedNameOf(bare: ModelRoute | undefined, variants: readonly { readonly route: ModelRoute; readonly effort: string }[], base: string): string {
  if (bare !== undefined) return bare.name
  for (const { route, effort } of variants) {
    if (route.name.length > effort.length && route.name.toLowerCase().endsWith(effort)) {
      const head = route.name.slice(0, route.name.length - effort.length).replace(/[\s-]+$/u, '')
      if (head.length > 0) return head
    }
  }
  return base
}

/** One provider's routes, folded: level-variant ids of one base collapse into a single entry carrying their levels. A lone suffix id with no bare base beside it and no sibling variant stays a plain entry — a name that merely ends in a level word is not proof of a fold. */
function pickerModelsOf(routes: readonly ModelRoute[]): readonly PickerModel[] {
  const pools = new Map<string, { bare?: ModelRoute; variants: { route: ModelRoute; effort: string }[] }>()
  for (const route of routes) {
    const parsed = effortVariantOf(route.model)
    if (parsed === null) continue
    const pool = pools.get(parsed.base) ?? { variants: [] }
    pools.set(parsed.base, pool)
    pool.variants.push({ route, effort: parsed.effort })
  }
  for (const route of routes) {
    if (effortVariantOf(route.model) !== null) continue
    const pool = pools.get(route.model)
    if (pool !== undefined && pool.bare === undefined) pool.bare = route
  }
  const folded = new Map<ModelRoute, PickerModel>()
  const consumed = new Set<ModelRoute>()
  for (const [base, pool] of pools) {
    if (pool.variants.length < 2 && (pool.variants.length < 1 || pool.bare === undefined)) continue
    const levels = pool.variants
      .slice()
      .sort((left, right) => effortRankOf(left.effort) - effortRankOf(right.effort))
      .map(({ route, effort }) => ({ effort, value: `${route.provider}/${route.model}` }))
    const bareValue = pool.bare !== undefined ? `${pool.bare.provider}/${pool.bare.model}` : undefined
    const anchor = pool.bare ?? pool.variants[0]?.route
    if (anchor === undefined) continue
    for (const { route } of pool.variants) consumed.add(route)
    if (pool.bare !== undefined) consumed.add(pool.bare)
    folded.set(anchor, {
      value: bareValue ?? levels[0]?.value ?? '',
      name: foldedNameOf(pool.bare, pool.variants, base),
      ...(bareValue !== undefined ? { defaultValue: bareValue } : {}),
      levels,
    })
  }
  const out: PickerModel[] = []
  for (const route of routes) {
    const held = folded.get(route)
    if (held !== undefined) {
      out.push(held)
      continue
    }
    if (consumed.has(route)) continue
    out.push({
      value: `${route.provider}/${route.model}`,
      name: route.name,
      ...(route.efforts === undefined ? {} : { efforts: route.efforts }),
      ...(route.defaultEffort === undefined ? {} : { defaultEffort: route.defaultEffort }),
    })
  }
  return out
}

/** The host's flat route list, folded into the groups the picker draws: the host's own order, providers and models alike. */
export function pickerGroupsOf(routes: readonly ModelRoute[]): readonly PickerGroup[] {
  const groups: { provider: string; name: string; routes: ModelRoute[] }[] = []
  const at = new Map<string, number>()
  for (const route of routes) {
    const index = at.get(route.provider)
    if (index === undefined) {
      at.set(route.provider, groups.length)
      groups.push({ provider: route.provider, name: route.providerName, routes: [route] })
      continue
    }
    const held = groups[index]
    if (held !== undefined) held.routes.push(route)
  }
  return groups.map((group) => ({ provider: group.provider, name: group.name, models: pickerModelsOf(group.routes) }))
}

/** The picker entry one held route value names, with the folded level it carries when the value names a variant. */
export interface PickerHit {
  readonly model: PickerModel
  /** The folded level the value names; `null` when it names a plain route or a folded model's bare default. */
  readonly level: PickerLevel | null
}

/** Which picker entry one route value lands on: a plain model by its value, a folded one by its bare default or one of its levels. */
export function findPickerModel(groups: readonly PickerGroup[], value: string): PickerHit | null {
  if (value.length === 0) return null
  for (const group of groups) {
    for (const model of group.models) {
      if (model.levels === undefined) {
        if (model.value === value) return { model, level: null }
        continue
      }
      if (model.defaultValue === value) return { model, level: null }
      const level = model.levels.find((one) => one.value === value)
      if (level !== undefined) return { model, level }
    }
  }
  return null
}

/** One option of a model's level list: the model's own default, or one stated level — each carrying the entry value its pick lands. */
export interface EffortOption {
  readonly kind: 'default' | 'level'
  /** The level word, absent on the default option. */
  readonly effort?: string
  /** The entry value picking this option writes for the host, as the write road takes it. */
  readonly write: string
}

/**
 * The thinking-effort row's own reading, grown from the held selection and the picker entry it
 * names: `open` when the model's levels are known and more than one answer exists (the folded
 * variants, or a registry list with more than one level), `unsupported` when a concrete model
 * names none, `follow-default` when the chain names no model at all. An out-of-catalogue route
 * is a concrete model whose levels nobody stated — `unsupported`, never an invented list.
 */
export type EffortReading =
  | {
    readonly kind: 'open'
    readonly options: readonly EffortOption[]
    /** The option in force; `null` when the chain states a level nobody listed — nothing wears the check then. */
    readonly current: EffortOption | null
    /** The raw default level word the registry states, when no explicit level is bound; display-only. */
    readonly defaultSaid?: string | undefined
  }
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'follow-default' }

/** The effort row's reading for one host's held selection: the options its list draws, and which one is in force. */
export function effortReadingOf(
  selection: RouteSelection | null,
  found: PickerHit | null,
  host: string,
): EffortReading {
  if (selection === null) return { kind: 'follow-default' }
  if (found === null) return { kind: 'unsupported' }
  const model = found.model
  if (model.levels !== undefined) {
    const options: EffortOption[] = []
    if (model.defaultValue !== undefined) options.push({ kind: 'default', write: withRouteOfHost(host, model.defaultValue) })
    for (const level of model.levels) options.push({ kind: 'level', effort: level.effort, write: withRouteOfHost(host, level.value) })
    const level = found.level
    const current = level !== null
      ? options.find((option) => option.kind === 'level' && option.effort === level.effort) ?? null
      : model.defaultValue !== undefined && selection.model === model.defaultValue
        ? options[0] ?? null
        : null
    return { kind: 'open', options, current }
  }
  const efforts = model.efforts ?? []
  if (efforts.length < 2) return { kind: 'unsupported' }
  const options: EffortOption[] = [
    { kind: 'default', write: withRouteOfHost(host, selection.model) },
    ...efforts.map((effort) => ({ kind: 'level' as const, effort, write: withSelectionOfHost(host, selection.model, effort) })),
  ]
  const current = selection.effort === undefined
    ? options[0] ?? null
    : options.find((option) => option.kind === 'level' && option.effort === selection.effort) ?? null
  return { kind: 'open', options, current, ...(model.defaultEffort === undefined ? {} : { defaultSaid: model.defaultEffort }) }
}

/** The level words this panel says in the reader's language; a word out of the records that the table does not know prints as it stands. */
const EFFORT_WORD_KEYS: Readonly<Record<string, WordKey>> = {
  low: 'config.effort.word.low',
  medium: 'config.effort.word.medium',
  high: 'config.effort.word.high',
  xhigh: 'config.effort.word.xhigh',
  minimal: 'config.effort.word.minimal',
}

/** One level word, in the reader's language: the table's entry when it states one, the record's own word otherwise. */
export function localizedEffortWord(t: Translate, effort: string): string {
  const key = EFFORT_WORD_KEYS[effort.toLowerCase()]
  return key === undefined ? effort : t(key)
}

/**
 * Which rows a model-list term keeps, in the list's own order: an empty term keeps everything,
 * and a term survives a row when the model's name, its route value, or its provider group
 * carries it. Pure, so the open list and the tests judge the same arithmetic.
 */
export function routeMatches(
  rows: ReadonlyArray<{ readonly name: string; readonly value: string | null; readonly group: string | null }>,
  term: string,
): number[] {
  const folded = term.trim().toLowerCase()
  const hits: number[] = []
  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at]
    if (row === undefined) continue
    if (folded.length === 0) hits.push(at)
    else if (row.name.toLowerCase().includes(folded) || (row.value !== null && row.value.toLowerCase().includes(folded))
      || (row.group !== null && row.group.toLowerCase().includes(folded))) hits.push(at)
  }
  return hits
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
