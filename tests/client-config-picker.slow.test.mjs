/* The settings page's interaction face: the scope band, the folded block, the row states and the two
 * write roads, measured on the built panel mounted the way the shell mounts it.
 *
 * The pane's reads and writes are stubbed at the port (the real roads shell out to the engine), so a
 * case lays a reading down and judges what grew from it and what a press wrote back. What is pinned
 * is what could silently drift: the two scopes reading their own door, a closed plugin still showing
 * a limit, a reset that writes nothing, and an invalid number reaching the record.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * What is locked is behaviour and identity, never copy: the panel's own words are read off the
 * locale table (`zh[key]`), so the copy can move without this file moving. The records' own words
 * (a line's title) stay spelled here — those are data, shown verbatim.
 *
 * Whole-file slow: every case mounts the whole built panel (693KB bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-config-picker.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press, type } from './helpers/client-interact.mjs'
import { zh } from '../src/client/locales/zh.ts'
import { estimateTokenFootprint } from '../src/client/shared/token-footprint.ts'
import { PANEL_PREF_DEFAULTS } from '../src/client/seams/prefs.ts'
import { VIEW_MEMORY_KEY } from '../src/client/seams/view-memory.ts'

/** The word the locale table gives a key, so the copy is never pinned twice. */
const word = (key) => zh[key]

/**
 * Two lines in play (one with a round in hand, one at rest) and one delivered line, every one of
 * them titled — the delivered one via a completed cell, the record's own derivation. A wide reading
 * with one known key gives the project page a section to draw beside the line page.
 */
const configRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the open cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
      n2: { title: 'the delivered cell', mode: 'auto', status: 'todo', completed_at: '2026-01-02T03:00:00.000Z', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'live-line', title: '让角色动画的分段参数经得起看', status: 'active', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z', nodes: ['n1'], holding: [{ id: 'n1', since: '2026-01-02T00:00:00.000Z' }], path: [] },
      { id: 'rest-line', title: '重做状态机：动作和位移共用一条时间轴', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T12:00:00.000Z', nodes: [], holding: [], path: [] },
      { id: 'done-line', title: 'AI 模型娘桌面打工小屋主线工程', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T03:00:00.000Z', nodes: ['n2'], holding: [], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({
    instructions: [{ id: 'i1', text: 'a sentence', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-01T00:00:00.000Z' }],
  }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/sparks.json': json({ version: 1, sparks: {} }),
})

const wide = { layers: ['project', 'global'] }
const chain = { layers: ['cycle', 'project', 'global'] }
const entry = (value, layer = 'project', extra = {}) => ({ value, layer, ...extra })
/* The dependency cells the shipped declarations state: a dependent plugin's knobs name the kit as
 * their parent, and the kit's own knobs subscribe to no parent. */
const dependent = { ...chain, requires: ['code'] }

/** A project reading at its factory values: the kit on, the inspection plugins on, both unset limits unstated, and the project's standing against the machine preset (overridable beside the entries). */
const projectReading = (over = {}, presetOver = {}) => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  preset: { globalPreset: 'code', projectPreset: 'code', differsFromGlobal: false, missingCode: false, ...presetOver },
  entries: {
    model: entry('-', 'default', { layers: ['cycle', 'project'] }),
    max_agents: entry('3', 'default', wide),
    parallel: entry('1', 'default', chain),
    worktree_mode: entry('fork', 'default', { ...wide, options: ['off', 'fork', 'reuse'] }),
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
    review_auto: entry('on', 'default', chain),
    max_review_rounds: entry('1', 'default', chain),
    file_split: entry('on', 'default', { ...dependent, plugin: 'file-split' }),
    split_line_threshold: entry('1500', 'default', { ...dependent, plugin: 'file-split' }),
    ...over,
  },
  routes: [],
})

/** A line reading: the line's own knobs, then every kit, review and plugin knob the declaration lets a line carry. */
const lineReading = (over = {}) => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  entries: {
    parallel: entry('2', 'cycle', chain),
    model: entry('-', 'default', { layers: ['cycle', 'project'] }),
    when_shelved: entry('stop', 'cycle', { layers: ['cycle'], options: ['stop', 'continue'] }),
    code: entry('on', 'default', chain),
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
  },
  routes: [],
})

/** Let the write loop's own re-read land: the pane's read effect fires on the tick, so a few render passes drain it. */
const drain = async (mounted, rounds = 3) => {
  for (let round = 0; round < rounds; round += 1) {
    await mounted.act(async () => { await Promise.resolve() })
    await mounted.settle()
  }
}

/** The typed word lands on Enter, the box's own commit beat. */
const enter = async (mounted, field) => {
  await mounted.act(async () => {
    field.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await mounted.settle()
}

const pane = (mounted) => mounted.container.querySelector('#pane-config')
/** How many nodes a selector finds: the absence checks read a number, so a failure prints one. */
const countOf = (root, selector) => (root === null ? 0 : root.querySelectorAll(selector).length)
const rowOf = (mounted, key) => pane(mounted).querySelector(`.superworker-cfgrow[data-key="${key}"]`)
const blockOf = (mounted, block) => pane(mounted).querySelector(`.superworker-cfgsec[data-block="${block}"]`)
const scopeButton = (mounted, scope) => [...pane(mounted).querySelectorAll('.superworker-cfgband .superworker-segbtn')]
  .find((one) => one.textContent === scope)

/** Open the settings view with both reads stubbed, and hand the recorded calls back. */
async function openSettings({ project = projectReading(), line = lineReading(), record = configRecord(), settingsForm = fakeSettingsForm({}), sessionStorageSeed } = {}) {
  const mounted = await mountBuiltPanel({ record, settingsForm, sessionStorageSeed })
  const writes = []
  const lineReads = []
  mounted.port.readConfig = async () => project
  mounted.port.readLineConfig = async (_session, _root, cycle) => {
    lineReads.push(cycle)
    return line
  }
  const record4 = (door, args) => { writes.push([door, ...args]) }
  mounted.port.setConfig = async (_session, _root, key, value) => { record4('set', [key, value]); return { ok: true, text: '' } }
  /* The host rides along on a host-keyed round and is recorded only when it was actually passed: every
   * other row's unset carries none, and a stand-in that always appended a word would misreport them. */
  mounted.port.unsetConfig = async (_session, _root, key, host) => {
    record4('unset', host === undefined || host === '' ? [key] : [key, host])
    return { ok: true, text: '' }
  }
  mounted.port.setLineConfig = async (_session, _root, cycle, key, value) => { record4('set-line', [cycle, key, value]); return { ok: true, text: '' } }
  mounted.port.unsetLineConfig = async (_session, _root, cycle, key, host) => {
    record4('unset-line', host === undefined || host === '' ? [cycle, key] : [cycle, key, host])
    return { ok: true, text: '' }
  }
  mounted.port.backfillProjectPreset = async (_session, _root, preset) => { record4('backfill', [preset]); return { ok: true, text: '' } }
  /* The completion press spends the host's own backfill road, not the per-key loop: if the port
   * loses the endpoint, the legacy bar writes through the road a factory machine refuses mid-run. */
  assert.equal(typeof mounted.panel.port.backfillProjectPreset, 'function',
    'the port does not expose the backfill endpoint the completion press spends')
  const opened = await mounted.openView('pane-config')
  assert.notEqual(opened, undefined, 'the settings view is reachable from its door')
  await mounted.settle()
  return { mounted, writes, lineReads }
}

const moduleOf = (mounted, block) => pane(mounted).querySelector(`.superworker-cfgmod[data-block="${block}"]`)

/** Unfold one module card on the scope in hand. */
async function unfold(mounted, block = 'kit') {
  const mod = moduleOf(mounted, block)
  await press(mounted, mod.querySelector('.superworker-cfgmod-head'))
  return mod.querySelector('.superworker-cfgmod-body')
}

/* ── The page's own shape: the band, the frequent rows, the folded block ────────────────────── */

test('the page opens on the project scope with the band, the frequent rows, the switches and the folded block', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings()
  try {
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
  } finally {
    await mounted.unmount()
  }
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
  const { mounted } = await openSettings({ record: initializedEmpty })
  try {
    assert.equal(mounted.container.querySelector('.superworker-none'), null,
      'an initialized workspace with no nodes is not the no-record empty state')
    const band = pane(mounted).querySelector('.superworker-cfgband')
    assert.notEqual(band, null, 'the settings page did not open for an initialized workspace')
    assert.equal(band.querySelector('.superworker-cfgband-path').textContent, '.superworker/config.json',
      'the project settings file is the one this workspace can edit')
    assert.ok(countOf(pane(mounted), '.superworker-cfgrow') > 0,
      'the project settings rows were not read')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The kit's gate: the parent off grays its rows, with the dependency word beside the name ── */

test('the kit off locks the kit card collapsed and keeps the kit switch alive in its header', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({ code: entry('off', 'project', chain) }),
  })
  try {
    const kit = moduleOf(mounted, 'kit')
    assert.equal(kit.classList.contains('is-collapsed-locked'), true)
    assert.equal(kit.querySelector('.superworker-cfgmod-chevbtn').disabled, true)
    assert.equal(countOf(kit, '.superworker-cfgmod-body'), 0)

    const offSwitch = kit.querySelector('.superworker-cfgswitch')
    assert.equal(offSwitch.getAttribute('aria-checked'), 'false')
    assert.deepEqual(writes, [])
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the kit switch answers when its kit is off: the press writes the project layer and nothing else', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({ code: entry('off', 'project', chain) }),
  })
  try {
    const kit = moduleOf(mounted, 'kit')
    await press(mounted, kit.querySelector('.superworker-cfgswitch'))
    assert.deepEqual(writes, [['set', 'code', 'on']], 'the press writes the kit switch, and nothing beside it')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The starter-preset standing: the difference line, and the older project's one press ────── */

test('a project whose preset fields differ from the machine says so in one line, with no button', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: false }),
  })
  try {
    const notice = pane(mounted).querySelector('.superworker-cfgnotice')
    assert.notEqual(notice, null, 'the standing line stands above the rows')
    assert.ok(notice.textContent.includes(word('common.preset.general')), 'it names the template the project drifts from')
    assert.equal(notice.querySelector('button'), null, 'a difference is annotated, not acted on')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('an older project missing its code setting gets the completion bar, and the press lands the preset in one backfill call', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: true }),
  })
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a line page carries no preset line: the standing is the project door\'s fact', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    project: projectReading({}, { globalPreset: 'general', projectPreset: null, differsFromGlobal: true, missingCode: true }),
  })
  try {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(pane(mounted).querySelector('.superworker-cfgnotice'), null,
      'the line page draws no standing line')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the line page shows kit and review module cards directly without an outer wrapper fold', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings()
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The column's edges: the width follows the drag, and only the settled value is written ──── */

/** jsdom has no pointer capture: the Grip reads these three to decide a move is a drag. */
function grabbable(mounted, grip) {
  grip.setPointerCapture = () => {}
  grip.hasPointerCapture = () => true
  grip.releasePointerCapture = () => {}
  return grip
}

/** The width the browser tab remembers right now. */
const rememberedWidth = (mounted) => {
  const raw = mounted.window.sessionStorage.getItem(VIEW_MEMORY_KEY)
  return raw === null ? undefined : JSON.parse(raw).configWidth
}

const dragTo = async (mounted, grip, from, to) => {
  await mounted.act(async () => {
    grip.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: from }))
    grip.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: to }))
  })
  await mounted.settle()
}

const release = async (mounted, grip, at) => {
  await mounted.act(async () => {
    grip.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: at }))
  })
  await mounted.settle()
  /* The document's echo rides one beat behind the release: the store's kick is a microtask, and the
   * pane's sync-to-document effect lands in the act after it. Draining it here is what makes the
   * next drag start from the settled value instead of being overwritten mid-drag. */
  await mounted.act(async () => { await Promise.resolve() })
  await mounted.settle()
}

test('the column has an edge on each side; a drag moves the width live and the tab remembers it once on release', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  const { mounted } = await openSettings({ settingsForm: form })
  try {
    const stage = pane(mounted).querySelector('.superworker-cfgstage')
    const column = stage.querySelector('.superworker-cfg')
    const edges = [...stage.querySelectorAll('.superworker-grip')]
    assert.equal(edges.length, 2, 'one edge stands on each side of the column')
    const [left, right] = edges.map((grip) => grabbable(mounted, grip))
    const width = () => column.style.getPropertyValue('--superworker-cfg-w')
    assert.equal(width(), '920px', 'a tab that remembers nothing starts the column at the factory width')

    /* The right edge dragged outward: the width follows while the pointer moves, and the document
     * hears nothing until the reader lets go. */
    await dragTo(mounted, right, 400, 440)
    assert.equal(width(), '1000px', 'the column follows the drag live: one edge moving Δ widens it by 2Δ')
    assert.equal(right.getAttribute('aria-valuenow'), '1000', 'the edge reports the width it is at')
    assert.equal(rememberedWidth(mounted), undefined, 'the tab has not heard of the drag yet')
    await release(mounted, right, 440)
    assert.equal(rememberedWidth(mounted), 1000, 'the release is what lands in the tab')
    assert.equal(form.writes.length, 0, 'the width never writes the settings document')

    /* The left edge dragged outward widens too: the same pair, mirrored. */
    await dragTo(mounted, left, 400, 380)
    assert.equal(width(), '1040px', 'the left edge moving outward widens the column')
    await release(mounted, left, 380)
    assert.equal(rememberedWidth(mounted), 1040, 'the mirrored drag lands the same way')

    /* Overshooting the drag stops at the column's ceiling, and one write carries the settled value. */
    await dragTo(mounted, right, 400, 700)
    assert.equal(width(), '1200px', 'the drag stops at the column\'s ceiling')
    await release(mounted, right, 700)
    assert.equal(rememberedWidth(mounted), 1200, 'the clamped value is what is remembered')

    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the edges answer the keyboard, and a double-click returns the column to its starting width', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  const { mounted } = await openSettings({
    settingsForm: form,
    sessionStorageSeed: { [VIEW_MEMORY_KEY]: JSON.stringify({ configWidth: 920 }) },
  })
  try {
    const stage = pane(mounted).querySelector('.superworker-cfgstage')
    const column = stage.querySelector('.superworker-cfg')
    const [left, right] = [...stage.querySelectorAll('.superworker-grip')].map((grip) => grabbable(mounted, grip))
    const width = () => column.style.getPropertyValue('--superworker-cfg-w')
    const key = async (grip, name, shift = false) => {
      await mounted.act(async () => {
        grip.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, shiftKey: shift }))
      })
      await mounted.settle()
    }

    /* The arrows move the edge the grip stands on: pressing right on the right edge widens, on the
     * left edge narrows — each edge travels the way it is pushed. */
    await key(right, 'ArrowRight')
    assert.equal(width(), '944px', 'one step on the right edge widens the column')
    await key(left, 'ArrowRight')
    assert.equal(width(), '920px', 'the same press on the left edge moves that edge: the column narrows back')
    await key(right, 'ArrowRight', true)
    assert.equal(width(), '968px', 'Shift takes the big step')

    await key(right, 'Home')
    assert.equal(width(), '480px', 'Home lands the column at its floor')
    await key(right, 'End')
    assert.equal(width(), '1200px', 'End lands the column at its ceiling')

    await release(mounted, right, 0)
    assert.equal(rememberedWidth(mounted), 1200, 'the keyboard settles like a drag does')

    await mounted.act(async () => {
      right.dispatchEvent(new mounted.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    await mounted.settle()
    assert.equal(width(), '920px', 'a double-click returns the column to the factory width')
    assert.equal(rememberedWidth(mounted), 920, 'and that return is remembered')
    assert.equal(form.writes.length, 0, 'the width never writes the settings document')

    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a config row locks until its read-back, keeps focus, ignores a second commit, and survives the pane being hidden', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings()
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('switching to the line scope reads that line\'s chain and draws its own page; switching back keeps the project page', { skip: bundleSkip }, async () => {
  const { mounted, lineReads } = await openSettings()
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a plugin that is off hides its limit row', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    project: projectReading({ issue_pool: entry('off', 'project', chain) }),
  })
  try {
    const body = await unfold(mounted, 'kit')
    assert.equal(countOf(body, '.superworker-cfgrow[data-key="issue_pool_weight_limit"]'), 0)
    assert.notEqual(body.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"]'), null)
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The current layer: the override ink and the plain text way off ─────────────────────────── */

test('a project value on the project layer takes the link ink and a reset that writes the entry off', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({ max_agents: entry('1', 'project', wide) }),
  })
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a line value on the line layer takes the link ink and an inherit-restore that writes the line entry off', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({ line: lineReading({ parallel: entry('4', 'cycle', chain) }) })
  try {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const row = rowOf(mounted, 'parallel')
    assert.equal(row.hasAttribute('data-override'), true)
    const reset = row.querySelector('.superworker-cfgreset')
    assert.equal(reset.textContent, word('config.action.inherit'), 'the line says what its reset restores')
    await press(mounted, reset)
    assert.deepEqual(writes, [['unset-line', 'live-line', 'parallel']], 'the press lands on the picked line\'s layer')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The review caps: the states are the pick's choices, the box states the count alone ─────── */

test('the acceptance cap draws the state pick: picking the unlimited word writes that word, and an empty box lands on the floor', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    const body = await unfold(mounted, 'review')
    const capRow = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"]')
    const pick = capRow.querySelector('select')
    assert.notEqual(pick, null, 'the states are choices now, not an empty-box convention')
    assert.equal(pick.value, 'fixed', 'a stated count stands on the fixed choice')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(pick, 'unlimited')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['set', 'max_review_rounds', 'unlimited']],
      'the unlimited choice writes the engine\'s own word, not an absence')

    /* The count box keeps its own beat: an empty commit lands on the floor — the same habit the
     * stepper's hands have — and never states a word of its own. */
    const box = capRow.querySelector('.superworker-numword')
    assert.equal(box.getAttribute('min'), '1', 'the count\'s floor is the count\'s own: 1 and up')
    await type(mounted, box, '')
    await enter(mounted, box)
    assert.deepEqual(writes, [['set', 'max_review_rounds', 'unlimited']],
      'clearing the box lands on the floor the reading already states, so nothing new is written')
    assert.equal(box.value, '1', 'the reading\'s copy is back in the box')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a cap read as unlimited wears that choice with its box dead, and the review cap\'s 0 reads as the pass choice', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({
      max_review_rounds: entry('unlimited', 'project', chain),
      node_review_rounds: entry('0', 'project', chain),
    }),
  })
  try {
    const body = await unfold(mounted, 'review')
    const capRow = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"]')
    assert.equal(capRow.querySelector('select').value, 'unlimited', 'the unlimited word selects itself')
    assert.equal(capRow.querySelector('.superworker-countmode-num').disabled, true,
      'a state that is not a count leaves the count dead')

    const roundsRow = body.querySelector('.superworker-cfgrow[data-key="node_review_rounds"]')
    assert.equal(roundsRow.querySelector('select').value, 'pass',
      'the cap\'s own 0 is the pass word, never a typed digit')
    assert.deepEqual(writes, [], 'reading alone writes nothing')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('picking the pass word writes the review cap\'s own 0, and the fixed word lands on the count floor', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    const body = await unfold(mounted, 'review')
    const roundsRow = body.querySelector('.superworker-cfgrow[data-key="node_review_rounds"]')
    const pick = roundsRow.querySelector('select')
    assert.equal(pick.value, 'unlimited', 'the reading says unlimited, so the unlimited choice stands')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(pick, 'pass')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['set', 'node_review_rounds', '0']],
      'the pass state writes the cap\'s own 0 — a stated value, never one the reader types')

    await mounted.act(async () => {
      setSelect.call(pick, 'fixed')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [
      ['set', 'node_review_rounds', '0'],
      ['set', 'node_review_rounds', '1'],
    ], 'the fixed word lands on the count floor when no count stands')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a number that is not a whole number of the row\'s floor is refused on the spot, and nothing is written', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    const body = await unfold(mounted, 'review')
    const box = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"] .superworker-numword')
    /* A number box cannot hold a word at all; the words it can hold and the record must not take are
     * a fraction and a negative. */
    for (const bad of ['1.5', '-1']) {
      await type(mounted, box, bad)
      await enter(mounted, box)
      assert.deepEqual(writes, [], `${JSON.stringify(bad)} must not reach the record`)
      assert.equal(box.value, '1', `${JSON.stringify(bad)} is put back to the reading`)
    }
  } finally {
    await mounted.unmount()
  }
})

test('a line\'s review cap leads with the inherit choice, and picking it takes the line\'s own entry off', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    line: lineReading({ node_review_rounds: entry('2', 'cycle', chain) }),
  })
  try {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const body = await unfold(mounted, 'review')
    const pick = body.querySelector('.superworker-cfgrow[data-key="node_review_rounds"] select')
    assert.notEqual(pick, null)
    assert.equal(pick.querySelector('option').value, 'inherit', 'the line\'s way off its layer leads the choices')
    assert.equal(pick.value, 'fixed', 'the line\'s own count stands on the fixed choice')

    const setSelect = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setSelect.call(pick, 'inherit')
      pick.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['unset-line', 'live-line', 'node_review_rounds']],
      'the inherit choice is the way off the line\'s layer, spent on the line\'s own entry')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The stepped box: hands on the whole-number rows, none on the two that stay plain ────────── */

test('a whole-number row draws the joined hands, a press writes one whole step at once, and the seconds row draws none', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({ parallel: entry('2', 'default', chain) }),
  })
  try {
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
    await unfold(mounted)
    const unsetRow = rowOf(mounted, 'issue_pool_weight_limit')
    const unsetBox = unsetRow.querySelector('.superworker-numword')
    assert.equal(unsetBox.value, '', 'the row stands unset before the press')
    await press(mounted, unsetRow.querySelector('.superworker-numstep > button'))
    assert.deepEqual(writes.slice(-1), [['set', 'issue_pool_weight_limit', '1']], 'the press lands on the floor')

    /* The two rows that draw no hands: the seconds threshold may carry a decimal, and the split
     * threshold is a count a reader types outright. */
    const secondsRow = rowOf(mounted, 'test_seconds_limit')
    assert.notEqual(secondsRow.querySelector('.superworker-numin'), null, 'the seconds threshold keeps the plain box')
    assert.equal(secondsRow.querySelector('.superworker-numstep'), null, 'and no hands on it')
    const splitRow = rowOf(mounted, 'split_line_threshold')
    assert.notEqual(splitRow.querySelector('.superworker-numin'), null, 'the split threshold keeps the plain box too')
    assert.equal(splitRow.querySelector('.superworker-numstep'), null, 'and no hands on it either')

    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a word typed into one row\'s box survives another row\'s write and the re-read that write lands', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The retired line-kind subscription ─────────────────────────────────────────────────────── */

test('no row draws an applicability note any more', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    line: lineReading({ test_seconds_limit: entry('-', 'default', chain) }),
  })
  try {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const body = await unfold(mounted, 'kit')
    const switchRow = body.querySelector('.superworker-cfgrow[data-key="test_audit"]')
    assert.notEqual(switchRow, null, 'the switch is still a line statement')
    assert.equal(countOf(pane(mounted), '.superworker-cfgrownote'), 0,
      'the applicability note is gone with the subscription it spelled')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a line\'s limit row names the inherited layer in its empty box, while an ordinary line number row and the project page keep the unset word', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({ line: lineReading({ parallel: entry('-', 'default', chain) }) })
  try {
    /* The project page's own limit rows inherit the factory's "unset": nothing sits below the
     * project layer, so the placeholder is the dictionary's own word. */
    const projectBody = await unfold(mounted, 'kit')
    assert.equal(projectBody.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"] .superworker-numin').getAttribute('placeholder'),
      word('common.unset'), 'the project page states the limit as unset, not as inherited')

    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    const lineBody = await unfold(mounted, 'kit')
    assert.equal(lineBody.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"] .superworker-numin').getAttribute('placeholder'),
      word('config.threshold.inherit'), 'the line\'s limit row says whose value its empty box shows')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numword').getAttribute('placeholder'),
      word('common.unset'), 'an ordinary line number row keeps the dictionary\'s word')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The line picker: the lens pill the rest of the panel answers "which line" through ────────── */

test('the line picker is the lens pill: the pill names the line, the list groups the record, a pick re-reads that line', { skip: bundleSkip }, async () => {
  const { mounted, lineReads } = await openSettings()
  try {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    assert.equal(countOf(pane(mounted), '.superworker-cfgband select'), 0,
      'the band carries no bare-id native select')
    const pill = pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pill')
    assert.notEqual(pill, null, 'the picker is the lens pill')
    assert.ok(pill.textContent.includes('让角色动画的分段参数经得起看'), 'the pill names the picked line by its record title')
    assert.equal(pane(mounted).querySelector('.superworker-cfgband .superworker-linehead-state').textContent, word('config.line.state.running'),
      'the state word stands beside the pill')

    await press(mounted, pill)
    const pop = pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pop')
    assert.notEqual(pop, null, 'the press opens the list')
    const rows = [...pop.querySelectorAll('.superworker-lens-item')]
    assert.deepEqual(rows.map((one) => one.getAttribute('data-cycle')), ['live-line', 'rest-line', 'done-line'],
      'the work\'s lines lead in record order, the delivered line follows')
    const labels = [...pop.querySelectorAll('.superworker-lens-group')].map((one) => one.textContent)
    assert.deepEqual(labels, [word('config.line.group.open'), word('config.line.group.archived')], 'two readings stand in one list, so both groups are labelled')

    await press(mounted, rows[2])
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-lens-pop'), 0, 'the list closed with the pick')
    assert.ok(pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pill').textContent.includes('AI 模型娘桌面打工小屋主线工程'),
      'the pill names the line now in hand')
    assert.deepEqual(lineReads, ['live-line', 'done-line'], 'the newly picked line was read')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a record with only work lines: the list stands unlabelled — one reading needs no header', { skip: bundleSkip }, async () => {
  /* The delivered line leaves the record: its cell goes adrift (no other line owns it), and the
   * two survivors are both in play. */
  const trimmed = configRecord()
  const state = JSON.parse(trimmed['.superworker/state.json'])
  state.cycles = state.cycles.filter((one) => one.id !== 'done-line')
  trimmed['.superworker/state.json'] = json(state)
  const { mounted } = await openSettings({ record: trimmed })
  try {
    await press(mounted, scopeButton(mounted, word('config.scope.line')))
    await press(mounted, pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pill'))
    const pop = pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pop')
    assert.equal(pop.querySelectorAll('.superworker-lens-group').length, 0,
      'a lone group is the list\'s own shape; a header over it would say what the list already shows')
    assert.equal(pop.querySelectorAll('.superworker-lens-item').length, 2, 'every line still a row')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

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
  const { mounted, writes } = await openSettings({ project: routeReading(null) })
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a route the host no longer advertises keeps its own option, and choosing the empty one takes the entry off', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({ project: routeReading('open-design/retired-model') })
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the token footprint bar lives in the scope band and updates between project and line scopes', { skip: bundleSkip }, async () => {
  const project = projectReading()
  const line = lineReading({
    code: entry('off', 'cycle', chain),
    review_auto: entry('off', 'cycle', chain),
    node_review_rounds: entry('0', 'cycle', chain),
  })
  const { mounted } = await openSettings({ project, line })
  try {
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
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('dsh host omits the antigravity capability hint under review_auto', { skip: bundleSkip }, async () => {
  const dsh = await openSettings()
  try {
    await unfold(dsh.mounted, 'review')
    const reviewRow = rowOf(dsh.mounted, 'review_auto')
    assert.notEqual(reviewRow, null)
    assert.equal(reviewRow.querySelector('[data-capability-note="review_auto"]'), null, 'dsh does not show the antigravity capability hint')
  } finally {
    await dsh.mounted.unmount()
  }
})
