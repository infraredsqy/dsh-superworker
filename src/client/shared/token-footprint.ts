import type { ConfigEntry } from '../../host/project-config.ts'
import { configText } from './config-rows.ts'
import type { PluggablePluginId } from '../seams/prefs.ts'
import type { WordKey } from '../locales/index.ts'
import { TOKEN_PCT_SCALE, TOKEN_WEIGHTS, tokenLevelOf, type TokenLevel } from './token-weights.ts'

export type { TokenLevel } from './token-weights.ts'

export interface TokenFootprint {
  readonly pct: number
  readonly level: TokenLevel
}

export const TOKEN_LEVEL_KEYS: Readonly<Record<TokenLevel, WordKey>> = {
  1: 'settings.token.level.1',
  2: 'settings.token.level.2',
  3: 'settings.token.level.3',
  4: 'settings.token.level.4',
  5: 'settings.token.level.5',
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
  let score = 0

  score += roundWeight(configText(entries['node_review_rounds']))

  if (!disabled.has('instruction')) score += TOKEN_WEIGHTS.instruction

  if (!disabled.has('review')) {
    if (configText(entries['review_auto']) === 'on') {
      score += configText(entries['max_review_rounds']) === '1'
        ? TOKEN_WEIGHTS.review.autoOneRound
        : TOKEN_WEIGHTS.review.autoManyRounds
    } else {
      score += TOKEN_WEIGHTS.review.off
    }
  }

  const kitOn = entries['code'] === undefined || configText(entries['code']) === 'on'
  if (kitOn) {
    if (configText(entries['doc_sync']) === 'on') score += TOKEN_WEIGHTS.codeKit.docSyncOn
    if (configText(entries['test_tier']) === 'full') score += TOKEN_WEIGHTS.codeKit.testTierFull
    if (!disabled.has('issue')) {
      score += configText(entries['issue_pool']) === 'on'
        ? TOKEN_WEIGHTS.codeKit.issue.on
        : TOKEN_WEIGHTS.codeKit.issue.off
    }
    if (!disabled.has('file-split')) {
      score += configText(entries['file_split']) === 'on'
        ? TOKEN_WEIGHTS.codeKit.fileSplit.on
        : TOKEN_WEIGHTS.codeKit.fileSplit.off
    }
    if (!disabled.has('test-audit')) {
      score += configText(entries['test_audit']) === 'on'
        ? TOKEN_WEIGHTS.codeKit.testAudit.on
        : TOKEN_WEIGHTS.codeKit.testAudit.off
    }
  }

  const pct = Math.min(
    TOKEN_PCT_SCALE.max,
    Math.round(TOKEN_PCT_SCALE.base + (score / TOKEN_PCT_SCALE.divisor) * TOKEN_PCT_SCALE.span),
  )

  return { pct, level: tokenLevelOf(pct) }
}
