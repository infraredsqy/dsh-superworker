/* The Antigravity adapter: the hub road a dispatch rides on this machine's Antigravity app.
 *
 * Every case here reads stand-in seams only — the home directory is a fresh temp tree, the pid
 * table and the loopback HTTP answers are stubs, so no case ever reads this machine's own
 * `~/.gemini` or speaks through its proxy environment. The one real wire is the loopback-invariant
 * case, which talks to an in-process `node:http` server bound to 127.0.0.1 and nothing else. What
 * is pinned is behaviour and identity: the newest-first validation chain over stale and mislisted
 * hub files, the explicit refusal when no hub survives, the no-proxy property of the loopback
 * seam, the project mapping's containment and its explicit miss, the create-and-read flow's
 * headers and body, and the contract's verb set — never an LS envelope snapshot.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import {
  antigravityAdapterOf,
  conversationRunState,
  defaultAntigravityDeps,
  loopbackRequest,
  projectIdForRoot,
} from '../src/host/antigravity-adapter.ts'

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
function rig({ home, pidAlive, ports, map = {} } = {}) {
  const { request, calls } = requestStub(map)
  const deps = {
    ...defaultAntigravityDeps(),
    homedir: () => home,
    pidIsAlive: pidAlive ?? (() => true),
    listeningPorts: async () => ports ?? new Map(),
    request,
  }
  return { deps, calls }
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
      reading: { session: 'conv-1', state: 'alive' },
    })
    const gone = rig({
      home: place.home,
      ports: ALIVE_PORTS,
      map: { ...ALIVE_MAP, GetConversation: { status: 404, text: 'not_found' } },
    })
    assert.deepEqual(await antigravityAdapterOf({ workspaceRoot: root, deps: gone.deps }).status({ sessionId: 'conv-1' }), {
      ok: true,
      reading: { session: 'conv-1', state: 'gone' },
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

test('wake, stop and usage answer the contract\'s not-carried refusal, naming the verb', async () => {
  const place = hubHome({})
  try {
    const { root } = worktreeOf(place.home)
    const { deps, calls } = rig({ home: place.home })
    const adapter = antigravityAdapterOf({ workspaceRoot: root, deps })
    assert.deepEqual(await adapter.wake({ sessionId: 'conv-1' }, 'carry on'), { ok: false, code: 'verb-not-carried', detail: 'wake' })
    assert.deepEqual(await adapter.stop({ sessionId: 'conv-1' }), { ok: false, code: 'verb-not-carried', detail: 'stop' })
    assert.deepEqual(await adapter.usage(), { ok: false, code: 'verb-not-carried', detail: 'usage' })
    assert.equal(calls.length, 0, 'a not-carried verb never reaches for the machine')
  } finally {
    place.restore()
  }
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
