import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyDispatchFailure } from '../src/host/relay.ts'
import { hostPreflightProbeOf } from '../src/host/preflight.ts'
import { failureWord } from '../src/client/shared/words.ts'
import { zh } from '../src/client/locales/zh.ts'
import { en } from '../src/client/locales/en.ts'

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

  const unknownChecks = await agSidecarOk({ host: 'codex', workspaceRoot: '/repo', models: [], nodeIds: ['n1'] })
  assert.equal(unknownChecks[0].severity, 'block')
  assert.equal(unknownChecks[0].check, 'unknown-host')
})
