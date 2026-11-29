/* The plugin source tag and the line-kind suffix, on the built panel: the invariants a record's
 * `inserted_by` cell and a line's `kind` word are drawn by.
 *
 * What is locked: a cell the record gives a source wears one quiet tag with the locale's word for
 * that source — on the list's row and on the map's card alike — and a cell the plan itself named
 * wears none; a line that declared a non-default work kind carries the kind word as one suffix in
 * the board's scope control, and a default `code` line draws its bare id with no suffix; and the
 * window nameplate's `weight · mode` slot says the source word in the mode word's place when the
 * record gives the cell a source. The words are read off the locale table rather than spelled here,
 * so the copy can move without this file moving; the zh table is the environment's own (the boot
 * attaches no locale service, so the bundled fallback speaks).
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/client-source-tags.test.mjs`.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { zh } from '../src/client/locales/zh.ts'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/** The word the locale table gives a source or a line kind, so the copy is never pinned twice. */
const word = (key) => zh[key]

/** A record with three not-started cells — two a code line colors in (one plugin-laid, one not)
 * and one an art line colors in — plus the sources the panes read. Every line is still in play,
 * so both drawings and the scope control offer both lines. */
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
      { id: 'c-art', kind: 'art', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', holding: [], path: [], nodes: ['artdoc'] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** Open the board pane and return the mounted panel with the drawing's container. */
async function boardPane(record) {
  const mounted = await mountBuiltPanel({ record })
  const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
  assert.notEqual(tab, undefined, 'the board tab is not in the tab strip')
  await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  return mounted
}

/** Pick a scope row the way a reader does: the control's own change. */
const pickScope = async (mounted, value) => {
  const scope = mounted.container.querySelector('#node-scope')
  await mounted.act(async () => {
    scope.value = value
    scope.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
  })
  await mounted.settle()
}

test('a plugin-laid cell wears one quiet source tag; the planned cell beside it wears none', { skip: bundleSkip }, async () => {
  const mounted = await boardPane(boardRecord())
  try {
    /* Under one scope the ownership tag is left off every row and card, so a tag that stands is
     * the source tag and nothing else. */
    await pickScope(mounted, 'c-code')
    const pane = mounted.container.querySelector('#pane-nodes')

    const row = (id) => pane.querySelector(`.superworker-row[data-id="${id}"]`)
    const laidRow = row('plugin')
    const plannedRow = row('human')
    const laidTags = laidRow.querySelectorAll('.superworker-mtag')
    assert.equal(laidTags.length, 1, 'the laid row wears exactly one tag')
    assert.equal(laidTags[0].textContent, word('source.review'), 'the tag says the locale\'s word for the source, not the record\'s identity word')
    assert.equal(plannedRow.querySelectorAll('.superworker-mtag').length, 0, 'a cell the plan itself named draws no source tag')

    const card = (id) => pane.querySelector(`.superworker-mnode[data-id="${id}"]`)
    const laidCard = card('plugin')
    const plannedCard = card('human')
    const laidCardTags = laidCard.querySelectorAll('.superworker-mtag')
    assert.equal(laidCardTags.length, 1, 'the map\'s card wears exactly one tag')
    assert.equal(laidCardTags[0].textContent, word('source.review'), 'the card\'s tag is the same word the row wears — one reading, two drawings')
    assert.equal(plannedCard.querySelectorAll('.superworker-mtag').length, 0, 'the planned cell\'s card draws no source tag either')
  } finally {
    await mounted.unmount()
  }
})

test('the scope control: a non-default line carries the kind word as a suffix, a code line its bare id', { skip: bundleSkip }, async () => {
  const mounted = await boardPane(boardRecord())
  try {
    const scope = mounted.container.querySelector('#node-scope')
    const rows = Object.fromEntries([...scope.options].map((option) => [option.value, option.textContent]))

    assert.equal(rows['c-code'], 'c-code', 'a default code line draws its bare id — the absence of the suffix is the reading')
    assert.ok(rows['c-art'].startsWith('c-art'), 'a non-default line keeps its own name')
    assert.ok(rows['c-art'].includes(word('line.kind.art')), 'and the kind word rides as the suffix')
  } finally {
    await mounted.unmount()
  }
})

/** The stage record: one cell (with or without a source), the note that names the main session as
 * its conversation, and the list row that keeps the main window on the stage. */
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
      { id: 'c0', title: 'a line', created_at: '2026-01-08T00:00:00.000Z', updated_at: '2026-01-08T00:00:00.000Z', holding: [], path: [], nodes: ['n0'] },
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

/** The stage the pane measures: jsdom has no layout engine, so the box is pinned per case. */
const stageAt = async (mounted, width, height) => {
  const body = mounted.container.querySelector('.superworker-overview')
  Object.defineProperty(body, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(body, 'clientHeight', { value: height, configurable: true })
  await mounted.rerender()
}

/** Boot the stage, pin its box, and return the main window's readings line, or null when none is drawn. */
async function nameplateReadings(record) {
  const mounted = await mountBuiltPanel({ record, useSessions: (select) => select(snapshot()) })
  try {
    await stageAt(mounted, 1024, 720)
    const line = mounted.container.querySelector('.superworker-oplate-m')
    return line === null ? null : line.textContent
  } finally {
    await mounted.unmount()
  }
}

test('the nameplate slot: a source word stands in the mode word\'s place when the record gives the cell a source', { skip: bundleSkip }, async () => {
  const readings = await nameplateReadings(stageRecord('review'))
  assert.equal(readings, `${word('overview.weight.standard')} · ${word('source.review')}`,
    'the source replaces the mode word in the same slot — no second line, no badge')
})

test('the nameplate slot: a cell the plan itself named keeps the mode word', { skip: bundleSkip }, async () => {
  const readings = await nameplateReadings(stageRecord(undefined))
  assert.equal(readings, `${word('overview.weight.standard')} · ${word('overview.mode.auto')}`,
    'no source in the record means the mode word stays — nothing is drawn for what the record does not have')
})
