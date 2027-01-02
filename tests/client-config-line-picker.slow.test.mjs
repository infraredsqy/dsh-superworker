/* The line picker, on the built panel: the lens pill in the scope band is the one "which line"
 * control the rest of the panel answers through — no bare-id native select anywhere. The pill
 * names the picked line the record's way with the state word beside it; a press opens one list
 * that groups the whole record (the work's lines in record order, the delivered line after, each
 * group labelled); a pick closes the list, renames the pill and re-reads the line. A record with
 * only work lines stands unlabelled — one reading needs no header.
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
 *   SW_SLOW=1 node --test tests/client-config-line-picker.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { configRecord, countOf, openSettings, pane, press, scopeButton, word } from './config-picker.helpers.mjs'

/* ── The line picker: the lens pill the rest of the panel answers "which line" through ────────── */

test('the line picker is the line pill: the pill names the line, the list groups the record, a pick re-reads that line', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, lineReads }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(countOf(pane(mounted), '.superworker-cfgband select'), 0,
      'the band carries no bare-id native select')
    const pill = pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pill')
    assert.notEqual(pill, null, 'the picker is the line pill')
    assert.equal(countOf(pane(mounted), '.superworker-lens-pill'), 0, 'the old lens pill is gone')
    assert.ok(pill.textContent.includes('让角色动画的分段参数经得起看'), 'the pill names the picked line by its record title')
    assert.equal(pane(mounted).querySelector('.superworker-cfgband .superworker-linehead-state').textContent, word('config.line.state.running'),
      'the state word stands beside the pill')

    await press(mounted, pill)
    const pop = pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pop')
    assert.notEqual(pop, null, 'the press opens the list')
    assert.notEqual(pop.querySelector('.superworker-cfgline-search'), null, 'the list leads with its search box')
    const rows = [...pop.querySelectorAll('.superworker-cfgline-item')]
    assert.deepEqual(rows.map((one) => one.getAttribute('data-cycle')), ['live-line', 'rest-line', 'done-line'],
      'the work\'s lines lead in record order, the delivered line follows')
    const labels = [...pop.querySelectorAll('.superworker-cfgline-group')].map((one) => one.textContent)
    assert.deepEqual(labels, [word('config.line.group.open'), word('config.line.group.archived')], 'two readings stand in one list, so both groups are labelled')

    await press(mounted, rows[2])
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-cfgline-pop'), 0, 'the list closed with the pick')
    assert.ok(pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pill').textContent.includes('AI 模型娘桌面打工小屋主线工程'),
      'the pill names the line now in hand')
    assert.deepEqual(lineReads, ['live-line', 'done-line'], 'the newly picked line was read')
  })
})

test('a record with only work lines: the list stands unlabelled — one reading needs no header', { skip: bundleSkip }, async () => {
  /* The delivered line leaves the record: its cell goes adrift (no other line owns it), and the
   * two survivors are both in play. */
  const trimmed = configRecord()
  const state = JSON.parse(trimmed['.superworker/state.json'])
  state.cycles = state.cycles.filter((one) => one.id !== 'done-line')
  trimmed['.superworker/state.json'] = json(state)
  await openSettings({ record: trimmed }, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    await press(mounted, pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pill'))
    const pop = pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pop')
    assert.equal(pop.querySelectorAll('.superworker-cfgline-group').length, 0,
      'a lone group is the list\'s own shape; a header over it would say what the list already shows')
    assert.equal(pop.querySelectorAll('.superworker-cfgline-item').length, 2, 'every line still a row')
  })
})

test('the line picker filters by title or id, says so when nothing matches, and closes on Escape', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    await press(mounted, pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pill'))
    const input = pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-search')
    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(input, 'rest-line')
      input.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
    })
    await mounted.settle()
    const kept = [...pane(mounted).querySelectorAll('.superworker-cfgband .superworker-cfgline-item')]
    assert.deepEqual(kept.map((one) => one.dataset.cycle), ['rest-line'], 'the search keeps the matching line only')

    await mounted.act(async () => {
      setValue.call(input, 'no such line')
      input.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
    })
    await mounted.settle()
    assert.equal(countOf(pane(mounted), '.superworker-cfgline-item'), 0)
    assert.equal(pane(mounted).querySelector('.superworker-cfgline-empty')?.textContent, word('config.line.pick.empty'),
      'an empty search says no pipeline matches')

    await mounted.act(async () => {
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(countOf(pane(mounted), '.superworker-cfgline-pop'), 0, 'Escape closes the list')
    assert.equal(mounted.window.document.activeElement, pane(mounted).querySelector('.superworker-cfgline-pill'),
      'focus returns to the pill')
  })
})
