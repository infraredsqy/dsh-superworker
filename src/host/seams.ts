/**
 * Every reach into the host context, in one file.
 *
 * This half declares four services as inject requirements (`workspaceFiles`, `sessions`,
 * `sandboxPolicy`, `tools`); everything else it touches — the agent registry, the preset roster, the
 * workspace registry, the skills catalog, the default model, the prompt service (the runtime-context
 * channel), the logger, the event bus, the effect seam, the folder the issue pool's weight table is
 * read from — may or may not be mounted, so each is
 * fetched structurally by name and anything answering
 * another shape counts as absent. That decision is made here, once per service: a module reads the
 * seam it needs and never spells `(ctx as {...})` itself, so a host shape change lands in one place
 * and a new optional service is one more function.
 *
 * Two shapes are deliberately narrow. {@link LogFace} is one verb with a fallback order, because the
 * hosts in front of us carry any subset of the three levels. {@link EffectFace} is the lifecycle seam
 * an unload's undo hangs on, taken as a callback rather than read off the context by each caller.
 *
 * The workspace root — "which tree does this session work in" — is the one fact every module here
 * asks, so it is answered here too: one resolution ({@link workspaceRootOf}) over one enumerated
 * fallback order, and one canonical spelling ({@link canonicalRootOf}). A module states which door it
 * is through the question it asks, never by carrying a fallback order of its own. The **record tree**
 * (`<root>` or, for a linked worktree, the main tree that holds `.superworker/`) is the second fact
 * of that kind, answered once at {@link recordRootOf}: the panel's record doors, the agent tool's
 * record gate and the instruction injection all ask it, so the three are one reading of one rule.
 */
import { realpath } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import { projectRootOf } from 'superworker-core'
/* The declaration merges for these services live on the package entries; type-only, nothing enters the runtime. */
import type {} from '@deepseek-ai/dsh-agent'
import type { AgentOptions, AgentRegistry } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AgentToolSource } from './agent-tools.ts'
import {
  ANTIGRAVITY_APPROVAL_HANDLINGS,
  DISPATCH_HOSTS,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
  PLUGGABLE_PLUGIN_IDS,
  type AntigravityApprovalHandling,
  type DispatchHost,
  type PluggablePluginId,
} from './settings-fields.ts'

export type LogLevel = 'info' | 'warn' | 'error'

/** A logger as a host may carry it: every level optional, so a stand-in can offer only the one it uses. */
export interface Logging {
  info?(line: string): void
  warn?(line: string): void
  error?(line: string): void
}

/** The one logger face this half writes through: `write` picks the level, and a missing level falls back to the one the host does carry. */
export interface LogFace {
  write(level: LogLevel, line: string): void
}

/** An event bus as this half reads it: subscription only, and the off function it answers is optional. */
export interface BusFace {
  on(event: string, listener: (...args: never[]) => unknown): unknown
}

/**
 * The tool registry's inclusion half: the one member the wake uses to show a tool to individual
 * agents, and the off function it answers.
 *
 * The capability line is `include`, read once here. DSH 0.3 removed `register(tool, { when })` —
 * the per-step condition this line was written against — and replaced it with per-agent sets: a
 * registry is included in `ctx.tools`, and each agent inherits its entries only once the provider
 * adds them for that agent (DSH's `tool-registry-roots` guide, {@link createAgentToolSet}). A host
 * that answers no `include` cannot be handed a tool by this line at all, and the wake says so and
 * arms nothing — the one failure it must never produce is a tool every agent sees.
 */
export interface ToolInclusionPort {
  include(source: AgentToolSource<unknown>): unknown
}

/** The session identity one agent stands for (`agent.id`), when the object carries a non-empty string. */
export function agentIdOf(agent: object): string | undefined {
  return nonEmpty((agent as { id?: unknown }).id)
}

/**
 * The tool registry this context carries, when it can include another registry. Called with the
 * plugin's own context, which has no scope: the inclusion lands in the registry's global layer, and
 * what an agent sees of it is the included source's own per-agent answer.
 */
export function toolInclusionOf(ctx: unknown): ToolInclusionPort | undefined {
  const tools = (ctx as { tools?: unknown } | null | undefined)?.tools
  if (tools === null || typeof tools !== 'object') return undefined
  if (typeof (tools as { include?: unknown }).include !== 'function') return undefined
  return tools as ToolInclusionPort
}

/** The effect seam (cordis's own): run once, with the result collected as an effect of the calling plugin. */
export type EffectFace = (make: () => unknown, label?: string) => unknown

/**
 * One optional service, fetched by name: `undefined` when the context holds nothing under that name
 * or holds something that is not an object (a host that answers `null` and one that answers nothing
 * are the same absence here).
 */
function serviceOf(ctx: unknown, name: string): Record<string, unknown> | undefined {
  const read = (ctx as { get?: (service: string) => unknown } | undefined)?.get
  if (typeof read !== 'function') return undefined
  const held = read.call(ctx, name)
  return held === null || typeof held !== 'object' ? undefined : (held as Record<string, unknown>)
}

function memberOf(held: Record<string, unknown> | undefined, name: string): ((...args: unknown[]) => unknown) | undefined {
  const member = held?.[name]
  return typeof member === 'function' ? (member as (...args: unknown[]) => unknown) : undefined
}

/**
 * The agent registry, when this host carries one. The caller decides what it needs of it: an open
 * needs `create`, the liveness reading needs `list`.
 */
export function agentsOf(ctx: Context): AgentRegistry | undefined {
  return serviceOf(ctx, 'agents') as AgentRegistry | undefined
}

/**
 * The session controller this host carries, when it answers the two verbs a review open asks: fork
 * one session into a live child, and prompt the child — `prompt` taking the `AbortSignal` the real
 * contract requires. Fetched by name through the Cordis-safe read (`ctx.get`, which answers
 * `undefined` when nothing is provided under that name): a property read of a name this line does
 * not inject is refused by a real context (`cannot get property … without inject`), so the read
 * itself must never be one. The host service is the controller; a client-side namespace is another
 * context's shape and is not asked here.
 */
export interface SessionControllerPort {
  fork(request: { readonly sessionId: string }): Promise<{ readonly sessionId: string }>
  prompt(
    request: {
      readonly requestId: string
      readonly sessionId: string
      readonly mode: 'queue'
      readonly content: readonly { readonly type: 'text'; readonly text: string }[]
    },
    signal: AbortSignal,
  ): Promise<unknown>
}

export function sessionControllerOf(ctx: Context): SessionControllerPort | undefined {
  const held = serviceOf(ctx, 'sessionController')
  const fork = memberOf(held, 'fork')
  const prompt = memberOf(held, 'prompt')
  if (held === undefined || fork === undefined || prompt === undefined) return undefined
  return held as unknown as SessionControllerPort
}

/**
 * The compaction seam this host carries, when it answers the one verb the review compact step asks:
 * `compactNow(agent, signal, id)`. The real entry claims the agent's own maintenance phase itself —
 * it is the caller's job to hand it the idle agent, never to wrap it in one more maintenance task.
 * Fetched by name like every service here.
 */
export interface CompactionPort {
  compactNow(agent: object, signal: AbortSignal, id: string): Promise<unknown>
}

export function compactionSeamOf(ctx: Context): CompactionPort | undefined {
  const held = serviceOf(ctx, 'compaction')
  const compactNow = memberOf(held, 'compactNow')
  if (held === undefined || compactNow === undefined) return undefined
  return {
    compactNow: (agent, signal, id) => compactNow.call(held, agent, signal, id) as Promise<unknown>,
  }
}

/** The preset side of one open, as a narrow local face. */
export interface PresetPort {
  resolve(presetId?: string): Promise<{ readonly id: string }>
  mount(agentCtx: Context, id: string): Promise<void>
}

/**
 * The preset roster this context carries, when it answers the shape above. The session-controller
 * composes its own sessions through the standing agent preset — the mount is what gives a session its
 * scoped world (tools, skills, the lot) — so this line composes the sessions that work nodes the same
 * way. A headless composition without the roster keeps the bare open.
 */
export function presetPortOf(ctx: Context): PresetPort | undefined {
  const held = serviceOf(ctx, 'agentPresets')
  const resolve = memberOf(held, 'resolve')
  const mount = memberOf(held, 'mount')
  if (held === undefined || resolve === undefined || mount === undefined) return undefined
  return {
    async resolve(presetId?: string): Promise<{ readonly id: string }> {
      return (await resolve.call(held, presetId)) as { readonly id: string }
    },
    async mount(agentCtx: Context, id: string): Promise<void> {
      await mount.call(held, agentCtx, id)
    },
  }
}

/** The workspace a session is attached to, as the only part this half uses. */
export interface WorkspacePort {
  attachSession(session: SessionId): Promise<void>
}

/** The workspace registry, as the only part this half uses. */
export interface WorkspaceRegistryPort {
  /** The workspace at one canonical path; `undefined` when the entity names no `attachSession`. */
  create(path: string): Promise<WorkspacePort | undefined>
}

/**
 * The workspace registry this context carries, when it answers the shape above: `create` answers the
 * entity for a canonical path (repeating it for the same path answers the same entity unchanged), and
 * `attachSession` is what joins a live session to it. Neither is a declared dependency of this line —
 * a headless composition mounts no workspace layer.
 */
export function workspaceRegistryOf(ctx: Context): WorkspaceRegistryPort | undefined {
  const held = serviceOf(ctx, 'workspaceRegistry')
  const create = memberOf(held, 'create')
  if (held === undefined || create === undefined) return undefined
  return {
    async create(path: string): Promise<WorkspacePort | undefined> {
      const workspace = await create.call(held, path)
      if (workspace === null || typeof workspace !== 'object') return undefined
      const attach = (workspace as { attachSession?: unknown }).attachSession
      if (typeof attach !== 'function') return undefined
      return {
        async attachSession(session: SessionId): Promise<void> {
          await (attach as (session: SessionId) => Promise<unknown>).call(workspace, session)
        },
      }
    },
  }
}

/**
 * The model selection a fresh session opens with: the route the dispatch named when it named one, else
 * the deployment's current choice (the same one a session opened through the host's own surface gets).
 * The service that knows the default is asked for by name on the spot, structurally — a host without
 * it (or one whose answer cannot be read) omits the selection and the loop's own defaults apply.
 */
export function modelSelectionOf(ctx: Context, named?: string): AgentOptions | undefined {
  const source = ctx.get('agentDefaultModel') as { currentSelection?: () => unknown } | undefined
  if (source === undefined || typeof source.currentSelection !== 'function') return routeOf(named)
  let picked: unknown
  try {
    picked = source.currentSelection()
  } catch {
    return routeOf(named)
  }
  const asked = routeOf(named)
  if (asked !== undefined) return asked
  if (picked === null || typeof picked !== 'object') return undefined
  const held = picked as { provider?: unknown; model?: unknown }
  const provider = nonEmpty(held.provider)
  const model = nonEmpty(held.model)
  if (provider === undefined && model === undefined) return undefined
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
  }
}

/**
 * One route in the ecosystem's spelling, `provider/model`, split here: the route arrives whole,
 * carried by the engine. A route with no slash is read as the model alone (the host's own default
 * provider), which is what a bare model word means elsewhere.
 */
function routeOf(word: string | undefined): AgentOptions | undefined {
  if (word === undefined) return undefined
  const text = word.trim()
  if (text.length === 0) return undefined
  const at = text.indexOf('/')
  if (at > 0 && at < text.length - 1) {
    return { provider: text.slice(0, at), model: text.slice(at + 1) }
  }
  return { model: text }
}

/**
 * The complete selection a session that already exists can be given: the route the dispatch named,
 * when it names both halves. A durable model selection needs provider and model together — a bare
 * model word names no provider, so the session that inherited a route keeps it (the caller says so).
 */
export function fullRouteOf(named: string | undefined): { provider: string; model: string } | undefined {
  const route = routeOf(named)
  if (route === undefined || route.provider === undefined || route.model === undefined) return undefined
  return { provider: route.provider, model: route.model }
}

/**
 * One route id, joined here: `provider/model` when both halves are named, else the bare model word
 * (the host's own default provider answers for it), and nothing when no model is named. The
 * `/models` default and the inbound door's `/health` both answer with this one spelling.
 */
export function routeIdOf(provider: string | undefined, model: string | undefined): string | undefined {
  if (model === undefined || model.length === 0) return undefined
  return provider !== undefined && provider.length > 0 ? `${provider}/${model}` : model
}

/** One winning catalog entry, as much of it as the diagnostic reads. */
export interface SkillSummaryReading {
  readonly name: string
  readonly provider: string
  readonly source: string
  readonly path?: string
}

/** The part of DSH's skill service this half uses: one catalog read in a given view; every other member is somebody else's contract. */
export interface SkillCatalogPort {
  list(options?: {
    readonly cwd?: string | undefined
    readonly scope?: unknown
  }): Promise<readonly SkillSummaryReading[]>
}

/**
 * The host facts the skills step reads, as a narrow face rather than the whole context: the catalog
 * to read back through, and a logger.
 *
 * The lifecycle seam an unload's undo hangs on is **not** a member here: it is taken through
 * {@link effectOf}, which binds it to the context that owns it, so a caller holding this face still
 * asks the context for it rather than reading a field this shape would never fill.
 */
export interface SkillHostContext {
  readonly skills?: SkillCatalogPort | undefined
  readonly logger?: Logging | undefined
}

/** The host's own skill catalog and logger, fetched structurally rather than declared as dependencies. */
export function skillHostOf(ctx: Context): SkillHostContext {
  const skills = serviceOf(ctx, 'skills')
  const logger = (ctx as { logger?: Logging }).logger
  return {
    ...(skills === undefined ? {} : { skills: skills as unknown as SkillCatalogPort }),
    ...(logger === undefined ? {} : { logger }),
  }
}

/**
 * The provider-registration half of DSH's skill registry, when the host offers it: one factory
 * called with the registration's lifecycle control, answered with the disposer. Fetched
 * structurally like every service here — the skills step is an optional capability, so a host
 * whose registry predates provider registration (or carries no registry at all) reads as absent,
 * and the line loads without a catalog instead of holding `apply` up.
 */
export interface SkillProviderRegistryPort {
  registerProvider(create: (control: {
    /** Aborts when the exact registration is disposed. */
    readonly signal: AbortSignal
    /** Invalidate completed catalogs and notify consumers while the registration is active. */
    invalidate(): void
  }) => unknown): unknown
}

export function skillProviderRegistryOf(ctx: Context): SkillProviderRegistryPort | undefined {
  const held = serviceOf(ctx, 'skills')
  const registerProvider = memberOf(held, 'registerProvider')
  if (held === undefined || registerProvider === undefined) return undefined
  return {
    registerProvider: (create) => registerProvider.call(held, create) as unknown,
  }
}

/**
 * One dynamic runtime-context contribution, as DSH's prompt service takes it.
 *
 * The fields are the service's own; `text` may be a provider, and that provider is called
 * synchronously at assembly and again at request admission (`refreshContext`), which is why the
 * caller behind it reads a value it already holds rather than a file it would have to await.
 */
export interface PromptContextContribution {
  readonly name: string
  /** Where this contribution sits among the others: ascending, the service's own order numbers. */
  readonly order: number
  readonly text: string | ((context: unknown) => string)
}

/** The runtime-context half of the host's prompt service: one registration, one disposer. */
export interface PromptContextPort {
  context(contribution: PromptContextContribution): () => void
}

/**
 * DSH's prompt service, when this host mounts one.
 *
 * The injection is an optional contribution: a deployment without the service (a headless
 * composition, an older host) simply has no runtime context to add, and the rest of this half runs
 * unaffected. Fetched structurally like every other service in this file — the plugin never
 * declares it as a requirement, so its absence cannot hold `apply` back.
 */
export function promptContextPortOf(ctx: Context): PromptContextPort | undefined {
  const held = serviceOf(ctx, 'systemPrompt')
  const register = memberOf(held, 'context')
  if (held === undefined || register === undefined) return undefined
  return {
    context(contribution: PromptContextContribution): () => void {
      const off = register.call(held, contribution)
      return typeof off === 'function' ? (off as () => void) : () => undefined
    },
  }
}

/**
 * Which sessions have a live agent in this host right now: the registry's own list, ids only. `null`
 * when this host exposes no agent registry — a host that cannot say does not claim every session is
 * gone.
 */
export function aliveAgentIds(ctx: Context): readonly string[] | null {
  const agents = agentsOf(ctx) as { list?: () => unknown } | undefined
  if (typeof agents?.list !== 'function') return null
  try {
    const ids: string[] = []
    /* The session identity sits on the agent's own `id` (the DSH agent contract spells
     * `Agent { readonly id: SessionId }`; there is no `sessionId` field to read). Reading any other
     * field would filter every live agent out and answer "no live sessions" while the registry is up —
     * an answer the stranded judgment would take as "gone". */
    for (const agent of agents.list() as readonly { id?: unknown }[]) {
      const id = typeof agent?.id === 'string' ? agent.id : ''
      if (id.length > 0) ids.push(id)
    }
    return ids
  } catch {
    return null
  }
}

/** A string that really names something; anything else (an empty string, a number, nothing) names none. The antigravity road's `asText` is this one spelling. */
export function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** A string that survives trimming; anything else (not a string, an all-space value) names none. The loose readers that treat "all spaces" as "not configured" ask this one question of the value they hold. */
function nonEmptyTrimmed(value: unknown): string | undefined {
  return typeof value === 'string' ? nonEmpty(value.trim()) : undefined
}

/**
 * The verdict one root argument earns once, at the wire's boundary — before any resolver, and before
 * any door asks the seam's "is this a name" question.
 *
 * The wire delivers whatever a caller handed over (`string` at compile time only), and this narrowing
 * is what every door is spared: a `['x']`, a `{ length: 1 }`, a `42` or a `false` never reaches a
 * read, a word or an open. It settles the value in one place instead:
 *
 * - a **string** passes verbatim, empty included (`''` stays the panel's "this session's own root");
 * - a value that is **not there at all** — `undefined`, a missing key, `null` — rides on as it
 *   arrived, so every door answers it exactly as it always has: the panel doors take their unnamed
 *   fallback, the consult open keeps its refuse;
 * - everything else — arrays, plain objects, numbers, booleans, boxed anything — is refused with the
 *   one code (`root-not-string`), before a record is read, a word is run, or a session is minted.
 *   Nothing about a name's criterion is decided here: a value that passes is the string it arrived
 *   as, and every door asks the seam's one question about it.
 *
 * It lives here, below both callers, because two doors ask it: the gateway settles every endpoint's
 * argument with it, and the consult open asks it before it reaches {@link workspaceRootOf} — so an
 * **in-process** caller handing a non-string root is refused by exactly the same reading the panel's
 * call meets, instead of falling back to the calling session's workspace (a session opened on a tree
 * nobody named).
 */
export type RootArgument =
  | { readonly verdict: 'string'; readonly root: string }
  | { readonly verdict: 'absent' }
  | { readonly verdict: 'refused'; readonly detail: string }

export function rootArgumentOf(workspaceRoot: unknown): RootArgument {
  if (workspaceRoot === undefined || workspaceRoot === null) return { verdict: 'absent' }
  if (typeof workspaceRoot === 'string') return { verdict: 'string', root: workspaceRoot }
  return { verdict: 'refused', detail: rootArgumentDetailOf(workspaceRoot) }
}

/** The offending argument, as the refusal's `detail` carries it: arrays and objects rendered whole, primitives as their own words. */
function rootArgumentDetailOf(value: unknown): string {
  if (value !== null && typeof value === 'object') {
    try {
      return JSON.stringify(value) ?? String(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

/**
 * What one question's `named` settled to.
 *
 * `handed` is the half a value cannot carry: a root a door was handed is kept verbatim and nothing
 * below it is consulted, and a handed `undefined` is *that* — a root no resolver can use — rather
 * than "nobody named one". Stating the two apart is what keeps the order from falling through to the
 * session side on an argument somebody did hand over.
 */
interface NamedRoot {
  readonly handed: boolean
  readonly value: string | undefined
}

/**
 * The reading of `named`, taken once, under the fields that say which one a door means.
 *
 * `emptyNamed: 'root'` — the dispatch relay and the node opener — means "the thing I was handed is the
 * root", so **the field being present** is the whole criterion: never the value's type, and never its
 * usability. `''`, `null`, a number and an explicit `undefined` all ride verbatim into
 * {@link canonicalRootOf}, whose `realpath` refuses them. Filtering on `typeof value === 'string'` is
 * the one thing this must never do: a value that is not a string would read as "nobody named a root",
 * the order would fall through to this session's own workspace, and a call that named no usable root
 * would open a session in — and land a claim on — a tree it never named.
 *
 * The default `'unnamed'` reading — every door that was not handed its root unconditionally — is the
 * other way round: a name is a non-empty string, so anything else is not one and the order moves on to
 * `cwd` and the session side. The wire's non-strings are refused at their own boundary before any
 * door is asked (`gateway.ts`).
 *
 * `absentNamed` then splits the one value the criterion cannot treat alike: a `named` that is `null` or
 * `undefined` is a value that is not there at all, as opposed to a value that is there and is not a
 * path (`42`, `''`). See {@link WorkspaceRootQuestion.absentNamed} for the two answers — and note it
 * is asked **before** the criterion.
 *
 * The value is cast to the doors' own `string` here, once: the wire delivers whatever a caller sent,
 * and this is the single place the two part, so no door has to spell the cast or the lie.
 */
function namedRootOf(question: WorkspaceRootQuestion): NamedRoot {
  if (question.emptyNamed === 'root') {
    return { handed: 'named' in question, value: question.named as string | undefined }
  }
  if (question.named === null || question.named === undefined) {
    /* A root that is not there at all, at a door that refuses one: the throw is caught by that door
     * (the consult open) and answered as its `open-failed`. */
    if (question.absentNamed === 'refuse') {
      throw new Error(`the workspace root handed to this open is ${question.named === null ? 'null' : 'undefined'}: there is no directory in it to open at`)
    }
    return { handed: false, value: undefined }
  }
  const value = nonEmpty(question.named)
  return { handed: value !== undefined, value }
}

/** One session header, as far as this file reads one. */
type HeaderLike = { readonly cwd?: unknown }

/** The tree one session works in, as the one seam answers it. */
export interface WorkspaceRoot {
  /**
   * The root the question's order lands on, in the spelling the question carried: the root a caller
   * named, the cwd a session header holds, or the sandbox policy's root.
   */
  readonly root: string
  /**
   * The same root in the one canonical spelling, taken on demand.
   *
   * A member answering a promise rather than a second string, because the doors that only read (the
   * gateway's endpoints, the agent-facing tool) must not start paying a filesystem call for a half
   * they discard, and because one of the two readers the host asks synchronously cannot await one at
   * all.
   */
  canonicalRoot(): Promise<string>
}

/**
 * One workspace root in its canonical spelling: the `realpath` of what the caller named, or the name
 * itself when that cannot be resolved (the path does not exist yet, or the platform refuses the call)
 * — a spelling is not worth refusing an open over.
 *
 * The installed workspace layer compares the session header's `cwd` against the record it holds after
 * resolving both: macOS's `/tmp` → `/private/tmp`, a symlinked home, a Windows short (8.3) name or
 * another case are all the same workspace in different letters. Taking this once, at the entry, is
 * what keeps the queue key, the `create()` call and `meta.cwd` one spelling: a second spelling of one
 * root would otherwise queue a second line and fail its attach only after the session was minted.
 */
export async function canonicalRootOf(root: string): Promise<string> {
  try {
    return await realpath(root)
  } catch {
    return root
  }
}

/**
 * The tree the records really live in: a plain directory answers as it is, and a linked worktree's
 * checkout leads back to the main tree that holds `.superworker/` — the engine's own `projectRootOf`,
 * the function that lays the record down and reads it back.
 *
 * This is the one place this half says where the record is. The panel's record doors (`gateway.ts`),
 * the wake's record gate (`wake.ts`) and the instruction injection (`instruction-context.ts`) each
 * ask it, and the worktree case is why: the pipeline runs a node's sessions in worktrees, and such a
 * checkout carries no `.superworker/` of its own. Asked of the raw session root, a worktree session's
 * panel would read an empty workspace, its tool would never wake and its injection would carry
 * nothing — three copies of one rule is how those three drift apart.
 *
 * A root `projectRootOf` cannot read answers the root itself, so an unreadable path stays a path
 * here and the reading's own "no records" state is what says so.
 */
export function recordRootOf(root: string): string {
  return projectRootOf(undefined, root)
}

/**
 * The one question this half asks about a workspace root, and the one place its answer is settled.
 *
 * Every door asks it — the wake's step condition, the instruction injection, the gateway's endpoints,
 * the dispatch relay, the session opener and the agent-facing tool — and its knobs are the fields
 * below:
 *
 * - a door that was handed a root names it in `named`, and a named root wins over everything read off
 *   the session: which workspace a reader is looking at has nothing to do with which one the session
 *   sits in, and that is the whole point of the panel's selector;
 * - what an **empty** string in `named` is, is the door's own answer — not the seam's. The panel's
 *   endpoints read `''` as *not named* (the selector hands it back to mean "this session's own
 *   workspace"), while the dispatch relay and the node opener take the root they were handed as it
 *   came, empty included, and refuse an empty one. That difference is `emptyNamed` below; it is not a
 *   fallback order of its own and no door may spell it at its call site;
 * - what counts as a **name** in the first place has one answer here: a non-empty string. A door that
 *   needs another type to count as a name would be a second rule for one fact, and the wire's
 *   non-strings are refused at their own boundary before any door is asked (`gateway.ts`, and
 *   `emptyNamed: 'root'` for the doors handed a root unconditionally, where the field's presence is
 *   the whole of it);
 * - a door that already holds a cwd off the object in its hand passes it as `cwd`, read before any
 *   service is asked (the wake reads it off the step's own agent);
 * - a door that cannot await says `synchronous: true`, and its answer stops at the live session
 *   store: the persisted header is a disk read, and those two readers run inside a step proposal and
 *   inside a synchronous context provider;
 * - a door holding **no identity at all** — no root named, no cwd, no session to ask under — either
 *   falls through to the sandbox policy's root or answers "nothing at all", stated as `sessionless`
 *   (see {@link SynchronousWorkspaceRootQuestion}: the step condition is the one door that answers
 *   "nothing").
 *
 * The order itself, spelled once here: `named` → `cwd` → the live session's header → the persisted
 * session's header → the sandbox policy's root. The persisted header is consulted only when the live
 * store knows no such session at all: a live session whose header carries no cwd has already
 * answered, and asking the disk after it would let a stale record contradict the running session. The
 * last step is the one `sessionless` governs.
 */
export interface WorkspaceRootQuestion {
  /** The session whose root is asked for. */
  readonly sessionId?: string | undefined
  /** A root the caller was handed; see `emptyNamed` for what this door makes of it. */
  readonly named?: string | undefined
  /**
   * What an empty `named` is at this door:
   *
   * - `'unnamed'` (the default, and what the panel's endpoints answer): not a name at all, so the
   *   order moves on to `cwd` and the session side;
   * - `'root'` (the dispatch relay and the node opener): a root like any other, used as it came. An
   *   empty string is then the empty root, refused downstream by {@link canonicalRootOf}'s `realpath`.
   */
  readonly emptyNamed?: 'unnamed' | 'root'
  /**
   * What a `named` that is not there at all — `null` or `undefined`, as opposed to a value that is
   * there and is not a path (`''`, `42`) — is worth at a door reading the default `'unnamed'` way:
   *
   * - `'fall-through'` (the default, and what the panel's endpoints answer): not a name, so the order
   *   moves on to `cwd` and the session side;
   * - `'refuse'` (the consult open): the open refuses. An open handed a root it cannot even read must
   *   not quietly open a session at the calling session's workspace instead: that is a record written
   *   on a tree nobody named.
   *
   * This is an axis of its own, never a third `emptyNamed`: `'unnamed'` still treats `''` and `42` as
   * "not a name" and moves on.
   */
  readonly absentNamed?: 'fall-through' | 'refuse'
  /** A cwd the caller already holds off the object in its hand; anything but a non-empty string names nothing. */
  readonly cwd?: unknown
}

/**
 * The question in the form the two readers the host asks without awaiting a turn can take: a step's
 * tool condition and a runtime-context provider. Its answer is the plain root, and `undefined` means
 * this host cannot name a workspace at all.
 */
export interface SynchronousWorkspaceRootQuestion extends WorkspaceRootQuestion {
  readonly synchronous: true
  /**
   * What a question that names **no session at all** is worth at this door — no `sessionId`, and
   * nothing named or held (`named`/`cwd` both empty or absent). A question that does name a session
   * the store knows nothing about is not this case: it still falls through to the sandbox root.
   *
   * - `'sandbox'` (the default, and what the injection's provider answers): the order goes on to the
   *   sandbox policy's root;
   * - `'none'` (the wake's step condition): no root at all, because a step whose workspace nobody
   *   named is not a step this line can place. It is a field here rather than a guard at the call
   *   site, which would be one door carrying a fallback order of its own.
   */
  readonly sessionless?: 'sandbox' | 'none'
}

/** What the session side of the order answered: the root it could name, and the live header it read. */
interface SessionSideRoot {
  /**
   * Whether this stretch answered at all — and the answer may be a root no resolver can use. A door
   * handed `undefined` is answered `undefined`, and `root` alone cannot say that apart from "nothing
   * here answered, go on to the persisted header and the sandbox root".
   */
  readonly handed: boolean
  readonly root: string | undefined
  /** The live header, when the store knew this session — what tells "no live session" from "a live session with no cwd". */
  readonly live: HeaderLike | undefined
}

export function workspaceRootOf(ctx: Context, question: SynchronousWorkspaceRootQuestion): string | undefined
export function workspaceRootOf(ctx: Context, question: WorkspaceRootQuestion): Promise<WorkspaceRoot>
export function workspaceRootOf(
  ctx: Context,
  question: WorkspaceRootQuestion & { readonly synchronous?: true; readonly sessionless?: 'sandbox' | 'none' },
): string | undefined | Promise<WorkspaceRoot> {
  /* The two forms read the live session store differently: the asynchronous doors ask the service
   * this context provides (a host that carries none has its open refuse), while the synchronous
   * ones read it structurally (a stand-in with no session service at all is a host that knows no
   * session, not a broken one — and neither reader may throw into a step proposal or an assembly). */
  const synchronous = question.synchronous === true
  const side = sessionSideRootOf(ctx, question, synchronous)
  if (synchronous) {
    /* A handed root ends the order here, even when it is `undefined`: the door was handed that and
     * nothing below it is consulted. Nothing is asked of the sandbox root or `sessionless` on its
     * behalf — those answer for a question that named and held nothing. */
    if (side.handed) return side.root
    /* Nothing from the cwd or the live header. `sessionless` speaks only for a question that named
     * no session at all; one that named a session the store cannot place keeps falling through to
     * the sandbox root. */
    if (question.sessionless === 'none' && question.sessionId === undefined) return undefined
    return sandboxRootIfAny(ctx)
  }
  return settledRootOf(ctx, question, side)
}

/**
 * The session-side stretch of the order, shared by both forms: what the caller named, what it already
 * holds, and what the live store says. Neither of the first two costs a service call, so a door that
 * was handed a root never touches the session store at all.
 *
 * `named` is read by {@link namedRootOf}, once: a door that was handed a root skips the rest of this
 * stretch altogether — whatever the value was, since a root nobody can resolve is still the root that
 * door was handed — and a door that was not moves on to `cwd` and the session side.
 * @param structural - Whether the live store is read structurally (see {@link workspaceRootOf}).
 */
function sessionSideRootOf(ctx: Context, question: WorkspaceRootQuestion, structural: boolean): SessionSideRoot {
  const named = namedRootOf(question)
  /* The cast is the one place the doors' `string` and the wire's any-value part: a handed root is
   * kept verbatim, and the resolver refuses it downstream. Naming it here keeps every door from
   * spelling the same lie. */
  if (named.handed) return { handed: true, root: named.value as string, live: undefined }
  const spoken = nonEmpty(question.cwd)
  if (spoken !== undefined) return { handed: true, root: spoken, live: undefined }
  if (question.sessionId === undefined) return { handed: false, root: undefined, live: undefined }
  const live = structural
    ? liveHeaderIfAny(ctx, question.sessionId)
    : ctx.sessions.get(question.sessionId as SessionId)?.header
  const held = nonEmpty(live?.cwd)
  return { handed: held !== undefined, root: held, live }
}

/**
 * The asynchronous finish: the persisted header — only for a session the live store does not know —
 * and then the sandbox policy's root, read as the inject requirement it is, so a host that lost it
 * has its open refuse with that reason rather than open at an empty path.
 */
async function settledRootOf(
  ctx: Context,
  question: WorkspaceRootQuestion,
  side: SessionSideRoot,
): Promise<WorkspaceRoot> {
  /* A handed root ends the order here, `undefined` included: the door was handed that, and the
   * persisted header or the sandbox root would be answers to a question nobody asked. */
  if (side.handed) return answered(side.root as string)
  const stored = side.live === undefined ? await persistedHeaderOf(ctx, question.sessionId) : undefined
  return answered(nonEmpty(stored?.cwd) ?? ctx.sandboxPolicy.workspaceRoot)
}

/** One answer, with its canonical spelling taken on demand (see {@link WorkspaceRoot.canonicalRoot}). */
function answered(root: string): WorkspaceRoot {
  return { root, canonicalRoot: () => canonicalRootOf(root) }
}

/**
 * The header of one live session, read structurally for the two synchronous readers: the way this
 * file reads every optional service, so a host answering nothing here knows no session rather than
 * being a broken one. A session the store knows but whose header carries no cwd comes back as that
 * header — that is what keeps the persisted one from being consulted afterwards.
 */
function liveHeaderIfAny(ctx: Context, sessionId: string | undefined): HeaderLike | undefined {
  if (sessionId === undefined) return undefined
  const sessions = (ctx as unknown as { sessions?: { get?: (id: string) => unknown } }).sessions
  if (typeof sessions?.get !== 'function') return undefined
  return (sessions.get(sessionId) as { header?: HeaderLike } | undefined)?.header
}

/**
 * The persisted session's header, when this host keeps one and knows the session; nothing when it
 * keeps none. The store answers a record whose header is the same shape the live store's carries, so
 * the two read the same field — that is what makes the two sources interchangeable in the order.
 */
async function persistedHeaderOf(ctx: Context, sessionId: string | undefined): Promise<HeaderLike | undefined> {
  if (sessionId === undefined) return undefined
  const stored = (await ctx.get('sessionPersistence')?.stat(sessionId as SessionId)) as
    | { readonly header?: HeaderLike }
    | undefined
  return stored?.header
}

/**
 * The sandbox policy's root, when this host names one, for the synchronous form: `undefined` when the
 * host carries no policy at all or names an empty root, which is "this host cannot say" rather than a
 * root. The asynchronous form reads the same field as the inject requirement it is.
 */
function sandboxRootIfAny(ctx: Context): string | undefined {
  try {
    return nonEmpty(ctx.sandboxPolicy.workspaceRoot)
  } catch {
    /* A host carrying no policy cannot name a root: the two synchronous readers answer "nothing"
     * rather than failing somebody else's step or assembly. */
    return undefined
  }
}

/** One model route this host can open a session on, as the settings page offers it. */
export interface ModelRoute {
  /** The provider route the adapter registered (`provider` of `provider/model`). */
  readonly provider: string
  /** The provider's own id for the model (`model` of `provider/model`). */
  readonly model: string
  /** What the model is called in the reader's eye — the provider's own name for it, never the id. */
  readonly name: string
  /** What the provider is called: the group this route stands under. */
  readonly providerName: string
}

/** The part of DSH's LLM registry this half reads: the two list verbs, each optional so a host with neither degrades to "no routes". */
interface LlmRegistryPort {
  listProviders?(): unknown
  listModels?(provider: string): Promise<unknown>
}

/**
 * Every route this host can open a session on, read off DSH's own LLM registry.
 *
 * The registry is the one authority on what a route is: the settings page offers exactly what the
 * composer's model picker offers, from the same declaration, so a route picked here cannot be one the
 * host would refuse. That is the whole reason this is read rather than typed: a hand-written
 * `provider/model` is unvalidated until the first request of the first round fails on it.
 *
 * Both verbs are optional and each provider is read on its own: a provider whose model list refuses
 * (a missing credential, an endpoint that is down) contributes no routes and does not take the others
 * with it — the panel draws a shortlist rather than nothing.
 *
 * Fetched structurally by name like every service here. A host without a registry answers an empty
 * list, which the panel draws as "no candidates": the row still shows the route in force and still
 * takes a typed one, so nothing becomes unreachable.
 */
export async function modelRoutesOf(ctx: unknown): Promise<readonly ModelRoute[]> {
  const scan = startRouteScan(ctx)
  await scan.done
  return scan.routes()
}

/** One scan of DSH's LLM registry: the routes collected so far, whether every provider answered, and the settled promise. */
interface RouteScan {
  /** The routes collected so far, in provider order (a provider's shot is filled when it resolves). */
  routes(): readonly ModelRoute[]
  /** Whether every provider list answered; a provider that threw or answered a non-list makes it false. */
  complete(): boolean
  /** Resolves when every provider has answered or failed; never rejects. */
  readonly done: Promise<void>
}

/**
 * Start one concurrent read of the LLM registry. Both verbs are optional and each provider is read
 * on its own: a provider that refuses contributes no routes, sets the scan incomplete, and does not
 * hold the others back. The routes keep provider order (results land in the provider's own slot) so
 * a later read of the same registry still lists the same way.
 */
function startRouteScan(ctx: unknown): RouteScan {
  const held = serviceOf(ctx, 'llm') as LlmRegistryPort | undefined
  const listProviders = held?.listProviders
  const listModels = held?.listModels
  const empty = (): RouteScan => ({ routes: () => [], complete: () => false, done: Promise.resolve() })
  if (held === undefined || typeof listProviders !== 'function' || typeof listModels !== 'function') return empty()
  let providers: unknown
  try {
    providers = listProviders.call(held)
  } catch {
    return empty()
  }
  if (!Array.isArray(providers)) return empty()
  const slots: ModelRoute[][] = (providers as unknown[]).map(() => [])
  let incomplete = false
  const tasks = (providers as readonly { id?: unknown; name?: unknown }[]).map(async (entry, index) => {
    const provider = nonEmpty(entry?.id)
    if (provider === undefined) return
    const providerName = nonEmpty(entry?.name) ?? provider
    let models: unknown
    try {
      models = await listModels.call(held, provider)
    } catch {
      incomplete = true
      return
    }
    if (!Array.isArray(models)) {
      incomplete = true
      return
    }
    const out: ModelRoute[] = []
    for (const model of models as readonly { id?: unknown; name?: unknown }[]) {
      const id = nonEmpty(model?.id)
      if (id === undefined) continue
      out.push({ provider, model: id, name: nonEmpty(model?.name) ?? id, providerName })
    }
    slots[index] = out
  })
  return {
    routes: () => slots.flat(),
    complete: () => !incomplete,
    done: Promise.all(tasks).then(() => undefined),
  }
}

/** The total time a `/models` query waits for every provider list before it answers incomplete. */
export const MODELS_TOTAL_TIMEOUT_MS = 6_000

/** One model route as a `/models` answer carries it: the opaque id, its readable label, and the provider group. */
export interface ModelCatalogEntry {
  readonly id: string
  readonly label: string
  readonly group?: string
}

/** The `/models` reading: the routes this host lists, the default route, and whether every provider answered. */
export interface ModelCatalog {
  readonly defaultModel: { readonly id: string; readonly label: string } | null
  readonly models: readonly ModelCatalogEntry[]
  readonly complete: boolean
}

/**
 * The live model catalog for one `/models` query: every provider's list read concurrently under
 * one total timeout (6 s by default). A provider that throws or answers a non-list, or a query
 * that overruns the timeout, marks the answer `complete: false` while keeping what the other
 * providers already reported — a provider with no models (an empty list) is a complete answer and
 * not a failure. The default route comes from the host's current selection; its label is matched
 * from the listed routes when possible and falls back to the id itself.
 */
export async function modelCatalogOf(
  ctx: Context,
  options: { readonly timeoutMs?: number } = {},
): Promise<ModelCatalog> {
  const scan = startRouteScan(ctx)
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutMs = options.timeoutMs ?? MODELS_TOTAL_TIMEOUT_MS
  await Promise.race([
    scan.done,
    new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true
        resolve()
      }, Math.max(0, timeoutMs))
      const handle = timer as unknown as { unref?: () => void }
      if (typeof handle.unref === 'function') handle.unref()
    }),
  ])
  if (timer !== undefined) clearTimeout(timer)
  const models: ModelCatalogEntry[] = scan.routes().map((route) => ({
    id: `${route.provider}/${route.model}`,
    label: route.name,
    group: route.providerName,
  }))
  const selected = modelSelectionOf(ctx)
  const id = routeIdOf(selected?.provider, selected?.model)
  const defaultModel = id === undefined ? null : { id, label: models.find((model) => model.id === id)?.label ?? id }
  return { defaultModel, models, complete: scan.complete() && !timedOut }
}

/**
 * The same question answered in its **optional** form: the root the order lands on, or `undefined`
 * when this host cannot name one at all.
 *
 * The difference from {@link workspaceRootOf} is the direction of the "cannot say": that form refuses
 * an unreadable question (a reader inside somebody else's request may not open at nothing), while
 * this one states the absence and lets the door carry on without a root. The machine-layer (`--global`)
 * settings doors are the readers that need it: the global layer's own file lives under the person's
 * home directory and needs no workspace, so a host that cannot name one is an answer there, not a
 * failure — and the door that answers homedir in its place says so itself instead of swallowing the
 * refusal here.
 *
 * A root that resolves to the empty string is no root either: "'' is a root" is the one reading this
 * form must not hand out, since every caller treats the value as a place.
 */
export async function workspaceRootOrNoneOf(
  ctx: Context,
  question: WorkspaceRootQuestion,
): Promise<string | undefined> {
  try {
    return nonEmpty((await workspaceRootOf(ctx, question)).root)
  } catch {
    return undefined
  }
}

/** The logger a real host carries, fetched structurally; its levels fall back in the order the hosts differ: asked, warn, error, info. */
export function loggerOf(ctx: unknown): LogFace | undefined {
  const held = (ctx as { logger?: Logging } | undefined)?.logger
  if (held === undefined || held === null || typeof held !== 'object') return undefined
  return {
    write(level: LogLevel, line: string): void {
      const write = held[level] ?? held.warn ?? held.error ?? held.info
      if (write === undefined) return
      try {
        write.call(held, line)
      } catch {
        /* The logger is the composition's, not ours: one that throws must not take the line down. */
      }
    },
  }
}

/** One line through the host's logger at `level`, when it carries one; nothing happens when it does not. */
export function logLineOf(ctx: unknown, level: LogLevel, line: string): void {
  loggerOf(ctx)?.write(level, line)
}

/**
 * The folder the issue pool's weight table is read from, when this host names one.
 *
 * The table's one home is the issue plugin's own declaration, and a normal deployment reads it out of
 * the plugin folder this package ships — that is what `undefined` means here, and it is the answer on
 * every real host. A host that names a folder is read instead, and one that names `null` runs with no
 * table at all: the same reading as a folder whose issue plugin is missing, which the panel draws by
 * withholding the gauge rather than by inventing a weight. Naming one is a test's or a diagnostic's
 * move, not a deployment's.
 *
 * Read structurally like every seam here: a host carrying no such field answers "the shipped one",
 * so this never asks a real deployment to know the field exists.
 *
 * A real Cordis context **refuses** the read rather than answering `undefined`: its proxy throws
 * `cannot get property "<name>" without inject` for any name no service declares, and this one is a
 * field, never a service. That refusal is the same answer as an absent field — and it is the answer
 * every deployment gives — so it is caught here. Letting it escape would fail `apply` itself: the
 * line would not activate at all, and the panel would stand there with its shell and no reading.
 */
export function weightsFolderOf(ctx: unknown): string | null | undefined {
  let held: unknown
  try {
    held = (ctx as { weightsFolder?: unknown } | null | undefined)?.weightsFolder
  } catch {
    return undefined
  }
  return typeof held === 'string' || held === null ? held : undefined
}

/**
 * Normalize the list of disabled pluggable plugins off the line's resolved settings.
 * Unwraps a volatile reference when present and keeps only recognized plugin ids in canonical order.
 *
 * A settings object that records no list, or no settings object at all, answers the factory list: the
 * three inspections that spend the reader's tokens start uninstalled, and a host that has not read the
 * document yet must not install them by answering an empty list. A recorded empty list is the reader's
 * own answer (everything installed) and reads back as itself.
 */
export function disabledPluginsOf(config: unknown): readonly PluggablePluginId[] {
  const value = volatileFieldOf(config, PANEL_PREF_FIELDS.disabledPlugins)
  if (!Array.isArray(value)) return [...PANEL_PREF_DEFAULTS.disabledPlugins]
  const set = new Set<string>(value.filter((entry): entry is string => typeof entry === 'string'))
  return PLUGGABLE_PLUGIN_IDS.filter((id) => set.has(id))
}

/**
 * One settings field's raw value, read loosely: a schema-wrapped (volatile) field answers through
 * its own getter, a plain field as it stands, and no settings object at all answers `undefined`.
 * The unwrapping is the same three lines every loose reader below used to spell inline — one
 * reading, one place, so a new field shape lands here once.
 */
function volatileFieldOf(config: unknown, field: string): unknown {
  if (config === null || typeof config !== 'object') return undefined
  const held = (config as Record<string, unknown>)[field]
  return held !== null && typeof held === 'object' && typeof (held as { get?: unknown }).get === 'function'
    ? (held as { get: () => unknown }).get()
    : held
}

/**
 * Which harness the dispatch relay opens a cell on, read loosely off the line's resolved settings.
 * A settings object that names nothing — or a field this build does not spell — answers the
 * factory `dsh`: a routing knob that said nothing must never silently reroute the pipeline to a
 * host the reader cannot be held to. The same volatile unwrap `disabledPluginsOf` reads under:
 * a field the schema wrapped answers through its own getter.
 */
export function dispatchHostOf(config: unknown): DispatchHost {
  const value = volatileFieldOf(config, PANEL_PREF_FIELDS.dispatchHost)
  return DISPATCH_HOSTS.includes(value as DispatchHost) ? (value as DispatchHost) : PANEL_PREF_DEFAULTS.dispatchHost
}

/**
 * The host one dispatch targets: the route the dispatch itself named when it names one, else the
 * line's routing knob ({@link dispatchHostOf}). The named half keeps the relay's own guard —
 * `undefined` is unnamed and any other value answers `.length` — so a `null` past the executor
 * contract still refuses the dispatch with its own TypeError, exactly as the relay's inline always
 * did: converging it on {@link nonEmpty} would turn that refusal into a silent fallback, an
 * observable change this spelling declines to make. The named route travels verbatim (the cast
 * states what the old inline already did: an unknown word is this answer's business, and the
 * relay's word check below is what refuses it).
 */
export function dispatchTargetHostOf(host: string | undefined, config: unknown): DispatchHost {
  return host !== undefined && host.length > 0 ? (host as DispatchHost) : dispatchHostOf(config)
}

/**
 * Whether the inbound local door is wanted, read loosely off the line's resolved settings the way
 * {@link dispatchHostOf} reads its knob. The switch is a boolean and the factory is open, so an
 * explicit `false` closes the listener while a missing or unreadable field falls back to the
 * factory `true` — only a boolean is read, never a truthy non-boolean.
 */
export function inboundDoorEnabledOf(config: unknown): boolean {
  const value = volatileFieldOf(config, PANEL_PREF_FIELDS.inboundDoor)
  return typeof value === 'boolean' ? value : PANEL_PREF_DEFAULTS.inboundDoor
}

/**
 * Whether an external open through the inbound door must name a model of its own, read loosely off
 * the line's resolved settings the way {@link inboundDoorEnabledOf} reads its knob.
 *
 * The factory is **on**: a request that names no model would otherwise spend this host's quota on
 * whichever default model happens to be configured, and letting an external caller do that is a
 * decision only the person who pays for it should make. A missing or unreadable value falls back to
 * the factory `true`; only an explicit `false` lets an unnamed open through. The door's own switch
 * is independent, and this one only decides what an open through it may omit.
 */
export function requireExplicitModelOf(config: unknown): boolean {
  const value = volatileFieldOf(config, PANEL_PREF_FIELDS.requireExplicitModel)
  return typeof value === 'boolean' ? value : PANEL_PREF_DEFAULTS.requireExplicitModel
}

/**
 * The profile this host booted, read loosely off the host's own profile context. The name labels
 * the door's discovery file, so the sidecar reading it can say which profile of this machine the
 * sessions it opens will land in. A host that carries no profile context (a headless composition,
 * a stand-in) — or one that refuses the read the way a real context refuses an undeclared name —
 * answers the deployment-neutral `default`: a missing label must not stop the door, and `default`
 * is what a deployment that never named a profile is.
 */
export const DEFAULT_PROFILE_NAME = 'default'

export function profileNameOf(ctx: Context): string {
  let held: unknown
  try {
    held = serviceOf(ctx, 'profileContext')
  } catch {
    return DEFAULT_PROFILE_NAME
  }
  return nonEmptyTrimmed((held as { name?: unknown } | undefined)?.name) ?? DEFAULT_PROFILE_NAME
}

/**
 * The command that may pull the Antigravity app back up when a call finds no alive hub, read
 * loosely off the line's resolved settings the same way {@link dispatchHostOf} reads its knob: the
 * volatile unwrap first, then a string that survives trimming. Anything else — no settings object,
 * a field this build does not spell, a non-string, an all-space value — is "not configured", and
 * the adapter keeps its plain offline refusal. `undefined` is the one answer, so the caller's
 * spread can leave the option out whole.
 */
export function antigravityLaunchCommandOf(config: unknown): string | undefined {
  return nonEmptyTrimmed(volatileFieldOf(config, PANEL_PREF_FIELDS.antigravityLaunchCommand))
}

/**
 * What a dispatch does when the Antigravity preflight reads a `commandExecutionPolicy` that needs
 * a manual approval, read loosely off the line's resolved settings the way {@link dispatchHostOf}
 * reads its knob: the volatile unwrap first, then a word the value set spells. Anything else — no
 * settings object, a field this build does not spell, an unknown word — answers the factory
 * `warn`: a document this build cannot read must never choose the strict refusal on its own.
 */
export function antigravityApprovalHandlingOf(config: unknown): AntigravityApprovalHandling {
  const value = volatileFieldOf(config, PANEL_PREF_FIELDS.antigravityApprovalHandling)
  return ANTIGRAVITY_APPROVAL_HANDLINGS.includes(value as AntigravityApprovalHandling)
    ? (value as AntigravityApprovalHandling)
    : PANEL_PREF_DEFAULTS.antigravityApprovalHandling
}

/**
 * Subscribe to changes on a volatile settings field when the host wraps it with `.subscribe(...)`.
 * Returns `undefined` when the field is not subscribable.
 */
export function subscribeVolatile(
  config: unknown,
  field: keyof typeof PANEL_PREF_FIELDS,
  listener: () => void,
): (() => void) | undefined {
  if (config === null || typeof config !== 'object') return undefined
  const held = (config as Record<string, unknown>)[PANEL_PREF_FIELDS[field]]
  if (held === null || typeof held !== 'object') return undefined
  const subscribe = (held as { subscribe?: unknown }).subscribe
  if (typeof subscribe !== 'function') return undefined
  const off = (subscribe as (fn: () => void) => unknown).call(held, listener)
  return typeof off === 'function' ? (off as () => void) : undefined
}

/** The event surface, when this host carries one; a stand-in without `on` takes no listeners and the callers answer as if unsubscribed. */
export function busOf(ctx: Context): BusFace | undefined {
  const on = (ctx as unknown as { on?: unknown }).on
  if (typeof on !== 'function') return undefined
  return {
    on(event: string, listener: (...args: never[]) => unknown): unknown {
      return (on as (event: string, listener: (...args: never[]) => unknown) => unknown).call(ctx, event, listener)
    },
  }
}

/** The lifecycle seam this line's undos hang on, bound to the context that owns it; absent on a stand-in, which keeps its listeners unowned. */
export function effectOf(ctx: unknown): EffectFace | undefined {
  const effect = (ctx as { effect?: unknown } | undefined)?.effect
  if (typeof effect !== 'function') return undefined
  return (make, label) => (effect as EffectFace).call(ctx, make, label)
}

/** An error's own words, or its string form: the one spelling of "say what was refused" in this half. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
