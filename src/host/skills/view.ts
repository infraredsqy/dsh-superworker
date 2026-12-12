/**
 * Reading the skills this line serves back through a catalog view — the read a session's own
 * catalog does — as a diagnostic, never the completion judgement's verdict.
 *
 * The view is `list({ cwd, scope })`, never a bare `list()`: what a session sees can differ from a
 * global read, so a read that names neither cannot stand as a reading of the session's catalog at
 * all. For every name the provider would serve this workspace (`listSkillsAt`, the same read its
 * catalog entry is built from — the same disabled set, the same `code` chain), the winning catalog
 * entry is compared with the provider that owns it. A winner from anywhere else — a copy in a
 * nearer registry layer (a preset-layer filesystem provider outranks the global layer this
 * registers into, rank or no rank), a lower-ranked root (project root copies at 100/200, the
 * custom root at 300, a runtime contribution at 250; the served rank 350 sits below the user roots
 * at 400/500) — comes back as `skill-shadowed` naming both places, as does a name the catalog does
 * not list at all. That code is what the diagnostic saw, not a refusal: nothing on disk changes
 * and no session fails.
 *
 * The provider registers when the line loads, before any session exists, so this half can hand
 * back only *served* (the names and the shipped folders), never "the catalog shows it" — that
 * reading is the session's own catalog, and this module is the second one, taken where a workspace
 * is known, left as one logger line. A project root's same-name copy is DSH's own per-workspace
 * override and lies outside this node's judgement: the diagnostic notes it, and stops there.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SkillViewOutcome } from '../failure.ts'
import { disabledOfContext, listSkillsAt, PROVIDER_NAME } from './provider.ts'
import { logLineOf, messageOf, skillHostOf, type SkillHostContext, type SkillSummaryReading } from '../seams.ts'
import { refused } from './manifest.ts'

/** The view the diagnostic is read through: the session's cwd, and the scope whose layers that session sees. */
export interface SkillView {
  readonly cwd?: string | undefined
  readonly scope?: unknown
}

/** The options a direct caller states: the disabled set in force, the factory list when left out. */
export interface SkillsViewOptions {
  readonly disabledPlugins?: readonly string[]
}

/**
 * Read the skills this line serves for a workspace back through a catalog view, as a diagnostic.
 *
 * A workspace the provider serves nothing for reports nothing and claims nothing.
 */
export async function confirmSkillsInView(
  host: SkillHostContext,
  view: SkillView = {},
  options: SkillsViewOptions = {},
): Promise<SkillViewOutcome> {
  const served = (await listSkillsAt(view.cwd, undefined, undefined, options.disabledPlugins)).candidates
  if (served.length === 0) return { ok: true, names: [] }

  const skills = host.skills
  if (skills === undefined) {
    return refused(
      'no-skill-registry',
      `this line serves ${served.length} skill(s) from its shipped folders, but the host exposes no skills service, ` +
        'so the catalog a session reads cannot be read back',
    )
  }
  let catalog: readonly SkillSummaryReading[]
  try {
    catalog = await skills.list({ cwd: view.cwd, scope: view.scope })
  } catch (error) {
    return refused('catalog-unreadable', `the skill catalog could not be read: ${messageOf(error)}`)
  }

  const shadowed: string[] = []
  for (const one of served) {
    const winner = catalog.find((entry) => entry.name === one.name)
    if (winner === undefined) {
      shadowed.push(`${one.name}: this line serves ${one.path}, but the catalog read for this view lists no such skill`)
      continue
    }
    if (winner.provider === PROVIDER_NAME) continue
    shadowed.push(
      `${one.name}: this line serves ${one.path}, but the catalog's winning entry comes from provider ` +
        `${JSON.stringify(winner.provider)} (source ${JSON.stringify(winner.source)}` +
        `${winner.path === undefined ? '' : ` at ${winner.path}`})`,
    )
  }
  if (shadowed.length > 0) return refused('skill-shadowed', shadowed.join('\n'))
  return { ok: true, names: served.map((one) => one.name) }
}

/**
 * Run the session-view diagnostic with this workspace's cwd and the session's own scope, handing
 * back a code instead of throwing. The disabled set is the line's own, kept by the install for
 * exactly this read.
 */
export async function confirmSkillsForWorkspace(
  ctx: Context,
  cwd: string,
  scope: unknown,
): Promise<SkillViewOutcome> {
  try {
    return await confirmSkillsInView(skillHostOf(ctx), { cwd, scope }, { disabledPlugins: disabledOfContext(ctx) })
  } catch (error) {
    return refused('catalog-unreadable', `the skill catalog could not be read: ${messageOf(error)}`)
  }
}

/**
 * Report one session-view read as a single logger line: the shadowed names with both places, or a
 * plain note that the served names are the winners in this view.
 *
 * A diagnostic, not an acceptance reading: the completion judgement is answered by the session's
 * own catalog, and nothing here can fail a session. A shadowed skill is not a fault either — a
 * project root's same-name copy is DSH's own per-workspace override. The line exists so a shadowed
 * name is not silent: whoever reads the host's log sees both places.
 */
export function reportSkillView(host: SkillHostContext, outcome: SkillViewOutcome): void {
  if (outcome.ok) {
    if (outcome.names.length === 0) return
    logLineOf(
      host,
      'info',
      `plugin skills checked — ${outcome.names.length} skill(s) win their names in this workspace's catalog (diagnostic only)`,
    )
    return
  }
  logLineOf(
    host,
    'warn',
    `plugin skills shadowed in this workspace's catalog (diagnostic only) — ${outcome.code}: ${outcome.detail}`,
  )
}
