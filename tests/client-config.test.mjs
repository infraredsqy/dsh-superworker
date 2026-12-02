/* The settings page's reading face: how the two scopes' pages grow out of readings, which block a
 * row stands in, which rows a plugin's switch and limit form, and the states the view draws.
 *
 * The tool is the single source of truth for config keys; this side never declares "which keys the
 * tool has": rows grow out of `config list` readings, registered keys render per the table, and
 * unregistered ones fall back to raw key name + text input. The dropdown candidates are the
 * engine's own declaration, handed in with the reading — this side spells no candidate word of its
 * own, just as the plugin pairing and the recommended values ride the declaration's own cells.
 *
 * No UI snapshots are locked; what is pinned is what could silently drift: a key present in the
 * reading losing its row (or growing a second one), a closed plugin's limit standing open, a plugin
 * asked on a line kind its declaration does not name, a warning light that cannot be acted on, and
 * a dropdown settling on its first option when the reading has no value.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configPageOf,
  CONFIG_PLUGINS,
  KNOWN_CONFIG_ROWS,
  LINE_COMMON_KEYS,
  linePageOf,
  overriddenOn,
  pickState,
  PROJECT_COMMON_KEYS,
  PROJECT_SETTINGS_KEYS,
  projectPageOf,
  routeGroupsOf,
  routeState,
  rowWords,
  SCOPE_WORDS,
  UNLIMITED_VALUE,
} from '../src/client/config-rows.ts'
import { createLocalePort } from '../src/client/locale.ts'

/** The zh translator the panel itself stands on before any language service attaches: the words a reader actually sees. */
const t = createLocalePort().getSnapshot().t

/** A synthetic reading: key names are arbitrary — the rendering only cares "one row per printed key". */
function entry(value, layer = 'project', extra = {}) {
  return { value, layer, ...extra }
}

const wide = { layers: ['project', 'global'] }
const chain = { layers: ['cycle', 'project', 'global'] }

/** A project reading at its factory values: the four inspection plugins on, the two limits that have no factory value unset. */
function projectReading(over = {}) {
  return {
    model: entry('-', 'default', { layers: ['cycle', 'project'] }),
    max_agents: entry('3', 'default', wide),
    parallel: entry('1', 'default', chain),
    worktree_mode: entry('fork', 'default', { ...wide, options: ['off', 'fork', 'reuse'] }),
    test_tier: entry('full', 'default', { ...wide, options: ['full', 'minimal'] }),
    answer: entry('plain', 'default', { ...wide, options: ['plain', 'technical'] }),
    issue_pool: entry('on', 'default', { ...chain, applies_to: ['code'] }),
    issue_pool_weight_limit: entry('-', 'default', { ...chain, recommended: 40, applies_to: ['code'] }),
    test_audit: entry('on', 'default', { ...chain, applies_to: ['code'] }),
    test_seconds_limit: entry('-', 'default', { ...chain, recommended: 10, applies_to: ['code'] }),
    review_auto: entry('on', 'default', chain),
    max_review_rounds: entry('1', 'default', chain),
    file_split: entry('on', 'default', chain),
    split_line_threshold: entry('1500', 'default', chain),
    ...over,
  }
}

/** A line reading: the line's own knobs, then every plugin knob the declaration lets a line carry. */
function lineReading(kind = 'code', over = {}) {
  return {
    kind: entry(kind, kind === 'code' ? 'default' : 'cycle', { layers: ['cycle'], options: ['code', 'art', 'doc', 'none'] }),
    parallel: entry('2', 'cycle', chain),
    model: entry('-', 'default', { layers: ['cycle', 'project'] }),
    when_shelved: entry('stop', 'cycle', { layers: ['cycle'], options: ['stop', 'continue'] }),
    issue_pool: entry('on', 'default', { ...chain, applies_to: ['code'] }),
    issue_pool_weight_limit: entry('40', 'default', { ...chain, recommended: 40, applies_to: ['code'] }),
    test_audit: entry('on', 'default', { ...chain, applies_to: ['code'] }),
    test_seconds_limit: entry('-', 'default', { ...chain, recommended: 10, applies_to: ['code'] }),
    review_auto: entry('on', 'default', chain),
    max_review_rounds: entry('1', 'default', chain),
    file_split: entry('on', 'default', chain),
    split_line_threshold: entry('1500', 'default', chain),
    ...over,
  }
}

/** Every row a page prints, in the order it stands, so a case can ask "where did this key land". */
const rowKeys = (page) => page.common.map((row) => row.key)
  .concat(page.plugins.map((row) => row.key))
  .concat(page.advanced.rows.map((row) => row.key))
  .concat(page.advanced.thresholds.map((row) => row.key))

/** The plugin view a row of this key carries, whichever block it landed in. */
const plugOf = (page, key) => [...page.plugins, ...page.advanced.rows, ...page.advanced.thresholds]
  .find((row) => row.key === key)?.plug

test('every registered key is described: name, caption, a control kind, and no missing words', () => {
  for (const row of Object.values(KNOWN_CONFIG_ROWS)) {
    const words = rowWords(t, row)
    assert.ok(words.name.length > 0 && words.caption.length > 0, `${row.key} has no name or no caption`)
  }
})

test('the two scopes are named, and every page says which scope it is', () => {
  assert.deepEqual(Object.keys(SCOPE_WORDS).sort(), ['line', 'project'])
  assert.equal(projectPageOf({}).scope, 'project')
  assert.equal(linePageOf({}).scope, 'line')
  assert.equal(configPageOf('line', {}).scope, 'line')
  assert.equal(configPageOf('project', {}).scope, 'project')
})

/* ── The project page: frequent first, the switches together, the rest folded ───────────────── */

test('the project page: common rows in the table order, the four switches in one block, then the folded settings and the enabled limits', () => {
  const page = projectPageOf(projectReading())
  assert.deepEqual(page.common.map((row) => row.key), PROJECT_COMMON_KEYS, 'the frequent rows lead, in the table order')
  assert.deepEqual(page.plugins.map((row) => row.key), ['issue_pool', 'test_audit', 'review_auto', 'file_split'],
    'the inspection switches stand together, in the declaration order')
  assert.deepEqual(page.advanced.rows.map((row) => row.key), PROJECT_SETTINGS_KEYS,
    'the initialisation settings are folded, and nothing else is')
  assert.deepEqual(page.advanced.thresholds.map((row) => row.key),
    ['issue_pool_weight_limit', 'test_seconds_limit', 'max_review_rounds', 'split_line_threshold'],
    'every enabled plugin states its limit row, in the declaration order')
})

test('a plugin that is off hides its limit row, and the hidden key is not misfiled as an unknown setting', () => {
  const page = projectPageOf(projectReading({ issue_pool: entry('off', 'project', { ...chain, applies_to: ['code'] }) }))
  assert.ok(page.plugins.some((row) => row.key === 'issue_pool'), 'the switch stays: it is how the plugin is turned back on')
  assert.equal(page.advanced.thresholds.some((row) => row.key === 'issue_pool_weight_limit'), false,
    'an off plugin asks for no threshold')
  assert.equal(rowKeys(page).includes('issue_pool_weight_limit'), false,
    'the hidden limit is not drawn somewhere else as an unknown key')
})

test('nothing a reading prints is dropped: every key lands in exactly one row when the plugins are on', () => {
  const reading = projectReading({ spawner: entry('dsh', 'project') })
  const keys = rowKeys(projectPageOf(reading))
  assert.deepEqual([...keys].sort(), Object.keys(reading).sort(), 'a key in the reading has one row, and no row exists without a key')
})

test('an unregistered key falls after the described settings, as its raw name and a text box', () => {
  const page = projectPageOf(projectReading({ spawner: entry('dsh', 'project') }))
  const stranger = page.advanced.rows[page.advanced.rows.length - 1]
  assert.equal(stranger.key, 'spawner')
  assert.equal(stranger.name, null, 'an unregistered key has no name to look up, the table leaves it empty')
  assert.equal(rowWords(t, stranger).name, 'spawner', 'an unregistered key shows its raw name, no invented name')
  assert.equal(stranger.kind, 'text')
})

test('a plugin switch is found under either of the keys its declaration has printed', () => {
  const legacy = projectReading({ issue_pool: undefined, issue_repair: entry('on', 'project', { ...chain, applies_to: ['code'] }) })
  const page = projectPageOf(legacy)
  assert.equal(page.plugins[0].key, 'issue_repair', 'the older switch key is the same plugin')
  assert.equal(page.plugins[0].plug.switchKey, 'issue_repair')
  assert.equal(page.plugins[0].plug.limitKey, 'issue_pool_weight_limit', 'and it fires on the same limit')
})

/* ── The warning: on + asked + nothing stated ───────────────────────────────────────────────── */

test('a warning needs an on switch, an applicable line, and no limit in the chain', () => {
  const page = projectPageOf(projectReading())
  assert.equal(page.warning, true, 'two plugins are on with no limit anywhere')
  assert.equal(plugOf(page, 'issue_pool').warning, true)
  assert.equal(plugOf(page, 'test_audit').warning, true)
  assert.equal(plugOf(page, 'review_auto').warning, false, 'the factory round cap is a stated limit')
  assert.equal(plugOf(page, 'file_split').warning, false, 'the factory line count is a stated limit')

  const named = projectPageOf(projectReading({
    issue_pool_weight_limit: entry('40', 'project', { ...chain, recommended: 40, applies_to: ['code'] }),
    test_seconds_limit: entry('10', 'global', { ...chain, recommended: 10, applies_to: ['code'] }),
  }))
  assert.equal(named.warning, false, 'a limit stated on any layer below is a limit')
})

test('a plugin whose switch is absent has no row to warn on; one absent limit key warns about nothing drawable', () => {
  const noSwitch = projectPageOf(projectReading({ issue_pool: undefined }))
  assert.equal(plugOf(noSwitch, 'issue_pool_weight_limit'), undefined, 'without its switch there is no pair to draw')
  assert.equal(noSwitch.advanced.thresholds.some((row) => row.key === 'issue_pool_weight_limit'), false)

  const noLimit = projectPageOf(projectReading({ issue_pool_weight_limit: undefined }))
  assert.equal(plugOf(noLimit, 'issue_pool').warning, false, 'a warning with no control to act on is not drawn')
})

/* ── The recommended value: the declaration's, never a copy of it ──────────────────────────── */

test('the one-press value is read off the declaration, and a knob stating none offers none', () => {
  const page = projectPageOf(projectReading())
  assert.equal(plugOf(page, 'issue_pool_weight_limit').recommended, '40', 'the declared recommendation rides the merged spec')
  assert.equal(plugOf(page, 'test_seconds_limit').recommended, '10')
  /* The review plugin states no recommendation for its round cap: the page must not invent the
   * factory 1 as one, so no preset is offered there — the row is the one numeric knob whose empty
   * box is itself a value. */
  assert.equal(plugOf(page, 'max_review_rounds').recommended, null)
  assert.equal(KNOWN_CONFIG_ROWS.max_review_rounds.blankUnlimited, true)
  assert.equal(KNOWN_CONFIG_ROWS.max_review_rounds.min, 0)
  const capRow = page.advanced.thresholds.find((row) => row.key === 'max_review_rounds')
  assert.notEqual(capRow, undefined, 'the enabled review plugin states its limit row like every other one')
  assert.equal(capRow.plug.recommended, null, 'and that row offers no preset — the declaration states none')
})

test('a recommendation that is not a number is not offered as text a box could take', () => {
  const page = projectPageOf(projectReading({
    issue_pool_weight_limit: entry('-', 'default', { ...chain, recommended: 'forty', applies_to: ['code'] }),
  }))
  assert.equal(plugOf(page, 'issue_pool').recommended, null)
  assert.equal(plugOf(page, 'issue_pool').warning, true, 'the warning still stands: the limit is missing')
})

/* ── The line page: the engine's own knobs, then the folded switch block ───────────────────── */

test('the line page: the engine\'s own knobs in their reader order, then the switches and the enabled limits folded away', () => {
  const page = linePageOf(lineReading())
  assert.deepEqual(page.common.map((row) => row.key), LINE_COMMON_KEYS, 'kind, model, parallel, when_shelved')
  assert.deepEqual(page.plugins, [], 'the line page folds the switches into its advanced block')
  assert.deepEqual(page.advanced.rows.map((row) => row.key),
    ['issue_pool', 'test_audit', 'review_auto', 'file_split'],
    'the switches that take a line statement stand in the fold')
  assert.deepEqual(page.advanced.thresholds.map((row) => row.key),
    ['issue_pool_weight_limit', 'test_seconds_limit', 'max_review_rounds', 'split_line_threshold'],
    'the enabled plugins\' limit statements are inside the same fold')
})

test('a line row is drawn only for a key the declaration lets a line carry', () => {
  const page = linePageOf(lineReading())
  assert.equal(rowKeys(page).includes('max_agents'), false, 'a wide-only knob is not a line setting')
  assert.equal(rowKeys(page).includes('worktree_mode'), false)
  assert.equal(page.advanced.thresholds.some((row) => row.key === 'max_agents'), false)
})

test('the line\'s plugin names and sentences are the line\'s own, one name under both scopes', () => {
  const page = linePageOf(lineReading())
  const switchRow = page.advanced.rows.find((row) => row.key === 'issue_pool')
  assert.equal(switchRow.name, KNOWN_CONFIG_ROWS.issue_pool.name, 'the same knob, one name on both pages')
  assert.notEqual(switchRow.caption, KNOWN_CONFIG_ROWS.issue_pool.caption, 'its sentence under the line picker is the line\'s')
  assert.ok(rowWords(t, switchRow).caption.includes('该管线'), 'the line caption speaks the line layer')
})

/* ── The type subscription: asked only where applies_to names the line's kind ───────────────── */

test('a plugin asks a line only when its applies_to names that kind — and a declaration without the cell is asked on every line', () => {
  const code = linePageOf(lineReading('code'))
  assert.equal(plugOf(code, 'issue_pool').asked, true, 'a code line is what the issue plugin subscribes to')
  assert.equal(plugOf(code, 'test_audit').warning, true, 'on, asked, and no limit: the warning stands')

  const doc = linePageOf(lineReading('doc'))
  assert.equal(plugOf(doc, 'issue_pool').asked, false, 'a doc line did not subscribe the issue plugin')
  assert.equal(plugOf(doc, 'issue_pool').warning, false, 'a plugin the line never asks cannot warn about its limit')
  assert.deepEqual(plugOf(doc, 'issue_pool').kinds, ['code'], 'the applicability word says which kinds it is for')
  assert.equal(plugOf(doc, 'review_auto').asked, true, 'the review plugin states no applies_to, so every line asks it')
  assert.equal(plugOf(doc, 'file_split').asked, true)

  const none = linePageOf(lineReading('none'))
  assert.equal(plugOf(none, 'issue_pool').asked, false, 'a pure-execution line subscribes no type-scoped plugin')
})

test('the line kind the applicability reads is the chain\'s, and an absent one is the engine\'s own default', () => {
  const unstated = linePageOf({ ...lineReading(), kind: entry('code', 'default', { layers: ['cycle'], options: ['code', 'art', 'doc', 'none'] }) })
  assert.equal(plugOf(unstated, 'issue_pool').asked, true)
  const absent = linePageOf(Object.fromEntries(Object.entries(lineReading()).filter(([key]) => key !== 'kind')))
  assert.equal(plugOf(absent, 'issue_pool').asked, true, 'no kind printed means the engine\'s default kind, code')
})

/* ── The current layer: the override ink and the reset button read this one answer ─────────── */

test('a value is "overridden" only when it lives on the layer the page edits', () => {
  const project = entry('1', 'project', wide)
  assert.equal(overriddenOn(project, 'project'), true)
  assert.equal(overriddenOn(project, 'line'), false, 'the project\'s own layer is not the line\'s')
  assert.equal(overriddenOn(entry('1', 'default', wide), 'project'), false)
  assert.equal(overriddenOn(entry('1', 'global', wide), 'project'), false, 'a machine-layer value is not this page\'s to reset')
  assert.equal(overriddenOn(entry('art', 'cycle', chain), 'line'), true)
  assert.equal(overriddenOn(undefined, 'project'), false, 'a key the reading does not hold is nobody\'s override')
})

test('the folded head says a value inside it lives on this page\'s layer', () => {
  const untouched = projectPageOf(projectReading())
  assert.equal(untouched.advanced.touched, false)
  const touched = projectPageOf(projectReading({ test_tier: entry('minimal', 'project', { ...wide, options: ['full', 'minimal'] }) }))
  assert.equal(touched.advanced.touched, true)
  /* The review cap's limit row is inside the fold: stating it is a change the head reports even
   * though the switch itself stands in the open block. */
  const cap = projectPageOf(projectReading({ max_review_rounds: entry('3', 'project', chain) }))
  assert.equal(cap.advanced.touched, true)
})

/* ── Candidates: the declaration's, grown from the reading ─────────────────────────────────── */

test('the table spells no candidates: the engine\'s declaration is the only vocabulary, the reading is where it arrives', () => {
  for (const row of Object.values(KNOWN_CONFIG_ROWS)) {
    assert.equal(row.options, undefined, `${row.key} hand-copies candidates; candidates grow from the reading only`)
  }
})

test('a dropdown row offers exactly the reading\'s words; with no vocabulary it falls back to a text box', () => {
  const options = ['alpha', 'beta', 'gamma']
  const offered = projectPageOf(projectReading({ test_tier: entry('beta', 'project', { ...wide, options }) }))
  assert.deepEqual(offered.advanced.rows.find((row) => row.key === 'test_tier').options, options)
  const fallback = projectPageOf(projectReading({ test_tier: entry('beta', 'project', wide) }))
  assert.equal(fallback.advanced.rows.find((row) => row.key === 'test_tier').kind, 'text')
  assert.equal(fallback.advanced.rows.find((row) => row.key === 'test_tier').options, undefined)
})

test('when the reading has no value for a dropdown, no option is chosen, and none is invented', () => {
  const page = projectPageOf(projectReading({ test_tier: entry('', 'project', { ...wide, options: ['full', 'minimal'] }) }))
  const row = page.advanced.rows.find((one) => one.key === 'test_tier')
  assert.deepEqual(pickState(undefined, row.options), { value: '', extra: null })
  assert.ok(!row.options.includes(''), 'the empty state is not an empty candidate word')
  assert.deepEqual(pickState({ value: 'partial', layer: 'project' }, row.options), { value: 'partial', extra: 'partial' },
    'a value outside the declared words keeps its own option rather than snapping away')
})

/* ── The route row: the host's live catalogue, not a declaration ───────────────────────────── */

test('the route reading: unstated is the empty choice, an advertised route selects itself, an unadvertised one keeps its own option', () => {
  const routes = [{ provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' }]
  assert.deepEqual(routeState({ value: '-', layer: 'default' }, routes), { value: '', unset: true, extra: null })
  assert.deepEqual(routeState(undefined, routes), { value: '', unset: true, extra: null })
  assert.deepEqual(routeState({ value: 'zai/glm-5.4', layer: 'cycle' }, routes),
    { value: 'zai/glm-5.4', unset: false, extra: null })
  assert.deepEqual(routeState({ value: 'open-design/retired', layer: 'project' }, routes),
    { value: 'open-design/retired', unset: false, extra: 'open-design/retired' })
})

test('routes fold into one group per provider, in the host\'s own order, and a repeated provider appends', () => {
  const routes = [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite', providerName: 'Google' },
    { provider: 'zai', model: 'glm-4', name: 'GLM-4', providerName: 'Z.ai' },
  ]
  assert.deepEqual(routeGroupsOf(routes), [
    { provider: 'zai', name: 'Z.ai', models: [{ value: 'zai/glm-5.4', name: 'GLM-5.4' }, { value: 'zai/glm-4', name: 'GLM-4' }] },
    { provider: 'google', name: 'Google', models: [{ value: 'google/flash', name: 'Flash-Lite' }] },
  ])
  assert.deepEqual(routeGroupsOf([]), [], 'a host with no registry offers no groups, and invents none')
})

/* ── Empty and absent ──────────────────────────────────────────────────────────────────────── */

test('a reading with nothing in it draws nothing at all — no head over nothing', () => {
  assert.deepEqual(projectPageOf({}), {
    scope: 'project', common: [], plugins: [], advanced: { rows: [], thresholds: [], touched: false }, warning: false,
  })
  assert.deepEqual(linePageOf({}), {
    scope: 'line', common: [], plugins: [], advanced: { rows: [], thresholds: [], touched: false }, warning: false,
  })
})

/* ── The words: both languages carry the page's vocabulary ─────────────────────────────────── */

import { en as enWords } from '../src/client/locales/en.ts'
import { zh as zhWords } from '../src/client/locales/zh.ts'

test('both languages describe the two scopes, the three blocks, the two states and the two actions', () => {
  const keys = [
    'config.scope.aria',
    'config.scope.project',
    'config.scope.line',
    'config.section.common',
    'config.section.auto',
    'config.section.line.common',
    'config.section.advanced',
    'config.section.advanced.caption',
    'config.section.line.advanced',
    'config.section.line.advanced.caption',
    'config.section.project-settings',
    'config.section.thresholds',
    'config.section.line.thresholds',
    'config.warning.unset-threshold',
    'config.advanced.warning',
    'config.action.use-recommended',
    'config.action.reset',
    'config.action.inherit',
    'config.line.only-applies',
    'config.unlimited',
  ]
  for (const key of keys) {
    assert.ok(typeof zhWords[key] === 'string' && zhWords[key].length > 0, `zh misses ${key}`)
    assert.ok(typeof enWords[key] === 'string' && enWords[key].length > 0, `en misses ${key}`)
  }
  /* The unlimited word is the engine's own spelling in data; the dictionary's word is only the
   * placeholder's, and it must not be what the box writes. */
  assert.equal(UNLIMITED_VALUE, 'unlimited')
  assert.notEqual(zhWords['config.unlimited'], UNLIMITED_VALUE)
})

test('the plugin pairing names the knobs the table describes, so no pair is a word readers never see', () => {
  for (const plugin of CONFIG_PLUGINS) {
    for (const switchKey of plugin.switches) {
      assert.notEqual(KNOWN_CONFIG_ROWS[switchKey], undefined, `${switchKey} has no description`)
      assert.equal(KNOWN_CONFIG_ROWS[switchKey].kind, 'toggle', `${switchKey} is a switch`)
    }
    assert.notEqual(KNOWN_CONFIG_ROWS[plugin.limit], undefined, `${plugin.limit} has no description`)
    assert.equal(KNOWN_CONFIG_ROWS[plugin.limit].kind, 'num', `${plugin.limit} is a numeric limit`)
  }
})
