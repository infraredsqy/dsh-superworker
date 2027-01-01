/* The session notes reading: which file counts as a note, which cell it belongs to, and which
 * session to look at when a cell opened several.
 *
 * Session notes are another input of the model layer: the host half carries that directory back
 * verbatim, and which session to surface to the reader is judged here.
 *
 * A note answers two separate questions and the two are never substituted for each other: `run`
 * names the session that works the cell, `discussion` the conversation it was born in.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bornInSessionOf, readRelayFaultsMap, readRunHosts, readSessions, runHostOf, runSessionOf, strandedCycleOf } from '../src/model/index.ts'
import { momentTextOrder } from '../src/model/fields.ts'

test('the working session is the run entry, whatever the discussion says and whenever it happened', () => {
  assert.equal(runSessionOf({
    discussion: [{ session: 'session-talk', host: 'dsh', at: '2026-10-16T18:21:28Z' }],
    run: [{ session: 'session-run', host: 'dsh', at: '2026-10-18T17:59:44Z' }],
  }), 'session-run')

  /* The case this file exists for: a later discussion must not win the working session. That
     conversation is the one the cell was created in, and it belongs to whoever started it. */
  assert.equal(runSessionOf({
    discussion: [{ session: 'session-talk', at: '2026-10-19T01:00:00Z' }],
    run: [{ session: 'session-run', at: '2026-10-18T17:59:44Z' }],
  }), 'session-run')
})

test('a cell nobody was dispatched to has no working session — a birthplace is not one', () => {
  /* The shape of a cell that was prepared and never started: the note names only the conversation
     that created it, and the run list is empty. */
  const neverStarted = {
    v: 1,
    discussion: [{ session: 'session-created-me', host: 'dsh', at: '2026-11-19T21:13:15Z' }],
    run: [],
  }
  assert.equal(runSessionOf(neverStarted), undefined)
  assert.equal(bornInSessionOf(neverStarted), 'session-created-me')
})

test('the birthplace is the discussion entry, and the two readings never trade places', () => {
  const both = {
    discussion: [{ session: 'session-talk', at: '2026-10-19T01:00:00Z' }],
    run: [{ session: 'session-run', at: '2026-10-18T17:59:44Z' }],
  }
  assert.equal(bornInSessionOf(both), 'session-talk')
  assert.equal(runSessionOf(both), 'session-run')
  assert.equal(runSessionOf({ discussion: [{ session: 'session-talk' }] }), undefined)
  assert.equal(bornInSessionOf({ run: [{ session: 'session-run' }] }), undefined)
})

test('several of one kind opened: the one with the latest moment wins', () => {
  assert.equal(runSessionOf({
    run: [
      { session: 'session-first', at: '2026-10-17T00:00:00Z' },
      { session: 'session-again', at: '2026-10-18T00:00:00Z' },
    ],
  }), 'session-again')
})

test('an unreadable one resolves nothing and does not throw', () => {
  assert.equal(runSessionOf({ run: [{ host: 'dsh' }] }), undefined)
  assert.equal(runSessionOf({ run: [{ session: '' }] }), undefined)
  assert.equal(runSessionOf({ run: 'a string of stuff' }), undefined)
  assert.equal(runSessionOf('a note is not a record'), undefined)
  assert.equal(runSessionOf(undefined), undefined)
})

test('a layer of notes read into a reading: the file name minus its suffix is the node id, a wrong suffix is not a note', () => {
  const out = readSessions({
    'n-1.json': JSON.stringify({ run: [{ session: 'session-7' }] }),
    'n-2.json': JSON.stringify({ discussion: [{ session: 'session-talk' }] }),
    'readme.md': JSON.stringify({ run: [{ session: 'session-md' }] }),
    '.json': JSON.stringify({ run: [{ session: 'session-bare' }] }),
  })

  /* `n-2` is absent on purpose: it was created in `session-talk` and never dispatched, so it has no
     working session and earns no window. */
  assert.deepEqual(out, { 'n-1': 'session-7' })
})

test('an unparsable one: that cell is skipped, the rest read on', () => {
  const out = readSessions({
    'n-1.json': 'this is not readable JSON text',
    'n-2.json': JSON.stringify({ run: [{ host: 'dsh' }] }),
    'n-3.json': JSON.stringify({ run: [{ session: 'session-3' }] }),
  })

  assert.deepEqual(out, { 'n-3': 'session-3' })
})

test('a layer with no note at all: an empty one comes back', () => {
  assert.deepEqual(readSessions({}), {})
})

/* ---- the platform a round ran on: the winning run entry's own host --------- */

test('the host travels with the winning entry: session and platform come from one row, never two', () => {
  const note = {
    discussion: [{ session: 'session-talk', host: 'antigravity', at: '2026-10-19T01:00:00Z' }],
    run: [{ session: 'session-run', host: 'antigravity', at: '2026-10-18T17:59:44Z' }],
  }
  assert.equal(runSessionOf(note), 'session-run')
  assert.equal(runHostOf(note), 'antigravity')
})

test('the discussion\'s host is not the work\'s platform, and a run without one stays unknown', () => {
  /* The note was created in a conversation on another platform; the cell itself was never
     dispatched. No platform may be borrowed from the birthplace. */
  const neverStarted = {
    v: 1,
    discussion: [{ session: 'session-created-me', host: 'codex', at: '2026-11-19T21:13:15Z' }],
    run: [],
  }
  assert.equal(runHostOf(neverStarted), undefined)

  /* A word naming nothing (blank) is no word: unknown, not the driving host. */
  assert.equal(runHostOf({ run: [{ session: 'session-run', host: '   ' }] }), undefined)
  assert.equal(runHostOf({ run: [{ session: 'session-run' }] }), undefined)
  assert.equal(runHostOf({ run: [{ session: 'session-run', host: 7 }] }), undefined)
})

test('a retry opens a later round: the latest entry answers for the work now, session and host together', () => {
  /* First round ran here; the retry was dispatched to another platform and opened a later
     session. The retry's row is the winning one, so its host is the one that answers — the
     earlier row's word never rides along as history pretending to be current. */
  const note = {
    v: 1,
    discussion: [],
    run: [
      { session: 'session-first', host: 'dsh', at: '2026-10-17T00:00:00Z' },
      { session: 'session-retry', host: 'antigravity', at: '2026-10-18T00:00:00Z' },
    ],
  }
  assert.equal(runSessionOf(note), 'session-retry')
  assert.equal(runHostOf(note), 'antigravity')
})

test('readRunHosts reads the layer like readSessions does: one node per file, unparsable skipped, absent host absent', () => {
  const out = readRunHosts({
    'n-1.json': JSON.stringify({ run: [{ session: 's-1', host: 'dsh' }] }),
    'n-2.json': JSON.stringify({ run: [{ session: 's-2' }] }),
    'n-3.json': JSON.stringify({ discussion: [{ session: 's-3', host: 'codex' }] }),
    'n-4.json': 'not json',
  })
  assert.deepEqual(out, { 'n-1': 'dsh' })
})

test('the host word is the record\'s own: no case folding, no trimming into a brand', () => {
  /* Folding a spelling into a brand is the display's judgment, made on the viewer's side; the
     reading carries the word so the two judgments can never drift apart unnoticed. */
  assert.equal(runHostOf({ run: [{ session: 's-1', host: 'DSH' }] }), 'DSH')
  assert.equal(runHostOf({ run: [{ session: 's-1', host: 'somewhere-else' }] }), 'somewhere-else')
})

/* ---- the stranded dispatch: claim on disk, session gone ------------------ */

const heldNode = { id: 'n-1', running: true }

/** The conversations this machine's own list holds: the sessions its own dispatches opened. */
const ours = new Set(['session-7'])

test('claim on disk, session gone: this cell is stranded, and the cycle the claim names comes back', () => {
  const claims = { 'n-1': 'c-1' }
  const sessions = { 'n-1': 'session-7' }
  const alive = new Set(['session-other'])

  assert.equal(strandedCycleOf(heldNode, claims, sessions, alive, ours), 'c-1')
})

test('the session is alive: not stranded', () => {
  const alive = new Set(['session-7'])

  assert.equal(strandedCycleOf(heldNode, { 'n-1': 'c-1' }, { 'n-1': 'session-7' }, alive, ours), null)
})

test('no claim: not stranded — claims are the gate of this reading', () => {
  const alive = new Set([])

  assert.equal(strandedCycleOf(heldNode, {}, { 'n-1': 'session-7' }, alive, ours), null)
  assert.equal(strandedCycleOf(heldNode, { 'n-1': '' }, { 'n-1': 'session-7' }, alive, ours), null)
})

test('the note gives no session identity: "gone" cannot be judged, so not stranded', () => {
  const alive = new Set([])

  assert.equal(strandedCycleOf(heldNode, { 'n-1': 'c-1' }, {}, alive, ours), null)
  assert.equal(strandedCycleOf(heldNode, { 'n-1': 'c-1' }, { 'n-1': 'session-7' }, null, ours), null)
})

test('a session this machine holds no row for: not this host\'s claim to judge, so not stranded', () => {
  /* The shared workspace: the claim is on the file tree both machines read, the session belongs to
   * the other one, and this host's roster lists only its own agents. */
  const alive = new Set(['session-other'])

  assert.equal(strandedCycleOf(heldNode, { 'n-1': 'c-1' }, { 'n-1': 'session-7' }, alive, new Set([])), null)
  assert.equal(strandedCycleOf(heldNode, { 'n-1': 'c-1' }, { 'n-1': 'session-7' }, alive, new Set(['session-9'])), null)
})

test('the cell is in no cycle\'s hands: even with claim and note present it is not stranded — a settled cell always carries both', () => {
  const done = { id: 'n-1', running: false }
  const alive = new Set([])

  assert.equal(strandedCycleOf(done, { 'n-1': 'c-1' }, { 'n-1': 'session-7' }, alive, ours), null)
})

/* ---- the background relay faults: per node, latest only, stale readings held back ----------- */

test('relay faults: parsed per node verbatim, malformed skipped, and stale states held back', () => {
  const alive = JSON.stringify({
    v: 1,
    node: 'n-1',
    cycle: 'c-1',
    code: 'host-offline',
    detail: 'dsh-offline: no live door',
    source: 'relay',
    host: 'dsh',
    count: 2,
    at: '2026-12-16T06:22:06Z',
  })
  const raw = {
    'n-1.json': alive,
    'n-2.json': JSON.stringify({ v: 1, node: 'n-2', cycle: 'c-1', code: 'dispatch-refused', source: 'relay', count: 1, at: '2026-12-16T06:22:06Z' }),
    'n-3.json': JSON.stringify({ v: 1, node: 'n-3', cycle: 'c-1', code: 'host-auth-failed', source: 'relay', count: 1, at: '2026-12-16T06:22:06Z' }),
    'broken.json': 'not json',
    'readme.txt': alive,
  }
  const nodes = [
    { id: 'n-1', state: 'todo', running: false },
    { id: 'n-2', state: 'completed', running: false },
    { id: 'n-3', state: 'todo', running: true },
  ]

  const out = readRelayFaultsMap(raw, nodes)
  assert.deepEqual(Object.keys(out), ['n-1'])
  assert.equal(out['n-1'].code, 'host-offline')
  assert.equal(out['n-1'].detail, 'dsh-offline: no live door')
  assert.equal(out['n-1'].count, 2)
  assert.equal(out['n-1'].host, 'dsh')
  assert.equal(out['n-1'].at.toISOString(), '2026-12-16T06:22:06.000Z')

  /* A running node keeps its fault only when its dispatch is stranded; a completed node's fault is history. */
  const stranded = readRelayFaultsMap(raw, nodes, { 'n-3': 'c-1' })
  assert.deepEqual(Object.keys(stranded).sort(), ['n-1', 'n-3'])
})

test('the same moment spelled two ways does not sort by text: the truly later entry wins', () => {
  /* One record writes two shapes of moment text, and the shapes sort against each other by
   * accident: millisecond digits make the truly later entry sort *below* the earlier one, so a
   * direct text compare picks the wrong session. */
  assert.equal(runSessionOf({
    run: [
      { session: 'session-late', at: '2026-10-18T12:00:00.500Z' },
      { session: 'session-early', at: '2026-10-18T12:00:00Z' },
    ],
  }), 'session-late')

  /* An offset spelled into the text tells the same lie: its local clock reads later while its
   * instant is four hours earlier. */
  assert.equal(runSessionOf({
    run: [
      { session: 'session-offset', at: '2026-10-19T01:00:00+09:00' },
      { session: 'session-real', at: '2026-10-18T20:00:00Z' },
    ],
  }), 'session-real')
})

test('a parseable moment always beats unparseable text regardless of order', () => {
  assert.equal(runSessionOf({
    run: [
      { session: 'session-weird', at: 'yesterday' },
      { session: 'session-real', at: '2026-10-18T12:00:00Z' },
    ],
  }), 'session-real')

  assert.equal(runSessionOf({
    run: [
      { session: 'session-real', at: '2026-10-18T12:00:00Z' },
      { session: 'session-weird', at: 'yesterday' },
    ],
  }), 'session-real')
})

test('a moment text neither side parses falls back to the texts\' own order', () => {
  assert.equal(runSessionOf({
    run: [
      { session: 'session-later-text', at: 'yesterday' },
      { session: 'session-earlier-text', at: 'tomorrow' },
    ],
  }), 'session-later-text')

  assert.equal(runSessionOf({
    run: [
      { session: 'session-earlier-text', at: 'tomorrow' },
      { session: 'session-later-text', at: 'yesterday' },
    ],
  }), 'session-later-text')
})

test('momentTextOrder is transitive when mixing offset, UTC, and unparseable texts', () => {
  const a = '2026-10-19T01:00:00+09:00'
  const b = '2026-10-18T20:00:00Z'
  const c = '2026-10-18T99:00:00Z'

  assert.ok(momentTextOrder(c, a) < 0, 'unparseable c ranks below parseable a')
  assert.ok(momentTextOrder(a, b) < 0, 'earlier instant a ranks below later instant b')
  assert.ok(momentTextOrder(c, b) < 0, 'unparseable c ranks below parseable b')

  assert.ok(momentTextOrder(a, c) > 0)
  assert.ok(momentTextOrder(b, a) > 0)
  assert.ok(momentTextOrder(b, c) > 0)
  assert.equal(momentTextOrder(c, c), 0)
  assert.equal(momentTextOrder(a, a), 0)
})
