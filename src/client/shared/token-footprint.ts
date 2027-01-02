import type { ConfigEntry } from '../../host/project-config.ts'
import { configText } from './config-rows.ts'
import type { PluggablePluginId } from '../seams/prefs.ts'
import type { WordKey } from '../locales/index.ts'
import { TOKEN_PCT_SCALE, TOKEN_WEIGHTS, tokenLevelOf, type TokenLevel } from './token-weights.ts'

export type { TokenLevel } from './token-weights.ts'

export type TokenFactorKey =
  | 'rounds'
  | 'instruction'
  | 'review-auto'
  | 'review-plugin'
  | 'doc-sync'
  | 'test-full'
  | 'issue-on'
  | 'issue-plugin'
  | 'split-on'
  | 'split-plugin'
  | 'audit-on'
  | 'audit-plugin'

export interface TokenFactor {
  readonly id: TokenFactorKey
  readonly cost: number
  /** The effective rounds string when `id === 'rounds'`, kept as raw data for localized formatting. */
  readonly rawValue?: string | undefined
}

export interface TokenFootprint {
  readonly pct: number
  readonly level: TokenLevel
  /** Contributing factors sorted heaviest first (only entries contributing > 0). */
  readonly parts: readonly TokenFactor[]
  /** True when core configuration keys are absent from the reading so only partial hints exist. */
  readonly partial: boolean
}

export const TOKEN_LEVEL_KEYS: Readonly<Record<TokenLevel, WordKey>> = {
  1: 'settings.token.level.1',
  2: 'settings.token.level.2',
  3: 'settings.token.level.3',
  4: 'settings.token.level.4',
  5: 'settings.token.level.5',
}

export const TOKEN_FACTOR_KEYS: Readonly<Record<TokenFactorKey, WordKey>> = {
  rounds: 'settings.token.factor.rounds',
  instruction: 'settings.token.factor.instruction',
  'review-auto': 'settings.token.factor.review-auto',
  'review-plugin': 'settings.token.factor.review-plugin',
  'doc-sync': 'settings.token.factor.doc-sync',
  'test-full': 'settings.token.factor.test-full',
  'issue-on': 'settings.token.factor.issue-on',
  'issue-plugin': 'settings.token.factor.issue-plugin',
  'split-on': 'settings.token.factor.split-on',
  'split-plugin': 'settings.token.factor.split-plugin',
  'audit-on': 'settings.token.factor.audit-on',
  'audit-plugin': 'settings.token.factor.audit-plugin',
}

function roundWeight(raw: string | undefined): number {
  if (raw === undefined || raw === '0') return TOKEN_WEIGHTS.rounds.none
  if (raw === 'unlimited') return TOKEN_WEIGHTS.rounds.many
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return TOKEN_WEIGHTS.rounds.none
  if (parsed === 1) return TOKEN_WEIGHTS.rounds.one
  if (parsed === 2) return TOKEN_WEIGHTS.rounds.two
  return TOKEN_WEIGHTS.rounds.many
}

export function estimateTokenFootprint(
  disabledPlugins: readonly PluggablePluginId[],
  entries: Readonly<Record<string, ConfigEntry>>,
): TokenFootprint {
  const disabled = new Set<PluggablePluginId>(disabledPlugins)
  const parts: TokenFactor[] = []
  const add = (id: TokenFactorKey, cost: number, rawValue?: string): void => {
    if (cost > 0) parts.push(rawValue === undefined ? { id, cost } : { id, cost, rawValue })
  }

  const roundsRaw = configText(entries['node_review_rounds'])
  add('rounds', roundWeight(roundsRaw), roundsRaw)

  if (!disabled.has('instruction')) add('instruction', TOKEN_WEIGHTS.instruction)

  if (!disabled.has('review')) {
    if (configText(entries['review_auto']) === 'on') {
      add(
        'review-auto',
        configText(entries['max_review_rounds']) === '1'
          ? TOKEN_WEIGHTS.review.autoOneRound
          : TOKEN_WEIGHTS.review.autoManyRounds,
      )
    } else {
      add('review-plugin', TOKEN_WEIGHTS.review.off)
    }
  }

  const kitOn = entries['code'] === undefined || configText(entries['code']) === 'on'
  if (kitOn) {
    if (configText(entries['doc_sync']) === 'on') add('doc-sync', TOKEN_WEIGHTS.codeKit.docSyncOn)
    if (configText(entries['test_tier']) === 'full') add('test-full', TOKEN_WEIGHTS.codeKit.testTierFull)
    if (!disabled.has('issue')) {
      if (configText(entries['issue_pool']) === 'on') add('issue-on', TOKEN_WEIGHTS.codeKit.issue.on)
      else add('issue-plugin', TOKEN_WEIGHTS.codeKit.issue.off)
    }
    if (!disabled.has('file-split')) {
      if (configText(entries['file_split']) === 'on') add('split-on', TOKEN_WEIGHTS.codeKit.fileSplit.on)
      else add('split-plugin', TOKEN_WEIGHTS.codeKit.fileSplit.off)
    }
    if (!disabled.has('test-audit')) {
      if (configText(entries['test_audit']) === 'on') add('audit-on', TOKEN_WEIGHTS.codeKit.testAudit.on)
      else add('audit-plugin', TOKEN_WEIGHTS.codeKit.testAudit.off)
    }
  }

  const score = parts.reduce((sum, part) => sum + part.cost, 0)
  const pct = Math.min(
    TOKEN_PCT_SCALE.max,
    Math.round(TOKEN_PCT_SCALE.base + (score / TOKEN_PCT_SCALE.divisor) * TOKEN_PCT_SCALE.span),
  )
  parts.sort((a, b) => b.cost - a.cost)
  const partial = entries['code'] === undefined || entries['node_review_rounds'] === undefined

  return { pct, level: tokenLevelOf(pct), parts, partial }
}
