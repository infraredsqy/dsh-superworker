/* The review caps, on the built panel: the states are the pick's choices and the box states the
 * count alone. The acceptance cap draws a state pick (the unlimited choice writes the engine's
 * own word, an empty box lands on the floor the reading already states); a cap read as unlimited
 * wears that choice with its count box dead, and the review cap's own 0 reads as the pass choice;
 * picking the pass word writes the 0, and the fixed word lands on the count floor when no count
 * stands; a number that is not a whole number of the row's floor is refused on the spot and
 * nothing is written; and a line's cap leads with the inherit choice, which is the line's way off
 * its own layer.
 *
 * The fixtures and the door are `tests/config-picker.helpers.mjs`'s, shared by the
 * `client-config-*` theme files this family was split into.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (693KB bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-config-review-caps.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { type } from './helpers/client-interact.mjs'
import { chain, enter, entry, lineReading, openSettings, press, projectReading, scopeButton, unfoldGroup, word } from './config-picker.helpers.mjs'

/* ── The review caps: the states are the pick's choices, the box states the count alone ─────── */

test('the acceptance cap draws the state pick: picking the unlimited word writes that word, and an empty box lands on the floor', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    const body = await unfoldGroup(mounted, 'quality')
    const capRow = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"]')
    const pick = capRow.querySelector('select')
    assert.notEqual(pick, null, 'the states are choices now, not an empty-box convention')
    assert.equal(pick.value, 'fixed', 'a stated count stands on the fixed choice')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(pick, 'unlimited')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['set', 'max_review_rounds', 'unlimited']],
      'the unlimited choice writes the engine\'s own word, not an absence')

    /* The count box keeps its own beat: an empty commit lands on the floor — the same habit the
     * stepper's hands have — and never states a word of its own. */
    const box = capRow.querySelector('.superworker-numword')
    assert.equal(box.getAttribute('min'), '1', 'the count\'s floor is the count\'s own: 1 and up')
    await type(mounted, box, '')
    await enter(mounted, box)
    assert.deepEqual(writes, [['set', 'max_review_rounds', 'unlimited']],
      'clearing the box lands on the floor the reading already states, so nothing new is written')
    assert.equal(box.value, '1', 'the reading\'s copy is back in the box')
  })
})

test('a cap read as unlimited wears that choice with its box dead, and the review cap\'s 0 reads as the pass choice', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({
      max_review_rounds: entry('unlimited', 'project', chain),
      node_review_rounds: entry('0', 'project', chain),
    }),
  }, async ({ mounted, writes }) => {
    const body = await unfoldGroup(mounted, 'quality')
    const capRow = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"]')
    assert.equal(capRow.querySelector('select').value, 'unlimited', 'the unlimited word selects itself')
    assert.equal(capRow.querySelector('.superworker-countmode-num').disabled, true,
      'a state that is not a count leaves the count dead')

    const roundsRow = body.querySelector('.superworker-cfgrow[data-key="node_review_rounds"]')
    assert.equal(roundsRow.querySelector('select').value, 'pass',
      'the cap\'s own 0 is the pass word, never a typed digit')
    assert.deepEqual(writes, [], 'reading alone writes nothing')
  })
})

test('picking the pass word writes the review cap\'s own 0, and the fixed word lands on the count floor', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    const body = await unfoldGroup(mounted, 'quality')
    const roundsRow = body.querySelector('.superworker-cfgrow[data-key="node_review_rounds"]')
    const pick = roundsRow.querySelector('select')
    assert.equal(pick.value, 'unlimited', 'the reading says unlimited, so the unlimited choice stands')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(pick, 'pass')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['set', 'node_review_rounds', '0']],
      'the pass state writes the cap\'s own 0 — a stated value, never one the reader types')

    await mounted.act(async () => {
      setSelect.call(pick, 'fixed')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [
      ['set', 'node_review_rounds', '0'],
      ['set', 'node_review_rounds', '1'],
    ], 'the fixed word lands on the count floor when no count stands')
  })
})

test('a number that is not a whole number of the row\'s floor is refused on the spot, and nothing is written', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    const body = await unfoldGroup(mounted, 'quality')
    const box = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"] .superworker-numword')
    /* A number box cannot hold a word at all; the words it can hold and the record must not take are
     * a fraction and a negative. */
    for (const bad of ['1.5', '-1']) {
      await type(mounted, box, bad)
      await enter(mounted, box)
      assert.deepEqual(writes, [], `${JSON.stringify(bad)} must not reach the record`)
      assert.equal(box.value, '1', `${JSON.stringify(bad)} is put back to the reading`)
    }
  })
})

test('a line\'s review cap leads with the inherit choice, and picking it takes the line\'s own entry off', { skip: bundleSkip }, async () => {
  await openSettings({
    line: lineReading({ node_review_rounds: entry('2', 'cycle', chain) }),
  }, async ({ mounted, writes }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const body = await unfoldGroup(mounted, 'quality')
    const pick = body.querySelector('.superworker-cfgrow[data-key="node_review_rounds"] select')
    assert.notEqual(pick, null)
    assert.equal(pick.querySelector('option').value, 'inherit', 'the line\'s way off its layer leads the choices')
    assert.equal(pick.value, 'fixed', 'the line\'s own count stands on the fixed choice')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(pick, 'inherit')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['unset-line', 'live-line', 'node_review_rounds']],
      'the inherit choice is the way off the line\'s layer, spent on the line\'s own entry')
  })
})
