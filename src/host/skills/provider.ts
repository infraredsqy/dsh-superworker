/**
 * The native skill provider: the shipped plugins' skills, served to DSH's skill registry per
 * workspace — the composition that replaces the global file copy (`place.ts`, removed by the same
 * change that added this file).
 *
 * The registry this registers with is DSH's own (`ctx.skills.registerProvider`, the seam
 * {@link skillProviderRegistryOf} reads structurally — never an `inject` requirement, so a host
 * without the registration ability holds nothing up). The provider answers `list({ cwd })` by
 * deciding, for the workspace the lookup names, which plugin folders' skills are in force:
 *
 * - **disabledPlugins** remove their plugin from the scan itself, the way the words layer reads the
 *   same setting (`disabledPluginsOf`, at the call — the settings are volatile);
 * - **the `requires` chain** is the engine's own dependency question, asked again here per
 *   workspace: every ancestor a declaration names must be present (a disabled or missing parent
 *   reads as absent), declared, and on with its own switch at this workspace's config chain. That
 *   is the whole of the `code = off` rule: `code` is the kit's own switch, the three child plugins
 *   hang under it, and with the switch off the kit's sheet hides with its children's. A plugin
 *   nobody depends on keeps its sheet whatever its own switch says — its switch gates its round
 *   behavior (the engine's own gate), not the teaching text, which is the standing the file
 *   placement this replaces kept;
 * - **one language per method**, the same rule the placement spelled: the catalog keys a skill by
 *   the name in its frontmatter, so two languages would collide;
 * - the workspace's `code` state is read off the engine's own settings chain (`config.list()` on a
 *   handle over the record-bearing tree — a worktree checkout leads back to its main tree, the same
 *   resolution every door here uses). A workspace that states nothing of its own, or whose config
 *   cannot be read, falls back to the machine layer's reading — and a lookup that names no `cwd` at
 *   all reads the machine layer alone. A knob the chain cannot answer reads as on: visibility
 *   degrades open, and the round's own gate stays the engine's.
 *
 * Failures degrade, never refuse: a plugin folder that cannot be scanned, a `SKILL.md` that cannot
 * be read or names itself against its folder, is skipped with one logger line per distinct failure
 * — a broken sheet must not take the whole catalog down. And a skip a later read could clear (a
 * lock, a busy volume — anything but the file simply not being there) rides out in the discovery
 * observation ({@link SkillProviderObservation.complete}): the registry does not cache an
 * incomplete discovery, so the next catalog read retries it instead of holding the gap. The
 * provider never writes to disk; the one cleanup it runs is the legacy placement's own take-back
 * (`legacy.ts`), once, at the switch.
 *
 * The invalidation triggers live with the install, not the provider object: a `disabledPlugins`
 * change on the volatile settings field's own subscription, and a landed `config` write that names
 * `code` — the two doors that land such writes are the panel's gateway and the agent-facing tool,
 * both handed {@link SkillsProviderInstall.afterConfigWrite} — call `control.invalidate()`, and the
 * registry's next catalog read for any workspace sees the new standing without a restart. A host
 * that swaps its whole settings document re-runs `apply`, which re-installs the provider with the
 * fresh settings; there is no separate document-write listener.
 */
import { readFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { PLUGIN_SKILL_FILE, loadPlugins, open, skillFolders } from 'superworker-core'
import type { PluginFolder } from 'superworker-core'
import {
  disabledPluginsOf,
  loggerOf,
  logLineOf,
  messageOf as messageText,
  recordRootOf,
  skillProviderRegistryOf,
  subscribeVolatile,
  type LogFace,
} from '../seams.ts'
import { PANEL_PREF_FIELDS } from '../settings-fields.ts'
import { DEFAULT_LANGUAGE, shippedPluginsDir } from '../skill-paths.ts'
import { absent as persistentReadFailure } from './manifest.ts'
import { SKILL_NAME, readSkillFile } from './frontmatter.ts'
import { cleanLegacyPlacement } from './legacy.ts'

/** The absent-path judgment, under this file's name for it: the one spelling lives in `manifest.ts`. */
export { persistentReadFailure }

/** The name this provider registers under in DSH's registry; a session's catalog read names it as the entries' provider. */
export const PROVIDER_NAME = 'superworker'
/** The discovery source the served entries carry: these skills ship inside this package, as DSH's own bundled providers' do. */
export const SKILL_SOURCE = 'bundled'
/**
 * The rank the served entries carry, set **below both user roots** — `<dshHome>/skills` at 400 and
 * `<agentsHome>/skills` at 500, the two user roots' ranks — so an
 * unrecorded same-name copy in either user root loses to the served entry wherever both stand in
 * one registry layer. That restores the standing the replaced placement engineered on purpose: it
 * wrote its files into the 400 root precisely to beat the 500 hand-copies, and the served entries
 * hold the same beat by rank alone (DSH's own precedent: packaged content ranked to win over user
 * roots). Everything that outranked the old placement's 400 files still outranks this: the project
 * roots (100/200), the custom root (300) and runtime contributions (250) — a project-root copy is
 * DSH's own per-workspace override and keeps its win. Rank decides duplicate names only inside one
 * layer; this registers into the global layer (repository plugin), so a preset-layer filesystem
 * provider is nearer and wins outright regardless of rank — that residual is what the session-view
 * diagnostic (`view.ts`) names, not something a rank can reach.
 */
export const SKILL_PROVIDER_RANK = 350

/** The invocation controls a served entry carries, read off its frontmatter. */
export interface ServedInvocation {
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}

/** One entry as the registry's catalog holds it — the subset of DSH's `SkillCandidate` this provider fills. */
export interface SkillCandidate {
  readonly name: string
  readonly description: string
  readonly invocation: ServedInvocation
  readonly source: string
  readonly provider: string
  readonly rank: number
  /** The provider-owned handle handed back to `get()`: the shipped `SKILL.md`'s absolute path. */
  readonly locator: string
  /** The absolute instruction file path, as DSH's summaries carry it. */
  readonly path: string
  /** Where the entry's relative references resolve: the shipped skill folder. */
  readonly resourceBase: { readonly kind: 'directory'; readonly path: string }
}

/** One loaded skill body, as DSH's `get()` answers it — the summary plus the instruction body, the rank and the locator being the registry's own bookkeeping. */
export type SkillDefinition = Omit<SkillCandidate, 'rank' | 'locator'> & {
  readonly content: string
}

/** The lookup options DSH hands a provider; this half reads `cwd` and `signal` only. */
export interface SkillLookupOptions {
  readonly cwd?: string | undefined
  readonly signal?: AbortSignal | undefined
}

/**
 * One discovery observation, the shape DSH's registry reads from `list()` (`SkillProviderObservation`
 * there): the candidates of this read, and whether the read completed cleanly enough to cache. A
 * transient failure — anything a later read could clear — answers `complete: false`, and the
 * registry leaves the discovery uncached so the next catalog read retries it; a persistent one (the
 * file is simply not there, or stopped being a skill) keeps `complete: true`.
 */
export interface SkillProviderObservation {
  readonly candidates: readonly SkillCandidate[]
  readonly complete: boolean
}

/** The provider object the registration hands DSH's registry. */
export interface SkillProvider {
  readonly name: string
  list(options: SkillLookupOptions): Promise<SkillProviderObservation>
  get(candidate: SkillCandidate, options: SkillLookupOptions): Promise<SkillDefinition | undefined>
}

/** The lifecycle control DSH hands the factory: the registration's abort signal, and the one invalidation call. */
export interface SkillProviderControl {
  readonly signal: AbortSignal
  invalidate(): void
}

/** The part of DSH's skill registry this install registers through, fetched structurally like every optional service here. */
export interface SkillProviderRegistryPort {
  registerProvider(create: (control: SkillProviderControl) => SkillProvider): unknown
}

/** What installing the provider hands back: the undo, and the two config doors' one invalidation entry. */
export interface SkillsProviderInstall {
  /** Unregister the provider and take the invalidation triggers back; a no-op more than once. */
  dispose(): void
  /**
   * The one entry the config doors (the panel's gateway and the agent-facing tool) hand a landed
   * word line to: a line that wrote `code` refreshes the catalog, everything else is ignored.
   */
  afterConfigWrite(argv: readonly string[]): void
  /** Settles once registration and the one-time legacy cleanup are done — what `apply` hands its caller. */
  readonly settled: Promise<void>
}

/** The line's resolved settings, kept per host context: the one fact the provider and the session-view diagnostic both read, and the one `apply` holds. */
const lineConfigs = new WeakMap<object, unknown>()

/** The disabled set in force for one host context, as the line's settings state it (the factory list when nothing was kept for it). */
export function disabledOfContext(ctx: Context): readonly string[] {
  return disabledPluginsOf(lineConfigs.get(ctx))
}

/** Whether one landed word line is a settings write that names `code` — the only write that changes what the provider serves. */
export function configWriteTouchesCode(argv: readonly string[]): boolean {
  const [word, verb, key] = argv
  return word === 'config' && (verb === 'set' || verb === 'unset') && key === 'code'
}

/** The parent plugin names one declaration's `requires` cell states, read structurally the way the reading side reads the same cell. */
function requiresOf(decl: Record<string, unknown>): readonly string[] {
  const requires = decl['requires']
  return Array.isArray(requires)
    ? requires.filter((word): word is string => typeof word === 'string' && word !== '')
    : []
}

/** The switch a declaration names as its own, when it names one (`enable_knob`). */
function enableKnobOf(decl: Record<string, unknown>): string | undefined {
  const key = decl['enable_knob']
  return typeof key === 'string' && key !== '' ? key : undefined
}

/**
 * The folders whose skills are in force at one workspace: declared folders, filtered by the
 * `requires` chain and — for a plugin another present plugin depends on — by its own switch. See
 * the module comment for the two rules and why they are not one rule.
 */
function foldersInForce(folders: readonly PluginFolder[], knobs: ReadonlyMap<string, unknown>): readonly PluginFolder[] {
  const declared = folders.filter((folder) => folder.decl !== null)
  const byName = new Map(declared.map((folder) => [folder.name, folder] as const))
  const required = new Set(declared.flatMap((folder) => requiresOf(folder.decl as Record<string, unknown>)))
  const switchOn = (folder: PluginFolder): boolean => {
    const key = enableKnobOf(folder.decl as Record<string, unknown>)
    return key === undefined || knobs.get(key) !== 'off'
  }
  /* One walk per folder, every name marked on the way in: a `requires` cycle hand-written into two
   * declarations ends after one pass, exactly as the engine's own gate walks it. */
  const holds = (folder: PluginFolder, seen: Set<string>): boolean => {
    for (const parent of requiresOf(folder.decl as Record<string, unknown>)) {
      if (seen.has(parent)) continue
      seen.add(parent)
      const held = byName.get(parent)
      if (held === undefined) return false
      if (!switchOn(held) || !holds(held, seen)) return false
    }
    return true
  }
  return declared.filter((folder) => holds(folder, new Set([folder.name])) && (!required.has(folder.name) || switchOn(folder)))
}

/**
 * The values one workspace's settings chain states for the named knobs, read off the engine's own
 * resolution — one chain reading per lookup, never a second spelling of the chain here. A workspace
 * that states no record of its own (or states one that cannot be read) answers from the machine
 * layer alone; knobs the chain does not carry come back absent, which the gate reads as on.
 */
async function knobValuesAt(
  cwd: string | undefined,
  keys: readonly string[],
  disabledPlugins: readonly string[],
): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>()
  if (keys.length === 0) return out
  let root: string | undefined
  if (cwd !== undefined) {
    try {
      root = recordRootOf(cwd)
    } catch {
      root = cwd
    }
  }
  const settings = open(root ?? '.', { pluginsDir: shippedPluginsDir(), disabledPlugins }).config
  let readings: Record<string, { readonly value: unknown }>
  try {
    readings = (await settings.list(root === undefined ? { global: true } : undefined)) as typeof readings
  } catch {
    /* The workspace states nothing usable of its own: the machine layer's reading answers alone. */
    try {
      readings = (await settings.list({ global: true })) as typeof readings
    } catch {
      return out
    }
  }
  for (const key of keys) {
    const held = readings[key]
    if (held !== undefined) out.set(key, held.value)
  }
  return out
}

/**
 * The language one method is served in: the default language first, then English, then whatever
 * this method does ship. The fallback is written flat on purpose — this road carries no
 * reader-language input (the served set is machine-wide, decided when the line loads), so there is
 * no "wanted" to honor; the placement's own rule stands: a skill in the wrong language is a
 * reader's inconvenience, a missing one is a broken plugin.
 */
function languageOf(available: readonly string[]): string | undefined {
  for (const lang of [DEFAULT_LANGUAGE, 'en']) {
    if (available.includes(lang)) return lang
  }
  return available[0]
}

/** One skill folder chosen for service, with the file the catalog entry is read from. */
interface ChosenSkill {
  readonly lang: string
  readonly name: string
  readonly folder: string
  readonly file: string
}

/** Group every folder's skill folders by method, and pick one language per method — the catalog keys by the name, so two languages would collide. */
function chooseSkills(folders: readonly PluginFolder[]): ChosenSkill[] {
  const byMethod = new Map<string, ChosenSkill[]>()
  for (const folder of folders) {
    for (const skill of skillFolders(folder)) {
      const chosen: ChosenSkill = {
        lang: skill.lang,
        name: skill.method,
        folder: skill.folder,
        file: join(skill.folder, PLUGIN_SKILL_FILE),
      }
      const held = byMethod.get(skill.method)
      if (held === undefined) byMethod.set(skill.method, [chosen])
      else held.push(chosen)
    }
  }
  const out: ChosenSkill[] = []
  for (const method of [...byMethod.keys()].sort()) {
    const candidates = byMethod.get(method) ?? []
    const picked = candidates.find((candidate) => candidate.lang === languageOf(candidates.map((one) => one.lang)))
    if (picked !== undefined) out.push(picked)
  }
  return out
}

/** The one-line-per-distinct-failure rule: a subject's same line is written once, never once per read. */
function reportOnce(log: LogFace | undefined): (subject: string, line: string) => void {
  const warned = new Map<string, string>()
  return (subject, line) => {
    if (warned.get(subject) === line) return
    warned.set(subject, line)
    log?.write('warn', line)
  }
}

/**
 * Register the native provider on a host that offers the registration, wire the invalidation
 * triggers, and take the legacy placement back once.
 *
 * A host without the registration ability (no skills service, or one without `registerProvider`)
 * gets one line saying the catalog stays empty and a no-op install — nothing here may hold the
 * plugin's own load up, and nothing here writes to disk on such a host.
 */
export function installSkillsProvider(ctx: Context, config?: unknown): SkillsProviderInstall {
  let closed = false
  const noOp: SkillsProviderInstall = {
    dispose: () => undefined,
    afterConfigWrite: () => undefined,
    settled: Promise.resolve(),
  }
  /* The line's settings are kept before the registration is asked for: the session-view diagnostic
   * reads its disabled set off this keep even when the host answers no registry, so the served list
   * it judges runs on the line's own settings, not on the factory defaults. */
  lineConfigs.set(ctx, config ?? null)
  const registry = skillProviderRegistryOf(ctx)
  if (registry === undefined) {
    logLineOf(ctx, 'info', 'plugin skills not served — the host exposes no skill provider registration, so the catalog holds none of this line\'s skills')
    return noOp
  }
  const log = loggerOf(ctx)
  const report = reportOnce(log)

  const disabledNow = (): readonly string[] => disabledPluginsOf(config)
  let control: SkillProviderControl | undefined
  let unregister: (() => void) | undefined
  try {
    unregister = registry.registerProvider((handed) => {
      control = handed
      return createSkillsProvider(log, handed, disabledNow)
    }) as (() => void) | undefined
  } catch (error) {
    logLineOf(ctx, 'warn', `plugin skills not served — the host refused the provider registration: ${messageText(error)}`)
    return noOp
  }

  /* The settings half: a disabledPlugins change on the volatile field's own subscription refreshes
   * the catalog when the set really moved — the only settings-change road this install wires. */
  let lastKey = disabledNow().join(',')
  const refreshOnSettings = (): void => {
    if (closed) return
    const next = disabledNow().join(',')
    if (next === lastKey) return
    lastKey = next
    control?.invalidate()
  }
  const offVolatile = subscribeVolatile(config, PANEL_PREF_FIELDS.disabledPlugins, refreshOnSettings)

  /* The switch itself: the files the old placement wrote go now, exactly as its manifest records
   * them, so a stale copy cannot shadow the entries served from the shipped folders. */
  const cleanup = cleanLegacyPlacement()
  if (cleanup.refusal !== undefined) {
    report('legacy-placement', `plugin skills legacy placement not taken back — ${cleanup.refusal.code}: ${cleanup.refusal.detail}`)
  } else if (cleanup.removed.length > 0) {
    log?.write('info', `plugin skills legacy placement taken back — ${cleanup.removed.length} file(s) removed; the catalog is served from the shipped folders now`)
  }
  if (cleanup.problems.length > 0) {
    report('legacy-placement-problems', `plugin skills legacy placement not fully taken back — ${cleanup.problems.join('; ')}`)
  }

  return {
    dispose: () => {
      if (closed) return
      closed = true
      if (typeof offVolatile === 'function') offVolatile()
      if (typeof unregister === 'function') unregister()
    },
    afterConfigWrite: (argv) => {
      if (closed) return
      if (configWriteTouchesCode(argv)) control?.invalidate()
    },
    settled: Promise.resolve(),
  }
}

/** The provider object itself: the per-workspace catalog, and the body loader behind it. */
function createSkillsProvider(
  log: LogFace | undefined,
  control: SkillProviderControl,
  disabledNow: () => readonly string[],
): SkillProvider {
  const report = reportOnce(log)
  /* A read failure inside `get()` that a later read could clear is thrown, not swallowed: the
   * registry marks its discovery incomplete and retries, the way its own bundled providers behave.
   * A persistent one (the file went away, or stopped being a skill) invalidates and answers
   * nothing — the catalog was built on a listing that no longer holds. */
  const failed = (name: string, error: unknown, persistent: boolean): SkillDefinition | undefined => {
    if (!persistent) throw error
    report(name, `plugin skill "${name}" is unavailable: ${messageText(error)}`)
    control.invalidate()
    return undefined
  }
  return {
    name: PROVIDER_NAME,
    async list(options) {
      return listSkillsAt(options?.cwd, options?.signal, log, disabledNow())
    },
    async get(candidate, options) {
      const file = candidate.locator
      if (typeof file !== 'string' || file.length === 0) return undefined
      let raw: string
      try {
        raw = await readFile(file, { encoding: 'utf8', signal: options?.signal })
      } catch (error) {
        if (options?.signal?.aborted === true) throw error
        return failed(candidate.name, error, persistentReadFailure(error))
      }
      const reading = readSkillFile(raw)
      if (!reading.ok) {
        return failed(candidate.name, new Error(`${file}: ${reading.detail}`), true)
      }
      const { rank: _rank, locator: _locator, ...summary } = candidate
      return { ...summary, content: reading.value.content }
    },
  }
}

/**
 * The per-workspace catalog read, shared by the provider's `list()` and the session-view
 * diagnostic: the folders in force at `cwd`, one language per method, every sheet read and named —
 * a sheet that cannot be read, or names itself against its folder, is skipped with one line. The
 * skips ride out in the observation's `complete`: a skip a later read could clear marks the
 * discovery incomplete so the registry retries it instead of caching the gap, exactly the
 * incomplete-discovery contract DSH's own bundled providers answer by (`skill-office`'s `list`).
 */
export async function listSkillsAt(
  cwd: string | undefined,
  signal: AbortSignal | undefined,
  log?: LogFace,
  disabledPlugins?: readonly string[],
): Promise<SkillProviderObservation> {
  const disabled = disabledPlugins ?? []
  const report = reportOnce(log)
  const scan = await loadPlugins(shippedPluginsDir(), disabled)
  if (scan.problems.length > 0) log?.write('warn', `plugin skills scan: ${scan.problems.join('; ')}`)
  const knobs = await knobValuesAt(
    cwd,
    scan.folders.flatMap((folder) => {
      const decl = folder.decl as Record<string, unknown> | null
      const key = decl === null ? undefined : enableKnobOf(decl)
      return key === undefined ? [] : [key]
    }),
    disabled,
  )
  const chosen = chooseSkills(foldersInForce(scan.folders, knobs))
  const candidates: SkillCandidate[] = []
  /* Persistent skips (the file went away, or stopped being a skill) cannot clear on their own, so
   * they cache fine; a transient one must hold the discovery open for retry. */
  let complete = true
  for (const one of chosen) {
    let raw: string
    try {
      raw = await readFile(one.file, { encoding: 'utf8', signal })
    } catch (error) {
      if (signal?.aborted === true) throw error
      report(one.name, `plugin skill "${one.name}" is skipped: ${one.file}: ${messageText(error)}`)
      if (!persistentReadFailure(error)) complete = false
      continue
    }
    const reading = readSkillFile(raw)
    if (!reading.ok) {
      report(one.name, `plugin skill "${one.name}" is skipped: ${one.file}: ${reading.detail}`)
      continue
    }
    if (reading.value.name !== one.name) {
      report(one.name, `plugin skill is skipped: ${one.file}: frontmatter names the skill ${JSON.stringify(reading.value.name)}, its folder names it ${JSON.stringify(one.name)}`)
      continue
    }
    if (!SKILL_NAME.test(reading.value.name)) {
      report(one.name, `plugin skill is skipped: ${one.file}: ${JSON.stringify(reading.value.name)} is not a skill name DSH's provider accepts (lowercase kebab-case)`)
      continue
    }
    candidates.push({
      name: reading.value.name,
      description: reading.value.description,
      invocation: reading.value.invocation,
      provider: PROVIDER_NAME,
      source: SKILL_SOURCE,
      rank: SKILL_PROVIDER_RANK,
      locator: one.file,
      path: one.file,
      resourceBase: { kind: 'directory', path: one.folder.split(sep).join('/') },
    })
  }
  return { candidates, complete }
}
