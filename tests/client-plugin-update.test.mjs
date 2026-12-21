/* DSH-only plugin update selection and lazy registry check tests. */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createDshPluginUpdate,
  formatRequirementSummary,
  selectUpdateCandidate,
} from '../src/client/seams/plugin-update.ts'
import { drainFor, until } from './helpers/wait.mjs'

test('selectUpdateCandidate: follow channel matches installed stability tier', () => {
  const versions = [
    { version: '0.2.0-alpha.1', prerelease: true, bundle: true },
    { version: '0.1.5-rc.1', prerelease: true, bundle: true },
  ]
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc.1', versions, 'follow'), {
    kind: 'available',
    installed: '0.1.4-rc.1',
    target: '0.1.5-rc.1',
    prerelease: true,
  })
  assert.deepEqual(selectUpdateCandidate('0.1.4', versions, 'follow'), {
    kind: 'none',
  })
  assert.deepEqual(selectUpdateCandidate('0.1.9-alpha.1', versions, 'follow'), {
    kind: 'available',
    installed: '0.1.9-alpha.1',
    target: '0.2.0-alpha.1',
    prerelease: true,
  })
})

test('selectUpdateCandidate: a tier word with its build count straight on counts as its tier', () => {
  const versions = [
    { version: '0.2.0-rc1', prerelease: true, bundle: true },
    { version: '0.2.0-alpha2', prerelease: true, bundle: true },
    { version: '0.1.9', prerelease: false, bundle: true },
  ]
  /* Installed -rc1 is the rc tier: the rc-counted candidate is the follow, the alpha one is not. */
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc1', versions, 'follow'), {
    kind: 'available',
    installed: '0.1.4-rc1',
    target: '0.2.0-rc1',
    prerelease: true,
  })
  /* Installed -beta2 rides the rc tier with -rc. */
  assert.deepEqual(selectUpdateCandidate('0.1.4-beta2', versions, 'follow'), {
    kind: 'available',
    installed: '0.1.4-beta2',
    target: '0.2.0-rc1',
    prerelease: true,
  })
  /* Installed -alpha2 is the alpha tier: every prerelease qualifies, first listed wins. */
  assert.deepEqual(selectUpdateCandidate('0.1.4-alpha2', versions, 'follow'), {
    kind: 'available',
    installed: '0.1.4-alpha2',
    target: '0.2.0-rc1',
    prerelease: true,
  })
  /* A word that continues into another identifier is not the tier: installed -rcnext reads stable. */
  assert.deepEqual(selectUpdateCandidate('0.1.4-rcnext', versions, 'follow'), {
    kind: 'available',
    installed: '0.1.4-rcnext',
    target: '0.1.9',
    prerelease: false,
  })
  assert.equal(selectUpdateCandidate('0.1.4-alphatest', versions, 'follow').target, '0.1.9')
  assert.equal(selectUpdateCandidate('0.1.4-rc-hotfix', versions, 'follow').target, '0.1.9')
})

test('selectUpdateCandidate: the candidate side reads -beta into the rc tier like the installed side', () => {
  /* Only a -beta candidate is listed: a -beta install rides the rc tier and must see it. */
  const onlyBeta = [{ version: '0.2.0-beta1', prerelease: true, bundle: true }]
  assert.deepEqual(selectUpdateCandidate('0.1.4-beta2', onlyBeta, 'follow'), {
    kind: 'available',
    installed: '0.1.4-beta2',
    target: '0.2.0-beta1',
    prerelease: true,
  })
  /* A stable install stays put: the -beta candidate is not for the stable step. */
  assert.equal(selectUpdateCandidate('0.1.4', onlyBeta, 'follow').kind, 'none')
  /* The explicit rc channel shares the same word list, so the -beta candidate qualifies there too. */
  assert.deepEqual(selectUpdateCandidate('0.1.4', onlyBeta, 'rc'), {
    kind: 'available',
    installed: '0.1.4',
    target: '0.2.0-beta1',
    prerelease: true,
  })
})

test('selectUpdateCandidate: explicit channels filter prereleases, deprecated, and non-bundles', () => {
  const versions = [
    { version: '0.2.0', prerelease: false, bundle: true, deprecated: 'yanked' },
    { version: '0.1.9', prerelease: false, bundle: false },
    { version: '0.1.8-alpha.1', prerelease: true, bundle: true },
    { version: '0.1.7-rc.1', prerelease: true, bundle: true },
    { version: '0.1.6', prerelease: false, bundle: true },
  ]
  assert.equal(selectUpdateCandidate('0.1.4-rc.1', versions, 'stable').kind, 'available')
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc.1', versions, 'stable'), {
    kind: 'available',
    installed: '0.1.4-rc.1',
    target: '0.1.6',
    prerelease: false,
  })
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc.1', versions, 'rc'), {
    kind: 'available',
    installed: '0.1.4-rc.1',
    target: '0.1.7-rc.1',
    prerelease: true,
  })
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc.1', versions, 'alpha'), {
    kind: 'available',
    installed: '0.1.4-rc.1',
    target: '0.1.8-alpha.1',
    prerelease: true,
  })
})

test('selectUpdateCandidate: prefers compatible version, falls back to incompatible notice', () => {
  const mixed = [
    {
      version: '0.3.0-rc.1',
      prerelease: true,
      bundle: true,
      incompatible: { runtimeVersion: '0.3.0-rc.1', requirements: { 'engines.dsh': '>=0.4.0' } },
    },
    { version: '0.1.5-rc.1', prerelease: true, bundle: true },
  ]
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc.1', mixed, 'rc'), {
    kind: 'available',
    installed: '0.1.4-rc.1',
    target: '0.1.5-rc.1',
    prerelease: true,
  })

  const onlyIncompatible = [mixed[0]]
  assert.deepEqual(selectUpdateCandidate('0.1.4-rc.1', onlyIncompatible, 'rc'), {
    kind: 'incompatible',
    installed: '0.1.4-rc.1',
    target: '0.3.0-rc.1',
    prerelease: true,
    runtimeVersion: '0.3.0-rc.1',
    requirements: { 'engines.dsh': '>=0.4.0' },
  })
  assert.equal(formatRequirementSummary({ 'engines.dsh': '>=0.4.0' }), 'DSH >=0.4.0')
})

test('createDshPluginUpdate: local tgz/link install never calls listVersions', async () => {
  let listVersionsCalls = 0
  const source = createDshPluginUpdate({
    get(name) {
      if (name !== 'remote.pluginManager') return undefined
      return {
        listBundles: async () => ({
          ok: true,
          value: [{ name: 'dsh-superworker', version: '0.1.4-rc.1' }],
        }),
        listVersions: async () => {
          listVersionsCalls += 1
          return { ok: true, value: { status: 'listed', versions: [] } }
        },
      }
    },
  })
  source.ensureChecked()
  /* Nothing must land: the local install's road ends at listBundles. No fact announces "the chain
   * gave up", so this is the shared negative wait — a bounded drain, which can only ever disprove. */
  await drainFor(20)
  assert.equal(listVersionsCalls, 0)
  assert.deepEqual(source.getSnapshot(), { installed: null, versions: [] })
})

test('createDshPluginUpdate: registry install fetches versions and opens plugin page', async () => {
  const opened = []
  const source = createDshPluginUpdate({
    get(name) {
      if (name === 'remote.pluginManager') return {
        listBundles: async () => ({
          ok: true,
          value: [{ name: 'dsh-superworker', version: '0.1.4-rc.1', update: 'registry' }],
        }),
        listVersions: async () => ({
          ok: true,
          value: {
            status: 'listed',
            installed: '0.1.4-rc.1',
            versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
          },
        }),
      }
      if (name === 'pluginNavigation') return {
        openBundle(name) {
          opened.push(name)
        },
      }
      return undefined
    },
  })

  let notifications = 0
  const off = source.subscribe(() => { notifications += 1 })
  source.ensureChecked()
  await until(() => source.getSnapshot().installed === '0.1.4-rc.1', 'the registry reading landed in the snapshot')
  off()

  assert.equal(notifications, 1)
  assert.deepEqual(source.getSnapshot(), {
    installed: '0.1.4-rc.1',
    versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
  })
  source.openPlugins()
  assert.deepEqual(opened, ['dsh-superworker'])
})

test('createDshPluginUpdate: reads the namespace through get without touching guarded ctx.remote', async () => {
  const forbidden = new Error('cannot get property "remote.pluginManager" without inject')
  const source = createDshPluginUpdate({
    get(name) {
      if (name === 'remote') {
        return {
          get pluginManager() {
            throw forbidden
          },
        }
      }
      if (name === 'remote.pluginManager') {
        return {
          listBundles: async () => ({
            ok: true,
            value: [{ name: 'dsh-superworker', version: '0.1.4-rc.1', update: 'registry' }],
          }),
          listVersions: async () => ({
            ok: true,
            value: {
              status: 'listed',
              installed: '0.1.4-rc.1',
              versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
            },
          }),
        }
      }
      return undefined
    },
  })
  source.ensureChecked()
  await until(() => source.getSnapshot().installed === '0.1.4-rc.1', 'the namespace reading landed in the snapshot')
  assert.deepEqual(source.getSnapshot(), {
    installed: '0.1.4-rc.1',
    versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
  })
})

test('createDshPluginUpdate: waits for a late remote.pluginManager injection', async () => {
  const services = new Map()
  const injected = []
  let activate
  const ctx = {
    get(name) {
      return services.get(name)
    },
    inject(names, callback) {
      injected.push(names)
      if (names.includes('remote.pluginManager')) {
        activate = () => {
          services.set('remote.pluginManager', {
            listBundles: async () => ({
              ok: true,
              value: [{ name: 'dsh-superworker', version: '0.1.4-rc.1', update: 'registry' }],
            }),
            listVersions: async () => ({
              ok: true,
              value: {
                status: 'listed',
                installed: '0.1.4-rc.1',
                versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
              },
            }),
          })
          callback(ctx)
        }
      }
    },
  }
  const source = createDshPluginUpdate(ctx)
  assert.deepEqual(injected, [['remote.pluginManager'], ['pluginNavigation']])
  source.subscribe(() => {})
  activate()
  await until(() => source.getSnapshot().installed === '0.1.4-rc.1', 'the late injection served its reading')
  assert.deepEqual(source.getSnapshot(), {
    installed: '0.1.4-rc.1',
    versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
  })
})
