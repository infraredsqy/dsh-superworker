/* The model row mounted by a foreign host: a Codex panel reading a line whose sessions run on DSH.
 *
 * The DSH built-panel helper mounts the panel on this machine's own host, which cannot show the
 * cross-host case; the standalone artifact is the path a foreign host mounts, so this one case
 * boots it on a bare jsdom page. It pins identity, not copy: the visible name, accessible name,
 * description and placeholder all name the host the row writes rather than the reading host.
 *
 * Needs `lib/standalone-ui/superworker-ui.js`; `npm test` builds it first. Whole-file slow
 * because it boots the standalone bundle in jsdom.
 *
 *   SW_SLOW=1 node --test tests/client-config-host-label.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withStandalonePage } from './helpers/client-shell.mjs'
import { until } from './helpers/wait.mjs'
import { zh } from '../src/client/locales/zh.ts'
import { DEFAULT_PREFS } from '../src/client/seams/prefs.ts'

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const JS = join(repoRoot, 'lib', 'standalone-ui', 'superworker-ui.js')
const missing = existsSync(JS) ? false : `${join('lib', 'standalone-ui', 'superworker-ui.js')} is not there: run npm run bundle:standalone-ui first (npm test runs it first)`

const ROOT = 'C:\\host-label-check'
const SESSION = 'host-label-check-session'
const lineTitle = 'host-label-line-title'

const SESSIONS = {
  workspaceRoot: ROOT,
  recordPath: '.superworker',
  state: 'read',
  notes: {},
  claims: {},
  alive: null,
  tickets: {},
}

const readingOf = () => ({
  workspaceRoot: ROOT,
  recordPath: '.superworker',
  state: 'records',
  sources: { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'read', sparks: 'read' },
  poolWeights: null,
  nodes: {
    n1: { title: 'host-label-node', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
  },
  cycles: [{
    id: 'host-label-line',
    title: lineTitle,
    status: 'active',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
    nodes: ['n1'],
    holding: [],
    path: [],
  }],
  instructions: [],
  issues: {},
  sparks: {},
})

const frameOf = () => ({ workspaceRoot: ROOT, at: Date.now(), reading: readingOf(), sessions: SESSIONS })

function mockPort() {
  let sink = null
  let markWatched
  const watched = new Promise((resolve) => { markWatched = resolve })
  return {
    source: 'carrier',
    watched,
    push(frame) { sink?.(frame) },
    watch(_sessionId, _workspaceRoot, onFrame) {
      sink = onFrame
      markWatched()
      return () => { sink = null }
    },
    read: async () => { throw new Error('the mock port answers frames, not reads') },
    readSessions: async () => SESSIONS,
    readConfig: async () => ({
      workspaceRoot: ROOT,
      ok: true,
      text: '',
      refusal: null,
      entries: { review_auto: { value: 'on', layer: 'project', layers: ['cycle', 'project', 'global'] } },
      routes: [],
    }),
    readLineConfig: async () => ({
      workspaceRoot: ROOT,
      ok: true,
      text: '',
      refusal: null,
      entries: {
        host: { value: 'dsh', layer: 'cycle', layers: ['cycle', 'project'] },
        model: {
          value: { dsh: 'zai/glm-5.4' },
          layer: 'cycle',
          sources: { dsh: 'cycle' },
          layers: ['cycle', 'project'],
        },
      },
      routes: [],
    }),
    readGlobalConfig: async () => ({ workspaceRoot: ROOT, ok: true, text: '', refusal: null, presetMode: 'general', entries: {} }),
    readPluginEvents: async () => [],
  }
}

function staticPrefs() {
  const snapshot = Object.freeze({
    prefs: Object.freeze({ ...DEFAULT_PREFS, guideVersions: { core: 3 } }),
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

test('a Codex-mounted line row names the DSH host its model write reaches', { skip: missing }, async () => {
  await withStandalonePage(async (window) => {
    window.eval(readFileSync(JS, 'utf8'))
    const ui = window.SuperworkerUI
    const port = mockPort()
    const container = window.document.getElementById('host-root')
    const handle = ui.mountSuperworkerPanel({
      container,
      port,
      sessionId: SESSION,
      prefs: staticPrefs(),
      host: 'codex',
    })
    try {
      await until(() => container.querySelector('.superworker-page') !== null, 'the standalone panel did not draw')
      await port.watched
      port.push(frameOf())
      await until(() => container.textContent.includes(lineTitle), 'the record frame did not reach the panel')
      const gear = container.querySelector('#superworker-settings-door')
      assert.notEqual(gear, null, 'the settings gear is missing')
      gear.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      await until(() => container.querySelectorAll('#pane-config .superworker-segbtn').length === 3, 'the config pane did not open')
      const lineButton = [...container.querySelectorAll('#pane-config .superworker-segbtn')]
        .find((button) => button.textContent === zh['config.scope.line'])
      assert.notEqual(lineButton, undefined, 'the line scope is missing')
      lineButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      await until(() => container.querySelector('#pane-config .superworker-cfgrow[data-key="model"]') !== null,
        'the line model row did not draw')

      const row = container.querySelector('#pane-config .superworker-cfgrow[data-key="model"]')
      const field = row.querySelector('input')
      assert.notEqual(field, null, 'a foreign target draws the manual model field')
      const shown = row.querySelector('.superworker-cfgrowlabel')?.textContent
      assert.equal(shown, zh['config.model.target.dsh'], 'the visible name is the host the row writes')
      assert.equal(field.getAttribute('aria-label'), zh['config.model.target.dsh'], 'the accessible name is the same host')
      assert.equal(field.getAttribute('aria-describedby'), row.querySelector('.superworker-setcaption')?.id,
        'the description points at the row sentence')
      assert.equal(window.document.getElementById(field.getAttribute('aria-describedby'))?.textContent,
        zh['config.line.row.model.caption.remote.dsh'], 'the sentence names the written host')
      assert.equal(field.placeholder, 'dsh', 'the placeholder names the host the model lands on')
      assert.equal(zh['config.model.target.dsh'].includes('本机'), false)
      assert.equal(zh['config.line.row.model.caption.remote.dsh'].includes('Codex'), false)
      assert.equal(zh['config.line.row.model.caption.remote.dsh'].includes('本机'), false)
    } finally {
      handle.unmount()
    }
  })
})
