/* Pure invariants for the shared preset-state and token-footprint modules:
 * - Client preset targets stay locked to superworker-core's STARTER_PRESETS
 * - Independent global overrides never trigger controlled diffs or overwrite cost
 * - Previewing a switch preserves independent overrides and never mutates input entries
 * - Missing core entries mark token readings as partial; factors omit zero-cost items
 *
 *   node --test tests/client-preset-state.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { STARTER_PRESETS } from '../packages/superworker-core/src/presets.ts'
import {
  PRESET_CONTROLLED_KEYS,
  PRESET_TARGETS,
  comparisonBasisOf,
  presetAdjustmentsOf,
  presetPreviewOf,
  presetSwitchHasCost,
} from '../src/client/shared/preset-state.ts'
import { estimateTokenFootprint } from '../src/client/shared/token-footprint.ts'

test('client PRESET_TARGETS stay locked to superworker-core STARTER_PRESETS', () => {
  for (const name of ['code', 'general']) {
    const engine = STARTER_PRESETS[name]
    const client = PRESET_TARGETS[name]
    for (const key of PRESET_CONTROLLED_KEYS) {
      const expected = engine[key] === undefined ? null : String(engine[key])
      assert.equal(client[key], expected, `${name}.${key} matches superworker-core`)
    }
  }
})

test('independent global overrides never appear as controlled diffs and never trigger overwrite cost', () => {
  const reading = {
    workspaceRoot: '',
    ok: true,
    text: '',
    refusal: null,
    presetMode: 'general',
    entries: {
      code: { value: 'off', layer: 'builtin' },
      node_review_rounds: { value: '0', layer: 'builtin' },
      worktree_mode: { value: 'off', layer: 'builtin' },
      answer: { value: 'technical', layer: 'global' },
      review_auto: { value: 'on', layer: 'global' },
      model: { value: { antigravity: 'google/flash' }, layer: 'global', sources: { antigravity: 'global' } },
    },
  }
  assert.equal(presetSwitchHasCost(reading), false)
  const adj = presetAdjustmentsOf(reading.entries, 'general')
  assert.equal(adj.controlled.length, 0)
  assert.deepEqual(adj.independent.map((item) => item.key).sort(), ['answer', 'model', 'review_auto'])
})

test('worktree_mode follows auto semantics against code preset and detects pinned global override', () => {
  const autoEntries = {
    code: { value: 'on', layer: 'global' },
    node_review_rounds: { value: 'unlimited', layer: 'global' },
    worktree_mode: { value: 'off', layer: 'builtin' },
  }
  assert.equal(presetAdjustmentsOf(autoEntries, 'code').controlled.length, 0)

  const pinnedEntries = {
    ...autoEntries,
    worktree_mode: { value: 'reuse', layer: 'global' },
  }
  const diff = presetAdjustmentsOf(pinnedEntries, 'code')
  assert.equal(diff.controlled.length, 1)
  assert.deepEqual(diff.controlled[0], {
    key: 'worktree_mode',
    controlled: true,
    current: 'reuse',
    target: null,
    layer: 'global',
  })
})

test('presetPreviewOf reports exact changes, kept independent count, and does not mutate input entries', () => {
  const entries = {
    code: { value: 'off', layer: 'global' },
    node_review_rounds: { value: '0', layer: 'global' },
    worktree_mode: { value: 'off', layer: 'global' },
    answer: { value: 'technical', layer: 'global' },
    max_agents: { value: '6', layer: 'global' },
  }
  const before = JSON.stringify(entries)
  const preview = presetPreviewOf(entries, 'code')
  assert.equal(JSON.stringify(entries), before, 'input entries are never mutated')
  assert.equal(preview.target, 'code')
  assert.equal(preview.kept, 2)
  assert.deepEqual(preview.changes.map((c) => c.key), ['code', 'node_review_rounds', 'worktree_mode'])
  assert.equal(preview.changes[2].to, null)
  assert.equal(preview.projectedEntries.code.value, 'on')
  assert.equal(preview.projectedEntries.node_review_rounds.value, 'unlimited')
  assert.equal(preview.projectedEntries.answer.value, 'technical')
})

test('comparisonBasisOf prefers active match, then remembered basis, then starter_preset, then general', () => {
  const mk = (presetMode, starter) => ({
    workspaceRoot: '',
    ok: true,
    text: '',
    refusal: null,
    presetMode,
    entries: starter ? { starter_preset: { value: starter, layer: 'global' } } : {},
  })
  assert.equal(comparisonBasisOf(mk('code', 'general'), 'general'), 'code')
  assert.equal(comparisonBasisOf(mk(null, 'general'), 'code'), 'code')
  assert.equal(comparisonBasisOf(mk(null, 'code'), null), 'code')
  assert.equal(comparisonBasisOf(mk(null, undefined), null), 'general')
})

test('estimateTokenFootprint flags partial readings and sorts non-zero factors descending', () => {
  const partialReading = estimateTokenFootprint(['instruction', 'review'], {})
  assert.equal(partialReading.partial, true)

  const fullReading = estimateTokenFootprint([], {
    code: { value: 'on', layer: 'global' },
    node_review_rounds: { value: '2', layer: 'global' },
    review_auto: { value: 'on', layer: 'global' },
    max_review_rounds: { value: '2', layer: 'global' },
    doc_sync: { value: 'on', layer: 'global' },
    test_tier: { value: 'full', layer: 'global' },
    issue_pool: { value: 'on', layer: 'global' },
  })
  assert.equal(fullReading.partial, false)
  assert.ok(fullReading.parts.length >= 4)
  for (let i = 1; i < fullReading.parts.length; i += 1) {
    assert.ok(fullReading.parts[i - 1].cost >= fullReading.parts[i].cost, 'factors sorted descending')
  }
  assert.ok(fullReading.parts.every((p) => p.cost > 0), 'zero-cost factors omitted')

  // Switching from general to code increases relative footprint.
  const general = estimateTokenFootprint(['review', 'issue', 'file-split', 'test-audit'], {
    code: { value: 'off', layer: 'global' },
    node_review_rounds: { value: '0', layer: 'global' },
  })
  const preview = presetPreviewOf({
    code: { value: 'off', layer: 'global' },
    node_review_rounds: { value: '0', layer: 'global' },
  }, 'code')
  const projected = estimateTokenFootprint(['review', 'issue', 'file-split', 'test-audit'], preview.projectedEntries)
  assert.ok(projected.level > general.level)
})
