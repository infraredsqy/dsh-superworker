/**
 * The main panel's shell: the six-pane tab row, switching between views, the workspace selector
 * and the assembly of each pane. The pushed frame channel and its model projections live in
 * `panel-frame.ts`, the doors and the quick start in `panel-doors.tsx` and `panel-guide.tsx`, the
 * workspace selector itself in `workspace-picker.tsx`, and the settings-page pane is one shared
 * element across both stages.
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
import type { InstructionReading } from '../../model/index.ts'
import { clock, everySourceIs, nodesOf, ownersOf } from '../../model/index.ts'
import type { NodeMode, PrefField, PrefsSource, ViewId } from '../seams/prefs.ts'
import { DEFAULT_SOURCE, NODE_MODES, PANEL_PREF_FIELDS, disabledViewsOf } from '../seams/prefs.ts'
import { VIEW_MEMORY_DEFAULTS, readViewMemory, rememberView } from '../seams/view-memory.ts'
import { moveView, pinView, pinnedOrder, unpinView } from '../shared/tabs.ts'
import { TabRow, type DropSide } from './tab-row.tsx'
import { useT } from '../seams/locale.ts'
import { hasLocalNodePolicy, statedNodeHost } from '../shared/hosts.ts'
import { failureWord, finishWords, lastDoneName, legacyNoticeWords, overviewEmptySaid, readyPlanSaid } from '../shared/words.ts'
import type { Outcome } from '../shared/failure.ts'
import type { Note } from '../shared/outcome.ts'
import { writeToNote } from '../shared/outcome.ts'
import type { PanelPort } from '../seams/data.ts'
import { createCelebrationGate, factsOfLastDone, type SessionStatusSnapshot, type SessionStatusSource } from '../seams/session-status.ts'
import { NO_WORKSPACES, workspaceOf, type WorkspaceSource } from '../seams/workspaces.ts'
import { WorkspacePicker } from './workspace-picker.tsx'
import { PipelinePicker, hasPipelineRows } from './pipeline-picker.tsx'
import { PaneToolsProvider, PaneToolsSlot } from './view-tools.tsx'
import type { SessionWindows } from '../seams/session-events.ts'
import { OverviewPane, type WindowGo } from './overview.tsx'
import { LastDoneLink, OverviewEmptyStage, OverviewIdleStage } from './overview-empty.tsx'
import { OverviewLaunch } from './overview-launch.tsx'
import { OverviewFinish } from './overview-finish.tsx'
import { BoardPane } from './board.tsx'
import { MilestonesBody } from './milestones.tsx'
import type { NodeGo } from './map.tsx'
import { HELD_GROUPS } from './detail.tsx'
import type { InspectorBundle } from './node-inspector.tsx'
import { ConfigPane } from './config.tsx'
import { DeleteConfirm } from './delete-confirm.tsx'
import { UsageNoticeDialog, type PanelHost } from './notice.tsx'
import {
  selectUpdateCandidate,
  type PluginUpdateNotice,
  type PluginUpdateSnapshot,
  type PluginUpdateSource,
} from '../seams/plugin-update.ts'
import { LegacyNotice } from './legacy.tsx'
import { NotesPane } from './notes.tsx'
import { IssuePool } from './pool.tsx'
import type { JumpTarget } from './spark-jump.ts'
import { SparkPool } from './spark.tsx'
import { PaneFrame, Seg } from '../shared/widgets.tsx'
import { BucketMark } from '../shared/marks.tsx'
import { cockpitKindOf, useFrameChannel } from './panel-frame.ts'
import { usePreference, useRememberedView, useRowOrder } from './panel-hooks.ts'
import { PanelDoors } from './panel-doors.tsx'
import { QuickStartDialog, useQuickStart } from './panel-guide.tsx'
import type { WordKey } from '../locales/index.ts'

/** What the board's two drawings are called, as keys rather than as words: the row's toolbox draws them when it draws. */
const BOARD_MODE_WORDS: Readonly<Record<NodeMode, WordKey>> = {
  map: 'board.mode.map',
  detail: 'board.mode.detail',
}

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
  /**
   * The seat reads only. Every road that writes the record — the ledger's forms, the pools'
   * hands, dispatch and the consult doors, business settings, session navigation — stands down:
   * the affordances are drawn out rather than armed and refused, so a read-only seat cannot send
   * a write request no matter what is pressed. Display preferences (the panel's own switches and
   * the map's look) stay writable through their own seam.
   */
  readonly readonly?: boolean | undefined
  /** DSH-only plugin update checker and Plugins-page opener; omitted on standalone hosts. */
  readonly pluginUpdate?: PluginUpdateSource | undefined
  /**
   * The session-status face, when this host has the seam: DSH's completion reminders behind one
   * duck-typed face. Absent on hosts without it, and the celebration judgment falls back to what
   * the panel knows on its own.
   */
  readonly sessionStatus?: SessionStatusSource | undefined
}

const NO_UPDATE_SNAPSHOT: PluginUpdateSnapshot = Object.freeze({ installed: null, versions: [] })
const NO_PLUGIN_UPDATE: PluginUpdateSource = {
  getSnapshot: () => NO_UPDATE_SNAPSHOT,
  subscribe: () => () => undefined,
  ensureChecked: () => undefined,
  openPlugins: () => undefined,
}

const NO_SESSIONS: ReadonlySet<string> = new Set<string>()
/** No node-layer host override has been read yet, or none this frame can see. */
const NO_NODE_HOSTS: Readonly<Record<string, string>> = Object.freeze({})
/** No node-layer local policy has been read yet, or none this frame can see. */
const NO_NODE_CUSTOMS: ReadonlySet<string> = new Set<string>()
/** No node's own config read is still unanswered. */
const NO_NODE_HOST_UNKNOWN: ReadonlySet<string> = new Set<string>()

/**
 * One round of node-config reads, bound to the exact presence table it started from: the config
 * door's answers, the node-layer host each stated and the other local policies they carry. A node
 * absent from `answered` — still reading, refused, or its directory unlistable — has not been
 * confirmed to state no host, so its plan stays unjudged rather than borrowing the line's. Binding
 * the round to its presence object is what keeps a late answer from settling a newer frame, another
 * record or another workspace.
 */
interface NodeConfigRound {
  readonly presence: Readonly<Record<string, 'present' | 'unknown'>>
  readonly answered: ReadonlySet<string>
  readonly hosts: Readonly<Record<string, string>>
  readonly customs: ReadonlySet<string>
}
/** The status reading when this host has no session-status road at all: one stable object. */
const NO_STATUS: SessionStatusSnapshot = { readingReady: false, rows: new Map() }
const subscribeNone = (): (() => void) => () => undefined

/* The consult doors: the port's own method names, which are also the whole difference between the
 * doors still standing on this panel — one consult hand, one argument shape per door. The line
 * skill's door is deliberately not among them: conducting the line is the standing corner's old
 * road, and the 当前页 answers that ask through its own stage now. */
const CONSULT_HANDS = ['consultMigration', 'consultRoute', 'consultUnassigned', 'consultInit'] as const
type ConsultHand = (typeof CONSULT_HANDS)[number]

export function SuperworkerPanel(props: PanelProps): React.ReactElement {
  const { port, sessionId, openSession, knownSessions } = props
  /* The read-only seat: one fact the whole shell reads, so a host that cannot write never has a
   * write affordance to press. */
  const readonlySeat = props.readonly === true
  /* The ungrouped bucket represents a session's own directory. */
  const hasSession = sessionId !== undefined && sessionId.length > 0
  /* Every word this pane prints comes from here. The translator reads the active language at call
   * time, so a redraw after a language switch says the new one without anything being re-created. */
  const t = useT()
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
    if (pickedSpace === null) return undefined
    return items.find((item) => item.workspaceId === pickedSpace)
      ?? mine
      ?? items.find((item) => item.workspaceId === workspaceList.defaultWorkspaceId)
  }, [pickedSpace, mine, items, workspaceList.defaultWorkspaceId])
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
  const host: PanelHost = props.host ?? 'dsh'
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
  /* The line the board reads right now: the one pipeline context the map and the list share, named
   * by the header's picker and cleared when the workspace does — where the reader was on this page
   * is this page's own state, so it is deliberately never remembered anywhere. */
  const [boardScope, setBoardScope] = React.useState<string | null>(null)

  /* The reading channel, its watch windows and its stopwatch: one hook hands back the load, every
   * projection built from the frame, the rail's picked leg, and the beat a running span counts to. */
  const frame = useFrameChannel({
    port,
    sessionId,
    workspaceRoot,
    pickedNone,
    windows: props.windows,
    sessions: props.sessions,
    ownSession: props.ownSession,
    /* The driving host behind the dispatch plan: on this machine's own harness the relay's switch
     * is the settings document's answer — the same field the relay reads — while a foreign seat's
     * driving host is the app the seat runs in, never a document field of another host. */
    drivingHost: host === 'dsh' ? stored.dispatchHost : host,
    tab,
  })
  const {
    load, staleFailure, snapshotAt, reading, pageSpace, project, overview, stage, stranded, interruptedNodes, relayFaults, nodeConfigs,
    nodeConfigPresence, runHosts, dispatchTargets, ready, lastDone, finishedNodes, inFlight, retry, notes, birthplaces,
    setPickedLeg, now, refresh,
  } = frame
  const staleSnapshot = staleFailure !== null

  /* The node-layer host overrides, read through the config door for every node whose own config
   * file the directory layer did not confirm absent. The routing chain in the frame already carries
   * the line and driving legs; this is the narrowest leg. A read that has not answered leaves the
   * node unconfirmed — never "no override" — and the effect follows each fresh frame's presence
   * table, so a write to a node's own config re-reads it. */
  const [nodeRound, setNodeRound] = React.useState<NodeConfigRound | null>(null)
  React.useEffect(() => {
    const ids = Object.keys(nodeConfigPresence)
    if (ids.length === 0 || pickedNone || (sessionId === undefined && workspaceRoot.length === 0)) {
      setNodeRound(null)
      return undefined
    }
    let live = true
    void Promise.all(ids.map(async (id) => {
      try {
        const read = await port.readNodeConfig(sessionId ?? '', workspaceRoot, id)
        if (!read.ok) return null
        return { id, host: statedNodeHost(read.entries['host']), local: hasLocalNodePolicy(read.entries) }
      } catch {
        return null
      }
    })).then((rows) => {
      if (!live) return
      const answered = new Set<string>()
      const hosts: Record<string, string> = {}
      const customs = new Set<string>()
      for (const row of rows) {
        if (row === null) continue
        answered.add(row.id)
        if (row.host !== undefined) hosts[row.id] = row.host
        if (row.local) customs.add(row.id)
      }
      setNodeRound({ presence: nodeConfigPresence, answered, hosts, customs })
    })
    return () => { live = false }
  }, [nodeConfigPresence, pickedNone, sessionId, workspaceRoot, port])
  const nodeRoundNow = nodeRound !== null && nodeRound.presence === nodeConfigPresence ? nodeRound : null
  const nodeHosts = nodeRoundNow?.hosts ?? NO_NODE_HOSTS
  const nodeCustoms = nodeRoundNow?.customs ?? NO_NODE_CUSTOMS
  const nodeHostUnknown = React.useMemo(() => {
    const ids = Object.keys(nodeConfigPresence)
    if (ids.length === 0) return NO_NODE_HOST_UNKNOWN
    const out = new Set<string>()
    for (const id of ids) if (nodeRoundNow === null || !nodeRoundNow.answered.has(id)) out.add(id)
    return out
  }, [nodeConfigPresence, nodeRoundNow])

  const [note, setNote] = React.useState<Note | null>(null)
  React.useEffect(() => {
    /* A failure note belongs to the workspace that raised it; switching away drops it cleanly. */
    setNote(null)
  }, [pageSpace, workspaceRoot, pickedNone])
  const [deleting, setDeleting] = React.useState<InstructionReading | null>(null)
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
  const closeDoor = React.useCallback((): void => {
    setOpenDoor(null)
  }, [])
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
  /* The cell whose open-session write is in flight: that cell's own action stands disabled until
   * the write settles, success or refusal alike — settling a round takes the model minutes, and a
   * second click inside that window would open a second session on the same cell. The
   * per-workspace queue serializes opens; this gate is the cell's own completeness. */
  const [openingNode, setOpeningNode] = React.useState<string | null>(null)
  /* Whether the legacy notice's migration hand is in flight: the notice's action stands disabled
   * until the call settles, success or refusal alike — a second click inside that window would
   * open a second migration session for the same workspace. */
  const [consulting, setConsulting] = React.useState(false)

  /* The press on a cell: only when the record's session is on this machine right now does the press
   * click through. A cell is a node, not a session — a node that was never dispatched has no working
   * session to open, so the press lands on the conversation the node was **born in**, which is the one
   * place a reader can still see where it came from. Missing either the roster or the navigation
   * gateway, every cell on this screen sits quietly. */
  const cellGo = React.useMemo<NodeGo | null>(() => {
    if (readonlySeat || openSession === undefined) return null
    const known = knownSessions ?? NO_SESSIONS
    return {
      targetOf: (node) => {
        const session = birthplaces[node.id] ?? notes[node.id] ?? node.session
        return session !== undefined && session.length > 0 && known.has(session) ? session : null
      },
      open: openSession,
    }
  }, [readonlySeat, birthplaces, notes, knownSessions, openSession])

  /* The press on a window: the same two questions the map's cards are admitted by, asked of a session
   * instead of a node — DSH's navigation gateway has to be here, and the conversation has to be one
   * this machine's session list still holds. A window is drawn out of that list (the main one from the
   * sessions the record names, a child from the main conversation's own children), so the roster is
   * what keeps a press off a conversation the list has already let go: a child's last breath on the
   * page, while its leave animation runs and its session is no longer there to open. */
  const windowGo = React.useMemo<WindowGo | null>(() => {
    if (readonlySeat || openSession === undefined) return null
    const known = knownSessions ?? NO_SESSIONS
    return {
      targetOf: (session) => (session.length > 0 && known.has(session) ? session : null),
      open: openSession,
    }
  }, [readonlySeat, knownSessions, openSession])

  /* Whether this workspace has any nodes: not a single cell in the reading means none. When there
   * are none, the node-following panes each collapse to one sentence, and the header's count
   * row goes away with them — empty column heads and three zeros would be speaking for a record
   * that says nothing. The invariant "the five sources are disjoint and together the whole" holds in
   * one place, the model layer; it is not re-derived here by summing column lengths. */
  const noNodes = project !== null && project.nodes.length === 0
  /* Whether the workspace carries the current record directory. A workspace is initialized at
   * `init`, before any node or line exists, so this is the gate for project settings — not
   * `noNodes`, which only says the graph is still empty. */
  const initialized = reading !== null && reading.state === 'records'

  const emptySaid = stage.empty === null ? null : overviewEmptySaid(t, stage.empty, stage.idleInHand)

  /* Every write on the panel goes through this hand: put the sentence verbatim onto the note line,
   * and on success read again (`refresh` moves, and the reading effect above re-runs). Returning
   * "did it land" is for the "record one" row — only a landed sentence clears the box; when the
   * tool refuses, the original words stay in the box for further editing. */
  const onWrite = React.useCallback(
    (run: () => Promise<Outcome>): Promise<boolean> => {
      /* The record on screen is a stale snapshot: the facts that would name a target are the old
       * ones, so no such write goes out until a fresh reading replaces it. */
      if (staleSnapshot) return Promise.resolve(false)
      setNote(null)
      /* The loop is the shared hand (`writeToNote`): what came back reads the same on this note line
       * as it does on the settings page's. */
      return writeToNote(run, {
        note: (next) => setNote(next),
        after: (landed) => { if (landed) refresh() },
      })
    },
    [refresh, staleSnapshot],
  )

  /* The consult hand behind both nothing-to-draw notices — the legacy notice's migration action and
   * the overview's empty stage. The whole move is the host opening an agent session, so this loop
   * deliberately carries no read-again: a landed call changes nothing on this panel (the work
   * happens in the session it opens, and a re-read could only repeat the same notice), and only a
   * refusal has a word for the note line. What a landed call does do is carry the panel into the
   * session it just opened. One hand for all of them, because they differ in which door they open
   * and never in what the panel does with the answer. */
  const consult = React.useCallback((open: () => Promise<Outcome>) => {
    if (consulting || readonlySeat || staleSnapshot) return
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
  }, [consulting, openSession, readonlySeat, staleSnapshot])

  /* The drawer's launch press: one line's advance, out through the shared write hand — a landed
   * advance changes this record, so the read-again rides with it. The line's own press stands down
   * while its call is out, and the whole drawer's stand down with it: two advances in one window
   * would plan the same line twice. The session a landed advance opened is drawn here by the
   * record's own turn — the next frame fronts the windows — so this press, unlike a consult door,
   * carries no navigation of its own. */
  const [launching, setLaunching] = React.useState<string | null>(null)
  const launchCycle = React.useCallback((cycle: string): void => {
    if (launching !== null || readonlySeat || staleSnapshot) return
    setLaunching(cycle)
    void onWrite(() => port.advanceCycle(sessionId ?? '', workspaceRoot, cycle)).finally(() => {
      setLaunching((held) => (held === cycle ? null : held))
    })
  }, [launching, onWrite, port, readonlySeat, sessionId, staleSnapshot, workspaceRoot])
  /* The floating retry's write: the stranded ticket and claim are cleared, then the round opens
   * again. The same one-in-flight guard covers the press. */
  const [retrying, setRetrying] = React.useState<string | null>(null)
  const pressRetry = React.useCallback((): void => {
    const target = retry
    if (target === null || retrying !== null || readonlySeat || staleSnapshot) return
    setRetrying(target.node)
    void onWrite(() => port.retryNode(sessionId ?? '', workspaceRoot, target.cycle, target.node)).finally(() => {
      setRetrying((held) => (held === target.node ? null : held))
    })
  }, [retry, retrying, onWrite, port, readonlySeat, sessionId, staleSnapshot, workspaceRoot])
  /* The ready stage's switch companion, counted in beats: a beat toggles the drawer's fold, and
   * the beat that opens it hands the drawer's first title the reader's next stop. The drawer's own
   * listeners leave this press alone (`data-odrawer-companion`), so its beat is the only hand on
   * the fold a click of it makes. */
  const [switchBeat, setSwitchBeat] = React.useState(0)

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
  const consultUnassigned = consulters.consultUnassigned
  const consultInit = consulters.consultInit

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

  /* The quick start's memory, the machine-layer reading it shows and its one dialog. The shell hands
   * in the door's state and the write roads; the hook owns the rest. */
  const quickStart = useQuickStart({
    preferences,
    stored,
    prefsGiven: props.prefs !== undefined,
    readonly: readonlySeat,
    locked: staleSnapshot,
    keep,
    port,
    sessionId,
    workspaceRoot,
    guideDoor,
    closeDoor,
    onWrite,
    consultRoute,
  })
  const guideOpen = quickStart.guideOpen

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
   * and the reader is carried to the node page to see it. The ask lands as the shared scope too —
   * a line the reader asked for is the context the board opens under, both drawings reading it. */
  const openOnMap = React.useCallback((target: JumpTarget): void => {
    setJump(target)
    if (target.kind === 'cycle') setBoardScope(target.id)
    else {
      /* A cell leads with the line that owns it, so the ask lands as that line's scope; a cell no
       * line owns (or one the record no longer holds) reads the whole workspace, where it is drawn. */
      const asked = project?.nodeById[target.id]
      setBoardScope(asked === undefined ? null : (ownersOf(asked)[0] ?? null))
    }
    pickNodeMode('map')
    pickView('nodes')
  }, [project, pickNodeMode, pickView])
  const openSparkTarget = openOnMap

  const openTopology = React.useCallback((cycleId: string): void => {
    openOnMap({ kind: 'cycle', id: cycleId })
  }, [openOnMap])

  const openInspectorNode = React.useCallback((nodeId: string): void => {
    openOnMap({ kind: 'node', id: nodeId, inspect: true })
  }, [openOnMap])

  const openMilestoneNode = React.useCallback((cycleId: string, nodeId: string): void => {
    setJump({ kind: 'node', id: nodeId })
    setBoardScope(cycleId)
    pickNodeMode('map')
    pickView('nodes')
  }, [pickNodeMode, pickView])

  const sessionHosts = React.useMemo<Readonly<Record<string, string>>>(() => {
    const out: Record<string, string> = {}
    for (const [nodeId, runHost] of Object.entries(runHosts)) {
      const sid = notes[nodeId]
      if (sid !== undefined && sid.length > 0 && runHost.length > 0) out[sid] = runHost
    }
    return out
  }, [notes, runHosts])

  /* Opening a finished line's result: jump to the last node's session when this machine still holds
   * it; otherwise open the pipeline map and leave a quiet fallback notice. */
  const openResult = React.useCallback((cycleId: string, session: string | undefined): void => {
    if (session !== undefined && session.length > 0 && openSession !== undefined && (knownSessions ?? NO_SESSIONS).has(session)) {
      openSession(session)
      return
    }
    openTopology(cycleId)
    setNote({ kind: 'said', text: t('overview.finish.fallback') })
  }, [knownSessions, openSession, openTopology, t])

  /* The quiet foot the ready and turned-over stages share: the way back to what finished last —
   * on this machine's session when the record names one and it is still here, on the finished
   * line's own map when it is not. No time word rides it: a jump does not say how long ago. */
  const lastDoneFoot = lastDone === null ? undefined : (
    <LastDoneLink
      label={t('overview.lastdone.label')}
      name={lastDoneName(lastDone)}
      aria={t('overview.lastdone.aria')}
      onPress={() => openResult(lastDone.cycleId, lastDone.lastNodeSessionId)}
    />
  )

  /* The completion celebration. The judgment is upstream's (`seams/session-status.ts`): the
   * finished line's facts over the finished line's own road — DSH's unread reminder when this host
   * has the table, the known-sessions fallback when it does not — with the dedupe ledger behind
   * it, one workspace to a ledger. The ledger's key is the frame's own canonical root, so two
   * spellings of one workspace keep one memory. */
  const statusSource = props.sessionStatus
  const statusSnapshot = React.useSyncExternalStore(
    statusSource?.subscribe ?? subscribeNone,
    statusSource?.getSnapshot ?? ((): SessionStatusSnapshot => NO_STATUS),
    statusSource?.getSnapshot ?? ((): SessionStatusSnapshot => NO_STATUS),
  )
  const celebrationGate = React.useMemo(() => createCelebrationGate(pageSpace), [pageSpace])
  /* The page's own beat of "this completion was read": filing the memory is a write to the
   * browser store, which no reading here subscribes to, so the judgment re-asks only when this
   * counter moves. Without it a landed 知道了 would file the ledger and leave the band standing. */
  const [celebrationRead, setCelebrationRead] = React.useState(0)
  const celebration = React.useMemo(() => {
    if (lastDone === null) return null
    const facts = factsOfLastDone(lastDone)
    const verdict = celebrationGate.judge({
      facts,
      ...(statusSource !== undefined ? { status: statusSnapshot } : {}),
      knownSessions: knownSessions ?? NO_SESSIONS,
      baselineAt: celebrationGate.baselineAt,
    })
    return verdict.celebrate ? { ...verdict, cycleId: lastDone.cycleId } : null
  }, [celebrationGate, lastDone, statusSource, statusSnapshot, knownSessions, celebrationRead])
  /* The two moves, and they are one verb: this completion is read. `知道了` files it — and clears
   * the host's unread dot beside it, when the host both can and is ready; `查看结果` files it and
   * opens the finished line's result, on this machine's session when it is still here, on the
   * record's node page (the line's own map) when it is not. */
  const acknowledgeFinish = React.useCallback((open: boolean): void => {
    if (celebration === null) return
    celebrationGate.mark(celebration.key)
    setCelebrationRead((beat) => beat + 1)
    if (statusSource?.mark !== undefined && statusSnapshot.readingReady) statusSource.mark(celebration.sessionId, false)
    if (!open) return
    openResult(celebration.cycleId, celebration.sessionId)
  }, [celebration, celebrationGate, statusSource, statusSnapshot, openResult])

  const configNodes = React.useMemo(
    () => (project === null ? [] : project.nodes.map((node) => ({ id: node.id, ...(node.title !== undefined ? { title: node.title } : {}), owners: ownersOf(node) }))),
    [project],
  )
  /* What the workspace holds, in the one arithmetic the row's toolbox says for the board: the
   * sections whose cells are in hand, counted by the same `nodesOf` the list groups by, over the
   * whole record — the count is a reading of the workspace, not of the drawing in front. A section
   * with nothing in it draws nothing: a zero is not a reading the row owes. */
  const heldPills = React.useMemo(
    () => (project === null ? [] : HELD_GROUPS
      .map((group) => {
        const nodes = nodesOf(group.key, null, project)
        const n = group.key === 'run' ? nodes.filter(node => !interruptedNodes.has(node.id)).length : nodes.length
        return { group, n }
      })
      .filter((one) => one.n > 0)),
    [project, interruptedNodes],
  )

  /* The node page's inspector slot, declared here once and carried to the map as one field: the
   * seat facts the focused card's inspector needs to read and write this workspace's node overrides.
   * The note hand is the shell's own state setter, born stable; the rest is this render's seat. */
  const inspector = React.useMemo<InspectorBundle>(() => ({
    port,
    sessionId: sessionId ?? '',
    workspaceRoot,
    host,
    onNote: setNote,
    /* The node overrides ride this same record: a stale snapshot still opens the inspector to read
     * and browse, but its form draws out and sends no write. */
    readOnly: staleSnapshot,
  }), [port, sessionId, workspaceRoot, host, staleSnapshot])

  /* Whether this screen has anything to say. Picking "ungrouped" while this session has a home
   * means that pane has no record under it; none of the five sources listed means this workspace
   * has no such record; listed but none parseable means unreadable. Each is one sentence in place
   * of the body — the plaque and the workspace selector stay with it. The record's own absence
   * (`noRecord`) is the one nothing that keeps the tabs: the six views stand wherever the panel
   * stands, and that sentence is each of their whole content, so the row stays and every view says
   * it. The rest are states of this screen itself, not of the record, and they still take the tabs
   * away with the body. */
  const noRecord = reading !== null && reading.state === 'uninitialized'
  const unreadable = reading !== null && everySourceIs(reading, 'unusable')
  const hardFailure = !pickedNone && load.phase !== 'no-workspace' && (load.phase === 'failed' || unreadable)
  const nothing = pickedNone
    ? t('panel.ungrouped-empty')
    : load.phase === 'no-workspace'
      ? t('panel.no-workspace')
      : load.phase === 'failed'
        ? failureWord(t, load.failure)
        : noRecord
          ? t('panel.no-record')
          : unreadable
            ? t('panel.unreadable')
            : null
  const emptyHasRecords = stage.empty === 'no-nodes'
    && reading !== null
    && (reading.instructions.length > 0 || Object.keys(reading.issues).length > 0 || Object.keys(reading.sparks).length > 0)
  const emptyAction = stage.empty === 'no-nodes'
    ? (readonlySeat ? undefined : {
      label: consulting ? t('overview.idle.opening') : t('overview.idle.done.cta'),
      primary: true,
      busy: consulting || staleSnapshot,
      onPress: consultRoute,
    })
    : stage.empty === 'no-session' || stage.empty === 'no-window'
      ? {
        label: t('overview.empty.view-pipeline'),
        onPress: () => pickView('nodes'),
      }
      : undefined

  /* The 当前页's cockpit: which of the frameless idle stages fronts the pane, judged once from the
   * record's own facts. A line being worked or standing at a person's gate fronts the windows
   * instead — the cockpit is the idle page's stage, never a second drawing over a live one. */
  const cockpitKind = React.useMemo(
    () => cockpitKindOf({ noRecord, inFlight, readyCount: ready.length, runnable, finished: lastDone !== null }),
    [noRecord, inFlight, ready.length, runnable, lastDone],
  )
  /* Which ready line the ready stage fronts: the record's first, then the one the reader moved up
   * with the drawer's switch — held on this screen, let go when the workspace changes or when the
   * line it names is no longer waiting. */
  const [featured, setFeatured] = React.useState<string | null>(null)
  React.useEffect(() => {
    setFeatured(null)
    setBoardScope(null)
  }, [pageSpace])
  const featuredId = React.useMemo(() => {
    if (cockpitKind !== 'ready') return null
    const first = ready[0]
    if (first === undefined) return null
    return featured !== null && ready.some((one) => one.id === featured) ? featured : first.id
  }, [cockpitKind, ready, featured])
  const featuredPlan = React.useMemo(
    () => (featuredId === null ? undefined : ready.find((one) => one.id === featuredId)),
    [ready, featuredId],
  )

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
      key={workspaceRoot || sessionId}
      port={port}
      sessionId={sessionId ?? ''}
      workspaceRoot={workspaceRoot}
      initialized={initialized}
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
      readonly={readonlySeat}
      snapshot={staleSnapshot}
      nodeConfigs={configAlone ? undefined : nodeConfigs}
      nodes={configAlone ? [] : configNodes}
      onInspectNode={readonlySeat ? undefined : openInspectorNode}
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

  /* The map's dotted ground is the page's own surface while the map drawing is the one in front: the
   * page root wears this state so the stylesheet can let the field take the page's whole footprint to
   * its edges, the header and the band keeping their own inset (`map/drawing.css`). The other views and the
   * board's other two drawings keep the padded footprint. */
  const mapPage = nothing === null && legacy === null && effectiveTab === 'nodes' && nodeMode === 'map' && !noNodes
  /* The 当前页 cockpit's ground, the map page's `is-map` in the other direction: while one of the
   * three cockpit stages owns the page — the welcome (which stands in every tab: with no record the
   * whole content area is the welcome), the ready stage or the turned-over stage on the 当前页's own
   * tab — or while the celebration stands over it, the page carries its own surface out to the
   * padding box's edges (`overview/cockpit.css`), so the view's ground is the page's, not a card floating
   * inside it with the app's base showing round the padding ring. The other views keep the padded
   * footprint and whatever ground sits behind the page. */
  const cockpitSurface = (noRecord && !configAlone) || (effectiveTab === 'overview' && (cockpitKind !== null || celebration !== null))
  /* The header's pipeline picker is up only while the board is in front and the record holds a line
   * to name; the page states that same fact so the map's corner pill stands down only under it. */
  const pipelinePicker = effectiveTab === 'nodes' && !noNodes && hasPipelineRows(project)

  return (
    <PaneToolsProvider>
      <div
        className={`superworker-page${mapPage ? ' is-map' : ''}${cockpitSurface ? ' is-cockpit' : ''}`}
        data-pipeline-picker={pipelinePicker ? '' : undefined}
        ref={pageBox}
      >
     <header className="superworker-head">
        <div className="superworker-head-top">
          <div className="superworker-head-left">
            <span className="superworker-brand">{t('brand.mark')}</span>
            {items.length === 0 ? null : (
            <WorkspacePicker
              items={items}
              chosenId={chosen?.workspaceId ?? ''}
              sessionless={!hasSession}
              onPick={(workspaceId) => {
                setPickedSpace(workspaceId.length === 0 ? null : workspaceId)
                workspaceStore.onPick?.(workspaceId)
              }}
            />
            )}
            {/* The pipeline picker stands while the board is the page in front: the pipeline context
                is the board's own question, and the picker names it where the workspace is named.
                The picker stands down by itself when the record holds no line to name. */}
            {pipelinePicker ? (
              <PipelinePicker
                id="superworker-pipeline"
                project={project}
                scope={boardScope}
                onScope={setBoardScope}
                lens={mapLens}
                onLens={pickMapLens}
              />
            ) : null}
          </div>
          <div className="superworker-head-right">
            <PanelDoors
              updateNotice={updateNotice}
              updateOpen={updateOpen}
              onToggleUpdate={() => pressDoor('update')}
              onCloseUpdate={closeDoor}
              onDismissUpdate={(version) => {
                setDismissedVersion(version)
                /* Only a writable settings document remembers the dismissal; on any other seat the
                 * mirror above keeps it for this session, the same accepted degradation as the quick
                 * start's memory. */
                if (preferences.status === 'ready' && preferences.writable) {
                  keep(PANEL_PREF_FIELDS.updateDismissedVersion, version)
                }
              }}
              onOpenPlugins={() => updateSource.openPlugins()}
              noticeOpen={noticeOpen}
              onToggleNotice={() => pressDoor('notice')}
              showGuide={!readonlySeat}
              guideOpen={guideOpen}
              onToggleGuide={() => pressDoor('guide')}
              showSettings={props.includeGlobalSettings === true || ((nothing === null || noRecord) && legacy === null)}
              settingsActive={effectiveTab === 'config'}
              onPressSettings={pressSettings}
            />
          </div>
        </div>
        {(nothing === null || noRecord) && legacy === null ? (
          <div className="superworker-navrow">
            <TabRow
              order={visiblePinned}
              disabled={disabledViews}
              active={effectiveTab}
              onPick={pickView}
              onPin={pinTab}
              onUnpin={unpinTab}
              onMove={moveTab}
            />
            {/* The row's other end: what the page in front is holding. The board's own pair — the
                drawing switch and the count of what is in hand — moved here out of the band the page
                used to carry, so the page keeps no third row; a view that mounts nothing leaves the
                end with nothing to draw. */}
            <div className="superworker-head-tools">
              {project !== null && !noNodes && effectiveTab === 'nodes' ? (
                <React.Fragment>
                  {/* How much is in hand, counted the way the board counted it in the band: the
                      sections whose cells are in hand, over the whole record — a reading of the
                      workspace, not of the drawing in front, so a line the map is scoped to cannot
                      hide the rest of it. Nothing in hand is no pill at all. */}
                  <div className="superworker-count">
                    {heldPills.map((one) => (
                      <span key={one.group.key} className="superworker-pill">
                        <BucketMark bucket={one.group.bucket} />
                        <b className="superworker-num">{String(one.n)}</b>
                        {t(one.group.word)}
                      </span>
                    ))}
                  </div>
                  <Seg
                    ariaLabel={t('board.mode.aria')}
                    options={NODE_MODES.map((mode) => ({
                      id: mode,
                      word: t(BOARD_MODE_WORDS[mode]),
                      buttonId: `node-mode-${mode}`,
                    }))}
                    picked={nodeMode}
                    onPick={pickNodeMode}
                  />
                </React.Fragment>
              ) : null}
              <PaneToolsSlot view={effectiveTab} />
            </div>
          </div>
        ) : null}
      </header>

      {staleSnapshot && legacy === null ? (
        <div className="superworker-snapshot-bar" role="status">
          <span className="superworker-snapshot-tag">{t('panel.snapshot.readonly')}</span>
          <span className="superworker-snapshot-text">
            {snapshotAt !== null
              ? t('panel.snapshot.stale', { time: clock(new Date(snapshotAt)) })
              : t('panel.snapshot.stale.bare')}
          </span>
          <button type="button" className="superworker-btn superworker-snapshot-act" onClick={refresh}>
            {t('panel.snapshot.reconnect')}
          </button>
        </div>
      ) : null}

      {legacy !== null ? (
      <LegacyNotice
        notice={legacy}
        busy={consulting || staleSnapshot}
        busyLabel={consulting ? t('overview.idle.opening') : undefined}
        readonly={readonlySeat}
        skin={stored.mapStyle}
        onConsult={consultMigration}
      />
      ) : nothing === null ? (
      <div className="superworker-stage">
        {/* The frame fills the footprint in every view — each pane scrolls what does not fit inside
            itself — and every pane inside it is a direct child, so its own `flex` does the sharing. */}
        <div className="superworker-frame is-fill" id="frame">
          {/* The overview's pane draws one stage over the record: while a line is being worked or
              stands at a person's gate, the session's windows (`overview === null` guards the very
              first beat); while the record idles, the cockpit's frameless stage — the ready state,
              the turned-over one, or, for the corners neither claims, the older empty sentence.
              The launch drawer hangs on the page itself (below), not in the pane: only the page's
              edge is the edge the reader sees. */}
          <PaneFrame id="overview" active={effectiveTab === 'overview'} noNodes={false} fill className="superworker-ohost superworker-corner-host">
            {cockpitKind !== null ? (
              cockpitKind === 'ready' ? (
                <OverviewIdleStage
                  kind="ready"
                  skin={stored.mapStyle}
                  title={t('overview.idle.ready.title', { title: featuredPlan === undefined ? '' : featuredPlan.title ?? featuredPlan.id })}
                  detail={featuredPlan === undefined ? undefined : readyPlanSaid(t, featuredPlan)}
                  primary={readonlySeat ? undefined : {
                    label: launching !== null ? t('overview.idle.ready.busy') : t('overview.idle.ready.cta'),
                    glyph: 'start',
                    busy: launching !== null || consulting || staleSnapshot,
                    onPress: () => { if (featuredId !== null) launchCycle(featuredId) },
                  }}
                  aside={ready.length > 1 ? (
                    <button
                      type="button"
                      className="superworker-btn superworker-oidle-switch"
                      data-odrawer-companion=""
                      onClick={() => setSwitchBeat((beat) => beat + 1)}
                    >
                      {t('overview.idle.switch')}
                    </button>
                  ) : undefined}
                  foot={lastDoneFoot}
                />
              ) : (
                <OverviewIdleStage
                  kind="done"
                  skin={stored.mapStyle}
                  title={t('overview.idle.done.title')}
                  detail={t('overview.idle.done.body')}
                  primary={readonlySeat ? undefined : {
                    label: consulting ? t('overview.idle.opening') : t('overview.idle.done.cta'),
                    glyph: 'init',
                    busy: consulting || staleSnapshot,
                    onPress: consultRoute,
                  }}
                  aside={disabledViews.has('wins') ? undefined : (
                    <button
                      type="button"
                      className="superworker-btn superworker-oidle-aside"
                      onClick={() => pickView('wins')}
                    >
                      {t('overview.idle.done.wins')}
                    </button>
                  )}
                  foot={lastDoneFoot}
                />
              )
            ) : overview === null
              ? null
              : emptySaid === null
                ? <OverviewPane
                    key={pageSpace}
                    reading={overview}
                    now={now}
                    go={windowGo}
                    pick={setPickedLeg}
                    mode={overviewMode}
                    onMode={pickOverviewMode}
                    mapStyle={stored.mapStyle}
                    hosts={sessionHosts}
                    onRetry={readonlySeat || retry === null ? undefined : pressRetry}
                    retryLabel={t('overview.retry')}
                    retryBusy={retrying !== null || staleSnapshot}
                  />
                : <OverviewEmptyStage
                    said={emptySaid}
                    note={emptyHasRecords ? t('overview.empty.has-records') : undefined}
                    skin={stored.mapStyle}
                    action={emptyAction}
                  />}
          </PaneFrame>

          <BoardPane
            active={effectiveTab === 'nodes'}
            noNodes={noNodes}
            project={project}
            mode={nodeMode}
            onMode={pickNodeMode}
            scope={boardScope}
            onScope={setBoardScope}
            mapStyle={stored.mapStyle}
            lens={mapLens}
            onLens={pickMapLens}
            go={cellGo}
            stranded={stranded}
            interruptedNodes={interruptedNodes}
            relayFaults={relayFaults}
            runHosts={runHosts}
            dispatchTargets={dispatchTargets}
            nodeHosts={nodeHosts}
            nodeHostUnknown={nodeHostUnknown}
            nodeCustoms={nodeCustoms}
            viewer={host}
            onRefresh={refresh}
            openingNode={openingNode}
            nodeConfigs={readonlySeat ? undefined : nodeConfigs}
            onInspectNode={readonlySeat ? undefined : openInspectorNode}
            inspector={readonlySeat ? undefined : inspector}
            onOpenNode={readonlySeat || staleSnapshot ? undefined : (nodeId, cycle) => {
              if (openingNode === nodeId) return
              setOpeningNode(nodeId)
              void onWrite(() => port.openNodeSession(sessionId ?? '', workspaceRoot, cycle, nodeId)).finally(() => setOpeningNode(null))
            }}
            consulting={consulting}
            onConsultUnassigned={readonlySeat || staleSnapshot ? undefined : consultUnassigned}
            onTopology={openTopology}
            onOpenWins={disabledViews.has('wins') ? undefined : () => pickView('wins')}
            jump={jump}
          />

          {/* The delivered past, as its own place: the view a finished line is read in. It keeps the
              chronicle's folded entries whole — the past is read entire, whatever the board's scope
              says — and the way into a line's own map is its topology ask. */}
          <PaneFrame id="wins" active={effectiveTab === 'wins'} noNodes={noNodes} className="superworker-wins" fill>
            {project === null ? null : (
              <MilestonesBody
                project={project}
                go={cellGo}
                hidden={false}
                runHosts={runHosts}
                viewer={host}
                onTopology={openTopology}
                onLocateNode={openMilestoneNode}
              />
            )}
          </PaneFrame>

          <NotesPane
            active={effectiveTab === 'notes'}
            noNodes={noNodes}
            project={project}
            showArchived={archived}
            onShowArchived={pickArchived}
            readonly={readonlySeat || staleSnapshot}
            onAdd={(text, scope, cycle) => (
              onWrite(() => port.say(sessionId ?? '', workspaceRoot, text, scope, cycle))
            )}
            onArchive={(id) => onWrite(() => port.write('archive', sessionId ?? '', workspaceRoot, id))}
            onRevive={(id) => onWrite(() => port.write('revive', sessionId ?? '', workspaceRoot, id))}
            onDelete={(instruction) => { if (!staleSnapshot) setDeleting(instruction) }}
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
                readonly={readonlySeat || staleSnapshot}
                onAdd={(title, note) => (
                  onWrite(() => port.addSpark(sessionId ?? '', workspaceRoot, title, note))
                )}
                onDrop={(id) => onWrite(() => port.dropSpark(sessionId ?? '', workspaceRoot, id))}
                onDone={(id) => onWrite(() => port.doneSpark(sessionId ?? '', workspaceRoot, id))}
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
        noRecord ? (
          /* The uninitialized workspace's own stage: the cockpit's welcome. One move — the
           * initialization session, whose skill runs `init` itself — and the one sentence saying
           * where the record will live. The drawer and the corner have no business here: nothing
           * waits to be launched, and a door that cannot open says nothing at all. */
          <div className="superworker-none is-welcome">
            <OverviewIdleStage
              kind="uninit"
              skin={stored.mapStyle}
              title={t('overview.idle.welcome.title')}
              detail={t('overview.idle.welcome.body')}
              primary={readonlySeat ? undefined : {
                label: consulting ? t('overview.idle.opening') : t('overview.idle.welcome.cta'),
                glyph: 'init',
                busy: consulting || staleSnapshot,
                onPress: consultInit,
              }}
              foot={<p className="superworker-oidle-hint">{t('overview.idle.welcome.hint')}</p>}
            />
          </div>
        ) : hardFailure ? (
          <div className={`superworker-none is-recovery${stored.mapStyle !== 'plain' ? ' is-glow' : ''}`}>
            <svg className="superworker-none-mark" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5" />
              <circle cx="12" cy="16.5" r="0.6" fill="currentColor" stroke="none" />
            </svg>
            <h2 className="superworker-none-title">
              {unreadable ? t('panel.unreadable.title') : t('panel.disconnected.title')}
            </h2>
            <p className="superworker-none-body">
              {unreadable ? t('panel.unreadable.body') : nothing}
            </p>
            <button type="button" className="superworker-btn superworker-none-act" onClick={refresh}>
              {load.phase === 'failed' && load.failure.code === 'not-connected'
                ? t('panel.snapshot.reconnect')
                : t('panel.retry-read')}
            </button>
          </div>
        ) : (
          <div className={`superworker-none${stored.mapStyle !== 'plain' ? ' is-glow' : ''}`}>
            <p>{nothing}</p>
          </div>
        )
      )}

      {/* The launch drawer hangs on the page itself, not in the pane: the handle pins to the page's
          own right edge (`overview/drawer.css`) — the edge the reader sees — where the pane would have
          stopped it one padding-ring short, and the pane box would have clipped anything asked to
          reach past it. The reaches it kept from standing inside the pane: the whole control was
          hidden with the pane's tab, and it never stood over a notice (the stage's own gate), so
          the gate here keeps both. The celebration stands over it and the whole control stands
          down (`hidden`), as before. */}
      {!readonlySeat && legacy === null && nothing === null && effectiveTab === 'overview' ? (
        <OverviewLaunch
          ready={ready}
          featured={featuredId}
          hidden={celebration !== null}
          busy={consulting || launching !== null || staleSnapshot}
          onFeature={setFeatured}
          onLaunch={launchCycle}
          onRoute={consultRoute}
          switchBeat={switchBeat}
        />
      ) : null}

      {/* The celebration is the page's own takeover, not a card inside the pane: it lays over the
          whole footprint — the mask and the band reach the page's edges (`overview/celebration.css`), where the
          pane used to stop them at the padding ring. The reach stays what it was: the pane this
          stood in was hidden with its tab, so the gate keeps it to the 当前页's own tab. */}
      {celebration === null || lastDone === null || effectiveTab !== 'overview' ? null : (
        <OverviewFinish
          plain={stored.mapStyle === 'plain'}
          title={finishWords(t, lastDone, finishedNodes).title}
          detail={finishWords(t, lastDone, finishedNodes).detail}
          ackLabel={t('overview.finish.ack')}
          viewLabel={t('overview.finish.view')}
          onAcknowledge={() => acknowledgeFinish(false)}
          onView={() => acknowledgeFinish(true)}
        />
      )}

      {note === null ? null : (
        <p className="superworker-innone">{note.kind === 'said' ? note.text : failureWord(t, note.failure)}</p>
      )}

      <QuickStartDialog
        open={guideOpen}
        host={host}
        canStart={workspaceRoot !== '' && !pickedNone}
        busy={consulting || staleSnapshot}
        canPreset={!pickedNone && !staleSnapshot}
        globalReading={quickStart.guideGlobalReading}
        globalStatus={quickStart.guideGlobalStatus}
        presetError={quickStart.presetError}
        onRetryGlobal={quickStart.retryGuideGlobal}
        onPreset={quickStart.onPreset}
        onStart={quickStart.startFromGuide}
        onSkip={quickStart.closeGuide}
      />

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
            if (!staleSnapshot) void onWrite(() => port.write('remove', sessionId ?? '', workspaceRoot, id))
          }}
        />
      )}
      </div>
    </PaneToolsProvider>
  )
}
