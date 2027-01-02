/**
 * The settings page's growth-facing pure logic: how a page's rows group, how the tools filter and
 * count them, and the project-layer preset reading / planning arithmetic. These cases hold no DOM —
 * they pin the tables, the write plan and the kept-independent rule the page draws.
 *
 *   node --test tests/client-config-groups.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configGroupsOf,
  CONFIG_GROUP_ORDER,
  linePageOf,
  pairRowsOf,
  projectPageOf,
  rowIsCustom,
  rowMatchesSearch,
  rowSearchText,
} from '../src/client/shared/config-rows.ts'
import {
  effectiveProjectPresetValue,
  projectComparisonBasisOf,
  projectIndependentOverridesOf,
  projectPresetAdjustmentsOf,
  projectPresetModeOf,
  projectPresetPlanOf,
} from '../src/client/shared/config-rows/preset.ts'
import { createLocalePort } from '../src/client/seams/locale.ts'
import { lineReading, projectReading } from './config-picker.helpers.mjs'

const t = createLocalePort().getSnapshot().t
const e = (value, layer = 'builtin', extra = {}) => ({ value, layer, ...extra })

/** The same knob set the slow fixtures lay down, at the default layer the engine reports. */
const projectEntries = (over = {}) => ({
  model: e('-', 'builtin', { layers: ['cycle', 'project'] }),
  max_agents: e('3'),
  parallel: e('1'),
  worktree_mode: e('fork'),
  code: e('on'),
  test_tier: e('full'),
  doc_sync: e('on'),
  answer: e('plain'),
  node_review_rounds: e('unlimited'),
  on_review_limit: e('stop'),
  issue_pool: e('on'),
  issue_pool_weight_limit: e('-'),
  test_audit: e('on'),
  test_seconds_limit: e('-'),
  review_auto: e('on'),
  max_review_rounds: e('1'),
  file_split: e('on'),
  split_line_threshold: e('1500'),
  ...over,
})

const lineEntries = (over = {}) => ({
  parallel: e('2', 'cycle'),
  model: e('-'),
  when_shelved: e('stop', 'cycle'),
  code: e('on'),
  doc_sync: e('on'),
  node_review_rounds: e('unlimited'),
  on_review_limit: e('stop'),
  issue_pool: e('on'),
  issue_pool_weight_limit: e('40'),
  test_audit: e('on'),
  test_seconds_limit: e('-'),
  review_auto: e('on'),
  max_review_rounds: e('1'),
  file_split: e('on'),
  split_line_threshold: e('1500'),
  ...over,
})

/** Every row a page carries, pairs included, in one flattened list of keys. */
function allRowKeys(page) {
  const keys = [
    ...page.common,
    ...page.kit,
    ...page.review,
    ...page.plugins,
    ...page.advanced.rows,
    ...page.advanced.thresholds,
  ].map((row) => row.key)
  for (const pair of [...page.modules.kitPlugins, ...(page.modules.acceptance === null ? [] : [page.modules.acceptance])]) {
    keys.push(...pairRowsOf(pair).map((row) => row.key))
  }
  return keys
}

const groupedKeys = (page) => page.groups.flatMap((group) => [
  ...group.rows.map((row) => row.key),
  ...group.pairs.flatMap((pair) => pairRowsOf(pair).map((row) => row.key)),
])

/* ── Grouping: every row once, under the group a reader looks for it in ─────────────────────── */

test('every row a page carries lands in exactly one group, and the groups stand in reading order', () => {
  for (const page of [projectPageOf(projectReading().entries), linePageOf(lineReading().entries)]) {
    const flat = allRowKeys(page)
    const grouped = groupedKeys(page)
    assert.deepEqual([...new Set(grouped)].sort(), [...new Set(flat)].sort(),
      'the grouped view carries exactly the rows the page carries')
    assert.equal(new Set(grouped).size, grouped.length, 'no row is drawn by two groups')
    assert.deepEqual(page.groups.map((group) => group.id), ['work', 'quality', 'code', 'pool', 'audit', 'split'])
    assert.equal(page.groups.every((group) => group.rows.length > 0 || group.pairs.length > 0), true,
      'an empty group is not drawn')
  }
})

test('rows fall under the group their key belongs to, and the acceptance pair follows quality', () => {
  const page = projectPageOf(projectReading().entries)
  const groupOf = (key) => page.groups.find((group) => groupedKeys({ groups: [group] }).includes(key))?.id
  for (const key of ['model', 'parallel', 'max_agents', 'answer']) assert.equal(groupOf(key), 'work', key)
  for (const key of ['node_review_rounds', 'on_review_limit', 'review_auto', 'max_review_rounds']) {
    assert.equal(groupOf(key), 'quality', key)
  }
  for (const key of ['code', 'worktree_mode', 'test_tier', 'doc_sync']) assert.equal(groupOf(key), 'code', key)
  for (const key of ['issue_pool', 'issue_pool_weight_limit']) assert.equal(groupOf(key), 'pool', key)
  for (const key of ['test_audit', 'test_seconds_limit']) assert.equal(groupOf(key), 'audit', key)
  for (const key of ['file_split', 'split_line_threshold']) assert.equal(groupOf(key), 'split', key)
  const quality = page.groups.find((group) => group.id === 'quality')
  assert.equal(quality.pairs.length, 1, 'the acceptance pair is drawn whole under quality')
  assert.equal(quality.pairs[0].switchRow.key, 'review_auto')
})

test('keys the catalogue does not describe land in the trailing other group, never split into the named ones', () => {
  const page = projectPageOf(projectReading({ mystery_knob: e('x') }).entries)
  const other = page.groups.at(-1)
  assert.equal(other.id, 'other')
  assert.deepEqual(other.rows.map((row) => row.key), ['mystery_knob'])
  for (const group of page.groups) {
    if (group.id !== 'other') assert.equal(groupedKeys({ groups: [group] }).includes('mystery_knob'), false)
  }
  assert.deepEqual(CONFIG_GROUP_ORDER.at(-1), 'other', 'other is always the trailing reading')
  assert.equal(configGroupsOf({ ...page, groups: [] }).at(-1).id, 'other', 'a page with no groups derives them itself')
})

/* ── The tools: search and the custom-only verdict ───────────────────────────────────────────── */

test('a row is searched by its key, its localized name and sentence, and the words its options offer', () => {
  const page = projectPageOf(projectEntries())
  const parallel = page.groups.find((group) => group.id === 'work').rows.find((row) => row.key === 'parallel')
  const text = rowSearchText(t, parallel, 'dsh')
  assert.ok(text.includes('parallel'), 'the key is searchable')
  assert.ok(text.includes(t('config.row.parallel.name').toLowerCase()), 'the localized name is searchable')
  assert.ok(text.includes(t('config.row.parallel.caption').toLowerCase()), 'the localized sentence is searchable')
  assert.equal(rowMatchesSearch(text, ''), true, 'an empty term keeps the row')
  assert.equal(rowMatchesSearch(text, '   '), true, 'a blank term keeps the row')
  assert.equal(rowMatchesSearch(text, 'PARALLEL'), true, 'the match is case-insensitive')
  assert.equal(rowMatchesSearch(text, 'no-such-setting'), false)

  const tier = page.groups.find((group) => group.id === 'code').rows.find((row) => row.key === 'test_tier')
  const full = t('config.option.test_tier.full')
  assert.equal(rowMatchesSearch(rowSearchText(t, tier, 'dsh'), full), true, 'an option word finds its row')
})

test('the custom-only verdict asks the page\'s own layer, and a controlled row on project asks it there', () => {
  const project = projectEntries({
    parallel: e('4', 'project'),
    max_agents: e('3', 'global'),
    code: e('on', 'project'),
  })
  assert.equal(rowIsCustom({ key: 'parallel', kind: 'number' }, project, 'project', 'dsh'), true)
  assert.equal(rowIsCustom({ key: 'max_agents', kind: 'number' }, project, 'project', 'dsh'), false)
  assert.equal(rowIsCustom({ key: 'parallel', kind: 'number' }, project, 'line', 'dsh'), false)
  const line = lineEntries({ parallel: e('2', 'cycle') })
  assert.equal(rowIsCustom({ key: 'parallel', kind: 'number' }, line, 'line', 'dsh'), true)
  assert.equal(rowIsCustom({ key: 'when_shelved', kind: 'pick' }, line, 'line', 'dsh'), true)
  assert.equal(rowIsCustom({ key: 'max_agents', kind: 'number' }, line, 'line', 'dsh'), false)
})

/* ── The project preset reading: effective combination, basis, adjustments ──────────────────── */

test('the effective combination names code or general; an unset worktree follows auto under code and off otherwise', () => {
  assert.equal(projectPresetModeOf(projectEntries()), 'code')
  assert.equal(effectiveProjectPresetValue(projectEntries(), 'worktree_mode'), null,
    'a fork none stated at project level reads as auto under code')
  assert.equal(projectPresetModeOf(projectEntries({ worktree_mode: e('fork', 'project') })), null,
    'an explicit worktree mode is a custom combination')
  assert.equal(projectPresetModeOf(projectEntries({ code: e('off'), node_review_rounds: e('0') })), 'general',
    'kit off, no review passes and an inherited worktree read as general')
  assert.equal(effectiveProjectPresetValue(projectEntries({ code: e('off') }), 'worktree_mode'), 'off')
  assert.equal(projectPresetModeOf(projectEntries({ node_review_rounds: e('2') })), null)
})

test('the comparison basis prefers the matched combination, then the session memory, then the machine standing, then general', () => {
  const reading = (entries, globalPreset = 'general', ok = true) => ({
    ok,
    entries,
    preset: { globalPreset, projectPreset: null, differsFromGlobal: false, missingCode: false },
  })
  assert.equal(projectComparisonBasisOf(reading(projectEntries({ code: e('off'), node_review_rounds: e('0') })), null), 'general')
  assert.equal(projectComparisonBasisOf(reading(projectEntries(), 'general'), 'general'), 'code',
    'a matched combination outranks the machine standing it drifted from')
  const custom = projectEntries({ node_review_rounds: e('2') })
  assert.equal(projectComparisonBasisOf(reading(custom), 'code'), 'code', 'the last matched basis is remembered')
  assert.equal(projectComparisonBasisOf(reading(custom, 'code'), null), 'code', 'the machine standing answers when memory has none')
  assert.equal(projectComparisonBasisOf(reading(custom, 'general'), null), 'general')
  assert.equal(projectComparisonBasisOf(reading(custom, 'weird'), null), 'general', 'an unknown standing falls back to the factory general')
  assert.equal(projectComparisonBasisOf(null, null), 'general')
  assert.equal(projectComparisonBasisOf(reading(custom, 'code', false), null), 'general')
})

test('adjustments count controlled deviations from the basis plus the independent project overrides', () => {
  const page = projectPresetAdjustmentsOf(projectEntries({
    node_review_rounds: e('2', 'project'),
    parallel: e('5', 'project'),
  }), 'code')
  assert.deepEqual(page.controlled, [{ key: 'node_review_rounds', current: '2', target: 'unlimited' }])
  assert.deepEqual(page.independent.map((item) => item.key), ['parallel'])
  assert.equal(page.total, 2)
  assert.equal(projectPresetAdjustmentsOf(projectEntries(), 'code').total, 0,
    'the factory project fixture is already the code preset')

  const shared = projectPresetAdjustmentsOf(projectEntries({
    parallel: e('5', 'project'),
    max_agents: e('3', 'global'),
  }), 'code', 'dsh', { parallel: e('5', 'global') })
  assert.deepEqual(shared.independent, [],
    'a project entry equal to the layer below is not the project\'s own statement')
  assert.deepEqual(projectIndependentOverridesOf(projectEntries(), 'dsh').map((item) => item.key), [],
    'a project at factory values has no independent override to keep')
})

/* ── The preset plan: only controlled keys are written, independent rows are kept ────────────── */

test('planning general from a code project writes the three controlled keys and keeps independent overrides', () => {
  const entries = projectEntries({
    parallel: e('5', 'project'),
  })
  const plan = projectPresetPlanOf(entries, 'general')
  assert.equal(plan.target, 'general')
  assert.deepEqual(plan.writes, [
    { key: 'code', value: 'off' },
    { key: 'node_review_rounds', value: '0' },
    { key: 'worktree_mode', value: 'off' },
  ])
  assert.deepEqual(plan.changes, [
    { key: 'code', from: 'on', to: 'off' },
    { key: 'node_review_rounds', from: 'unlimited', to: '0' },
    { key: 'worktree_mode', from: null, to: 'off' },
  ], 'changes name effective values, including the auto worktree that turns off')
  assert.equal(plan.projectedEntries.worktree_mode.value, 'off')
  assert.equal(plan.projectedEntries.worktree_mode.layer, 'project')
  assert.equal(plan.kept, 1, 'the independent parallel override is counted as kept')
  assert.deepEqual(plan.projectedEntries.parallel, entries.parallel, 'the plan never rewrites an independent row')

  const already = projectPresetPlanOf(projectEntries({
    code: e('off', 'project'),
    node_review_rounds: e('0', 'project'),
    worktree_mode: e('off', 'project'),
    parallel: e('5', 'project'),
  }), 'general')
  assert.deepEqual(already.writes, [], 'already-stated target values are not written again')
  assert.deepEqual(already.changes, [])
  assert.equal(already.kept, 1)
})

test('planning code removes a project worktree pin instead of writing auto, and pins the two stated targets', () => {
  const entries = projectEntries({
    code: e('off', 'project'),
    node_review_rounds: e('0', 'project'),
    worktree_mode: e('fork', 'project'),
  })
  const plan = projectPresetPlanOf(entries, 'code')
  assert.deepEqual(plan.writes, [
    { key: 'code', value: 'on' },
    { key: 'node_review_rounds', value: 'unlimited' },
    { key: 'worktree_mode', value: null },
  ], 'auto has no project word: the project pin is removed so the inherited layer answers')
  assert.deepEqual(plan.changes, [
    { key: 'code', from: 'off', to: 'on' },
    { key: 'node_review_rounds', from: '0', to: 'unlimited' },
    { key: 'worktree_mode', from: 'fork', to: null },
  ])
  assert.equal(plan.projectedEntries.worktree_mode.layer, 'builtin')
  assert.equal(plan.projectedEntries.worktree_mode.value, 'off')

  const inherited = projectPresetPlanOf(
    projectEntries({
      code: e('on', 'project'),
      node_review_rounds: e('unlimited', 'project'),
      worktree_mode: e('fork', 'project'),
    }),
    'code',
    'dsh',
    { worktree_mode: e('reuse', 'global') },
  )
  assert.deepEqual(inherited.writes, [{ key: 'worktree_mode', value: null }],
    'the code combination needs no other write')
  assert.equal(inherited.projectedEntries.worktree_mode.value, 'reuse',
    'with the project pin gone, the global worktree mode is what answers')
  assert.equal(inherited.projectedEntries.worktree_mode.layer, 'global')
  assert.deepEqual(inherited.changes, [{ key: 'worktree_mode', from: 'fork', to: 'reuse' }],
    'the visible change is the pin giving way to the inherited value')
})

test('applying the preset a project already reads as pins the stated keys without a visible change', () => {
  const plan = projectPresetPlanOf(projectEntries(), 'code')
  assert.deepEqual(plan.writes, [
    { key: 'code', value: 'on' },
    { key: 'node_review_rounds', value: 'unlimited' },
  ], 'the stated targets are pinned on the project layer; the inherited worktree stays inherited')
  assert.deepEqual(plan.changes, [])
  assert.equal(plan.kept, 0)

  const pinned = projectPresetPlanOf(projectEntries({
    code: e('on', 'project'),
    node_review_rounds: e('unlimited', 'project'),
  }), 'code')
  assert.deepEqual(pinned.writes, [], 'a project already stating the targets has nothing left to write')
  assert.deepEqual(pinned.changes, [])
})
