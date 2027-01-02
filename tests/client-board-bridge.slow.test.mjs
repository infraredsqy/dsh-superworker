/* Board bridging between Map, Detail, Milestones, and workspace switching:
 * - shared scope and selection across map ↔ detail round-trips
 * - locate-on-map focuses the card without forcing the node inspector open
 * - inspect button opens the node inspector on the map
 * - archive replay bar appears only on archived lines and returns to the current pipeline
 * - shared nodes remain visible under each owning line, unassigned nodes keep no map button
 * - live vs missing session revisit and action click propagation
 * - workspace switching clears stale selection and scope
 *
 * Whole-file slow: mounts the built `lib/client.js` bundle under jsdom.
 *
 *   SW_SLOW=1 node --test tests/client-board-bridge.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane, withMountedPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'

const mixedRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      live1: { title: 'running step', mode: 'auto', status: 'todo', created_at: '2026-03-04T08:00:00.000Z', dependencies: [] },
      live2: { title: 'a deliberately long title describing the downstream verification step', mode: 'auto', status: 'todo', created_at: '2026-03-04T08:00:00.000Z', dependencies: ['live1'] },
      shared: { title: 'shared milestone contract', mode: 'auto', status: 'completed', created_at: '2026-03-01T08:00:00.000Z', completed_at: '2026-03-02T09:00:00.000Z', dependencies: [] },
      arch1: { title: 'archived delivery step', mode: 'auto', status: 'completed', created_at: '2026-03-01T08:00:00.000Z', completed_at: '2026-03-01T10:00:00.000Z', dependencies: [] },
      orphan: { title: 'unowned drifting task', mode: 'auto', status: 'todo', created_at: '2026-03-04T09:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c-live', title: 'active line',
        created_at: '2026-03-04T08:00:00.000Z', updated_at: '2026-03-04T08:30:00.000Z',
        holding: [{ id: 'live1', since: '2026-03-04T08:05:00.000Z' }],
        nodes: ['live1', 'live2', 'shared'],
        path: [],
      },
      {
        id: 'c-arch', title: 'past line',
        created_at: '2026-03-01T08:00:00.000Z', updated_at: '2026-03-02T09:00:00.000Z',
        holding: [],
        nodes: ['arch1', 'shared'],
        path: [
          { node: 'arch1', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T10:00:00.000Z', result: 'completed' },
          { node: 'shared', started_at: '2026-03-02T08:00:00.000Z', ended_at: '2026-03-02T09:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/meta/sessions/live1.json': json({ run: [{ session: 'sess-live', at: '2026-03-04T08:05:00.000Z' }] }),
  '.superworker/meta/sessions/arch1.json': json({ run: [{ session: 'sess-gone', at: '2026-03-01T10:00:00.000Z' }] }),
})

const snapshotWithLive = () => ({
  ids: ['sess-live'],
  byId: { 'sess-live': { id: 'sess-live', running: true, displayTitle: 'live session' } },
})

const click = async (mounted, el) => {
  assert.notEqual(el, null, 'click target exists')
  await mounted.act(async () => {
    el.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
  })
  await mounted.settle()
}

test('map and detail share selection, locate focuses without opening inspector, and inspect opens it', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: mixedRecord(), mode: 'map' }, async (mounted) => {
    const { container } = mounted
    /* Select live2 on the map, then switch to detail. */
    await click(mounted, container.querySelector('#pane-nodes .superworker-mnode[data-id="live2"]'))
    assert.equal(container.querySelector('#pane-nodes .superworker-mnode[data-id="live2"]')?.classList.contains('is-focused'), true)

    await click(mounted, container.querySelector('#node-mode-detail'))
    assert.equal(container.querySelector('#pane-nodes .superworker-row[data-id="live2"]')?.classList.contains('is-selected'), true,
      'detail highlights the node selected on the map')

    /* Locate live1 back on the map without opening the inspector. */
    await click(mounted, container.querySelector('#pane-nodes .superworker-row[data-id="live1"] .superworker-detail-locate'))
    assert.equal(container.querySelector('#node-mode-map')?.getAttribute('aria-pressed'), 'true', 'locate switches back to map')
    assert.equal(container.querySelector('#pane-nodes .superworker-mnode[data-id="live1"]')?.classList.contains('is-focused'), true,
      'locate selects the asked card on the map')
    assert.equal(container.querySelector('#pane-nodes .superworker-inspector'), null,
      'locate does not force the inspector open')

    /* Switch back to detail and open the inspector through the row's inspect button. */
    await click(mounted, container.querySelector('#node-mode-detail'))
    await click(mounted, container.querySelector('#pane-nodes .superworker-row[data-id="live2"] .superworker-detail-inspect'))
    assert.equal(container.querySelector('#node-mode-map')?.getAttribute('aria-pressed'), 'true', 'inspect switches back to map')
    assert.equal(container.querySelector('#pane-nodes .superworker-mnode[data-id="live2"]')?.classList.contains('is-focused'), true,
      'inspect focuses the asked card')
    assert.notEqual(container.querySelector('#pane-nodes .superworker-inspector'), null,
      'inspect opens the right-hand inspector')
  })
})

test('detail keeps shared nodes under each owner, marks unassigned without map button, and separates live vs missing sessions', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: mixedRecord(),
    useSessions: (select) => select(snapshotWithLive()),
    openSession: (id) => { opened.push(id) },
  }, async (mounted) => {
    const { container } = mounted
    /* Switch lens to all so archived line is also shown in detail. */
    await click(mounted, container.querySelector('#map-lens'))
    await click(mounted, [...container.querySelectorAll('.superworker-segbtn')].find((b) => b.textContent === '全部'))
    await click(mounted, container.querySelector('#node-mode-detail'))

    const rows = (id) => [...container.querySelectorAll(`#pane-nodes .superworker-row[data-id="${id}"]`)]
    assert.equal(rows('shared').length, 2, 'shared node appears in both owning line sections')

    /* Trailing unassigned group has no View map button. */
    const groups = [...container.querySelectorAll('#pane-nodes .superworker-detail-group')]
    const orphanGroup = groups.find((g) => g.classList.contains('is-unassigned'))
    assert.notEqual(orphanGroup, undefined, 'unassigned group stands at the end')
    assert.equal(orphanGroup.querySelector('.superworker-detail-map'), null, 'unassigned group carries no map button')

    /* Live session row is pressable; clicking locate stops propagation and never opens the session. */
    const liveRow = rows('live1')[0]
    assert.equal(liveRow.getAttribute('role'), 'button', 'row with live session is interactive')
    await click(mounted, liveRow.querySelector('.superworker-detail-locate'))
    assert.deepEqual(opened, [], 'locate button does not open the session')

    await click(mounted, container.querySelector('#node-mode-detail'))
    await click(mounted, rows('live1')[0])
    assert.deepEqual(opened, ['sess-live'], 'clicking the live row opens its session')

    /* Dead/missing session row takes no button role and stays quiet. */
    const deadRow = rows('arch1')[0]
    assert.equal(deadRow.getAttribute('role'), null, 'missing session row takes no button role')
    assert.equal(deadRow.getAttribute('tabindex'), null, 'missing session row stays out of tab order')
    assert.equal((container.querySelector('#pane-nodes')?.textContent ?? '').includes('sess-gone'), false,
      'raw session id never appears in detail')
  })
})

test('archive replay bar stands only on an archived line and returns cleanly to the current pipeline', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: mixedRecord() }, async (mounted) => {
    const { container } = mounted
    await mounted.openView('pane-nodes')
    assert.equal(container.querySelector('#pane-nodes .superworker-board-archive'), null,
      'live view shows no archive replay bar')

    /* Jump from achievements into the archived line. */
    await mounted.openView('pane-wins')
    await click(mounted, container.querySelector('#pane-wins .superworker-chron-entry[data-cycle="c-arch"] .superworker-chron-topo'))
    assert.notEqual(container.querySelector('#pane-nodes .superworker-board-archive'), null,
      'replaying an archived line displays the quiet archive bar')

    /* Switching to detail while replaying keeps the archived line expanded and scoped. */
    await click(mounted, container.querySelector('#node-mode-detail'))
    assert.equal(container.querySelectorAll('#pane-nodes .superworker-detail-group').length, 1,
      'detail stays scoped to the replayed archived line')
    assert.equal(container.querySelector('#pane-nodes .superworker-sec')?.classList.contains('is-folded'), false,
      'replayed archived line opens expanded')

    /* Return to current pipeline clears archive scope and removes the archive bar. */
    await click(mounted, container.querySelector('#pane-nodes .superworker-board-archive .superworker-mini'))
    assert.equal(container.querySelector('#pane-nodes .superworker-board-archive'), null,
      'returning to current pipeline removes the archive bar')
    assert.ok(container.querySelector('#pane-nodes .superworker-row[data-id="live1"]') !== null,
      'detail now shows the live pipeline again')
  })
})

test('switching workspaces clears stale selection and scope on the board', { skip: bundleSkip }, async () => {
  const wsA = {
    '.superworker/ideas.json': json({
      nodes: { a1: { title: 'alpha task', mode: 'auto', status: 'todo', created_at: '2026-03-04T08:00:00.000Z', dependencies: [] } },
    }),
    '.superworker/state.json': json({
      cycles: [{ id: 'ca', title: 'alpha line', created_at: '2026-03-04T08:00:00.000Z', updated_at: '2026-03-04T08:00:00.000Z', holding: [{ id: 'a1', since: '2026-03-04T08:00:00.000Z' }], nodes: ['a1'], path: [] }],
    }),
  }
  const wsB = {
    '.superworker/ideas.json': json({
      nodes: { b1: { title: 'beta task', mode: 'auto', status: 'todo', created_at: '2026-03-05T08:00:00.000Z', dependencies: [] } },
    }),
    '.superworker/state.json': json({
      cycles: [{ id: 'cb', title: 'beta line', created_at: '2026-03-05T08:00:00.000Z', updated_at: '2026-03-05T08:00:00.000Z', holding: [{ id: 'b1', since: '2026-03-05T08:00:00.000Z' }], nodes: ['b1'], path: [] }],
    }),
  }
  const workspaceSnapshot = {
    defaultWorkspaceId: 'ws-a',
    items: [
      { workspaceId: 'ws-a', title: 'Alpha', path: 'C:\\ws-a', sessionIds: ['s-a'] },
      { workspaceId: 'ws-b', title: 'Beta', path: 'C:\\ws-b', sessionIds: ['s-b'] },
    ],
  }
  const workspaces = {
    subscribe: () => () => undefined,
    getSnapshot: () => workspaceSnapshot,
  }
  await withMountedPanel({
    record: (scope) => (scope.workspaceRoot === 'C:\\ws-b' ? wsB : wsA),
    workspaceRoot: 'C:\\ws-a',
    sessionId: 's-a',
    workspaces,
  }, async (mounted) => {
    const { container } = mounted
    await mounted.openView('pane-nodes')
    await click(mounted, container.querySelector('#node-mode-detail'))
    await click(mounted, container.querySelector('#pane-nodes .superworker-row[data-id="a1"] .superworker-detail-locate'))
    await click(mounted, container.querySelector('#node-mode-detail'))
    assert.equal(container.querySelector('#pane-nodes .superworker-row[data-id="a1"]')?.classList.contains('is-selected'), true)

    /* Switch workspace via the header workspace picker. */
    await click(mounted, container.querySelector('button[aria-controls="superworker-space-list"]'))
    const beta = [...container.querySelectorAll('.superworker-space-row')].find((el) => el.textContent?.includes('Beta'))
    assert.notEqual(beta, undefined, 'Beta workspace item is listed')
    await click(mounted, beta)
    assert.equal(container.querySelector('#pane-nodes .superworker-row[data-id="a1"]'), null, 'old workspace node is gone')
    assert.notEqual(container.querySelector('#pane-nodes .superworker-row[data-id="b1"]'), null, 'new workspace node is shown')
    assert.equal(container.querySelector('#pane-nodes .superworker-row.is-selected'), null, 'stale selection was cleared')
  })
})
