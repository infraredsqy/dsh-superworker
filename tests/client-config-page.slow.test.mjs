/* The settings page's own shape, on the built panel: the scope band (two scopes, the file each
 * writes, the line picker only on the line side), the project work-mode panel, the grouped
 * detailed settings with their reading order and folded defaults, the workspace that has no nodes
 * yet and still opens, the switch between the scopes (each scope reads its own chain and keeps
 * its page on return), the relative-usage meter each scope carries, and the capability hint the
 * dsh host does not draw.
 *
 * The pane's reads and writes are stubbed at the port, so a case lays a reading down and judges
 * what grew from it. What is pinned is what could silently drift; the panel's own words are read
 * off the locale table (`zh[key]`), so the copy can move without this file moving.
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
 *   SW_SLOW=1 node --test tests/client-config-page.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { estimateTokenFootprint } from '../src/client/shared/token-footprint.ts'
import { PANEL_PREF_DEFAULTS } from '../src/client/seams/prefs.ts'
import { chain, countOf, entry, groupOf, lineReading, openSettings, pane, press, projectReading, rowOf, scopeButton, unfoldGroup, word } from './config-picker.helpers.mjs'

/* ── The page's own shape: the band, the frequent rows, the folded block ────────────────────── */

test('the page opens on the project scope with the band, the mode panel and the folded groups', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    const band = pane(mounted).querySelector('.superworker-cfgband')
    assert.equal(band.querySelectorAll('.superworker-segbtn').length, 2, 'the band offers the two scopes')
    assert.equal(scopeButton(mounted, word('config.scope.project')).getAttribute('aria-pressed'), 'true', 'the project scope stands first')
    assert.equal(band.querySelector('.superworker-cfghead').textContent, word('config.heading.project'), 'the band names the project page')
    assert.equal(band.querySelector('.superworker-cfgband-path').textContent, '.superworker/config.json',
      'the band names the file this scope writes')
    assert.notEqual(pane(mounted).querySelector('.superworker-cfgmode'), null, 'the project page opens with its work-mode panel')

    const groups = [...pane(mounted).querySelectorAll('.superworker-cfggroup')]
    assert.deepEqual(groups.map((group) => group.dataset.group),
      ['work', 'quality', 'code', 'pool', 'audit', 'split'],
      'the detailed settings stand in their reading order')
    for (const group of groups) {
      assert.equal(group.querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'false',
        `${group.dataset.group} starts closed on the project page`)
      assert.equal(countOf(group, '.superworker-cfggroup-body'), 0, `${group.dataset.group} body not drawn while closed`)
    }
    for (const group of groups) {
      const body = await unfoldGroup(mounted, group.dataset.group)
      const held = body.querySelectorAll('.superworker-cfgrow').length
      assert.ok(held > 0, `${group.dataset.group} opens to show its rows`)
      assert.match(groupOf(mounted, group.dataset.group).querySelector('.superworker-cfggroup-count').textContent,
        new RegExp(`(^|\\D)${held}(\\D|$)`), `${group.dataset.group}'s head states how many rows it holds`)
    }
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  })
})

test('an initialized workspace with no nodes yet still opens its project settings', { skip: bundleSkip }, async () => {
  /* `init` lands the layout files before any node exists. That workspace is initialized, so the
   * settings page must read the project layer instead of being replaced by the no-record state. */
  const initializedEmpty = {
    '.superworker/.gitignore': '# init\n',
    '.superworker/.gitattributes': '** -text\n',
    '.superworker/AGENTS.md': '# init\n',
    '.superworker/config.json': '{}',
  }
  await openSettings({ record: initializedEmpty }, async ({ mounted }) => {
    assert.equal(mounted.container.querySelector('.superworker-none'), null,
      'an initialized workspace with no nodes is not the no-record empty state')
    const band = pane(mounted).querySelector('.superworker-cfgband')
    assert.notEqual(band, null, 'the settings page did not open for an initialized workspace')
    assert.equal(band.querySelector('.superworker-cfgband-path').textContent, '.superworker/config.json',
      'the project settings file is the one this workspace can edit')
    assert.ok(countOf(pane(mounted), '.superworker-cfggroup') > 0, 'the project settings groups were not read')
    await unfoldGroup(mounted, 'work')
    assert.ok(countOf(pane(mounted), '.superworker-cfgrow') > 0, 'the project settings rows were not read')
  })
})

test('the line page shows its groups directly, with the work group open by default', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const groups = [...pane(mounted).querySelectorAll('.superworker-cfggroup')]
    assert.deepEqual(groups.map((group) => group.dataset.group), ['work', 'quality', 'code', 'pool', 'audit', 'split'])
    const work = groupOf(mounted, 'work')
    assert.equal(work.querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'true',
      'the line page opens the work group')
    assert.deepEqual(
      [...work.querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['model', 'parallel', 'when_shelved'],
    )
    const qualityBody = await unfoldGroup(mounted, 'quality')
    assert.deepEqual(
      [...qualityBody.querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['node_review_rounds', 'on_review_limit', 'review_auto', 'max_review_rounds'],
    )
    const codeBody = await unfoldGroup(mounted, 'code')
    assert.deepEqual(
      [...codeBody.querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['code', 'doc_sync'],
      'the code group carries the kit switch and the code rows this line states',
    )
  })
})

/* ── The scope switch: each scope reads its own chain, and the return keeps the page ────────── */

test('switching to the line scope reads that line\'s chain and draws its own page; switching back keeps the project page', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, lineReads }) => {
    const pill = () => pane(mounted).querySelector('.superworker-cfgband .superworker-cfgline-pill')
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-cfgline-pill'), 0, 'the project scope asks no line')
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.deepEqual(lineReads, ['live-line'], 'the in-service line is read for the line scope')
    assert.equal(scopeButton(mounted, word('config.scope.line')).getAttribute('aria-pressed'), 'true')
    assert.equal(pane(mounted).querySelector('.superworker-cfgband .superworker-cfgband-path').textContent, 'state.json · policies',
      'the band names the file the line scope writes')
    assert.notEqual(pill(), null, 'the line picker stands beside the scope switch')
    assert.equal(pill().textContent.includes('让角色动画的分段参数经得起看'), true, 'the pill names the picked line the record\'s way')
    assert.equal(mounted.window.document.querySelector('.superworker-cfgband .superworker-cfghead').textContent,
      word('config.heading.line'), 'the band names the line page')
    assert.deepEqual([...groupOf(mounted, 'work').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['model', 'parallel', 'when_shelved'], 'the line\'s work group comes first and stands open')

    await press(mounted, scopeButton(mounted, word('config.scope.project')))
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-cfgline-pill'), 0, 'the project scope drops the line picker')
    assert.notEqual(pane(mounted).querySelector('.superworker-cfgmode'), null, 'the project scope returns to its mode panel')
    assert.equal(groupOf(mounted, 'work').querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded'), 'false',
      'the project scope returns with its groups folded as it left them')
  })
})

/* ── The token footprint bar, and the one capability note dsh never draws ───────────────────── */

test('the token footprint meter lives in the mode panel and the line panel, and updates between scopes', { skip: bundleSkip }, async () => {
  const project = projectReading()
  const line = lineReading({
    code: entry('off', 'cycle', chain),
    review_auto: entry('off', 'cycle', chain),
    node_review_rounds: entry('0', 'cycle', chain),
  })
  await openSettings({ project, line }, async ({ mounted }) => {
    const projectBar = pane(mounted).querySelector('.superworker-cfgmode .superworker-cfgmeter')
    assert.notEqual(projectBar, null, 'project scope renders the token footprint meter inside the mode panel')
    const expectedProject = estimateTokenFootprint(PANEL_PREF_DEFAULTS.disabledPlugins, project.entries)
    assert.equal(projectBar.getAttribute('data-level'), String(expectedProject.level))
    assert.equal(
      projectBar.querySelector('.superworker-cfgmeter-level')?.textContent,
      word(`settings.token.level.${expectedProject.level}`),
    )

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const lineBar = pane(mounted).querySelector('.superworker-cfglinemeter .superworker-cfgmeter')
    assert.notEqual(lineBar, null, 'line scope keeps the slim token footprint meter above its groups')
    const expectedLine = estimateTokenFootprint(PANEL_PREF_DEFAULTS.disabledPlugins, line.entries)
    assert.ok(expectedLine.level < expectedProject.level, 'turning off code, review_auto, and node_review_rounds lowers the footprint')
    assert.equal(lineBar.getAttribute('data-level'), String(expectedLine.level))
    assert.equal(
      lineBar.querySelector('.superworker-cfgmeter-level')?.textContent,
      word(`settings.token.level.${expectedLine.level}`),
    )
    assert.equal(countOf(pane(mounted), '.superworker-cfgband-token'), 0, 'the old band token row is gone')
    assert.equal(countOf(pane(mounted), '.superworker-cfgmode'), 0, 'the line scope draws no project mode panel')
  })
})

test('dsh host omits the antigravity capability hint under review_auto', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    await unfoldGroup(mounted, 'quality')
    const reviewRow = rowOf(mounted, 'review_auto')
    assert.notEqual(reviewRow, null)
    assert.equal(reviewRow.querySelector('[data-capability-note="review_auto"]'), null, 'dsh does not show the antigravity capability hint')
  })
})
