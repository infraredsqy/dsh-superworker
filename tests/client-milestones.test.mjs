/* The achievements pane and the map's opened milestone history: the delivered past, and the one
 * press its rows answer.
 *
 * What is locked (behaviour, never copy): the page's entries stand in delivery order — latest
 * delivery first — a record with no delivered line draws the one empty sentence and no furniture, an
 * entry opens and folds on its own head while the cells under it stay the entry's own, a row whose
 * cell has a conversation this machine holds presses through to that conversation while a row whose
 * cell has none takes no role at all, and the map's opened history answers the same press with the
 * same session through the same hand. The words are read off the locale table rather than spelled
 * here, so the copy can move without this file moving.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/client-milestones.test.mjs`.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { byDelivery } from '../src/model/index.ts'
import { zh } from '../src/client/locales/zh.ts'
import { palettesOf, inkOnGround, parseRules, winningDeclaration } from '../tools/lib/palette.mjs'
import { SHEETS } from '../tools/lib/sheets.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/** The word the locale table gives a key, so the copy is never pinned twice. */
const word = (key) => zh[key]

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const sheetText = (name) => readFileSync(join(repoRoot, 'src', 'client', 'styles', name), 'utf8')

/**
 * The ink a sheet spends on one element's property, resolved in both palettes and measured against
 * the ground it is drawn on.
 *
 * The question here is a relation — which of two marks stands heavier — and it is answered by the
 * same library `tools/css-check.mjs` runs its whole mark table through, so the suite and the check
 * cannot disagree about which ink is the heavier one. "Which declaration is in force" is part of that
 * same library: the winner is the one the browser would paint (a shout beats specificity, specificity
 * beats sheet order), not the last line that happens to match — a later restatement or a more
 * specific rule above it is exactly how an ink moves while the rule's own text stays put. What is
 * locked is the ordering, never a ratio or a token: the palette may move, and moving it must not move
 * this test.
 * @param selector - The element as the page draws it, layer class already off.
 * @param property - Which declaration carries the ink.
 * @param ground - The theme alias the element is drawn on.
 */
function inkOf(selector, property, ground) {
  const themeRules = parseRules(readFileSync(join(repoRoot, 'tools', 'theme.css'), 'utf8'))
  const panelFiles = SHEETS.map(({ sheet }) => ({ path: sheet, rules: parseRules(sheetText(sheet)) }))
  const palettes = palettesOf(themeRules, panelFiles)
  const won = winningDeclaration(selector, property, panelFiles)
  assert.notEqual(won, undefined, `${selector} states its own ${property} in the sheets`)
  const value = won.value
  const measured = Object.fromEntries(['light', 'dark'].map((palette) => [
    palette,
    inkOnGround(value, `var(${ground})`, palettes[palette]),
  ]))
  return { value, measured, from: won.file }
}

/* ---- the delivery order, at the model layer --------------------------------
 * The page never sorts on its own: what it draws is the model's reading, so the invariant is locked
 * once here. */
test('byDelivery: the past reads latest first, equals keep record order, and a line with no delivery moment stands last', () => {
  const milestones = [
    { cycleId: 'a', completedAt: new Date('2026-03-01T10:00:00.000Z') },
    { cycleId: 'b', completedAt: null },
    { cycleId: 'c', completedAt: new Date('2026-03-03T10:00:00.000Z') },
    { cycleId: 'd', completedAt: new Date('2026-03-01T10:00:00.000Z') },
    { cycleId: 'e', completedAt: null },
  ]
  assert.deepEqual(byDelivery(milestones).map((one) => one.cycleId), ['c', 'a', 'd', 'b', 'e'],
    'latest delivery first; ties and the moment-less keep the record order among themselves')
  /* The reading is not reordered in place: the caller's list is the caller's. */
  assert.deepEqual(milestones.map((one) => one.cycleId), ['a', 'b', 'c', 'd', 'e'], 'the input list is not reordered in place')
})

/* ---- the record the pane reads ---------------------------------------------
 * Two delivered lines — the later one delivered last, the earlier one an `art` line whose laid cell
 * carries a session this machine holds — and one line still in play. The planned cell of the earlier
 * phase has no session anywhere, so its row has nowhere to go. */
const pastRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the planned cell', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
      n2: { title: 'the laid cell', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-02T09:00:00.000Z', dependencies: ['n1'], inserted_by: 'review' },
      n3: { title: 'the later cell', mode: 'auto', status: 'completed', created_at: '2026-03-03T00:00:00.000Z', completed_at: '2026-03-04T09:00:00.000Z', dependencies: [] },
      r1: { title: 'still in play', mode: 'auto', status: 'todo', created_at: '2026-03-04T00:00:00.000Z', dependencies: ['n3'] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'late', title: 'the later phase',
        created_at: '2026-03-03T00:00:00.000Z', updated_at: '2026-03-04T00:00:00.000Z',
        holding: [], nodes: ['n3'],
        path: [{ node: 'n3', started_at: '2026-03-03T08:00:00.000Z', ended_at: '2026-03-04T09:00:00.000Z', result: 'completed' }],
      },
      {
        id: 'early', title: 'the earlier phase', kind: 'art',
        created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-02T00:00:00.000Z',
        holding: [], nodes: ['n1', 'n2'],
        path: [
          { node: 'n1', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T09:00:00.000Z', result: 'completed' },
          { node: 'n2', started_at: '2026-03-02T08:00:00.000Z', ended_at: '2026-03-02T09:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/meta/sessions/n2.json': json({ run: [{ session: 'm1', at: '2026-03-02T09:00:00.000Z' }] }),
})

/** A record the reading can open and draw, but with nothing archived in it: work in play only. */
const runningRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      w1: { title: 'a cell on the way', mode: 'auto', status: 'todo', created_at: '2026-03-05T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'now', title: 'the open line', created_at: '2026-03-05T00:00:00.000Z', updated_at: '2026-03-05T00:00:00.000Z', holding: [], path: [], nodes: ['w1'] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** The session-list snapshot, the shape the seat's hook hands over: m1 held in the machine's list. */
const snapshot = () => ({
  ids: ['m1'],
  byId: { m1: { id: 'm1', running: false, displayTitle: "the laid cell's conversation" } },
})

/** A record with one delivered line whose steps recorded no duration at all. */
const unmeasuredRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      q1: { title: 'a cell delivered unmeasured', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'quiet', title: 'a line that measured nothing', created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-01T09:00:00.000Z', holding: [], nodes: ['q1'], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** A record with a batch big enough to stand apart and a routine closing beside it, both delivered. */
const majorBatchRecord = () => {
  const cells = (prefix, n, day) => Object.fromEntries(Array.from({ length: n }, (_, i) => [
    `${prefix}${i + 1}`,
    {
      title: `${prefix} cell ${i + 1}`, mode: 'auto', status: 'completed',
      created_at: `2026-03-0${day}T00:00:00.000Z`, completed_at: `2026-03-0${day}T09:00:00.000Z`, dependencies: [],
    },
  ]))
  const path = (prefix, n, day) => Array.from({ length: n }, (_, i) => ({
    node: `${prefix}${i + 1}`,
    started_at: `2026-03-0${day}T08:00:00.000Z`,
    ended_at: `2026-03-0${day}T08:00:10.000Z`,
    result: 'completed',
  }))
  return {
    '.superworker/ideas.json': json({ nodes: { ...cells('big', 10, 3), ...cells('small', 3, 5) } }),
    '.superworker/state.json': json({
      cycles: [
        { id: 'big', title: 'a phase-long rewrite', kind: 'code', created_at: '2026-03-03T00:00:00.000Z', updated_at: '2026-03-03T09:00:00.000Z', holding: [], nodes: Array.from({ length: 10 }, (_, i) => `big${i + 1}`), path: path('big', 10, 3) },
        { id: 'small', title: 'a day-to-day closing', kind: 'code', created_at: '2026-03-05T00:00:00.000Z', updated_at: '2026-03-05T09:00:00.000Z', holding: [], nodes: Array.from({ length: 3 }, (_, i) => `small${i + 1}`), path: path('small', 3, 5) },
      ],
    }),
    '.superworker/instructions.json': json({ instructions: [] }),
    '.superworker/issues/issues.json': json({ issues: {} }),
  }
}

/**
 * A record delivered the older way: the line states its cells by the `path` it walked and writes no
 * `nodes` set at all. This is the shape a record had before the coloring existed, and the page has to
 * fold it into the past like any other — a delivered line is delivered whatever key said so.
 */
const legacyPathOnlyRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      old1: { title: 'the first cell of it', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
      old2: { title: 'the second cell of it', mode: 'auto', status: 'completed', created_at: '2026-03-02T00:00:00.000Z', completed_at: '2026-03-02T09:00:00.000Z', dependencies: ['old1'] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'before-the-coloring', title: 'a phase from before the coloring', kind: 'doc',
        created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-02T09:00:00.000Z',
        holding: [],
        /* No `nodes` key at all: the walked path is the whole statement of what this line stood for. */
        path: [
          { node: 'old1', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T08:10:00.000Z', result: 'completed' },
          { node: 'old2', started_at: '2026-03-02T08:00:00.000Z', ended_at: '2026-03-02T08:30:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/**
 * A record whose delivered lines were only partly measured: one walked a duration, one did not. The
 * plate's time is a subset's total, and a plate that prints it in the whole record's voice misleads.
 */
const partMeasuredRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      timed: { title: 'a timed cell', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
      untimed: { title: 'an untimed cell', mode: 'auto', status: 'completed', created_at: '2026-03-02T00:00:00.000Z', completed_at: '2026-03-02T09:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'timed-line', title: 'a line that measured', created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-01T09:00:00.000Z',
        holding: [], nodes: ['timed'],
        path: [{ node: 'timed', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T09:00:00.000Z', result: 'completed' }],
      },
      /* Delivered, and the record wrote no step at all: it has no duration to state. */
      { id: 'silent-line', title: 'a line that measured nothing', created_at: '2026-03-02T00:00:00.000Z', updated_at: '2026-03-02T09:00:00.000Z', holding: [], nodes: ['untimed'], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/**
 * A record whose one delivered line is measured over half of its own cells: two cells walked, only one
 * of them with an `ended_at`. Every delivered LINE is measured here, so a plate that reads its scope
 * off the lines would print the full-record voice over a total that covers one cell of two.
 */
const halfCellMeasuredRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      walked: { title: 'a cell with a duration', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
      silent: { title: 'a cell the record timed not at all', mode: 'auto', status: 'completed', created_at: '2026-03-02T00:00:00.000Z', completed_at: '2026-03-02T09:00:00.000Z', dependencies: ['walked'] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'half', title: 'a line measured over half its cells', created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-02T09:00:00.000Z',
        holding: [], nodes: ['walked', 'silent'],
        path: [
          { node: 'walked', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T08:10:00.000Z', result: 'completed' },
          /* No `ended_at`: the record measured nothing for this cell, so it contributes nothing. */
          { node: 'silent', started_at: '2026-03-02T08:00:00.000Z', result: 'completed' },
        ],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** A record holding only lines that never measured anything — the plate must state no time at all. */const noneMeasuredRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      a: { title: 'a cell', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
      b: { title: 'another cell', mode: 'auto', status: 'completed', created_at: '2026-03-02T00:00:00.000Z', completed_at: '2026-03-02T09:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'one', title: 'one unmeasured line', created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-01T09:00:00.000Z', holding: [], nodes: ['a'], path: [] },
      { id: 'two', title: 'another unmeasured line', created_at: '2026-03-02T00:00:00.000Z', updated_at: '2026-03-02T09:00:00.000Z', holding: [], nodes: ['b'], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** A record whose one delivered line has a title long enough that the reading column must deal with it. */
const longTitleRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      t1: { title: 'a cell', mode: 'auto', status: 'completed', created_at: '2026-03-01T00:00:00.000Z', completed_at: '2026-03-01T09:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'wide', title: 'Panel UI v2: Milestones, Origin Tags, Map Cycle Focus, Spark Actions',
        created_at: '2026-03-01T00:00:00.000Z', updated_at: '2026-03-01T09:00:00.000Z',
        holding: [], nodes: ['t1'],
        path: [{ node: 't1', started_at: '2026-03-01T08:00:00.000Z', ended_at: '2026-03-01T09:00:00.000Z', result: 'completed' }],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** Open the milestones pane and return the mounted panel with the pane's own container. */
async function milestonesPane(record, extra = {}) {
  const mounted = await mountBuiltPanel({ record, ...extra })
  const opened = await mounted.openView('pane-milestones')
  assert.notEqual(opened, undefined, 'the milestones view is reachable from the row or its menu')
  return mounted
}

test('no delivered line: the achievements pane is the one empty sentence, and no furniture stands with it', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(runningRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    assert.ok((pane.textContent ?? '').includes(word('milestones.empty')), 'the pane says its one sentence')
    assert.equal(pane.querySelectorAll('.superworker-chron-entry').length, 0, 'no entry is drawn')
    assert.equal(pane.querySelectorAll('.superworker-plate').length, 0, 'and the nameplate does not stand with nothing to total')
  } finally {
    await mounted.unmount()
  }
})

test('the delivered past: latest delivery first, the head carries its figures, and a code line draws no kind word', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(pastRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const entries = [...pane.querySelectorAll('.superworker-chron-entry')]
    assert.equal(entries.length, 2, 'one entry per delivered line, and nothing for the line still in play')
    assert.deepEqual(entries.map((one) => one.querySelector('.superworker-chron-title')?.textContent),
      ['the later phase', 'the earlier phase'], 'the later delivery stands first, the record order stands between equals')

    /* A record with no title would head the entry with the line's own id — the record's own word. */
    const dates = entries.map((one) => one.querySelector('.superworker-chron-date'))
    assert.equal(dates[0].querySelectorAll('.superworker-mtag').length, 0, 'a code line — the default — draws no kind tag')
    assert.ok((dates[1].textContent ?? '').includes(word('line.kind.art')), 'a non-default line wears the kind word once')

    const [laterFigs, earlierFigs] = entries.map((one) => one.querySelector('.superworker-chron-right'))
    assert.ok((laterFigs.textContent ?? '').includes(`1${word('milestones.nodes.one')}`), 'the count carries its unit, in the same span')
    assert.ok((earlierFigs.textContent ?? '').includes(`2${word('milestones.nodes.other')}`), 'and the other line counts its own two cells')
    for (const figs of [laterFigs, earlierFigs]) {
      assert.ok((figs.textContent ?? '').includes(word('state.done')) === false, 'the figures say the count and the duration, not a second state word')
      assert.ok((figs.querySelector('.superworker-chron-dur')?.textContent ?? '').length > 0, 'a line whose steps carry a duration wears it')
    }

    /* The head's two ends are separate readings, not one glued run: the moment and the kind above
     * the title at the left, the count and the duration at the right. */
    for (const entry of entries) {
      assert.notEqual(entry.querySelector(':scope > .superworker-chron-head > .superworker-chron-left > .superworker-chron-title'), null,
        'the title is the head\'s left end, under its moment')
      assert.notEqual(entry.querySelector(':scope > .superworker-chron-head > .superworker-chron-right > .superworker-chron-nodes'), null,
        'the count is the head\'s right end')
    }
  } finally {
    await mounted.unmount()
  }
})

test('the nameplate: the project\'s own totals stand over the chronicle, and no reading the record cannot measure is drawn', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(pastRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const plate = pane.querySelector('.superworker-plate')
    assert.notEqual(plate, null, 'a record with something delivered carries the plate')
    const cells = [...plate.querySelectorAll('.superworker-plate-cell')]
    assert.equal(cells.length, 3, 'three totals: the delivered lines, the cells they stand for, and the time they measured')
    assert.deepEqual(cells.slice(0, 2).map((one) => one.querySelector('b')?.textContent), ['2', '3'],
      'two delivered lines over the three cells the model folds into them')
    assert.ok((cells[2].querySelector('b')?.textContent ?? '').length > 0, 'a record whose steps carry durations says how much time they took')

    /* Every total on the plate and every figure on an entry wears the panel's one numeric face: a
     * second face for the same reading is exactly what the design forbids. */
    for (const one of plate.querySelectorAll('.superworker-plate-cell b')) {
      assert.ok(one.classList.contains('superworker-num'), 'the plate\'s totals are numeric readings')
    }
    for (const one of pane.querySelectorAll('.superworker-chron-nodes b, .superworker-chron-dur')) {
      assert.ok(one.classList.contains('superworker-num'), 'an entry\'s count and duration are numeric readings too')
    }
  } finally {
    await mounted.unmount()
  }
})

test('the nameplate: a record that measured nothing states no time at all, rather than a zero', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(unmeasuredRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const cells = [...pane.querySelectorAll('.superworker-plate-cell')]
    assert.equal(cells.length, 2, 'the time total leaves with the separator before it: no 0 is printed as a measurement')
    assert.equal(pane.querySelectorAll('.superworker-plate-sep').length, 1, 'and its separator leaves with it')
    assert.equal(pane.querySelector('.superworker-chron-entry')?.querySelector('.superworker-chron-dur'), null,
      'an entry whose steps carry no duration wears no duration either')
  } finally {
    await mounted.unmount()
  }
})

test('an entry opens and folds on its own head; the rows under it are the cells it stands for', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(pastRecord())
  try {
    const { act, container, window } = mounted
    const pane = container.querySelector('#pane-milestones')
    const entry = [...pane.querySelectorAll('.superworker-chron-entry')]
      .find((one) => one.querySelector('.superworker-chron-title')?.textContent === 'the earlier phase')
    assert.notEqual(entry, undefined, 'the earlier phase\'s entry is on the page')
    const head = entry.querySelector('.superworker-chron-head')
    const rows = [...entry.querySelectorAll('.superworker-row')].map((one) => one.getAttribute('data-id'))
    assert.deepEqual(rows, ['n1', 'n2'], 'the entry holds the cells the model folds into it')

    /* Folded is one state on the entry, and the rows stay mounted inside it: the fold hides the
     * cells, it does not load them, so opening one costs no read and no layout jump around the page. */
    assert.equal(entry.classList.contains('is-folded'), true, 'the page opens the entries folded')
    assert.equal(head.getAttribute('aria-expanded'), 'false', 'and the head says so')
    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(head.getAttribute('aria-expanded'), 'true', 'the head says it opened')
    assert.equal(entry.classList.contains('is-folded'), false, 'the fold came off the entry')

    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(head.getAttribute('aria-expanded'), 'false', 'the head says it folded again')
    assert.equal(entry.classList.contains('is-folded'), true, 'the fold is back on the entry')
  } finally {
    await mounted.unmount()
  }
})

test('a folded entry hides its cells from the reader: no cell row is rendered where the fold says it is held back', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(pastRecord(), {
    useSessions: (select) => select(snapshot()),
    openSession: () => undefined,
  })
  try {
    const { act, container, window } = mounted
    const pane = container.querySelector('#pane-milestones')
    const entry = [...pane.querySelectorAll('.superworker-chron-entry')]
      .find((one) => one.querySelector('.superworker-chron-title')?.textContent === 'the earlier phase')
    assert.notEqual(entry, undefined, 'the phase under test is on the page')
    const head = entry.querySelector('.superworker-chron-head')
    const goRow = entry.querySelector('.superworker-row[data-id="n2"]')
    assert.equal(goRow.getAttribute('role'), 'button',
      'the cell has a conversation this machine holds, so its row is a press once the entry is open')

    /* A folded entry states the cells away, and stating it is not enough: a row a reader can still
     * reach keeps its place in the tab order, so a reader who never pressed the head would land in —
     * and could press — cells the page says it is holding back. A covered box does not say that; the
     * rows have to leave the reader's reach. Two ways of leaving are both honest — out of the
     * rendering (`display: none`) and out of the tab order and the accessibility tree while the box
     * still measures (`visibility: hidden`) — so what is locked is the reachability, not the
     * property the sheet happens to spend. The fold uses the second so it can slide shut. */
    const reachable = (element) => {
      for (let node = element; node !== null && node !== entry; node = node.parentElement) {
        const style = window.getComputedStyle(node)
        if (style.display === 'none' || style.visibility === 'hidden') return false
      }
      return true
    }
    assert.equal(entry.classList.contains('is-folded'), true, 'the page opens the entries folded')
    assert.equal(reachable(goRow), false, 'a folded entry\'s cell rows are out of the reader\'s reach — nowhere to land')

    /* Unfolded, the same row is back and is the press it was: the fold holds the cells back until the
     * reader asks, it does not keep them out of reach once they have. */
    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(entry.classList.contains('is-folded'), false, 'the head opened the entry')
    assert.equal(reachable(goRow), true, 'an open entry puts the cells it stands for back in reach')
  } finally {
    await mounted.unmount()
  }
})

test('a batch big enough to stand apart says so on its dot and its count; a routine closing does not', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(majorBatchRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const major = pane.querySelector('.superworker-chron-entry[data-cycle="big"]')
    const minor = pane.querySelector('.superworker-chron-entry[data-cycle="small"]')
    assert.equal(major.classList.contains('is-major'), true, 'ten cells is a batch worth standing apart')
    assert.equal(minor.classList.contains('is-major'), false, 'three cells is a routine closing')
    /* The emphasis is a class the sheet reads, not a colour written here: what is locked is that the
     * entry carries the mark, not what ink the sheet spends on it. */
    assert.notEqual(major.querySelector('.superworker-chron-dot'), null, 'every entry has its dot on the axis')
  } finally {
    await mounted.unmount()
  }
})

/* ---- The emphasis is the heavier mark, in that order ------------------------ */

test('the chronicle\'s emphasis out-inks the routine delivery on the axis, in both palettes', () => {
  /* The one invariant the chronicle's ink ladder has to keep: the batch the page asks the reader to
   * find is the heavier mark, and the ordinary closing beside it is the lighter one. Two marks can
   * each clear the 3:1 floor and still be drawn backwards — which is what happened once, and it put
   * the darkest dot on the page on the day-to-day closings while the batch went pale.
   *
   * So the relation is what is locked, not the tokens or the ratios: whatever the ladder is called
   * today, the emphasised dot must stand strictly above the routine one, on the ground both are drawn
   * on (the page's own base — the dots hang outside their entries' boxes). */
  const routine = inkOf('.superworker-chron-entry:not(.is-major) .superworker-chron-dot', 'background', '--dsw-alias-bg-base')
  const emphatic = inkOf('.superworker-chron-entry.is-major .superworker-chron-dot', 'background', '--dsw-alias-bg-base')
  for (const palette of ['light', 'dark']) {
    const heavier = emphatic.measured[palette]
    const lighter = routine.measured[palette]
    assert.notEqual(heavier, undefined, `the emphasised dot resolves in the ${palette} palette`)
    assert.notEqual(lighter, undefined, `the routine dot resolves in the ${palette} palette`)
    assert.ok(heavier.ratio > lighter.ratio,
      `the ${palette} palette draws the emphasis above the routine closing: ${heavier.ratio.toFixed(2)}:1 > ${lighter.ratio.toFixed(2)}:1`)
  }
  /* The floor is not enough on its own, so it is asserted beside the order rather than instead of it:
   * a mark a reader cannot resolve is not an emphasis either, however heavy it is. */
  const floor = Number(parseRules(sheetText('tokens.css')).flatMap((rule) => rule.declarations)
    .filter(([name]) => name === '--superworker-mark-floor').map(([, value]) => value)[0])
  for (const palette of ['light', 'dark']) {
    assert.ok(routine.measured[palette].ratio >= floor,
      `the routine dot still clears the mark floor in the ${palette} palette`)
  }
})

/* ---- The opened body's new ground keeps the caption it inherited ------------ */

test('a row\'s caption on the opened body\'s patch reads no worse than the same caption on the page\'s base', () => {
  /* The opened body lays a darker patch under the rows it was folded over, and the moment each row
   * carries is the panel's caption ink. The patch is what the review caught: moving the same ink
   * onto a darker surface quietly costs contrast, and nothing was watching the second surface. What
   * is locked is the relation, not a colour and not the token that answers it: whatever ink the sheet
   * spends on the patch, it must stand at least as far off that patch as the panel's caption stands
   * off the page's own base — the ground it was read on before this page existed. */
  const onBase = inkOf('.superworker-rowtime', 'color', '--dsw-alias-bg-base')
  const onPatch = inkOf('.superworker-chron-rows .superworker-rowtime', 'color', '--dsw-alias-bg-base')
  const patch = 'color-mix(in srgb, var(--dsw-alias-bg-mask-1) 25%, var(--dsw-alias-bg-layer-1))'
  const themeRules = parseRules(readFileSync(join(repoRoot, 'tools', 'theme.css'), 'utf8'))
  const panelFiles = SHEETS.map(({ sheet }) => ({ path: sheet, rules: parseRules(sheetText(sheet)) }))
  const palettes = palettesOf(themeRules, panelFiles)
  for (const palette of ['light', 'dark']) {
    const here = inkOnGround(onPatch.value, patch, palettes[palette], 'var(--dsw-alias-bg-layer-1)')
    const there = inkOnGround(onBase.value, 'var(--dsw-alias-bg-base)', palettes[palette])
    assert.notEqual(here, undefined, `the caption on the patch resolves in the ${palette} palette`)
    assert.notEqual(there, undefined, `the caption on the page's base resolves in the ${palette} palette`)
    assert.ok(here.ratio >= there.ratio,
      `the ${palette} palette keeps the caption at least as readable on the patch: ${here.ratio.toFixed(2)}:1 >= ${there.ratio.toFixed(2)}:1`)
  }
})

test('a row whose cell has a conversation this machine holds presses through to it; a row with nowhere to go takes no role', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await milestonesPane(pastRecord(), {
    useSessions: (select) => select(snapshot()),
    openSession: (target) => { opened.push(target) },
  })
  try {
    const { act, container, window } = mounted
    const pane = container.querySelector('#pane-milestones')
    const entry = [...pane.querySelectorAll('.superworker-chron-entry')]
      .find((one) => one.querySelector('.superworker-chron-title')?.textContent === 'the earlier phase')
    const head = entry.querySelector('.superworker-chron-head')
    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })

    const goRow = entry.querySelector('.superworker-row[data-id="n2"]')
    assert.equal(goRow.getAttribute('role'), 'button', 'a row with a session this machine holds is a press')
    await act(async () => { goRow.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(opened, ['m1'], 'the press went to the cell\'s own conversation')

    const quietRow = entry.querySelector('.superworker-row[data-id="n1"]')
    assert.equal(quietRow.getAttribute('role'), null, 'a row with nowhere to go takes no role')
    assert.equal(quietRow.getAttribute('tabindex'), null, 'and no place in the tab order')
    await act(async () => { quietRow.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(opened, ['m1'], 'the quiet row stayed quiet')
    assert.ok(!(pane.textContent ?? '').includes('m1'), 'the raw session id is never on the page')
  } finally {
    await mounted.unmount()
  }
})

test('the map\'s opened history: a row answers the same press with the same session', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await mountBuiltPanel({
    record: pastRecord(),
    settingsForm: fakeSettingsForm({ showMilestones: true }),
    useSessions: (select) => select(snapshot()),
    openSession: (target) => { opened.push(target) },
  })
  try {
    const { act, container, window } = mounted
    const boardTab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
    await act(async () => { boardTab.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()

    const card = container.querySelector('.superworker-mnode.is-milestone[data-cycle="early"]')
    assert.notEqual(card, null, 'the delivered phase stands on the map as its milestone')
    await act(async () => { card.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    assert.deepEqual(opened, [], 'opening a milestone opens its history, not a session')

    const history = container.querySelector('.superworker-mhistory')
    assert.notEqual(history, null, 'the history the card stands for is on the page')
    const goRow = history.querySelector('.superworker-mhistory-row[data-id="n2"]')
    assert.equal(goRow.getAttribute('role'), 'button', 'a history row with a session this machine holds is a press')
    await act(async () => { goRow.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(opened, ['m1'], 'the history row went to the same conversation the pane\'s row does')

    const quietRow = history.querySelector('.superworker-mhistory-row[data-id="n1"]')
    assert.equal(quietRow.getAttribute('role'), null, 'a history row with nowhere to go stays a reading')
    await act(async () => { quietRow.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(opened, ['m1'], 'the quiet row stayed quiet')
  } finally {
    await mounted.unmount()
  }
})

/* ---- The past a record states without a coloring ---------------------------- */

test('a line delivered the older way — a path and no `nodes` set — stands on the chronicle and in the plate', { skip: bundleSkip }, async () => {
  /* The record's oldest shape: nothing was colored in, a line said what it stood for by walking it.
   * Read off the coloring alone this page turns a record of six delivered phases into "no archived
   * milestone yet" — the whole of the past dropped because it predates one key. */
  const mounted = await milestonesPane(legacyPathOnlyRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const entries = [...pane.querySelectorAll('.superworker-chron-entry')]
    assert.equal(entries.length, 1, 'the delivered line is on the chronicle, not left off the page')
    assert.equal(entries[0].querySelector('.superworker-chron-title')?.textContent,
      'a phase from before the coloring', 'and it wears its own title')
    assert.deepEqual([...entries[0].querySelectorAll('.superworker-row')].map((one) => one.getAttribute('data-id')),
      ['old1', 'old2'], 'the cells it stood for are the ones its own path walked')

    const plate = pane.querySelector('.superworker-plate')
    assert.notEqual(plate, null, 'and the plate stands over it')
    const figures = [...plate.querySelectorAll('.superworker-plate-cell b')]
    assert.deepEqual(figures.slice(0, 2).map((one) => one.textContent), ['1', '2'],
      'one delivered line, two walked cells')
    /* The third reading is the time those cells measured. Its structure is what is locked — a figure
     * the numeric face carries, and a duration worded out of the lookup table — not the rendered
     * sentence: `span.minutes` may be respaced or reworded without this case moving. */
    assert.equal(figures.length, 3, 'a record whose cells measured says how long they took')
    assert.ok(figures[2].classList.contains('superworker-num'), 'the duration is a numeric reading')
    const minutes = 40
    const elapsed = word('span.minutes').replace('{minutes}', String(minutes))
    assert.equal(figures[2].textContent, elapsed,
      'the figure is the one the duration words spell, folded from the lookup table')
    assert.ok(!(pane.textContent ?? '').includes(word('milestones.empty')), 'and the empty sentence is gone')
  } finally {
    await mounted.unmount()
  }
})

/* ---- The title says its whole self ------------------------------------------ */

test('a long title is readable in full: the entry draws the whole name, and the sheet does not cut it to one line', { skip: bundleSkip }, async () => {
  /* The DOM half of one thing: the complete title is on the page, character for character. The other
   * half — that no rule in the cascade replaces its tail with an ellipsis — is a question about the
   * cascade, and it is answered where the cascade is parsed: `tools/css-check.mjs` ranks every rule
   * whose subject is the title and reads the winning `white-space` / `text-overflow` / `overflow`
   * (`13 printed names` in its report). Reading the sheet's text here instead would go on passing
   * after a later, more specific rule started cutting the name. */
  const title = 'Panel UI v2: Milestones, Origin Tags, Map Cycle Focus, Spark Actions'
  const mounted = await milestonesPane(longTitleRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const drawn = pane.querySelector('.superworker-chron-title')
    assert.equal(drawn?.textContent, title, 'the whole title is in the DOM, character for character')
    assert.ok(!(drawn.textContent ?? '').includes('…'), 'the page draws no ellipsis in its place')
  } finally {
    await mounted.unmount()
  }
})

/* ---- The kind is a solid small thing --------------------------------------- */

test('a non-default line\'s kind is the panel\'s shared capsule, the same object the settings page wears', { skip: bundleSkip }, async () => {
  /* Not a second pill drawn for this page: the class is the shared `.superworker-tag` the settings
   * page's layer chip wears, so the kind reads as the one small solid object it is everywhere. */
  const mounted = await milestonesPane(legacyPathOnlyRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const tag = pane.querySelector('.superworker-chron-date .superworker-tag')
    assert.notEqual(tag, null, 'the kind wears the shared capsule class')
    assert.ok((tag.textContent ?? '').includes(word('line.kind.doc')), 'and says the line\'s own kind')
    assert.equal(pane.querySelectorAll('.superworker-chron-date .superworker-mtag').length, 0,
      'no second, per-page pill stands beside it')
  } finally {
    await mounted.unmount()
  }
})

/* ---- The plate states only what it really covers --------------------------- */

test('the plate\'s time says what it covers when only some was measured, and leaves entirely when none was', { skip: bundleSkip }, async () => {
  /* A time total that sums a subset must not wear the whole record's voice. Three states are locked,
   * and all of them are about the reading's scope rather than any particular wording:
   *   - a line only half measured: its own cells are not all measured either, so the plate states its
   *     coverage even though every delivered LINE was measured;
   *   - every cell measured: the plate may speak for the whole record;
   *   - nothing measured: the time cell is not drawn at all. */
  const partly = await milestonesPane(partMeasuredRecord())
  try {
    const pane = partly.container.querySelector('#pane-milestones')
    const cells = [...pane.querySelectorAll('.superworker-plate-cell')]
    assert.equal(cells.length, 3, 'both lines were delivered, so all three totals stand')
    assert.equal(cells[0].querySelector('b')?.textContent, '2', 'two delivered lines')

    /* The figure is the numeric face's, and the duration it spells is the lookup table's: locked by
     * structure and by the table, never by the rendered Chinese sentence. */
    const figure = cells[2].querySelector('b')
    assert.ok(figure.classList.contains('superworker-num'), 'the time is a numeric reading')
    const hours = 1
    assert.equal(figure.textContent, word('span.hours').replace('{hours}', String(hours)),
      'the measured line\'s hour, folded from the duration words')

    /* The qualifier: the unit beside this number is not the one a fully-measured record wears. */
    const said = cells[2].querySelector('.superworker-plate-unit')?.textContent ?? ''
    assert.notEqual(said, word('milestones.plate.seconds'),
      'a subset\'s total does not wear the whole record\'s unit: it states what it covers')
    assert.ok(said.includes('1'), 'and the qualifier names how much it does cover')
  } finally {
    await partly.unmount()
  }

  /* A line measured over only some of its own cells is not a covered line: the plate must state its
   * coverage even though every delivered line was measured. This is the m1 case — the scope is read
   * where the time is summed. */
  const halfCell = await milestonesPane(halfCellMeasuredRecord())
  try {
    const pane = halfCell.container.querySelector('#pane-milestones')
    const cells = [...pane.querySelectorAll('.superworker-plate-cell')]
    assert.equal(cells.length, 3, 'the one line is delivered and measured over one of its two cells')
    const said = cells[2].querySelector('.superworker-plate-unit')?.textContent ?? ''
    assert.notEqual(said, word('milestones.plate.seconds'),
      'a line measured over half its cells does not let the plate speak for the whole record')
    assert.ok(said.includes('1'), 'and the qualifier says how many cells the time does cover')
  } finally {
    await halfCell.unmount()
  }

  /* The control: every delivered cell measured means the plate is the project's own time and may say
   * so in the whole-record voice. */
  const whole = await milestonesPane(legacyPathOnlyRecord())
  try {
    const pane = whole.container.querySelector('#pane-milestones')
    const cells = [...pane.querySelectorAll('.superworker-plate-cell')]
    assert.equal(cells.length, 3, 'both cells were measured, so the time total stands')
    assert.equal(cells[2].querySelector('.superworker-plate-unit')?.textContent, word('milestones.plate.seconds'),
      'a record whose every counted cell was measured wears the whole record\'s unit')
  } finally {
    await whole.unmount()
  }

  const none = await milestonesPane(noneMeasuredRecord())
  try {
    const pane = none.container.querySelector('#pane-milestones')
    assert.equal(pane.querySelectorAll('.superworker-plate-cell').length, 2,
      'no cell measured anything, so the time total leaves rather than printing a 0')
    assert.equal(pane.querySelectorAll('.superworker-plate-sep').length, 1, 'and its separator leaves with it')
  } finally {
    await none.unmount()
  }
})
