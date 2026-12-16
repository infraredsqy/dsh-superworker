import type { ConfigEntry } from '../host/project-config.ts'
import { configText } from './config-rows.ts'
import type { PluggablePluginId } from './prefs.ts'
import type { WordKey } from './locales/index.ts'

export type TokenLevel = 1 | 2 | 3 | 4 | 5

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
  if (raw === undefined || raw === '0') return 0
  if (raw === 'unlimited') return 3
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  if (parsed === 1) return 1
  if (parsed === 2) return 2
  return 3
}

export function estimateTokenFootprint(
  disabledPlugins: readonly PluggablePluginId[],
  entries: Readonly<Record<string, ConfigEntry>>,
): TokenFootprint {
  const disabled = new Set<PluggablePluginId>(disabledPlugins)
  let score = 0

  score += roundWeight(configText(entries['node_review_rounds']))

  if (!disabled.has('instruction')) score += 0.5

  if (!disabled.has('review')) {
    if (configText(entries['review_auto']) === 'on') {
      score += configText(entries['max_review_rounds']) === '1' ? 2 : 3
    } else {
      score += 0.5
    }
  }

  const kitOn = entries['code'] === undefined || configText(entries['code']) === 'on'
  if (kitOn) {
    if (configText(entries['doc_sync']) === 'on') score += 0.5
    if (configText(entries['test_tier']) === 'full') score += 0.5
    if (!disabled.has('issue')) score += configText(entries['issue_pool']) === 'on' ? 2 : 0.5
    if (!disabled.has('file-split')) score += configText(entries['file_split']) === 'on' ? 1.5 : 0.5
    if (!disabled.has('test-audit')) score += configText(entries['test_audit']) === 'on' ? 2 : 0.5
  }

  const pct = Math.min(100, Math.round(8 + (score / 12.5) * 92))
  let level: TokenLevel = 5
  if (pct <= 22) level = 1
  else if (pct <= 38) level = 2
  else if (pct <= 58) level = 3
  else if (pct <= 78) level = 4

  return { pct, level }
}
