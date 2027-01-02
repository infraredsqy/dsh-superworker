/* Cross-domain integration wiring locked on the built `lib/client.js` bundle:
 * - OverviewPane nameplate renders recorded runHosts marks (and omits none when unrecorded)
 * - MilestonesBody expanded rows show external platform marks (skipping viewer's own host)
 *   and locate-on-map jumps scoped to that archived line without forcing the inspector open
 * - Archive replay bar keeps return-current first and wires return-wins back to Wins
 * - Disconnected stale read-only snapshot switches Notes & Sparks into read-only mode until reconnect
 * - Notes archive button stays disabled while the host write Promise is pending
 *
 * Whole-file slow: mounts the built `lib/client.js` bundle under jsdom.
 *
 *   SW_SLOW=1 node --test tests/client-integration-wiring.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { stageAt } from './helpers/client-interact.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

const word = (key) => zh[key]

const click = async (mounted, el) => {
  assert.notEqual(el, null, 'click target exists')
  await mounted.act(async () => {
    el.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
  })
  await mounted.settle()
}

const deferred = () => {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

test('overview nameplate displays the recorded run host mark for the main session', { skip: bundleSkip }, async () => {
  const record = {
    '.superworker/ideas.json': json({
      nodes: {
        n0: { title: 'cross-host step', mode: 'auto', status: 'todo', created_at: '2026-03-04T08:00:00.000Z', dependencies: [] },
      },
    }),
    '.superworker/state.json': json({
      cycles: [
        {
          id: 'c0', title: 'live cross-host line',
          created_at: '2026-03-04T08:00:00.000Z', updated_at: '2026-03-04T08:05:00.000Z',
          holding: [{ id: 'n0', since: '2026-03-04T08:05:00.000Z' }],
          nodes: ['n0'], path: [],
        },
      ],
    }),
    '.superworker/instructions.json': json({ instructions: [] }),
    '.superworker/issues/issues.json': json({ issues: {} }),
    '.superworker/meta/sessions/n0.json': json({ run: [{ session: 'm1', host: 'codex', at: '2026-03-04T08:05:00.000Z' }] }),
  }
  const snapshot = {
    ids: ['m1'],
    byId: { m1: { id: 'm1', running: true, retainedBy: { mainView: 1 }, displayTitle: 'codex run' } },
  }
  await withMountedPanel({ record, useSessions: (select) => select(snapshot) }, async (mounted) => {
    await stageAt(mounted, 1024, 720)
    const hostBadge = mounted.container.querySelector('.superworker-oplate-m .superworker-oplate-host')
    assert.notEqual(hostBadge, null, 'nameplate renders the host mark when the record names one')
    assert.equal(hostBadge.textContent?.trim(), 'Codex', 'known host label keeps canonical casing')
    assert.notEqual(hostBadge.querySelector('svg'), null, 'host glyph is rendered beside the label')
  })
})

test('milestones rows show external run hosts, locate on map without inspector, and archive replay returns to both live board and wins', { skip: bundleSkip }, async () => {
  const record = {
    '.superworker/ideas.json': json({
      nodes: {
        live1: { title: 'open task', mode: 'auto', status: 'todo', created_at: '2026-03-05T08:00:00.000Z', dependencies: [] },
        doneExt: { title: 'antigravity delivery', mode: 'auto', status: 'completed', created_at: '2026-03-01T08:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
        doneOwn: { title: 'dsh delivery', mode: 'auto', status: 'completed', created_at: '2026-03-01T08:00:00.000Z', completed_at: '2026-03-01T10:00:00.000Z', dependencies: ['doneExt'] },
      },
    }),
    '.superworker/state.json': json({
      cycles: [
        {
          id: 'c-live', title: 'current line',
          created_at: '2026-03-05T08:00:00.000Z', updated_at: '2026-03-05T08:00:00.000Z',
          holding: [{ id: 'live1', since: '2026-03-05T08:00:00.000Z' }],
          nodes: ['live1'], path: [],
        },
        {
          id: 'c-arch', title: 'shipped line',
          created_at: '2026-03-01T08:00:00.000Z', updated_at: '2026-03-01T10:00:00.000Z',
          holding: [],
          nodes: ['doneExt', 'doneOwn'],
          path: [
            { node: 'doneExt', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T09:00:00.000Z', result: 'completed' },
            { node: 'doneOwn', started_at: '2026-03-01T09:00:00.000Z', ended_at: '2026-03-01T10:00:00.000Z', result: 'completed' },
          ],
        },
      ],
    }),
    '.superworker/instructions.json': json({ instructions: [] }),
    '.superworker/issues/issues.json': json({ issues: {} }),
    '.superworker/meta/sessions/doneExt.json': json({ run: [{ session: 's-ag', host: 'antigravity', at: '2026-03-01T09:00:00.000Z' }] }),
    '.superworker/meta/sessions/doneOwn.json': json({ run: [{ session: 's-dsh', host: 'dsh', at: '2026-03-01T10:00:00.000Z' }] }),
  }
  await withMountedPanel({ record }, async (mounted) => {
    const { container } = mounted
    await mounted.openView('pane-wins')

    const entry = container.querySelector('#pane-wins .superworker-chron-entry[data-cycle="c-arch"]')
    assert.notEqual(entry, null)
    await click(mounted, entry.querySelector('.superworker-chron-toggle'))

    const extRow = entry.querySelector('.superworker-row[data-id="doneExt"]')
    const ownRow = entry.querySelector('.superworker-row[data-id="doneOwn"]')
    assert.equal(extRow?.querySelector('.superworker-chron-platform-name')?.textContent, 'Antigravity',
      'external run host is shown in expanded milestone row')
    assert.equal(ownRow?.querySelector('.superworker-chron-platform'), null,
      'viewer own host is omitted from milestone row')

    await click(mounted, extRow?.querySelector('.superworker-chron-locate'))
    assert.equal(container.querySelector('#pane-nodes')?.hidden, false, 'locate switches to board')
    assert.equal(container.querySelector('#pane-nodes .superworker-mnode[data-id="doneExt"]')?.classList.contains('is-focused'), true,
      'locate focuses the archived cell on the map')
    assert.equal(container.querySelector('#pane-nodes .superworker-inspector'), null,
      'locate does not force the inspector open')

    const acts = [...container.querySelectorAll('#pane-nodes .superworker-board-archive-acts .superworker-mini')]
    assert.equal(acts.length, 2, 'archive replay bar offers both return-current and return-wins')
    assert.equal(acts[0].textContent, word('board.archive.return-current'), 'return-current stands first')
    assert.equal(acts[1].textContent, word('board.archive.return-wins'), 'return-wins stands second')

    await click(mounted, acts[1])
    assert.equal(container.querySelector('#pane-wins')?.hidden, false, 'return-wins switches back to achievements')
  })
})

test('stale read-only snapshot hides write actions in Notes and Sparks until reconnect', { skip: bundleSkip }, async () => {
  const record = {
    '.superworker/ideas.json': json({
      nodes: { n1: { title: 'open task', mode: 'auto', status: 'todo', created_at: '2026-03-05T08:00:00.000Z', dependencies: [] } },
    }),
    '.superworker/state.json': json({
      cycles: [{ id: 'c1', title: 'line', created_at: '2026-03-05T08:00:00.000Z', updated_at: '2026-03-05T08:00:00.000Z', holding: [], nodes: ['n1'], path: [] }],
    }),
    '.superworker/instructions.json': json({
      instructions: [{ id: 'i1', scope: 'global', text: 'Keep tests deterministic.', state: 'live', cycle: null, at: '2026-03-05T08:00:00.000Z' }],
    }),
    '.superworker/issues/issues.json': json({ issues: {} }),
    '.superworker/sparks.json': json({
      version: 1,
      sparks: { s1: { id: 's1', title: 'Try compact legend', note: 'Check narrow widths', status: 'open', promoted_to: null, created_at: '2026-03-05T08:00:00.000Z' } },
    }),
  }
  let pushFrame = null
  let savedReading = null
  let watchCalls = 0
  await withMountedPanel({
    record,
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
    const { container } = mounted
    await mounted.openView('pane-notes')
    assert.ok(container.querySelectorAll('#pane-notes [data-note] button').length > 0, 'writable notes render actions')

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

    assert.equal(container.querySelectorAll('#pane-notes [data-note] button').length, 0,
      'stale snapshot removes note card write buttons')
    assert.equal(container.querySelector('#pane-notes .superworker-ofab'), null,
      'stale snapshot hides notes add corner')

    await mounted.openView('pane-spark')
    assert.equal(container.querySelectorAll('#pane-spark [data-spark] button').length, 0,
      'stale snapshot removes spark card write buttons')
    assert.equal(container.querySelector('#pane-spark .superworker-ofab'), null,
      'stale snapshot hides spark add corner')

    await click(mounted, container.querySelector('.superworker-snapshot-act'))
    assert.equal(container.querySelector('.superworker-snapshot-bar'), null, 'reconnect clears banner')
    assert.ok(container.querySelectorAll('#pane-spark [data-spark] button').length > 0,
      'reconnect restores spark write buttons')
  })
})

test('notes archive button waits for the returned host write Promise before clearing busy state', { skip: bundleSkip }, async () => {
  const writeGate = deferred()
  let writeCalls = 0
  const record = {
    '.superworker/ideas.json': json({
      nodes: { n1: { title: 'open task', mode: 'auto', status: 'todo', created_at: '2026-03-05T08:00:00.000Z', dependencies: [] } },
    }),
    '.superworker/state.json': json({
      cycles: [{ id: 'c1', title: 'line', created_at: '2026-03-05T08:00:00.000Z', updated_at: '2026-03-05T08:00:00.000Z', holding: [], nodes: ['n1'], path: [] }],
    }),
    '.superworker/instructions.json': json({
      instructions: [{ id: 'i1', scope: 'global', text: 'Wait for host settlement.', state: 'live', cycle: null, at: '2026-03-05T08:00:00.000Z' }],
    }),
    '.superworker/issues/issues.json': json({ issues: {} }),
  }
  await withMountedPanel({
    record,
    beforePort: (port) => {
      port.write = async () => {
        writeCalls += 1
        return writeGate.promise
      }
    },
  }, async (mounted) => {
    const { container } = mounted
    await mounted.openView('pane-notes')
    const archBtn = [...container.querySelectorAll('#pane-notes [data-note] button')]
      .find((b) => b.textContent === word('common.archive'))
    assert.notEqual(archBtn, undefined, 'archive button exists')

    await click(mounted, archBtn)
    assert.equal(writeCalls, 1, 'first click dispatches one write')
    assert.equal(archBtn.disabled, true, 'button stays disabled while host Promise is pending')
    assert.equal(archBtn.textContent, word('notes.action.pending'), 'button displays busy state')

    await mounted.act(async () => {
      writeGate.resolve({ ok: true })
    })
    await mounted.settle()
    assert.equal(archBtn.disabled, false, 'button unlocks after host Promise settles')
  })
})
