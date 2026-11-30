/* The overview tests' shared fixtures: the smallest honest shapes of the reading's inputs, the
 * judgement packet assembled one way, and the scene builders more than one section reads.
 *
 * Not a test file: the runner only picks up `*.test.mjs`, and every part here is imported.
 *
 *   node --test tests/model-overview/
 */
import { readJudgement, readOverview } from '../../src/model/index.ts'

/* ---- the inputs' smallest honest shapes ---------------------------------- */

/** The session-list snapshot: ids in arrival order, rows keyed by id. */
export function snapshot(ids, byId) {
  return { ids, byId }
}

/** The main view's row: the one whose mainView count is over zero. */
export function mainRow(id, extra = {}) {
  return { id, running: false, displayTitle: `session ${id}`, retainedBy: { mainView: 1 }, ...extra }
}

/** A child row, running unless said otherwise. */
export function childRow(id, parentId, running = true, extra = {}) {
  return { id, running, parentId, displayTitle: `child ${id}`, retainedBy: {}, ...extra }
}

/** An assistant message's event: its reasoning first, then what it said. */
export function said(time, reasoning, spoken) {
  return {
    type: 'assistant/message',
    time,
    data: {
      message: {
        content: [
          ...(reasoning === undefined ? [] : [{ type: 'reasoning', text: reasoning }]),
          ...(spoken === undefined ? [] : [{ type: 'text', text: spoken }]),
        ],
      },
    },
  }
}

/** A tool call's event, arguments spelled the way the model spells them. */
export function call(time, callId, name, args) {
  return { type: 'tool/call', time, data: { callId, name, arguments: JSON.stringify(args) } }
}

/** A tool result's event: the text it answers with, the failure identity when it failed, and the v3 activation. */
export function result(time, callId, text, error, extra = {}) {
  return {
    type: 'tool/result',
    time,
    data: {
      message: {
        toolCallId: callId,
        content: [{ type: 'text', text }],
        ...(extra.isError === undefined ? {} : { isError: extra.isError }),
      },
      ...(error === undefined ? {} : { error }),
      ...(extra.meta === undefined ? {} : { meta: extra.meta }),
    },
  }
}

/** A subagent catalog entry: the parent's own discovery fact for one child. */
export function catalog(time, data) {
  return { type: 'subagent/catalog', time, data }
}

export const MAIN = 'session-main'

/**
 * The judgement packet the reading now takes, assembled the model's way: one entry per cell, and every
 * verdict about that cell read off one honest record reading.
 *
 * The cases below were written against the shape this replaces — seven parallel name lists, most keyed
 * by session and two by node — and they keep saying the same things here: `waitingSessions` (a cell at
 * a person's gate), `deliveredSessions` / `undeliveredSessions` (a cell's work handed in or still owed),
 * `heldSessions` (a cell a line still holds), `strandedNodes` and `handedNodes` (a claim that outlived
 * its session, a ticket on disk). One helper turns those into the packet, so a case says which fact it
 * means instead of which list the fact used to ride in.
 *
 * `undeliveredSessions` is read as the exhaustive list it is when given — and as "all of it is still
 * owed" when left out: with no such list, every cell the case names stays `todo` unless
 * `deliveredSessions` says otherwise, so every session noted for a cell lands in the packet's `owed`.
 * A case that means the project's work is in says so with an **empty** list, which delivers every cell
 * it does not name. The packet has no word for "no verdict about this cell": leaving the list out is
 * not silence about delivery, it is the record's own reading of a cell still owed.
 *
 * A session the notes do not map to a cell gets none of its own: it works no cell of the record, which
 * is the `no cell of its own` branch the debt formula reads for a subagent.
 */
export function packetOf({
  nodeOf = {},
  waitingSessions,
  deliveredSessions,
  undeliveredSessions,
  heldSessions,
  strandedNodes,
  handedNodes,
} = {}) {
  const facts = {}
  const fact = (nodeId) => {
    const kept = facts[nodeId] ?? { state: 'todo', running: false, gate: null }
    facts[nodeId] = kept
    return kept
  }
  /* A cell is delivered only when a case says so: delivery is a positive word the record writes, and
     the shape this replaces had no way to claim it except by naming the cell. A case that gives
     `undeliveredSessions` — even an empty one — is saying which cells are still owed, so the cells it
     leaves out are delivered. */
  if (undeliveredSessions !== undefined) {
    for (const nodeId of new Set(Object.values(nodeOf))) fact(nodeId)
    for (const nodeId of Object.keys(facts)) facts[nodeId] = { ...facts[nodeId], state: 'completed' }
    for (const session of undeliveredSessions) fact(nodeOf[session] ?? session).state = 'todo'
  }
  for (const session of deliveredSessions ?? []) fact(nodeOf[session] ?? session).state = 'completed'
  /* The gate's kind is `manual` on purpose: the record's own "a person is owed a word" that does not
     also claim a delivery, so a case naming a gate says nothing about delivery either way. */
  for (const session of waitingSessions ?? []) {
    fact(nodeOf[session] ?? session).gate = { kind: 'manual', since: null }
  }
  for (const session of heldSessions ?? []) fact(nodeOf[session] ?? session).running = true
  const strandedMap = {}
  for (const nodeId of strandedNodes ?? []) strandedMap[nodeId] = 'cycle-1'
  const handedMap = {}
  for (const nodeId of handedNodes ?? []) handedMap[nodeId] = 'delivered'
  /* Only a session the notes map to a cell is noted for one; the cells are the record's own. */
  const notes = Object.fromEntries(Object.entries(nodeOf).map(([session, nodeId]) => [nodeId, session]))
  return readJudgement({
    sessions: notes,
    nodes: Object.fromEntries(Object.entries(facts).filter(([nodeId]) => notes[nodeId] !== undefined)),
    stranded: strandedMap,
    handed: handedMap,
    /* A session with no cell of its own can still be a leg the record owes: the packet carries it as
       `owed`, which is exactly the branch the debt formula reads for a worker. */
    owedSessions: (undeliveredSessions ?? []).filter((session) => notes[session] === undefined),
  })
}

/** The plain scene: one main session, no children. */
export function mainAlone() {
  return readOverview({ sessions: snapshot([MAIN], { [MAIN]: mainRow(MAIN) }) })
}

/**
 * The dispatch scene: the main session's own log, the children it started, and each
 * child's own log. The children are running, so all of them draw a window.
 */
export function dispatched(mainEvents, children, childEvents = {}, extra = {}) {
  const byId = { [MAIN]: mainRow(MAIN) }
  for (const id of children) byId[id] = childRow(id, MAIN)
  return readOverview({
    sessions: snapshot([MAIN, ...children], byId),
    events: { [MAIN]: mainEvents, ...childEvents },
    ...extra,
  })
}

/** One child's dispatch anchor, as the reading carries it. */
export function anchorOf(reading, id) {
  return reading.children.find((window) => window.id === id)?.dispatchCallId
}
/** The main log a child hangs off: the call, the catalogue it wrote, and the answer that names it. */
export function dispatchOf(childId, callId = 'call-1') {
  return [
    call(1, callId, 'subagent', { description: '派出去做长活', prompt: '…' }),
    catalog(2, { version: 0, childId, childCreatedAt: 2, mode: 'continuable', label: '派出去做长活' }),
    result(3, callId, `started subagent ${childId}`),
  ]
}

/** One child under the main session, finished unless said otherwise, with the main log's tail as asked. */
export function oneChild(mainTail, { running = false, capacity } = {}) {
  return readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, running) }),
    events: { [MAIN]: [...dispatchOf('c-1'), ...mainTail], 'c-1': [said(4, undefined, '它把活干完了')] },
    ...(capacity === undefined ? {} : { capacity }),
  })
}

/** One turn's end the way DSH writes it: the reason, and a cancellation's own cause under it. */
export function turnEnd(time, kind, cause) {
  return {
    type: 'turn/end',
    time,
    data: { reason: { kind, ...(cause === undefined ? {} : { reason: { kind: cause } }) } },
  }
}

/** The node the scene's main session works: the one word that makes a debt possible. */
export const OWED_NODE = 'n-owed'

/** A session the record names: its own liveness and last move, read off the list. */
export function pipelineRow(id, extra = {}) {
  return { id, running: false, displayTitle: `pipeline ${id}`, updatedAt: '2026-01-01T00:00:00.000Z', ...extra }
}
