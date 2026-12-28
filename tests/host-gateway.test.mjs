/* The host-half remote port: locks in "whether DSH's gateway recognizes these endpoints".
 *
 * The judge sits on the gateway side: endpoints are recognized via the class's markers and
 * parameter names are sliced out of method source code. So a few seemingly unrelated details can
 * make an endpoint uncallsable in a real deployment (a parameter with a default value, a trailing
 * comma in the parameter list) — defects that pass locally and only surface on a real gateway.
 * That is why they deserve a test case standing guard.
 *
 * The gateway and registry are optional dev dependencies: skip when absent, call every endpoint
 * one by one when present.
 *
 *   node --test tests/
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { RecordsPump } from '../src/host/pump.ts'
import { declaredKnobs } from '../src/host/project-config.ts'
import { recordPluginEvent, starterPresetStanding } from 'superworker-core'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { aliasOf, diskPort } from './helpers/disk-port.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { layRecordTree } from './helpers/record-layout.mjs'
import { sharedOnce, tempRoot, withStage } from './helpers/stage.mjs'
import { configOnDisk, project } from './helpers/superworker-project.mjs'
import { fakeWorkspaceFiles, hostWorkspaceFiles } from './helpers/workspace-files-port.mjs'
import { flush, until } from './helpers/wait.mjs'
import { pinHome } from './helpers/env.mjs'

/* One machine layer for this file: the settings endpoint reads the global layer, which lives in the
 * home directory — `SUPERWORKER_HOME_DIR` is the engine's own switch for it, so this case never reads (or is
 * steered by) the developer's own home. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-gateway-home-')
after(pinned.restore)

/** Every endpoint, matching the table in `gateway.ts`. */
const ENDPOINTS = [
  'read',
  'addInstruction',
  'archiveInstruction',
  'reviveInstruction',
  'removeInstruction',
  'readConfig',
  'setConfig',
  'readSessions',
  'openNodeSession',
  'advanceCycle',
  'retryNode',
  'consultMigration',
  'consultRoute',
  'consultConduct',
  'consultUnassigned',
  'consultInit',
]

const wired = await Promise.all([
  import('@deepseek-ai/cordis').then(() => true, () => false),
  import('@deepseek-ai/dsh-api-gateway').then(() => true, () => false),
  import('@deepseek-ai/dsh-typert-registry').then(() => true, () => false),
]).then((flags) => flags.every(Boolean))

/* The shipped plugins' own declaration table is static for the whole file: read it once. */
const knobsDeclared = declaredKnobs()

/** Build a minimal record: a little content in each of the four files, enough for a reading to pick up; plus one session note. */
function syntheticWorkspace({ note = true } = {}) {
  const root = tempRoot('superworker-gateway-')
  layRecordTree(root, {
    layout: false,
    issues: true,
    nodes: { 'n-1': { id: 'n-1', title: 'one cell', status: 'todo', created_at: '2026-10-01T00:00:00Z' } },
    edges: [],
    cycles: [{ id: 'line-1', created_at: '2026-10-01T00:00:00Z', path: [], holding: [] }],
    instructions: [{ id: 'i-1', text: 'one sentence', scope: 'global', state: 'live', at: '2026-10-01T00:00:00Z' }],
    notes: note
      ? [{
          node: 'n-1',
          body: {
            node: 'n-1',
            v: 1,
            discussion: [{ session: 'session-talk', at: '2026-10-01T00:00:00Z' }],
            run: [{ session: 'session-run', at: '2026-10-02T00:00:00Z' }],
          },
        }]
      : [],
  })
  return root
}

/* ---- three record trees, and which one a write reached ---------------------- */

/**
 * A record tree with everything the five write verbs and the node open read, hand-written rather than
 * laid down by `ledger.init()`: these cases build three of them per cell, and a cell is a reading of
 * **where** a write landed, so the trees only have to be real, not produced by the engine. `marker`
 * goes into every file, so a snapshot printed in a failure says which tree answered.
 *
 * The two instruction entries are one live and one withdrawn, because `archive` acts on a live one and
 * `revive` on a withdrawn one: one entry cannot serve both, and a cell that had to reuse one would
 * only be judging one of the two verbs.
 */
function recordTree(marker) {
  const root = tempRoot('superworker-gateway-tree-')
  layRecordTree(root, {
    issues: true,
    nodes: { 'n-1': { status: 'todo', title: `the cell of ${marker}`, mode: 'auto', dependencies: [] } },
    cycles: [{ id: 'c-1', holding: [{ id: 'n-1', since: '2026-10-18T00:00:00Z' }], path: [] }],
    instructions: [
      { id: 'i-1', text: `the live one of ${marker}`, scope: 'global', state: 'live', at: '2026-10-01T00:00:00Z' },
      { id: 'i-2', text: `the withdrawn one of ${marker}`, scope: 'global', state: 'withdrawn', at: '2026-10-01T00:00:00Z', resolved_at: '2026-10-02T00:00:00Z' },
    ],
    /* The launch cell's prompt: a real open has something to hand the session, so `openNodeSession`
     * answers `ok` on whichever tree it reaches — the branch that matters is the tree, not a refusal. */
    prompts: [{ cycle: 'c-1', node: 'n-1', text: `/sw-conduct n-1 [${marker}]\n` }],
  })
  return root
}

/** A workspace-files port that reads the root **the scope names**, not one fixed directory: the write verbs and the opener resolve paths by the scope's `workspaceRoot`, so a port that ignored it would make every tree answer with one tree's files and the whole rig would be one tree again. */
const scopedPort = () => diskPort()

/**
 * What the records of one tree hold right now, as the three readings the write cases judge:
 *
 * - `instructions` — every entry's `id:state`, and the tombstones' own ids (a removal leaves one);
 * - `config` — the project settings file, or `null` when the tree has none;
 * - `claim` — whether this tree holds the launch cell's `started` marker.
 *
 * Read straight off the disk rather than out of a door's answer, deliberately: the question these
 * cases ask is *where did the write land*, and only the files can answer it. What the door answered is
 * asserted beside it, so a cell is never a file read standing in for the endpoint's own report.
 */
function recordsOf(root) {
  let instructions = null
  let removed = []
  try {
    const data = JSON.parse(readFileSync(join(root, '.superworker', 'instructions.json'), 'utf8'))
    instructions = (data.instructions ?? []).map((entry) => `${entry.id}:${entry.state ?? 'live'}`)
    removed = (data.removed ?? []).map((trace) => trace.id)
  } catch {
    instructions = '<no instructions.json>'
  }
  let config = null
  try {
    config = JSON.parse(readFileSync(join(root, '.superworker', 'config.json'), 'utf8'))
  } catch {
    config = '<no config.json>'
  }
  const claim = existsSync(join(root, '.superworker', 'meta', 'launch', 'c-1', 'n-1', 'started'))
  return { instructions, removed, config, claim }
}

/** The three trees one cell is built on, with the live session sitting in the first and the sandbox in the second. */
function threeTrees() {
  const own = recordTree('this session')
  const sandbox = recordTree('the sandbox policy')
  const named = recordTree('the caller')
  return { own, sandbox, named }
}

/**
 * The rig one write cell runs in: three distinct real record trees, the live session header naming
 * `own`, the sandbox policy naming `sandbox`, and a port that answers at whichever root the scope
 * names. **Nothing here is one string twice**, which is the whole point of the fixture: a door that
 * uses the root it was handed lands on `named`, a door that fell back to this session's own root lands
 * on `own`, and a door that reached for the sandbox policy lands on `sandbox` — three different
 * readings, three different trees, and each of them a real record a verb really writes into.
 */
async function writeRig() {
  const trees = threeTrees()
  const agents = fakeAgents()
  const rig = await liveGateway(trees.own, {
    sandbox: trees.sandbox,
    port: scopedPort(),
    agents: agents.registry,
  })
  return { ...rig, ...trees, agents }
}

/**
 * A live rig with a real cordis context, the real gateway, and the real registry.
 *
 * Three roots, and they are three different things:
 *
 * - `workspace` is the cwd the live session header carries — where **this session** sits;
 * - `sandbox` is the sandbox policy's root, the seam's last fallback step;
 * - `records` is the directory the workspace-files port reads through (the alias's own tree, so reads
 *   still succeed).
 *
 * A case judging a root hands the three in separately; a case that does not care may pass one root
 * for all three. `agents` hands the opener its registry.
 */
async function liveGateway(workspace, { records = workspace, sandbox = workspace, agents, port } = {}) {
  const { Context } = await import('@deepseek-ai/cordis')
  const { TypertGatewayService } = await import('@deepseek-ai/dsh-api-gateway')
  const { TypertRegistry } = await import('@deepseek-ai/dsh-typert-registry')

  const ctx = new Context()
  /* The wiring here is its own: this is a live gateway over a real directory on disk, so `list`
   * reads the directory itself. The paging a read answers with, though, is the shared one.
   *
   * `port` replaces that wiring wholesale for a case whose reading is "which root did the door read
   * through": the fixed port below answers at `records` whatever root the scope names, which a case
   * judging the root cannot use. */
  ctx.provide('workspaceFiles', hostWorkspaceFiles(port ?? diskPort(undefined, records)))
  ctx.provide('sessions', { get: (id) => (id === 's1' ? { header: { cwd: workspace } } : undefined) })
  ctx.provide('sandboxPolicy', { workspaceRoot: sandbox })
  if (agents !== undefined) ctx.provide('agents', agents)

  new TypertRegistry(ctx)
  const gateway = new TypertGatewayService(ctx)
  ctx.provide('superworker', new SuperworkerRecordsGateway(ctx))
  const peer = { signal: new AbortController().signal, principal: { kind: 'owner' } }
  return {
    ctx,
    gateway,
    stop: () => ctx.stop?.(),
    call: async (method, args) => {
      try {
        return { ok: true, value: await gateway.invoke({ namespace: 'superworker', method, args, peer }) }
      } catch (error) {
        return { ok: false, code: error?.code, message: error?.message ?? String(error) }
      }
    },
  }
}

/** One read-only stage for the endpoint cases that only read: one synthetic workspace and one live gateway, built on first use and stopped once at the end of the file. A read never writes, so sharing the tree and the gateway cannot move what any of these cases judges. A case needing another fixture shape (a tree without session notes) or judging where a write landed keeps a stage of its own. */
const sharedReadGateway = sharedOnce(
  async () => {
    const root = syntheticWorkspace()
    return { root, ...(await liveGateway(root)) }
  },
  (stage) => stage.stop(),
)

test('Every endpoint answers in source mode: the signature gate first, other errors aside', { skip: !wired }, async () => {
  const { call } = await sharedReadGateway()
  for (const method of ENDPOINTS) {
    const answer = await call(method, {})
    assert.notEqual(answer.code, 'gateway/signature-invalid', `${method}: the gateway judged the signature unreadable: ${String(answer.message)}`)
    assert.notEqual(answer.code, 'gateway/invocation-unavailable', `${method} was not recognized by the gateway: ${String(answer.message)}`)
  }
})

test('The channel endpoint is a real stream: the gateway opens it as one and its first frame carries both halves', { skip: !wired }, async () => {
  const { root, gateway } = await sharedReadGateway()
  const peer = { signal: new AbortController().signal, principal: { kind: 'owner' } }
  /* Through the gateway's own stream opener, which is the only road a stream endpoint has: calling it
   * as a plain call is refused by design, and that refusal is what proves the marker landed. */
  const stream = await gateway.stream({ namespace: 'superworker', method: 'watch', args: { sessionId: 's1', workspaceRoot: '' }, peer })
  const frames = []
  for await (const frame of stream) {
    frames.push(frame)
    break
  }
  assert.equal(frames.length, 1, 'the channel sent no first frame')
  assert.equal(frames[0].workspaceRoot, root)
  assert.deepEqual(frames[0].reading.sources, { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'read', sparks: 'missing' })
  assert.equal(frames[0].sessions.state, 'read', 'the frame carried no session half')
  assert.equal(typeof frames[0].at, 'number')
})

test('The read endpoint: the gateway reads the named workspace into a real reading', { skip: !wired }, async () => {
  const { root, call } = await sharedReadGateway()
  const answer = await call('read', { sessionId: 's1', workspaceRoot: '', options: {} })
  assert.equal(answer.ok, true, String(answer.message))
  assert.equal(answer.value.workspaceRoot, root)
  assert.deepEqual(answer.value.sources, { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'read', sparks: 'missing' })
  assert.deepEqual(Object.keys(answer.value.nodes), ['n-1'])
  assert.equal(answer.value.cycles.length, 1)
})

test('The read endpoint: the named root wins, wherever this session itself sits', { skip: !wired }, async () => {
  const { call } = await sharedReadGateway()
  const other = syntheticWorkspace()
  const answer = await call('read', { sessionId: 's1', workspaceRoot: other, options: {} })
  assert.equal(answer.ok, true, String(answer.message))
  assert.equal(answer.value.workspaceRoot, other)
  assert.deepEqual(answer.value.sources, { nodes: 'read', cycles: 'read', instructions: 'read', issues: 'read', sparks: 'missing' })
})

test('The session-notes endpoint: the gateway carries the per-node notes under that layer back as they are', { skip: !wired }, async () => {
  const { root, call } = await sharedReadGateway()
  const answer = await call('readSessions', { sessionId: 's1', workspaceRoot: '' })
  assert.equal(answer.ok, true, String(answer.message))
  assert.equal(answer.value.workspaceRoot, root)
  assert.equal(answer.value.state, 'read')
  assert.deepEqual(Object.keys(answer.value.notes), ['n-1.json'])
  assert.deepEqual(JSON.parse(answer.value.notes['n-1.json']), {
    node: 'n-1',
    v: 1,
    discussion: [{ session: 'session-talk', at: '2026-10-01T00:00:00Z' }],
    run: [{ session: 'session-run', at: '2026-10-02T00:00:00Z' }],
  })
})

test('The session-notes endpoint: with that directory absent it answers empty, no throw', { skip: !wired }, async () => {
  await withStage(await liveGateway(syntheticWorkspace({ note: false })), async ({ call }) => {
    const answer = await call('readSessions', { sessionId: 's1', workspaceRoot: '' })
    assert.equal(answer.ok, true, String(answer.message))
    assert.equal(answer.value.state, 'missing')
    assert.deepEqual(answer.value.notes, {})
  })
})

test('readSessions honors the abort signal on options: the caller\'s own reaches the port unchanged', async () => {
  /* options is a wire-level parameter, so the signal cannot pass the gateway's boundary validation;
   * options.signal, like read's, is reachable only in-process. So this case measures it the in-process
   * way read does: call the method directly and see whose signal reaches the port. */
  const seen = []
  const gateway = new SuperworkerRecordsGateway({
    workspaceFiles: hostWorkspaceFiles({
      async list(scope, path, signal) {
        seen.push(signal)
        return { path, entries: [], truncated: false }
      },
      async read() {
        throw new Error('nothing to read in this test')
      },
    }),
    sessions: { get: () => ({ header: { cwd: 'C:\\ws' } }) },
    sandboxPolicy: { workspaceRoot: 'C:\\ws' },
  })
  const mine = new AbortController()
  await gateway.readSessions('s1', '', { signal: mine.signal })

  assert.ok(seen.length > 0, 'the trip must really reach the port before the signal can arrive')
  for (const one of seen) {
    assert.equal(one, mine.signal, 'the signal the port sees must be the caller\'s, not one the endpoint minted')
  }
})

/* ---- the live-agent roster: `alive` reads each agent's own id ------------- */

/** A bare gateway over an empty record tree, with the agent registry this case names (`undefined` = the host exposes none). */
function rosterGateway(agents) {
  return new SuperworkerRecordsGateway({
    workspaceFiles: hostWorkspaceFiles({
      async list(scope, path) { return { path, entries: [], truncated: false } },
      async read() { throw new Error('nothing to read in this test') },
    }),
    sessions: { get: () => ({ header: { cwd: 'C:\\ws' } }) },
    sandboxPolicy: { workspaceRoot: 'C:\\ws' },
    ...(agents === undefined ? {} : { get: (name) => (name === 'agents' ? agents : undefined) }),
  })
}

test('alive reads the agent\'s own id: two live agents on the registry, the roster deep-equals two session ids', async () => {
  /* The DSH agent contract puts the session identity on `id`: a roster reading any other field
   * filters every live agent out and answers "no live sessions" while the registry is up. */
  const gateway = rosterGateway({ list: () => [{ id: 'session-a' }, { id: 'session-b' }] })
  const reading = await gateway.readSessions('s1', 'C:\\ws')
  assert.deepEqual(reading.alive, ['session-a', 'session-b'])
})

test('No registry: alive answers null (no answer is not "none alive")', async () => {
  const gateway = rosterGateway(undefined)
  const reading = await gateway.readSessions('s1', 'C:\\ws')
  assert.equal(reading.alive, null)
})

test('registry list() throws: alive answers null', async () => {
  const gateway = rosterGateway({ list() { throw new Error('registry blew up') } })
  const reading = await gateway.readSessions('s1', 'C:\\ws')
  assert.equal(reading.alive, null)
})

/* ---- the frame's roster sampling moment -------------------------------------- */

test('The frame samples the roster after the whole reading lands: an agent that appears while the records read is still out is the one the frame carries', async () => {
  /* The reading's own read of the issues record is held on a gate; the session side's three reads
   * land long before it, so the stretch in between is exactly the window the frame's sampling point
   * decides about. The roster is grown inside that window: the frame must carry the roster as of
   * after the whole reading landed, not the assembly's own sample, which is taken when the session
   * side's three reads are in and is `readSessions`' moment to keep. */
  const GATED = '.superworker/issues/issues.json'
  const dict = {
    '.superworker/ideas.json': JSON.stringify({ nodes: { 'n-1': { id: 'n-1', title: 'one cell', status: 'todo', created_at: '2026-10-01T00:00:00Z' } } }),
    '.superworker/state.json': JSON.stringify({ cycles: [{ id: 'line-1', created_at: '2026-10-01T00:00:00Z', path: [], holding: [] }] }),
    '.superworker/instructions.json': JSON.stringify({ instructions: [{ id: 'i-1', text: 'one sentence', scope: 'global', state: 'live', at: '2026-10-01T00:00:00Z' }] }),
    '.superworker/issues/issues.json': JSON.stringify({ issues: {} }),
  }
  const inner = fakeWorkspaceFiles(dict)
  let releaseReading
  const readingGate = new Promise((resolve) => { releaseReading = resolve })
  const port = {
    calls: inner.calls,
    async list(scope, dir, signal) { return inner.list(scope, dir, signal) },
    async read(scope, path, range, signal) {
      if (path === GATED) await readingGate
      return inner.read(scope, path, range, signal)
    },
  }
  const roster = [{ id: 'session-early' }]
  const gateway = new SuperworkerRecordsGateway({
    workspaceFiles: hostWorkspaceFiles(port),
    sessions: { get: () => ({ header: { cwd: 'C:\\ws' } }) },
    sandboxPolicy: { workspaceRoot: 'C:\\ws' },
    get: (name) => (name === 'agents' ? { list: () => roster } : undefined),
  })
  const root = tempRoot('superworker-gateway-frame-')
  const cancel = new AbortController()
  const stream = gateway.watch('s1', root, cancel.signal)
  const frames = []
  const pumping = (async () => {
    for await (const frame of stream) frames.push(frame)
  })()

  /* The session side's three walks have all listed: with the assembly's shape, its own roster
   * sample lands within the next few microtasks — while the gated read is still out. */
  const SESSION_LAYERS = ['.superworker/meta/sessions', '.superworker/meta/launch', '.superworker/signals']
  await until(() => {
    const listed = port.calls.filter((call) => call.kind === 'list').map((call) => call.path)
    return SESSION_LAYERS.every((layer) => listed.includes(layer))
  }, 'the session side\'s three walks reach the port')
  await flush()

  /* One agent stops and another starts inside the window: the roster the frame must carry names
   * only the one that is live as of after the whole reading landed. */
  roster.splice(0, roster.length, { id: 'session-late' })
  releaseReading()

  await until(() => frames.length >= 1, 'the first frame answers after the gate releases')
  const frame = frames[0]
  assert.ok(frame.reading !== null && frame.reading.sources.issues === 'read', 'the reading really went through the gated read')
  assert.deepEqual(
    frame.sessions.alive,
    ['session-late'],
    'the frame carries the roster as of after the whole reading landed, not the assembly\'s mid-window sample',
  )
  cancel.abort()
  await pumping
})

test('The workspace endpoints keep the spelling the caller used, one cell each: an alias comes back as the alias', async () => {
  /* One cell per endpoint, not one for all of them: the alias is a directory junction over the same
   * tree, so every read succeeds either way — the string each endpoint answers with is what tells
   * the two halves apart.
   *
   * Five cells, one per endpoint that hands its root back out. The sixth (`openNodeSession`) hands
   * its root straight to the relay, which canonicalises on the very next line by design, so the two
   * halves write the same answer there and no assertion could tell them apart. That line is pinned
   * where it lives (`host-relay`), not here. */
  const real = syntheticWorkspace()
  const agents = fakeAgents()
  const alias = aliasOf(real)
  await withStage(await liveGateway(alias, { records: real, agents: agents.registry }), async ({ call, gateway }) => {
    const peer = { signal: new AbortController().signal, principal: { kind: 'owner' } }
    const read = await call('read', { sessionId: 's1', workspaceRoot: alias })
    assert.equal(read.ok, true, String(read.message))
    assert.equal(read.value.workspaceRoot, alias, 'read did not answer the caller\'s spelling')

    const stream = await gateway.stream({ namespace: 'superworker', method: 'watch', args: { sessionId: 's1', workspaceRoot: alias }, peer })
    let first
    for await (const frame of stream) { first = frame; break }
    assert.ok(first !== undefined, 'the channel sent no first frame')
    assert.equal(first.workspaceRoot, alias, 'watch did not answer the caller\'s spelling')

    const config = await call('readConfig', { sessionId: 's1', workspaceRoot: alias })
    assert.equal(config.ok, true, String(config.message))
    assert.equal(config.value.workspaceRoot, alias, 'readConfig did not answer the caller\'s spelling')

    const sessions = await call('readSessions', { sessionId: 's1', workspaceRoot: alias })
    assert.equal(sessions.ok, true, String(sessions.message))
    assert.equal(sessions.value.workspaceRoot, alias, 'readSessions did not answer the caller\'s spelling')

    /* The write path, judged on the words' own refusal: a record that was never init-ed makes the
     * engine name the root it acted on, and that string is whatever the gateway handed over. */
    const refused = await call('setConfig', { sessionId: 's1', workspaceRoot: alias, key: 'test_tier', value: 'minimal' })
    assert.equal(refused.ok, true, String(refused.message))
    assert.equal(refused.value.ok, false, 'a record with no layout files must be refused')
    assert.ok(
      String(refused.value.detail ?? '').includes(alias),
      `the write path did not act on the caller's spelling: ${String(refused.value.detail)}`,
    )

    /* The opener: its root goes straight into the relay, which canonicalises on the very next line by
     * design — so the session, the claim and the `create()` cwd are the same whichever half this
     * endpoint passed. The one thing the endpoint itself does with the string is stir the pump after
     * the dispatch, and the pump is keyed by the root a follower subscribed at (`watch` answers the
     * caller's spelling too). So the stir is where this cell reads: a follower at the alias is only
     * woken by a stir at the alias. */
    const stirred = []
    const realStir = RecordsPump.prototype.stir
    RecordsPump.prototype.stir = function patchedStir(root) {
      stirred.push(root)
      return realStir.call(this, root)
    }
    try {
      const opened = await call('openNodeSession', { sessionId: 's1', workspaceRoot: alias, cycle: 'line-1', node: 'n-1' })
      assert.equal(opened.ok, true, String(opened.message))
    } finally {
      RecordsPump.prototype.stir = realStir
    }
    assert.deepEqual(stirred, [alias], 'the opener stirred the pump at a spelling other than the caller\'s')
  })
})

test('An endpoint missing from the table errors at construction: a method on the class but not in the table is no longer silent', () => {
  /* The same rig measures the base class first: it constructs fine — the later error is about the unlisted method, not construction itself. */
  assert.doesNotThrow(() => new SuperworkerRecordsGateway({}))
  class LeakyGateway extends SuperworkerRecordsGateway {
    sneak() {
      return 'not an endpoint'
    }
  }
  assert.throws(() => new LeakyGateway({}), /missing an entry/u)
})

/* ---- the write doors: the root the caller named, told apart from its neighbours ---- */

/**
 * The panel's write doors, and the root each one acts on.
 *
 * Three endpoints on this half turn a browser's root into a **write**: `addInstruction`, the single
 * private write path `#superworker` (which `setConfig` and the four instruction verbs all walk), and
 * `openNodeSession`.
 *
 * Each case below builds three distinct real record trees and asks the verb to act on the third. The
 * reading is which tree's **files changed** — the only thing that can answer "where did this write
 * land" — and the door's own answer is asserted beside it, so no cell is a file read standing in for
 * an endpoint that never ran.
 *
 * The three branches a cell separates, and what each reads here:
 *
 * - the root the caller named → `named`'s record moves;
 * - this session's own root → `own`'s record moves, and `named`'s does not;
 * - the sandbox policy's root → `sandbox`'s record moves, which is the last step of the seam's order
 *   and the branch a widened fallback would take without any wrapper spelling `named` at all.
 */
test('The record-an-instruction door writes on the root the caller named, not on this session\'s own', { skip: !wired }, async () => {
  await withStage(await writeRig(), async ({ call, own, sandbox, named }) => {
    const answer = await call('addInstruction', {
      sessionId: 's1',
      workspaceRoot: named,
      text: 'look at the record before acting & do not guess',
      scope: 'global',
      cycle: '',
    })
    assert.equal(answer.ok, true, String(answer.message))
    /* The door's own answer names the entry it minted — not a literal, and not a file read. */
    assert.equal(answer.value.ok, true, `the words refused the sentence: ${String(answer.value.detail)}`)
    const minted = /^INSTRUCTION (i-\d+):/u.exec(String(answer.value.text))
    assert.ok(minted !== null, `the door did not report the entry it minted: ${String(answer.value.text)}`)

    const id = minted[1]
    assert.deepEqual(
      recordsOf(named).instructions,
      ['i-1:live', 'i-2:withdrawn', `${id}:live`],
      'the sentence did not land on the root the caller named',
    )
    assert.deepEqual(
      recordsOf(own).instructions,
      ['i-1:live', 'i-2:withdrawn'],
      'the sentence also landed on this session\'s own tree — the branch a dropped `named` takes',
    )
    assert.deepEqual(
      recordsOf(sandbox).instructions,
      ['i-1:live', 'i-2:withdrawn'],
      'the sentence landed on the sandbox policy\'s tree, which is the seam\'s last fallback step',
    )

    /* The control that makes the cell a reading of the root and not of the tree it happened to reach:
     * the same door, handed this session's own root, writes there. So both trees are writable, and the
     * cell above is about which one the door picked. */
    const second = await call('addInstruction', {
      sessionId: 's1',
      workspaceRoot: own,
      text: 'a sentence bound for this session\'s own tree',
      scope: 'global',
      cycle: '',
    })
    assert.equal(second.ok, true, String(second.message))
    assert.equal(second.value.ok, true, `the words refused the control sentence: ${String(second.value.detail)}`)
    assert.equal(recordsOf(own).instructions.length, 3, 'the control did not write on the root it was handed, so the cell above proves nothing')
  })
})
/**
 * The shared write path, one cell per verb: `setConfig` and the four instruction verbs all enter
 * `#superworker`, so a `named` dropped there breaks all five at once.
 *
 * One rig, five cells, five different writes: each asserts the verb's **own** answer (the entry or the
 * setting it named, never a literal), and the landing spot on the three trees. `archive` acts on the
 * live `i-1` and `revive` on the withdrawn `i-2`, which is why the fixture carries both.
 */
test('The shared write path acts on the root each instruction verb was handed: five verbs, five cells, one rig', { skip: !wired }, async () => {
  await withStage(await writeRig(), async ({ call, own, sandbox, named, agents }) => {
    const untouched = () => ['i-1:live', 'i-2:withdrawn']
    /* 1. `setConfig`: the project settings file is the verb's landing spot, and the answer names it. */
    const written = await call('setConfig', { sessionId: 's1', workspaceRoot: named, key: 'test_tier', value: 'minimal' })
    assert.equal(written.ok, true, String(written.message))
    assert.equal(written.value.ok, true, `the words refused the setting: ${String(written.value.detail)}`)
    assert.match(String(written.value.text), /test_tier = minimal/u, `the door did not report the setting it wrote: ${String(written.value.text)}`)
    assert.deepEqual(recordsOf(named).config, { test_tier: 'minimal' }, 'the setting did not land on the root the caller named')
    assert.deepEqual(recordsOf(own).config, {}, 'the setting also landed on this session\'s own tree')
    assert.deepEqual(recordsOf(sandbox).config, {}, 'the setting landed on the sandbox policy\'s tree')

    /* 2. `archiveInstruction`: the live entry moves to `withdrawn`, and the answer is the move. */
    const archived = await call('archiveInstruction', { sessionId: 's1', workspaceRoot: named, id: 'i-1' })
    assert.equal(archived.ok, true, String(archived.message))
    assert.equal(archived.value.ok, true, `the words refused the archive: ${String(archived.value.detail)}`)
    assert.match(String(archived.value.text), /INSTRUCTION i-1 → withdrawn/u, `the door did not report the move it made: ${String(archived.value.text)}`)
    assert.deepEqual(recordsOf(named).instructions, ['i-1:withdrawn', 'i-2:withdrawn'], 'the archive did not land on the root the caller named')
    assert.deepEqual(recordsOf(own).instructions, untouched(), 'the archive also landed on this session\'s own tree')

    /* 3. `reviveInstruction`: the withdrawn entry comes back, and the answer is the coming back. */
    const revived = await call('reviveInstruction', { sessionId: 's1', workspaceRoot: named, id: 'i-2' })
    assert.equal(revived.ok, true, String(revived.message))
    assert.equal(revived.value.ok, true, `the words refused the revive: ${String(revived.value.detail)}`)
    assert.match(String(revived.value.text), /INSTRUCTION i-2 → live/u, `the door did not report the move it made: ${String(revived.value.text)}`)
    assert.deepEqual(recordsOf(named).instructions, ['i-1:withdrawn', 'i-2:live'], 'the revive did not land on the root the caller named')
    assert.deepEqual(recordsOf(own).instructions, untouched(), 'the revive also landed on this session\'s own tree')

    /* 4. `removeInstruction`: the entry goes and the tombstone keeps its id — both readings, on the
     *    same tree, because a removal is the one verb with two facts to land. */
    const removed = await call('removeInstruction', { sessionId: 's1', workspaceRoot: named, id: 'i-1' })
    assert.equal(removed.ok, true, String(removed.message))
    assert.equal(removed.value.ok, true, `the words refused the removal: ${String(removed.value.detail)}`)
    assert.match(String(removed.value.text), /REMOVED i-1/u, `the door did not report the removal it made: ${String(removed.value.text)}`)
    assert.deepEqual(recordsOf(named).instructions, ['i-2:live'], 'the removal did not land on the root the caller named')
    assert.deepEqual(recordsOf(named).removed, ['i-1'], 'the removal left no tombstone on the root the caller named')
    assert.deepEqual(recordsOf(own).instructions, untouched(), 'the removal also landed on this session\'s own tree')

    /* 5. `addInstruction`: the fifth verb on the same path. Its own answer names the entry it minted,
     *    and that entry lands on `named` — the byte-identical sentence shape as the door's own case
     *    above, taken here so all five verbs sharing `#superworker` are in one table. */
    const added = await call('addInstruction', { sessionId: 's1', workspaceRoot: named, text: 'the fifth verb of the shared path', scope: 'global', cycle: '' })
    assert.equal(added.ok, true, String(added.message))
    assert.equal(added.value.ok, true, `the words refused the sentence: ${String(added.value.detail)}`)
    const minted = /^INSTRUCTION (i-\d+):/u.exec(String(added.value.text))
    assert.ok(minted !== null, `the door did not report the entry it minted: ${String(added.value.text)}`)
    assert.deepEqual(
      recordsOf(named).instructions,
      ['i-2:live', `${minted[1]}:live`],
      'the added sentence did not land on the root the caller named',
    )
    assert.deepEqual(recordsOf(own).instructions, untouched(), 'the added sentence also landed on this session\'s own tree')

    /* The refusal gate: a sentence the endpoint composes into nothing is refused before any write, and
     * the refusal code is the endpoint's own answer — never a `tool-refused` from the words layer,
     * because nothing was handed over. None of the three trees may move meanwhile. */
    const before = [recordsOf(own).instructions, recordsOf(sandbox).instructions, recordsOf(named).instructions]
    const refused = await call('addInstruction', { sessionId: 's1', workspaceRoot: named, text: '   ', scope: 'global', cycle: '' })
    assert.equal(refused.ok, true, String(refused.message))
    assert.equal(refused.value.ok, false, 'an empty sentence must be refused before any write')
    assert.equal(refused.value.code, 'empty-text', `the refusal code is the endpoint's own answer: ${JSON.stringify(refused.value)}`)
    assert.deepEqual(
      [recordsOf(own).instructions, recordsOf(sandbox).instructions, recordsOf(named).instructions],
      before,
      'a refused sentence wrote to a record anyway',
    )

    /* The writable control: the opener's own door has already marked three sessions, so this rig's
     * registry is live; the four verbs above each answered `ok` on `named`, so the trees are all
     * writable. What remains to check is that `named` was not reached by accident — the sandbox tree
     * never moved at all. */
    assert.deepEqual(recordsOf(sandbox), { instructions: untouched(), removed: [], config: {}, claim: false }, 'the sandbox policy\'s tree was written to by a door that was handed a root')
    assert.equal(agents.created.length, 0, 'none of the five write verbs may mint a session')
  })
})
/**
 * The opener's own door: `openNodeSession` hands its root to the relay, which canonicalises on the
 * next line, so the two branches cannot be told apart by the **spelling** it hands out — they are told
 * apart by the tree the session is created in and by the tree the `started` claim lands on.
 *
 * Both halves are read on three distinct trees: a door that used the root it was handed mints in
 * `named` and lands the claim there; a door that fell back to this session's own root mints in `own`
 * and lands the claim there. Each cell also asserts the door's own answer (`ok` and a session id),
 * so the reading is the opener's, not the files'.
 */
test('The opener door opens on the root the caller named: whose tree gets the session and whose tree gets the claim', { skip: !wired }, async () => {
  await withStage(await writeRig(), async ({ call, own, sandbox, named, agents }) => {
    const answer = await call('openNodeSession', { sessionId: 's1', workspaceRoot: named, cycle: 'c-1', node: 'n-1' })
    assert.equal(answer.ok, true, String(answer.message))
    assert.equal(answer.value.ok, true, `the opener refused a cell it should open: ${JSON.stringify(answer.value)}`)
    assert.equal(typeof answer.value.session, 'string', 'the door did not report the session it minted')

    /* The session itself: created in the tree the caller named, in the one canonical spelling. */
    assert.equal(agents.created.length, 1, 'the door minted no session, so there is nothing to judge')
    assert.equal(agents.created[0].options.meta.cwd, realpathSync(named), 'the session was created somewhere other than the root the caller named, or in more than one spelling of it')

    /* The marks that outlive the call: the claim on `named`, nothing on the other two. */
    assert.equal(recordsOf(named).claim, true, 'the claim did not land on the root the caller named')
    assert.equal(recordsOf(own).claim, false, 'the claim landed on this session\'s own tree — the branch a dropped `named` takes')
    assert.equal(recordsOf(sandbox).claim, false, 'the claim landed on the sandbox policy\'s tree, the seam\'s last fallback step')

    /* The control: the same door handed this session's own root mints there and lands the claim
     * there, so both cells are readings of which root the door picked and not of which tree can be
     * opened at all. */
    const control = await call('openNodeSession', { sessionId: 's1', workspaceRoot: own, cycle: 'c-1', node: 'n-1' })
    assert.equal(control.ok, true, String(control.message))
    assert.equal(control.value.ok, true, `the control open was refused: ${JSON.stringify(control.value)}`)
    assert.equal(agents.created.length, 2, 'the control opened no session, so the cell above proves nothing')
    assert.equal(agents.created[1].options.meta.cwd, realpathSync(own), 'the control did not open at the root it was handed')
    assert.equal(recordsOf(own).claim, true, 'the control did not land its claim on the root it was handed')
  })
})
/**
 * The boundary every endpoint narrows its root argument at: a string passes, a value that is not
 * there at all keeps the unnamed fallback, and everything else is refused with the boundary's one
 * code before any word is run or any session is minted — the write and the consult open on the
 * outcome, the read on the thrown error's code. Nothing moves: no tree's records change, no claim
 * lands, and the rig's registry stays empty.
 */
test('The gateway boundary refuses a root argument that is neither a string nor absent: one code, nothing written, nothing opened', { skip: !wired }, async () => {
  await withStage(await writeRig(), async ({ call, own, sandbox, named, agents }) => {
    /** The three non-string shapes, as the payload a hand-written call carries. */
    const BOGUS = {
      'array': () => ['x'],
      'length-object': () => ({ length: 1 }),
      'number': () => 42,
    }
    for (const [shape, payloadOf] of Object.entries(BOGUS)) {
      const before = [recordsOf(own).instructions, recordsOf(sandbox).instructions, recordsOf(named).instructions]

      /* A write: the refusal rides the outcome, and no tree moves. */
      const written = await call('addInstruction', { sessionId: 's1', workspaceRoot: payloadOf(), text: 'a sentence for a root nobody named', scope: 'global', cycle: '' })
      assert.equal(written.ok, true, String(written.message))
      assert.equal(written.value.ok, false, `${shape}: a non-string root must be refused, not written`)
      assert.equal(written.value.code, 'root-not-string', `${shape}: the refusal is the boundary's one code: ${JSON.stringify(written.value)}`)

      /* A consult open: the refusal rides the outcome, and no session is minted. */
      const consulted = await call('consultMigration', { sessionId: 's1', workspaceRoot: payloadOf() })
      assert.equal(consulted.ok, true, String(consulted.message))
      assert.equal(consulted.value.ok, false, `${shape}: a non-string root must be refused, not opened`)
      assert.equal(consulted.value.code, 'root-not-string', `${shape}: the refusal is the boundary's one code: ${JSON.stringify(consulted.value)}`)

      /* A read: the refusal rides the thrown error's code — the channel a real read failure rides. */
      const read = await call('read', { sessionId: 's1', workspaceRoot: payloadOf() })
      assert.equal(read.ok, false, `${shape}: a refused read must not answer a reading`)
      assert.equal(read.code, 'root-not-string', `${shape}: the read refusal is the boundary's one code: ${read.message}`)

      assert.equal(agents.created.length, 0, `${shape}: a refused open minted a session`)
      assert.deepEqual(
        [recordsOf(own).instructions, recordsOf(sandbox).instructions, recordsOf(named).instructions],
        before,
        `${shape}: a refused call moved a record anyway`,
      )
    }

    /* The node open shares the boundary: refused before the dispatch, no claim on any tree. */
    const opened = await call('openNodeSession', { sessionId: 's1', workspaceRoot: { length: 1 }, cycle: 'c-1', node: 'n-1' })
    assert.equal(opened.ok, true, String(opened.message))
    assert.equal(opened.value.ok, false, 'a non-string root must stop the node open before the dispatch')
    assert.equal(opened.value.code, 'root-not-string', `the node open's refusal is the boundary's one code: ${JSON.stringify(opened.value)}`)
    assert.equal(recordsOf(named).claim, false, 'the refused node open landed a claim on the named tree')
    assert.equal(recordsOf(own).claim, false, 'the refused node open landed a claim on this session\'s tree')
    assert.equal(agents.created.length, 0, 'the refused node open minted a session')

    /* The absent spellings keep their answer: `''` and the key omitted are the panel's unnamed
     * call, and the write lands on this session's own tree. */
    const fell = await call('addInstruction', { sessionId: 's1', workspaceRoot: '', text: 'a sentence bound for this session\'s own tree', scope: 'global', cycle: '' })
    assert.equal(fell.ok, true, String(fell.message))
    assert.equal(fell.value.ok, true, `the empty-string write was refused: ${String(fell.value.detail)}`)
    assert.match(String(fell.value.text), /^INSTRUCTION i-\d+:/u, 'the empty-string write did not report the entry it minted')
    assert.equal(recordsOf(own).instructions.length, 3, 'the empty-string write did not land on this session\'s own tree')
    assert.deepEqual(recordsOf(named).instructions, ['i-1:live', 'i-2:withdrawn'], 'the empty-string write landed on the named tree')

    const omitted = await call('addInstruction', { sessionId: 's1', text: 'the missing-key spelling of the same call', scope: 'global', cycle: '' })
    assert.equal(omitted.ok, true, String(omitted.message))
    assert.equal(omitted.value.ok, true, `the missing-key write was refused: ${String(omitted.value.detail)}`)
    assert.match(String(omitted.value.text), /^INSTRUCTION i-\d+:/u, 'the missing-key write did not report the entry it minted')
    assert.equal(recordsOf(own).instructions.length, 4, 'the missing-key write did not land on this session\'s own tree')

    const readHome = await call('read', { sessionId: 's1', workspaceRoot: '' })
    assert.equal(readHome.ok, true, String(readHome.message))
    assert.equal(readHome.value.workspaceRoot, own, 'the empty-string read did not fall back to this session\'s own root')
    assert.equal(agents.created.length, 0, 'none of the cells in this case may mint a session')
  })
})

test('The advance, retry and init doors narrow their root at the same boundary: one code, nothing opened, nothing moved', { skip: !wired }, async () => {
  await withStage(await writeRig(), async ({ call, own, sandbox, named, agents }) => {
    const before = [recordsOf(own), recordsOf(sandbox), recordsOf(named)]
    const DOORS = {
      advanceCycle: { cycle: 'c-1' },
      retryNode: { cycle: 'c-1', node: 'n-1' },
      consultInit: {},
    }
    for (const [door, args] of Object.entries(DOORS)) {
      const answer = await call(door, { sessionId: 's1', workspaceRoot: { length: 1 }, ...args })
      assert.equal(answer.ok, true, `${door}: ${String(answer.message)}`)
      assert.equal(answer.value.ok, false, `${door}: a non-string root must be refused, not acted on`)
      assert.equal(answer.value.code, 'root-not-string', `${door}: the refusal is the boundary's one code: ${JSON.stringify(answer.value)}`)
    }
    assert.equal(agents.created.length, 0, 'a refused door minted no session')
    assert.deepEqual(
      [recordsOf(own), recordsOf(sandbox), recordsOf(named)],
      before,
      'a refused door moved a record anyway',
    )
  })
})
test('The three write endpoints and the two settings ones also answer through the gateway', { skip: !wired }, async () => {
  const root = syntheticWorkspace()
  await withStage(await liveGateway(root), async ({ call }) => {
    await call('archiveInstruction', { sessionId: 's1', workspaceRoot: '', id: 'i-1' })
    await call('reviveInstruction', { sessionId: 's1', workspaceRoot: '', id: 'i-1' })
    await call('removeInstruction', { sessionId: 's1', workspaceRoot: '', id: 'i-1' })
    const listed = await call('readConfig', { sessionId: 's1', workspaceRoot: '' })
    assert.equal(listed.value.workspaceRoot, root)
    assert.ok(listed.value.text.length > 0, 'a successful reading carries the lines the engine printed')
    assert.ok(Object.keys(listed.value.entries).length > 0, 'those lines parse into settings entries')
    assert.deepEqual(
      listed.value.entries['test_tier']?.options,
      (await knobsDeclared)['test_tier']?.options,
      'the declaration\'s candidates survive the wire: the panel reads them off this reading',
    )
    await call('setConfig', { sessionId: 's1', workspaceRoot: '', key: 'test_tier', value: 'minimal' })
  })
})
/* ---- the skills provider's config-write entry ---------------------------------- */

test('A landed config write reaches the skills provider\'s entry: a code write forwards its argv, a spark write says nothing', async () => {
  /* The catalog must follow a `code` flip without a restart, and the panel's door is one of the two
   * roads such a flip lands through. The entry is wired by `apply` in production; here the hook is
   * handed straight to the gateway, and the assertion is on what a landed write forwards to it. */
  await withStage(await project(), async (stage) => {
    const landed = []
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx, 'superworker', undefined, (argv) => landed.push([...argv]))
    const outcome = await gateway.setConfig('s1', '', 'code', 'off')
    assert.equal(outcome.ok, true, outcome.detail)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'the landed config write did not reach the entry')
    assert.equal(configOnDisk(stage.root).code, 'off', 'the write itself did not land')

    /* A write that is not a settings line never reaches the entry. */
    const spark = await gateway.addSpark('s1', '', 'an idea worth parking', '')
    assert.equal(spark.ok, true, spark.detail)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'a non-config write reached the entry')
  })
})

test('A landed global config write reaches the entry too: the code write forwards its --global argv, a non-code one says nothing', async () => {
  /* The machine-layer settings door (`setGlobalConfig`) is the other road a `code` flip really
   * lands through — both starter presets name `code`, so the door is reachable from the panel —
   * and the line it forwards is the `--global` spelling. Same rig as the case above: the hook is
   * handed straight to the gateway, the landing is read off the home the file pinned. */
  await withStage(await project(), async (stage) => {
    const landed = []
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx, 'superworker', undefined, (argv) => landed.push([...argv]))
    const outcome = await gateway.setGlobalConfig('s1', '', 'code', 'off')
    assert.equal(outcome.ok, true, outcome.detail)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off', '--global']], 'the landed global code write did not reach the entry')
    const machine = JSON.parse(readFileSync(join(pinned.home, '.superworker', 'config.json'), 'utf8'))
    assert.equal(machine.code, 'off', 'the global write itself did not land on the machine layer')

    /* A global write that does not name `code` stays silent, exactly like the project-layer gate. */
    const knob = await gateway.setGlobalConfig('s1', '', 'test_tier', 'minimal')
    assert.equal(knob.ok, true, knob.detail)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off', '--global']], 'a non-code global write reached the entry')
  })
})

test('The model write carries its effort on every layer door: bound beside the route, or the bare route alone', async () => {
  /* The four set doors forward an effort as `--effort` on the same one-host entry the route lands
   * on — the words layer owns every judgment about the flag, this side only spells it. The bound
   * shape is read back off each layer's own file, so the reading and the write describe one config. */
  await withStage(await project(), async (stage) => {
    /* The routes cell is read off the live registry, so the context carries a stand-in `llm`:
     * one provider, one route, and the precise resolve stating that route's levels — the same
     * face `modelRoutesOf` fetches by the `llm` service name in production. */
    const llm = {
      listProviders: () => [{ id: 'zai', name: 'Z.ai' }],
      listModels: async () => [{ id: 'glm-5.4', name: 'GLM-5.4' }],
      resolveModelInfo: async () => ({
        reasoning: {
          efforts: [{ id: 'minimal', name: 'Minimal' }, { id: 'high', name: 'High' }],
          defaultEffort: 'minimal',
        },
      }),
    }
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root, services: { llm } }).ctx)

    /* The project layer: the bound entry lands whole, and the read-back carries it. */
    const bound = await gateway.setConfig('s1', '', 'model', 'zai/glm-5.4', 'high')
    assert.equal(bound.ok, true, bound.detail)
    assert.deepEqual(configOnDisk(stage.root).model, { dsh: { model: 'zai/glm-5.4', effort: 'high' } }, 'the effort landed bound to its route')
    const readBack = await gateway.readConfig('s1', '')
    assert.equal(readBack.ok, true, String(readBack.refusal?.detail ?? ''))
    assert.deepEqual(
      readBack.entries['model']?.value,
      { dsh: { model: 'zai/glm-5.4', effort: 'high' } },
      'the latest read-back carries the bound selection the write landed',
    )
    /* The routes cell the panel reads beside the values: the live registry, efforts included —
     * deep-equal whole, so a read-back that loses the levels or the default goes red here. */
    assert.deepEqual(
      readBack.routes,
      [
        {
          provider: 'zai',
          model: 'glm-5.4',
          name: 'GLM-5.4',
          providerName: 'Z.ai',
          efforts: ['minimal', 'high'],
          defaultEffort: 'minimal',
        },
      ],
      'the read-back routes carry the registry\'s own levels and default beside the values',
    )

    /* No effort named: the bare route lands, and the engine stores it in the older bare-string
     * spelling — the same legal shape an old record carries, read as the model at its own default. */
    const bare = await gateway.setConfig('s1', '', 'model', 'zai/glm-5.4', '')
    assert.equal(bare.ok, true, bare.detail)
    assert.deepEqual(configOnDisk(stage.root).model, { dsh: 'zai/glm-5.4' }, 'an empty effort writes the bare route — the binding resets')

    /* The machine layer: the global spelling with the flag beside it. */
    const global = await gateway.setGlobalConfig('s1', '', 'model', 'zai/glm-5.4', 'high')
    assert.equal(global.ok, true, global.detail)
    const machine = JSON.parse(readFileSync(join(pinned.home, '.superworker', 'config.json'), 'utf8'))
    assert.deepEqual(machine.model, { dsh: { model: 'zai/glm-5.4', effort: 'high' } }, 'the machine layer landed the bound entry too')

    /* A scalar knob takes no effort: the words layer refuses the flag, and the refusal surfaces
     * as the door's own outcome — nothing is filtered on this side. */
    const refused = await gateway.setConfig('s1', '', 'test_tier', 'minimal', 'high')
    assert.equal(refused.ok, false, 'a scalar knob takes no effort: the engine refuses the line')
    assert.match(String(refused.detail ?? ''), /--effort/)
  })

  /* The line and node doors share the same flag spelling, over a record that holds a line and a node:
   * the line layer is the cycle record's own policies slot, the node layer the node directory's file. */
  const tree = recordTree('model-effort')
  try {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: tree }).ctx)
    const line = await gateway.setLineConfig('s1', '', 'c-1', 'model', 'zai/glm-5.4', 'minimal')
    assert.equal(line.ok, true, line.detail)
    const state = JSON.parse(readFileSync(join(tree, '.superworker', 'state.json'), 'utf8'))
    assert.deepEqual(state.cycles[0].policies?.model, { dsh: { model: 'zai/glm-5.4', effort: 'minimal' } }, 'the line layer landed its own bound entry')
    const node = await gateway.setNodeConfig('s1', '', 'n-1', 'model', 'zai/glm-5.4', 'low')
    assert.equal(node.ok, true, node.detail)
    const nodeConfig = JSON.parse(readFileSync(join(tree, '.superworker', 'nodes', 'n-1', 'config.json'), 'utf8'))
    assert.deepEqual(nodeConfig.model, { dsh: { model: 'zai/glm-5.4', effort: 'low' } }, 'the node layer landed its own bound entry')
  } finally {
    rmSync(tree, { recursive: true, force: true })
  }
})

test('A landed preset backfill reaches the entry: the preset\'s code line forwards, its other fields stay silent', async () => {
  /* `backfillProjectPreset` lands a starter preset as three ordinary project-layer writes, and the
   * `code` field among them must refresh the catalog like any other landed code write. The `general`
   * preset carries `code: off` (`STARTER_PRESETS`), so exactly its first line forwards; the
   * `node_review_rounds` / `review_auto` lines that follow name no `code` and forward nothing. */
  await withStage(await project(), async (stage) => {
    const landed = []
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx, 'superworker', undefined, (argv) => landed.push([...argv]))
    const outcome = await gateway.backfillProjectPreset('s1', '', 'general')
    assert.equal(outcome.ok, true, outcome.detail)
    assert.deepEqual(landed, [['config', 'set', 'code', 'off']], 'the backfill did not forward exactly its `code` line')

    /* The three fields really landed, `code` among them — the deep-equal above is about which line
     * forwarded, not whether the backfill writes at all. */
    const onDisk = configOnDisk(stage.root)
    assert.equal(onDisk.code, 'off', 'the backfill itself did not land the `code` field')
    assert.equal(String(onDisk.node_review_rounds), '0', 'the backfill did not land the preset\'s `node_review_rounds`')
    assert.equal(onDisk.worktree_mode, 'off', 'the backfill did not land the preset\'s `worktree_mode`')
  })
})

test('The machine reading carries the engine\'s preset answer: general, code, and a customized layer all agree', async () => {
  /* The machine door's reading lays one more cell onto itself: the machine layer's own preset
   * standing, read off the engine's judgment (`starterPresetStanding`'s global half) — never
   * re-derived from a field table of this half's own. The assertion is the design's completion
   * line: over each of the three shapes the machine layer can state, the reading's `presetMode`
   * and the engine's own answer over the same config are one word (or one `null`). */
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    const machineConfig = join(pinned.home, '.superworker', 'config.json')
    const cases = [
      ['general', { starter_preset: 'general' }],
      ['code', { starter_preset: 'code' }],
      ['custom', { code: 'on', node_review_rounds: 3 }],
    ]
    for (const [expected, machine] of cases) {
      mkdirSync(join(pinned.home, '.superworker'), { recursive: true })
      writeFileSync(machineConfig, JSON.stringify(machine), 'utf8')
      const reading = await gateway.readGlobalConfig('s1', '')
      assert.equal(reading.ok, true, String(reading.refusal?.detail ?? ''))
      const engine = await starterPresetStanding(stage.root)
      assert.equal(
        reading.presetMode,
        engine.globalPreset,
        `the reading and the engine answered different words over the same config (${expected})`,
      )
      assert.equal(reading.presetMode, expected === 'custom' ? null : expected, 'the fixture really stands in the shape it names')
    }
  })
})

test('The plugin-events door reads the engine\'s degradation slots verbatim: sorted, shaped as the engine wrote them', async () => {
  await withStage(await project(), async (stage) => {
    /* The slots are laid by the engine's own writer, not by hand: the door's reading is judged
     * against the store as the engine really lands it. */
    await recordPluginEvent(stage.root, { kind: 'skipped', cycle: 'c-2', plugin: 'issue', targetHost: 'antigravity', node: 'n-1' })
    await recordPluginEvent(stage.root, { kind: 'fallback', cycle: 'c-1', plugin: 'issue', targetHost: 'antigravity', actualHost: 'dsh', node: 'n-1' })
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)

    const events = await gateway.readPluginEvents('s1', '')
    assert.deepEqual(
      events.map((event) => [event.cycle, event.plugin, event.kind]),
      [['c-1', 'issue', 'fallback'], ['c-2', 'issue', 'skipped']],
      'sorted by cycle then plugin, every slot the store holds',
    )
    assert.equal(events[0].targetHost, 'antigravity')
    assert.equal(events[0].actualHost, 'dsh', 'a fallback names where the node really opens')
    assert.equal(events[0].reason, 'host_offline')
    assert.equal(events[0].node, 'n-1')

    /* The slot is one per (cycle, plugin): a repeated event grows the count the writer keeps. */
    await recordPluginEvent(stage.root, { kind: 'skipped', cycle: 'c-2', plugin: 'issue', targetHost: 'antigravity', node: 'n-1' })
    const again = await gateway.readPluginEvents('s1', '')
    assert.equal(again.find((event) => event.cycle === 'c-2')?.count, 2, 'one slot per pair, overwritten with the count grown')
  })
})

test('The dismiss door washes one (cycle, plugin) slot, leaves the rest alone, and answers ok when the slot is not there', async () => {
  await withStage(await project(), async (stage) => {
    await recordPluginEvent(stage.root, { kind: 'skipped', cycle: 'c-1', plugin: 'issue', targetHost: 'antigravity', node: 'n-1' })
    await recordPluginEvent(stage.root, { kind: 'skipped', cycle: 'c-1', plugin: 'file-split', targetHost: 'antigravity', node: 'n-1' })
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)

    assert.deepEqual(await gateway.dismissPluginEvent('s1', '', 'c-1', 'issue'), { ok: true, text: '' })
    const left = await gateway.readPluginEvents('s1', '')
    assert.deepEqual(left.map((event) => event.plugin), ['file-split'], 'only the named slot went')

    assert.deepEqual(
      await gateway.dismissPluginEvent('s1', '', 'c-1', 'issue'),
      { ok: true, text: '' },
      'an absent slot is already the answer — the wash is idempotent',
    )
    assert.deepEqual(await gateway.dismissPluginEvent('s1', '', '', 'issue'), { ok: false, code: 'arg-not-allowed', detail: 'cycle' })
    assert.deepEqual(await gateway.dismissPluginEvent('s1', '', 'c-1', ''), { ok: false, code: 'arg-not-allowed', detail: 'plugin' })
  })
})

test('resetGlobalConfig clears host-keyed global model and plugin *_model overrides', async () => {
  await withStage(await project(), async (stage) => {
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root }).ctx)
    mkdirSync(join(pinned.home, '.superworker'), { recursive: true })
    const machineConfig = join(pinned.home, '.superworker', 'config.json')
    writeFileSync(
      machineConfig,
      JSON.stringify({
        starter_preset: 'code',
        model: { dsh: { model: 'zai/glm-5.4', effort: 'high' } },
        issue_pool_model: { dsh: 'zai/glm-5.4' },
      }),
      'utf8',
    )

    const outcome = await gateway.resetGlobalConfig('s1', '')
    assert.equal(outcome.ok, true, outcome.detail)
    assert.deepEqual(
      JSON.parse(readFileSync(machineConfig, 'utf8')),
      {},
      'both host-keyed global model and plugin *_model overrides are cleared on reset',
    )
  })
})

test('readConfig scans model routes only once even when reading project and global layers together', async () => {
  await withStage(await project(), async (stage) => {
    let providerScans = 0
    const llm = {
      listProviders: () => {
        providerScans += 1
        return [{ id: 'zai', name: 'Z.ai' }]
      },
      listModels: async () => [{ id: 'glm-5.4', name: 'GLM-5.4' }],
    }
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: stage.root, services: { llm } }).ctx)
    const reading = await gateway.readConfig('s1', '')
    assert.equal(reading.ok, true, String(reading.refusal?.detail ?? ''))
    assert.equal(providerScans, 1, 'readConfig shares one modelRoutesOf scan across project and global reads')
  })
})
