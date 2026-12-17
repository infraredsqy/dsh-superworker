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
import { createLocalePort } from '../src/client/seams/locale.ts'

const t = createLocalePort().getSnapshot().t

/* One cold boot for the whole file: the page's globals, the loaded spec and the factory go up once
 * here, and every case below mounts its own holder on this same page — a case brings only its own
 * port and reading, and unmounts before it judges. Nothing a case touches outlives its unmount. */
const page = bundleSkip === false ? await loadSpecOnly() : null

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
      guideVersions: { core: 2 },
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

async function openSection({ over = {} } = {}) {
  const { client, window } = page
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

  const source = fakeSource()
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source, port }))
  })
  for (let round = 0; round < 3; round += 1) {
    await act(async () => { await Promise.resolve() })
  }

  return {
    window,
    act,
    holder,
    source,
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

test('mode bar renders 3 preset cards, highlights custom, and guards switching with inline confirmation', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const customCard = mounted.holder.querySelector('.superworker-settings-preset-card[data-preset="custom"]')
    assert.equal(customCard?.classList.contains('is-picked'), true, 'the landed null answer highlights custom')
    assert.equal(customCard?.getAttribute('aria-checked'), 'true')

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
  await mounted.unmount()

  const { client, window } = page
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
  const { client, window } = page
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

  const source = fakeSource()
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source, port }))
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
  const { client, window } = page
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

test('estimateTokenFootprint projects 5 levels and respects code kit gating', { skip: bundleSkip }, async () => {
  const { client } = page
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
  const { client, window } = page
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
