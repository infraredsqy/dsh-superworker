/* The milestones pane and the map's opened milestone history: the delivered past, and the one press
 * its rows answer.
 *
 * What is locked (behaviour, never copy): the page's cards stand in delivery order — latest delivery
 * first — a record with no archived line draws the one empty sentence and no furniture, a card opens
 * and folds on its own head (the section's own fold state, the shared rule hiding its rows), a row
 * whose cell has a conversation this machine holds presses through to that conversation while a row
 * whose cell has none takes no role at all, and the map's opened history answers the same press with
 * the same session through the same hand. The words are read off the locale table rather than spelled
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

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/** The word the locale table gives a key, so the copy is never pinned twice. */
const word = (key) => zh[key]

/* ---- the delivery order, at the model layer --------------------------------
 * The page never sorts on its own: what it draws is `byDelivery` over the model's reading, so the
 * invariant is locked once here. */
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

/** Open the milestones pane and return the mounted panel with the pane's own container. */
async function milestonesPane(record, extra = {}) {
  const mounted = await mountBuiltPanel({ record, ...extra })
  const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-milestones')
  assert.notEqual(tab, undefined, 'the milestones tab is not in the tab strip')
  await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  return mounted
}

test('no archived line: the milestones pane is the one empty sentence, and no furniture stands with it', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(runningRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    assert.ok((pane.textContent ?? '').includes(word('milestones.empty')), 'the pane says its one sentence')
    assert.equal(pane.querySelectorAll('.superworker-sec').length, 0, 'no card is drawn')
    assert.equal(pane.querySelectorAll('.superworker-rowhead').length, 0, 'no head is drawn')
  } finally {
    await mounted.unmount()
  }
})

test('the delivered past: latest delivery first, the head carries its figures, and a code line draws no kind word', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(pastRecord())
  try {
    const pane = mounted.container.querySelector('#pane-milestones')
    const heads = [...pane.querySelectorAll('.superworker-rowhead')]
    assert.equal(heads.length, 2, 'one card per archived line, and nothing for the line still in play')
    assert.deepEqual(heads.map((one) => one.querySelector('.superworker-rowhead-key')?.textContent),
      ['the later phase', 'the earlier phase'], 'the later delivery stands first, the record order stands between equals')

    /* A record with no title would head the card with the line's own id — the record's own word. */
    const [laterFigs, earlierFigs] = heads.map((one) => one.querySelector('.superworker-rowhead-figs'))
    assert.equal(laterFigs.querySelectorAll('.superworker-mtag').length, 0, 'a code line — the default — draws no kind tag')
    assert.ok((earlierFigs.textContent ?? '').includes(word('line.kind.art')), 'a non-default line wears the kind word once')
    assert.ok((earlierFigs.textContent ?? '').includes(`2${word('milestones.nodes.other')}`), 'the count carries its unit')
    for (const figs of [laterFigs, earlierFigs]) {
      assert.ok((figs.textContent ?? '').includes(word('state.done')) === false, 'the figures say the count and the moment, not a second state word')
      assert.ok((figs.querySelector('.superworker-rowtime')?.textContent ?? '').length > 0, 'a line whose cells carry a delivery moment wears it')
    }

    /* The figures are separate readings kept apart, and the count never drifts from its unit: the
     * two are one direct-child span of the figures row itself (`:scope`, so a bare inline `b`
     * cannot pass for it), and the row's items are the readings themselves — nothing glued between. */
    const countSpan = (figs) => figs.querySelector(':scope > span > b.superworker-num')?.parentElement
    assert.notEqual(countSpan(laterFigs), undefined, 'the count and its unit are one span')
    assert.ok((countSpan(laterFigs)?.textContent ?? '').includes(`1${word('milestones.nodes.one')}`), 'the unit rides in the same span as its number')
    assert.equal(laterFigs.children.length, 2, 'a code line\'s figures: the count\'s span, then the moment')
    assert.equal(earlierFigs.children.length, 3, 'an art line\'s figures: the kind, the count\'s span, the moment — one reading each')
  } finally {
    await mounted.unmount()
  }
})

test('a card opens and folds on its own head; the rows under it are the cells it stands for', { skip: bundleSkip }, async () => {
  const mounted = await milestonesPane(pastRecord())
  try {
    const { act, container, window } = mounted
    const pane = container.querySelector('#pane-milestones')
    const section = [...pane.querySelectorAll('.superworker-sec')]
      .find((one) => one.querySelector('.superworker-rowhead-key')?.textContent === 'the earlier phase')
    assert.notEqual(section, undefined, 'the earlier phase\'s card is on the page')
    const head = section.querySelector('.superworker-rowhead')
    const rows = [...section.querySelectorAll('.superworker-row')].map((one) => one.getAttribute('data-id'))
    assert.deepEqual(rows, ['n1', 'n2'], 'the card holds the cells the model folds into it')

    assert.equal(section.classList.contains('is-folded'), true, 'the page opens the cards folded')
    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(head.getAttribute('aria-expanded'), 'true', 'the head says it opened')
    assert.equal(section.classList.contains('is-folded'), false, 'the fold came off the section')

    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(head.getAttribute('aria-expanded'), 'false', 'the head says it folded again')
    assert.equal(section.classList.contains('is-folded'), true, 'the fold is back on the section')
  } finally {
    await mounted.unmount()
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
    const section = [...pane.querySelectorAll('.superworker-sec')]
      .find((one) => one.querySelector('.superworker-rowhead-key')?.textContent === 'the earlier phase')
    const head = section.querySelector('.superworker-rowhead')
    await act(async () => { head.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })

    const goRow = section.querySelector('.superworker-row[data-id="n2"]')
    assert.equal(goRow.getAttribute('role'), 'button', 'a row with a session this machine holds is a press')
    await act(async () => { goRow.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.deepEqual(opened, ['m1'], 'the press went to the cell\'s own conversation')

    const quietRow = section.querySelector('.superworker-row[data-id="n1"]')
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
