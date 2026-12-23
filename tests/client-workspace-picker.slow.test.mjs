/* The workspace selector's wiring over the built panel: the header picker absent when the seat
 * brings no workspace list, a pick re-reading the picked workspace's own record — and the way
 * back leaving nothing of the workspace read before it — and the ungrouped bucket stopping the
 * read with its own sentence.
 *
 * The seat carries a workspace list whose session sits in the first workspace; the record is a
 * function of the scope, so each root answers with its own record and the case can tell which
 * root the panel is reading by the line it fronts.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so
 * `npm test` holds this file out of the fast lane and `SW_SLOW=1 npm test` is the one tier that
 * runs it.
 *
 *   SW_SLOW=1 node --test tests/client-workspace-picker.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

const ROOT_A = 'C:\\workspaces\\alpha-space'
const ROOT_B = 'C:\\workspaces\\beta-space'
const SESSION = 'render-check-session'

/** Two records that look nothing alike, so the fronted line names the root being read. */
const recordOf = (cycle) => (root) => ({
  '.superworker/ideas.json': json({ nodes: { n0: { title: `${cycle} 的节点`, mode: 'auto', status: 'todo', created_at: '2026-01-08T00:00:00.000Z', dependencies: [] } } }),
  '.superworker/state.json': json({
    cycles: [{ id: 'c0', title: cycle, created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n0'] }],
  }),
})
const records = (scope) => (scope.workspaceRoot === ROOT_B ? recordOf('乙线')(scope) : recordOf('甲线')(scope))

/* One snapshot object, held for the mount: an unchanged list must hand React the same reference
 * every read — a fresh object per read would make the panel think the list keeps changing. */
const workspaceSnapshot = {
  items: [
    { workspaceId: 'w-alpha', path: ROOT_A, title: 'alpha-space', sessionIds: [SESSION] },
    { workspaceId: 'w-beta', path: ROOT_B, title: 'beta-space', sessionIds: [] },
  ],
}
const workspaces = {
  getSnapshot: () => workspaceSnapshot,
  subscribe: () => () => undefined,
}

const press = async (mounted, el) => {
  await mounted.act(async () => { el.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

const pickRow = async (mounted, wanted) => {
  const door = mounted.container.querySelector('.superworker-space-trigger')
  assert.notEqual(door, null, 'the workspace selector stands in the header')
  await press(mounted, door)
  const row = [...mounted.container.querySelectorAll('.superworker-space-row')]
    .find((one) => one.textContent.includes(wanted))
  assert.notEqual(row, undefined, `the row for ${wanted} is on the list`)
  await press(mounted, row)
}

test('a seat with no workspace list draws no selector and keeps reading its own workspace', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: recordOf('甲线')({ workspaceRoot: ROOT_A }) }, async (mounted) => {
    assert.equal(mounted.container.querySelector('.superworker-space'), null, 'no list, no selector')
    assert.equal(mounted.container.textContent.includes('甲线'), true, 'the session\u2019s own workspace is still read')
  })
})

test('a pick re-reads the picked workspace, and the way back leaves nothing of the one read before', { skip: bundleSkip }, async () => {
  await withMountedPanel({ record: records, workspaces, sessionId: SESSION, workspaceRoot: ROOT_A }, async (mounted) => {
    const { container } = mounted
    assert.equal(container.textContent.includes('甲线'), true, 'the session\u2019s own workspace fronts the panel first')
    const trigger = () => container.querySelector('.superworker-space-trigger')
    assert.equal(trigger().textContent.includes('alpha-space'), true, 'the trigger reads the picked workspace')

    await pickRow(mounted, 'beta-space')
    assert.equal(container.textContent.includes('乙线'), true, 'the picked workspace\u2019s record is the one drawn now')
    assert.equal(container.textContent.includes('甲线'), false, 'nothing of the previous workspace is left standing')
    assert.equal(trigger().textContent.includes('beta-space'), true, 'the trigger says the new pick')

    await pickRow(mounted, 'alpha-space')
    assert.equal(container.textContent.includes('甲线'), true, 'the way back re-reads the first workspace')
    assert.equal(container.textContent.includes('乙线'), false, 'with nothing of the middle one left over')
  })
})

test('picking the ungrouped bucket stops the read with the bucket\u2019s own sentence', { skip: bundleSkip }, async () => {
  const sentence = String(zh['panel.ungrouped-empty'])
  await withMountedPanel({ record: records, workspaces, sessionId: SESSION, workspaceRoot: ROOT_A }, async (mounted) => {
    await pickRow(mounted, zh['workspace.ungrouped'])
    assert.equal(mounted.container.textContent.includes(sentence), true,
      'the ungrouped pick says why nothing is drawn')
    assert.equal(mounted.container.textContent.includes('甲线'), false, 'the previous workspace\u2019s record is not drawn either')
  })
})
