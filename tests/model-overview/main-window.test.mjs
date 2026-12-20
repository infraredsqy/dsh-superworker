/* Which conversation the stage draws: the record-named sessions, the seat the panel stands in, the
 * step the cycle holds, the pick on the rail — and the moments those questions read.
 *
 *   node --test tests/model-overview/main-window.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readOverview } from '../../src/model/index.ts'
import { MAIN, snapshot, mainRow, childRow, said, call, catalog, result, turnEnd, packetOf, pipelineRow, anchorOf } from './helpers.mjs'

/* ---- which conversation is the main window -------------------------------
 *
 * The main window is the pipeline's own conversation, never the browser's: the
 * record names the sessions this workspace's pipeline owns, and a session it
 * never named belongs to something else, however open it is. DSH's
 * `retainedBy.mainView` marker is a browser-side "who holds this open" count
 * and decides nothing while the record side is in hand.
 *
 * `ownSession` — which conversation the panel stands in — is read ahead of the
 * line, because it is the reader's own conversation. Guessing off `mainView`
 * or the list's head names whichever tab the reader last had open, so a
 * refresh would land the stage on an old step.
 */

test('the stale conversation DSH marks as its main view is not drawn: the record-named one is', () => {
  /* The user's own scene: the browser still holds an unrelated old conversation open (it carries
   * `retainedBy.mainView`), while the record names a different session as this pipeline's own. */
  const stale = 'session-old'
  const ours = 'session-pipeline'
  const reading = readOverview({
    sessions: snapshot([stale, ours, 'c-old', 'c-ours'], {
      [stale]: mainRow(stale, { running: false, updatedAt: '2026-11-13T13:57:50.000Z' }),
      [ours]: pipelineRow(ours, { running: true, updatedAt: '2026-11-15T16:00:00.000Z' }),
      'c-old': childRow('c-old', stale),
      'c-ours': childRow('c-ours', ours),
    }),
    pipelineSessions: [ours],
    ownSession: 'session-elsewhere',
    events: {
      [stale]: [said(1, undefined, '一条旧会话的行')],
      [ours]: [said(2, undefined, '这条管道自己的行')],
      'c-old': [said(3, undefined, '旧会话的子窗')],
      'c-ours': [said(4, undefined, '管道的子窗')],
    },
  })
  assert.equal(reading.main.id, ours, `the main window is ${reading.main.id}, not the record-named session`)
  assert.deepEqual(reading.children.map((w) => w.id), ['c-ours'], `the drawn children are ${reading.children.map((w) => w.id)}`)
  assert.deepEqual(reading.main.rows.map((row) => row.full), ['这条管道自己的行'], "the main window's rows are not its own log")
  assert.equal(reading.hiddenChildren, 0, 'the stale conversation was counted as a folded child')
})

test("the conversation the seat says the panel stands in wins among the record-named ones, running or not", () => {
  const mine = 'session-mine'
  const other = 'session-other'
  const reading = readOverview({
    sessions: snapshot([other, mine], {
      [other]: pipelineRow(other, { running: true, updatedAt: '2026-11-15T20:00:00.000Z' }),
      [mine]: pipelineRow(mine, { running: false, updatedAt: '2026-11-14T19:33:48.000Z' }),
    }),
    pipelineSessions: [other, mine],
    ownSession: mine,
    events: { [mine]: [said(1, undefined, '我自己的最后一句')], [other]: [said(2, undefined, '另一个会话的行')] },
  })
  assert.equal(reading.main.id, mine, `the main window is ${reading.main.id}, not the panel's own session`)
  assert.deepEqual(reading.main.rows.map((row) => row.full), ['我自己的最后一句'])
})

test('none of the record-named sessions is running: the one that moved last is drawn', () => {
  const older = 'session-older'
  const newer = 'session-newer'
  const reading = readOverview({
    sessions: snapshot([older, newer], {
      [older]: pipelineRow(older, { updatedAt: '2026-11-04T00:00:00.000Z' }),
      [newer]: pipelineRow(newer, { updatedAt: '2026-11-15T02:00:00.000Z' }),
    }),
    pipelineSessions: [older, newer],
  })
  assert.equal(reading.main.id, newer, `the main window is ${reading.main.id}, not the one that moved last`)
})

test('the stage lands where the line stands: the step a cycle holds, whatever the list moved last', () => {
  /* The refresh a reader sees: the browser hands over a step whose row moved last, while the record
   * says another one is held right now. The held step is the line's work this moment, so that is the
   * conversation the stage draws; the list's running bit and last-moved moment answer one beat later,
   * or name a step the line has already left. */
  const held = 'session-held'
  const moved = 'session-moved'
  const reading = readOverview({
    sessions: snapshot([moved, held], {
      [moved]: pipelineRow(moved, { running: false, updatedAt: '2026-11-15T20:00:00.000Z' }),
      [held]: pipelineRow(held, { running: false, updatedAt: '2026-11-14T19:33:48.000Z' }),
    }),
    pipelineSessions: [moved, held],
    judgement: packetOf({
      nodeOf: { [moved]: 'n-moved', [held]: 'n-held' },
      heldSessions: [held],
    }),
  })
  assert.equal(reading.main.id, held, `the stage is ${reading.main.id}, not the step the record holds`)
})

test('the seat hands the stage over once it has left the line, and keeps it while it owes a gate', () => {
  /* The reader's own conversation is the stage until the record delivers it: then its check is the
   * last thing it has to say, and while another step of the line is out the stage belongs to that
   * one. It keeps the stage while nothing else is out (the check), while it still owes the work (a
   * debt is where the line stands), and at a person's gate (a person is owed a word there). */
  const mine = 'session-mine'
  const theirs = 'session-theirs'
  const scene = ({ theirsRuns = true, theirsHeld = true, delivered = true, gated = false }) => readOverview({
    sessions: snapshot([mine, theirs], {
      [mine]: pipelineRow(mine, { running: false, updatedAt: '2026-11-15T20:00:00.000Z' }),
      [theirs]: pipelineRow(theirs, { running: theirsRuns, updatedAt: '2026-11-15T19:00:00.000Z' }),
    }),
    pipelineSessions: [mine, theirs],
    ownSession: mine,
    events: { [mine]: [turnEnd(9, 'completed')] },
    judgement: packetOf({
      nodeOf: { [mine]: 'n-mine', [theirs]: 'n-theirs' },
      /* Both cells are on the table; which of them the record has delivered is the switch here, and
         the check the seat keeps is that delivery. */
      undeliveredSessions: [...(delivered ? [] : [mine]), theirs],
      waitingSessions: gated ? [mine] : undefined,
      heldSessions: theirsHeld ? [theirs] : [],
    }),
  })
  const handedOn = scene({})
  assert.equal(handedOn.main.id, theirs, `the stage stayed on ${handedOn.main.id} after its step left the line`)
  assert.equal(handedOn.mainFrom, 'line', 'the seat\'s hand-over is not read as the line\'s own move')

  const alone = scene({ theirsRuns: false, theirsHeld: false })
  assert.equal(alone.main.id, mine, 'the seat left the check with nothing else of the line out')
  assert.equal(alone.mainFrom, 'seat', 'the seat is no longer read as the seat')
  assert.equal(alone.main.delivered, true, 'the seat does not carry the check the record wrote for it')

  const owed = scene({ delivered: false })
  assert.equal(owed.main.id, mine, 'the reader\'s own step left the stage while it still owes the work')
  assert.equal(owed.mainFrom, 'seat', 'an owed seat is not read as the seat')

  const gated = scene({ gated: true })
  assert.equal(gated.main.id, mine, 'the seat at a person\'s gate left the stage the person is owed a word on')
  assert.equal(gated.main.waiting, true, 'the seat at a gate does not read as waiting')
})

test('the record names no session at all: no window, rather than an unrelated conversation', () => {
  const stale = 'session-old'
  const reading = readOverview({
    sessions: snapshot([stale, 'c-old'], {
      [stale]: mainRow(stale, { running: true }),
      'c-old': childRow('c-old', stale),
    }),
    pipelineSessions: [],
    ownSession: 'session-subagent',
    events: { [stale]: [said(1, undefined, '不该出现的行')] },
  })
  assert.deepEqual(reading, { main: null, mainFrom: null, mainChildIds: [], children: [], legs: [], hiddenChildren: 0 })
})

test("the main window's anchors are read off its own log, never the conversation beside it", () => {
  const ours = 'session-pipeline'
  const stale = 'session-old'
  const reading = readOverview({
    sessions: snapshot([stale, 'c-stale', ours, 'c-ours'], {
      [stale]: mainRow(stale),
      'c-stale': childRow('c-stale', stale),
      [ours]: pipelineRow(ours, { running: true }),
      'c-ours': childRow('c-ours', ours),
    }),
    pipelineSessions: [ours],
    ownSession: 'session-elsewhere',
    events: {
      [stale]: [
        call(1, 'call-stale', 'subagent', { description: '旧会话派出去的', prompt: '…' }),
        catalog(2, { version: 0, childId: 'c-stale', childCreatedAt: 2, mode: 'continuable', label: '旧会话派出去的' }),
        result(3, 'call-stale', 'started subagent c-stale'),
      ],
      [ours]: [
        call(4, 'call-ours', 'subagent', { description: '管道派出去的', prompt: '…' }),
        catalog(5, { version: 0, childId: 'c-ours', childCreatedAt: 5, mode: 'continuable', label: '管道派出去的' }),
        result(6, 'call-ours', 'started subagent c-ours'),
      ],
    },
    nodes: { 'n-ours': { title: '管道自己的节点', mode: 'auto' }, 'n-stale': { title: '旧会话的节点', mode: 'auto' } },
    judgement: packetOf({
      nodeOf: { [ours]: 'n-ours', [stale]: 'n-stale' },
    }),
  })
  assert.equal(reading.main.title, '管道自己的节点', `the nameplate reads ${reading.main.title}`)
  assert.deepEqual(reading.main.rows.map((row) => row.callId), ['call-ours'], "the main window's rows came from another conversation")
  assert.equal(anchorOf(reading, 'c-ours'), 'call-ours', 'the child is not anchored to its own dispatch')
  assert.equal(reading.children.length, 1, `the reading drew ${reading.children.length} children`)
})

/* ---- the pick on the rail ------------------------------------------------
 *
 * The stage draws one step of the line, and a press on the rail is how a reader
 * asks for another one: the picked session is the first thing the main-window
 * rule reads, ahead of the panel's own conversation. It is a pick only while the
 * list still holds it — a leg that just left, or a id from another workspace, is
 * no pick at all, and the fallback answers rather than an unknown.
 */

test('the leg the reader picked is the stage, ahead of the panel\'s own conversation', () => {
  const conductor = 'session-conductor'
  const fast = 'session-fast-leg'
  const slow = 'session-slow-leg'
  const reading = readOverview({
    sessions: snapshot([conductor, fast, slow], {
      [conductor]: pipelineRow(conductor, { running: true, updatedAt: '2026-11-17T06:20:15.000Z' }),
      [fast]: pipelineRow(fast, { running: true, updatedAt: '2026-11-17T06:20:40.000Z' }),
      [slow]: pipelineRow(slow, { running: true, updatedAt: '2026-11-17T06:20:41.000Z' }),
    }),
    pipelineSessions: [conductor, fast, slow],
    ownSession: conductor,
    shownSession: slow,
    nodes: {
      'n-conductor': { title: '场记：开场记录', mode: 'auto' },
      'n-fast': { title: '快工：一张小抄', mode: 'auto' },
      'n-slow': { title: '慢工：三段小传', mode: 'auto' },
    },
    events: { [slow]: [said(1, undefined, '慢工的行')] },
    judgement: packetOf({
      nodeOf: { [conductor]: 'n-conductor', [fast]: 'n-fast', [slow]: 'n-slow' },
    }),
  })
  assert.equal(reading.main.id, slow, `the stage is ${reading.main.id}, not the leg the reader picked`)
  assert.deepEqual(reading.main.rows.map((row) => row.full), ['慢工的行'], "the stage drew another conversation's rows")
  assert.deepEqual(reading.children.map((w) => w.id), [], 'a picked leg brought a second step onto the stage')
  assert.deepEqual(reading.legs.map((leg) => leg.id), [conductor, fast, slow], 'the rail lost a step it was offering')
})

test('the rail is the line\'s list, not the stage\'s: a press never costs it a bar', () => {
  /* Three steps of one parallel line, each between turns — the ordinary state of a leg between its
   * rounds. Which step the stage draws is a reader's pick; which steps the line still has is the
   * record's answer, and the two are never the same question. */
  const steps = ['session-leg-a', 'session-leg-b', 'session-leg-c']
  const scene = (shownSession) => readOverview({
    sessions: snapshot(steps, Object.fromEntries(steps.map((id) => [id, pipelineRow(id, { updatedAt: '2026-11-17T06:20:40.000Z' })]))),
    pipelineSessions: steps,
    ownSession: steps[2],
    shownSession,
    nodes: Object.fromEntries(steps.map((id) => [`n-${id}`, { title: id, mode: 'auto' }])),
    /* The record owes all three and no line holds any: the scene's only witness for these bars is
     * the record's own `owed` list. A bar rescued by held-by-a-line would say nothing about it. */
    judgement: packetOf({
      nodeOf: Object.fromEntries(steps.map((id) => [id, `n-${id}`])),
      undeliveredSessions: steps,
    }),
    events: {
      [steps[0]]: [said(10, undefined, 'a 的行')],
      [steps[1]]: [said(20, undefined, 'b 的行')],
      [steps[2]]: [said(30, undefined, 'c 的行')],
    },
  })

  const offered = scene(undefined).legs.map((leg) => leg.id)
  assert.deepEqual(offered, steps, `the rail offers ${offered}`)
  for (const pick of steps) {
    const after = scene(pick).legs.map((leg) => leg.id)
    assert.deepEqual(after, steps, `a press on ${pick} cost the rail a bar: ${after}`)
  }
})

test('a pick the list no longer holds is no pick: the fallback answers', () => {
  const conductor = 'session-conductor'
  const fast = 'session-fast-leg'
  const reading = readOverview({
    sessions: snapshot([conductor, fast], {
      [conductor]: pipelineRow(conductor, { updatedAt: '2026-11-17T06:20:15.000Z' }),
      [fast]: pipelineRow(fast, { running: true, updatedAt: '2026-11-17T06:20:40.000Z' }),
    }),
    pipelineSessions: [conductor, fast],
    ownSession: conductor,
    /* A leg that just left its list, or an id picked in another workspace: neither is this stage. */
    shownSession: 'session-gone-leg',
    nodes: {
      'n-conductor': { title: '场记：开场记录', mode: 'auto' },
      'n-fast': { title: '快工：一张小抄', mode: 'auto' },
    },
    judgement: packetOf({
      nodeOf: { [conductor]: 'n-conductor', [fast]: 'n-fast' },
    }),
  })
  assert.equal(reading.main.id, conductor, `the stage is ${reading.main.id} on a pick the list does not hold`)
  assert.deepEqual(reading.legs.map((leg) => leg.id), [conductor, fast], 'the rail lost a step it was offering')
})

test('a seat whose row the list does not hold is no seat: the fallback answers', () => {
  /* The pick already answers this way — a leg the list dropped is no pick, and the fallback
   * answers rather than a stale id. The seat reads the same: the panel's own conversation keeps
   * the stage only while the list holds its row; past that, the line's own choice speaks. */
  const mine = 'session-mine'
  const theirs = 'session-theirs'
  const reading = readOverview({
    sessions: snapshot([theirs], {
      [theirs]: pipelineRow(theirs, { running: true, updatedAt: '2026-11-15T20:00:00.000Z' }),
    }),
    pipelineSessions: [mine, theirs],
    ownSession: mine,
    events: { [theirs]: [said(1, undefined, '还在跑的那一步的行')] },
  })
  assert.equal(reading.main.id, theirs, `the stage is ${reading.main.id}, not a seat the list does not hold`)
  assert.equal(reading.mainFrom, 'line', 'a fallback after an absent seat is not read as the seat')
})

/* ---- the moments ---------------------------------------------------------
 *
 * The row's and the reading's moment is the epoch-or-string convention, read one
 * way; the log's own stamps are epoch numbers, and a window's span is the
 * extremes of them — started at the earliest, a stopped window measured to the
 * newest, a running one to the moment the reading was taken at.
 */

test('a row that moved last wins whatever spelling its moment came in, and arrival breaks the tie', () => {
  const byNumber = 'session-by-number'
  const byString = 'session-by-string'
  const reading = readOverview({
    sessions: snapshot([byNumber, byString], {
      [byNumber]: pipelineRow(byNumber, { running: true, updatedAt: 1000 }),
      [byString]: pipelineRow(byString, { running: true, updatedAt: '1970-01-01T00:00:02.000Z' }),
    }),
    pipelineSessions: [byNumber, byString],
  })
  assert.equal(reading.main.id, byString, 'the moment string was not read as the newer move')

  /* Neither moment readable: the tie falls to the list's own arrival order, as ever. */
  const tie = readOverview({
    sessions: snapshot([byNumber, byString], {
      [byNumber]: pipelineRow(byNumber, { running: true, updatedAt: 'not a moment' }),
      [byString]: pipelineRow(byString, { running: true, updatedAt: 'not a moment' }),
    }),
    pipelineSessions: [byNumber, byString],
  })
  assert.equal(tie.main.id, byString, 'a list with no readable moments stopped answering in arrival order')
})

test('the span reads the log\'s extremes, and a running window measures to the reading\'s moment', () => {
  const events = [said(30_000, undefined, '晚说的'), said(10_000, undefined, '先说的'), said(20_000, undefined, '中间说的')]
  /* The stopped conversation this panel stands in: measured to its own last word,
     the log's newest, not to the moment the reading was taken at. */
  const stopped = readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }),
    events: { [MAIN]: events },
  })
  assert.equal(stopped.main.startedAt?.getTime(), 10_000, 'the window did not start at the log\'s earliest word')
  assert.equal(stopped.main.elapsedSeconds, 20, 'a stopped window measured its span to something other than its last word')

  /* The reading's own moment speaks the epoch-or-string convention too: a moment
     string measures the same span a number would. */
  const running = readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN, { running: true }) }),
    events: { [MAIN]: events },
    at: '1970-01-01T00:00:44.000Z',
  })
  assert.equal(running.main.elapsedSeconds, 34, 'a running window did not measure its span to the reading moment')

  /* A moment that reads as nothing says nothing: no span is stated at all. */
  const timeless = readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN, { running: true }) }),
    events: { [MAIN]: events },
    at: 'not a moment',
  })
  assert.equal(timeless.main.elapsedSeconds, null, 'an unreadable reading moment invented a span')
})
