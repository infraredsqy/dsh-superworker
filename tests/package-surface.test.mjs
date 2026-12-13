/* The package surface: the places the shipped artifact must hold up — the prerequisites for
 * "installs, and installs with a panel".
 *
 * These are all invariants: the package must be publishable, `version` must be a real version
 * number, the artifacts both entries point at must fall within `files` coverage, the skills the
 * shipped plugins carry must be in the artifact too, and the profile's mount points and the browser
 * side's declared injection dependencies must still be there.
 *
 * Only `package.json`, the patch file's on-disk presence and the plugin folders under
 * `packages/superworker-core/plugins` (which are checked in, not built) are read here — not `lib/` (not built
 * in a fresh clone), and `npm pack` is not run.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { covered, filesUnder } from './helpers/npm-files.mjs'

const manifestPath = fileURLToPath(new URL('../package.json', import.meta.url))
const manifest = JSON.parse(await (await import('node:fs/promises')).readFile(manifestPath, 'utf8'))

test('package face: this is a publishable package, and the version is a real number', () => {
  assert.notEqual(manifest.private, true, 'private blocks publish')
  assert.match(manifest.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)/u, `version=${manifest.version}`)
  assert.notEqual(manifest.version, '0.0.0', 'a placeholder version cannot be published')
})

test('package face: the host entry and the browser half both point under lib/, and files covers both', () => {
  assert.equal(manifest.exports['.'].default, './lib/host/index.js')
  assert.equal(manifest.exports['./client'].default, './lib/client.js')
  const files = manifest.files ?? []
  for (const entry of ['./lib/host/index.js', './lib/client.js', './cordis.patch.yml']) {
    const rel = entry.replace(/^\.\//u, '')
    assert.ok(
      files.some((pattern) => covered(pattern, rel)),
      `${rel} is not covered by any files pattern: files=${JSON.stringify(files)}`,
    )
  }
})

test('package face: the profile\'s mount point and the browser side\'s platform are still there, and the patch file is on disk', () => {
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(existsSync(fileURLToPath(new URL('../cordis.patch.yml', import.meta.url))))
})

test('package face: the browser side declares the load dependency it waits on, with `connection` first', () => {
  const inject = manifest.dsh?.client?.inject
  assert.ok(Array.isArray(inject) && inject.length > 0, `dsh.client.inject=${JSON.stringify(inject)}`)
  assert.ok(
    inject.includes('@deepseek-ai/dsh-client-connection'),
    'without this dependency declared, the shell does not know to deliver connection first: the panel applies too early and the data seam never connects',
  )
})

test('package face: engines.dsh states a non-empty range', () => {
  assert.equal(typeof manifest.engines?.dsh, 'string')
  assert.ok(manifest.engines.dsh.trim().length > 0)
})

test('package face: the engine build ships with the package, and the build chain builds it first', () => {
  const files = manifest.files ?? []
  for (const rel of ['packages/superworker-core/dist/index.mjs', 'packages/superworker-core/dist/merge-ledger.mjs']) {
    assert.ok(
      files.some((pattern) => covered(pattern, rel)),
      `${rel} is not in the package: the shipped runtime carries no engine: files=${JSON.stringify(files)}`,
    )
  }
  assert.match(
    manifest.scripts?.['build:products'] ?? '',
    /pnpm --filter superworker-core build/u,
    `the build chain does not build the engine, so the dist in the package is stale or missing outright: build:products=${JSON.stringify(manifest.scripts?.['build:products'])}`,
  )
})

/*
 * The build chain has one home: `package.json`'s `build:products` — the publishing face. `prepack`
 * calls it whole, and the four steps are written only there — a step dropped from the chain, or a
 * caller drifting off it, ships an artifact nobody can load while every other case stays green.
 * The test side walks the same four steps through `tools/test-all.mjs`, split so each suite starts
 * as soon as the build it stands on has settled; these manifest pins hold both spellings in place,
 * since prose cannot be asserted.
 */
test('package face: the build chain has one home, prepack calls it whole, test hands the same steps to its orchestrator', () => {
  const scripts = manifest.scripts ?? {}
  assert.match(
    scripts.prepack ?? '',
    /npm run build:products/u,
    `prepack does not walk the same build chain: prepack=${JSON.stringify(scripts.prepack)}`,
  )
  assert.match(
    scripts.test ?? '',
    /node tools\/test-all\.mjs/u,
    `test does not hand the pipeline to tools/test-all.mjs: test=${JSON.stringify(scripts.test)}`,
  )
  const chain = scripts['build:products'] ?? ''
  const steps = [
    ['engine build', /pnpm --filter superworker-core build/u],
    ['types', /npm run types(?![\w:])/u],
    ['host half', /npm run bundle(?![\w:])/u],
    ['browser half', /npm run bundle:client/u],
  ]
  for (const [label, pattern] of steps) {
    assert.match(chain, pattern, `build:products is missing the ${label} step: build:products=${JSON.stringify(chain)}`)
  }
})

/*
 * Both spellings of the types entry — the manifest's `types` and `exports['.'].types` — must land
 * inside `files`. They are read by different tooling (a path reader and an exports resolver), so one
 * of them dropping out of the package loses types for half the callers with nothing failing.
 */
test('package face: both spellings of the types entry land in files', () => {
  const files = manifest.files ?? []
  for (const target of [manifest.types, manifest.exports?.['.']?.types]) {
    assert.equal(typeof target, 'string', `the manifest does not write a types entry: ${JSON.stringify(target)}`)
    const rel = target.replace(/^\.\//u, '')
    assert.ok(
      files.some((pattern) => covered(pattern, rel)),
      `${rel} is not covered by any files pattern: files=${JSON.stringify(files)}`,
    )
  }
})

/*
 * The plugins this package ships, folder and all: `packages/superworker-core/plugins/<plugin>/` carries the
 * declaration, the implementation and the skills, and the host half reads a plugin's skills straight
 * out of it at load. A folder that ships only in the checkout is a panel whose skills appear for the
 * author and for nobody who installed the package — and the failure is silent, because a plugin
 * directory that holds nothing is a normal state to the engine.
 *
 * Every file of every plugin folder is required to be covered: a skill points at its siblings
 * (`anti-patterns.md`, `pool.md`), so a half-shipped folder installs a body that references files that
 * are not there.
 */
test('package face: the shipped plugin directories go in whole, and no plugin skill file is missing', () => {
  const pluginsDir = fileURLToPath(new URL('../packages/superworker-core/plugins', import.meta.url))
  assert.ok(existsSync(pluginsDir), 'packages/superworker-core/plugins is not on disk: the skills have no source')
  const files = manifest.files ?? []
  const shipped = filesUnder(pluginsDir).map((relative) => `packages/superworker-core/plugins/${relative}`)
  assert.ok(shipped.length > 0, 'packages/superworker-core/plugins is empty')
  const uncovered = shipped.filter((relative) => !files.some((pattern) => covered(pattern, relative)))
  assert.deepEqual(uncovered, [], 'these plugin files are not covered by any files pattern, so the installed product lacks them')
})

test('package face: every SKILL.md a plugin hands out is on disk and has a place in the package', () => {
  const pluginsDir = fileURLToPath(new URL('../packages/superworker-core/plugins', import.meta.url))
  const files = manifest.files ?? []
  const skills = filesUnder(pluginsDir).filter((relative) => relative.endsWith('/SKILL.md'))
  assert.ok(skills.length > 0, 'no plugin in the package carries a skill')
  for (const relative of skills) {
    const full = `packages/superworker-core/plugins/${relative}`
    assert.ok(files.some((pattern) => covered(pattern, full)), `${full} is not in the package`)
  }
})

/*
 * The types directory is a type face, not a runtime one: `tsc` has no per-file emit switch, so a module
 * that exports only types (`src/host/instruction-scopes.generated.ts`) lands there as an empty `export
 * {};` shell beside its `.d.ts`. `files` ships only the `.d.ts` files under `lib/types`, so the shell
 * never reaches a reader — but it is re-emitted on every build, and a types directory holding modules
 * with no code in them says something the package does not mean. The types step therefore ends with the
 * prune, and the prune reads a shell the way `tsc` writes one.
 */
test('package face: the types step takes the empty type-only emits out, and the prune reads a shell as tsc writes it', async () => {
  assert.match(
    manifest.scripts?.types ?? '',
    /node tools\/prune-type-only-emits\.mjs/u,
    `the types step leaves the empty emits behind: types=${JSON.stringify(manifest.scripts?.types)}`,
  )
  const { isEmptyEmit, pruneTypeOnlyEmits } = await import('../tools/prune-type-only-emits.mjs')
  assert.equal(isEmptyEmit('export {};\n//# sourceMappingURL=x.js.map\n'), true)
  assert.equal(isEmptyEmit('export {};\n'), true)
  assert.equal(isEmptyEmit(''), true)
  assert.equal(isEmptyEmit('export const VALID_SCOPES = [];\n'), false)
  assert.equal(isEmptyEmit('export {};\nconsole.log(1)\n'), false)

  const root = mkdtempSync(join(tmpdir(), 'sw-type-face-'))
  const typesDir = join(root, 'lib', 'types')
  const put = (rel, text) => {
    const path = join(typesDir, rel)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text, 'utf8')
    writeFileSync(`${path}.map`, '{}', 'utf8')
  }
  try {
    put(join('host', 'instruction-scopes.generated.js'), 'export {};\n//# sourceMappingURL=instruction-scopes.generated.js.map\n')
    put(join('host', 'index.js'), 'export const x = 1;\n')
    put(join('host', 'skills', 'view.js'), 'export {};\n')
    const removed = pruneTypeOnlyEmits(typesDir)
    assert.deepEqual(removed, ['host/instruction-scopes.generated.js', 'host/skills/view.js'])
    assert.equal(existsSync(join(typesDir, 'host', 'instruction-scopes.generated.js')), false)
    assert.equal(existsSync(join(typesDir, 'host', 'instruction-scopes.generated.js.map')), false)
    // The face itself stays: the `.d.ts` is the product, and a module with code keeps its emit.
    put(join('host', 'instruction-scopes.generated.d.ts'), 'export type InstructionScope = string;\n')
    assert.equal(existsSync(join(typesDir, 'host', 'instruction-scopes.generated.d.ts')), true)
    assert.equal(existsSync(join(typesDir, 'host', 'index.js')), true)
    assert.equal(existsSync(join(typesDir, 'host', 'index.js.map')), true)
    // Running it again is a no-op: the cleanup is safe on every build.
    assert.deepEqual(pruneTypeOnlyEmits(typesDir), [])
    assert.deepEqual(pruneTypeOnlyEmits(join(root, 'not-built')), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/*
 * The package's own locale metadata: DSH's plugin inventory reads `locale/<id>.json` to say what this
 * line is called, in the reader's language. It is a separate surface from the panel's word table —
 * that one lives in the browser bundle and words the panel — so it gets its own guard: a metadata
 * file that exists on disk but is not exported, or not covered by `files`, is simply absent from the
 * published package, and the inventory line falls back to the raw package name with nothing failing.
 */
test('package face: both locale metadata files are on disk, each with a non-empty title', async () => {
  for (const locale of ['zh', 'en']) {
    const path = fileURLToPath(new URL(`../locale/${locale}.json`, import.meta.url))
    assert.ok(existsSync(path), `locale/${locale}.json is not on disk`)
    const held = JSON.parse(await (await import('node:fs/promises')).readFile(path, 'utf8'))
    assert.equal(typeof held.meta?.title, 'string')
    assert.ok(held.meta.title.trim().length > 0, `locale/${locale}.json has an empty meta.title`)
    assert.ok(held.meta.title !== locale, `locale/${locale}.json meta.title is still the language name itself`)
  }
})

test('package face: locale metadata is both exported and packed by files', () => {
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json', 'without this exports entry the shell cannot reach the metadata')
  const files = manifest.files ?? []
  for (const locale of ['zh', 'en']) {
    assert.ok(
      files.some((pattern) => covered(pattern, `locale/${locale}.json`)),
      `locale/${locale}.json is not covered by any files pattern: files=${JSON.stringify(files)}`,
    )
  }
})
