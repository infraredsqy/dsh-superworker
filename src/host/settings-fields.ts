/**
 * The field surface of the panel's own preferences section in the settings
 * document: field names, factory defaults, and a few value sets.
 *
 * Both sides read this file (the host builds `Config` from it, the browser
 * reads and writes the settings document by it), so the factory defaults are
 * written exactly once. The namespace is decided by the profile line, not
 * here.
 */

/** Ids of the six views; a tab element is `tab-<id>` and its pane `pane-<id>`. */
export type ViewId = 'overview' | 'nodes' | 'notes' | 'issue' | 'spark' | 'config'

/**
 * The six shipped superworker plugins that users may toggle on or off.
 * `pipeline` is the workshop core itself and stays always on.
 */
export const PLUGGABLE_PLUGIN_IDS = [
  'issue',
  'instruction',
  'spark',
  'review',
  'file-split',
  'test-audit',
] as const

export type PluggablePluginId = (typeof PLUGGABLE_PLUGIN_IDS)[number]

/** Which panel view each toggleable plugin owns, when it owns one. */
export const PLUGIN_VIEW_MAP: Readonly<Partial<Record<PluggablePluginId, ViewId>>> = {
  issue: 'issue',
  instruction: 'notes',
  spark: 'spark',
}

/** Views hidden because their owning plugin is disabled. */
export function disabledViewsOf(disabledPlugins: readonly string[]): ReadonlySet<ViewId> {
  const hidden = new Set<ViewId>()
  for (const id of disabledPlugins) {
    const view = PLUGIN_VIEW_MAP[id as PluggablePluginId]
    if (view !== undefined) hidden.add(view)
  }
  return hidden
}

/**
 * The three drawings of the overview: the map, the delivered past, and the list.
 *
 * One page, three projections of one reading — which cells are in scope — and the reader picks the
 * one they want to read. It is remembered for the same reason the tab is: it is where the reader
 * was, not a choice to offer.
 */
export type NodeMode = 'map' | 'milestones' | 'detail'

/** The three drawings of the overview, ordered as the segmented control. */
export const NODE_MODES: readonly NodeMode[] = ['map', 'milestones', 'detail']

/**
 * The two ways the overview's stage can be drawn: the feed whole, or one line per step.
 *
 * One reading, two drawings — the same arrangement the node page already has, and for the same
 * reason: how far a reader wants to be from the detail is where they were, not a choice to offer.
 * `full` draws every row the conversation wrote; `brief` folds each run of work into one line that
 * says what it was (see `src/model/brief.ts`). The words are DSH's own two for its transcript.
 */
export type OverviewMode = 'full' | 'brief'

/** The two drawings of the overview's stage, ordered as the segmented control. */
export const OVERVIEW_MODES: readonly OverviewMode[] = ['full', 'brief']

/**
 * The two base lenses the map's drawing stands on with no line picked: `recent` keeps the page on
 * the work still in play (or, once nothing is, on the newest delivered lines), `all` takes the
 * record whole.
 *
 * The map's own lens control is the only writer — there is no settings row for it, for the same
 * reason `nodeMode` has none: it is where the reader was, not a choice to offer. It lives in this
 * document all the same, so both sides read one field table.
 */
export type MapLens = 'recent' | 'all'

/** The two base lenses, ordered as the lens control stands them. */
export const MAP_LENS_BASES: readonly MapLens[] = ['recent', 'all']

/**
 * The settings column's three widths: where a fresh column starts, the floor and the ceiling the
 * drag stops at. Both sides read this file, so the schema's bounds and the browser's clamp are the
 * same three numbers written once.
 */
export const CONFIG_WIDTH_MIN = 480
export const CONFIG_WIDTH_MAX = 1200
export const CONFIG_WIDTH_DEFAULT = 920

/**
 * The main Quick Start guide's identity and current version in `guideVersions`.
 * Incrementing this version re-opens the tour once for readers who saw an older version.
 */
export const CORE_GUIDE_ID = 'core'
export const CORE_GUIDE_VERSION = 2

/**
 * The names of the fields in this section: the host schema's keys, the paths
 * of the write-back `set` calls, and the keys the browser half reads back are
 * all the same string, so it is written only here.
 */
export const PANEL_PREF_FIELDS = {
  lastTab: 'lastTab',
  pinnedTabs: 'pinnedTabs',
  nodeMode: 'nodeMode',
  mapLens: 'mapLens',
  overviewMode: 'overviewMode',
  showArchived: 'showArchived',
  showOtherStates: 'showOtherStates',
  showClosedSparks: 'showClosedSparks',
  injectInstructions: 'injectInstructions',
  disabledPlugins: 'disabledPlugins',
  guideSeen: 'guideSeen',
  guideVersions: 'guideVersions',
  configWidth: 'configWidth',
  dispatchHost: 'dispatchHost',
  inboundDoor: 'inboundDoor',
  antigravityLaunchCommand: 'antigravityLaunchCommand',
  antigravityApprovalHandling: 'antigravityApprovalHandling',
  antigravityErrorRetryLimit: 'antigravityErrorRetryLimit',
  antigravityErrorBackoffMs: 'antigravityErrorBackoffMs',
  antigravityFallbackModels: 'antigravityFallbackModels',
} as const

/**
 * The harnesses the dispatch relay can open a cell on: this host's own sessions, or the
 * Antigravity app the cross-harness route drives. The factory word is the first.
 */
export const DISPATCH_HOSTS = ['dsh', 'antigravity'] as const

/** One routing word, as the schema and the loose reader both spell it. */
export type DispatchHost = (typeof DISPATCH_HOSTS)[number]

/**
 * What a dispatch does when the Antigravity preflight reads a `commandExecutionPolicy` that is not
 * an unattended one — a session that will sit on a manual command-approval the pipeline can never
 * answer. `warn` (the factory) says so in the host log and dispatches anyway; `refuse` says so and
 * refuses the dispatch, so a stalled cell never opens at all.
 */
export const ANTIGRAVITY_APPROVAL_HANDLINGS = ['warn', 'refuse'] as const

/** One handling word, as the schema and the loose reader both spell it. */
export type AntigravityApprovalHandling = (typeof ANTIGRAVITY_APPROVAL_HANDLINGS)[number]

/** The six views, ordered as the row of tabs. */
export const VIEW_IDS: readonly ViewId[] = ['overview', 'nodes', 'issue', 'notes', 'spark', 'config']

/**
 * The tab words an older settings document may still name in `lastTab`, which the host schema must
 * therefore tolerate: the browser reader (`LEGACY_TABS` in `src/client/prefs.ts`) maps each one to
 * where its reader left off, and a word the reader can repair must never stop the document from
 * loading — a schema that judges the stored words takes the panel off the workspace entirely, and
 * the reader never gets to run. The same rule `pinnedTabs` is read under; the keep-list of words
 * lives here so the schema and the reader cannot disagree about which words are old.
 */
export const LEGACY_LAST_TABS = ['map', 'detail', 'milestones'] as const

/**
 * The views the tab row stands on before the reader pins anything: the working set.
 *
 * The rest of the row is whatever the reader pinned in, and a row is never without these three —
 * the panel opens on the work in hand, and a page whose anchors had gone missing would leave the
 * reader nothing to come back to.
 */
export const ANCHOR_VIEW_IDS: readonly ViewId[] = ['overview', 'nodes', 'issue']

/**
 * The view that never stands in the row: it is the gear at the header's right end.
 *
 * A configuration page is not one of the places a reader works in, so it does not compete with them
 * for the row's width — and it is not a tab a reader may pin, collapse, or drag.
 */
export const CONFIG_VIEW_ID: ViewId = 'config'

/**
 * The views the row can hold: every view but the configuration page, whose one
 * doorway is the gear at the header's right end.
 */
export const TAB_VIEW_IDS: readonly ViewId[] = VIEW_IDS.filter((id) => id !== CONFIG_VIEW_ID)

/**
 * The views a reader may pin and fold away: everything the row can hold that is not an anchor.
 *
 * The row opens on the three anchors. The rest are places a reader visits between tasks, and each of
 * them stands in the row or waits in the hidden menu — a choice that is the reader's, view by view.
 */
export const AUX_VIEW_IDS: readonly ViewId[] = TAB_VIEW_IDS.filter((id) => !ANCHOR_VIEW_IDS.includes(id))

/**
 * The shape before anything has been recorded.
 *
 * Seven fields have no row in the settings page. Six by the standing rule:
 * they are memory or per-pane state, not choices to offer — `lastTab` (the
 * panel writes it back on every switch), `nodeMode`, `guideSeen` (whether the
 * quick start was already shown is an answer the reader gave once), and the
 * three list filters `showArchived` / `showOtherStates` / `showClosedSparks`,
 * which each pane's own band reads and writes right where the effect is. All
 * six still live in this document and get a factory default here, so the
 * answer survives a reload.
 *
 * The seventh, `injectInstructions`, is a legacy no-op: no row renders for it
 * and the host reads it as a gate nowhere (the instruction listing is governed
 * by the instruction plugin's own switch, `disabledPlugins`). The field and
 * its factory default stay only so an older settings document still loads.
 */
export const PANEL_PREF_DEFAULTS = {
  lastTab: 'overview',
  /* The working set, in the order the panel opens on. The default only says where a document that
   * records nothing starts, so the reader's own list is read back verbatim. */
  pinnedTabs: ANCHOR_VIEW_IDS,
  /* The map: it is the page's signature drawing, and the one that answers "where does this line
   * stand" without being read row by row. */
  nodeMode: 'map',
  /* The recent lens: the page opens on what is still moving, and the record whole is the one a
   * reader asks for after finding the recent one too narrow — never the drawing they are given
   * first. */
  mapLens: 'recent',
  /* The feed whole: the stage opens on what actually happened, and the concise drawing is the one a
   * reader asks for after finding the full one too much — never the drawing they are given first. */
  overviewMode: 'full',
  showArchived: false,
  showOtherStates: false,
  /* A spark that was turned into graph work or set aside is no longer a candidate for the next plan:
   * the pool opens on what still waits on a decision, and the history is the reader's ask. */
  showClosedSparks: false,
  /* Legacy no-op: the injection switch is retired, and this cell only keeps an older settings
   * document loadable. */
  injectInstructions: true,
  /* The three inspections that spend the reader's own tokens -- the acceptance review, the file
   * split and the test audit -- start uninstalled. Installing one is a machine-wide act (this
   * document is one document for every workspace), so the one click in the advanced drawer is the
   * consent, and no workspace has to be opened to give it again. The switches inside the
   * declarations stay on: a plugin that is installed is a plugin that acts, and a second switch
   * left off would make the drawer's toggle do nothing. */
  disabledPlugins: ['review', 'file-split', 'test-audit'] as readonly PluggablePluginId[],
  /* Legacy v1 quick-start memory: retained for backwards-compatible migration into `guideVersions`. */
  guideSeen: false,
  /* Per-guide seen versions keyed by guide id (`core`, or future plugin ids): `{}` on a fresh
   * seat, so any guide whose version is above the recorded one opens automatically. */
  guideVersions: {} as Readonly<Record<string, number>>,
  /* The settings column starts at a calm reading width: the rows stand one per line, and a full
   * pane keeps air on both sides. The width the reader drags the column to is remembered here. */
  configWidth: CONFIG_WIDTH_DEFAULT,
  /* Where the dispatch relay opens a cell: this host's own sessions, or the external Antigravity
   * app whose finished rounds knock on the stop bridge. The factory is this host — the route is
   * opt-in, and a deployment that never asked for it must not change how its pipeline runs. */
  dispatchHost: 'dsh',
  /* The inbound local door: a loopback listener a foreign harness's sidecar knocks on to open and
   * drive sessions on this host. Closed is the factory — a listener with the power to mint
   * sessions is an explicit act, and a deployment that never asked for the reverse dispatch runs
   * with exactly the footprint it had before. Opening it is one boolean: the door binds
   * `127.0.0.1` only, mints its own bearer token (never the stop bridge's), and publishes both in
   * a discovery file under the DSH home that names this process. */
  inboundDoor: false,
  /* The command that may pull the Antigravity app back up when a dispatch or a wake finds no alive
   * hub, spelled whole (path, arguments and quoting included) and launched as one hidden child.
   * Empty is the factory: launching a GUI application on an unattended machine is an explicit act,
   * so the offline refusal — "start the Antigravity desktop app first" — stays the whole answer
   * until the person writes the command down. */
  antigravityLaunchCommand: '',
  /* What a dispatch does when the Antigravity preflight finds the session's commandExecutionPolicy
   * demands a manual approval the pipeline can never give. `warn` is the factory: the risk is made
   * loud in the host log, but an unattended pipeline the person pointed at Antigravity still runs —
   * refusing every such dispatch by default would turn a missing preset into silent dead graph
   * nodes. `refuse` is the strict word for a deployment that would rather not open the cell at
   * all. Both spellings act only on the Antigravity route; the factory DSH path never asks. */
  antigravityApprovalHandling: 'warn',
  /* The bounded recovery chain an `ERROR`-terminated Antigravity round walks before the cell gives
   * up on that host. First `antigravityErrorRetryLimit` re-dispatches on the same model, each
   * preceded by an `antigravityErrorBackoffMs` wait (the transient environment's chance to heal);
   * then every route in `antigravityFallbackModels` once, in order, with the same wait ahead of
   * each; and when that list is spent the cell falls back to this host's own DSH adapter — the
   * chain's last resort, always armed while the route is Antigravity. The counts are per cell and
   * bounded by construction, so a persistently broken upstream can never turn one stop notice into
   * an endless loop. */
  antigravityErrorRetryLimit: 2,
  /* The wait ahead of each Antigravity re-dispatch. Modest on purpose: the whole judge runs inside
   * the upstream hook's knock (its own timeout is five seconds), so a backoff at or past that would
   * answer every knock as a timeout. Zero waits nothing. */
  antigravityErrorBackoffMs: 2_000,
  /* The model routes tried in order once the same-model retries are spent, in Antigravity's own
   * bare model ID spelling (e.g. `flash`, `gemini-4-hydrogen-tiered-high`). Empty (the factory) is a chain of one: retries, then this host. */
  antigravityFallbackModels: [] as readonly string[],
} as const
