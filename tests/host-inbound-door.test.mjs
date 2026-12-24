/* The inbound local door: the loopback control plane a foreign harness's sidecar knocks on, and
 * the line switch that arms it. Every case runs the real door — a real loopback listener on an
 * ephemeral port, a real discovery file under a temporary DSH home, real session opens through
 * the stand-in host context — so what is pinned is the door's own decisions: the switch reads
 * loosely and closed is the factory, a hot flip starts and stops the door without a restart, the
 * discovery file carries exactly the contract's fields and only this process's file is ever taken
 * back, every route demands the bearer token, `open` demands the record tree and mints a session
 * into the named workspace, and the door carries only the open/health/models interfaces (the old
 * session routes answer 404).
 *
 *   node --test tests/host-inbound-door.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loopbackRequest } from '../src/host/antigravity-adapter/machine.ts'
import {
  DOOR_HOST,
  DOOR_HOST_NAME,
  DOOR_KIND,
  DOOR_PROTOCOL_VERSION,
  UNIFIED_DOOR_KIND,
  doorFileOf,
  installInboundDoor,
  unifiedDoorFileOf,
} from '../src/host/inbound-door.ts'
import {
  DEFAULT_PROFILE_NAME,
  profileNameOf,
} from '../src/host/seams.ts'
import { inboundDoorEnabledOf, requireExplicitModelOf } from '../src/host/settings-readers.ts'
import { PANEL_PREF_FIELDS } from '../src/host/settings-fields.ts'
import { discoverProbedHosts } from '../src/host/hosts-probe.ts'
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
function doorContext({ profile, agents = fakeAgents(), workspace = true, services = {} } = {}) {
  const attached = []
  /* The logger is on so a case can wait on the door's own words: the close reports what it took
   * back and what it left, and those lines are the settled facts its async path owes. */
  const { ctx, warnings } = fakeContext({
    sessions: false,
    logger: true,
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
      ...services,
    },
  })
  return { ctx, agents, attached, warnings }
}

/** Arm the door and wait for the two facts that make it real: the port is bound, the file is published. */
async function armedDoor(ctx, config, deps = undefined) {
  const door = installInboundDoor(ctx, config, deps)
  await until(() => door.portOf() !== undefined, 'the door came up')
  const file = doorFileOf()
  const unifiedFile = unifiedDoorFileOf()
  await until(() => existsSync(file), 'the discovery file was published')
  await until(() => existsSync(unifiedFile), 'the unified door file was published')
  return { door, file, unifiedFile, port: door.portOf() }
}

/** Take the door down through the graceful path, and wait for the file to be gone. */
async function disarmDoor(door, file) {
  door.dispose()
  await until(() => !existsSync(file), 'the discovery file was taken back')
  await until(() => !existsSync(unifiedDoorFileOf()), 'the unified door file was taken back')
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

test('The requireExplicitModel switch reads loosely: any value but false keeps the safe factory true', () => {
  assert.equal(requireExplicitModelOf(undefined), true)
  assert.equal(requireExplicitModelOf(null), true)
  assert.equal(requireExplicitModelOf({}), true)
  assert.equal(requireExplicitModelOf({ [PANEL_PREF_FIELDS.requireExplicitModel]: false }), false)
  assert.equal(requireExplicitModelOf({ [PANEL_PREF_FIELDS.requireExplicitModel]: true }), true)
  assert.equal(requireExplicitModelOf({ [PANEL_PREF_FIELDS.requireExplicitModel]: { get: () => false } }), false)
  assert.equal(requireExplicitModelOf({ [PANEL_PREF_FIELDS.requireExplicitModel]: 'off' }), true, 'a broken value falls back to the safe factory true')
  assert.equal(requireExplicitModelOf({ [PANEL_PREF_FIELDS.requireExplicitModel]: 0 }), true)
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
      assert.equal(existsSync(unifiedDoorFileOf()), false, 'nothing was published to the unified directory')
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
  const { door, file, unifiedFile } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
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

    const unified = discoveryOf(unifiedFile)
    assert.deepEqual(
      Object.keys(unified).sort(),
      ['address', 'host', 'kind', 'pid', 'port', 'profile', 'protocolVersion', 'startedAt', 'token'].sort(),
      'the unified form carries the shared shape and nothing else',
    )
    assert.equal(unified.kind, UNIFIED_DOOR_KIND)
    assert.equal(unified.protocolVersion, DOOR_PROTOCOL_VERSION)
    assert.equal(unified.host, DOOR_HOST_NAME, 'the unified form names the host, not its loopback address')
    assert.equal(unified.address, DOOR_HOST, 'the listen address has its own field')
    assert.equal(unified.pid, process.pid)
    assert.equal(unified.profile, 'web')
    assert.equal(unified.port, door.portOf())
    assert.equal(unified.token, discovery.token, 'both writes carry the same credential')
    const unifiedDir = join(pinned.home, '.superworker', 'doors')
    assert.deepEqual(readdirSync(unifiedDir).sort(), [`${DOOR_HOST_NAME}-${process.pid}.json`], 'the unified publish leaves no temp residue')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('The door tolerates neighbors and zombies in the doors directory, and takes only its own file back', async () => {
  const doorsDir = join(pinned.home, 'superworker', 'doors')
  const unifiedDir = join(pinned.home, '.superworker', 'doors')
  mkdirSync(doorsDir, { recursive: true })
  mkdirSync(unifiedDir, { recursive: true })
  const neighbor = join(doorsDir, '99999.json')
  const zombie = join(doorsDir, '12345.json')
  const unifiedNeighbor = join(unifiedDir, 'zcode-99999.json')
  writeFileSync(neighbor, JSON.stringify({ kind: DOOR_KIND, pid: 99999, port: 1, token: 'x'.repeat(32) }))
  writeFileSync(zombie, '{ not json at all')
  writeFileSync(unifiedNeighbor, JSON.stringify({ kind: UNIFIED_DOOR_KIND, host: 'zcode', pid: 99999, port: 1, token: 'z'.repeat(32) }))
  /* A foreign claim on this process's own file name: the close must not take it back by name alone. */
  const foreignAtOwnName = doorFileOf()
  writeFileSync(foreignAtOwnName, JSON.stringify({ kind: DOOR_KIND, pid: 424242, port: 2, token: 'y'.repeat(32) }))
  const foreignAtUnifiedName = unifiedDoorFileOf()
  writeFileSync(foreignAtUnifiedName, JSON.stringify({ kind: UNIFIED_DOOR_KIND, host: DOOR_HOST_NAME, pid: 424242, port: 2, token: 'q'.repeat(32) }))

  const rig = doorContext()
  const { door } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const ours = discoveryOf(foreignAtOwnName)
    assert.equal(ours.pid, process.pid, 'starting the door published over the foreign claim with its own file')
    assert.deepEqual(readdirSync(doorsDir).sort(), [`${process.pid}.json`, '12345.json', '99999.json'].sort(), 'the neighbors survive the publish')
    const unifiedOurs = discoveryOf(foreignAtUnifiedName)
    assert.equal(unifiedOurs.pid, process.pid, 'the unified file also overwrote the foreign claim')
    assert.deepEqual(
      readdirSync(unifiedDir).sort(),
      [`${DOOR_HOST_NAME}-${process.pid}.json`, 'zcode-99999.json'].sort(),
      'a unified neighbor survives the publish',
    )
  } finally {
    door.dispose()
  }
  await until(() => !existsSync(foreignAtOwnName), 'the door took its own file back on close')
  await until(() => !existsSync(foreignAtUnifiedName), 'the door took its own unified file back on close')
  assert.equal(existsSync(neighbor), true, 'a live neighbor is not this door\'s to take back')
  assert.equal(existsSync(zombie), true, 'a zombie residue is the reader\'s own pid check to skip, not this door\'s to sweep')
  assert.equal(existsSync(unifiedNeighbor), true, 'a unified neighbor is not this door\'s to take back either')
  rmSync(neighbor, { force: true })
  rmSync(zombie, { force: true })
  rmSync(unifiedNeighbor, { force: true })
})

/* ── auth: the first gate on every route ── */

test('Every route demands the bearer token, health included, and a wrong one learns nothing', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true }, { modelsTimeoutMs: 500 })
  try {
    const token = discoveryOf(file).token
    for (const path of ['/health', '/models', '/open', '/wake', '/status', '/stop', '/usage']) {
      const missing = await knock(port, path, { method: path === '/health' || path === '/models' ? 'GET' : 'POST', body: {} })
      assert.equal(missing.status, 401, `${path} refuses a knock with no credential`)
      assert.equal(envelopeOf(missing).ok, false)
      const wrong = await knock(port, path, { token: 'not-the-minted-token', method: path === '/health' || path === '/models' ? 'GET' : 'POST', body: {} })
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
    assert.deepEqual(envelope.capabilities, ['models'], 'health advertises the model listing capability')
    assert.equal(envelope.requireExplicitModel, true, 'the explicit-model switch defaults on in health')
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
    const wrongModelsMethod = await knock(port, '/models', { token, method: 'POST', body: {} })
    assert.equal(wrongModelsMethod.status, 405, 'models is the second GET; POSTing it is a method refusal')
    const badJson = await knock(port, '/open', { token, method: 'POST', body: '{not json' })
    assert.equal(badJson.status, 400)
    assert.equal(envelopeOf(badJson).code, 'invalid_json')
    const badBody = await knock(port, '/open', { token, method: 'POST', body: '["cwd"]' })
    assert.equal(badBody.status, 400)
    const missingPrompt = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real } })
    assert.equal(missingPrompt.status, 400)
    const oversized = await knock(port, '/open', { token, method: 'POST', body: JSON.stringify({ cwd: workspace.real, prompt: 'x'.repeat(1_100_000) }) })
    assert.equal(oversized.status, 413, 'a body past the cap is refused, not cut')
    /* The cap is the body's UTF-8 byte size: the same knock in multi-byte text blows the byte
     * budget while staying under a character count, and the door answers 413 all the same. */
    const oversizedCjk = await knock(port, '/open', { token, method: 'POST', body: JSON.stringify({ cwd: workspace.real, prompt: '水'.repeat(600_000) }) })
    assert.equal(oversizedCjk.status, 413, 'the cap counts bytes: a multi-byte body past it is refused, not admitted')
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

test('open carries the named effort into the session beside its route', async () => {
  const rig = doorContext({ profile: 'web' })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    const answer = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction', model: 'prov/model-x', effort: 'high' } })
    assert.equal(answer.status, 200)
    assert.equal(envelopeOf(answer).ok, true)
    assert.deepEqual(
      rig.agents.created[0].options.agentOptions,
      { provider: 'prov', model: 'model-x', reasoningEffort: 'high' },
      'the effort rides into the create beside the route it is bound to',
    )
    /* A blank effort word names nothing: the route opens at its own default. */
    const blank = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'second instruction', model: 'prov/model-x', effort: '   ' } })
    assert.equal(envelopeOf(blank).ok, true)
    assert.deepEqual(
      rig.agents.created[1].options.agentOptions,
      { provider: 'prov', model: 'model-x' },
      'an effort that is all spaces names none — the selection stays atomic, the model\'s default speaks',
    )
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    workspace.cleanup()
  }
})

test('an effort that named no route never opens on the strength alone, gated or not', async () => {
  let requireOn = true
  const config = {
    [PANEL_PREF_FIELDS.inboundDoor]: true,
    [PANEL_PREF_FIELDS.requireExplicitModel]: { get: () => requireOn },
  }
  const rig = doorContext({
    services: { agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }) } },
  })
  const { door, file, port } = await armedDoor(rig.ctx, config)
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    /* Gate on: an effort-only open is refused by the model's own code — the effort satisfies nothing. */
    const gated = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'x', effort: 'high' } })
    assert.equal(envelopeOf(gated).ok, false)
    assert.equal(envelopeOf(gated).code, 'model_required', 'the gate stays the model\'s own: a bare effort is no model')
    assert.equal(rig.agents.created.length, 0)

    /* Gate off: the open falls through to the host default, whole — the orphan effort is dropped,
     * not merged onto the followed route, and the default's own effort stands. */
    requireOn = false
    const passed = envelopeOf(await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'x', effort: 'minimal' } }))
    assert.equal(passed.ok, true)
    assert.deepEqual(
      rig.agents.created[0].options.agentOptions,
      { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
      'an effort bound to no model names nothing: the followed default keeps its own effort',
    )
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
    const answer = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction', model: 'prov/model-x' } })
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
    const answer = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction', model: 'prov/model-x' } })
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

/* ── 2-verb baton-pass contract: /health self-describes, removed verbs return 404 ── */

test('GET /health reports DSH host capability metadata and removed verbs return 404', async () => {
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    const health = envelopeOf(await knock(port, '/health', { token, method: 'GET' }))
    assert.equal(health.ok, true)
    assert.equal(health.host, 'dsh')
    assert.equal(health.modelFormat, '<provider>/<model>')

    for (const removed of ['/wake', '/status', '/stop', '/usage']) {
      const res = await knock(port, removed, { token, method: 'POST', body: { sessionId: 's1' } })
      assert.equal(res.status, 404, `${removed} is no longer carried on the cross-host door`)
    }
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('close leaves the discovery file in place when its token no longer matches this door', async () => {
  const rig = doorContext()
  const { door, file, unifiedFile } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const original = discoveryOf(file)
    const rotated = { ...original, token: `${original.token}-rotated` }
    writeFileSync(file, `${JSON.stringify(rotated, null, 2)}\n`, 'utf8')

    door.dispose()
    await until(() => door.portOf() === undefined, 'the door closed its listener')
    /* No fixed sleep: the close's own words are the settled facts. The warn naming the file it left
     * is the ownership check's decision made; the closing line is the whole take-back being done —
     * only then can a survival or a removal be read as final. */
    await until(
      () => rig.warnings.some((line) => line.includes('no longer names this door') && line.includes(file)),
      'the close named the file it left in place',
    )
    await until(() => rig.warnings.some((line) => line.includes('inbound door closed')), 'the close finished its take-back')
    assert.equal(existsSync(file), true, 'a door file rewritten with another token is not deleted')
    assert.equal(discoveryOf(file).token, rotated.token)
    assert.equal(existsSync(unifiedFile), false, 'the untouched unified file is still this door\'s to take back')
  } finally {
    door.dispose()
    rmSync(file, { force: true })
    rmSync(unifiedFile, { force: true })
  }
})

test('close leaves a unified file rewritten with another token in place', async () => {
  const rig = doorContext()
  const { door, file, unifiedFile } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const original = discoveryOf(unifiedFile)
    const rotated = { ...original, token: `${original.token}-rotated` }
    writeFileSync(unifiedFile, `${JSON.stringify(rotated, null, 2)}\n`, 'utf8')

    door.dispose()
    await until(() => door.portOf() === undefined, 'the door closed its listener')
    await until(
      () => rig.warnings.some((line) => line.includes('no longer names this door') && line.includes(unifiedFile)),
      'the close named the unified file it left in place',
    )
    await until(() => rig.warnings.some((line) => line.includes('inbound door closed')), 'the close finished its take-back')
    assert.equal(existsSync(unifiedFile), true, 'a unified file rewritten with another token is not deleted')
    assert.equal(discoveryOf(unifiedFile).token, rotated.token)
    assert.equal(existsSync(file), false, 'the legacy file was still this door\'s and was taken back')
  } finally {
    door.dispose()
    rmSync(file, { force: true })
    rmSync(unifiedFile, { force: true })
  }
})

/* ── GET /models: the live model catalog, bounded and independent of /health ── */

test('GET /models reads every provider concurrently and answers defaultModel, models and complete', async () => {
  let started = 0
  let release
  const bothStarted = new Promise((resolve) => { release = resolve })
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }, { id: 'google', name: 'Google' }],
    listModels: async (provider) => {
      started += 1
      if (started === 2) release()
      await bothStarted
      return provider === 'zai'
        ? [{ id: 'glm-5.4', name: 'GLM-5.4' }]
        : [{ id: 'flash', name: 'Flash-Lite' }]
    },
  }
  const agentDefaultModel = { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4' }) }
  const rig = doorContext({ services: { llm, agentDefaultModel } })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true }, { modelsTimeoutMs: 500 })
  try {
    const token = discoveryOf(file).token
    const answer = await knock(port, '/models', { token, method: 'GET' })
    assert.equal(answer.status, 200)
    const envelope = envelopeOf(answer)
    assert.equal(envelope.ok, true)
    assert.equal(envelope.host, 'dsh')
    assert.deepEqual(envelope.defaultModel, { id: 'zai/glm-5.4', label: 'GLM-5.4' })
    assert.deepEqual(envelope.models, [
      { id: 'zai/glm-5.4', label: 'GLM-5.4', group: 'Z.ai' },
      { id: 'google/flash', label: 'Flash-Lite', group: 'Google' },
    ])
    assert.equal(envelope.complete, true, 'both providers started before either finished')
    assert.equal(started, 2)
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('GET /models carries the reasoning levels the host states, and the default route with its own', async () => {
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
  const agentDefaultModel = { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4', reasoningEffort: 'high' }) }
  const rig = doorContext({ services: { llm, agentDefaultModel } })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true }, { modelsTimeoutMs: 500 })
  try {
    const token = discoveryOf(file).token
    const envelope = envelopeOf(await knock(port, '/models', { token, method: 'GET' }))
    assert.equal(envelope.ok, true)
    assert.deepEqual(envelope.models, [
      { id: 'zai/glm-5.4', label: 'GLM-5.4', group: 'Z.ai', efforts: ['minimal', 'high'], defaultEffort: 'minimal' },
    ], 'the levels ride the /models entries exactly as the registry stated them')
    assert.deepEqual(envelope.defaultModel, {
      id: 'zai/glm-5.4',
      label: 'GLM-5.4',
      efforts: ['minimal', 'high'],
      defaultEffort: 'high',
    }, 'the default route answers the deployment\'s own named effort, with the model\'s levels beside it')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('GET /health keeps the deployment default whole: the route id, and its effort when one is named', async () => {
  const rig = doorContext({
    services: { agentDefaultModel: { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4', reasoningEffort: 'high' }) } },
  })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    const envelope = envelopeOf(await knock(port, '/health', { token, method: 'GET' }))
    assert.equal(envelope.ok, true)
    assert.equal(envelope.defaultModel, 'zai/glm-5.4', 'the route id keeps the wire shape every reader parses today')
    assert.equal(envelope.defaultEffort, 'high', 'the deployment\'s own effort rides beside its route')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('GET /health omits defaultEffort when defaultModel is absent', async () => {
  const rig = doorContext({
    services: { agentDefaultModel: { currentSelection: () => ({ reasoningEffort: 'high' }) } },
  })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    const envelope = envelopeOf(await knock(port, '/health', { token, method: 'GET' }))
    assert.equal(envelope.ok, true)
    assert.equal(Object.hasOwn(envelope, 'defaultModel'), false)
    assert.equal(Object.hasOwn(envelope, 'defaultEffort'), false)
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('GET /health names no effort cell when the deployment states none', async () => {
  const rig = doorContext({
    services: { agentDefaultModel: { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4' }) } },
  })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    const envelope = envelopeOf(await knock(port, '/health', { token, method: 'GET' }))
    assert.equal(envelope.defaultModel, 'zai/glm-5.4')
    assert.equal('defaultEffort' in envelope, false, 'nothing is invented: no effort in the deployment, no cell in the answer')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

/* ── the probe loopback: this door's /health read the way the machine's own scan reads it ── */

test('The discovery probe reads this door\'s /health whole: the route id, and the effort named beside it', async () => {
  const rig = doorContext({
    services: { agentDefaultModel: { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4', reasoningEffort: 'high' }) } },
  })
  const { door, file } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    /* The real loopback: the door's own discovery record under the pinned home goes through the
     * host half's real probe — the same scan-and-knock a foreign harness's sidecar makes. The door
     * answers the default model as the bare route id with its effort beside it, and the probe must
     * keep the whole cell, not the id alone. */
    const probed = await discoverProbedHosts(pinned.home)
    const own = probed.find((host) => host.capability.host === DOOR_HOST_NAME)
    assert.ok(own !== undefined, 'the door\'s own discovery record is found and probed')
    assert.equal(own.capability.defaultModel, 'zai/glm-5.4', 'the bare-id /health spelling reads as the route id')
    assert.equal(own.defaultModelLabel, 'zai/glm-5.4', 'the string form\'s label is the id itself, the reading it always fell back to')
    assert.equal(own.defaultModelEffort, 'high', 'the effort the door named at the body\'s top level rides beside the probed host, where the degraded /models reading takes it back')
    await disarmDoor(door, file)

    /* The second life names no effort: the probe invents none. */
    const bare = doorContext({
      services: { agentDefaultModel: { currentSelection: () => ({ provider: 'zai', model: 'glm-5.4' }) } },
    })
    const armed = await armedDoor(bare.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
    try {
      const again = await discoverProbedHosts(pinned.home)
      const bareOwn = again.find((host) => host.capability.host === DOOR_HOST_NAME)
      assert.ok(bareOwn !== undefined, 'the re-armed door is found again')
      assert.equal(bareOwn.capability.defaultModel, 'zai/glm-5.4')
      assert.equal('defaultModelEffort' in bareOwn, false, 'no effort in the deployment, none in the probe\'s reading')
      await disarmDoor(armed.door, armed.file)
    } finally {
      armed.door.dispose()
    }
  } finally {
    door.dispose()
  }
})

test('GET /models marks complete false when a provider throws, while keeping the answering providers', async () => {
  const llm = {
    listProviders: () => [{ id: 'zai', name: 'Z.ai' }, { id: 'dead', name: 'Down' }],
    listModels: async (provider) => {
      if (provider === 'dead') throw new Error('no credential')
      return [{ id: 'glm-5.4', name: 'GLM-5.4' }]
    },
  }
  const rig = doorContext({ services: { llm } })
  const { door, file, port } = await armedDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true })
  try {
    const token = discoveryOf(file).token
    const envelope = envelopeOf(await knock(port, '/models', { token, method: 'GET' }))
    assert.equal(envelope.ok, true)
    assert.equal(envelope.complete, false, 'a provider that threw makes the listing incomplete')
    assert.deepEqual(envelope.models, [{ id: 'zai/glm-5.4', label: 'GLM-5.4', group: 'Z.ai' }])
    assert.equal(envelope.defaultModel, null, 'no default selection is stated as null')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

test('GET /models treats an empty provider list as success and cuts a hung provider at the configured timeout', async () => {
  let hang = true
  const llm = {
    listProviders: () => [{ id: 'empty', name: 'Empty' }, { id: 'slow', name: 'Slow' }],
    listModels: (provider) => {
      if (provider === 'empty') return Promise.resolve([])
      return hang ? new Promise(() => undefined) : Promise.resolve([{ id: 'late', name: 'Late' }])
    },
  }
  const rig = doorContext({ services: { llm } })
  const door = installInboundDoor(rig.ctx, { [PANEL_PREF_FIELDS.inboundDoor]: true }, { modelsTimeoutMs: 30 })
  try {
    await until(() => door.portOf() !== undefined, 'the door came up')
    const file = doorFileOf()
    await until(() => existsSync(file), 'the discovery file was published')
    const token = discoveryOf(file).token
    const start = Date.now()
    const envelope = envelopeOf(await knock(door.portOf(), '/models', { token, method: 'GET' }))
    const elapsed = Date.now() - start
    assert.equal(envelope.ok, true)
    assert.equal(envelope.complete, false, 'the hung provider makes the listing incomplete')
    assert.deepEqual(envelope.models, [], 'the empty list contributed nothing and the hung provider was cut')
    assert.ok(elapsed < 1000, `the answer came at the configured timeout, not a stray wait (${elapsed}ms)`)

    hang = false
    const healthy = envelopeOf(await knock(door.portOf(), '/models', { token, method: 'GET' }))
    assert.equal(healthy.complete, true)
    assert.deepEqual(healthy.models, [{ id: 'slow/late', label: 'Late', group: 'Slow' }])
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})

/* ── requireExplicitModel: policy gate on external POST /open only ── */

test('POST /open refuses a missing or blank model with model_required before the workspace gate, and hot-closes to pass', async () => {
  let requireOn = true
  const config = {
    [PANEL_PREF_FIELDS.inboundDoor]: true,
    [PANEL_PREF_FIELDS.requireExplicitModel]: { get: () => requireOn },
  }
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, config)
  const noRecord = rigWorkspace({ record: false })
  const workspace = rigWorkspace()
  try {
    const token = discoveryOf(file).token
    for (const body of [
      { cwd: noRecord.real, prompt: 'first instruction' },
      { cwd: noRecord.real, prompt: 'first instruction', model: '' },
      { cwd: noRecord.real, prompt: 'first instruction', model: '   ' },
    ]) {
      const res = await knock(port, '/open', { token, method: 'POST', body })
      assert.equal(res.status, 200, 'the policy refusal is an answer, not a transport fault')
      const envelope = envelopeOf(res)
      assert.equal(envelope.ok, false)
      assert.equal(envelope.code, 'model_required', 'the policy word wins over no_record_directory')
      assert.ok(envelope.detail.includes('requireExplicitModel'))
    }
    assert.equal(rig.agents.created.length, 0, 'a policy refusal mints nothing')

    const wrongShape = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'x', model: 42 } })
    assert.equal(wrongShape.status, 400, 'the body shape is judged before the policy')
    assert.equal(envelopeOf(wrongShape).code, 'invalid_body')
    const missingPrompt = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real } })
    assert.equal(missingPrompt.status, 400)
    assert.equal(envelopeOf(missingPrompt).code, 'invalid_body')

    /* The switch is hot: turning it off (no restart) lets a model-less open through. */
    requireOn = false
    const passed = await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'first instruction' } })
    assert.equal(passed.status, 200)
    const envelope = envelopeOf(passed)
    assert.equal(envelope.ok, true, 'with the switch off the open falls back to the host default')
    assert.equal(rig.agents.created.length, 1)

    requireOn = true
    const refusedAgain = envelopeOf(
      await knock(port, '/open', { token, method: 'POST', body: { cwd: workspace.real, prompt: 'second instruction' } }),
    )
    assert.equal(refusedAgain.ok, false)
    assert.equal(refusedAgain.code, 'model_required')
    await disarmDoor(door, file)
  } finally {
    door.dispose()
    noRecord.cleanup()
    workspace.cleanup()
  }
})

test('GET /health reads requireExplicitModel live off the line settings', async () => {
  let requireOn = true
  const config = {
    [PANEL_PREF_FIELDS.inboundDoor]: true,
    [PANEL_PREF_FIELDS.requireExplicitModel]: { get: () => requireOn },
  }
  const rig = doorContext()
  const { door, file, port } = await armedDoor(rig.ctx, config)
  try {
    const token = discoveryOf(file).token
    assert.equal(envelopeOf(await knock(port, '/health', { token, method: 'GET' })).requireExplicitModel, true)
    requireOn = false
    assert.equal(envelopeOf(await knock(port, '/health', { token, method: 'GET' })).requireExplicitModel, false)
    await disarmDoor(door, file)
  } finally {
    door.dispose()
  }
})
