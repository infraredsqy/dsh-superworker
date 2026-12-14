/* The inbound local door: the loopback control plane a foreign harness's sidecar knocks on, and
 * the line switch that arms it. Every case runs the real door — a real loopback listener on an
 * ephemeral port, a real discovery file under a temporary DSH home, real session opens through
 * the stand-in host context — so what is pinned is the door's own decisions: the switch reads
 * loosely and closed is the factory, a hot flip starts and stops the door without a restart, the
 * discovery file carries exactly the contract's fields and only this process's file is ever taken
 * back, every route demands the bearer token, `open` demands the record tree and mints a session
 * into the named workspace, and the four session verbs speak only for sessions this door opened.
 *
 *   node --test tests/host-inbound-door.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loopbackRequest } from '../src/host/antigravity-adapter/machine.ts'
import { DOOR_HOST, DOOR_KIND, DOOR_PROTOCOL_VERSION, doorFileOf, installInboundDoor } from '../src/host/inbound-door.ts'
import { DEFAULT_PROFILE_NAME, inboundDoorEnabledOf, profileNameOf } from '../src/host/seams.ts'
import { PANEL_PREF_FIELDS } from '../src/host/settings-fields.ts'
import { RECORD_DIR_NAME } from 'superworker-core'
import { fakeAgents } from './helpers/agents-registry.mjs'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { until } from './helpers/wait.mjs'

/* The door publishes its discovery file under the DSH home and the engine reads its machine layer
 * during an open; both are pinned to a temporary home here, never this machine's own. */
const pinned = pinHome(undefined, 'superworker-inbound-door-home-')
test.after(pinned.restore)

/** A real workspace root, with the record directory the open's gate demands. */
function rigWorkspace({ record = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'superworker-door-ws-'))
  if (record) mkdirSync(join(root, RECORD_DIR_NAME), { recursive: true })
  return { root, real: realpathSync(root), cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

/**
 * The host context stand-in: the session side the opener needs, a workspace registry that records
 * every attach, and the profile context a real host provides (off when the case wants a host that
 * carries none).
 */
function doorContext({ profile, agents = fakeAgents(), workspace = true } = {}) {
  const attached = []
  const { ctx } = fakeContext({
    sessions: false,
    services: {
      sessions: {},
      agents: agents.registry,
      ...(workspace
        ? {
            workspaceRegistry: {
              create: async (path) => ({
                attachSession: async (session) => {
                  attached.push({ path, session })
                },
              }),
            },
          }
        : {}),
      ...(profile === undefined ? {} : { profileContext: { name: profile } }),
    },
  })
  return { ctx, agents, attached }
}

/** Arm the door and wait for the two facts that make it real: the port is bound, the file is published. */
async function armedDoor(ctx, config) {
  const door = installInboundDoor(ctx, config)
  await until(() => door.portOf() !== undefined, 'the door came up')
  const file = doorFileOf()
  await until(() => existsSync(file), 'the discovery file was published')
  return { door, file, port: door.portOf() }
}

/** Take the door down through the graceful path, and wait for the file to be gone. */
async function disarmDoor(door, file) {
  door.dispose()
  await until(() => !existsSync(file), 'the discovery file was taken back')
}

/** One knock on the door, with whatever the case names. */
function knock(port, path, { token, method, body } = {}) {
  return loopbackRequest(`http://127.0.0.1:${port}${path}`, {
    ...(method === undefined ? {} : { method }),
    headers: { ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
    ...(body === undefined
      ? {}
      : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  })
}

const envelopeOf = (response) => JSON.parse(response.text)

/** The discovery file at its path, as the JSON the sidecar reader parses. */
const discoveryOf = (file) => JSON.parse(readFileSync(file, 'utf8'))

/* ── the switch: read loosely, open by factory ── */

test('The inbound door switch reads loosely: explicit false closes it, missing/unreadable falls back to factory true', () => {
  assert.equal(inboundDoorEnabledOf(undefined), true)
  assert.equal(inboundDoorEnabledOf(null), true)
  assert.equal(inboundDoorEnabledOf({}), true)
  assert.equal(inboundDoorEnabledOf({ [PANEL_PREF_FIELDS.inboundDoor]: true }), true)
  assert.equal(inboundDoorEnabledOf({ [PANEL_PREF_FIELDS.inboundDoor]: false }), false)
  assert.equal(inboundDoorEnabledOf({ [PANEL_PREF_FIELDS.inboundDoor]: { get: () => true } }), true, 'a schema-wrapped field answers through its getter')
  assert.equal(inboundDoorEnabledOf({ [PANEL_PREF_FIELDS.inboundDoor]: { get: () => false } }), false)
  assert.equal(inboundDoorEnabledOf({ [PANEL_PREF_FIELDS.inboundDoor]: 'open' }), true, 'a word this build cannot read falls back to factory true')
  assert.equal(inboundDoorEnabledOf({ [PANEL_PREF_FIELDS.inboundDoor]: 1 }), true, 'a non-boolean falls back to factory true')
})

test('Explicit false arms nothing: no listener, no token, no discovery file', async () => {
  for (const config of [{ [PANEL_PREF_FIELDS.inboundDoor]: false }, { [PANEL_PREF_FIELDS.inboundDoor]: { get: () => false } }]) {
    const { ctx } = doorContext()
    const door = installInboundDoor(ctx, config)
    try {
      assert.equal(door.portOf(), undefined, 'no listener is bound')
      assert.equal(door.tokenOf(), undefined, 'no credential is minted')
      assert.equal(door.fileOf(), undefined, 'no discovery file is claimed')
      assert.equal(existsSync(doorFileOf()), false, 'nothing was published to the doors directory')
    } finally {
      door.dispose()
    }
  }
})

test('The door is hot: a live switch flip starts it, a flip back takes it down, a re-arm starts a new life', async () => {
  let wanted = false
  const listeners = new Set()
  const config = {
    [PANEL_PREF_FIELDS.inboundDoor]: {
      get: () => wanted,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
  const { ctx } = doorContext({ profile: 'web' })
  const door = installInboundDoor(ctx, config)
  try {
    assert.equal(door.portOf(), undefined, 'armed closed, the door holds nothing')

    wanted = true
    for (const listener of [...listeners]) listener()
    await until(() => door.portOf() !== undefined, 'the flip started the door')
    const file = doorFileOf()
    await until(() => existsSync(file), 'the flip published the discovery file')
    const first = discoveryOf(file)
    const firstToken = door.tokenOf()

    wanted = false
    for (const listener of [...listeners]) listener()
    await until(() => !existsSync(file), 'the flip back took the file back')
    assert.equal(door.portOf(), undefined, 'the flip back closed the listener')

    wanted = true
    for (const listener of [...listeners]) listener()
    await until(() => door.portOf() !== undefined, 'the re-arm started a new door life')
    await until(() => existsSync(file), 'the re-arm published the file again')
    const second = discoveryOf(file)
    assert.equal(second.port, door.portOf(), 'the new life names the port it took')
    assert.equal(second.profile, 'web', 'the profile context the host provides rides into the file')
    assert.notEqual(second.token, first.token, 'a new life mints a fresh credential')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('The real host road: a getter-only volatile field (no change event) flips the door within one poll interval', async () => {
  /* The shape the real host resolves: a stable `{ get }` reference with no `subscribe` — the poll
   * is the road a settings write rides. */
  let wanted = false
  const config = { [PANEL_PREF_FIELDS.inboundDoor]: { get: () => wanted } }
  const { ctx } = doorContext()
  const door = installInboundDoor(ctx, config, { pollIntervalMs: 20 })
  try {
    assert.equal(door.portOf(), undefined, 'armed closed, the door holds nothing')

    wanted = true
    await until(() => door.portOf() !== undefined, 'the poll saw the flip and started the door')
    const file = doorFileOf()
    await until(() => existsSync(file), 'the poll-driven start published the discovery file')

    wanted = false
    await until(() => !existsSync(file), 'the poll saw the flip back and took the file back')
    assert.equal(door.portOf(), undefined, 'the poll-driven stop closed the listener')
  } finally {
    door.dispose()
  }
})

test('Two installs in one process share the one door: the last want closes it', async () => {
  const config = { [PANEL_PREF_FIELDS.inboundDoor]: true }
  const first = doorContext()
  const second = doorContext()
  const doorA = installInboundDoor(first.ctx, config)
  const doorB = installInboundDoor(second.ctx, config)
  try {
    await until(() => doorA.portOf() !== undefined && doorB.portOf() !== undefined, 'both installs see the one door')
    assert.equal(doorA.portOf(), doorB.portOf(), 'one listener serves both wants')
    const file = doorFileOf()
    await until(() => existsSync(file), 'the shared door published its file')

    doorA.dispose()
    assert.equal(doorB.portOf() !== undefined, true, 'the door outlives its first want')
    assert.equal(existsSync(file), true, 'the file outlives its first want too')

    doorB.dispose()
    await until(() => !existsSync(file), 'the last want closing takes the door and its file back')
  } finally {
    doorA.dispose()
    doorB.dispose()
  }
})

test('The profile a door-less host answers is the deployment-neutral default', () => {
  const { ctx } = doorContext()
  assert.equal(profileNameOf(ctx), DEFAULT_PROFILE_NAME)
  const named = doorContext({ profile: 'web' })
  assert.equal(profileNameOf(named.ctx), 'web')
})

/* ── the discovery file: the contract the sidecar reader parses ── */

test('The discovery file carries exactly the contract: kind, protocolVersion, pid, profile, port, host, token, startedAt', async () => {
  const rig = doorContext({ profile: 'web' })
  const { door, file } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const discovery = discoveryOf(file)
    assert.deepEqual(
      Object.keys(discovery).sort(),
      ['host', 'kind', 'pid', 'port', 'profile', 'protocolVersion', 'startedAt', 'token'].sort(),
      'the file carries the contract and nothing else',
    )
    assert.equal(discovery.kind, DOOR_KIND)
    assert.equal(discovery.protocolVersion, DOOR_PROTOCOL_VERSION)
    assert.equal(discovery.pid, process.pid, 'the file names this process')
    assert.equal(discovery.profile, 'web')
    assert.equal(discovery.port, door.portOf(), 'the file names the port the listener took')
    assert.equal(discovery.host, DOOR_HOST)
    assert.ok(discovery.token.length >= 32, 'the credential is a real one, not a stub')
    assert.match(discovery.startedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'the startedAt is the seconds shape the contract pins')
    const dir = join(pinned.home, 'superworker', 'doors')
    assert.deepEqual(readdirSync(dir).sort(), [`${process.pid}.json`], 'the publish leaves no temp residue and no neighbor behind')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('The door tolerates neighbors and zombies in the doors directory, and takes only its own file back', async () => {
  const doorsDir = join(pinned.home, 'superworker', 'doors')
  mkdirSync(doorsDir, { recursive: true })
  const neighbor = join(doorsDir, '99999.json')
  const zombie = join(doorsDir, '12345.json')
  writeFileSync(neighbor, JSON.stringify({ kind: DOOR_KIND, pid: 99999, port: 1, token: 'x'.repeat(32) }))
  writeFileSync(zombie, '{ not json at all')
  /* A foreign claim on this process's own file name: the close must not take it back by name alone. */
  const foreignAtOwnName = doorFileOf()
  writeFileSync(foreignAtOwnName, JSON.stringify({ kind: DOOR_KIND, pid: 424242, port: 2, token: 'y'.repeat(32) }))

  const rig = doorContext()
  const { door } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const ours = discoveryOf(foreignAtOwnName)
    assert.equal(ours.pid, process.pid, 'starting the door published over the foreign claim with its own file')
    assert.deepEqual(readdirSync(doorsDir).sort(), [`${process.pid}.json`, '12345.json', '99999.json'].sort(), 'the neighbors survive the publish')
  } finally {
    door.dispose()
  }
  await until(() => !existsSync(foreignAtOwnName), 'the door took its own file back on close')
  assert.equal(existsSync(neighbor), true, 'a live neighbor is not this door\'s to take back')
  assert.equal(existsSync(zombie), true, 'a zombie residue is the reader\'s own pid check to skip, not this door\'s to sweep')
  rmSync(neighbor, { force: true })
  rmSync(zombie, { force: true })
})

/* ── auth: the first gate on every route ── */

test('Every route demands the bearer token, health included, and a wrong one learns nothing', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    for (const path of ['/health', '/open', '/wake', '/status', '/stop', '/usage']) {
      const missing = await knock(port, path, { method: path === '/health' ? 'GET' : 'POST', body: {} })
      assert.equal(missing.status, 401, `${path} refuses a knock with no credential`)
      assert.equal(envelopeOf(missing).ok, false)
      const wrong = await knock(port, path, { token: 'not-the-minted-token', method: path === '/health' ? 'GET' : 'POST', body: {} })
      assert.equal(wrong.status, 401, `${path} refuses a knock with the wrong credential`)
    }
    const notBearer = await loopbackRequest(`http://127.0.0.1:${port}/health`, { headers: { authorization: `Basic ${token}` } })
    assert.equal(notBearer.status, 401, 'a credential that is not a bearer is no credential')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('health answers the door itself: ok, the file\'s pid, the profile, the port it took', async () => {
  const rig = doorContext({ profile: 'web' })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    const answer = await knock(port, '/health', { token, method: 'GET' })
    assert.equal(answer.status, 200)
    const envelope = envelopeOf(answer)
    assert.equal(envelope.ok, true)
    assert.equal(envelope.kind, DOOR_KIND)
    assert.equal(envelope.protocolVersion, DOOR_PROTOCOL_VERSION)
    assert.equal(envelope.pid, process.pid, 'the health envelope names the pid the file named')
    assert.equal(envelope.profile, 'web')
    assert.equal(envelope.port, port)
    assert.ok(envelope.uptimeMs >= 0)
    const wrongMethod = await knock(port, '/health', { token, method: 'POST' })
    assert.equal(wrongMethod.status, 405, 'health is the one GET; POSTing it is a method refusal')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('A knock that is not one is answered for what it is, and none of them mint or drive anything', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const noSuchPath = await knock(port, '/sessions/create', { token, method: 'POST', body: {} })
    assert.equal(noSuchPath.status, 404, 'the door answers its own routes, not a stranger\'s spelling')
    const wrongVerbMethod = await knock(port, '/open', { token, method: 'GET' })
    assert.equal(wrongVerbMethod.status, 405, 'the verbs are POST-only')
    const badJson = await knock(port, '/open', { token, method: 'POST', body: '{not json' })
    assert.equal(badJson.status, 400)
    assert.equal(envelopeOf(badJson).code, 'invalid_json')
    const badBody = await knock(port, '/open', { token, method: 'POST', body: '["cwd"]' })
    assert.equal(badBody.status, 400)
    const missingPrompt = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real } })
    assert.equal(missingPrompt.status, 400)
    const oversized = await knock(port, '/open', { token, method: 'POST', body: JSON.stringify({ cwd: workspace.real, prompt: 'x'.repeat(1_100_000) }) })
    assert.equal(oversized.status, 413, 'a body past the cap is refused, not cut')
    assert.equal(rig.agents.created.length, 0, 'none of these knocks opened a session')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

/* ── open: the record-tree gate and the real session it mints ── */

test('open mints a session in the named workspace: attached, carrying the prompt and the named model route', async () => {
  const rig = doorContext({ profile: 'web' })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const answer = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction', model: 'prov/model-x' } })
    assert.equal(answer.status, 200)
    const envelope = envelopeOf(answer)
    assert.equal(envelope.ok, true)
    assert.equal(envelope.state, 'created')
    assert.equal(envelope.cwd, workspace.real, 'the answer names the canonical spelling of the workspace it opened at')
    assert.equal(typeof envelope.sessionId, 'string')
    assert.ok(envelope.sessionId.length > 0)

    assert.equal(rig.agents.created.length, 1, 'one session was minted')
    const created = rig.agents.created[0]
    assert.equal(created.options.sessionId, envelope.sessionId)
    assert.equal(created.options.meta.cwd, workspace.real, 'the session was created under the named workspace')
    assert.deepEqual(created.options.agentOptions, { provider: 'prov', model: 'model-x' }, 'the model route rides into the session')
    assert.equal(created.followups.length, 1)
    assert.equal(created.followups[0].content[0].text, 'first instruction', 'the prompt is the first instruction, verbatim')
    assert.deepEqual(rig.attached, [{ path: workspace.real, session: envelope.sessionId }], 'the session is attached to the workspace, so the GUI sees it')
    assert.equal(discoveryOf(file).token, token, 'an open never re-publishes the door')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('open refuses a workspace that holds no record directory, and opens nothing', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace({ record: false })
  try {
    const token = discoveryOf(file).token
    const answer = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } })
    assert.equal(answer.status, 200, 'the refusal is an answer, not a transport fault')
    const envelope = envelopeOf(answer)
    assert.equal(envelope.ok, false)
    assert.equal(envelope.code, 'no_record_directory')
    assert.ok(envelope.detail.includes(workspace.real))
    assert.equal(rig.agents.created.length, 0, 'a refused open mints nothing')
    assert.deepEqual(rig.attached, [], 'a refused open attaches nothing')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('open refuses when the host exposes no session side, naming the reason', async () => {
  /* A host that carries no agents registry: the open refuses with the piece named. */
  const bare = fakeContext({ sessions: false, services: { sessions: {} } })
  const { door, file, port } = await armedDoor(bare.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const answer = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } })
    const envelope = envelopeOf(answer)
    assert.equal(envelope.ok, false)
    assert.equal(envelope.code, 'open_failed')
    assert.ok(envelope.detail.includes('no-session-service'), `the refusal names the missing piece: ${envelope.detail}`)
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

/* ── the four session verbs: reachable only for sessions this door opened ── */

test('The verbs speak only for sessions this door opened: a stranger is refused, the host\'s own sessions are not probed', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    for (const [path, body] of [
      ['/wake', { sessionId: 'session-stranger', message: 'carry on' }],
      ['/status', { sessionId: 'session-stranger' }],
      ['/stop', { sessionId: 'session-stranger' }],
      ['/usage', { sessionId: 'session-stranger' }],
    ]) {
      const answer = await knock(port, path, { token, method: 'POST', body })
      assert.equal(answer.status, 200)
      const envelope = envelopeOf(answer)
      assert.equal(envelope.ok, false, `${path} refuses a session this door did not open`)
      assert.equal(envelope.code, 'session_unknown')
    }
    assert.equal(rig.agents.created.length, 0, 'no verb minted anything')
    const noSession = await knock(port, '/wake', { token, method: 'POST', body: { message: 'carry on' } })
    assert.equal(noSession.status, 400, 'a verb call that names no session is refused as a bad body')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('wake hands a door session its next instruction; status reads alive and, past a dispose, gone', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const open = envelopeOf(await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } }))
    const sessionId = open.sessionId

    const wake = await knock(port, '/wake', { token, method: 'POST', body: { sessionId, message: 'carry on' } })
    assert.equal(wake.status, 200)
    assert.equal(envelopeOf(wake).ok, true)
    assert.equal(rig.agents.created[0].followups.length, 2, 'the wake is the session\'s second instruction')

    const status = envelopeOf(await knock(port, '/status', { token, method: 'POST', body: { sessionId } }))
    assert.equal(status.ok, true)
    assert.deepEqual(status.reading, { session: sessionId, state: 'alive', running: false }, 'the reading rides in its own envelope seat')

    rig.agents.drop(sessionId)
    const gone = envelopeOf(await knock(port, '/status', { token, method: 'POST', body: { sessionId } }))
    assert.equal(gone.ok, true)
    assert.deepEqual(gone.reading, { session: sessionId, state: 'gone' }, 'a session the host no longer holds is gone')

    const wakeGone = envelopeOf(await knock(port, '/wake', { token, method: 'POST', body: { sessionId, message: 'carry on' } }))
    assert.equal(wakeGone.ok, false, 'waking a session the host does not hold is refused, not queued into nothing')
    assert.equal(wakeGone.code, 'verb_refused')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('stop cancels a door session\'s active turn and keeps its pending inbox', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const open = envelopeOf(await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } }))
    const stop = envelopeOf(await knock(port, '/stop', { token, method: 'POST', body: { sessionId: open.sessionId } }))
    assert.equal(stop.ok, true)
    const cancels = rig.agents.created[0].cancels
    assert.equal(cancels.length, 1, 'the stop reached the session\'s own cancel')
    assert.deepEqual(cancels[0].cause, { kind: 'user' })
    assert.deepEqual(cancels[0].options, { keepInbox: true }, 'the stop is the active turn\'s; the queued instructions survive')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('usage sums one door session\'s journal counts into the fixed four-count reading', async () => {
  const events = [
    { type: 'assistant/message', data: { usage: { inputTokens: 100, outputTokens: 30, cacheReadTokens: 7 } } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'assistant/message', data: { usage: { inputTokens: 11, outputTokens: 4 } } },
  ]
  const rig = doorContext({ agents: fakeAgents({ events }) })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const open = envelopeOf(await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } }))
    const answer = envelopeOf(await knock(port, '/usage', { token, method: 'POST', body: { sessionId: open.sessionId } }))
    assert.equal(answer.ok, true)
    assert.deepEqual(answer.reading, { session: open.sessionId, input: 111, cacheRead: 7, output: 34 }, 'the counts are the journal\'s sums, not a meter')

    rig.agents.drop(open.sessionId)
    const gone = envelopeOf(await knock(port, '/usage', { token, method: 'POST', body: { sessionId: open.sessionId } }))
    assert.equal(gone.ok, false, 'a session the host does not hold is refused, not summed to zero')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('A journal whose adapters reported no counts reads as the fixed reading at zero', async () => {
  const rig = doorContext({ agents: fakeAgents({ events: [] }) })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const open = envelopeOf(await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } }))
    const answer = envelopeOf(await knock(port, '/usage', { token, method: 'POST', body: { sessionId: open.sessionId } }))
    assert.equal(answer.ok, true)
    assert.deepEqual(answer.reading, { session: open.sessionId, input: 0, cacheRead: 0, output: 0 }, 'a zero reading is the reading, not an estimate')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('close leaves the discovery file in place when its token no longer matches this door', async () => {
  const rig = doorContext()
  const { door, file } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const original = discoveryOf(file)
    const rotated = { ...original, token: `${original.token}-rotated` }
    writeFileSync(file, `${JSON.stringify(rotated, null, 2)}\n`, 'utf8')

    door.dispose()
    await until(() => door.portOf() === undefined, 'the door closed its listener')
    /* Give the async close path a tick to finish its ownership check before asserting. */
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.equal(existsSync(file), true, 'a door file rewritten with another token is not deleted')
    assert.equal(discoveryOf(file).token, rotated.token)
  } finally {
    door.dispose()
    rmSync(file, { force: true })
  }
})

test('status reports running true or false when the live agent exposes its status', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const open = envelopeOf(await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } }))
    const sessionId = open.sessionId
    const agent = rig.agents.registry.get(sessionId)

    agent.status = 'running'
    const runningAnswer = envelopeOf(await knock(port, '/status', { token, method: 'POST', body: { sessionId } }))
    assert.equal(runningAnswer.ok, true)
    assert.deepEqual(runningAnswer.reading, { session: sessionId, state: 'alive', running: true })

    agent.status = 'idle'
    const idleAnswer = envelopeOf(await knock(port, '/status', { token, method: 'POST', body: { sessionId } }))
    assert.equal(idleAnswer.ok, true)
    assert.deepEqual(idleAnswer.reading, { session: sessionId, state: 'alive', running: false })

    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})
