/* The settings page's interaction face: the scope band, the folded block, the row states and the two
 * write roads, measured on the built panel mounted the way the shell mounts it.
 *
 * The pane's reads and writes are stubbed at the port (the real roads shell out to the engine), so a
 * case lays a reading down and judges what grew from it and what a press wrote back. What is pinned
 * is what could silently drift: the two scopes reading their own door, a closed plugin still showing
 * a limit, a warning that cannot be acted on, a reset that writes nothing, and an invalid number
 * reaching the record.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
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

const json = (value) => JSON.stringify(value, null, 2) + '\n'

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
    issue_pool_weight_limit: entry('-', 'default', { ...dependent, plugin: 'issue', recommended: 40 }),
    test_audit: entry('on', 'default', { ...dependent, plugin: 'test-audit' }),
    test_seconds_limit: entry('-', 'default', { ...dependent, plugin: 'test-audit', recommended: 10 }),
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
    issue_pool_weight_limit: entry('40', 'default', { ...dependent, recommended: 40 }),
    test_audit: entry('on', 'default', dependent),
    test_seconds_limit: entry('-', 'default', { ...dependent, recommended: 10 }),
    review_auto: entry('on', 'default', chain),
    max_review_rounds: entry('1', 'default', chain),
    file_split: entry('on', 'default', dependent),
    split_line_threshold: entry('1500', 'default', dependent),
    ...over,
  },
  routes: [],
})

const press = async (mounted, control) => {
  await mounted.act(async () => { control.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

/** Let the write loop's own re-read land: the pane's read effect fires on the tick, so a few render passes drain it. */
const drain = async (mounted, rounds = 3) => {
  for (let round = 0; round < rounds; round += 1) {
    await mounted.act(async () => { await Promise.resolve() })
    await mounted.settle()
  }
}

/** Type into a field the way a real keypress lands: the native setter, then the input event. */
const type = async (mounted, field, text) => {
  const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
  await mounted.act(async () => {
    setValue.call(field, text)
    field.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
  })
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
const advancedOf = (mounted) => pane(mounted).querySelector('.superworker-cfgsec.is-advanced')
const scopeButton = (mounted, scope) => [...pane(mounted).querySelectorAll('.superworker-cfgband .superworker-segbtn')]
  .find((one) => one.textContent === scope)

/** Open the settings view with both reads stubbed, and hand the recorded calls back. */
async function openSettings({ project = projectReading(), line = lineReading(), record = configRecord(), settingsForm = fakeSettingsForm({}) } = {}) {
  const mounted = await mountBuiltPanel({ record, settingsForm })
  const writes = []
  const lineReads = []
  mounted.port.readConfig = async () => project
  mounted.port.readLineConfig = async (_session, _root, cycle) => {
    lineReads.push(cycle)
    return line
  }
  const record4 = (door, args) => { writes.push([door, ...args]) }
  mounted.port.setConfig = async (_session, _root, key, value) => { record4('set', [key, value]); return { ok: true, text: '' } }
  mounted.port.unsetConfig = async (_session, _root, key) => { record4('unset', [key]); return { ok: true, text: '' } }
  mounted.port.setLineConfig = async (_session, _root, cycle, key, value) => { record4('set-line', [cycle, key, value]); return { ok: true, text: '' } }
  mounted.port.unsetLineConfig = async (_session, _root, cycle, key) => { record4('unset-line', [cycle, key]); return { ok: true, text: '' } }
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

/** Unfold the advanced block on the scope in hand. */
async function unfold(mounted) {
  await press(mounted, advancedOf(mounted).querySelector('.superworker-cfgadvhead'))
  return advancedOf(mounted).querySelector('.superworker-cfgadvbody')
}

/* ── The page's own shape: no left index, no source pills, no coverage count ─────────────────── */

test('the page opens on the project scope with the band, the frequent rows, the switches and the folded block — and no left index', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings()
  try {
    assert.equal(countOf(pane(mounted), '.superworker-cfgnav'), 0, 'the left category index is gone')
    assert.equal(countOf(pane(mounted), '.superworker-cfgitem'), 0, 'and its lines with it')
    assert.equal(countOf(pane(mounted), '.superworker-tag[data-layer]'), 0, 'no source capsule stands at a row\'s right end')
    assert.equal(countOf(pane(mounted), '.superworker-cfgitem-count'), 0, 'no coverage count survives either')

    const band = pane(mounted).querySelector('.superworker-cfgband')
    assert.equal(band.querySelectorAll('.superworker-segbtn').length, 2, 'the band offers the two scopes')
    assert.equal(scopeButton(mounted, '项目默认').getAttribute('aria-pressed'), 'true', 'the project scope stands first')
    assert.equal(band.querySelector('.superworker-cfgband-path').textContent, '.superworker/config.json',
      'the band names the file this scope writes')

    assert.deepEqual([...blockOf(mounted, 'common').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['model', 'max_agents', 'parallel'], 'the frequent rows lead, in their order')
    assert.deepEqual([...blockOf(mounted, 'kit').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['code', 'test_tier', 'doc_sync', 'issue_pool', 'test_audit', 'file_split'],
      'the kit switch, its knobs and the three dependents stand together')
    assert.deepEqual([...blockOf(mounted, 'review').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['node_review_rounds', 'on_review_limit'], 'the per-node review rows stand in their own block')
    assert.deepEqual([...blockOf(mounted, 'plugin').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['review_auto'], 'the drained-line acceptance is the one standalone inspection switch')
    const advanced = advancedOf(mounted)
    assert.equal(advanced.querySelector('.superworker-cfgadvhead').getAttribute('aria-expanded'), 'false',
      'the advanced block starts closed')
    assert.equal(countOf(advanced, '.superworker-cfgadvbody'), 0, 'and its rows are not drawn while closed')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The kit's gate: the parent off grays its rows, with the dependency word beside the name ── */

test('the kit off grays its dependents behind a disabled fieldset and the dependency word, and the kit switch itself stays alive', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({
    project: projectReading({ code: entry('off', 'project', chain) }),
  })
  try {
    for (const key of ['test_tier', 'doc_sync', 'issue_pool', 'test_audit', 'file_split']) {
      const row = rowOf(mounted, key)
      assert.notEqual(row.querySelector('fieldset[disabled]'), null, `${key} draws behind the disabled fieldset`)
      assert.equal(row.classList.contains('is-gated'), true, `${key} wears the gated row class`)
      assert.ok(row.querySelector('.superworker-cfgrownote').textContent.includes('code'),
        `${key} says which knob it waits for`)
    }
    const kitSwitch = rowOf(mounted, 'code')
    assert.equal(kitSwitch.querySelector('fieldset[disabled]'), null, 'the kit switch never grays itself')
    assert.equal(kitSwitch.classList.contains('is-gated'), false)
    /* The disabled switch answers no press: turning the kit off stays a reader's own act at its row. */
    const issueSwitch = rowOf(mounted, 'issue_pool').querySelector('.superworker-segbtn')
    await press(mounted, issueSwitch)
    assert.deepEqual(writes, [], 'a gated control writes nothing')

    /* A gated plugin with a stated limit draws its threshold row gated inside the fold, and warns
     * about nothing: the parent off is the reason it cannot fire, not a missing limit. */
    const head = advancedOf(mounted).querySelector('.superworker-cfgadvhead')
    assert.equal(head.querySelector('.superworker-cfgadvwarn'), null, 'the closed fold reports no warning')
    const body = await unfold(mounted)
    const limitRow = body.querySelector('.superworker-cfgrow[data-key="issue_pool_weight_limit"]')
    assert.notEqual(limitRow, null, 'the gated plugin\'s limit is still drawn — grayed, not hidden')
    assert.notEqual(limitRow.querySelector('fieldset[disabled]'), null, 'and it grays with its plugin')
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
    const kitSwitchRow = rowOf(mounted, 'code')
    await press(mounted, [...kitSwitchRow.querySelectorAll('.superworker-segbtn')].find((one) => one.textContent === '开'))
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
    assert.ok(notice.textContent.includes('文档与办公'), 'it names the template the project drifts from')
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
    await press(mounted, scopeButton(mounted, '单条管线'))
    assert.equal(pane(mounted).querySelector('.superworker-cfgnotice'), null,
      'the line page draws no standing line')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the line page folds the kit and the per-node review rows under their own subheads', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings()
  try {
    await press(mounted, scopeButton(mounted, '单条管线'))
    const body = await unfold(mounted)
    const heads = [...body.querySelectorAll('.superworker-cfgsubhead')].map((one) => one.textContent)
    assert.deepEqual(heads, ['代码工程套件', '单节点复审', '自动巡检 / 整线终验收', '巡检阈值覆盖（留空即继承项目）'],
      'the fold names its kit block, its review block, the inspection block the acceptance switch stands in, and its thresholds — review_auto never reads under the per-node review head')
    const kitRows = [...body.querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key)
    assert.deepEqual(kitRows, ['code', 'doc_sync', 'issue_pool', 'test_audit', 'file_split',
      'node_review_rounds', 'on_review_limit', 'review_auto',
      'issue_pool_weight_limit', 'test_seconds_limit', 'max_review_rounds', 'split_line_threshold'],
      'the fold\'s rows stand block by block — and no test_tier, which a line cannot state')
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

/** The document writes this test cares about: the view switch also keeps its own field, so the log holds more than the width's. */
const widthWrites = (form) => form.writes.filter((entry) => entry.ops.some((op) => op.path[0] === 'configWidth'))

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

test('the column has an edge on each side; a drag moves the width live and writes once on release', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  const { mounted } = await openSettings({ settingsForm: form })
  try {
    const stage = pane(mounted).querySelector('.superworker-cfgstage')
    const column = stage.querySelector('.superworker-cfg')
    const edges = [...stage.querySelectorAll('.superworker-grip')]
    assert.equal(edges.length, 2, 'one edge stands on each side of the column')
    const [left, right] = edges.map((grip) => grabbable(mounted, grip))
    const width = () => column.style.getPropertyValue('--superworker-cfg-w')
    assert.equal(width(), '920px', 'a document that says nothing starts the column at the factory width')

    /* The right edge dragged outward: the width follows while the pointer moves, and the document
     * hears nothing until the reader lets go. */
    await dragTo(mounted, right, 400, 440)
    assert.equal(width(), '1000px', 'the column follows the drag live: one edge moving Δ widens it by 2Δ')
    assert.equal(right.getAttribute('aria-valuenow'), '1000', 'the edge reports the width it is at')
    assert.equal(form.document().configWidth, undefined, 'the document has not heard of the drag yet')
    await release(mounted, right, 440)
    assert.equal(form.document().configWidth, 1000, 'the release is what lands on the document')
    assert.equal(widthWrites(form).length, 1, 'exactly one write went out')

    /* The left edge dragged outward widens too: the same pair, mirrored. */
    await dragTo(mounted, left, 400, 380)
    assert.equal(width(), '1040px', 'the left edge moving outward widens the column')
    await release(mounted, left, 380)
    assert.equal(form.document().configWidth, 1040, 'the mirrored drag lands the same way')

    /* Overshooting the drag stops at the column's ceiling, and one write carries the settled value. */
    await dragTo(mounted, right, 400, 700)
    assert.equal(width(), '1200px', 'the drag stops at the column\'s ceiling')
    await release(mounted, right, 700)
    assert.equal(form.document().configWidth, 1200, 'the clamped value is what is remembered')

    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the edges answer the keyboard, and a double-click returns the column to its starting width', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({ configWidth: 920 }, { writeLog: true })
  const { mounted } = await openSettings({ settingsForm: form })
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
    assert.equal(form.document().configWidth, 1200, 'the keyboard settles like a drag does')

    await mounted.act(async () => {
      right.dispatchEvent(new mounted.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    await mounted.settle()
    assert.equal(width(), '920px', 'a double-click returns the column to the factory width')
    assert.equal(form.document().configWidth, 920, 'and that return is written back')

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
    await press(mounted, scopeButton(mounted, '单条管线'))
    assert.deepEqual(lineReads, ['live-line'], 'the in-service line is read for the line scope')
    assert.equal(scopeButton(mounted, '单条管线').getAttribute('aria-pressed'), 'true')
    assert.equal(pane(mounted).querySelector('.superworker-cfgband .superworker-cfgband-path').textContent, 'state.json · policies',
      'the band names the file the line scope writes')
    assert.notEqual(pill(), null, 'the line picker stands beside the scope switch')
    assert.equal(pill().textContent.includes('让角色动画的分段参数经得起看'), true, 'the pill names the picked line the record\'s way')
    assert.equal(blockOf(mounted, 'common').querySelector('.superworker-cfgsecname').textContent, '管线常用')
    assert.deepEqual([...blockOf(mounted, 'common').querySelectorAll('.superworker-cfgrow')].map((row) => row.dataset.key),
      ['model', 'parallel', 'when_shelved'], 'the line\'s frequent rows come first')

    await press(mounted, scopeButton(mounted, '项目默认'))
    assert.equal(countOf(pane(mounted), '.superworker-cfgband .superworker-lens-pill'), 0, 'the project scope drops the line picker')
    assert.equal(blockOf(mounted, 'common').querySelector('.superworker-cfgsecname').textContent, '常用')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The warning, and the one press that clears it ──────────────────────────────────────────── */

test('an enabled plugin with no limit warns on its row, and the fold\'s own head says so while closed', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings()
  try {
    const issue = rowOf(mounted, 'issue_pool')
    assert.notEqual(issue.querySelector('.superworker-cfgwarn'), null, 'the row carries the warning triangle')
    assert.equal(issue.querySelector('.superworker-cfgwarn').getAttribute('aria-label'), '未设阈值，暂不触发',
      'the mark says what is missing, as its hover title rather than a second line')
    assert.equal(issue.querySelectorAll('.superworker-setcaption').length, 1,
      'the row keeps its one caption: no second sentence under the switch')
    assert.equal(issue.querySelector('.superworker-setlabel').classList.contains('is-warning'), true,
      'the name wears the warning ink')
    assert.equal(advancedOf(mounted).querySelector('.superworker-cfgadvhead .superworker-cfgadvwarn').textContent,
      '有启用项未设阈值', 'the closed block reports the warning on its head')

    assert.equal(rowOf(mounted, 'review_auto').querySelector('.superworker-cfgwarn'), null,
      'a plugin whose factory limit stands warns about nothing')
    assert.equal(rowOf(mounted, 'review_auto').querySelector('.superworker-cfgpreset'), null,
      'and offers no preset — its declaration recommends none')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the preset fills the declared recommendation through the project door, and only where a limit is missing', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    const preset = rowOf(mounted, 'issue_pool').querySelector('.superworker-cfgpreset')
    assert.notEqual(preset, null, 'the switch row offers the one-press fill while it warns')
    assert.equal(preset.textContent, '使用推荐值（40）', 'the value offered is the declaration\'s own')
    assert.equal(preset.classList.contains('is-warning'), true, 'and it wears the warning ink while the row warns')
    await press(mounted, preset)
    assert.deepEqual(writes, [['set', 'issue_pool_weight_limit', '40']],
      'the press writes the limit key on the project layer — the switch itself is untouched')

    /* Opened, the limit row carries the same press beside its box. */
    const body = await unfold(mounted)
    const limitRow = body.querySelector('.superworker-cfgrow[data-key="issue_pool_weight_limit"]')
    assert.notEqual(limitRow, null, 'the enabled plugin\'s limit stands inside the fold')
    assert.equal(limitRow.querySelector('.superworker-cfgpreset').textContent, '使用推荐值（40）')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a plugin that is off hides its limit row, and turning it off leaves no warning behind', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    project: projectReading({ issue_pool: entry('off', 'project', chain) }),
  })
  try {
    const body = await unfold(mounted)
    assert.equal(rowOf(mounted, 'issue_pool').querySelector('.superworker-cfgwarn'), null,
      'an off switch asks for no limit, so it warns about nothing')
    assert.equal(countOf(body, '.superworker-cfgrow[data-key="issue_pool_weight_limit"]'), 0,
      'a closed plugin\'s threshold is not drawn')
    assert.notEqual(body.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"]'), null,
      'the plugins still on keep theirs')
    assert.equal(advancedOf(mounted).querySelector('.superworker-cfgadvwarn').textContent, '有启用项未设阈值',
      'the folded head still reports the plugin that is on and has no limit')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The current layer: the override ink and the plain text way off ─────────────────────────── */

test('a project value on the project layer takes the link ink and a 重置 that writes the entry off', { skip: bundleSkip }, async () => {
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
    assert.equal(reset.textContent, '重置')
    await press(mounted, reset)
    assert.deepEqual(writes, [['unset', 'max_agents']], 'the press drops the project entry, not a value it will rewrite')

    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-cfgreset'), null,
      'a value inherited from below carries no reset: this page does not own it')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a line value on the line layer takes the link ink and a 恢复继承 that writes the line entry off', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({ line: lineReading({ parallel: entry('4', 'cycle', chain) }) })
  try {
    await press(mounted, scopeButton(mounted, '单条管线'))
    const row = rowOf(mounted, 'parallel')
    assert.equal(row.hasAttribute('data-override'), true)
    const reset = row.querySelector('.superworker-cfgreset')
    assert.equal(reset.textContent, '恢复继承', 'the line says what its reset restores')
    await press(mounted, reset)
    assert.deepEqual(writes, [['unset-line', 'live-line', 'parallel']], 'the press lands on the picked line\'s layer')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The review round cap: an empty box is "no bound", and a bad word writes nothing ─────────── */

test('the review round cap reads "unlimited" as an empty box, and an empty commit writes that word', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    const body = await unfold(mounted)
    const box = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"] .superworker-numin')
    assert.equal(box.value, '1', 'a stated round cap stands in the box')
    assert.equal(box.hasAttribute('placeholder'), true)

    await type(mounted, box, '')
    await enter(mounted, box)
    assert.deepEqual(writes, [['set', 'max_review_rounds', 'unlimited']],
      'clearing the box states the engine\'s own unlimited word — not a dropped entry')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a review cap read back as unlimited stands as an empty box saying 不限制', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    project: projectReading({ max_review_rounds: entry('unlimited', 'project', chain) }),
  })
  try {
    const body = await unfold(mounted)
    const row = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"]')
    const box = row.querySelector('.superworker-numin')
    assert.equal(box.value, '', 'the box holds no word it cannot print as a number')
    assert.equal(box.getAttribute('placeholder'), '不限制', 'and says what that empty box means')
    assert.equal(row.hasAttribute('data-override'), true, 'the entry lives on the project layer, so it is an override')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a number that is not a whole number of the row\'s floor is refused on the spot, and nothing is written', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    const body = await unfold(mounted)
    const box = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"] .superworker-numin')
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

test('the review round cap takes a native floor of 0, so 0 is written while a fraction and a negative stay refused', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings()
  try {
    /* The native floor follows the row's own: the cap's 0 is a value ("no round"), an ordinary
     * count's floor stays 1. */
    assert.equal(rowOf(mounted, 'max_agents').querySelector('.superworker-numin').getAttribute('min'), '1',
      'an ordinary count keeps the count floor')
    const body = await unfold(mounted)
    const box = body.querySelector('.superworker-cfgrow[data-key="max_review_rounds"] .superworker-numin')
    assert.equal(box.getAttribute('min'), '0', 'the cap\'s box states the floor its page already accepts')

    await type(mounted, box, '0')
    await enter(mounted, box)
    assert.deepEqual(writes, [['set', 'max_review_rounds', '0']],
      '0 is a whole number of this row\'s floor, so the page writes it')

    writes.length = 0
    for (const bad of ['1.5', '-1']) {
      await type(mounted, box, bad)
      await enter(mounted, box)
      assert.deepEqual(writes, [], `${JSON.stringify(bad)} must not reach the record`)
      assert.equal(box.value, '1', `${JSON.stringify(bad)} is put back to the reading`)
    }
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The retired line-kind subscription ─────────────────────────────────────────────────────── */

test('no row mutes its warning by a line kind any more, and the applicability note is gone', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({
    line: lineReading({ test_seconds_limit: entry('-', 'default', chain) }),
  })
  try {
    await press(mounted, scopeButton(mounted, '单条管线'))
    const body = await unfold(mounted)
    const switchRow = body.querySelector('.superworker-cfgrow[data-key="test_audit"]')
    assert.notEqual(switchRow, null, 'the switch is still a line statement')
    assert.notEqual(switchRow.querySelector('.superworker-cfgwarn'), null,
      'on with no limit anywhere: the warning stands on a line page too — no kind mutes it')
    assert.equal(countOf(pane(mounted), '.superworker-cfgrownote'), 0,
      'the applicability note is gone with the subscription it spelled')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a line\'s limit row says 继承项目 in its empty box, while an ordinary line number row and the project page keep 未设置', { skip: bundleSkip }, async () => {
  const { mounted } = await openSettings({ line: lineReading({ parallel: entry('-', 'default', chain) }) })
  try {
    /* The project page's own limit rows inherit the factory's "unset": nothing sits below the
     * project layer, so the placeholder is the dictionary's own word. */
    const projectBody = await unfold(mounted)
    assert.equal(projectBody.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"] .superworker-numin').getAttribute('placeholder'),
      '未设置', 'the project page states the limit as unset, not as inherited')

    await press(mounted, scopeButton(mounted, '单条管线'))
    const lineBody = await unfold(mounted)
    assert.equal(lineBody.querySelector('.superworker-cfgrow[data-key="test_seconds_limit"] .superworker-numin').getAttribute('placeholder'),
      '继承项目', 'the line\'s limit row says whose value its empty box shows')
    assert.equal(rowOf(mounted, 'parallel').querySelector('.superworker-numin').getAttribute('placeholder'),
      '未设置', 'an ordinary line number row keeps the dictionary\'s word')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/* ── The line picker: the lens pill the rest of the panel answers "which line" through ────────── */

test('the line picker is the lens pill: the pill names the line, the list groups the record, a pick re-reads that line', { skip: bundleSkip }, async () => {
  const { mounted, lineReads } = await openSettings()
  try {
    await press(mounted, scopeButton(mounted, '单条管线'))
    assert.equal(countOf(pane(mounted), '.superworker-cfgband select'), 0,
      'the band carries no bare-id native select')
    const pill = pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pill')
    assert.notEqual(pill, null, 'the picker is the lens pill')
    assert.ok(pill.textContent.includes('让角色动画的分段参数经得起看'), 'the pill names the picked line by its record title')
    assert.equal(pane(mounted).querySelector('.superworker-cfgband .superworker-linehead-state').textContent, '进行中',
      'the state word stands beside the pill')

    await press(mounted, pill)
    const pop = pane(mounted).querySelector('.superworker-cfgband .superworker-lens-pop')
    assert.notEqual(pop, null, 'the press opens the list')
    const rows = [...pop.querySelectorAll('.superworker-lens-item')]
    assert.deepEqual(rows.map((one) => one.getAttribute('data-cycle')), ['live-line', 'rest-line', 'done-line'],
      'the work\'s lines lead in record order, the delivered line follows')
    const labels = [...pop.querySelectorAll('.superworker-lens-group')].map((one) => one.textContent)
    assert.deepEqual(labels, ['在办', '已归档'], 'two readings stand in one list, so both groups are labelled')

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
    await press(mounted, scopeButton(mounted, '单条管线'))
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

const routeReading = (value, layer = 'project') => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  routes: [
    { provider: 'zai', model: 'glm-5.4', name: 'GLM-5.4', providerName: 'Z.ai' },
    { provider: 'google', model: 'flash', name: 'Flash-Lite Latest (free tier)', providerName: 'Google' },
  ],
  entries: { model: { value, layer, layers: ['cycle', 'project'] } },
})

test('the project route row offers the host catalogue, grouped by provider, and writes the route back', { skip: bundleSkip }, async () => {
  const { mounted, writes } = await openSettings({ project: routeReading('-') })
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
      ['', '跟随 DSH 默认模型'],
      ['zai/glm-5.4', 'GLM-5.4'],
      ['google/flash', 'Flash-Lite Latest (free tier)'],
    ], 'the value is the route the engine carries; the label is the provider\'s own name for the model')

    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(select, 'zai/glm-5.4')
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(writes, [['set', 'model', 'zai/glm-5.4']], 'the pick writes the route, and nothing else')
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
    assert.deepEqual(writes, [['unset', 'model']], 'the empty choice is the one road off this layer')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
