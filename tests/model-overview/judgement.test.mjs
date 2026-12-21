/* The judgement packet: one assembly, one shape — the record's cells, gates, owed list and
 * delivery, read once for the whole panel.
 *
 *   node --test tests/model-overview/judgement.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { owedSessions, readJudgement, readOverview } from '../../src/model/index.ts'
import { MAIN, snapshot, mainRow, packetOf, OWED_NODE } from './helpers.mjs'
/* ---- the judgement packet: one assembly, one shape ------------------------
 *
 * The packet is keyed by cell, and `readJudgement` is the one place a cell's
 * verdicts are read off the record. What these cases pin is the packet's shape
 * and the two facts it must carry: which session works which cell, and which
 * sessions the record still owes.
 */

test('the packet turns the notes round once: nodeOf is keyed by session, the cells by node', () => {
  const packet = readJudgement({
    sessions: { 'n-1': 'session-a', 'n-2': 'session-b' },
    nodes: {
      'n-1': { id: 'n-1', state: 'todo', running: true, gate: null },
      'n-2': { id: 'n-2', state: 'completed', running: false, gate: null },
    },
  })
  assert.deepEqual(packet.nodeOf, { 'session-a': 'n-1', 'session-b': 'n-2' }, 'a session was not turned round to its cell')
  assert.deepEqual(packet.cells['n-1'], { waiting: false, delivered: false, held: true, handed: false, stranded: false })
  assert.deepEqual(packet.cells['n-2'], { waiting: false, delivered: true, held: false, handed: false, stranded: false })
})

test('the packet reads the gate the way the record does: a manual cell being worked owes nobody', () => {
  const packet = readJudgement({
    sessions: { 'n-checkpoint': 's-1', 'n-shelved': 's-2', 'n-manual-idle': 's-3', 'n-manual-busy': 's-4' },
    nodes: {
      'n-checkpoint': { id: 'n-checkpoint', state: 'completed', running: false, gate: { kind: 'checkpoint', since: null } },
      'n-shelved': { id: 'n-shelved', state: 'shelved', running: false, gate: { kind: 'shelved', since: null } },
      'n-manual-idle': { id: 'n-manual-idle', state: 'todo', running: false, gate: { kind: 'manual', since: null } },
      'n-manual-busy': { id: 'n-manual-busy', state: 'todo', running: true, gate: { kind: 'manual', since: null } },
    },
  })
  assert.equal(packet.cells['n-checkpoint'].waiting, true, 'a finished checkpoint lost its gate')
  assert.equal(packet.cells['n-shelved'].waiting, true, 'a shelved cell lost its gate')
  assert.equal(packet.cells['n-manual-idle'].waiting, true, 'an unstarted manual cell lost its gate')
  assert.equal(packet.cells['n-manual-idle'].manual, true, 'an unstarted manual cell lost its manual mark')
  assert.equal(packet.cells['n-manual-busy'].waiting, false, 'a manual cell a line is working was read as owed to a person')
  assert.equal(packet.cells['n-manual-busy'].manual, true, 'a held manual cell lost its manual mark')
  assert.equal('manual' in packet.cells['n-checkpoint'], false, 'a checkpoint cell gained a manual mark')
})

test('the packet carries the owed list: a cell still on the table, and a session whose cell the record let go', () => {
  const packet = readJudgement({
    sessions: { 'n-todo': 's-todo', 'n-done': 's-done', gone: 's-gone' },
    nodes: {
      'n-todo': { id: 'n-todo', state: 'todo', running: false, gate: null },
      'n-done': { id: 'n-done', state: 'completed', running: false, gate: null },
    },
  })
  /* A session noted for a cell the project no longer holds is owed: no reading can call that cell
     delivered, and reading the absence as delivery is how a leg leaves the stage owing its work. */
  assert.deepEqual([...packet.owed].sort(), ['s-gone', 's-todo'], 'the owed list lost a cell or invented one')
  assert.deepEqual(owedSessions(packet), packet.owed, 'the public reader disagreed with the packet it reads')
  assert.deepEqual(owedSessions(undefined), [], 'a caller with no packet was read as owing work')
})

test('the packet lands the whole pipeline\'s delivery on the panel\'s own conversation, once', () => {
  const everyCellDone = (panelSession) => readJudgement({
    sessions: { 'n-1': 's-leg' },
    nodes: { 'n-1': { id: 'n-1', state: 'completed', running: false, gate: null } },
    panelSession,
  })
  /* The conversation this panel reads for works no cell: it carries the verdict, because everything
     handed itself in. */
  assert.equal(everyCellDone('s-conductor').pipelineDeliveredOn, 's-conductor', 'the whole pipeline handing itself in was not landed anywhere')
  /* It works one of them: that cell already says so, and one fact is not said twice. */
  assert.equal(everyCellDone('s-leg').pipelineDeliveredOn, null, 'the delivery was said twice')
  /* Not everything is in: there is nothing to land. */
  const owed = readJudgement({
    sessions: { 'n-1': 's-leg' },
    nodes: { 'n-1': { id: 'n-1', state: 'todo', running: false, gate: null } },
    panelSession: 's-conductor',
  })
  assert.equal(owed.pipelineDeliveredOn, null, 'a pipeline still owing work read as handed in')
  /* A workspace with no cell at all: `every` over no cell is vacuously true, and a check drawn there
     would say a project handed in work it never held. Nothing is delivered, so nothing is landed. */
  const empty = readJudgement({ sessions: {}, nodes: {}, panelSession: 's-conductor' })
  assert.equal(empty.pipelineDeliveredOn, null, 'an empty workspace read as a pipeline handed in')
  const onEmpty = readOverview({
    sessions: snapshot(['s-conductor'], { 's-conductor': mainRow('s-conductor') }),
    ownSession: 's-conductor',
    judgement: empty,
  })
  assert.equal(onEmpty.main?.delivered === true, false, 'a conversation with no cell of the project wore a delivery')
})

test('the reading asks the packet and nothing else: no packet, no gate, no delivery, no debt', () => {
  /* A caller with no record side hands over no packet at all. Nothing is delivered, nothing is gated,
     nothing is held — and the window still draws its conversation, because those verdicts were always
     the record's word and the record said nothing. */
  const bare = readOverview({ sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }) })
  assert.equal(bare.main.id, MAIN, 'a reading with no judgement drew no window at all')
  assert.equal('delivered' in bare.main, false, 'a missing packet invented a delivery')
  assert.equal('waiting' in bare.main, false, 'a missing packet invented a gate')
  assert.equal('alert' in bare.main, false, 'a missing packet invented a debt')

  /* The same scene with the packet: the one cell's word is what the window wears. */
  const judged = readOverview({
    sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }),
    judgement: packetOf({ nodeOf: { [MAIN]: OWED_NODE }, waitingSessions: [MAIN] }),
  })
  assert.equal(judged.main.waiting, true, 'the packet\'s gate did not reach the window')
  assert.equal('delivered' in judged.main, false, 'a gated window was also drawn as handed in')
})
