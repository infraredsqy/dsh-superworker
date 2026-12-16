/**
 * The declared weights and level cuts behind the panel's token-footprint estimate.
 *
 * This is the product's one heuristic table, not an engine metric: the panel shows a rough reading
 * so the settings surfaces can warn about a heavy configuration, and the product chose to keep the
 * hand-tuned weights. Stating them here keeps the numbers out of the drawing code and gives both
 * settings surfaces one table to read.
 */

export type TokenLevel = 1 | 2 | 3 | 4 | 5

/** What each configured part adds to the raw score. */
export const TOKEN_WEIGHTS = {
  /** Per-node review rounds: the configured value steps the score up. */
  rounds: { none: 0, one: 1, two: 2, many: 3 },
  /** The instruction plugin when it is enabled. */
  instruction: 0.5,
  /** The review plugin: the resting tiny cost, and auto-review at one or many rounds. */
  review: { off: 0.5, autoOneRound: 2, autoManyRounds: 3 },
  /** The code kit's on-switches, each gated by its own plugin when that plugin is disabled. */
  codeKit: {
    docSyncOn: 0.5,
    testTierFull: 0.5,
    issue: { on: 2, off: 0.5 },
    fileSplit: { on: 1.5, off: 0.5 },
    testAudit: { on: 2, off: 0.5 },
  },
} as const

/** The percent scale the raw score maps onto. */
export const TOKEN_PCT_SCALE = { base: 8, divisor: 12.5, span: 92, max: 100 } as const

/** The upper percentage bound of each displayed level, tightest first. */
export const TOKEN_LEVEL_CUTOFFS = [
  { maxPct: 22, level: 1 },
  { maxPct: 38, level: 2 },
  { maxPct: 58, level: 3 },
  { maxPct: 78, level: 4 },
] as const

/** A score above every cutoff reads as the heaviest level. */
export const TOKEN_LEVEL_FALLBACK: TokenLevel = 5

/** The displayed level for a computed percentage. */
export function tokenLevelOf(pct: number): TokenLevel {
  for (const { maxPct, level } of TOKEN_LEVEL_CUTOFFS) {
    if (pct <= maxPct) return level
  }
  return TOKEN_LEVEL_FALLBACK
}
