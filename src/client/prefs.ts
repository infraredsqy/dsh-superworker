/**
 * The panel's own preferences: the layer between a settings document and the few values the panel
 * reads.
 *
 * Everything the panel remembers lives in the Host's settings document (schema in
 * `src/host/config.ts`). This file reads that section into the values the panel wants and writes a
 * change as the single atomic action the settings service accepts. A bad read is treated the same
 * as no record: the panel stands on the factory defaults.
 */
import type { WordKey } from './locales/index.ts'
import { createStore, sameList, upstreamBinding } from './store.ts'
import { pinnedOrder } from './tabs.ts'
import {
  CONFIG_WIDTH_MAX,
  CONFIG_WIDTH_MIN,
  CORE_GUIDE_ID,
  CORE_GUIDE_VERSION,
  MAP_LENS_BASES,
  NODE_MODES,
  OVERVIEW_MODES,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
  PLUGGABLE_PLUGIN_IDS,
  VIEW_IDS,
  disabledViewsOf,
} from '../host/settings-fields.ts'
import type { MapLens, NodeMode, OverviewMode, PluggablePluginId, ViewId } from '../host/settings-fields.ts'

/** The map's base lens, under the name the drawing half reads it by. */
export type LensBase = MapLens
export type { NodeMode, OverviewMode, PluggablePluginId, ViewId }
export { CORE_GUIDE_ID, CORE_GUIDE_VERSION, NODE_MODES, OVERVIEW_MODES, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS, VIEW_IDS, disabledViewsOf }
export { AUX_VIEW_IDS, TAB_VIEW_IDS, CONFIG_WIDTH_DEFAULT, CONFIG_WIDTH_MAX, CONFIG_WIDTH_MIN } from '../host/settings-fields.ts'
/** Which settings-document field the panel writes back to; the names are the document's keys. */
export type PrefField = (typeof PANEL_PREF_FIELDS)[keyof typeof PANEL_PREF_FIELDS]

/**
 * The settings column's width, read into its bounds: the one clamp both readers of the dragged
 * width share. A hand-edited document may name any number — rounding and the two ends land here,
 * so the column never draws wider than the schema's own word.
 */
export function clampConfigWidth(px: number): number {
  return Math.round(Math.min(CONFIG_WIDTH_MAX, Math.max(CONFIG_WIDTH_MIN, px)))
}

/** What each of the six views is called, as a key rather than as a word: the tab row renders it
 * through the translator when it draws, so the word can change language without the row knowing. */
export const VIEW_WORDS: Readonly<Record<ViewId, WordKey>> = {
  overview: 'view.overview',
  nodes: 'view.nodes',
  notes: 'view.notes',
  issue: 'view.issue',
  spark: 'view.spark',
  config: 'view.config',
}

/**
 * The views this panel used to offer as tabs of their own, and where each one lives now.
 *
 * The map and the list are one page's two drawings. An old settings document still names one of
 * them as the tab it was left on, and reading that word as "no view at all" would land a reader on
 * the overview for a pick they did make — so the word is mapped to the page, and its mode rides
 * along: they land where they left off, drawn the way they were reading.
 *
 * The achievements page is the other kind of old word: a page of its own, with no drawing to pick,
 * that is now the overview's second drawing. A document left on it states no drawing of its own, so
 * the word it does carry is the only fact about where the reader was — `page` says so, and the
 * landing it names leads the stored `nodeMode` rather than being overruled by a drawing the reader
 * never picked for that word. A word that named a drawing says the same thing twice instead, and
 * there the field is the newer fact.
 */
interface LegacyTab {
  readonly tab: ViewId
  readonly mode: NodeMode
  /** Whether the word named a whole page rather than one of the overview's drawings. */
  readonly page: boolean
}

const LEGACY_TABS: Readonly<Record<string, LegacyTab>> = {
  map: { tab: 'nodes', mode: 'map', page: false },
  detail: { tab: 'nodes', mode: 'detail', page: false },
  milestones: { tab: 'nodes', mode: 'milestones', page: true },
}

export interface PanelPrefs {
  /** Which view the panel lands on when shown: the one it was last left on, or the overview when nothing is recorded yet. */
  readonly tab: ViewId
  /** The views standing in the tab row, in the reader's own order; the three anchors are always among them. */
  readonly pinned: readonly ViewId[]
  /** Which of the overview's three drawings stands in front: the map, the past, or the list. */
  readonly nodeMode: NodeMode
  /** The map's base lens with no line picked: the recent work, or the record whole. */
  readonly mapLens: LensBase
  /** How the overview's stage is drawn: the feed whole, or one line per step. */
  readonly overviewMode: OverviewMode
  /** Whether the instructions view folds archived entries back into their sections: the pane's band writes it. */
  readonly archived: boolean
  /** Whether the issues view also puts the three handled states back on the page: the pane's band writes it. */
  readonly otherStates: boolean
  /** Whether the spark view also puts the sparks that were turned into work or set aside back on the page: the pane's band writes it. */
  readonly closedSparks: boolean
  /** Whether the host carries the constraints in force into every session step as runtime context. */
  readonly injectInstructions: boolean
  /** Pluggable superworker plugins disabled by the user. */
  readonly disabledPlugins: readonly PluggablePluginId[]
  /** Legacy v1 quick-start flag; retained for read-only migration into `guideVersions`. */
  readonly guideSeen: boolean
  /** Per-guide seen versions keyed by guide id (`core`, or future plugin ids). */
  readonly guideVersions: Readonly<Record<string, number>>
  /** The settings column's width in px: where the reader last dragged its edge. */
  readonly configWidth: number
}

export const DEFAULT_PREFS: PanelPrefs = {
  tab: PANEL_PREF_DEFAULTS.lastTab,
  pinned: PANEL_PREF_DEFAULTS.pinnedTabs,
  nodeMode: PANEL_PREF_DEFAULTS.nodeMode,
  mapLens: PANEL_PREF_DEFAULTS.mapLens,
  overviewMode: PANEL_PREF_DEFAULTS.overviewMode,
  archived: PANEL_PREF_DEFAULTS.showArchived,
  otherStates: PANEL_PREF_DEFAULTS.showOtherStates,
  closedSparks: PANEL_PREF_DEFAULTS.showClosedSparks,
  injectInstructions: PANEL_PREF_DEFAULTS.injectInstructions,
  disabledPlugins: PANEL_PREF_DEFAULTS.disabledPlugins,
  guideSeen: PANEL_PREF_DEFAULTS.guideSeen,
  guideVersions: PANEL_PREF_DEFAULTS.guideVersions,
  configWidth: PANEL_PREF_DEFAULTS.configWidth,
}

/** Parse a `guideVersions` object defensively, keeping only finite non-negative integer values. */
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
  const rawTab = held[PANEL_PREF_FIELDS.lastTab]
  const legacy = typeof rawTab === 'string' ? LEGACY_TABS[rawTab] : undefined
  const mode = held[PANEL_PREF_FIELDS.nodeMode]
  const draw = held[PANEL_PREF_FIELDS.overviewMode]
  const lens = held[PANEL_PREF_FIELDS.mapLens]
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
  const drawn = NODE_MODES.includes(mode as NodeMode) ? (mode as NodeMode) : null
  return {
    tab: VIEW_IDS.includes(rawTab as ViewId) ? (rawTab as ViewId) : (legacy?.tab ?? DEFAULT_PREFS.tab),
    pinned: pinnedOrder(held[PANEL_PREF_FIELDS.pinnedTabs]),
    nodeMode: legacy?.page === true
      ? legacy.mode
      : (drawn ?? legacy?.mode ?? DEFAULT_PREFS.nodeMode),
    mapLens: MAP_LENS_BASES.includes(lens as LensBase) ? (lens as LensBase) : DEFAULT_PREFS.mapLens,
    overviewMode: OVERVIEW_MODES.includes(draw as OverviewMode) ? (draw as OverviewMode) : DEFAULT_PREFS.overviewMode,
    archived: held[PANEL_PREF_FIELDS.showArchived] === true,
    otherStates: held[PANEL_PREF_FIELDS.showOtherStates] === true,
    closedSparks: held[PANEL_PREF_FIELDS.showClosedSparks] === true,
    /* The one field whose default is "on": a workspace that holds standing constraints carries them
     * without anyone visiting this page first, so an unreadable value reads as on. */
    injectInstructions: typeof inject === 'boolean' ? inject : DEFAULT_PREFS.injectInstructions,
    disabledPlugins,
    /* Read strictly: only a recorded `true` says the reader saw the legacy v1 quick start. */
    guideSeen: held[PANEL_PREF_FIELDS.guideSeen] === true,
    guideVersions: parseGuideVersions(held[PANEL_PREF_FIELDS.guideVersions]),
    /* The schema carries any number through on purpose, so the bounds land here: a hand-edited
     * document that names a value off the column's floor or ceiling reads as the nearest end. */
    configWidth: typeof held[PANEL_PREF_FIELDS.configWidth] === 'number'
      && Number.isFinite(held[PANEL_PREF_FIELDS.configWidth])
      ? clampConfigWidth(held[PANEL_PREF_FIELDS.configWidth] as number)
      : DEFAULT_PREFS.configWidth,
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
   * Whether the settings assembly has settled: either a form is attached (its own word is the
   * document's, whatever that word is) or the wiring has taken its one look and found no settings
   * service to attach. An unsettled port is a seat where a document may still be on its way — not the
   * same fact as one that will never arrive, which is what `default` used to read both as. A caller that acts
   * on "there is no document" (the quick start's automatic open) waits for this fact, so a form that
   * arrives a beat after the first screen cannot make the answer flip under it.
   *
   * "The wiring took its look" is one round of service waiting, not a wait with no end: the section
   * asks `ctx.inject` for the services the page itself stands on, and once that round runs it looks
   * for the settings form on the owner it was handed. A form that is not there then is not a form this
   * host serves, so the port settles on "no document" rather than staying "a document may still
   * arrive" forever — a dependency nobody serves is a callback that never comes, and an assembly that
   * waited for one would leave a settingsless host's first run never opening the quick start.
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

/** Whether two readings say the same thing: values compared item by item, the rest as-is. */
function sameSnapshot(left: PrefsSnapshot, right: PrefsSnapshot): boolean {
  return left.status === right.status
    && left.settled === right.settled
    && left.revision === right.revision
    && left.writable === right.writable
    && left.refused === right.refused
    && samePrefs(left.prefs, right.prefs)
}

/** Whether the panel's values say the same thing: key by key over the defaults' own key set — the
 * keys `DEFAULT_PREFS` carries are the keys compared, so a preference added there joins the
 * comparison on its own and the hand-written field list stays gone.
 *
 * A list-valued preference is compared item by item rather than by reference: every read of a
 * settings document fabricates a fresh list, and a reference comparison would find every read
 * different — which is the redraw-forever case this comparison exists to forbid.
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
      /* No form, and the wiring says none is coming: the factory reading, now with the settled fact. */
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
      /** This write's final outcome: on success take the "did not land" mark back, if both attempts fail put it up. */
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