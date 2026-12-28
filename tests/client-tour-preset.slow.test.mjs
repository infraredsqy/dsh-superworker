/* The quick start's starter-preset step: 3-card PresetPicker (`general` | `code` | `custom`),
 * reading the landed global config (`presetMode` + `entries[*].layer`) and guarding preset switches
 * with inline confirmation whenever switching has an overwrite cost.
 *
 * Needs `lib/client.js`; run `npm run bundle:client` first, or this file skips itself with the reason.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-tour-preset.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'

/** A record with a cell: the panes have something to draw, and the panel's first run opens the card. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'a cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
    },
  }),
  '.superworker/state.json': json({ cycles: [] }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/sparks.json': json({ version: 1, sparks: {} }),
})

const freshReading = (presetMode = 'general') => ({
  workspaceRoot: '',
  ok: true,
  text: '',
  refusal: null,
  presetMode,
  entries: {
    code: { value: 'off', layer: 'default' },
    node_review_rounds: { value: '0', layer: 'default' },
    review_auto: { value: 'off', layer: 'default' },
    answer: { value: 'plain', layer: 'default' },
    worktree_mode: { value: 'off', layer: 'default' },
    starter_preset: { value: 'general', layer: 'default' },
  },
})

const costReading = (presetMode = null) => ({
  workspaceRoot: '',
  ok: true,
  text: '',
  refusal: null,
  presetMode,
  entries: {
    code: { value: 'on', layer: 'global' },
    node_review_rounds: { value: '0', layer: 'global' },
    review_auto: { value: 'off', layer: 'default' },
    answer: { value: 'plain', layer: 'default' },
    worktree_mode: { value: 'off', layer: 'default' },
    starter_preset: { value: 'general', layer: 'default' },
  },
})

/** Open the first-run card with a custom readGlobalConfig reading and stubbed applyGlobalPreset. */
async function openFirstRun({ reading = freshReading('general'), settings = {} } = {}) {
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: fakeSettingsForm(settings), guideSeen: false })
  const writes = []
  mounted.port.readGlobalConfig = async () => reading
  mounted.port.applyGlobalPreset = async (_session, _root, preset) => {
    writes.push([preset])
    reading = {
      ...reading,
      presetMode: preset,
      entries: {
        ...reading.entries,
        starter_preset: { value: preset, layer: 'global' },
      },
    }
    return { ok: true, text: '' }
  }
  const card = mounted.container.querySelector('.superworker-tour')
  assert.notEqual(card, null, 'the first-run card opened')
  return { mounted, writes, card }
}

const choiceOf = (card, name) => card.querySelector(`.superworker-tour-sp-track[data-preset="${name}"]`)
const shownWords = (card) => [...card.querySelectorAll('.superworker-tour-words')].findIndex((one) => one.classList.contains('is-on'))

test('the card opens with 2 options when landed on a preset, reflecting presetMode', { skip: bundleSkip }, async () => {
  const { mounted, card, writes } = await openFirstRun()
  try {
    assert.equal(shownWords(card), 0, 'the card opens on the starter choice')
    const choices = [...card.querySelectorAll('.superworker-tour-sp-track[data-preset]')]
    assert.deepEqual(choices.map((one) => one.dataset.preset), ['general', 'code'])
    assert.equal(choiceOf(card, 'custom'), null, 'custom card is not rendered when landed on a preset')
    for (const choice of choices) {
      assert.equal(choice.disabled, false, 'a choice answers on this seat')
    }
    assert.equal(choiceOf(card, 'general').classList.contains('is-picked'), true, 'landed general mode is highlighted')
    assert.equal(choiceOf(card, 'general').getAttribute('aria-checked'), 'true')
    assert.equal(choiceOf(card, 'code').getAttribute('aria-checked'), 'false')
    assert.equal(writes.length, 0, 'opening the card has written nothing yet')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('fresh machine (no overwrite cost) applies preset directly without confirmation', { skip: bundleSkip }, async () => {
  const { mounted, card, writes } = await openFirstRun({ reading: freshReading('general') })
  try {
    await press(mounted, choiceOf(card, 'code'))
    await mounted.settle()
    assert.deepEqual(writes, [['code']], 'the choice applied the starter preset directly')
    assert.equal(card.querySelector('.superworker-tour-sp-confirm'), null, 'no confirmation bar on fresh machine')
    assert.equal(choiceOf(card, 'code').classList.contains('is-picked'), true, 'the chosen card is highlighted')
    assert.equal(shownWords(card), 0, 'clicking a preset stays on the choice screen')

    await press(mounted, card.querySelector('.superworker-tour-stage'))
    assert.equal(shownWords(card), 0, 'clicking blank space on screen 0 does not advance')

    await press(mounted, card.querySelector('.superworker-tour-arrow--next'))
    assert.equal(shownWords(card), 1, 'the next rail advances to the welcome screen')

    await press(mounted, card.querySelector('.superworker-tour-arrow--prev'))
    assert.equal(shownWords(card), 0, 'stepping back returns to the choice screen')
    assert.equal(choiceOf(card, 'code').classList.contains('is-picked'), true, 'the chosen card stays highlighted')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('upgraded or customized machine (hasCost) guards preset switching with inline confirmation', { skip: bundleSkip }, async () => {
  const { mounted, card, writes } = await openFirstRun({
    reading: costReading(null),
    settings: { guideSeen: true },
  })
  try {
    /* Force a fresh readGlobalConfig via closing and reopening the tour through the ? door. */
    await press(mounted, card.querySelector('.superworker-tour-skip'))
    await mounted.settle()
    await press(mounted, mounted.container.querySelector('#superworker-guide-door'))
    await mounted.settle()

    const reopened = mounted.container.querySelector('.superworker-tour')
    assert.notEqual(reopened, null)
    const choices = [...reopened.querySelectorAll('.superworker-tour-sp-track[data-preset]')]
    assert.deepEqual(choices.map((one) => one.dataset.preset), ['general', 'code', 'custom'])
    assert.equal(choiceOf(reopened, 'custom').classList.contains('is-picked'), true, 'custom is highlighted')
    assert.equal(choiceOf(reopened, 'custom').getAttribute('aria-checked'), 'true')

    await press(mounted, choiceOf(reopened, 'custom'))
    assert.equal(writes.length, 0)
    assert.equal(reopened.querySelector('.superworker-tour-sp-confirm'), null)

    await press(mounted, choiceOf(reopened, 'code'))
    assert.equal(writes.length, 0, 'does not write before confirmation')
    const confirmBar = reopened.querySelector('.superworker-tour-sp-confirm')
    assert.notEqual(confirmBar, null, 'inline confirmation bar appears')

    const cancelBtn = confirmBar.querySelector('button:not(.is-primary)')
    await press(mounted, cancelBtn)
    assert.equal(reopened.querySelector('.superworker-tour-sp-confirm'), null)
    assert.equal(writes.length, 0)

    await press(mounted, choiceOf(reopened, 'code'))
    const applyBtn = reopened.querySelector('.superworker-tour-sp-confirm .is-primary')
    await press(mounted, applyBtn)
    await mounted.settle()
    assert.deepEqual(writes, [['code']])
    assert.equal(reopened.querySelector('.superworker-tour-sp-confirm'), null)
    assert.equal(choiceOf(reopened, 'custom'), null, 'custom card disappears after switching to a preset')
    assert.equal(choiceOf(reopened, 'code').classList.contains('is-picked'), true, 'code is highlighted')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('the rails and the pager never write a preset: skipping decides nothing', { skip: bundleSkip }, async () => {
  const { mounted, card, writes } = await openFirstRun()
  try {
    await press(mounted, card.querySelector('.superworker-tour-arrow--next'))
    await press(mounted, card.querySelector('.superworker-tour-arrow--next'))
    assert.equal(writes.length, 0, 'stepping past the choice wrote nothing')
    const pager = card.querySelector('.superworker-tour-pager')
    const dots = [...pager.querySelectorAll('.superworker-tour-dot')]
    await press(mounted, dots[4])
    assert.equal(writes.length, 0, 'jumping by pager wrote nothing either')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('the quota usage heads-up sits at step 4 with pure-whitespace stage and three headingless tips', { skip: bundleSkip }, async () => {
  const { mounted, card } = await openFirstRun()
  try {
    const dots = [...card.querySelectorAll('.superworker-tour-pager .superworker-tour-dot')]
    assert.equal(dots.length, 8, 'the tour has 8 screens')
    await press(mounted, dots[3])
    assert.equal(shownWords(card), 3, 'dot 4 opens the quota screen')
    const scene = card.querySelector('.superworker-tour-quota')
    assert.notEqual(scene, null)
    assert.equal(scene.classList.contains('is-on'), true)
    assert.equal(scene.querySelector('header'), null, 'no host header bar on the cross-host quota stage')
    assert.equal(scene.querySelector('.superworker-tour-quota-title')?.textContent, '全自动推进会消耗更多额度')
    const activeWords = card.querySelector('.superworker-tour-words.is-on')
    assert.equal(activeWords?.querySelector('h2')?.textContent, '控制额度消耗的小技巧')
    assert.equal(activeWords?.querySelectorAll('.superworker-tour-quota-list li').length, 3)
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('on a seat with no workspace list the last screen stands Start down: no session is named', { skip: bundleSkip }, async () => {
  const consulted = []
  const mounted = await mountBuiltPanel({
    record: record(),
    guideSeen: false,
    onConsult: (call) => { consulted.push(call); return { ok: true, session: 's-guard' } },
  })
  const { container } = mounted
  try {
    const card = () => container.querySelector('.superworker-tour')
    const dots = [...container.querySelectorAll('.superworker-tour-dot')]
    await press(mounted, dots[dots.length - 1])
    const startBtn = container.querySelector('.superworker-tour-btn.is-primary')
    assert.notEqual(startBtn, null, 'the last screen offers Start')
    assert.equal(startBtn.disabled, true, 'Start stands down without a root to name')
    await press(mounted, startBtn)
    assert.notEqual(card(), null, 'the press left the card open')
    assert.deepEqual(consulted, [], 'and the press consulted nothing')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})
