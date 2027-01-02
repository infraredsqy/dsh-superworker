/* How the last turn ended, and the facts the main window carries because of it: settled, waiting,
 * delivered, alert — and the ghosts and debts those facts keep standing or break.
 *
 *   node --test tests/model-overview/main-facts.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readOverview } from '../../src/model/index.ts'
import { MAIN, snapshot, mainRow, childRow, said, turnEnd, packetOf, mainAlone, oneChild, OWED_NODE } from './helpers.mjs'
/* ---- how the last turn ended --------------------------------------------
 *
 * DSH's own `turn/end` reason, folded to its `kind` and — on a cancellation —
 * the `cause` under it, read off the window the reading draws. The fact is
 * carried verbatim: this reading judges nothing about it, the drawing words it.
 * The last one in the log wins, since a log holds every turn the conversation
 * ran; a kind this reading has never seen is still an ending and is never read
 * as `completed`; and a log with no `turn/end`, or one nothing can be read off,
 * names no ending at all — which is not the same as "it ended well".
 */

/** The ending the reading carries for one conversation's own log: the window's own field, no helper in between. */
function endingIn(events) {
  return readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }),
    events: { [MAIN]: events },
  }).main.ending
}

test('the last turn/end wins: the ending is what the conversation did last', () => {
  assert.deepEqual(endingIn([turnEnd(1, 'completed'), turnEnd(2, 'aborted', 'user')]), { kind: 'aborted', cause: 'user' })
  /* A turn that ended well after a cancelled one: the cancellation is history, not the ending. */
  assert.deepEqual(endingIn([turnEnd(1, 'aborted', 'parent'), turnEnd(2, 'completed')]), { kind: 'completed' })
})

test('no turn/end, or one nothing can be read off: no ending at all, and nothing throws', () => {
  assert.equal(endingIn([said(1, undefined, '一句话')]), undefined, 'a log with no turn/end named an ending')
  assert.equal(endingIn([]), undefined)
  assert.equal(endingIn(undefined), undefined)
  assert.equal(endingIn([{ type: 'turn/end' }]), undefined, 'an ending with no data named a kind')
  assert.equal(endingIn([{ type: 'turn/end', data: 'nonsense' }]), undefined)
  assert.equal(endingIn([{ type: 'turn/end', data: { reason: 5 } }]), undefined)
  assert.equal(endingIn([{ type: 'turn/end', data: { reason: {} } }]), undefined, 'an ending with no kind named one')
})

/* ---- the main window's facts: settled, waiting, delivered, alert ----------
 *
 * The main window is the one these facts decide the drawing for. `settled` says
 * one thing alone — the list's running bit is not true, so the rows will not
 * move again; it is not a verdict on the work. `waiting` is the caller's
 * person's gate (a checkpoint, or a manual node), and `delivered` is the
 * record's word that the work is handed in — the
 * one fact the check is drawn on. `alert` is the narrow one: work is owed (the
 * caller's stranded nodes), and the conversation either did not end by itself
 * or ended with the debt still held while no leg of the pipeline moves. The
 * order is the drawing's order: a gate, then a delivery, then a debt. A gated
 * window is never also handed in or broken, and a conversation that yielded to
 * a leg of its own is a pipeline in motion rather than a broken one.
 */

/**
 * The main session working one node, with its log's last ending, the caller's
 * record-side words, and — when given — a second named session still running to
 * the side. The pipeline names MAIN and the panel sits in it, so MAIN is the
 * main window however the leg is doing; the leg only decides whether anything
 * is still moving.
 */
function factScene({ running = false, ending, waiting, delivered, stranded, held, handed, runningLeg } = {}) {
  const byId = { [MAIN]: mainRow(MAIN, { running }) }
  const ids = [MAIN]
  const pipeline = [MAIN]
  if (runningLeg !== undefined) {
    byId[runningLeg] = { id: runningLeg, running: true, displayTitle: `leg ${runningLeg}`, retainedBy: {} }
    ids.push(runningLeg)
    pipeline.push(runningLeg)
  }
  return readOverview({
    sessions: snapshot(ids, byId),
    pipelineSessions: pipeline,
    ownSession: MAIN,
    ...(ending === undefined ? {} : { events: { [MAIN]: [ending] } }),
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      waitingSessions: waiting,
      deliveredSessions: delivered,
      strandedNodes: stranded,
      handedNodes: handed,
      heldSessions: held,
    }),
  })
}

test('settled replaces done: a stopped conversation says its rows will not move, nothing more', () => {
  /* The list's running bit is the whole fact: not running, and the window is settled — the
   * conversation this panel lives in has stopped, and its rows are said quieter rather than removed. */
  const idle = factScene()
  assert.equal(idle.main.settled, true, 'a main window whose session stopped does not read as settled')
  assert.equal('done' in idle.main, false, 'the retired done bit is still on the window')
  assert.equal('delivered' in idle.main, false, 'a quiet conversation was read as handed in')

  const running = factScene({ running: true })
  assert.equal('settled' in running.main, false, 'a running main window reads as settled')
  assert.equal('done' in running.main, false, 'the retired done bit is still on a running window')

  const besideChild = oneChild([said(5, undefined, '它回来了')])
  assert.equal(besideChild.main.settled, true, 'the main window read as running beside a finished child')
  assert.equal('done' in besideChild.main, false, 'the retired done bit is still on a stopped window')
})

test('waiting lands on the main window, from the fact the caller hands over', () => {
  /* The caller read the record's own gate: this session's node is a checkpoint. The reading carries
   * that word alone, and it does not touch the running fact — the drawing reads the gate first. */
  const both = factScene({ waiting: [MAIN], delivered: [MAIN] })
  assert.equal(both.main.waiting, true, 'the session the caller named at a checkpoint does not read as waiting')
  assert.equal('delivered' in both.main, false, 'a gated window was also drawn as handed in')
  assert.equal(both.main.settled, true, 'the gate rewrote the running bit')

  const plain = mainAlone()
  assert.equal('waiting' in plain.main, false, 'a window nobody named at a gate reads as waiting')

  /* The gate is the caller's word about one session, not a mood every window catches: a window the
   * caller never named carries nothing, and the named one is still the main window. */
  const beside = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    judgement: packetOf({
      nodeOf: { [MAIN]: 'n-main' },
      waitingSessions: [MAIN],
    }),
  })
  assert.equal(beside.main.waiting, true, 'the gate did not land on the window it names')
  assert.equal('waiting' in beside.children[0], false, 'the gate spilled onto a window the caller never named')
})

test("delivered lands from the record's word alone: the check is drawn on it, and it is no alert", () => {
  const reading = factScene({ delivered: [MAIN] })
  assert.equal(reading.main.delivered, true, 'a session the record calls delivered does not read as handed in')
  assert.equal('alert' in reading.main, false, 'a delivered window was drawn as broken')
  assert.equal('waiting' in reading.main, false, 'a delivered window carries the person gate')
  /* The record's judgment, not the conversation's: its log said nothing about it. */
  assert.equal('ending' in reading.main, false, 'a delivery invented an ending')
})

test('alert does not wait for the line: a parallel sibling still running is not this window\'s business', () => {
  /* Whether another step of the same line is busy says nothing about whether this step stopped
   * owing its work: the debt is drawn at once, and the ending is carried verbatim as ever. */
  const beside = factScene({ ending: turnEnd(9, 'aborted', 'user'), stranded: [OWED_NODE], runningLeg: 'leg-1' })
  assert.equal(beside.main.alert, true, 'a leg killed with its work owed went quiet because a sibling kept running')
  assert.deepEqual(beside.main.ending, { kind: 'aborted', cause: 'user' }, 'the ending was not carried verbatim')

  /* The line standing still is the ordinary case, and reads the same way. */
  const stopped = factScene({ ending: turnEnd(9, 'aborted', 'user'), stranded: [OWED_NODE] })
  assert.equal(stopped.main.alert, true, 'a leg killed with its node still owed read as nothing wrong')
})

test('no alert on a cell that handed its ticket in: a clean end owes the record, not the reader', () => {
  /* The proof is the **ticket**, never the turn's word: DSH closes a delivered step and a step that
   * quit early with the same `completed`, so the log alone cannot tell them apart — and the breath
   * where the ticket has landed but the engine's settle has not run is no fault either. */
  const reading = factScene({ ending: turnEnd(9, 'completed'), stranded: [OWED_NODE], handed: [OWED_NODE] })
  assert.equal('alert' in reading.main, false, 'a cleanly ended leg that handed its ticket in was called broken')
  const held = factScene({ ending: turnEnd(9, 'completed'), handed: [OWED_NODE], held: [MAIN] })
  assert.equal('alert' in held.main, false, 'a delivered leg whose cell the line still holds was called broken')
})

test('alert on a turn that closed itself with no ticket behind it: it stopped before delivering', () => {
  /* The step read its own spec, found what it needed missing, wrote a note and finished its turn:
   * DSH records that as a clean `completed` — the same word a delivered step gets — while the cell
   * sits in the line with no ticket and no delivery. The panel has to read it as a break. */
  const reading = factScene({ ending: turnEnd(9, 'completed'), stranded: [OWED_NODE] })
  assert.equal(reading.main.alert, true, 'a turn that stopped before handing its work in read as a clean finish')

  /* The same on the caller's held reading alone, with no claim outliving the session. */
  const held = factScene({ ending: turnEnd(9, 'completed'), held: [MAIN] })
  assert.equal(held.main.alert, true, 'a step that quit with its cell still held and no ticket read as resting')

  /* A ticket that is still `pending` is the same as none: the re-run's mark hands nothing in, and the
   * caller drops it before it ever reaches this reading — asserted here as the caller's contract. */
  const pending = factScene({ ending: turnEnd(9, 'completed'), stranded: [OWED_NODE] })
  assert.equal(pending.main.alert, true, 'a pending ticket was read as a delivery')
})

test('no alert: a completed turn that yielded to its own running child is a pipeline in motion', () => {
  /* A step that dispatched work of its own and stopped to wait for it is still moving: the child it
   * opened is the motion that matters, and it is narrower than the line. A *sibling* leg running is
   * not this — that is the case above, and it alerts. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'kid-1'], {
      [MAIN]: mainRow(MAIN),
      'kid-1': childRow('kid-1', MAIN, true),
    }),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: { [MAIN]: [turnEnd(9, 'completed')] },
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.equal('alert' in reading.main, false, 'a conversation that yielded to its own child was called broken')
})

test('an idle node waits for a successful handoff and reports a child interruption', () => {
  /* The background dispatch, read on the one beat that looks like a stall and is not: the step's
   * turn closed at 900 while its subagent still ran, the subagent closed its own at 950, and the
   * step has not spoken since — the settled-child notice that wakes it is on its way. Every fact a
   * break is read from (cell held, no ticket, `completed`, nothing running) is about the previous
   * beat; drawing the break here is the red flash a reader saw just before the window folded. */
  const scene = (childEndedAt, kind = 'completed', siblingRunning = false) => readOverview({
    sessions: snapshot([MAIN, 'sub-1'], {
      [MAIN]: mainRow(MAIN),
      'sub-1': childRow('sub-1', MAIN, false),
      'sub-2': childRow('sub-2', MAIN, siblingRunning),
    }),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: {
      [MAIN]: [turnEnd(900, 'completed')],
      'sub-1': [turnEnd(childEndedAt, kind)],
    },
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      heldSessions: [MAIN],
    }),
  })
  const home = scene(950)
  assert.equal('alert' in home.main, false, 'a step whose worker came home after its last word was called broken')
  const failed = scene(950, 'error')
  assert.equal(failed.main.alert, true)
  assert.equal(failed.main.childInterrupted, true)
  assert.equal(failed.main.ending.kind, 'completed')
  assert.equal(failed.legs[0].alert, true)
  assert.equal(failed.legs[0].childInterrupted, true)
  assert.equal(scene(950, 'error', true).main.alert, undefined)
  assert.equal(scene(800, 'error').main.childInterrupted, undefined)
  /* And the same step once it *has* spoken since — its next turn ended with the work still owed and
   * no ticket behind it. That is the quit the ticket layer exists to name, and it alerts. */
  const quit = scene(800)
  assert.equal(quit.main.alert, true, 'a step that kept its worker\'s answer and still quit was read as resting')

  /* A stopped subagent that closed its own turn is a hand-back, never a break — even when the
   * caller's own reading keeps its seat (the work is still on the table). Only a turn the log cut
   * short is a worker that died owing the work. */
  const seat = (ending) => readOverview({
    sessions: snapshot([MAIN, 'sub-1'], { [MAIN]: mainRow(MAIN), 'sub-1': childRow('sub-1', MAIN, false) }),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: { [MAIN]: [said(1, undefined, '派它去做')], 'sub-1': [said(2, undefined, '做完了'), ending] },
    judgement: packetOf({
      undeliveredSessions: ['sub-1'],
    }),
  })
  const quiet = seat(turnEnd(3, 'completed'))
  assert.deepEqual(quiet.children.map((one) => one.id), ['sub-1'], 'the seat the caller kept left the stage')
  assert.equal('alert' in quiet.children[0], false, 'a subagent that finished its turn was drawn as a break')
  const cut = seat(turnEnd(3, 'error'))
  assert.equal(cut.children[0].alert, true, 'a subagent whose turn died was drawn quietly')
})

test('a silence accuses nobody by itself; the record\'s claim outliving its session is the one witness', () => {
  /* No turn/end to read: the log says nothing, and a silence is not a debt being dropped. The node is
   * still held by a line, so the work is owed, and the window stays quiet — no ending, no accusation. */
  const held = factScene({ held: [MAIN] })
  assert.equal('alert' in held.main, false, 'a window with no turn/end to read was accused')

  /* The record's own claim — a claim on disk whose session is gone — is the one witness a silence
   * leaves, and it is the same word the rail bar and a ghost seat wear: one judgment for one step. */
  const stranded = factScene({ stranded: [OWED_NODE] })
  assert.equal(stranded.main.alert, true, 'the record\'s claim outlived the session and the frame said nothing')

  /* A delivery still wins over it: the record's word is the check, and a check is no break. */
  const delivered = factScene({ delivered: [MAIN], stranded: [OWED_NODE] })
  assert.equal('alert' in delivered.main, false, 'a delivered window was drawn as broken')
})

test('a running window never alerts: a debt is about work nobody is doing', () => {
  const reading = factScene({ running: true, ending: turnEnd(9, 'completed'), stranded: [OWED_NODE] })
  assert.equal('alert' in reading.main, false, 'a running window was accused of being stranded')
  assert.equal('settled' in reading.main, false, 'the running bit was rewritten by the debt')

  /* The same on a child: running, its node owed by a line, and nothing to read off its log. */
  const child = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN) }),
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.equal('alert' in child.children[0], false, 'a running child was accused of being stranded')
})

test('a ghost: a leg that stopped with its work still owed keeps its window, drawn broken', () => {
  /* The leg's session is no longer running, its claim is still on disk and the record still holds
   * its cell, so nothing will settle it by itself: its window is the only place the debt can be
   * read. It stays, and it stays broken. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [said(5, undefined, '写到一半就停了')] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.deepEqual(reading.children.map((w) => w.id), ['c-1'], 'a leg that died owing work left no window at all')
  assert.equal(reading.children[0].settled, true, 'the ghost reads as still moving')
  assert.equal(reading.children[0].alert, true, 'the ghost owes work and said nothing about it')
  assert.deepEqual(reading.children[0].rows.map((row) => row.text), ['写到一半就停了'], 'the ghost lost the rows it died with')
})

test('a ghost that handed its ticket in is drawn quietly; one that quit without it is drawn broken', () => {
  /* The window stays in both cases (the reader can see the work on the table); what differs is the
   * ticket. This is the same pair the main window is judged by, and it exists because the turn's own
   * word cannot tell them apart: both legs closed their turn with `completed`. */
  const resting = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [said(5, undefined, '这一轮说完了'), { type: 'turn/end', time: 6, data: { reason: { kind: 'completed' } } }] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
      handedNodes: [OWED_NODE],
    }),
  })
  assert.equal(resting.children.length, 1, 'a leg resting between rounds left the page')
  assert.equal(resting.children[0].settled, true, 'the resting leg reads as moving')
  assert.equal('alert' in resting.children[0], false, 'a leg that handed its ticket in was called broken')

  /* The same leg, its last turn stopped by hand: now the debt is proved. */
  const killed = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [{ type: 'turn/end', time: 6, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
    }),
  })
  assert.equal(killed.children[0].alert, true, 'a leg stopped by hand with work owed read as resting')
  assert.deepEqual(killed.children[0].ending, { kind: 'aborted', cause: 'user' })

  /* And the leg that closed its turn cleanly with **no ticket**: it stopped before delivering, which
   * is the break the log itself cannot name. */
  const quit = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [said(5, undefined, '这一轮说完了'), { type: 'turn/end', time: 6, data: { reason: { kind: 'completed' } } }] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
    }),
  })
  assert.equal(quit.children[0].alert, true, 'a leg that quit before delivering read as merely resting')

  /* The resting leg's claim still on disk changes nothing when the ticket is in hand: it is the
   * ticket that decides, and a session gone from the roster is just a session that ended. */
  const claimed = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [said(5, undefined, '这一轮说完了'), { type: 'turn/end', time: 6, data: { reason: { kind: 'completed' } } }] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
      strandedNodes: [OWED_NODE],
      handedNodes: [OWED_NODE],
    }),
  })
  assert.equal('alert' in claimed.children[0], false, 'a leg that handed its ticket in was called broken')
})

test('a stopped leg yields the stage to a leg that is still running', () => {
  /* The debt stays on the record's books; the stage shows where the line stands now, and a sibling of
   * this leg is still working, so the line has not stopped here. When that sibling stops in turn, the
   * same scene reads as the stall it was. */
  const scene = (legRunning) => readOverview({
    sessions: snapshot([MAIN, 'c-1', 'c-2'], {
      [MAIN]: mainRow(MAIN),
      'c-1': childRow('c-1', MAIN, false),
      'c-2': childRow('c-2', MAIN, legRunning),
    }),
    events: {
      'c-1': [said(5, undefined, '写到一半就停了'), said(50, undefined, '最后一句')],
      'c-2': [said(6, undefined, '我在做')],
    },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE, 'c-2': 'n-other' },
      undeliveredSessions: ['c-1', 'c-2'],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.deepEqual(scene(true).children.map((w) => w.id), ['c-2'], 'a stopped leg kept the stage while a sibling still ran')
  assert.deepEqual(scene(false).children.map((w) => w.id).sort(), ['c-1', 'c-2'], 'the stall hid a debt when the line stopped')
})

test('a leg that stopped is superseded by a leg that began after it', () => {
  /* Two legs in a row: the first stopped, the second began after its last word, so the line stands at
   * the second one. The first is history — it belongs to the map, not to this stage. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1', 'c-2'], {
      [MAIN]: mainRow(MAIN),
      'c-1': childRow('c-1', MAIN, false),
      'c-2': childRow('c-2', MAIN, false),
    }),
    events: {
      'c-1': [said(5, undefined, '第一条腿'), { type: 'turn/end', time: 10, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }],
      'c-2': [said(20, undefined, '第二条腿')],
    },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE, 'c-2': 'n-next' },
      undeliveredSessions: ['c-1', 'c-2'],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.deepEqual(reading.children.map((w) => w.id), ['c-2'], 'a superseded leg kept the stage the newer one had taken')
  assert.equal('alert' in reading.children[0], false, 'a leg that just began was called broken')
})

test('with no main window the line\'s members are the named ones alone: the list\'s order is no bond', () => {
  /* The shape a record naming nothing the list holds leaves: `mainId` is `undefined`, so there is no
   * conversation whose children would be this line's. Membership then reads the record's names, and
   * nothing else — a top-level session opened in this workspace afterwards is somebody else's
   * conversation, and letting the list's own order stand for the bond would let it supersede this
   * debt's only seat. The control is the caller that named nothing at all (`pipelineSessions` left
   * out): there the list's order *is* all this reading has, and it supersedes. */
  const GHOST = 'session-ghost'
  const LATE = 'session-late'
  const scene = (named) => readOverview({
    sessions: snapshot([LATE], { [LATE]: { id: LATE, running: false, displayTitle: '后来才开的一个会话', retainedBy: {} } }),
    ...(named === undefined ? {} : { pipelineSessions: named }),
    events: {
      [GHOST]: [said(4, undefined, '写到一半就停了'), turnEnd(5, 'aborted', 'user')],
      [LATE]: [said(20, undefined, '后来才开的一个会话')],
    },
    nodes: { [OWED_NODE]: { title: '这条腿的格子' } },
    judgement: packetOf({ nodeOf: { [GHOST]: OWED_NODE }, undeliveredSessions: [GHOST] }),
  })

  const namedNone = scene([])
  assert.deepEqual(namedNone.children.map((w) => w.id), [GHOST], 'a record naming nothing the list holds lost the debt its seat stands for')
  assert.equal(namedNone.children[0].alert, true, 'the ghost owes work and said nothing about it')

  const unnamed = scene(undefined)
  assert.deepEqual(unnamed.children, [], 'with no record side at all the list\'s order stopped superseding')
})

test('a leg put out to wait stands quiet: a person is owed a word, nobody was broken', () => {
  /* `shelved` is a cell on the table waiting for a person, not an agent's debt: the window breathes at
   * the gate and is never drawn as a break, even though its last turn was stopped by hand. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    nodes: { [OWED_NODE]: { title: '收尾：一张总单' } },
    events: { 'c-1': [{ type: 'turn/end', time: 10, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
      waitingSessions: ['c-1'],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.equal(reading.children[0].waiting, true, 'the gate did not land on the leg the person owes a word for')
  assert.equal('alert' in reading.children[0], false, 'a gate was drawn as a break')
})

test('no alert on a cell that is merely next: nobody holds it, nothing was cut', () => {
  /* The idle conductor between dispatches: its node is not delivered, no line holds it, and its last
   * turn closed itself. That is a pipeline waiting for its own next step, not money owed. */
  const reading = factScene({ ending: turnEnd(9, 'completed') })
  assert.equal('alert' in reading.main, false, 'a conductor waiting for its next dispatch was called broken')
})

test('a subagent that was cut keeps a seat while its leg owes the work', () => {
  /* The leg's own dispatched worker — a session with a `parentId` and no node of its own. While it
   * runs it is a child; when it is cut off with the leg's cell still held and the line stopped, it
   * keeps a window and wears the break: it was doing that work and nothing took it over. */
  const byId = {
    [MAIN]: mainRow(MAIN),
    'sub-1': { id: 'sub-1', parentId: MAIN, running: false, displayTitle: 'exec-finale', retainedBy: {} },
  }
  const reading = readOverview({
    sessions: snapshot([MAIN], byId),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: {
      [MAIN]: [said(1, undefined, '派它去做'), { type: 'turn/end', time: 9, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }],
      'sub-1': [said(2, undefined, '写 finale.md'), { type: 'turn/end', time: 3, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }],
    },
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      heldSessions: [MAIN],
    }),
  })
  assert.deepEqual(reading.children.map((w) => w.id), ['sub-1'], 'a cut subagent lost the seat it was working from')
  assert.equal(reading.children[0].title, 'exec-finale', 'the subagent borrowed a name it does not have')
  assert.equal(reading.children[0].alert, true, 'a cut subagent was drawn quietly')
  assert.equal(reading.main.alert, true, 'the leg that dispatched it was not drawn as stopped')

  /* The same worker while it runs: a window, and nothing said about the work — the line is moving. */
  const alive = readOverview({
    sessions: snapshot([MAIN], { ...byId, 'sub-1': { ...byId['sub-1'], running: true } }),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: { [MAIN]: [said(1, undefined, '派它去做')], 'sub-1': [said(2, undefined, '正在写')] },
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      heldSessions: [MAIN],
    }),
  })
  assert.deepEqual(alive.children.map((w) => w.id), ['sub-1'], 'a running subagent was not drawn')
  assert.equal('alert' in alive.main, false, 'a leg whose own worker still runs was called stopped')

  /* One that closed its own turn: it handed its work back, so its window goes with it. */
  const done = readOverview({
    sessions: snapshot([MAIN], byId),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: {
      [MAIN]: [said(1, undefined, '派它去做')],
      'sub-1': [{ type: 'turn/end', time: 3, data: { reason: { kind: 'completed' } } }],
    },
    judgement: packetOf({
      nodeOf: { [MAIN]: OWED_NODE },
      heldSessions: [MAIN],
    }),
  })
  assert.deepEqual(done.children, [], 'a subagent that finished its turn kept a seat')
})

test('another workspace\'s conversation is no step of this line: it supersedes nothing and moves nothing', () => {
  /* The snapshot is every workspace's session list. A conversation opened afterwards, or one still
   * running, says nothing about where this pipeline stands. */
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1', 'elsewhere'], {
      [MAIN]: mainRow(MAIN),
      'c-1': childRow('c-1', MAIN, false),
      elsewhere: { id: 'elsewhere', running: true, displayTitle: 'some other conversation', retainedBy: {} },
    }),
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    events: {
      'c-1': [said(2, undefined, '这一格停在这'), { type: 'turn/end', time: 10, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }],
      elsewhere: [said(20, undefined, '我是别处的')],
    },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      undeliveredSessions: ['c-1'],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.deepEqual(reading.children.map((w) => w.id), ['c-1'], 'a conversation of another workspace took this line\'s stage away')
  assert.equal(reading.children[0].alert, true, 'a conversation of another workspace was read as this line moving')
})

test('no ghost: a leg that stopped owing nothing leaves with its window', () => {
  const reading = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [said(5, undefined, '写完了')] },
    judgement: packetOf({
      nodeOf: { 'c-1': OWED_NODE },
      /* Its cell's work was handed in: the leg owes nobody, so the stage keeps nothing for it. */
      deliveredSessions: ['c-1'],
    }),
  })
  assert.deepEqual(reading.children, [], 'a finished leg that owes nothing stayed on the page')

  /* And a stopped session no node names is nobody's debt either. */
  const untied = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: { 'c-1': [said(5, undefined, '我是个工具性子 agent')] },
    judgement: packetOf({
      undeliveredSessions: [],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.deepEqual(untied.children, [], 'a stopped session no node names was drawn as a debt')
})

test('a ghost stands on the record alone when its conversation left the list', () => {
  /* The record still owes this node and still names the session that carries it, but the session is
   * gone from the list — deleted, or never reached it. The debt is what has to stay visible: the seat
   * stands with the node's own title and no rows, because a conversation this pane cannot see has
   * nothing to say. */
  const reading = readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }),
    nodes: { [OWED_NODE]: { title: '收尾：一张总单' } },
    judgement: packetOf({
      nodeOf: { 'gone-1': OWED_NODE },
      undeliveredSessions: ['gone-1'],
      strandedNodes: [OWED_NODE],
    }),
  })
  assert.deepEqual(reading.children.map((w) => w.id), ['gone-1'], 'a debt whose conversation was gone drew no window')
  assert.equal(reading.children[0].title, '收尾：一张总单', 'the seat took no name from the record')
  assert.deepEqual(reading.children[0].rows, [], 'a conversation this pane cannot see grew rows')
  assert.equal(reading.children[0].settled, true)
  assert.equal(reading.children[0].alert, true, 'a debt with its conversation gone was drawn quietly')
  assert.equal(reading.hiddenChildren, 0)

  /* The same session, its node no longer owed by any line: nobody is being waited on, so no seat. */
  const settledDebt = readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }),
    nodes: { [OWED_NODE]: { title: '收尾：一张总单' } },
    judgement: packetOf({
      nodeOf: { 'gone-1': OWED_NODE },
      undeliveredSessions: [],
    }),
  })
  assert.deepEqual(settledDebt.children, [], 'a session the list lost was drawn without the record owing it')
})

test('precedence: a gate beats a delivery beats a debt — gated, delivered and stranded reads waiting only', () => {
  const all = factScene({
    ending: turnEnd(9, 'aborted', 'user'),
    waiting: [MAIN],
    delivered: [MAIN],
    stranded: [OWED_NODE],
  })
  assert.equal(all.main.waiting, true, 'the gate lost to the facts below it')
  assert.equal('delivered' in all.main, false, 'a gated window also read as handed in')
  assert.equal('alert' in all.main, false, 'a gated window also read as broken')

  /* The next rung: the same scene without the gate would have alerted, and reads as handed in alone. */
  const delivered = factScene({ ending: turnEnd(9, 'aborted', 'user'), delivered: [MAIN], stranded: [OWED_NODE] })
  assert.equal(delivered.main.delivered, true, 'the delivery lost to the debt below it')
  assert.equal('alert' in delivered.main, false, 'a delivered window also read as broken')
})

test('a turn the log cut short is a break even while a child of the main window still runs', () => {
  /* The main window's own motion is its children's: a child still running is work being done, and it
   * quiets a **debt**. It does not excuse a turn the log cut short — a conversation killed mid-round
   * was not doing that work when it died — so the cut is read ahead of the motion (`verdictOf`,
   * `state.ts`): the same answer the ghost seat already gave, and the one the rail's bar now gives. */
  const scene = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, true) }),
    events: { [MAIN]: [turnEnd(5, 'aborted', 'user')] },
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    judgement: packetOf({ nodeOf: { [MAIN]: OWED_NODE }, heldSessions: [MAIN] }),
  })
  assert.equal(scene.main.alert, true, 'a main window the log cut short went quiet because a child of its own was still running')
})

test('a held manual cell reads as waiting when paused cleanly or without turn/end, and still alerts when cut short', () => {
  /* Plain-text question ending a turn cleanly while held: waits on the user, never alerts. */
  const completed = factScene({ ending: turnEnd(5, 'completed'), waiting: [MAIN], held: [MAIN] })
  assert.equal(completed.main.waiting, true, 'a held manual cell that ended its turn cleanly did not wait')
  assert.equal('alert' in completed.main, false, 'a held manual cell that ended its turn cleanly alerted')

  /* Tool pause (`ask_question`) or missing `turn/end`, even if the idle session left the live roster (`stranded`). */
  const noEnding = factScene({ waiting: [MAIN], held: [MAIN], stranded: [OWED_NODE] })
  assert.equal(noEnding.main.waiting, true, 'a held manual cell paused without turn/end did not wait')
  assert.equal('alert' in noEnding.main, false, 'a held manual cell paused without turn/end alerted')

  /* Aborted / errored turn on a held manual cell is still a break, never masked as waiting. */
  const aborted = factScene({ ending: turnEnd(5, 'aborted', 'user'), waiting: [MAIN], held: [MAIN] })
  assert.equal(aborted.main.alert, true, 'a cut-short held manual cell did not alert')
  assert.equal('waiting' in aborted.main, false, 'a cut-short held manual cell waited')

  /* Running conversation stays moving (neither waiting nor alert). */
  const busy = factScene({ running: true, waiting: [MAIN], held: [MAIN] })
  assert.equal('waiting' in busy.main, false, 'a running held manual cell read as waiting')
  assert.equal('alert' in busy.main, false, 'a running held manual cell alerted')

  /* Handed-in ticket waiting for settle is neither waiting nor alert. */
  const handedCompleted = factScene({ ending: turnEnd(5, 'completed'), waiting: [MAIN], held: [MAIN], handed: [OWED_NODE] })
  assert.equal('waiting' in handedCompleted.main, false, 'a handed held manual cell stayed waiting')
  assert.equal('alert' in handedCompleted.main, false, 'a handed held manual cell alerted')
  const handedNoEnding = factScene({ waiting: [MAIN], held: [MAIN], handed: [OWED_NODE], stranded: [OWED_NODE] })
  assert.equal('waiting' in handedNoEnding.main, false, 'a handed held manual cell without turn/end stayed waiting')
  assert.equal('alert' in handedNoEnding.main, false, 'a handed held manual cell without turn/end alerted')

  /* A running child keeps the held manual window moving (neither waiting nor alert). */
  const childBusy = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, true) }),
    events: { [MAIN]: [turnEnd(5, 'completed')] },
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    judgement: packetOf({ nodeOf: { [MAIN]: OWED_NODE }, waitingSessions: [MAIN], heldSessions: [MAIN] }),
  })
  assert.equal('waiting' in childBusy.main, false, 'a held manual cell with a live child read as waiting')
  assert.equal('alert' in childBusy.main, false, 'a held manual cell with a live child alerted')

  /* A child that already returned after the main conversation's last turn/end (with no turn/end on the
   * current round yet) is a yield waiting for wake-up, not a pause on the user or a stranded break. */
  const yieldedNoEnding = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: {
      [MAIN]: [turnEnd(5, 'completed'), said(8, undefined, 'waiting for child')],
      'c-1': [turnEnd(10, 'completed')],
    },
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    judgement: packetOf({ nodeOf: { [MAIN]: OWED_NODE }, waitingSessions: [MAIN], heldSessions: [MAIN] }),
  })
  assert.equal('waiting' in yieldedNoEnding.main, false, 'a held manual cell yielding to a returned child read as waiting')
  assert.equal('alert' in yieldedNoEnding.main, false, 'a held manual cell yielding to a returned child alerted')

  const yieldedWithoutAnyEnding = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: {
      [MAIN]: [said(8, undefined, 'waiting for child')],
      'c-1': [turnEnd(10, 'completed')],
    },
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    judgement: packetOf({ nodeOf: { [MAIN]: OWED_NODE }, waitingSessions: [MAIN], heldSessions: [MAIN] }),
  })
  assert.equal('waiting' in yieldedWithoutAnyEnding.main, false, 'a held manual cell without turn/end yielding to a returned child read as waiting')
  assert.equal('alert' in yieldedWithoutAnyEnding.main, false, 'a held manual cell without turn/end yielding to a returned child alerted')

  const strandedYieldedWithoutEnding = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
    events: {
      [MAIN]: [said(8, undefined, 'waiting for child')],
      'c-1': [turnEnd(10, 'completed')],
    },
    pipelineSessions: [MAIN],
    ownSession: MAIN,
    judgement: packetOf({ nodeOf: { [MAIN]: OWED_NODE }, heldSessions: [MAIN], strandedNodes: [OWED_NODE] }),
  })
  assert.equal('alert' in strandedYieldedWithoutEnding.main, false, 'a stranded cell without turn/end yielding to a returned child alerted')
})

test('a snapshot nothing can be read off: an empty reading, and no throw', () => {
  assert.deepEqual(readOverview({ sessions: {} }), { main: null, mainFrom: null, mainChildIds: [], children: [], legs: [], hiddenChildren: 0 })
  assert.deepEqual(readOverview({ sessions: { ids: 'nonsense', byId: 5 } }), { main: null, mainFrom: null, mainChildIds: [], children: [], legs: [], hiddenChildren: 0 })
  assert.deepEqual(
    readOverview({ sessions: snapshot(['x'], { x: { retainedBy: 'nonsense' } }) }),
    { main: null, mainFrom: null, mainChildIds: [], children: [], legs: [], hiddenChildren: 0 },
  )
})
