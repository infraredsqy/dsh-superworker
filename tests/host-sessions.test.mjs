/* The host-half hand that carries session notes back: locks in "that directory comes back verbatim".
 *
 * Which file counts as a note, which cell it belongs to, which session to look at when a cell
 * opened several — those are reading-level judgments, not this layer's (the model layer has its
 * own unit tests). What this layer must honor: every file comes back verbatim (no extension
 * filtering, no name stripping), an unreadable one is skipped, and a missing directory yields an
 * empty set.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { absentError, fakeWorkspaceFiles } from './helpers/workspace-files-port.mjs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readClaims, readNodeConfigScan, readNodeConfigs, readRelayFaultsRaw, readSessionNotes, readSessionSide, readTickets } from '../src/host/sessions.ts'
import { noteOpenedSession } from '../src/host/session-note.ts'

/** This file's own cases on top of the shared stand-in: the whole layer absent from the workspace,
 * and files listed but unreadable (plus a directory entry nothing should try to carry over). */
function fakePort(files, { absent = false, refuse = false, phantom = [] } = {}) {
  const port = fakeWorkspaceFiles(files)
  return {
    async list(scope, path) {
      if (absent) throw absentError(path)
      if (refuse) throw new Error(`listing ${path} refused`)
      const listing = await port.list(scope, path)
      return {
        ...listing,
        entries: [
          ...listing.entries,
          ...phantom.map((name) => ({ name, type: 'file' })),
          { name: 'notes', type: 'directory' },
        ],
      }
    },
    read: port.read,
  }
}

const scope = { sessionId: 's1', workspaceRoot: 'C:\\ws' }
const signal = new AbortController().signal

test('One directory carried back as it is: every file there, names and contents unchanged', async () => {
  const note = JSON.stringify({ node: 'n-1', v: 1, run: [{ session: 'session-7', at: '2026-10-18T00:00:00Z' }] })
  const port = fakePort({
    '.superworker/meta/sessions/n-1.json': note,
    '.superworker/meta/sessions/a-note-jotted-down.txt': 'copied as is even though it is not JSON',
  })
  const reading = await readSessionNotes(port, scope, signal)

  assert.equal(reading.state, 'read')
  assert.equal(reading.recordPath, '.superworker/meta/sessions')
  assert.equal(reading.workspaceRoot, 'C:\\ws')
  assert.deepEqual(reading.notes, { 'n-1.json': note, 'a-note-jotted-down.txt': 'copied as is even though it is not JSON' })
})

test('The unreadable one is skipped, the rest carry over; a directory entry is not carried', async () => {
  const port = fakePort({
    '.superworker/meta/sessions/n-1.json': '{"run": []}',
  }, { phantom: ['ghost.json'] })
  const reading = await readSessionNotes(port, scope, signal)

  assert.equal(reading.state, 'read')
  assert.deepEqual(reading.notes, { 'n-1.json': '{"run": []}' })
})

test('That directory absent (another machine, a fresh clone of the record): empty comes back', async () => {
  const port = fakePort({}, { absent: true })
  const reading = await readSessionNotes(port, scope, signal)

  assert.equal(reading.state, 'missing')
  assert.deepEqual(reading.notes, {})
})

/* ---- the dispatch claims: which cell carries a `started` marker ----------- */

test('The claims layer: cells carrying a started marker come in, the value being the line the cell sits on', async () => {
  const port = fakePort({
    '.superworker/meta/launch/c-1/n-1/prompt.txt': '/sw-conduct n-1 [pipeline]\n',
    '.superworker/meta/launch/c-1/n-1/started': '4242 started 2026-10-18T00:00:00Z\n',
    '.superworker/meta/launch/c-2/n-2/prompt.txt': '/sw-conduct n-2 [pipeline]\n',
  })
  const claims = await readClaims(port, scope, signal)

  assert.deepEqual(claims, { 'n-1': 'c-1' })
})

test('The claims layer absent (never a dispatch): empty comes back, no throw', async () => {
  const port = fakePort({})
  const claims = await readClaims(port, scope, signal)

  assert.deepEqual(claims, {})
})

test('The claims layer refuses as a whole (not absent): same discipline as notes, a failure that is not absence rides up', async () => {
  const port = fakePort({}, { refuse: true })
  await assert.rejects(() => readClaims(port, scope, signal), { message: /refused/u })
})

/* ---- the handoff tickets: which cell handed a verdict in ------------------- */

test('The tickets layer: a cell whose ticket states a verdict comes in, valued by that verdict word', async () => {
  const port = fakePort({
    '.superworker/signals/c-1/n-1.json': JSON.stringify({ cycle: 'c-1', node: 'n-1', status: 'completed', summary: 'done' }),
    '.superworker/signals/c-1/n-2.json': JSON.stringify({ cycle: 'c-1', node: 'n-2', status: 'stopped', summary: 'gave up' }),
  })
  const tickets = await readTickets(port, scope, signal)

  assert.deepEqual(tickets, { 'n-1': 'completed', 'n-2': 'stopped' })
})

test('A ticket still pending hands nothing in: the re-run mark is dropped, not carried as a verdict', async () => {
  /* The engine's own settle gate refuses a `pending` ticket, so reading one as handed in would paint a
   * step that never delivered as finished — the inverse of the bug this whole reading exists for. */
  const port = fakePort({
    '.superworker/signals/c-1/n-1.json': JSON.stringify({ cycle: 'c-1', node: 'n-1', status: 'pending' }),
    '.superworker/signals/c-1/n-2.json': JSON.stringify({ cycle: 'c-1', node: 'n-2', status: 'completed' }),
  })
  const tickets = await readTickets(port, scope, signal)

  assert.deepEqual(tickets, { 'n-2': 'completed' })
})

test('A ticket that says nothing usable is dropped: unparsable, not an object, no status, an empty one', async () => {
  const port = fakePort({
    '.superworker/signals/c-1/broken.json': 'not json at all',
    '.superworker/signals/c-1/list.json': '[1, 2, 3]',
    '.superworker/signals/c-1/nostatus.json': JSON.stringify({ cycle: 'c-1', node: 'n' }),
    '.superworker/signals/c-1/blank.json': JSON.stringify({ status: '' }),
    '.superworker/signals/c-1/real.json': JSON.stringify({ status: 'completed' }),
  })
  const tickets = await readTickets(port, scope, signal)

  assert.deepEqual(tickets, { real: 'completed' })
})

test('The tickets layer absent (no line was ever worked here): empty comes back, no throw', async () => {
  const port = fakePort({})
  assert.deepEqual(await readTickets(port, scope, signal), {})
})

test('The tickets layer refuses as a whole (not absent): the failure rides up, never read as "nothing handed in"', async () => {
  /* The distinction the whole reading leans on: a layer nobody could read is not a row of cells that
   * handed nothing in, and quietly answering "no tickets" would paint every delivered step as a break. */
  const port = fakePort({}, { refuse: true })
  await assert.rejects(() => readTickets(port, scope, signal), { message: /refused/u })
})

/* ---- the background relay faults: per node, the latest snapshot ----------- */

test('The relay-faults layer: per-node JSON comes back verbatim; absent yields empty; a refusal rides up', async () => {
  const fault = JSON.stringify({ v: 1, node: 'n-1', cycle: 'c-1', code: 'host-offline', source: 'relay', count: 1, at: '2026-12-16T06:22:06Z' })
  const port = fakePort({
    '.superworker/meta/relay-faults/n-1.json': fault,
    '.superworker/meta/relay-faults/readme.txt': 'not a fault file',
  })
  assert.deepEqual(await readRelayFaultsRaw(port, scope, signal), { 'n-1.json': fault })
  assert.deepEqual(await readRelayFaultsRaw(fakePort({}, { absent: true }), scope, signal), {})
  await assert.rejects(() => readRelayFaultsRaw(fakePort({}, { refuse: true }), scope, signal), { message: /refused/u })
})

test('readNodeConfigs returns only sorted node ids with non-empty JSON object config.json', async () => {
  const port = fakePort({
    '.superworker/nodes/n-b/config.json': JSON.stringify({ file_split: 'off' }),
    '.superworker/nodes/n-a/config.json': JSON.stringify({ host: 'antigravity' }),
    '.superworker/nodes/n-empty/config.json': '{}',
    '.superworker/nodes/n-array/config.json': '[]',
    '.superworker/nodes/n-bad/config.json': '{not-json',
    '.superworker/nodes/n-spec/spec.md': '# spec only',
  })
  assert.deepEqual(await readNodeConfigs(port, scope, signal), ['n-a', 'n-b'])
  assert.deepEqual(await readNodeConfigs(fakePort({}, { absent: true }), scope, signal), [])
  await assert.rejects(() => readNodeConfigs(fakePort({}, { refuse: true }), scope, signal), { message: /refused/u })
})

test('readNodeConfigScan keeps every listed config file in presence, including the ones it cannot read', async () => {
  const port = fakePort({
    '.superworker/nodes/n-b/config.json': JSON.stringify({ file_split: 'off' }),
    '.superworker/nodes/n-a/config.json': JSON.stringify({ host: 'antigravity' }),
    '.superworker/nodes/n-empty/config.json': '{}',
    '.superworker/nodes/n-array/config.json': '[]',
    '.superworker/nodes/n-bad/config.json': '{not-json',
    '.superworker/nodes/n-spec/spec.md': '# spec only',
  })
  const scan = await readNodeConfigScan(port, scope, signal)
  assert.deepEqual([...scan.overrides].sort(), ['n-a', 'n-b'])
  assert.deepEqual(scan.presence, {
    'n-a': 'present', 'n-b': 'present', 'n-bad': 'present', 'n-array': 'present', 'n-empty': 'present',
  })
  assert.deepEqual(await readNodeConfigScan(fakePort({}, { absent: true }), scope, signal), { overrides: [], presence: {} })
})

test('a node directory that cannot be listed leaves its config presence unknown, never absent', async () => {
  const port = fakePort({
    '.superworker/nodes/n-ok/config.json': JSON.stringify({ host: 'dsh' }),
    '.superworker/nodes/n-hidden/config.json': JSON.stringify({ host: 'codex' }),
  })
  const flaky = {
    list: async (scope, path, signal) => {
      if (path === '.superworker/nodes/n-hidden') throw new Error('listing refused')
      return port.list(scope, path, signal)
    },
    read: port.read,
  }
  const scan = await readNodeConfigScan(flaky, scope, signal)
  assert.deepEqual(scan.overrides, ['n-ok'])
  assert.deepEqual(scan.presence, { 'n-ok': 'present', 'n-hidden': 'unknown' })
})

test('the session side carries the config presence beside the readable override ids', async () => {
  const port = fakePort({
    '.superworker/nodes/n-a/config.json': JSON.stringify({ host: 'antigravity' }),
    '.superworker/nodes/n-empty/config.json': '{}',
  })
  const reading = await readSessionSide(port, scope, signal, () => null)
  assert.deepEqual(reading.nodeConfigs, ['n-a'])
  assert.deepEqual(reading.nodeConfigPresence, { 'n-a': 'present', 'n-empty': 'present' })
})

test('noteOpenedSession forwards explicit host and defaults to dsh when omitted', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-host-session-note-'))
  try {
    await noteOpenedSession(root, 'n-ag', 'sess-ag', 'antigravity')
    const agNote = JSON.parse(readFileSync(join(root, '.superworker', 'meta', 'sessions', 'n-ag.json'), 'utf8'))
    assert.equal(agNote.run[0].session, 'sess-ag')
    assert.equal(agNote.run[0].host, 'antigravity')

    await noteOpenedSession(root, 'n-dsh', 'sess-dsh')
    const dshNote = JSON.parse(readFileSync(join(root, '.superworker', 'meta', 'sessions', 'n-dsh.json'), 'utf8'))
    assert.equal(dshNote.run[0].session, 'sess-dsh')
    assert.equal(dshNote.run[0].host, 'dsh')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
