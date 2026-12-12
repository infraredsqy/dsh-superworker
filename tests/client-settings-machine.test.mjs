/* The settings page's machine layer: the guarded mode bar, unified collapsible modules,
 * dependency gating when code = off, and guarded factory reset.
 *
 * Needs `lib/client.js`; run `npm run bundle:client` first, or this file skips itself.
 *
 *   node --test tests/client-settings-machine.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, loadSpecOnly } from './helpers/client-shell.mjs'
import { createLocalePort } from '../src/client/locale.ts'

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
  const snapshot = {
    prefs: {
      tab: 'overview',
      pinned: ['overview', 'nodes', 'issue'],
      nodeMode: 'map',
      mapLens: 'recent',
      overviewMode: 'full',
      archived: false,
      otherStates: false,
      closedSparks: false,
      injectInstructions: true,
      disabledPlugins: ['review', 'file-split', 'test-audit'],
      guideSeen: true,
      guideVersions: { core: 2 },
      configWidth: 920,
    },
    status: 'ready',
    settled: true,
    revision: 1,
    writable: true,
    refused: false,
  }
  return { subscribe: () => () => {}, getSnapshot: () => snapshot, write: async () => true }
}

async function openSection({ over = {} } = {}) {
  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  const reading = machineReading(over)
  const writes = []
  let reads = 0
  const port = {
    source: 'remote',
    async readGlobalConfig() {
      reads += 1
      return reading
    },
    async setGlobalConfig(_session, _root, key, value) {
      writes.push(['set', key, value])
      if (reading.entries[key] !== undefined) reading.entries[key] = { ...reading.entries[key], value, layer: 'global' }
      return { ok: true, text: '' }
    },
    async unsetGlobalConfig(_session, _root, key) {
      writes.push(['unset', key])
      if (reading.entries[key] !== undefined) reading.entries[key] = { ...reading.entries[key], value: 'off', layer: 'default' }
      return { ok: true, text: '' }
    },
    async applyGlobalPreset(_session, _root, preset) {
      writes.push(['applyPreset', preset])
      return { ok: true, text: '' }
    },
    async resetGlobalConfig() {
      writes.push(['resetAll'])
      return { ok: true, text: '' }
    },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source: fakeSource(), port }))
  })
  for (let round = 0; round < 3; round += 1) {
    await act(async () => { await Promise.resolve() })
  }

  return {
    window,
    act,
    holder,
    writes,
    reads: () => reads,
    consoleErrors: [],
    settle: async () => {
      for (let round = 0; round < 3; round += 1) {
        await act(async () => { await Promise.resolve() })
      }
    },
    unmount: async () => {
      await act(async () => { root.unmount() })
      holder.remove()
    },
  }
}

const moduleOf = (holder, id) => holder.querySelector(`.superworker-settings-mod[data-module="${id}"]`)

const moduleByName = (holder, name) => [...holder.querySelectorAll('.superworker-settings-mod')]
  .find((mod) => mod.querySelector('.superworker-settings-label')?.textContent === name)

test('no injectInstructions toggle is rendered on the global settings page', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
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

test('mode bar renders 3 preset cards, highlights custom, and guards switching with inline confirmation', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const cards = [...mounted.holder.querySelectorAll('.superworker-settings-preset-card[data-preset]')]
    assert.deepEqual(cards.map((el) => el.dataset.preset), ['general', 'code', 'custom'])
    const customCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="custom"]')
    assert.equal(customCard?.classList.contains('is-picked'), true, 'the landed null answer highlights custom')
    assert.equal(customCard?.getAttribute('aria-checked'), 'true')

    /* Clicking custom never writes anything. */
    await mounted.act(async () => { customCard.click() })
    await mounted.settle()
    assert.equal(mounted.writes.length, 0)

    const codeCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await mounted.act(async () => { codeCard.click() })
    await mounted.settle()
    assert.equal(mounted.writes.length, 0, 'selecting a preset when hasCost=true opens confirmation instead of writing immediately')

    const confirmBtn = mounted.holder.querySelector('.superworker-settings-btn-primary')
    assert.notEqual(confirmBtn, null)
    await mounted.act(async () => { confirmBtn.click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes, [['applyPreset', 'code']])
  } finally {
    await mounted.unmount()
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
  })
  /* Wait — machineReading defaults presetMode to null; let's verify that fresh machine with presetMode: 'general'
   * and all preset entries at layer: 'default' switches directly without confirmation. */
  await mounted.unmount()

  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  const reading = machineReading({
    answer: { value: 'plain', layer: 'default', options: ['technical', 'plain'], ...wide },
    code: { value: 'off', layer: 'default', ...chain },
    node_review_rounds: { value: '0', layer: 'default', ...chain },
    review_auto: { value: 'off', layer: 'default', ...chain },
    worktree_mode: { value: 'off', layer: 'default', options: ['off', 'fork', 'reuse'], ...wide },
    starter_preset: { value: 'general', layer: 'default', ...wide },
  }, 'general')
  const writes = []
  const port = {
    source: 'remote',
    async readGlobalConfig() { return reading },
    async setGlobalConfig() { return { ok: true, text: '' } },
    async unsetGlobalConfig() { return { ok: true, text: '' } },
    async applyGlobalPreset(_session, _root, preset) { writes.push(['applyPreset', preset]); return { ok: true, text: '' } },
    async resetGlobalConfig() { return { ok: true, text: '' } },
  }
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => { root.render(React.createElement(client.SettingsSection, { source: fakeSource(), port })) })
  for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
  try {
    const cards = [...holder.querySelectorAll('.superworker-settings-preset-card[data-preset]')]
    assert.deepEqual(cards.map((el) => el.dataset.preset), ['general', 'code'])
    assert.equal(holder.querySelector('.superworker-settings-preset-card[data-preset="custom"]'), null)
    const codeCard = holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await act(async () => { codeCard.click() })
    for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
    assert.equal(holder.querySelector('.superworker-settings-confirm-bar'), null)
    assert.deepEqual(writes, [['applyPreset', 'code']])
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})

test('the preset cards wait for the landed read: the first frame draws no card, the landed answer draws them', { skip: bundleSkip }, async () => {
  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  let release
  const landed = machineReading({}, 'code')
  const port = {
    source: 'remote',
    readGlobalConfig: () => new Promise((resolve) => { release = resolve }),
    async setGlobalConfig() { return { ok: true, text: '' } },
    async unsetGlobalConfig() { return { ok: true, text: '' } },
    async applyGlobalPreset() { return { ok: true, text: '' } },
    async resetGlobalConfig() { return { ok: true, text: '' } },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source: fakeSource(), port }))
  })
  try {
    /* The read is still out (`load` is null): no preset cards yet so no factory word flashes first. */
    assert.equal(holder.querySelector('.superworker-settings-preset-cards'), null, 'no preset cards before the read lands')

    await act(async () => { release(landed) })
    for (let round = 0; round < 3; round += 1) {
      await act(async () => { await Promise.resolve() })
    }

    const cards = holder.querySelector('.superworker-settings-preset-cards')
    assert.notEqual(cards, null, 'the landed read draws the preset cards')
    assert.equal(holder.querySelector('.superworker-settings-preset-card[data-preset="code"]').classList.contains('is-picked'), true)
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})

test('core module expands by whole-row click, states node_review_rounds by pick, and unsets worktree_mode on auto', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const core = moduleByName(mounted.holder, t('settings.core.name'))
    assert.notEqual(core, undefined)
    await mounted.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()

    /* The unlimited reading is the pick's own choice now: the select states it, and the count box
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

test('settings page hides the internal plugin ids and scopes', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    assert.equal(mounted.holder.querySelectorAll('.superworker-settings-plugin-id').length, 0)
    assert.equal(mounted.holder.querySelectorAll('.superworker-settings-plugin-scope').length, 0)
  } finally {
    await mounted.unmount()
  }
})

test('toggling an install switch refreshes the machine layer, and factory reset confirms before resetting', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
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
  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  const wide = { layers: ['project', 'global'] }
  const chain = { layers: ['line', 'project', 'global'] }
  const reading = machineReading({
    answer: { value: 'technical', layer: 'global', options: ['technical', 'plain'], ...wide },
    code: { value: 'off', layer: 'default', ...chain },
    node_review_rounds: { value: '0', layer: 'default', ...chain },
    review_auto: { value: 'on', layer: 'global', ...chain },
    worktree_mode: { value: 'off', layer: 'default', options: ['off', 'fork', 'reuse'], ...wide },
    starter_preset: { value: 'general', layer: 'default', ...wide },
  }, 'general')
  const writes = []
  const port = {
    source: 'remote',
    async readGlobalConfig() { return reading },
    async setGlobalConfig() { return { ok: true, text: '' } },
    async unsetGlobalConfig() { return { ok: true, text: '' } },
    async applyGlobalPreset(_session, _root, preset) { writes.push(['applyPreset', preset]); return { ok: true, text: '' } },
    async resetGlobalConfig() { return { ok: true, text: '' } },
  }
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => { root.render(React.createElement(client.SettingsSection, { source: fakeSource(), port })) })
  for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
  try {
    const codeCard = holder.querySelector('.superworker-settings-preset-card[data-preset="code"]')
    await act(async () => { codeCard.click() })
    for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
    assert.equal(holder.querySelector('.superworker-settings-confirm-bar'), null)
    assert.deepEqual(writes, [['applyPreset', 'code']])
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})

test('settings modules are grouped into General and Code engineering', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const groups = [...mounted.holder.querySelectorAll('.superworker-settings-adv-group')]
    assert.deepEqual(groups.map((el) => el.textContent), [
      t('settings.advanced.group.general'),
      t('settings.advanced.group.code'),
    ])
    const modules = [...mounted.holder.querySelectorAll('.superworker-settings-mod[data-module]')]
    assert.deepEqual(modules.map((el) => el.dataset.module), [
      'core',
      'instruction',
      'spark',
      'review',
      'code',
      'issue',
      'test-audit',
      'file-split',
    ])
  } finally {
    await mounted.unmount()
  }
})

test('estimateTokenFootprint projects 5 levels and respects code kit gating', { skip: bundleSkip }, async () => {
  const { client } = await loadSpecOnly()
  const entry = (value) => ({ value, layer: 'global' })
  const allOff = ['instruction', 'spark', 'review', 'issue', 'file-split', 'test-audit']

  // Level 1: general preset / everything off
  assert.equal(client.estimateTokenFootprint(allOff, { code: entry('off'), node_review_rounds: entry('0') }).level, 1)

  // Level 2: general + node_review_rounds=2
  assert.equal(client.estimateTokenFootprint(allOff, { code: entry('off'), node_review_rounds: entry('2') }).level, 2)

  // Level 3: code preset default (code=on, doc_sync=on, node_review_rounds=2, instruction+issue on)
  const codeDefaultEntries = {
    code: entry('on'),
    node_review_rounds: entry('2'),
    doc_sync: entry('on'),
    test_tier: entry('fast'),
    issue_pool: entry('on'),
  }
  assert.equal(client.estimateTokenFootprint(['review', 'file-split', 'test-audit'], codeDefaultEntries).level, 3)

  // Level 4: code preset + test-audit auto on
  assert.equal(
    client.estimateTokenFootprint(['review', 'file-split'], { ...codeDefaultEntries, test_audit: entry('on') }).level,
    4,
  )

  // Level 5: code preset + test-audit + review auto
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

    const tagOf = (id) => mounted.holder.querySelector(`.superworker-settings-mod[data-module="${id}"] .superworker-settings-plugin-tag`)
    assert.equal(tagOf('review')?.textContent, t('settings.plugin.experimental'))
    assert.equal(tagOf('review')?.classList.contains('is-updated'), false)
    assert.equal(tagOf('file-split')?.textContent, t('settings.plugin.experimental'))
    assert.equal(tagOf('test-audit')?.textContent, t('settings.plugin.updated'))
    assert.equal(tagOf('test-audit')?.classList.contains('is-updated'), true)
    assert.equal(tagOf('issue'), null)
  } finally {
    await mounted.unmount()
  }

  // Disconnected: token bar is omitted
  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await React.act(async () => { root.render(React.createElement(client.SettingsSection, { source: fakeSource() })) })
  try {
    assert.equal(holder.querySelector('.superworker-settings-token-bar'), null)
  } finally {
    await React.act(async () => { root.unmount() })
    holder.remove()
  }
})
