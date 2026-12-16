/**
 * The wake: putting the agent-facing `superworker` tool in front of exactly the agents that have a
 * reason to see it, and nowhere else.
 *
 * One inclusion, made once, in this plugin's own context — the registry's global layer — plus the
 * per-agent set that decides who inherits it (DSH 0.3 dropped the per-step `when` condition this
 * line was written against; see `agent-tools.ts`).
 *
 * The condition is the workspace holding a record directory the pipeline recognizes — today's
 * layer, or the older one an unmigrated workspace still holds, which must reach `migrate` and
 * `doctor` at all, and the tool is how — or a trigger having spoken for this agent: the `skill`
 * tool's settled call result, or a user's `/sw-*` invocation. An agent with neither keeps exactly
 * the request header it would have without this plugin.
 *
 * The set is refreshed wherever the fact can move and a step has not been resolved yet: a new
 * agent (`agent/created`), a claimed message (`agent/inbox/claimed`, still inside the step
 * proposal), a settled skill load, and the agents that exist when the line loads. So a record
 * appearing mid-session reaches the next turn, and a workspace the session walks out of takes the
 * tool away at the same point.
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
import { createAgentToolSet } from './agent-tools.ts'
import { listenerBook } from './listener.ts'
import { recordPresentAt } from './records.ts'
import { agentIdOf, agentsOf, busOf, logLineOf, messageOf, recordRootOf, toolInclusionOf, workspaceRootOf } from './seams.ts'
import {
  SKILL_NAME_PREFIX,
  SKILL_TOOL_NAME,
  defineSuperworkerTool,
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
 *
 * This mirror is forced, not chosen. The wake has to decide when `agent/inbox/claimed` fires, and
 * that point is earlier than `ToolStep.capture`; the host's tool-skill plugin only turns the
 * gesture into a skill invocation later, in `agent/pre-step`, so no non-invasive seam exposes its
 * parse this early. If DSH ever changes the gesture grammar, this copy silently stops matching: the
 * `/sw-*` trigger fails with no error and no log, and the tool no longer reaches that agent until
 * another trigger speaks for it.
 */
const SKILL_GESTURE = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/gu

/**
 * The `source.kind === 'skill-invocation'` payload shape the host's tool-skill plugin writes.
 * Checked here for the same timing reason as {@link SKILL_GESTURE}: a host that delivers the skill
 * body directly rather than as a raw `/name` message must not be missed. If that payload shape
 * changes, this predicate answers false silently and the trigger goes quiet the same way.
 */
function isPipelineSkillSource(source: unknown): boolean {
  if (source === null || typeof source !== 'object') return false
  const held = source as { kind?: unknown; name?: unknown }
  return held.kind === 'skill-invocation' && typeof held.name === 'string' && held.name.startsWith(SKILL_NAME_PREFIX)
}

/**
 * Whether a user message itself carries a `/name` gesture naming a pipeline skill. Kept local for
 * the same timing reason as {@link SKILL_GESTURE}: at `agent/inbox/claimed` the host's tool plugin
 * has not run yet, so the wake must read the raw user text here. A change to the host's message
 * shape (the text-block layout or the `user` source kind) would make this answer false while the
 * host still recognizes the gesture — the `/sw-*` trigger would silently lose that agent.
 */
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
 * The one question the wake answers for an agent: does it have a reason to see the tool.
 *
 * **Total by contract.** The answer is written into a per-agent set, and a throw on that road would
 * surface inside another plugin's step or create, so every way of not knowing — no agent, no
 * workspace, a session service that throws, an unreadable root — answers `false` here: nothing is
 * failed on this line's account. The two marks are independent: `armed` is what the triggers set,
 * the record reading is the fact on disk, so a session starting in a record-bearing workspace needs
 * neither a skill nor a word from the user.
 */
export function offersTool(ctx: Context, agent: object | undefined): boolean {
  try {
    if (agent === undefined || agent === null) return false
    if (armed.has(agent)) return true
    /* Asked synchronously — this runs while the agent's step is being prepared — so the seam answers
     * from the live store and the sandbox policy only. `sessionless: 'none'` is the answer for a step
     * carrying neither a cwd nor an identity: no root rather than the sandbox policy's, which would
     * offer the tool to a step whose workspace nobody named. */
    const cwd = (agent as { session?: { header?: { cwd?: unknown } } }).session?.header?.cwd
    const root = workspaceRootOf(ctx, { cwd, sessionId: agentIdOf(agent), synchronous: true, sessionless: 'none' })
    return hasPipelineRecord(root)
  } catch {
    /* An unanswerable question answers "no": the agent simply does not see the tool. */
    return false
  }
}

function isSkillLoad(exec: { name?: unknown; agent?: unknown }, result: { isError?: unknown }): boolean {
  return exec.name === SKILL_TOOL_NAME && result.isError === false && typeof exec.agent === 'object' && exec.agent !== null
}

/**
 * Install the inclusion and the two triggers, and answer the one disposer that takes them back.
 *
 * The shape is DSH 0.3's, not 0.2's: the tool travels in a registry included in `ctx.tools`
 * ({@link createAgentToolSet}), and an agent inherits it only once this line offers it for that
 * agent. So the condition is answered when it changes — a new agent, a claimed step, a settled
 * skill load, and the agents that already exist when the line loads — instead of once per step as
 * the removed `when` option did.
 *
 * A host that answers no `include` is left alone, with one line saying so: this line would rather
 * offer nothing than fall back to a registration every agent would see. The listeners need an event
 * surface; a host without one keeps the record-based half of the wake and loses only the two
 * triggers.
 */
export function installToolWake(host: SuperworkerToolHost): () => void {
  const tools = toolInclusionOf(host.ctx)
  if (tools === undefined) {
    logLineOf(host.ctx, 'info', 'the superworker tool is not offered — this host exposes no tool-registry inclusion, so no agent is handed it')
    return () => undefined
  }
  const set = createAgentToolSet(defineSuperworkerTool(host))
  let disposeInclusion: (() => void) | undefined
  try {
    const off = tools.include(set.source)
    disposeInclusion = typeof off === 'function' ? (off as () => void) : undefined
  } catch (error) {
    /* A host that refuses the inclusion leaves the line without a tool rather than with a broken
     * one: the panel keeps working, only the wake is absent — and it says so once. */
    logLineOf(host.ctx, 'warn', `the superworker tool is not offered — the host refused the registry inclusion: ${messageOf(error)}`)
    return () => undefined
  }
  /* Total by contract, like the step condition it replaces: a reading that throws withdraws the
   * tool from that agent rather than failing somebody else's step. */
  const offer = (agent: unknown): void => {
    if (typeof agent !== 'object' || agent === null) return
    try {
      set.offer(agent, offersTool(host.ctx, agent))
    } catch {
      set.offer(agent, false)
    }
  }
  /* The agents that exist when the line loads, as DSH's migration guide prescribes. A host whose
   * registry cannot list leaves them to their first claimed step instead. */
  const offerEvery = (): void => {
    try {
      for (const agent of agentsOf(host.ctx)?.list() ?? []) offer(agent)
    } catch {
      /* An unlistable registry is not a reason to fail the load: the triggers still run. */
    }
  }
  const bus = busOf(host.ctx)
  const book = listenerBook()
  if (bus !== undefined) {
    /* A new agent is judged before its first step resolves — without this, a session that starts
     * in a record-bearing workspace would wait for its first claimed message to see the tool. */
    book.keep(bus.on('agent/created', (payload: unknown) => {
      try {
        offer((payload as { agent?: unknown } | undefined)?.agent)
      } catch {
        /* A payload shape this line cannot read is not a reason to fail someone else's create. */
      }
    }))
    /* Claimed *inside* the step proposal, before that step's tools are resolved: a `/sw-*` message
     * therefore speaks for the request that carries the skill's instructions, not the one after.
     * The user's own message is the one that names the skill in its text (the host's skill plugin
     * reads the same gesture and injects the body later); a claimed message whose `source` already
     * names the skill is accepted too, so a host that delivers it that way is not missed.
     *
     * It is also the one standing re-read of the fact: a record can appear or go away between two
     * turns, and this point of a turn is still before that turn's tools are resolved. */
    book.keep(bus.on('agent/inbox/claimed', (payload: unknown) => {
      try {
        const held = payload as { agent?: unknown; message?: unknown } | undefined
        const agent = held?.agent
        if (typeof agent !== 'object' || agent === null) return
        const message = held?.message as { source?: unknown } | undefined
        if (isPipelineSkillSource(message?.source) || userAskedForPipelineSkill(message)) armAgent(agent)
        offer(agent)
      } catch {
        /* A message shape this line cannot read is not a reason to fail someone else's step. */
      }
    }))
    /* A settled skill load speaks for the next request: this one has already gone out. */
    book.keep(bus.on('tools/post-execute', (exec: unknown, result: unknown, next: () => Promise<unknown>) => {
      const pending = next()
      try {
        if (isSkillLoad(exec as { name?: unknown; agent?: unknown }, (result ?? {}) as { isError?: unknown })) {
          const agent = (exec as { agent: object }).agent
          armAgent(agent)
          offer(agent)
        }
      } catch {
        /* A call shape this line cannot read leaves that step as it would be without us. */
      }
      return pending
    }))
  }
  offerEvery()
  return () => {
    book.disposeAll()
    if (disposeInclusion !== undefined) disposeInclusion()
  }
}
