/* The settings page's own shape, on the built panel: the scope band (two scopes, the file each
 * writes, the line picker only on the line side), the frequent rows leading in their order, the
 * three folded module cards, the workspace that has no nodes yet and still opens, the switch
 * between the scopes (each scope reads its own chain and keeps its page on return), the token
 * footprint bar in the band, and the capability hint the dsh host does not draw.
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
import { blockOf, chain, countOf, entry, lineReading, openSettings, pane, press, projectReading, rowOf, scopeButton, unfold, word } from './config-picker.helpers.mjs'

/* ── The page's own shape: the band, the frequent rows, the folded block ────────────────────── */

test('the page opens on the project scope with the band, the frequent rows, the switches and the folded block', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    const band = pane(mounted).querySelector('.superworker-cfgband')
    assert.equal(band.querySelectorAll('.superworker-segbtn').length, 2, 'the band offers the two scopes')
    assert.equal(scopeButton(mounted, word('config.scope.project')).getAttribute('aria-pressed'), 'true', 'the project scope stands first')
    assert.equal(band.querySelector('.superworker-cfgband-path').textContent, '.superworker/config.json',
      'the band names the file this scope writes')

    assert.deepEqual([...blockOf(mounted, 'common').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['model', 'parallel', 'max_agents'], 'the frequent rows lead, in their order')
    const modules = blockOf(mounted, 'modules')
    assert.deepEqual([...modules.querySelectorAll('.superworker-cfgmod')].map((mod) => mod.dataset.block),
      ['kit', 'review', 'general'], 'the three module cards stand in order')
    for (const mod of modules.querySelectorAll('.superworker-cfgmod')) {
      assert.equal(mod.querySelector('.superworker-cfgmod-chevbtn').getAttribute('aria-expanded'), 'false',
        `${mod.dataset.block} starts closed`)
      assert.equal(countOf(mod, '.superworker-cfgmod-body'), 0, `${mod.dataset.block} body not drawn while closed`)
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
    assert.ok(countOf(pane(mounted), '.superworker-cfgrow') > 0,
      'the project settings rows were not read')
  })
})

test('the line page shows kit and review module cards directly without an outer wrapper fold', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const modules = blockOf(mounted, 'modules')
    /* No outer fold between section and cards: every module card hangs straight off the section's
     * one wrapper, so the line page's two cards stand side by side and unfold on their own heads. */
    const cards = [...modules.querySelectorAll('.superworker-cfgmod')]
    assert.ok(cards.length > 0, 'the line page draws its module cards')
    assert.ok(cards.every((mod) => mod.parentElement === cards[0].parentElement),
      'the cards hang straight off one wrapper — no fold holds them')
    assert.deepEqual([...modules.querySelectorAll('.superworker-cfgmod')].map((mod) => mod.dataset.block), ['kit', 'review'])
    const kitBody = await unfold(mounted, 'kit')
    const reviewBody = await unfold(mounted, 'review')
    assert.deepEqual(
      [...kitBody.querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['doc_sync', 'issue_pool', 'issue_pool_weight_limit', 'test_audit', 'test_seconds_limit', 'file_split', 'split_line_threshold'],
    )
    assert.deepEqual(
      [...reviewBody.querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['node_review_rounds', 'on_review_limit', 'review_auto', 'max_review_rounds'],
    )
  })
})

/* ── The scope switch: each scope reads its own chain, and the return keeps the page ────────── */

test('switching to the line scope reads that line\'s chain and draws its own page; switching back keeps the project page', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted, lineReads }) => {
    const pill = () => pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pill')
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-lens-pill'), 0, 'the project scope asks no line')
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.deepEqual(lineReads, ['live-line'], 'the in-service line is read for the line scope')
    assert.equal(scopeButton(mounted, word('config.scope.line')).getAttribute('aria-pressed'), 'true')
    assert.equal(pane(mounted).querySelector('.superworker-cfgband .superworker-cfgband-path').textContent, 'state.json · policies',
      'the band names the file the line scope writes')
    assert.notEqual(pill(), null, 'the line picker stands beside the scope switch')
    assert.equal(pill().textContent.includes('让角色动画的分段参数经得起看'), true, 'the pill names the picked line the record\'s way')
    assert.equal(blockOf(mounted, 'common').querySelector('.superworker-cfgsecname').textContent, word('config.section.line.common'))
    assert.deepEqual([...blockOf(mounted, 'common').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['model', 'parallel', 'when_shelved'], 'the line\'s frequent rows come first')

    await press(mounted, scopeButton(mounted, word('config.scope.project')))
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-lens-pill'), 0, 'the project scope drops the line picker')
    assert.equal(blockOf(mounted, 'common').querySelector('.superworker-cfgsecname').textContent, word('config.section.common'))
  })
})

/* ── The token footprint bar, and the one capability note dsh never draws ───────────────────── */

test('the token footprint bar lives in the scope band and updates between project and line scopes', { skip: bundleSkip }, async () => {
  const project = projectReading()
  const line = lineReading({
    code: entry('off', 'cycle', chain),
    review_auto: entry('off', 'cycle', chain),
    node_review_rounds: entry('0', 'cycle', chain),
  })
  await openSettings({ project, line }, async ({ mounted }) => {
    const projectBar = pane(mounted).querySelector('.superworker-cfgband .superworker-cfgband-token')
    assert.notEqual(projectBar, null, 'project scope renders the token footprint bar inside cfgband')
    const expectedProject = estimateTokenFootprint(PANEL_PREF_DEFAULTS.disabledPlugins, project.entries)
    assert.equal(projectBar.getAttribute('data-level'), String(expectedProject.level))
    assert.equal(
      projectBar.querySelector('.superworker-cfgband-token-level')?.textContent,
      word(`settings.token.level.${expectedProject.level}`),
    )

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const lineBar = pane(mounted).querySelector('.superworker-cfgband .superworker-cfgband-token')
    assert.notEqual(lineBar, null, 'line scope keeps the token footprint bar inside cfgband')
    const expectedLine = estimateTokenFootprint(PANEL_PREF_DEFAULTS.disabledPlugins, line.entries)
    assert.ok(expectedLine.level < expectedProject.level, 'turning off code, review_auto, and node_review_rounds lowers the footprint')
    assert.equal(lineBar.getAttribute('data-level'), String(expectedLine.level))
    assert.equal(
      lineBar.querySelector('.superworker-cfgband-token-level')?.textContent,
      word(`settings.token.level.${expectedLine.level}`),
    )
  })
})

test('dsh host omits the antigravity capability hint under review_auto', { skip: bundleSkip }, async () => {
  await openSettings({}, async ({ mounted }) => {
    await unfold(mounted, 'review')
    const reviewRow = rowOf(mounted, 'review_auto')
    assert.notEqual(reviewRow, null)
    assert.equal(reviewRow.querySelector('[data-capability-note="review_auto"]'), null, 'dsh does not show the antigravity capability hint')
  })
})
