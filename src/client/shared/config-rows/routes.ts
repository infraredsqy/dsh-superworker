/**
 * How a route cell (`model` / `*_model`) reads: the host-keyed maps, the bound selections, which
 * host a route row writes, and whether the row's value is stated on the layer being edited.
 */
import type { PanelHost } from '../../views/notice.tsx'
import type { ConfigEntry } from '../../../host/project-config.ts'
import { LOCAL_HOST } from './row-words.ts'
import { configText, overriddenOn, sourceOfHost, unstated } from './readings.ts'
import type { ConfigRow } from './rows.ts'
import type { ConfigScope } from './scope.ts'
/**
 * One layer's `model` cell as a host-keyed map.
 *
 * The engine stores a route per host — a route is a word only the host that serves it can read — and
 * prints that map as a table. The older one-word shape is read too: before routes were keyed, one word
 * stood for "the model" whole, and the engine still resolves such a word for the driving host alone.
 * The panel draws that same meaning.
 */
export function routeMapOf(entry: ConfigEntry | undefined, localHost: string = LOCAL_HOST): Readonly<Record<string, string>> {
  const held = entry?.value
  if (held === null || held === undefined) return {}
  if (typeof held === 'string') {
    /* The legacy one-word shape: the driving host's route, which is what the engine reads it as too.
     * The engine's old dash spelling for "nobody said anything" is not a route, so it names no host. */
    if (held.length === 0 || unstated(held)) return {}
    return { [localHost]: held }
  }
  if (typeof held !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [host, route] of Object.entries(held as Record<string, unknown>)) {
    if (typeof route === 'string' && route.length > 0) out[host] = route
    else if (route !== null && typeof route === 'object') {
      /* The bound entry (`{model, effort}`) reads as its model half here: every caller of this
       * map asks "which model does this host open on", and an effort bound beside it never
       * changes that answer — the effort has its own reader below. */
      const model = (route as { model?: unknown }).model
      if (typeof model === 'string' && model.length > 0) out[host] = model
    }
  }
  return out
}

/**
 * The host knob paired with a route knob: top-level `model` pairs with `host`, and plugin-owned
 * `*_model` pairs with the matching `*_host`.
 */
export function hostKeyOfModelKey(modelKey: string): string {
  if (modelKey === 'model') return 'host'
  if (modelKey.endsWith('_model')) return `${modelKey.slice(0, -'_model'.length)}_host`
  return 'host'
}

/** Whether a host knob currently states a concrete target host (non-empty and not the engine dash). */
export function hasConfiguredHost(
  entries: Readonly<Record<string, ConfigEntry>>,
  hostKey: string,
): boolean {
  const held = configText(entries[hostKey])
  return held.length > 0 && !unstated(held)
}

/** The host whose route a `model` (or `*_model`) row writes: the paired `*_host` when stated, else this harness. */
export function modelHostOf(
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  localHost: string = LOCAL_HOST,
  modelKey: string = 'model',
): string {
  if (modelKey === 'model' && scope === 'project') return localHost
  const held = configText(entries[hostKeyOfModelKey(modelKey)])
  return held.length === 0 || unstated(held) ? localHost : held
}

/** The route one host holds in a `model` cell, or the empty word when the cell names it not at all. */
export function routeOfHost(entry: ConfigEntry | undefined, host: string, localHost: string = LOCAL_HOST): string {
  return routeMapOf(entry, localHost)[host] ?? ''
}

/**
 * The `model` value this host's route should be written as: **this host's entry alone**, in the
 * engine's JSON spelling.
 *
 * Only the one entry, deliberately. The engine lays a written map onto the layer's *own* cell host by
 * host, so an entry this layer already stated for another host survives, and an entry it never
 * stated keeps following the layer below. Sending the whole map back — which is what the row's
 * reading happens to hold, since a reading is the merged chain — would copy every inherited entry
 * onto this layer, and the layer would stop following a project whose routes change later. That is
 * the same "an extra write nobody meant" trap, one layer over.
 */
export function withRouteOfHost(host: string, route: string): string {
  return JSON.stringify({ [host]: route })
}

/**
 * One host's bound selection: the model, and the thinking effort when one is stated beside it.
 * The engine binds the pair per host and never carries an effort across a model change, so the
 * reading hands both back together — a caller that shows "model at level" or writes "model plus
 * level" asks here, never at the bare-route map.
 */
export interface RouteSelection {
  readonly model: string
  readonly effort?: string
}

/** One layer's `model` cell as a host-keyed map of bound selections, the way {@link routeMapOf} reads the bare routes. */
export function selectionMapOf(entry: ConfigEntry | undefined, localHost: string = LOCAL_HOST): Readonly<Record<string, RouteSelection>> {
  const held = entry?.value
  if (held === null || held === undefined) return {}
  if (typeof held === 'string') {
    if (held.length === 0 || unstated(held)) return {}
    return { [localHost]: { model: held } }
  }
  if (typeof held !== 'object') return {}
  const out: Record<string, RouteSelection> = {}
  for (const [host, route] of Object.entries(held as Record<string, unknown>)) {
    if (typeof route === 'string') {
      if (route.length > 0) out[host] = { model: route }
      continue
    }
    if (route === null || typeof route !== 'object') continue
    const model = (route as { model?: unknown }).model
    if (typeof model !== 'string' || model.length === 0) continue
    const effort = (route as { effort?: unknown }).effort
    out[host] = typeof effort === 'string' && effort.trim().length > 0 ? { model, effort } : { model }
  }
  return out
}

/** One host's bound selection in a `model` cell, or `null` when the cell names that host not at all. */
export function selectionOfHost(entry: ConfigEntry | undefined, host: string, localHost: string = LOCAL_HOST): RouteSelection | null {
  return selectionMapOf(entry, localHost)[host] ?? null
}

/**
 * The `model` value a bound selection writes as: **this host's entry alone**, model and effort
 * one landed entry. Writing the bare route stays the "model at its own default effort" spelling
 * ({@link withRouteOfHost}); this one states the level beside it.
 */
export function withSelectionOfHost(host: string, model: string, effort?: string): string {
  return JSON.stringify({
    [host]: typeof effort === 'string' && effort.trim().length > 0 ? { model, effort } : { model },
  })
}

/**
 * Whether this page may offer a route picker at all: only for the host this panel itself runs on.
 * Another harness's routes are a vocabulary this host does not serve, and a panel that listed them
 * would be guessing at another product's model catalog — so that host's entry is a typed word instead.
 */
export function routesOfferableFor(host: string, localHost: string = LOCAL_HOST): boolean {
  return host === localHost
}

/**
 * Whether a `model` row is overridden **for one host** on the page's own layer: that host's entry is
 * stated on the layer the page edits, and not inherited from below.
 *
 * The plain {@link overriddenOn} question — "is this row's value from this page's layer" — is the
 * wrong one for a host-keyed cell. The layer may hold entries for other hosts while stating nothing
 * about this one, and a reset offered there would drop every entry at once (it takes the whole cell
 * off). Asking per host is what makes the row's own reset mean "this host goes back to following the
 * layer below", which is the only promise that button can keep.
 */
export function routeStatedOn(
  entry: ConfigEntry | undefined,
  scope: ConfigScope,
  host: string,
  globalEntry?: ConfigEntry | undefined,
  localHost: string = LOCAL_HOST,
): boolean {
  if (entry === undefined) return false
  /* The question is per host, so the answer is read per host: this host's entry must be the one the
   * page's own layer stated. Asking the cell's single `layer` word instead would credit this host with
   * a layer that spoke about a different host — the layer tag is the narrowest layer that said
   * anything, not the layer that said *this*. */
  const stated = sourceOfHost(entry, host, localHost)
  const expected = scope === 'node' ? 'node' : scope === 'line' ? 'cycle' : 'project'
  if (stated !== expected) return false
  const held = selectionOfHost(entry, host, localHost)
  if (held === null) return false
  /* The project page's own global rule (`overriddenOn`): an entry identical to the machine layer's is
   * the machine's word showing through, not this project's, and it carries no reset. Identical is the
   * bound pair whole — model and effort together: a bare route and the same model bound to a level
   * pick different levels in force, and only a difference of choice carries the row's reset. */
  if (scope === 'project' && globalEntry !== undefined) {
    const machine = selectionOfHost(globalEntry, host, localHost)
    if (machine !== null && machine.model === held.model && machine.effort === held.effort) return false
  }
  return true
}

/**
 * Whether one drawn row's value lives on the layer the page edits: the plain
 * {@link overriddenOn} question for most rows, the per-host {@link routeStatedOn} question for the
 * `model` kind. One answer per row, so the row's own drawing and the surfaces that count custom
 * rows (the node filter's verdicts) can never grow apart.
 */
export function rowStatedOn(
  row: ConfigRow,
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  host: PanelHost = LOCAL_HOST,
  globalEntry?: ConfigEntry | undefined,
): boolean {
  if (row.kind !== 'model') return overriddenOn(entries[row.key], scope, globalEntry)
  return routeStatedOn(entries[row.key], scope, modelHostOf(entries, scope, host, row.key), globalEntry, host)
}
