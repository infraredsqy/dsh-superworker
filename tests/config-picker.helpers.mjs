/* The settings page's shared fixtures and openers for the `client-config-*` theme files — the
 * parts the page's cases all lay down the same way: the two records' readings, the door that
 * opens the pane over stubbed reads/writes, and the small selectors and beats (drain, enter,
 * unfoldGroup) the cases judge with.
 *
 * This file is local to the config theme files on purpose: the mounted-panel boot every theme
 * file goes through is `tests/helpers/client-shell.mjs`'s to hand out, and the page's own
 * fixtures have exactly one family of readers. A `*.helpers.mjs` name is not a test file's
 * name, so neither the fast lane's enumeration nor `node --test` discovery picks it up.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 */
import assert from 'node:assert/strict'
import { press } from './helpers/client-interact.mjs'
import { withMountedPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

/* The hands are the shared interaction helpers', re-exported so a theme file needs one import
 * fewer; the fixtures and doors are this file's own. */
export { press }

/** The word the locale table gives a key, so the copy is never pinned twice. */
export const word = (key) => zh[key]

/**
 * Two lines in play (one with a round in hand, one at rest) and one delivered line, every one of
 * them titled — the delivered one via a completed cell, the record's own derivation. A wide reading
 * with one known key gives the project page a section to draw beside the line page.
 */
export const configRecord = () => ({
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

export const wide = { layers: ['project', 'global'] }
export const chain = { layers: ['cycle', 'project', 'global'] }
export const entry = (value, layer = 'project', extra = {}) => ({ value, layer, ...extra })
/* The dependency cells the shipped declarations state: a dependent plugin's knobs name the kit as
 * their parent, and the kit's own knobs subscribe to no parent. */
export const dependent = { ...chain, requires: ['code'] }

/** A project reading at its factory values: the kit on, the inspection plugins on, both unset limits unstated, and the project's standing against the machine preset (overridable beside the entries). */
export const projectReading = (over = {}, presetOver = {}) => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  preset: { globalPreset: 'code', projectPreset: 'code', differsFromGlobal: false, missingCode: false, ...presetOver },
  entries: {
    model: entry('-', 'builtin', { layers: ['cycle', 'project'] }),
    max_agents: entry('3', 'builtin', wide),
    parallel: entry('1', 'builtin', chain),
    worktree_mode: entry('fork', 'builtin', { layers: ['cycle', 'project', 'global'], options: ['off', 'fork', 'reuse'] }),
    code: entry('on', 'builtin', chain),
    test_tier: entry('full', 'builtin', { ...wide, options: ['full', 'minimal'] }),
    doc_sync: entry('on', 'builtin', chain),
    answer: entry('plain', 'builtin', { ...wide, options: ['plain', 'technical'] }),
    node_review_rounds: entry('unlimited', 'builtin', chain),
    on_review_limit: entry('stop', 'builtin', { ...chain, options: ['stop', 'continue'] }),
    issue_pool: entry('on', 'builtin', { ...dependent, plugin: 'issue' }),
    issue_pool_weight_limit: entry('-', 'builtin', { ...dependent, plugin: 'issue' }),
    test_audit: entry('on', 'builtin', { ...dependent, plugin: 'test-audit' }),
    test_seconds_limit: entry('-', 'builtin', { ...dependent, plugin: 'test-audit' }),
    review_auto: entry('on', 'builtin', chain),
    max_review_rounds: entry('1', 'builtin', chain),
    file_split: entry('on', 'builtin', { ...dependent, plugin: 'file-split' }),
    split_line_threshold: entry('1500', 'builtin', { ...dependent, plugin: 'file-split' }),
    ...over,
  },
  routes: [],
})

/** A line reading: the line's own knobs, then every kit, review and plugin knob the declaration lets a line carry. */
export const lineReading = (over = {}) => ({
  workspaceRoot: 'C:\\workspace-for-the-render-check',
  ok: true,
  text: '',
  refusal: null,
  entries: {
    parallel: entry('2', 'cycle', chain),
    model: entry('-', 'builtin', { layers: ['cycle', 'project'] }),
    when_shelved: entry('stop', 'cycle', { layers: ['cycle'], options: ['stop', 'continue'] }),
    code: entry('on', 'builtin', chain),
    doc_sync: entry('on', 'builtin', chain),
    node_review_rounds: entry('unlimited', 'builtin', chain),
    on_review_limit: entry('stop', 'builtin', { ...chain, options: ['stop', 'continue'] }),
    issue_pool: entry('on', 'builtin', dependent),
    issue_pool_weight_limit: entry('40', 'builtin', { ...dependent }),
    test_audit: entry('on', 'builtin', dependent),
    test_seconds_limit: entry('-', 'builtin', dependent),
    review_auto: entry('on', 'builtin', chain),
    max_review_rounds: entry('1', 'builtin', chain),
    file_split: entry('on', 'builtin', dependent),
    split_line_threshold: entry('1500', 'builtin', dependent),
    ...over,
  },
  routes: [],
})

/** Let the write loop's own re-read land: the pane's read effect fires on the tick, so a few render passes drain it. */
export const drain = async (mounted, rounds = 3) => {
  for (let round = 0; round < rounds; round += 1) {
    await mounted.act(async () => { await Promise.resolve() })
    await mounted.settle()
  }
}

/** The typed word lands on Enter, the box's own commit beat. */
export const enter = async (mounted, field) => {
  await mounted.act(async () => {
    field.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  await mounted.settle()
}

export const pane = (mounted) => mounted.container.querySelector('#pane-config')
/** How many nodes a selector finds: the absence checks read a number, so a failure prints one. */
export const countOf = (root, selector) => (root === null ? 0 : root.querySelectorAll(selector).length)
export const rowOf = (mounted, key) => pane(mounted).querySelector(`.superworker-cfgrow[data-key="${key}"]`)
export const blockOf = (mounted, block) => pane(mounted).querySelector(`.superworker-cfgsec[data-block="${block}"]`)
export const scopeButton = (mounted, scope) => [...pane(mounted).querySelectorAll('.superworker-cfgband .superworker-segbtn')]
  .find((one) => one.textContent === scope)

/** Open the settings view with both reads stubbed, and judge it with the panel still up: `run` is
 * handed the mounted panel and the recorded calls. */
export async function openSettings({ project = projectReading(), line = lineReading(), record = configRecord(), settingsForm = fakeSettingsForm({}), sessionStorageSeed } = {}, run) {
  return withMountedPanel({ record, settingsForm, sessionStorageSeed }, async (mounted) => {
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
    await run({ mounted, writes, lineReads })
  })
}

/** One settings group card by its id ('work', 'quality', 'code', 'pool', 'audit', 'split', 'other'). */
export const groupOf = (mounted, id) => pane(mounted).querySelector(`.superworker-cfggroup[data-group="${id}"]`)

/** Open one settings group if it is not already open, and hand back its body. */
export async function unfoldGroup(mounted, id) {
  let group = groupOf(mounted, id)
  assert.notEqual(group, null, `the ${id} group was not drawn`)
  if (group.querySelector('.superworker-cfggroup-head').getAttribute('aria-expanded') !== 'true') {
    await press(mounted, group.querySelector('.superworker-cfggroup-head'))
    group = groupOf(mounted, id)
  }
  return group.querySelector('.superworker-cfggroup-body')
}
