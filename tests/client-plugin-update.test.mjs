/* DSH-only plugin update selection and lazy registry check tests. */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createDshPluginUpdate,
  formatRequirementSummary,
  selectUpdateCandidate,
} from '../src/client/plugin-update.ts'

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
    remote: {
      pluginManager: {
        listBundles: async () => ({
          ok: true,
          value: [{ name: 'dsh-superworker', version: '0.1.4-rc.1' }],
        }),
        listVersions: async () => {
          listVersionsCalls += 1
          return { ok: true, value: { status: 'listed', versions: [] } }
        },
      },
    },
  })
  source.ensureChecked()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(listVersionsCalls, 0)
  assert.deepEqual(source.getSnapshot(), { installed: null, versions: [] })
})

test('createDshPluginUpdate: registry install fetches versions and opens plugin page', async () => {
  const opened = []
  const source = createDshPluginUpdate({
    remote: {
      pluginManager: {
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
      },
    },
    pluginNavigation: {
      openBundle(name) {
        opened.push(name)
      },
    },
  })

  let notifications = 0
  const off = source.subscribe(() => { notifications += 1 })
  source.ensureChecked()
  await new Promise((resolve) => setTimeout(resolve, 20))
  off()

  assert.equal(notifications, 1)
  assert.deepEqual(source.getSnapshot(), {
    installed: '0.1.4-rc.1',
    versions: [{ version: '0.1.5-rc.1', prerelease: true, bundle: true }],
  })
  source.openPlugins()
  assert.deepEqual(opened, ['dsh-superworker'])
})
