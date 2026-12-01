/* The record's parallel legs — the rail's bars — and the one debt formula the seat and the bar both
 * read, with the bounded walk that keeps one conversation's events cheap for all of them.
 *
 *   node --test tests/model-overview/legs.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readOverview } from '../../src/model/index.ts'
import { MAIN, snapshot, mainRow, childRow, said, turnEnd, packetOf, pipelineRow, OWED_NODE } from './helpers.mjs'
/* ---- the record's parallel legs -------------------------------------------
 *
 * A relay opens each leg after the one before it reads "closed", and a restart
 * mid-line leaves the parent links pointing wherever the last trigger stood —
 * so the parentage of two legs dispatched side by side groups nothing. The run
 * notes are the one fact about which sessions are this line's work: a leg the
 * list still calls running is a **leg** — a bar on the rail the reader switches
 * with — and never a child of the window that happened to dispatch it. That is
 * what keeps two parallel nodes from standing on one stage: one of them is the
 * main window, and the other is a bar. A leg whose running bit went false while
 * the record still owes its work keeps its bar so the debt is somewhere to be
 * read; the main window's own rule is untouched.
 */

test('two record-named legs still running are two legs on the rail, and one stage', () => {
  const conductor = 'session-conductor'
  const fast = 'session-fast-leg'
  const slow = 'session-slow-leg'
  const reading = readOverview({
    sessions: snapshot([conductor, fast, slow], {
      [conductor]: pipelineRow(conductor, { updatedAt: '2026-11-17T06:20:15.000Z' }),
      /* The parent links are the relay's own leftovers: one points at a session that is gone, one
         at the main — and one of them at the main is exactly the case this rule exists for. */
      [fast]: pipelineRow(fast, { running: true, parentId: 'session-gone-leg', updatedAt: '2026-11-17T06:20:40.000Z' }),
      [slow]: pipelineRow(slow, { running: true, parentId: conductor, updatedAt: '2026-11-17T06:20:41.000Z' }),
    }),
    pipelineSessions: [conductor, fast, slow],
    ownSession: conductor,
    nodes: {
      'n-conductor': { title: '场记：开场记录', mode: 'auto' },
      'n-fast': { title: '快工：一张小抄', mode: 'auto' },
      'n-slow': { title: '慢工：三段小传', mode: 'auto' },
    },
    events: { [fast]: [said(1, undefined, '快工的行')], [slow]: [said(2, undefined, '慢工的行')] },
    judgement: packetOf({
      nodeOf: { [conductor]: 'n-conductor', [fast]: 'n-fast', [slow]: 'n-slow' },
    }),
  })
  assert.equal(reading.main.id, conductor, `the main window is ${reading.main.id}, not the reader's own conversation`)
  assert.deepEqual(
    reading.children.map((w) => w.id),
    [],
    `two steps of the line stood on one stage: ${reading.children.map((w) => w.id)}`,
  )
  assert.deepEqual(
    reading.legs.map((leg) => leg.id),
    [conductor, fast, slow],
    `the rail offers ${reading.legs.map((leg) => leg.id)}`,
  )
  assert.deepEqual(
    reading.legs.map((leg) => leg.title),
    ['场记：开场记录', '快工：一张小抄', '慢工：三段小传'],
    'a leg lost the node nameplate its run note names',
  )
  /* The bar's length is the window's own row count: the ruler is measured off the same events the
     window would be drawn from, so a leg that has said nothing yet is a short bar and nothing more. */
  assert.deepEqual(reading.legs.map((leg) => leg.rows), [0, 1, 1], 'a bar is not measured off its own rows')
  assert.deepEqual(reading.legs.map((leg) => leg.readable), [true, true, true], 'a leg the list holds was drawn as a mark')
  assert.equal(reading.hiddenChildren, 0, 'a leg was counted as a child the cap folded away')
})

test('a leg whose conversation this machine holds no row for still stands on the rail, as a mark', () => {
  /* The shared workspace: the record names a session another machine opened, so the step is on the
   * table — a bar is how the record says that — while no window can be drawn for it here. The bar
   * is not a switch: a press would ask the stage for a conversation this machine cannot read. */
  const mine = 'session-here'
  const theirs = 'session-elsewhere'
  const reading = readOverview({
    sessions: snapshot([mine], {
      [mine]: pipelineRow(mine, { running: true, updatedAt: '2026-11-17T06:20:15.000Z' }),
    }),
    pipelineSessions: [mine, theirs],
    ownSession: mine,
    nodes: {
      'n-here': { title: '这一步在这台机器上', mode: 'auto' },
      'n-theirs': { title: '那一步在另一台机器上', mode: 'auto' },
    },
    judgement: packetOf({ nodeOf: { [mine]: 'n-here', [theirs]: 'n-theirs' } }),
  })
  assert.equal(reading.main?.id, mine, 'the stage left the conversation this machine holds')
  assert.deepEqual(reading.legs.map((leg) => leg.id), [mine, theirs], `the rail offers ${reading.legs.map((leg) => leg.id)}`)
  assert.deepEqual(reading.legs.map((leg) => leg.readable), [true, false], 'a bar was made a switch over a window this machine cannot read')
  /* Its own title still comes off the record's node, so the mark is not wordless on hover. */
  assert.equal(reading.legs[1].title, '那一步在另一台机器上', 'the mark lost the nameplate the record carries')
  assert.equal(reading.legs[1].rows, 0, 'a bar was measured as if this machine held the conversation')
})

test('a record-named leg the list stopped is a leg while the record still owes its work, and no child', () => {
  /* The fast leg's own session reads not running — whatever still moves inside
     it is another session's bit, and this reading never chases it. It has not
     delivered its node, so it keeps its bar; the reader's own conversation still
     wins the stage among the record-named ones, running or not. */
  const conductor = 'session-conductor'
  const fast = 'session-fast-leg'
  const slow = 'session-slow-leg'
  const reading = readOverview({
    sessions: snapshot([conductor, fast, slow], {
      [conductor]: pipelineRow(conductor, { running: true, updatedAt: '2026-11-17T06:20:15.000Z' }),
      [fast]: pipelineRow(fast, { updatedAt: '2026-11-17T06:20:40.000Z' }),
      [slow]: pipelineRow(slow, { running: true, parentId: conductor, updatedAt: '2026-11-17T06:20:41.000Z' }),
    }),
    pipelineSessions: [conductor, fast, slow],
    ownSession: slow,
    nodes: {
      'n-conductor': { title: '场记：开场记录', mode: 'auto' },
      'n-fast': { title: '快工：一张小抄', mode: 'auto' },
      'n-slow': { title: '慢工：三段小传', mode: 'auto' },
    },
    /* The claim is on disk and the session is gone from this host's roster: the debt is proved. */
    judgement: packetOf({
      nodeOf: { [conductor]: 'n-conductor', [fast]: 'n-fast', [slow]: 'n-slow' },
      undeliveredSessions: [fast, slow],
      heldSessions: [fast],
      strandedNodes: ['n-fast'],
    }),
  })
  assert.equal(reading.main.id, slow, `the main window is ${reading.main.id}, not the reader's own conversation`)
  assert.deepEqual(reading.children.map((w) => w.id), [], `a stopped step was drawn as a child: ${reading.children.map((w) => w.id)}`)
  assert.deepEqual(reading.legs.map((leg) => leg.id), [conductor, fast, slow], `the rail offers ${reading.legs.map((leg) => leg.id)}`)
  assert.equal(reading.legs[0].alert, undefined, 'a leg that already moved on was drawn as the break')
  /* The sibling rule is gone and this is the case that named it: `fast` is a dead leg owing its work,
   * and `slow` still running says nothing about that. A parallel step's progress is the line's own
   * motion; the bar reports this step, so the break ink lands at once and stays. */
  assert.equal(reading.legs[1].alert, true, 'a dead leg went quiet because a parallel sibling was still running')
  assert.equal(reading.legs[2].waiting, undefined, 'a running leg was drawn at a gate')

  /* The line stops: now the same bar says the same thing the frame would. */
  const stopped = readOverview({
    sessions: snapshot([conductor, fast, slow], {
      [conductor]: pipelineRow(conductor, { updatedAt: '2026-11-17T06:20:15.000Z' }),
      [fast]: pipelineRow(fast, { updatedAt: '2026-11-17T06:20:40.000Z' }),
      [slow]: pipelineRow(slow, { updatedAt: '2026-11-17T06:20:41.000Z' }),
    }),
    pipelineSessions: [conductor, fast, slow],
    ownSession: slow,
    nodes: {
      'n-conductor': { title: '场记：开场记录', mode: 'auto' },
      'n-fast': { title: '快工：一张小抄', mode: 'auto' },
      'n-slow': { title: '慢工：三段小传', mode: 'auto' },
    },
    judgement: packetOf({
      nodeOf: { [conductor]: 'n-conductor', [fast]: 'n-fast', [slow]: 'n-slow' },
      undeliveredSessions: [fast, slow],
      heldSessions: [fast],
      strandedNodes: ['n-fast'],
    }),
  })
  /* The line stops: now the same bar says the same thing the frame would — and the step whose node
   * was delivered has left the rail altogether, because it owes nobody a look. */
  assert.deepEqual(stopped.legs.map((leg) => leg.id), [fast, slow], `the rail offers ${stopped.legs.map((leg) => leg.id)}`)
  assert.equal(stopped.legs[0].alert, true, 'a step that stopped owing work wore no break ink once the line stood still')
  /* The same stop, with no witness to the debt — no stranded claim and no readable last turn — is a
   * quiet step, not a broken one. */
  assert.equal(stopped.legs[1].alert, undefined, 'a step whose debt nothing proves was drawn as the break')
})

test('a parallel leg\'s bar reads its own children\'s motion, not the main window\'s', () => {
  /* The bar's `moving` input is "a child of **its own** is still running" — the motion that keeps a
   * debt from being drawn. Reading the main window's children for every leg meant one of the main's
   * workers silenced a parallel step's bar: the step's own debt was nobody's break on the rail for as
   * long as something else of the line ran. */
  const scene = (ending, { mainWorker = false, ownWorker = false } = {}) => {
    const byId = { [MAIN]: mainRow(MAIN), [LEG]: childRow(LEG, MAIN, false) }
    if (mainWorker) byId['session-main-worker'] = childRow('session-main-worker', MAIN, true)
    if (ownWorker) byId['session-leg-worker'] = childRow('session-leg-worker', LEG, true)
    return readOverview({
      sessions: snapshot([MAIN, LEG], byId),
      pipelineSessions: [MAIN, LEG],
      ownSession: MAIN,
      events: { [LEG]: [ending] },
      judgement: packetOf({ nodeOf: { [LEG]: OWED_NODE }, undeliveredSessions: [LEG] }),
    })
  }

  /* A step that closed its own turn with the work owed is a quit: nobody of its own is on the way
   * back. The main window's own worker is still running beside it, and it is no excuse. */
  const quiet = scene(turnEnd(6, 'completed'), { mainWorker: true })
  assert.deepEqual(quiet.legs.map((one) => one.id), [MAIN, LEG], 'the stopped leg was not on the rail')
  assert.equal(quiet.legs[1].alert, true, 'the main window\'s own worker silenced a parallel leg\'s bar')

  /* A worker of the leg's **own** still running is the case the input is for: the notice crossing is
   * not a break, and the bar stays quiet. */
  const yielded = scene(turnEnd(6, 'completed'), { ownWorker: true })
  assert.equal('alert' in yielded.legs[1], false, 'a leg whose own worker is still running was drawn as the break')

  /* A cut-short turn is not excused by any motion, its own included: the step was killed mid-round. */
  const cut = scene(turnEnd(6, 'aborted', 'user'), { ownWorker: true })
  assert.equal(cut.legs[1].alert, true, 'a worker still running rescued a turn the log had cut short')
})

/* ---- the one debt formula -------------------------------------------------
 *
 * The ghost seat and the rail bar read "owes work nobody is doing" off one
 * formula, so the two readers can never give one step two verdicts. The cases
 * below pin the shared word on both shapes: the same stopped conversation, read
 * once as a record-named leg (the rail's bar) and once as a subagent's ghost
 * (the stage's seat), and the one fork between them — a worker with no cell of
 * its own owes nobody a delivery, so only a turn the log cut short is its break.
 */

const LEG = 'session-leg'
const WORKER = 'session-leg-worker'

/**
 * The stopped leg the record still owes, its last ending as asked: `MAIN` the seat
 * the panel stands in, the leg a rail bar beside it, and — with `worker` — the
 * worker of its own whose wake is still crossing.
 */
function legScene(ending, { worker = false, ...extra } = {}) {
  const byId = { [MAIN]: mainRow(MAIN), [LEG]: childRow(LEG, MAIN, false) }
  if (worker) byId[WORKER] = childRow(WORKER, LEG, true)
  return readOverview({
    sessions: snapshot([MAIN, LEG], byId),
    pipelineSessions: [MAIN, LEG],
    ownSession: MAIN,
    ...(ending === undefined ? {} : { events: { [LEG]: [ending] } }),
    judgement: packetOf({
      nodeOf: { [LEG]: OWED_NODE },
      undeliveredSessions: [LEG],
      ...extra,
    }),
  })
}

/**
 * The same stopped conversation, unnamed by the record: a subagent's ghost seat
 * under the main. With a cell of its own it reads the ticket; without one, the
 * cut-short word.
 */
function seatScene(ending, { worker = false, ...extra } = {}) {
  const byId = { [MAIN]: mainRow(MAIN), [LEG]: childRow(LEG, MAIN, false) }
  if (worker) byId[WORKER] = childRow(WORKER, LEG, true)
  return readOverview({
    sessions: snapshot([MAIN, LEG], byId),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    ...(ending === undefined ? {} : { events: { [LEG]: [ending] } }),
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      heldSessions: [MAIN],
      undeliveredSessions: [LEG],
      ...extra,
    }),
  })
}

test('seat and bar read one debt: cut short with no ticket is a break on both shapes', () => {
  const leg = legScene(turnEnd(6, 'aborted', 'user'))
  assert.deepEqual(leg.legs.map((one) => one.id), [MAIN, LEG], 'the stopped leg was not on the rail')
  assert.equal('alert' in leg.legs[0], false, 'the main window\'s own bar wore the break its seat already carries')
  assert.equal(leg.legs[1].alert, true, 'the bar went quiet on a cut-short leg with no ticket')

  const seat = seatScene(turnEnd(6, 'aborted', 'user'))
  assert.deepEqual(seat.children.map((one) => one.id), [LEG], 'the cut-short worker lost its seat')
  assert.equal(seat.children[0].alert, true, 'the seat went quiet on a cut-short worker with no ticket')
})

test('a ticket in hand quiets both shapes; a completed turn without one breaks the leg that owns the delivery', () => {
  const legTicket = legScene(turnEnd(6, 'completed'), { handedNodes: [OWED_NODE] })
  assert.equal('alert' in legTicket.legs[1], false, 'a leg that handed its ticket in was called broken')

  const legQuit = legScene(turnEnd(6, 'completed'))
  assert.equal(legQuit.legs[1].alert, true, 'a leg that quit before delivering read as merely resting')

  /* The same completed word on a worker with no cell of its own is a hand-back, not
     a quit: the fork is the cell the record names, and it is one formula that reads
     it — not two readers disagreeing about the same step. */
  const seatDone = seatScene(turnEnd(6, 'completed'))
  assert.equal('alert' in seatDone.children[0], false, 'a worker that closed its own turn was drawn as a break')
})

test('a leg the packet carries no cell for is not accused by that absence: only a cut-short turn breaks it', () => {
  /* The packet is the record's word about which cell a session works. A leg it carries no cell for is
   * a step whose delivery nothing here can name — and "no ticket stands behind this work" is a verdict
   * about a cell, so there is none to read. The ending is the only witness left: a turn the log cut
   * short is still a break, and one the step closed itself accuses nobody. */
  const scene = (ending) => readOverview({
    sessions: snapshot([MAIN, LEG], { [MAIN]: mainRow(MAIN), [LEG]: childRow(LEG, MAIN, false) }),
    pipelineSessions: [MAIN, LEG],
    ownSession: MAIN,
    events: { [LEG]: [ending] },
    judgement: packetOf({ undeliveredSessions: [LEG] }),
  })
  const quiet = scene(turnEnd(6, 'completed'))
  assert.deepEqual(quiet.legs.map((one) => one.id), [MAIN, LEG], 'a leg with no cell left the rail')
  assert.equal('alert' in quiet.legs[1], false, 'a leg with no cell was accused of a delivery nobody asked it for')
  const cut = scene(turnEnd(6, 'aborted', 'user'))
  assert.equal(cut.legs[1].alert, true, 'a leg with no cell whose turn was cut short read as resting')
})

test('a yield rescues a turn that closed itself, on the bar as on the seat; a cut-short turn it never rescues', () => {
  /* A worker of this step's own is still running — the notice that wakes the step is crossing. That
   * rescues a turn the step closed itself: it yielded to work of its own, and nothing is stuck. It does
   * not rescue a turn the log cut short (aborted, errored, interrupted): a step killed mid-round died
   * owing the work, and a worker coming home afterwards cannot wake it. One judgment, so the bar and
   * the seat say the same thing. */
  const legCut = legScene(turnEnd(6, 'aborted', 'user'), { worker: true })
  assert.equal(legCut.legs[1].alert, true, 'a yield rescued a turn the log had cut short on the bar')

  const seatCut = seatScene(turnEnd(6, 'aborted', 'user'), { worker: true })
  assert.equal(seatCut.children[0].alert, true, 'a yield rescued a turn the log had cut short on the seat')

  const legDone = legScene(turnEnd(6, 'completed'), { worker: true })
  assert.equal('alert' in legDone.legs[1], false, 'a step whose own worker is still on its way back was drawn as the break')

  const seatDone = seatScene(turnEnd(6, 'completed'), { worker: true })
  assert.equal('alert' in seatDone.children[0], false, 'a worker whose own child is still running was drawn as the break')
})

test('one session\'s events table is walked a bounded number of times, however many seats, bars and ghosts read it', () => {
  /* The reading asks the same session's log four kinds of questions — when it started, when it
    * ended, how its last turn ended, when its last turn ended — and it asks them at every seat, every
    * bar, every yield and every superseded test. The invariant this pins: whatever the scene's size,
    * one session's events table is scanned a bounded number of times (a small constant — the
    * derived-values index once, the fold once, the dispatch anchors' two passes for the main), never
    * once per reader, and never growing with the number of seats, bars, ghosts or siblings. The
    * counting array makes the scan count a fact of the input's own shape: every pass of the table is
    * the one iteration the reading itself performs. */
  const counts = {}
  class CountedEvents extends Array {
    constructor(items, id) {
      super(...items)
      this.id = id
    }

    [Symbol.iterator]() {
      counts[this.id] = (counts[this.id] ?? 0) + 1
      return super[Symbol.iterator]()
    }
  }

  /* One line, deliberately big: a main session, twenty-four stopped legs the record still owes
    * (each superseded by the one that began after it, so the replaced test walks the whole list for
    * every ghost), and three legs still running. Before the per-session index this scene read each
    * leg's table once per sibling (the replaced test) plus once per seat and bar — a count that grew
    * with the line. */
  const legs = Array.from({ length: 24 }, (_, i) => `leg-${i}`)
  const runs = ['run-0', 'run-1', 'run-2']
  const ids = [MAIN, ...legs, ...runs]
  const byId = { [MAIN]: mainRow(MAIN) }
  for (const id of legs) byId[id] = childRow(id, MAIN, false)
  for (const id of runs) byId[id] = childRow(id, MAIN)
  const events = {}
  let base = 0
  for (const id of ids) {
    base += 10
    const at = id === MAIN ? base : base + (id.startsWith('leg-') ? Number(id.slice(4)) : 0)
    events[id] = new CountedEvents([
      { type: 'user/message', time: at, data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'leg opened.' }] } },
      { type: 'turn/end', time: at + 1, data: { reason: { kind: 'completed' } } },
    ], id)
  }
  const nodeOf = { [MAIN]: OWED_NODE }
  for (const [i, id] of legs.entries()) nodeOf[id] = `n-${i}`
  for (const [i, id] of runs.entries()) nodeOf[id] = `n-run-${i}`
  const reading = readOverview({
    sessions: snapshot(ids, byId),
    events,
    pipelineSessions: ids,
    at: 10_000,
    judgement: packetOf({ nodeOf, undeliveredSessions: [MAIN, ...legs] }),
  })

  /* The scene is honest: every step kept its bar, and the stopped ones stood as ghosts would. */
  assert.equal(reading.legs.length, ids.length, 'the line did not keep every step\'s bar')

  /* The bound itself: four passes, whatever the line's size. */
  for (const id of ids) {
    const walked = counts[id] ?? 0
    assert.ok(walked <= 4, `session ${id}'s events table was walked ${walked} times — the per-session index leaked`)
  }
})
