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

test('mode bar reads the landed standing as custom and guards preset switching with inline confirmation', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const pill = mounted.holder.querySelector('.superworker-settings-mode-pill')
    assert.equal(pill?.textContent, t('settings.preset.custom'), 'the landed null answer reads as the custom pill')

    const switchBtn = [...mounted.holder.querySelectorAll('button')]
      .find((btn) => btn.textContent.includes(t('settings.preset.switch')))
    assert.notEqual(switchBtn, undefined)
    await mounted.act(async () => { switchBtn.click() })
    await mounted.settle()

    const options = [...mounted.holder.querySelectorAll('.superworker-settings-preset-opt-title')]
      .map((el) => el.textContent)
    assert.deepEqual(options, [t('common.preset.code'), t('common.preset.general')], 'menu offers only the two presets, never custom')

    await mounted.act(async () => {
      mounted.holder.querySelectorAll('.superworker-settings-preset-opt')[0].click()
    })
    await mounted.settle()
    assert.equal(mounted.writes.length, 0, 'selecting a preset opens confirmation instead of writing immediately')

    const confirmBtn = mounted.holder.querySelector('.superworker-settings-btn-primary')
    assert.notEqual(confirmBtn, null)
    await mounted.act(async () => { confirmBtn.click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes, [['applyPreset', 'code']])
  } finally {
    await mounted.unmount()
  }
})

test('the preset pill waits for the landed read: the first frame draws no control, the landed answer draws it', { skip: bundleSkip }, async () => {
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
    /* The read is still out (`load` is null, the failed shape's sibling): no pill and no switch —
     * nothing draws a preset the record has not named yet, so no factory word flashes first. */
    assert.equal(holder.querySelector('.superworker-settings-mode-pill'), null, 'no pill before the read lands')
    assert.equal(
      [...holder.querySelectorAll('button')].some((btn) => btn.textContent.includes(t('settings.preset.switch'))),
      false,
      'no preset switch before the read lands',
    )

    await act(async () => { release(landed) })
    for (let round = 0; round < 3; round += 1) {
      await act(async () => { await Promise.resolve() })
    }

    const pill = holder.querySelector('.superworker-settings-mode-pill')
    assert.notEqual(pill, null, 'the landed read draws the pill')
    assert.equal(pill.classList.contains('is-custom'), false, 'the engine named a preset, so the pill is not the custom one')
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})

test('core module expands by whole-row click, validates node_review_rounds, and unsets worktree_mode on auto', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const core = moduleByName(mounted.holder, t('settings.core.name'))
    assert.notEqual(core, undefined)
    await mounted.act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()

    const box = core.querySelector('.superworker-settings-numin')
    assert.notEqual(box, null)
    assert.equal(box.getAttribute('placeholder'), t('config.unlimited'))

    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(box, '3')
      box.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      box.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.writes[0], ['set', 'node_review_rounds', '3'])

    await mounted.act(async () => {
      setValue.call(box, '1.5')
      box.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      box.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(mounted.writes.length, 1, 'fraction never writes')

    const worktreeSelect = core.querySelector(`select[aria-label="${t('config.row.worktree_mode.name')}"]`)
    assert.notEqual(worktreeSelect, null)
    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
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

test('settings page renders Core group header, hides internal ids, and expands instruction/spark capability strips', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const groups = [...mounted.holder.querySelectorAll('.superworker-settings-adv-group')].map((el) => el.textContent)
    assert.equal(groups.includes(t('settings.advanced.group.core')), true)
    assert.equal(mounted.holder.querySelectorAll('.superworker-settings-plugin-id').length, 0)
    assert.equal(mounted.holder.querySelectorAll('.superworker-settings-plugin-scope').length, 0)

    const inst = moduleOf(mounted.holder, 'instruction')
    await mounted.act(async () => { inst.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()
    assert.equal(inst.querySelector('.superworker-settings-cap-tab')?.textContent, t('view.notes'))
    assert.deepEqual(
      [...inst.querySelectorAll('.superworker-settings-cap-skill')].map((el) => el.textContent),
      ['/sw-instruct'],
    )

    const spark = moduleOf(mounted.holder, 'spark')
    await mounted.act(async () => { spark.querySelector('.superworker-settings-mod-head').click() })
    await mounted.settle()
    assert.equal(spark.querySelector('.superworker-settings-cap-tab')?.textContent, t('view.spark'))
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
