/**
 * Pure judgments over the issue pool reading: whether the weight gauge is drawn, how standing
 * cases break down by severity, how search and tier filters narrow the ledger, and which case stays
 * selected across refreshes. Keeping these free of DOM lets the fast test lane hold them directly.
 */
import type { IssueGroupReading, IssueReading, PoolReading } from '../../model/index.ts'

/** Canonical display order for the four built-in tiers; custom severities sort after them. */
export const SEVERITY_ORDER = ['P0', 'P1', 'P2', 'P3'] as const

/** What the gauge draws: the two numbers, already judged to be real. */
export interface GaugeReading {
  /** The policy line the pile is read against. */
  readonly line: number
  /** The still-owed pile's weighted sum. */
  readonly total: number
}

/** One severity tier's share of the standing pool. */
export interface TierSummary {
  readonly severity: string
  /** Number of standing (open + acknowledged) issues in this tier. */
  readonly count: number
  /** Sum of payable weights in this tier, or `null` when no weight table was obtained. */
  readonly weight: number | null
}

/** Active ledger filters. */
export interface PoolFilter {
  readonly query: string
  readonly tier: string | null
  readonly showOtherStates: boolean
}

/** The gauge's reading, or `null` when it is not drawn. */
export function gaugeOf(pool: PoolReading): GaugeReading | null {
  if (pool.weights === null) return null
  if (pool.line === null) return null
  if (pool.weight === null) return null
  return { line: pool.line, total: pool.weight }
}

/** Split a search query into lower-cased whitespace-delimited tokens. */
export function poolSearchTokens(query: string): readonly string[] {
  const trimmed = query.trim().toLowerCase()
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/u)
}

/** Standing issues exempted from the weighted sum (e.g. `decision === 'external'`). */
export function exemptCountOf(pool: PoolReading): number {
  let count = 0
  for (const issue of pool.standing) {
    if (!issue.payable) count += 1
  }
  return count
}

/** Non-empty severity summaries across standing issues, ordered canonically. */
export function tierSummariesOf(pool: PoolReading): readonly TierSummary[] {
  const counts = new Map<string, { count: number; weight: number | null }>()
  const hasTable = pool.weights !== null
  for (const issue of pool.standing) {
    if (issue.severity === undefined) continue
    const prev = counts.get(issue.severity) ?? { count: 0, weight: hasTable ? 0 : null }
    let nextWeight = prev.weight
    if (hasTable && issue.payable) {
      nextWeight = issue.weight === null || prev.weight === null ? null : prev.weight + issue.weight
    }
    counts.set(issue.severity, { count: prev.count + 1, weight: nextWeight })
  }
  const rankOf = (severity: string): number => {
    const idx = (SEVERITY_ORDER as readonly string[]).indexOf(severity)
    return idx >= 0 ? idx : SEVERITY_ORDER.length
  }
  return [...counts.entries()]
    .sort(([a], [b]) => {
      const diff = rankOf(a) - rankOf(b)
      return diff !== 0 ? diff : a.localeCompare(b)
    })
    .map(([severity, info]) => ({ severity, count: info.count, weight: info.weight }))
}

/** Whether an issue satisfies the active search tokens and severity tier filter. */
export function matchesIssue(
  issue: IssueReading,
  tokens: readonly string[],
  tier: string | null,
): boolean {
  if (tier !== null && issue.severity !== tier) return false
  if (tokens.length === 0) return true
  const haystack = [
    issue.title ?? '',
    issue.id,
    issue.module ?? '',
    issue.source ?? '',
    issue.decision ?? '',
    ...issue.files,
  ].join(' ').toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

/** Filtered groups preserving model ordering and omitting empty groups. */
export function filterPoolGroups(
  pool: PoolReading,
  filter: PoolFilter,
): readonly IssueGroupReading[] {
  const tokens = poolSearchTokens(filter.query)
  const out: IssueGroupReading[] = []
  for (const group of pool.groups) {
    if (group.key !== 'open' && !filter.showOtherStates) continue
    const entries = tokens.length === 0 && filter.tier === null
      ? group.entries
      : group.entries.filter((entry) => matchesIssue(entry, tokens, filter.tier))
    if (entries.length === 0) continue
    out.push({ ...group, entries, count: entries.length })
  }
  return out
}

/** Keep the currently selected id when still visible; otherwise fall back to the first visible row. */
export function resolveSelectedId(
  groups: readonly IssueGroupReading[],
  pickedId: string | null,
): string | null {
  if (pickedId !== null) {
    for (const group of groups) {
      if (group.entries.some((entry) => entry.id === pickedId)) return pickedId
    }
  }
  return groups[0]?.entries[0]?.id ?? null
}

/**
 * Default expansion rule for a group:
 * - Active filtering expands matching groups so results are never hidden behind a fold.
 * - Unfiltered open issues start expanded; historical piles start collapsed unless the user
 *   explicitly toggled them or selected an issue inside them.
 */
export function isGroupExpanded(
  groupKey: string,
  explicit: boolean | undefined,
  options: { readonly isFiltering: boolean; readonly selectedStatus: string | null },
): boolean {
  if (explicit !== undefined) return explicit
  if (options.isFiltering) return true
  if (groupKey === 'open') return true
  return options.selectedStatus === groupKey
}

/** Titles appearing more than once across the visible pool, so duplicate rows show their id. */
export function duplicateTitlesOf(rows: readonly IssueReading[]): ReadonlySet<string> {
  const seen = new Set<string>()
  const dupes = new Set<string>()
  for (const row of rows) {
    const title = row.title?.trim()
    if (title === undefined || title.length === 0) continue
    if (seen.has(title)) dupes.add(title)
    else seen.add(title)
  }
  return dupes
}
