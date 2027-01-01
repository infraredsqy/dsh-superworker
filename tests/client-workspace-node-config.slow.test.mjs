/* The workspace selector and the node inspector over one real engine: each workspace is a real
 * throwaway project on disk with its own node-layer override, the picked workspace's chain is the
 * one the panel draws, and a write lands in the node file of the workspace the panel reads — never
 * in the one it came from. Words typed but not committed do not cross with the switch either: the
 * box shows the new workspace's own reading, and the blur behind the switch commits nothing.
 *
 * The two roots are laid down by the engine itself (`helpers/superworker-project.mjs`), each seeded
 * with the node the record names; the node overrides are written straight onto each root's
 * `.superworker/nodes/n1/config.json`, which is the file the engine reads the node layer from. The
 * mounted panel's node doors answer through the real gateway (see `helpers/client-shell.mjs`), so
 * every read and write here is the engine's own work at the root in play.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: the mounted panel plus real engine runs on real disk, so `npm test` holds this
 * file out of the fast lane and `SW_SLOW=1 npm test` is the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-workspace-node-config.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { across, press, type } from './helpers/client-interact.mjs'
import { project as throwawayProject } from './helpers/superworker-project.mjs'
import { until } from './helpers/wait.mjs'

const SESSION = 'render-check-session'

/** One engine-laid project with the node the panel reads, and that node's own override file —
 * `host`, one of the keys the engine's declaration lets a node carry. */
async function seededProject(host) {
  const { root, done } = await throwawayProject()
  const ideas = join(root, '.superworker', 'ideas.json')
  const held = existsSync(ideas) ? JSON.parse(readFileSync(ideas, 'utf8')) : {}
  held.nodes = { ...(held.nodes ?? {}), n1: { status: 'todo', title: 'the only cell', mode: 'auto', dependencies: [] } }
  writeFileSync(ideas, JSON.stringify(held), 'utf8')
  mkdirSync(join(root, '.superworker', 'nodes', 'n1'), { recursive: true })
  writeFileSync(join(root, '.superworker', 'nodes', 'n1', 'config.json'), JSON.stringify({ host }), 'utf8')
  return { root, done }
}

const record = () => ({
  '.superworker/ideas.json': json({
    nodes: { n1: { title: 'the only cell', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] } },
  }),
  '.superworker/state.json': json({
    cycles: [{ id: 'c1', title: 'the line', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-02T00:00:00.000Z', policies: {}, holding: [], path: [], nodes: ['n1'] }],
  }),
})

test('a workspace switch re-reads the picked chain, and the panel writes only into the workspace it reads', { skip: bundleSkip }, async () => {
  const a = await seededProject('alpha-host')
  const b = await seededProject('beta-host')
  const hostOnDisk = (root) => JSON.parse(readFileSync(join(root, '.superworker', 'nodes', 'n1', 'config.json'), 'utf8')).host
  /* One snapshot object, held for the mount: an unchanged list must hand React the same reference
   * every read — a fresh object per read would make the panel think the list keeps changing. */
  const snapshot = {
    items: [
      { workspaceId: 'w-a', path: a.root, title: 'proj-a', sessionIds: [SESSION] },
      { workspaceId: 'w-b', path: b.root, title: 'proj-b', sessionIds: [] },
    ],
  }
  const workspaces = { getSnapshot: () => snapshot, subscribe: () => () => undefined }
  try {
    await openBoardPane({
      record,
      workspaces,
      workspaceRoot: a.root,
      sessionId: SESSION,
      mode: 'map',
    }, async (mounted) => {
      const panel = () => mounted.container.querySelector('#pane-nodes aside.superworker-inspector')
      const row = () => panel()?.querySelector('.superworker-cfgrow[data-key="host"]')
      const box = () => row()?.querySelector('input')
      const pickSpace = async (wanted) => {
        await press(mounted, mounted.container.querySelector('.superworker-space-trigger'))
        const rowB = [...mounted.container.querySelectorAll('.superworker-space-row')]
          .find((one) => one.textContent.includes(wanted))
        assert.notEqual(rowB, undefined, `the row for ${wanted} is on the list`)
        await press(mounted, rowB)
      }

      /* The panel opens on the record's head and draws the first workspace's own node layer. */
      const focused = mounted.container.querySelector('#pane-nodes .superworker-mnode.is-focused')
      assert.notEqual(focused, null, 'the pane opens on a selected card')
      const quick = focused.nextElementSibling
      assert.equal(quick?.classList.contains('superworker-mquick'), true, 'the selected card carries its quick config entry')
      await press(mounted, quick)
      assert.notEqual(panel(), null, 'the panel is open')
      /* The node read runs the real engine and lands untracked, so the wait is on the drawing itself. */
      await across(() => box()?.value === 'alpha-host', 'the first workspace\u2019s override is drawn')
      assert.equal(row().getAttribute('data-override'), '', 'the row wears its node-layer ink on the first workspace')

      /* A draft left in the box, then the switch: the draft does not follow. */
      await type(mounted, box(), '7')
      await pickSpace('proj-b')
      await across(() => box()?.value === 'beta-host', 'the picked workspace\u2019s own reading is drawn')
      assert.notEqual(box().value, '7', 'the draft typed on the first workspace did not cross over')

      /* A real edit on the picked workspace lands in that workspace's node file alone. */
      await type(mounted, box(), 'gamma-host')
      await mounted.act(async () => {
        box().dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      await across(() => { try { return hostOnDisk(b.root) === 'gamma-host' } catch { return false } }, 'the write landed in the picked workspace\u2019s node file')
      assert.equal(hostOnDisk(a.root), 'alpha-host', 'the first workspace\u2019s file still holds its own override')

      /* The way back reads the first workspace again, untouched by the edit on the second. */
      await pickSpace('proj-a')
      await across(() => box()?.value === 'alpha-host', 'the way back draws the first workspace\u2019s own reading again')
      assert.equal(hostOnDisk(a.root), 'alpha-host', 'and its file is exactly as it started')
    })
  } finally {
    a.done()
    b.done()
  }
})
