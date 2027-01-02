/* The settings page's reading face: how the two scopes' pages grow out of readings, which block a
 * row stands in, which rows a plugin's switch and limit form, and the states the view draws.
 *
 * The tool is the single source of truth for config keys; this side never declares "which keys the
 * tool has": rows grow out of `config list` readings, registered keys render per the table, and
 * unregistered ones fall back to raw key name + text input. The dropdown candidates are the
 * engine's own declaration, handed in with the reading — this side spells no candidate word of its
 * own, just as the plugin pairing rides the declaration's own cells.
 *
 * No UI snapshots are locked; what is pinned is what could silently drift: a key present in the
 * reading losing its row (or growing a second one), a closed plugin's limit standing open, a
 * retired line-kind word drawing a row of its own, a dropdown settling on its first option when
 * the reading has no value, and a dependent plugin standing alive while the kit it hangs under
 * reads off.
 *
 *   node --test tests/client-config.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  configPageOf,
  CONFIG_OPTION_WORDS,
  CONFIG_PLUGINS,
  dependencyGateOf,
  hasConfiguredHost,
  hostKeyOfModelKey,
  KIT_DEPENDENT_IDS,
  KNOWN_CONFIG_ROWS,
  LINE_COMMON_KEYS,
  linePageOf,
  modelHostOf,
  overriddenOn,
  pickState,
  PLUGIN_SWITCH_KEYS,
  pluginEventsFor,
  pickerGroupsOf,
  projectPageOf,
  routeMapOf,
  routeStatedOn,
  routesOfferableFor,
  rowCapabilityNote,
  rowWords,
  selectionOfHost,
  UNLIMITED_VALUE,
} from '../src/client/shared/config-rows.ts'
import { createLocalePort } from '../src/client/seams/locale.ts'
import { presetStandingWords } from '../src/client/shared/words.ts'

/** The zh translator the panel itself stands on before any language service attaches: the words a reader actually sees. */
const t = createLocalePort().getSnapshot().t

/** A synthetic reading: key names are arbitrary — the rendering only cares "one row per printed key". */
function entry(value, layer = 'project', extra = {}) {
  return { value, layer, ...extra }
}

const wide = { layers: ['project', 'global'] }
const chain = { layers: ['cycle', 'project', 'global'] }

/** A project reading at its factory values: the kit on, the inspection plugins on with the dependency cells their declarations state, the two limits that have no factory value unset. */
function projectReading(over = {}) {
  const dependent = { ...chain, requires: ['code'] }
  return {
    model: entry('-', 'default', { layers: ['cycle', 'project'] }),
    max_agents: entry('3', 'default', wide),
    parallel: entry('1', 'default', chain),
    when_shelved: entry('stop', 'default', { ...chain, options: ['stop', 'continue'] }),
    worktree_mode: entry('fork', 'default', { layers: ['cycle', 'project', 'global'], options: ['off', 'fork', 'reuse'] }),
    code: entry('on', 'default', chain),
    test_tier: entry('full', 'default', { ...wide, options: ['full', 'minimal'] }),
    doc_sync: entry('on', 'default', chain),
    answer: entry('plain', 'default', { ...wide, options: ['plain', 'technical'] }),
    node_review_rounds: entry('unlimited', 'default', chain),
    on_review_limit: entry('stop', 'default', { ...chain, options: ['stop', 'continue'] }),
    issue_pool: entry('on', 'default', { ...dependent, plugin: 'issue' }),
    issue_pool_weight_limit: entry('-', 'default', { ...dependent, plugin: 'issue' }),
    test_audit: entry('on', 'default', { ...dependent, plugin: 'test-audit' }),
    test_seconds_limit: entry('-', 'default', { ...dependent, plugin: 'test-audit' }),
    test_audit_delete: entry('conservative', 'default', { ...dependent, plugin: 'test-audit', options: ['conservative', 'strict'] }),
    test_audit_split: entry('on', 'default', { ...dependent, plugin: 'test-audit' }),
    review_auto: entry('on', 'default', chain),
    max_review_rounds: entry('1', 'default', chain),
    file_split: entry('on', 'default', { ...dependent, plugin: 'file-split' }),
    split_line_threshold: entry('1500', 'default', { ...dependent, plugin: 'file-split' }),
    ...over,
  }
}

/** A line reading: the line's own knobs, then every kit, review and plugin knob the declaration lets a line carry. */
function lineReading(over = {}) {
  const dependent = { ...chain, requires: ['code'] }
  return {
    parallel: entry('2', 'cycle', chain),
    model: entry('-', 'default', { layers: ['cycle', 'project'] }),
    when_shelved: entry('stop', 'cycle', { ...chain, options: ['stop', 'continue'] }),
    worktree_mode: entry('fork', 'cycle', { ...chain, options: ['off', 'fork', 'reuse'] }),
    code: entry('on', 'default', chain),
    test_tier: entry('full', 'default', { ...wide, options: ['full', 'minimal'] }),
    doc_sync: entry('on', 'default', chain),
    node_review_rounds: entry('unlimited', 'default', chain),
    on_review_limit: entry('stop', 'default', { ...chain, options: ['stop', 'continue'] }),
    issue_pool: entry('on', 'default', dependent),
    issue_pool_weight_limit: entry('40', 'default', { ...dependent }),
    test_audit: entry('on', 'default', dependent),
    test_seconds_limit: entry('-', 'default', dependent),
    review_auto: entry('on', 'default', chain),
    max_review_rounds: entry('1', 'default', chain),
    file_split: entry('on', 'default', dependent),
    split_line_threshold: entry('1500', 'default', dependent),
    ...over,
  }
}

/** Every row a page prints, in the order it stands, so a case can ask "where did this key land". */
const rowKeys = (page) => page.common.map((row) => row.key)
  .concat(page.kit.map((row) => row.key))
  .concat(page.review.map((row) => row.key))
  .concat(page.plugins.map((row) => row.key))
  .concat(page.advanced.rows.map((row) => row.key))
  .concat(page.advanced.thresholds.map((row) => row.key))

/** The row of this key, whichever block it landed in. */
const rowOf = (page, key) => [...page.common, ...page.kit, ...page.review, ...page.plugins, ...page.advanced.rows, ...page.advanced.thresholds]
  .find((row) => row.key === key)

test('every registered key is described: name, caption, a control kind, and no missing words', () => {
  for (const row of Object.values(KNOWN_CONFIG_ROWS)) {
    const words = rowWords(t, row)
    assert.ok(words.name.length > 0 && words.caption.length > 0, `${row.key} has no name or no caption`)
  }
})

test('the two scopes are named, and every page says which scope it is', () => {
  assert.equal(projectPageOf({}).scope, 'project')
  assert.equal(linePageOf({}).scope, 'line')
  assert.equal(configPageOf('line', {}).scope, 'line')
  assert.equal(configPageOf('project', {}).scope, 'project')
})

/* ── The project page: frequent first, the kit together, the review cap apart, the rest folded ─ */

test('the two review groups never share a block: the node\'s cap and the line\'s acceptance read apart', () => {
  const page = projectPageOf(projectReading())
  const kitAndReview = [...page.kit, ...page.review].map((row) => row.key)
  assert.equal(kitAndReview.includes('review_auto'), false, 'the acceptance switch is not in either block')
  assert.equal(page.plugins.map((row) => row.key).includes('node_review_rounds'), false,
    'and the node\'s cap is not in the inspection block')
  assert.notEqual(KNOWN_CONFIG_ROWS.node_review_rounds.name, KNOWN_CONFIG_ROWS.max_review_rounds.name,
    'the two round caps are named apart')
  assert.notEqual(KNOWN_CONFIG_ROWS.node_review_rounds.caption, KNOWN_CONFIG_ROWS.max_review_rounds.caption)
})

test('a plugin that is off hides its limit row, and the hidden key is not misfiled as an unknown setting', () => {
  const page = projectPageOf(projectReading({ issue_pool: entry('off', 'project', chain) }))
  assert.ok(rowOf(page, 'issue_pool') !== undefined, 'the switch stays: it is how the plugin is turned back on')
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
  const legacy = projectReading({ issue_pool: undefined, issue_repair: entry('on', 'project', chain) })
  const page = projectPageOf(legacy)
  const row = rowOf(page, 'issue_repair')
  assert.equal(row.key, 'issue_repair', 'the older switch key is the same plugin')
  assert.equal(row.plug.switchKey, 'issue_repair')
  assert.equal(row.plug.limitKey, 'issue_pool_weight_limit', 'and it fires on the same limit')
})

/* ── The kit's gate: the parent off closes it on the rows that hang under it ────────────────── */

test('a parented plugin with the kit off stands gated, and its limit gates with it', () => {
  const page = projectPageOf(projectReading({ code: entry('off', 'project', chain) }))
  const kitSwitch = rowOf(page, 'code')
  assert.equal(kitSwitch.gate, undefined, 'the kit switch itself is never gated')
  for (const key of ['test_tier', 'doc_sync', 'issue_pool', 'test_audit', 'file_split']) {
    assert.deepEqual(rowOf(page, key).gate, { knob: 'code' }, `${key} says what it waits for`)
  }
  assert.equal(rowOf(page, 'review_auto').gate, undefined, 'a standalone inspection is nobody\'s dependent')
  const limit = page.advanced.thresholds.find((row) => row.key === 'issue_pool_weight_limit')
  assert.notEqual(limit, undefined, 'the limit row is still drawn — grayed, not hidden')
  assert.deepEqual(limit.gate, { knob: 'code' }, 'and it gates with its plugin')
  assert.deepEqual(page.advanced.thresholds.find((row) => row.key === 'max_review_rounds').gate, undefined,
    'the acceptance cap, outside the kit, does not')
})

test('the gate reads the row\'s own declaration: a requires cell closes on an off parent, and a reading that predates the kit gates nothing', () => {
  const declared = projectPageOf(projectReading({
    code: entry('off', 'project', chain),
    issue_pool: entry('on', 'default', { ...chain, plugin: 'issue', requires: ['code'] }),
  }))
  assert.deepEqual(rowOf(declared, 'issue_pool').gate, { knob: 'code' }, 'the declaration\'s own parent names the gate')

  /* An older engine prints the dependent but no kit switch at all: nothing gates, nothing grays. */
  const older = projectPageOf(projectReading({
    code: undefined,
    test_tier: undefined,
    doc_sync: undefined,
    issue_pool: entry('on', 'default', chain),
  }))
  assert.deepEqual(rowOf(older, 'issue_pool').gate, undefined, 'no kit switch in the reading, no gate')
})

test('a requires cell whose parent is on leaves the row ungated', () => {
  const page = projectPageOf(projectReading({
    issue_pool: entry('on', 'default', { ...chain, plugin: 'issue', requires: ['code'] }),
  }))
  assert.equal(rowOf(page, 'issue_pool').gate, undefined)
})

test('the gate helper answers for the settings drawer\'s plugin ids off the same reading', () => {
  const off = {
    code: entry('off', 'global', chain),
    issue_pool: entry('on', 'global', { ...chain, requires: ['code'] }),
    file_split: entry('on', 'global', { ...chain, requires: ['code'] }),
    test_audit: entry('on', 'global', { ...chain, requires: ['code'] }),
  }
  assert.deepEqual(dependencyGateOf('issue_pool', off.issue_pool, off), { knob: 'code' })
  assert.deepEqual(dependencyGateOf('file_split', off.file_split, off), { knob: 'code' })
  const on = { ...off, code: entry('on', 'global', chain) }
  assert.equal(dependencyGateOf('issue_pool', on.issue_pool, on), undefined)
  assert.equal(dependencyGateOf('code', on.code, on), undefined, 'the kit switch never gates itself')
  /* A dependent whose reading predates the dependency cell gates nothing, whatever the kit reads. */
  const bare = { ...on, issue_pool: entry('on', 'global', chain) }
  assert.equal(dependencyGateOf('issue_pool', bare.issue_pool, { ...bare, code: entry('off', 'global', chain) }), undefined)
})

/* ── The line page: the engine's own knobs, then the folded blocks ──────────────────────────── */

test('a line row is drawn only for a key the declaration lets a line carry', () => {
  const page = linePageOf(lineReading())
  assert.equal(rowKeys(page).includes('max_agents'), false, 'a wide-only knob is not a line setting')
  assert.equal(rowKeys(page).includes('worktree_mode'), true, 'worktree_mode supports cycle overrides')
  assert.equal(page.advanced.thresholds.some((row) => row.key === 'max_agents'), false)
})

test('the line\'s kit and review rows speak the line layer, one name under both scopes', () => {
  const page = linePageOf(lineReading())
  for (const key of ['code', 'doc_sync', 'node_review_rounds', 'on_review_limit']) {
    const row = rowOf(page, key)
    assert.equal(row.name, KNOWN_CONFIG_ROWS[key].name, `${key}: the same knob, one name on both pages`)
    assert.notEqual(row.caption, KNOWN_CONFIG_ROWS[key].caption, `${key}: its sentence under the line picker is the line's`)
    assert.ok(rowWords(t, row).caption.includes('该管线'), `${key}: the line caption speaks the line layer`)
  }
  const switchRow = rowOf(page, 'issue_pool')
  assert.equal(switchRow.name, KNOWN_CONFIG_ROWS.issue_pool.name, 'the same knob, one name on both pages')
  assert.notEqual(switchRow.caption, KNOWN_CONFIG_ROWS.issue_pool.caption, 'its sentence under the line picker is the line\'s')
  assert.ok(rowWords(t, switchRow).caption.includes('该管线'), 'the line caption speaks the line layer')
})

test('a fold-head value on the line\'s own layer says so, kit rows included', () => {
  const untouched = linePageOf(lineReading())
  assert.equal(untouched.advanced.touched, false)
  const chainLayers = { layers: ['cycle', 'project', 'global'], options: ['full', 'minimal'] }
  const touched = linePageOf(lineReading({ doc_sync: entry('off', 'cycle', chainLayers) }))
  assert.equal(touched.advanced.touched, true, 'a kit statement is a change the fold reports')
})

/* ── The parent gate on a line page, and the retired kind ───────────────────────────────────── */

test('the kit off gates its rows on a line page too', () => {
  const page = linePageOf(lineReading({ code: entry('off', 'project', chain) }))
  assert.deepEqual(rowOf(page, 'test_audit').gate, { knob: 'code' }, 'the dependent grays with the kit')
  assert.deepEqual(rowOf(page, 'review_auto').gate, undefined, 'the acceptance switch is not the kit\'s')

  /* A reading that still carries the plugin cells the retired vocabulary used (a plugin name and a
   * parent list) states the dependency the engine's gate itself honours: with the parent on, the
   * row stands ungated. */
  const declared = linePageOf(lineReading({
    test_audit: entry('on', 'default', { ...chain, plugin: 'test-audit', requires: ['code'] }),
  }))
  assert.equal(rowOf(declared, 'test_audit').gate, undefined)
})

test('the retired line kind is no row of its own: a reading that still prints it draws the fallback', () => {
  assert.equal(LINE_COMMON_KEYS.includes('kind'), false, 'the frequent rows carry no kind any more')
  const page = linePageOf(lineReading({ kind: entry('doc', 'cycle', { layers: ['cycle'] }) }))
  const row = page.advanced.rows.find((one) => one.key === 'kind')
  assert.notEqual(row, undefined, 'nothing a reading prints is dropped')
  assert.equal(row.name, null, 'the table no longer describes a kind row: the raw key name stands in')
  assert.equal(row.kind, 'text', 'and the control falls back to a text box')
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
  /* The kit's rows stand in the open, where their own override ink reports them; the fold head
   * speaks for what is folded and nothing else. */
  const openKit = projectPageOf(projectReading({ test_tier: entry('minimal', 'project', { ...wide, options: ['full', 'minimal'] }) }))
  assert.equal(openKit.advanced.touched, false)
  assert.equal(rowOf(openKit, 'test_tier').plug, undefined, 'a kit knob is not a plugin pair')
  const folded = projectPageOf(projectReading({ answer: entry('technical', 'project', { ...wide, options: ['plain', 'technical'] }) }))
  assert.equal(folded.advanced.touched, true)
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
  assert.deepEqual(rowOf(offered, 'test_tier').options, options)
  const fallback = projectPageOf(projectReading({ test_tier: entry('beta', 'project', wide) }))
  assert.equal(rowOf(fallback, 'test_tier').kind, 'text')
  assert.equal(rowOf(fallback, 'test_tier').options, undefined)
})

test('when the reading has no value for a dropdown, no option is chosen, and none is invented', () => {
  const page = projectPageOf(projectReading({ test_tier: entry('', 'project', { ...wide, options: ['full', 'minimal'] }) }))
  const row = rowOf(page, 'test_tier')
  assert.deepEqual(pickState(undefined, row.options), { value: '', extra: null })
  assert.ok(!row.options.includes(''), 'the empty state is not an empty candidate word')
  assert.deepEqual(pickState({ value: 'partial', layer: 'project' }, row.options), { value: 'partial', extra: 'partial' },
    'a value outside the declared words keeps its own option rather than snapping away')
})

/* ── The route row: the host's live catalogue, not a declaration ───────────────────────────── */

test('the route reading: unstated names no host, a stated route reads for its host as stored, catalogue or not', () => {
  assert.equal(selectionOfHost({ value: null, layer: 'builtin' }, 'dsh'), null)
  assert.equal(selectionOfHost(undefined, 'dsh'), null)
  assert.deepEqual(routeMapOf({ value: 'zai/glm-5.4', layer: 'cycle' }), { dsh: 'zai/glm-5.4' })
  assert.deepEqual(routeMapOf({ value: 'open-design/retired', layer: 'project' }), { dsh: 'open-design/retired' },
    'a route the catalogue dropped reads as it is stored — the picker keeps it a row of its own')
  assert.deepEqual(selectionOfHost({ value: 'open-design/retired', layer: 'project' }, 'dsh'), { model: 'open-design/retired' })
})

test('routes fold into one group per provider, in the host\'s own order, and a repeated provider appends', () => {
  const routes = [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite', providerName: 'Google' },
    { provider: 'zai', model: 'glm-4', name: 'GLM-4', providerName: 'Z.ai' },
  ]
  assert.deepEqual(pickerGroupsOf(routes), [
    { provider: 'zai', name: 'Z.ai', models: [{ value: 'zai/glm-5.4', name: 'GLM-5.4' }, { value: 'zai/glm-4', name: 'GLM-4' }] },
    { provider: 'google', name: 'Google', models: [{ value: 'google/flash', name: 'Flash-Lite' }] },
  ])
  assert.deepEqual(pickerGroupsOf([]), [], 'a host with no registry offers no groups, and invents none')
})

test('model host routing and captions follow the active PanelHost', () => {
  assert.equal(modelHostOf({}, 'project', 'antigravity'), 'antigravity')
  assert.equal(modelHostOf({}, 'line', 'antigravity'), 'antigravity')
  assert.equal(modelHostOf({ host: entry('dsh', 'cycle') }, 'line', 'antigravity'), 'dsh')
  assert.equal(routesOfferableFor('antigravity', 'antigravity'), true)
  assert.equal(routesOfferableFor('dsh', 'antigravity'), false)
  assert.deepEqual(routeMapOf(entry('google/flash'), 'antigravity'), { antigravity: 'google/flash' })

  const perHost = { antigravity: 'google/flash', dsh: 'zai/glm-5.4' }
  assert.deepEqual(routeMapOf({ value: perHost, layer: 'project' }), { antigravity: 'google/flash', dsh: 'zai/glm-5.4' })
  assert.deepEqual(selectionOfHost({ value: perHost, layer: 'project' }, 'antigravity', 'antigravity'), { model: 'google/flash' })

  const projectModelWords = rowWords(t, KNOWN_CONFIG_ROWS.model, 'antigravity')
  assert.ok(projectModelWords.caption.includes('Antigravity'))
  assert.equal(projectModelWords.caption.includes('DSH'), false)
  const linePage = linePageOf({ model: entry({}) })
  const lineModelRow = linePage.common.find((row) => row.key === 'model')
  assert.ok(lineModelRow !== undefined)
  const lineModelWords = rowWords(t, lineModelRow, 'antigravity')
  assert.ok(lineModelWords.caption.includes('Antigravity'))
  assert.equal(lineModelWords.caption.includes('DSH'), false)
})

test('a line or node model row speaks its target host; the project row keeps local semantics', () => {
  const linePage = linePageOf({
    host: entry('dsh', 'cycle'),
    model: entry({ dsh: 'zai/glm-5.4' }, 'cycle'),
  })
  const lineRow = linePage.common.find((row) => row.key === 'model')
  assert.notEqual(lineRow, undefined, 'the line fixture draws its model row')
  const nodePage = configPageOf('node', {
    host: entry('antigravity', 'node', { layers: ['node', 'cycle'] }),
    model: entry({ antigravity: 'gemini-helium-high' }, 'node', { layers: ['node', 'cycle', 'project'] }),
  })
  const nodeRow = [...nodePage.common, ...nodePage.advanced.rows].find((row) => row.key === 'model')
  assert.notEqual(nodeRow, undefined, 'the node fixture draws its model row')

  /* The target is DSH while the reader is on Codex: the name and sentence name DSH, never the reader. */
  const remoteLine = rowWords(t, lineRow, 'codex', 'dsh')
  assert.equal(remoteLine.name, t('config.model.target.dsh'))
  assert.equal(remoteLine.caption, t('config.line.row.model.caption.remote.dsh'))
  assert.ok(remoteLine.caption.includes('DSH'))
  assert.equal(remoteLine.caption.includes('Codex'), false, 'the reading harness is not the edited host')
  assert.equal(remoteLine.name.includes('本机'), false)

  /* The node target is Antigravity while the reader is on Codex. */
  const remoteNode = rowWords(t, nodeRow, 'codex', 'antigravity')
  assert.equal(remoteNode.name, t('config.model.target.antigravity'))
  assert.equal(remoteNode.caption, t('config.node.row.model.caption.remote.antigravity'))
  assert.ok(remoteNode.caption.includes('Antigravity') && remoteNode.caption.includes('该节点'))
  assert.equal(remoteNode.caption.includes('Codex'), false)
  assert.equal(remoteNode.name.includes('本机'), false)

  /* A handwritten host gets the target-host fallback, never the reader's name or "local". */
  const handwritten = rowWords(t, nodeRow, 'codex', 'remote-a')
  assert.equal(handwritten.name, t('config.model.target.other'))
  assert.equal(handwritten.caption, t('config.node.row.model.caption.remote.other'))
  assert.equal(handwritten.caption.includes('Codex'), false)
  assert.equal(handwritten.name.includes('本机'), false)

  /* Same harness stays local; the project row is always this machine's own row. */
  const sameHost = rowWords(t, lineRow, 'codex', 'codex')
  assert.equal(sameHost.name, t('config.line.row.model.name'))
  assert.equal(sameHost.caption, t('config.line.row.model.caption.codex'))
  const project = rowWords(t, KNOWN_CONFIG_ROWS.model, 'codex', 'codex')
  assert.equal(project.name, t('config.row.model.name'))
  assert.equal(project.caption, t('config.row.model.caption.codex'))

  /* The English table carries the same target truth. */
  const en = createLocalePort('en').getSnapshot().t
  const remoteLineEn = rowWords(en, lineRow, 'codex', 'dsh')
  assert.equal(remoteLineEn.name, en('config.model.target.dsh'))
  assert.ok(remoteLineEn.caption.includes('DSH'))
  assert.equal(remoteLineEn.caption.includes('Codex'), false)
  assert.equal(remoteLineEn.caption.toLowerCase().includes('local'), false)
  const remoteNodeEn = rowWords(en, nodeRow, 'codex', 'antigravity')
  assert.equal(remoteNodeEn.name, en('config.model.target.antigravity'))
  assert.ok(remoteNodeEn.caption.includes('Antigravity'))
  assert.equal(remoteNodeEn.caption.includes('Codex'), false)
  assert.equal(remoteNodeEn.caption.toLowerCase().includes('local'), false)
})

/* ── Empty and absent ──────────────────────────────────────────────────────────────────────── */

test('a reading with nothing in it draws nothing at all — no head over nothing', () => {
  const emptyModules = { kitSwitch: null, kitKnobs: [], kitPlugins: [], reviewRows: [], acceptance: null, generalRows: [] }
  assert.deepEqual(projectPageOf({}), {
    scope: 'project', common: [], kit: [], review: [], plugins: [], advanced: { rows: [], thresholds: [], touched: false }, modules: emptyModules, groups: [],
  })
  assert.deepEqual(linePageOf({}), {
    scope: 'line', common: [], kit: [], review: [], plugins: [], advanced: { rows: [], thresholds: [], touched: false }, modules: emptyModules, groups: [],
  })
})

/* ── The kit block's own shape ──────────────────────────────────────────────── */

test('the kit block states its own knobs, and the ids that hang under it come off the two tables', () => {
  /* The settings drawer's grayed set is derived, not stated a second time: the ids whose switch
   * spellings a `parent: 'code'` plugin declares. */
  assert.deepEqual([...KIT_DEPENDENT_IDS].sort(), ['file-split', 'issue', 'test-audit'],
    'the kit\'s children are the ids PLUGIN_SWITCH_KEYS names whose parent is the kit')
  for (const id of Object.keys(PLUGIN_SWITCH_KEYS)) {
    const switches = PLUGIN_SWITCH_KEYS[id]
    const parented = CONFIG_PLUGINS.some((plugin) => plugin.parent === 'code'
      && plugin.switches.some((key) => switches.includes(key)))
    assert.equal(KIT_DEPENDENT_IDS.includes(id), parented, `${id}: the derived set agrees with the tables`)
  }
})

/* ── The words: both languages carry the page's vocabulary ─────────────────────────────────── */

import { en as enWords } from '../src/client/locales/en.ts'
import { zh as zhWords } from '../src/client/locales/zh.ts'

test('both languages describe the scopes, the blocks, the gate, the preset lines and the actions', () => {
  const keys = [
    'config.scope.aria',
    'config.scope.project',
    'config.scope.line',
    'config.section.common',
    'config.section.kit',
    'config.section.node-review',
    'config.section.line.common',
    'config.action.reset',
    'config.action.inherit',
    'config.dep.hint',
    'config.preset.differs',
    'config.preset.legacy',
    'config.preset.complete',
    'common.preset.code',
    'common.preset.general',
    'config.unlimited',
    'config.count.pass',
    'config.count.fixed',
    'config.count.custom',
  ]
  for (const key of keys) {
    assert.ok(typeof zhWords[key] === 'string' && zhWords[key].length > 0, `zh misses ${key}`)
    assert.ok(typeof enWords[key] === 'string' && enWords[key].length > 0, `en misses ${key}`)
  }
  /* The retired line-kind words draw nowhere: the vocabulary is gone from both tables. */
  for (const key of ['line.kind.art', 'line.kind.doc', 'line.kind.none', 'config.line.only-applies', 'config.line.row.kind.name']) {
    assert.equal(zhWords[key], undefined, `zh still carries ${key}`)
    assert.equal(enWords[key], undefined, `en still carries ${key}`)
  }
  /* The unlimited word is the engine's own spelling in data; the dictionary's word is only the
   * placeholder's, and it must not be what the box writes. */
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

test('global-only knobs such as starter_preset are excluded from the project page', () => {
  const page = projectPageOf({
    model: { value: { dsh: 'openai/gpt-5' }, layer: 'builtin', sources: { dsh: 'builtin' }, layers: ['cycle', 'project', 'global'] },
    starter_preset: { value: 'general', layer: 'global', options: ['code', 'general'], layers: ['global'] },
  })
  const allKeys = [
    ...page.common,
    ...page.kit,
    ...page.review,
    ...page.plugins,
    ...page.advanced.rows,
    ...page.advanced.thresholds,
  ].map((row) => row.key)
  assert.equal(allKeys.includes('starter_preset'), false)
  assert.equal(allKeys.includes('model'), true)
})

test('presetStandingWords honors configUnreadable and names the target preset on legacy backfill', () => {
  assert.equal(
    presetStandingWords(t, { globalPreset: 'general', differsFromGlobal: true, missingCode: true, configUnreadable: true }),
    null,
  )
  const legacy = presetStandingWords(t, { globalPreset: 'general', differsFromGlobal: true, missingCode: true })
  assert.ok(legacy !== null)
  assert.ok(legacy.said.includes('代码工程'), 'the legacy notice says the code-engineering setting, not an English key')
  assert.ok(legacy.complete !== null && legacy.complete.includes(t('common.preset.general')))
})

test('overriddenOn compares project entry against globalEntry so matching values stay white', () => {
  assert.equal(overriddenOn(entry('off', 'project'), 'project', entry('off', 'global')), false)
  assert.equal(overriddenOn(entry('on', 'project'), 'project', entry('off', 'global')), true)
  assert.equal(overriddenOn(entry('on', 'project'), 'project', undefined), true)
  assert.equal(overriddenOn(entry('off', 'cycle'), 'line', entry('off', 'global')), true)
})

/* ── Per-plugin routing trios and plugin-events filtering ─────────────────────────────────── */

test('plugin-specific *_model pairs with *_host and review carries no routing trio', () => {
  assert.equal(hostKeyOfModelKey('model'), 'host')
  assert.equal(hostKeyOfModelKey('split_model'), 'split_host')
  assert.equal(hostKeyOfModelKey('test_audit_model'), 'test_audit_host')
  assert.equal(hostKeyOfModelKey('issue_pool_model'), 'issue_pool_host')

  assert.equal(hasConfiguredHost({}, 'split_host'), false)
  assert.equal(hasConfiguredHost({ split_host: entry('', 'project') }, 'split_host'), false)
  assert.equal(hasConfiguredHost({ split_host: entry('-', 'builtin') }, 'split_host'), false)
  assert.equal(hasConfiguredHost({ split_host: entry('remote-a', 'project') }, 'split_host'), true)

  assert.equal(modelHostOf({ host: entry('remote-a', 'cycle'), split_host: entry('remote-b', 'project') }, 'project', 'dsh', 'split_model'), 'remote-b')
  assert.equal(modelHostOf({ host: entry('remote-a', 'cycle'), split_host: entry('remote-b', 'cycle') }, 'line', 'dsh', 'split_model'), 'remote-b')
  assert.equal(modelHostOf({ host: entry('remote-a', 'cycle') }, 'line', 'dsh', 'split_model'), 'dsh')
  assert.equal(modelHostOf({ host: entry('remote-a', 'project') }, 'project', 'dsh', 'model'), 'dsh')

  const review = CONFIG_PLUGINS.find((plugin) => plugin.id === 'review')
  assert.equal(review?.routing, undefined)
  for (const id of ['issue', 'test-audit', 'file-split']) {
    const plugin = CONFIG_PLUGINS.find((one) => one.id === id)
    assert.ok(plugin?.routing !== undefined, `${id} declares routing`)
    assert.equal(KNOWN_CONFIG_ROWS[plugin.routing.host]?.kind, 'text')
    assert.equal(KNOWN_CONFIG_ROWS[plugin.routing.model]?.kind, 'model')
    assert.equal(KNOWN_CONFIG_ROWS[plugin.routing.onOffline]?.kind, 'pick')
    assert.ok(CONFIG_OPTION_WORDS[plugin.routing.onOffline] !== undefined, `${plugin.routing.onOffline} has option words`)
  }
})

test('plugin *_on_offline appears only when *_host is configured and stays out of leftovers', () => {
  const baseEntries = {
    code: entry('on', 'project', { layers: ['cycle', 'project'] }),
    file_split: entry('on', 'project', { layers: ['cycle', 'project'] }),
    split_line_threshold: entry(400, 'builtin', { layers: ['cycle', 'project'] }),
    split_host: entry('', 'builtin', { layers: ['cycle', 'project'] }),
    split_model: { value: {}, layer: 'builtin', sources: {}, layers: ['cycle', 'project'] },
    split_on_offline: entry('skip', 'builtin', { options: ['skip', 'fallback', 'wait'], layers: ['cycle', 'project'] }),
  }
  const projectUnset = projectPageOf(baseEntries)
  const splitUnset = projectUnset.modules.kitPlugins.find((pair) => pair.pluginId === 'file-split')
  assert.deepEqual(splitUnset?.extraRows?.map((row) => row.key), ['split_host', 'split_model'])
  assert.equal(projectUnset.modules.generalRows.some((row) => row.key === 'split_on_offline'), false)

  const withHost = { ...baseEntries, split_host: entry('remote-a', 'project', { layers: ['cycle', 'project'] }) }
  const projectSet = projectPageOf(withHost)
  const splitSet = projectSet.modules.kitPlugins.find((pair) => pair.pluginId === 'file-split')
  assert.deepEqual(splitSet?.extraRows?.map((row) => row.key), ['split_host', 'split_model', 'split_on_offline'])
  assert.deepEqual(splitSet?.extraRows?.find((row) => row.key === 'split_on_offline')?.options, ['skip', 'fallback', 'wait'])

  const lineUnset = linePageOf(baseEntries)
  assert.deepEqual(lineUnset.modules.kitPlugins.find((pair) => pair.pluginId === 'file-split')?.extraRows?.map((row) => row.key), ['split_host', 'split_model'])
  assert.equal(lineUnset.modules.generalRows.some((row) => row.key === 'split_on_offline'), false)

  const lineSet = linePageOf(withHost)
  assert.deepEqual(lineSet.modules.kitPlugins.find((pair) => pair.pluginId === 'file-split')?.extraRows?.map((row) => row.key), ['split_host', 'split_model', 'split_on_offline'])

  const offPage = projectPageOf({ ...withHost, file_split: entry('off', 'project', { layers: ['cycle', 'project'] }) })
  const offLeftovers = offPage.modules.generalRows.map((row) => row.key)
  assert.equal(offLeftovers.includes('split_host'), false)
  assert.equal(offLeftovers.includes('split_model'), false)
  assert.equal(offLeftovers.includes('split_on_offline'), false)
})

test('pluginEventsFor scopes events by plugin and cycle and locale tables stay symmetric', () => {
  const events = [
    { v: 1, kind: 'skipped', cycle: 'c1', plugin: 'file-split', targetHost: 'remote-a', reason: 'host_offline', node: 'n1', count: 2, at: '2026-01-01T00:00:00Z' },
    { v: 1, kind: 'fallback', cycle: 'c2', plugin: 'file-split', targetHost: 'remote-a', actualHost: 'dsh', reason: 'host_offline', node: 'n2', count: 1, at: '2026-01-01T00:01:00Z' },
    { v: 1, kind: 'skipped', cycle: 'c1', plugin: 'issue', targetHost: 'remote-b', reason: 'host_offline', node: 'n3', count: 1, at: '2026-01-01T00:02:00Z' },
  ]
  assert.equal(pluginEventsFor(events, 'file-split', 'project', null).length, 2)
  assert.deepEqual(pluginEventsFor(events, 'file-split', 'line', 'c1').map((e) => e.node), ['n1'])
  assert.deepEqual(pluginEventsFor(events, 'test-audit', 'project', null), [])
  assert.deepEqual(Object.keys(enWords).sort(), Object.keys(zhWords).sort())
})

test('node scope filters to node-layer keys, tracks node overrides, and resolves paired hosts', () => {
  const entries = {
    worktree_mode: entry('fork', 'project', { options: ['off', 'fork', 'reuse'], layers: ['cycle', 'project', 'global'] }),
    model: entry({ dsh: 'zai/glm-5.4' }, 'node', { layers: ['node', 'cycle', 'project'], sources: { dsh: 'node' } }),
    host: entry('antigravity', 'node', { layers: ['node', 'cycle', 'project'] }),
    file_split: entry('on', 'cycle', { layers: ['node', 'cycle', 'project', 'global'] }),
    split_host: entry('remote-a', 'node', { layers: ['node', 'cycle', 'project', 'global'] }),
    split_model: entry({ 'remote-a': 'm1' }, 'cycle', { layers: ['node', 'cycle', 'project', 'global'], sources: { 'remote-a': 'cycle' } }),
    split_on_offline: entry('skip', 'builtin', { options: ['skip', 'fallback', 'wait'], layers: ['node', 'cycle', 'project', 'global'] }),
  }
  const page = configPageOf('node', entries)
  assert.equal(page.scope, 'node')
  assert.deepEqual(page.common.map((row) => row.key), ['model', 'host'])
  assert.equal(page.modules.generalRows.some((row) => row.key === 'worktree_mode'), false)
  assert.deepEqual(
    page.modules.kitPlugins.find((pair) => pair.pluginId === 'file-split')?.extraRows?.map((row) => row.key),
    ['split_host', 'split_model', 'split_on_offline'],
  )
  assert.equal(overriddenOn(entries.split_host, 'node'), true)
  assert.equal(overriddenOn(entries.file_split, 'node'), false)
  assert.equal(routeStatedOn(entries.model, 'node', 'dsh', undefined, 'dsh'), true)
  assert.equal(routeStatedOn(entries.split_model, 'node', 'remote-a', undefined, 'dsh'), false)
  assert.equal(modelHostOf(entries, 'node', 'dsh', 'model'), 'antigravity')
  assert.equal(modelHostOf(entries, 'node', 'dsh', 'split_model'), 'remote-a')
})

test('routeStatedOn compares the bound pair whole: the same model at different efforts is this layer\'s own statement', () => {
  const project = entry({ dsh: 'zai/glm-5.4' }, 'project', { sources: { dsh: 'project' }, layers: ['cycle', 'project'] })
  const machineSameModelOtherEffort = entry({ dsh: { model: 'zai/glm-5.4', effort: 'high' } }, 'global', { sources: { dsh: 'global' }, layers: ['cycle', 'project'] })
  const machineIdentical = entry({ dsh: { model: 'zai/glm-5.4' } }, 'global', { sources: { dsh: 'global' }, layers: ['cycle', 'project'] })
  const machineOtherModel = entry({ dsh: 'google/flash' }, 'global', { sources: { dsh: 'global' }, layers: ['cycle', 'project'] })
  assert.equal(routeStatedOn(project, 'project', 'dsh', machineSameModelOtherEffort, 'dsh'), true,
    'same model, different bound effort: the two layers pick different levels in force — the override ink stands')
  assert.equal(routeStatedOn(project, 'project', 'dsh', machineIdentical, 'dsh'), false,
    'the machine\'s identical word showing through carries no reset')
  assert.equal(routeStatedOn(project, 'project', 'dsh', machineOtherModel, 'dsh'), true,
    'the machine naming another model is a real difference of choice')
})

test('the node page speaks the node: every caption names this node, never the line', () => {
  const all = { layers: ['node', 'cycle', 'project', 'global'], requires: ['code'] }
  const reading = {
    model: entry('-', 'default', { layers: ['node', 'cycle', 'project'] }),
    host: entry('-', 'default', { layers: ['node', 'cycle'] }),
    parallel: entry('2', 'default', all),
    when_shelved: entry('stop', 'default', { ...all, options: ['stop', 'continue'] }),
    code: entry('on', 'default', all),
    test_tier: entry('full', 'default', { ...all, options: ['full', 'minimal'] }),
    doc_sync: entry('on', 'default', all),
    node_review_rounds: entry('unlimited', 'default', all),
    on_review_limit: entry('stop', 'default', { ...all, options: ['stop', 'continue'] }),
    issue_pool: entry('on', 'default', all),
    issue_pool_weight_limit: entry('40', 'default', all),
    issue_pool_host: entry('remote-a', 'default', all),
    issue_pool_model: entry('-', 'default', all),
    issue_pool_on_offline: entry('skip', 'default', { ...all, options: ['skip', 'fallback', 'wait'] }),
    test_audit: entry('on', 'default', all),
    test_seconds_limit: entry('60', 'default', all),
    test_audit_delete: entry('conservative', 'default', { ...all, options: ['conservative', 'strict'] }),
    test_audit_split: entry('on', 'default', all),
    test_audit_host: entry('-', 'default', all),
    test_audit_model: entry('-', 'default', all),
    test_audit_on_offline: entry('skip', 'default', { ...all, options: ['skip', 'fallback', 'wait'] }),
    review_auto: entry('on', 'default', all),
    max_review_rounds: entry('1', 'default', all),
    file_split: entry('on', 'default', all),
    split_line_threshold: entry('1500', 'default', all),
    split_host: entry('remote-a', 'default', all),
    split_model: entry('-', 'default', all),
    split_on_offline: entry('skip', 'default', { ...all, options: ['skip', 'fallback', 'wait'] }),
  }
  const page = configPageOf('node', reading)
  const seen = new Set()
  for (const row of [...page.common, ...page.kit, ...page.review, ...page.plugins, ...page.advanced.rows, ...page.advanced.thresholds]) {
    if (seen.has(row.key)) continue
    seen.add(row.key)
    const words = rowWords(t, row)
    assert.ok(words.caption.includes('该节点'), `${row.key}: the caption speaks this node (got: ${words.caption})`)
    assert.equal(words.caption.includes('该管线'), false, `${row.key}: the line's copy never reaches the node page`)
  }
  for (const key of ['model', 'host', 'parallel', 'when_shelved', 'issue_pool_on_offline', 'split_host', 'max_review_rounds']) {
    assert.ok(seen.has(key), `${key}: the fixture covered every kind of row`)
  }
  const antigravity = rowWords(t, rowOf(page, 'model'), 'antigravity')
  assert.ok(antigravity.caption.includes('Antigravity') && antigravity.caption.includes('该节点'),
    'the node model row speaks the host\u2019s own caption too')
})

test('rowCapabilityNote surfaces the antigravity fork notice on review_auto only and stays silent on dsh', () => {
  const noteKey = rowCapabilityNote('review_auto', 'antigravity')
  assert.equal(noteKey, 'config.row.review_auto.host-notice.antigravity')
  assert.equal(rowCapabilityNote('review_auto', 'dsh'), undefined)
  assert.equal(rowCapabilityNote('max_review_rounds', 'antigravity'), undefined)
  assert.equal(rowCapabilityNote('code', 'antigravity'), undefined)
  assert.ok(t(noteKey).includes('Antigravity'))
  assert.ok(createLocalePort('en').getSnapshot().t(noteKey).includes('Antigravity'))
})
