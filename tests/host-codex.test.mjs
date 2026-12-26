/* Real DSH dispatch, advance, and read-only preflight. Only the Codex desktop is a stand-in. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { globalDoorPath, globalDoorsDir, open, readRelayFaults } from 'superworker-core'
import { hostPreflightProbeOf } from '../src/host/preflight.ts'
import { advanceCycle, dispatchCell, trackedExecutorOf } from '../src/host/relay.ts'
import { defineSuperworkerTool } from '../src/host/tool.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { tempRoot } from './helpers/stage.mjs'

const cycle = 'codex-line'
const choice = { model: 'desktop-model', effort: 'high' }
const token = 'never-echo-this-token'
const envelope = { ok: true, protocolVersion: '1', host: 'codex' }
const sessionId = 'thread-1'
const turnId = '66877572-58a5-4b58-a46a-bff51a657bd7'

const started = ({ root, node }) => existsSync(join(root, '.superworker', 'meta', 'launch', cycle, node, 'started'))

function isolate(t) {
  const pinned = pinHome()
  t.after(pinned.restore)
  mkdirSync(globalDoorsDir(), { recursive: true })
}

async function desktop(t, options = {}) {
  const calls = []
  const server = createServer(async (request, response) => {
    let bytes = ''
    for await (const chunk of request) bytes += chunk
    calls.push({ method: request.method, path: request.url, body: bytes ? JSON.parse(bytes) : null })
    const send = (body, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ ...envelope, ...body }))
    }
    if (request.headers.authorization !== `Bearer ${token}` || request.url === options.rejectAuth) {
      return send({ ok: false, code: 'unauthorized', detail: token }, 401)
    }
    if (request.url === '/health') {
      return send({ pid: process.pid, capabilities: ['models', 'auto-start'], requireExplicitModel: true, ...options.health })
    }
    if (request.url === '/models') {
      return send({
        models: [{ id: choice.model, efforts: ['low', 'high'], defaultEffort: 'low' }],
        complete: true, ...options.catalog,
      })
    }
    if (request.url === '/open') {
      options.onOpen?.()
      if (options.drop) return request.socket.destroy()
      if (options.refuse) return send({ ok: false, code: options.refuse, detail: token })
      return send({ sessionId, turnId, ...options.receipt })
    }
    return send({ ok: false, code: 'unknown' }, 404)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const path = options.path ?? globalDoorPath('codex', process.pid)
  writeFileSync(path, JSON.stringify({
    kind: 'superworker-door', host: 'codex', protocolVersion: '1', address: '127.0.0.1',
    pid: process.pid, port: server.address().port, startedAt: new Date().toISOString(), token, ...options.record,
  }))
  return calls
}

async function line(selection = choice, { held = true } = {}) {
  const root = realpathSync(tempRoot('sw-codex-line-'))
  const { ctx, warnings } = fakeContext({ root, logger: true })
  const executor = trackedExecutorOf(ctx, 'caller', root)
  const engine = open(root, { drivingHost: 'dsh', executor, preflightHost: hostPreflightProbeOf(ctx) })
  await engine.ledger.init()
  const { id: node } = await engine.ledger.dag.add({ title: 'desktop work' })
  await engine.ledger.cycles.start({ id: cycle, title: 'handoff', nodes: [node] })
  if (held) await engine.ledger.cycles.hold(cycle, node)
  await engine.config.set('host', 'codex', { cycle })
  await engine.config.set('model', {
    dsh: { model: 'dsh/own', effort: 'medium' },
    ...(selection === null ? {} : { codex: selection }),
  }, { cycle })
  const tool = defineSuperworkerTool({
    ctx,
    executorOf: (session, workspaceRoot) => trackedExecutorOf(ctx, session, workspaceRoot),
    preflightHost: hostPreflightProbeOf(ctx),
  })
  return {
    engine, root, node, warnings, executor,
    tool: (word, args) => tool.execute({ word, args }, { agent: { id: 'caller' } }),
    dispatch: () => dispatchCell(ctx, 'caller', root, cycle, node),
    advance: () => advanceCycle(ctx, 'caller', root, cycle),
    preflight: () => engine.conductor.preflight({ cycle }),
  }
}

test('DSH checks the Codex door, hands off once without broadcastObserved, and records the session note', async (t) => {
  isolate(t)
  process.env.SW_DOORS_DIR = tempRoot('sw-codex-doors-')
  const calls = await desktop(t)
  const rig = await line()
  const preflight = await rig.preflight()
  assert.equal(preflight.status, 'ok')
  assert.deepEqual(calls.map(({ path }) => path), ['/health', '/models'])
  const [first, second] = await Promise.all([rig.dispatch(), rig.dispatch()])
  assert.deepEqual(first, { ok: true, session: sessionId })
  assert.deepEqual(second, { ok: true, session: '' })
  assert.equal(started(rig), true)
  assert.equal((await rig.engine.conductor.next({ cycle })).action, 'wait')
  assert.deepEqual(await rig.advance(), { ok: true, session: '' })
  assert.deepEqual(calls.filter(({ method }) => method === 'POST'), [{
    method: 'POST', path: '/open',
    body: { cwd: rig.root, cycle, node: rig.node, prompt: `/sw-conduct ${rig.node} [pipeline]\n`, ...choice, startTurn: true },
  }])
  const note = await rig.engine.sessions.show(rig.node)
  assert.equal(note.run.length, 1)
  assert.equal(note.run[0].session, sessionId)
  assert.equal(note.run[0].host, 'codex')
  assert.equal(JSON.stringify(rig.warnings).includes(token), false)
})

test('advance claims a new node and returns the started Codex session', async (t) => {
  isolate(t)
  const calls = await desktop(t)
  const rig = await line(choice, { held: false })
  await rig.engine.config.set('host', 'dsh', { cycle })
  await rig.engine.config.set('host', 'codex', { node: rig.node })
  assert.deepEqual(await rig.advance(), { ok: true, session: sessionId })
  assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  assert.equal((await rig.engine.conductor.next({ cycle })).action, 'wait')
})

for (const [word, args] of [['advance', ['--cycle', cycle]], ['dispatch', [cycle]]]) {
  test(`DSH tool ${word} returns the started Codex session in JSON`, async (t) => {
    isolate(t)
    const calls = await desktop(t)
    const rig = await line()
    const reply = await rig.tool(word, [...args, '--json'])
    assert.equal(reply.code, 0, reply.stderr)
    assert.ok([JSON.parse(reply.stdout).spawned].flat().includes(sessionId))
    assert.equal(reply.stderr, '')
    assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  })
}

test('Codex door respects requireExplicitModel symmetry and optional effort', async (t) => {
  isolate(t)
  await desktop(t, { health: { requireExplicitModel: false } })
  const rigNoModel = await line(null)
  assert.equal((await rigNoModel.preflight()).status, 'ok')
  assert.deepEqual(await rigNoModel.dispatch(), { ok: true, session: sessionId })

  const rigModelOnly = await line(choice.model)
  assert.equal((await rigModelOnly.preflight()).status, 'ok')
  assert.deepEqual(await rigModelOnly.dispatch(), { ok: true, session: sessionId })
})

test('Codex door with requireExplicitModel: true blocks unselected nodes per node', async (t) => {
  isolate(t)
  const calls = await desktop(t)
  const { engine, node, preflight } = await line(null)
  await engine.config.set('model', { codex: choice }, { node })
  const other = await engine.ledger.dag.add({ title: 'missing selection' })
  await engine.ledger.cycles.attach(cycle, [other.id])
  const report = await preflight()
  assert.equal(report.status, 'block', JSON.stringify(report))
  const blocked = report.hosts[0].checks.filter((check) => check.severity === 'block')
  assert.equal(blocked.length, 1)
  assert.ok(blocked[0].summary.includes(other.id))
  assert.ok(calls.every(({ method, path }) => method === 'GET' && path === '/health'))
})

test('Codex drills and blank prompts never open a chat', async (t) => {
  isolate(t)
  const calls = await desktop(t)
  const rig = await line(null)
  assert.deepEqual(await rig.executor.dispatch({ host: 'codex', node: rig.node, cycle, prompt: 'other', ...choice, dryRun: true }), { host: 'drill' })
  await assert.rejects(rig.executor.dispatch({ host: 'codex', node: rig.node, cycle, prompt: '   ', ...choice }), /prompt-missing/)
  assert.equal((await rig.preflight()).status, 'block')
  assert.equal((await rig.dispatch()).ok, false)
  assert.equal(calls.some(({ method }) => method === 'POST'), false)
})

for (const [condition, options] of [
  ['wrong pid', { health: { pid: process.pid + 1 } }],
  ['invalid protocol', { health: { protocolVersion: '2' } }],
  ['a legacy door', { health: { capabilities: ['models'] } }],
  ['missing catalog capability', { health: { capabilities: ['auto-start'] } }],
  ['missing authentication', { record: { token: 'invalid' } }],
  ['unauthorized catalog', { rejectAuth: '/models' }],
  ['foreign address', { record: { address: '127.0.0.2' } }],
  ['unsupported effort', { catalog: { models: [{ id: choice.model, efforts: ['low'] }] } }],
  ['ambiguous doors', { second: {} }],
  ['ambiguous doors including a legacy door', { second: { health: { capabilities: ['models'] } } }],
  ['offline', { offline: true }],
]) {
  test(`preflight and dispatch both block Codex with ${condition}`, async (t) => {
    isolate(t)
    const calls = options.offline ? [] : await desktop(t, options)
    const more = options.second ? await desktop(t, { ...options.second, path: join(globalDoorsDir(), 'other.json') }) : []
    const rig = await line()
    const report = await rig.preflight()
    assert.equal(report.status, 'block')
    const result = await rig.dispatch()
    assert.equal(result.ok, false)
    if (options.record?.token || options.rejectAuth) assert.equal(result.code, 'host-auth-failed')
    if (condition === 'a legacy door') {
      assert.match(result.detail, /codex-auto-start-required/)
      assert.ok(calls.every(({ path }) => path === '/health'))
    }
    assert.equal(JSON.stringify([report, result, rig.warnings]).includes(token), false)
    assert.equal([...calls, ...more].some(({ method }) => method === 'POST'), false)
  })
}

test('a definite refusal reports no session and never echoes the remote detail', async (t) => {
  isolate(t)
  const calls = await desktop(t, { refuse: 'selection_mismatch' })
  const rig = await line()
  const result = await rig.dispatch()
  assert.equal(result.ok, false)
  assert.match(result.detail, /codex-open-refused: selection_mismatch/)
  assert.equal(JSON.stringify([result, rig.warnings]).includes(token), false)
  assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  assert.notEqual((await rig.engine.ledger.cycles.list())[0].paused, true)
})

test('Codex accepts visible ASCII receipt IDs at both length limits and ignores broadcastObserved', async (t) => {
  isolate(t)
  const session = 'thread:example.'.padEnd(256, 'a')
  await desktop(t, { receipt: { sessionId: session, turnId: undefined, broadcastObserved: false } })
  const rig = await line()
  assert.deepEqual(await rig.dispatch(), { ok: true, session })
  assert.equal(started(rig), true)
})

for (const [condition, options] of [
  ['connection lost', { drop: true }],
  ['outcome unknown', { refuse: 'outcome_unknown' }],
  ['empty session id', { receipt: { sessionId: '' } }],
  ['oversized session id', { receipt: { sessionId: 'a'.repeat(257) } }],
  ['control character in session id', { receipt: { sessionId: 'thread\x00id' } }],
  ['token reflected', { receipt: { sessionId: token } }],
]) {
  test(`Codex ${condition} fails cleanly without pausing the cycle or locking future dispatch`, async (t) => {
    isolate(t)
    await desktop(t, options)
    const rig = await line()
    const result = await rig.advance()
    assert.equal(result.ok, false)
    assert.notEqual((await rig.engine.ledger.cycles.list())[0].paused, true)
    assert.equal(started(rig), false)
    const fault = (await readRelayFaults(rig.root))[rig.node]
    assert.equal(fault.count, 1)
    assert.equal(fault.code, 'dispatch-failed')
    assert.equal(fault.source, 'advance')
    assert.equal(fault.requiresReconciliation, undefined)
    assert.equal(JSON.stringify([result, fault, rig.warnings]).includes(token), false)
  })
}
