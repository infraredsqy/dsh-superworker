/* The settings page's gates, on the built panel: the kit's switch (off keeps its row alive while
 * the rows depending on it are gated, and the press writes the project layer and nothing else),
 * the dependency gating that hides an off plugin's limit row, and the preset standing — a project
 * whose preset fields differ from the machine says so in one annotated line with no button, an
 * older project missing its code setting gets the one-press completion bar whose press lands the
 * preset in one backfill call, and the line page carries no standing line at all (the standing is
 * the project door's fact).
 *
 * The pane's reads and writes are stubbed at the port, so a case lays a reading down and judges
 * what grew from it and what a press wrote back; the panel's own words are read off the locale
 * table (`zh[key]`), so the copy can move without this file moving.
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
 *   SW_SLOW=1 node --test tests/client-config-gates.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { chain, countOf, drain, entry, openSettings, pane, press, projectReading, rowOf, scopeButton, unfoldGroup, word } from './config-picker.helpers.mjs'

/* ── The kit's gate: the parent off grays its rows, with the dependency word beside the name ── */

test('the kit off keeps the code switch alive and gates the rows that depend on it', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({ code: entry('off', 'project', chain) }),
  }, async ({ mounted, writes }) => {
    const body = await unfoldGroup(mounted, 'code')
    const offSwitch = rowOf(mounted, 'code').querySelector('.superworker-cfgswitch')
    assert.equal(offSwitch.getAttribute('aria-checked'), 'false')
    assert.equal(offSwitch.closest('fieldset'), null, 'the kit switch itself stays alive')
    for (const key of ['test_tier', 'doc_sync']) {
      const row = rowOf(mounted, key)
      assert.notEqual(row, null, `${key} stays visible under its group`)
      assert.notEqual(row.querySelector('fieldset.superworker-cfggate'), null, `${key} is gated by the kit`)
      assert.equal(row.querySelector('fieldset.superworker-cfggate').disabled, true, `${key} is disabled while the kit is off`)
    }
    assert.equal(countOf(body, '.superworker-cfgrow[data-key="test_tier"] .superworker-cfgrownote'), 1,
      'the gated row still says why it is locked')
    assert.deepEqual(writes, [])
  })
})

test('the kit switch answers when its kit is off: the press writes the project layer and nothing else', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({ code: entry('off', 'project', chain) }),
  }, async ({ mounted, writes }) => {
    await unfoldGroup(mounted, 'code')
    const offSwitch = rowOf(mounted, 'code').querySelector('.superworker-cfgswitch')
    await press(mounted, offSwitch)
    assert.deepEqual(writes, [['set', 'code', 'on']], 'the press writes the kit switch, and nothing beside it')
  })
})

/* ── A plugin off hides its limit row ───────────────────────────────────────────────────────── */

test('a plugin that is off hides its limit row', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({ issue_pool: entry('off', 'project', chain) }),
  }, async ({ mounted }) => {
    const pool = await unfoldGroup(mounted, 'pool')
    assert.equal(countOf(pool, '.superworker-cfgrow[data-key="issue_pool_weight_limit"]'), 0,
      'an off plugin draws no limit row')
    const audit = await unfoldGroup(mounted, 'audit')
    assert.notEqual(audit.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"]'), null,
      'the other plugin\'s limit row is untouched')
  })
})

/* ── The starter-preset standing: the difference line, and the older project's one press ────── */

test('a project whose preset fields differ from the machine says so in one line, with no button', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: false }),
  }, async ({ mounted }) => {
    const notice = pane(mounted).querySelector('.superworker-cfgnotice')
    assert.notEqual(notice, null, 'the standing line stands above the rows')
    assert.ok(notice.textContent.includes(word('common.preset.general')), 'it names the template the project drifts from')
    assert.equal(notice.querySelector('button'), null, 'a difference is annotated, not acted on')
  })
})

test('an older project missing its code setting gets the completion bar, and the press lands the preset in one backfill call', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: true }),
  }, async ({ mounted, writes }) => {
    const notice = pane(mounted).querySelector('.superworker-cfgnotice')
    assert.notEqual(notice, null, 'the legacy line stands above the rows')
    const complete = notice.querySelector('button')
    assert.notEqual(complete, null, 'the one press stands with it')
    /* The re-read after the write answers the project stating the preset: the bar takes itself down. */
    mounted.port.readConfig = async () => projectReading()
    await press(mounted, complete)
    await drain(mounted)
    assert.deepEqual(writes, [['backfill', 'general']],
      'the press names the machine\'s preset to the host\'s backfill road, once — no per-key loop to refuse mid-run on a factory machine')
    assert.equal(pane(mounted).querySelector('.superworker-cfgnotice'), null, 'a project stating the preset draws no line')
  })
})

test('a line page carries no preset line: the standing is the project door\'s fact', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: true }),
  }, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(pane(mounted).querySelector('.superworker-cfgnotice'), null,
      'the line page draws no standing line')
  })
})

test('a refused backfill names the failure and keeps the completion entry', { skip: bundleSkip }, async () => {
  await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: true }),
  }, async ({ mounted, writes }) => {
    mounted.port.backfillProjectPreset = async (_session, _root, preset) => {
      writes.push(['backfill', preset])
      return { ok: false, code: 'config-write-failed' }
    }
    const notice = pane(mounted).querySelector('.superworker-cfgnotice')
    await press(mounted, notice.querySelector('button'))
    await drain(mounted)
    assert.deepEqual(writes, [['backfill', 'general']])
    const error = pane(mounted).querySelector('.superworker-cfgbad')
    assert.notEqual(error, null, 'the failed backfill is announced above the rows')
    assert.equal(error.getAttribute('role'), 'alert')
    assert.equal(error.textContent, word('config.preset.backfill-error'))
    assert.notEqual(pane(mounted).querySelector('.superworker-cfgnotice button'), null,
      'the completion entry stays for another try')
  })
})
