/* The external stop bridge: the door an outside harness knocks on when a session this host
 * dispatched to it finishes a round, and the low poll that carries a line when the knock is
 * missed. Every case runs the real engine over a real record directory in a temporary root and
 * a real loopback HTTP door; the Antigravity machine seams are stand-ins (a temp home, a stub
 * pid table and stub loopback answers), so no case reads this machine's own `~/.gemini`. What
 * is pinned is the door's decisions — a knock with wrong credentials is refused, an unregistered
 * session is ignored, a stop with background work still out (`fullyIdle: false`) is ignored and
 * keeps the watch, a registered fully idle knock carries the line on, and a missed knock is
 * caught by the poll — plus the routing knob that arms the whole bridge.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { defaultAntigravityDeps, loopbackRequest } from '../src/host/antigravity-adapter/machine.ts'
import { dispatchCell, installRelay } from '../src/host/relay.ts'
import {
  antigravityErrorBackoffMsOf,
  antigravityErrorRetryLimitOf,
  antigravityFallbackModelsOf,
  dispatchHostOf,
  STOP_ERROR_TEXT_CAP,
} from '../src/host/seams.ts'
import { antigravityProbeOf, installStopBridge, STOP_COOKIE, STOP_DISCOVERY_SEGMENTS, STOP_PATH } from '../src/host/stop-bridge.ts'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { layRecordTree } from './helpers/record-layout.mjs'
import { drainFor, until } from './helpers/wait.mjs'

/* The engine reads this machine's layer (`<home>/.superworker/config.json`) during dispatch
 * preparation; these cases pin it to a temporary home, never the machine's own. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR', 'DSH_HOME'], 'superworker-stop-bridge-home-')
test.after(pinned.restore)

/** A real workspace root with a real `.superworker` in it: the layout files, the graph, and one active line holding `holding`. */
function rigRecordRoot(holding) {
  const root = mkdtempSync(join(tmpdir(), 'superworker-stop-bridge-ws-'))
  const nodes = {}
  for (const id of [...new Set(['n-1', 'n-2', ...holding])]) {
    nodes[id] = { status: 'todo', title: `cell ${id}`, mode: 'auto', dependencies: [] }
  }
  layRecordTree(root, {
    nodes,
    cycles: [{ id: 'c-1', holding: holding.map((id) => ({ id, since: '2026-10-18T00:00:00Z' })), path: [] }],
  })
  return root
}

/** The claim a dispatch leaves, as it is on disk. */
const claimPath = (root, cycle, node) => join(root, '.superworker', 'meta', 'launch', cycle, node, 'started')

/** Settle the records the way an external close leaves them: the closed node delivered, the next one pinned in hand. */
async function settleClose(root, closed, next) {
  const ideas = JSON.parse(await readFile(join(root, '.superworker', 'ideas.json'), 'utf8'))
  ideas.nodes[closed].status = 'completed'
  await writeFile(join(root, '.superworker', 'ideas.json'), JSON.stringify(ideas))
  const state = JSON.parse(await readFile(join(root, '.superworker', 'state.json'), 'utf8'))
  state.cycles[0].holding = [{ id: next, since: '2026-10-18T00:01:00Z' }]
  await writeFile(join(root, '.superworker', 'state.json'), JSON.stringify(state))
}

/** A workspace-files port that reads the real record directory, the way the real gateway does. */
function fsPort(root) {
  const absent = (path) => Object.assign(new Error(`absent: ${path}`), { code: 'workspace-file/not-found' })
  return {
    async list(scope, dir) {
      let entries
      try {
        entries = readdirSync(join(scope?.workspaceRoot ?? root, dir), { withFileTypes: true })
      } catch {
        throw absent(dir)
      }
      return {
        path: dir,
        entries: entries.map((entry) => ({
          name: entry.name,
          type: entry.isFile() ? 'file' : entry.isDirectory() ? 'directory' : 'other',
        })),
        truncated: false,
      }
    },
    async read(scope, path, range) {
      let text
      try {
        text = await readFile(join(scope?.workspaceRoot ?? root, path), 'utf8')
      } catch {
        throw absent(path)
      }
      return { path, text: text.split('\r\n').join('\n'), range, truncated: false }
    },
  }
}

/** The host context stand-in: the record behind the port, an event bus, a logger, and the workspace seam the opener attaches through. */
function context({ root, agents, config } = {}) {
  const entities = new Map()
  return fakeContext({
    port: fsPort(root),
    sessionCwd: root,
    sandboxRoot: root,
    config,
    bus: true,
    logger: true,
    services: {
      sessions: {},
      agents: agents.registry,
      workspaceRegistry: {
        create: async (path) => {
          let entity = entities.get(path)
          if (entity === undefined) {
            entity = { attachSession: async () => {} }
            entities.set(path, entity)
          }
          return entity
        },
      },
    },
  })
}

/* ── the Antigravity machine, as stand-ins: a temp home with one alive hub file, and a stub
 *    loopback seam that records every call and answers from what the case hands in. ── */

/** `file://` spelling of a plain path — the URI form the project configs carry. */
function fileUriOf(path) {
  const slashed = path.split(sep).join('/')
  return `file://${slashed.startsWith('/') ? '' : '/'}${slashed}`
}

/** A temp home holding one alive hub (pid 4 on port 4) and one project claiming `folder` for the dispatch's mapping. */
function agHome(folder) {
  const home = mkdtempSync(join(tmpdir(), 'superworker-stop-bridge-ag-'))
  const daemon = join(home, '.gemini', 'antigravity', 'daemon')
  const projectDir = join(home, '.gemini', 'config', 'projects')
  mkdirSync(daemon, { recursive: true })
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(daemon, 'hub_4.json'), JSON.stringify({ pid: 4, httpPort: 4, csrfToken: 'tok-4' }))
  utimesSync(join(daemon, 'hub_4.json'), new Date(4000), new Date(4000))
  writeFileSync(
    join(projectDir, 'proj-1.json'),
    JSON.stringify({ id: 'proj-1', projectResources: { resources: [{ gitFolder: { folderUri: fileUriOf(folder) } }] } }),
  )
  return {
    home,
    restore: () => rmSync(home, { recursive: true, force: true }),
  }
}

/**
 * The adapter's machine seams as stubs: every loopback call is recorded, `CreateConversation`
 * mints `conv-<n>` in arrival order, and `GetConversation` answers whatever the case's `onGet`
 * hands back (a runState spelling, a status, or a failure).
 */
function antigravityDepsStub({ home, onGet } = {}) {
  const calls = []
  let created = 0
  const request = async (url, init = {}) => {
    calls.push({ url, init })
    if (url.endsWith('/healthz')) return { status: 200, text: '{"status":"ok"}' }
    if (url.endsWith('ListConversations')) return { status: 200, text: '{"conversations":[]}' }
    if (url.endsWith('CreateConversation')) {
      created += 1
      return { status: 200, text: JSON.stringify({ id: `conv-${created}` }) }
    }
    if (url.endsWith('GetConversation')) return onGet !== undefined ? onGet(init) : { status: 200, text: JSON.stringify({ state: { runState: 'RUN_STATE_RUNNING' } }) }
    return { status: 404, text: `unexpected ${url}` }
  }
  const deps = {
    ...defaultAntigravityDeps(),
    homedir: () => home,
    pidIsAlive: () => true,
    listeningPorts: async () => new Map([[4, [4]]]),
    request,
  }
  return { deps, calls, createdCount: () => created }
}

/** The knob that arms the bridge; the same object both installs read. */
const agConfig = { dispatchHost: 'antigravity' }

/**
 * One full rig: a record root, the external machine, the bridge (armed by the knob) and the relay
 * carrying the bridge's seat. The poll is fast enough for a case to wait out, and every case's
 * `finally` must call `cleanup()`.
 */
async function bridgeRig({ pollIntervalMs = 30, probe, onGet, config = agConfig } = {}) {
  const root = rigRecordRoot(['n-1'])
  const real = realpathSync(root)
  const agents = fakeAgents()
  const host = context({ root, agents, config })
  const ctx = host.ctx
  const place = agHome(real)
  const machine = antigravityDepsStub({ home: place.home, onGet })
  const bridge = installStopBridge(ctx, config, {
    antigravityDeps: machine.deps,
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
    ...(probe === undefined ? {} : { probe }),
  })
  const installOff = installRelay(ctx, config, bridge)
  await until(() => bridge.portOf() !== undefined, 'the door came up')
  let cleanupDone = false
  const cleanup = () => {
    if (cleanupDone) return
    cleanupDone = true
    installOff()
    bridge.dispose()
    place.restore()
    rmSync(root, { recursive: true, force: true })
  }
  return { root, real, agents, ctx, warnings: host.warnings, bridge, machine, cleanup }
}

/** One knock on the door, with the credential and body a case names. */
async function knock(port, { token, cookie, sessionId, fullyIdle, path = STOP_PATH, method = 'POST', body } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (cookie !== undefined) headers.cookie = cookie
  else if (token !== undefined) headers.cookie = `${STOP_COOKIE}=${token}`
  const payload = body ?? (sessionId === undefined ? undefined : JSON.stringify({ sessionId, fullyIdle }))
  return loopbackRequest(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: payload }),
  })
}

/** One knock's answer, as the door spelled it. */
const answerOf = (response) => JSON.parse(response.text)

/** Open the rig's first leg the way every dispatch walks: the cell lands on the external host, the registration is made. */
async function openFirstLeg(rig) {
  const outcome = await dispatchCell(rig.ctx, 'caller', rig.root, 'c-1', 'n-1')
  assert.equal(outcome.ok, true, JSON.stringify(outcome))
  assert.equal(outcome.session, 'conv-1', 'the session the external host minted is the one the answer names')
  assert.equal(rig.agents.created.length, 0, 'no session of this host is built for an external cell')
  return outcome
}

/* ── the routing knob ── */

test('The routing knob reads loosely: the factory is this host, a wrapped field is unwrapped, an unknown word is the factory', () => {
  assert.equal(dispatchHostOf(undefined), 'dsh')
  assert.equal(dispatchHostOf(null), 'dsh')
  assert.equal(dispatchHostOf({}), 'dsh')
  assert.equal(dispatchHostOf({ dispatchHost: 'antigravity' }), 'antigravity')
  assert.equal(dispatchHostOf({ dispatchHost: { get: () => 'antigravity' } }), 'antigravity', 'a schema-wrapped field answers through its getter')
  assert.equal(dispatchHostOf({ dispatchHost: 'some-future-host' }), 'dsh', 'a word this build does not spell answers the factory')
  assert.equal(dispatchHostOf({ dispatchHost: 42 }), 'dsh')
})

test('The factory routing starts inert (no door, no token) and arms lazily on first external register', async () => {
  for (const config of [undefined, { dispatchHost: 'dsh' }]) {
    const root = mkdtempSync(join(tmpdir(), 'sw-lazy-bridge-'))
    const bridge = installStopBridge(fakeContext({}).ctx, config)
    try {
      assert.equal(bridge.portOf(), undefined, 'no listener is bound before any external registration')
      assert.equal(bridge.token, '', 'no credential is minted before any external registration')
      bridge.register('conv-x', root, 'c-1', 'n-x')
      await until(() => bridge.portOf() !== undefined && existsSync(join(root, ...STOP_DISCOVERY_SEGMENTS)), 'lazy arm binds port and writes discovery file')
      assert.ok(bridge.token.length > 0, 'token is minted when lazily armed')
      const discovery = JSON.parse(readFileSync(join(root, ...STOP_DISCOVERY_SEGMENTS), 'utf8'))
      assert.equal(discovery.port, bridge.portOf())
      assert.equal(discovery.token, bridge.token)
    } finally {
      bridge.dispose()
      rmSync(root, { recursive: true, force: true })
    }
  }
})

/* ── the route and the door, end to end ── */

test('The routed dispatch opens on the external host, registers the session, and publishes the door for the hook to read', async () => {
  const rig = await bridgeRig()
  try {
    await openFirstLeg(rig)
    const create = rig.machine.calls.find((call) => call.url.endsWith('CreateConversation'))
    assert.ok(create !== undefined, 'the open reached the hub')
    const body = JSON.parse(create.init.body)
    assert.equal(body.title, 'superworker c-1/n-1')
    assert.deepEqual(body.tags, ['superworker', 'c-1', 'n-1'])
    assert.equal(body.projectId, 'proj-1')
    /* The open reads the prompt through the workspace-files port, which moves lines, not bytes:
     * the dispatched prompt is the file's content at that spelling, whatever the disk spelled. */
    const prompt = (await readFile(join(rig.root, '.superworker', 'meta', 'launch', 'c-1', 'n-1', 'prompt.txt'), 'utf8')).split('\r\n').join('\n')
    assert.equal(body.prompt[0].text, prompt, 'the prompt handed out is the one dispatch preparation landed')
    assert.ok(existsSync(claimPath(rig.root, 'c-1', 'n-1')), 'the claim lands with the dispatch, host aside')

    const discovery = JSON.parse(await readFile(join(rig.root, '.superworker', 'meta', 'stop-callback.json'), 'utf8'))
    assert.equal(discovery.kind, 'superworker-stop-callback')
    assert.equal(discovery.port, rig.bridge.portOf(), 'the file names the port the door took')
    assert.equal(discovery.path, STOP_PATH)
    assert.equal(discovery.cookie, STOP_COOKIE)
    assert.equal(discovery.token, rig.bridge.token, 'the file carries the credential a hook knocks with')

    /* The bridge's own poll reads the hub through the same stub: while the runState says running,
     * the watch stays and nothing advances. */
    await drainFor(200)
    assert.equal(rig.machine.createdCount(), 1, 'the poll leaves a running session alone')
  } finally {
    rig.cleanup()
  }
})

test('A knock with wrong or missing credentials is refused, and nothing advances', async () => {
  const rig = await bridgeRig()
  try {
    await openFirstLeg(rig)
    await settleClose(rig.root, 'n-1', 'n-2')

    const wrong = await knock(rig.bridge.portOf(), { token: 'not-the-minted-token', sessionId: 'conv-1', fullyIdle: true })
    assert.equal(wrong.status, 403)
    assert.equal(answerOf(wrong).reason, 'bad-credentials')
    const missing = await knock(rig.bridge.portOf(), { cookie: 'other-cookie=value', sessionId: 'conv-1', fullyIdle: true })
    assert.equal(missing.status, 403)
    assert.equal(answerOf(missing).reason, 'bad-credentials')

    await drainFor(300)
    assert.equal(rig.machine.createdCount(), 1, 'a refused knock opens no next leg')
    assert.ok(!existsSync(claimPath(rig.root, 'c-1', 'n-2')), 'no claim lands behind a refused knock')
  } finally {
    rig.cleanup()
  }
})

test('A knock for a session that is not registered is ignored, and the registered watch is untouched by it', async () => {
  const rig = await bridgeRig()
  try {
    await openFirstLeg(rig)
    await settleClose(rig.root, 'n-1', 'n-2')

    const stranger = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-someone-else', fullyIdle: true })
    assert.equal(stranger.status, 200)
    assert.deepEqual(answerOf(stranger), { ok: true, action: 'ignored', reason: 'session-not-registered' })
    await drainFor(300)
    assert.equal(rig.machine.createdCount(), 1, 'an unknown session opens no next leg')

    /* The real session's own knock still lands: the stranger's did not consume anything. */
    const own = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-1', fullyIdle: true })
    assert.deepEqual(answerOf(own), { ok: true, action: 'settled' })
    await until(
      () => rig.machine.createdCount() >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg opened after the registered session\'s own knock',
    )
  } finally {
    rig.cleanup()
  }
})

test('A stop with background work still out is ignored and keeps the watch; the fully idle stop at the round\'s true end is the one that judges', async () => {
  const rig = await bridgeRig()
  try {
    await openFirstLeg(rig)
    await settleClose(rig.root, 'n-1', 'n-2')

    /* The Phase 0 probe's hard boundary: an intermediate stop (a background task holding the
     * round open) arrives fullyIdle: false — ignored, and the watch must survive it. */
    const middle = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-1', fullyIdle: false })
    assert.equal(middle.status, 200)
    assert.deepEqual(answerOf(middle), { ok: true, action: 'ignored', reason: 'not-fully-idle' })
    await drainFor(300)
    assert.equal(rig.machine.createdCount(), 1, 'an intermediate stop opens no next leg')

    const end = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-1', fullyIdle: true })
    assert.deepEqual(answerOf(end), { ok: true, action: 'settled' })
    await until(
      () => rig.machine.createdCount() >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg opened by the fully idle knock',
    )
    const next = JSON.parse(rig.machine.calls.filter((call) => call.url.endsWith('CreateConversation'))[1].init.body)
    assert.deepEqual(next.tags, ['superworker', 'c-1', 'n-2'], 'the leg the judge carried is the plan\'s next cell')

    /* The watch was consumed with the notice: the same session knocking again is a stranger now. */
    const again = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-1', fullyIdle: true })
    assert.deepEqual(answerOf(again), { ok: true, action: 'ignored', reason: 'session-not-registered' })
  } finally {
    rig.cleanup()
  }
})

test('A knock that is not one is answered for what it is, and none of them judge', async () => {
  const rig = await bridgeRig()
  try {
    await openFirstLeg(rig)
    const port = rig.bridge.portOf()
    const good = { token: rig.bridge.token }
    const wrongPath = await knock(port, { ...good, path: '/superworker/other', sessionId: 'conv-1', fullyIdle: true })
    assert.equal(wrongPath.status, 404)
    const wrongMethod = await knock(port, { ...good, method: 'GET' })
    assert.equal(wrongMethod.status, 405)
    const badJson = await knock(port, { ...good, body: '{not json' })
    assert.equal(badJson.status, 400)
    const noSession = await knock(port, { ...good, body: JSON.stringify({ fullyIdle: true }) })
    assert.equal(noSession.status, 400)
    await drainFor(300)
    assert.equal(rig.machine.createdCount(), 1, 'none of these knocks judged anything')
  } finally {
    rig.cleanup()
  }
})

/* ── the poll: the road a missed knock is caught by ── */

test('The poll catches a missed knock: idle judges once and the watch ends; running keeps watching', async () => {
  const probeCalls = []
  let phase = 'running'
  const rig = await bridgeRig({ probe: async (sessionId) => { probeCalls.push({ sessionId, phase }); return phase } })
  try {
    await openFirstLeg(rig)
    await settleClose(rig.root, 'n-1', 'n-2')

    await drainFor(250)
    const runningLooks = probeCalls.filter((call) => call.phase === 'running').length
    assert.ok(runningLooks >= 1, `the poll probed the watch ${probeCalls.length} time(s) while it ran`)
    assert.equal(rig.machine.createdCount(), 1, 'a running session opens no next leg')

    phase = 'idle'
    await until(
      () => rig.machine.createdCount() >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg opened by the poll after the idle reading',
    )
    /* A tick already in flight when the judge dropped the entry may probe once more; let it land
     * before the snapshot, then a quiet stretch must stay quiet — a still-seated watch would
     * grow by several intervals over the same stretch. */
    await drainFor(150)
    const afterJudge = probeCalls.length
    await drainFor(300)
    assert.equal(probeCalls.length, afterJudge, 'the watch ended with its judged notice: the poll stops probing it')
  } finally {
    rig.cleanup()
  }
})

test('The poll reads a gone session as the end of the watch: it judges once and stops probing', async () => {
  const probeCalls = []
  let phase = 'running'
  const rig = await bridgeRig({ probe: async (sessionId) => { probeCalls.push({ sessionId, phase }); return phase } })
  try {
    await openFirstLeg(rig)
    await settleClose(rig.root, 'n-1', 'n-2')
    phase = 'gone'
    await until(
      () => rig.machine.createdCount() >= 2 && existsSync(claimPath(rig.root, 'c-1', 'n-2')),
      'the next leg opened by the poll after the gone reading',
    )
    await drainFor(150)
    const afterJudge = rig.machine.createdCount()
    const probesAfterJudge = probeCalls.length
    await drainFor(300)
    assert.equal(rig.machine.createdCount(), afterJudge, 'a gone session is judged once, not every tick')
    assert.equal(probeCalls.length, probesAfterJudge, 'the watch ended with its judged notice: the poll stops probing it')
  } finally {
    rig.cleanup()
  }
})

test('The real probe reads the hub and maps the runState vocabulary; it never reads an unaskable question as an answer', async () => {
  const root = rigRecordRoot(['n-1'])
  const place = agHome(realpathSync(root))
  try {
    const runState = (spelling, status = 200) => ({ status, text: JSON.stringify({ state: { runState: spelling } }) })
    const cases = [
      ['RUN_STATE_IDLE', 'idle'],
      ['RUN_STATE_RUNNING', 'running'],
      ['RUN_STATE_CANCELLING', 'cancelling'],
      ['RUN_STATE_SOMETHING_NEW', 'other'],
    ]
    for (const [spelling, expected] of cases) {
      const machine = antigravityDepsStub({ home: place.home, onGet: () => runState(spelling) })
      assert.equal(await antigravityProbeOf(machine.deps)('conv-1'), expected, `${spelling} maps to ${expected}`)
    }
    const gone = antigravityDepsStub({ home: place.home, onGet: () => ({ status: 404, text: 'no such conversation' }) })
    assert.equal(await antigravityProbeOf(gone.deps)('conv-1'), 'gone', 'a 404 is the one answer that may say gone')
    const broken = antigravityDepsStub({ home: place.home, onGet: () => ({ status: 500, text: 'boom' }) })
    assert.equal(await antigravityProbeOf(broken.deps)('conv-1'), 'unreachable', 'a broken answer is unreachable, not gone')
    const empty = mkdtempSync(join(tmpdir(), 'superworker-stop-bridge-ag-empty-'))
    try {
      const offline = antigravityDepsStub({ home: empty })
      assert.equal(await antigravityProbeOf(offline.deps)('conv-1'), 'unreachable', 'no hub at all is unreachable')
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  } finally {
    place.restore()
    rmSync(root, { recursive: true, force: true })
  }
})

test('The real probe prefers the sidecar road: the registry word maps to the phase vocabulary, the hub only after a skip', async () => {
  const root = rigRecordRoot(['n-1'])
  const place = agHome(realpathSync(root))
  try {
    /* One alive hub (pid 4) and one alive sidecar (pid 6) in the same temp home: the probe must
     * prefer the sidecar whenever its discovery file survives the chain. */
    const dataDir = join(place.home, '.gemini', 'config', 'plugins', 'antigravity-superworker', 'data')
    mkdirSync(dataDir, { recursive: true })
    const discoveryFile = join(dataDir, 'sidecar-discovery.json')
    writeFileSync(
      discoveryFile,
      JSON.stringify({
        kind: 'superworker-sidecar',
        plugin: 'antigravity-superworker',
        protocolVersion: '1',
        pid: 6,
        port: 6,
        host: '127.0.0.1',
        token: 'tok-sidecar-0123456789abcdef',
        startedAt: '2026-01-01T00:00:00Z',
      }),
    )
    const session = (state) => ({
      status: 200,
      text: JSON.stringify({ ok: true, session: { id: 'conv-1', project: '/ws', state, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' } }),
    })
    const deps = (onStatus) => ({
      ...defaultAntigravityDeps(),
      homedir: () => place.home,
      pidIsAlive: (pid) => pid === 4 || pid === 6,
      listeningPorts: async () => new Map([[4, [4]]]),
      request: async (url, init = {}) => {
        if (url.endsWith('/health')) return { status: 200, text: JSON.stringify({ ok: true, pid: 6, uptimeMs: 1, sessions: 1 }) }
        if (url.includes('/sessions/status')) return onStatus(init, url)
        if (url.endsWith('/healthz')) return { status: 200, text: '{"status":"ok"}' }
        if (url.endsWith('ListConversations')) return { status: 200, text: '{"conversations":[]}' }
        if (url.endsWith('GetConversation')) return { status: 200, text: JSON.stringify({ state: { runState: 'RUN_STATE_IDLE' } }) }
        return { status: 404, text: `unexpected ${url}` }
      },
    })
    const cases = [
      ['idle', 'idle'],
      ['running', 'running'],
      ['stopping', 'cancelling'],
      ['stopped', 'gone'],
      ['failed', 'other'],
      ['created', 'other'],
      ['unknown', 'other'],
    ]
    for (const [word, expected] of cases) {
      const machine = deps(() => session(word))
      assert.equal(await antigravityProbeOf(machine)('conv-1'), expected, `a ${word} session maps to ${expected}`)
    }
    const refused = deps(() => ({ status: 401, text: 'unauthorized' }))
    assert.equal(await antigravityProbeOf(refused)('conv-1'), 'unreachable', 'an auth refusal is unanswerable, never a gone')
    const healthUnauthorized = {
      ...deps(() => session('idle')),
      request: async (url) => {
        if (url.endsWith('/health')) return { status: 401, text: 'unauthorized' }
        throw new Error(`unexpected fallback call to ${url}`)
      },
    }
    assert.equal(
      await antigravityProbeOf(healthUnauthorized)('conv-1'),
      'unreachable',
      'sidecar-unauthorized returns unreachable without falling back to the hub',
    )
    const asked = deps((init) => {
      assert.equal(init.headers.authorization, 'Bearer tok-sidecar-0123456789abcdef', 'the status call carries the file\'s bearer token')
      return session('idle')
    })
    assert.equal(await antigravityProbeOf(asked)('conv-1'), 'idle')
    /* The skip road: with the discovery file gone the probe walks the hub again. */
    rmSync(discoveryFile)
    const hubRoad = deps(() => session('idle'))
    assert.equal(await antigravityProbeOf(hubRoad)('conv-1'), 'idle', 'a skipped sidecar falls through to the hub walk')
  } finally {
    place.restore()
    rmSync(root, { recursive: true, force: true })
  }
})

/* ── the error-aware notice: the upstream words the door parses and the recovery they arm ── */

test('The recovery knobs read loosely: factories on junk, floors on numbers, lists trimmed and deduped', () => {
  assert.equal(antigravityErrorRetryLimitOf(undefined), 2, 'no settings at all answers the factory')
  assert.equal(antigravityErrorRetryLimitOf({ antigravityErrorRetryLimit: { get: () => 5 } }), 5, 'a schema-wrapped field answers through its getter')
  assert.equal(antigravityErrorRetryLimitOf({ antigravityErrorRetryLimit: 0 }), 0, 'zero is a chain of one (the fallback road)')
  assert.equal(antigravityErrorRetryLimitOf({ antigravityErrorRetryLimit: -3 }), 0, 'a negative is floored at the bound')
  assert.equal(antigravityErrorRetryLimitOf({ antigravityErrorRetryLimit: 2.9 }), 2, 'a fraction is floored to a whole attempt')
  assert.equal(antigravityErrorRetryLimitOf({ antigravityErrorRetryLimit: 'many' }), 2, 'a word this build cannot read answers the factory')
  assert.equal(antigravityErrorBackoffMsOf(undefined), 2000)
  assert.equal(antigravityErrorBackoffMsOf({ antigravityErrorBackoffMs: { get: () => 0 } }), 0, 'zero waits nothing')
  assert.equal(antigravityErrorBackoffMsOf({ antigravityErrorBackoffMs: -50 }), 0)
  assert.equal(antigravityErrorBackoffMsOf({ antigravityErrorBackoffMs: null }), 2000)
  assert.deepEqual(antigravityFallbackModelsOf(undefined), [])
  assert.deepEqual(
    antigravityFallbackModelsOf({ antigravityFallbackModels: { get: () => [' prov/a ', 'prov/b', 'prov/a', 42, '   '] } }),
    ['prov/a', 'prov/b'],
    'only trimmed non-empty routes survive, repeats dropped, order kept',
  )
  assert.deepEqual(antigravityFallbackModelsOf({ antigravityFallbackModels: 'prov/a' }), [], 'a scalar where a list belongs is the factory list')
})

test('An errored round passes through the door: the reason and its bounded error reach the judge, and the recovery re-dispatches the same cell', async () => {
  const rig = await bridgeRig({ config: { dispatchHost: 'antigravity', antigravityErrorRetryLimit: 2, antigravityErrorBackoffMs: 0 } })
  try {
    await openFirstLeg(rig)
    const upstream = 'region blocked by upstream gateways: '.repeat(40)
    const answer = await knock(rig.bridge.portOf(), {
      token: rig.bridge.token,
      sessionId: 'conv-1',
      fullyIdle: true,
      body: JSON.stringify({ sessionId: 'conv-1', fullyIdle: true, terminationReason: 'ERROR', error: upstream }),
    })
    /* The judge ran inside the knock: the recovery chain answered by re-dispatching the cell. */
    assert.deepEqual(answerOf(answer), { ok: true, action: 'settled' })
    const creates = rig.machine.calls.filter((call) => call.url.endsWith('CreateConversation'))
    assert.equal(creates.length, 2, 'the errored round was re-dispatched to the external host')
    const retried = JSON.parse(creates[1].init.body)
    assert.deepEqual(retried.tags, ['superworker', 'c-1', 'n-1'], 'the recovery re-dispatches the same cell')
    assert.equal(retried.model, undefined, 'the same-model stage names no route of its own')

    const observed = rig.warnings.find((line) => line.includes('terminationReason=ERROR') && line.includes('retriable=yes'))
    assert.ok(observed !== undefined, `the judge observed the upstream reason: ${JSON.stringify(rig.warnings)}`)
    const at = observed.indexOf('error="')
    assert.ok(at > 0, 'the error summary rides the observation')
    const carried = observed.slice(at + 7, observed.lastIndexOf('"'))
    assert.ok(carried.startsWith('region blocked'), `the summary names the upstream words: ${carried.slice(0, 60)}`)
    assert.ok(carried.endsWith('…'), 'the truncation announces itself')
    assert.ok(carried.length - 1 <= STOP_ERROR_TEXT_CAP, `the carried text is the capped slice plus the marker (${carried.length} chars)`)

    /* The re-dispatched session is registered like any routed one: its own plain knock is judged. */
    const retriedKnock = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-2', fullyIdle: true })
    assert.deepEqual(answerOf(retriedKnock), { ok: true, action: 'wait' }, 'the plan says wait, and a notice without a reason recovers nothing')
    const spent = await knock(rig.bridge.portOf(), { token: rig.bridge.token, sessionId: 'conv-1', fullyIdle: true })
    assert.deepEqual(answerOf(spent), { ok: true, action: 'ignored', reason: 'session-not-registered' }, 'the first notice was consumed with its judge')
  } finally {
    rig.cleanup()
  }
})

test('The door is not weakened by the notice: an errored round with background work out is still ignored, and wrong credentials still lose', async () => {
  const rig = await bridgeRig({ config: { dispatchHost: 'antigravity', antigravityErrorRetryLimit: 2, antigravityErrorBackoffMs: 0 } })
  try {
    await openFirstLeg(rig)
    const middle = await knock(rig.bridge.portOf(), {
      token: rig.bridge.token,
      sessionId: 'conv-1',
      fullyIdle: false,
      body: JSON.stringify({ sessionId: 'conv-1', fullyIdle: false, terminationReason: 'ERROR', error: 'boom' }),
    })
    assert.equal(middle.status, 200)
    assert.deepEqual(answerOf(middle), { ok: true, action: 'ignored', reason: 'not-fully-idle' })
    await drainFor(150)
    assert.equal(rig.machine.createdCount(), 1, 'an errored intermediate stop judges nothing and opens nothing')
    const stranger = await knock(rig.bridge.portOf(), {
      token: 'not-the-minted-token',
      sessionId: 'conv-1',
      fullyIdle: true,
      body: JSON.stringify({ sessionId: 'conv-1', fullyIdle: true, terminationReason: 'ERROR', error: 'boom' }),
    })
    assert.equal(stranger.status, 403, 'the credential check precedes the body, notice or not')
    await drainFor(150)
    assert.equal(rig.machine.createdCount(), 1, 'a refused knock opens no recovery either')
  } finally {
    rig.cleanup()
  }
})
