/* The quick start's starter-preset step: the card asks which starter a new workspace begins with,
 * the answer goes to the machine layer, and skipping decides nothing.
 *
 * The tour is mounted the way the panel mounts it on a first run (`guideSeen` left unset), the
 * preset write stubbed at the port. What is pinned is what could silently drift: the choice writing
 * the wrong key or writing nothing, the step advancing without a choice, a disabled choice standing
 * as if it were an answer, and the card losing a screen when the step was added.
 *
 * Needs `lib/client.js`; run `npm run bundle:client` first, or this file skips itself with the reason.
 *
 *   node --test tests/client-tour-preset.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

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

const press = async (mounted, control) => {
  await mounted.act(async () => { control.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

/** Open the first-run card with the machine write stubbed, and hand the recorded writes back. */
async function openFirstRun() {
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: fakeSettingsForm({}), guideSeen: false })
  const writes = []
  mounted.port.setGlobalConfig = async (_session, _root, key, value) => {
    writes.push([key, value])
    return { ok: true, text: '' }
  }
  const card = mounted.container.querySelector('.superworker-tour')
  assert.notEqual(card, null, 'the first-run card opened')
  return { mounted, writes, card }
}

const choiceOf = (card, name) => card.querySelector(`.superworker-tour-btn.is-choice[data-preset="${name}"]`)
const shownWords = (card) => [...card.querySelectorAll('.superworker-tour-words')].findIndex((one) => one.classList.contains('is-on'))

test('the card walks six screens and the second is the starter choice', { skip: bundleSkip }, async () => {
  const { mounted, card, writes } = await openFirstRun()
  try {
    assert.equal(card.querySelectorAll('.superworker-tour-dot').length, 6, 'the pager counts six screens')
    const choices = card.querySelectorAll('.superworker-tour-choices .superworker-tour-btn.is-choice')
    assert.equal(choices.length, 2, 'the choice screen offers the two presets and nothing else')
    for (const choice of choices) {
      assert.equal(choice.disabled, false, 'a choice answers on this seat')
    }
    assert.equal(writes.length, 0, 'walking to the step has written nothing yet')
    assert.deepEqual(mounted.consoleErrors, [])
  } finally {
    await mounted.unmount()
  }
})

test('choosing a preset writes starter_preset on the machine layer and moves the card on', { skip: bundleSkip }, async () => {
  const { mounted, card, writes } = await openFirstRun()
  try {
    /* The card opens on the welcome screen; one step forward stands the choice in front. */
    await press(mounted, card.querySelector('.superworker-tour-arrow--next'))
    assert.equal(shownWords(card), 1, 'the choice screen is in front')
    assert.notEqual(choiceOf(card, 'code'), null)

    await press(mounted, choiceOf(card, 'general'))
    assert.deepEqual(writes, [['starter_preset', 'general']], 'the choice wrote the starter knob, and nothing else')
    assert.equal(shownWords(card), 2, 'the card advanced off the choice step')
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
