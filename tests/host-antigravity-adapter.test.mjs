/* The Antigravity adapter: the hub road a dispatch rides on this machine's Antigravity app.
 *
 * Every case here reads stand-in seams only — the home directory is a fresh temp tree, the pid
 * table and the loopback HTTP answers are stubs, so no case ever reads this machine's own
 * `~/.gemini` or speaks through its proxy environment. The one real wire is the loopback-invariant
 * case, which talks to an in-process `node:http` server bound to 127.0.0.1 and nothing else. What
 * is pinned is behaviour and identity: the newest-first validation chain over stale and mislisted
 * hub files, the explicit refusal when no hub survives, the no-proxy property of the loopback
 * seam, the project mapping's containment and its explicit miss, the create-and-read flow's
 * headers and body, the contract's verb set — `open`, the guarded rework wake, the zero-token
 * transcript usage, the not-carried stop on the hub road and the controlled cancel on the sidecar
 * road — the optional offline pull-up's launch-then-poll, the dispatch preflight's policy readings
 * — never an LS envelope snapshot — and the sidecar road: a discovery file that survives the
 * pid-and-health chain takes open, wake, status and stop through the control plane, a dead pid, a
 * failed probe or a malformed file skips to the hub road, and a tokenless file or a 401 answers
 * as an auth error, never a silent fall-back.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { antigravityAdapterOf } from '../src/host/antigravity-adapter/adapter.ts'
import { conversationRunState, conversationIdsOfList } from '../src/host/antigravity-adapter/hub.ts'
import { batchTargetOfText, defaultAntigravityDeps, loopbackRequest } from '../src/host/antigravity-adapter/machine.ts'
import {
  commandPolicyOf,
  isUnattendedCommandPolicy,
  UNATTENDED_COMMAND_POLICIES,
} from '../src/host/antigravity-adapter/preflight.ts'
import { projectIdForRoot } from '../src/host/antigravity-adapter/project.ts'
import { antigravityApprovalHandlingOf, antigravityLaunchCommandOf } from '../src/host/seams.ts'

/** One hub discovery file's content: pid doubles as the port number, so stubs stay readable. */
const hubBody = (port, overrides = {}) => ({
  pid: port,
  httpsPort: port - 1,
  httpPort: port,
  lsVersion: '2.40.0',
  csrfToken: `tok-${port}`,
  ...overrides,
})

/** One project config's content, the shape `~/.gemini/config/projects/<id>.json` carries. */
const projectBody = (id, folderUri) => ({
  id,
  name: id,
  ...(folderUri === undefined
    ? {}
    : { projectResources: { resources: [{ gitFolder: { folderUri, defaultBranch: 'main' } }] } }),
})

/**
 * A fresh temp home with the two directories laid out: hub discovery files (mtime-settable, so the
 * newest-first walk is exercisable) and project configs. No case reads the machine's own home.
 */
function hubHome({ hubs = [], projects = [] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'superworker-antigravity-home-'))
  const daemon = join(home, '.gemini', 'antigravity', 'daemon')
  const projectDir = join(home, '.gemini', 'config', 'projects')
  mkdirSync(daemon, { recursive: true })
  mkdirSync(projectDir, { recursive: true })
  for (const hub of hubs) {
    const path = join(daemon, `hub_${hub.port}.json`)
    writeFileSync(path, hub.text ?? JSON.stringify(hubBody(hub.port, hub.overrides)))
    if (hub.mtimeMs !== undefined) utimesSync(path, new Date(hub.mtimeMs), new Date(hub.mtimeMs))
  }
  for (const project of projects) writeFileSync(join(projectDir, `${project.id}.json`), JSON.stringify(project.body))
  return {
    home,
    daemon,
    projectDir,
    restore: () => rmSync(home, { recursive: true, force: true }),
  }
}

/** The repo folder and a worktree inside it — the containment a dispatch's workspace root rides on. */
function worktreeOf(home) {
  const repo = join(home, 'repo')
  return { repo, root: join(repo, '.superworker', 'worktrees', 'abc12345') }
}

/** `file://` spelling of a plain path, drive colon included — the URI form the project configs carry. */
function fileUriOf(path) {
  const slashed = path.split(sep).join('/')
  return `file://${slashed.startsWith('/') ? '' : '/'}${slashed}`
}

/**
 * The loopback HTTP seam as a stub: it records every call and answers from a suffix map. A function
 * answer sees the request's init and URL, so a case can answer per port or per header.
 */
function requestStub(map = {}) {
  const calls = []
  const stub = async (url, init = {}) => {
    let answer = { status: 404, text: `unexpected ${url}` }
    for (const [suffix, given] of Object.entries(map)) {
      if (url.endsWith(suffix)) answer = typeof given === 'function' ? given(init, url) : given
    }
    calls.push({ url, init, answer })
    return answer
  }
  return { request: stub, calls }
}

/** The adapter's seams: real temp files, stubbed pid table and stubbed loopback HTTP. */
function rig({ home, pidAlive, ports, map = {}, run, launch, delay } = {}) {
  const { request, calls } = requestStub(map)
  const deps = {
    ...defaultAntigravityDeps(),
    homedir: () => home,
    pidIsAlive: pidAlive ?? (() => true),
    listeningPorts: async () => ports ?? new Map(),
    request,
    runHidden: run ?? (async () => ({ code: 0, stdout: '{}', stderr: '' })),
    launchDetached: launch ?? (async () => undefined),
    delay: delay ?? (async () => undefined),
  }
  return { deps, calls }
}

/** The `agentapi` CLI as the app installs it, under the temp home — the wake's send road. */
function writeCli(home) {
  const bin = join(home, '.gemini', 'antigravity', 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, process.platform === 'win32' ? 'agentapi.bat' : 'agentapi'), 'cli\r\n')
  return join(bin, process.platform === 'win32' ? 'agentapi.bat' : 'agentapi')
}

/** One conversation's brain transcript: JSON lines, or raw text when a case needs a broken file. */
function writeTranscript(home, conversationId, lines) {
  const dir = join(home, '.gemini', 'antigravity', 'brain', conversationId, '.system_generated', 'logs')
  mkdirSync(dir, { recursive: true })
  const body = typeof lines === 'string' ? lines : lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join('\n') + '\n'
  writeFileSync(join(dir, 'transcript_full.jsonl'), body, 'utf8')
  return join(dir, 'transcript_full.jsonl')
}

/* ── the sidecar control plane, as stand-ins: a discovery file laid into the plugin data dir, and
 *    control-plane answers keyed by route. ── */

/** One sidecar discovery file's content: pid doubles as the port number, so stubs stay readable. */
const sidecarBody = (port, overrides = {}) => ({
  kind: 'superworker-sidecar',
  plugin: 'antigravity-superworker',
  protocolVersion: '1',
  pid: port,
  port,
  host: '127.0.0.1',
  token: 'tok-sidecar-0123456789abcdef',
  startedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

/** Lay one sidecar discovery file into the legacy plugin data dir; raw text when a case needs a broken file. */
function writeSidecar(home, port, overrides) {
  const dataDir = join(home, '.gemini', 'config', 'plugins', 'antigravity-superworker', 'data')
  mkdirSync(dataDir, { recursive: true })
  const path = join(dataDir, 'sidecar-discovery.json')
  writeFileSync(path, typeof overrides === 'string' ? overrides : JSON.stringify(sidecarBody(port, overrides)))
  return path
}

/** Lay one sidecar discovery file into Antigravity's hosted PLUGIN_DATA dir. */
function writeHostedSidecar(home, port, overrides) {
  const dataDir = join(home, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker')
  mkdirSync(dataDir, { recursive: true })
  const path = join(dataDir, 'sidecar-discovery.json')
  writeFileSync(path, typeof overrides === 'string' ? overrides : JSON.stringify(sidecarBody(port, overrides)))
  return path
}

/** The sidecar control plane's answers, keyed by route: health names the file's pid, the session routes answer `state`.
 * The status route is keyed whole — its `sessionId` query rides in the URL the stub matches on. */
function sidecarMap(port, { state = 'idle', sessionId = 'sc-9' } = {}) {
  const session = { id: sessionId, project: '/ws', state, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }
  const envelope = (body) => ({ status: 200, text: JSON.stringify({ ok: true, protocolVersion: '1', ...body }) })
  return {
    '/health': { status: 200, text: JSON.stringify({ ok: true, pid: port, uptimeMs: 3, sessions: 1 }) },
    '/projects/register': (init) => envelope({ project: { path: JSON.parse(init.body).path, registeredAt: '2026-01-01T00:00:00Z' } }),
    '/sessions/create': envelope({ session: { ...session, id: 'sc-1' } }),
    [`/sessions/status?sessionId=${sessionId}`]: envelope({ session }),
    '/sessions/wake': envelope({ session: { ...session, state: 'running' } }),
    '/sessions/stop': envelope({ session: { ...session, state: 'stopped' } }),
  }
}

/** `port + path` of one recorded call — the walk's trail, readable at a glance. */
const trailOf = (call) => `${new URL(call.url).port}${new URL(call.url).pathname}`

const ALIVE = { status: 200, text: '{"status":"ok"}' }
const LIST_OK = { status: 200, text: '{"conversations":[]}' }
const CREATE_OK = { status: 200, text: '{"id":"conv-9"}' }

/** One alive hub on port 4 and the repo-mapping project a dispatch needs past discovery. */
function alivePlace() {
  const place = hubHome({ hubs: [{ port: 4, mtimeMs: 4000 }] })
  const { repo } = worktreeOf(place.home)
  writeFileSync(join(place.projectDir, 'proj-1.json'), JSON.stringify(projectBody('proj-1', fileUriOf(repo))))
  return place
}

const ALIVE_PORTS = new Map([[4, [4]]])
const ALIVE_MAP = { '/healthz': ALIVE, ListConversations: LIST_OK, CreateConversation: CREATE_OK }

test('Stale and mislisted hub files are skipped newest-to-oldest for the one alive hub', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    for (const stale of [
      { port: 9, mtimeMs: 9000, text: '{"pid": ' }, // newest: unparseable
      { port: 8, mtimeMs: 8000, overrides: {} }, // pid dead
      { port: 7, mtimeMs: 7000, overrides: {} }, // pid alive, the port held by another pid — the recycled-pid trap
      { port: 6, mtimeMs: 6000, overrides: {} }, // /healthz broken
      { port: 5, mtimeMs: 5000, overrides: {} }, // /healthz fine, the file's token is not this LS's
    ]) {
      const path = join(place.daemon, `hub_${stale.port}.json`)
      writeFileSync(path, stale.text ?? JSON.stringify(hubBody(stale.port, stale.overrides)))
      utimesSync(path, new Date(stale.mtimeMs), new Date(stale.mtimeMs))
    }
    const { deps, calls } = rig({
      home: place.home,
      pidAlive: (pid) => pid !== 8,
      ports: new Map([
        [7, [999]],
        [6, [6]],
        [5, [5]],
        ...ALIVE_PORTS,
      ]),
      map: {
        '/healthz': (_init, url) => (new URL(url).port === '6' ? { status: 500, text: 'nope' } : ALIVE),
        ListConversations: (init) =>
          init.headers['x-antigravity-csrf-token'] === 'tok-5' ? { status: 401, text: 'unauthenticated' } : LIST_OK,
        CreateConversation: CREATE_OK,
      },
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    const receipt = await adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(receipt, { sessionId: 'conv-9', host: 'antigravity' })
    /* The walk met the candidates newest-first and validated each along the one chain — healthz
     * before the authenticated list — and the create went to the survivor's port alone. */
    assert.deepEqual(calls.map(trailOf), [
      '6/healthz',
      '5/healthz',
      '5/product.v1.ConversationService/ListConversations',
      '4/healthz',
      '4/product.v1.ConversationService/ListConversations',
      '4/product.v1.ConversationService/CreateConversation',
    ])
    assert.equal(JSON.parse(calls[calls.length - 1].init.body).projectId, 'proj-1')
  } finally {
    place.restore()
  }
})

test('No alive hub refuses open, naming the directory, each skip reason newest-first, and the fix', async () => {
  const place = hubHome({
    hubs: [
      { port: 9, mtimeMs: 9000, text: '{"pid": ' },
      { port: 8, mtimeMs: 8000 },
      { port: 7, mtimeMs: 7000 },
    ],
  })
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({
      home: place.home,
      pidAlive: (pid) => pid !== 8,
      ports: new Map([[7, [999]]]),
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    await assert.rejects(adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' }), (error) => {
      const message = error.message
      assert.ok(message.startsWith('no-alive-hub: '), `code first: ${message}`)
      assert.ok(message.includes(place.daemon), `the walked directory is named: ${message}`)
      assert.ok(message.includes('3 hub file(s)'), `the candidate count is named: ${message}`)
      const unreadable = message.indexOf('hub_9.json unreadable')
      const dead = message.indexOf('hub_8.json pid-dead')
      const squatted = message.indexOf('hub_7.json port-not-listened-by-pid')
      assert.ok(unreadable !== -1 && dead !== -1 && squatted !== -1, `every reason rides: ${message}`)
      assert.ok(unreadable < dead && dead < squatted, `newest-first even in the refusal: ${message}`)
      assert.ok(message.includes('start the Antigravity desktop app first'), `the fix is said: ${message}`)
      return true
    })
    assert.equal(calls.length, 0, 'no hub candidate survived far enough to answer any HTTP call')
  } finally {
    place.restore()
  }
})

test('No hub file at all names the missing directory instead of hanging', async () => {
  const place = hubHome({})
  try {
    const { root } = worktreeOf(place.home)
    const { deps } = rig({ home: place.home })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    await assert.rejects(adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' }), (error) => {
      assert.ok(error.message.startsWith('no-alive-hub: '), `code first: ${error.message}`)
      assert.ok(error.message.includes('0 hub file(s)'), `the empty walk is said: ${error.message}`)
      assert.ok(error.message.includes(place.daemon), `the directory is named: ${error.message}`)
      return true
    })
  } finally {
    place.restore()
  }
})

test('open carries the hub token and connect headers, the prompt, the model, and the mapped project', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home, ports: ALIVE_PORTS, map: ALIVE_MAP })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    const receipt = await adapter.open({
      cycle: 'c1',
      node: 'n1',
      prompt: 'first instruction',
      model: 'gemini-4-hydrogen-medium',
    })
    assert.deepEqual(receipt, { sessionId: 'conv-9', host: 'antigravity' })
    /* The healthz probe is the unauthenticated step: no CSRF header on any of them, by design. */
    for (const probe of calls.filter((call) => call.url.endsWith('/healthz'))) {
      assert.equal(
        probe.init.headers?.['x-antigravity-csrf-token'],
        undefined,
        'healthz carries no credential: that is the point of the check',
      )
    }
    const created = calls[calls.length - 1]
    assert.equal(trailOf(created), '4/product.v1.ConversationService/CreateConversation')
    assert.equal(created.init.headers['content-type'], 'application/json')
    assert.equal(created.init.headers['connect-protocol-version'], '1')
    assert.equal(created.init.headers['x-antigravity-csrf-token'], 'tok-4')
    const sent = JSON.parse(created.init.body)
    assert.equal(sent.projectId, 'proj-1', 'the worktree maps to the project whose git folder holds it')
    assert.equal(sent.title, 'superworker c1/n1')
    assert.deepEqual(sent.tags, ['superworker', 'c1', 'n1'])
    assert.deepEqual(sent.prompt, [{ text: 'first instruction' }])
    assert.equal(sent.model, 'gemini-4-hydrogen-medium')
  } finally {
    place.restore()
  }
})

test('open without a model sends no model field at all', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home, ports: ALIVE_PORTS, map: ALIVE_MAP })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    await adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    const sent = JSON.parse(calls[calls.length - 1].init.body)
    assert.equal('model' in sent, false, 'an absent model is absent from the body, not undefined')
  } finally {
    place.restore()
  }
})

test('The encoded lowercase drive spelling of a real folderUri maps an uppercase Windows root', { skip: process.platform !== 'win32' }, async () => {
  const place = hubHome({ projects: [{ id: 'proj-win', body: projectBody('proj-win', 'file:///c%3A/users/owner/repo') }] })
  try {
    const { deps } = rig({ home: place.home })
    const mapping = await projectIdForRoot(deps, join('C:\\Users\\OWNER\\repo', 'worktrees', 'abc'))
    assert.deepEqual(mapping, { ok: true, projectId: 'proj-win' })
  } finally {
    place.restore()
  }
})

test('The deepest containing project wins when several git folders hold the root', async () => {
  const isWin = process.platform === 'win32'
  const place = hubHome({
    projects: [
      {
        id: 'proj-parent',
        body: projectBody('proj-parent', isWin ? 'file:///c%3A/users/owner/repo' : 'file:///users/owner/repo'),
      },
      {
        id: 'proj-inner',
        body: projectBody('proj-inner', isWin ? 'file:///c%3A/users/owner/repo/inner' : 'file:///users/owner/repo/inner'),
      },
    ],
  })
  try {
    const { deps } = rig({ home: place.home })
    const root = isWin
      ? join('C:\\Users\\OWNER\\repo', 'inner', 'worktrees', 'abc')
      : join('/users/owner/repo', 'inner', 'worktrees', 'abc')
    const mapping = await projectIdForRoot(deps, root)
    assert.deepEqual(mapping, { ok: true, projectId: 'proj-inner' })
  } finally {
    place.restore()
  }
})

test('A root no project claims refuses with the fix in the sentence, before any create call', async () => {
  const place = hubHome({
    hubs: [{ port: 4, mtimeMs: 4000 }],
    projects: [
      { id: 'proj-none', body: projectBody('proj-none') },
      // A bare folderUri outside gitFolder is not a git-folder claim: the mapping must skip it.
      { id: 'proj-plain', body: { id: 'proj-plain', projectResources: { resources: [{ folderUri: 'file:///c%3A/somewhere/else' }] } } },
    ],
  })
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home, ports: ALIVE_PORTS, map: ALIVE_MAP })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    await assert.rejects(adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' }), (error) => {
      assert.ok(error.message.startsWith('project-not-mapped: '), `code first: ${error.message}`)
      assert.ok(error.message.includes(root), `the unmapped root is named: ${error.message}`)
      assert.ok(error.message.includes('gitFolder.folderUri'), `the field the mapping reads is named: ${error.message}`)
      assert.ok(error.message.includes('open the folder in the Antigravity app once'), `the fix is said: ${error.message}`)
      return true
    })
    assert.equal(calls.some((call) => call.url.endsWith('CreateConversation')), false, 'a refusal opens nothing')
  } finally {
    place.restore()
  }
})

test('Create refusals pass the LS answer through as open-failed evidence', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    const { deps } = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, CreateConversation: { status: 500, text: 'internal error' } },
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    await assert.rejects(adapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), (error) => {
      assert.ok(error.message.startsWith('open-failed: '), `code first: ${error.message}`)
      assert.ok(error.message.includes('CreateConversation answered 500'), `the status is named: ${error.message}`)
      assert.ok(error.message.includes('internal error'), `the body rides as evidence: ${error.message}`)
      return true
    })
    const { deps: depsNoId } = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, CreateConversation: { status: 200, text: '{"nope":true}' } },
    })
    const adapterNoId = antigravityAdapterOf({ workspaceRoot: root, deps: depsNoId })
    await assert.rejects(adapterNoId.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), (error) => {
      assert.ok(error.message.includes('named no conversation id'), `a body without an id is said: ${error.message}`)
      return true
    })
  } finally {
    place.restore()
  }
})

test('A dispatch without a cell or without a prompt refuses before any request', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home, ports: ALIVE_PORTS })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    await assert.rejects(
      adapter.open({ cycle: '', node: 'n1', prompt: 'go' }),
      /named no cell/,
      'the cell is required before anything else runs',
    )
    await assert.rejects(adapter.open({ cycle: 'c1', node: 'n1', prompt: '   ' }), /prompt-missing: c1\/n1/)
    assert.equal(calls.length, 0, 'neither refusal reached the hub')
    assert.deepEqual(await adapter.open({ cycle: 'c1', node: 'n1', prompt: 'go', dryRun: true }), { host: 'drill' })
    assert.equal(calls.length, 0, 'a drill opens nothing here either')
  } finally {
    place.restore()
  }
})

test('conversationRunState maps the LS vocabulary, CANCELLING before RUNNING', async () => {
  const place = hubHome({})
  try {
    const spoken = { runState: 'RUN_STATE_IDLE' }
    const { deps } = rig({
      home: place.home,
      map: { GetConversation: () => ({ status: 200, text: JSON.stringify({ state: { runState: spoken.runState } }) }) },
    })
    const phaseOf = async (runState) => {
      spoken.runState = runState
      const answer = await conversationRunState(deps, { httpPort: 4, csrfToken: 'tok-4' }, 'conv-1')
      assert.ok(answer.ok, `the reading came back: ${JSON.stringify(answer)}`)
      assert.equal(answer.runState, runState, 'the raw spelling rides beside the phase')
      return answer.phase
    }
    assert.equal(await phaseOf('RUN_STATE_IDLE'), 'idle')
    assert.equal(await phaseOf('RUN_STATE_RUNNING'), 'running')
    /* `RUN_STATE_CANCELLING` contains `RUN` too — the later state wins the mapping order. */
    assert.equal(await phaseOf('RUN_STATE_CANCELLING'), 'cancelling')
    assert.equal(await phaseOf('RUN_STATE_SOMETHING_NEW'), 'other')
    const notFound = rig({ home: place.home, map: { GetConversation: { status: 404, text: 'not_found' } } })
    const gone = await conversationRunState(notFound.deps, { httpPort: 4, csrfToken: 'tok-4' }, 'conv-1')
    assert.deepEqual(gone, { ok: false, state: 'gone', detail: gone.ok ? '' : gone.detail })
    const failing = rig({ home: place.home, map: { GetConversation: { status: 503, text: 'down' } } })
    const unreachable = await conversationRunState(failing.deps, { httpPort: 4, csrfToken: 'tok-4' }, 'conv-1')
    assert.ok(!unreachable.ok && unreachable.state === 'unreachable', 'an LS error is never a gone')
  } finally {
    place.restore()
  }
})

test('the policy reader finds commandExecutionPolicy tolerantly, and the unattended set stays the measured one', () => {
  assert.equal(commandPolicyOf('{"commandExecutionPolicy":"TURBO"}'), 'TURBO')
  assert.equal(commandPolicyOf('{"conversation":{"effectiveConfig":{"commandExecutionPolicy":"request-review"}}}'), 'request-review', 'a nested key is found')
  assert.equal(commandPolicyOf('{"commandExecutionPolicy":{"policy":"TURBO"}}'), 'TURBO', 'a policy object is read through its value fields')
  assert.equal(commandPolicyOf('{"list":[{"commandExecutionPolicy":{"mode":"TURBO"}}]}'), 'TURBO', 'arrays are walked too')
  assert.equal(commandPolicyOf('not json at all'), undefined, 'an unparseable body names no policy')
  assert.equal(commandPolicyOf('{"model":"gemini","skills":[]}'), undefined, 'an answer without the key names no policy')
  assert.equal(commandPolicyOf('{"commandExecutionPolicy":""}'), '', 'a present-but-empty value is a reading — the machine records "no explicit policy" as the empty word')
  assert.equal(commandPolicyOf('{"commandExecutionPolicy":"   "}'), '', 'a blank value reads the same way')
  assert.equal(commandPolicyOf('{"commandExecutionPolicy":{"policy":""}}'), '', 'the wrapper fields read an empty word too')
  const deep = (levels) => {
    let node = '{"commandExecutionPolicy":"deep"}'
    for (let level = 0; level < levels; level += 1) node = `{"l${level}":${node}}`
    return node
  }
  assert.equal(commandPolicyOf(deep(12)), 'deep', 'the search reaches its depth bound')
  assert.equal(commandPolicyOf(deep(13)), undefined, 'and stops there rather than walking forever')
  assert.deepEqual(
    conversationIdsOfList('{"conversations":[{"id":"c-1"},{"conversationId":"c-2"},{"conversation":{"id":"c-3"}},{"nope":true}]}'),
    ['c-1', 'c-2', 'c-3'],
    'the list reader takes the envelope spellings it knows and skips the rest',
  )
  assert.deepEqual(conversationIdsOfList('{"conversations":[]}'), [], 'an empty hub names none')
  assert.deepEqual(conversationIdsOfList('garbage'), [], 'an unparseable list names none')
  assert.deepEqual(
    [...UNATTENDED_COMMAND_POLICIES],
    ['TURBO', 'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER', 'JETSKI_MODE_TURBO'],
    'the unattended set is the measured vocabulary, spelled once',
  )
  assert.equal(isUnattendedCommandPolicy('TURBO'), true)
  assert.equal(isUnattendedCommandPolicy('  turbo '), true, 'case and padding do not change the word')
  assert.equal(isUnattendedCommandPolicy('CASCADE_COMMANDS_AUTO_EXECUTION_EAGER'), true)
  assert.equal(isUnattendedCommandPolicy('jetski_mode_turbo'), true)
  assert.equal(isUnattendedCommandPolicy('request-review'), false)
  assert.equal(isUnattendedCommandPolicy('CASCADE_COMMANDS_AUTO_EXECUTION_OFF'), false)
  assert.equal(isUnattendedCommandPolicy('SOMETHING_NEW'), false, 'an unknown word is not waved through as unattended')

  const realEagerMetadata = JSON.stringify({
    response: {
      conversationMetadata: {
        metadata: {
          staticConfig: {
            commandExecutionPolicy: 'sandbox',
            activeTags: ['jetski_mode_turbo'],
            cascadeConfig: {
              plannerConfig: {
                toolConfig: {
                  runCommand: {
                    autoCommandConfig: {
                      autoExecutionPolicy: 'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER',
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  assert.equal(
    commandPolicyOf(realEagerMetadata),
    'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER',
    'real LS metadata prioritizes depth-9 autoExecutionPolicy over commandExecutionPolicy="sandbox"',
  )
  assert.equal(isUnattendedCommandPolicy(commandPolicyOf(realEagerMetadata) ?? ''), true)

  const realOffMetadata = JSON.stringify({
    response: {
      conversationMetadata: {
        metadata: {
          staticConfig: {
            commandExecutionPolicy: 'sandbox',
            cascadeConfig: {
              plannerConfig: {
                toolConfig: {
                  runCommand: {
                    autoCommandConfig: {
                      autoExecutionPolicy: 'CASCADE_COMMANDS_AUTO_EXECUTION_OFF',
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  assert.equal(commandPolicyOf(realOffMetadata), 'CASCADE_COMMANDS_AUTO_EXECUTION_OFF')
  assert.equal(isUnattendedCommandPolicy(commandPolicyOf(realOffMetadata) ?? ''), false)

  const tagOnlyMetadata = JSON.stringify({
    response: {
      conversationMetadata: {
        metadata: {
          staticConfig: {
            commandExecutionPolicy: 'sandbox',
            activeTags: ['jetski_mode_turbo'],
          },
        },
      },
    },
  })
  assert.equal(commandPolicyOf(tagOnlyMetadata), 'jetski_mode_turbo')
  assert.equal(isUnattendedCommandPolicy(commandPolicyOf(tagOnlyMetadata) ?? ''), true)

  const nullStaticConfig = JSON.stringify({
    response: { conversationMetadata: { metadata: { staticConfig: null } } },
  })
  assert.equal(commandPolicyOf(nullStaticConfig), undefined, 'staticConfig: null safe-degrades as unreadable')
})

/* ── the sidecar road: the stable discovery file takes the roads when it survives the chain,
 *    skips to the hub road when it does not, and refuses loud on auth. ── */

test('A healthy sidecar takes the open: register then create ride the control plane, the hub is never walked', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeSidecar(place.home, 5)
    const warnings = []
    const { deps, calls } = rig({
      home: place.home,
      pidAlive: (pid) => pid === 5,
      map: { ...ALIVE_MAP, ...sidecarMap(5) },
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps, logWarn: (line) => warnings.push(line) })
    const receipt = await adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction', model: 'flash' })
    assert.deepEqual(receipt, { sessionId: 'sc-1', host: 'antigravity' })
    /* The whole walk is the sidecar's: health, register, create — no hub file is read for a road, no LS call is made. */
    assert.deepEqual(calls.map(trailOf), ['5/health', '5/projects/register', '5/sessions/create'])
    const register = calls[1]
    assert.equal(register.init.headers.authorization, 'Bearer tok-sidecar-0123456789abcdef', 'every control-plane call carries the file\'s bearer token')
    assert.equal(JSON.parse(register.init.body).path, root, 'the register hands the workspace root itself')
    const create = calls[2]
    assert.equal(JSON.parse(create.init.body).project, root, 'the create names the project the register answered')
    assert.equal(JSON.parse(create.init.body).prompt, 'first instruction')
    assert.equal(JSON.parse(create.init.body).model, 'flash')
    const preflight = warnings.find((line) => line.includes('preflight'))
    assert.ok(
      preflight !== undefined && preflight.includes('channel=sidecar') && preflight.includes('safe degrade'),
      `the sidecar road says its preflight degrade out loud: ${JSON.stringify(warnings)}`,
    )
  } finally {
    place.restore()
  }
})

test('A dead pid, a failed probe, or a malformed file is skipped: the open falls through to the hub road', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeSidecar(place.home, 5, { pid: 8 })
    const dead = rig({ home: place.home, pidAlive: (pid) => pid !== 8, ports: ALIVE_PORTS, map: { ...sidecarMap(5), ...ALIVE_MAP } })
    const receipt = await antigravityAdapterOf({ workspaceRoot: root, deps: dead.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(receipt, { sessionId: 'conv-9', host: 'antigravity' }, 'the hub road took the open')
    assert.equal(dead.calls.some((call) => call.url.endsWith('/health')), false, 'a dead pid is skipped before any probe')
    assert.equal(dead.calls.some((call) => call.url.includes('CreateConversation')), true)
    writeSidecar(place.home, 5)
    const broken = rig({
      home: place.home,
      pidAlive: (pid) => pid === 5 || pid === 4,
      ports: ALIVE_PORTS,
      map: { ...sidecarMap(5), '/health': { status: 503, text: 'down' }, ...ALIVE_MAP },
    })
    const brokenReceipt = await antigravityAdapterOf({ workspaceRoot: root, deps: broken.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(brokenReceipt, { sessionId: 'conv-9', host: 'antigravity' }, 'a failed probe skips to the hub road too')
    writeSidecar(place.home, 5)
    const torn = rig({
      home: place.home,
      pidAlive: (pid) => pid === 5 || pid === 4,
      ports: ALIVE_PORTS,
      map: { ...sidecarMap(5), '/health': () => { throw new Error('socket torn') }, ...ALIVE_MAP },
    })
    const tornReceipt = await antigravityAdapterOf({ workspaceRoot: root, deps: torn.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(tornReceipt, { sessionId: 'conv-9', host: 'antigravity' }, 'a probe that cannot be asked skips the same way')
    writeSidecar(place.home, 5, 'not json at all')
    const junk = rig({ home: place.home, pidAlive: () => true, ports: ALIVE_PORTS, map: { ...ALIVE_MAP } })
    const junkReceipt = await antigravityAdapterOf({ workspaceRoot: root, deps: junk.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(junkReceipt, { sessionId: 'conv-9', host: 'antigravity' }, 'a malformed file is a skip, not a roadblock')
    assert.equal(junk.calls.length, 3, 'the malformed skip made only the hub road\'s calls')
  } finally {
    place.restore()
  }
})

test('A discovery file without a usable token, or a 401 from the control plane, is an auth error, never a silent fall-back', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeSidecar(place.home, 5, { token: '' })
    const noToken = rig({ home: place.home, pidAlive: () => true, map: { ...sidecarMap(5), ...ALIVE_MAP } })
    await assert.rejects(
      antigravityAdapterOf({ workspaceRoot: root, deps: noToken.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' }),
      (error) => {
        assert.ok(error.message.startsWith('sidecar-auth:'), 'the refusal is named as what it is')
        assert.ok(error.message.includes('sidecar-discovery.json'), 'the refusal names the file to fix')
        return true
      },
    )
    assert.equal(noToken.calls.length, 0, 'a tokenless file is refused before any call — no probe, no hub road')
    writeSidecar(place.home, 5)
    const mismatch = rig({
      home: place.home,
      pidAlive: () => true,
      map: { ...sidecarMap(5), '/health': { status: 401, text: 'unauthorized' }, ...ALIVE_MAP },
    })
    await assert.rejects(
      antigravityAdapterOf({ workspaceRoot: root, deps: mismatch.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' }),
      (error) => {
        assert.ok(error.message.includes('sidecar-auth:') && error.message.includes('401'), 'a refused token says so')
        return true
      },
    )
    assert.equal(mismatch.calls.some((call) => call.url.includes('CreateConversation')), false, 'the auth refusal never re-opens the work on the hub road')
  } finally {
    place.restore()
  }
})

test('Sidecar discovery checks hosted plugin_data first, falls through stale skips to legacy, and surfaces auth refusals immediately', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)

    // 1. Live hosted plugin_data discovery succeeds on its own.
    const hostedPath = writeHostedSidecar(place.home, 15)
    const hostedOnly = rig({ home: place.home, pidAlive: (pid) => pid === 15, map: sidecarMap(15) })
    const hostedReceipt = await antigravityAdapterOf({ workspaceRoot: root, deps: hostedOnly.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(hostedReceipt, { sessionId: 'sc-1', host: 'antigravity' })
    assert.equal(hostedOnly.calls.some((call) => call.url.startsWith('http://127.0.0.1:15/')), true)

    // 2. When both hosted and legacy are live, hosted plugin_data wins (pid 15 on port 15).
    writeSidecar(place.home, 16)
    const bothLive = rig({ home: place.home, pidAlive: (pid) => pid === 15 || pid === 16, map: sidecarMap(15) })
    const winnerReceipt = await antigravityAdapterOf({ workspaceRoot: root, deps: bothLive.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(winnerReceipt, { sessionId: 'sc-1', host: 'antigravity' })
    assert.equal(bothLive.calls.every((call) => call.url.startsWith('http://127.0.0.1:15/')), true)

    // 3. Dead pid in hosted plugin_data falls through to a live legacy sidecar (pid 18 on port 18).
    writeHostedSidecar(place.home, 17, { pid: 17 })
    writeSidecar(place.home, 18, { pid: 18 })
    const fallback = rig({ home: place.home, pidAlive: (pid) => pid === 18, map: sidecarMap(18) })
    const fallbackReceipt = await antigravityAdapterOf({ workspaceRoot: root, deps: fallback.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(fallbackReceipt, { sessionId: 'sc-1', host: 'antigravity' })
    assert.equal(fallback.calls.every((call) => call.url.startsWith('http://127.0.0.1:18/')), true)

    // 4. Auth refusal in hosted plugin_data stops immediately without falling through to legacy.
    writeHostedSidecar(place.home, 19, { token: '' })
    const authBlocked = rig({ home: place.home, pidAlive: () => true, map: sidecarMap(18) })
    await assert.rejects(
      antigravityAdapterOf({ workspaceRoot: root, deps: authBlocked.deps }).open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' }),
      (error) => error.message.startsWith('sidecar-auth:') && error.message.includes(hostedPath),
    )
    assert.equal(authBlocked.calls.length, 0)
  } finally {
    place.restore()
  }
})

test('open preflights the standing policy: TURBO passes in silence, an approval policy warns and still dispatches', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeCli(place.home)
    const named = { status: 200, text: '{"conversations":[{"id":"conv-standing"}]}' }
    const cli = []
    const warnings = []
    const turbo = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async (command, args) => {
        cli.push(args)
        return { code: 0, stdout: '{"commandExecutionPolicy":"TURBO"}', stderr: '' }
      },
    })
    const turboAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: turbo.deps, logWarn: (line) => warnings.push(line) })
    assert.deepEqual(await turboAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' })
    assert.deepEqual(cli, [['get-conversation-metadata', 'conv-standing']], 'the standing preset is read off the conversation the hub names')
    assert.deepEqual(warnings, [], 'an unattended policy is not worth a line')
    assert.ok(turbo.calls.some((call) => call.url.endsWith('CreateConversation')), 'the create went out')

    const warned = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async () => ({ code: 0, stdout: '{"commandExecutionPolicy":"request-review"}', stderr: '' }),
    })
    const warnLines = []
    const warnedAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: warned.deps, logWarn: (line) => warnLines.push(line) })
    assert.deepEqual(await warnedAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' }, 'the factory handling dispatches anyway')
    assert.equal(warnLines.length, 1, 'one structured warning, not a flood')
    assert.ok(warnLines[0].includes('commandExecutionPolicy="request-review"'), `the policy word is named: ${warnLines[0]}`)
    assert.ok(warnLines[0].includes('requires-manual-approval') && warnLines[0].includes('handling=warn'), `the reading and the handling are named: ${warnLines[0]}`)
    assert.ok(warnLines[0].includes('cell=c1/n1'), `the cell is named: ${warnLines[0]}`)
    assert.ok(warned.calls.some((call) => call.url.endsWith('CreateConversation')), 'the create still went out')

    /* The empty word is the shape the machine records "no explicit policy" with: the query did
     * not fail, but it names no effective value to judge — so it rides the safe-degrade road, in
     * warn handling and in refuse handling alike (the refusal is for policies, not for machines
     * that said nothing). */
    const empty = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async () => ({ code: 0, stdout: '{"staticConfig":{"commandExecutionPolicy":""}}', stderr: '' }),
    })
    const emptyLines = []
    const emptyAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: empty.deps, logWarn: (line) => emptyLines.push(line) })
    assert.deepEqual(await emptyAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' }, 'the empty word is a warning, never a block')
    assert.equal(emptyLines.length, 1)
    assert.ok(emptyLines[0].includes('commandExecutionPolicy=""') && emptyLines[0].includes('safe degrade'), `the empty word degrades as such: ${emptyLines[0]}`)
    assert.ok(emptyLines[0].includes('no explicit policy'), `the empty word's meaning is said: ${emptyLines[0]}`)
    assert.ok(empty.calls.some((call) => call.url.endsWith('CreateConversation')), 'warn handling dispatched')

    const emptyRefuseLines = []
    const emptyRefuse = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async () => ({ code: 0, stdout: '{"staticConfig":{"commandExecutionPolicy":""}}', stderr: '' }),
    })
    const emptyRefuseAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: emptyRefuse.deps, approvalHandling: 'refuse', logWarn: (line) => emptyRefuseLines.push(line) })
    assert.deepEqual(
      await emptyRefuseAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }),
      { sessionId: 'conv-9', host: 'antigravity' },
      'refuse handling still lets an empty word through: it refuses policies, not silences',
    )
    assert.equal(emptyRefuseLines.length, 1, 'one degrade warning in refuse handling too')
    assert.ok(emptyRefuseLines[0].includes('safe degrade'), `the degrade is said under refuse as well: ${emptyRefuseLines[0]}`)
    assert.ok(emptyRefuse.calls.some((call) => call.url.endsWith('CreateConversation')), 'refuse handling dispatched too: zero refusals on the empty word')
  } finally {
    place.restore()
  }
})

test('open with refuse handling refuses an approval-requiring policy before any create', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeCli(place.home)
    const warnings = []
    const { deps, calls } = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: { status: 200, text: '{"conversations":[{"id":"conv-standing"}]}' } },
      run: async () => ({ code: 0, stdout: '{"commandExecutionPolicy":"request-review"}', stderr: '' }),
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps, approvalHandling: 'refuse', logWarn: (line) => warnings.push(line) })
    await assert.rejects(adapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), (error) => {
      assert.ok(error.message.startsWith('approval-required: '), `the refusal names its kind first: ${error.message}`)
    assert.ok(error.message.includes('"request-review"'), `the policy word rides: ${error.message}`)
      assert.ok(error.message.includes('antigravityApprovalHandling'), `the way out is named: ${error.message}`)
      return true
    })
    assert.equal(calls.some((call) => call.url.endsWith('CreateConversation')), false, 'nothing was created')
    assert.ok(warnings.some((line) => line.includes('handling=refuse')), `the refusal was said in the log too: ${warnings.join(' | ')}`)
  } finally {
    place.restore()
  }
})

test('open degrades safely when the policy cannot be read at all', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeCli(place.home)
    /* An empty hub list: nothing exists to read the standing preset off. */
    const bareLines = []
    const bare = rig({ home: place.home, ports: ALIVE_PORTS, map: ALIVE_MAP })
    const bareAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: bare.deps, logWarn: (line) => bareLines.push(line) })
    assert.deepEqual(await bareAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' })
    assert.equal(bareLines.length, 1, 'the unreadable reading is said once')
    assert.ok(bareLines[0].includes('asked=none') && bareLines[0].includes('safe degrade'), `the degrade is said as such: ${bareLines[0]}`)
    assert.ok(bare.calls.some((call) => call.url.endsWith('CreateConversation')), 'the dispatch went out anyway')

    /* The CLI answers a failure: same degrade, the failure's own words ride as the detail. */
    const named = { status: 200, text: '{"conversations":[{"id":"conv-standing"}]}' }
    const failLines = []
    const failing = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async () => ({ code: 1, stdout: '', stderr: 'connection refused' }),
    })
    const failingAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: failing.deps, logWarn: (line) => failLines.push(line) })
    assert.deepEqual(await failingAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' })
    assert.equal(failLines.length, 1)
    assert.ok(failLines[0].includes('get-conversation-metadata answered 1') && failLines[0].includes('safe degrade'), `the failure is the detail: ${failLines[0]}`)

    /* The CLI cannot start at all — still no throw out of open. */
    const throwLines = []
    const throwing = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async () => {
        throw new Error('spawn ENOENT')
      },
    })
    const throwingAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: throwing.deps, logWarn: (line) => throwLines.push(line) })
    assert.deepEqual(await throwingAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' })
    assert.ok(throwLines[0].includes('could not run') && throwLines[0].includes('safe degrade'), `a thrown child is a degrade too: ${throwLines[0]}`)

    /* An answer without the key: degrade, never a guessed policy. */
    const keylessLines = []
    const keyless = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, ListConversations: named },
      run: async () => ({ code: 0, stdout: '{"model":"gemini"}', stderr: '' }),
    })
    const keylessAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: keyless.deps, logWarn: (line) => keylessLines.push(line) })
    assert.deepEqual(await keylessAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), { sessionId: 'conv-9', host: 'antigravity' })
    assert.ok(keylessLines[0].includes('named no commandExecutionPolicy'), `the absent key is named: ${keylessLines[0]}`)
  } finally {
    place.restore()
  }
})

test('open with a configured launch command pulls the app up and polls until a hub survives', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    let up = false
    const launched = []
    let ticks = 0
    const { deps, calls } = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: {
        '/healthz': () => (up ? ALIVE : { status: 500, text: 'warming up' }),
        ListConversations: LIST_OK,
        CreateConversation: CREATE_OK,
      },
      launch: async (command) => {
        launched.push(command)
        up = true
      },
      delay: async () => {
        ticks += 1
      },
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps, launchCommand: 'C:\\apps\\Antigravity.exe --silent' })
    const receipt = await adapter.open({ cycle: 'c1', node: 'n1', prompt: 'first instruction' })
    assert.deepEqual(receipt, { sessionId: 'conv-9', host: 'antigravity' }, 'once a hub survives the chain, the dispatch rides it')
    assert.deepEqual(launched, ['C:\\apps\\Antigravity.exe --silent'], 'the configured command is the one child, launched once')
    assert.ok(ticks >= 1, 'the launch was followed by polls, not an immediate retry')
    const healthzCalls = calls.filter((call) => call.url.endsWith('/healthz'))
    assert.ok(healthzCalls.length >= 2, `the cold walk plus at least one poll: ${healthzCalls.length}`)
    assert.equal(healthzCalls[0].answer.status, 500, 'the first walk met the app still down')
  } finally {
    place.restore()
  }
})

test('the launch road keeps its bounds: a failed launch refuses at once, a stalled app refuses after polling, none relaunch', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    const broken = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { '/healthz': { status: 500, text: 'down' } },
      launch: async () => {
        throw new Error('spawn ENOENT')
      },
    })
    const failedAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: broken.deps, launchCommand: 'no-such-app.exe' })
    await assert.rejects(failedAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), (error) => {
      assert.ok(error.message.includes('launch command failed'), `the launch failure is said: ${error.message}`)
      assert.ok(error.message.includes('spawn ENOENT'), 'the launcher\'s own error rides')
      return true
    })
    const failedHealthz = broken.calls.filter((call) => call.url.endsWith('/healthz')).length
    assert.equal(failedHealthz, 1, 'a launch that never started is refused without polling')

    let launched = 0
    const stalled = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { '/healthz': { status: 500, text: 'down' } },
      launch: async () => {
        launched += 1
      },
      delay: async () => undefined,
    })
    const stalledAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: stalled.deps, launchCommand: 'slow-app.exe' })
    await assert.rejects(stalledAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), (error) => {
      assert.ok(error.message.includes('opened no hub within 60s'), `the bounded wait is named with its bound: ${error.message}`)
      assert.ok(error.message.includes('no-alive-hub: '), 'the refusal still answers under the contract\'s offline code')
      return true
    })
    assert.equal(launched, 1, 'the app is launched once, never in a loop')
    const polled = stalled.calls.filter((call) => call.url.endsWith('/healthz')).length
    assert.ok(polled >= 3, `the poll ran past the cold walk: ${polled} healthz rounds`)

    const offline = rig({ home: place.home, pidAlive: () => false, map: {} })
    const offlineAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: offline.deps })
    await assert.rejects(offlineAdapter.open({ cycle: 'c1', node: 'n1', prompt: 'go' }), /no-alive-hub/)
    assert.equal(offline.calls.filter((call) => String(call.init.body ?? '').length > 0 && call.url.endsWith('CreateConversation')).length, 0, 'nothing opened')
  } finally {
    place.restore()
  }
})

test('the seam reads the launch command loosely: absent, blank, wrapped and foreign values all say "not configured"', async () => {
  assert.equal(antigravityLaunchCommandOf(undefined), undefined)
  assert.equal(antigravityLaunchCommandOf(null), undefined)
  assert.equal(antigravityLaunchCommandOf({}), undefined)
  assert.equal(antigravityLaunchCommandOf({ antigravityLaunchCommand: '' }), undefined, 'the factory empty string is "never launch"')
  assert.equal(antigravityLaunchCommandOf({ antigravityLaunchCommand: '   ' }), undefined, 'all space is not a command')
  assert.equal(antigravityLaunchCommandOf({ antigravityLaunchCommand: 42 }), undefined, 'a non-string is not configured')
  assert.equal(
    antigravityLaunchCommandOf({ antigravityLaunchCommand: { get: () => 'C:\\apps\\Antigravity.exe' } }),
    'C:\\apps\\Antigravity.exe',
    'a schema-wrapped field answers through its getter',
  )
  assert.equal(
    antigravityLaunchCommandOf({ antigravityLaunchCommand: '  app.exe --flag  ' }),
    'app.exe --flag',
    'the command arrives trimmed, whole with its arguments',
  )
})

test('the approval-handling seam reads loosely: absent, wrapped and foreign values all say the factory warn', () => {
  assert.equal(antigravityApprovalHandlingOf(undefined), 'warn')
  assert.equal(antigravityApprovalHandlingOf(null), 'warn')
  assert.equal(antigravityApprovalHandlingOf({}), 'warn')
  assert.equal(antigravityApprovalHandlingOf({ antigravityApprovalHandling: 'warn' }), 'warn')
  assert.equal(antigravityApprovalHandlingOf({ antigravityApprovalHandling: 'refuse' }), 'refuse', 'the strict word reads through')
  assert.equal(
    antigravityApprovalHandlingOf({ antigravityApprovalHandling: { get: () => 'refuse' } }),
    'refuse',
    'a schema-wrapped field answers through its getter',
  )
  assert.equal(antigravityApprovalHandlingOf({ antigravityApprovalHandling: 'some-future-word' }), 'warn', 'a word this build does not spell answers the factory')
  assert.equal(antigravityApprovalHandlingOf({ antigravityApprovalHandling: 42 }), 'warn')
})

test('the windows batch wrapper resolves to the executable it names, its fixed words riding in front', () => {
  assert.deepEqual(
    batchTargetOfText('@echo off\r\n"C:\\apps\\ls.exe" agentapi %*\r\n'),
    { file: 'C:\\apps\\ls.exe', fixedArgs: ['agentapi'] },
    'the shape the app ships: one quoted executable, one fixed word, then %*',
  )
  assert.deepEqual(
    batchTargetOfText('"C:\\tools\\x.cmd" --flag --other %*'),
    { file: 'C:\\tools\\x.cmd', fixedArgs: ['--flag', '--other'] },
    'several fixed words all ride',
  )
  assert.deepEqual(batchTargetOfText('"C:\\apps\\ls.exe"'), { file: 'C:\\apps\\ls.exe', fixedArgs: [] }, 'a bare executable line carries no fixed words')
  assert.equal(batchTargetOfText('@echo off\r\necho hello\r\n'), undefined, 'a wrapper naming no quoted executable has no direct target')
  assert.equal(batchTargetOfText(''), undefined, 'an empty wrapper has no target either')
})

test('loopback requests reach 127.0.0.1 with a full proxy environment pointed elsewhere', async () => {
  const keys = ['NODE_USE_ENV_PROXY', 'http_proxy', 'https_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'no_proxy', 'NO_PROXY']
  const saved = keys.map((key) => [key, process.env[key]])
  const server = http.createServer((_request, response) => response.end('loop-ok'))
  try {
    process.env.NODE_USE_ENV_PROXY = '1'
    process.env.http_proxy = 'http://127.0.0.1:1'
    process.env.https_proxy = 'http://127.0.0.1:1'
    process.env.HTTP_PROXY = 'http://127.0.0.1:1'
    process.env.HTTPS_PROXY = 'http://127.0.0.1:1'
    delete process.env.no_proxy
    delete process.env.NO_PROXY
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    const answer = await loopbackRequest(`http://127.0.0.1:${port}/probe`, { timeoutMs: 2000 })
    assert.equal(answer.status, 200)
    assert.equal(answer.text, 'loop-ok')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
