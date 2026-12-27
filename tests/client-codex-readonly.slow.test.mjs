/* The codex seat of the standalone artifact: browsing with no session, and browsing read-only.
 *
 * `lib/standalone-ui/` is judged the way its consumer meets it — eval'd into a plain jsdom window,
 * mounted from a mock port the case drives. The invariants here are the ones the spec states: a
 * mount with no sessionId reads only the workspace the reader picks (an empty pick reads nothing at
 * all), a workspace switch releases the previous channel and never mixes one record's frame into
 * another's, a read-only seat sends no write request whatever is pressed, and the codex notice
 * speaks for this stage while the quick-start tour (which teaches moves a read-only seat has
 * none of) stays shut.
 *
 * Needs `lib/standalone-ui/`; `npm test` builds it (the build chain ends in bundle:standalone-ui).
 *
 *   node --test tests/client-codex-readonly.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zh } from '../src/client/locales/zh.ts'
import { DEFAULT_PREFS } from '../src/client/seams/prefs.ts'
import { AT, cycle, instruction, issue, node, record, spark } from './helpers/record-fixtures.mjs'
import { withStandalonePage } from './helpers/client-shell.mjs'
import { until } from './helpers/wait.mjs'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const JS = join(repoRoot, 'lib', 'standalone-ui', 'superworker-ui.js')
const missing = existsSync(JS)
  ? false
  : `${join('lib', 'standalone-ui')} is not there: run npm run bundle:standalone-ui first (npm test runs it first)`

const ROOT_A = 'C:\\codex-check-a'
const ROOT_B = 'C:\\codex-check-b'
const TITLE_A = 'cell of workspace a'
const TITLE_B = 'cell of workspace b'

/** A reading over the given nodes, every source read and the other collections taken from the record. */
function readingOf(root, rec) {
  return {
    workspaceRoot: root,
    recordPath: '.superworker',
    state: 'records',
    sources: { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'read', sparks: 'read' },
    poolWeights: null,
    nodes: rec.nodes,
    cycles: rec.cycles,
    instructions: rec.instructions,
    issues: rec.issues,
    sparks: rec.sparks,
  }
}

/** The record's session side, read and holding nothing: no notes, no claims, nobody alive. */
const SESSIONS = (root) => ({
  workspaceRoot: root,
  recordPath: '.superworker',
  state: 'read',
  notes: {},
  claims: {},
  alive: null,
  tickets: {},
})

const frameOf = (root, rec) => ({ workspaceRoot: root, at: Date.now(), reading: readingOf(root, rec), sessions: SESSIONS(root) })

/**
 * A recording `PanelPort`: frames are pushed by the case, every read answers, and every write
 * lands on `writes` — the one ledger a read-only seat must keep at zero. `watchCalls` names each
 * channel the panel opened, `disposed` counts the cancellations.
 */
function recordingPort() {
  const held = { sink: null, watchCalls: [], disposed: 0, writes: [], reads: [] }
  const refuse = (verb) => async (...args) => {
    held.writes.push({ verb, args })
    return { ok: false, code: 'no-write-channel' }
  }
  const port = {
    source: 'carrier',
    get watchCalls() { return held.watchCalls },
    get disposedCount() { return held.disposed },
    get writeLog() { return held.writes },
    get readLog() { return held.reads },
    push(frame) { held.sink?.(frame) },
    watch(sessionId, workspaceRoot, onFrame) {
      held.watchCalls.push({ sessionId, workspaceRoot })
      held.sink = onFrame
      return () => {
        held.sink = null
        held.disposed += 1
      }
    },
    read: async (...args) => { held.reads.push({ verb: 'read', args }); throw new Error('the mock port answers frames, not reads') },
    readSessions: async (sessionId, root) => SESSIONS(root),
    readConfig: async (_sessionId, root) => ({ workspaceRoot: root, ok: true, text: '', refusal: null, entries: {} }),
    readLineConfig: async (_sessionId, root) => ({ workspaceRoot: root, ok: true, text: '', refusal: null, entries: {} }),
    readGlobalConfig: async (_sessionId, root) => ({ workspaceRoot: root, ok: true, text: '', refusal: null, presetMode: 'general', entries: {} }),
    readPluginEvents: async () => [],
    readNodeConfig: async (_sessionId, root) => ({ workspaceRoot: root, ok: true, text: '', refusal: null, entries: {} }),
    /* Every write road, recorded: the ledger's, the pools', the dispatches and consult doors, the
     * config writes, and the node inspector's own layer. */
    say: refuse('say'),
    write: refuse('write'),
    addSpark: refuse('addSpark'),
    dropSpark: refuse('dropSpark'),
    doneSpark: refuse('doneSpark'),
    setConfig: refuse('setConfig'),
    unsetConfig: refuse('unsetConfig'),
    setLineConfig: refuse('setLineConfig'),
    unsetLineConfig: refuse('unsetLineConfig'),
    setNodeConfig: refuse('setNodeConfig'),
    unsetNodeConfig: refuse('unsetNodeConfig'),
    setGlobalConfig: refuse('setGlobalConfig'),
    unsetGlobalConfig: refuse('unsetGlobalConfig'),
    applyGlobalPreset: refuse('applyGlobalPreset'),
    resetGlobalConfig: refuse('resetGlobalConfig'),
    setRosterEntry: refuse('setRosterEntry'),
    removeRosterEntry: refuse('removeRosterEntry'),
    setRosterPolicy: refuse('setRosterPolicy'),
    backfillProjectPreset: refuse('backfillProjectPreset'),
    dismissPluginEvent: refuse('dismissPluginEvent'),
    openNodeSession: refuse('openNodeSession'),
    advanceCycle: refuse('advanceCycle'),
    retryNode: refuse('retryNode'),
    consultMigration: refuse('consultMigration'),
    consultRoute: refuse('consultRoute'),
    consultConduct: refuse('consultConduct'),
    consultUnassigned: refuse('consultUnassigned'),
    consultInit: refuse('consultInit'),
  }
  return port
}

/** A static workspace list: two roots, stable snapshot, no session attached to either. */
function workspacesOf(items) {
  const snapshot = { items }
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
  }
}

const TWO_WORKSPACES = workspacesOf([
  { workspaceId: 'a', path: ROOT_A, title: 'workspace a', sessionIds: [] },
  { workspaceId: 'b', path: ROOT_B, title: 'workspace b', sessionIds: [] },
])

/** A readable document that answers "already seen", so the first-run tour stays shut on its own. */
function staticPrefs() {
  const snapshot = Object.freeze({
    prefs: Object.freeze({ ...DEFAULT_PREFS, guideVersions: { core: 2 } }),
    status: 'ready',
    settled: true,
    revision: 1,
    writable: true,
    refused: false,
  })
  return {
    subscribe: () => () => undefined,
    getSnapshot: () => snapshot,
    write: async () => true,
  }
}

/** A record holding one unstarted cell in one line, the minimum a graph drawing needs. */
const oneNodeRecord = () => record({
  nodes: { n1: node({ title: TITLE_A, status: 'todo', cycle: 'c1', created_at: '2026-03-01T00:00:00.000Z' }) },
  cycles: [cycle({ id: 'c1', title: 'line a', nodes: ['n1'], created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-01T00:00:00.000Z' })],
})

/** The click the picker answers: open the menu, then press the row naming that title. */
async function pickWorkspace(mounted, title) {
  const { container, window } = mounted
  const trigger = container.querySelector('.superworker-space-trigger')
  assert.notEqual(trigger, null, 'the workspace trigger is missing')
  trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await until(() => container.querySelector('.superworker-space-menu[hidden]') === null, 'the workspace menu did not open')
  const row = [...container.querySelectorAll('.superworker-space-row')].find((one) => one.textContent.includes(title))
  assert.notEqual(row, undefined, `the workspace list holds no row for ${title}`)
  row.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
  await until(() => container.querySelector('.superworker-space-menu[hidden]') !== null, 'the workspace menu did not close')
}

/** The title the board's map is drawing right now, per drawn cell. */
const drawnTitles = (container) => [...container.querySelectorAll('.superworker-mtitle')].map((one) => one.textContent)

/**
 * Open one view by whichever road it stands on at this moment: a tab in the row, or — after a
 * case's own presses moved the row's arrangement — an item under the More menu. Returns the
 * control pressed, or `undefined` when the view stands nowhere.
 */
async function openView(mounted, pane) {
  const { container, window } = mounted
  const road = () => ({
    tabs: [...container.querySelectorAll('.superworker-tab')].map((one) => one.getAttribute('aria-controls')),
    items: [...container.querySelectorAll('.superworker-more-item')].map((one) => one.getAttribute('data-view')),
    trigger: container.querySelector('.superworker-more-trigger') !== null,
    menuHtml: container.querySelector('#superworker-more-menu')?.innerHTML.length ?? null,
  })
  const press = async (control) => {
    control.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector(`#${pane}`)?.hidden !== true, `the ${pane} pane did not come forward`)
    return control
  }
  const tab = container.querySelector(`.superworker-tab[aria-controls="${pane}"]`)
  if (tab !== null) return press(tab)
  /* The menu may already stand open (a press of the case's own left it that way): only fold it
   * open when it is not, so the trigger's toggle never closes it under this walk. */
  if (container.querySelector('#superworker-more-menu') === null) {
    const trigger = container.querySelector('.superworker-more-trigger')
    if (trigger === null) throw new Error(`no road to ${pane}: ${JSON.stringify(road())}`)
    trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('#superworker-more-menu') !== null, 'the More menu did not open')
  }
  const pick = container.querySelector(`.superworker-more-pick[aria-controls="${pane}"]`)
  if (pick === null) throw new Error(`the More menu holds no ${pane}: ${JSON.stringify(road())}`)
  return press(pick)
}

test('a sessionless seat reads nothing before a workspace is picked, then reads and switches only what is picked', { skip: missing }, async () => {
  await withStandalonePage(async (window) => {
    window.eval(readFileSync(JS, 'utf8'))
    const ui = window.SuperworkerUI
    const port = recordingPort()
    const container = window.document.getElementById('host-root')
    const handle = ui.mountSuperworkerPanel({
      container,
      port,
      prefs: staticPrefs(),
      workspaces: TWO_WORKSPACES,
      readonly: true,
      host: 'codex',
    })

    /* No session, no pick: the panel draws its empty stage and opens no channel at all — the
     * frameless seat must not guess a root to read. */
    await until(() => container.querySelector('.superworker-page') !== null, 'the panel did not draw')
    assert.equal(port.watchCalls.length, 0, 'an empty pick opened a read channel')
    assert.equal(port.readLog.length, 0, 'an empty pick issued a read')
    assert.equal(container.querySelector('.superworker-mnode'), null, 'an empty pick drew a record')

    /* The picker is the read's whole address here: the list holds the two workspaces and no
     * ungrouped bucket (that bucket is a session-side reading). */
    const trigger = container.querySelector('.superworker-space-trigger')
    trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-space-menu[hidden]') === null, 'the workspace menu did not open')
    const rows = [...container.querySelectorAll('.superworker-space-row')]
    assert.equal(rows.length, 2, 'the sessionless list did not hold exactly the workspaces')
    trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-space-menu[hidden]') !== null, 'the workspace menu did not close')

    /* Picking one workspace opens exactly one channel on that workspace's path. */
    await pickWorkspace({ container, window }, 'workspace a')
    await until(() => port.watchCalls.length === 1, 'picking a workspace did not open the read channel')
    assert.equal(port.watchCalls[0].sessionId, '', 'the sessionless read named a session it does not have')
    assert.equal(port.watchCalls[0].workspaceRoot, ROOT_A, 'the channel opened on another root than the pick')
    /* The empty stage gives way as soon as a root is picked (the reading is on its way); wait for
     * that commit before pushing the frame, so the drawing under test is the picked seat's. */
    await until(() => container.querySelectorAll('.superworker-tab').length > 0, 'the picked seat did not leave the empty stage')

    /* The picked workspace's own record reaches the drawing. */
    port.push(frameOf(ROOT_A, oneNodeRecord()))
    const nodesTab = container.querySelector('.superworker-tab[aria-controls="pane-nodes"]')
    assert.notEqual(nodesTab, null, 'the board tab is missing')
    nodesTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => drawnTitles(container).includes(TITLE_A), 'the picked workspace record did not reach the board')

    /* Switching opens the new channel and releases the old one, and the screen follows the new
     * record whole — nothing of the previous workspace stays drawn. */
    await pickWorkspace({ container, window }, 'workspace b')
    await until(() => port.watchCalls.length === 2, 'switching did not open the second channel')
    assert.equal(port.watchCalls[1].workspaceRoot, ROOT_B, 'the second channel opened on another root than the pick')
    await until(() => port.disposedCount === 1, 'switching did not release the previous channel')
    assert.ok(!drawnTitles(container).includes(TITLE_A), 'the new pick still shows the old record while its first frame is pending')
    port.push(frameOf(ROOT_B, record({
      nodes: { n2: node({ title: TITLE_B, status: 'todo', cycle: 'c2', created_at: '2026-03-01T00:00:00.000Z' }) },
      cycles: [cycle({ id: 'c2', title: 'line b', nodes: ['n2'], created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-01T00:00:00.000Z' })],
    })))
    await until(() => drawnTitles(container).includes(TITLE_B), 'the switched workspace record did not reach the board')
    await until(() => !drawnTitles(container).includes(TITLE_A), 'the previous workspace record stayed drawn after the switch')

    container.querySelector('#map-refresh').click()
    await until(() => port.watchCalls.length === 3, 'refresh did not re-open the current channel')
    assert.ok(drawnTitles(container).includes(TITLE_B), 'refreshing the same pick blanked the board')

    /* Unmount is the last release. */
    handle.unmount()
    await until(() => container.querySelector('.superworker-page') === null, 'unmount left the panel on the page')
    assert.equal(port.disposedCount, 3, 'unmount did not release the open channel')
  })
})

test('a session seat picking the ungrouped bucket keeps its frame and reads nothing new', { skip: missing }, async () => {
  await withStandalonePage(async (window) => {
    window.eval(readFileSync(JS, 'utf8'))
    const ui = window.SuperworkerUI
    const port = recordingPort()
    const container = window.document.getElementById('host-root')
    const workspaces = workspacesOf([
      { workspaceId: 'a', path: ROOT_A, title: 'workspace a', sessionIds: ['session-one'] },
    ])
    const handle = ui.mountSuperworkerPanel({
      container,
      port,
      sessionId: 'session-one',
      prefs: staticPrefs(),
      workspaces,
    })

    /* The seat follows its session into workspace a, and the record lands. */
    await until(() => port.watchCalls.length === 1, 'the session seat did not open its channel')
    assert.equal(port.watchCalls[0].sessionId, 'session-one', 'the session seat did not name its session')
    assert.equal(port.watchCalls[0].workspaceRoot, ROOT_A, 'the implicit follow did not resolve the session workspace')
    port.push(frameOf(ROOT_A, oneNodeRecord()))
    const nodesTab = container.querySelector('.superworker-tab[aria-controls="pane-nodes"]')
    nodesTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => drawnTitles(container).includes(TITLE_A), 'the session workspace record did not reach the board')

    /* Picking the ungrouped bucket is "no root": the seat must not ride the empty pick back to a
     * read — no new channel opens, the standing channel is released, and the stage says the pick
     * is missing instead of drawing either a record or a failure. */
    const trigger = container.querySelector('.superworker-space-trigger')
    trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-space-menu[hidden]') === null, 'the workspace menu did not open')
    const ungrouped = [...container.querySelectorAll('.superworker-space-row')].find((one) => one.textContent.includes(zh['workspace.ungrouped']))
    assert.notEqual(ungrouped, undefined, 'the session list lost the ungrouped bucket')
    ungrouped.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-space-menu[hidden]') !== null, 'the workspace menu did not close')
    await until(() => container.querySelector('.superworker-page') !== null, 'the panel went away')
    assert.equal(port.watchCalls.length, 1, 'the empty pick opened another channel')
    assert.equal(port.disposedCount, 1, 'the empty pick did not release the standing channel')
    assert.equal(container.querySelector('.superworker-tablist'), null, 'the empty pick kept the view row standing')
    assert.notEqual(container.querySelector('.superworker-none'), null, 'the empty pick drew neither a record nor its own state')

    handle.unmount()
  })
})

test('a read-only codex seat draws the record and sends no write request, whatever is pressed', { skip: missing }, async () => {
  await withStandalonePage(async (window) => {
    window.eval(readFileSync(JS, 'utf8'))
    const ui = window.SuperworkerUI
    const port = recordingPort()
    const container = window.document.getElementById('host-root')
    const rec = record({
      nodes: {
        n1: node({ title: 'a ready cell', status: 'todo', cycle: 'c1', created_at: '2026-03-01T00:00:00.000Z' }),
        n2: node({ title: 'a delivered cell', status: 'completed', cycle: 'c1', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-02T00:00:00.000Z' }),
      },
      cycles: [cycle({
        id: 'c1', title: 'the line', nodes: ['n1', 'n2'],
        path: [{ node: 'n2', started_at: '2026-03-01T00:00:00.000Z', ended_at: '2026-03-02T00:00:00.000Z', result: 'completed' }],
        created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-02T00:00:00.000Z',
      })],
      instructions: [instruction()],
      issues: { i1: issue() },
      sparks: { s1: spark() },
    })
    const handle = ui.mountSuperworkerPanel({
      container,
      port,
      prefs: staticPrefs(),
      workspaces: TWO_WORKSPACES,
      readonly: true,
      host: 'codex',
    })
    await until(() => container.querySelector('.superworker-page') !== null, 'the panel did not draw')
    await pickWorkspace({ container, window }, 'workspace a')
    await until(() => port.watchCalls.length === 1, 'the pick did not open the read channel')
    port.push(frameOf(ROOT_A, rec))

    /* The codex notice speaks for this stage; the quick-start door — which teaches moves a
     * read-only seat has none of — is not standing at all. */
    const guideDoor = container.querySelector('#superworker-guide-door')
    assert.equal(guideDoor, null, 'the read-only seat kept the quick-start door')
    const noticeDoor = container.querySelector('#superworker-notice-door')
    assert.notEqual(noticeDoor, null, 'the usage notice door is missing')
    noticeDoor.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-tour.is-notice') !== null, 'the notice modal did not open')
    assert.equal(container.querySelector('.superworker-notice-stage')?.getAttribute('data-host'), 'codex', 'the notice did not dress for codex')
    assert.equal(container.querySelectorAll('.superworker-notice-item').length, 3, 'the codex notice did not carry its items')
    container.querySelector('.superworker-tour.is-notice .superworker-tour-btn.is-primary')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-tour.is-notice') === null, 'the notice modal did not close')

    /* Press everything that can be pressed, across three rounds so late-arriving controls
     * (panes mounted on their first visit, dialogs) are caught too. A read-only seat answers
     * every one of those presses with a drawing, never a write request. */
    for (let round = 0; round < 3; round += 1) {
      const buttons = [...container.querySelectorAll('button')]
      for (const button of buttons) {
        button.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      }
      await until(() => container.querySelector('.superworker-page') !== null, 'pressing the seat took the panel down')
      await new Promise((resolve) => setImmediate(resolve))
    }

    /* The reading stayed: the board draws the record's cells, the ledger draws its card. */
    const nodesTab = await openView({ container, window }, 'pane-nodes')
    assert.notEqual(nodesTab, undefined, 'the board pane did not open')
    await until(() => container.querySelectorAll('.superworker-mnode').length === 2, 'the record did not reach the board')
    const notesTab = await openView({ container, window }, 'pane-notes')
    assert.notEqual(notesTab, undefined, 'the ledger pane did not open')
    await until(() => container.querySelector('.superworker-ins') !== null, 'the instruction ledger did not draw')
    assert.equal(container.querySelector('.superworker-ins button'), null, 'a read-only ledger carried write hands on its cards')
    const sparkTab = await openView({ container, window }, 'pane-spark')
    assert.notEqual(sparkTab, undefined, 'the spark pane did not open')
    await until(() => container.querySelector('.superworker-spark-card') !== null, 'the spark pool did not draw')
    assert.equal(container.querySelector('.superworker-spark-card button'), null, 'a read-only pool carried hands on an open card')

    assert.deepEqual(port.writeLog.map((entry) => entry.verb), [], 'a read-only seat sent a write request')
    handle.unmount()
  })
})

test('the read-only gate is the seat\u2019s own fact, not the host word: a writable codex seat keeps its doors', { skip: missing }, async () => {
  await withStandalonePage(async (window) => {
    window.eval(readFileSync(JS, 'utf8'))
    const ui = window.SuperworkerUI
    const port = recordingPort()
    const container = window.document.getElementById('host-root')
    const handle = ui.mountSuperworkerPanel({
      container,
      port,
      prefs: staticPrefs(),
      workspaces: TWO_WORKSPACES,
      host: 'codex',
    })
    await until(() => container.querySelector('.superworker-page') !== null, 'the panel did not draw')
    assert.notEqual(container.querySelector('#superworker-guide-door'), null, 'a writable seat lost the quick-start door')
    handle.unmount()
    await until(() => container.querySelector('.superworker-page') === null, 'unmount left the panel on the page')
  })
})
