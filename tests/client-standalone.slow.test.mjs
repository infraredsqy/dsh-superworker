/* The standalone browser artifact: the panel a foreign host mounts, with no DSH anywhere.
 *
 * `lib/standalone-ui/` is judged the way its consumer meets it. The JS text is eval'd into a plain
 * jsdom window as a classic script — exactly how inlining it into a host page lands — and the
 * contract is read twice: on the files themselves (no reference outside this repo's browser half,
 * no loader shell, every rule on its layer, the DSH settings-page sheet absent, the tab row's and
 * the tokens' rules present), and on the panel alive (it draws from a mock port alone, switches
 * views, and takes a new reading; the words it prints come from the bundled tables, read off the
 * artifact rather than spelled here).
 *
 * Needs `lib/standalone-ui/`; `npm test` builds it (the build chain ends in bundle:standalone-ui).
 *
 *   node --test tests/client-standalone.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'
import { assertScopedProduct } from '../tools/lib/cssrules.mjs'
import { LAYER_CLASSES } from '../tools/lib/sheets.mjs'
import { zh } from '../src/client/locales/zh.ts'
import { DEFAULT_PREFS } from '../src/client/seams/prefs.ts'
import { until } from './helpers/wait.mjs'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const JS = join(repoRoot, 'lib', 'standalone-ui', 'superworker-ui.js')
const CSS = join(repoRoot, 'lib', 'standalone-ui', 'superworker-ui.css')
const missing = existsSync(JS) && existsSync(CSS)
  ? false
  : `${join('lib', 'standalone-ui')} is not there: run npm run bundle:standalone-ui first (npm test runs it first)`

/** The word the bundled table gives a key, so the copy is never pinned twice. */
const word = (key) => zh[key]

const ROOT = 'C:\\standalone-ui-check'
const SESSION = 'standalone-ui-check-session'

/** A reading over the given raw nodes, every source read and every other collection empty. */
function readingOf(nodes) {
  const ids = Object.keys(nodes)
  return {
    workspaceRoot: ROOT,
    recordPath: '.superworker',
    state: 'records',
    sources: { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'read', sparks: 'read' },
    poolWeights: null,
    nodes,
    cycles: ids.length === 0
      ? []
      : [{ id: 'c1', title: 'a line', nodes: ids, holding: [], path: [], created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' }],
    instructions: [],
    issues: {},
    sparks: {},
  }
}

/** The record's session side, read and holding nothing: no notes, no claims, nobody alive. */
const SESSIONS = {
  workspaceRoot: ROOT,
  recordPath: '.superworker',
  state: 'read',
  notes: {},
  claims: {},
  alive: null,
  tickets: {},
}

const frameOf = (nodes) => ({ workspaceRoot: ROOT, at: Date.now(), reading: readingOf(nodes), sessions: SESSIONS })

/**
 * A mock `PanelPort`: frames are pushed by the case, everything else refuses. It stands where
 * DSH's carrier or remote namespace stands — a foreign host's own road in, with no DSH behind it.
 */
function mockPort() {
  let sink = null
  return {
    source: 'carrier',
    push(frame) { sink?.(frame) },
    watch(_sessionId, _workspaceRoot, onFrame) {
      sink = onFrame
      return () => { sink = null }
    },
    read: async () => { throw new Error('the mock port answers frames, not reads') },
    readSessions: async () => SESSIONS,
    readConfig: async () => ({
      workspaceRoot: ROOT,
      ok: true,
      text: '',
      refusal: null,
      entries: {
        review_auto: { value: 'on', layer: 'project', layers: ['cycle', 'project', 'global'] },
      },
    }),
    readLineConfig: async () => ({ workspaceRoot: ROOT, ok: true, text: '', refusal: null, entries: {} }),
    readGlobalConfig: async () => ({ workspaceRoot: ROOT, ok: true, text: '', refusal: null, presetMode: 'general', entries: {} }),
    readPluginEvents: async () => [],
  }
}

/**
 * A static `PrefsSource`: a readable document that answers "already seen" for every guide, so the
 * first-run tour stays shut and the page under test is the panel itself. Writes are accepted and
 * the snapshot is one frozen object, the way a stable document reads.
 */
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

test('the standalone artifact carries no foreign reference and no loader shell, and its sheet stays on the panel layer', { skip: missing }, () => {
  const js = readFileSync(JS, 'utf8')
  const css = readFileSync(CSS, 'utf8')
  assert.ok(js.length > 0, 'the artifact is empty')
  assert.ok(css.length > 0, 'the stylesheet is empty')
  assert.equal(js.includes('@deepseek-ai'), false, 'the artifact references a @deepseek-ai module — the standalone product must travel without DSH')
  assert.equal(js.includes('superworker-core'), false, 'the artifact references the engine package — the panel rides without it')
  assert.equal(js.includes('__ModuleLoader__'), false, 'the artifact carries the loader shell it was built to do without')
  assert.deepEqual(assertScopedProduct(css, LAYER_CLASSES), [], 'a rule in the shipped stylesheet escaped its layer')
  assert.equal(css.includes('.superworker-settings-page'), false, 'the settings-page sheet joined the product — it dresses DSH\'s settings tree, not the panel')
  assert.ok(css.includes('.superworker-tab'), 'the tab row\'s rules are missing from the shipped stylesheet')
  assert.ok(css.includes('--superworker-ink-1'), 'the ink ladder (tokens) is missing from the shipped stylesheet')
})

test('the artifact mounts the panel on a plain page from a mock port, switches views, and takes a new reading', { skip: missing }, async () => {
  const consoleErrors = []
  const realError = console.error
  console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')); realError(...args) }
  const window = new JSDOM('<!doctype html><html><head></head><body><div id="host-root"></div></body></html>', {
    url: 'http://127.0.0.1/',
    pretendToBeVisual: true,
    /* `outside-only` is what turns `window.eval` on: the artifact runs in the page's own global
     * scope, with no script file fetched and no host code on the page. */
    runScripts: 'outside-only',
  }).window
  try {
    /* Eval'd, not imported: the artifact is a classic script, and this is how a page consumes it.
     * No loader and no service stands on the page before it — the artifact needs neither. */
    window.eval(readFileSync(JS, 'utf8'))
    const ui = window.SuperworkerUI
    assert.notEqual(ui, undefined, 'the artifact left no global on the page')
    assert.equal(window.__ModuleLoader__, undefined, 'the artifact minted the loader shell it must not carry')
    assert.equal(typeof ui.mountSuperworkerPanel, 'function', 'the mount hand is not on the artifact')
    assert.equal(typeof ui.SuperworkerPanel, 'function', 'the component is not on the artifact')
    assert.equal(typeof ui.NO_WINDOWS.watch, 'function', 'the empty windows face is not on the artifact')
    assert.equal(typeof ui.NO_WORKSPACES.getSnapshot, 'function', 'the empty workspace face is not on the artifact')
    assert.equal(typeof ui.workspaceOf, 'function', 'the workspace projection is not on the artifact')
    /* The built-in word tables ride whole. Compared entry by entry rather than deep-equal: the
     * tables were made on the page's own realm, so a deep comparison would take their prototype
     * (another realm's Object.prototype) for a difference in words. */
    assert.deepEqual([...Object.keys(ui.WORD_TABLES)].sort(), ['en', 'zh'], 'the shipped languages are not both on the artifact')
    for (const key of Object.keys(zh)) {
      assert.equal(ui.WORD_TABLES.zh[key], zh[key], `the artifact's zh table says something else at ${key}`)
    }
    assert.deepEqual(Object.keys(ui.WORD_TABLES.en), Object.keys(zh), 'the artifact\'s en table does not carry the same key set')

    const port = mockPort()
    port.push(frameOf({}))
    const container = window.document.getElementById('host-root')
    const handle = ui.mountSuperworkerPanel({
      container,
      port,
      sessionId: SESSION,
      prefs: staticPrefs(),
      host: 'antigravity',
    })

    /* The panel drew, and every word on it comes from the bundled table — never a lookup key. */
    await until(() => container.querySelector('.superworker-page') !== null, 'the panel did not draw on the plain page')
    const noticeDoor = container.querySelector('#superworker-notice-door')
    assert.notEqual(noticeDoor, null, 'the notice door is missing')
    noticeDoor.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-tour.is-notice') !== null, 'notice modal did not open')
    assert.equal(container.querySelector('.superworker-tour.is-notice .superworker-notice-stage')?.getAttribute('data-host'), 'antigravity')
    assert.equal(container.querySelector('.superworker-tour.is-notice .superworker-notice-name')?.textContent, 'Antigravity')
    assert.equal(container.querySelector('.superworker-tour.is-notice .superworker-notice-grid')?.getAttribute('data-count'), '3')
    assert.equal(container.querySelectorAll('.superworker-tour.is-notice .superworker-notice-item').length, 3)
    container.querySelector('.superworker-tour.is-notice .superworker-tour-btn.is-primary')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('.superworker-tour.is-notice') === null, 'notice modal did not close')
    const overviewTab = container.querySelector('.superworker-tab[aria-controls="pane-overview"]')
    assert.notEqual(overviewTab, null, 'the overview tab is not in the row')
    assert.equal(overviewTab.textContent, word('view.overview'), 'the tab does not read the bundled table')
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-tab')].map((tab) => tab.getAttribute('aria-controls')),
      ['pane-overview', 'pane-nodes', 'pane-issue'],
      'the row did not open on the three anchors',
    )

    /* An initialized workspace with no nodes yet still carries project settings: all three
     * scopes show, Project is enabled and Line is disabled because no line exists. */
    port.push(frameOf({}))
    const gearBeforeNodes = container.querySelector('#superworker-settings-door')
    assert.notEqual(gearBeforeNodes, null, 'the settings gear is missing')
    gearBeforeNodes.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => {
      const btns = [...container.querySelectorAll('#pane-config .superworker-segbtn')]
      return btns.length === 3 && btns[1].disabled === false && btns[2].disabled === true
    }, 'config pane did not keep project settings available before the first node')
    const emptyScopeBtns = [...container.querySelectorAll('#pane-config .superworker-segbtn')]
    assert.deepEqual(emptyScopeBtns.map((btn) => btn.textContent), [word('config.scope.global'), word('config.scope.project'), word('config.scope.line')])
    assert.deepEqual(emptyScopeBtns.map((btn) => btn.disabled), [false, false, true])
    assert.equal(emptyScopeBtns[0].getAttribute('aria-pressed'), 'true')
    overviewTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => overviewTab.getAttribute('aria-selected') === 'true', 'returning to overview tab failed')

    /* The view is the reader's pick: pressing the board tab moves the screen. */
    const nodesTab = container.querySelector('.superworker-tab[aria-controls="pane-nodes"]')
    nodesTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => nodesTab.getAttribute('aria-selected') === 'true', 'pressing the board tab did not move the view')
    const shown = () => [...container.querySelectorAll('.superworker-pane')].find((pane) => pane.hidden !== true)?.getAttribute('id')
    assert.equal(shown(), 'pane-nodes', 'the board pane is not the one standing')
    assert.equal(container.querySelector('.superworker-mnode'), null, 'an empty record drew a cell')

    /* A new frame is a new reading: the cell the record now names is drawn. */
    port.push(frameOf({
      n1: { title: 'a cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
    }))
    await until(() => container.querySelector('#pane-nodes .superworker-mnode') !== null, 'a new frame did not reach the drawing')
    assert.equal(container.querySelector('#pane-nodes .superworker-mtitle')?.textContent, 'a cell',
      'the drawn cell is not the record\'s own')

    /* Opening the settings gear on standalone mounts exposes the Global scope alongside Project & Line. */
    const gear = container.querySelector('#superworker-settings-door')
    assert.notEqual(gear, null, 'the settings gear is missing')
    gear.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('#pane-config .superworker-seg') !== null, 'config pane did not open')
    const scopeButtons = [...container.querySelectorAll('#pane-config .superworker-segbtn')].map((btn) => btn.textContent)
    assert.deepEqual(scopeButtons, [word('config.scope.global'), word('config.scope.project'), word('config.scope.line')])
    const globalBtn = container.querySelectorAll('#pane-config .superworker-segbtn')[0]
    globalBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('#pane-config .superworker-settings-group[data-group="interop"]') !== null, 'global settings section did not render inside config pane')

    /* Under antigravity, project scope's review_auto row renders the inline fork-capability hint
     * with an exclamation glyph while keeping the switch editable. */
    const projectBtn = container.querySelectorAll('#pane-config .superworker-segbtn')[1]
    projectBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('#pane-config .superworker-cfgmod[data-block="review"]') !== null, 'project scope did not render review module')
    container.querySelector('#pane-config .superworker-cfgmod[data-block="review"] .superworker-cfgmod-head')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    await until(() => container.querySelector('#pane-config .superworker-cfgrow[data-key="review_auto"]') !== null, 'review_auto row did not appear')
    const reviewRow = container.querySelector('#pane-config .superworker-cfgrow[data-key="review_auto"]')
    const capabilityHint = reviewRow.querySelector('[data-capability-note="review_auto"]')
    assert.notEqual(capabilityHint, null, 'antigravity renders the capability hint under review_auto')
    assert.ok(capabilityHint.textContent.includes(word('config.row.review_auto.host-notice.antigravity')))
    assert.notEqual(capabilityHint.querySelector('svg'), null, 'the hint carries an exclamation glyph')
    const reviewToggle = reviewRow.querySelector('button[role="switch"]')
    assert.notEqual(reviewToggle, null)
    assert.equal(reviewToggle.disabled, false, 'the review_auto toggle stays enabled on antigravity')

    /* Unmount is the handle's move, and it takes the whole panel off the page. */
    handle.unmount()
    await until(() => container.querySelector('.superworker-page') === null, 'unmount left the panel on the page')
    assert.deepEqual(consoleErrors, [], 'there is an error in the console')
  } finally {
    console.error = realError
    window.close()
  }
})
