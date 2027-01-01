/* The node-layer host override is a read that may not have answered yet: its config file can be
 * present while the engine reading is still in flight, refused, or unable to say. A planned card in
 * that state must not borrow the line's or the driving layer's destination, and a read that answers
 * after another frame, round or workspace may not settle the new reading. These cases mount the
 * built panel against the real host doors and hold the node-config read open to see what is drawn
 * in between; the fast platform unit pins the pure guard.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-platform-read.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { across, press } from './helpers/client-interact.mjs'
import { project as throwawayProject } from './helpers/superworker-project.mjs'
import { defer, drainFor } from './helpers/wait.mjs'

const SESSION = 'render-check-session'

const nodeOf = (title) => ({ title, mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] })

/**
 * One workspace's in-memory record: two planned cells on a line that names Codex, `n1` optionally
 * carrying its own config file and `plain` never carrying one (the confirmed inheritance control).
 */
const fixtureRecord = (title, n1Config) => {
  const record = {
    '.superworker/ideas.json': json({ nodes: { n1: nodeOf(title), plain: nodeOf('inherited on the line') } }),
    '.superworker/state.json': json({
      cycles: [{
        id: 'c1', title: 'the line', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z',
        policies: { host: 'codex' }, holding: [], path: [], nodes: ['n1', 'plain'],
      }],
    }),
  }
  if (n1Config !== undefined) record['.superworker/nodes/n1/config.json'] = json(n1Config)
  return record
}

/** The same record laid on a real throwaway project, where the engine's node door reads the node layer. */
async function layProject(record, nodeConfigText) {
  const { root, done } = await throwawayProject()
  writeFileSync(join(root, '.superworker', 'ideas.json'), record['.superworker/ideas.json'], 'utf8')
  writeFileSync(join(root, '.superworker', 'state.json'), record['.superworker/state.json'], 'utf8')
  if (nodeConfigText !== undefined) {
    mkdirSync(join(root, '.superworker', 'nodes', 'n1'), { recursive: true })
    writeFileSync(join(root, '.superworker', 'nodes', 'n1', 'config.json'), nodeConfigText, 'utf8')
  }
  return { root, done }
}

const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
const platformOfCard = (container, id) => cardOf(container, id)?.querySelector('.superworker-mplatform')
const nameOf = (container, id) => platformOfCard(container, id)?.querySelector('.superworker-mplatform-name')?.textContent ?? null
const quickOf = (container, id) => {
  const beside = cardOf(container, id)?.nextElementSibling ?? null
  return beside !== null && beside.classList.contains('superworker-mquick') ? beside : null
}

/**
 * Let the late read's real work drain while React is told this is not a test act, the way the shared
 * negative wait does: a bounded drain only disproves, the assertion that follows names what held.
 */
async function drainOutsideAct(ms) {
  const was = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  try {
    await drainFor(ms)
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = was
  }
}

test('the first node-config read is awaited: nothing from the line is borrowed while it is open, and the answered override shows', { skip: bundleSkip }, async () => {
  const record = fixtureRecord('own override', { host: 'codex' })
  const workspace = await layProject(record, record['.superworker/nodes/n1/config.json'])
  const gate = defer()
  try {
    await openBoardPane({
      record,
      mode: 'map',
      workspaceRoot: workspace.root,
      beforePort: (port) => {
        const read = port.readNodeConfig
        port.readNodeConfig = (...args) => gate.promise.then(() => read(...args))
      },
    }, async (mounted) => {
      const { container } = mounted
      await across(() => nameOf(container, 'plain') === 'Codex', 'the line-inherited control shows its destination')

      /* The read for n1 is still open here: the old behaviour fell back to the line's Codex at once. */
      assert.ok(platformOfCard(container, 'n1') === null, 'a pending node read draws no borrowed destination')
      assert.equal(cardOf(container, 'n1')?.classList.contains('is-away'), false, 'and takes no borrowed accent')

      gate.resolve()
      await across(() => nameOf(container, 'n1') === 'Codex', 'the answered node-layer override reaches the card')
      assert.equal(cardOf(container, 'n1')?.classList.contains('is-away'), true, 'an external planned override wears the accent')
    })
  } finally {
    workspace.done()
  }
})

test('a refused node-config read draws no destination; repairing the file and re-reading shows the override', { skip: bundleSkip }, async () => {
  const record = fixtureRecord('own override', { host: 'codex' })
  /* The in-memory record lists the file; the real node layer the engine reads is not loadable. */
  const workspace = await layProject(record, '{not-json')
  try {
    await openBoardPane({ record, mode: 'map', workspaceRoot: workspace.root }, async (mounted) => {
      const { container } = mounted
      await across(() => nameOf(container, 'plain') === 'Codex', 'the line-inherited control shows its destination')

      assert.ok(platformOfCard(container, 'n1') === null, 'a refused node read draws no borrowed destination')
      assert.equal(cardOf(container, 'n1')?.classList.contains('is-away'), false, 'and takes no borrowed accent')

      writeFileSync(join(workspace.root, '.superworker', 'nodes', 'n1', 'config.json'), json({ host: 'codex' }), 'utf8')
      await press(mounted, container.querySelector('#map-refresh'))
      await across(() => nameOf(container, 'n1') === 'Codex', 'the repaired override shows after the fresh read')
    })
  } finally {
    workspace.done()
  }
})

test('switching workspaces never lends the old reading: pending and late answers cannot paint the wrong platform', { skip: bundleSkip }, async () => {
  /* A overrides the line with Antigravity; B overrides it with the viewer's own DSH plus a local
   * non-host policy (the positive mark that its read landed). `plain` has no config anywhere. */
  const recordA = fixtureRecord('cell A', { host: 'antigravity' })
  const recordB = fixtureRecord('cell B', { host: 'dsh', test_tier: 'full' })
  const a = await layProject(recordA, recordA['.superworker/nodes/n1/config.json'])
  const b = await layProject(recordB, recordB['.superworker/nodes/n1/config.json'])
  const record = (scope) => (scope.workspaceRoot === a.root ? recordA : recordB)
  const snapshot = {
    items: [
      { workspaceId: 'w-a', path: a.root, title: 'proj-a', sessionIds: [SESSION] },
      { workspaceId: 'w-b', path: b.root, title: 'proj-b', sessionIds: [] },
    ],
  }
  const workspaces = { getSnapshot: () => snapshot, subscribe: () => () => undefined }
  try {
    await openBoardPane({ record, workspaces, workspaceRoot: a.root, sessionId: SESSION, mode: 'map' }, async (mounted) => {
      const { container } = mounted
      const pickSpace = async (wanted) => {
        await press(mounted, container.querySelector('.superworker-space-trigger'))
        const row = [...container.querySelectorAll('.superworker-space-row')].find((one) => one.textContent.includes(wanted))
        assert.notEqual(row, undefined, `the row for ${wanted} is on the list`)
        await press(mounted, row)
      }
      const titleOf = (id) => cardOf(container, id)?.querySelector('.superworker-mtitle')?.textContent ?? null
      const original = mounted.port.readNodeConfig
      const gateB = defer()
      mounted.port.readNodeConfig = (sessionId, root, node) => (
        root === b.root ? gateB.promise.then(() => original(sessionId, root, node)) : original(sessionId, root, node)
      )

      await across(() => nameOf(container, 'n1') === 'Antigravity' && nameOf(container, 'plain') === 'Codex',
        'the first workspace draws its own override beside the confirmed inheritance')

      await pickSpace('proj-b')
      await across(() => titleOf('n1') === 'cell B', 'the picked workspace is drawn')
      await across(() => nameOf(container, 'plain') === 'Codex', 'the picked workspace shows its confirmed inheritance')
      /* B's node read is still open: the old reading from A (Antigravity) must not stand in for it. */
      assert.ok(platformOfCard(container, 'n1') === null, 'the old workspace\'s override is not lent to the pending read')
      assert.equal(quickOf(container, 'n1')?.classList.contains('is-configured'), false, 'nor is the old local policy lent')

      gateB.resolve()
      await across(() => quickOf(container, 'n1')?.classList.contains('is-configured') === true,
        'the answered read lands its local policy')
      assert.ok(platformOfCard(container, 'n1') === null, 'the answered own-host override still hides the mark')

      /* A read started for B that answers after the reader is back on A may not touch A. */
      const gateLate = defer()
      mounted.port.readNodeConfig = (sessionId, root, node) => (
        root === b.root ? gateLate.promise.then(() => original(sessionId, root, node)) : original(sessionId, root, node)
      )
      await pickSpace('proj-b')
      await across(() => titleOf('n1') === 'cell B', 'the second visit to the picked workspace is drawn')
      await pickSpace('proj-a')
      await across(() => titleOf('n1') === 'cell A' && nameOf(container, 'n1') === 'Antigravity',
        'the way back draws the first workspace\'s own override')
      gateLate.resolve()
      await drainOutsideAct(250)
      assert.equal(nameOf(container, 'n1'), 'Antigravity', 'a late answer for another workspace does not rewrite this card')
      assert.equal(quickOf(container, 'n1')?.classList.contains('is-configured'), false, 'nor its local-policy state')
    })
  } finally {
    a.done()
    b.done()
  }
})
