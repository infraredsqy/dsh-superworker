/* The map's two looks and the one preference that chooses them: the flow skin is the factory
 * look and carries the whole flowing layer (the dot field, the running card's wash, halo and
 * sweep, the glints travelling the wires into running cells), the plain look draws none of it,
 * a change re-dresses the drawing in place (no rebuild, no camera move, no focus loss), a
 * document that arrives late flips the same drawing, the settings page holds exactly one control
 * for it in the appearance group with no second switch anywhere, and factory reset puts the flow
 * skin back.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/` without that build
 * and this file skips itself, saying so.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm
 * test` holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm
 * test` is the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-style.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, loadSpecOnly, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { createPrefsSource } from '../src/client/seams/prefs.ts'
import { PANEL_PREF_FIELDS } from '../src/host/settings-fields.ts'
import { zh } from '../src/client/locales/zh.ts'

const LONG_TITLE = '这是一条故意写得很长的节点标题，用来验证换肤前后卡片的几何、标题与状态都原样保留，不因样式切换而重排。'

/** Two cells on one chain, the later one in hand: its card runs and the wire into it is live. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the first cell', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] },
      n2: { title: LONG_TITLE, mode: 'auto', status: 'todo', created_at: '2026-01-02T00:00:00.000Z', dependencies: ['n1'] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c1', updated_at: '2026-01-03T00:00:00.000Z', holding: [{ id: 'n2', since: '2026-01-03T00:00:00.000Z' }], path: [] },
    ],
  }),
})

const mapOf = (container) => container.querySelector('#pane-nodes .superworker-map')
const canvasOf = (container) => container.querySelector('#pane-nodes .superworker-canvas')
const cardOf = (container) => container.querySelector('#pane-nodes .superworker-mnode[data-id="n2"]')
const glintCount = (container) => container.querySelectorAll('#pane-nodes .superworker-mflow').length

/** Open the node page on its map, the way the board opens it. */
async function boardMap(extra = {}) {
  const mounted = await mountBuiltPanel({ record: record(), ...extra })
  const control = await mounted.openView('pane-nodes')
  assert.notEqual(control, undefined, 'the board pane did not open')
  assert.notEqual(mapOf(mounted.container), null, 'the map is not on the page')
  return mounted
}

const phaseOf = (element) => element.getAttribute('style')?.includes('--map-phase') ?? false

test('the flow skin is the factory look: dot field, sweeping run card, glint on the live wire', { skip: bundleSkip }, async () => {
  const mounted = await boardMap()
  try {
    const held = mapOf(mounted.container)
    assert.equal(held.classList.contains('is-flow'), true, 'an unreadable document draws the factory flow skin')
    assert.equal(held.classList.contains('is-plain'), false)

    /* The flowing layer is on the drawing's own objects: one glint per wire into a running cell,
     * each riding its own masked track of the real path, on the shared phase clock. */
    const glints = mounted.container.querySelectorAll('#pane-nodes .superworker-mflow')
    const liveWires = mounted.container.querySelectorAll('#pane-nodes .superworker-mwire.is-live')
    assert.equal(liveWires.length, 1, 'the wire into the held cell is the live one')
    assert.equal(glints.length, liveWires.length, 'one glint per live wire, none else')
    const glint = glints[0]
    assert.equal(glint?.getAttribute('r') !== null, true, 'the glint is a drawn circle')
    assert.equal(phaseOf(glint), true, 'the glint carries its stable phase delay')
    assert.ok(glint?.getAttribute('style')?.includes('offset-path'), 'the glint rides the wire path, not a fixed point')
    assert.notEqual(mounted.container.querySelector('#pane-nodes .superworker-mglint-stop'), null, 'the glint ink reads the token layer')
    assert.equal(mounted.container.querySelectorAll('#pane-nodes mask').length, glints.length, 'each glint is clipped to its own line')

    const runCard = cardOf(mounted.container)
    assert.equal(runCard.classList.contains('is-run'), true, 'the held cell is the running card')
    assert.equal(phaseOf(runCard), true, 'the running card carries its stable phase delay')

    /* The whole title is still the card's own, whatever the skin draws over it. */
    assert.equal(runCard.querySelector('.superworker-mtitle')?.textContent, LONG_TITLE)

    /* Switch to the plain look, on the same road any settings write takes. */
    const camera = canvasOf(mounted.container).getAttribute('style')
    const cardNode = runCard
    const leftTop = runCard.getAttribute('style')?.split(';').filter((one) => one.startsWith('left:') || one.startsWith('top:'))
    let landed = false
    await mounted.act(async () => {
      landed = await mounted.panel.prefs.write(PANEL_PREF_FIELDS.mapStyle, 'plain')
    })
    assert.equal(landed, true)
    await mounted.settle()

    const plain = mapOf(mounted.container)
    assert.equal(plain, held, 'the map root is the same element: a re-dress, not a remount')
    assert.equal(plain.classList.contains('is-plain'), true, 'the plain look is in force')
    assert.equal(plain.classList.contains('is-flow'), false)
    assert.equal(glintCount(mounted.container), 0, 'plain draws no glints at all')
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-mglint-stop'), null, 'and no glint ink either')
    assert.equal(mounted.container.querySelector('#pane-nodes mask'), null, 'and no tracks left behind')
    assert.equal(canvasOf(mounted.container).getAttribute('style'), camera, 'the camera stood still through the change')
    assert.equal(cardOf(mounted.container), cardNode, 'the running card is the same element')
    assert.deepEqual(
      cardOf(mounted.container)?.getAttribute('style')?.split(';').filter((one) => one.startsWith('left:') || one.startsWith('top:')),
      leftTop,
      'the card kept its exact placement',
    )
    assert.equal(cardOf(mounted.container)?.querySelector('.superworker-mtitle')?.textContent, LONG_TITLE, 'the title and state survive the change')

    /* And back: the layer returns on the same in-place road. */
    await mounted.act(async () => {
      landed = await mounted.panel.prefs.write(PANEL_PREF_FIELDS.mapStyle, 'glow')
    })
    assert.equal(landed, true)
    await mounted.settle()
    assert.equal(mapOf(mounted.container).classList.contains('is-flow'), true)
    assert.equal(glintCount(mounted.container), 1)
    assert.equal(canvasOf(mounted.container).getAttribute('style'), camera, 'the camera stood still through the return')
  } finally {
    await mounted.unmount()
  }
})

test('a document that arrives late re-dresses the drawing without moving it', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({ guideSeen: true, guideVersions: { core: 2 }, mapStyle: 'plain' })
  const mounted = await boardMap({ settingsForm: form, lateConfigForms: true })
  try {
    /* No settings service yet: the factory look draws, glints and all. */
    assert.equal(mapOf(mounted.container).classList.contains('is-flow'), true)
    assert.equal(glintCount(mounted.container), 1)
    const camera = canvasOf(mounted.container).getAttribute('style')
    const cardNode = cardOf(mounted.container)

    await mounted.deliverConfigForms()
    assert.equal(mapOf(mounted.container).classList.contains('is-plain'), true, 'the late document takes the drawing over')
    assert.equal(glintCount(mounted.container), 0)
    assert.equal(canvasOf(mounted.container).getAttribute('style'), camera, 'the late change moved no camera')
    assert.equal(cardOf(mounted.container), cardNode, 'and rebuilt no card')
  } finally {
    await mounted.unmount()
  }
})

test('the map drawing holds no style control of its own', { skip: bundleSkip }, async () => {
  const mounted = await boardMap()
  try {
    const container = mounted.container
    assert.equal(container.querySelectorAll('#pane-nodes select').length, 0, 'the map holds no pick')
    assert.equal(container.querySelectorAll('#pane-nodes .superworker-tools button').length, 2, 'the map\'s own tools are the two it had')
    assert.equal(container.querySelectorAll('#pane-nodes input').length, 0, 'the map holds no checkbox')
  } finally {
    await mounted.unmount()
  }
})

test('the settings page holds the one control in the appearance group, and its write reaches the document', { skip: bundleSkip }, async () => {
  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  const form = fakeSettingsForm({ guideSeen: true, guideVersions: { core: 2 } })
  const store = createPrefsSource()
  store.attach(form)
  const port = {
    source: 'remote',
    async readGlobalConfig() {
      return { workspaceRoot: '', ok: true, text: '', refusal: null, presetMode: 'general', entries: {} }
    },
    async setGlobalConfig() { return { ok: true, text: '' } },
    async unsetGlobalConfig() { return { ok: true, text: '' } },
    async applyGlobalPreset() { return { ok: true, text: '' } },
    async resetGlobalConfig() { return { ok: true, text: '' } },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source: store, port }))
  })
  for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
  try {
    const groups = [...holder.querySelectorAll('.superworker-settings-adv-group')]
    assert.equal(groups.map((el) => el.textContent)[0], zh['settings.advanced.group.appearance'], 'the appearance area stands first on the page')
    assert.equal(groups.filter((el) => el.textContent === zh['settings.advanced.group.appearance']).length, 1, 'one appearance area, not two')
    assert.equal(groups[0].getAttribute('aria-expanded'), 'false', 'the appearance group starts collapsed')
    assert.equal(holder.querySelector(`select[aria-label="${zh['settings.mapstyle.name']}"]`), null, 'collapsed group hides its controls')

    await act(async () => { groups[0].click() })
    for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
    assert.equal(groups[0].getAttribute('aria-expanded'), 'true', 'clicking opens the appearance group')
    const mapMod = holder.querySelector('.superworker-settings-mod[data-module="map-style"]')
    assert.notEqual(mapMod, null, 'the map-style row sits on the standard module row shell')
    assert.equal(mapMod.querySelector('.superworker-settings-mod-chevbtn')?.disabled, true, 'the map-style row itself is not expandable')

    const picks = [...holder.querySelectorAll('select')].filter((el) => el.getAttribute('aria-label') === zh['settings.mapstyle.name'])
    assert.equal(picks.length, 1, 'exactly one map-style control on the page')
    const pick = picks[0]
    assert.deepEqual([...pick.options].map((option) => option.value), ['glow', 'plain'], 'two looks, in the field table\'s order')
    assert.equal(pick.value, 'glow', 'the control reads the document\'s own answer')
    assert.equal(pick.disabled, false, 'the write road is open')
    assert.equal(holder.querySelectorAll('.superworker-settings-page input[type="checkbox"]').length, 0, 'the page holds no checkbox at all: no border-flow switch, no reduce-motion switch')

    /* Turning the control writes the one field, through the settings road the other rows use. */
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
      setter.call(pick, 'plain')
      pick.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
    assert.equal(store.getSnapshot().prefs.mapStyle, 'plain', 'the write landed in the reading')
    assert.equal(form.document().mapStyle, 'plain', 'and in the document, under the field table\'s own name')
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})

test('factory reset writes the map style back to the flow skin', { skip: bundleSkip }, async () => {
  const { client, window } = await loadSpecOnly()
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  const act = React.act

  const form = fakeSettingsForm({ guideSeen: true, guideVersions: { core: 2 }, mapStyle: 'plain' })
  const store = createPrefsSource()
  store.attach(form)
  const machineWrites = []
  const port = {
    source: 'remote',
    async readGlobalConfig() {
      return { workspaceRoot: '', ok: true, text: '', refusal: null, presetMode: 'general', entries: {} }
    },
    async setGlobalConfig(_session, _root, key, value) { machineWrites.push(['set', key, value]); return { ok: true, text: '' } },
    async unsetGlobalConfig(_session, _root, key) { machineWrites.push(['unset', key]); return { ok: true, text: '' } },
    async applyGlobalPreset(_session, _root, preset) { machineWrites.push(['applyPreset', preset]); return { ok: true, text: '' } },
    async resetGlobalConfig() { machineWrites.push(['resetAll']); return { ok: true, text: '' } },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source: store, port }))
  })
  for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })
  try {
    assert.equal(store.getSnapshot().prefs.mapStyle, 'plain', 'the document drew the plain look')
    const reset = [...holder.querySelectorAll('.superworker-settings-reset')]
      .find((btn) => btn.textContent === zh['settings.advanced.reset'])
    assert.notEqual(reset, undefined, 'the factory reset is on the page')
    assert.equal(reset.disabled, false, 'a document off the factory state leaves the reset armed')
    await act(async () => { reset.click() })
    const confirm = holder.querySelector('.superworker-settings-btn-primary')
    assert.notEqual(confirm, null, 'the reset confirms before it writes')
    await act(async () => { confirm.click() })
    for (let round = 0; round < 3; round += 1) await act(async () => { await Promise.resolve() })

    assert.equal(machineWrites.at(-1)?.[0], 'resetAll', 'the machine reset went out last')
    assert.equal(store.getSnapshot().prefs.mapStyle, 'glow', 'the map style came back to the factory flow skin')
    assert.equal(form.document().mapStyle, 'glow', 'and the document records it, the same field the schema states')
  } finally {
    await act(async () => { root.unmount() })
    holder.remove()
  }
})
