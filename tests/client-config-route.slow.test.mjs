/* The route row, on the built panel: the model is the two-row drilldown picker over the host's
 * live catalogue — the trigger reads the route in force (or the follow word when the chain states
 * nothing), the model list is grouped by provider in the host's order, the value is the route the
 * engine carries, and the label is the provider's own name for the model. A pick states this
 * host's one entry (never the whole merged map the reading carried), and the follow choice is
 * this host's road off the layer. A route the host no longer advertises keeps a row of its own,
 * spelled as it is stored, so the record in force reads itself instead of silently snapping to a
 * catalogue pick.
 *
 * The fixtures and the door are `tests/config-picker.helpers.mjs`'s, shared by the
 * `client-config-*` theme files this family was split into.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so
 * `npm test` holds this file out of the fast lane (the `.slow.test.mjs` suffix) and
 * `SW_SLOW=1 npm test` is the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-config-route.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { unfoldGroup, openSettings, rowOf, press, word } from './config-picker.helpers.mjs'

/* ── The route row: the host's live catalogue, drawn as the drilldown picker ─────────────────── */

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
    await unfoldGroup(mounted, 'work')
    const row = rowOf(mounted, 'model')
    assert.notEqual(row, null, 'the route is a row on the project page: the project layer can state it')
    assert.equal(row.querySelector('select'), null, 'the route draws as the drilldown picker, not a native select')
    const trigger = row.querySelector('.superworker-mdlg-trigger')
    assert.notEqual(trigger, null)
    assert.equal(trigger.textContent, word('config.model.host-default'),
      'an unstated reading reads the follow word, and nothing else')

    await press(mounted, trigger)
    const menu = mounted.window.document.getElementById(trigger.getAttribute('aria-controls'))
    assert.equal(menu.hidden, false, 'the trigger opens the layer')
    await press(mounted, menu.querySelector('.superworker-mdlg-entry[data-kind="model"]'))
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    assert.equal(rows[0].textContent, word('config.model.host-default'), 'the follow choice leads the list')
    assert.deepEqual(
      [...menu.querySelectorAll('.superworker-mdlg-group')].map((group) => group.textContent),
      ['Z.ai', 'Google'],
      'one group per provider, in the host\'s order')
    assert.deepEqual(rows.slice(1).map((row) => [row.textContent, row.title]), [
      ['GLM-5.4', 'zai/glm-5.4'],
      ['Flash-Lite Latest (free tier)', 'google/flash'],
    ], 'the value is the route the engine carries; the label is the provider\'s own name for the model')

    await press(mounted, rows.find((row) => row.textContent === 'GLM-5.4'))
    await mounted.settle()
    /* The pick states this host's entry and only that entry: the engine lays it onto the layer's own
     * cell host by host, so an entry this layer already held for another host survives and one it never
     * held keeps following the layer below. Sending the whole merged map back would freeze every
     * inherited entry here. */
    assert.deepEqual(writes, [['set', 'model', '{"dsh":"zai/glm-5.4"}']],
      'the pick writes this host\'s one entry, never the whole map it read')
    assert.equal(mounted.window.document.getElementById(trigger.getAttribute('aria-controls')).hidden, true, 'the pick closes the layer')
  })
})

test('a route the host no longer advertises keeps its own row, and choosing the follow one takes the entry off', { skip: bundleSkip }, async () => {
  await openSettings({ project: routeReading('open-design/retired-model') }, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'work')
    const trigger = rowOf(mounted, 'model').querySelector('.superworker-mdlg-trigger')
    assert.equal(trigger.textContent, 'open-design/retired-model', 'the record is the truth, so the route in force reads itself')
    assert.equal(trigger.title, 'open-design/retired-model', 'the whole route stays readable on the trigger')

    await press(mounted, trigger)
    const menu = mounted.window.document.getElementById(trigger.getAttribute('aria-controls'))
    await press(mounted, menu.querySelector('.superworker-mdlg-entry[data-kind="model"]'))
    const rows = [...menu.querySelectorAll('.superworker-mdlg-row')]
    const extra = rows.find((row) => row.textContent === 'open-design/retired-model')
    assert.notEqual(extra, undefined, 'a route the catalogue dropped becomes a row of its own, never a silent snap')
    assert.equal(extra.title, 'open-design/retired-model', 'with no name to show, the route stands as it is spelled')

    await press(mounted, rows[0])
    await mounted.settle()
    /* The follow choice takes *this host's* entry off, so the write names the host: dropping the whole
     * cell would erase the routes this layer states for other harnesses. */
    assert.deepEqual(writes, [['unset', 'model', 'dsh']], 'the follow choice is this host\'s road off this layer')
  })
})
