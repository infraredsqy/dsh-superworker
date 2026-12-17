/* The settings page's write locks: a write marks its field synchronously, ignores a second press,
 * keeps focus, releases only on the authoritative reading, and times out through the existing
 * failure line without cancelling the underlying write.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 */
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, loadSpecOnly } from './helpers/client-shell.mjs'
import { createLocalePort } from '../src/client/seams/locale.ts'

const page = bundleSkip === false ? await loadSpecOnly() : null
const t = createLocalePort().getSnapshot().t
const READY_PREFS = {
  pinned: ['overview', 'nodes', 'issue'],
  injectInstructions: true,
  disabledPlugins: ['review', 'file-split', 'test-audit'],
  guideSeen: true,
  guideVersions: { core: 2 },
  inboundDoor: true,
  requireExplicitModel: true,
}

function deferredSource() {
  let prefs = { ...READY_PREFS, disabledPlugins: [...READY_PREFS.disabledPlugins] }
  let snapshot = { prefs, status: 'ready', settled: true, revision: 1, writable: true, refused: false }
  const listeners = new Set()
  const writes = []
  const source = {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => snapshot,
    write(field, value) {
      return new Promise((resolve) => { writes.push({ field, value, resolve }) })
    },
  }
  return {
    source,
    writes,
    setPrefs(partial) {
      prefs = { ...prefs, ...partial }
      snapshot = { ...snapshot, prefs, revision: snapshot.revision + 1 }
      for (const listener of [...listeners]) listener()
    },
  }
}

async function mountSettings({ source, port }) {
  const { client, window } = page
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source, port }))
  })
  const settle = async () => {
    for (let round = 0; round < 5; round += 1) {
      await act(async () => { await Promise.resolve() })
    }
  }
  await settle()
  return {
    holder,
    window,
    act,
    settle,
    async unmount() {
      await act(async () => { root.unmount() })
      holder.remove()
    },
  }
}

const moduleOf = (holder, id) => holder.querySelector(`.superworker-settings-mod[data-module="${id}"]`)
const switchOf = (holder, id) => moduleOf(holder, id)?.querySelector('.superworker-settings-switch')
const pluginIds = ['instruction', 'spark', 'review', 'issue', 'test-audit', 'file-split']

async function expandGroups(holder, act, settle, ids = ['interop', 'general', 'code']) {
  for (const id of ids) {
    const btn = holder.querySelector(`.superworker-settings-group[data-group="${id}"] .superworker-settings-adv-group`)
    if (btn && btn.getAttribute('aria-expanded') !== 'true') {
      await act(async () => { btn.click() })
    }
  }
  await settle()
}

test('a list-valued field locks its whole tree, another field stays independent, and focus stays put', { skip: bundleSkip }, async () => {
  const deferred = deferredSource()
  const mounted = await mountSettings({ source: deferred.source })
  try {
    const { holder, act, window } = mounted
    await expandGroups(holder, act, mounted.settle)
    const instruction = switchOf(holder, 'instruction')
    const inbound = switchOf(holder, 'interop')
    assert.notEqual(instruction, null)
    assert.notEqual(inbound, null)

    instruction.focus()
    await act(async () => {
      instruction.click()
      instruction.click()
    })
    await mounted.settle()

    assert.equal(deferred.writes.length, 1, 'two presses in one frame issue one write')
    assert.equal(deferred.writes[0].field, 'disabledPlugins')
    assert.equal(instruction.disabled, false, 'pending does not use native disabled, so focus can stay')
    assert.equal(window.document.activeElement, instruction, 'the pressed switch keeps keyboard focus')
    assert.equal(instruction.getAttribute('aria-disabled'), 'true')
    assert.equal(instruction.getAttribute('aria-busy'), 'true')

    for (const id of pluginIds) {
      const sw = switchOf(holder, id)
      assert.equal(sw.getAttribute('aria-disabled'), 'true', `${id} belongs to the whole pending list field`)
      assert.equal(sw.disabled, false, `${id} is not natively disabled by the pending list`)
    }
    assert.equal(inbound.getAttribute('aria-disabled'), null, 'the independent inbound-door field is not locked')
    assert.equal(inbound.getAttribute('aria-busy'), null)

    inbound.focus()
    await act(async () => { inbound.click() })
    await mounted.settle()
    assert.equal(deferred.writes.length, 2, 'the independent key may start while the list field is pending')
    assert.equal(deferred.writes[1].field, 'inboundDoor')
    assert.equal(inbound.getAttribute('aria-disabled'), 'true')

    const inboundWrite = deferred.writes[1]
    await act(async () => {
      inboundWrite.resolve(true)
      await Promise.resolve()
    })
    await mounted.settle()
    assert.equal(switchOf(holder, 'interop').getAttribute('aria-disabled'), 'true',
      'resolving the write promise alone is not the authoritative reading')

    await act(async () => { deferred.setPrefs({ inboundDoor: false }) })
    await mounted.settle()
    assert.equal(switchOf(holder, 'interop').getAttribute('aria-checked'), 'false', 'the confirmed value paints')
    assert.equal(switchOf(holder, 'interop').getAttribute('aria-disabled'), null, 'the inbound lock releases on its reading')
    assert.equal(switchOf(holder, 'instruction').getAttribute('aria-disabled'), 'true', 'the unrelated list lock stays pending')

    const listWrite = deferred.writes[0]
    await act(async () => {
      listWrite.resolve(true)
      await Promise.resolve()
    })
    await act(async () => { deferred.setPrefs({ disabledPlugins: listWrite.value }) })
    await mounted.settle()
    for (const id of pluginIds) {
      assert.equal(switchOf(holder, id).getAttribute('aria-disabled'), null, `${id} unlocks with the list confirmation`)
    }
    assert.deepEqual(switchOf(holder, 'instruction').getAttribute('aria-checked'), 'false',
      'the switch shows the confirmed list, not a provisional value')
  } finally {
    await mounted.unmount()
  }
})

test('requireExplicitModel carries its own pending lock and stays visible but disabled while the door is off', { skip: bundleSkip }, async () => {
  const deferred = deferredSource()
  const mounted = await mountSettings({ source: deferred.source })
  try {
    const { holder, act } = mounted
    await expandGroups(holder, act, mounted.settle, ['interop'])
    const head = () => moduleOf(holder, 'interop').querySelector('.superworker-settings-mod-head')
    await act(async () => { head().click() })
    await mounted.settle()
    const child = () => [...moduleOf(holder, 'interop').querySelectorAll('.superworker-settings-switch')][1]
    assert.notEqual(child(), undefined, 'the expanded interop module carries the sub switch')
    assert.equal(child().getAttribute('aria-checked'), 'true')
    assert.equal(child().disabled, false)

    await act(async () => { child().click() })
    await mounted.settle()
    assert.equal(deferred.writes.length, 1)
    assert.equal(deferred.writes[0].field, 'requireExplicitModel')
    assert.equal(child().getAttribute('aria-disabled'), 'true')
    assert.equal(switchOf(holder, 'interop').getAttribute('aria-disabled'), null,
      'the door switch is not locked by the child field\'s write')

    await act(async () => {
      deferred.writes[0].resolve(true)
      await Promise.resolve()
    })
    await act(async () => { deferred.setPrefs({ requireExplicitModel: false }) })
    await mounted.settle()
    assert.equal(child().getAttribute('aria-checked'), 'false', 'the confirmed value paints')
    assert.equal(child().getAttribute('aria-disabled'), null, 'the lock releases on its reading')

    await act(async () => { deferred.setPrefs({ inboundDoor: false }) })
    await mounted.settle()
    assert.notEqual(child(), undefined, 'the child stays visible when the door is off')
    assert.equal(child().disabled, true, 'the child is disabled while the door is off')
    assert.equal(child().getAttribute('aria-checked'), 'false', 'the child keeps its own value')
  } finally {
    await mounted.unmount()
  }
})

test('a machine key unlocks only after the read-back, not when the write resolves', { skip: bundleSkip }, async () => {
  const { client, window } = page
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  let readCalls = 0
  let releaseRead
  let releaseWrite
  const writes = []
  const reading = {
    workspaceRoot: '',
    ok: true,
    text: '',
    refusal: null,
    presetMode: 'general',
    entries: {
      code: { value: 'on', layer: 'global' },
      answer: { value: 'plain', layer: 'global', options: ['technical', 'plain'] },
      starter_preset: { value: 'general', layer: 'global' },
    },
  }
  const port = {
    source: 'remote',
    readGlobalConfig() {
      readCalls += 1
      if (readCalls === 1) return Promise.resolve(reading)
      return new Promise((resolve) => { releaseRead = resolve })
    },
    setGlobalConfig(_session, _root, key, value) {
      writes.push([key, value])
      return new Promise((resolve) => { releaseWrite = resolve })
    },
    unsetGlobalConfig: async () => ({ ok: true, text: '' }),
    applyGlobalPreset: async () => ({ ok: true, text: '' }),
    resetGlobalConfig: async () => ({ ok: true, text: '' }),
  }

  const source = deferredSource()
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source: source.source, port }))
  })
  const settle = async () => {
    for (let round = 0; round < 5; round += 1) {
      await act(async () => { await Promise.resolve() })
    }
  }
  await settle()
  try {
    assert.equal(readCalls, 1, 'the first reading is in hand')
    await expandGroups(holder, act, settle, ['code'])
    const code = switchOf(holder, 'code')
    assert.notEqual(code, null)

    code.focus()
    await act(async () => {
      code.click()
      code.click()
    })
    await settle()
    assert.deepEqual(writes, [['code', 'off']], 'two presses in one frame issue one machine write')
    assert.equal(code.disabled, false, 'pending keeps focus')
    assert.equal(code.getAttribute('aria-disabled'), 'true')

    await act(async () => {
      releaseWrite({ ok: true, text: '' })
      await Promise.resolve()
    })
    await settle()
    assert.equal(readCalls, 2, 'a successful write asks for its read-back')
    assert.equal(switchOf(holder, 'code').getAttribute('aria-disabled'), 'true',
      'the lock stands while the read-back is still out')
    assert.equal(switchOf(holder, 'code').getAttribute('aria-checked'), 'true',
      'the displayed value stays at the last confirmed one while the write settles')

    const updated = { ...reading, entries: { ...reading.entries, code: { ...reading.entries.code, value: 'off' } } }
    await act(async () => {
      releaseRead(updated)
      await Promise.resolve()
    })
    await settle()
    assert.equal(switchOf(holder, 'code').getAttribute('aria-checked'), 'false', 'the read-back paints the confirmed value')
    assert.equal(switchOf(holder, 'code').getAttribute('aria-disabled'), null, 'the read-back releases the lock')
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})

test('a write that does not settle releases after five seconds, and a late confirmation still paints the value', { skip: bundleSkip }, async () => {
  const deferred = deferredSource()
  const mounted = await mountSettings({ source: deferred.source })
  const { holder, act, window } = mounted
  await expandGroups(holder, act, mounted.settle, ['interop'])
  const sw = switchOf(holder, 'interop')
  sw.focus()
  try {
    mock.timers.enable({ apis: ['setTimeout'] })
    await act(async () => { sw.click() })
    await mounted.settle()
    assert.equal(deferred.writes.length, 1)
    assert.equal(sw.getAttribute('aria-busy'), 'true')

    await act(async () => {
      mock.timers.tick(5000)
      await Promise.resolve()
    })
    await mounted.settle()
    assert.equal(sw.getAttribute('aria-disabled'), null, 'the timeout releases the lock')
    assert.equal(sw.getAttribute('aria-busy'), null)
    assert.equal(sw.getAttribute('aria-checked'), 'true', 'the displayed value stays at the last confirmed one')
    assert.equal(sw.disabled, false, 'the timeout does not disable the control')
    assert.ok([...holder.querySelectorAll('.superworker-settings-msg')]
      .some((node) => node.textContent === clientFailureWord()), 'the timeout uses the settings page existing failure line')
    assert.equal(deferred.writes.length, 1, 'the underlying write is not cancelled')

    const write = deferred.writes[0]
    await act(async () => {
      write.resolve(true)
      await Promise.resolve()
    })
    await act(async () => { deferred.setPrefs({ inboundDoor: false }) })
    await mounted.settle()
    assert.equal(sw.getAttribute('aria-checked'), 'false', 'the late confirmation still updates the displayed value')
  } finally {
    mock.timers.reset()
    await mounted.unmount()
  }
})

test('a refused machine write releases at once and keeps the old confirmed value', { skip: bundleSkip }, async () => {
  let readCalls = 0
  const writes = []
  const reading = {
    workspaceRoot: '',
    ok: true,
    text: '',
    refusal: null,
    presetMode: 'general',
    entries: {
      code: { value: 'on', layer: 'global' },
      starter_preset: { value: 'general', layer: 'global' },
    },
  }
  const port = {
    source: 'remote',
    readGlobalConfig() {
      readCalls += 1
      if (readCalls === 1) return Promise.resolve(reading)
      return new Promise(() => undefined)
    },
    async setGlobalConfig(_session, _root, key, value) {
      writes.push([key, value])
      return { ok: false, code: 'tool-refused', detail: 'no' }
    },
    unsetGlobalConfig: async () => ({ ok: true, text: '' }),
    applyGlobalPreset: async () => ({ ok: true, text: '' }),
    resetGlobalConfig: async () => ({ ok: true, text: '' }),
  }
  const mounted = await mountSettings({ source: deferredSource().source, port })
  try {
    await expandGroups(mounted.holder, mounted.act, mounted.settle, ['code'])
    const sw = switchOf(mounted.holder, 'code')
    assert.notEqual(sw, null)
    await mounted.act(async () => { sw.click() })
    await mounted.settle()
    assert.deepEqual(writes, [['code', 'off']])
    assert.equal(sw.getAttribute('aria-disabled'), null, 'a failed write releases the lock immediately')
    assert.equal(sw.getAttribute('aria-checked'), 'true', 'the displayed value remains the last confirmed one')
    assert.equal(sw.disabled, false)
    const expected = page.client.failureWord(t, { code: 'tool-refused', detail: 'no' })
    assert.ok([...mounted.holder.querySelectorAll('.superworker-settings-msg')]
      .some((node) => node.textContent === expected), 'the existing failure line names the refusal')
  } finally {
    await mounted.unmount()
  }
})

function clientFailureWord() {
  return page.client.failureWord(t, { code: 'settings-refused' })
}
