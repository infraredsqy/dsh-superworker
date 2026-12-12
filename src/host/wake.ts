/**
 * The wake: putting the agent-facing `superworker` tool in front of exactly the agents that have a
 * reason to see it, and nowhere else.
 *
 * One registration, made once, in this plugin's own context — the registry's global layer —
 * carrying one condition the registry asks on every step. Nothing registers per agent or waits
 * for a step proposal, because a step's tools are resolved before any per-step hook runs: a
 * registration made inside `agent/pre-step` can only reach the step after it.
 *
 * The condition is the workspace holding a record directory the pipeline recognizes — today's
 * layer, or the older one an unmigrated workspace still holds, which must reach `migrate` and
 * `doctor` at all, and the tool is how — or a trigger having spoken for this agent: the `skill`
 * tool's settled call result, or a user's `/sw-*` invocation. An agent with neither keeps exactly
 * the request header it would have without this plugin.
 *
 * Registering unconditionally is safe *because* of the condition: asked per step, a record
 * appearing mid-session arms the very next step, and a workspace the session walks out of takes
 * the tool away.
 *
 * The two triggers land at different points on purpose: a `/sw-*` invocation is claimed from the
 * inbox *before* the step's tools are resolved, so it speaks for that very step, while a skill
 * the model loads through the `skill` tool can only speak for the next request — that request
 * has already gone out, and the one after carries both.
 *
 * This module owns only that decision and its memory. The tool's face lives in `tool.ts`; the
 * record-presence reading is the shared `recordPresentAt` (`records.ts`) asked with the legacy
 * layer counted — this is the caller that must reach an unmigrated workspace; the opener seam
 * travels on the host face it is handed (`SuperworkerToolHost`), never the opener or the relay.
 */
import type { Context } from '@deepseek-ai/cordis'
import { recordPresentAt } from './records.ts'
import { agentIdOf, busOf, recordRootOf, toolsOf, workspaceRootOf } from './seams.ts'
import {
  SKILL_NAME_PREFIX,
  SKILL_TOOL_NAME,
  defineSuperworkerTool,
  type SuperworkerToolDefinition,
  type SuperworkerToolHost,
} from './tool.ts'

/**
 * The agents a trigger has spoken for: one skill was loaded, or a user typed `/sw-*`. A mark that
 * the condition reads; nothing is registered for it.
 */
const armed = /* @__PURE__*/ new WeakSet<object>()

/**
 * Speak for one agent: it loaded a pipeline skill, or a user asked for one. From the step being
 * prepared — or the next one, when the trigger settled too late to be seen — the condition answers
 * `true` for it.
 */
export function armAgent(agent: object): void {
  armed.add(agent)
}

/**
 * The `/name` gesture the host's own skill plugin reads out of a user's text — the same pattern,
 * because this line must recognize exactly the messages that plugin turns into a skill
 * invocation. A user's `/sw-route` arrives as an ordinary `user` message carrying that text; the
 * message that names the skill in its `source` is the body the plugin injects afterwards, inside
 * the step proposal — too late to speak for the step that carries it.
 */
const SKILL_GESTURE = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/gu

function isPipelineSkillSource(source: unknown): boolean {
  if (source === null || typeof source !== 'object') return false
  const held = source as { kind?: unknown; name?: unknown }
  return held.kind === 'skill-invocation' && typeof held.name === 'string' && held.name.startsWith(SKILL_NAME_PREFIX)
}

function userAskedForPipelineSkill(message: unknown): boolean {
  if (message === null || typeof message !== 'object') return false
  const held = message as { source?: { kind?: unknown }; content?: unknown }
  if (held.source?.kind !== 'user') return false
  const blocks = Array.isArray(held.content) ? held.content : []
  for (const block of blocks) {
    const typed = block as { type?: unknown; text?: unknown } | null
    if (typed === null || typed.type !== 'text' || typeof typed.text !== 'string') continue
    for (const match of typed.text.matchAll(SKILL_GESTURE)) {
      const name = match[2]
      if (typeof name === 'string' && name.startsWith(SKILL_NAME_PREFIX)) return true
    }
  }
  return false
}

/**
 * Whether this workspace carries a pipeline record — the fact that offers a session the tool.
 *
 * **The root is resolved before anything is looked for.** The pipeline runs a node's work sessions
 * in linked worktrees (`fork` mode), and such a checkout carries no `.superworker/` of its own:
 * the account stays in the main tree, and the checkout's `.git` is the pointer git writes. The
 * reading is therefore made at the one record-tree seam (`recordRootOf` in `seams.ts`, the same
 * function the panel's record doors and the injection's record gate resolve with) — asked of the
 * raw session root, every worktree session would answer "no". In a plain project root the
 * resolution answers the root itself.
 *
 * **The legacy layer counts here, and that is this caller's call.** The shared reading
 * (`recordPresentAt`) is asked with it: a workspace holding only the older layer counts too, when
 * the engine recognizes it as one the pipeline laid down, so an unmigrated workspace reaches
 * `migrate` and `doctor` at all — the tool is how. That recognition runs at whatever root
 * `recordRootOf` answered, and it leads back to a main tree only when that tree holds today's
 * `.superworker/`. An old directory the engine does not recognize is somebody else's directory
 * that shares a name: it counts as nothing.
 */
export function hasPipelineRecord(root: string | undefined): boolean {
  if (root === undefined) return false
  try {
    return recordPresentAt(recordRootOf(root), true)
  } catch {
    /* An unreadable root is not a record: the session stays as it would be without us. */
    return false
  }
}

/**
 * The one condition a registration carries: does this step's agent have a reason to see the tool.
 *
 * **Total by contract.** The registry fails the whole step preparation on a condition that throws
 * (`ToolActivationError`), so every way of not knowing — no agent, no workspace, a session service
 * that throws, an unreadable root — answers `false` here: no step is failed on this line's
 * account. The two marks are independent: `armed` is what the triggers set, the record reading is
 * the fact on disk, so a session starting in a record-bearing workspace needs neither a skill nor
 * a word from the user.
 */
export function offersTool(ctx: Context, agent: object | undefined): boolean {
  try {
    if (agent === undefined || agent === null) return false
    if (armed.has(agent)) return true
    /* Asked synchronously — this runs inside a step proposal, before the request is assembled —
     * so the seam answers from the live store and the sandbox policy only. `sessionless: 'none'`
     * is the answer for a step carrying neither a cwd nor an identity: no root rather than the
     * sandbox policy's, which would offer the tool to a step whose workspace nobody named. */
    const cwd = (agent as { session?: { header?: { cwd?: unknown } } }).session?.header?.cwd
    const root = workspaceRootOf(ctx, { cwd, sessionId: agentIdOf(agent), synchronous: true, sessionless: 'none' })
    return hasPipelineRecord(root)
  } catch {
    /* A condition that throws would fail the step: an unanswerable question answers "no". */
    return false
  }
}

function isSkillLoad(exec: { name?: unknown; agent?: unknown }, result: { isError?: unknown }): boolean {
  return exec.name === SKILL_TOOL_NAME && result.isError === false && typeof exec.agent === 'object' && exec.agent !== null
}

/**
 * Install the registration and the two triggers, and answer the one disposer that takes them back.
 *
 * The registration goes into this plugin's own context, which is what puts it in the registry's
 * global layer: visible to every agent, admitted per step by the condition. A host whose registry
 * cannot gate (no `resolve`, so `toolsOf` answers nothing) is left alone rather than handed a tool
 * every agent would see — the wake answers quietly instead of throwing into its caller. The
 * listeners need an event surface; a host without one keeps the record-based half of the wake and
 * loses only the two triggers.
 */
export function installToolWake(host: SuperworkerToolHost): () => void {
  const registry = toolsOf<SuperworkerToolDefinition>(host.ctx)
  if (registry === undefined) return () => undefined
  let disposeRegistration: () => void
  try {
    disposeRegistration = registry.register(defineSuperworkerTool(host), {
      /* The condition judges the step's own agent: a global registration serves every agent, so
       * the question is asked of the step rather than of the registration. */
      when: (step) => offersTool(host.ctx, step.agent),
    })
  } catch {
    /* A registry that refuses the name (or unloads mid-registration) leaves the line without a
     * tool rather than with a broken one: the panel keeps working, only the wake is absent. */
    return () => undefined
  }
  const bus = busOf(host.ctx)
  if (bus === undefined) {
    return () => {
      if (typeof disposeRegistration === 'function') disposeRegistration()
    }
  }
  /* Claimed *inside* the step proposal, before that step's tools are resolved: a `/sw-*` message
   * therefore speaks for the request that carries the skill's instructions, not the one after.
   * The user's own message is the one that names the skill in its text (the host's skill plugin
   * reads the same gesture and injects the body later); a claimed message whose `source` already
   * names the skill is accepted too, so a host that delivers it that way is not missed. */
  const offClaim = bus.on('agent/inbox/claimed', (payload: unknown) => {
    try {
      const held = payload as { agent?: unknown; message?: unknown } | undefined
      const agent = held?.agent
      if (typeof agent !== 'object' || agent === null) return
      const message = held?.message as { source?: unknown } | undefined
      if (isPipelineSkillSource(message?.source) || userAskedForPipelineSkill(message)) armAgent(agent)
    } catch {
      /* A message shape this line cannot read is not a reason to fail someone else's step. */
    }
  })
  /* A settled skill load speaks for the next request: this one has already gone out. */
  const offPost = bus.on('tools/post-execute', (exec: unknown, result: unknown, next: () => Promise<unknown>) => {
    const pending = next()
    if (isSkillLoad(exec as { name?: unknown; agent?: unknown }, (result ?? {}) as { isError?: unknown })) {
      armAgent((exec as { agent: object }).agent)
    }
    return pending
  })
  return () => {
    if (typeof offClaim === 'function') offClaim()
    if (typeof offPost === 'function') offPost()
    disposeRegistration()
  }
}