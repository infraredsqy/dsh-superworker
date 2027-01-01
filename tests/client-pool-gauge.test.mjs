/* The issue pane's pure pool helpers: when the gauge is drawn, how standing cases break down by
 * severity, how filters narrow groups without losing order or inventing weights, and how selection
 * stays pinned across refreshes.
 *
 *   node --test tests/client-pool-gauge.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  duplicateTitlesOf,
  exemptCountOf,
  filterPoolGroups,
  gaugeOf,
  isGroupExpanded,
  resolveSelectedId,
  tierSummariesOf,
} from '../src/client/views/pool-gauge.ts'
import { SEVERITY_WEIGHTS } from '../packages/superworker-core/plugins/issue/tools/storage.mjs'

/** A pool segment with only the fields the pure helpers read. */
function pool({ weights, line, weight, rows = [], groups = [], standing = [] }) {
  return { weights, line, weight, rows, groups, standing, census: {} }
}

function issue(overrides) {
  return {
    id: overrides.id ?? 'i-1',
    title: overrides.title,
    severity: overrides.severity,
    weight: overrides.weight ?? null,
    status: overrides.status ?? 'open',
    payable: overrides.payable ?? true,
    files: overrides.files ?? [],
    module: overrides.module,
    source: overrides.source,
    decision: overrides.decision,
    checkCount: overrides.checkCount ?? null,
    discoveredAt: null,
    updatedAt: null,
  }
}

/* The table is the plugin's own constant, imported rather than re-spelled. */
const WEIGHTS = { ...SEVERITY_WEIGHTS }

test('a table and a line both obtained: the gauge draws that line and that sum, as read', () => {
  assert.deepEqual(gaugeOf(pool({ weights: WEIGHTS, line: 40, weight: 17 })), { line: 40, total: 17 })
  assert.deepEqual(gaugeOf(pool({ weights: WEIGHTS, line: 0, weight: 0 })), { line: 0, total: 0 }, 'both really 0 is a reading, not an absence')
})

test('no weight table: the gauge is not drawn, and 0 does not stand in for the table', () => {
  assert.equal(gaugeOf(pool({ weights: null, line: 40, weight: null })), null)
  assert.equal(gaugeOf(pool({ weights: null, line: 40, weight: 0 })), null, 'the table is the thing that is missing: a sum alone does not rescue it')
})

test('no policy line: the gauge is not drawn — there is nothing to frame the pool against', () => {
  assert.equal(gaugeOf(pool({ weights: WEIGHTS, line: null, weight: 17 })), null)
})

test('a sum that could not be computed: the gauge is not drawn, even with the table and line in hand', () => {
  assert.equal(gaugeOf(pool({ weights: WEIGHTS, line: 40, weight: null })), null)
})

test('tier summaries keep canonical order, include custom tiers, and never invent weights when table is absent', () => {
  const standing = [
    issue({ id: 'a', severity: 'P3', weight: 1, payable: true }),
    issue({ id: 'b', severity: 'custom', weight: 0, payable: true }),
    issue({ id: 'c', severity: 'P1', weight: 4, payable: true }),
    issue({ id: 'd', severity: 'P1', weight: 4, payable: false }),
    issue({ id: 'e', severity: undefined, weight: 0, payable: true }),
  ]
  const withTable = tierSummariesOf(pool({ weights: WEIGHTS, line: 40, weight: 5, standing }))
  assert.deepEqual(withTable, [
    { severity: 'P1', count: 2, weight: 4 },
    { severity: 'P3', count: 1, weight: 1 },
    { severity: 'custom', count: 1, weight: 0 },
  ])
  assert.equal(exemptCountOf(pool({ weights: WEIGHTS, line: 40, weight: 5, standing })), 1)

  const withoutTable = tierSummariesOf(pool({
    weights: null,
    line: 40,
    weight: null,
    standing: standing.map((row) => ({ ...row, weight: null })),
  }))
  assert.deepEqual(withoutTable, [
    { severity: 'P1', count: 2, weight: null },
    { severity: 'P3', count: 1, weight: null },
    { severity: 'custom', count: 1, weight: null },
  ])
})

test('filterPoolGroups respects scope, multi-token search across paths/ids/modules, and drops empty groups', () => {
  const a = issue({ id: 'dup-1', title: 'Sync conflict', severity: 'P1', status: 'open', files: ['src/sync/merge.ts'], module: 'sync' })
  const b = issue({ id: 'dup-2', title: 'Sync conflict', severity: 'P2', status: 'open', files: ['src/reader/progress.ts'], module: 'reader' })
  const c = issue({ id: 'hist-1', title: 'Old sync glitch', severity: 'P1', status: 'resolved', files: ['src/sync/old.ts'], module: 'sync' })
  const p = pool({
    weights: WEIGHTS,
    line: 40,
    weight: 6,
    rows: [a, b, c],
    groups: [
      { key: 'open', standing: true, entries: [a, b], count: 2, weight: 6 },
      { key: 'resolved', standing: false, entries: [c], count: 1, weight: 0 },
    ],
  })

  const openOnly = filterPoolGroups(p, { query: '', tier: null, showOtherStates: false })
  assert.deepEqual(openOnly.map((g) => g.key), ['open'])
  assert.equal(openOnly[0].count, 2)

  const byToken = filterPoolGroups(p, { query: 'sync dup-2', tier: null, showOtherStates: true })
  assert.deepEqual(byToken.map((g) => g.entries.map((e) => e.id)), [['dup-2']])

  const byTierAndScope = filterPoolGroups(p, { query: 'sync', tier: 'P1', showOtherStates: true })
  assert.deepEqual(byTierAndScope.map((g) => [g.key, g.entries.map((e) => e.id)]), [
    ['open', ['dup-1']],
    ['resolved', ['hist-1']],
  ])
})

test('selection stays pinned to the same id when visible and falls back cleanly otherwise', () => {
  const groups = [
    { key: 'open', standing: true, entries: [issue({ id: 'first' }), issue({ id: 'second' })], count: 2, weight: 0 },
  ]
  assert.equal(resolveSelectedId(groups, 'second'), 'second')
  assert.equal(resolveSelectedId(groups, 'gone'), 'first')
  assert.equal(resolveSelectedId([], 'second'), null)
})

test('historical groups stay collapsed by default unless filtering, selected, or explicitly toggled', () => {
  assert.equal(isGroupExpanded('open', undefined, { isFiltering: false, selectedStatus: null }), true)
  assert.equal(isGroupExpanded('resolved', undefined, { isFiltering: false, selectedStatus: 'open' }), false)
  assert.equal(isGroupExpanded('resolved', undefined, { isFiltering: false, selectedStatus: 'resolved' }), true)
  assert.equal(isGroupExpanded('resolved', undefined, { isFiltering: true, selectedStatus: 'open' }), true)
  assert.equal(isGroupExpanded('resolved', false, { isFiltering: true, selectedStatus: 'resolved' }), false)
})

test('duplicateTitlesOf flags repeated titles only', () => {
  const dupes = duplicateTitlesOf([
    issue({ id: '1', title: 'Same' }),
    issue({ id: '2', title: 'Same' }),
    issue({ id: '3', title: 'Unique' }),
    issue({ id: '4', title: undefined }),
  ])
  assert.deepEqual([...dupes], ['Same'])
})
