/* The spark pane's light interaction loop: the park-one form in the pane's own corner, the parked
 * card's set-aside hand, the way over to what a promotion became, and the pane's own detail switch
 * — with the two facts the page's shape hangs on: no closed history, no band, and one parked idea
 * as one centred card.
 *
 * The data seam (no DOM): the two writes land on the endpoints the host answers, arguments passed
 * positionally, and the association's reading — cell, line, or a word this record cannot seat — is
 * a pure function held to without a page.
 *
 * The pane itself (on the built panel): the park-one form holds still while its write is in flight
 * and clears — and folds its corner back — only when it landed; a parked card wears the set-aside
 * hand and a closed card wears none; an association the record can seat is a press that opens the
 * board scoped to the line — or, for a cell, focused on that cell — an association the map cannot
 * seat (a delivered line the milestone switch took off the page, or a cell folded into its phase's
 * card) opens the milestones page instead, while one it cannot seat stays the static text it is;
 * the pane's own switch leads the filter and the settings row follows.
 *
 * Needs `lib/client.js` for the pane cases; `npm test` builds it first.
 *
 *   node --test tests/client-spark-actions.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPanelPort } from '../src/client/data.ts'
import { readProject } from '../src/model/index.ts'
import { sparkLandingOf, sparkTargetOf } from '../src/client/spark-jump.ts'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { cycle, node, record, spark } from './helpers/record-fixtures.mjs'

/* ---- the data seam: which endpoint each write reaches, arguments as laid out ----------------- */

function fakeNamespace(answer = { ok: true, value: { ok: true, text: '' } }) {
  const calls = []
  const namespace = {}
  for (const method of ['watch', 'read', 'readSessions', 'addSpark', 'dropSpark']) {
    namespace[method] = async (...values) => {
      calls.push({ method, values })
      return answer
    }
  }
  return { calls, namespace }
}

test('the spark seams: park lands on addSpark, set-aside on dropSpark, arguments passed positionally', async () => {
  const { calls, namespace } = fakeNamespace()
  const port = createPanelPort({ get: (name) => (name === 'remote.superworker' ? namespace : undefined) })

  await port.addSpark('s1', 'C:\\picked', 'an idea worth parking', 'why it was parked')
  await port.dropSpark('s1', 'C:\\picked', 'sp-1')

  assert.deepEqual(calls, [
    { method: 'addSpark', values: ['s1', 'C:\\picked', 'an idea worth parking', 'why it was parked'] },
    { method: 'dropSpark', values: ['s1', 'C:\\picked', 'sp-1'] },
  ])
})

test('the carrier road names the same endpoints outright, with the named arguments', async () => {
  const calls = []
  const port = createPanelPort({
    get: (name) => (name === 'connection'
      ? { rpc: { call: async (path, endpoint, payload) => { calls.push({ path, endpoint, payload }); return { ok: true, value: { ok: true, text: '' } } } } }
      : undefined),
  })

  await port.addSpark('s1', 'C:\\picked', 'an idea', '')
  await port.dropSpark('s1', 'C:\\picked', 'sp-1')

  assert.deepEqual(calls.map((one) => one.endpoint), ['superworker/addSpark', 'superworker/dropSpark'])
  assert.deepEqual(calls[0].payload, { args: { sessionId: 's1', workspaceRoot: 'C:\\picked', title: 'an idea', note: '' } })
  assert.deepEqual(calls[1].payload, { args: { sessionId: 's1', workspaceRoot: 'C:\\picked', id: 'sp-1' } })
})

test('neither road connected: both spark writes refuse with the write face\'s own code', async () => {
  const port = createPanelPort({ get: () => undefined })
  assert.deepEqual(await port.addSpark('s1', '', 'an idea', ''), { ok: false, code: 'no-write-channel' })
  assert.deepEqual(await port.dropSpark('s1', '', 'sp-1'), { ok: false, code: 'no-write-channel' })
})

/* ---- what a promotion's association points at: a reading, not a guess ----------------------- */

const seating = readProject(record({
  nodes: { 'n-1': node({ id: 'n-1', title: 'one cell' }) },
  cycles: [cycle({ id: 'line-1' })],
}))

test('an association that names a cell reads as that cell', () => {
  assert.deepEqual(sparkTargetOf(seating, 'n-1'), { kind: 'node', id: 'n-1' })
})

test('one that names a line reads as that line', () => {
  assert.deepEqual(sparkTargetOf(seating, 'line-1'), { kind: 'cycle', id: 'line-1' })
})

test('a word that names both is the cell: the minted address outranks the reader\'s line name', () => {
  const both = readProject(record({
    nodes: { x: node({ id: 'x', title: 'a cell called x' }) },
    cycles: [cycle({ id: 'x' })],
  }))
  assert.deepEqual(sparkTargetOf(both, 'x'), { kind: 'node', id: 'x' })
})

test('an association the record cannot seat reads as nothing: no press that lands nowhere', () => {
  assert.equal(sparkTargetOf(seating, 'gone-elsewhere'), null)
})

/* ---- whether the board can seat the ask: the map's own fold decides --------------------------
 * One line in play coloring a live cell in, one delivered line whose cell is fully handed in. The
 * same fold the map draws with decides where a jump can land, so a landing and what the map really
 * draws can never disagree: the map stands on the work still in play, and the delivered past is the
 * achievements drawing's to read. */

const seatingWide = readProject(record({
  nodes: {
    'live-1': node({ id: 'live-1', title: 'a live cell' }),
    'past-1': node({ id: 'past-1', title: 'a delivered cell', status: 'completed', completed_at: '2026-03-02T00:00:00.000Z' }),
  },
  cycles: [
    cycle({ id: 'live', nodes: ['live-1'] }),
    cycle({ id: 'past', nodes: ['past-1'] }),
  ],
}))

test('an association the map holds seats on the map, whichever way it names', () => {
  assert.equal(sparkLandingOf(seatingWide, { kind: 'node', id: 'live-1' }), 'map')
  assert.equal(sparkLandingOf(seatingWide, { kind: 'cycle', id: 'live' }), 'map')
})

test('a delivered line and its cell land on the achievements drawing: the map answers with the work still in play', () => {
  assert.equal(sparkLandingOf(seatingWide, { kind: 'cycle', id: 'past' }), 'milestones')
  assert.equal(sparkLandingOf(seatingWide, { kind: 'node', id: 'past-1' }), 'milestones')
})

/* ---- the pane itself, on the built panel ------------------------------------------------------ */

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/**
 * One line (`c1`) coloring two cells in and holding the second, one delivered line (`c-past`) whose
 * cell is fully handed in, and six sparks — one parked, one promoted to the held cell, one promoted
 * to a word the record cannot seat, one set aside, one promoted to the delivered line, one promoted
 * to the delivered line's cell. Every source carries something, so the pane draws its pool rather
 * than a "nothing here".
 */
const paneRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the first cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
      n2: { title: 'the held cell', mode: 'auto', status: 'todo', dependencies: ['n1'], created_at: '2026-01-02T00:00:00.000Z', dsh_session: 'session-run' },
      n3: { title: 'a delivered cell', mode: 'auto', status: 'completed', dependencies: [], created_at: '2026-01-03T00:00:00.000Z', completed_at: '2026-01-05T00:00:00.000Z' },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c1', title: 'line one', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-06T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: ['n1', 'n2'], holding: [{ id: 'n2', since: '2026-01-06T00:00:00.000Z' }], path: [] },
      { id: 'c-past', title: 'the delivered line', created_at: '2026-01-03T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: ['n3'], holding: [], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({
    instructions: [{ id: 'i1', text: 'a sentence', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-01T00:00:00.000Z' }],
  }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/sparks.json': json({
    version: 1,
    sparks: {
      's-open': spark({ id: 's-open', created_at: '2026-01-10T00:00:00.000Z' }),
      's-node': spark({ id: 's-node', title: 'an idea turned into a cell', status: 'promoted', promoted_to: 'n2', created_at: '2026-01-11T00:00:00.000Z' }),
      's-ghost': spark({ id: 's-ghost', title: 'an idea whose target is gone', status: 'promoted', promoted_to: 'ghost-target', created_at: '2026-01-12T00:00:00.000Z' }),
      's-dropped': spark({ id: 's-dropped', title: 'an idea set aside', status: 'dropped', created_at: '2026-01-13T00:00:00.000Z' }),
      's-past': spark({ id: 's-past', title: 'an idea turned into a delivered line', status: 'promoted', promoted_to: 'c-past', created_at: '2026-01-14T00:00:00.000Z' }),
      's-fold': spark({ id: 's-fold', title: 'an idea turned into a delivered cell', status: 'promoted', promoted_to: 'n3', created_at: '2026-01-15T00:00:00.000Z' }),
    },
  }),
})

/** Open the spark pane and let it settle. */
async function sparkPane(options = {}) {
  const mounted = await mountBuiltPanel({ record: paneRecord(), ...options })
  const opened = await mounted.openView('pane-spark')
  assert.notEqual(opened, undefined, 'the spark view is reachable from the row or its menu')
  return mounted
}

const pane = (mounted) => mounted.container.querySelector('#pane-spark')

/**
 * Which pane is the shown one, by the panel's own contract: a pane carries `hidden` while another
 * one is the body. Read off the panes rather than off the row, because the row's own element for a
 * view depends on where the reader put it — a tab in the row, or an item under the menu.
 */
const shownPane = (mounted) => [...mounted.container.querySelectorAll('.superworker-pane')]
  .find((one) => one.hidden !== true)?.getAttribute('id')

/** Type into a field the way a real keypress lands: the native setter, then the input event. */
const type = async (mounted, field, words) => {
  const proto = field.tagName === 'TEXTAREA'
    ? mounted.window.HTMLTextAreaElement.prototype
    : mounted.window.HTMLInputElement.prototype
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value').set
  await mounted.act(async () => {
    setValue.call(field, words)
    field.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
  })
}

const press = async (mounted, control) => {
  await mounted.act(async () => { control.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

/**
 * The park-one form, unfolded out of the pane's own corner: the disc pressed, the form it holds
 * read off the pane.
 */
async function openedSparkForm(mounted) {
  const paneEl = pane(mounted)
  await press(mounted, paneEl.querySelector('.superworker-ofab-pin'))
  return {
    corner: paneEl.querySelector('.superworker-ofab'),
    title: paneEl.querySelector('.superworker-ofab-form input.superworker-textin'),
    note: paneEl.querySelector('.superworker-ofab-form textarea'),
    add: paneEl.querySelector('.superworker-ofab-form .superworker-btn'),
    cancel: paneEl.querySelector('.superworker-ofab-form .superworker-mini'),
  }
}

test('the park-one form holds still while its write is in flight, clears and closes when it lands, keeps the words when the pool refuses', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane()
  try {
    const { corner, title, note, add, cancel } = await openedSparkForm(mounted)
    assert.notEqual(corner, null, 'the spark pane carries the shared corner')
    assert.notEqual(cancel, null, 'the form carries its way back out')
    await type(mounted, title, '  an idea worth parking  ')
    await type(mounted, note, '  keep this  ')

    const said = []
    let land
    mounted.port.addSpark = (...values) => {
      said.push(values)
      return new Promise((resolve) => { land = resolve })
    }
    await press(mounted, add)
    /* No workspace was picked in this boot, so the write carries the empty root: the session's own. */
    assert.deepEqual(said, [['render-check-session', '', 'an idea worth parking', 'keep this']],
      'the form hands the words on trimmed, the note optional')
    assert.equal(title.disabled, true, 'the title box does not take edits while the call is in flight')
    assert.equal(note.disabled, true, 'the note box does not either')
    assert.equal(add.disabled, true, 'the press does not fire twice')

    await mounted.act(async () => { land({ ok: true, text: 'Spark created: s-9' }) })
    await mounted.settle()
    assert.equal(title.value, '', 'a landed write clears the idea')
    assert.equal(note.value, '', 'and the note beside it')
    assert.equal(title.disabled, false, 'the form takes edits again once the write has landed')
    assert.equal(corner.classList.contains('is-open'), false, 'a landed write folds its own corner back')

    await press(mounted, corner.querySelector('.superworker-ofab-pin'))
    await type(mounted, title, 'an idea the pool will refuse')
    mounted.port.addSpark = async () => ({ ok: false, code: 'tool-refused', detail: 'the pool said no' })
    await press(mounted, add)
    assert.equal(title.value, 'an idea the pool will refuse', 'a refused write keeps the reader\'s words for revision')
    assert.equal(corner.classList.contains('is-open'), true, 'and the corner stands so the words can be revised')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a parked card wears the set-aside hand; a promoted or dropped card wears none', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ settingsForm: fakeSettingsForm({ showClosedSparks: true }) })
  try {
    const cards = [...pane(mounted).querySelectorAll('.superworker-spark-card')]
    const openCard = cards.find((card) => card.classList.contains('is-open'))
    assert.notEqual(openCard, null, 'the parked idea is on the page')
    assert.notEqual(openCard.querySelector('.superworker-spark-acts .superworker-mini'), null, 'a parked card carries the set-aside hand')

    const promotedCard = cards.find((card) => card.classList.contains('is-promoted') && card.textContent.includes('an idea turned into a cell'))
    assert.notEqual(promotedCard.querySelector('.superworker-spark-to'), null, 'a promoted card names what it became')
    assert.equal(promotedCard.querySelector('.superworker-spark-acts'), null, 'and carries no set-aside hand')
    const droppedCard = cards.find((card) => card.classList.contains('is-dropped'))
    assert.equal(droppedCard.querySelector('.superworker-spark-to'), null, 'a set-aside card claims no association')
    assert.equal(droppedCard.querySelector('.superworker-spark-acts'), null, 'and carries no hand either: it is already aside')

    const calls = []
    mounted.port.dropSpark = (...values) => { calls.push(values); return Promise.resolve({ ok: true, text: '' }) }
    await press(mounted, openCard.querySelector('.superworker-spark-acts .superworker-mini'))
    assert.deepEqual(calls, [['render-check-session', '', 's-open']], 'the press hands the parked idea\'s id to the host')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('an association the record can seat is the way over: the board opens on that line with the cell in focus', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await sparkPane({
    settingsForm: fakeSettingsForm({ showClosedSparks: true }),
    openSession: (target) => { opened.push(target) },
    /* The seat's own session hook: the roster the press is admitted by — 'session-run' is held. */
    useSessions: (select) => select({ ids: ['session-run'], byId: {} }),
  })
  try {
    const go = [...pane(mounted).querySelectorAll('.superworker-spark-card.is-promoted .superworker-spark-to button')]
      .find((one) => one.textContent === 'n2')
    assert.notEqual(go, undefined, 'the seatable association is a press')
    await press(mounted, go)

    const nodesTab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
    assert.equal(nodesTab.getAttribute('aria-selected'), 'true', 'the press opens the board')
    assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'a cell ask stands the map in front')
    /* The line that owns the cell takes the scope: the map draws that line's cells and nothing else. */
    const drawn = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
      .map((card) => card.getAttribute('data-id')).sort()
    assert.deepEqual(drawn, ['n1', 'n2'], 'the line that owns the cell takes the scope')

    /* The cell is in focus: a press on it now goes to its session straight away — the same hand a
     * card already in focus answers to, which is the map's own focus reading. */
    const card = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="n2"]')
    assert.notEqual(card, null, 'the cell the association names is drawn')
    await press(mounted, card)
    assert.deepEqual(opened, ['session-run'], 'the jumped cell is the focused one: the first press goes to its session')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('an association the record cannot seat stays text: no press, no false way over', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ settingsForm: fakeSettingsForm({ showClosedSparks: true }) })
  try {
    const ghostRow = [...pane(mounted).querySelectorAll('.superworker-spark-card.is-promoted')]
      .find((row) => row.textContent.includes('an idea whose target is gone'))
    assert.notEqual(ghostRow, undefined, 'the promoted row is on the page')
    const tail = ghostRow.querySelector('.superworker-spark-to')
    assert.notEqual(tail, null)
    assert.equal(tail.querySelector('button'), null, 'the record cannot seat it, so it is not a press')
    assert.match(tail.textContent, /ghost-target/u, 'the record\'s own word stands as it was written')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the pane\'s own switch leads the filter, and the settings row follows it', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { watchCount: true, writeLog: true })
  const mounted = await sparkPane({ settingsForm: form })
  try {
    const segments = [...pane(mounted).querySelectorAll('.superworker-seg .superworker-segbtn')]
    assert.equal(segments.length, 2, 'two levels, both named')
    assert.equal(segments[0].getAttribute('aria-pressed'), 'true', 'the page opens on the parked ideas')
    assert.equal(pane(mounted).querySelector('.superworker-spark-card.is-promoted'), null, 'the closed history is held back')

    await press(mounted, segments[1])
    assert.equal(segments[1].getAttribute('aria-pressed'), 'true', 'the press puts the switch in the other level')
    assert.notEqual(pane(mounted).querySelector('.superworker-spark-card.is-promoted'), null, 'the closed history joins the page')
    assert.ok(form.writes.some((write) => write.ops.some((op) => op.path[0] === 'showClosedSparks' && op.value === true)),
      'the same change is written back to the settings document')

    await press(mounted, segments[0])
    assert.equal(pane(mounted).querySelector('.superworker-spark-card.is-promoted'), null, 'the history is held back again')
    assert.ok(form.writes.some((write) => write.ops.some((op) => op.path[0] === 'showClosedSparks' && op.value === false)),
      'and the switch back is written back too')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/**
 * The same board with only parked ideas in the pool: no promoted spark, nothing set aside — no
 * closed history anywhere for the band to stand over.
 */
const parkedOnlyRecord = () => {
  const full = paneRecord()
  full['.superworker/sparks.json'] = json({
    version: 1,
    sparks: {
      's-one': spark({ id: 's-one', title: 'the first parked idea', created_at: '2026-01-10T00:00:00.000Z' }),
      's-two': spark({ id: 's-two', title: 'the second parked idea', created_at: '2026-01-11T00:00:00.000Z' }),
    },
  })
  return full
}

test('no closed history, no band, and no entry row at the top: the pool of parked ideas opens as the grid', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ record: parkedOnlyRecord() })
  try {
    const sparkPaneEl = pane(mounted)
    assert.equal(sparkPaneEl.querySelector('.superworker-add'), null, 'the top entry row is gone: the pool is read, not edited from above')
    assert.equal(sparkPaneEl.querySelector('.superworker-band'), null, 'no closed history, no lean/full pair and no census')
    assert.notEqual(sparkPaneEl.querySelector('.superworker-ofab-pin'), null, 'the park-one form lives in the pane\'s own corner instead')
    const cards = [...sparkPaneEl.querySelectorAll('.superworker-spark-card')]
    assert.equal(cards.length, 2, 'both parked ideas are on the page')
    assert.equal(sparkPaneEl.querySelector('.superworker-spark-grid.is-single'), null, 'two ideas flow as the grid')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a lone parked idea stands as one centred card, with no band over it', { skip: bundleSkip }, async () => {
  const lone = parkedOnlyRecord()
  lone['.superworker/sparks.json'] = json({
    version: 1,
    sparks: { 's-one': spark({ id: 's-one', title: 'the only parked idea', created_at: '2026-01-10T00:00:00.000Z' }) },
  })
  const mounted = await sparkPane({ record: lone })
  try {
    assert.notEqual(pane(mounted).querySelector('.superworker-spark-grid.is-single'), null, 'one idea is one card, not a stretched grid')
    assert.equal(pane(mounted).querySelector('.superworker-band'), null, 'and no band stands over a pool with no history')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('an association the map cannot seat opens the achievements drawing, not a map that points at nothing', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ settingsForm: fakeSettingsForm({ showClosedSparks: true }) })
  try {
    const rows = [...pane(mounted).querySelectorAll('.superworker-spark-card.is-promoted')]
    const pastLine = rows.find((row) => row.textContent.includes('an idea turned into a delivered line'))
    const go = pastLine?.querySelector('.superworker-spark-to button')
    assert.notEqual(go, undefined, 'the record still seats the word, so the way over stands')
    await press(mounted, go)

    assert.equal(shownPane(mounted), 'pane-nodes',
      'a delivered line lands on the board')
    assert.equal(mounted.container.querySelector('#node-mode-milestones').getAttribute('aria-pressed'), 'true',
      'and the board stands the achievements drawing in front')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a cell folded into its delivered phase lands on the achievements drawing too', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ settingsForm: fakeSettingsForm({ showClosedSparks: true }) })
  try {
    const rows = [...pane(mounted).querySelectorAll('.superworker-spark-card.is-promoted')]
    const pastCell = rows.find((row) => row.textContent.includes('an idea turned into a delivered cell'))
    const go = pastCell?.querySelector('.superworker-spark-to button')
    assert.notEqual(go, undefined, 'the record keeps the word seatable, as part of the past')
    await press(mounted, go)

    assert.equal(mounted.container.querySelector('#node-mode-milestones').getAttribute('aria-pressed'), 'true',
      'the cell the past folds answers on the achievements drawing')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
