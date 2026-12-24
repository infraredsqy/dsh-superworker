/**
 * The plugins a project can turn on: the switch and limit pairing each declares, the words its
 * settings card reads, and the event filter a plugin card judges its degradation list with.
 */
import type { PluginEventRecord } from '../../../host/contract.ts'
import type { WordKey } from '../../locales/index.ts'
import type { ConfigScope } from './scope.ts'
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
