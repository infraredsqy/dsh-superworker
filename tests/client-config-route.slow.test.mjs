/* The route row, on the built panel: the model is a picker over the host's live catalogue, grouped
 * by provider in the host's order — the value is the route the engine carries, the label is the
 * provider's own name for the model, and an unstated reading stands on the empty choice. A pick
 * states this host's one entry (never the whole merged map the reading carried), and the empty
 * choice is this host's road off the layer. A route the host no longer advertises keeps an option
 * of its own, spelled as it is stored, so the record in force selects itself instead of silently
 * snapping to a catalogue pick.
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
 *   SW_SLOW=1 node --test tests/client-config-route.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { openSettings, rowOf, word } from './config-picker.helpers.mjs'

/* ── The route row: the host's live catalogue, drawn as a grouped picker ─────────────────────── */

const routeReading = (route, layer = 'project') => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  routes: [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite Latest (free tier)', providerName: 'Google' },
  ],
  /* A route is stored per host, so the cell is a table: this host's entry, and the layer that stated it. */
  entries: {
    model: route === null
      ? { value: null, layer: 'builtin', layers: ['cycle', 'project'] }
      : { value: { dsh: route }, layer, sources: { dsh: layer }, layers: ['cycle', 'project'] },
  },
})

test('the project route row offers the host catalogue, grouped by provider, and writes the route back', { skip: bundleSkip }, async () => {
  await openSettings({ project: routeReading(null) }, async ({ mounted, writes }) => {
    const row = rowOf(mounted, 'model')
    assert.notEqual(row, null, 'the route is a row on the project page: the project layer can state it')
    const select = row.querySelector('select')
    assert.notEqual(select, null, 'the route draws as a picker, so no route has to be typed')
    assert.equal(select.value, '', 'an unstated reading stands on the empty choice, and on nothing else')
    const groups = [...select.querySelectorAll('optgroup')]
    assert.deepEqual(groups.map((group) => group.getAttribute('label')), ['Z.ai', 'Google'],
      'one group per provider, in the host\'s order')
    const options = [...select.querySelectorAll('option')].map((option) => [option.value, option.textContent])
    assert.deepEqual(options, [
      ['', word('config.model.host-default')],
      ['zai/glm-5.4', 'GLM-5.4'],
      ['google/flash', 'Flash-Lite Latest (free tier)'],
    ], 'the value is the route the engine carries; the label is the provider\'s own name for the model')

    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(select, 'zai/glm-5.4')
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    /* The pick states this host's entry and only that entry: the engine lays it onto the layer's own
     * cell host by host, so an entry this layer already held for another host survives and one it never
     * held keeps following the layer below. Sending the whole merged map back would freeze every
     * inherited entry here. */
    assert.deepEqual(writes, [['set', 'model', '{"dsh":"zai/glm-5.4"}']],
      'the pick writes this host\'s one entry, never the whole map it read')
  })
})

test('a route the host no longer advertises keeps its own option, and choosing the empty one takes the entry off', { skip: bundleSkip }, async () => {
  await openSettings({ project: routeReading('open-design/retired-model') }, async ({ mounted, writes }) => {
    const select = rowOf(mounted, 'model').querySelector('select')
    assert.equal(select.value, 'open-design/retired-model', 'the record is the truth, so the route in force selects itself')
    const extra = [...select.querySelectorAll('option')].find((option) => option.value === 'open-design/retired-model')
    assert.notEqual(extra, undefined, 'a route the catalogue dropped becomes an option of its own, never a silent snap')
    assert.equal(extra.textContent, 'open-design/retired-model', 'with no name to show, the route stands as it is spelled')

    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(select, '')
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    /* The empty choice takes *this host's* entry off, so the write names the host: dropping the whole
     * cell would erase the routes this layer states for other harnesses. */
    assert.deepEqual(writes, [['unset', 'model', 'dsh']], 'the empty choice is this host\'s road off this layer')
  })
})
