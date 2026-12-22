/* The session-status seam and the celebration judgment: the two duck-typed roads onto DSH's table,
 * the fold that serves them as one face, and the dedupe-gated verdict over one finished line.
 * Invariants only — the roads may be absent and read as absent, a refusal to mark stays contained,
 * and the same completion never celebrates twice however loud its reminder gets.
 *
 *   node --test tests/client-session-status.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  celebrationOf,
  createCelebrationGate,
  createSessionStatus,
  factsOfLastDone,
  foldSessionStatus,
  sessionStatusAt,
  sessionStatusSnapshotOf,
} from '../src/client/seams/session-status.ts'

const T0 = Date.parse('2026-03-10T12:00:00.000Z')
const FACTS = { key: 'c1:2026-03-10T10:00:00.000Z', sessionId: 's-1', endedAtMs: T0 }

/* ---- the roads ---- */

test('the hook road: the snapshot is read off the hook, one table to one snapshot object', () => {
  const table = new Map([['s-1', { completionUnread: true, completionFailed: false }]])
  const hook = (select) => select(table)
  const snapshot = sessionStatusSnapshotOf(hook)

  assert.equal(snapshot.readingReady, false, 'the hook carries no baseline bit, so it cannot say ready')
  assert.deepEqual(snapshot.rows.get('s-1'), { completionUnread: true, completionFailed: false })
  assert.equal(sessionStatusSnapshotOf(hook), snapshot, 'the same table folds to the same object, however often it is read')

  assert.equal(sessionStatusSnapshotOf(undefined), undefined, 'no hook is no road')
  assert.equal(sessionStatusSnapshotOf(() => 'no table here'), undefined, 'a table that cannot be read is no road')
})

test('the hook road reads a plain-record table too, and only the word true reads as true', () => {
  const snapshot = sessionStatusSnapshotOf(() => ({ 's-2': { completionUnread: 'yes', completionFailed: null } }))

  assert.deepEqual(snapshot.rows.get('s-2'), { completionUnread: false, completionFailed: false })
})

function serviceOwner(face) {
  return { get: (name) => (name === 'uiSession.sessionStatus' ? face : undefined) }
}

test('the service road: rows and baseline bit off the face, and the mark rides through', () => {
  const marks = []
  const table = new Map([['s-1', { completionUnread: false, completionFailed: false }]])
  const face = {
    getSnapshot: () => table,
    subscribe: () => () => undefined,
    mark: (id, unread) => marks.push([id, unread]),
    readingReady: { getSnapshot: () => true },
  }
  const source = sessionStatusAt(serviceOwner(face))
  const snapshot = source.getSnapshot()

  assert.equal(snapshot.readingReady, true)
  assert.deepEqual(snapshot.rows.get('s-1'), { completionUnread: false, completionFailed: false })
  source.mark('s-1', false)
  assert.deepEqual(marks, [['s-1', false]])
})

test('a service without both hands, or no service at all, is no road', () => {
  assert.equal(sessionStatusAt(serviceOwner({ getSnapshot: () => new Map() })), undefined)
  assert.equal(sessionStatusAt(serviceOwner(null)), undefined)
  assert.equal(sessionStatusAt({}), undefined)
  assert.equal(sessionStatusAt(undefined), undefined)
})

test('a refusing mark stays contained: thrown or rejected, the panel never hears it', async () => {
  const throwing = sessionStatusAt(serviceOwner({
    getSnapshot: () => new Map(),
    subscribe: () => () => undefined,
    mark: () => {
      throw new Error('not ready')
    },
    readingReady: { getSnapshot: () => false },
  }))
  throwing.mark('s-1', false)

  const rejecting = sessionStatusAt(serviceOwner({
    getSnapshot: () => new Map(),
    subscribe: () => () => undefined,
    mark: () => Promise.reject(new Error('carrier lost')),
    readingReady: { getSnapshot: () => false },
  }))
  rejecting.mark('s-1', true)
  await new Promise((resolve) => setImmediate(resolve))
})

test('subscribing rides on the service; an unsubscribe that throws is best-effort', () => {
  const face = {
    getSnapshot: () => new Map(),
    subscribe: () => () => {
      throw new Error('gone')
    },
  }
  const source = sessionStatusAt(serviceOwner(face))
  source.subscribe(() => undefined)()
})

test('the context face: the empty reading until the service lands, then one notification', () => {
  let wire = null
  const ctx = {
    inject: (names, callback) => {
      wire = callback
    },
  }
  const source = createSessionStatus(ctx)
  const heard = []
  const cancel = source.subscribe(() => heard.push(1))

  assert.equal(source.readingReady(), false, 'no service yet: the baseline cannot have arrived')
  assert.equal(source.getSnapshot(), source.getSnapshot(), 'the empty reading is one stable object')

  const table = new Map([['s-1', { completionUnread: true, completionFailed: false }]])
  wire(serviceOwner({
    getSnapshot: () => table,
    subscribe: () => () => undefined,
    mark: () => undefined,
    readingReady: { getSnapshot: () => true },
  }))

  assert.deepEqual(heard, [1], 'a reader joined before the arrival is told once')
  assert.equal(source.readingReady(), true)
  assert.equal(source.getSnapshot().rows.get('s-1')?.completionUnread, true)
  cancel()
})

test('the context face probes the service first, and a context that never lands stays empty', () => {
  const table = new Map([['s-1', { completionUnread: true, completionFailed: false }]])
  const direct = createSessionStatus(serviceOwner({
    getSnapshot: () => table,
    subscribe: () => () => undefined,
    readingReady: { getSnapshot: () => true },
  }))
  assert.equal(direct.readingReady(), true)

  const late = createSessionStatus({ inject: () => undefined })
  assert.equal(late.getSnapshot().rows.size, 0)
  late.mark('s-1', false)
})

test('the fold: hook rows over the service road, its baseline bit and mark beneath', () => {
  const table = new Map([['s-1', { completionUnread: true, completionFailed: false }]])
  const hooked = sessionStatusSnapshotOf(() => table)

  assert.equal(foldSessionStatus(undefined, undefined), undefined, 'no road on this host')

  const hookOnly = foldSessionStatus(hooked, undefined)
  assert.equal(hookOnly.getSnapshot(), hooked)
  assert.equal(hookOnly.readingReady(), false, 'a hook alone cannot confirm the baseline')

  const store = {
    getSnapshot: () => ({ readingReady: true, rows: new Map() }),
    subscribe: () => () => undefined,
    readingReady: () => true,
    mark: () => undefined,
  }
  const folded = foldSessionStatus(hooked, store)
  const snapshot = folded.getSnapshot()
  assert.equal(snapshot.readingReady, true, 'the baseline bit comes off the service road')
  assert.equal(snapshot.rows.get('s-1')?.completionUnread, true, 'the rows come off the hook')
  assert.equal(folded.getSnapshot(), snapshot, 'one fact change, one new object — never a fresh one per read')

  let marked = null
  foldSessionStatus(hooked, { ...store, mark: (id, unread) => marked = [id, unread] }).mark('s-1', false)
  assert.deepEqual(marked, ['s-1', false])
})

/* ---- the facts ---- */

test('the facts: one identity per line-and-moment pair, none without both', () => {
  const at = new Date('2026-03-10T10:00:00.000Z')
  assert.deepEqual(factsOfLastDone({ cycleId: 'c1', endedAt: at, lastNodeSessionId: 's-9' }), {
    key: `c1:${at.toISOString()}`,
    sessionId: 's-9',
    endedAtMs: at.getTime(),
  })

  assert.equal(factsOfLastDone({ cycleId: 'c1', endedAt: null, lastNodeSessionId: 's-9' }).key, null)
  assert.equal(factsOfLastDone({ cycleId: '', endedAt: at, lastNodeSessionId: 's-9' }).key, null, 'a line without an id has no identity')
  assert.equal(factsOfLastDone({ cycleId: 'c1', endedAt: null, lastNodeSessionId: undefined }).sessionId, undefined)
})

/* ---- the judgment ---- */

function statusOf(row, ready = true) {
  return {
    readingReady: ready,
    rows: row === undefined ? new Map() : new Map([['s-1', row]]),
  }
}

test('dsh road: unread, not failed, baseline ready, memory clean — it celebrates', () => {
  assert.deepEqual(
    celebrationOf({ facts: FACTS, status: statusOf({ completionUnread: true, completionFailed: false }) }, () => false),
    { celebrate: true, sessionId: 's-1', key: FACTS.key },
  )
})

test('dsh road stands down: not unread, failed, baseline not ready, or the row missing', () => {
  const no = (input) => celebrationOf(input, () => false).celebrate

  assert.equal(no({ facts: FACTS, status: statusOf({ completionUnread: false, completionFailed: false }) }), false)
  assert.equal(no({ facts: FACTS, status: statusOf({ completionUnread: true, completionFailed: true }) }), false, 'a failed completion is no celebration')
  assert.equal(no({ facts: FACTS, status: statusOf({ completionUnread: true, completionFailed: false }, false) }), false)
  assert.equal(no({ facts: FACTS, status: statusOf(undefined) }), false)
})

test('a completion already celebrated answers no again, however loud its reminder is', () => {
  assert.equal(
    celebrationOf({ facts: FACTS, status: statusOf({ completionUnread: true, completionFailed: false }) }, () => true).celebrate,
    false,
    'a follow-up question relights the dot, not the banner',
  )
})

test('facts without an identity or a session never celebrate, on either road', () => {
  const noKey = { key: null, sessionId: 's-1', endedAtMs: T0 }
  const noSession = { key: FACTS.key, sessionId: undefined, endedAtMs: T0 }
  const dsh = statusOf({ completionUnread: true, completionFailed: false })

  assert.equal(celebrationOf({ facts: noKey, status: dsh }, () => false).celebrate, false)
  assert.equal(celebrationOf({ facts: noSession, status: dsh }, () => false).celebrate, false)
  assert.equal(celebrationOf({ facts: noSession, knownSessions: new Set(['s-9']) }, () => false).celebrate, false)
})

test('fallback road: a session this host knows, finished after the baseline, uncelebrated', () => {
  assert.deepEqual(
    celebrationOf({ facts: FACTS, knownSessions: new Set(['s-1']), baselineAt: T0 - 1000 }, () => false),
    { celebrate: true, sessionId: 's-1', key: FACTS.key },
  )
})

test('fallback road stands down: unknown session, or a completion not after the baseline', () => {
  const no = (input) => celebrationOf(input, () => false).celebrate

  assert.equal(no({ facts: FACTS, knownSessions: new Set(['s-9']), baselineAt: T0 - 1000 }), false)
  assert.equal(no({ facts: FACTS, knownSessions: new Set(['s-1']), baselineAt: T0 }), false, 'the baseline itself is not after the baseline')
  assert.equal(no({ facts: { ...FACTS, endedAtMs: null }, knownSessions: new Set(['s-1']) }), false)
  assert.equal(no({ facts: FACTS }), false, 'no sessions known at all: nothing to fall back on')
})

test('a standing table selects the host road even when it answers no; absence opens the fallback', () => {
  const no = (input) => celebrationOf(input, () => false).celebrate

  assert.equal(
    no({ facts: FACTS, status: statusOf(undefined, false), knownSessions: new Set(['s-1']), baselineAt: T0 - 1000 }),
    false,
    'a table without its baseline yet answers for itself',
  )
})

/* ---- the gate ---- */

/** Swap the browser store for one test's own, restored whatever the case does. */
function withLocalStorage(value, run) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    value,
    writable: true,
    configurable: true,
    enumerable: descriptor?.enumerable ?? true,
  })
  try {
    run()
  } finally {
    if (descriptor === undefined) delete globalThis.localStorage
    else Object.defineProperty(globalThis, 'localStorage', descriptor)
  }
}

function fakeStore() {
  const cells = new Map()
  return {
    cells,
    getItem: (key) => (cells.has(key) ? cells.get(key) : null),
    setItem: (key, value) => {
      cells.set(key, String(value))
    },
    removeItem: (key) => {
      cells.delete(key)
    },
  }
}

test('the gate remembers through the browser store, one workspace to a ledger', () => {
  withLocalStorage(fakeStore(), () => {
    const early = createCelebrationGate('ws-a', () => 1000)
    const late = createCelebrationGate('ws-a', () => 5000)
    const other = createCelebrationGate('ws-b', () => 7000)

    assert.equal(late.baselineAt, 1000, 'the baseline is the first-recorded moment, kept across gates')
    assert.equal(other.baselineAt, 7000, 'another workspace records its own')

    const input = { facts: { key: 'c1:t', sessionId: 's-1', endedAtMs: 2000 }, knownSessions: new Set(['s-1']) }
    assert.equal(late.judge(input).celebrate, true, '2000 is after this workspace\'s 1000')
    late.mark('c1:t')
    assert.equal(early.judge(input).celebrate, false, 'the memory is shared within the workspace')

    const otherInput = { facts: { key: 'c1:t', sessionId: 's-1', endedAtMs: 8000 }, knownSessions: new Set(['s-1']) }
    assert.equal(other.judge(otherInput).celebrate, true, 'and isolated across workspaces')
  })
})

test('no store: one gate\'s own set is all there is, and this page\'s start is the baseline', () => {
  withLocalStorage(undefined, () => {
    const first = createCelebrationGate('ws-a', () => 1000)
    const second = createCelebrationGate('ws-a', () => 2000)

    assert.equal(second.baselineAt, 2000, 'nothing persists: each gate records its own start')

    const input = { facts: { key: 'c1:t', sessionId: 's-1', endedAtMs: 5000 }, knownSessions: new Set(['s-1']) }
    first.mark('c1:t')
    assert.equal(first.judge(input).celebrate, false, 'this gate remembers within the page')
    assert.equal(second.judge(input).celebrate, true, 'another gate does not inherit the memory')
  })
})

test('a store that refuses to be asked reads as no store, and the gate still answers in memory', () => {
  withLocalStorage(null, () => {
    const gate = createCelebrationGate('ws-a', () => 1000)
    const input = { facts: { key: 'c1:t', sessionId: 's-1', endedAtMs: 5000 }, knownSessions: new Set(['s-1']) }
    gate.mark('c1:t')
    assert.equal(gate.judge(input).celebrate, false)
  })
})

test('a ledger written over as garbage reads as fresh: the gate re-records its baseline', () => {
  const store = fakeStore()
  store.cells.set('dsh-superworker.celebration.ws-a', '{oops')
  withLocalStorage(store, () => {
    const gate = createCelebrationGate('ws-a', () => 3000)
    assert.equal(gate.baselineAt, 3000)
    assert.equal(store.cells.get('dsh-superworker.celebration.ws-a'), JSON.stringify({ baseline: 3000, keys: [] }))
  })
})

test('the full state machine: celebrate once, hold through a relit reminder, release on a rerun', () => {
  withLocalStorage(fakeStore(), () => {
    const gate = createCelebrationGate('ws-a', () => 1000)
    const status = statusOf({ completionUnread: true, completionFailed: false })
    const first = { key: 'c1:2026-03-10T10:00:00.000Z', sessionId: 's-1', endedAtMs: 2000 }

    const verdict = gate.judge({ facts: first, status })
    assert.deepEqual(verdict, { celebrate: true, sessionId: 's-1', key: first.key })
    gate.mark(verdict.key)

    assert.equal(gate.judge({ facts: first, status }).celebrate, false, 'the same completion relit: no second banner')

    const rerun = { key: 'c1:2026-03-10T11:00:00.000Z', sessionId: 's-1', endedAtMs: 3000 }
    assert.equal(gate.judge({ facts: rerun, status }).celebrate, true, 'a rerun\'s new moment is a new completion')
  })
})
