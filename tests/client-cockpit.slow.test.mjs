/* The 当前页's cockpit over the built panel: the ready stage and its folded drawer, the
 * turned-over stage with its celebration, and the welcome stage of a workspace with no record.
 *
 * What the cases hold down is the wiring, not the wording: the ready stage's press advances the
 * line it fronts; the drawer's handle keeps the door on the pane's edge, the panel lists the other
 * waiting lines each with its own start press once the fold opens, and a title pick moves a line
 * up; the celebration owns the stage while it stands — the drawer's handle with it — and both of
 * its moves file the completion, one of them opening the result; a line being worked fronts the
 * windows instead of any cockpit; and the uninitialized workspace fronts the welcome with its one
 * initialization move.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so
 * `npm test` holds this file out of the fast lane and `SW_SLOW=1 npm test` is the one tier that
 * runs it.
 *
 *   SW_SLOW=1 node --test tests/client-cockpit.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { flush } from './helpers/wait.mjs'
import { zh } from '../src/client/locales/zh.ts'

const word = (key, params) => String(zh[key]).replace(/\{(\w+)\}/gu, (_, name) => String(params?.[name] ?? `{${name}}`))

/** The workspace root the harness reads by default — the celebration ledger's key ends with it. */
const ROOT = 'C:\\workspace-for-the-render-check'
const LEDGER_KEY = `dsh-superworker.celebration.${ROOT}`

/** A waiting node: never dispatched, nothing owed ahead of it. */
const waiting = (id, title, mode = 'auto') => ({
  title,
  mode,
  status: 'todo',
  created_at: '2026-01-08T00:00:00.000Z',
  dependencies: [],
})

/** Two lines waiting to be launched: the fronted one with a checkpoint on its book, one more. */
const recordReady = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n0: waiting('n0', '对比浅深两色'),
      n1: waiting('n1', '抽查无障碍读屏', 'checkpoint'),
      n2: waiting('n2', '顺手改一行文案'),
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c0', title: 'UI 主题重构', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n0', 'n1'] },
      { id: 'c1', title: '文案小改', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n2'] },
    ],
  }),
})

/** A delivered line: its one cell delivered, its session named — the completion the celebration
 * reads. The ledger arrives seeded with a zero baseline (a reader this page has met before), so a
 * past completion stands after it; the moments themselves are safely in the past, where the
 * reading's own cut places them. */
const recordFinished = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n0: {
        title: '对比浅深两色',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-12-20T00:00:00.000Z',
        completed_at: '2026-12-21T00:00:00.000Z',
        dependencies: [],
        dsh_session: 'm1',
      },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c0',
        title: 'UI 主题重构',
        created_at: '2026-01-08T00:00:00.000Z',
        updated_at: '2026-12-21T00:00:00.000Z',
        policies: {},
        holding: [],
        path: [{ node: 'n0', started_at: '2026-12-20T00:10:00.000Z', ended_at: '2026-12-21T00:00:00.000Z', result: 'completed' }],
        nodes: ['n0'],
      },
    ],
  }),
  '.superworker/meta/sessions/n0.json': json({ run: [{ session: 'm1', at: '2026-12-21T00:00:00.000Z' }] }),
})

/** The celebration ledger as a returning reader's browser holds it: the baseline long past, the
 * memory clean. */
const ledgerSeed = () => ({ [LEDGER_KEY]: JSON.stringify({ baseline: 0, keys: [] }) })

const press = async (mounted, el) => {
  await mounted.act(async () => { el.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

test('the ready stage fronts its line, its press advances that line, and the drawer starts another', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordReady() }, async (mounted) => {
    const { container } = mounted
    const stage = container.querySelector('.superworker-oidle.is-ready')
    assert.notEqual(stage, null, 'the ready stage did not front the pane')
    assert.equal(stage.textContent.includes(word('overview.idle.ready.title', { title: 'UI 主题重构' })), true,
      'the record\u2019s first waiting line is the one fronted')
    /* The plan sentence says the record's own readings: the wave, the whole, the gate. */
    assert.equal(stage.textContent.includes(word('overview.idle.plan.wave', { count: 2 })), true, 'the first wave is said')
    assert.equal(stage.textContent.includes(word('overview.idle.plan.total', { count: 2 })), true, 'the whole is said')
    assert.equal(stage.textContent.includes(word('overview.idle.plan.gates', { count: 1 })), true, 'the checkpoint is said')

    /* The drawer is folded, not resident: the handle keeps the door on the edge, the panel comes
     * on the handle's ask. */
    const handle = () => container.querySelector('.superworker-odrawer-handle')
    assert.notEqual(handle(), null, 'the drawer\u2019s handle stands on the pane\u2019s edge')
    assert.equal(handle().getAttribute('aria-expanded'), 'false', 'the drawer starts folded')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'no panel before the ask')

    await press(mounted, handle())
    assert.equal(handle().getAttribute('aria-expanded'), 'true', 'the handle\u2019s word says the drawer is open')
    const drawer = container.querySelector('.superworker-odrawer')
    assert.notEqual(drawer, null, 'the ask opened the panel')
    assert.equal(drawer.textContent.includes('文案小改'), true, 'the other waiting line is the drawer\u2019s row')
    assert.equal(drawer.querySelectorAll('.superworker-odrawer-go').length, 1, 'one explicit start press per listed line')

    await press(mounted, stage.querySelector('.superworker-oidle-cta'))
    assert.deepEqual(mounted.advanced, [{ cycle: 'c0', sessionId: 'render-check-session', workspaceRoot: '' }],
      'the stage\u2019s press advanced the line it fronts')

    /* The stage's press is a click on the pane: the fold closed with it, so the drawer asks again. */
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'a click on the pane outside the drawer folded it back')
    await press(mounted, handle())
    await press(mounted, container.querySelector('.superworker-odrawer .superworker-odrawer-go'))
    assert.deepEqual(mounted.advanced.map((one) => one.cycle), ['c0', 'c1'], 'the drawer\u2019s start press advanced its own line')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'the launch folded the drawer away with its work done')
  })
})

test('the switch hands the pick to the drawer, and a title pick moves a line up', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordReady() }, async (mounted) => {
    const { container, window } = mounted
    const switchBtn = container.querySelector('.superworker-oidle-switch')
    assert.notEqual(switchBtn, null, 'a second waiting line means the switch companion stands')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'the drawer waits folded behind its handle')

    await press(mounted, switchBtn)
    const drawer = container.querySelector('.superworker-odrawer')
    assert.notEqual(drawer, null, 'the switch\u2019s beat opened the drawer\u2019s fold')
    const pick = container.querySelector('.superworker-odrawer-name.is-pick')
    assert.notEqual(pick, null, 'a fronted stage makes the drawer\u2019s titles picks')
    assert.equal(drawer.contains(window.document.activeElement), true,
      'the switch moved the reader\u2019s next stop onto the drawer\u2019s first title')

    await press(mounted, pick)
    const stage = container.querySelector('.superworker-oidle.is-ready')
    assert.equal(stage.textContent.includes(word('overview.idle.ready.title', { title: '文案小改' })), true,
      'the picked line is the one fronted now')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'the pick closed the fold with its work done')
    await press(mounted, container.querySelector('.superworker-odrawer-handle'))
    assert.equal(container.querySelector('.superworker-odrawer').textContent.includes('UI 主题重构'), true,
      'the line that stepped down is the drawer\u2019s row now')
  })
})

test('the drawer folds on Esc back to the handle, and a click on the pane folds it too', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordReady() }, async (mounted) => {
    const { container, window } = mounted
    const handle = container.querySelector('.superworker-odrawer-handle')
    assert.notEqual(handle, null, 'the handle stands resident on the pane\u2019s edge')
    assert.equal(handle.getAttribute('aria-expanded'), 'false', 'the fold starts closed')

    await press(mounted, handle)
    assert.notEqual(container.querySelector('.superworker-odrawer'), null, 'the handle\u2019s ask opened the panel')

    await mounted.act(async () => {
      window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'Esc folded the panel away')
    assert.equal(handle.getAttribute('aria-expanded'), 'false', 'the handle\u2019s word went back with it')
    assert.equal(handle, window.document.activeElement, 'Esc handed the reader back to the handle')

    await press(mounted, handle)
    assert.notEqual(container.querySelector('.superworker-odrawer'), null, 'open again for the pane\u2019s own click')
    await press(mounted, container.querySelector('.superworker-oidle'))
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'a click on the pane outside the drawer folded it back')
  })
})

test('a line being worked fronts the windows: no cockpit stage at all', { skip: bundleSkip }, async () => {
  await withMountedPanel({
    record: () => ({
      ...recordReady(),
      '.superworker/state.json': json({
        cycles: [
          { id: 'c0', title: 'UI 主题重构', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [{ id: 'n0', since: '2026-01-08T00:00:00.000Z' }], path: [], nodes: ['n0', 'n1'] },
          { id: 'c1', title: '文案小改', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n2'] },
        ],
      }),
      '.superworker/meta/sessions/n0.json': json({ run: [{ session: 'm1', at: '2026-01-08T00:00:00.000Z' }] }),
    }),
  }, async (mounted) => {
    await flush()
    assert.equal(mounted.container.querySelector('.superworker-oidle'), null, 'no cockpit over a live line')
    assert.equal(mounted.container.querySelector('.superworker-ofinish'), null, 'no celebration over a live line either')
    /* The drawer is reachable even here: the other line is still waiting, behind the fold's
     * handle — the pane's own control does not care which stage fronts it. */
    const handle = mounted.container.querySelector('.superworker-odrawer-handle')
    assert.notEqual(handle, null, 'the fold\u2019s handle keeps the waiting line reachable over a live line')
    await press(mounted, handle)
    assert.equal(mounted.container.querySelector('.superworker-odrawer')?.textContent.includes('文案小改') ?? false, true,
      'the waiting line stays in the drawer')
  })
})

test('the turned-over stage celebrates once: both moves file it, one opens the result, and the drawer stands down', { skip: bundleSkip }, async () => {
  const went = []
  await withMountedPanel({
    record: recordFinished(),
    localStorageSeed: ledgerSeed(),
    useSessions: (select) => select({
      ids: ['m1'],
      byId: { m1: { id: 'm1', running: false, displayTitle: 'the finished conversation' } },
    }),
    openSession: (id) => { went.push(id) },
  }, async (mounted) => {
    const { container } = mounted
    const stage = container.querySelector('.superworker-oidle.is-done')
    assert.notEqual(stage, null, 'the turned-over stage fronts the pane after the celebration is read — but first, the celebration')
    const finish = container.querySelector('.superworker-ofinish')
    assert.notEqual(finish, null, 'a just-finished line the page has not read yet is celebrated')
    assert.equal(finish.textContent.includes(word('overview.finish.title', { title: 'UI 主题重构' })), true, 'the finished line is the headline')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'the drawer stands down while the celebration owns the stage')
    assert.equal(container.querySelector('.superworker-odrawer-handle'), null, 'the handle stands down with it — no door while the celebration owns the stage')

    /* 查看结果 files the completion and opens the line's result session. */
    await press(mounted, finish.querySelector('.superworker-ofin-view'))
    assert.deepEqual(went, ['m1'], 'the result is the completion\u2019s own session')
    assert.equal(container.querySelector('.superworker-ofinish'), null, 'the celebration stood down once read')
    assert.notEqual(container.querySelector('.superworker-odrawer-handle'), null, 'the handle came back with the stage')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'the drawer came back folded, ready for the next ask')

    /* The same completion relit never celebrates again: the memory is the ledger's. */
    await mounted.rerender()
    assert.equal(container.querySelector('.superworker-ofinish'), null, 'a re-read of the same completion celebrates no second time')
    await press(mounted, container.querySelector('.superworker-oidle-cta'))
    assert.equal(mounted.consulted.length, 1, 'the turned-over stage\u2019s press opened the planning door')
    assert.equal(mounted.consulted[0].door, 'route', 'the way into a new plan is the graph skill\u2019s own session')
  })
})

test('知道了 files the completion and clears the host\u2019s unread dot when the host can hear it', { skip: bundleSkip }, async () => {
  /* This host has no session-status road: the celebration stands on the fallback, and 知道了 has
   * no dot to clear — it files the memory alone. */
  await withMountedPanel({
    record: recordFinished(),
    localStorageSeed: ledgerSeed(),
    useSessions: (select) => select({
      ids: ['m1'],
      byId: { m1: { id: 'm1', running: false, displayTitle: 'the finished conversation' } },
    }),
  }, async (mounted) => {
    const finish = mounted.container.querySelector('.superworker-ofinish')
    assert.notEqual(finish, null)
    await press(mounted, finish.querySelector('.superworker-ofin-ack'))
    assert.equal(mounted.container.querySelector('.superworker-ofinish'), null, '知道了 stands the celebration down')
  })
})

test('returning from another tab does not replay switchBeat, and clicking the header folds the drawer', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordReady() }, async (mounted) => {
    const { container } = mounted
    await press(mounted, container.querySelector('.superworker-oidle-switch'))
    assert.notEqual(container.querySelector('.superworker-odrawer'), null, 'switch opened the drawer')

    await press(mounted, container.querySelector('.superworker-head'))
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'clicking the header folded the drawer')

    const tabOf = (name) => [...container.querySelectorAll('.superworker-tab')]
      .find((el) => el.textContent.trim() === name)
    const nodesTab = tabOf(word('view.nodes'))
    const overviewTab = tabOf(word('view.overview'))
    assert.notEqual(nodesTab, undefined, 'nodes tab is mounted')
    assert.notEqual(overviewTab, undefined, 'overview tab is mounted')

    await press(mounted, nodesTab)
    assert.equal(container.querySelector('.superworker-odrawer-handle'), null, 'drawer unmounts off the overview tab')

    await press(mounted, overviewTab)
    assert.notEqual(container.querySelector('.superworker-odrawer-handle'), null, 'handle returns with the overview tab')
    assert.equal(container.querySelector('.superworker-odrawer'), null, 'remounting does not replay the spent switchBeat')
  })
})
