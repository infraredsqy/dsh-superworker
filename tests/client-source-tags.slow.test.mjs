/* The plugin source tag, on the built panel: the invariants a record's `inserted_by` cell is
 * drawn by.
 *
 * What is locked: a cell the record gives a source wears one quiet tag with the locale's word for
 * that source — on the list's row and on the map's card alike — and a cell the plan itself named
 * wears none; and the window nameplate's meta line keeps the running state word in its own slot
 * while the `weight · mode` readings slot says the source word in the mode word's place when the
 * record gives the cell a source. The words are read off the locale table
 * rather than spelled here, so the copy can move without this file moving; the zh table is the
 * environment's own (the boot attaches no locale service, so the bundled fallback speaks).
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-source-tags.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane, withMountedPanel } from './helpers/client-shell.mjs'
import { stageAt } from './helpers/client-interact.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

/** The word the locale table gives a source, so the copy is never pinned twice. */
const word = (key) => zh[key]

/** A record with three not-started cells — two a code line colors in (one plugin-laid, one not)
 * and one the other line colors in — plus the sources the panes read. Every line is still in
 * play, so both drawings and the scope control offer both lines. */
const boardRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      human: { title: 'the planned cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
      plugin: {
        title: 'the laid cell', mode: 'auto', status: 'todo', dependencies: [],
        created_at: '2026-01-02T00:00:00.000Z', inserted_by: 'review',
      },
      artdoc: { title: 'the art cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-03T00:00:00.000Z' },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c-code', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', holding: [], path: [], nodes: ['human', 'plugin'] },
      { id: 'c-art', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', holding: [], path: [], nodes: ['artdoc'] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

test('a plugin-laid cell wears one quiet source tag; the planned cell beside it wears none', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: boardRecord() }, async (mounted) => {
    /* Over the whole workspace a row may also wear the lines it belongs to, so what is judged is
     * the source word: a laid cell wears it once, a cell the plan itself named never does — on the
     * list and on the map's cards alike. */
    const pane = mounted.container.querySelector('#pane-nodes')

    const row = (id) => pane.querySelector(`.superworker-row[data-id="${id}"]`)
    const laidRow = row('plugin')
    const plannedRow = row('human')
    const laidTags = [...laidRow.querySelectorAll('.superworker-mtag')].map((tag) => tag.textContent)
    assert.deepEqual(laidTags.filter((one) => one === word('source.review')), [word('source.review')],
      'the laid row wears the source word exactly once')
    assert.equal(plannedRow.textContent.includes(word('source.review')), false,
      'a cell the plan itself named draws no source tag')

    const card = (id) => pane.querySelector(`.superworker-mnode[data-id="${id}"]`)
    const laidCard = card('plugin')
    const plannedCard = card('human')
    const laidCardTags = [...laidCard.querySelectorAll('.superworker-mtag')].map((tag) => tag.textContent)
    assert.deepEqual(laidCardTags.filter((one) => one === word('source.review')), [word('source.review')],
      'the map\'s card wears the same word the row wears — one reading, two drawings')
    assert.equal(plannedCard.textContent.includes(word('source.review')), false,
      'the planned cell\'s card draws no source tag either')
  })
})

/** The stage record: one cell (with or without a source), the note that names the main session as
 * its conversation, and the list row that keeps the main window on the stage. The line holds its
 * cell, so the windows stage fronts — an idling ready line fronts the cockpit instead. */
const stageRecord = (inserted) => ({
  '.superworker/ideas.json': json({
    nodes: {
      n0: {
        title: 'the driven node', mode: 'auto', status: 'todo',
        created_at: '2026-01-08T00:00:00.000Z', dependencies: [],
        ...(inserted === undefined ? {} : { inserted_by: inserted }),
      },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c0', title: 'a line', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', holding: [{ id: 'n0', since: '2026-01-08T00:00:00.000Z' }], path: [], nodes: ['n0'] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ version: 1, issues: {} }),
  '.superworker/meta/sessions/n0.json': json({ run: [{ session: 'm1', at: '2026-01-08T00:00:00.000Z' }] }),
})

/** The session-list snapshot, the shape the seat's hook hands over: m1 held open in the main view. */
const snapshot = () => ({
  ids: ['m1'],
  byId: { m1: { id: 'm1', running: true, retainedBy: { mainView: 1 }, displayTitle: 'the main conversation' } },
})

/** Boot the stage, pin its box, and read the main window's meta line by slot: each child span's
 * slot (host / state / readings / fault), its words, and whether it carries markup of its own.
 * The line count and any badge inside it are facts too — the tests below judge both. */
async function nameplateMeta(record) {
  let meta = null
  await withMountedPanel({ record, useSessions: (select) => select(snapshot()) }, async (mounted) => {
    await stageAt(mounted, 1024, 720)
    const lines = [...mounted.container.querySelectorAll('.superworker-oplate-m')]
    const line = lines.length === 1 ? lines[0] : null
    meta = {
      lines: lines.length,
      badges: line === null ? 0 : line.querySelectorAll('.superworker-mtag').length,
      slots: line === null ? [] : [...line.children].map((span) => ({
        slot: span.classList.contains('superworker-ostate')
          ? 'state'
          : span.classList.contains('superworker-oplate-host')
            ? 'host'
            : span.classList.contains('superworker-ofault-word')
              ? 'fault'
              : 'readings',
        text: span.textContent,
        elements: span.children.length,
      })),
    }
  })
  return meta
}

test('the nameplate slot: a source word stands in the mode word\'s place when the record gives the cell a source', { skip: bundleSkip }, async () => {
  const meta = await nameplateMeta(stageRecord('review'))
  assert.equal(meta.lines, 1, 'the source word added a second meta line')
  assert.equal(meta.badges, 0, 'the source word was drawn as a badge inside the nameplate')
  assert.deepEqual(meta.slots, [
    { slot: 'state', text: word('state.running'), elements: 0 },
    { slot: 'readings', text: `${word('overview.weight.standard')} · ${word('source.review')}`, elements: 0 },
  ], 'the running word keeps its own state slot and the source replaces the mode word in the same reading slot — no badge in the slot, no second line')
})

test('the nameplate slot: a cell the plan itself named keeps the mode word', { skip: bundleSkip }, async () => {
  const meta = await nameplateMeta(stageRecord(undefined))
  assert.equal(meta.lines, 1, 'the nameplate drew a second meta line')
  assert.equal(meta.badges, 0, 'a source badge appeared for a record that names no source')
  assert.deepEqual(meta.slots, [
    { slot: 'state', text: word('state.running'), elements: 0 },
    { slot: 'readings', text: `${word('overview.weight.standard')} · ${word('overview.mode.auto')}`, elements: 0 },
  ], 'no source in the record means the mode word stays in the reading slot, beside the running word and nothing else')
})
