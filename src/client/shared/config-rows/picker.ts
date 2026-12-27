/**
 * The model catalogue's reading side: the host's flat route list folded into the picker groups,
 * the thinking-effort levels a folded model carries, and the term filter the open list judges
 * its rows with.
 */
import type { ModelRoute } from '../../../host/model-catalog.ts'
import type { Translate } from '../../seams/locale.ts'
import type { WordKey } from '../../locales/index.ts'
import { withRouteOfHost, withSelectionOfHost, type RouteSelection } from './routes.ts'
/**
 * The effort suffixes the level-split hosts spell onto one base model's ids (`hydrogen-high`).
 * The folding is this panel's own interface reading — the record keeps the full id, and only
 * the picker folds the variants back into one entry with a level list.
 */
export const MODEL_EFFORT_SUFFIXES: readonly string[] = ['minimal', 'low', 'medium', 'high', 'xhigh']

/** One route id parsed as a level variant of a base model: the base id, and the level word the id carries. */
export function effortVariantOf(modelId: string): { readonly base: string; readonly effort: string } | null {
  const at = modelId.lastIndexOf('-')
  if (at <= 0) return null
  const effort = modelId.slice(at + 1).toLowerCase()
  return MODEL_EFFORT_SUFFIXES.includes(effort) ? { base: modelId.slice(0, at), effort } : null
}

/** One thinking-effort level a folded model offers: the level word, and the full route value the pick lands. */
export interface PickerLevel {
  readonly effort: string
  readonly value: string
}

/** One model entry the picker draws: a plain catalogue route, or the folded base of the level variants beside it. */
export interface PickerModel {
  /** The route value a plain model writes; on a folded model, its bare base route when the host lists one. */
  readonly value: string
  readonly name: string
  /** The levels the registry states for a plain route, in its own order; absent when it states none. */
  readonly efforts?: readonly string[]
  /** The level a plain model opens at when none is named; meaningful beside `efforts`. */
  readonly defaultEffort?: string
  /** The folded level variants, in the effort table's own order; present only on a folded model. */
  readonly levels?: readonly PickerLevel[]
  /** The bare base route beside the variants, when the host lists one: the level-free answer. */
  readonly defaultValue?: string
}

/** One provider's picker entries, in the host's own order — {@link routeGroupsOf}'s shape with the folding grown on. */
export interface PickerGroup {
  readonly provider: string
  readonly name: string
  readonly models: readonly PickerModel[]
}

/** The canonical order of the known level words; an unknown word ranks after every known one. */
function effortRankOf(effort: string): number {
  const at = MODEL_EFFORT_SUFFIXES.indexOf(effort)
  return at === -1 ? MODEL_EFFORT_SUFFIXES.length : at
}

/** Strip a trailing effort tag (`(High)`, `(Extra High)`, ` High`, `-high`) from a variant's display name. */
const PAREN_EFFORT_TAIL = /\s*\((?:minimal|low|medium|high|xhigh|extra\s+high)\)\s*$/iu

function strippedVariantName(name: string, effort: string): string | null {
  const withoutParen = name.replace(PAREN_EFFORT_TAIL, '').trim()
  if (withoutParen.length > 0 && withoutParen !== name.trim()) return withoutParen
  if (name.length > effort.length && name.toLowerCase().endsWith(effort)) {
    const head = name.slice(0, name.length - effort.length).replace(/[\s-]+$/u, '')
    if (head.length > 0) return head
  }
  return null
}

/** The folded entry's display name: the bare base route's own name, else a variant's name with the level word stripped, else the base id. */
function foldedNameOf(bare: ModelRoute | undefined, variants: readonly { readonly route: ModelRoute; readonly effort: string }[], base: string): string {
  if (bare !== undefined) return bare.name
  for (const { route, effort } of variants) {
    const stripped = strippedVariantName(route.name, effort)
    if (stripped !== null) return stripped
  }
  return base
}

/** The route written when choosing a folded model directly: bare default if offered, else `medium`, else the first variant. */
export function defaultRouteOfFolded(model: PickerModel): string {
  if (model.defaultValue !== undefined) return model.defaultValue
  const levels = model.levels
  if (levels !== undefined && levels.length > 0) {
    const medium = levels.find((level) => level.effort === 'medium')
    if (medium !== undefined) return medium.value
    return levels[0]?.value ?? model.value
  }
  return model.value
}

/** One provider's routes, folded: level-variant ids of one base collapse into a single entry carrying their levels. A lone suffix id with no bare base beside it and no sibling variant stays a plain entry — a name that merely ends in a level word is not proof of a fold. */
function pickerModelsOf(routes: readonly ModelRoute[]): readonly PickerModel[] {
  const pools = new Map<string, { bare?: ModelRoute; variants: { route: ModelRoute; effort: string }[] }>()
  for (const route of routes) {
    // A providerless catalog supplies opaque native IDs and separate effort metadata.
    if (!route.provider) continue
    const parsed = effortVariantOf(route.model)
    if (parsed === null) continue
    const pool = pools.get(parsed.base) ?? { variants: [] }
    pools.set(parsed.base, pool)
    pool.variants.push({ route, effort: parsed.effort })
  }
  for (const route of routes) {
    if (effortVariantOf(route.model) !== null) continue
    const pool = pools.get(route.model)
    if (pool !== undefined && pool.bare === undefined) pool.bare = route
  }
  const rawNames = new Map<string, string>()
  const nonTieredNames = new Set<string>()
  const bareRoutes = new Set<ModelRoute>()
  for (const [base, pool] of pools) {
    if (pool.variants.length < 2 && (pool.variants.length < 1 || pool.bare === undefined)) continue
    const rawName = foldedNameOf(pool.bare, pool.variants, base)
    rawNames.set(base, rawName)
    if (pool.bare !== undefined) bareRoutes.add(pool.bare)
    if (!base.toLowerCase().endsWith('-tiered')) nonTieredNames.add(rawName)
  }
  for (const route of routes) {
    if (effortVariantOf(route.model) !== null || bareRoutes.has(route)) continue
    nonTieredNames.add(route.name)
  }
  const folded = new Map<ModelRoute, PickerModel>()
  const consumed = new Set<ModelRoute>()
  for (const [base, pool] of pools) {
    const rawName = rawNames.get(base)
    if (rawName === undefined) continue
    const levels = pool.variants
      .slice()
      .sort((left, right) => effortRankOf(left.effort) - effortRankOf(right.effort))
      .map(({ route, effort }) => ({ effort, value: `${route.provider}/${route.model}` }))
    const bareValue = pool.bare !== undefined ? `${pool.bare.provider}/${pool.bare.model}` : undefined
    const anchor = pool.bare ?? pool.variants[0]?.route
    if (anchor === undefined) continue
    for (const { route } of pool.variants) consumed.add(route)
    if (pool.bare !== undefined) consumed.add(pool.bare)
    /* Distinguish a `-tiered` pool whose stripped label collides with a regular pool in the same provider. */
    const name = base.toLowerCase().endsWith('-tiered') && nonTieredNames.has(rawName)
      ? `${rawName} (Tiered)`
      : rawName
    folded.set(anchor, {
      value: bareValue ?? levels[0]?.value ?? '',
      name,
      ...(bareValue !== undefined ? { defaultValue: bareValue } : {}),
      levels,
    })
  }
  const out: PickerModel[] = []
  for (const route of routes) {
    const held = folded.get(route)
    if (held !== undefined) {
      out.push(held)
      continue
    }
    if (consumed.has(route)) continue
    out.push({
      value: route.provider ? `${route.provider}/${route.model}` : route.model,
      name: route.name,
      ...(route.efforts === undefined ? {} : { efforts: route.efforts }),
      ...(route.defaultEffort === undefined ? {} : { defaultEffort: route.defaultEffort }),
    })
  }
  return out
}

/** The host's flat route list, folded into the groups the picker draws: the host's own order, providers and models alike. */
export function pickerGroupsOf(routes: readonly ModelRoute[]): readonly PickerGroup[] {
  const groups: { provider: string; name: string; routes: ModelRoute[] }[] = []
  const at = new Map<string, number>()
  for (const route of routes) {
    const index = at.get(route.provider)
    if (index === undefined) {
      at.set(route.provider, groups.length)
      groups.push({ provider: route.provider, name: route.providerName, routes: [route] })
      continue
    }
    const held = groups[index]
    if (held !== undefined) held.routes.push(route)
  }
  return groups.map((group) => ({ provider: group.provider, name: group.name, models: pickerModelsOf(group.routes) }))
}

/** The picker entry one held route value names, with the folded level it carries when the value names a variant. */
export interface PickerHit {
  readonly model: PickerModel
  /** The folded level the value names; `null` when it names a plain route or a folded model's bare default. */
  readonly level: PickerLevel | null
}

/** Which picker entry one route value lands on: a plain model by its value, a folded one by its bare default or one of its levels. */
export function findPickerModel(groups: readonly PickerGroup[], value: string): PickerHit | null {
  if (value.length === 0) return null
  for (const group of groups) {
    for (const model of group.models) {
      if (model.levels === undefined) {
        if (model.value === value) return { model, level: null }
        continue
      }
      if (model.defaultValue === value) return { model, level: null }
      const level = model.levels.find((one) => one.value === value)
      if (level !== undefined) return { model, level }
    }
  }
  return null
}

/** One option of a model's level list: the model's own default, or one stated level — each carrying the entry value its pick lands. */
export interface EffortOption {
  readonly kind: 'default' | 'level'
  /** The level word, absent on the default option. */
  readonly effort?: string
  /** The entry value picking this option writes for the host, as the write road takes it. */
  readonly write: string
}

/**
 * The thinking-effort row's own reading, grown from the held selection and the picker entry it
 * names: `open` when the model's levels are known and more than one answer exists (the folded
 * variants, or a registry list with more than one level), `unsupported` when a concrete model
 * names none, `follow-default` when the chain names no model at all. An out-of-catalogue route
 * is a concrete model whose levels nobody stated — `unsupported`, never an invented list.
 */
export type EffortReading =
  | {
    readonly kind: 'open'
    readonly options: readonly EffortOption[]
    /** The option in force; `null` when the chain states a level nobody listed — nothing wears the check then. */
    readonly current: EffortOption | null
    /** The raw default level word the registry states, when no explicit level is bound; display-only. */
    readonly defaultSaid?: string | undefined
  }
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'follow-default' }

/** The effort row's reading for one host's held selection: the options its list draws, and which one is in force. */
export function effortReadingOf(
  selection: RouteSelection | null,
  found: PickerHit | null,
  host: string,
): EffortReading {
  if (selection === null) return { kind: 'follow-default' }
  if (found === null) return { kind: 'unsupported' }
  const model = found.model
  if (model.levels !== undefined) {
    const options: EffortOption[] = []
    if (model.defaultValue !== undefined) options.push({ kind: 'default', write: withRouteOfHost(host, model.defaultValue) })
    for (const level of model.levels) options.push({ kind: 'level', effort: level.effort, write: withRouteOfHost(host, level.value) })
    const level = found.level
    const current = level !== null
      ? options.find((option) => option.kind === 'level' && option.effort === level.effort) ?? null
      : model.defaultValue !== undefined && selection.model === model.defaultValue
        ? options[0] ?? null
        : null
    return { kind: 'open', options, current }
  }
  const efforts = model.efforts ?? []
  if (efforts.length < 2) return { kind: 'unsupported' }
  const options: EffortOption[] = [
    { kind: 'default', write: withRouteOfHost(host, selection.model) },
    ...efforts.map((effort) => ({ kind: 'level' as const, effort, write: withSelectionOfHost(host, selection.model, effort) })),
  ]
  const current = selection.effort === undefined
    ? options[0] ?? null
    : options.find((option) => option.kind === 'level' && option.effort === selection.effort) ?? null
  return { kind: 'open', options, current, ...(model.defaultEffort === undefined ? {} : { defaultSaid: model.defaultEffort }) }
}

/** The level words this panel says in the reader's language; a word out of the records that the table does not know prints as it stands. */
const EFFORT_WORD_KEYS: Readonly<Record<string, WordKey>> = {
  low: 'config.effort.word.low',
  medium: 'config.effort.word.medium',
  high: 'config.effort.word.high',
  xhigh: 'config.effort.word.xhigh',
  minimal: 'config.effort.word.minimal',
}

/** One level word, in the reader's language: the table's entry when it states one, the record's own word otherwise. */
export function localizedEffortWord(t: Translate, effort: string): string {
  const key = EFFORT_WORD_KEYS[effort.toLowerCase()]
  return key === undefined ? effort : t(key)
}

/**
 * Which rows a model-list term keeps, in the list's own order: an empty term keeps everything,
 * and a term survives a row when the model's name, its route value, or its provider group
 * carries it. Pure, so the open list and the tests judge the same arithmetic.
 */
export function routeMatches(
  rows: ReadonlyArray<{ readonly name: string; readonly value: string | null; readonly group: string | null }>,
  term: string,
): number[] {
  const folded = term.trim().toLowerCase()
  const hits: number[] = []
  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at]
    if (row === undefined) continue
    if (folded.length === 0) hits.push(at)
    else if (row.name.toLowerCase().includes(folded) || (row.value !== null && row.value.toLowerCase().includes(folded))
      || (row.group !== null && row.group.toLowerCase().includes(folded))) hits.push(at)
  }
  return hits
}
