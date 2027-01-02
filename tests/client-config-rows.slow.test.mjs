/* The settings rows' write roads, on the built panel: a row locks until its read-back (pending
 * takes neither native focus nor the keyboard's, a second commit mid-flight is ignored, a hidden
 * pane spends no confirming read and the return runs it); the current layer's override ink with
 * the reset that writes the entry off (the project's says so in the dictionary's word, the line's
 * names what it restores and lands on the picked line's layer); the joined hands on whole-number
 * rows (one press, one whole step, the floor for an unset box, none on the two plain rows); the
 * midedit nail — a word typed into one row's box survives another row's write and the re-read
 * that write lands; the retired line-kind subscription that no row spells any more; and the
 * empty boxes that say whose value they show (the line's limit row says inherited, an ordinary
 * number row and the project page keep the dictionary's unset).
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
 *   SW_SLOW=1 node --test tests/client-config-rows.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { type } from './helpers/client-interact.mjs'
import { chain, countOf, drain, entry, enter, lineReading, openSettings, pane, press, projectReading, rowOf, scopeButton, unfoldGroup, wide, word } from './config-picker.helpers.mjs'

/* ── A row locks until its read-back ────────────────────────────────────────────────────────── */

test('a config row locks until its read-back, keeps focus, ignores a second commit, and survives the pane being hidden', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    const writes = []
    let releaseWrite
    let releaseRead
    let reads = 0
    mounted.port.setConfig = (...args) => {
      writes.push(args)
      return new Promise((resolve) => { releaseWrite = resolve })
    }
    mounted.port.readConfig = () => {
      reads += 1
      return new Promise((resolve) => { releaseRead = resolve })
    }

    await unfoldGroup(mounted, 'work')
    const row = rowOf(mounted, 'parallel')
    const input = row.querySelector('.superworker-numword')
    input.focus()
    await type(mounted, input, '2')
    await enter(mounted, input)
    assert.equal(writes.length, 1, 'the commit issues one write')
    assert.equal(rowOf(mounted, 'parallel').classList.contains('is-pending'), true, 'the row is pending')
    assert.equal(input.getAttribute('aria-disabled'), 'true')
    assert.equal(input.disabled, false, 'pending does not take native focus away')
    assert.equal(mounted.window.document.activeElement, input, 'the box keeps keyboard focus')

    await mounted.act(async () => {
      input.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(writes.length, 1, 'a second commit while pending is ignored')

    assert.notEqual(await mounted.openView('pane-overview'), undefined, 'the reader leaves the config pane')
    await mounted.act(async () => {
      releaseWrite({ ok: true, text: '' })
      await Promise.resolve()
    })
    await drain(mounted)
    assert.equal(reads, 0, 'a hidden pane does not spend a read to confirm')

    assert.notEqual(await mounted.openView('pane-config'), undefined, 'the reader comes back')
    await drain(mounted)
    assert.equal(reads, 1, 'coming back runs the post-write read')
    assert.equal(rowOf(mounted, 'parallel').classList.contains('is-pending'), true,
      'the row stays locked until that read lands')

    await mounted.act(async () => {
      releaseRead(projectReading({ parallel: entry('2', 'project', chain) }))
      await Promise.resolve()
    })
    await drain(mounted)
    assert.equal(rowOf(mounted, 'parallel').classList.contains('is-pending'), false,
      'the read-back releases the row')
    const settled = rowOf(mounted, 'parallel').querySelector('.superworker-numword')
    assert.equal(settled.getAttribute('aria-disabled'), null)
    assert.equal(settled.value, '2', 'the confirmed reading paints the new value')
  })
})

/* ── The current layer: the override ink and the plain text way off ─────────────────────────── */

test('a project value on the project layer takes the link ink and a reset that writes the entry off', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({ max_agents: entry('1', 'project', wide) }),
  }, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'work')
    const row = rowOf(mounted, 'max_agents')
    assert.equal(row.hasAttribute('data-override'), true, 'the row says it lives on this layer')
    assert.equal(row.querySelector('.superworker-setlabel').classList.contains('is-override'), true,
      'and its name wears the override ink')
    const reset = row.querySelector('.superworker-cfgreset')
    assert.notEqual(reset, null, 'the way off this layer stands beside the control')
    assert.equal(reset.textContent, word('config.action.reset'))
    await press(mounted, reset)
    assert.deepEqual(writes, [['unset', 'max_agents']], 'the press drops the project entry, not a value it will rewrite')

    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-cfgreset'), null,
      'a value inherited from below carries no reset: this page does not own it')
  })
})

test('a line value on the line layer takes the link ink and an inherit-restore that writes the line entry off', { skip: bundleSkip }, async () => {
  await openSettings({ line: lineReading({ parallel: entry('4', 'cycle', chain) }) }, async ({ mounted, writes }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const row = rowOf(mounted, 'parallel')
    assert.equal(row.hasAttribute('data-override'), true)
    const reset = row.querySelector('.superworker-cfgreset')
    assert.equal(reset.textContent, word('config.action.inherit'), 'the line says what its reset restores')
    await press(mounted, reset)
    assert.deepEqual(writes, [['unset-line', 'live-line', 'parallel']], 'the press lands on the picked line\'s layer')
  })
})

/* ── The stepped box: hands on the whole-number rows, none on the two that stay plain ────────── */

test('a whole-number row draws the joined hands, a press writes one whole step at once, and the seconds row draws none', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({ parallel: entry('2', 'builtin', chain) }),
  }, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'work')
    const row = rowOf(mounted, 'parallel')
    const box = row.querySelector('.superworker-numword')
    assert.notEqual(box, null, 'the word stands inside the group, not as a bare count box')
    const hands = row.querySelectorAll('.superworker-numstep > button')
    assert.equal(hands.length, 2, 'a minus and a plus flank the word')

    await press(mounted, hands[1])
    assert.deepEqual(writes, [['set', 'parallel', '3']], 'the plus takes one whole step up from the box and writes at once')

    /* Between the presses the box swaps back to the re-read copy (the stubbed record still says 2),
     * so the minus steps from the box's own value as it stands: 2 steps down to 1. */
    await press(mounted, hands[0])
    assert.deepEqual(writes, [['set', 'parallel', '3'], ['set', 'parallel', '1']],
      'the minus takes one whole step down from the box as it stands')

    /* An empty box lands on the row's floor (the native box's own habit): the unset pool weight
     * threshold's floor is 1, so either hand writes 1 — a value, not the unset it stood at. */
    await unfoldGroup(mounted, 'pool')
    const unsetRow = rowOf(mounted, 'issue_pool_weight_limit')
    const unsetBox = unsetRow.querySelector('.superworker-numword')
    assert.equal(unsetBox.value, '', 'the row stands unset before the press')
    await press(mounted, unsetRow.querySelector('.superworker-numstep > button'))
    assert.deepEqual(writes.slice(-1), [['set', 'issue_pool_weight_limit', '1']], 'the press lands on the floor')

    /* The two rows that draw no hands: the seconds threshold may carry a decimal, and the split
     * threshold is a count a reader types outright. */
    await unfoldGroup(mounted, 'audit')
    const secondsRow = rowOf(mounted, 'test_seconds_limit')
    assert.notEqual(secondsRow.querySelector('.superworker-numin'), null, 'the seconds threshold keeps the plain box')
    assert.equal(secondsRow.querySelector('.superworker-numstep'), null, 'and no hands on it')
    await unfoldGroup(mounted, 'split')
    const splitRow = rowOf(mounted, 'split_line_threshold')
    assert.notEqual(splitRow.querySelector('.superworker-numin'), null, 'the split threshold keeps the plain box too')
    assert.equal(splitRow.querySelector('.superworker-numstep'), null, 'and no hands on it either')
  })
})

/* ── The midedit nail: one row's uncommitted word is not another row's write to wipe ─────────── */

test('a word typed into one row\'s box survives another row\'s write and the re-read that write lands', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'work')
    const box = rowOf(mounted, 'parallel').querySelector('.superworker-numword')
    const other = rowOf(mounted, 'max_agents').querySelector('.superworker-numstep > button:last-child')
    assert.notEqual(other, null, 'the other row carries the joined hands')
    box.focus()
    await type(mounted, box, '7')
    /* The other row's press writes at once, and its read-back lands while this word is still
     * uncommitted — the road a page-wide re-read would take if it could wipe a mid-sentence box. */
    await press(mounted, other)
    await drain(mounted)
    assert.deepEqual(writes, [['set', 'max_agents', '4']], 'the other row\'s press is the only write')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numword').value, '7',
      'the uncommitted word in this box is not the re-read\'s to wipe')
  })
})

/* ── The retired line-kind subscription ─────────────────────────────────────────────────────── */

test('no row draws an applicability note any more', { skip: bundleSkip }, async () => {
  await openSettings({
    line: lineReading({ test_seconds_limit: entry('-', 'builtin', chain) }),
  }, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const body = await unfoldGroup(mounted, 'audit')
    const switchRow = body.querySelector('.superworker-cfgrow[data-key="test_audit"]')
    assert.notEqual(switchRow, null, 'the switch is still a line statement')
    assert.equal(countOf(pane(mounted), '.superworker-cfgrownote'), 0,
      'the applicability note is gone with the subscription it spelled')
  })
})

test('a line\'s limit row names the inherited layer in its empty box, while an ordinary line number row and the project page keep the unset word', { skip: bundleSkip }, async () => {
  await openSettings({ line: lineReading({ parallel: entry('-', 'builtin', chain) }) }, async ({ mounted }) => {
    /* The project page's own limit rows inherit the factory's "unset": nothing sits below the
     * project layer, so the placeholder is the dictionary's own word. */
    const projectBody = await unfoldGroup(mounted, 'audit')
    assert.equal(projectBody.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"] .superworker-numin').getAttribute('placeholder'),
      word('common.unset'), 'the project page states the limit as unset, not as inherited')

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const lineBody = await unfoldGroup(mounted, 'audit')
    assert.equal(lineBody.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"] .superworker-numin').getAttribute('placeholder'),
      word('config.threshold.inherit'), 'the line\'s limit row says whose value its empty box shows')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numword').getAttribute('placeholder'),
      word('common.unset'), 'an ordinary line number row keeps the dictionary\'s word')
  })
})

/* ── The plugin model rows: the drilldown picker on the plugin cards ─────────────────────────── */

test('the plugin model rows draw the drilldown picker and read and write their own host-keyed entries', { skip: bundleSkip }, async () => {
  const routes = [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite Latest (free tier)', providerName: 'Google' },
  ]
  const project = {
    ...projectReading({
      split_model: entry({ dsh: 'zai/glm-5.4' }, 'project', { sources: { dsh: 'project' }, layers: ['cycle', 'project'] }),
      test_audit_model: entry({ dsh: 'google/flash' }, 'project', { sources: { dsh: 'project' }, layers: ['cycle', 'project'] }),
      issue_pool_model: entry('-', 'builtin', { layers: ['cycle', 'project'] }),
    }),
    routes,
  }
  await openSettings({ project }, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'pool')
    await unfoldGroup(mounted, 'audit')
    await unfoldGroup(mounted, 'split')
    const said = {
      split_model: 'GLM-5.4',
      test_audit_model: 'Flash-Lite Latest (free tier)',
      issue_pool_model: word('config.model.host-default'),
    }
    for (const key of Object.keys(said)) {
      const trigger = pane(mounted).querySelector(`.superworker-cfgrow[data-key="${key}"] .superworker-mdlg-trigger`)
      assert.notEqual(trigger, null, `${key} draws the drilldown picker, not a native select`)
      assert.equal(trigger.textContent, said[key], `${key}'s trigger reads its own held entry`)
    }

    const trigger = pane(mounted).querySelector('.superworker-cfgrow[data-key="split_model"] .superworker-mdlg-trigger')
    await press(mounted, trigger)
    const menu = mounted.window.document.getElementById(trigger.getAttribute('aria-controls'))
    await press(mounted, menu.querySelector('.superworker-mdlg-entry[data-kind="model"]'))
    await press(mounted, [...menu.querySelectorAll('.superworker-mdlg-row')].find((row) => row.textContent === 'Flash-Lite Latest (free tier)'))
    await mounted.settle()
    assert.deepEqual(writes, [['set', 'split_model', '{"dsh":"google/flash"}']],
      'the pick writes the plugin model\'s own host-keyed entry, the row key carrying it')
  })
})
