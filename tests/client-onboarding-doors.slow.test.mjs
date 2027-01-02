/* Invariant tests for the V15 Quick Start tour, host-specific notices, keyboard/focus return,
 * unreadable/failed preset handling, and UpdateDoor dismissal/focus behavior.
 *
 * Whole-file slow: mounts the built DSH client bundle (`lib/client.js`) and standalone UI bundle
 * (`lib/standalone-ui/superworker-ui.js`) inside jsdom. Run under `SW_SLOW=1`.
 *
 *   SW_SLOW=1 node --test tests/client-onboarding-doors.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { JSDOM } from 'jsdom'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'
import { until } from './helpers/wait.mjs'
import { DEFAULT_PREFS } from '../src/client/seams/prefs.ts'
import { zh } from '../src/client/locales/zh.ts'

const word = (key) => zh[key]

const STANDALONE_JS = resolve('lib/standalone-ui/superworker-ui.js')
const standaloneSkip = existsSync(STANDALONE_JS) ? false : 'lib/standalone-ui/superworker-ui.js not built'

const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'task one', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
    },
  }),
  '.superworker/state.json': json({ cycles: [] }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/sparks.json': json({ version: 1, sparks: {} }),
})

const globalOk = (presetMode = 'general') => ({
  workspaceRoot: '',
  ok: true,
  text: '',
  refusal: null,
  presetMode,
  entries: {
    code: { value: presetMode === 'code' ? 'on' : 'off', layer: 'default' },
    node_review_rounds: { value: presetMode === 'code' ? 'unlimited' : '0', layer: 'default' },
    worktree_mode: { value: 'off', layer: 'default' },
    starter_preset: { value: presetMode ?? 'general', layer: 'default' },
  },
})

const globalCost = () => ({
  workspaceRoot: '',
  ok: true,
  text: '',
  refusal: null,
  presetMode: null,
  entries: {
    code: { value: 'on', layer: 'global' },
    node_review_rounds: { value: '2', layer: 'global' },
    worktree_mode: { value: 'off', layer: 'default' },
    starter_preset: { value: 'general', layer: 'default' },
  },
})

test('tour screens 5-7 draw the V15 two-row shell without retired 3rd row or corner + launcher', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record(), guideSeen: false })
  try {
    const { container } = mounted
    const tour = container.querySelector('.superworker-tour')
    assert.notEqual(tour, null)
    const dots = [...tour.querySelectorAll('.superworker-tour-dot')]

    // Step 5 (index 4): launch drawer, no corner + FAB, no /sw-conduct pill
    await press(mounted, dots[4])
    const s2 = tour.querySelector('.superworker-tour-s2')
    assert.equal(s2.classList.contains('is-on'), true)
    assert.equal(s2.querySelector('.superworker-tour-s2-fab'), null, 'retired corner + FAB must not appear')
    assert.equal(s2.querySelector('.superworker-tour-s2-door.is-conduct'), null, 'retired /sw-conduct door must not appear')
    assert.notEqual(s2.querySelector('.superworker-tour-s2-drawer'), null, 'right-edge launch drawer is drawn')
    assert.ok(s2.querySelector('.superworker-tour-s2-route')?.textContent?.includes('/sw-route'))
    assert.notEqual(s2.querySelector('.superworker-tour-mini-top'), null, 'two-row mini header top row')
    assert.notEqual(s2.querySelector('.superworker-tour-mini-nav'), null, 'two-row mini header nav row')

    // Step 6 (index 5): Now screen uses two-row shell
    await press(mounted, dots[5])
    const s3 = tour.querySelector('.superworker-tour-s3')
    assert.equal(s3.classList.contains('is-on'), true)
    assert.notEqual(s3.querySelector('.superworker-tour-mini-top'), null)
    assert.notEqual(s3.querySelector('.superworker-tour-mini-nav'), null)

    // Step 7 (index 6): Pipeline screen uses two-row shell with 2-way switch, no 3rd row band
    await press(mounted, dots[6])
    const s4 = tour.querySelector('.superworker-tour-s4')
    assert.equal(s4.classList.contains('is-on'), true)
    assert.equal(s4.querySelector('.superworker-tour-s4-band'), null, 'retired 3rd row band must not appear')
    assert.notEqual(s4.querySelector('.superworker-tour-mini-pipe'), null, 'pipeline picker pill stands in row 1')
    const segItems = s4.querySelectorAll('.superworker-tour-mini-tools .superworker-tour-seg span')
    assert.equal(segItems.length, 2, 'Pipeline switch has 2 segments (Map / List), not 3')
    assert.equal(segItems[0].textContent, word('board.mode.map'))
    assert.equal(segItems[1].textContent, word('board.mode.detail'))

    assert.equal(tour.querySelector('.superworker-tour-s4-list')?.parentElement?.classList.contains('superworker-tour-s4'), true)
    assert.ok(tour.querySelector('.superworker-tour-words.is-on h2')?.textContent?.includes(word('view.nodes')))

    // Inactive notice stage carries aria-hidden while on another step; active step 3 does not
    assert.equal(tour.querySelector('.superworker-notice-stage')?.parentElement?.getAttribute('aria-hidden'), 'true')
    await press(mounted, dots[2])
    assert.equal(tour.querySelector('.superworker-notice-stage')?.parentElement?.getAttribute('aria-hidden'), null)
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('unreadable global config shows inline alert + retry; write refusal shows inline error inside tour', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record(), guideSeen: false })
  try {
    let calls = 0
    mounted.port.readGlobalConfig = async () => {
      calls += 1
      if (calls === 1) return { workspaceRoot: '', ok: false, text: 'bad', refusal: null, entries: {} }
      return globalOk('general')
    }
    mounted.port.applyGlobalPreset = async () => ({ ok: false, code: 'dispatch-refused', detail: 'disk read-only' })

    // Reopen tour so readGlobalConfig uses the stubbed reader
    const skipBtn = mounted.container.querySelector('.superworker-tour-skip')
    await press(mounted, skipBtn)
    await mounted.settle()
    const door = mounted.container.querySelector('#superworker-guide-door')
    await press(mounted, door)
    await mounted.settle()

    const alert = mounted.container.querySelector('.superworker-tour-preset-alert')
    assert.notEqual(alert, null, 'unreadable global defaults surfaces inline alert')
    assert.ok(alert.textContent.includes(word('tour.preset.unreadable')))
    const retryBtn = alert.querySelector('.superworker-tour-preset-retry')
    assert.notEqual(retryBtn, null, 'retry action is offered on load failure')

    const codeCard = mounted.container.querySelector('.superworker-tour-sp-track[data-preset="code"]')
    assert.equal(codeCard.disabled, true, 'cards stay disabled while defaults are unreadable')

    await press(mounted, retryBtn)
    await mounted.settle()
    assert.equal(mounted.container.querySelector('.superworker-tour-preset-alert'), null, 'alert clears once retry succeeds')
    assert.equal(codeCard.disabled, false, 'cards unlock after retry succeeds')

    // Trigger a refused write inside the tour card
    await press(mounted, codeCard)
    await mounted.settle()
    const writeAlert = mounted.container.querySelector('.superworker-tour-preset-alert')
    assert.notEqual(writeAlert, null, 'preset write failure surfaces inline inside the tour')
    assert.ok(writeAlert.textContent.includes(word('settings.preset.error')))
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('Escape cancels overwrite confirmation before closing tour, and closing restores focus to door', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: fakeSettingsForm({ guideSeen: true, guideVersions: { core: 3 } }) })
  try {
    const { window, act, container } = mounted
    mounted.port.readGlobalConfig = async () => globalCost()

    const guideDoor = container.querySelector('#superworker-guide-door')
    guideDoor.focus()
    await press(mounted, guideDoor)
    await mounted.settle()

    const tour = container.querySelector('.superworker-tour')
    assert.notEqual(tour, null)
    const codeCard = tour.querySelector('.superworker-tour-sp-track[data-preset="code"]')
    await press(mounted, codeCard)
    assert.notEqual(tour.querySelector('.superworker-tour-sp-confirm'), null, 'confirmation bar opened')

    // First Escape cancels confirmation only
    await act(async () => {
      window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.equal(tour.querySelector('.superworker-tour-sp-confirm'), null, 'first Escape cancels confirm bar')
    assert.notEqual(container.querySelector('.superworker-tour'), null, 'tour remains open')

    // Second Escape closes tour and returns focus to #superworker-guide-door
    await act(async () => {
      window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.equal(container.querySelector('.superworker-tour'), null, 'second Escape closes tour')
    assert.equal(window.document.activeElement, guideDoor, 'focus returns to guide door')

    // Notice door opens dialog and Escape returns focus to #superworker-notice-door
    const noticeDoor = container.querySelector('#superworker-notice-door')
    noticeDoor.focus()
    await press(mounted, noticeDoor)
    assert.notEqual(container.querySelector('.superworker-tour.is-notice'), null)
    await act(async () => {
      window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    assert.equal(container.querySelector('.superworker-tour.is-notice'), null)
    assert.equal(window.document.activeElement, noticeDoor, 'focus returns to notice door')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('keyboard arrows walk tour, move focus off disabled Next on final screen, and unpicked workspace shows hint', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: fakeSettingsForm({ guideSeen: true, guideVersions: { core: 3 } }) })
  try {
    const { window, act, container } = mounted
    const guideDoor = container.querySelector('#superworker-guide-door')
    guideDoor.focus()
    await press(mounted, guideDoor)
    await mounted.settle()

    // Composing IME ArrowRight is ignored
    await act(async () => {
      window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', isComposing: true, bubbles: true }))
    })
    assert.equal(container.querySelector('.superworker-tour-words.is-on h2')?.id, 'superworker-tour-title-0')

    // Step through all 8 screens with ArrowRight
    for (let i = 0; i < 7; i += 1) {
      await act(async () => {
        window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      })
    }
    const lastWords = container.querySelector('.superworker-tour-words.is-on')
    assert.equal(lastWords?.querySelector('h2')?.id, 'superworker-tour-title-7')
    assert.notEqual(window.document.activeElement, container.querySelector('.superworker-tour-arrow--next'),
      'focus moved off the disabled Next button on the last screen')
    assert.equal(lastWords?.querySelector('.superworker-tour-btn.is-primary')?.disabled, true)
    assert.ok(lastWords?.querySelector('.superworker-tour-start-hint')?.textContent?.includes(word('tour.start.need-workspace')))

    await press(mounted, container.querySelector('.superworker-tour-skip'))
    assert.equal(window.document.activeElement, guideDoor, 'Skip returns focus to guide door')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('UpdateDoor opens popover, restores focus on Escape and Dismiss, and stays hidden without a candidate', { skip: standaloneSkip }, async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only' })
  const { window } = dom
  window.eval(readFileSync(STANDALONE_JS, 'utf8'))
  const container = window.document.getElementById('root')
  let dismissed = null
  const listeners = new Set()
  let prefsSnap = Object.freeze({
    prefs: Object.freeze({ ...DEFAULT_PREFS, guideVersions: { core: 3 }, checkUpdates: true, updateDismissedVersion: dismissed }),
    status: 'ready',
    settled: true,
    revision: 1,
    writable: true,
    refused: false,
  })
  const prefs = {
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    getSnapshot: () => prefsSnap,
    write: async (field, value) => {
      if (field === 'updateDismissedVersion') {
        dismissed = value
        prefsSnap = Object.freeze({ ...prefsSnap, prefs: Object.freeze({ ...prefsSnap.prefs, updateDismissedVersion: value }) })
        for (const fn of listeners) fn()
      }
      return true
    },
  }
  const updateSnapshot = {
    installed: '0.2.0',
    versions: [{ version: '0.2.1', prerelease: false, bundle: true }],
  }
  const pluginUpdate = {
    getSnapshot: () => updateSnapshot,
    subscribe: () => () => undefined,
    ensureChecked: () => undefined,
    openPlugins: () => undefined,
  }
  let sink = null
  const port = {
    source: 'push',
    push(frame) { sink?.(frame) },
    watch(_s, _r, onFrame) { sink = onFrame; return () => { sink = null } },
    read: async () => { throw new Error('unused') },
    readSessions: async () => [],
    readConfig: async () => ({ workspaceRoot: '', ok: true, text: '', refusal: null, entries: {} }),
    readLineConfig: async () => ({ workspaceRoot: '', ok: true, text: '', refusal: null, entries: {} }),
    readGlobalConfig: async () => globalOk('general'),
    readPluginEvents: async () => [],
  }
  const makeLocale = (lang) => {
    const table = window.SuperworkerUI.WORD_TABLES[lang]
    const snap = {
      locale: lang,
      t: (key, params) => String(table[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(params?.[k] ?? `{${k}}`)),
    }
    return { getSnapshot: () => snap, subscribe: () => () => undefined }
  }
  const handle = window.SuperworkerUI.mountSuperworkerPanel({
    container,
    port,
    prefs,
    sessionId: 's1',
    locale: makeLocale('zh'),
    host: 'dsh',
    pluginUpdate,
  })
  try {
    await until(() => container.querySelector('#superworker-update-door') !== null, 'update pill did not mount')
    const pill = container.querySelector('#superworker-update-door')
    pill.click()
    await until(() => container.querySelector('.superworker-update-popover') !== null, 'update popover did not open')
    assert.equal(pill.getAttribute('aria-expanded'), 'true')

    const dismissBtn = container.querySelector('.superworker-update-popover .superworker-update-btn')
    dismissBtn.focus()
    dismissBtn.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await until(() => container.querySelector('.superworker-update-popover') === null, 'Escape did not close popover')
    assert.equal(window.document.activeElement === pill, true, 'Escape returns focus to update pill')

    pill.click()
    await until(() => container.querySelector('.superworker-update-popover') !== null, 'popover did not reopen')
    container.querySelector('.superworker-update-popover .superworker-update-btn').click()
    await until(() => container.querySelector('.superworker-update-popover') === null, 'Dismiss did not close popover')
    assert.equal(dismissed, '0.2.1', 'Dismiss persists target version')
    await until(() => container.querySelector('#superworker-update-door') === null, 'dismissed update hides the pill')
  } finally {
    handle.unmount()
  }
})

test('standalone tour displays host-matching label on screen 8 (Antigravity / Codex) and supports en locale', { skip: standaloneSkip }, async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { runScripts: 'outside-only' })
  const { window } = dom
  window.eval(readFileSync(STANDALONE_JS, 'utf8'))
  const container = window.document.getElementById('root')
  const staticSnap = Object.freeze({
    prefs: Object.freeze({ ...DEFAULT_PREFS, guideVersions: { core: 3 } }),
    status: 'ready',
    settled: true,
    revision: 1,
    writable: true,
    refused: false,
  })
  const staticPrefs = {
    subscribe: () => () => undefined,
    getSnapshot: () => staticSnap,
    write: async () => true,
  }
  let sink = null
  const port = {
    source: 'push',
    push(frame) { sink?.(frame) },
    watch(_s, _r, onFrame) { sink = onFrame; return () => { sink = null } },
    read: async () => { throw new Error('unused') },
    readSessions: async () => [],
    readConfig: async () => ({ workspaceRoot: '', ok: true, text: '', refusal: null, entries: {} }),
    readLineConfig: async () => ({ workspaceRoot: '', ok: true, text: '', refusal: null, entries: {} }),
    readGlobalConfig: async () => globalOk('general'),
    readPluginEvents: async () => [],
  }

  for (const [host, locale, expected, expectedTitle] of [
    ['antigravity', 'zh', 'Antigravity', '开始第一条规划'],
    ['codex', 'en', 'Codex', 'Start your first plan'],
  ]) {
    const table = window.SuperworkerUI.WORD_TABLES[locale]
    const snap = {
      locale,
      t: (key, params) => String(table[key] ?? key).replace(/\{(\w+)\}/g, (_m, k) => String(params?.[k] ?? `{${k}}`)),
    }
    const localeSource = { getSnapshot: () => snap, subscribe: () => () => undefined }
    const handle = window.SuperworkerUI.mountSuperworkerPanel({
      container,
      port,
      prefs: staticPrefs,
      sessionId: 's1',
      locale: localeSource,
      host,
    })
    try {
      await until(() => container.querySelector('#superworker-guide-door') !== null, 'guide door did not mount')
      container.querySelector('#superworker-guide-door').dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      await until(() => container.querySelector('.superworker-tour') !== null, 'tour did not open')
      const dots = [...container.querySelectorAll('.superworker-tour-dot')]
      dots[7].dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      await until(() => container.querySelector('.superworker-tour-s5.is-on') !== null, 'screen 8 did not activate')
      const hostLabel = container.querySelector('.superworker-tour-s5-brand')?.textContent
      assert.equal(hostLabel, expected, `screen 8 should show ${expected}, not hardcoded DSH`)
      assert.equal(container.querySelector('#superworker-tour-title-7')?.textContent, expectedTitle)
    } finally {
      handle.unmount()
    }
  }
})
