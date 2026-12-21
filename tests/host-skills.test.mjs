/* The skills the shipped superworker plugins serve, through DSH's native provider registry.
 *
 * What is locked here is what the provider answers for, read from the place it happens:
 *
 * - the provider registers when the host exposes `registerProvider`, and serves one language per
 *   method with the invocation policy its own frontmatter states, each entry pointing at the
 *   shipped folder its relative references resolve against — derived from the plugin folders
 *   themselves, not from a list written down here;
 * - the **workspace decides**: the same provider, asked with two different `cwd`s, follows each
 *   workspace's own `code` standing — a `code = off` workspace hides the kit's own sheet and every
 *   `requires: ["code"]` child's sheets, a `code = on` workspace shows them, and the pipeline
 *   sheets (no `requires`) show in both;
 * - a **disabledPlugins change** hides its plugin's sheets and fires the registry's invalidation
   * the moment the setting moves — no re-read has to happen first;
 * - a **config write that changes `code`** — the words the panel's gateway and the agent-facing
 *   tool land — fires the invalidation too, and the next catalog read follows the flip; a settings
 *   write that does not name `code` does not churn the catalog;
 * - the **provider install takes the legacy placement back**, exactly as the manifest records
 *   it: a third-party skill in the same root, a flat file nobody recorded, an unrecorded file
 *   inside a recorded skill's directory — all stay; an unreadable manifest takes nothing back; an
 *   interrupted write's backup restores the record and the take-back follows it, while an
 *   untrustable backup refuses with nothing on disk moving;
 * - the **served rank sits below both user roots** (`<dshHome>/skills` 400, `<agentsHome>/skills`
 *   500): in a same-layer registry, a same-name copy at the user roots' ranks loses to the served
 *   entries, so a leftover hand-copy can never shadow the served sheets;
 * - a **read failure a later read could clear** answers an incomplete discovery
 *   (`complete: false`) that the registry must not cache; not-there refusals cache fine;
 * - a **host with no provider registration** still loads the line, serves the record panel, and
 *   unloads cleanly.
 *
 * The registry stand-in captures the provider and its control the way `ctx.skills.registerProvider`
 * hands them over; the machine layer (`SUPERWORKER_HOME_DIR`) and the DSH home (`DSH_HOME`) are
 * pinned to temp directories for the whole file, so no case reads or writes the machine's own
 * homes — the legacy layouts are built inside them by hand.
 *
 *   node --test tests/     (npm test builds packages/superworker-core first; this file imports the engine by
 *                           name, so without that build it cannot load)
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { loadPlugins, skillFolders } from 'superworker-core'
import { apply } from '../src/host/index.ts'
import { manifestPathOf, shippedPluginsDir, skillRootOf } from '../src/host/skill-paths.ts'
import { PANEL_PREF_DEFAULTS } from '../src/host/settings-fields.ts'
import { readSkillFile } from '../src/host/skills/frontmatter.ts'
import { manifestBackupPathOf } from '../src/host/skills/manifest.ts'
import { installSkillsProvider, persistentReadFailure, PROVIDER_NAME as providerName } from '../src/host/skills/provider.ts'
import { confirmSkillsInView } from '../src/host/skills/view.ts'
import { runWords } from '../src/host/write.ts'
import { pinHome, pinTo } from './helpers/env.mjs'

/* The engine's machine layer and the legacy skill root both live under a home: pin both switches
 * for the whole file, so no case reads (or is steered by) the machine's own. */
const pinned = pinHome(undefined, 'superworker-skills-home-')
test.after(pinned.restore)

/** Every plugin folder's skills, as the engine reads them off this checkout. */
async function shippedPlugins() {
  const scan = await loadPlugins(shippedPluginsDir())
  return scan.folders
}

/**
 * The methods a fresh machine serves: the three inspections that start uninstalled contribute no
 * skill, so the served set is the declared set minus theirs. Read off the same factory list the
 * panel states, so the provider and the settings page cannot disagree about what a new machine holds.
 */
async function factoryMethods() {
  const scan = await loadPlugins(shippedPluginsDir(), [...PANEL_PREF_DEFAULTS.disabledPlugins])
  const methods = new Set()
  for (const folder of scan.folders) {
    if (Array.isArray(folder.decl?.requires) && folder.decl.requires.includes('code')) continue
    for (const skill of skillFolders(folder)) methods.add(skill.method)
  }
  return [...methods].sort()
}

/* The scan and the factory method list are one static answer for the whole file: each is read once
 * here, and every case below reads that same result. */
const pluginsShipped = shippedPlugins()
const methodsFactory = factoryMethods()

/** The shipped `SKILL.md` file of one method, in the default language. */
async function shippedSkillFile(method) {
  for (const folder of await pluginsShipped) {
    for (const skill of skillFolders(folder)) {
      if (skill.method === method && skill.lang === 'zh') return join(skill.folder, 'SKILL.md')
    }
  }
  throw new Error(`no shipped zh skill folder for ${method}`)
}

/** A home pair per case: the DSH home the legacy layout is built in, and a scratch agents dir. */
function homes() {
  const base = mkdtempSync(join(tmpdir(), 'superworker-skills-'))
  const dsh = join(base, 'home')
  const agents = join(base, 'agents')
  mkdirSync(dsh, { recursive: true })
  mkdirSync(agents, { recursive: true })
  return { base, dsh, agents, clean: () => rmSync(base, { recursive: true, force: true }) }
}

/** The logger the install reports through, with every line kept for the assertion. */
function recordingLogger() {
  const lines = []
  return {
    lines,
    logger: {
      info: (line) => lines.push(`info: ${line}`),
      warn: (line) => lines.push(`warn: ${line}`),
      error: (line) => lines.push(`error: ${line}`),
    },
  }
}

/** The line's settings surface with one volatile field, and the switch a case flips it with (the subscriber fires, as the host's own volatile does). */
function lineConfig(disabled = []) {
  const subs = new Set()
  let current = [...disabled]
  return {
    config: {
      disabledPlugins: {
        get: () => [...current],
        subscribe(fn) {
          subs.add(fn)
          return () => subs.delete(fn)
        },
      },
    },
    setDisabled(next) {
      current = [...next]
      for (const fn of subs) fn()
    },
  }
}

/** The skills-service stand-in: captures the provider and its control exactly as `registerProvider` hands them over. */
function capturingRegistry() {
  const state = { provider: undefined, control: undefined, invalidations: 0, disposed: false }
  const skills = {
    registerProvider(create) {
      state.control = {
        signal: new AbortController().signal,
        invalidate: () => {
          state.invalidations += 1
        },
      }
      state.provider = create(state.control)
      return () => {
        state.disposed = true
      }
    },
  }
  return { skills, state }
}

/** The host face the install reads: the skills service by name, and a logger. */
function hostWith(skills, logger) {
  return { get: (name) => (name === 'skills' ? skills : undefined), logger }
}

/**
 * One installed provider for the cases that only read its catalog: captured by the same stand-in,
 * installed once over the factory line (nothing disabled) and the recording logger. `list` at no
 * cwd reads the shipped sheets, so the catalog is the same answer for every reader. The cases that
 * judge the disposal itself, flip a config mid-case, write the skill roots on disk, or need the
 * factory-disabled serving keep an install of their own.
 */
let readOnlyCatalog = null
async function installedReadOnly() {
  if (readOnlyCatalog === null) {
    const { skills, state } = capturingRegistry()
    const install = installSkillsProvider(hostWith(skills, recordingLogger().logger), lineConfig([]).config)
    await install.settled
    readOnlyCatalog = { state, install }
  }
  return readOnlyCatalog
}

test.after(() => {
  if (readOnlyCatalog !== null) readOnlyCatalog.install.dispose()
})

/**
 * DSH's within-layer duplicate rule (`skill/src/index.ts` `collectLayer`/`compareIndexedCandidates`):
 * rank ascending wins a duplicate name, a tie falls to registration order, then to the provider's
 * own listing order.
 */
async function sameLayerWinners(registrations, options = {}) {
  const entries = []
  for (const { provider, order } of registrations) {
    /* The registry's own normalization: a bare array or a `{ candidates, complete }` observation. */
    const output = await provider.list(options)
    for (const candidate of Array.isArray(output) ? output : output.candidates) entries.push({ candidate, order })
  }
  entries.sort((a, b) => a.candidate.rank - b.candidate.rank || a.order - b.order)
  const winners = new Map()
  for (const { candidate } of entries) if (!winners.has(candidate.name)) winners.set(candidate.name, candidate)
  return winners
}

/** One workspace directory, optionally stating its own project layer. */
function workspaceAt(base, name, config) {
  const root = join(base, name)
  mkdirSync(root, { recursive: true })
  if (config !== undefined) {
    mkdirSync(join(root, '.superworker'), { recursive: true })
    writeFileSync(join(root, '.superworker', 'config.json'), JSON.stringify(config), 'utf8')
  }
  return root
}

test('Installing once: the provider registers, serves one language per method, and every entry answers for its own frontmatter and folder', async () => {
  const { skills, state } = capturingRegistry()
  const { logger } = recordingLogger()
  const install = installSkillsProvider(hostWith(skills, logger))
  await install.settled

  assert.equal(state.provider.name, providerName)
  const observation = await state.provider.list({})
  assert.equal(observation.complete, true, 'a clean read of the shipped folders did not answer a complete discovery')
  const candidates = observation.candidates
  const declared = await methodsFactory
  assert.ok(declared.length > 0, 'the shipped plugin folders declare no skill at all')
  assert.deepEqual(candidates.map((one) => one.name).sort(), declared, 'the served names do not match what the plugin folders declare for a fresh machine')

  for (const one of candidates) {
    assert.equal(one.provider, providerName, `${one.name}: the entry does not name this provider`)
    assert.equal(one.source, 'bundled', `${one.name}: the entry does not read as bundled`)
    assert.equal(typeof one.rank, 'number', `${one.name}: the entry carries no rank`)
    assert.ok(existsSync(one.path), `${one.name}: the entry's instruction file is not on disk`)
    assert.equal(one.path, one.locator, `${one.name}: the locator and the instruction path disagree`)
    assert.equal(one.resourceBase.kind, 'directory', `${one.name}: the resource base is not a directory`)
    assert.deepEqual(
      one.resourceBase.path.split('/'),
      dirname(one.path).split(/[\\/]/u),
      `${one.name}: the resource base does not name the shipped folder`,
    )
    /* The invocation policy is the file's own frontmatter, not a table written here. */
    const shipped = readSkillFile(readFileSync(await shippedSkillFile(one.name), 'utf8'))
    assert.ok(shipped.ok)
    assert.deepEqual(one.invocation, shipped.value.invocation, `${one.name}: the invocation policy is not the frontmatter's`)
    /* The body served is the body after the frontmatter, byte for byte. */
    const loaded = await state.provider.get(one, {})
    assert.ok(loaded !== undefined, `${one.name}: the body did not load`)
    assert.equal(loaded.content, shipped.value.content, `${one.name}: the served body is not the shipped body`)
    assert.equal(loaded.description, one.description)
  }
  /* One language per method: the served set holds each name once, and the served file is the shipped zh one. */
  const names = candidates.map((one) => one.name)
  assert.equal(new Set(names).size, names.length, 'the same skill name was served twice')
  install.dispose()
  assert.equal(state.disposed, true, 'disposing did not unregister the provider')
})

test('The served rank sits below both user roots: a same-layer same-name copy at the user roots\' ranks loses to the served entries', async () => {
  const { state } = await installedReadOnly()
  const ours = state.provider
  const served = (await ours.list({})).candidates
  assert.ok(served.length > 0, 'the premise is wrong: nothing is served to race')

  /* The standing itself, pinned against drift: both user roots must lose to the served rank. */
  for (const one of served) {
    assert.ok(one.rank < 400, `${one.name}: rank ${one.rank} does not sit below the user roots' 400/500`)
  }

  /* The shadowing scenario, as a same-layer registry holds it: a filesystem stand-in carrying
   * every served name at each user root's rank. The rival registers first, so a win by the served
   * entries is rank's work, not registration order's. */
  for (const [rank, source] of [[400, 'user-dsh'], [500, 'user-agents']]) {
    const rival = {
      name: 'filesystem',
      list: async () => served.map((one) => ({ ...one, provider: 'filesystem', source, rank, path: `${one.path}-hand-copy`, locator: `${one.path}-hand-copy` })),
    }
    const winners = await sameLayerWinners([{ provider: rival, order: 0 }, { provider: ours, order: 1 }])
    for (const one of served) {
      const winner = winners.get(one.name)
      assert.ok(winner !== undefined, `${one.name}: no entry won the name at all`)
      assert.equal(winner.provider, providerName, `${one.name}: the ${source} hand-copy at rank ${rank} won the name`)
    }
  }
})

test('The persistence reading: not-there refusals persist and cache fine; anything a later read could clear does not', () => {
  for (const code of ['ENOENT', 'ENOTDIR']) {
    assert.equal(persistentReadFailure(Object.assign(new Error('not there'), { code })), true, `${code} did not read as persistent`)
  }
  for (const code of ['EBUSY', 'EACCES', 'EISDIR']) {
    assert.equal(persistentReadFailure(Object.assign(new Error('held'), { code })), false, `${code} read as persistent`)
  }
  assert.equal(persistentReadFailure(new Error('no code at all')), false, 'a codeless error read as persistent')
})

test('A disabledPlugins change fires the invalidation at once, and the next read hides that plugin\'s skill', async () => {
  const line = lineConfig([])
  const { skills, state } = capturingRegistry()
  const install = installSkillsProvider(hostWith(skills, recordingLogger().logger), line.config)
  await install.settled

  const names = async () => (await state.provider.list({})).candidates.map((one) => one.name)
  assert.ok((await names()).includes('sw-review'), 'the premise is wrong: sw-review was already hidden')

  line.setDisabled(['review'])
  assert.equal(state.invalidations, 1, 'the settings change did not fire the invalidation')
  assert.equal((await names()).includes('sw-review'), false, 'the disabled plugin\'s skill is still served')

  line.setDisabled([])
  assert.equal(state.invalidations, 2, 'the second change did not fire the invalidation')
  assert.ok((await names()).includes('sw-review'), 're-enabling did not bring the skill back')
  install.dispose()
})

test('The same provider, two workspaces: code = off hides the kit\'s sheet and every requires: ["code"] child\'s, code = on shows them, the pipeline sheets show in both', async () => {
  const base = mkdtempSync(join(tmpdir(), 'superworker-cwd-'))
  try {
    const off = workspaceAt(base, 'general', { code: 'off' })
    const on = workspaceAt(base, 'engineering', { code: 'on' })
    /* Nothing disabled: the two workspaces differ by their `code` standing alone. */
    const { state } = await installedReadOnly()

    const namesAt = async (cwd) => (await state.provider.list({ cwd })).candidates.map((one) => one.name)
    const offNames = await namesAt(off)
    const onNames = await namesAt(on)

    /* Every child hanging under the kit, hidden on the non-code workspace. The kit itself ships
     * no sheet of its own — its pages live in sw-conduct's folder — so there is no kit sheet for
     * a workspace to hide. */
    for (const hidden of ['sw-split', 'sw-test-audit', 'sw-issue-scan', 'sw-issue-discuss', 'sw-issue-repair']) {
      assert.equal(offNames.includes(hidden), false, `${hidden}: served on a code = off workspace`)
      assert.ok(onNames.includes(hidden), `${hidden}: not served on a code = on workspace`)
    }
    /* The pipeline's sheets declare no requires: in force on both. */
    for (const core of ['sw-conduct', 'sw-route', 'sw-instruct']) {
      assert.ok(offNames.includes(core), `${core}: missing on the code = off workspace`)
      assert.ok(onNames.includes(core), `${core}: missing on the code = on workspace`)
    }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('A config write that flips code (the words the doors land) fires the invalidation, the catalog follows, and a workspace that states its own code keeps it', async () => {
  const base = mkdtempSync(join(tmpdir(), 'superworker-flip-'))
  try {
    const open = workspaceAt(base, 'states-nothing')
    const keeps = workspaceAt(base, 'states-code-on', { code: 'on' })
    const { skills, state } = capturingRegistry()
    const install = installSkillsProvider(hostWith(skills, recordingLogger().logger))
    await install.settled

    const namesAt = async (cwd) => (await state.provider.list({ cwd })).candidates.map((one) => one.name)
    assert.equal((await namesAt(open)).includes('sw-issue-scan'), false, 'factory default is code = off')
    assert.ok((await namesAt(keeps)).includes('sw-issue-scan'))

    const offWs = workspaceAt(base, 'states-code-off', { code: 'off' })
    const landed = await runWords(open, ['config', 'set', 'code', 'on', '--global'])
    assert.equal(landed.ok, true, `the words layer refused the flip: ${landed.detail ?? ''}`)

    const before = state.invalidations
    install.afterConfigWrite(['config', 'set', 'code', 'on', '--global'])
    assert.equal(state.invalidations, before + 1, 'the code write did not fire the invalidation')

    assert.ok((await namesAt(open)).includes('sw-issue-scan'), 'the catalog did not follow the flip')
    assert.equal((await namesAt(offWs)).includes('sw-issue-scan'), false, 'a workspace stating code = off lost its own standing')
    assert.ok((await namesAt(keeps)).includes('sw-issue-scan'))

    /* A settings write that does not name code does not churn the catalog. */
    const held = state.invalidations
    install.afterConfigWrite(['config', 'set', 'test_tier', 'full'])
    assert.equal(state.invalidations, held, 'an unrelated settings write fired the invalidation')
    install.dispose()
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('The switch takes the legacy placement back, bounded by the manifest: recorded files go, everything else stays', async () => {
  const h = homes()
  const unpin = pinTo(h.dsh, ['DSH_HOME'])
  try {
    const root = skillRootOf(h.dsh)
    /* A legacy layout by hand: one recorded skill with its sibling sheet, an unrecorded file inside
     * the same directory, a third-party skill and a flat file nobody recorded, and the record. */
    const skillDir = join(root, 'sw-conduct')
    mkdirSync(join(skillDir, 'shared', 'superworker'), { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: sw-conduct\ndescription: the old copy\n---\n\n# sw-conduct\n', 'utf8')
    writeFileSync(join(skillDir, 'shared', 'superworker', 'philosophy.md'), 'philosophy\n', 'utf8')
    writeFileSync(join(skillDir, 'extra-unknown.md'), 'nobody recorded me\n', 'utf8')
    const thirdParty = join(root, 'someone-elses-skill')
    mkdirSync(thirdParty, { recursive: true })
    writeFileSync(join(thirdParty, 'SKILL.md'), '---\nname: someone-elses-skill\ndescription: not ours\n---\n', 'utf8')
    const loose = join(root, 'loose-notes.md')
    writeFileSync(loose, 'somebody\'s flat skill\n', 'utf8')
    mkdirSync(join(h.dsh, 'superworker'), { recursive: true })
    writeFileSync(
      manifestPathOf(h.dsh),
      JSON.stringify({
        version: 1,
        root,
        skills: [{ name: 'sw-conduct', dir: 'sw-conduct', files: ['sw-conduct/SKILL.md', 'sw-conduct/shared/superworker/philosophy.md'] }],
      }),
      'utf8',
    )

    const { skills, state } = capturingRegistry()
    const { logger, lines } = recordingLogger()
    const install = installSkillsProvider(hostWith(skills, logger))
    await install.settled

    assert.equal(existsSync(join(skillDir, 'SKILL.md')), false, 'the recorded skill file is still there')
    assert.equal(existsSync(join(skillDir, 'shared', 'superworker', 'philosophy.md')), false, 'the recorded sibling sheet is still there')
    assert.equal(existsSync(join(skillDir, 'shared')), false, 'the emptied sheet directory is still there')
    assert.ok(existsSync(join(skillDir, 'extra-unknown.md')), 'an unrecorded file inside a recorded directory was taken back too')
    assert.ok(existsSync(join(thirdParty, 'SKILL.md')), 'a third-party skill was taken back')
    assert.ok(existsSync(loose), 'an unrecorded flat file was taken back')
    assert.equal(existsSync(manifestPathOf(h.dsh)), false, 'the record stayed behind after the take-back')
    assert.ok(lines.some((line) => line.includes('legacy placement taken back')), `the take-back said nothing: ${lines.join(' / ')}`)

    /* The second load reads an absent manifest and takes nothing further back. */
    const again = installSkillsProvider(hostWith(skills, logger))
    await again.settled
    assert.ok(existsSync(join(thirdParty, 'SKILL.md')))
    again.dispose()
    install.dispose()
  } finally {
    unpin()
    h.clean()
  }
})

test('An unreadable manifest refuses the take-back: nothing on disk moves, and the refusal gets its line', async () => {
  const h = homes()
  const unpin = pinTo(h.dsh, ['DSH_HOME'])
  try {
    const root = skillRootOf(h.dsh)
    mkdirSync(join(root, 'someone-elses-skill'), { recursive: true })
    const foreign = join(root, 'someone-elses-skill', 'SKILL.md')
    writeFileSync(foreign, '---\nname: someone-elses-skill\ndescription: not ours\n---\n', 'utf8')
    mkdirSync(join(h.dsh, 'superworker'), { recursive: true })
    writeFileSync(manifestPathOf(h.dsh), '{ not json', 'utf8')

    const { skills } = capturingRegistry()
    const { logger, lines } = recordingLogger()
    const install = installSkillsProvider(hostWith(skills, logger))
    await install.settled

    assert.ok(existsSync(foreign), 'an unreadable record did not stop the take-back')
    assert.ok(existsSync(manifestPathOf(h.dsh)), 'the unreadable record was deleted')
    assert.ok(lines.some((line) => line.includes('manifest-unreadable')), `the refusal said nothing: ${lines.join(' / ')}`)
    install.dispose()
  } finally {
    unpin()
    h.clean()
  }
})

test('An interrupted write\'s backup is the record: the take-back follows it, and only its own entries', async () => {
  const h = homes()
  const unpin = pinTo(h.dsh, ['DSH_HOME'])
  try {
    const root = skillRootOf(h.dsh)
    /* The files the last completed placement wrote, with the main record lost to an interrupted
     * write: only the backup knows whose they are. A third-party skill shares the root. */
    const skillDir = join(root, 'sw-route')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: sw-route\ndescription: the old copy\n---\n', 'utf8')
    const thirdParty = join(root, 'someone-elses-skill')
    mkdirSync(thirdParty, { recursive: true })
    writeFileSync(join(thirdParty, 'SKILL.md'), '---\nname: someone-elses-skill\ndescription: not ours\n---\n', 'utf8')
    mkdirSync(join(h.dsh, 'superworker'), { recursive: true })
    writeFileSync(
      manifestBackupPathOf(h.dsh),
      JSON.stringify({
        version: 1,
        root,
        skills: [{ name: 'sw-route', dir: 'sw-route', files: ['sw-route/SKILL.md'] }],
      }),
      'utf8',
    )

    const { skills } = capturingRegistry()
    const { logger, lines } = recordingLogger()
    const install = installSkillsProvider(hostWith(skills, logger))
    await install.settled

    assert.equal(existsSync(join(skillDir, 'SKILL.md')), false, 'the backup-recorded file is still there')
    assert.ok(existsSync(join(thirdParty, 'SKILL.md')), 'a skill outside the backup record was taken back')
    assert.equal(existsSync(manifestPathOf(h.dsh)), false, 'the restored record stayed behind after the take-back')
    assert.equal(existsSync(manifestBackupPathOf(h.dsh)), false, 'the backup stayed behind after restoring')
    assert.ok(lines.some((line) => line.includes('legacy placement taken back')), `the take-back said nothing: ${lines.join(' / ')}`)
    install.dispose()
  } finally {
    unpin()
    h.clean()
  }
})

test('A backup that cannot be trusted refuses the take-back too: nothing on disk moves', async () => {
  const h = homes()
  const unpin = pinTo(h.dsh, ['DSH_HOME'])
  try {
    const root = skillRootOf(h.dsh)
    const skillDir = join(root, 'sw-conduct')
    mkdirSync(skillDir, { recursive: true })
    const recorded = join(skillDir, 'SKILL.md')
    writeFileSync(recorded, '---\nname: sw-conduct\ndescription: the old copy\n---\n', 'utf8')
    const thirdParty = join(root, 'someone-elses-skill')
    mkdirSync(thirdParty, { recursive: true })
    writeFileSync(join(thirdParty, 'SKILL.md'), '---\nname: someone-elses-skill\ndescription: not ours\n---\n', 'utf8')
    mkdirSync(join(h.dsh, 'superworker'), { recursive: true })
    writeFileSync(manifestBackupPathOf(h.dsh), '{ not json', 'utf8')

    const { skills } = capturingRegistry()
    const { logger, lines } = recordingLogger()
    const install = installSkillsProvider(hostWith(skills, logger))
    await install.settled

    assert.ok(existsSync(recorded), 'an untrustable backup did not stop the take-back')
    assert.ok(existsSync(join(thirdParty, 'SKILL.md')), 'a third-party skill was taken back')
    assert.ok(existsSync(manifestBackupPathOf(h.dsh)), 'the untrustable backup was deleted')
    assert.equal(existsSync(manifestPathOf(h.dsh)), false, 'the refusal created a record')
    assert.ok(lines.some((line) => line.includes('manifest-unreadable')), `the refusal said nothing: ${lines.join(' / ')}`)
    install.dispose()
  } finally {
    unpin()
    h.clean()
  }
})

test('A host with no provider registration still loads the line: the service installs, nothing is served, unloading is clean', async () => {
  const h = homes()
  const unpin = pinTo(h.dsh, ['DSH_HOME'])
  try {
    const reported = []
    let provided
    const effects = []
    const pending = apply({
      workspaceFiles: {},
      sessions: { get: () => undefined },
      sandboxPolicy: { workspaceRoot: '' },
      get: () => undefined,
      provide(name, value) {
        provided = { name, value }
      },
      logger: { info: (line) => reported.push(`info: ${line}`), warn: (line) => reported.push(`warn: ${line}`), error: (line) => reported.push(`error: ${line}`) },
      effect(execute) {
        const off = execute()
        effects.push(off)
        return off
      },
    })
    await pending
    assert.equal(provided.name, 'superworker', 'the record service did not install')
    assert.ok(reported.some((line) => line.startsWith('info:')), 'the absent registration said nothing: ' + reported.join(' / '))
    for (const off of effects) off()
    assert.equal(existsSync(manifestPathOf(h.dsh)), false, 'a host without registration wrote anything to disk')
  } finally {
    unpin()
    h.clean()
  }
})

test('A skills service without registerProvider (an older host) reads as absent too, and the line still loads', async () => {
  const h = homes()
  const unpin = pinTo(h.dsh, ['DSH_HOME'])
  try {
    const { logger, lines } = recordingLogger()
    const install = installSkillsProvider({ get: (name) => (name === 'skills' ? { list: async () => [] } : undefined), logger })
    await install.settled
    assert.ok(lines.some((line) => line.includes('no skill provider registration')), `the older host said nothing: ${lines.join(' / ')}`)
    install.dispose()
    assert.equal(existsSync(manifestPathOf(h.dsh)), false)
  } finally {
    unpin()
    h.clean()
  }
})

test('The session-view diagnostic: served names winning from this provider answer ok, a winner from anywhere else is shadowed and names both places', async () => {
  /* Nothing disabled, so the served set the diagnostic recomputes is exactly this one. */
  const { state } = await installedReadOnly()
  const served = (await state.provider.list({})).candidates
  const target = served[0]
  assert.ok(target !== undefined)

  /* Every served name winning from this provider: the readback is ours. */
  const ours = {
    list: async () => served.map((one) => ({ name: one.name, provider: providerName, source: 'bundled', path: one.path })),
  }
  const checked = await confirmSkillsInView({ skills: ours }, {}, { disabledPlugins: [] })
  assert.equal(checked.ok, true, `the served catalog did not read back as ours: ${JSON.stringify(checked)}`)
  assert.deepEqual([...checked.names].sort(), served.map((one) => one.name).sort())

  /* A winner from anywhere else — an old hand-copied copy, another provider — is shadowed, naming both places. */
  const elsewhere = `${target.path}-old-copy`
  const stolen = {
    list: async () => [...served.filter((one) => one.name !== target.name).map((one) => ({ name: one.name, provider: providerName, source: 'bundled', path: one.path })), { name: target.name, provider: 'filesystem', source: 'user-agents', path: elsewhere }],
  }
  const shadowed = await confirmSkillsInView({ skills: stolen }, {}, { disabledPlugins: [] })
  assert.equal(shadowed.ok, false, 'a stolen name read back as ours')
  assert.equal(shadowed.code, 'skill-shadowed')
  assert.match(shadowed.detail, new RegExp(target.name, 'u'), 'the reading does not name that skill')
  assert.ok(shadowed.detail.includes(target.path), 'the reading does not name where this line serves it from')
  assert.ok(shadowed.detail.includes(elsewhere), 'the reading does not name the copy that won')

  /* A name the catalog does not list at all is shadowing's other face. */
  const missing = {
    list: async () => served.filter((one) => one.name !== target.name).map((one) => ({ name: one.name, provider: providerName, source: 'bundled', path: one.path })),
  }
  const gone = await confirmSkillsInView({ skills: missing }, {}, { disabledPlugins: [] })
  assert.equal(gone.ok, false)
  assert.equal(gone.code, 'skill-shadowed')
  assert.match(gone.detail, /lists no such skill/u)
})

test('The session-view diagnostic with no skills service: no-skill-registry, naming what could not be read back', async () => {
  const { skills, state } = capturingRegistry()
  const install = installSkillsProvider(hostWith(skills, recordingLogger().logger))
  await install.settled
  const served = (await state.provider.list({})).candidates
  assert.ok(served.length > 0)
  const reading = await confirmSkillsInView({}, {}, { disabledPlugins: [] })
  assert.equal(reading.ok, false)
  assert.equal(reading.code, 'no-skill-registry')
  install.dispose()
})

test('Shared sheets live once per language under a plugin\'s own shared home, and every skill doc\'s shared link resolves to the canonical bytes', () => {
  /* Both the canonical home and the consumers are disk facts, not a list written here: whatever
   * sheets live under a plugin's `shared/<lang>/` are the canonical ones, and the link scan below
   * is what finds the consumers — a doc this file never named is guarded the same way. */
  const plugins = shippedPluginsDir()
  const pluginNames = readdirSync(plugins, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  const markdownUnder = (dir) => {
    const found = []
    const walk = (at) => {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        const path = join(at, entry.name)
        if (entry.isDirectory()) walk(path)
        else if (entry.name.endsWith('.md')) found.push(path)
      }
    }
    walk(dir)
    return found
  }

  /* One walk apiece: the sheets under the plugins' shared homes, and the docs under their skills. */
  const sharedSheets = []
  const skillDocs = []
  for (const plugin of pluginNames) {
    const sharedDir = join(plugins, plugin, 'shared')
    if (existsSync(sharedDir)) for (const at of markdownUnder(sharedDir)) sharedSheets.push(at)
    const skillsDir = join(plugins, plugin, 'skills')
    if (existsSync(skillsDir)) for (const at of markdownUnder(skillsDir)) skillDocs.push(at)
  }

  for (const lang of ['zh', 'en']) {
    /* Live once per language: a sheet name is one file across every plugin's shared home. */
    const canonical = new Map()
    for (const at of sharedSheets) {
      const parts = at.split(sep)
      if (parts.at(-2) !== lang) continue
      const name = parts.at(-1)
      assert.equal(canonical.has(name), false, `${lang}: ${name} lives twice — the second copy sits at ${relative(plugins, at)}`)
      canonical.set(name, at)
    }
    assert.ok(canonical.size > 0, `${lang}: no shared sheets at all`)

    /* And no copy inside a skill folder at any depth — the sheet's place is the shared home. */
    for (const at of skillDocs) {
      const name = at.split(sep).at(-1)
      assert.ok(!canonical.has(name), `${lang}: a skill folder carries a copy of the shared sheet ${name} at ${relative(plugins, at)}`)
    }

    /* Every shared link in every skill doc resolves, and to the canonical bytes — judged doc by
     * doc, whatever the disk holds, with the count kept so a silent scanner cannot read as a pass. */
    let judged = 0
    for (const doc of skillDocs) {
      for (const [, link] of readFileSync(doc, 'utf8').matchAll(/\]\(([^()\s]+\.md)\)/gu)) {
        const target = join(doc, '..', link)
        const parts = relative(plugins, target).split(sep)
        if (parts[1] !== 'shared' || parts[2] !== lang) continue
        judged += 1
        const name = parts.at(-1)
        const at = `${relative(plugins, doc)} -> ${link}`
        assert.ok(existsSync(target), `${at}: does not resolve on disk`)
        assert.ok(canonical.has(name), `${at}: no canonical ${name} for ${lang} anywhere`)
        assert.deepEqual(readFileSync(target), readFileSync(canonical.get(name)), `${at}: not the canonical ${name} bytes`)
      }
    }
    assert.ok(judged > 0, `${lang}: the scan found no shared links at all — the scanner, not the disk, would be lying`)
  }
})

test('A frontmatter that is not shaped right: it is not a skill, and the file says why', () => {
  const reading = readSkillFile('---\nname: superworker-no-description\n---\n\nbody\n')
  assert.equal(reading.ok, false, 'a frontmatter with no description was read as a skill')
  assert.match(reading.detail, /description/u)
})
