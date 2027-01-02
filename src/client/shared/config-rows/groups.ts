/**
 * The settings page's growth-facing view of a page: the rows it holds grouped by the area a reader
 * looks under, and the search / custom-only verdicts the tools stand on. Pure data over the page
 * assembly — the node inspector keeps its flat module shape and simply does not read this.
 */
import type { ConfigEntry } from '../../../host/project-config.ts'
import type { Translate } from '../../seams/locale.ts'
import type { WordKey } from '../../locales/index.ts'
import type { PanelHost } from '../../views/notice.tsx'
import { localizedConfigOption, type ConfigScope } from './scope.ts'
import type { ConfigPage, ConfigPluginPair, ConfigRow } from './rows.ts'
import { rowStatedOn } from './routes.ts'
import { rowWords } from './row-words.ts'

export type ConfigGroupId = 'work' | 'quality' | 'code' | 'pool' | 'audit' | 'split' | 'other'

/** Each group's heading in the reader's language. */
export const CONFIG_GROUP_NAMES: Readonly<Record<ConfigGroupId, WordKey>> = {
  work: 'config.group.work',
  quality: 'config.group.quality',
  code: 'config.group.code',
  pool: 'config.group.pool',
  audit: 'config.group.audit',
  split: 'config.group.split',
  other: 'config.group.other',
}

/** The groups in reading order; `other` is always last so uncatalogued keys never split the form. */
export const CONFIG_GROUP_ORDER: readonly ConfigGroupId[] = ['work', 'quality', 'code', 'pool', 'audit', 'split', 'other']

/** The known keys each group holds, in reading order. A key not listed lands in `other`. */
export const CONFIG_GROUP_KEYS: Readonly<Record<Exclude<ConfigGroupId, 'other'>, readonly string[]>> = {
  work: ['host', 'model', 'parallel', 'max_agents', 'when_shelved', 'answer'],
  /* The acceptance pair's switch leads its own pair, so its keys name the group too. */
  quality: ['node_review_rounds', 'on_review_limit', 'review_auto', 'max_review_rounds'],
  code: ['code', 'worktree_mode', 'test_tier', 'doc_sync'],
  pool: ['issue_pool', 'issue_repair', 'issue_pool_weight_limit', 'issue_pool_host', 'issue_pool_model', 'issue_pool_on_offline'],
  audit: ['test_audit', 'test_seconds_limit', 'test_audit_delete', 'test_audit_split', 'test_audit_host', 'test_audit_model', 'test_audit_on_offline'],
  split: ['file_split', 'split_line_threshold', 'split_host', 'split_model', 'split_on_offline'],
}

const GROUP_OF_KEY: Readonly<Record<string, ConfigGroupId>> = Object.fromEntries(
  (Object.entries(CONFIG_GROUP_KEYS) as [Exclude<ConfigGroupId, 'other'>, readonly string[]][])
    .flatMap(([group, keys]) => keys.map((key) => [key, group] as const)),
)

/** One group as the settings page draws it: its ordinary rows and the plugin pairs (switch + limit + extras) it holds. */
export interface ConfigGroup {
  readonly id: ConfigGroupId
  readonly rows: readonly ConfigRow[]
  readonly pairs: readonly ConfigPluginPair[]
}

/** Every row a page's groups may draw, pairs included, keyed by the row's setting key. */
function rowIndex(page: Omit<ConfigPage, 'groups'>): Map<string, ConfigRow> {
  const index = new Map<string, ConfigRow>()
  const add = (row: ConfigRow | null | undefined): void => {
    if (row !== null && row !== undefined && !index.has(row.key)) index.set(row.key, row)
  }
  for (const row of [...page.common, ...page.kit, ...page.review, ...page.plugins, ...page.advanced.rows, ...page.advanced.thresholds]) add(row)
  for (const pair of [...page.modules.kitPlugins, ...(page.modules.acceptance === null ? [] : [page.modules.acceptance])]) {
    add(pair.switchRow)
    add(pair.limitRow)
    for (const row of pair.extraRows ?? []) add(row)
  }
  return index
}

function pairsOf(page: Omit<ConfigPage, 'groups'>): readonly ConfigPluginPair[] {
  return [...page.modules.kitPlugins, ...(page.modules.acceptance === null ? [] : [page.modules.acceptance])]
}

/**
 * Lay one page's rows out under the settings groups. Every row the reading printed lands in exactly
 * one place when the page is taken whole: an ordinary row under its group, a plugin's whole pair
 * under the group its switch belongs to, and every key the catalogues do not describe in `other`.
 */
export function configGroupsOf(page: Omit<ConfigPage, 'groups'>): readonly ConfigGroup[] {
  const index = rowIndex(page)
  const pairs = pairsOf(page)
  const pairKeys = new Set<string>()
  for (const pair of pairs) {
    pairKeys.add(pair.switchRow.key)
    if (pair.limitRow !== null) pairKeys.add(pair.limitRow.key)
    for (const row of pair.extraRows ?? []) pairKeys.add(row.key)
  }
  const placed = new Set<string>()
  const groups: ConfigGroup[] = []
  for (const id of CONFIG_GROUP_ORDER) {
    if (id === 'other') continue
    const rows: ConfigRow[] = []
    for (const key of CONFIG_GROUP_KEYS[id]) {
      const row = index.get(key)
      if (row === undefined || pairKeys.has(key)) continue
      rows.push(row)
      placed.add(key)
    }
    const heldPairs = pairs.filter((pair) => (GROUP_OF_KEY[pair.switchRow.key] ?? 'other') === id)
    for (const pair of heldPairs) placed.add(pair.switchRow.key)
    if (rows.length === 0 && heldPairs.length === 0) continue
    groups.push({ id, rows, pairs: heldPairs })
  }
  const otherRows: ConfigRow[] = []
  for (const [key, row] of index) {
    if (placed.has(key) || pairKeys.has(key)) continue
    otherRows.push(row)
  }
  const otherPairs = pairs.filter((pair) => (GROUP_OF_KEY[pair.switchRow.key] ?? 'other') === 'other')
  if (otherRows.length > 0 || otherPairs.length > 0) groups.push({ id: 'other', rows: otherRows, pairs: otherPairs })
  return groups
}

/** One row's searchable text: its key, its localized name and sentence, and the words its options offer. */
export function rowSearchText(t: Translate, row: ConfigRow, host: PanelHost, targetHost: string = host): string {
  const words = rowWords(t, row, host, targetHost)
  const options = (row.options ?? []).map((option) => localizedConfigOption(t, row.key, option)).join(' ')
  return [row.key, words.name, words.caption, options].join(' ').toLowerCase()
}

/** Whether a search term keeps one row: an empty term keeps everything. */
export function rowMatchesSearch(text: string, term: string): boolean {
  const needle = term.trim().toLowerCase()
  return needle.length === 0 || text.includes(needle)
}

/** Whether one row is stated on the page's own layer (the only-custom filter's verdict). */
export function rowIsCustom(row: ConfigRow, entries: Readonly<Record<string, ConfigEntry>>, scope: ConfigScope, host: PanelHost, globalEntries?: Readonly<Record<string, ConfigEntry>>): boolean {
  return rowStatedOn(row, entries, scope, host, globalEntries?.[row.key])
}

/** The rows one pair contributes: its switch, its limit, and its extras in drawn order. */
export function pairRowsOf(pair: ConfigPluginPair): readonly ConfigRow[] {
  return [pair.switchRow, ...(pair.limitRow === null ? [] : [pair.limitRow]), ...(pair.extraRows ?? [])]
}
