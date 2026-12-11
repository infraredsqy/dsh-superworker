/* The built browser half, mounted on its own: the artifact the package ships is handed to the shell,
 * boots onto a roster, draws itself, walks every pane, and leaves the console clean.
 *
 * The record comes from the in-memory port stand-in, so this file needs no `.superworker` directory on disk,
 * no `superworker` command and no fixture of its own: the panel reads through a port. The panel's copy and
 * layout are deliberately not measured here — they move far more often than the four things below,
 * and a test pinning them costs an edit per change; the readings that do need a record are walked by
 * hand. The readings from a record that are measured here are which lines the panel names — the
 * record tells of one cell two lines color into their subgraph and one cell only a line holds, and
 * the board's two drawings have to say both — and which lines each drawing's scope control offers:
 * a delivered phase is no row on the map with the milestones off, and still a row on the list. The
 * map's touch road has its own file
 * (`client-map-gesture`): it is the map's wiring, not this artifact smoke test's business.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/` without that build and
 * this file skips itself, saying so.
 *
 * Whole-file slow: it boots the whole built panel and walks every pane (jsdom + the 693KB bundle),
 * so `npm test` holds this file out of the fast lane (the `.slow.test.mjs` suffix) and
 * `SW_SLOW=1 npm test` is the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-render.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { ANCHOR_VIEW_IDS, VIEW_IDS } from '../src/host/settings-fields.ts'
import { zh } from '../src/client/locales/zh.ts'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'

/** The word the locale table gives a key, so the copy is never pinned twice. */
const word = (key) => zh[key]

/** What the board's scope is at this moment is not drawn as a control any more — a line is read by
 * asking for it (an achievement's topology, a promoted spark's association) — so the drawings are
 * read directly: the cells the map draws and the rows the list stands up. */

/** The cells the map draws as their own cards, by id. */
const drawnCells = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')].map((card) => card.getAttribute('data-id'))

/** The cells the list stands up, by id — the list's sections, not the chronicle's folded rows that
 * wear the same row. */
const listedCells = (container) => [...container.querySelectorAll('#pane-nodes .superworker-sec .superworker-row')].map((row) => row.getAttribute('data-id'))

/** Press a tab by the pane it controls, and let what it starts land. */
const openPane = async (mounted, pane) => {
  const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === pane)
  assert.notEqual(tab, undefined, `the ${pane} tab is not in the tab strip`)
  await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

/** Press one of the node page's three drawings, and let what it starts land. */
const openDrawing = async (mounted, mode) => {
  const control = mounted.container.querySelector(`#node-mode-${mode}`)
  assert.notEqual(control, null, `the ${mode} drawing is not offered`)
  await mounted.act(async () => { control.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

/** The exact moment a card's hover ends with: the card appends its press word while it is focused. */
const cardMomentOf = (container, id) => {
  const said = container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`).getAttribute('title')
  const go = ` · ${word('map.card.go')}`
  return (said.endsWith(go) ? said.slice(0, -go.length) : said).split(' · ').slice(-1)[0]
}

/** A record with something in every one of the five sources: the panes draw content rather than an empty state. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: {
        title: 'the first node',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-01-01T00:00:00.000Z',
        completed_at: '2026-01-02T00:00:00.000Z',
        dependencies: [],
      },
      n2: {
        title: 'the second node',
        mode: 'manual',
        status: 'todo',
        created_at: '2026-01-04T00:00:00.000Z',
        dependencies: ['n1'],
      },
      n3: {
        title: 'a shelved one',
        mode: 'auto',
        status: 'shelved',
        created_at: '2026-01-05T00:00:00.000Z',
        dependencies: ['n1'],
      },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c1',
        title: 'a cycle',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-06T00:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['n1', 'n2'],
        holding: [{ id: 'n2', since: '2026-01-06T00:00:00.000Z' }],
        path: [
          { node: 'n1', started_at: '2026-01-01T00:00:00.000Z', ended_at: '2026-01-02T00:00:00.000Z', result: 'completed' },
        ],
      },
      {
        /* The same cell colored in a second time: two lines own n1, and a card's foot names both. */
        id: 'c2',
        title: 'a rerun cycle',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-07T00:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['n1'],
        holding: [],
        path: [
          { node: 'n1', started_at: '2026-01-03T00:00:00.000Z', ended_at: '2026-01-03T01:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
  '.superworker/instructions.json': json({
    instructions: [
      { id: 'i1', text: 'something the user said', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-07T00:00:00.000Z', resolved_at: null, note: 'a note' },
      { id: 'i2', text: 'a line taken back', scope: 'cycle', target: 'stage', state: 'archived', cycle: 'c1', node: null, at: '2026-01-03T00:00:00.000Z', resolved_at: '2026-01-08T00:00:00.000Z', note: null },
    ],
  }),
  '.superworker/issues/issues.json': json({
    version: 1,
    issues: {
      p1: {
        id: 'p1',
        title: 'a defect',
        severity: 'P1',
        status: 'open',
        module: 'mod-a',
        source: 'review',
        decision: 'fix',
        discovered: '2026-01-08T00:00:00.000Z',
        updated_at: '2026-01-09T00:00:00.000Z',
        check_count: 2,
        files: ['a.ts'],
        description: 'what is wrong',
        suggestion: 'what to do',
      },
    },
  }),
  '.superworker/sparks.json': json({
    version: 1,
    sparks: {
      s1: { id: 's1', title: 'an idea parked for later', note: 'worth keeping', status: 'open', promoted_to: null, created_at: '2026-01-10T00:00:00Z' },
      s2: { id: 's2', title: 'an idea turned into a node', note: '', status: 'promoted', promoted_to: 'n2', created_at: '2026-01-11T00:00:00Z' },
      s3: { id: 's3', title: 'an idea set aside', note: '', status: 'dropped', promoted_to: null, created_at: '2026-01-12T00:00:00Z' },
    },
  }),
})

/** A record with one delivered phase and one line still in play: the map can fold the first into a
 *  card and draw the second, so the two drawings' scope rows really can differ. */
const deliveredRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      p1: {
        title: 'an early step',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-02-01T00:00:00.000Z',
        completed_at: '2026-02-02T00:00:00.000Z',
        dependencies: [],
      },
      p2: {
        title: 'its follower',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-02-02T00:00:00.000Z',
        completed_at: '2026-02-03T00:00:00.000Z',
        dependencies: ['p1'],
      },
      r1: {
        title: 'work in hand',
        mode: 'auto',
        status: 'todo',
        created_at: '2026-02-04T00:00:00.000Z',
        dependencies: ['p2'],
      },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'phase-one',
        title: 'a delivered phase',
        created_at: '2026-02-01T00:00:00.000Z',
        updated_at: '2026-02-03T00:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['p1', 'p2'],
        holding: [],
        path: [
          { node: 'p1', started_at: '2026-02-01T00:00:00.000Z', ended_at: '2026-02-02T00:00:00.000Z', result: 'completed' },
          { node: 'p2', started_at: '2026-02-02T00:00:00.000Z', ended_at: '2026-02-03T00:00:00.000Z', result: 'completed' },
        ],
      },
      {
        id: 'live',
        title: 'the open line',
        created_at: '2026-02-04T00:00:00.000Z',
        updated_at: '2026-02-04T00:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['r1'],
        holding: [],
        path: [],
      },
    ],
  }),
})

test('this build: the shell loads, the panel draws, every tab opens, cycle names read in full, the console stays clean', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, act, container, ledger, loaded, panel, asked, consoleErrors, settle } = mounted

  /* ---- what the shell got: one spec under this id, and a factory that exports apply ---- */
  assert.equal(loaded?.id, 'dsh-superworker', 'the shell knows this build by its id')
  assert.equal(typeof mounted.client.apply, 'function', 'this build exports apply')

  /* ---- what it installed: one service, three rows on the roster ---- */
  assert.equal(panel?.id, 'superworker', 'the panel registered as a service')
  assert.equal(ledger.size, 3, `this layer registers three: ${[...ledger.keys()].join(', ')}`)

  /* ---- what it drew ---- */
  assert.notEqual(container.querySelector('.superworker-page'), null, 'the panel page is drawn')
  assert.ok((container.textContent ?? '').length > 0, 'there are words on the panel')
  assert.ok(asked.includes('watch'), 'it opened the host half\'s channel for the records')

  /* Every pane its tabs point at: press each one, and the thing it says it controls has to be there
   * and to be the shown one. The tab set is read off the panel, so a pane added or dropped later
   * moves both sides together. */
  const tabs = mounted.tabs()
  assert.ok(tabs.length > 0, 'the tab strip is drawn')
  for (const tab of tabs) {
    await act(async () => { tab.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await settle()
    const pane = container.querySelector(`#${String(tab.getAttribute('aria-controls'))}`)
    assert.notEqual(pane, null, `the "${tab.textContent}" tab is missing`)
    assert.equal(tab.getAttribute('aria-selected'), 'true', `pressing "${tab.textContent}" did not select it`)
  }

  /* The board draws one reading two ways, and the two have to agree about which cells they hold.
   * The drawing is read where the reader sees it: open the board, read its cards, then switch it to
   * the list and read its rows. The map's touch road belongs to `client-map-gesture`; here the
   * drawing is only read, never dragged. */
  const boardTab = tabs.find((tab) => tab.getAttribute('aria-controls') === 'pane-nodes')
  assert.notEqual(boardTab, undefined, 'the board tab is not in the tab strip')
  await act(async () => { boardTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await settle()
  /* A card's foot names every line the model says owns this cell, in the model's own order — the
   * lines whose subgraph colors it in first, then the one holding it — and a cell no line owns wears
   * no id at all. Printing only the first owner leaves a cell that is merely in a line's hand with
   * no name on it, so the three cells below are the whole of this reading. */
  const tagsOf = (id) => {
    const card = container.querySelector(`.superworker-mnode[data-id="${id}"]`)
    assert.notEqual(card, null, `card ${id} is not on the map`)
    return [...card.querySelectorAll('.superworker-mtag')].map((tag) => tag.textContent)
  }
  assert.deepEqual(tagsOf('n1'), ['c1·c2'], 'a cell two cycles color in: both are printed, in record order')
  assert.deepEqual(tagsOf('n2'), ['c1'], 'a cycle only holds it, does not color it in: that cycle still prints')
  assert.deepEqual(tagsOf('n3'), [], 'no cycle owns it and none holds it: no tag printed')

  /* The other drawing of the same reading. The scope is the board's own control, and both drawings
   * read it: over the whole workspace the list holds every cell the map draws. */
  const modeBtn = (mode) => container.querySelector(`#node-mode-${mode}`)
  const rows = () => [...container.querySelectorAll('#pane-nodes .superworker-row')].map((row) => row.getAttribute('data-id'))
  assert.equal(modeBtn('map').getAttribute('aria-pressed'), 'true', 'the board opens on the map')
  await act(async () => { modeBtn('detail').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await settle()
  assert.deepEqual(rows().sort(), ['n1', 'n2', 'n3'], 'over the whole workspace the list holds every cell')
  /* The band's right end counts what is in hand — the same sections the list groups by, counted.
   * The number is not a word, so it is the number this reads: one waiting for a person, one in a
   * line's hand, and nothing ready, which is a zero and so stands no pill. The count is a reading
   * and answers no press. */
  const counted = () => [...container.querySelectorAll('#pane-nodes .superworker-count .superworker-pill .superworker-num')].map((num) => num.textContent)
  assert.deepEqual(counted(), ['1', '1'], 'over the whole workspace the band counts the cells in hand')
  assert.equal(container.querySelectorAll('#pane-nodes .superworker-count .superworker-state.is-gate').length, 1, 'the waiting count wears the pause mark its rows wear')
  assert.equal(container.querySelectorAll('#pane-nodes .superworker-count .superworker-state.is-run').length, 1, 'the count of what a line holds wears the ring its rows wear')
  assert.equal(container.querySelectorAll('#pane-nodes .superworker-count button').length, 0, 'the count answers no press')
  /* A cell walked by two lines says so on its row, and only over the whole workspace: a page reading
   * one line would wear that line's word on every row. */
  const rowTagsOf = (id) => [...container.querySelector(`#pane-nodes .superworker-row[data-id="${id}"]`).querySelectorAll('.superworker-mtag')].map((tag) => tag.textContent)
  assert.deepEqual(rowTagsOf('n1'), ['c1·c2'], 'the row names both lines the cell belongs to')

  /* The third drawing: the delivered past. This record has none, so the drawing is its one empty
   * sentence — and the band still holds the switch's own place, so moving between the three moves
   * nothing else. */
  await act(async () => { modeBtn('milestones').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await settle()
  assert.equal(modeBtn('milestones').getAttribute('aria-pressed'), 'true', 'the press stands the achievements drawing in front')
  const pane = container.querySelector('#pane-nodes')
  assert.equal(pane.querySelectorAll('.superworker-chron-entry').length, 0, 'no delivered line, no entry')
  assert.ok((pane.textContent ?? '').includes(word('milestones.empty')), 'the drawing says its one sentence')
  await act(async () => { modeBtn('map').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await settle()
  const cards = [...container.querySelectorAll('.superworker-mnode')].map((card) => card.getAttribute('data-id'))
  assert.deepEqual(cards.sort(), ['n1', 'n2', 'n3'], 'the map is back, drawing every cell it drew before')
  await mounted.unmount()

  assert.deepEqual(consoleErrors, [], 'there is an error in the console')
})

test('a pane that fails to draw keeps the workshop up: the guard says so, the catch is loud, coming back retries', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, React, act, client, container, consoleErrors } = mounted

  /* The wiring proof is the healthy mount itself: every pane body now draws behind a guard, the
   * panel above drew clean, and no guard tripped on its own. */
  assert.notEqual(container.querySelector('.superworker-page'), null, 'the panel is drawn behind the guards')

  /* The guard pressed directly, on a root of its own: the child throws while `broken` stands, on
   * every attempt — the stand-in for a pane whose drawing went wrong (the overview's measure-loop
   * crash was exactly one of these, and without the guard it retired the whole center cell). A
   * throw-once child would not do: React retries a failed render once before a boundary may
   * catch it, so the child must still be broken on the retry. The flag moves between draws,
   * never inside one. The sentence is this case's own, so the panel's wording stays out of the
   * unit's hands. */
  const { PaneBoundary } = client
  const { createRoot } = await import('react-dom/client')
  let broken = true
  const FlakyPane = () => {
    if (broken) throw new Error('the drawing went wrong')
    return React.createElement('p', null, 'the pane drew')
  }
  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  const draw = async (active) => {
    await act(async () => {
      root.render(
        React.createElement(PaneBoundary, { pane: 'probe', active, said: 'the pane could not be drawn' }, React.createElement(FlakyPane)),
      )
    })
  }

  await draw(true)
  assert.equal(holder.textContent, 'the pane could not be drawn', 'a pane that cannot draw says so in its own place')
  assert.ok(consoleErrors.some((line) => line.includes('did not draw')), 'the catch is loud: a crash must leave a traceable line')

  /* Still broken, the reader leaves and comes back: the re-arm re-runs the pane, and a crash that
   * still happens crashes again — the sentence returns, loud a second time. */
  await draw(false)
  await draw(true)
  assert.equal(holder.textContent, 'the pane could not be drawn', 'a pane that is still broken says so again')
  const loud = () => consoleErrors.filter((line) => line.includes('did not draw')).length
  assert.equal(loud(), 2, 'each crash is loud exactly once')

  /* A pane whose fault is gone heals on the way back: the flag lifts while the pane is away, and
   * the re-arm's retry draws the body instead of the sentence. */
  broken = false
  await draw(false)
  await draw(true)
  assert.equal(holder.textContent, 'the pane drew', 'coming back retries the pane, and a healed one draws again')
  assert.equal(holder.querySelector('.superworker-none'), null, 'no sentence stands over a drawn pane')
  assert.equal(loud(), 2, 'a healed draw crashes no third time')

  await act(async () => { root.unmount() })
  holder.remove()
  await mounted.unmount()
})

test('a workspace with no record keeps the tab strip: every view still opens, and the one sentence stands under each', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: {} })
  const { container, consoleErrors } = mounted

  /* All five sources missing is the one nothing-to-draw state that keeps its tabs: the sentence
   * replaces each pane's body, and the row stays so the reader can move between the views. The row
   * opens on the working set and the rest waits under the menu — both roads lead to every view, so
   * each one is opened by whichever road it stands on and has to say its sentence once there. */
  const anchors = mounted.tabs()
  assert.equal(anchors.length, ANCHOR_VIEW_IDS.length, 'the row opens on the anchors over an empty workspace')
  for (const id of VIEW_IDS) {
    const opened = await mounted.openView(`pane-${id}`)
    assert.notEqual(opened, undefined, 'every view is reachable, in the row or under the menu')
    const sentence = container.querySelector('.superworker-none p')
    assert.notEqual(sentence, null, 'the view has no sentence under it')
    assert.ok((sentence.textContent ?? '').length > 0, 'the sentence under the view has no words')
    assert.equal(container.querySelector('.superworker-stage'), null, 'an empty pane stage stands beside the sentence')
  }

  await mounted.unmount()
  assert.deepEqual(consoleErrors, [], 'there is an error in the console')
})

test('the spark pane opens on the parked ideas only; the platform switch puts the promoted and dropped rows back', { skip: bundleSkip }, async () => {
  /* The default document: the switch is off, so the pane must hold the parked spark and nothing
   * else — a promoted row on this page with the switch off is the behaviour the switch exists to
   * forbid. */
  const narrow = await mountBuiltPanel({ record: record() })
  const press = async (mounted, pane) => {
    const opened = await mounted.openView(pane)
    assert.notEqual(opened, undefined, `the ${pane} view is not reachable`)
  }
  const titles = (container) => [...container.querySelectorAll('#pane-spark .superworker-spark-title')].map((one) => one.textContent)
  await press(narrow, 'pane-spark')
  assert.deepEqual(titles(narrow.container), ['an idea parked for later'], 'with the switch off the page holds the parked ideas only')
  assert.deepEqual(narrow.consoleErrors, [], 'there is an error in the console')
  await narrow.unmount()

  /* The switch on: the whole pool, in the reading order the model gave it, and a promoted row says
   * what it became. */
  const wide = await mountBuiltPanel({ record: record(), settingsForm: fakeSettingsForm({ showClosedSparks: true }) })
  await press(wide, 'pane-spark')
  assert.deepEqual(
    titles(wide.container),
    ['an idea parked for later', 'an idea turned into a node', 'an idea set aside'],
    'with the switch on the closed history joins the parked ideas, in reading order',
  )
  const promoted = [...wide.container.querySelectorAll('#pane-spark .superworker-spark-card')]
    .find((row) => row.classList.contains('is-promoted'))
  assert.equal(promoted.querySelector('.superworker-spark-to').textContent, 'n2', 'the promoted row names what it became')
  const dropped = [...wide.container.querySelectorAll('#pane-spark .superworker-spark-card')]
    .find((row) => row.classList.contains('is-dropped'))
  assert.equal(dropped.querySelector('.superworker-spark-to'), null, 'a dropped row draws no association')
  assert.deepEqual(wide.consoleErrors, [], 'there is an error in the console')
  await wide.unmount()
})

test('SettingsSection forwards port to its module rows and reads/writes global answer without a session', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, React, act, client, settle } = mounted
  const { SettingsSection } = client
  const { createRoot } = await import('react-dom/client')

  let current = 'plain'
  let pool = 'off'
  const calls = []
  const port = {
    source: 'remote',
    async readGlobalConfig(sessionId, workspaceRoot) {
      calls.push(['readGlobalConfig', sessionId, workspaceRoot])
      return {
        workspaceRoot: '',
        ok: true,
        text: '',
        refusal: null,
        entries: {
          answer: { value: current, layer: 'global', options: ['technical', 'plain'], layers: ['project', 'global'] },
          /* The issue plugin's own action knob, on the machine layer like the terminology level: the
           * pool with its page is installed by factory, and this switch is the one that decides whether
           * it also inserts. */
          issue_pool: { value: pool, layer: 'global', layers: ['node', 'cycle', 'project', 'global'] },
        },
      }
    },
    async setGlobalConfig(sessionId, workspaceRoot, key, value) {
      calls.push(['setGlobalConfig', sessionId, workspaceRoot, key, value])
      if (key === 'answer') current = value
      if (key === 'issue_pool') pool = value
      return { ok: true, text: '' }
    },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(SettingsSection, { port }))
  })
  await settle()

  /* The page is its module cards: with every card folded, no row is drawn under any of them — the
   * answer's own picker and the issue pool's action switch both live inside a card's body. */
  assert.ok(holder.querySelectorAll('.superworker-settings-mod').length > 0, 'the page stands on its module cards')
  assert.equal(holder.querySelectorAll('.superworker-settings-mod-body').length, 0,
    'folded, no card draws its rows')

  /* The core card leads the modules tree, and its body holds the answer row: a pick that names the
   * record's own key beside its label, the way every settings row states its knob. */
  const core = holder.querySelector('.superworker-settings-mod')
  await act(async () => { core.querySelector('.superworker-settings-mod-head').click() })
  await settle()
  const coreBody = core.querySelector('.superworker-settings-mod-body')
  assert.notEqual(coreBody, null, 'the press opens the core card')
  const answerRow = [...coreBody.querySelectorAll('.superworker-settings-sub-row')]
    .find((row) => row.querySelector('.superworker-settings-plugin-id')?.textContent === 'answer')
  assert.notEqual(answerRow, undefined, 'the answer row states its key beside its name')
  const select = answerRow.querySelector('.superworker-settings-pick select')
  assert.notEqual(select, null, 'the answer row renders a select dropdown when port is connected')
  assert.equal(select.value, 'plain')
  assert.deepEqual([...select.options].map((o) => o.value), ['technical', 'plain'])
  assert.ok(calls.some((c) => c[0] === 'readGlobalConfig'), 'readGlobalConfig was called')

  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
    setter.call(select, 'technical')
    select.dispatchEvent(new window.Event('change', { bubbles: true }))
  })
  await settle()

  assert.ok(calls.some((c) => c[0] === 'setGlobalConfig' && c[3] === 'answer' && c[4] === 'technical'), 'setGlobalConfig wrote technical')
  assert.equal(select.value, 'technical')

  /* The issue pool's action switch lives under its own card, folded like the rest: open that card
   * and the row is there — the action switch of the one plugin that both keeps records and inserts. */
  const issueMod = [...holder.querySelectorAll('.superworker-settings-mod')]
    .find((mod) => mod.querySelector('.superworker-settings-mod-head .superworker-settings-plugin-id')?.textContent === 'issue')
  assert.notEqual(issueMod, undefined, 'the issue pool\'s module card is on the page')
  await act(async () => { issueMod.querySelector('.superworker-settings-mod-head').click() })
  await settle()
  const actionRowOf = () => [...issueMod.querySelectorAll('.superworker-settings-sub-row')]
    .find((row) => row.querySelector('.superworker-settings-plugin-id')?.textContent === 'issue_pool')
  const actRow = actionRowOf()
  assert.notEqual(actRow, undefined, 'the action switch stands under the plugin it belongs to')
  assert.notEqual(actRow.querySelector('.superworker-settings-label').textContent.length, 0,
    'the action row is named in the reader\'s language')
  assert.equal(actRow.querySelector('.superworker-settings-switch').getAttribute('aria-checked'), 'false',
    'the factory value of the action switch is off, though the plugin itself is installed')

  /* The action switch writes the plugin's own knob onto the machine layer — the same road the
   * terminology level takes — and the re-read shows the value it landed on. */
  await act(async () => {
    actRow.querySelector('.superworker-settings-switch').click()
  })
  await settle()
  assert.ok(calls.some((c) => c[0] === 'setGlobalConfig' && c[3] === 'issue_pool' && c[4] === 'on'),
    'the action switch wrote issue_pool on')
  assert.equal(actionRowOf()?.querySelector('.superworker-settings-switch').getAttribute('aria-checked'), 'true',
    'and the row now reads the value that landed')

  await act(async () => { root.unmount() })
  holder.remove()
  await mounted.unmount()
})

/**
 * The action switch belongs to the plugin above it: with the knob gone from the reading, the engine
 * scans no such folder, so the module card stays (the plugin itself is installed) but cannot open —
 * and the row it would stand on is not there, invented nowhere.
 */
test('a knob the reading does not hold stands on no row: its module card cannot open, and nothing is invented in its place', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, React, act, client, settle } = mounted
  const { SettingsSection } = client
  const { createRoot } = await import('react-dom/client')

  const port = {
    source: 'remote',
    async readGlobalConfig() {
      return {
        workspaceRoot: '',
        ok: true,
        text: '',
        refusal: null,
        /* No issue_pool: the folder is not installed, so its knobs left the reading with it. */
        entries: {
          answer: { value: 'plain', layer: 'global', options: ['technical', 'plain'], layers: ['project', 'global'] },
        },
      }
    },
    async setGlobalConfig() { return { ok: true, text: '' } },
  }

  const holder = window.document.createElement('div')
  window.document.body.appendChild(holder)
  const root = createRoot(holder)
  await act(async () => {
    root.render(React.createElement(SettingsSection, { port }))
  })
  await settle()

  const issueMod = [...holder.querySelectorAll('.superworker-settings-mod')]
    .find((mod) => mod.querySelector('.superworker-settings-mod-head .superworker-settings-plugin-id')?.textContent === 'issue')
  assert.notEqual(issueMod, undefined, 'the issue pool\'s module card still stands: the plugin itself is installed')
  const chev = issueMod.querySelector('.superworker-settings-mod-chevbtn')
  assert.equal(chev.disabled, true, 'a card whose body would hold nothing cannot open')
  assert.equal(chev.hasAttribute('aria-expanded'), false, 'and it states no expanded state at all')
  assert.equal(holder.querySelector('.superworker-settings-mod-body'), null,
    'no body is drawn for the row to stand in')
  assert.equal([...holder.querySelectorAll('.superworker-settings-sub-row')]
    .some((row) => row.querySelector('.superworker-settings-plugin-id')?.textContent === 'issue_pool'), false,
    'no action row is invented for a knob the reading does not hold')

  await act(async () => { root.unmount() })
  holder.remove()
  await mounted.unmount()
})

test('the board opens on the map and the work still in play: the delivered phase is off this page, and the achievements drawing is where it stands', { skip: bundleSkip }, async () => {
  /* The recent lens stands on the day's work: a delivered phase's cells are off the page while a
   * line is still in play. The past is not lost — it is the second drawing's whole content, one
   * entry per delivered line — and moving between the drawings moves nothing else. */
  const mounted = await mountBuiltPanel({ record: deliveredRecord() })
  await openPane(mounted, 'pane-nodes')
  assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'the board opens on the map')
  assert.deepEqual(drawnCells(mounted.container), ['r1'], 'the work in hand is drawn')

  await openDrawing(mounted, 'milestones')
  const entries = [...mounted.container.querySelectorAll('#pane-nodes .superworker-chron-entry')]
  assert.deepEqual(entries.map((one) => one.getAttribute('data-cycle')), ['phase-one'],
    'the delivered phase is one entry on the achievements drawing')

  await openDrawing(mounted, 'map')
  assert.deepEqual(drawnCells(mounted.container), ['r1'], 'switching back, the map is still the work in play')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('everything delivered: the recent lens walks the newest delivered line back onto the page, and the pill names it 「近期」', { skip: bundleSkip }, async () => {
  /* The bug this answers: a record whose every cell has come out drew an empty canvas. The recent
   * lens walks the delivered lines back, newest first — so the page is the newest line's own
   * drawing, and 「全部」 in the lens is the record whole. */
  const record = () => ({
    '.superworker/ideas.json': json({
      nodes: {
        p1: { title: 'an early step', mode: 'auto', status: 'completed', created_at: '2026-02-01T00:00:00.000Z', completed_at: '2026-02-02T00:00:00.000Z', dependencies: [] },
        p2: { title: 'its follower', mode: 'auto', status: 'completed', created_at: '2026-02-02T00:00:00.000Z', completed_at: '2026-02-03T00:00:00.000Z', dependencies: ['p1'] },
        o1: { title: 'an older line\'s cell', mode: 'auto', status: 'completed', created_at: '2026-01-01T00:00:00.000Z', completed_at: '2026-01-02T00:00:00.000Z', dependencies: [] },
        stray: { title: 'a delivered cell no line owns', mode: 'auto', status: 'completed', created_at: '2026-01-03T00:00:00.000Z', completed_at: '2026-01-04T00:00:00.000Z', dependencies: [] },
      },
    }),
    '.superworker/state.json': json({
      cycles: [
        { id: 'older', title: 'an older line', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: ['o1'], holding: [], path: [] },
        { id: 'phase-one', title: 'a delivered phase', created_at: '2026-02-01T00:00:00.000Z', updated_at: '2026-02-03T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: ['p1', 'p2'], holding: [], path: [] },
      ],
    }),
    '.superworker/instructions.json': json({ instructions: [] }),
    '.superworker/issues/issues.json': json({ issues: {} }),
  })
  const mounted = await mountBuiltPanel({ record: record() })
  await openPane(mounted, 'pane-nodes')
  assert.deepEqual(drawnCells(mounted.container).sort(), ['o1', 'p1', 'p2'],
    'the delivered lines walk back onto the page newest first, not an empty canvas')
  assert.equal(mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="stray"]'), null,
    'a delivered cell no line owns stays off the recent page')
  await mounted.unmount()
  const wide = await mountBuiltPanel({ record: record(), settingsForm: fakeSettingsForm({ mapLens: 'all' }) })
  await openPane(wide, 'pane-nodes')
  assert.deepEqual(drawnCells(wide.container).sort(), ['o1', 'p1', 'p2', 'stray'],
    '「全部」 takes the record whole, the unowned delivered cell with it')
  assert.deepEqual(wide.consoleErrors, [], 'there is an error in the console')
  await wide.unmount()
})

test('the lens control: the pill opens the list, a row picks its line, the lens words read off the tables', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: deliveredRecord() })
  await openPane(mounted, 'pane-nodes')

  const word = (key) => zh[key]
  const pill = mounted.container.querySelector('#pane-nodes #map-lens')
  assert.notEqual(pill, null, 'the lens pill stands at the field\'s corner')
  assert.equal(pill.getAttribute('aria-expanded'), 'false', 'the pill opens shut')
  assert.ok(pill.textContent.includes(word('map.lens.recent')), 'the pill names the lens the page stands on')

  const lensRegion = mounted.container.querySelector('#pane-nodes .superworker-lens')
  await mounted.act(async () => { pill.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.equal(pill.getAttribute('aria-expanded'), 'true', 'the press opens the list')
  const pop = lensRegion.querySelector('.superworker-lens-pop')
  assert.notEqual(pop, null, 'the list is in the page')
  const modes = [...pop.querySelectorAll('.superworker-segbtn')]
  assert.deepEqual(modes.map((one) => one.textContent), [word('map.lens.recent'), word('map.lens.all')], 'the two base lenses, both named')
  assert.equal(modes[0].getAttribute('aria-pressed'), 'true', 'the lens in play is pressed')
  const rows = [...pop.querySelectorAll('.superworker-lens-item')]
  assert.deepEqual(rows.map((one) => one.getAttribute('data-cycle')), ['live', 'phase-one'],
    'the line in play leads, the delivered line follows')
  assert.ok(rows[1].querySelector('.superworker-num').textContent.length > 0, 'a row carries its cell count')

  /* A row's press picks its line: the drawing is that line's cells, and the pill names the line. */
  await mounted.act(async () => { rows[1].dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.deepEqual(drawnCells(mounted.container).sort(), ['p1', 'p2'], 'the picked line\'s own cells are the drawing')
  assert.ok(pill.textContent.includes('a delivered phase'), 'the pill names the picked line')
  assert.equal(pill.querySelector('.superworker-lens-clear') !== null, true, 'the pill carries its way back')
  const scopeCells = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mnode')]
  const lit = scopeCells.filter((one) => one.classList.contains('is-lit'))
  assert.equal(lit.length, scopeCells.length, 'under one scope the line\'s cells all wear the ink')

  /* The × hands the page back to the base lens, and the list says so. */
  await mounted.act(async () => { pill.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  await mounted.act(async () => {
    lensRegion.querySelector('.superworker-lens-clear').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
  })
  await mounted.settle()
  assert.deepEqual(drawnCells(mounted.container), ['r1'], 'back on the base lens: the work in play again')
  assert.equal(mounted.container.querySelector('#pane-nodes .superworker-lens-clear'), null, 'the × leaves with the pick')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('a card\'s line tag picks its line the same road the lens row does: the drawing is the line whole, the pill names it, the × stands', { skip: bundleSkip }, async () => {
  /* The tag on a card's foot is the second road to a line's scope — the lens list's row is the
   * first — and both must land the page in one place. The tag's press picks its line without the
   * list ever having been opened, so the page reads exactly as a row's press leaves it: the
   * drawing becomes the line's own cells (the adrift one leaves with the base lens it stood on),
   * the pill names the line, and the pill carries its way back. */
  const mounted = await mountBuiltPanel({ record: record() })
  await openPane(mounted, 'pane-nodes')
  const pill = mounted.container.querySelector('#pane-nodes #map-lens')
  assert.notEqual(pill, null, 'the lens pill stands at the field\'s corner')
  assert.equal(pill.querySelector('.superworker-lens-clear'), null, 'no line picked yet: no × on the pill')
  assert.deepEqual(drawnCells(mounted.container).sort(), ['n1', 'n2', 'n3'], 'the base lens holds every cell, the adrift one with it')
  const tag = mounted.container.querySelector('.superworker-mnode[data-id="n2"] .superworker-mtag')
  assert.notEqual(tag, null, 'the card in a line\'s hand wears its line\'s tag')
  assert.equal(tag.textContent, 'c1', 'the tag names the line the press will pick')
  await mounted.act(async () => { tag.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.deepEqual(drawnCells(mounted.container).sort(), ['n1', 'n2'], 'the tag\'s line is the drawing, its whole node set, the adrift cell gone')
  assert.ok(pill.textContent.includes('a cycle'), 'the pill names the picked line, as a row\'s press would')
  assert.notEqual(pill.querySelector('.superworker-lens-clear'), null, 'the pill carries its way back, as after a row\'s press')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('a real mouse press lands whole on the open list: pointerdown does not close it before the click', { skip: bundleSkip }, async () => {
  /* A browser press is four events in order — pointerdown, mousedown, mouseup, click — and the
   * browser hands them over in separate tasks. The field's outside-close used to answer every
   * pointerdown, so a press on a row unmounted the list and the click fell on nothing: under a real
   * mouse no line could be picked and no lens switched, while every synthetic click passed. The
   * press here walks the whole sequence, with the task boundary a real mouse has. */
  const mounted = await mountBuiltPanel({ record: deliveredRecord() })
  await openPane(mounted, 'pane-nodes')
  const pill = mounted.container.querySelector('#pane-nodes #map-lens')
  const lensRegion = mounted.container.querySelector('#pane-nodes .superworker-lens')
  assert.notEqual(pill, null, 'the lens pill stands at the field\'s corner')
  const realPress = async (element) => {
    /* jsdom has no PointerEvent: the type is what React's own handlers read. A macrotask stands
     * between the pointerdown and the mouse pair, the way the browser hands the press over. */
    const send = (type) => element.dispatchEvent(new mounted.window.MouseEvent(type, { bubbles: true, cancelable: true }))
    await mounted.act(async () => { send('pointerdown') })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await mounted.act(async () => {
      send('mousedown')
      send('mouseup')
      send('click')
    })
    await mounted.settle()
  }

  /* The pill opens the list, pressed by a real mouse. */
  await realPress(pill)
  assert.notEqual(lensRegion.querySelector('.superworker-lens-pop'), null, 'the press opens the list')

  /* A row pressed by a real mouse picks its line: the drawing is that line's cells and the list closes. */
  await realPress(lensRegion.querySelector('.superworker-lens-item[data-cycle="phase-one"]'))
  assert.deepEqual(drawnCells(mounted.container).sort(), ['p1', 'p2'], 'the row\'s click landed: the picked line is the drawing')
  assert.ok(pill.textContent.includes('a delivered phase'), 'the pill names the picked line')
  assert.equal(lensRegion.querySelector('.superworker-lens-pop'), null, 'the list closed with the pick')

  /* Reopened, the 「全部」 segment pressed by a real mouse switches the base lens. */
  await realPress(pill)
  await realPress(lensRegion.querySelectorAll('.superworker-segbtn')[1])
  assert.deepEqual(drawnCells(mounted.container).sort(), ['p1', 'p2', 'r1'], '「全部」 takes the record whole')
  assert.equal(lensRegion.querySelector('.superworker-lens-pop'), null, 'the lens switch closed the list')

  /* A press on the drawing itself still answers the open list from outside it. */
  await realPress(pill)
  assert.notEqual(lensRegion.querySelector('.superworker-lens-pop'), null, 'the list is open again')
  await realPress(mounted.container.querySelector('#pane-nodes .superworker-field'))
  assert.equal(lensRegion.querySelector('.superworker-lens-pop'), null, 'a press on the drawing itself still closes the list')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('an achievement\'s topology press lands its line on the map: the line reads as the scope, its own cells are drawn, and the press does not fold the entry', { skip: bundleSkip }, async () => {
  /* The press is the entry's second control, beside the fold: asking for the line's topology moves
   * the page to the map with that line as the scope, so the map draws the asked line's own cells
   * rather than answering with an empty drawing. The pill names the line the same way the lens
   * list would. The fold is the head's own answer and stays shut. */
  const mounted = await mountBuiltPanel({ record: deliveredRecord() })
  await openPane(mounted, 'pane-nodes')
  await openDrawing(mounted, 'milestones')
  const entry = mounted.container.querySelector('.superworker-chron-entry[data-cycle="phase-one"]')
  assert.notEqual(entry, null, 'the delivered phase\'s entry is on the page')
  const topo = entry.querySelector('.superworker-chron-topo')
  assert.notEqual(topo, null, 'the entry carries its topology press')

  await mounted.act(async () => { topo.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'the press stands the map in front')
  assert.deepEqual(drawnCells(mounted.container).sort(), ['p1', 'p2'], 'the map draws the asked line\'s own cells')
  assert.ok(mounted.container.querySelector('#pane-nodes #map-lens').textContent.includes('a delivered phase'),
    'the pill names the line the ask landed on')

  /* The list is the ledger read whole: the map's scope is the map's own seat, so walking back here
   * still finds every line — the work in hand with the delivered phase — and nothing left to clear. */
  await openDrawing(mounted, 'detail')
  assert.deepEqual(listedCells(mounted.container).sort(), ['p1', 'p2', 'r1'],
    'the list reads the whole ledger wherever the map stands, the map\'s scope hiding nothing')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

/* A record with a live line whose cells sit in every state at once (in a record order nothing to do
 * with the triage order), two delivered lines delivered in the opposite of their record order, and
 * two cells no line owns, one still owed: the shape the list's sections have to read honestly. */
const mixedRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      s1: { title: 'a settled step', mode: 'auto', status: 'completed', created_at: '2026-02-01T00:00:00.000Z', completed_at: '2026-02-02T00:00:00.000Z', dependencies: [] },
      b1: { title: 'a blocked step', mode: 'auto', status: 'todo', created_at: '2026-02-01T00:00:00.000Z', dependencies: ['r1'] },
      y1: { title: 'a ready step', mode: 'auto', status: 'todo', created_at: '2026-02-01T00:00:00.000Z', dependencies: ['s1'] },
      r1: { title: 'a held step', mode: 'auto', status: 'todo', created_at: '2026-02-01T00:00:00.000Z', dependencies: ['s1'] },
      v1: { title: 'a parked step', mode: 'auto', status: 'shelved', created_at: '2026-02-01T00:00:00.000Z', dependencies: [] },
      p1: { title: 'an early phase step', mode: 'auto', status: 'completed', created_at: '2026-02-01T00:00:00.000Z', completed_at: '2026-02-02T09:00:00.000Z', dependencies: [] },
      p2: { title: 'its follower', mode: 'auto', status: 'completed', created_at: '2026-02-02T00:00:00.000Z', completed_at: '2026-02-03T09:00:00.000Z', dependencies: ['p1'] },
      q1: { title: 'a newer phase step', mode: 'auto', status: 'completed', created_at: '2026-02-03T00:00:00.000Z', completed_at: '2026-02-05T09:00:00.000Z', dependencies: [] },
      strayDone: { title: 'a stray settled cell', mode: 'auto', status: 'completed', created_at: '2026-01-15T00:00:00.000Z', completed_at: '2026-01-16T00:00:00.000Z', dependencies: [] },
      strayOwed: { title: 'a stray owed cell', mode: 'auto', status: 'todo', created_at: '2026-02-06T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'live',
        title: 'the open line',
        created_at: '2026-02-01T00:00:00.000Z',
        updated_at: '2026-02-06T00:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['s1', 'b1', 'y1', 'r1', 'v1'],
        holding: [{ id: 'r1', since: '2026-02-06T00:00:00.000Z' }],
        path: [
          { node: 's1', started_at: '2026-02-01T00:00:00.000Z', ended_at: '2026-02-02T00:00:00.000Z', result: 'completed' },
        ],
      },
      {
        /* The older delivery, first in the record: the section order must be the past's, not the record's. */
        id: 'phase-old',
        title: 'an older phase',
        created_at: '2026-02-01T00:00:00.000Z',
        updated_at: '2026-02-03T09:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['p1', 'p2'],
        holding: [],
        path: [
          { node: 'p1', started_at: '2026-02-01T08:00:00.000Z', ended_at: '2026-02-02T09:00:00.000Z', result: 'completed' },
          { node: 'p2', started_at: '2026-02-02T09:00:00.000Z', ended_at: '2026-02-03T09:00:00.000Z', result: 'completed' },
        ],
      },
      {
        id: 'phase-new',
        title: 'a newer phase',
        created_at: '2026-02-03T00:00:00.000Z',
        updated_at: '2026-02-05T09:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['q1'],
        holding: [],
        path: [
          { node: 'q1', started_at: '2026-02-04T09:00:00.000Z', ended_at: '2026-02-05T09:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
})

/** The list's sections, in page order, with each one's head word and fold state as the reader sees them. */
const listSections = (container) => [...container.querySelectorAll('#pane-nodes .superworker-sec')]
const sectionHeadWord = (section) => section.querySelector('.superworker-rowhead-key').textContent
const sectionExpanded = (section) => section.querySelector('.superworker-rowhead').getAttribute('aria-expanded')
const sectionRows = (section) => [...section.querySelectorAll('.superworker-row')].map((row) => row.getAttribute('data-id'))

test('the list reads one section per line: the work in play open and triaged, the delivered lines folded until asked, the unowned closing the page', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: mixedRecord() })
  await openPane(mounted, 'pane-nodes')
  await openDrawing(mounted, 'detail')

  /* The order and the words: the live line, the delivered lines newest delivery first, then the
   * cells no line owns — under the gate's own word for them. */
  assert.deepEqual(
    listSections(mounted.container).map(sectionHeadWord),
    ['the open line', 'a newer phase', 'an older phase', word('board.unassigned.aria')],
    'the sections read the work first, the past after, the unowned last',
  )
  /* The defaults are the sections' own reading: the past folds, the work in hand and a stray section
   * still owed stand open. */
  assert.deepEqual(
    listSections(mounted.container).map(sectionExpanded),
    ['true', 'false', 'false', 'true'],
    'the live line stands open, the delivered lines folded, the owed strays open',
  )
  /* The live line's rows stand in the triage order: a person's wait, the line's hand, what may
   * start, what still owes, the settled. */
  assert.deepEqual(sectionRows(listSections(mounted.container)[0]), ['v1', 'r1', 'y1', 'b1', 's1'],
    'the section\'s cells read in the priority order, not the record\'s')

  /* Unfolding an archived section reveals its whole line. The folded count is the head's own
   * reading while it is folded, and the line's delivery moment stands beside it. */
  const expand = async (at) => {
    const section = listSections(mounted.container)[at]
    await mounted.act(async () => { section.querySelector('.superworker-rowhead').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    return listSections(mounted.container)[at]
  }
  let older = await expand(2)
  assert.equal(sectionExpanded(older), 'true', 'the press opens the folded phase')
  assert.deepEqual(sectionRows(older), ['p1', 'p2'], 'the unfolded phase shows its line whole')
  older = await expand(2)
  assert.equal(sectionExpanded(older), 'false', 'and a second press folds it back')

  /* The head's map ask is the section's second control: it stands the map in front with the line as
   * the scope, and the fold stays exactly where the reader left it. */
  const newer = listSections(mounted.container)[1]
  assert.equal(sectionExpanded(newer), 'false', 'the asked phase is still folded before the press')
  await mounted.act(async () => { newer.querySelector('.superworker-detail-map').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'the ask stands the map in front')
  assert.deepEqual(drawnCells(mounted.container).sort(), ['q1'], 'the map draws the asked line\'s own cells')
  assert.ok(mounted.container.querySelector('#pane-nodes #map-lens').textContent.includes('a newer phase'),
    'the pill names the line the ask landed on')

  /* The list reads whole — the ask moved the map, not the ledger: every section is here again, and
   * the section the reader folded stays folded, the ask never having moved it. */
  await openDrawing(mounted, 'detail')
  const whole = listSections(mounted.container)
  assert.deepEqual(whole.map(sectionHeadWord),
    ['the open line', 'a newer phase', 'an older phase', word('board.unassigned.aria')],
    'the list reads the whole ledger wherever the map stands')
  assert.equal(sectionExpanded(whole[1]), 'false', 'the ask did not fold or unfold the section')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

/* The board's shared time reading: one live line whose cells sit in the four turns — delivered,
 * held, a checkpoint the line has not reached, and a checkpoint delivered to a person — so the
 * two drawings have to print one answer per cell. */
const stampRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      d1: { title: 'a settled step', mode: 'auto', status: 'completed', created_at: '2026-01-02T00:00:00.000Z', completed_at: '2026-01-05T00:00:00.000Z', dependencies: [] },
      h1: { title: 'a held step', mode: 'auto', status: 'todo', created_at: '2026-01-03T00:00:00.000Z', dependencies: ['d1'] },
      c1: { title: 'a coming checkpoint', mode: 'checkpoint', status: 'todo', created_at: '2026-01-03T00:00:00.000Z', dependencies: ['d1'] },
      c2: { title: 'a waiting checkpoint', mode: 'checkpoint', status: 'completed', created_at: '2026-01-04T00:00:00.000Z', completed_at: '2026-01-06T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'live',
        title: 'the open line',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-07T00:00:00.000Z',
        policies: { issue_pool_weight_limit: 8 },
        nodes: ['d1', 'h1', 'c1', 'c2'],
        holding: [{ id: 'h1', since: '2026-01-07T00:00:00.000Z' }],
        path: [
          { node: 'd1', started_at: '2026-01-04T00:00:00.000Z', ended_at: '2026-01-05T00:00:00.000Z', result: 'completed' },
          { node: 'c2', started_at: '2026-01-05T00:00:00.000Z', ended_at: '2026-01-06T00:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

test('the two time readings print one answer: the card\'s foot and the row\'s right end say the same verb and the same age, and the coming checkpoint wears the quiet word on both', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: stampRecord() })
  await openPane(mounted, 'pane-nodes')
  assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'the board opens on the map')

  /* The map's card feet, read before the drawing moves: one fetched reading stands behind both
   * drawings, so the words compared across the switch are one reading's words. */
  const cardTime = (id) => mounted.container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"] .superworker-mtime`).textContent
  const cardGate = (id) => mounted.container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"] .superworker-gate`)
  const times = Object.fromEntries(['d1', 'h1', 'c1', 'c2'].map((id) => [id, cardTime(id)]))
  const coming = cardGate('c1')
  assert.notEqual(coming, null, 'the coming checkpoint says its word in the gate slot on the card')
  assert.ok(coming.classList.contains('is-quiet'), 'quiet on the card: a promise, not a wait')
  assert.equal(coming.textContent, word('gate.checkpoint'))
  const arrived = cardGate('c2')
  assert.notEqual(arrived, null, 'the arrived checkpoint still wears its gate word on the card')
  assert.equal(arrived.classList.contains('is-quiet'), false, 'loud where the reader can act')

  await openDrawing(mounted, 'detail')
  const rowTime = (id) => mounted.container.querySelector(`#pane-nodes .superworker-row[data-id="${id}"] .superworker-rowtime`).textContent
  for (const id of ['d1', 'h1', 'c1', 'c2']) {
    assert.equal(rowTime(id), times[id], `${id}: the row's right end says exactly what the card's foot says`)
  }
  const rowComing = mounted.container.querySelector('#pane-nodes .superworker-row[data-id="c1"] .superworker-gate')
  assert.notEqual(rowComing, null, 'the coming checkpoint says its word in the gate slot on the row')
  assert.ok(rowComing.classList.contains('is-quiet'), 'quiet on the row too')
  assert.equal(rowComing.textContent, word('gate.checkpoint'))
  const rowArrived = mounted.container.querySelector('#pane-nodes .superworker-row[data-id="c2"] .superworker-gate')
  assert.notEqual(rowArrived, null, 'the arrived checkpoint still wears its gate word on the row')
  assert.equal(rowArrived.classList.contains('is-quiet'), false, 'loud on the row too')

  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('the row\'s hover says the cell\'s exact moment whether or not the row can be pressed, and a gated row keeps its gate word', { skip: bundleSkip }, async () => {
  /* A machine with no navigation gateway cannot open any cell's conversation, so every detail row
   * stands without a role or a tab stop. The hover is a reading, not a control: it must still say the
   * exact hour, in the two kinds the entry names — a cell with no gate at all (`c1`, the checkpoint the
   * line has not reached) and a gated one (`c2`) — and the gated row must keep the gate's own word
   * beside its moment. The moment each row must say is read off the card's hover, which is where the
   * exact hour already stood: one reading, so the two faces cannot drift. */
  const mounted = await mountBuiltPanel({ record: stampRecord() })
  await openPane(mounted, 'pane-nodes')
  const momentOf = (id) => cardMomentOf(mounted.container, id)
  await openDrawing(mounted, 'detail')

  const row = (id) => mounted.container.querySelector(`#pane-nodes .superworker-row[data-id="${id}"]`)
  for (const id of ['d1', 'h1', 'c1', 'c2']) {
    assert.equal(row(id).getAttribute('role'), null, `${id}: no gateway here, so the row is not a control`)
    assert.equal(row(id).getAttribute('title'), id === 'c2' ? `${word('gate.checkpoint')} · ${momentOf(id)}` : momentOf(id),
      `${id}: the row says the exact moment the card's hover says`)
    assert.match(momentOf(id), /\d{2}:\d{2}/, `${id}: and the moment is a clock, not an age`)
  }
  /* The two kinds are told apart on the row as well: the coming checkpoint has no gate of its own, so
   * its hover is the moment alone; the arrived one wears the gate's word before it. */
  assert.ok(!(row('c1').getAttribute('title') ?? '').includes(word('gate.checkpoint')),
    'a checkpoint the line has not reached says its hour and claims no gate it does not have')
  assert.ok((row('c2').getAttribute('title') ?? '').includes(word('gate.checkpoint')), 'the gate the row waits on keeps its word')

  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('a pressable row adds the press word beside its moment, and a gated pressable row carries the gate word too', { skip: bundleSkip }, async () => {
  /* The other half of the same assembly: the press's word joins the reading only while the row is a
   * way in — and joining it must not displace the moment or the gate's word. */
  const record = stampRecord()
  record['.superworker/meta/sessions/d1.json'] = json({ run: [{ session: 's-d1', at: '2026-01-05T00:00:00.000Z' }] })
  record['.superworker/meta/sessions/c2.json'] = json({ run: [{ session: 's-c2', at: '2026-01-06T00:00:00.000Z' }] })
  const mounted = await mountBuiltPanel({
    record,
    useSessions: (select) => select({ ids: ['s-d1', 's-c2'], byId: { 's-d1': { id: 's-d1' }, 's-c2': { id: 's-c2' } } }),
    openSession: () => undefined,
  })
  await openPane(mounted, 'pane-nodes')
  const momentOf = (id) => cardMomentOf(mounted.container, id)
  await openDrawing(mounted, 'detail')
  const row = (id) => mounted.container.querySelector(`#pane-nodes .superworker-row[data-id="${id}"]`)

  assert.equal(row('d1').getAttribute('role'), 'button', 'a cell whose conversation this machine holds is a press')
  assert.equal(row('d1').getAttribute('title'), `${momentOf('d1')} · ${word('board.row.go')}`,
    'the pressable row keeps its moment and adds the press word')
  assert.equal(row('c2').getAttribute('role'), 'button', 'the gated cell is a press too when its conversation is here')
  assert.equal(row('c2').getAttribute('title'), `${word('gate.checkpoint')} · ${momentOf('c2')} · ${word('board.row.go')}`,
    'the gated pressable row carries the gate word, the moment and the press word, in that order')

  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})

test('the unowned section folds once nothing in it is still owed', { skip: bundleSkip }, async () => {
  /* Everything delivered, and one settled cell no line ever owned: the strays are the record's past
   * too, so the section stands folded with the delivered lines. */
  const record = () => ({
    '.superworker/ideas.json': json({
      nodes: {
        x1: { title: 'a delivered step', mode: 'auto', status: 'completed', created_at: '2026-02-01T00:00:00.000Z', completed_at: '2026-02-02T00:00:00.000Z', dependencies: [] },
        stray: { title: 'a stray settled cell', mode: 'auto', status: 'completed', created_at: '2026-01-15T00:00:00.000Z', completed_at: '2026-01-16T00:00:00.000Z', dependencies: [] },
      },
    }),
    '.superworker/state.json': json({
      cycles: [
        {
          id: 'phase-one',
          title: 'a delivered phase',
          created_at: '2026-02-01T00:00:00.000Z',
          updated_at: '2026-02-02T00:00:00.000Z',
          policies: { issue_pool_weight_limit: 8 },
          nodes: ['x1'],
          holding: [],
          path: [
            { node: 'x1', started_at: '2026-02-01T00:00:00.000Z', ended_at: '2026-02-02T00:00:00.000Z', result: 'completed' },
          ],
        },
      ],
    }),
  })
  const mounted = await mountBuiltPanel({ record: record() })
  await openPane(mounted, 'pane-nodes')
  await openDrawing(mounted, 'detail')

  const sections = listSections(mounted.container)
  assert.deepEqual(sections.map(sectionHeadWord), ['a delivered phase', word('board.unassigned.aria')],
    'the delivered line and the settled strays, the strays closing the page')
  assert.deepEqual(sections.map(sectionExpanded), ['false', 'false'], 'both are the record\'s past, and both stand folded')

  /* The strays are still on the page behind their fold: the list is where a cell is looked for, and
   * the fold hides it without taking it off the record's reading. */
  await mounted.act(async () => { sections[1].querySelector('.superworker-rowhead').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.deepEqual(sectionRows(listSections(mounted.container)[1]), ['stray'], 'the folded strays unfold to their cells')
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  await mounted.unmount()
})
