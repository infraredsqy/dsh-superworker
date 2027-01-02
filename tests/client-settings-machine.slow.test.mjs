/* The settings page's machine layer: the guarded mode bar, unified collapsible modules,
 * dependency gating when code = off, and guarded factory reset.
 *
 * Needs `lib/client.js`; run `npm run bundle:client` first, or this file skips itself.
 *
 *   node --test tests/client-settings-machine.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, loadSpecOnly, mountSettingsSection } from './helpers/client-shell.mjs'
import { fakeGlobalConfigPort } from './helpers/dsh-standins.mjs'
import { createLocalePort } from '../src/client/seams/locale.ts'

const t = createLocalePort().getSnapshot().t

const globalLayer = 'global'
const wide = { layers: ['project', 'global'] }
const chain = { layers: ['node', 'cycle', 'project', 'global'] }
const dependent = { ...chain, requires: ['code'] }

function machineReading(over = {}, presetMode = null) {
  return {
    workspaceRoot: '',
    ok: true,
    text: '',
    refusal: null,
    /* The machine layer's own preset answer, read off the landed reading the host hands over:
     * `null` is the engine saying the fields match neither starter table — the custom pill. */
    presetMode,
    entries: {
      answer: { value: 'plain', layer: globalLayer, options: ['technical', 'plain'], ...wide },
      code: { value: 'off', layer: globalLayer, ...chain },
      test_tier: { value: 'full', layer: globalLayer, options: ['full', 'minimal'], ...chain },
      doc_sync: { value: 'on', layer: globalLayer, ...chain },
      node_review_rounds: { value: 'unlimited', layer: globalLayer, ...chain },
      on_review_limit: { value: 'stop', layer: globalLayer, options: ['stop', 'continue'], ...chain },
      max_agents: { value: '3', layer: 'default', ...wide },
      parallel: { value: '1', layer: 'default', ...chain },
      worktree_mode: { value: 'off', layer: globalLayer, options: ['off', 'fork', 'reuse'], ...wide },
      issue_pool: { value: 'on', layer: globalLayer, ...dependent },
      issue_pool_weight_limit: { value: '40', layer: globalLayer, ...dependent },
      file_split: { value: 'on', layer: globalLayer, ...dependent },
      split_line_threshold: { value: '1500', layer: globalLayer, ...dependent },
      test_audit: { value: 'on', layer: globalLayer, ...dependent },
      test_seconds_limit: { value: '60', layer: globalLayer, ...dependent },
      ...over,
    },
  }
}

function fakeSource() {
  const listeners = new Set()
  let snapshot = {
    prefs: {
      pinned: ['overview', 'nodes', 'issue'],
      injectInstructions: true,
      disabledPlugins: ['review', 'file-split', 'test-audit'],
      guideSeen: true,
      guideVersions: { core: 3 },
      inboundDoor: true,
      requireExplicitModel: true,
    },
    status: 'ready',
    settled: true,
    revision: 1,
    writable: true,
    refused: false,
  }
  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    write: async (field, value) => {
      snapshot = { ...snapshot, prefs: { ...snapshot.prefs, [field]: value } }
      for (const listener of listeners) listener()
      return true
    },
  }
}

/** The settings page over the machine's reading: the mount goes up through the shared helper, and
 * what a case judges is the port's journal and read count, under the names the cases have always
 * used. `presetMode` is the landed answer's own preset word — `null` is the custom pill. */
async function openSection({ over = {}, presetMode = null } = {}) {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(machineReading(over, presetMode)),
  })
  return { ...mounted, writes: mounted.port.writes, reads: mounted.port.reads }
}

const moduleOf = (holder, id) => holder.querySelector(`.superworker-settings-mod[data-module="${id}"]`)

const moduleByName = (holder, name) => [...holder.querySelectorAll('.superworker-settings-mod')]
  .find((mod) => mod.querySelector('.superworker-settings-label')?.textContent === name)

const groupButtonOf = (holder, id) => holder.querySelector(`.superworker-settings-group[data-group="${id}"] .superworker-settings-adv-group`)

async function expandGroups(holder, act, settle, ids = ['appearance', 'interop', 'general', 'code']) {
  for (const id of ids) {
    const btn = groupButtonOf(holder, id)
    if (btn && btn.getAttribute('aria-expanded') !== 'true') {
      await act(async () => { btn.click() })
    }
  }
  await settle()
}

test('the four module groups start collapsed, open on click, and hide all rows again when collapsed', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    for (const id of ['appearance', 'interop', 'general', 'code']) {
      const btn = groupButtonOf(mounted.holder, id)
      assert.notEqual(btn, null, `${id} group button renders`)
      assert.equal(btn.getAttribute('aria-expanded'), 'false', `${id} group starts collapsed`)
    }
    assert.equal(mounted.holder.querySelectorAll('.superworker-settings-mod').length, 0, 'all module rows are hidden on initial entry')

    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['code'])
    assert.equal(groupButtonOf(mounted.holder, 'code')?.getAttribute('aria-expanded'), 'true')
    assert.notEqual(moduleOf(mounted.holder, 'code'), null, 'expanding code reveals the code kit and its plugins')

    await mounted.act(async () => { groupButtonOf(mounted.holder, 'code')?.click() })
    await mounted.settle()
    assert.equal(groupButtonOf(mounted.holder, 'code')?.getAttribute('aria-expanded'), 'false')
    assert.equal(moduleOf(mounted.holder, 'code'), null, 'collapsing code hides everything inside it')
  } finally {
    await mounted.unmount()
  }
})

test('no injectInstructions toggle is rendered on the global settings page', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle)
    /* Read by field identity, not by wording: a row states its key as its controls' aria-label and
     * its sub-label, and this legacy pref's identity is the raw key itself (no locale entry carries
     * it), so a row bound to it would name that key somewhere on the page. */
    const named = [
      ...mounted.holder.querySelectorAll('[aria-label]'),
      ...mounted.holder.querySelectorAll('.superworker-settings-sub-label'),
    ].map((el) => el.getAttribute('aria-label') ?? el.textContent)
    assert.equal(named.includes('injectInstructions'), false, 'no settings row is keyed to the injectInstructions pref')
  } finally {
    await mounted.unmount()
  }
})

test('mode bar renders 2 preset cards with custom badge, basis card, and preview panel supporting cancel and Escape', { skip: bundleSkip }, async () => {
  const mounted = await openSection({
    over: {
      answer: { value: 'technical', layer: globalLayer, options: ['technical', 'plain'], ...wide },
    },
  })
  try {
    const cards = [...mounted.holder.querySelectorAll('.superworker-settings-preset-card[data-preset]')]
    assert.deepEqual(cards.map((el) => el.dataset.preset), ['general', 'code'], 'no third custom mode card')
    assert.equal(mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="custom"]'), null)
    const customBadge = mounted.holder.querySelector('[data-custom-badge="true"]')
    assert.notEqual(customBadge, null, 'custom deviation renders as a badge')
    assert.equal(customBadge.textContent, t('settings.preset.custom'))
    assert.equal(mounted.holder.querySelector('.superworker-settings-preset-card.is-basis')?.dataset.preset, 'general')

    const codeCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    assert.equal(mounted.writes.length, 0, 'selecting a preset when hasCost=true opens preview instead of writing immediately')
    assert.notEqual(mounted.holder.querySelector('[data-preview-badge="code"]'), null)
    assert.notEqual(mounted.holder.querySelector('.superworker-settings-preview-row[data-preview-key="code"]'), null)
    // machineReading() sets 9 non-preset keys + 1 overridden `answer` = 10 independent overrides kept.
    assert.ok(mounted.holder.textContent.includes(t('settings.preset.preview.kept', { count: 10 })))

    // Escape cancels preview without writing
    await mounted.act(async () => {
      mounted.window.document.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(mounted.holder.querySelector('.superworker-settings-confirm-bar.is-preview'), null)
    assert.equal(mounted.writes.length, 0)

    // Cancel button cancels preview without writing
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    const cancelBtn = mounted.holder.querySelector('.superworker-settings-confirm-bar.is-preview .superworker-settings-reset')
    await mounted.act(async () => { cancelBtn.click() })
    await mounted.settle()
    assert.equal(mounted.holder.querySelector('.superworker-settings-confirm-bar.is-preview'), null)
    assert.equal(mounted.writes.length, 0)

    // Confirm applies preset
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    const confirmBtn = mounted.holder.querySelector('.superworker-settings-confirm-bar.is-preview .superworker-settings-btn-primary')
    assert.notEqual(confirmBtn, null)
    await mounted.act(async () => { confirmBtn.click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes, [['applyPreset', 'code']])
  } finally {
    await mounted.unmount()
  }
})

test('adjustments card separates controlled diffs from independent overrides and reverts each in its own scope', { skip: bundleSkip }, async () => {
  const mounted = await openSection({
    over: {
      code: { value: 'off', layer: globalLayer, ...chain },
      node_review_rounds: { value: '2', layer: globalLayer, ...chain },
      worktree_mode: { value: 'off', layer: globalLayer, ...wide },
      answer: { value: 'technical', layer: globalLayer, options: ['technical', 'plain'], ...wide },
      model: { value: { dsh: 'zai/glm-5.4' }, layer: globalLayer, sources: { dsh: 'global' }, ...wide },
      issue_pool: { value: 'on', layer: 'builtin', ...dependent },
      file_split: { value: 'on', layer: 'builtin', ...dependent },
      test_audit: { value: 'on', layer: 'builtin', ...dependent },
      issue_pool_weight_limit: { value: '40', layer: 'builtin', ...dependent },
      split_line_threshold: { value: '1500', layer: 'builtin', ...dependent },
      test_seconds_limit: { value: '60', layer: 'builtin', ...dependent },
      doc_sync: { value: 'on', layer: 'builtin', ...chain },
      test_tier: { value: 'full', layer: 'builtin', ...chain },
      on_review_limit: { value: 'stop', layer: 'builtin', ...chain },
    },
    presetMode: null,
  })
  try {
    const deltaBtn = mounted.holder.querySelector('.superworker-settings-delta-btn')
    assert.notEqual(deltaBtn, null)
    await mounted.act(async () => { deltaBtn.click() })
    await mounted.settle()
    const card = mounted.holder.querySelector('#superworker-settings-adjustments')
    assert.notEqual(card, null)

    const roundsRow = card.querySelector('[data-diff-key="node_review_rounds"]')
    assert.notEqual(roundsRow, null)
    await mounted.act(async () => { roundsRow.querySelector('.superworker-settings-revert-btn').click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes.slice(-1), [['set', 'node_review_rounds', '0']])

    const modelRow = card.querySelector('[data-diff-key="model"]')
    assert.notEqual(modelRow, null)
    await mounted.act(async () => { modelRow.querySelector('.superworker-settings-revert-btn').click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes.slice(-1), [['unset', 'model', 'dsh']], 'reverting model targets only the current host')
  } finally {
    await mounted.unmount()
  }
})

test('relative usage meter expands factors without percentages or prices and previews mode changes', { skip: bundleSkip }, async () => {
  const mounted = await openSection({
    over: {
      code: { value: 'off', layer: globalLayer, ...chain },
      node_review_rounds: { value: '0', layer: globalLayer, ...chain },
      worktree_mode: { value: 'off', layer: globalLayer, ...wide },
    },
    presetMode: 'general',
  })
  try {
    const bar = mounted.holder.querySelector('.superworker-settings-token-bar')
    assert.notEqual(bar, null)
    assert.equal(bar.getAttribute('aria-expanded'), 'false')
    await mounted.act(async () => { bar.click() })
    await mounted.settle()
    const notes = mounted.holder.querySelector('#superworker-settings-token-notes')
    assert.notEqual(notes, null)
    assert.equal(notes.textContent.includes('%'), false, 'never show raw percentages as usage numbers')
    assert.equal(notes.textContent.includes('$'), false, 'never show dollar amounts or prices')

    const codeCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    assert.notEqual(bar.querySelector('.superworker-settings-token-prev'), null, 'preview displays previous → projected relative level')
    assert.ok(notes.textContent.includes(t('settings.token.explain.preview')))
  } finally {
    await mounted.unmount()
  }
})

test('preset write failure surfaces inline in the mode panel without duplicating at the bottom', { skip: bundleSkip }, async () => {
  const reading = machineReading({}, null)
  const port = fakeGlobalConfigPort(reading, {
    onWrite: { applyPreset: async () => ({ ok: false, code: 'tool-refused', detail: 'locked' }) },
  })
  const mounted = await mountSettingsSection({ source: fakeSource(), port })
  try {
    const codeCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    const confirmBtn = mounted.holder.querySelector('.superworker-settings-confirm-bar.is-preview .superworker-settings-btn-primary')
    await mounted.act(async () => { confirmBtn.click() })
    await mounted.settle()
    const alert = mounted.holder.querySelector('.superworker-settings-preset-error[role="alert"]')
    assert.notEqual(alert, null)
    assert.ok(alert.textContent.includes(t('settings.preset.error')))
    assert.equal(mounted.holder.querySelectorAll('.superworker-settings-msg[role="status"]').length, 0)
  } finally {
    await mounted.unmount()
  }
})

test('read-only seat shows concise notice, hides mode panel and write groups, and keeps appearance', { skip: bundleSkip }, async () => {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(machineReading({}, 'general')),
    readonly: true,
  })
  try {
    assert.equal(mounted.holder.querySelector('.superworker-settings-readonly-note')?.textContent, t('settings.readonly.note'))
    assert.equal(mounted.holder.querySelector('.superworker-settings-preset-cards'), null)
    assert.notEqual(groupButtonOf(mounted.holder, 'appearance'), null)
    assert.equal(groupButtonOf(mounted.holder, 'interop'), null)
    assert.equal(groupButtonOf(mounted.holder, 'general'), null)
    assert.equal(groupButtonOf(mounted.holder, 'code'), null)
  } finally {
    await mounted.unmount()
  }
})

test('load failure exposes a retry button that re-reads global config', { skip: bundleSkip }, async () => {
  let reads = 0
  const good = machineReading({}, 'general')
  const port = fakeGlobalConfigPort(good, {
    onRead: () => {
      reads += 1
      if (reads === 1) return Promise.reject(new Error('offline'))
      return Promise.resolve(good)
    },
  })
  const mounted = await mountSettingsSection({ source: fakeSource(), port })
  try {
    assert.equal(reads, 1)
    const retryBtn = mounted.holder.querySelector('.superworker-settings-load-error button')
    assert.notEqual(retryBtn, null)
    await mounted.act(async () => { retryBtn.click() })
    await mounted.settle()
    assert.equal(reads, 2)
    assert.notEqual(mounted.holder.querySelector('.superworker-settings-preset-cards'), null)
  } finally {
    await mounted.unmount()
  }
})

test('dropped off-catalog saved model and empty catalog display honest inline hints', { skip: bundleSkip }, async () => {
  const dropped = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: { dsh: 'vendor/retired-model' }, layer: 'global', sources: { dsh: 'global' }, ...wide })),
  })
  try {
    const trigger = await openCoreModel(dropped)
    assert.equal(trigger.textContent, 'vendor/retired-model', 'off-catalog saved value stays intact')
    assert.notEqual(dropped.holder.querySelector('[data-model-hint="dropped"]'), null)
  } finally {
    await dropped.unmount()
  }

  const empty = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: { dsh: 'vendor/custom' }, layer: 'global', sources: { dsh: 'global' }, ...wide }, [])),
  })
  try {
    await expandGroups(empty.holder, empty.act, empty.settle, ['general'])
    const core = moduleByName(empty.holder, t('settings.core.name'))
    await empty.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
    await empty.settle()
    assert.notEqual(empty.holder.querySelector('[data-model-hint="catalogless"]'), null)
    assert.equal(empty.holder.querySelector('.superworker-settings-model-input')?.value, 'vendor/custom')
  } finally {
    await empty.unmount()
  }
})

test('mode bar switches directly without confirmation on a fresh machine with no global preset keys', { skip: bundleSkip }, async () => {
  const mounted = await openSection({
    over: {
      answer: { value: 'plain', layer: 'default', options: ['technical', 'plain'], ...wide },
      code: { value: 'off', layer: 'default', ...chain },
      node_review_rounds: { value: '0', layer: 'default', ...chain },
      review_auto: { value: 'off', layer: 'default', ...chain },
      worktree_mode: { value: 'off', layer: 'default', options: ['off', 'fork', 'reuse'], ...wide },
      starter_preset: { value: 'general', layer: 'default', ...wide },
    },
    presetMode: 'general',
  })
  try {
    const cards = [...mounted.holder.querySelectorAll('.superworker-settings-preset-card[data-preset]')]
    assert.deepEqual(cards.map((el) => el.dataset.preset), ['general', 'code'])
    assert.equal(mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="custom"]'), null)
    const codeCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    assert.equal(mounted.holder.querySelector('.superworker-settings-confirm-bar'), null)
    assert.deepEqual(mounted.writes, [['applyPreset', 'code']])
  } finally {
    await mounted.unmount()
  }
})

test('the preset cards wait for the landed read: the first frame draws no card, the landed answer draws them', { skip: bundleSkip }, async () => {
  let release
  const landed = machineReading({}, 'code')
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(landed, { onRead: () => new Promise((resolve) => { release = resolve }) }),
  })
  try {
    /* The read is still out (`load` is null): no preset cards yet so no factory word flashes first. */
    assert.equal(mounted.holder.querySelector('.superworker-settings-preset-cards'), null, 'no preset cards before the read lands')

    await mounted.act(async () => { release(landed) })
    await mounted.settle()

    const cards = mounted.holder.querySelector('.superworker-settings-preset-cards')
    assert.notEqual(cards, null, 'the landed read draws the preset cards')
    assert.equal(mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]').classList.contains('is-picked'), true)
  } finally {
    await mounted.unmount()
  }
})

test('core module expands by whole-row click, states node_review_rounds by pick, and unsets worktree_mode on auto', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['general'])
    const core = moduleByName(mounted.holder, t('settings.core.name'))
    assert.notEqual(core, undefined)
    await mounted.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()

    /* The unlimited reading is the pick's own choice: the select states it, and the count box
     * stands dead under a state that is not a count. */
    const statePick = core.querySelector(`select[aria-label="${t('config.row.node_review_rounds.name')}"]`)
    assert.notEqual(statePick, null)
    assert.equal(statePick.value, 'unlimited')
    const box = core.querySelector('.superworker-numword')
    assert.notEqual(box, null)
    assert.equal(core.querySelector('.superworker-countmode-num').disabled, true,
      'a state that is not a count leaves the count dead')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(statePick, 'fixed')
      statePick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.writes[0], ['set', 'node_review_rounds', '1'],
      'choosing the fixed word lands on the count floor')

    await mounted.act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
      setValue.call(box, '1.5')
      box.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      box.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(mounted.writes.length, 1, 'fraction never writes')

    const worktreeSelect = core.querySelector(`select[aria-label="${t('config.row.worktree_mode.name')}"]`)
    assert.notEqual(worktreeSelect, null)
    await mounted.act(async () => {
      setSelect.call(worktreeSelect, '')
      worktreeSelect.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.writes[1], ['unset', 'worktree_mode'])
  } finally {
    await mounted.unmount()
  }
})

test('code off grays dependent modules while keeping chevrons expandable; toggling code on writes code=on', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['general', 'code'])
    for (const id of ['issue', 'file-split', 'test-audit']) {
      const mod = moduleOf(mounted.holder, id)
      assert.notEqual(mod, null)
      assert.equal(mod.classList.contains('is-gated'), true, `${id} is gated when code=off`)
      assert.equal(mod.querySelector('.superworker-settings-switch')?.disabled, true)
      assert.equal(mod.querySelector('.superworker-settings-mod-chevbtn')?.disabled, false)

      await mounted.act(async () => { mod.querySelector('.superworker-settings-mod-head').click() })
      await mounted.settle()
      assert.ok(mod.querySelector('.superworker-settings-cap') !== null, `${id} expands to show capabilities`)
      assert.equal(mod.querySelector('.superworker-settings-sub-row .superworker-settings-switch')?.disabled, true)
    }

    for (const id of ['instruction', 'spark']) {
      const mod = moduleOf(mounted.holder, id)
      assert.equal(mod.classList.contains('is-gated'), false)
      assert.equal(mod.querySelector('.superworker-settings-switch')?.disabled, false)
    }

    const kit = moduleOf(mounted.holder, 'code')
    await mounted.act(async () => { kit.querySelector('.superworker-settings-switch').click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes.slice(-1), [['set', 'code', 'on']])
  } finally {
    await mounted.unmount()
  }
})

test('toggling an install switch refreshes the machine layer, and factory reset confirms before resetting', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['general'])
    const first = mounted.reads()
    const inst = moduleOf(mounted.holder, 'instruction')
    await mounted.act(async () => { inst.querySelector('.superworker-settings-switch').click() })
    await mounted.settle()
    assert.equal(mounted.reads(), first + 1)

    const resetBtn = [...mounted.holder.querySelectorAll('.superworker-settings-reset')]
      .find((btn) => btn.textContent === t('settings.advanced.reset'))
    assert.notEqual(resetBtn, undefined)
    await mounted.act(async () => { resetBtn.click() })
    await mounted.settle()
    const confirmReset = mounted.holder.querySelector('.superworker-settings-btn-primary')
    assert.notEqual(confirmReset, null)
    await mounted.act(async () => { confirmReset.click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes.slice(-1), [['resetAll']])
  } finally {
    await mounted.unmount()
  }
})

test('changing answer or review_auto globally does not trigger preset overwrite cost', { skip: bundleSkip }, async () => {
  const wide = { layers: ['project', 'global'] }
  const chain = { layers: ['line', 'project', 'global'] }
  const mounted = await openSection({
    over: {
      answer: { value: 'technical', layer: 'global', options: ['technical', 'plain'], ...wide },
      code: { value: 'off', layer: 'default', ...chain },
      node_review_rounds: { value: '0', layer: 'default', ...chain },
      review_auto: { value: 'on', layer: 'global', ...chain },
      worktree_mode: { value: 'off', layer: 'default', options: ['off', 'fork', 'reuse'], ...wide },
      starter_preset: { value: 'general', layer: 'default', ...wide },
    },
    presetMode: 'general',
  })
  try {
    const codeCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    assert.equal(mounted.holder.querySelector('.superworker-settings-confirm-bar'), null)
    assert.deepEqual(mounted.writes, [['applyPreset', 'code']])
  } finally {
    await mounted.unmount()
  }
})

test('estimateTokenFootprint projects 5 levels and respects code kit gating', { skip: bundleSkip }, async () => {
  const { client } = await loadSpecOnly()
  const entry = (value) => ({ value, layer: 'global' })
  const allOff = ['instruction', 'spark', 'review', 'issue', 'file-split', 'test-audit']

  assert.equal(client.estimateTokenFootprint(allOff, { code: entry('off'), node_review_rounds: entry('0') }).level, 1)

  assert.equal(client.estimateTokenFootprint(allOff, { code: entry('off'), node_review_rounds: entry('2') }).level, 2)

  const codeDefaultEntries = {
    code: entry('on'),
    node_review_rounds: entry('2'),
    doc_sync: entry('on'),
    test_tier: entry('fast'),
    issue_pool: entry('on'),
  }
  assert.equal(client.estimateTokenFootprint(['review', 'file-split', 'test-audit'], codeDefaultEntries).level, 3)

  assert.equal(
    client.estimateTokenFootprint(['review', 'file-split'], { ...codeDefaultEntries, test_audit: entry('on') }).level,
    4,
  )

  assert.equal(
    client.estimateTokenFootprint(['file-split'], {
      ...codeDefaultEntries,
      test_audit: entry('on'),
      review_auto: entry('on'),
      max_review_rounds: entry('2'),
    }).level,
    5,
  )

  // Code kit off gates issue, file-split, and test-audit to 0 contribution
  const gated = client.estimateTokenFootprint([], {
    code: entry('off'),
    node_review_rounds: entry('0'),
    issue_pool: entry('on'),
    file_split: entry('on'),
    test_audit: entry('on'),
  })
  const minimal = client.estimateTokenFootprint(['issue', 'file-split', 'test-audit'], {
    code: entry('off'),
    node_review_rounds: entry('0'),
  })
  assert.equal(gated.pct, minimal.pct)
})

test('settings renders sticky token bar when connected and shows experimental/updated tags', { skip: bundleSkip }, async () => {
  const mounted = await openSection({
    over: {
      code: { value: 'on', layer: globalLayer, ...chain },
      node_review_rounds: { value: '2', layer: globalLayer, ...chain },
      doc_sync: { value: 'on', layer: globalLayer, ...chain },
      test_tier: { value: 'fast', layer: globalLayer, ...chain },
      issue_pool: { value: 'on', layer: globalLayer, ...dependent },
    },
  })
  try {
    const bar = mounted.holder.querySelector('.superworker-settings-token-bar')
    assert.notEqual(bar, null)
    assert.equal(bar.dataset.level, '3')
    assert.equal(bar.querySelector('.superworker-settings-token-level')?.textContent, t('settings.token.level.3'))

    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['interop', 'code'])
    const tagOf = (id) => mounted.holder.querySelector(`.superworker-settings-mod[data-module="${id}"] .superworker-settings-plugin-tag`)
    assert.equal(tagOf('review'), null)
    assert.equal(tagOf('file-split'), null)
    assert.equal(tagOf('interop')?.textContent, t('settings.plugin.experimental'))
    assert.equal(tagOf('interop')?.classList.contains('is-updated'), false)
    assert.equal(tagOf('test-audit')?.textContent, t('settings.plugin.updated'))
    assert.equal(tagOf('test-audit')?.classList.contains('is-updated'), true)
    assert.equal(tagOf('issue'), null)
  } finally {
    await mounted.unmount()
  }

  // Disconnected: token bar is omitted
  const disconnected = await mountSettingsSection({ source: fakeSource() })
  try {
    assert.equal(disconnected.holder.querySelector('.superworker-settings-token-bar'), null)
  } finally {
    await disconnected.unmount()
  }
})

test('settings renders cross-host interop module (default on, experimental, expandable) and writes its two switches', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const groups = [...mounted.holder.querySelectorAll('.superworker-settings-adv-group')].map((el) => el.textContent)
    assert.ok(groups.indexOf(t('settings.advanced.group.interop')) >= 0)
    assert.ok(groups.indexOf(t('settings.advanced.group.general')) > groups.indexOf(t('settings.advanced.group.interop')))
    assert.equal(mounted.holder.querySelector('.superworker-settings-mod[data-module="interop"]'), null, 'interop group starts collapsed')
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['interop'])
    const interop = mounted.holder.querySelector('.superworker-settings-mod[data-module="interop"]')
    assert.notEqual(interop, null)
    assert.equal(interop.querySelector('.superworker-settings-plugin-tag')?.textContent, t('settings.plugin.experimental'))
    const sw = interop.querySelector('.superworker-settings-switch')
    assert.notEqual(sw, null)
    assert.equal(sw.getAttribute('aria-checked'), 'true')

    assert.equal(interop.querySelector('.superworker-settings-mod-chevbtn')?.disabled, false, 'the interop module is expandable')
    assert.equal(interop.querySelector('.superworker-settings-mod-body'), null, 'collapsed until asked')
    await mounted.act(async () => { interop.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()
    const body = interop.querySelector('.superworker-settings-mod-body')
    assert.notEqual(body, null)
    const subSwitch = body.querySelector('.superworker-settings-switch')
    assert.notEqual(subSwitch, null, 'the expanded module carries the requireExplicitModel switch')
    assert.equal(subSwitch.getAttribute('aria-checked'), 'true')
    assert.equal(subSwitch.disabled, false)
    assert.equal(body.textContent.includes(t('settings.interop.requireModel.name')), true)

    await mounted.act(async () => { subSwitch.click() })
    await mounted.settle()
    assert.equal(mounted.source.getSnapshot().prefs.requireExplicitModel, false)

    await mounted.act(async () => { sw.click() })
    await mounted.settle()
    assert.equal(sw.getAttribute('aria-checked'), 'false')
    assert.equal(mounted.source.getSnapshot().prefs.inboundDoor, false)
    assert.notEqual(body.querySelector('.superworker-settings-switch'), null, 'the child stays visible when the door is off')
    assert.equal(body.querySelector('.superworker-settings-switch').disabled, true, 'the child grays out while the door is off')

    const resetBtn = [...mounted.holder.querySelectorAll('.superworker-settings-reset')]
      .find((btn) => btn.textContent === t('settings.advanced.reset'))
    await mounted.act(async () => { resetBtn.click() })
    await mounted.settle()
    const confirmReset = mounted.holder.querySelector('.superworker-settings-btn-primary')
    await mounted.act(async () => { confirmReset.click() })
    await mounted.settle()
    assert.equal(mounted.source.getSnapshot().prefs.inboundDoor, true, 'reset restores the door default')
    assert.equal(mounted.source.getSnapshot().prefs.requireExplicitModel, true, 'reset restores the child switch default, which is on')
  } finally {
    await mounted.unmount()
  }
})

/* ---- The machine layer's own model row: the two-row picker on the global layer ------------ */

const levelRoutes = [
  { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai', efforts: ['minimal', 'high'], defaultEffort: 'minimal' },
  { provider: 'zai', model: 'glm-4', name: 'GLM-4', providerName: 'Z.ai' },
]

/** The machine reading with a `model` cell and the live catalogue beside it. */
function modelReading(modelEntry, routes = levelRoutes) {
  return { ...machineReading({ model: modelEntry }), routes }
}

async function openCoreModel(mounted) {
  await expandGroups(mounted.holder, mounted.act, mounted.settle, ['general'])
  const core = moduleByName(mounted.holder, t('settings.core.name'))
  await mounted.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
  await mounted.settle()
  return core.querySelector('.superworker-mdlg-trigger')
}

test('the machine model row reads the default states: unset follows the host, and the effort row keeps its place', { skip: bundleSkip }, async () => {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: null, layer: 'default', ...wide })),
  })
  const writes = mounted.port.writes
  try {
    const trigger = await openCoreModel(mounted)
    assert.notEqual(trigger, null, 'the model row stands in the core card')
    assert.equal(trigger.textContent, t('config.model.follow-host'), 'unset is the host\'s own default, not a word about DSH')
    assert.equal(trigger.getAttribute('aria-describedby'), 'superworker-settings-model-desc', 'the trigger names the row\'s own sentence')
    assert.notEqual(mounted.holder.querySelector('#superworker-settings-model-desc'), null, 'the named sentence really stands on the page')
    await mounted.act(async () => { trigger.click() })
    const menu = mounted.holder.querySelector('.superworker-mdlg-menu')
    const effort = menu.querySelector('.superworker-mdlg-entry[data-kind="effort"]')
    assert.equal(effort.getAttribute('aria-disabled'), 'true', 'no model in force: the effort row stands down, in place')
    assert.ok(menu.textContent.includes(t('config.effort.follow-default')))
  } finally {
    await mounted.unmount()
  }
})

test('the machine model row writes this host\'s bound entry on the global layer, and the follow choice unsets it', { skip: bundleSkip }, async () => {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: { dsh: 'zai/glm-5.4' }, layer: 'global', sources: { dsh: 'global' }, ...wide })),
  })
  const writes = mounted.port.writes
  try {
    const trigger = await openCoreModel(mounted)
    assert.equal(trigger.textContent, 'GLM-5.4', 'the stated model reads as the model at its default effort')
    await mounted.act(async () => { trigger.click() })
    const menu = mounted.holder.querySelector('.superworker-mdlg-menu')
    await mounted.act(async () => { menu.querySelector('.superworker-mdlg-entry[data-kind="effort"]').click() })
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    assert.equal(rows[0].getAttribute('aria-selected'), 'true', 'no level bound: the model default wears the check')
    await mounted.act(async () => { rows[2].click() })
    assert.deepEqual(writes, [['set', 'model', '{"dsh":{"model":"zai/glm-5.4","effort":"high"}}']],
      'model and level one landed entry on the machine layer')

    await mounted.act(async () => { trigger.click() })
    const menu2 = mounted.holder.querySelector('.superworker-mdlg-menu')
    await mounted.act(async () => { menu2.querySelector('.superworker-mdlg-entry[data-kind="model"]').click() })
    await mounted.act(async () => { menu2.querySelector('.superworker-mdlg-row').click() })
    assert.deepEqual(writes.slice(-1), [['unset', 'model', 'dsh']],
      'the follow choice takes this host\'s machine-layer entry off, the host named on the wire')
  } finally {
    await mounted.unmount()
  }
})

test('the machine follow choice is per host: another host\'s entry survives, and a following row takes nothing off', { skip: bundleSkip }, async () => {
  /* The cell holds both hosts: the clear names this panel's host, so the engine's per-host take-off
   * drops this entry alone and the other harness's machine default stands. */
  const both = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({
      value: { dsh: 'zai/glm-5.4', antigravity: 'google/flash' },
      layer: 'global',
      sources: { dsh: 'global', antigravity: 'global' },
      ...wide,
    })),
  })
  try {
    const trigger = await openCoreModel(both)
    await both.act(async () => { trigger.click() })
    const menu = both.holder.querySelector('.superworker-mdlg-menu')
    await both.act(async () => { menu.querySelector('.superworker-mdlg-entry[data-kind="model"]').click() })
    await both.act(async () => { menu.querySelector('.superworker-mdlg-row').click() })
    await both.settle()
    assert.deepEqual(both.port.writes.slice(-1), [['unset', 'model', 'dsh']],
      'the cell may hold two hosts: the clear is still this host\'s entry alone, never the whole cell')
  } finally {
    await both.unmount()
  }

  /* The cell holds only the other host's entry: this host already follows, the row says so, and the
   * follow press of a following row takes nothing off — a whole-cell clear here would delete the
   * other harness's machine default from a panel that never stated it. */
  const otherOnly = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({
      value: { antigravity: 'google/flash' },
      layer: 'global',
      sources: { antigravity: 'global' },
      ...wide,
    })),
  })
  try {
    const trigger = await openCoreModel(otherOnly)
    assert.equal(trigger.textContent, t('config.model.follow-host'),
      'no entry of this host\'s: the row reads the follow word though the cell is not empty')
    await otherOnly.act(async () => { trigger.click() })
    const menu = otherOnly.holder.querySelector('.superworker-mdlg-menu')
    await otherOnly.act(async () => { menu.querySelector('.superworker-mdlg-entry[data-kind="model"]').click() })
    await otherOnly.act(async () => { menu.querySelector('.superworker-mdlg-row').click() })
    await otherOnly.settle()
    assert.deepEqual(otherOnly.port.writes, [],
      'another host\'s entry is not this row\'s to take off: the follow press of a following row writes nothing')
  } finally {
    await otherOnly.unmount()
  }
})

test('a legacy bare-string global model counts as overridden and unsets on follow choice', { skip: bundleSkip }, async () => {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: 'zai/glm-5.4', layer: 'global', ...wide })),
  })
  try {
    const trigger = await openCoreModel(mounted)
    assert.equal(trigger.textContent, 'GLM-5.4')
    await mounted.act(async () => { trigger.click() })
    const menu = mounted.holder.ownerDocument.getElementById(trigger.getAttribute('aria-controls'))
    assert.equal(menu.parentElement, mounted.holder.querySelector('.superworker-settings-page'))
    await mounted.act(async () => { menu.querySelector('.superworker-mdlg-entry[data-kind="model"]').click() })
    await mounted.act(async () => { menu.querySelector('.superworker-mdlg-row').click() })
    await mounted.settle()
    assert.deepEqual(mounted.port.writes.slice(-1), [['unset', 'model', 'dsh']])
  } finally {
    await mounted.unmount()
  }
})

test('when the model catalog is empty, the machine model row falls back to an editable text input', { skip: bundleSkip }, async () => {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: 'zai/glm-4', layer: 'global', ...wide }, [])),
  })
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['general'])
    const core = moduleByName(mounted.holder, t('settings.core.name'))
    await mounted.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()
    const input = core.querySelector('.superworker-settings-model-input')
    assert.notEqual(input, null, 'empty catalog renders the text fallback instead of an unusable picker')
    assert.equal(input.value, 'zai/glm-4')
    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(input, 'google/gemini-3-flash')
      input.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.port.writes.slice(-1), [['set', 'model', '{"dsh":"google/gemini-3-flash"}']])
    await mounted.act(async () => {
      setValue.call(input, '')
      input.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.port.writes.slice(-1), [['unset', 'model', 'dsh']])
  } finally {
    await mounted.unmount()
  }
})

test('MachineModelText guards IME Enter and prevents duplicate Enter+blur writes', { skip: bundleSkip }, async () => {
  const mounted = await mountSettingsSection({
    source: fakeSource(),
    port: fakeGlobalConfigPort(modelReading({ value: 'zai/glm-4', layer: 'global', ...wide }, [])),
  })
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['general'])
    const core = moduleByName(mounted.holder, t('settings.core.name'))
    await mounted.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()
    const input = core.querySelector('.superworker-settings-model-input')
    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
    const before = mounted.port.writes.length
    await mounted.act(async () => {
      setValue.call(input, 'google/gemini-3-pro')
      input.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }))
    })
    await mounted.settle()
    assert.equal(mounted.port.writes.length, before, 'IME composition Enter must not commit')
    await mounted.act(async () => {
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      input.dispatchEvent(new mounted.window.FocusEvent('blur', { bubbles: false }))
    })
    await mounted.settle()
    assert.equal(mounted.port.writes.length, before + 1, 'same-tick Enter + blur writes exactly once')
    assert.deepEqual(mounted.port.writes.slice(-1), [['set', 'model', '{"dsh":"google/gemini-3-pro"}']])
  } finally {
    await mounted.unmount()
  }
})
