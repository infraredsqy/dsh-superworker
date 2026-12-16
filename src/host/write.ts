/**
 * The host half's write surface: every record-touching action on the panel is
 * answered by the engine's own words layer, in this process.
 *
 * No JSON is assembled here and nothing under `.superworker` is touched; the words layer
 * does the writing and prints its own reasons for refusal. There is no command
 * between the panel and the engine — no entry file, no child process, no PATH
 * lookup, no shell — so nothing on the way can re-interpret a value; the
 * agent-facing tool answers through this same layer. The user's verbatim
 * sentence may be any sentence, with spaces, quotes and `&`: it rides as one
 * argv cell, the way the tool hands its own line over. `SUPERWORKER_PLUGINS_DIR` is the
 * engine's deployment switch, not this side's: the host half names the
 * folder it ships (`shippedPluginsDir()`) rather than reading that switch, so
 * moving it moves the engine's view and not the panel's.
 */
import { answer, STARTER_PRESETS, STARTER_PRESET_NAMES, type Executor, type HostPreflightProbe, type StarterPresetName, type WordsIO } from 'superworker-core'
import type { RecordOutcome } from './failure.ts'
import { hostGitRunner } from './git.ts'
import { hostsProbe } from './hosts-probe.ts'
import { DEFAULT_LANGUAGE, shippedPackageRoot, shippedPluginsDir } from './skill-paths.ts'

/**
 * The seams one word line answers through, assembled in one place: the project
 * root it answers at, the plugin folder this package ships, the git capability,
 * and — when the caller can really open a session — the opener seam together
 * with the flag that says so.
 *
 * The flag follows the seam rather than being set per call site: a call handed an
 * opener may really open a session, and one without it answers every read word
 * honestly and no more. That is the whole difference between the panel's write
 * path and the agent-facing tool, and it is stated here once.
 */
export function answerHandleOf(
  root: string,
  opener?: { readonly executor: Executor },
  disabledPlugins?: readonly string[],
  preflightHost?: HostPreflightProbe,
): WordsIO {
  return {
    root,
    pluginsDir: shippedPluginsDir(),
    // Where this line is deployed: the words about the checkout print this, they do not guess it.
    packageRoot: shippedPackageRoot(),
    // The language this half serves its reader: a declared guide's `{lang}` resolves wanted-first
    // off it, so `config describe` names the documents in the reader's own language.
    language: DEFAULT_LANGUAGE,
    drivingHost: 'dsh',
    git: hostGitRunner(),
    hostsProbe,
    ...(opener === undefined ? {} : { executor: opener.executor, openerAvailable: true }),
    ...(disabledPlugins !== undefined && disabledPlugins.length > 0 ? { disabledPlugins } : {}),
    ...(preflightHost === undefined ? {} : { preflightHost }),
  }
}

/** Run one word line and collect its answer. */
export async function runWords(
  workspaceRoot: string,
  args: readonly string[],
  disabledPlugins?: readonly string[],
): Promise<RecordOutcome> {
  const settled = await answer(args, answerHandleOf(workspaceRoot, undefined, disabledPlugins))
  if (settled.code === 0) return { ok: true, text: settled.stdout.trim() }
  /* A non-zero answer is not this plugin's sentence to write: the words layer said its own
   * reason on one of the two streams, and that reason travels as `detail`, verbatim. */
  const detail = [settled.stderr, settled.stdout].join('\n').trim()
  return { ok: false, code: 'tool-refused', ...(detail.length > 0 ? { detail } : {}) }
}

/** Whether one landed word line is a settings write that names `code` — the only write that changes what the skills provider serves, so the two doors that land word lines hand each landed one here before they trigger the catalog's refresh. */
export function configWriteTouchesCode(argv: readonly string[]): boolean {
  const [word, verb, key] = argv
  return word === 'config' && (verb === 'set' || verb === 'unset') && key === 'code'
}

/**
 * Whether the word names one of the starter presets the engine ships: the closed two-word list is
 * the engine's own (`STARTER_PRESET_NAMES`), read here rather than respelled, so a third preset the
 * engine adds is legal here the moment the engine names it. Judged before any write, so a word
 * outside the list lands nothing at all.
 */
export function starterPresetNamed(preset: unknown): preset is StarterPresetName {
  return typeof preset === 'string' && (STARTER_PRESET_NAMES as readonly string[]).includes(preset)
}

/**
 * The word lines that land a starter preset's fields onto the project layer, in the preset table's
 * own key order. The fields come off the engine's own table (`STARTER_PRESETS`) — the same table
 * `init` lands a fresh config from — so a preset the engine reshapes moves these lines without a
 * second spelling here. Each line is an ordinary project-layer `config set`, the only writer a
 * project config has after birth: an existing config is never overwritten wholesale, which is what
 * keeps the project decoupled from the global preset once set up.
 */
export function backfillProjectPresetLines(preset: StarterPresetName): readonly (readonly string[])[] {
  return Object.entries(STARTER_PRESETS[preset]).map(([key, value]) => ['config', 'set', key, String(value)])
}

export function backfillProjectFieldsLines(fields: Readonly<Record<string, string | number>>): readonly (readonly string[])[] {
  return Object.entries(fields).map(([key, value]) => ['config', 'set', key, String(value)])
}
