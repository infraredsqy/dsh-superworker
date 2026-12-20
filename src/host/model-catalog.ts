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
 * The read runs under the same total timeout a `/models` query takes ({@link MODELS_TOTAL_TIMEOUT_MS}):
 * a provider whose list never comes back answers at the deadline with whatever the others reported
 * already, instead of holding every settings door that carries routes open forever — the same bound
 * {@link modelCatalogOf} takes, and the same one the roster's own model fetch spells.
 *
 * Fetched structurally by name like every service here. A host without a registry answers an empty
 * list, which the panel draws as "no candidates": the row still shows the route in force and still
 * takes a typed one, so nothing becomes unreachable.
 */
export async function modelRoutesOf(ctx: unknown, options: { readonly timeoutMs?: number } = {}): Promise<readonly ModelRoute[]> {
  const timeoutMs = options.timeoutMs ?? MODELS_TOTAL_TIMEOUT_MS
  return (await scanUnderDeadline(ctx, timeoutMs)).routes
}

/**
 * One registry scan raced against its deadline: whatever the providers reported by then is the
 * answer, and a deadline that fired (or a provider that refused) marks the answer incomplete. The
 * scan itself is never cancelled — its slots keep filling for anyone still holding it — so a slow
 * answer is late rather than lost, while every caller of this helper is bounded now.
 */
async function scanUnderDeadline(ctx: unknown, timeoutMs: number): Promise<{ routes: readonly ModelRoute[]; complete: boolean }> {
  const scan = startRouteScan(ctx)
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
  const timeoutMs = options.timeoutMs ?? MODELS_TOTAL_TIMEOUT_MS
  const { routes, complete } = await scanUnderDeadline(ctx, timeoutMs)
  const models: ModelCatalogEntry[] = routes.map((route) => ({
    id: `${route.provider}/${route.model}`,
    label: route.name,
    group: route.providerName,
  }))
  const selected = modelSelectionOf(ctx)
  const id = routeIdOf(selected?.provider, selected?.model)
  const defaultModel = id === undefined ? null : { id, label: models.find((model) => model.id === id)?.label ?? id }
  return { defaultModel, models, complete }
}
