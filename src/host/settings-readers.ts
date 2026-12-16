/**
 * The line's resolved settings, read the loose way: one spelling per knob for the readers that
 * must survive a hand-edited or older document without taking the line down.
 *
 * Each reader takes the resolved settings object as it arrives, unwraps a schema-wrapped
 * (volatile) field through its own getter, and falls back to the field's factory value when the
 * value is missing, unreadable, or outside the set this build spells. A plugin's switch or a
 * routing knob must never be chosen by an accident of a malformed document.
 *
 * The volatile subscription is here too: the same wrapped field answers '.subscribe(...)', so a
 * live flip reaches its listener without a restart.
 */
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
import { nonEmptyTrimmed } from './seams.ts'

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
