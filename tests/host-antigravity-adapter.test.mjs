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

test('status reads the live hub: alive on 200, gone only on 404, refused when it cannot say', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    const alive = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 200, text: '{"state":{"runState":"RUN_STATE_RUNNING"}}' } },
    })
    assert.deepEqual(await antigravityAdapterOf({ workspaceRoot: root, deps: alive.deps }).status({ sessionId: 'conv-1' }), {
      ok: true,
      reading: { session: 'conv-1', state: 'alive', channel: 'hub' },
    })
    const gone = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 404, text: 'not_found' } },
    })
    assert.deepEqual(await antigravityAdapterOf({ workspaceRoot: root, deps: gone.deps }).status({ sessionId: 'conv-1' }), {
      ok: true,
      reading: { session: 'conv-1', state: 'gone', channel: 'hub' },
    })
    const broken = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 500, text: 'boom' } },
    })
    const unknown = await antigravityAdapterOf({ workspaceRoot: root, deps: broken.deps }).status({ sessionId: 'conv-1' })
    assert.ok(!unknown.ok && unknown.code === 'verb-refused', 'an LS error is a refusal, never a fabricated gone')
    assert.ok(unknown.detail.includes('500'), 'the refusal names what the LS answered')
    const quit = rig({ home: place.home, pidAlive: () => false })
    const offline = await antigravityAdapterOf({ workspaceRoot: root, deps: quit.deps }).status({ sessionId: 'conv-1' })
    assert.ok(!offline.ok && offline.code === 'verb-refused', 'a dead hub is a refusal, never a fabricated gone')
    assert.ok(offline.detail.includes('Antigravity hub'), `the refusal says what died: ${offline.detail}`)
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

test('stop answers the contract\'s not-carried refusal, naming the verb', async () => {
  const place = hubHome({})
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    assert.deepEqual(await adapter.stop({ sessionId: 'conv-1' }), { ok: false, code: 'verb-not-carried', detail: 'stop' })
    assert.equal(calls.length, 0, 'a not-carried verb never reaches for the machine')
  } finally {
    place.restore()
  }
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

test('A healthy sidecar carries wake, status and stop: the verbs ride the session endpoints and name the channel', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeSidecar(place.home, 5)
    writeTranscript(place.home, 'sc-9', [{ input_tokens: 1 }])
    const { deps, calls } = rig({ home: place.home, pidAlive: (pid) => pid === 5, map: sidecarMap(5) })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    assert.deepEqual(await adapter.status({ sessionId: 'sc-9' }), {
      ok: true,
      reading: { session: 'sc-9', state: 'alive', channel: 'sidecar' },
    })
    const status = calls.find((call) => call.url.includes('/sessions/status'))
    assert.equal(new URL(status.url).searchParams.get('sessionId'), 'sc-9', 'the status names the session in the query')
    assert.equal(status.init.headers.authorization, 'Bearer tok-sidecar-0123456789abcdef')
    const woke = await adapter.wake({ sessionId: 'sc-9' }, 'carry on')
    assert.deepEqual(woke, { ok: true, reading: undefined })
    const wake = calls.find((call) => call.url.endsWith('/sessions/wake'))
    assert.equal(JSON.parse(wake.init.body).sessionId, 'sc-9')
    const prompt = JSON.parse(wake.init.body).prompt
    assert.ok(prompt.startsWith('[superworker rework]') && prompt.includes('carry on'), 'the wake carries the rework marker ahead of the instruction')
    const stopped = await adapter.stop({ sessionId: 'sc-9' })
    assert.deepEqual(stopped, { ok: true, reading: undefined }, 'the controlled cancel is carried on the sidecar road')
    const stop = calls.find((call) => call.url.endsWith('/sessions/stop'))
    assert.deepEqual(JSON.parse(stop.init.body), { sessionId: 'sc-9' })
    assert.equal(calls.some((call) => call.url.includes('ConversationService')), false, 'no hub road was asked')
  } finally {
    place.restore()
  }
})

test('The sidecar status reading maps the registry vocabulary: stopped is gone, a refused answer is never a gone', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeSidecar(place.home, 5)
    const gone = rig({ home: place.home, pidAlive: (pid) => pid === 5, map: sidecarMap(5, { state: 'stopped' }) })
    assert.deepEqual(await antigravityAdapterOf({ workspaceRoot: root, deps: gone.deps }).status({ sessionId: 'sc-9' }), {
      ok: true,
      reading: { session: 'sc-9', state: 'gone', channel: 'sidecar' },
    })
    const broken = rig({
      home: place.home,
      pidAlive: (pid) => pid === 5,
      map: { ...sidecarMap(5), '/sessions/status?sessionId=sc-9': { status: 500, text: 'boom' } },
    })
    const refused = await antigravityAdapterOf({ workspaceRoot: root, deps: broken.deps }).status({ sessionId: 'sc-9' })
    assert.ok(!refused.ok && refused.code === 'verb-refused', 'a broken answer is a refusal, never a fabricated gone')
    assert.ok(refused.detail.includes('500'), 'the refusal names what the control plane answered')
  } finally {
    place.restore()
  }
})

test('The sidecar wake keeps its guards: a running session, a never-run session, and a refused word all answer as refusals', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeSidecar(place.home, 5)
    const running = rig({ home: place.home, pidAlive: (pid) => pid === 5, map: sidecarMap(5, { state: 'running' }) })
    const refusedRunning = await antigravityAdapterOf({ workspaceRoot: root, deps: running.deps }).wake({ sessionId: 'sc-9' }, 'go')
    assert.ok(!refusedRunning.ok && refusedRunning.detail.includes('running') && refusedRunning.detail.includes('not idle'), 'a running session is refused')
    assert.equal(running.calls.some((call) => call.url.endsWith('/sessions/wake')), false, 'no byte is sent past the guard')
    const neverRan = rig({ home: place.home, pidAlive: (pid) => pid === 5, map: sidecarMap(5) })
    const refusedNever = await antigravityAdapterOf({ workspaceRoot: root, deps: neverRan.deps }).wake({ sessionId: 'sc-9' }, 'go')
    assert.ok(!refusedNever.ok && refusedNever.detail.includes('never run its first round'), 'a session with no transcript is refused')
    const gone = rig({
      home: place.home,
      pidAlive: (pid) => pid === 5,
      map: {
        '/health': sidecarMap(5)['/health'],
        '/sessions/status?sessionId=sc-9': { status: 404, text: '{"ok":false,"error":"session_not_found"}' },
      },
    })
    const refusedGone = await antigravityAdapterOf({ workspaceRoot: root, deps: gone.deps }).wake({ sessionId: 'sc-9' }, 'go')
    assert.ok(!refusedGone.ok && refusedGone.detail.includes('gone from the sidecar'), 'a session the sidecar does not hold is refused')
    writeTranscript(place.home, 'sc-9', [{ input_tokens: 1 }])
    const refusedWord = rig({
      home: place.home,
      pidAlive: (pid) => pid === 5,
      map: { ...sidecarMap(5), '/sessions/wake': { status: 200, text: '{"ok":false,"error":"executor_failed"}' } },
    })
    const refusedBySidecar = await antigravityAdapterOf({ workspaceRoot: root, deps: refusedWord.deps }).wake({ sessionId: 'sc-9' }, 'go')
    assert.ok(!refusedBySidecar.ok && refusedBySidecar.detail.includes('executor_failed'), 'the sidecar\'s own refusal word rides verbatim')
    assert.equal(refusedWord.calls.some((call) => call.url.endsWith('/sessions/wake')), true, 'the refusal is the sidecar\'s answer, not a guard')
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
    const stopped = await antigravityAdapterOf({ workspaceRoot: root, deps: mismatch.deps }).stop({ sessionId: 'sc-9' })
    assert.ok(!stopped.ok && stopped.code === 'verb-refused' && stopped.detail.includes('sidecar-auth:'), 'stop answers the auth refusal too')
    const status = await antigravityAdapterOf({ workspaceRoot: root, deps: mismatch.deps }).status({ sessionId: 'sc-9' })
    assert.ok(!status.ok && status.code === 'verb-refused' && status.detail.includes('sidecar-auth:'), 'status answers the auth refusal too')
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

test('wake sends the rework-marked message through the app CLI, carrying the hub address and token', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeCli(place.home)
    writeTranscript(place.home, 'conv-1', [{ type: 'USER_INPUT' }, { input_tokens: 100, cache_read_tokens: 0, output_tokens: 5 }])
    const sent = []
    const { deps, calls } = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 200, text: '{"state":{"runState":"RUN_STATE_IDLE"}}' } },
      run: async (command, args, options) => {
        sent.push({ command, args, options })
        return { code: 0, stdout: '{"response":{}}', stderr: '' }
      },
    })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    const answer = await adapter.wake({ sessionId: 'conv-1' }, 'fix the failing test and re-report')
    assert.deepEqual(answer, { ok: true, reading: undefined })
    assert.equal(sent.length, 2, 'the preflight metadata read, then the send: two CLI children, no more')
    assert.deepEqual(sent[0].args, ['get-conversation-metadata', 'conv-1'], 'the preflight reads this conversation\'s own metadata first')
    const cliPath = join(place.home, '.gemini', 'antigravity', 'bin', process.platform === 'win32' ? 'agentapi.bat' : 'agentapi')
    assert.equal(sent[1].command, cliPath, 'the send runs the app-installed CLI, not a guess on PATH')
    assert.deepEqual(sent[1].args.slice(0, 2), ['send-message', 'conv-1'], 'a plain send-message to the conversation')
    const content = sent[1].args[2]
    assert.ok(content.includes('[superworker rework]'), `the delivered text states its origin: ${content}`)
    assert.ok(content.includes('fix the failing test and re-report'), 'the instruction itself rides whole')
    assert.equal(sent[1].options.env.ANTIGRAVITY_LS_ADDRESS, '127.0.0.1:4', 'the CLI is addressed by the hub\'s own port')
    assert.equal(sent[1].options.env.ANTIGRAVITY_CSRF_TOKEN, 'tok-4', 'and carries the hub\'s own token')
    assert.deepEqual(calls.map(trailOf), [
      '4/healthz',
      '4/product.v1.ConversationService/ListConversations',
      '4/product.v1.ConversationService/GetConversation',
    ], 'the walk, then the state read — the message itself never rides loopback HTTP')
  } finally {
    place.restore()
  }
})

test('wake refuses a conversation that is not idle, one that never ran, and one that is gone', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeCli(place.home)
    writeTranscript(place.home, 'conv-1', [{ input_tokens: 1 }])
    const sent = []
    const run = async () => {
      sent.push(true)
      return { code: 0, stdout: '{}', stderr: '' }
    }
    const stateOf = (runState) => ({ status: 200, text: JSON.stringify({ state: { runState } }) })
    const busy = rig({
      home: place.home, ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: stateOf('RUN_STATE_RUNNING') },
      run,
    })
    const busyAnswer = await antigravityAdapterOf({ workspaceRoot: root, deps: busy.deps }).wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!busyAnswer.ok && busyAnswer.code === 'verb-refused')
    assert.ok(busyAnswer.detail.includes('RUN_STATE_RUNNING') && busyAnswer.detail.includes('not idle'), `the round state is named: ${busyAnswer.detail}`)
    const cancelling = rig({
      home: place.home, ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: stateOf('RUN_STATE_CANCELLING') },
      run,
    })
    const cancellingAnswer = await antigravityAdapterOf({ workspaceRoot: root, deps: cancelling.deps }).wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!cancellingAnswer.ok && cancellingAnswer.detail.includes('not idle'), 'a cancelling round refuses the same way')
    const empty = rig({
      home: place.home, ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: stateOf('RUN_STATE_IDLE') },
      run,
    })
    const emptyAnswer = await antigravityAdapterOf({ workspaceRoot: root, deps: empty.deps }).wake({ sessionId: 'conv-empty' }, 'go')
    assert.ok(!emptyAnswer.ok && emptyAnswer.detail.includes('never run its first round'), `the empty-conversation line is the reason: ${emptyAnswer.detail}`)
    assert.ok(emptyAnswer.detail.includes('transcript_full.jsonl'), 'the missing receipt is named by its path')
    const gone = rig({
      home: place.home, ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 404, text: 'not_found' } },
      run,
    })
    const goneAnswer = await antigravityAdapterOf({ workspaceRoot: root, deps: gone.deps }).wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!goneAnswer.ok && goneAnswer.detail.includes('gone from the hub'), `a deleted conversation has nothing to wake: ${goneAnswer.detail}`)
    assert.equal(sent.length, 0, 'not one refusal reached for the send road')
  } finally {
    place.restore()
  }
})

test('wake refuses an offline hub, a missing CLI, a failed send, and a blank message', async () => {
  const place = alivePlace()
  const bare = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeTranscript(place.home, 'conv-1', [{ input_tokens: 1 }])
    writeCli(place.home)
    const sent = []
    const run = async () => {
      sent.push(true)
      return { code: 0, stdout: '{}', stderr: '' }
    }
    const quit = rig({ home: place.home, pidAlive: () => false, map: ALIVE_MAP, run })
    const offline = await antigravityAdapterOf({ workspaceRoot: root, deps: quit.deps }).wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!offline.ok && offline.code === 'verb-refused', 'the hub being down is a refusal, never a send')
    assert.ok(offline.detail.includes('Antigravity hub'), `the offline answer names itself: ${offline.detail}`)
    const bareRoot = worktreeOf(bare.home).root
    writeTranscript(bare.home, 'conv-1', [{ input_tokens: 1 }])
    const noCli = rig({
      home: bare.home, ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 200, text: '{"state":{"runState":"RUN_STATE_IDLE"}}' } },
      run,
    })
    const missing = await antigravityAdapterOf({ workspaceRoot: bareRoot, deps: noCli.deps }).wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!missing.ok && missing.detail.includes('agentapi CLI was not found'), `the send road is named when absent: ${missing.detail}`)
    const failing = rig({
      home: place.home, ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 200, text: '{"state":{"runState":"RUN_STATE_IDLE"}}' } },
      run: async () => ({ code: 1, stdout: '', stderr: 'conversation not found' }),
    })
    const failed = await antigravityAdapterOf({ workspaceRoot: root, deps: failing.deps }).wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!failed.ok && failed.detail.includes('answered 1'), `the CLI's exit code is the refusal's spine: ${failed.detail}`)
    assert.ok(failed.detail.includes('conversation not found'), 'the CLI\'s own words ride as evidence')
    const blank = rig({ home: place.home, ports: ALIVE_PORTS, map: ALIVE_MAP, run })
    const blankAnswer = await antigravityAdapterOf({ workspaceRoot: root, deps: blank.deps }).wake({ sessionId: 'conv-1' }, '   ')
    assert.ok(!blankAnswer.ok && blankAnswer.detail.includes('carries no message'), 'an empty instruction is refused before anything runs')
    const noId = rig({ home: place.home, map: ALIVE_MAP, run })
    const noIdAnswer = await antigravityAdapterOf({ workspaceRoot: root, deps: noId.deps }).wake({ sessionId: '  ' }, 'go')
    assert.ok(!noIdAnswer.ok && noIdAnswer.detail.includes('names no conversation id'), 'an unnamed conversation is refused at the door')
    assert.equal(sent.length, 0, 'none of the refusals sent anything')
  } finally {
    place.restore()
    bare.restore()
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

test('wake preflights the target conversation: an approval policy warns and sends, or refuses when the handling says refuse', async () => {
  const place = alivePlace()
  try {
    const { root } = worktreeOf(place.home)
    writeCli(place.home)
    writeTranscript(place.home, 'conv-1', [{ input_tokens: 1 }])
    const idle = { status: 200, text: '{"state":{"runState":"RUN_STATE_IDLE"}}' }
    const warns = []
    const sent = []
    const warningRig = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: idle },
      run: async (command, args) => {
        sent.push(args)
        return args[0] === 'get-conversation-metadata'
          ? { code: 0, stdout: '{"commandExecutionPolicy":"request-review"}', stderr: '' }
          : { code: 0, stdout: '{}', stderr: '' }
      },
    })
    const warningAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: warningRig.deps, logWarn: (line) => warns.push(line) })
    assert.deepEqual(await warningAdapter.wake({ sessionId: 'conv-1' }, 'go'), { ok: true, reading: undefined }, 'the factory handling sends anyway')
    assert.deepEqual(sent[0], ['get-conversation-metadata', 'conv-1'], 'the target\'s own metadata is read first')
    assert.deepEqual(sent[1].slice(0, 2), ['send-message', 'conv-1'], 'then the send rides')
    assert.equal(warns.length, 1, 'one warning for the approval policy')
    assert.ok(
      warns[0].includes('wake') && warns[0].includes('commandExecutionPolicy="request-review"') && warns[0].includes('handling=warn'),
      `the wake warning names the door and the word: ${warns[0]}`,
    )

    const refuseLines = []
    const refused = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: idle },
      run: async () => ({ code: 0, stdout: '{"commandExecutionPolicy":"request-review"}', stderr: '' }),
    })
    const refusedAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: refused.deps, approvalHandling: 'refuse', logWarn: (line) => refuseLines.push(line) })
    const answer = await refusedAdapter.wake({ sessionId: 'conv-1' }, 'go')
    assert.ok(!answer.ok && answer.code === 'verb-refused' && answer.detail.includes('approval-required'), `the wake is refused by the handling: ${JSON.stringify(answer)}`)
    assert.ok(refuseLines.some((line) => line.includes('handling=refuse')), 'the refusal was said in the log too')

    const turboLines = []
    const turboSent = []
    const turbo = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: idle },
      run: async (command, args) => {
        turboSent.push(args)
        return args[0] === 'get-conversation-metadata'
          ? { code: 0, stdout: '{"commandExecutionPolicy":"TURBO"}', stderr: '' }
          : { code: 0, stdout: '{}', stderr: '' }
      },
    })
    const turboAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: turbo.deps, logWarn: (line) => turboLines.push(line) })
    assert.deepEqual(await turboAdapter.wake({ sessionId: 'conv-1' }, 'go'), { ok: true, reading: undefined })
    assert.deepEqual(turboLines, [], 'TURBO passes in silence')
    assert.equal(turboSent.length, 2, 'the read and the send, nothing held back')

    /* The empty word rides the safe-degrade road at the wake verb too — even under refuse
     * handling, which refuses policies, not machines that said nothing. */
    const emptySent = []
    const emptyLines = []
    const empty = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: idle },
      run: async (command, args) => {
        emptySent.push(args)
        return args[0] === 'get-conversation-metadata'
          ? { code: 0, stdout: '{"staticConfig":{"commandExecutionPolicy":""}}', stderr: '' }
          : { code: 0, stdout: '{}', stderr: '' }
      },
    })
    const emptyAdapter = antigravityAdapterOf({ workspaceRoot: root, deps: empty.deps, approvalHandling: 'refuse', logWarn: (line) => emptyLines.push(line) })
    assert.deepEqual(await emptyAdapter.wake({ sessionId: 'conv-1' }, 'go'), { ok: true, reading: undefined }, 'refuse handling still sends on the empty word')
    assert.equal(emptySent.length, 2, 'the read and the send rode')
    assert.equal(emptyLines.length, 1, 'one degrade warning')
    assert.ok(emptyLines[0].includes('safe degrade') && emptyLines[0].includes('commandExecutionPolicy=""'), `the empty word's degrade is said: ${emptyLines[0]}`)
  } finally {
    place.restore()
  }
})

test('usage sums the transcript\'s token counts off disk, and asks no hub', async () => {
  const place = hubHome({})
  try {
    const { root } = worktreeOf(place.home)
    writeTranscript(place.home, 'conv-1', [
      { step_index: 0, type: 'USER_INPUT', content: 'hello' },
      { step_index: 1, type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen', input_tokens: 11438, cache_read_tokens: 0, output_tokens: 100 },
      { step_index: 2, type: 'SYSTEM_MESSAGE', content: '[Message] again' },
      { step_index: 3, type: 'PLANNER_RESPONSE', model: 'gemini-4-hydrogen', input_tokens: 2200, cache_read_tokens: 9389, output_tokens: 50 },
    ])
    const { deps, calls } = rig({ home: place.home })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    assert.deepEqual(await adapter.usage({ sessionId: 'conv-1' }), {
      ok: true,
      reading: { session: 'conv-1', input: 13638, cacheRead: 9389, output: 150 },
    }, 'only the model steps carry counts, and they fold whole')
    assert.equal(calls.length, 0, 'the zero-token road: the reading is the file, no hub is asked')
  } finally {
    place.restore()
  }
})

test('usage refuses a missing, a broken, and an unnamed transcript instead of fabricating zeros', async () => {
  const place = hubHome({})
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    const missing = await adapter.usage({ sessionId: 'conv-1' })
    assert.ok(!missing.ok && missing.code === 'verb-refused', 'an absent transcript is a refusal, never zeros')
    assert.ok(missing.detail.includes('missing or unreadable') && missing.detail.includes('conv-1'), `the absent run is named: ${missing.detail}`)
    const corruptPath = writeTranscript(place.home, 'conv-broken', [
      '{"step_index":0,"input_tokens":10}',
      '{"step_index":1,"input_tok',
    ])
    const corrupt = await adapter.usage({ sessionId: 'conv-broken' })
    assert.ok(!corrupt.ok && corrupt.detail.includes('unparseable'), `a half-written line refuses the whole sum: ${corrupt.detail}`)
    assert.ok(corrupt.detail.includes('line 2') && corrupt.detail.includes(corruptPath), 'the broken line is named by number and file')
    writeTranscript(place.home, 'conv-array', '[[1,2]]\n')
    const array = await adapter.usage({ sessionId: 'conv-array' })
    assert.ok(!array.ok && array.detail.includes('is not an object'), `a JSON line that is not a step refuses too: ${array.detail}`)
    writeTranscript(place.home, 'conv-negative', [{ input_tokens: -5 }])
    const bad = await adapter.usage({ sessionId: 'conv-negative' })
    assert.ok(!bad.ok && bad.detail.includes('unreadable input_tokens count'), `a nonsense count is corruption, not a deduction: ${bad.detail}`)
    assert.ok(bad.detail.includes('line 1'), 'the line number rides')
    assert.ok((await adapter.usage({ sessionId: 'conv-negative' })).detail.includes('-5'), 'the offending value rides verbatim')
    const unnamed = await adapter.usage()
    assert.ok(!unnamed.ok && unnamed.detail.includes('usage without a session'), 'the unnamed form is refused by name')
    assert.ok((await adapter.usage({ sessionId: '  ' })).detail.includes('usage without a session'), 'a blank id names no session either')
    assert.equal(calls.length, 0, 'no refusal on this road asked the hub either')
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
