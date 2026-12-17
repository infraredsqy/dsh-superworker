/* The spark pane's light interaction loop: the park-one form in the pane's own corner, the parked
 * card's set-aside hand, the way over to what a promotion became, and the pane's own detail switch
 * — with the two facts the page's shape hangs on: no closed history, no band, and one parked idea
 * as one centred card.
 *
 * The data seam's page-free half — the two writes landing on the endpoints the host answers, and the
 * association's reading — lives in `tests/client-page-free-readings.test.mjs`; what stays here is
 * every case that mounts the pane.
 *
 * The pane itself (on the built panel): the park-one form holds still while its write is in flight
 * and clears — and folds its corner back — only when it landed; a parked card wears the set-aside
 * hand and a closed card wears none; an association the record can seat is a press that opens the
 * board scoped to the line — or, for a cell, focused on that cell, delivered or not (the lens reads
 * a picked line whole) — while one it cannot seat stays the static text it is; the pane's own
 * switch leads the filter and the settings row follows.
 *
 * Needs `lib/client.js` for the pane cases; `npm test` builds it first.
 *
 * Whole-file slow: every case left here mounts the whole built panel (jsdom + the 693KB bundle), so
 * `npm test` holds this file out of the fast lane (the `.slow.test.mjs` suffix) and
 * `SW_SLOW=1 npm test` is the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-spark-actions.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { spark, json } from './helpers/record-fixtures.mjs'
import { press, type } from './helpers/client-interact.mjs'
import { VIEW_MEMORY_KEY } from '../src/client/seams/view-memory.ts'

const viewSeed = (values) => ({ [VIEW_MEMORY_KEY]: JSON.stringify(values) })

/* ---- the pane itself, on the built panel ------------------------------------------------------ */

/**
 * One line (`c1`) coloring two cells in and holding the second, one delivered line (`c-past`) whose
 * cell is fully handed in, and seven sparks — one parked, one promoted to the held cell, one promoted
 * to a word the record cannot seat, one finished outside the pipeline, one set aside, one promoted to
 * the delivered line, one promoted to the delivered line's cell. Every source carries something, so
 * the pane draws its pool rather than a "nothing here".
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
      's-done': spark({ id: 's-done', title: 'an idea finished outside', status: 'done', created_at: '2026-01-16T00:00:00.000Z' }),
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

test('a parked card wears the done and set-aside hands; a promoted, done or dropped card wears none', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ sessionStorageSeed: viewSeed({ closedSparks: true }) })
  try {
    const cards = [...pane(mounted).querySelectorAll('.superworker-spark-card')]
    const openCard = cards.find((card) => card.classList.contains('is-open'))
    assert.notEqual(openCard, null, 'the parked idea is on the page')
    const hands = [...openCard.querySelectorAll('.superworker-spark-acts .superworker-mini')]
    assert.equal(hands.length, 2, 'a parked card carries the done and set-aside hands')

    const promotedCard = cards.find((card) => card.classList.contains('is-promoted') && card.textContent.includes('an idea turned into a cell'))
    assert.notEqual(promotedCard.querySelector('.superworker-spark-to'), null, 'a promoted card names what it became')
    assert.equal(promotedCard.querySelector('.superworker-spark-acts'), null, 'and carries no set-aside hand')
    const doneCard = cards.find((card) => card.classList.contains('is-done'))
    assert.notEqual(doneCard, undefined, 'a card finished outside the pipeline is on the page')
    assert.equal(doneCard.querySelector('.superworker-spark-to'), null, 'a done card claims no association')
    assert.equal(doneCard.querySelector('.superworker-spark-acts'), null, 'and carries no hand either: it is already closed')
    const droppedCard = cards.find((card) => card.classList.contains('is-dropped'))
    assert.equal(droppedCard.querySelector('.superworker-spark-to'), null, 'a set-aside card claims no association')
    assert.equal(droppedCard.querySelector('.superworker-spark-acts'), null, 'and carries no hand either: it is already aside')

    const doneCalls = []
    const dropCalls = []
    mounted.port.doneSpark = (...values) => { doneCalls.push(values); return Promise.resolve({ ok: true, text: '' }) }
    mounted.port.dropSpark = (...values) => { dropCalls.push(values); return Promise.resolve({ ok: true, text: '' }) }
    await press(mounted, hands[0])
    await press(mounted, hands[1])
    assert.deepEqual(doneCalls, [['render-check-session', '', 's-open']], 'the done press hands the parked idea\'s id to the host')
    assert.deepEqual(dropCalls, [['render-check-session', '', 's-open']], 'the set-aside press hands the parked idea\'s id to the host')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('an association the record can seat is the way over: the board opens on that line with the cell in focus', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await sparkPane({
    sessionStorageSeed: viewSeed({ closedSparks: true }),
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
    const drawn = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
      .map((card) => card.getAttribute('data-id')).sort()
    assert.deepEqual(drawn, ['n1', 'n2'], 'the line that owns the cell takes the scope')

    /* The cell is in focus: pressing it again would be the press that has nothing left to answer, so
     * the way in is a double press — two presses inside the map's own pair window. */
    const card = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="n2"]')
    assert.notEqual(card, null, 'the cell the association names is drawn')
    await press(mounted, card)
    assert.deepEqual(opened, [], 'a lone press on the card already in hand selects nothing new and opens nothing')
    await press(mounted, card)
    assert.deepEqual(opened, ['session-run'], 'the second press of the pair goes to the jumped cell\'s session')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('an association the record cannot seat stays text: no press, no false way over', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ sessionStorageSeed: viewSeed({ closedSparks: true }) })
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

test('the pane\'s own switch leads the filter, and the browser tab remembers the answer', { skip: bundleSkip }, async () => {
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
    assert.equal(JSON.parse(mounted.window.sessionStorage.getItem(VIEW_MEMORY_KEY)).closedSparks, true,
      'the same change is remembered for this browser tab')

    await press(mounted, segments[0])
    assert.equal(pane(mounted).querySelector('.superworker-spark-card.is-promoted'), null, 'the history is held back again')
    assert.equal(JSON.parse(mounted.window.sessionStorage.getItem(VIEW_MEMORY_KEY)).closedSparks, false,
      'and the switch back is remembered too')
    assert.equal(form.writes.length, 0, 'the filter never writes the settings document')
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

test('a promotion naming a delivered line lands on the map with that line as the scope: the lens reads a picked line whole', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ sessionStorageSeed: viewSeed({ closedSparks: true }) })
  try {
    const rows = [...pane(mounted).querySelectorAll('.superworker-spark-card.is-promoted')]
    const pastLine = rows.find((row) => row.textContent.includes('an idea turned into a delivered line'))
    const go = pastLine?.querySelector('.superworker-spark-to button')
    assert.notEqual(go, undefined, 'the record seats the word, so the way over stands')
    await press(mounted, go)

    assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true',
      'the ask lands on the map')
    const drawn = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
      .map((card) => card.getAttribute('data-id'))
    assert.deepEqual(drawn, ['n3'], 'the delivered line is the scope: its own cell is the drawing')
    assert.ok(mounted.container.querySelector('#pane-nodes #map-lens').textContent.includes('the delivered line'),
      'the pill names the line the ask landed on')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a promotion naming a delivered cell lands on the map the same road, its line the scope and the cell in focus', { skip: bundleSkip }, async () => {
  const mounted = await sparkPane({ sessionStorageSeed: viewSeed({ closedSparks: true }) })
  try {
    const rows = [...pane(mounted).querySelectorAll('.superworker-spark-card.is-promoted')]
    const pastCell = rows.find((row) => row.textContent.includes('an idea turned into a delivered cell'))
    const go = pastCell?.querySelector('.superworker-spark-to button')
    assert.notEqual(go, undefined, 'the record keeps the word seatable')
    await press(mounted, go)

    assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true',
      'the cell the promotion became answers on the map')
    const drawn = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
      .map((card) => card.getAttribute('data-id'))
    assert.deepEqual(drawn, ['n3'], 'its line\'s scope, drawn whole')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
