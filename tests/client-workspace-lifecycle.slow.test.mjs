/* Workspace lifecycle paths over the built panel: legacy migration, initialized-empty with and
 * without non-node records, hard disconnect vs unreadable record recovery, stale read-only snapshot
 * across disconnect/reconnect, launch duplicate-click lock & failure recovery, workspace-switch note
 * cleanup, done achievements door, celebration fallback to map, and parallel completions.
 *
 * Whole-file slow: every case mounts the built panel under jsdom.
 *
 *   SW_SLOW=1 node --test tests/client-workspace-lifecycle.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

const word = (key, params) => String(zh[key]).replace(/\{(\w+)\}/gu, (_, name) => String(params?.[name] ?? `{${name}}`))

const ROOT_A = 'C:\\workspace-a'
const ROOT_B = 'C:\\workspace-b'
const LEDGER_A = `dsh-superworker.celebration.${ROOT_A}`

const press = async (mounted, el) => {
  await mounted.act(async () => { el.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

const deferred = () => {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

const waiting = (id, title, mode = 'auto') => ({
  title,
  mode,
  status: 'todo',
  created_at: '2026-01-08T00:00:00.000Z',
  dependencies: [],
})

const recordReady = (title = 'UI 主题重构') => ({
  '.superworker/ideas.json': json({
    nodes: {
      n0: waiting('n0', '对比浅深两色'),
      n1: waiting('n1', '顺手改一行文案'),
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c0', title, created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n0'] },
      { id: 'c1', title: '文案小改', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n1'] },
    ],
  }),
})

const recordEmpty = (extra = {}) => ({
  '.superworker/ideas.json': json({ nodes: {} }),
  '.superworker/state.json': json({ cycles: [] }),
  ...extra,
})

const recordNoSession = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n0: {
        title: '等待执行的节点',
        mode: 'auto',
        status: 'todo',
        created_at: '2026-01-08T00:00:00.000Z',
        dependencies: [],
      },
    },
  }),
  '.superworker/state.json': json({ cycles: [] }),
})

const recordUnreadable = () => ({
  '.superworker/ideas.json': '{not-valid-json',
  '.superworker/state.json': '{not-valid-json',
  '.superworker/instructions.json': '{not-valid-json',
  '.superworker/issues/issues.json': '{not-valid-json',
  '.superworker/sparks.json': '{not-valid-json',
})

const recordParallelDone = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: {
        title: '先完成的节点',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-12-20T00:00:00.000Z',
        completed_at: '2026-12-20T02:00:00.000Z',
        dependencies: [],
        dsh_session: 's-old',
      },
      n2: {
        title: '后完成的节点',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-12-20T00:00:00.000Z',
        completed_at: '2026-12-21T00:00:00.000Z',
        dependencies: [],
        dsh_session: 's-new',
      },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c-old',
        title: '较早完工线',
        created_at: '2026-12-20T00:00:00.000Z',
        updated_at: '2026-12-20T02:00:00.000Z',
        policies: {},
        holding: [],
        path: [{ node: 'n1', started_at: '2026-12-20T01:00:00.000Z', ended_at: '2026-12-20T02:00:00.000Z', result: 'completed' }],
        nodes: ['n1'],
      },
      {
        id: 'c-new',
        title: '最新完工线',
        created_at: '2026-12-20T00:00:00.000Z',
        updated_at: '2026-12-21T00:00:00.000Z',
        policies: {},
        holding: [],
        path: [{ node: 'n2', started_at: '2026-12-20T03:00:00.000Z', ended_at: '2026-12-21T00:00:00.000Z', result: 'completed' }],
        nodes: ['n2'],
      },
    ],
  }),
  '.superworker/meta/sessions/n1.json': json({ run: [{ session: 's-old', at: '2026-12-20T02:00:00.000Z' }] }),
  '.superworker/meta/sessions/n2.json': json({ run: [{ session: 's-new', at: '2026-12-21T00:00:00.000Z' }] }),
})

test('legacy directory locks migration button while opening and recovers on failure', { skip: bundleSkip }, async () => {
  const pending = deferred()
  let calls = 0
  await withMountedPanel({
    record: recordEmpty(),
    beforePort: (port) => {
      port.consultMigration = () => {
        calls += 1
        return pending.promise
      }
      port.watch = (_sid, _root, onFrame) => {
        queueMicrotask(() => onFrame({
          workspaceRoot: ROOT_A,
          at: Date.parse('2026-12-21T08:00:00.000Z'),
          reading: {
            workspaceRoot: ROOT_A,
            recordPath: '.superworker',
            state: 'legacy',
            sources: { nodes: 'legacy', cycles: 'legacy', instructions: 'legacy', issues: 'legacy', sparks: 'legacy' },
            poolWeights: null,
            nodes: {},
            cycles: [],
            instructions: [],
            issues: {},
            sparks: {},
          },
          sessions: null,
        }))
        return () => undefined
      }
    },
    onConsult: () => {
      calls += 1
      return pending.promise
    },
  }, async (mounted) => {
    const legacy = mounted.container.querySelector('.superworker-legacy')
    assert.notEqual(legacy, null, 'legacy notice replaces the tabs and panes')
    const btn = legacy.querySelector('button')
    assert.notEqual(btn, null)
    assert.equal(btn.disabled, false)

    await press(mounted, btn)
    assert.equal(btn.disabled, true, 'button locks while migration session opens')
    assert.equal(btn.textContent, word('overview.idle.opening'))
    await press(mounted, btn)
    assert.equal(calls, 1, 'duplicate click during opening is ignored')

    await mounted.act(async () => { pending.resolve({ ok: false, code: 'open-failed', detail: 'host busy' }) })
    await mounted.settle()
    assert.equal(btn.disabled, false, 'failure releases the migration button for retry')
    assert.ok(mounted.container.querySelector('.superworker-page > .superworker-innone')?.textContent.includes('host busy'))
  })
})

test('empty initialized workspace distinguishes bare vs non-node records and offers planning', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordEmpty() }, async (mounted) => {
    const empty = mounted.container.querySelector('.superworker-oempty')
    assert.notEqual(empty, null, 'initialized workspace with no nodes renders empty stage')
    assert.equal(empty.querySelector('.superworker-oempty-note'), null, 'no extra record note when nothing else exists')
    const cta = empty.querySelector('.superworker-oempty-act')
    assert.notEqual(cta, null, 'planning CTA stands on empty stage')
    await press(mounted, cta)
    assert.equal(mounted.consulted.length, 1)
    assert.equal(mounted.consulted[0].door, 'route')
  })

  await withMountedPanel({
    record: recordEmpty({
      '.superworker/instructions.json': json({
        instructions: [{ id: 'i1', text: 'Keep tests strict', scope: 'global', state: 'live', created_at: '2026-01-08T00:00:00.000Z' }],
      }),
    }),
  }, async (mounted) => {
    const note = mounted.container.querySelector('.superworker-oempty-note')
    assert.notEqual(note, null, 'existing instructions surface a quiet retention note on empty stage')
  })
})

test('nodes without named sessions offer a direct jump to the pipeline view', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordNoSession() }, async (mounted) => {
    const empty = mounted.container.querySelector('.superworker-oempty')
    assert.notEqual(empty, null)
    const btn = empty.querySelector('.superworker-oempty-act')
    assert.notEqual(btn, null)
    assert.equal(btn.textContent, word('overview.empty.view-pipeline'))
    await press(mounted, btn)
    assert.equal(
      mounted.container.querySelector('.superworker-tab[aria-controls="pane-nodes"]')?.getAttribute('aria-selected'),
      'true',
      'pressing view pipeline switches to the board tab',
    )
  })
})

test('hard disconnect and unreadable records stay distinct from uninitialized and expose retry', { skip: bundleSkip }, async () => {
  let watchCount = 0
  await withMountedPanel({
    record: recordReady(),
    beforePort: (port) => {
      port.consultMigration = () => {
        calls += 1
        return pending.promise
      }
      port.watch = (_sid, _root, onFrame) => {
        watchCount += 1
        queueMicrotask(() => onFrame({
          workspaceRoot: ROOT_A,
          at: Date.parse('2026-12-21T08:00:00.000Z'),
          reading: null,
          sessions: null,
          failure: { code: 'not-connected' },
        }))
        return () => undefined
      }
    },
  }, async (mounted) => {
    const recovery = mounted.container.querySelector('.superworker-none.is-recovery')
    assert.notEqual(recovery, null, 'disconnected frame shows recovery view')
    assert.equal(mounted.container.querySelector('.superworker-oidle.is-uninit'), null, 'disconnect never mimics uninitialized')
    assert.equal(recovery.querySelector('.superworker-none-title')?.textContent, word('panel.disconnected.title'))
    const act = recovery.querySelector('.superworker-none-act')
    assert.equal(act?.textContent, word('panel.snapshot.reconnect'))
    const before = watchCount
    await press(mounted, act)
    assert.ok(watchCount > before, 'reconnect re-arms the watch stream')
  })

  await withMountedPanel({ record: recordUnreadable() }, async (mounted) => {
    const recovery = mounted.container.querySelector('.superworker-none.is-recovery')
    assert.notEqual(recovery, null, 'unreadable record shows recovery view')
    assert.equal(mounted.container.querySelector('.superworker-oidle.is-uninit'), null, 'unreadable never mimics uninitialized')
    assert.equal(recovery.querySelector('.superworker-none-title')?.textContent, word('panel.unreadable.title'))
    assert.equal(recovery.querySelector('.superworker-none-act')?.textContent, word('panel.retry-read'))
  })
})

test('disconnect after a good reading keeps the last read-only snapshot, disables actions, and clears on reconnect', { skip: bundleSkip }, async () => {
  let pushFrame = null
  let savedReading = null
  let watchCalls = 0
  await withMountedPanel({
    record: recordReady(),
    beforePort: (port) => {
      const realWatch = port.watch.bind(port)
      port.watch = (sid, root, onFrame) => {
        watchCalls += 1
        pushFrame = onFrame
        if (watchCalls === 1) {
          return realWatch(sid, root, (next) => {
            if (next.reading !== null) savedReading = next
            onFrame(next)
          })
        }
        queueMicrotask(() => { if (savedReading !== null) onFrame({ ...savedReading, at: savedReading.at + 5000 }) })
        return () => undefined
      }
    },
  }, async (mounted) => {
    assert.notEqual(mounted.container.querySelector('.superworker-oidle.is-ready'), null)
    assert.equal(mounted.container.querySelector('.superworker-snapshot-bar'), null, 'live frame shows no stale banner')

    await mounted.act(async () => {
      pushFrame({
        workspaceRoot: savedReading.workspaceRoot,
        at: savedReading.at + 1000,
        reading: null,
        sessions: null,
        failure: { code: 'not-connected' },
      })
    })
    await mounted.settle()

    const bar = mounted.container.querySelector('.superworker-snapshot-bar')
    assert.notEqual(bar, null, 'disconnect keeps snapshot banner visible')
    assert.equal(bar.getAttribute('role'), 'status')
    assert.notEqual(mounted.container.querySelector('.superworker-oidle.is-ready'), null, 'last verified reading remains drawn')
    const cta = mounted.container.querySelector('.superworker-oidle-cta')
    assert.equal(cta?.disabled, true, 'launch CTA is disabled while showing read-only snapshot')
    await press(mounted, cta)
    assert.equal(mounted.advanced.length, 0, 'disabled stale snapshot never dispatches')

    await press(mounted, bar.querySelector('.superworker-snapshot-act'))
    assert.equal(mounted.container.querySelector('.superworker-snapshot-bar'), null, 'reconnect clears stale banner')
    assert.equal(mounted.container.querySelector('.superworker-oidle-cta')?.disabled, false, 'live state restores launch CTA')
  })
})

test('launch locks duplicate clicks, keeps selection on failure, and switching workspaces clears the note', { skip: bundleSkip }, async () => {
  const pending = deferred()
  let advanceCalls = 0
  let picked = 'a'
  const snapshot = {
    items: [
      { workspaceId: 'a', title: 'ws-a', path: ROOT_A, sessionIds: [] },
      { workspaceId: 'b', title: 'ws-b', path: ROOT_B, sessionIds: [] },
    ],
    defaultWorkspaceId: 'a',
  }
  const listeners = new Set()
  const workspaces = {
    subscribe: (l) => { listeners.add(l); return () => listeners.delete(l) },
    getSnapshot: () => snapshot,
    onPick: (id) => {
      picked = id
      for (const l of listeners) l()
    },
  }
  await withMountedPanel({
    workspaceRoot: ROOT_A,
    workspaces,
    record: (scope) => (scope?.workspaceRoot === ROOT_B ? recordReady('另一个工作区线') : recordReady('UI 主题重构')),
    beforePort: (port) => {
      port.advanceCycle = () => {
        advanceCalls += 1
        return pending.promise
      }
    },
  }, async (mounted) => {
    const cta = mounted.container.querySelector('.superworker-oidle-cta')
    assert.notEqual(cta, null)
    await press(mounted, cta)
    assert.equal(cta.disabled, true, 'CTA locks while dispatching')
    assert.equal(cta.textContent?.includes(word('overview.idle.ready.busy')), true)
    await press(mounted, cta)
    assert.equal(advanceCalls, 1, 'duplicate click during launch is ignored')

    await mounted.act(async () => { pending.resolve({ ok: false, code: 'dispatch-refused', detail: 'quota reached' }) })
    await mounted.settle()
    assert.equal(cta.disabled, false, 'failure releases CTA for retry')
    assert.ok(mounted.container.querySelector('.superworker-oidle.is-ready')?.textContent.includes('UI 主题重构'), 'selection stays put')
    assert.ok(mounted.container.querySelector('.superworker-page > .superworker-innone')?.textContent.includes('quota reached'))

    // Switch to workspace B via the workspace picker.
    await press(mounted, mounted.container.querySelector('.superworker-space-trigger'))
    const rowB = [...mounted.container.querySelectorAll('.superworker-space-row')].find((el) => el.textContent?.includes('ws-b'))
    assert.notEqual(rowB, undefined)
    await press(mounted, rowB)
    assert.equal(picked, 'b')
    assert.equal(mounted.container.querySelector('.superworker-page > .superworker-innone'), null, 'workspace switch clears prior workspace error note')
  })
})

test('parallel completed lines celebrate the latest once, done exposes wins door, and missing session falls back to map', { skip: bundleSkip }, async () => {
  await withMountedPanel({
    workspaceRoot: ROOT_A,
    record: recordParallelDone(),
    localStorageSeed: { [LEDGER_A]: JSON.stringify({ baseline: 0, keys: [] }) },
    useSessions: (select) => select({
      ids: ['s-new'],
      byId: { 's-new': { id: 's-new', running: false, displayTitle: 'newest' } },
    }),
  }, async (mounted) => {
    const finish = mounted.container.querySelector('.superworker-ofinish')
    assert.notEqual(finish, null, 'latest completed line celebrates')
    assert.ok(finish.textContent?.includes('最新完工线'), 'latest completion wins over earlier one')

    // openSession is undefined -> 查看结果 falls back to pipeline map with gentle notice.
    await press(mounted, finish.querySelector('.superworker-ofin-view'))
    assert.equal(mounted.container.querySelector('.superworker-ofinish'), null, 'celebration dismisses and marks read')
    assert.equal(
      mounted.container.querySelector('.superworker-tab[aria-controls="pane-nodes"]')?.getAttribute('aria-selected'),
      'true',
      'missing session gateway falls back to pipeline map',
    )
    assert.equal(mounted.container.querySelector('.superworker-page > .superworker-innone')?.textContent, word('overview.finish.fallback'))

    // Return to overview: done stage offers achievements door, and celebration does not re-pop.
    await mounted.openView('pane-overview')
    assert.equal(mounted.container.querySelector('.superworker-ofinish'), null, 'already-read completion never re-pops')
    const winsBtn = mounted.container.querySelector('.superworker-oidle-aside')
    assert.equal(winsBtn?.textContent, word('overview.idle.done.wins'))
    await press(mounted, winsBtn)
    assert.equal(
      mounted.container.querySelector('.superworker-tab[aria-controls="pane-wins"]')?.getAttribute('aria-selected'),
      'true',
      'achievements button opens wins tab',
    )
  })
})
