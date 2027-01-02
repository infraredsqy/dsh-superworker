/**
 * What a row is and how known keys are described: the row, page and plugin-pair shapes, the
 * table every key reads its name, caption and control kind from, and the scope-flavored tables
 * the narrow pages speak.
 */
import type { WordKey } from '../../locales/index.ts'
import { KIT_KNOB_KEYS, type ConfigGate, type ConfigScope, type ControlKind } from './scope.ts'
import type { ConfigGroup } from './groups.ts'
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
  /** The settings grouped for the growing project/line page; the node inspector keeps its module shape. */
  readonly groups: readonly ConfigGroup[]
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
export const LINE_COMMON_KEYS: readonly string[] = ['model', 'host', 'parallel', 'when_shelved', 'worktree_mode']

/** The caption under unregistered keys: the key name is already in the name cell, so this only says who judges the value. */
const UNREGISTERED_CAPTION: WordKey = 'config.unregistered-caption'

/** A key this table does not describe: the record's own word as the name, a text box as the control. */
export function unregisteredRow(key: string): ConfigRow {
  return { key, name: null, caption: UNREGISTERED_CAPTION, kind: 'text' }
}

/**
 * The line's own rows, in the order readers meet them: the knobs the engine declares for the line
 * layer (the order the engine declares them), each speaking the line-flavored caption.
 */
export const KNOWN_LINE_ROWS: Readonly<Record<string, ConfigRow>> = {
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
  worktree_mode: {
    key: 'worktree_mode',
    name: 'config.line.row.worktree_mode.name',
    caption: 'config.line.row.worktree_mode.caption',
    kind: 'pick',
  },
}

/** The knobs a line may carry beyond its own, with the line-flavored caption each speaks under the line picker: the kit's knobs, the per-node review knobs, and the plugin knobs. */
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
export const KNOWN_NODE_ROWS: Readonly<Record<string, ConfigRow>> = {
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
export function captionFor(key: string, known: WordKey, scope: ConfigScope): WordKey {
  if (scope === 'project') return known
  if (scope === 'node') return KNOWN_NODE_CAPTIONS[key] ?? known
  return KNOWN_LINE_CAPTIONS[key] ?? known
}
