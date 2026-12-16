/**
 * The main panel's shell: the six-pane tab row, switching between views, the fetch lines for
 * readings and preferences, and the assembly of each pane.
 *
 * Each pane's own layout is its own document: the node page `board.tsx` (the band, and the three
 * drawings it switches between — the map `map.tsx` with its layout engine in `map-layout.ts`, the
 * delivered past `milestones.tsx`, and the list `detail.tsx`), the overview `overview.tsx` (with its
 * layout in `overview-geom.ts`, the session-event windows in `session-events.ts`, its empty stage in
 * `overview-empty.tsx`, and its standing launch corner in `overview-launch.tsx`), instruction book
 * `notes.tsx`, project settings `config.tsx`, the issue pane `pool.tsx`, and the spark pool
 * `spark.tsx`; the modal is `delete-confirm.tsx`; the legacy-directory notice that replaces the whole
 * stage is `legacy.tsx`; the reading widgets shared by the node page and the instruction book are in
 * `marks.tsx`.
 *
 * Not a single reading is computed here: the five records arrive through the port, and the pure
 * functions in `src/model` read them into the reading for this moment; this layer only draws it.
 * Settings-backed preferences travel through the port in `prefs.ts`; where the reader was in the
 * panel is browser-tab memory (`view-memory.ts`).
 */
import * as React from 'react'
import type { SuperworkerConfigReading } from '../host/project-config.ts'
import type { SuperworkerReading } from '../host/contract.ts'
import type { InstructionReading, OverviewReading, OverviewSnapshot } from '../model/index.ts'
import { everySourceIs, owedSessions, readBirthplaces, readJudgement, readOverview, readProject, readRelayFaultsMap, readSessions, strandedCycleOf } from '../model/index.ts'
import type { PrefField, PrefsSource, ViewId } from './prefs.ts'
import { CORE_GUIDE_ID, CORE_GUIDE_VERSION, DEFAULT_SOURCE, PANEL_PREF_FIELDS, disabledViewsOf, guideVersionOf } from './prefs.ts'
import { VIEW_MEMORY_DEFAULTS, readViewMemory, rememberView, type ViewMemory } from './view-memory.ts'
import { moveView, pinView, pinnedOrder, unpinView } from './tabs.ts'
import { SettingsDoor, TabRow, type DropSide } from './tab-row.tsx'
import { useT } from './locale.ts'
import { failureWord, legacyNoticeWords, overviewEmptySaid } from './words.ts'
import { readStage } from '../model/index.ts'
import type { Outcome } from './failure.ts'
import type { Load as LoadOf, Note } from './outcome.ts'
import { writeToNote } from './outcome.ts'
import type { PanelPort } from './data.ts'
import { NO_WORKSPACES, workspaceOf, type WorkspaceSource } from './workspaces.ts'
import { NO_WINDOWS, type SessionWindows } from './session-events.ts'
import { knownByIdOf } from './sessions-view.ts'
import { READING_CAPACITY } from './overview-geom.ts'
import { OverviewPane, type WindowGo } from './overview.tsx'
import { OverviewEmptyStage } from './overview-empty.tsx'
import { OverviewLaunch } from './overview-launch.tsx'
import { BoardPane } from './board.tsx'
import type { NodeGo } from './map.tsx'
import { ConfigPane } from './config.tsx'
import { DeleteConfirm } from './delete-confirm.tsx'
import { GuideDoor, clearLegacyGuideSeen, readLegacyGuideSeen } from './guide.tsx'
import { NoticeDoor, UsageNoticeDialog, type PanelHost } from './notice.tsx'
import {
  selectUpdateCandidate,
  type PluginUpdateNotice,
  type PluginUpdateSnapshot,
  type PluginUpdateSource,
} from './plugin-update.ts'
import { UpdateDoor } from './update-door.tsx'
import { TourDialog } from './tour.tsx'
import { LegacyNotice } from './legacy.tsx'
import { NotesPane } from './notes.tsx'
import { IssuePool } from './pool.tsx'
import type { JumpTarget } from './spark-jump.ts'
import { SparkPool } from './spark.tsx'
import { PaneFrame } from './widgets.tsx'

/* The six views' ids are the settings document's own list. What the tab row actually holds is the
 * reader's remembered subset (`./tabs.ts`); every pane still stands under its own id, whether or not
 * the row is showing it, so a view waiting under More draws exactly like one standing in the row. */

export interface PanelProps {
  readonly port: PanelPort
  /** Which workspace to read, by the session it belongs to; without it nothing can be drawn. */
  readonly sessionId?: string | undefined
  /**
   * The conversation the seat says this panel stands in, when it says one: the overview's main
   * window reads it ahead of the line. Absent on this panel's own full page, which has no
   * conversation of its own — and the browser's open conversation is not read in its place.
   */
  readonly ownSession?: string | undefined
  /** Which settings document holds the panel's own preferences. Factory defaults apply when absent. */
  readonly prefs?: PrefsSource | undefined
  /** Where card clicks go: DSH's navigation gateway. Cards are inert without it. */
  readonly openSession?: ((target: string) => void) | undefined
  /** Which sessions exist on this machine right now: it decides whether the session a card points to is among them. */
  readonly knownSessions?: ReadonlySet<string> | undefined
  /** DSH's workspace list, the source of the selector at the top of the panel; without it no workspace is pickable and only this session's own workspace is read. */
  readonly workspaces?: WorkspaceSource | undefined
  /** The session-list snapshot as the browser holds it this moment: the overview's windows and their liveness read straight off it. */
  readonly sessions?: unknown
  /** The session-event windows the overview's rows fold from; without it the windows draw their words alone. */
  readonly windows?: SessionWindows | undefined
  /** Standalone / non-DSH hosts: expose the machine-global settings view inside the panel's settings gear. */
  readonly includeGlobalSettings?: boolean | undefined
  /** Which host desktop app runs this panel (`'dsh'` by default); drives the host-specific usage notice. */
  readonly host?: PanelHost | undefined
  /** DSH-only plugin update checker and Plugins-page opener; omitted on standalone hosts. */
  readonly pluginUpdate?: PluginUpdateSource | undefined
}

const NO_UPDATE_SNAPSHOT: PluginUpdateSnapshot = Object.freeze({ installed: null, versions: [] })
const NO_PLUGIN_UPDATE: PluginUpdateSource = {
  getSnapshot: () => NO_UPDATE_SNAPSHOT,
  subscribe: () => () => undefined,
  ensureChecked: () => undefined,
  openPlugins: () => undefined,
}

/** The notes when there is no session yet: no pane has anywhere to go. */
const NO_NOTES: Readonly<Record<string, string>> = Object.freeze({})

/** The claims when nothing has been read: no cell is held to have a claim at all. */
const NO_CLAIMS: Readonly<Record<string, string>> = Object.freeze({})

/**
 * The tickets when none was read: no cell is held to have handed its work in.
 *
 * That is the cautious direction on purpose. A missing ticket layer paints a stopped cell as a break,
 * which is a claim the panel can be wrong about; inventing deliveries it never read would be wrong in
 * the direction that hides work nobody did — and a host that cannot open the layer at all refuses the
 * whole reading rather than answering this empty (see `readTickets`).
 */
const NO_TICKETS: Readonly<Record<string, string>> = Object.freeze({})

const NO_SESSIONS: ReadonlySet<string> = new Set<string>()

/* The consult doors: the port's own method names, which are also the whole difference between the
 * four callbacks — one consult hand, one argument shape, four endpoints. */
const CONSULT_HANDS = ['consultMigration', 'consultRoute', 'consultConduct', 'consultUnassigned'] as const
type ConsultHand = (typeof CONSULT_HANDS)[number]

/**
 * How far one reading has got, widened with this shell's own phase. Which words a failure reads as is
 * decided where it is drawn.
 *
 * `space` rides only the arm that has a reading, and it is the record that reading was read for —
 * the frame's own root, canonical. It is kept *inside* that state rather than beside it because the
 * two are one fact: a reading and the record it is a reading of may never be drawn one commit apart,
 * or the stage would be keyed to one record while drawing another.
 */
type Load =
  | (LoadOf<SuperworkerReading> & { readonly space?: string })
  /** No session is selected, so there is no workspace to read and no failure to speak of. */
  | { readonly phase: 'no-session' }

/**
 * The level the panel reads at this moment, for a preference that also has a row on the settings
 * page (the two switches and the dragged width): the document leads — the page can flip it while
 * this screen stands — and the reader's change on this screen leads from the spot until the
 * document's next value arrives.
 * @param stored - The value the settings document states at this moment.
 */
function usePreference<T>(stored: T): [T, (next: T) => void] {
  const [local, setLocal] = React.useState<T>(stored)
  React.useEffect(() => {
    setLocal(stored)
  }, [stored])
  return [local, setLocal]
}

/**
 * The tab row's arrangement: the reader's pins, collapses and drags, on the same one-way road as
 * the view and for exactly the same reason.
 *
 * A settings write is a round trip, and a pin or a drag is the kind of change a reader makes several
 * of in a row — pin one view, drag it to the front, fold another away. Every one of those writes is
 * answered by a document read-back a moment later, still carrying the arrangement before it. Adopting
 * those (as a two-way mirror does) would snap the row back under the reader's hand mid-gesture. So the
 * document seeds the list until the first change this screen makes, and is a sink from then on.
 * @param seeded - The remembered arrangement the settings document states at this moment.
 */
function useRowOrder(seeded: readonly ViewId[]): [readonly ViewId[], (next: readonly ViewId[]) => void] {
  const [held, setHeld] = React.useState<readonly ViewId[]>(seeded)
  const moved = React.useRef(false)
  React.useEffect(() => {
    if (!moved.current) setHeld(seeded)
  }, [seeded])
  const put = React.useCallback((next: readonly ViewId[]) => {
    moved.current = true
    setHeld(next)
  }, [])
  return [held, put]
}

/**
 * One "where the reader was" fact the browser tab remembers, with its pick hand: the screen's own
 * state leads, and the same stroke writes the tab, so no settings round trip can move the value
 * back under the reader's hand. The pane picks this shell hands out were the same two lines six
 * times over; the hook says them once, so the next remembered field cannot spell them differently.
 */
function useRememberedView<K extends keyof ViewMemory>(
  field: K,
  seeded: ViewMemory[K],
): [ViewMemory[K], (next: ViewMemory[K]) => void] {
  const [held, setHeld] = React.useState<ViewMemory[K]>(seeded)
  const pick = React.useCallback((next: ViewMemory[K]) => {
    setHeld(next)
    rememberView(field, next)
  }, [field])
  return [held, pick]
}

export function SuperworkerPanel(props: PanelProps): React.ReactElement {
  const { port, sessionId, openSession, knownSessions } = props
  /* Every word this pane prints comes from here. The translator reads the active language at call
   * time, so a redraw after a language switch says the new one without anything being re-created. */
  const t = useT()
  /* The workspace selector at the top of the panel: the candidates are DSH's own list, and the read
   * goes to the picked workspace. The picked one lives only on this screen; the panel's own
   * preferences have nothing to do with it, and no key is left in local storage. Before anything is
   * picked it follows whichever bucket this session falls into; a session belonging to no workspace
   * is "ungrouped", which is exactly this session's own root. */
  const workspaceStore = props.workspaces ?? NO_WORKSPACES
  const workspaceList = React.useSyncExternalStore(
    workspaceStore.subscribe,
    workspaceStore.getSnapshot,
    workspaceStore.getSnapshot,
  )
  const items = workspaceList.items
  const mine = React.useMemo(() => workspaceOf(items, sessionId), [items, sessionId])
  const [pickedSpace, setPickedSpace] = React.useState<string | null | undefined>(undefined)
  const chosen = React.useMemo(() => {
    if (pickedSpace === undefined) return mine
    if (pickedSpace === null) return undefined
    /* The picked one is no longer in the list (deleted elsewhere): fall back to this session's own bucket. */
    return items.find((item) => item.workspaceId === pickedSpace) ?? mine
  }, [pickedSpace, mine, items])
  /* The root handed to the host half: an empty string means nothing was picked, read by this session's own root. */
  const workspaceRoot = chosen?.path ?? ''
  /* The session belongs to some workspace yet the reader picked "ungrouped": ungrouped is no root,
   * so do not read. Without this step the empty root would ride the session's cwd back to the
   * workspace it belongs to — usually the very one from before, the screen unmoved, looking like a
   * stale frame. When this session itself sits in the ungrouped bucket, "ungrouped" is still its
   * own root, and the read goes on. */
  const pickedNone = pickedSpace === null && mine !== undefined
  /* The panel's own preferences: the reading comes from that settings form, and the write goes out
   * through the same port; before the settings service attaches it serves the factory defaults, and
   * the panel draws as usual. */
  const store = props.prefs ?? DEFAULT_SOURCE
  const preferences = React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const stored = preferences.prefs
  /* Where the reader was in this browser tab. It is seeded synchronously from sessionStorage and
   * written through on every pick, so no settings round trip can move the screen back under the
   * reader's hand. */
  const [viewMemory] = React.useState(() => readViewMemory())
  const [tab, setTab] = React.useState<ViewId>(viewMemory.lastTab)
  const disabledViews = React.useMemo(() => disabledViewsOf(stored.disabledPlugins), [stored.disabledPlugins])
  const effectiveTab: ViewId = disabledViews.has(tab) ? 'overview' : tab
  React.useEffect(() => {
    /* A remembered view whose plugin has since been disabled is not a view this seat can show. The
     * fallback is remembered in its place so the unavailable id cannot resurface on a later mount. */
    if (tab === effectiveTab) return
    setTab('overview')
    rememberView('lastTab', 'overview')
  }, [tab, effectiveTab])
  /* The tab row's own arrangement. It takes the view's one-way road, not the switches' — the
   * document is where it is remembered, and this screen is where it is decided: a write echo that
   * lands after a pin or a drag has to be silence, not an arrangement the reader just replaced. */
  const [pinned, setRow] = useRowOrder(stored.pinned)
  const visiblePinned = React.useMemo(() => pinnedOrder(pinned, disabledViews), [pinned, disabledViews])
  /* The six remembered view facts, each with its one pick hand (`useRememberedView`): which drawing
   * the node page fronts, which drawing the overview's stage fronts, the map's base lens, and the
   * three filters — the screen leads every one, the browser tab remembers it. */
  const [nodeMode, pickNodeMode] = useRememberedView('nodeMode', viewMemory.nodeMode)
  const [overviewMode, pickOverviewMode] = useRememberedView('overviewMode', viewMemory.overviewMode)
  const [mapLens, pickMapLens] = useRememberedView('mapLens', viewMemory.mapLens)
  const [otherStates, pickOtherStates] = useRememberedView('otherStates', viewMemory.otherStates)
  const [closedSparks, pickClosedSparks] = useRememberedView('closedSparks', viewMemory.closedSparks)
  const [archived, pickArchived] = useRememberedView('archived', viewMemory.archived)
  const [cfgWidth, setCfgWidth] = React.useState(viewMemory.configWidth)
  const [load, setLoad] = React.useState<Load>({ phase: 'loading' })
  const [notes, setNotes] = React.useState<Readonly<Record<string, string>>>(NO_NOTES)
  /* Where each node was born: the conversation that created it. A different question from `notes`,
     which names the session that works the node — a card's press goes to the birthplace, a window is
     drawn only for a working session. Kept in one state so the two can never stand in for each other. */
  const [birthplaces, setBirthplaces] = React.useState<Readonly<Record<string, string>>>(NO_NOTES)
  /* The dispatch claims and the live-agent roster: the two machine-side facts the stranded reading
     judges. An unreadable reading holds neither fact, and an unknown roster (null) never reads as
     "gone". */
  const [claims, setClaims] = React.useState<Readonly<Record<string, string>>>(NO_CLAIMS)
  /* The handoff tickets on disk, keyed by node: a cell present here handed a verdict in. Together with
     the node's own state it is how a stopped conversation is told from one that stopped before
     delivering — the conversation's log cannot make that distinction (its last turn reads `completed`
     either way), which is exactly the case this reading exists for. */
  const [tickets, setTickets] = React.useState<Readonly<Record<string, string>>>(NO_TICKETS)
  /* The per-node background relay faults read off the session side, verbatim keyed by file name. */
  const [relayFaultsRaw, setRelayFaultsRaw] = React.useState<Readonly<Record<string, string>> | undefined>(undefined)
  const [alive, setAlive] = React.useState<ReadonlySet<string> | null>(null)
  /* Whether the record's session side has answered on this pass. An empty set of notes is only "the
   * record names no session" once it has: before that it means "not read yet", and the overview's
   * empty stage would say the wrong one of its three sentences for a beat and take it back. */
  const [sessionsRead, setSessionsRead] = React.useState(false)
  /* The session-event windows behind the overview: one external store, read the same way every
   * pushed state here is read — its durable events and, beside them, the windows' transient live
   * chunks (the streaming step's own half, redrawn at the animation frame by the forwarding half).
   * Absent, every window simply draws no rows. */
  const windows = props.windows ?? NO_WINDOWS
  const events = React.useSyncExternalStore(windows.subscribe, windows.getSnapshot, windows.getSnapshot)
  const live = React.useSyncExternalStore(windows.subscribe, windows.getLive, windows.getLive)
  /* Which moment the read happened at: fixed on the fetch beat. Everything displays by it — the
   * reading already carries this moment; "now" is never fetched separately. It is the frame's moment
   * and only ever the frame's: the stopwatch beat below does not move it. */
  const [at, setAt] = React.useState<Date>(() => new Date())
  /* The stopwatch beat's own moment, in epoch milliseconds: the one reading a running span is measured
   * to while the frames stand still. It is deliberately *not* `at` — see the beat's own note below. */
  const [now, setNow] = React.useState<number>(() => Date.now())
  const [tick, setTick] = React.useState(0)
  const [note, setNote] = React.useState<Note | null>(null)
  const [deleting, setDeleting] = React.useState<InstructionReading | null>(null)
  /* The quick start's memory and its door. `guideSeen` is a panel preference like the switches, so it
   * is read and written through the settings document — the panel keeps one memory, the settings page
   * can see it, and it travels with the document. The door is this screen's own state: the reader
   * asking to look at the guide again is not a fact to remember after the look. */
  const [coreGuideVersion, setCoreGuideVersion] = usePreference<number>(guideVersionOf(stored, CORE_GUIDE_ID))
  /* The three doors at the header's right end are exclusive: opening one folds the other two. One
   * state names the door standing open — a press writes it once here, so the three doors' onPress
   * rows are one word each instead of three copies of the same flip-and-close-two. */
  const [openDoor, setOpenDoor] = React.useState<'update' | 'notice' | 'guide' | null>(null)
  const pressDoor = React.useCallback((door: 'update' | 'notice' | 'guide'): void => {
    setOpenDoor((held) => (held === door ? null : door))
  }, [])
  const guideDoor = openDoor === 'guide'
  const noticeOpen = openDoor === 'notice'
  const updateOpen = openDoor === 'update'
  /* The dismissed update version, on the same two hands as the quick start's memory: the settings
   * document leads once it answers, and the reader's press leads from that spot until the write
   * lands — a just-dismissed notice must not flash back inside that window. */
  const [dismissedVersion, setDismissedVersion] = usePreference<string | null>(stored.updateDismissedVersion)
  const updateSource = props.pluginUpdate ?? NO_PLUGIN_UPDATE
  const updateSnapshot = React.useSyncExternalStore(
    updateSource.subscribe,
    updateSource.getSnapshot,
    updateSource.getSnapshot,
  )
  const host: PanelHost = props.host ?? 'dsh'
  const [guideGlobalReading, setGuideGlobalReading] = React.useState<SuperworkerConfigReading | null>(null)
  const [guideGlobalTick, setGuideGlobalTick] = React.useState(0)
  /* What the settings document is to the automatic open, in one of three states. `pending`: no answer
   * may be read yet — either a form is attached and still loading, or the settings assembly has not
   * settled (a document may still be arriving). `answer`: a readable document states the answer, and
   * `stored.guideSeen` is it. `default`: nothing readable will arrive on this seat — no prefs source
   * was handed at all, or the settings assembly settled without a form — so the factory default is the
   * whole answer: a first run, the way the quick start opened before its memory moved into the
   * settings document.
   *
   * "Can this panel remember the answer" and "has the reader answered" are two questions, and even a
   * document that states an answer cannot take a new one when it is read-only (`guideRemembers`, used
   * by the two writes below). What cannot stand is silence: a seat with no document to read has heard
   * nothing from the reader, so it reads as a first run rather than as "already seen" — the mistake
   * that silenced the quick start on hosts without a settings service. An unsettled assembly is
   * `pending` rather than `default` for the same reason `loading` is: a document that may still arrive
   * is not the same fact as no document at all, and reading it as one would open the modal for a frame
   * and take it back when the form attaches. */
  const guideMemory: 'pending' | 'answer' | 'default' = preferences.status === 'loading'
    ? 'pending'
    : preferences.status === 'ready'
      ? 'answer'
      : preferences.settled || props.prefs === undefined ? 'default' : 'pending'
  /* Whether an answer given on this screen can be written down: only a readable, writable document can
   * take one. On any other seat the answer lives in memory alone, so the next mount has nowhere to
   * read it and shows the quick start again — the accepted degradation of a host with no writable
   * settings document. */
  const guideRemembers = guideMemory === 'answer' && preferences.writable
  /* Whether the automatic open may happen at all. It also waits for the one-time hand-over of the old
   * memory (see the effect beside {@link guideOpen}), so neither the loading→ready commit nor the
   * migration draws the modal for a frame and takes it back. */
  const [guideReady, setGuideReady] = React.useState(false)
  /* The cell whose open-session write is in flight: that cell's own action stands disabled until
   * the write settles, success or refusal alike — settling a round takes the model minutes, and a
   * second click inside that window would open a second session on the same cell. The
   * per-workspace queue serializes opens; this gate is the cell's own completeness. */
  const [openingNode, setOpeningNode] = React.useState<string | null>(null)
  /* Whether the legacy notice's migration hand is in flight: the notice's action stands disabled
   * until the call settles, success or refusal alike — a second click inside that window would
   * open a second migration session for the same workspace. */
  const [consulting, setConsulting] = React.useState(false)

  /* The one channel: every reading this panel draws arrives as a frame — the five records and the
   * record's session side, read together at one moment by the host and pushed whenever they change
   * (a word writing files, a session starting or ending, this panel's own write). So there is no
   * fetch beat to keep in step with anything: the panes render one fact, and the frame's own moment
   * (`at`) is what every display is measured from. A frame whose halves could not be read leaves the
   * last good reading in place and states the refusal, rather than drawing an invented empty one.
   *
   * The effect re-subscribes when the workspace changes and after a write of ours lands (`tick`):
   * on a host with a stream the pump has already sent the new frame, and this only re-arms; on a
   * deployment without one, the re-arm is what re-reads. */
  React.useEffect(() => {
    if (sessionId === undefined || sessionId.length === 0) {
      setLoad({ phase: 'no-session' })
      return undefined
    }
    if (pickedNone) return undefined
    let live = true
    setLoad((held) => (held.phase === 'ok' ? held : { phase: 'loading' }))
    const off = port.watch(sessionId, workspaceRoot, (frame) => {
      if (!live) return
      setAt(new Date(frame.at))
      setNow(frame.at)
      if (frame.reading !== null) {
        setLoad({ phase: 'ok', reading: frame.reading, space: frame.workspaceRoot })
      } else if (frame.failure !== undefined) {
        setLoad({ phase: 'failed', failure: { code: 'transport-failed', ...(frame.failure.detail !== undefined ? { detail: frame.failure.detail } : {}) } })
      }
      /* The session side arrives on the same frame: notes, the dispatch claims, and the live roster
       * the stranded reading judges. A refused half is no reading at all — the overview keeps its
       * silence rather than claiming the record names nothing when the truth is that nobody looked. */
      if (frame.sessions === null) {
        setNotes(NO_NOTES)
        setBirthplaces(NO_NOTES)
        setClaims(NO_CLAIMS)
        setTickets(NO_TICKETS)
        setRelayFaultsRaw(undefined)
        setAlive(null)
        setSessionsRead(false)
        return
      }
      setNotes(readSessions(frame.sessions.notes))
      setBirthplaces(readBirthplaces(frame.sessions.notes))
      setClaims(frame.sessions.claims)
      setTickets(frame.sessions.tickets ?? NO_TICKETS)
      setRelayFaultsRaw(frame.sessions.relayFaults ?? {})
      setAlive(frame.sessions.alive === null ? null : new Set(frame.sessions.alive))
      setSessionsRead(true)
    })
    return () => {
      live = false
      off()
    }
  }, [port, sessionId, workspaceRoot, tick, pickedNone])

  /* The press on a cell: only when the record's session is on this machine right now does the press
   * click through. A cell is a node, not a session — a node that was never dispatched has no working
   * session to open, so the press lands on the conversation the node was **born in**, which is the one
   * place a reader can still see where it came from. Missing either the roster or the navigation
   * gateway, every cell on this screen sits quietly. */
  const cellGo = React.useMemo<NodeGo | null>(() => {
    if (openSession === undefined) return null
    const known = knownSessions ?? NO_SESSIONS
    return {
      targetOf: (node) => {
        const session = birthplaces[node.id] ?? notes[node.id] ?? node.session
        return session !== undefined && session.length > 0 && known.has(session) ? session : null
      },
      open: openSession,
    }
  }, [birthplaces, notes, knownSessions, openSession])

  /* The press on a window: the same two questions the map's cards are admitted by, asked of a session
   * instead of a node — DSH's navigation gateway has to be here, and the conversation has to be one
   * this machine's session list still holds. A window is drawn out of that list (the main one from the
   * sessions the record names, a child from the main conversation's own children), so the roster is
   * what keeps a press off a conversation the list has already let go: a child's last breath on the
   * page, while its leave animation runs and its session is no longer there to open. */
  const windowGo = React.useMemo<WindowGo | null>(() => {
    if (openSession === undefined) return null
    const known = knownSessions ?? NO_SESSIONS
    return {
      targetOf: (session) => (session.length > 0 && known.has(session) ? session : null),
      open: openSession,
    }
  }, [knownSessions, openSession])

  const reading = load.phase === 'ok' ? load.reading : null
  /* The record this drawing's reading was read for, and the identity of the overview's page. The
   * stage keys itself by it, so another record under the pane is a stage drawn from scratch: its
   * windows were never this page's windows, and nothing of the page before it may be folded, flown
   * or settled on its way out (`overview.tsx`). A frame's root is the host's own canonical answer,
   * so two spellings of one path are one page. */
  const pageSpace = load.phase === 'ok' ? (load.space ?? '') : ''
  const project = React.useMemo(
    () => (reading === null
      ? null
      : readProject({
        nodes: reading.nodes,
        cycles: reading.cycles,
        instructions: reading.instructions,
        issues: reading.issues,
        sparks: reading.sparks,
        /* The table travels with the reading, read on the host off the issue plugin's own declaration:
         * the browser half cannot open a file, and a second copy of the numbers here would be the
         * drift this whole arrangement exists to prevent. */
        poolWeights: reading.poolWeights ?? null,
        at,
      })),
    [reading, at],
  )

  /* The conversations this machine's own session list holds: the only ones any judgement about a
      dead claim may speak for. The record is one file tree several machines can read at once (a shared
      workspace), so a claim on it can belong to a worker this process never opened — and the roster
      behind `alive` lists live agents here, which would call every one of those a dead claim. Absent a
      snapshot the set is empty and nothing is judged: a warning this machine cannot prove is the
      cheaper mistake, next to a sentence telling the reader to drop a live worker's claim. The
      snapshot's shape is read in exactly one place, the projection layer (`sessions-view.ts`): the
      stranded roster is its `byId` half, the card admission its union. */
  const knownHere = React.useMemo(() => knownByIdOf(props.sessions), [props.sessions])

  /* The stranded dispatches, judged once per reading: claim on disk, the cell still held, and the
     session its note names absent from this host's live agents — among the sessions this machine
     itself holds. The judgment is the model's; the facts only meet here. */
  const stranded = React.useMemo(() => {
    const out: Record<string, string> = {}
    for (const node of project?.nodes ?? []) {
      const cycleId = strandedCycleOf(node, claims, notes, alive, knownHere)
      if (cycleId !== null) out[node.id] = cycleId
    }
    return out
  }, [project, claims, notes, alive, knownHere])

  const relayFaults = React.useMemo(
    () => readRelayFaultsMap(relayFaultsRaw, project?.nodes ?? [], stranded),
    [relayFaultsRaw, project?.nodes, stranded],
  )

  /* Whether this workspace has any nodes: not a single cell in the reading means none. When there
   * are none, the node-following panes each collapse to one sentence, and the header's count
   * row goes away with them — empty column heads and three zeros would be speaking for a record
   * that says nothing. The invariant "the five sources are disjoint and together the whole" holds in
   * one place, the model layer; it is not re-derived here by summing column lengths. */
  const noNodes = project !== null && project.nodes.length === 0

  /* The record's judgement of its own cells, assembled once: which session works which cell, and what
   * the record says about each — a person's gate, a delivery, a hold, a ticket, a claim nobody is left
   * to settle. It is the model's reading (`readJudgement`), not a judgment of this screen's: a new
   * verdict is added where the record is read and every reader of it — the windows, the rail's bars,
   * this screen's watch list — follows without being re-plumbed. Nothing here decides what any of
   * those words mean. */
  const judgement = React.useMemo(() => {
    if (reading === null) return undefined
    return readJudgement({
      sessions: notes,
      nodes: project?.nodeById ?? {},
      stranded,
      handed: tickets,
      panelSession: sessionId,
    })
  }, [reading, notes, project, stranded, tickets, sessionId])

  /* Which step of the line the overview's stage is drawing: the leg the reader picked on the rail,
   * and nothing else. It is this screen's own state for the same reason the tab is — a person asked
   * for it — and it is a *pick*, not a second reading: the model hands the session back into its
   * main-window rule and falls back by itself when the leg it names has left the list. Cleared when
   * the reader switches workspace: the legs of another record are not this one's to remember. */
  const [pickedLeg, setPickedLeg] = React.useState<string | null>(null)
  React.useEffect(() => {
    setPickedLeg(null)
  }, [workspaceRoot])

  /* The overview's reading at this beat: which windows from the session list the browser already
   * holds, which rows from the event windows `windows` holds open — settled rows from the durable
   * log, and the streaming step's live tails from its transient chunks — and which nameplate
   * material from the record. Which conversation is the main window is decided by the pipeline's
   * own record: the sessions its node notes name are the only ones this pane may draw, this
   * screen's own pick leads them, then the conversation the seat says the panel stands in, then
   * where the line stands. DSH's `retainedBy.mainView` is deliberately not trusted here — it marks
   * whichever conversation the browser holds open, and an unrelated old one carrying it is exactly
   * how a foreign conversation got drawn. The rows ride a capacity — what the tallest feed could
   * ever stand; whatever a smaller box cannot show is the pane's fade, not a scrollbar. */
  const overview = React.useMemo((): OverviewReading | null => {
    if (reading === null) return null
    return readOverview({
      sessions: (props.sessions ?? {}) as OverviewSnapshot,
      ownSession: props.ownSession,
      shownSession: pickedLeg ?? undefined,
      pipelineSessions: Object.values(notes),
      events,
      live,
      judgement,
      nodes: reading.nodes,
      capacity: READING_CAPACITY,
      /* The moment the frame was read at: the end a running window's span is measured to. A window
       * that stopped is measured to its own last word instead, so nothing here keeps counting. */
      at: at.getTime(),
    })
  }, [reading, events, live, judgement, props.sessions, props.ownSession, pickedLeg, notes, at])

  /* A pick names a step still on the table. Once that step has left the rail — delivered, or taken
   * over by a later step — the pick is spent, and the stage keeps the reading's own choice rather
   * than snapping back to a step that is no longer there. The reading already ignores a pick it
   * cannot seat; this only keeps the screen's own word from waiting for a return that will not come. */
  React.useEffect(() => {
    if (pickedLeg === null || overview === null) return
    if (overview.legs.some((one) => one.id === pickedLeg)) return
    setPickedLeg(null)
  }, [pickedLeg, overview])

  /* The overview's stage, judged once from the record by the model (`readStage`): which of the
   * three empty states the stage stands in — a workspace with no node at all, one whose record
   * names no session that ever ran here, or one whose named sessions this machine cannot draw
   * now — how many cells the record itself calls in hand while no window stands to draw them, and
   * whether the record still holds work that could start. The judgment rides the same inputs the
   * overview reading already built from; this screen only takes the answers out and draws them:
   * the empty sentence's word lookup is in `words.ts`, and the move that changes any of the three
   * states is the corner's standing doors, on the pane in every state. */
  const stage = React.useMemo(
    () => readStage({
      mainWindow: overview === null ? null : overview.main !== null,
      sessionsRead,
      nodes: project?.nodes ?? null,
      namedSessions: Object.keys(notes).length,
    }),
    [overview, sessionsRead, project, notes],
  )
  const emptySaid = stage.empty === null ? null : overviewEmptySaid(t, stage.empty, stage.idleInHand)

  /* The event windows the overview holds open: every window the reading names, every leg its rail
   * offers — a bar is measured by the rows the leg's window would hold, so that log has to be open
   * before the bar can be drawn to scale — plus the sessions that could still become one — the leg's
   * dispatched workers, whose own last turn decides whether their seat stays, and every leg whose cell
   * the record still owes (`owedSessions`, the model's own list off the judgement packet, so the ids
   * the stage draws its ghosts from and the ids this screen keeps open can never disagree). A window's
   * admission is read off its own log (`turn/end`, and when it began), so that log has to be open
   * before the window exists. Only while the overview is the shown pane; re-watching the same ids is
   * nothing, and the ids that left are released there. */
  const watchIds = React.useMemo((): readonly string[] => {
    const out = new Set<string>()
    const main = overview?.main?.id
    if (main !== undefined) out.add(main)
    for (const one of overview?.children ?? []) out.add(one.id)
    for (const leg of overview?.legs ?? []) out.add(leg.id)
    /* The main's dispatched workers, untruncated: the reading's `children` are only the five
     * windows the cap kept, but a seat's admission is decided off the child's own log — the
     * ghost's `turn/end`, and when it began — so every session parented to the main, the dead
     * ones included, keeps its log open while it could still become one. The ids come from the
     * model's own reading of the snapshot (`mainChildIds`, the same set the reading draws its
     * seats from); the snapshot's shape is never re-spelled here. */
    for (const id of overview?.mainChildIds ?? []) out.add(id)
    for (const id of owedSessions(judgement)) out.add(id)
    return [...out]
  }, [overview, judgement])
  React.useEffect(() => {
    if (tab !== 'overview' || overview === null) {
      windows.watch([])
      return
    }
    windows.watch(watchIds)
  }, [windows, watchIds, overview, tab])
  React.useEffect(() => () => windows.watch([]), [windows])

  /* The stopwatch beat: a frame only goes out when the reading's content changes, so the moment a
     running span is measured to would freeze between frames — the span is the one fact that moves
     while nothing else does, and a timer read off a frozen moment says the same second forever,
     then jumps the whole silence at the next frame. While the stage holds a window still running,
     `now` follows this machine's clock at one-second steps — and it is a reading of its own, kept
     out of `at` on purpose: `at` is the frame's moment, and all three readings built on it (the
     project, the overview, the map's layout) are rebuilt from the record, so advancing it once a
     second rebuilt them all every second and set the relative ages ticking with them. Only the
     overview's running spans are drawn from `now`; everything else stays on the frame. */
  const runningShown = overview !== null
    && ((overview.main !== null && overview.main.settled !== true)
      || overview.children.some((one) => one.settled !== true))
  React.useEffect(() => {
    if (!runningShown) return undefined
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [runningShown])

  /* Every write on the panel goes through this hand: put the sentence verbatim onto the note line,
   * and on success read again (`tick` moves, and the reading effect above re-runs). Returning
   * "did it land" is for the "record one" row — only a landed sentence clears the box; when the
   * tool refuses, the original words stay in the box for further editing. */
  const onWrite = React.useCallback(
    (run: () => Promise<Outcome>): Promise<boolean> => {
      setNote(null)
      /* The loop is the shared hand (`writeToNote`): what came back reads the same on this note line
       * as it does on the settings page's. */
      return writeToNote(run, {
        note: (next) => setNote(next),
        after: (landed) => { if (landed) setTick((value) => value + 1) },
      })
    },
    [],
  )

  /* The consult hand behind both nothing-to-draw notices — the legacy notice's migration action and
   * the overview's empty stage. The whole move is the host opening an agent session, so this loop
   * deliberately carries no read-again: a landed call changes nothing on this panel (the work
   * happens in the session it opens, and a re-read could only repeat the same notice), and only a
   * refusal has a word for the note line. What a landed call does do is carry the panel into the
   * session it just opened. One hand for all of them, because they differ in which door they open
   * and never in what the panel does with the answer. */
  const consult = React.useCallback((open: () => Promise<Outcome>) => {
    if (consulting) return
    setConsulting(true)
    setNote(null)
    /* Pressing a door is asking to be in that conversation: the session it opens is where the work
     * now is, so the panel goes there, the same as a card or a window press does. The outcome
     * carries the id for exactly this, and the call is made once — the note line's reading of it
     * and the navigation both hang off the one answer.
     *
     * The roster check the cards and windows make is deliberately not made here: those press on a
     * conversation the browser's session list already holds, while this one was minted by the host
     * a moment ago and may not be in that list yet. Asking would refuse the very navigation that
     * was just asked for. */
    const opened = open()
    void opened.then(
      (outcome) => { if (outcome.ok && outcome.session !== undefined) openSession?.(outcome.session) },
      () => undefined,
    )
    void writeToNote(() => opened, { note: (next) => setNote(next) }).finally(() => setConsulting(false))
  }, [consulting, openSession])

  /* The standing corner's two doors, each a bare skill invocation for a first word: the graph's and
   * the line's own sessions. What the session then asks — whether the graph needs drawing, which
   * line to drive — is the skill's own opening conversation, so neither door carries a reading of
   * the record; the one judgment behind them is `runnable`, below, and it only greys a door. */
  const consulters = React.useMemo((): Record<ConsultHand, () => void> => {
    const hands = {} as Record<ConsultHand, () => void>
    for (const hand of CONSULT_HANDS) {
      hands[hand] = () => consult(() => port[hand](sessionId ?? '', workspaceRoot))
    }
    return hands
  }, [consult, port, sessionId, workspaceRoot])
  const consultMigration = consulters.consultMigration
  const consultRoute = consulters.consultRoute
  const consultConduct = consulters.consultConduct
  const consultUnassigned = consulters.consultUnassigned

  /* Whether the record still holds a node that could ever be worked: any cell not yet delivered and
   * not shelved out of the game — the stage reading's answer, the line door's light, and nothing
   * more. Which line to drive, or whether a second may run while one runs, is the session's own
   * question to ask. */
  const runnable = stage.runnable

  /* The change made to a settings-backed preference: the changed value leads, then it is written
   * back to the settings document — every reading the panel shows reads that same form, so the
   * settings page and a second panel see the new answer on the spot.
   * When the write cannot land, the control does not silently snap back: the sentence in the port's
   * reading lands on the note line below, and when the service has not arrived there is its own
   * sentence for that too. */
  const prefNote = React.useRef<Note | null>(null)
  const keep = React.useCallback((field: PrefField, value: unknown): void => {
    void store.write(field, value).then((accepted) => {
      /* Two different failures are possible and they read differently: the settings service refused
       * the change, or there is no settings service at all and the change lives only on this screen. */
      const said: Note | null = accepted
        ? null
        : { kind: 'failure', failure: { code: store.getSnapshot().refused ? 'settings-refused' : 'settings-unwritable' } }
      const was = prefNote.current
      prefNote.current = said
      /* On success take the previous "not saved" sentence back; other notes (the write-side ones) stay put. */
      if (said === null) setNote((held) => (held === was ? null : held))
      else setNote(said)
    }, () => undefined)
  }, [store])

  const pickView = React.useCallback((id: ViewId) => {
    setTab(id)
    rememberView('lastTab', id)
  }, [])

  /* The quick start, on the same two hands as the switches above: the reader's answer closes the
   * modal on the spot (`usePreference`'s own value leads), and a writable settings document is where
   * the fact is remembered — the panel keeps no second store, so the settings page can see it and the
   * document carries it to another machine.
   *
   * It opens by itself when a readable document says the reader has not seen it, and also when there
   * is no readable document to ask (`guideMemory === 'default'`): such a seat has no memory to
   * consult, so its factory default — not seen — is the answer, and the quick start opens the way it
   * did before its memory moved into the settings document. The local mirror is never the answer to
   * that question: before the document answers it stands on the factory default, and at the
   * loading→ready commit it is still one effect behind the document — read as "not seen", it would
   * draw the modal for that commit and take it back on the next, which is why `pending` waits
   * instead. The mirror answers the opposite question: it leads the document from the reader's own
   * press until the write lands, so a just-dismissed modal does not reopen in that window — and on a
   * seat with no writable document it is the only place the answer lives at all. */
  const storedCoreVersion = guideVersionOf(stored, CORE_GUIDE_ID)
  const guideOpen = guideDoor
    || (guideReady && guideMemory !== 'pending' && (guideMemory === 'default' || storedCoreVersion < CORE_GUIDE_VERSION) && coreGuideVersion < CORE_GUIDE_VERSION)
  /* The one-time hand-over from the key an earlier build kept in `localStorage`: it is read once the
   * document has answered — or once there is no document that could answer — and the automatic open
   * waits for it. A legacy `localStorage` flag migrates to `guideVersions.core = 1` (not 2), so
   * readers upgrading from pre-preset builds still see the v2 tour once. */
  React.useEffect(() => {
    if (storedCoreVersion >= 1) clearLegacyGuideSeen()
    if (guideReady || guideMemory === 'pending') return
    if (storedCoreVersion === 0 && readLegacyGuideSeen()) {
      setCoreGuideVersion(1)
      if (guideRemembers) {
        keep(PANEL_PREF_FIELDS.guideVersions, { ...stored.guideVersions, [CORE_GUIDE_ID]: 1 })
      }
    }
    setGuideReady(true)
  }, [guideReady, guideMemory, guideRemembers, storedCoreVersion, stored.guideVersions, keep, setCoreGuideVersion])

  React.useEffect(() => {
    if (!guideOpen || port.source === 'none') {
      setGuideGlobalReading(null)
      return undefined
    }
    let live = true
    port.readGlobalConfig(sessionId ?? '', workspaceRoot).then(
      (reading) => { if (live) setGuideGlobalReading(reading) },
      () => { if (live) setGuideGlobalReading(null) },
    )
    return () => { live = false }
  }, [guideOpen, port, sessionId, workspaceRoot, guideGlobalTick])

  React.useEffect(() => {
    if (props.pluginUpdate === undefined || !stored.checkUpdates) return
    props.pluginUpdate.ensureChecked()
  }, [props.pluginUpdate, stored.checkUpdates])

  const rawUpdateNotice = React.useMemo(
    () => selectUpdateCandidate(updateSnapshot.installed, updateSnapshot.versions, stored.updateChannel),
    [updateSnapshot.installed, updateSnapshot.versions, stored.updateChannel],
  )
  const updateNotice: PluginUpdateNotice = !stored.checkUpdates
    || rawUpdateNotice.kind === 'none'
    || rawUpdateNotice.target === dismissedVersion
    ? { kind: 'none' }
    : rawUpdateNotice

  const closeGuide = React.useCallback(() => {
    setOpenDoor(null)
    setCoreGuideVersion(CORE_GUIDE_VERSION)
    clearLegacyGuideSeen()
    /* Only a writable document remembers the answer; on any other seat it lives on this screen alone. */
    if (guideRemembers) {
      keep(PANEL_PREF_FIELDS.guideVersions, { ...stored.guideVersions, [CORE_GUIDE_ID]: CORE_GUIDE_VERSION })
    }
  }, [keep, setCoreGuideVersion, guideRemembers, stored.guideVersions])

  const startFromGuide = React.useCallback(() => {
    closeGuide()
    consultRoute()
  }, [closeGuide, consultRoute])

  /* The quick start's one write: the starter preset the reader picked, onto the machine layer — the
   * same road the settings page's machine rows take, so a refusal says itself on the note line and
   * the read-again shows what landed. */
  const onGuidePreset = React.useCallback((name: 'code' | 'general') => {
    void onWrite(() => port.applyGlobalPreset(sessionId ?? '', workspaceRoot, name)).then(() => {
      setGuideGlobalTick((round) => round + 1)
    })
  }, [onWrite, port, sessionId, workspaceRoot])

  /* The three moves the row's arrangement takes, each writing the whole list back: the settings
   * service's `set` replaces a field rather than merging into it, so a list field is written the way
   * it is held. They all lead on this screen and remember afterwards, like the view's pick above —
   * one road, so the row cannot be moved by the echo of the reader's own earlier change. */
  const putRow = React.useCallback((next: readonly ViewId[]) => {
    setRow(next)
    keep(PANEL_PREF_FIELDS.pinnedTabs, [...next])
  }, [keep])

  const pinTab = React.useCallback((id: ViewId) => {
    const next = pinView(pinned, id)
    if (next !== pinned) putRow(next)
  }, [pinned, putRow])

  const unpinTab = React.useCallback((id: ViewId) => {
    const next = unpinView(pinned, id)
    if (next !== pinned) putRow(next)
  }, [pinned, putRow])

  const moveTab = React.useCallback((from: ViewId, target: ViewId, side: DropSide) => {
    const next = moveView(pinned, from, target, side)
    if (next !== pinned) putRow(next)
  }, [pinned, putRow])

  /* The gear is a door both ways, so it remembers where it was pressed from: the reader who opened
   * the settings page came from a view, and a second press has to hand them back that one rather than
   * drop them on the overview of whatever the document happened to remember. A screen that has not
   * been anywhere yet falls back to the row's own first stop, and then to the factory landing. */
  const behind = React.useRef<ViewId | null>(null)
  const pressSettings = React.useCallback(() => {
    if (tab === 'config') {
      pickView(behind.current ?? pinned[0] ?? VIEW_MEMORY_DEFAULTS.lastTab)
      return
    }
    behind.current = tab
    pickView('config')
  }, [pickView, pinned, tab])

  /* The one focus request the overview's own panes raise, and the two doors that raise it.
   *
   * A promoted spark's association asks for what the promotion became, and the map can seat whichever
   * of the two it names: the cell's line takes the scope and the camera stands on the cell — the lens
   * draws a picked line whole whatever its state, so a delivered line reads on the map as readily as
   * a live one.
   *
   * An achievement's topology asks for its own line on the map — that is the whole point of the
   * press, and the line it names is by definition one the chronicle is reading, so the ask leads
   * straight to the map with that line's id. Neither door writes this page's scope itself: the
   * drawing in front reads the request. */
  const [jump, setJump] = React.useState<JumpTarget | null>(null)
  /* The one move both asks share: the ask lands as the map's focus, the node page fronts the map,
   * and the reader is carried to the node page to see it. */
  const openOnMap = React.useCallback((target: JumpTarget): void => {
    setJump(target)
    pickNodeMode('map')
    pickView('nodes')
  }, [pickNodeMode, pickView])
  const openSparkTarget = openOnMap

  const openTopology = React.useCallback((cycleId: string): void => {
    openOnMap({ kind: 'cycle', id: cycleId })
  }, [openOnMap])

  /* Whether this screen has anything to say. Picking "ungrouped" while this session has a home
   * means that pane has no record under it; none of the five sources listed means this workspace
   * has no such record; listed but none parseable means unreadable. Each is one sentence in place
   * of the body — the plaque and the workspace selector stay with it. The record's own absence
   * (`noRecord`) is the one nothing that keeps the tabs: the six views stand wherever the panel
   * stands, and that sentence is each of their whole content, so the row stays and every view says
   * it. The rest are states of this screen itself, not of the record, and they still take the tabs
   * away with the body. */
  const noRecord = reading !== null && everySourceIs(reading, 'missing')
  const nothing = pickedNone
    ? t('panel.ungrouped-empty')
    : load.phase === 'no-session'
      ? t('panel.no-session')
      : load.phase === 'failed'
        ? failureWord(t, load.failure)
        : noRecord
          ? t('panel.no-record')
          : reading !== null && everySourceIs(reading, 'unusable')
            ? t('panel.unreadable')
            : null

  /* The legacy-directory state is a fourth nothing-to-draw case, but it says more than one
   * sentence: the workspace still holds only the previous record directory, so the content area
   * gives way to the notice — tabs and body go together here exactly as they do above. The words
   * come from `words.ts`, judged from the reading; `null` means this reading is not one of those. */
  const legacy = reading !== null ? legacyNoticeWords(t, reading) : null

  /* The settings page's one mount point. The shell's stage and the settings-only fallback (a
   * standalone seat whose `includeGlobalSettings` is on and whose record has nothing else to draw)
   * differ only in what surrounds the pane, so the pane itself is assembled once here and both
   * stages stand the same element up — one place for the next prop to land, never two copies to
   * drift. The fallback's own words: the pane stands alone (no record body beside it), always
   * active, with no line candidates, and the global scope on. */
  const configAlone = props.includeGlobalSettings === true && effectiveTab === 'config' && nothing !== null
  const configPane = (
    <ConfigPane
      port={port}
      sessionId={sessionId ?? ''}
      workspaceRoot={workspaceRoot}
      noNodes={configAlone || noNodes}
      active={configAlone || effectiveTab === 'config'}
      cycles={configAlone ? [] : project?.cycles ?? []}
      disabledPlugins={stored.disabledPlugins}
      onNote={setNote}
      width={cfgWidth}
      onWidth={setCfgWidth}
      onWidthCommit={(px) => rememberView('configWidth', px)}
      includeGlobal={props.includeGlobalSettings === true}
      prefs={props.prefs}
      host={host}
    />
  )

  /* The band the shell keeps above a global panel while the sidebar is a drawer is the frame's own
   * state, so the page asks the frame instead of guessing a width: both attributes stand on
   * ancestors when the band is there, and only the page itself can tell the stylesheet (a rule of
   * ours may not lead with a selector of the host's). The reading follows the attributes rather than
   * a resize: the frame decides drawer mode from the viewport, so a resize is what *causes* the
   * change, and it lands in the DOM a commit later — a listener on the resize would read the state
   * that is on its way out and never look again. */
  const pageBox = React.useRef<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    const el = pageBox.current
    if (el === null) return undefined
    const readBand = (): void => {
      const banded = el.closest('[data-sidebar-drawer]') !== null && el.closest('[data-global-panel]') !== null
      if (banded) el.setAttribute('data-shell-band', '')
      else el.removeAttribute('data-shell-band')
    }
    readBand()
    /* A host without a mutation observer still draws the panel; what it cannot do is hear the frame
     * change its mind, so the ride stays at whatever the first look found. */
    if (typeof MutationObserver === 'undefined') return undefined
    const watcher = new MutationObserver(readBand)
    watcher.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-sidebar-drawer', 'data-global-panel'] })
    return () => watcher.disconnect()
  }, [])

  return (
    <div className="superworker-page" ref={pageBox}>
      <header className="superworker-head">
        <div className="superworker-head-left">
          <div className="superworker-head-top">
            <span className="superworker-brand">{t('brand.mark')}</span>
            {items.length === 0 ? null : (
              <span className="superworker-pick">
                <select
                  aria-label={t('workspace.aria')}
                  value={chosen?.workspaceId ?? ''}
                  onChange={(event) => setPickedSpace(event.target.value.length === 0 ? null : event.target.value)}
                >
                  {items.map((item) => <option key={item.workspaceId} value={item.workspaceId}>{item.title}</option>)}
                  {/* The pile of sessions belonging to no workspace, which DSH itself calls "ungrouped", stands last on the list. */}
                  <option value="">{t('workspace.ungrouped')}</option>
                </select>
              </span>
            )}
          </div>
        </div>
        <div className="superworker-head-right">
          <UpdateDoor
            notice={updateNotice}
            open={updateOpen}
            onToggle={() => pressDoor('update')}
            onClose={() => setOpenDoor(null)}
            onDismiss={(version) => {
              setDismissedVersion(version)
              /* Only a writable settings document remembers the dismissal; on any other seat the
               * mirror above keeps it for this session, the same accepted degradation as the quick
               * start's memory. */
              if (preferences.status === 'ready' && preferences.writable) {
                keep(PANEL_PREF_FIELDS.updateDismissedVersion, version)
              }
            }}
            onOpenPlugins={() => updateSource.openPlugins()}
          />
          <NoticeDoor
            active={noticeOpen}
            onPress={() => pressDoor('notice')}
          />
          <GuideDoor
            active={guideOpen}
            onPress={() => pressDoor('guide')}
          />
          {props.includeGlobalSettings === true || ((nothing === null || noRecord) && legacy === null) ? (
            <SettingsDoor active={effectiveTab === 'config'} onPress={pressSettings} />
          ) : null}
        </div>
        {(nothing === null || noRecord) && legacy === null ? (
          <TabRow
            order={visiblePinned}
            disabled={disabledViews}
            active={effectiveTab}
            onPick={pickView}
            onPin={pinTab}
            onUnpin={unpinTab}
            onMove={moveTab}
          />
        ) : null}
      </header>

      {legacy !== null ? (
        <LegacyNotice notice={legacy} busy={consulting} onConsult={consultMigration} />
      ) : nothing === null ? (
      <div className="superworker-stage">
        {/* The frame fills the footprint in every view — each pane scrolls what does not fit inside
            itself — and every pane inside it is a direct child, so its own `flex` does the sharing. */}
        <div className="superworker-frame is-fill" id="frame">
          {/* The overview's pane draws the session's windows over one stage: the reading above
              carries the windows and their rows, this cell only stands the pane under its tab. No
              window to draw is an empty stage with its own sentence, never a stand-in window: the
              law is "draw nothing that is not there". The standing corner hangs on the pane's own
              edge in every state — doors first, then the stage's sentence. */}
          <PaneFrame id="overview" active={effectiveTab === 'overview'} noNodes={false} fill className="superworker-ohost superworker-corner-host">
            {overview === null
              ? null
              : emptySaid === null
                ? <OverviewPane key={pageSpace} reading={overview} now={now} go={windowGo} pick={setPickedLeg} mode={overviewMode} onMode={pickOverviewMode} />
                : <OverviewEmptyStage said={emptySaid} />}
            <OverviewLaunch runnable={runnable} busy={consulting} onRoute={consultRoute} onConduct={consultConduct} />
          </PaneFrame>

          <BoardPane
            active={effectiveTab === 'nodes'}
            noNodes={noNodes}
            project={project}
            mode={nodeMode}
            onMode={pickNodeMode}
            lens={mapLens}
            onLens={pickMapLens}
            go={cellGo}
            stranded={stranded}
            relayFaults={relayFaults}
            onRefresh={() => setTick((value) => value + 1)}
            openingNode={openingNode}
            onOpenNode={(nodeId, cycle) => {
              if (openingNode === nodeId) return
              setOpeningNode(nodeId)
              void onWrite(() => port.openNodeSession(sessionId ?? '', workspaceRoot, cycle, nodeId)).finally(() => setOpeningNode(null))
            }}
            consulting={consulting}
            onConsultUnassigned={consultUnassigned}
            onTopology={openTopology}
            jump={jump}
          />

          <NotesPane
            active={effectiveTab === 'notes'}
            noNodes={noNodes}
            project={project}
            showArchived={archived}
            onShowArchived={pickArchived}
            onAdd={(text, scope, cycle) => (
              onWrite(() => port.say(sessionId ?? '', workspaceRoot, text, scope, cycle))
            )}
            onArchive={(id) => { void onWrite(() => port.write('archive', sessionId ?? '', workspaceRoot, id)) }}
            onRevive={(id) => { void onWrite(() => port.write('revive', sessionId ?? '', workspaceRoot, id)) }}
            onDelete={(instruction) => setDeleting(instruction)}
          />

          {/* This pane acts as its own page root: the `is-embed` yield marker hangs on it together
              with the page marker (`superworker-issue`), and the build gateway folds that sheet by its own
              page marker. */}
          <PaneFrame id="issue" active={effectiveTab === 'issue'} noNodes={false} className="is-frame is-embed superworker-issue" fill>
            {project === null ? null : (
              <IssuePool project={project} showOtherStates={otherStates} onShowOtherStates={pickOtherStates} />
            )}
          </PaneFrame>

          {/* The spark pool: ideas parked outside the graph. Its own page root is the pane; the
              pane's own switch decides whether the closed history joins the parked rows, and the
              write hands — park one, set one aside, and the way over to what a promotion became —
              go through the shell like every other write here. */}
          <PaneFrame id="spark" active={effectiveTab === 'spark'} noNodes={false} className="is-frame superworker-spark superworker-corner-host" fill>
            {project === null ? null : (
              <SparkPool
                project={project}
                showClosed={closedSparks}
                onShowClosed={pickClosedSparks}
                onAdd={(title, note) => (
                  onWrite(() => port.addSpark(sessionId ?? '', workspaceRoot, title, note))
                )}
                onDrop={(id) => { void onWrite(() => port.dropSpark(sessionId ?? '', workspaceRoot, id)) }}
                onDone={(id) => { void onWrite(() => port.doneSpark(sessionId ?? '', workspaceRoot, id)) }}
                onOpen={openSparkTarget}
              />
            )}
          </PaneFrame>

          {configPane}
        </div>
      </div>
      ) : props.includeGlobalSettings === true && effectiveTab === 'config' ? (
        <div className="superworker-stage">
          <div className="superworker-frame is-fill" id="frame">
            {configPane}
          </div>
        </div>
      ) : (
        <div className="superworker-none">
          <p>{nothing}</p>
          {noRecord ? (
            <React.Fragment>
              <button type="button" className="superworker-btn" disabled={consulting} onClick={consultRoute}>
                {t('panel.no-record.start')}
              </button>
              <OverviewLaunch runnable={false} busy={consulting} onRoute={consultRoute} onConduct={consultConduct} />
            </React.Fragment>
          ) : null}
        </div>
      )}

      {note === null ? null : (
        <p className="superworker-innone">{note.kind === 'said' ? note.text : failureWord(t, note.failure)}</p>
      )}

      {guideOpen ? (
        <TourDialog
          host={host}
          canStart={workspaceRoot !== '' && !pickedNone}
          busy={consulting}
          canPreset={!pickedNone}
          globalReading={guideGlobalReading}
          onPreset={onGuidePreset}
          onStart={startFromGuide}
          onSkip={closeGuide}
        />
      ) : null}

      {noticeOpen ? (
        <UsageNoticeDialog host={host} onClose={() => setOpenDoor((held) => (held === 'notice' ? null : held))} />
      ) : null}

      {deleting === null ? null : (
        <DeleteConfirm
          instruction={deleting}
          said={deleting.text ?? ''}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const id = deleting.id
            setDeleting(null)
            onWrite(() => port.write('remove', sessionId ?? '', workspaceRoot, id))
          }}
        />
      )}
    </div>
  )
}
