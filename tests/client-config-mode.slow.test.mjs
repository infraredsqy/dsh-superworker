/* The growing settings page's interactive parts, on the built panel: the project work-mode panel
 * (preview, cancel, Escape, apply, independent / controlled adjustments and their revert presses),
 * the row-level failure road (a refused write keeps its typed draft, says what still stands in
 * force, and offers retry and discard), a preset write that fails (the panel says so and the rows
 * open on their drafts), the tools (search, custom-only, the empty state and its show-all press)
 * and per-target state, and the line page's node locator (search, empty, and opening the node in
 * the map's inspector).
 *
 * The pane's reads and writes are stubbed at the port; the panel's words come off the locale table.
 *
 *   SW_SLOW=1 node --test tests/client-config-mode.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { type } from './helpers/client-interact.mjs'
import { estimateTokenFootprint } from '../src/client/shared/token-footprint.ts'
import { PANEL_PREF_DEFAULTS } from '../src/client/seams/prefs.ts'
import {
  chain,
  countOf,
  drain,
  entry,
  enter,
  groupOf,
  openSettings,
  pane,
  press,
  projectReading,
  rowOf,
  scopeButton,
  unfoldGroup,
  word,
} from './config-picker.helpers.mjs'

const errorText = (value) => word('config.save.error').replace('{value}', value)

/* ── The work-mode panel: preview, cancel, Escape, apply ─────────────────────────────────────── */

test('the mode panel previews general: relative usage, changes, cancel and Escape; apply writes the plan', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    const mode = () => pane(mounted).querySelector('.superworker-cfgmode')
    assert.equal(mode().getAttribute('data-mode'), 'code', 'the fixture project reads as the code mode')
    assert.equal(mode().querySelector('.superworker-cfgmode-card.is-code').classList.contains('is-picked'), true)
    assert.equal(countOf(mode(), '.superworker-cfgmode-preview'), 0, 'no preview stands before a choice')
    assert.deepEqual(writes, [], 'reading the mode writes nothing')

    await press(mounted, mode().querySelector('.superworker-cfgmode-card.is-general'))
    const preview = () => pane(mounted).querySelector('.superworker-cfgmode-preview')
    assert.notEqual(preview(), null, 'choosing another mode opens the preview')
    assert.equal(mode().classList.contains('is-previewing'), true)
    assert.equal(mode().querySelector('.superworker-cfgmode-badge')?.textContent,
      word('config.mode.preview.badge').replace('{preset}', word('common.preset.general')),
      'the badge names the previewed preset')
    assert.deepEqual([...preview().querySelectorAll('.superworker-cfgmode-change-name')].map((one) => one.textContent),
      [word('config.row.code.name'), word('config.row.node_review_rounds.name'), word('config.row.worktree_mode.name')],
      'the preview lists the three controlled changes in table order')
    assert.ok(preview().querySelector('.superworker-cfgmode-preview-summary').textContent.includes('3'),
      'the summary names how many changes apply')
    assert.ok(preview().querySelector('.superworker-cfgmode-preview-summary').textContent.includes('0'),
      'and how many independent overrides stay untouched')
    assert.deepEqual(writes, [], 'previewing writes nothing')

    const active = estimateTokenFootprint(PANEL_PREF_DEFAULTS.disabledPlugins, projectReading().entries)
    const projected = estimateTokenFootprint(PANEL_PREF_DEFAULTS.disabledPlugins, {
      ...projectReading().entries,
      code: { ...projectReading().entries.code, value: 'off' },
      node_review_rounds: { ...projectReading().entries.node_review_rounds, value: '0' },
      worktree_mode: { ...projectReading().entries.worktree_mode, value: 'off' },
    })
    const meter = mode().querySelector('.superworker-cfgmeter')
    assert.equal(meter.getAttribute('data-level'), String(projected.level), 'the relative-usage meter shows the projected level')
    assert.equal(meter.querySelector('.superworker-cfgmeter-level')?.textContent,
      word(`settings.token.level.${projected.level}`))
    if (active.level !== projected.level) {
      assert.equal(meter.querySelector('.superworker-cfgmeter-prev')?.textContent, word(`settings.token.level.${active.level}`),
        'the meter keeps the level in force beside the projected one')
    }

    await press(mounted, preview().querySelector('.superworker-cfgmode-btn:not(.is-primary)'))
    assert.equal(preview(), null, 'cancel drops the preview')
    assert.deepEqual(writes, [], 'cancel writes nothing')

    await press(mounted, mode().querySelector('.superworker-cfgmode-card.is-general'))
    assert.notEqual(preview(), null)
    await mounted.act(async () => {
      mounted.window.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(preview(), null, 'Escape drops the preview')
    assert.deepEqual(writes, [], 'Escape writes nothing')

    await press(mounted, mode().querySelector('.superworker-cfgmode-card.is-general'))
    await press(mounted, pane(mounted).querySelector('.superworker-cfgmode-btn.is-primary'))
    assert.deepEqual(writes, [
      ['set', 'code', 'off'],
      ['set', 'node_review_rounds', '0'],
      ['set', 'worktree_mode', 'off'],
    ], 'apply writes exactly the preset-controlled targets, nothing beside them')
    assert.equal(pane(mounted).querySelector('.superworker-cfgmode-preview'), null, 'the preview closes once applied')
  })
})

test('the adjustment list names controlled deviations and independent overrides, and each revert press writes the right key', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({
      node_review_rounds: entry('2', 'project', chain),
      parallel: entry('5', 'project', chain),
    }),
  }, async ({ mounted, writes }) => {
    const mode = () => pane(mounted).querySelector('.superworker-cfgmode')
    assert.equal(mode().getAttribute('data-mode'), 'custom', 'a deviation from both presets reads as custom')
    assert.equal(mode().querySelector('.superworker-cfgmode-badge')?.textContent, word('settings.preset.custom'))
    const delta = mode().querySelector('.superworker-cfgmode-delta')
    assert.notEqual(delta, null, 'the deviations and overrides are one press away')
    assert.ok(delta.textContent.includes(word('settings.preset.adjustments').replace('{count}', '2')))
    assert.equal(pane(mounted).querySelector('.superworker-cfgdelta'), null, 'the list is folded until asked')

    await press(mounted, delta)
    const list = pane(mounted).querySelector('.superworker-cfgdelta')
    assert.notEqual(list, null, 'the press opens the adjustment list')
    assert.deepEqual([...list.querySelectorAll('.superworker-cfgdelta-row')].map((one) => one.getAttribute('data-key')),
      ['node_review_rounds', 'parallel'], 'controlled deviations lead, independent overrides follow')
    const roundsRow = list.querySelector('.superworker-cfgdelta-row[data-key="node_review_rounds"]')
    assert.equal(roundsRow.querySelector('strong').textContent, word('config.unlimited'),
      'the controlled row compares the current value with the basis target')

    await press(mounted, roundsRow.querySelector('.superworker-cfgdelta-revert'))
    assert.deepEqual(writes, [['set', 'node_review_rounds', 'unlimited']],
      'reverting a controlled row writes the basis target')
    const parallelRow = pane(mounted).querySelector('.superworker-cfgdelta-row[data-key="parallel"]')
    await press(mounted, parallelRow.querySelector('.superworker-cfgdelta-revert'))
    assert.deepEqual(writes, [['set', 'node_review_rounds', 'unlimited'], ['unset', 'parallel']],
      'reverting an independent override drops the project entry')
  })
})

/* ── A failed field write: draft kept, retry, discard ─────────────────────────────────────────── */

test('a refused row write keeps the typed draft, says what still stands in force, and retry or discard clears it', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'work')
    const row = () => rowOf(mounted, 'parallel')
    const box = () => row().querySelector('.superworker-numword')
    let refuse = true
    mounted.port.setConfig = async (_session, _root, key, value) => {
      writes.push(['set', key, value])
      return refuse ? { ok: false, code: 'config-write-failed' } : { ok: true, text: '' }
    }

    await type(mounted, box(), '7')
    await enter(mounted, box())
    await drain(mounted, 6)
    const failed = row().querySelector('.superworker-cfgfail')
    assert.notEqual(failed, null, 'the failed row says so in the row itself')
    assert.equal(failed.getAttribute('role'), 'alert')
    assert.equal(failed.querySelector('.superworker-cfgfail-text').textContent, errorText('1'),
      'the sentence names the value that still stands in force')
    assert.equal(box().value, '7', 'the typed draft stays in the box')
    assert.equal(row().querySelector('.superworker-cfgsource')?.textContent, word('config.save.unsaved'))
    assert.deepEqual(writes, [['set', 'parallel', '7']])

    refuse = false
    await press(mounted, failed.querySelector('.superworker-cfgpreset'))
    await drain(mounted, 6)
    assert.deepEqual(writes, [['set', 'parallel', '7'], ['set', 'parallel', '7']],
      'retry sends the same typed value again')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-cfgfail'), null, 'a landed retry clears the sentence')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numword').value, '1',
      'the confirmed reading paints the box again')

    refuse = true
    await type(mounted, rowOf(mounted, 'parallel').querySelector('.superworker-numword'), '8')
    await enter(mounted, rowOf(mounted, 'parallel').querySelector('.superworker-numword'))
    await drain(mounted, 6)
    const again = rowOf(mounted, 'parallel').querySelector('.superworker-cfgfail')
    assert.notEqual(again, null, 'a second refused write says so again')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numword').value, '8')
    await press(mounted, again.querySelector('.superworker-cfgreset'))
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-cfgfail'), null, 'discard clears the sentence')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numword').value, '1',
      'discard puts the reading\'s copy back')
  })
})

test('a refused preset write raises the mode error and leaves the failing rows open with their drafts', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    mounted.port.setConfig = async (_session, _root, key, value) => {
      writes.push(['set', key, value])
      return { ok: false, code: 'config-write-failed' }
    }
    const mode = () => pane(mounted).querySelector('.superworker-cfgmode')
    await press(mounted, mode().querySelector('.superworker-cfgmode-card.is-general'))
    await press(mounted, pane(mounted).querySelector('.superworker-cfgmode-btn.is-primary'))
    await drain(mounted, 8)

    const error = pane(mounted).querySelector('.superworker-cfgmode-error')
    assert.notEqual(error, null, 'the mode panel states that the preset did not save')
    assert.equal(error.getAttribute('role'), 'alert')
    assert.equal(error.textContent, word('settings.preset.error'))
    assert.equal(mode().getAttribute('data-mode'), 'code', 'the reading in force still names the mode')
    assert.equal(pane(mounted).querySelectorAll('.superworker-cfgfail').length, 3,
      'all three refused controlled fields keep a failure sentence')
    const codeRow = rowOf(mounted, 'code')
    assert.notEqual(codeRow, null, 'the group holding a failed field opens by itself')
    const failure = codeRow.querySelector('.superworker-cfgfail[data-failure="code"]')
    assert.notEqual(failure, null)
    assert.equal(failure.querySelector('.superworker-cfgfail-text').textContent, errorText(word('config.value.on')),
      'the toggle says the old on-state is still what stands')
    assert.equal(codeRow.querySelector('.superworker-cfgswitch').getAttribute('aria-checked'), 'false',
      'the draft paints the unchecked state it tried to save')

    mounted.port.setConfig = async (_session, _root, key, value) => {
      writes.push(['set', key, value])
      return { ok: true, text: '' }
    }
    await press(mounted, failure.querySelector('.superworker-cfgpreset'))
    await drain(mounted, 8)
    assert.deepEqual(writes.slice(-1), [['set', 'code', 'off']], 'retry sends the preset value again')
    assert.equal(rowOf(mounted, 'code').querySelector('.superworker-cfgfail'), null, 'the retried field clears')
    assert.notEqual(pane(mounted).querySelectorAll('.superworker-cfgmode-error').length, 0,
      'the other refused keys still stand in the mode error')
  })
})

test('a failed draft survives switching to a line and back to the project', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'work')
    mounted.port.setConfig = async (_session, _root, key, value) => {
      writes.push(['set', key, value])
      return { ok: false, code: 'config-write-failed' }
    }
    await type(mounted, rowOf(mounted, 'parallel').querySelector('.superworker-numword'), '7')
    await enter(mounted, rowOf(mounted, 'parallel').querySelector('.superworker-numword'))
    await drain(mounted, 6)
    assert.notEqual(rowOf(mounted, 'parallel').querySelector('.superworker-cfgfail'), null)

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(countOf(pane(mounted), '.superworker-cfgfail'), 0, 'the line page carries no project failure sentence')
    await press(mounted, scopeButton(mounted, word('config.scope.project')))
    const kept = rowOf(mounted, 'parallel')
    assert.notEqual(kept.querySelector('.superworker-cfgfail'), null, 'the failed project row says so again on return')
    assert.equal(kept.querySelector('.superworker-numword').value, '7', 'the unaccepted draft is still in its box')
  })
})

/* ── The tools: search, custom-only, empty state, and per-target memory ──────────────────────── */

test('search filters the groups and forces them open; custom-only shows only own-layer rows; an empty result offers show-all', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({ parallel: entry('4', 'project', chain) }),
  }, async ({ mounted }) => {
    const groups = () => [...pane(mounted).querySelectorAll('.superworker-cfggroup')]
    const rows = () => [...pane(mounted).querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key)
    const search = pane(mounted).querySelector('.superworker-cfgsearch input')
    assert.notEqual(search, null)

    await type(mounted, search, 'parallel')
    await mounted.settle()
    assert.deepEqual(groups().map((group) => group.dataset.group), ['work'], 'only the group holding a match is drawn')
    assert.deepEqual(rows(), ['parallel'], 'the group shows only the matching row')
    assert.equal(groupOf(mounted, 'work').querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'true',
      'a filter forces the surviving group open')

    await press(mounted, pane(mounted).querySelector('.superworker-cfgsearch-clear'))
    assert.equal(pane(mounted).querySelector('.superworker-cfgsearch input').value, '')
    assert.equal(groups().length, 6, 'clearing the term brings every group back')
    assert.equal(groups().every((group) => group.querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded') === 'false'), true,
      'with the search gone the groups fold back to their own state')

    await press(mounted, pane(mounted).querySelector('.superworker-cfgonly'))
    assert.equal(pane(mounted).querySelector('.superworker-cfgonly').getAttribute('aria-pressed'), 'true')
    assert.deepEqual(groups().map((group) => group.dataset.group), ['work'])
    assert.deepEqual(rows(), ['parallel'], 'the only own-layer row remains')

    await type(mounted, pane(mounted).querySelector('.superworker-cfgsearch input'), 'no such setting')
    await mounted.settle()
    assert.equal(groups().length, 0)
    const empty = pane(mounted).querySelector('.superworker-cfgempty')
    assert.notEqual(empty, null, 'an empty filter says so instead of drawing an empty list')
    const reset = empty.querySelector('.superworker-cfgpreset')
    assert.equal(reset.textContent, word('config.tools.all'))
    await press(mounted, reset)
    assert.equal(pane(mounted).querySelector('.superworker-cfgsearch input').value, '')
    assert.equal(pane(mounted).querySelector('.superworker-cfgonly').getAttribute('aria-pressed'), 'false')
    assert.equal(groups().length, 6, 'show-all clears both the term and the custom-only filter')
  })
})

test('each target keeps its own search, folds and custom-only state across scope switches', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    const search = () => pane(mounted).querySelector('.superworker-cfgsearch input')
    await type(mounted, pane(mounted).querySelector('.superworker-cfgsearch input'), 'parallel')
    await mounted.settle()
    assert.deepEqual([...pane(mounted).querySelectorAll('.superworker-cfggroup')].map((group) => group.dataset.group), ['work'])

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(search().value, '', 'the line target starts with its own empty search')
    assert.equal(pane(mounted).querySelectorAll('.superworker-cfggroup').length, 6, 'the line target shows all its groups')
    await type(mounted, pane(mounted).querySelector('.superworker-cfgsearch input'), 'model')
    await mounted.settle()
    assert.deepEqual([...pane(mounted).querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key), ['model'])

    await press(mounted, pane(mounted).querySelector('.superworker-cfgsearch-clear'))
    await unfoldGroup(mounted, 'pool')
    assert.equal(groupOf(mounted, 'pool').querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'true')

    await press(mounted, scopeButton(mounted, word('config.scope.project')))
    assert.equal(search().value, 'parallel', 'the project target still holds its own search')
    await press(mounted, pane(mounted).querySelector('.superworker-cfgsearch-clear'))
    await unfoldGroup(mounted, 'code')

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(search().value, '', 'the line target returns with the search it left empty')
    assert.equal(groupOf(mounted, 'pool').querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'true',
      'the line target keeps its open pool group')
    assert.equal(groupOf(mounted, 'work').querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'true',
      'and its default-open work group')

    await press(mounted, scopeButton(mounted, word('config.scope.project')))
    assert.equal(groupOf(mounted, 'code').querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'true',
      'the project target keeps its open code group')
  })
})

/* ── The line node locator ───────────────────────────────────────────────────────────────────── */

test('the line page locates its own nodes: search filters them, an empty search says so, and a hit opens the map inspector', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const box = pane(mounted).querySelector('.superworker-cfgnodebox')
    assert.notEqual(box, null, 'the line page carries its node locator')
    const input = box.querySelector('.superworker-cfgnodesearch-input')
    assert.notEqual(input, null)

    await type(mounted, input, 'n2')
    await mounted.settle()
    assert.equal(pane(mounted).querySelector('.superworker-cfgnodesearch-item'), null,
      'a node another line owns is not offered as this line\'s')
    assert.equal(pane(mounted).querySelector('.superworker-cfgnodesearch-empty')?.textContent,
      word('config.line.nodes.empty'), 'an empty match says so')

    await type(mounted, input, 'n1')
    await mounted.settle()
    const hit = pane(mounted).querySelector('.superworker-cfgnodesearch-item[data-node-id="n1"]')
    assert.notEqual(hit, null, 'the node this line owns is found by id')
    await press(mounted, hit)
    await mounted.settle()
    const panel = mounted.container.querySelector('#pane-nodes aside.superworker-inspector')
    assert.notEqual(panel, null, 'picking the node opens the map inspector')
    assert.equal(panel.getAttribute('data-node-id'), 'n1', 'the inspector stands on the picked node')
    assert.notEqual(mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="n1"]'), null,
      'the map is on the node\'s cell')
  })
})
