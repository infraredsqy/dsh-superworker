import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { open, readPluginEvents, recordRelayFault, readRelayFaults } from 'superworker-core'
import { classifyDispatchFailure } from '../src/host/relay.ts'
import { hostPreflightProbeOf } from '../src/host/preflight.ts'
import { SuperworkerRecordsGateway } from '../src/host/gateway.ts'
import { failureWord } from '../src/client/shared/words.ts'
import { zh } from '../src/client/locales/zh.ts'
import { en } from '../src/client/locales/en.ts'
import { pinHome } from './helpers/env.mjs'
import { fakeContext } from './helpers/host-context.mjs'
import { layRecordTree } from './helpers/record-layout.mjs'

/* The engine reads this machine's layer (`<home>/.superworker/config.json`) during the scenes the
 * offline-policy cases drive; these cases pin it to a temporary home, never the developer's own. */
const pinned = pinHome(['SUPERWORKER_HOME_DIR'], 'superworker-offline-home-')
after(pinned.restore)

const makeTranslator = (table) => (key, vars = {}) =>
  String(table[key] ?? '').replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))

test('classifyDispatchFailure maps high-frequency cross-host prefixes to structured refusal codes', () => {
  assert.equal(classifyDispatchFailure('project-not-mapped: no project').code, 'host-workspace-unregistered')
  assert.equal(classifyDispatchFailure('no-hub: hub not running').code, 'host-offline')
  assert.equal(classifyDispatchFailure('sidecar-unreachable: ECONNREFUSED').code, 'host-offline')
  assert.equal(classifyDispatchFailure('sidecar-auth: bad token').code, 'host-auth-failed')
  assert.equal(classifyDispatchFailure('sidecar-unauthorized: 401').code, 'host-auth-failed')
  assert.equal(classifyDispatchFailure('approval-required: TURBO needed').code, 'host-approval-required')
  assert.equal(classifyDispatchFailure('something else').code, 'dispatch-refused')
})

test('classifyDispatchFailure hands out the core writer\'s one shape: flattened, capped, identical to what the writer lands', async () => {
  /* The writer's ceiling, spelled here because the engine keeps the number inside its writer: the
   * cross-check below against the slot the writer really lands is what holds this number to it. */
  const RELAY_FAULT_DETAIL_LIMIT = 240
  const root = mkdtempSync(join(tmpdir(), 'superworker-fault-shape-'))
  try {
    layRecordTree(root, { layout: false })
    /* A cross-host refusal carrying a real stack: many lines, deep indents, and far more prose than
     * any slot or panel cell should hold. */
    const stack = [
      'sidecar-unreachable: ECONNREFUSED 127.0.0.1:7021',
      '    at ReaderHub.request (C:\\side\\hub.ts:41:11)',
      '    at async open (C:\\side\\adapter.ts:66:9)',
      '  cause: Error: connect ETIMEDOUT',
    ].join('\n') + `\n${'tail of a very long account '.repeat(30)}`

    const classified = classifyDispatchFailure(stack)
    assert.equal(classified.code, 'host-offline', 'the leading word still classifies — the flatten moves no prefix')
    assert.ok(!classified.detail.includes('\n'), 'the account is a single line, not a stack')
    assert.ok(
      Array.from(classified.detail).length <= RELAY_FAULT_DETAIL_LIMIT,
      'capped at the writer\'s own ceiling',
    )

    /* The same input through the engine's own writer lands exactly the shape the classifier hands
     * out: one rule, two readers. A verifier detail that came back verbatim (the old behavior)
     * fails this equal — it is longer, and it holds newlines the writer never lands. */
    await recordRelayFault(root, { node: 'n-x', cycle: 'c-x', code: 'host-offline', detail: stack, source: 'probe' })
    const landed = (await readRelayFaults(root))['n-x']?.detail
    assert.ok(landed !== undefined && landed.length > 0, 'the writer really landed the slot')
    assert.equal(classified.detail, landed, 'the panel\'s account and the slot\'s account are one')

    /* At the boundary the cap does not bite: a detail of exactly the ceiling passes whole. */
    const edge = 'a'.repeat(RELAY_FAULT_DETAIL_LIMIT)
    assert.equal(classifyDispatchFailure(edge).detail, edge, 'a detail at the ceiling is not cut')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('failureWord renders localized sentences for all new host refusal codes in zh and en', () => {
  const tZh = makeTranslator(zh)
  const tEn = makeTranslator(en)
  for (const code of [
    'host-workspace-unregistered',
    'host-offline',
    'host-auth-failed',
    'host-approval-required',
  ]) {
    const zhText = failureWord(tZh, { code, detail: 'raw-detail' })
    const enText = failureWord(tEn, { code, detail: 'raw-detail' })
    assert.ok(zhText.includes('raw-detail'), `zh ${code} should include detail`)
    assert.ok(enText.includes('raw-detail'), `en ${code} should include detail`)
  }
})

test('hostPreflightProbeOf checks dsh, antigravity offline/unregistered/approval-warn/sidecar, and unknown hosts', async () => {
  const ctx = {}
  const fakeAgDeps = {}

  const dshBlocked = hostPreflightProbeOf(ctx, undefined, {
    sessionSide: () => ({ ok: false, code: 'no-session-service', detail: 'sessions' }),
  })
  const dshBlockedChecks = await dshBlocked({ host: 'dsh', workspaceRoot: '/repo', models: [], nodeIds: ['n1'] })
  assert.equal(dshBlockedChecks[0].severity, 'block')
  assert.equal(dshBlockedChecks[0].check, 'dsh-session-service')

  const agOffline = hostPreflightProbeOf(ctx, undefined, {
    antigravityDeps: () => fakeAgDeps,
    discoverSidecar: async () => ({ ok: false, code: 'no-sidecar', detail: 'no file' }),
    discoverHub: async () => ({ ok: false, code: 'no-alive-hub', detail: 'app closed' }),
  })
  const offlineChecks = await agOffline({ host: 'antigravity', workspaceRoot: '/repo', models: [], nodeIds: ['n1'] })
  assert.equal(offlineChecks[0].severity, 'block')
  assert.equal(offlineChecks[0].check, 'host-offline')

  const agHubUnmappedWarn = hostPreflightProbeOf(ctx, undefined, {
    antigravityDeps: () => fakeAgDeps,
    discoverSidecar: async () => ({ ok: false, code: 'no-sidecar', detail: 'no file' }),
    discoverHub: async () => ({
      ok: true,
      hub: { path: '/hub.json', pid: 1, httpPort: 1000, csrfToken: 'tok' },
      conversationIds: ['conv-1'],
    }),
    projectIdForRoot: async () => ({ ok: false, code: 'project-not-mapped', detail: 'never opened' }),
    conversationCommandPolicy: async () => ({ ok: true, policy: 'ASK_ALWAYS', unattended: false }),
  })
  const unmappedChecks = await agHubUnmappedWarn({ host: 'antigravity', workspaceRoot: '/repo', models: [], nodeIds: ['n1'] })
  assert.ok(unmappedChecks.some((c) => c.check === 'host-workspace-unregistered' && c.severity === 'block'))
  assert.ok(unmappedChecks.some((c) => c.check === 'host-approval-required' && c.severity === 'warn'))

  const agSidecarOk = hostPreflightProbeOf(ctx, undefined, {
    antigravityDeps: () => fakeAgDeps,
    discoverSidecar: async () => ({
      ok: true,
      sidecar: { path: '/sidecar.json', protocolVersion: '1', pid: 2, port: 2000, token: 'tok', startedAt: '2026-01-01T00:00:00Z' },
    }),
    discoverHub: async () => ({ ok: false, code: 'no-alive-hub', detail: 'no hub' }),
  })
  const sidecarChecks = await agSidecarOk({ host: 'antigravity', workspaceRoot: '/repo', models: [], nodeIds: ['n1'] })
  assert.equal(sidecarChecks[0].severity, 'ok')
  assert.equal(sidecarChecks[0].check, 'antigravity-reachable')

  const unknownChecks = await agSidecarOk({ host: 'unavailable', workspaceRoot: '/repo', models: [], nodeIds: ['n1'] })
  assert.equal(unknownChecks[0].severity, 'block')
  assert.equal(unknownChecks[0].check, 'unknown-host')
})

/* ── the offline policies, end to end over the host's own probe ────────────────────────────────
 *
 * The policy question ("is the target host up?") is answered by this half's probe
 * (`hostPreflightProbeOf`, the same seam `cycle preflight` walks), and the verdict is consumed by
 * the engine's routing. The scene: a workspace with one close-time insert plugin carrying the full
 * `*_host` / `*_model` / `*_on_offline` trio, a foreign target no adapter of this machine serves —
 * so the host's own probe answers the one block check that means offline — and each policy word in
 * turn. What the cases judge is the composition, off the disk: whether the insert landed, which
 * route the landed node carries, and which degradation slot the round left readable. */

/** A declaration with the full routing trio, as the fixture plugin ships it. */
const TRIO_DECL = {
  summary: 'a test plugin that routes the node it inserts',
  enable_knob: 'plugin_on',
  timing: 'close',
  action: 'insert',
  knobs: {
    plugin_on: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' },
    plugin_host: { kind: 'word', default: null, layers: ['cycle', 'project', 'global'], summary: 'where the inserted node opens' },
    plugin_model: { kind: 'routes', default: null, layers: ['cycle', 'project', 'global'], summary: 'the route map of the inserted node' },
    plugin_on_offline: { kind: 'word', values: ['skip', 'fallback', 'wait'], default: 'skip', layers: ['cycle', 'project', 'global'], summary: 'what an offline target costs this insert' },
  },
}

/** The one close-time offer the fixture plugin makes. */
const OFFER_IMPL = [
  'export function offer() {',
  "  return { title: 'routed insert', identity: 'probe:route', spec_of: () => '# routed insert\\n', why: 'test', note: 'test' };",
  '}',
].join('\n')

/** One ready-to-settle scene: the fixture plugin installed, the foreign target named on the project layer, the line ticketed. */
async function routedScene(policy) {
  const root = mkdtempSync(join(tmpdir(), 'superworker-offline-policy-'))
  const folder = join(root, 'plugins', 'router')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify(TRIO_DECL, null, 2), 'utf8')
  writeFileSync(join(folder, 'impl.mjs'), OFFER_IMPL, 'utf8')
  const engine = open(root, { drivingHost: 'dsh', preflightHost: hostPreflightProbeOf({}, undefined) })
  await engine.ledger.init()
  const closed = (await engine.ledger.dag.add({ title: 'the closed node' })).id
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({
    cycles: [{
      id: 'c1', title: 'cycle c1', status: 'active',
      holding: [{ id: closed, since: '2020-01-01T00:00:02Z' }],
      nodes: [closed], path: [],
      created_at: '2020-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z',
    }],
  }, null, 2), 'utf8')
  await engine.conductor.handoff({ cycle: 'c1', node: closed, status: 'completed', summary: 'done', outputs: {} })
  /* The plugin's own cells on the project layer: a foreign target with its own route, and the
   * policy word this scene is about. The host's own probe answers `unknown-host` for it — the
   * block check that means offline, without a second adapter stub anywhere. */
  const configPath = join(root, '.superworker', 'config.json')
  const held = JSON.parse(readFileSync(configPath, 'utf8'))
  writeFileSync(configPath, JSON.stringify({
    ...held,
    plugin_host: 'remote-a',
    plugin_model: { 'remote-a': 'p/remote-a' },
    plugin_on_offline: policy,
  }, null, 2), 'utf8')
  return { root, engine, closed }
}

/** The inserted node's own record and its own config.json, as the disk holds them after a close. */
function insertedOf(root) {
  const ideas = JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8'))
  const row = Object.entries(ideas.nodes ?? {}).find(([, node]) => node?.title === 'routed insert')
  if (row === undefined) return null
  const path = join(root, '.superworker', 'nodes', row[0], 'config.json')
  return { id: row[0], config: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null }
}

test('offline policy skip: the insert is dropped, the line closes on, and the slot names the skipped round', async () => {
  const scene = await routedScene('skip')
  try {
    await scene.engine.conductor.close({ cycle: 'c1', node: scene.closed })
    assert.equal(insertedOf(scene.root), null, 'skip: nothing landed')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: scene.root }).ctx)
    const events = await gateway.readPluginEvents('s1', '')
    assert.equal(events.length, 1, 'one degradation slot')
    assert.equal(events[0].kind, 'skipped')
    assert.equal(events[0].targetHost, 'remote-a', 'the slot names the host that was down')
    assert.equal(events[0].actualHost, undefined, 'a skip names no landing host')
    assert.equal(events[0].cycle, 'c1')
    assert.equal(events[0].node, scene.closed, 'the slot names the node whose close asked the offer')
    assert.equal(events[0].reason, 'host_offline')
  } finally {
    rmSync(scene.root, { recursive: true, force: true })
  }
})

test('offline policy fallback: the node lands on the driving host, and the slot names both hosts', async () => {
  const scene = await routedScene('fallback')
  try {
    await scene.engine.conductor.close({ cycle: 'c1', node: scene.closed })
    const inserted = insertedOf(scene.root)
    assert.ok(inserted !== null, 'fallback: the node still lands')
    assert.deepEqual(inserted.config, { host: 'dsh' }, 'the route was rewritten for the driving host, and the offline host\'s model never crossed')
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: scene.root }).ctx)
    const events = await gateway.readPluginEvents('s1', '')
    assert.equal(events.length, 1)
    assert.equal(events[0].kind, 'fallback')
    assert.equal(events[0].targetHost, 'remote-a')
    assert.equal(events[0].actualHost, 'dsh', 'the slot names where the node really opens')
  } finally {
    rmSync(scene.root, { recursive: true, force: true })
  }
})

test('offline policy wait: the node lands on the original route and no degradation slot exists', async () => {
  const scene = await routedScene('wait')
  try {
    await scene.engine.conductor.close({ cycle: 'c1', node: scene.closed })
    const inserted = insertedOf(scene.root)
    assert.ok(inserted !== null, 'wait: the node lands anyway')
    assert.deepEqual(
      inserted.config,
      { host: 'remote-a', model: { 'remote-a': 'p/remote-a' } },
      'the original route is kept whole: the node waits for its host',
    )
    const gateway = new SuperworkerRecordsGateway(fakeContext({ root: scene.root }).ctx)
    assert.deepEqual(await gateway.readPluginEvents('s1', ''), [], 'a wait is not a degradation — nothing to read, nothing to dismiss')
  } finally {
    rmSync(scene.root, { recursive: true, force: true })
  }
})
