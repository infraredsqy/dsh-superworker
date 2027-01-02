/**
 * The model catalog: every route this host can open a session on, read off DSH's own LLM
 * registry, and the '/models' answer built from it.
 *
 * The registry is the one authority on what a route is: the settings page offers exactly what the
 * composer's model picker offers, from the same declaration, so a route picked here cannot be one
 * the host would refuse. A host without a registry answers no routes, which the panel draws as
 * "no candidates" — the row still shows the route in force and still takes a typed one, so nothing
 * becomes unreachable.
 *
 * Both registry verbs are optional and each provider is read on its own: a provider whose model
 * list refuses (a missing credential, an endpoint that is down) contributes no routes and does
 * not take the others with it. The '/models' query reads every provider concurrently under one
 * total timeout, keeping what answered and marking the answer incomplete.
 *
 * Each route's reasoning levels are the registry's own precise metadata too: every listed route
 * lands the moment its provider's list answers, and one exact-route resolve per model then fills
 * the levels in place, each resolve on its own short leash inside the same total budget — a model
 * whose resolve refuses, never comes back, or lags past that budget still lists, without levels,
 * and never holds its provider's other models or the query itself. The levels and the adapter's
 * default are DSH's own statement about the model; nothing here names a level on its own.
 */
import type { Context } from '@deepseek-ai/cordis'
import { modelSelectionOf, nonEmpty, routeIdOf, serviceOf } from './seams.ts'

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
  /**
   * The reasoning levels this model serves, as the registry's precise metadata names them; absent
   * when the host states none (or this one model's resolve never answered) — a caller that
   * configured an effort is judged by no list, the lenient reading.
   */
  readonly efforts?: readonly string[]
  /** The level this model opens at when none is named; meaningful beside `efforts`, judged by no one when absent. */
  readonly defaultEffort?: string
}

/** The part of DSH's LLM registry this half reads: the two list verbs, each optional so a host with neither degrades to "no routes", and the precise-metadata resolve so the routes carry their reasoning levels when the host states them. */
interface LlmRegistryPort {
  listProviders?(): unknown
  listModels?(provider: string): Promise<unknown>
  resolveModelInfo?(provider: string, model: string, signal?: AbortSignal): Promise<unknown>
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
 * The read runs under the same total timeout a `/models` query takes ({@link MODELS_TOTAL_TIMEOUT_MS}):
 * a provider whose list never comes back answers at the deadline with whatever the others reported
 * already, instead of holding every settings door that carries routes open forever — the same bound
 * {@link modelCatalogOf} takes, and the same one the roster's own model fetch spells.
 *
 * Fetched structurally by name like every service here. A host without a registry answers an empty
 * list, which the panel draws as "no candidates": the row still shows the route in force and still
 * takes a typed one, so nothing becomes unreachable.
 */
export async function modelRoutesOf(
  ctx: unknown,
  options: { readonly timeoutMs?: number; readonly resolveTimeoutMs?: number } = {},
): Promise<readonly ModelRoute[]> {
  const timeoutMs = options.timeoutMs ?? MODELS_TOTAL_TIMEOUT_MS
  return (await scanUnderDeadline(ctx, timeoutMs, options.resolveTimeoutMs ?? MODEL_RESOLVE_TIMEOUT_MS)).routes
}

/**
 * One registry scan raced against its deadline: whatever the providers reported by then is the
 * answer, and a deadline that fired (or a provider that refused) marks the answer incomplete. The
 * scan itself is never cancelled — its slots keep filling for anyone still holding it — so a slow
 * answer is late rather than lost, while every caller of this helper is bounded now.
 */
async function scanUnderDeadline(
  ctx: unknown,
  timeoutMs: number,
  resolveTimeoutMs: number,
): Promise<{ routes: readonly ModelRoute[]; complete: boolean }> {
  const scan = startRouteScan(ctx, resolveTimeoutMs)
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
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
  return { routes: scan.routes(), complete: scan.complete() && !timedOut }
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
 * a later read of the same registry still lists the same way. A provider's every listed route lands
 * in its slot the moment its list answers, the resolves filling the levels in place afterwards, so
 * the scan reads whole at any instant of the budget.
 */
function startRouteScan(ctx: unknown, resolveTimeoutMs: number): RouteScan {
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
    /* Every listed route lands in the provider's slot the moment its list answers; the resolves
     * then fill each route's levels in place as they settle. A resolve that lags past the query's
     * total budget costs its model the levels only — the provider's whole listing stays in the
     * answer at every instant of the scan. */
    const out: ModelRoute[] = (models as readonly { id?: unknown; name?: unknown }[])
      .map((model) => {
        const id = nonEmpty(model?.id)
        return id === undefined
          ? undefined
          : { provider, model: id, name: nonEmpty(model?.name) ?? id, providerName }
      })
      .filter((route): route is ModelRoute => route !== undefined)
    slots[index] = out
    await Promise.all(out.map(async (route, at) => {
      out[at] = { ...route, ...await reasoningLevelsOf(held, provider, route.model, resolveTimeoutMs) }
    }))
  })
  return {
    routes: () => slots.flat(),
    complete: () => !incomplete,
    done: Promise.all(tasks).then(() => undefined),
  }
}

/** The one model's own resolve leash: a resolve that never comes back costs its model its levels, not the provider's other models their slot — the query's own total deadline stays the outside bound. */
const MODEL_RESOLVE_TIMEOUT_MS = 2_000

/**
 * One model's reasoning levels, off the registry's exact-route resolve: the level words and the
 * adapter's default, both only when the host actually states them. The resolve is the third,
 * optional verb — a registry without it answers no levels at all, the same graceful "the host
 * states none" every reader takes the lenient way; a resolve that refuses or outlives its leash
 * answers the same for that one model alone, aborting the signal passed to it on timeout.
 */
async function reasoningLevelsOf(
  held: LlmRegistryPort,
  provider: string,
  model: string,
  resolveTimeoutMs: number,
): Promise<{ efforts?: readonly string[]; defaultEffort?: string }> {
  const resolve = held.resolveModelInfo
  if (typeof resolve !== 'function') return {}
  const controller = new AbortController()
  let resolved: unknown
  let leash: ReturnType<typeof setTimeout> | undefined
  try {
    resolved = await Promise.race([
      resolve.call(held, provider, model, controller.signal),
      new Promise<void>((resolveAtDeadline) => {
        leash = setTimeout(() => {
          controller.abort()
          resolveAtDeadline()
        }, resolveTimeoutMs)
        const handle = leash as unknown as { unref?: () => void }
        if (typeof handle.unref === 'function') handle.unref()
      }),
    ])
  } catch {
    return {}
  } finally {
    /* The leash is put down the moment the race settles — resolve first or deadline first — the
     * same hygiene the total deadline's own timer takes. */
    if (leash !== undefined) clearTimeout(leash)
  }
  return reasoningOf(resolved)
}

/**
 * The reasoning cell of one resolved model, read structurally: `efforts` carries the level words
 * in the registry's own order (least to greatest), `defaultEffort` the adapter's default — each
 * only when the metadata really states it, so a model the host serves without levels stays
 * without them here too.
 */
function reasoningOf(resolved: unknown): { efforts?: readonly string[]; defaultEffort?: string } {
  if (resolved === null || typeof resolved !== 'object') return {}
  const reasoning = (resolved as { reasoning?: unknown }).reasoning
  if (reasoning === null || typeof reasoning !== 'object') return {}
  const held = reasoning as { efforts?: unknown; defaultEffort?: unknown }
  const efforts = Array.isArray(held.efforts)
    ? (held.efforts as unknown[]).map((effort) => nonEmpty((effort as { id?: unknown } | undefined)?.id)).filter(
        (word): word is string => word !== undefined,
      )
    : []
  const defaultEffort = nonEmpty(held.defaultEffort)
  return {
    ...(efforts.length > 0 ? { efforts } : {}),
    ...(defaultEffort === undefined ? {} : { defaultEffort }),
  }
}

/** The total time a `/models` query waits for every provider list before it answers incomplete. */
export const MODELS_TOTAL_TIMEOUT_MS = 6_000

/** One model route as a `/models` answer carries it: the opaque id, its readable label, the provider group, and the route's reasoning levels when the host states them. */
export interface ModelCatalogEntry {
  readonly id: string
  readonly label: string
  readonly group?: string
  /** The reasoning levels this model serves, as the registry's precise metadata names them; absent when the host states none. */
  readonly efforts?: readonly string[]
  /** The level this model opens at when none is named; meaningful beside `efforts`, judged by no one when absent. */
  readonly defaultEffort?: string
}

/** The `/models` reading: the routes this host lists, the default route with its own levels, and whether every provider answered. */
export interface ModelCatalog {
  readonly defaultModel: {
    readonly id: string
    readonly label: string
    /** The levels the default model serves; absent when the host states none for it. */
    readonly efforts?: readonly string[]
    /** The level this default opens at: the deployment's own named effort when it states one, else the model's adapter default; absent when neither is stated. */
    readonly defaultEffort?: string
  } | null
  readonly models: readonly ModelCatalogEntry[]
  readonly complete: boolean
}

/**
 * The live model catalog for one `/models` query: every provider's list read concurrently under
 * one total timeout (6 s by default), each model's reasoning levels resolved in place inside that
 * same budget on its own short leash. A provider that throws or answers a non-list, or a query
 * that overruns the timeout, marks the answer `complete: false` while keeping every route that was
 * listed — a provider with no models (an empty list) is a complete answer and not a failure, and
 * one model whose precise metadata never answered only loses its own levels.
 * The default route comes from the host's current selection — model and effort together, the way
 * the deployment's picker wrote them; its label is matched from the listed routes when possible
 * and falls back to the id itself.
 */
export async function modelCatalogOf(
  ctx: Context,
  options: { readonly timeoutMs?: number; readonly resolveTimeoutMs?: number } = {},
): Promise<ModelCatalog> {
  const timeoutMs = options.timeoutMs ?? MODELS_TOTAL_TIMEOUT_MS
  const { routes, complete } = await scanUnderDeadline(ctx, timeoutMs, options.resolveTimeoutMs ?? MODEL_RESOLVE_TIMEOUT_MS)
  const models: ModelCatalogEntry[] = routes.map((route) => ({
    id: `${route.provider}/${route.model}`,
    label: route.name,
    group: route.providerName,
    ...(route.efforts === undefined ? {} : { efforts: route.efforts }),
    ...(route.defaultEffort === undefined ? {} : { defaultEffort: route.defaultEffort }),
  }))
  const selected = modelSelectionOf(ctx)
  const id = routeIdOf(selected?.provider, selected?.model)
  if (id === undefined) return { defaultModel: null, models, complete }
  const route = routes.find((one) => one.provider === selected?.provider && one.model === selected?.model)
  const deploymentEffort = nonEmpty(selected?.reasoningEffort)
  const defaultEffort = deploymentEffort ?? route?.defaultEffort
  return {
    defaultModel: {
      id,
      label: models.find((model) => model.id === id)?.label ?? id,
      ...(route?.efforts === undefined ? {} : { efforts: route.efforts }),
      ...(defaultEffort === undefined ? {} : { defaultEffort }),
    },
    models,
    complete,
  }
}
