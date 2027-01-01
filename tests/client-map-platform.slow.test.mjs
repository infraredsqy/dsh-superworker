/* The platform mark and the multi-line legend, on the built panel: a planned cell names its
 * dispatch destination, a cell that has run names the platform its latest round actually ran on,
 * the viewer's own platform is never printed, and only external work that is planned or running
 * takes the external accent. Node-layer host overrides are read through the real host door; a
 * cell with no judgeable platform draws no mark at all.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-platform.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { across, press } from './helpers/client-interact.mjs'
import { project as throwawayProject } from './helpers/superworker-project.mjs'
import { zh } from '../src/client/locales/zh.ts'

/**
 * Two open lines. `c1` plans Codex, `c2` plans Antigravity. The viewer is DSH (the panel's own
 * host in this harness), so a plan stating DSH on `planDsh` must hide its mark. `planOverride`
 * states its own node-layer override (Antigravity) which wins over the line's plan. `runExt` runs
 * on Antigravity while its line plans Codex: the actual run host is the fact. `doneExt` was
 * delivered from Antigravity and keeps the quiet ink. `noPlan` belongs to no line and has no
 * judgeable destination.
 */
const platforms = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      planExt: { title: 'planned on codex', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] },
      planOverride: { title: 'planned by its own node', mode: 'auto', status: 'todo', created_at: '2026-01-02T00:00:00.000Z', dependencies: [] },
      runExt: { title: 'running elsewhere', mode: 'auto', status: 'todo', created_at: '2026-01-03T00:00:00.000Z', dependencies: [] },
      doneExt: { title: 'delivered elsewhere', mode: 'auto', status: 'completed', created_at: '2026-01-04T00:00:00.000Z', completed_at: '2026-01-08T00:00:00.000Z', dependencies: [] },
      planDsh: { title: 'planned on this machine', mode: 'auto', status: 'todo', created_at: '2026-01-05T00:00:00.000Z', dependencies: [] },
      planOther: { title: 'planned on antigravity', mode: 'auto', status: 'todo', created_at: '2026-01-06T00:00:00.000Z', dependencies: [] },
      noPlan: { title: 'owned by no line', mode: 'auto', status: 'todo', created_at: '2026-01-07T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c1', title: 'line one', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-09T00:00:00.000Z',
        policies: { host: 'codex' }, nodes: ['planExt', 'planOverride', 'runExt', 'doneExt'],
        holding: [{ id: 'runExt', since: '2026-01-09T00:00:00.000Z' }], path: [],
      },
      {
        id: 'c2', title: 'line two', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-09T00:00:00.000Z',
        policies: { host: 'antigravity' }, nodes: ['planDsh', 'planOther'], holding: [], path: [],
      },
    ],
  }),
  '.superworker/meta/sessions/runExt.json': json({ run: [{ session: 's-run', at: '2026-01-09T00:00:00.000Z', host: 'antigravity' }] }),
  '.superworker/meta/sessions/doneExt.json': json({ run: [{ session: 's-done', at: '2026-01-08T00:00:00.000Z', host: 'antigravity' }] }),
  /* Node-layer overrides, read through the real host doors. */
  '.superworker/nodes/planOverride/config.json': json({ host: 'antigravity' }),
  '.superworker/nodes/planDsh/config.json': json({ host: 'dsh' }),
  /* A real non-host local policy: the quick entry carries the configured state. */
  '.superworker/nodes/planOther/config.json': json({ test_tier: 'full' }),
})

const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
const quickOf = (container, id) => {
  const beside = cardOf(container, id)?.nextElementSibling ?? null
  return beside !== null && beside.classList.contains('superworker-mquick') ? beside : null
}
const platformOfCard = (container, id) => cardOf(container, id)?.querySelector('.superworker-mplatform')
const nameOf = (container, id) => platformOfCard(container, id)?.querySelector('.superworker-mplatform-name')?.textContent ?? null

test('cards name their platform from the right reading, hide the viewer\'s own, and accent only external planned or running work', { skip: bundleSkip }, async () => {
  /* The node-layer override is read through the real host door, which resolves a real project
   * root on disk; the record above is the workspace-files stand-in the same host reads. */
  const workspace = await throwawayProject()
  /* The engine's node read resolves the node against the real project graph, so the same graph
   * the record states is laid on disk beside the node overrides. */
  writeFileSync(join(workspace.root, '.superworker', 'ideas.json'), platforms()['.superworker/ideas.json'], 'utf8')
  writeFileSync(join(workspace.root, '.superworker', 'state.json'), platforms()['.superworker/state.json'], 'utf8')
  const writeNodeConfig = (id, config) => {
    mkdirSync(join(workspace.root, '.superworker', 'nodes', id), { recursive: true })
    writeFileSync(join(workspace.root, '.superworker', 'nodes', id, 'config.json'), JSON.stringify(config), 'utf8')
  }
  writeNodeConfig('planOverride', { host: 'antigravity' })
  writeNodeConfig('planDsh', { host: 'dsh' })
  writeNodeConfig('planOther', { test_tier: 'full' })
  try {
    await openBoardPane({ record: platforms(), mode: 'map', workspaceRoot: workspace.root }, async (mounted) => {
    const { container } = mounted
    /* The node-layer overrides are read after the first frame; wait until both have landed. */
    await across(
      () => nameOf(container, 'planOverride') === 'Antigravity'
        && platformOfCard(container, 'planDsh') === null
        && quickOf(container, 'planOther')?.classList.contains('is-configured') === true,
      'the node-layer host overrides reached the map cards',
    )

    for (const [id, expected] of [
      ['planExt', 'Codex'], ['planOverride', 'Antigravity'], ['runExt', 'Antigravity'],
      ['doneExt', 'Antigravity'], ['planOther', 'Antigravity'],
    ]) {
      assert.equal(nameOf(container, id), expected, `${id} prints the platform its own reading names`)
      assert.notEqual(cardOf(container, id)?.querySelector('.superworker-mplatform .superworker-mglyph svg'), null,
        `${id} draws the platform glyph beside the name`)
    }

    /* Only work about to be dispatched, or running now, on an outside platform takes the accent.
     * Delivered history and the viewer's own platform stay quiet. */
    for (const id of ['planExt', 'planOverride', 'runExt', 'planOther']) {
      assert.equal(cardOf(container, id)?.classList.contains('is-away'), true, `${id} is external planned/running work`)
    }
    assert.equal(cardOf(container, 'doneExt')?.classList.contains('is-away'), false, 'delivered work keeps the quiet ink')
    assert.equal(platformOfCard(container, 'doneExt')?.querySelector('.superworker-mplatform-name')?.textContent, 'Antigravity',
      'history still names where it ran, without the accent')

    /* The viewer is DSH: a plan stating DSH draws no mark at all. */
    assert.equal(platformOfCard(container, 'planDsh'), null, 'the viewer\'s own platform is not printed on a card')
    assert.equal(cardOf(container, 'planDsh')?.querySelectorAll('.superworker-mglyph').length, 0,
      'no glyph or column mark survives for the viewer\'s own platform')
    assert.equal(cardOf(container, 'planDsh')?.classList.contains('is-away'), false, 'own-platform planned work takes no accent')

    /* No judgeable platform: no mark, no name, no away accent. */
    assert.equal(platformOfCard(container, 'noPlan'), null, 'a cell with no planned target draws no platform')
    assert.equal(cardOf(container, 'noPlan')?.querySelectorAll('.superworker-mglyph').length, 0, 'and no glyph in any column')
    assert.equal(cardOf(container, 'noPlan')?.classList.contains('is-away'), false)
    assert.equal(cardOf(container, 'noPlan')?.querySelector('.superworker-munowned')?.textContent, zh['map.cycle.unassigned'],
      'the line-less cell says unassigned')

    /* The multi-line legend and the numbers each card prints. */
    const legend = [...container.querySelectorAll('#pane-nodes .superworker-mcycles .superworker-mcycle')]
    assert.deepEqual(legend.map((row) => row.querySelector('.superworker-mcyc b')?.textContent), ['1', '2'])
    assert.deepEqual(legend.map((row) => row.querySelector('.superworker-mcycle-name')?.textContent), ['line one', 'line two'])
    assert.deepEqual(legend.map((row) => row.getAttribute('aria-pressed')), ['false', 'false'])
    for (const id of ['planExt', 'planOverride', 'runExt', 'doneExt']) {
      assert.deepEqual([...cardOf(container, id).querySelectorAll('.superworker-mcyc b')].map((one) => one.textContent), ['1'])
    }
    for (const id of ['planDsh', 'planOther']) {
      assert.deepEqual([...cardOf(container, id).querySelectorAll('.superworker-mcyc b')].map((one) => one.textContent), ['2'])
    }
    assert.equal(cardOf(container, 'noPlan').querySelector('.superworker-mcyc'), null, 'the line-less card prints no line number')

    /* V15's configured state is a non-host local policy merged into the quick entry; a host-only
     * override is already shown by the platform mark and never marks the entry configured. */
    assert.equal(quickOf(container, 'planOther')?.classList.contains('is-configured'), true,
      'a non-host local policy marks the quick entry configured')
    assert.equal(quickOf(container, 'planOverride')?.classList.contains('is-configured'), false,
      'a host-only override does not mark the quick entry configured')
    assert.equal(quickOf(container, 'planDsh')?.classList.contains('is-configured'), false,
      'and another host-only override stays unconfigured too')
    })
  } finally {
    workspace.done()
  }
})

test('pressing a legend row picks that line, the one-line page draws no legend, and the lens clear lets the whole page back', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: platforms(), mode: 'map' }, async (mounted) => {
    const { container } = mounted
    const legend = () => [...container.querySelectorAll('#pane-nodes .superworker-mcycles .superworker-mcycle')]
    assert.notEqual(cardOf(container, 'planOther'), null, 'the second line is drawn before the pick')

    await press(mounted, legend()[0])
    assert.deepEqual(legend(), [],
      'the picked line is the only line on the page now, so there is nothing left to tell apart')
    assert.notEqual(cardOf(container, 'planExt'), null, 'the picked line stays drawn whole')
    assert.equal(cardOf(container, 'planOther'), null, 'a card outside the picked line leaves the page')
    assert.equal(cardOf(container, 'noPlan'), null, 'and the line-less card leaves with it')

    const clear = container.querySelector('#pane-nodes .superworker-lens-clear')
    assert.notEqual(clear, null, 'the lens pill offers the way back out of the picked line')
    await press(mounted, clear)
    assert.deepEqual(legend().map((row) => row.getAttribute('aria-pressed')), ['false', 'false'],
      'clearing the pick brings the multi-line page back with no line held')
    assert.notEqual(cardOf(container, 'planOther'), null, 'the whole page comes back')
  })
})
