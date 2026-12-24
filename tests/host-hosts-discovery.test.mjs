/* The host half's own machine discovery: the door-record scan and the loopback `/health` and
 * `/models` probes now live under `src/host/hosts-probe.ts`, injected into the words layer through
 * `answerHandleOf` (`WordsIO.hostsProbe`). These are the real-probe cases moved out of the engine
 * package: a fake home holds fake doors, a local HTTP server answers `/health` and `/models`, and
 * the words-layer answer is asked through the host half's own assembled seam.
 *
 *   node --test tests/host-hosts-discovery.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { answer, globalDoorsDir } from 'superworker-core'
import { discoverOnlineHosts, hostsProbe } from '../src/host/hosts-probe.ts'
import { answerHandleOf } from '../src/host/write.ts'
import { pinEnv } from './helpers/env.mjs'

/** Pin the discovery switches for one case and put every value back afterwards. */
function pinDiscoveryEnv(fakeHome) {
  /* The home spellings the probe could fall back to are pinned at the fake home (the door
   * overrides are cleared by the pin itself), and the DSH skill root rides one level down. */
  return pinEnv(['HOME', 'USERPROFILE', 'DSH_HOME'], () => {
    process.env.DSH_HOME = join(fakeHome, '.dsh')
  })
}

/** One fake door's listener: `/health` self-description, plus `/models` when the case wants it. */
async function startHost(host, options) {
  const hits = { health: 0, models: 0 }
  const server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${options.token}`) {
      res.writeHead(401).end()
      return
    }
    if (req.url === '/health') {
      hits.health += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          ok: true,
          pid: process.pid,
          host,
          modelFormat: options.modelFormat,
          defaultModel: options.defaultModel,
          ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
          ...(options.requireExplicitModel === undefined ? {} : { requireExplicitModel: options.requireExplicitModel }),
        }),
      )
      return
    }
    if (req.url === '/models' && options.models !== undefined) {
      hits.models += 1
      const models = options.models
      if ('status' in models) {
        res.writeHead(models.status).end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('raw' in models ? models.raw : JSON.stringify(models.body))
      return
    }
    res.writeHead(404).end()
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return { server, port: server.address().port, hits }
}

function writeDoor(file, record) {
  writeFileSync(file, JSON.stringify(record))
}

/**
 * One door record as the host writes it: the nine fields every door carries, with the case's
 * differences — the kind, the moment, a legacy spelling of the host cell — laid on top.
 */
function doorRecord(host, port, token, overrides = {}) {
  return {
    kind: 'superworker-door',
    protocolVersion: '1',
    host,
    pid: process.pid,
    address: '127.0.0.1',
    port,
    token,
    startedAt: '2026-12-15T00:00:00Z',
    ...overrides,
  }
}

/** The words-layer call seam for the host cases: `answerHandleOf` injects the host half's probe. */
function hostsIO(fakeHome) {
  return { ...answerHandleOf(fakeHome), root: fakeHome, homeDir: fakeHome }
}

test('scans the unified directory for any host, folds legacy double-writes, and reads /health only', async () => {
  const fakeHome = join(tmpdir(), `sw-hosts-test-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  const restoreEnv = pinDiscoveryEnv(fakeHome)
  const doorsDir = globalDoorsDir(fakeHome)
  const dshLegacyDir = join(fakeHome, '.dsh', 'superworker', 'doors')
  const agDir = join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker')
  mkdirSync(doorsDir, { recursive: true })
  mkdirSync(dshLegacyDir, { recursive: true })
  mkdirSync(agDir, { recursive: true })

  const zcodeToken = 'zcode-token-1234567890abcdef'
  const dshToken = 'dsh-token-1234567890abcdef'
  const agToken = 'ag-token-1234567890abcdef'
  const zcode = await startHost('zcode', {
    token: zcodeToken,
    defaultModel: 'zed',
    modelFormat: '<model id>',
    requireExplicitModel: false,
    models: { status: 404 },
  })
  const dsh = await startHost('dsh', {
    token: dshToken,
    defaultModel: 'zhipu/glm-5.3-flash',
    modelFormat: '<provider>/<model>',
    capabilities: ['models'],
    requireExplicitModel: true,
    models: {
      body: {
        ok: true,
        protocolVersion: '1',
        host: 'dsh',
        defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
        models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu' }],
        complete: true,
      },
    },
  })
  const ag = await startHost('antigravity', {
    token: agToken,
    defaultModel: null,
    modelFormat: '<model_id | flash_lite | flash | pro>',
  })

  try {
    writeDoor(join(doorsDir, `zcode-${process.pid}.json`), doorRecord('zcode', zcode.port, zcodeToken))
    writeDoor(join(doorsDir, `dsh-${process.pid}.json`), doorRecord('dsh', dsh.port, dshToken, { startedAt: '2026-12-15T00:00:01Z' }))
    /* The same DSH door written to the legacy location: one pid, one port, one token — folded once. */
    writeDoor(join(dshLegacyDir, `${process.pid}.json`), doorRecord('127.0.0.1', dsh.port, dshToken, { kind: 'superworker-dsh-door', startedAt: '2026-12-15T00:00:01Z', address: undefined }))
    writeDoor(join(agDir, 'sidecar-discovery.json'), doorRecord('127.0.0.1', ag.port, agToken, { kind: 'superworker-sidecar', startedAt: '2026-12-15T00:00:02Z', address: undefined }))
    /* A stranger's residue in the unified directory is skipped, never guessed at. */
    writeDoor(join(doorsDir, 'broken.json'), { kind: 'superworker-door', pid: process.pid })

    const jsonRes = await answer(['hosts', '--json'], hostsIO(fakeHome))
    assert.equal(jsonRes.code, 0)
    const parsed = JSON.parse(jsonRes.stdout)
    assert.equal(parsed.hosts.length, 3)
    assert.equal(parsed.hosts.filter((h) => h.host === 'dsh').length, 1)
    assert.deepEqual(
      parsed.hosts.find((h) => h.host === 'zcode'),
      {
        host: 'zcode',
        pid: process.pid,
        port: zcode.port,
        modelFormat: '<model id>',
        defaultModel: 'zed',
        capabilities: [],
        requireExplicitModel: false,
      },
    )
    assert.deepEqual(
      parsed.hosts.find((h) => h.host === 'dsh'),
      {
        host: 'dsh',
        pid: process.pid,
        port: dsh.port,
        modelFormat: '<provider>/<model>',
        defaultModel: 'zhipu/glm-5.3-flash',
        capabilities: ['models'],
        requireExplicitModel: true,
      },
    )
    assert.deepEqual(
      parsed.hosts.find((h) => h.host === 'antigravity'),
      {
        host: 'antigravity',
        pid: process.pid,
        port: ag.port,
        modelFormat: '<model_id | flash_lite | flash | pro>',
        defaultModel: null,
        capabilities: [],
        requireExplicitModel: null,
      },
    )
    assert.equal(zcode.hits.models + dsh.hits.models + ag.hits.models, 0)

    const textRes = await answer(['hosts'], hostsIO(fakeHome))
    assert.equal(textRes.code, 0)
    assert.match(textRes.stdout, /Online hosts:/u)
    assert.match(textRes.stdout, /requireExplicitModel: true/u)
    assert.equal(zcode.hits.models + dsh.hits.models + ag.hits.models, 0)
  } finally {
    zcode.server.close()
    dsh.server.close()
    ag.server.close()
    restoreEnv()
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('queries only the named host and degrades when that host lacks /models', async () => {
  const fakeHome = join(tmpdir(), `sw-hosts-models-test-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  const restoreEnv = pinDiscoveryEnv(fakeHome)
  const doorsDir = globalDoorsDir(fakeHome)
  mkdirSync(doorsDir, { recursive: true })

  const zcodeToken = 'zcode-token-1234567890abcdef'
  const dshToken = 'dsh-token-1234567890abcdef'
  const zcode = await startHost('zcode', {
    token: zcodeToken,
    defaultModel: 'zed',
    modelFormat: '<model id>',
    models: { status: 404 },
  })
  let dshComplete = true
  const dsh = await startHost('dsh', {
    token: dshToken,
    defaultModel: 'zhipu/glm-5.3-flash',
    modelFormat: '<provider>/<model>',
    capabilities: ['models'],
    requireExplicitModel: true,
    models: {
      get body() {
        return {
          ok: true,
          protocolVersion: '1',
          host: 'dsh',
          defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
          models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu' }],
          complete: dshComplete,
        }
      },
    },
  })

  try {
    writeDoor(join(doorsDir, `zcode-${process.pid}.json`), doorRecord('zcode', zcode.port, zcodeToken))
    writeDoor(join(doorsDir, `dsh-${process.pid}.json`), doorRecord('dsh', dsh.port, dshToken, { startedAt: '2026-12-15T00:00:01Z' }))

    const targeted = await answer(['hosts', '--models', 'dsh', '--json'], hostsIO(fakeHome))
    assert.equal(targeted.code, 0)
    const parsed = JSON.parse(targeted.stdout)
    assert.equal(parsed.hosts.length, 1)
    assert.equal(parsed.hosts[0].host, 'dsh')
    assert.equal(parsed.hosts[0].requireExplicitModel, true)
    assert.deepEqual(parsed.models, {
      host: 'dsh',
      supported: true,
      defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
      models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu' }],
      complete: true,
      modelFormat: '<provider>/<model>',
      requireExplicitModel: true,
    })
    assert.equal(dsh.hits.models, 1)
    assert.equal(zcode.hits.models, 0)

    dshComplete = false
    const incomplete = await answer(['hosts', '--models', 'dsh', '--json'], hostsIO(fakeHome))
    assert.equal(JSON.parse(incomplete.stdout).models.supported, true)
    assert.equal(JSON.parse(incomplete.stdout).models.complete, false)

    const degraded = await answer(['hosts', '--models', 'zcode', '--json'], hostsIO(fakeHome))
    assert.equal(degraded.code, 0)
    const degradedModels = JSON.parse(degraded.stdout).models
    assert.equal(degradedModels.host, 'zcode')
    assert.equal(degradedModels.supported, false)
    assert.equal(degradedModels.complete, false)
    assert.deepEqual(degradedModels.defaultModel, { id: 'zed', label: 'zed' })
    assert.equal(degradedModels.modelFormat, '<model id>')
    assert.deepEqual(degradedModels.models, [])
    assert.equal(zcode.hits.models, 1)

    const degradedText = await answer(['hosts', '--models', 'zcode'], hostsIO(fakeHome))
    assert.equal(degradedText.code, 0)
    assert.match(degradedText.stdout, /unavailable/u)
    assert.match(degradedText.stdout, /modelFormat: <model id>/u)
    assert.match(degradedText.stdout, /zed/u)

    const missing = await answer(['hosts', '--models', 'nope', '--json'], hostsIO(fakeHome))
    assert.equal(missing.code, 0)
    assert.deepEqual(JSON.parse(missing.stdout), { hosts: [], models: null })
  } finally {
    zcode.server.close()
    dsh.server.close()
    restoreEnv()
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('discoverOnlineHosts honors custom env SW_DOORS_DIR and SUPERWORKER_HOME_DIR', async () => {
  const fakeRoot = join(tmpdir(), `sw-custom-env-doors-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  const customDoorsDir = join(fakeRoot, 'custom-doors')
  const customHome = join(fakeRoot, 'custom-home')
  const homeDoorsDir = join(customHome, '.superworker', 'doors')
  mkdirSync(customDoorsDir, { recursive: true })
  mkdirSync(homeDoorsDir, { recursive: true })
  const token = 'custom-env-token-1234567890'
  const hostA = await startHost('host-a', { token })
  const hostB = await startHost('host-b', { token })
  try {
    writeDoor(join(customDoorsDir, 'host-a.json'), doorRecord('host-a', hostA.port, token, { startedAt: '2026-12-15T00:00:01Z' }))
    writeDoor(join(homeDoorsDir, 'host-b.json'), doorRecord('host-b', hostB.port, token, { startedAt: '2026-12-15T00:00:02Z' }))

    const fromDedicated = await discoverOnlineHosts(fakeRoot, { SW_DOORS_DIR: customDoorsDir })
    assert.deepEqual(fromDedicated.map((h) => h.host), ['host-a'])

    const fromHome = await discoverOnlineHosts(undefined, {
      HOME: fakeRoot,
      USERPROFILE: fakeRoot,
      SUPERWORKER_HOME_DIR: customHome,
    })
    assert.deepEqual(fromHome.map((h) => h.host), ['host-b'])
  } finally {
    hostA.server.close()
    hostB.server.close()
    rmSync(fakeRoot, { recursive: true, force: true })
  }
})

test('the degraded /models reading carries the label the /health default model rode in on', async () => {
  const fakeHome = join(tmpdir(), `sw-hosts-label-test-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  const restoreEnv = pinDiscoveryEnv(fakeHome)
  const doorsDir = globalDoorsDir(fakeHome)
  mkdirSync(doorsDir, { recursive: true })

  const token = 'label-token-1234567890abcdef'
  const host = await startHost('labeled', {
    token,
    /* /health answers the default model as the { id, label } pair, and this host serves no /models:
     * the degraded reading owes that label back, not the id twice. */
    defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
    modelFormat: '<provider>/<model>',
    models: { status: 404 },
  })

  try {
    writeDoor(join(doorsDir, `labeled-${process.pid}.json`), doorRecord('labeled', host.port, token))
    const degraded = await answer(['hosts', '--models', 'labeled', '--json'], hostsIO(fakeHome))
    assert.equal(degraded.code, 0)
    const models = JSON.parse(degraded.stdout).models
    assert.equal(models.supported, false)
    assert.equal(models.complete, false)
    assert.deepEqual(
      models.defaultModel,
      { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
      'the degraded answer carries the /health label, not the id twice',
    )
  } finally {
    host.server.close()
    restoreEnv()
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('the /models reasoning levels ride the targeted reading, and the degraded one keeps /health\'s default effort', async () => {
  const fakeHome = join(tmpdir(), `sw-hosts-effort-test-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  const restoreEnv = pinDiscoveryEnv(fakeHome)
  const doorsDir = globalDoorsDir(fakeHome)
  mkdirSync(doorsDir, { recursive: true })

  const servingToken = 'serving-token-1234567890abcde'
  const degradedToken = 'degraded-token-1234567890abc'
  const serving = await startHost('serving', {
    token: servingToken,
    defaultModel: 'zhipu/glm-5.3-flash',
    modelFormat: '<provider>/<model>',
    capabilities: ['models'],
    models: {
      body: {
        ok: true,
        protocolVersion: '1',
        host: 'serving',
        defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', efforts: ['minimal', 'high'], defaultEffort: 'high' },
        models: [
          { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu', efforts: ['minimal', 'high'], defaultEffort: 'high' },
          { id: 'zhipu/glm-5.3', label: 'GLM-5.3', group: 'Zhipu' },
        ],
        complete: true,
      },
    },
  })
  /* A host that serves no /models but states the default effort beside its route on /health: the
   * degraded reading owes that effort back the same way it owes the label. */
  const degraded = await startHost('degraded', {
    token: degradedToken,
    defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', defaultEffort: 'high' },
    modelFormat: '<provider>/<model>',
    models: { status: 404 },
  })

  try {
    writeDoor(join(doorsDir, `serving-${process.pid}.json`), doorRecord('serving', serving.port, servingToken))
    writeDoor(join(doorsDir, `degraded-${process.pid}.json`), doorRecord('degraded', degraded.port, degradedToken))

    const served = await answer(['hosts', '--models', 'serving', '--json'], hostsIO(fakeHome))
    assert.equal(served.code, 0)
    assert.deepEqual(JSON.parse(served.stdout).models, {
      host: 'serving',
      supported: true,
      defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', efforts: ['minimal', 'high'], defaultEffort: 'high' },
      models: [
        { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu', efforts: ['minimal', 'high'], defaultEffort: 'high' },
        { id: 'zhipu/glm-5.3', label: 'GLM-5.3', group: 'Zhipu' },
      ],
      complete: true,
      modelFormat: '<provider>/<model>',
      requireExplicitModel: null,
    }, 'the levels ride each entry exactly as the host stated them; a model without them stays without')

    const fallen = await answer(['hosts', '--models', 'degraded', '--json'], hostsIO(fakeHome))
    assert.equal(fallen.code, 0)
    const fallenModels = JSON.parse(fallen.stdout).models
    assert.equal(fallenModels.supported, false)
    assert.deepEqual(
      fallenModels.defaultModel,
      { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', defaultEffort: 'high' },
      'the degraded answer carries /health\'s default effort beside the label',
    )
  } finally {
    serving.server.close()
    degraded.server.close()
    restoreEnv()
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('GET /models distinguishes invalid JSON from a non-object JSON body', async () => {
  const fakeHome = join(tmpdir(), `sw-hosts-bad-models-${Date.now()}-${Math.random().toString(16).slice(2)}`)
  const restoreEnv = pinDiscoveryEnv(fakeHome)
  const doorsDir = globalDoorsDir(fakeHome)
  mkdirSync(doorsDir, { recursive: true })

  const badJsonToken = 'bad-json-token-1234567890abcdef'
  const arrayToken = 'array-token-1234567890abcdef'
  const stringToken = 'string-token-1234567890abcdef'
  const badJson = await startHost('bad-json', {
    token: badJsonToken,
    defaultModel: 'm',
    modelFormat: '<id>',
    models: { raw: '{not json' },
  })
  const arrayBody = await startHost('array-body', {
    token: arrayToken,
    defaultModel: 'm',
    modelFormat: '<id>',
    models: { body: [] },
  })
  const stringBody = await startHost('string-body', {
    token: stringToken,
    defaultModel: 'm',
    modelFormat: '<id>',
    models: { body: 'hi' },
  })

  try {
    writeDoor(join(doorsDir, `bad-json-${process.pid}.json`), doorRecord('bad-json', badJson.port, badJsonToken))
    writeDoor(join(doorsDir, `array-body-${process.pid}.json`), doorRecord('array-body', arrayBody.port, arrayToken))
    writeDoor(join(doorsDir, `string-body-${process.pid}.json`), doorRecord('string-body', stringBody.port, stringToken))

    const badJsonRes = await answer(['hosts', '--models', 'bad-json', '--json'], hostsIO(fakeHome))
    assert.equal(badJsonRes.code, 0)
    const badJsonModels = JSON.parse(badJsonRes.stdout).models
    assert.equal(badJsonModels.supported, false)
    assert.equal(badJsonModels.complete, false)
    assert.equal(badJsonModels.detail, 'GET /models returned invalid JSON')

    const arrayRes = await answer(['hosts', '--models', 'array-body', '--json'], hostsIO(fakeHome))
    assert.equal(arrayRes.code, 0)
    const arrayModels = JSON.parse(arrayRes.stdout).models
    assert.equal(arrayModels.supported, false)
    assert.equal(arrayModels.complete, false)
    assert.equal(arrayModels.detail, 'GET /models returned a non-object body')

    const stringRes = await answer(['hosts', '--models', 'string-body', '--json'], hostsIO(fakeHome))
    assert.equal(stringRes.code, 0)
    const stringModels = JSON.parse(stringRes.stdout).models
    assert.equal(stringModels.supported, false)
    assert.equal(stringModels.complete, false)
    assert.equal(stringModels.detail, 'GET /models returned a non-object body')
  } finally {
    badJson.server.close()
    arrayBody.server.close()
    stringBody.server.close()
    restoreEnv()
    rmSync(fakeHome, { recursive: true, force: true })
  }
})

test('answerHandleOf injects the host half\'s own probe through WordsIO.hostsProbe', async () => {
  const io = answerHandleOf(join(tmpdir(), 'sw-hosts-probe-io'))
  assert.equal(io.hostsProbe, hostsProbe, 'the host half hands its own implementation into the seam')
})
