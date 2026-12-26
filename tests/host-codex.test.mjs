/* Real DSH dispatch, advance, and read-only preflight. Only the Codex desktop is a stand-in. */
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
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
      return send({ pid: process.pid, capabilities: ['models'], requireExplicitModel: true, ...options.health })
    }
    if (request.url === '/models') {
      return send({
        models: [{ id: choice.model, efforts: ['low', 'high'], defaultEffort: 'low' }],
        complete: true, ...options.catalog,
      })
    }
    if (request.url === '/open') {
      if (options.drop) return request.socket.destroy()
      if (options.refuse) return send({ ok: false, code: options.refuse, detail: token })
      return send({ sessionId, pendingVisible: true, broadcastObserved: true, ...options.receipt })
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
    executorOf: (session, workspaceRoot, feedback) => trackedExecutorOf(ctx, session, workspaceRoot, feedback),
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

test('DSH checks the bound Codex choice, hands off once and waits for actual work', async (t) => {
  isolate(t)
  process.env.SW_DOORS_DIR = tempRoot('sw-codex-doors-')
  const calls = await desktop(t)
  const rig = await line()
  const preflight = await rig.preflight()
  assert.equal(preflight.status, 'warn')
  assert.ok(preflight.hosts[0].checks.some(({ check }) => check === 'codex-pending-visible'))
  assert.deepEqual(calls.map(({ path }) => path), ['/health', '/models'])
  const [first, second] = await Promise.all([rig.dispatch(), rig.dispatch()])
  assert.deepEqual(first, { ok: true, session: sessionId, pendingVisible: true })
  assert.deepEqual(second, { ok: true, session: '' })
  assert.equal((await rig.engine.conductor.next({ cycle })).action, 'wait')
  assert.deepEqual(await rig.advance(), { ok: true, session: '' })
  assert.deepEqual(calls.filter(({ method }) => method === 'POST'), [{
    method: 'POST', path: '/open',
    body: { cwd: rig.root, cycle, node: rig.node, prompt: `/sw-conduct ${rig.node} [pipeline]\n`, ...choice },
  }])
  assert.equal(JSON.stringify(rig.warnings).includes(token), false)
})

test('advance claims a new node and returns the pending desktop receipt', async (t) => {
  isolate(t)
  const calls = await desktop(t)
  const rig = await line(choice, { held: false })
  await rig.engine.config.set('host', 'dsh', { cycle })
  await rig.engine.config.set('host', 'codex', { node: rig.node })
  assert.deepEqual(await rig.advance(), { ok: true, session: sessionId, pendingVisible: true })
  assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  assert.equal((await rig.engine.conductor.next({ cycle })).action, 'wait')
})

for (const [word, args] of [['advance', ['--cycle', cycle]], ['dispatch', [cycle]]]) {
  test(`DSH tool ${word} keeps stdout JSON and names the pending Codex confirmation`, async (t) => {
    isolate(t)
    const calls = await desktop(t)
    const rig = await line()
    const reply = await rig.tool(word, [...args, '--json'])
    assert.equal(reply.code, 0, reply.stderr)
    assert.ok([JSON.parse(reply.stdout).spawned].flat().includes(sessionId))
    assert.ok(reply.stderr.includes(`dispatch ${cycle} --visible`))
    assert.ok(reply.stderr.includes(JSON.stringify({ node: rig.node })))
    assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  })
}

test('a direct DSH tool dispatch also pauses and records the lost receipt', async (t) => {
  isolate(t)
  await desktop(t, { drop: true })
  const rig = await line()
  const reply = await rig.tool('dispatch', [cycle])
  assert.notEqual(reply.code, 0)
  assert.equal((await rig.engine.ledger.cycles.list())[0].paused, true)
  assert.equal((await readRelayFaults(rig.root))[rig.node].count, 1)
})

test('one configured Codex node cannot mask its unconfigured peer in the same preflight group', async t => {
  isolate(t)
  const calls = await desktop(t)
  const { engine, node, preflight } = await line(null)
  await engine.config.set('model', { codex: choice }, { node })
  const other = await engine.ledger.dag.add({ title: 'missing selection' })
  await engine.ledger.cycles.attach(cycle, [other.id])
  const report = await preflight()
  assert.equal(report.status, 'block', JSON.stringify(report))
  const blocked = report.hosts[0].checks.filter(check => check.severity === 'block')
  assert.equal(blocked.length, 1)
  assert.ok(blocked[0].summary.includes(other.id))
  assert.deepEqual(calls, [])
})

test('Codex drills, unexpected prompts and incomplete selections never contact the door', async (t) => {
  isolate(t)
  const calls = await desktop(t)
  const rig = await line(null)
  const input = { host: 'codex', node: rig.node, cycle, prompt: 'other', ...choice }
  assert.deepEqual(await rig.executor.dispatch({ ...input, dryRun: true }), { host: 'drill' })
  await assert.rejects(rig.executor.dispatch(input), /codex-prompt-refused/)
  for (const item of [rig, await line(choice.model)]) {
    assert.equal((await item.preflight()).status, 'block')
    assert.equal((await item.dispatch()).ok, false)
  }
  assert.deepEqual(calls, [])
})

for (const [condition, options] of [
  ['wrong pid', { health: { pid: process.pid + 1 } }],
  ['invalid protocol', { health: { protocolVersion: '2' } }],
  ['missing authentication', { record: { token: 'invalid' } }],
  ['unauthorized catalog', { rejectAuth: '/models' }],
  ['foreign address', { record: { address: '127.0.0.2' } }],
  ['wrong host', { catalog: { host: 'dsh' } }],
  ['incomplete catalog', { catalog: { complete: false } }],
  ['unsupported effort', { catalog: { models: [{ id: choice.model, efforts: ['low'] }] } }],
  ['ambiguous doors', { second: true }],
  ['offline', { offline: true }],
]) {
  test(`preflight and dispatch both block Codex with ${condition}`, async (t) => {
    isolate(t)
    const calls = options.offline ? [] : await desktop(t, options)
    const more = options.second ? await desktop(t, { path: join(globalDoorsDir(), 'other.json') }) : []
    const rig = await line()
    const report = await rig.preflight()
    assert.equal(report.status, 'block')
    const result = await rig.dispatch()
    assert.equal(result.ok, false)
    if (options.record?.token || options.rejectAuth) assert.equal(result.code, 'host-auth-failed')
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
  assert.match(result.detail, /codex-selection-mismatch/)
  assert.equal(JSON.stringify([result, rig.warnings]).includes(token), false)
  assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  assert.notEqual((await rig.engine.ledger.cycles.list())[0].paused, true)
})

for (const [condition, options] of [
  ['connection lost', { drop: true }],
  ['outcome unknown', { refuse: 'outcome_unknown' }],
  ['invalid receipt', { receipt: { pendingVisible: false } }],
  ['missing broadcast', { receipt: { broadcastObserved: undefined } }],
  ['unconfirmed broadcast', { receipt: { broadcastObserved: false } }],
  ['token reflected', { receipt: { sessionId: token } }],
]) {
  test(`Codex ${condition} pauses the shared cycle and leaves one fault without retry`, async (t) => {
    isolate(t)
    const calls = await desktop(t, options)
    const rig = await line()
    const result = options.drop ? await rig.dispatch() : await rig.advance()
    assert.equal(result.ok, false)
    assert.equal((await rig.engine.ledger.cycles.list())[0].paused, true)
    const fault = (await readRelayFaults(rig.root))[rig.node]
    assert.equal(fault.count, 1)
    assert.match(fault.detail, /codex-outcome-unknown/)
    assert.equal(JSON.stringify([result, fault, rig.warnings]).includes(token), false)
    await rig.advance()
    assert.equal((await rig.dispatch()).ok, false)
    assert.equal(calls.filter(({ path }) => path === '/open').length, 1)
  })
}
