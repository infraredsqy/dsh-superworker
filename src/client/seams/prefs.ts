/**
 * The panel's own preferences: the layer between a settings document and the few values the panel
 * reads.
 *
 * The preferences that travel with the settings document (schema in `src/host/config.ts`) live
 * here: the pinned row, the guide memory and the host switches. The reader's place in the panel is
 * browser-tab memory instead (`view-memory.ts`), never a settings value. This file reads the
 * section into the values the panel wants and writes a change as the single atomic action the
 * settings service accepts. A bad read is treated the same as no record: the panel stands on the
 * factory defaults.
 */
import type { WordKey } from '../locales/index.ts'
import { createStore, sameList, upstreamBinding } from '../shared/store.ts'
import { pinnedOrder } from '../shared/tabs.ts'
import {
  CONFIG_WIDTH_MAX,
  CONFIG_WIDTH_MIN,
  CORE_GUIDE_ID,
  CORE_GUIDE_VERSION,
  DISPATCH_HOSTS,
  MAP_LENS_BASES,
  MAP_STYLE_MODES,
  NODE_MODES,
  OVERVIEW_MODES,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
  PLUGGABLE_PLUGIN_IDS,
  UPDATE_CHANNELS,
} from '../../host/settings-fields.ts'
import type { DispatchHost, MapStyle, NodeMode, OverviewMode, PluggablePluginId, UpdateChannel } from '../../host/settings-fields.ts'
import { VIEW_IDS, disabledViewsOf, type ViewId } from '../shared/view-rows.ts'

/**
 * The map's base lens, under the name the drawing half reads it by: the model layer's own
 * `LensBase` (`model/lens.ts`), re-exported rather than restated — one definition, so the two can
 * never drift apart without the compiler noticing.
 */
export type { LensBase } from '../../model/index.ts'
export type { DispatchHost, MapStyle, NodeMode, OverviewMode, PluggablePluginId, UpdateChannel, ViewId }
export { CORE_GUIDE_ID, CORE_GUIDE_VERSION, MAP_LENS_BASES, MAP_STYLE_MODES, NODE_MODES, OVERVIEW_MODES, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS, UPDATE_CHANNELS, VIEW_IDS, disabledViewsOf }
export { AUX_VIEW_IDS, TAB_VIEW_IDS } from '../shared/view-rows.ts'
export { CONFIG_WIDTH_DEFAULT, CONFIG_WIDTH_MAX, CONFIG_WIDTH_MIN } from '../../host/settings-fields.ts'
/**
 * Which settings-document field the panel writes back to; the names are the document's keys.
 *
 * View state is deliberately absent: it is remembered per browser tab and has no settings path.
 */
export type PrefField =
  | typeof PANEL_PREF_FIELDS.pinnedTabs
  | typeof PANEL_PREF_FIELDS.disabledPlugins
  | typeof PANEL_PREF_FIELDS.guideVersions
  | typeof PANEL_PREF_FIELDS.mapStyle
  | typeof PANEL_PREF_FIELDS.inboundDoor
  | typeof PANEL_PREF_FIELDS.requireExplicitModel
  | typeof PANEL_PREF_FIELDS.checkUpdates
  | typeof PANEL_PREF_FIELDS.updateChannel
  | typeof PANEL_PREF_FIELDS.updateDismissedVersion

/**
 * The settings column's width, read into its bounds: the one clamp both the browser-tab memory and
 * the dragged width share. A stored or dragged number may name any number — rounding and the two
 * ends land here, so the column never draws wider than the schema's own word.
 */
export function clampConfigWidth(px: number): number {
  return Math.round(Math.min(CONFIG_WIDTH_MAX, Math.max(CONFIG_WIDTH_MIN, px)))
}

/** What each of the six views is called, as a key rather than as a word: the tab row renders it
 * through the translator when it draws, so the word can change language without the row knowing. */
export const VIEW_WORDS: Readonly<Record<ViewId, WordKey>> = {
  overview: 'view.overview',
  nodes: 'view.nodes',
  wins: 'view.wins',
  notes: 'view.notes',
  issue: 'view.issue',
  spark: 'view.spark',
  config: 'view.config',
}

export interface PanelPrefs {
  /** The views standing in the tab row, in the reader's own order; the three anchors are always among them. */
  readonly pinned: readonly ViewId[]
  /** Which look the map's drawing wears: the flow skin, or the plain one without it. */
  readonly mapStyle: MapStyle
  /** Whether the host carries the constraints in force into every session step as runtime context. */
  readonly injectInstructions: boolean
  /** Pluggable superworker plugins disabled by the user. */
  readonly disabledPlugins: readonly PluggablePluginId[]
  /** Legacy v1 quick-start flag; retained for read-only migration into `guideVersions`. */
  readonly guideSeen: boolean
  /** Per-guide seen versions keyed by guide id (`core`, or future plugin ids). */
  readonly guideVersions: Readonly<Record<string, number>>
  /** Whether the inbound local door is enabled for cross-host interop. */
  readonly inboundDoor: boolean
  /** Whether an external open through the inbound door must name a model of its own. */
  readonly requireExplicitModel: boolean
  /**
   * Where this host's dispatch relay opens a cell when no line or node names a harness: the
   * machine-layer switch the relay itself reads (`dispatchHostOf`). Read-only here — the plan
   * side of the panel's host readings, never a panel write; the write road is the machine
   * settings' own row.
   */
  readonly dispatchHost: DispatchHost
  /** Whether the panel checks DSH's plugin manager for newer versions of this bundle. */
  readonly checkUpdates: boolean
  /** Which stability tier the update indicator tracks. */
  readonly updateChannel: UpdateChannel
  /** The update version the reader dismissed, or `null` when nothing is dismissed. */
  readonly updateDismissedVersion: string | null
}

export const DEFAULT_PREFS: PanelPrefs = {
  pinned: PANEL_PREF_DEFAULTS.pinnedTabs,
  mapStyle: PANEL_PREF_DEFAULTS.mapStyle,
  injectInstructions: PANEL_PREF_DEFAULTS.injectInstructions,
  disabledPlugins: PANEL_PREF_DEFAULTS.disabledPlugins,
  guideSeen: PANEL_PREF_DEFAULTS.guideSeen,
  guideVersions: PANEL_PREF_DEFAULTS.guideVersions,
  inboundDoor: PANEL_PREF_DEFAULTS.inboundDoor,
  requireExplicitModel: PANEL_PREF_DEFAULTS.requireExplicitModel,
  dispatchHost: PANEL_PREF_DEFAULTS.dispatchHost,
  checkUpdates: PANEL_PREF_DEFAULTS.checkUpdates,
  updateChannel: PANEL_PREF_DEFAULTS.updateChannel,
  updateDismissedVersion: null,
}

function parseGuideVersions(raw: unknown): Readonly<Record<string, number>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return DEFAULT_PREFS.guideVersions
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
      out[key] = value
    }
  }
  return out
}

/**
 * Effective seen version for one guide (`core` or a plugin id).
 * Falls back to `1` for `core` when the legacy `guideSeen` boolean is `true`.
 */
export function guideVersionOf(prefs: Pick<PanelPrefs, 'guideSeen' | 'guideVersions'>, id: string): number {
  const recorded = prefs.guideVersions[id]
  if (typeof recorded === 'number' && Number.isInteger(recorded) && recorded >= 0) return recorded
  if (id === CORE_GUIDE_ID && prefs.guideSeen) return 1
  return 0
}

/**
 * Read this section of the settings document into the values the panel wants.
 *
 * A field that cannot be understood falls back to the factory default on its own; the rest read as
 * usual. The settings document is written elsewhere: it may hold words left by older versions, or
 * nothing at all.
 * @param section - The section; its shape is not guaranteed.
 */
export function prefsFromSection(section: unknown): PanelPrefs {
  const held = (typeof section === 'object' && section !== null ? section : {}) as Readonly<Record<string, unknown>>
  const inject = held[PANEL_PREF_FIELDS.injectInstructions]
  const rawDisabled = held[PANEL_PREF_FIELDS.disabledPlugins]
  /* A document that records a list is read as that list, an empty one included (the reader installed
   * everything). A document with nothing recorded there falls back to the factory list, the way every
   * other field falls back to its factory value: the three inspections that spend the reader's tokens
   * start uninstalled, and a panel must not install them by reading a document that says nothing. */
  const recordedDisabled: readonly string[] = Array.isArray(rawDisabled)
    ? rawDisabled.filter((entry): entry is string => typeof entry === 'string')
    : DEFAULT_PREFS.disabledPlugins
  const disabledSet = new Set<string>(recordedDisabled)
  const disabledPlugins = PLUGGABLE_PLUGIN_IDS.filter((id) => disabledSet.has(id))
  return {
    pinned: pinnedOrder(held[PANEL_PREF_FIELDS.pinnedTabs]),
    /* The map's look: a document that names nothing yet, or names a word this build cannot spell,
     * draws the factory flow skin — the look the design drew is the one a reader meets first. */
    mapStyle: MAP_STYLE_MODES.includes(held[PANEL_PREF_FIELDS.mapStyle] as MapStyle)
      ? (held[PANEL_PREF_FIELDS.mapStyle] as MapStyle)
      : DEFAULT_PREFS.mapStyle,
    /* The one field whose default is "on": a workspace that holds standing constraints carries them
     * without anyone visiting this page first, so an unreadable value reads as on. */
    injectInstructions: typeof inject === 'boolean' ? inject : DEFAULT_PREFS.injectInstructions,
    disabledPlugins,
    guideSeen: held[PANEL_PREF_FIELDS.guideSeen] === true,
    guideVersions: parseGuideVersions(held[PANEL_PREF_FIELDS.guideVersions]),
    inboundDoor: typeof held[PANEL_PREF_FIELDS.inboundDoor] === 'boolean'
      ? (held[PANEL_PREF_FIELDS.inboundDoor] as boolean)
      : DEFAULT_PREFS.inboundDoor,
    requireExplicitModel: typeof held[PANEL_PREF_FIELDS.requireExplicitModel] === 'boolean'
      ? (held[PANEL_PREF_FIELDS.requireExplicitModel] as boolean)
      : DEFAULT_PREFS.requireExplicitModel,
    /* The relay's own switch, read under its own gate: a word this schema does not spell falls
       back to the factory, the same way the relay's loose reader reads it. */
    dispatchHost: DISPATCH_HOSTS.includes(held[PANEL_PREF_FIELDS.dispatchHost] as DispatchHost)
      ? (held[PANEL_PREF_FIELDS.dispatchHost] as DispatchHost)
      : DEFAULT_PREFS.dispatchHost,
    checkUpdates: typeof held[PANEL_PREF_FIELDS.checkUpdates] === 'boolean'
      ? (held[PANEL_PREF_FIELDS.checkUpdates] as boolean)
      : DEFAULT_PREFS.checkUpdates,
    updateChannel: UPDATE_CHANNELS.includes(held[PANEL_PREF_FIELDS.updateChannel] as UpdateChannel)
      ? (held[PANEL_PREF_FIELDS.updateChannel] as UpdateChannel)
      : DEFAULT_PREFS.updateChannel,
    /* An empty string or any non-string reads as "nothing dismissed": the field is memory, and a
     * word this build cannot understand must not suppress an update notice. */
    updateDismissedVersion: typeof held[PANEL_PREF_FIELDS.updateDismissedVersion] === 'string'
      && (held[PANEL_PREF_FIELDS.updateDismissedVersion] as string).length > 0
      ? (held[PANEL_PREF_FIELDS.updateDismissedVersion] as string)
      : DEFAULT_PREFS.updateDismissedVersion,
  }
}

/** The single atomic action the settings service accepts: one `set` on a top-level path. */
export interface PrefsWriteOp {
  readonly op: 'set'
  readonly path: readonly string[]
  readonly value: unknown
}

/**
 * Write one change as the atomic action the settings service accepts.
 *
 * The path has a single segment, because every field in this section sits at the top level —
 * the settings service decides by path whether a field is accepted, and one segment more or less
 * lands nowhere.
 */
export function prefsWriteOp(field: PrefField, value: unknown): PrefsWriteOp {
  return { op: 'set', path: [field], value }
}

/** The reading of this section of a settings document; this is the shape the settings form hands over. */
export interface PrefsFormSnapshot {
  /** `loading` / `ready` / `unavailable`, the settings form's own words. */
  readonly status?: string | undefined
  readonly value?: unknown
  /** The namespace's revision number: carried along on write as the credential. */
  readonly revision?: number | undefined
  readonly writable?: boolean | undefined
}

export interface PrefsForm {
  getSnapshot(): PrefsFormSnapshot
  subscribe(listener: () => void): () => void
  mutate(ops: readonly PrefsWriteOp[], revision?: number): Promise<boolean>
}

/**
 * The reading the panel consumes.
 *
 * `prefs` only becomes a new object when a value truly changed: `useSyncExternalStore` compares it
 * against the previous one, and if every read fabricated a fresh object the panel would redraw
 * forever.
 */
export interface PrefsSnapshot {
  readonly prefs: PanelPrefs
  /**
   * The settings form's own word, with one reading the panel depends on: `loading` is the only state
   * that promises an answer is still on its way, `ready` is a document that states one, and
   * `unavailable` is a port with no document to read at all — no form was ever attached (the host has
   * no settings service), or the form that did attach is not readable.
   *
   * That distinction is what the quick start asks: a `loading` document is waited for, while an
   * `unavailable` one is a seat with nothing to consult — its silence may not be read as an answer.
   * "A form has not arrived yet" is a phase of its own and rides beside this word (`settled`): the
   * status alone cannot tell a form that is late from one that will never come, so the assembly says
   * which it is. */
  readonly status: 'loading' | 'ready' | 'unavailable'
  /**
   * Whether the settings assembly has settled: a form is attached (its own word is the document's,
   * whatever that word is) or the wiring has taken its one look and found no settings service to
   * attach. An unsettled port is a seat where a document may still be on its way; a caller that
   * acts on "there is no document" (the quick start's automatic open) waits for this fact, so a
   * form that arrives a beat after the first screen cannot make the answer flip under it.
   *
   * "The wiring took its look" is one round of service waiting, not a wait with no end: a form not
   * on the owner after that round is not a form this host serves, so the port settles on "no
   * document" rather than staying "a document may still arrive" forever — a settingsless host's
   * first run must still open the quick start.
   */
  readonly settled: boolean
  readonly revision: number | undefined
  /**
   * Whether the settings form accepts a change. It is the panel's answer to "can this seat remember
   * anything": a document that states an answer but refuses a new one keeps the reader's answer on
   * the screen alone.
   */
  readonly writable: boolean
  /**
   * Whether the last write this panel made was refused and did not land; back to `false` after a
   * successful write, or once the form is taken away.
   *
   * A rejected settings form only returns `false` and swallows the reason — and the panel's
   * `void store.write(…)` call sites drop that `false` too, so the control silently snaps back.
   * This field is the road that forbids that silence. It is a fact rather than a sentence: which
   * words say it is the panel's business, because the language is the reader's.
   *
   * Swapping one form for another keeps it: no write landed in between, so the reader still has not
   * seen that change saved, and the new form's reading says nothing about it.
   */
  readonly refused: boolean
}

export interface PrefsSource {
  subscribe(listener: () => void): () => void
  getSnapshot(): PrefsSnapshot
  /** Hand one change over; gives `false` when no settings service sits on this port, never throws. */
  write(field: PrefField, value: unknown): Promise<boolean>
}

/** Attachable once the settings service arrives: the panel has a readable port from the first frame. */
export interface PrefsStore extends PrefsSource {
  /** Attach (or swap out) the settings form; `null` means this one is taken away. */
  attach(form: PrefsForm | null): () => void
  /**
   * Say that the settings assembly has settled: the form is attached, or the wiring found nothing it
   * could attach. Before this call the port is "a document may still arrive" — see `settled`.
   */
  settle(): void
}

const UNAVAILABLE: PrefsSnapshot = Object.freeze({
  prefs: DEFAULT_PREFS,
  status: 'unavailable',
  settled: false,
  revision: undefined,
  writable: false,
  refused: false,
})

function sameSnapshot(left: PrefsSnapshot, right: PrefsSnapshot): boolean {
  return left.status === right.status
    && left.settled === right.settled
    && left.revision === right.revision
    && left.writable === right.writable
    && left.refused === right.refused
    && samePrefs(left.prefs, right.prefs)
}

/** Whether the panel's values say the same thing, key by key over `DEFAULT_PREFS`' own key set: a
 * preference added there joins the comparison on its own, with no hand-written field list. List
 * values compare item by item rather than by reference — every read of a settings document
 * fabricates a fresh list, and a reference comparison would find every read different, the
 * redraw-forever case this comparison exists to forbid.
 */
function sameRecord(left: Readonly<Record<string, unknown>>, right: Readonly<Record<string, unknown>>): boolean {
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  for (const key of keys) {
    if (left[key] !== right[key]) return false
  }
  return true
}

function samePrefs(left: PanelPrefs, right: PanelPrefs): boolean {
  for (const key of Object.keys(DEFAULT_PREFS) as readonly (keyof PanelPrefs)[]) {
    const before = left[key]
    const after = right[key]
    if (Array.isArray(before) && Array.isArray(after)) {
      if (!sameList(before, after)) return false
      continue
    }
    if (typeof before === 'object' && before !== null && typeof after === 'object' && after !== null) {
      if (!sameRecord(before as Readonly<Record<string, unknown>>, after as Readonly<Record<string, unknown>>)) return false
      continue
    }
    if (before !== after) return false
  }
  return true
}

/**
 * The port itself.
 *
 * It stands first (on the factory defaults) and mounts once the settings service arrives: the panel
 * need not wait for anyone to start drawing, and the moment settings arrive, subscribers get a
 * fresh reading on the spot.
 */
export function createPrefsSource(): PrefsStore {
  const store = createStore<PrefsSnapshot>(UNAVAILABLE, sameSnapshot)
  const binding = upstreamBinding()
  let form: PrefsForm | null = null
  /** Whether the settings assembly has said its say (see `PrefsSnapshot.settled`). */
  let settled = false

  /** Mark whether the last write landed; a successful write or a form swap takes it back. */
  const setRefused = (refused: boolean): void => {
    if (store.getSnapshot().refused === refused) return
    store.put({ ...store.getSnapshot(), refused })
  }

  /** Fold the form's current reading into this port's reading; leave subscribers alone when nothing changed. */
  const derive = (): void => {
    let next: PrefsSnapshot = UNAVAILABLE
    if (form !== null) {
      try {
        const held = form.getSnapshot()
        next = {
          prefs: prefsFromSection(held.value),
          status: held.status === 'ready' ? 'ready' : held.status === 'loading' ? 'loading' : 'unavailable',
          /* A form is attached: the assembly has settled by definition, whatever its word is. */
          settled: true,
          revision: typeof held.revision === 'number' ? held.revision : undefined,
          writable: held.writable === true,
          /* This fold reads the document itself, so "the last write did not land" stays until a write truly succeeds. */
          refused: store.getSnapshot().refused,
        }
      } catch (error) {
        /* The form is attached but cannot be read: a document that answers nothing, not a document
         * that may still arrive — the assembly has settled all the same. */
        next = { ...UNAVAILABLE, settled: true }
      }
    } else if (settled) {
      next = { ...UNAVAILABLE, settled: true }
    }
    store.put(next)
  }

  const detach = (): void => {
    binding.detach(() => {
      form = null
    })
  }

  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    settle() {
      if (settled) return
      settled = true
      derive()
    },
    attach(next) {
      detach()
      if (next === null) {
        derive()
        return () => undefined
      }
      form = next
      binding.bind(() => next.subscribe(derive))
      derive()
      return () => {
        if (form === next) detach()
      }
    },
    write(field, value) {
      const held = form
      if (held === null) return Promise.resolve(false)
      const ops = [prefsWriteOp(field, value)]
      const settle = (accepted: boolean): boolean => {
        setRefused(!accepted)
        return accepted
      }
      /** The retry after a refusal: drop the revision fence and let the controller take the latest one itself. */
      const again = (): Promise<boolean> => {
        try {
          return Promise.resolve(held.mutate(ops)).then(
            (accepted) => settle(accepted === true),
            () => settle(false),
          )
        } catch (error) {
          return Promise.resolve(settle(false))
        }
      }
      try {
        /* The first attempt carries the revision read earlier. A second write in the same round trip
         * still sees the pre-landing number, so the host refuses it on that fence; drop the fence and
         * go again. If this attempt is refused too, `settle` puts the sentence into the reading. */
        return Promise.resolve(held.mutate(ops, store.getSnapshot().revision)).then(
          (accepted) => (accepted === true ? settle(true) : again()),
          () => again(),
        )
      } catch (error) {
        return again()
      }
    },
  }
}

/** What the panel reads while the settings service has never arrived: factory defaults, all writes refused. */
export const DEFAULT_SOURCE: PrefsSource = createPrefsSource()
