/* The settings page's machine layer: the starter-preset row, the per-node review defaults, and the
 * dependency state the code kit's switch puts on the plugins that hang under it.
 *
 * The page is rendered off the built bundle the way DSH's settings tree renders it — the section is
 * its own tree, so it takes a preferences source and a port directly. The reads and writes are
 * stubbed at the port (the real roads shell out to the engine); what is pinned is what could
 * silently drift: a machine knob the reading does not hold drawing a row of its own, the preset
 * choice writing the wrong key, a dependent plugin promising an effect its parent's gate refuses,
 * the kit switch graying itself — installed children and uninstalled ones alike — the described-by
 * of the number box pointing at a real element, and an install toggle followed by a fresh read.
 *
 * Needs `lib/client.js`; run `npm run bundle:client` first, or this file skips itself with the reason.
 *
 *   node --test tests/client-settings-machine.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, loadSpecOnly } from './helpers/client-shell.mjs'
import { createLocalePort } from '../src/client/locale.ts'

/** The zh translator the section itself falls back to: rows are found by their keys' words, never by pinned copy. */
const t = createLocalePort().getSnapshot().t

const globalLayer = 'global'
const wide = { layers: ['project', 'global'] }
const chain = { layers: ['node', 'cycle', 'project', 'global'] }
const dependent = { ...chain, requires: ['code'] }

/** A machine-layer reading at its factory values, with the kit off so the gated state is visible. */
function machineReading(over = {}) {
  return {
    workspaceRoot: '',
    ok: true,
    text: '',
    refusal: null,
    entries: {
      starter_preset: { value: 'code', layer: globalLayer, options: ['code', 'general'], layers: ['global'] },
      answer: { value: 'plain', layer: globalLayer, options: ['plain', 'technical'], ...wide },
      code: { value: 'off', layer: globalLayer, ...chain },
      node_review_rounds: { value: 'unlimited', layer: globalLayer, ...chain },
      on_review_limit: { value: 'stop', layer: globalLayer, options: ['stop', 'continue'], ...chain },
      issue_pool: { value: 'on', layer: globalLayer, ...dependent },
      file_split: { value: 'on', layer: globalLayer, ...dependent },
      test_audit: { value: 'on', layer: globalLayer, ...dependent },
      ...over,
    },
  }
}

/** The page's preferences source: a ready document, so the section draws its rows. */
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

/** Mount the settings section with its machine layer stubbed, and hand the recorded writes back. */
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
      writes.push([key, value])
      /* The write lands: the re-read the page always follows with answers the new value, the way
       * the engine would. */
      if (reading.entries[key] !== undefined) reading.entries[key] = { ...reading.entries[key], value }
      return { ok: true, text: '' }
    },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(client.SettingsSection, { source: fakeSource(), port }))
  })
  /* The machine read lands one microtask deep; a second pass draws it. */
  for (let round = 0; round < 3; round += 1) {
    await act(async () => { await Promise.resolve() })
  }

  return {
    window,
    act,
    holder,
    writes,
    /** How many times the machine layer was read so far. */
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

const switchRows = (holder) => [...holder.querySelectorAll('.superworker-settings-plugin-group')]
const rowNamed = (holder, word) => [...holder.querySelectorAll('.superworker-settings-row, .superworker-settings-plugin-row')]
  .find((row) => row.querySelector('.superworker-settings-label')?.textContent === word)
/** One plugin's group, found by the pluggable id the row prints beside its name. */
const groupOf = (holder, id) => switchRows(holder)
  .find((group) => [...group.querySelectorAll('.superworker-settings-plugin-id')].some((span) => span.textContent === id))
/** The preset row's select, found by the row key's own word — the answer row's select must never answer for it. */
const presetSelect = (holder) => holder.querySelector(`select[aria-label="${t('settings.preset.label')}"]`)

test('the preset row reads the machine layer and the choice writes starter_preset there', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    const select = presetSelect(mounted.holder)
    assert.notEqual(select, null, 'the preset row stands at the top level')
    assert.equal(select.value, 'code', 'the machine layer answers which preset is in force')
    assert.deepEqual([...select.options].map((option) => option.textContent), ['代码工程', '办公 / 通用'],
      'the candidates carry the reader\'s names for the two presets')

    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(select, 'general')
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.writes, [['starter_preset', 'general']], 'the choice writes the starter knob, and nothing else')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('the machine defaults stand in the fold: the review cap reads unlimited as an empty box, and a fraction never reaches the machine layer', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await mounted.act(async () => { mounted.holder.querySelector('.superworker-settings-adv-trigger').click() })
    await mounted.settle()

    const groups = [...mounted.holder.querySelectorAll('.superworker-settings-adv-group')].map((one) => one.textContent)
    assert.equal(groups[0], '通用默认项', 'the machine defaults lead the drawer')
    assert.equal(groups[1], '代码工程套件', 'and the kit\'s own switch follows')

    const box = [...mounted.holder.querySelectorAll('.superworker-numin')][0]
    assert.notEqual(box, undefined, 'the review cap draws as a number box')
    assert.equal(box.getAttribute('placeholder'), '不限制', 'an unlimited reading says so in the empty box')
    /* The box names its description, and the description answers: an aria-describedby that points at
     * nothing describes with silence. */
    const described = box.getAttribute('aria-describedby')
    assert.ok(described, 'the number box names what describes it')
    assert.notEqual(mounted.window.document.getElementById(described), null,
      'the named description is a real element on the page')
    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set

    /* A typed whole number lands on the machine layer. */
    await mounted.act(async () => {
      setValue.call(box, '3')
      box.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      box.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.writes, [['node_review_rounds', '3']], 'the typed cap writes the machine layer')

    /* Clearing the box states the engine's own no-bound — a value, not a dropped entry. */
    await mounted.act(async () => {
      setValue.call(box, '')
      box.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      box.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(mounted.writes, [['node_review_rounds', '3'], ['node_review_rounds', 'unlimited']],
      'the empty box writes the no-bound word')

    /* A fraction is refused on the spot: nothing is written, and the box holds the reading again. */
    await mounted.act(async () => {
      setValue.call(box, '1.5')
      box.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
      box.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(mounted.writes.length, 2, 'the refused number never reached the machine layer')
    assert.equal(box.value, '', 'the box is back on the reading')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('the kit off grays the plugins that declare it, and the kit switch itself stays alive', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await mounted.act(async () => { mounted.holder.querySelector('.superworker-settings-adv-trigger').click() })
    await mounted.settle()

    const dependents = ['settings.plugin.issue.name', 'settings.plugin.file-split.name', 'settings.plugin.test-audit.name']
      .map((key) => t(key))
    for (const row of switchRows(mounted.holder)) {
      const name = row.querySelector('.superworker-settings-label').textContent
      const gated = row.classList.contains('is-gated')
      const dead = row.querySelector('.superworker-settings-switch')?.disabled === true
      if (dependents.includes(name)) {
        assert.equal(gated, true, `${name} grays while its parent reads off`)
        assert.equal(dead, true, `${name}'s switch stands dead`)
        assert.ok(row.textContent.includes(t('settings.plugin.needs-kit')), `${name} says what it waits for`)
      } else {
        assert.equal(gated, false, `${name} is nobody's dependent`)
        assert.equal(dead, false, `${name}'s switch answers`)
      }
    }

    /* The kit's own row: off, alive, and its press writes the kit knob. */
    const kitRow = rowNamed(mounted.holder, '代码工程套件')
    assert.notEqual(kitRow, undefined, 'the kit switch stands in its own group')
    assert.equal(kitRow.querySelector('.superworker-settings-switch').getAttribute('aria-checked'), 'false')
    await mounted.act(async () => { kitRow.querySelector('.superworker-settings-switch').click() })
    await mounted.settle()
    assert.deepEqual(mounted.writes.slice(-1), [['code', 'on']], 'the press writes the kit knob on the machine layer')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('a machine reading that predates the kit and the review defaults draws neither group, and gates nothing', { skip: bundleSkip }, async () => {
  const mounted = await openSection({
    over: {
      starter_preset: undefined,
      code: undefined,
      node_review_rounds: undefined,
      on_review_limit: undefined,
      /* The older declarations carry no dependency cell either: nothing gates, nothing grays. */
      issue_pool: { value: 'on', layer: globalLayer, ...chain },
      file_split: { value: 'on', layer: globalLayer, ...chain },
      test_audit: { value: 'on', layer: globalLayer, ...chain },
    },
  })
  try {
    await mounted.act(async () => { mounted.holder.querySelector('.superworker-settings-adv-trigger').click() })
    await mounted.settle()

    const groups = [...mounted.holder.querySelectorAll('.superworker-settings-adv-group')].map((one) => one.textContent)
    assert.deepEqual(groups, [t('settings.advanced.group.workspace'), t('settings.advanced.group.hooks')],
      'no group stands over knobs the reading does not hold')
    assert.equal(presetSelect(mounted.holder), null, 'no preset row over a knob the reading does not hold')
    for (const row of switchRows(mounted.holder)) {
      assert.equal(row.classList.contains('is-gated'), false, 'nothing gates when no kit switch was ever printed')
    }
  } finally {
    await mounted.unmount()
  }
})

test('the kit off grays its children even when they are not installed: the switch is the only witness left', { skip: bundleSkip }, async () => {
  /* The factory shape: `review`, `file-split` and `test-audit` start uninstalled, so the engine
   * prints no knob of theirs — the reading holds only the kit's switch, and that switch is off.
   * A plugin that is not loaded cannot speak through a `requires` cell of its own; the kit switch
   * is what holds the door on it. */
  const mounted = await openSection({
    over: { file_split: undefined, test_audit: undefined },
  })
  try {
    await mounted.act(async () => { mounted.holder.querySelector('.superworker-settings-adv-trigger').click() })
    await mounted.settle()

    for (const id of ['issue', 'file-split', 'test-audit']) {
      const group = groupOf(mounted.holder, id)
      assert.notEqual(group, undefined, `${id} draws a group of its own`)
      assert.equal(group.classList.contains('is-gated'), true, `${id} grays while the kit reads off, installed or not`)
      assert.equal(group.querySelector('.superworker-settings-switch')?.disabled, true, `${id}'s switch stands dead`)
      assert.ok(group.textContent.includes(t('settings.plugin.needs-kit')), `${id} says what it waits for`)
    }
    /* Nobody's dependent stays alive: the drawer gates by the kit, not by installation. */
    for (const id of ['instruction', 'spark']) {
      const group = groupOf(mounted.holder, id)
      assert.equal(group.classList.contains('is-gated'), false, `${id} is nobody's dependent`)
      assert.equal(group.querySelector('.superworker-settings-switch')?.disabled, false, `${id}'s switch answers`)
    }
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('toggling an install switch re-reads the machine layer, so the reading follows the knobs an install moves', { skip: bundleSkip }, async () => {
  const mounted = await openSection()
  try {
    await mounted.act(async () => { mounted.holder.querySelector('.superworker-settings-adv-trigger').click() })
    await mounted.settle()
    const first = mounted.reads()
    assert.ok(first > 0, 'the page reads the machine layer to draw')

    const group = groupOf(mounted.holder, 'instruction')
    await mounted.act(async () => { group.querySelector('.superworker-settings-switch').click() })
    await mounted.settle()

    assert.equal(mounted.reads(), first + 1, 'the toggle is followed by one fresh machine-layer read')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})
