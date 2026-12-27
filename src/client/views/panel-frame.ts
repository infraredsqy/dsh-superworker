/**
 * The panel's reading channel: the one pushed frame stream (the five records and the record's
 * session side), the session-window holdings the overview reads, and the stopwatch beat that keeps
 * a running span counting between frames. The model projections built over that channel live here
 * too, so the panel shell only takes the answers and draws them.
 */
import * as React from 'react'
import type {
  LastDoneReading,
  OverviewReading,
  OverviewSnapshot,
  ProjectReading,
  ReadyCycleReading,
  StageReading,
} from '../../model/index.ts'
import {
  dispatchCycleOf,
  owedSessions,
  readBirthplaces,
  readJudgement,
  readLastDone,
  readOverview,
  readProject,
  readReadyCycles,
  readRelayFaultsMap,
  readSessions,
  readStage,
  strandedCycleOf,
} from '../../model/index.ts'
import type { SuperworkerReading } from '../../host/contract.ts'
import type { Load as LoadOf } from '../shared/outcome.ts'
import type { PanelPort } from '../seams/data.ts'
import type { ViewId } from '../seams/prefs.ts'
import { NO_WINDOWS, type SessionWindows } from '../seams/session-events.ts'
import { knownByIdOf } from '../shared/sessions-view.ts'
import { READING_CAPACITY } from './overview-geom.ts'

/**
 * How far one reading has got, widened with this shell's own phase. Which words a failure reads as is
 * decided where it is drawn.
 *
 * `space` rides only the arm that has a reading, and it is the record that reading was read for —
 * the frame's own root, canonical. It is kept *inside* that state rather than beside it because the
 * two are one fact: a reading and the record it is a reading of may never be drawn one commit apart,
 * or the stage would be keyed to one record while drawing another.
 */
export type FrameLoad =
  | (LoadOf<SuperworkerReading> & { readonly space?: string })
  /**
   * Nothing to read and no failure to speak of: a seat with no session of its own has not picked a
   * workspace yet. The reading never falls back to a guessed root here — an empty pick reads
   * nothing, so a frameless seat draws this phase instead of some other workspace's record.
   */
  | { readonly phase: 'no-workspace' }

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

/** The node ids carrying a non-empty `config.json` override when none have been read. */
const NO_NODE_CONFIGS: ReadonlySet<string> = new Set<string>()

export interface FrameChannel {
  readonly load: FrameLoad
  readonly reading: SuperworkerReading | null
  readonly pageSpace: string
  readonly project: ProjectReading | null
  readonly overview: OverviewReading | null
  readonly stage: StageReading
  /** Every line waiting to be launched, in record order (`readReadyCycles`). */
  readonly ready: readonly ReadyCycleReading[]
  /** The delivered line that finished last (`readLastDone`); `null` when none stands. */
  readonly lastDone: LastDoneReading | null
  /**
    * How many distinct cells the finished line delivered, when the record names them; the count a
    * completion says differs from `lastDone.completedCount` when a line reran a cell — the steps
    * counted there would say one node twice.
    */
  readonly finishedNodes: number | null
  /** Whether any line is being worked or stands at a person's gate: the cockpit stands down while it is. */
  readonly inFlight: boolean
  /**
    * The broken main window's own cell — the line and node the floating retry names. `null` while
    * no break stands on the main window, or the window works no cell this record can name.
    */
  readonly retry: Readonly<{ cycle: string; node: string }> | null
  readonly stranded: Record<string, string>
  readonly relayFaults: ReturnType<typeof readRelayFaultsMap>
  readonly nodeConfigs: ReadonlySet<string>
  readonly notes: Readonly<Record<string, string>>
  readonly birthplaces: Readonly<Record<string, string>>
  readonly setPickedLeg: React.Dispatch<React.SetStateAction<string | null>>
  readonly now: number
  /** Re-arm the frame read after a write of this panel's own landed. */
  readonly refresh: () => void
}

/** The 当前页's three idle states, in the frame's own words; `null` is "no cockpit here". */
export type CockpitKind = 'uninit' | 'ready' | 'done'

/** What one cockpit judgment reads — all of it record facts the frame already holds. */
export interface CockpitInput {
  /** The workspace has no `.superworker/` record at all. */
  readonly noRecord: boolean
  /** Some line is being worked or stands at a person's gate: the windows are the subject, not the cockpit. */
  readonly inFlight: boolean
  /** How many lines wait to be launched (`readReadyCycles`). */
  readonly readyCount: number
  /** Whether the record still holds an undelivered cell (`StageReading.runnable`). */
  readonly runnable: boolean
  /** Whether a delivered line stands in the record (`readLastDone` answered) — the turned-over fact. */
  readonly finished: boolean
}

/**
 * Which idle state the 当前页 fronts, judged once from the record's own facts:
 *
 * - no record → the welcome stage, whatever else is true;
 * - a line in flight or at a gate → no cockpit: the stage shows the line;
 * - lines waiting to be launched → the ready stage, even while the finished sessions of the last
 *   line are still drawable here (the cockpit is the upgrade over holding that last conversation);
 * - nothing left to launch and no undelivered cell, with a delivered line in the record → the
 *   turned-over stage;
 * - anything else — a record whose leftovers are odd corners (a fresh record with no nodes, work
 *   only this machine cannot see) → no cockpit; the older empty sentences still say those.
 */
export function cockpitKindOf(input: CockpitInput): CockpitKind | null {
  if (input.noRecord) return 'uninit'
  if (input.inFlight) return null
  if (input.readyCount > 0) return 'ready'
  if (!input.runnable && input.finished) return 'done'
  return null
}

export function useFrameChannel(options: {
  readonly port: PanelPort
  readonly sessionId: string | undefined
  readonly workspaceRoot: string
  readonly pickedNone: boolean
  readonly windows: SessionWindows | undefined
  readonly sessions: unknown
  readonly ownSession: string | undefined
  readonly tab: ViewId
}): FrameChannel {
  const { port, sessionId, workspaceRoot, pickedNone, tab } = options
  const [load, setLoad] = React.useState<FrameLoad>({ phase: 'loading' })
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
  /* Node ids carrying a non-empty `.superworker/nodes/<id>/config.json` override file. */
  const [nodeConfigs, setNodeConfigs] = React.useState<ReadonlySet<string>>(NO_NODE_CONFIGS)
  const [alive, setAlive] = React.useState<ReadonlySet<string> | null>(null)
  /* Whether the record's session side has answered on this pass. An empty set of notes is only "the
     record names no session" once it has: before that it means "not read yet", and the overview's
     empty stage would say the wrong one of its three sentences for a beat and take it back. */
  const [sessionsRead, setSessionsRead] = React.useState(false)
  /* The session-event windows behind the overview: one external store, read the same way every
     pushed state here is read — its durable events and, beside them, the windows' transient live
     chunks (the streaming step's own half, redrawn at the animation frame by the forwarding half).
     Absent, every window simply draws no rows. */
  const windows = options.windows ?? NO_WINDOWS
  const events = React.useSyncExternalStore(windows.subscribe, windows.getSnapshot, windows.getSnapshot)
  const live = React.useSyncExternalStore(windows.subscribe, windows.getLive, windows.getLive)
  /* Which moment the read happened at: fixed on the fetch beat. Everything displays by it — the
     reading already carries this moment; "now" is never fetched separately. It is the frame's moment
     and only ever the frame's: the stopwatch beat below does not move it. */
  const [at, setAt] = React.useState<Date>(() => new Date())
  /* The stopwatch beat's own moment, in epoch milliseconds: the one reading a running span is measured
     to while the frames stand still. It is deliberately *not* `at` — see the beat's own note below. */
  const [now, setNow] = React.useState<number>(() => Date.now())
  const [tick, setTick] = React.useState(0)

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
      /* A seat with no session reads only a workspace it named: the host resolves an empty root
       * through the session side, and there is no session to fall back through — so before the
       * reader picks one, nothing is read and the stage says the pick is missing. */
      if (workspaceRoot.length === 0) {
        setLoad((held) => (held.phase === 'no-workspace' ? held : { phase: 'no-workspace' }))
        return undefined
      }
    } else if (pickedNone) {
      return undefined
    }
    let live = true
    setLoad((held) => (held.phase === 'ok' ? held : { phase: 'loading' }))
    const off = port.watch(sessionId ?? '', workspaceRoot, (frame) => {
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
        setNodeConfigs(NO_NODE_CONFIGS)
        setAlive(null)
        setSessionsRead(false)
        return
      }
      setNotes(readSessions(frame.sessions.notes))
      setBirthplaces(readBirthplaces(frame.sessions.notes))
      setClaims(frame.sessions.claims)
      setTickets(frame.sessions.tickets ?? NO_TICKETS)
      setRelayFaultsRaw(frame.sessions.relayFaults ?? {})
      setNodeConfigs(
        frame.sessions.nodeConfigs === undefined || frame.sessions.nodeConfigs.length === 0
          ? NO_NODE_CONFIGS
          : new Set(frame.sessions.nodeConfigs),
      )
      setAlive(frame.sessions.alive === null ? null : new Set(frame.sessions.alive))
      setSessionsRead(true)
    })
    return () => {
      live = false
      off()
    }
  }, [port, sessionId, workspaceRoot, tick, pickedNone])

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
  const knownHere = React.useMemo(() => knownByIdOf(options.sessions), [options.sessions])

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
      sessions: (options.sessions ?? {}) as OverviewSnapshot,
      ownSession: options.ownSession,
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
  }, [reading, events, live, judgement, options.sessions, options.ownSession, pickedLeg, notes, at])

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

  /* The cockpit's facts, judged from the record like every other reading here: the lines waiting to
   * be launched, the delivered line that finished last, and whether any line is being worked or
   * stands at a person's gate. The judgment of *which stage the 当前页 fronts* is the view's
   * (`overview-empty.tsx`); this layer only hands the record's own answers over. */
  const ready = React.useMemo(
    () => (project === null ? [] : readReadyCycles(project)),
    [project],
  )
  const lastDone = React.useMemo(
    () => (project === null ? null : readLastDone(project)),
    [project],
  )
  const finishedNodes = React.useMemo((): number | null => {
    if (lastDone === null || project === null) return null
    const cycle = project.cycles.find((one) => one.id === lastDone.cycleId)
    if (cycle === undefined) return null
    const ids = new Set(
      cycle.path
        .filter((step) => step.result === 'completed' && step.node !== undefined)
        .map((step) => step.node as string),
    )
    return ids.size > 0 ? ids.size : null
  }, [project, lastDone])
  const inFlight = React.useMemo(
    () => project !== null && project.cycles.some((one) => one.state === 'running' || one.state === 'waiting'),
    [project],
  )
  /* The floating retry's target: the broken main window's own cell. The window's session is turned
   * round through the judgement packet — the one map of which cell each session works — and the
   * line it belongs to is the cell's last owner, the same word a dispatch names. */
  const retry = React.useMemo(() => {
    const main = overview === null ? null : overview.main
    if (main === null || main.alert !== true) return null
    const node = judgement === undefined ? undefined : judgement.nodeOf[main.id]
    if (node === undefined || project === null) return null
    const reading = project.nodeById[node]
    if (reading === undefined) return null
    const cycle = dispatchCycleOf(reading)
    return cycle === null ? null : { cycle, node }
  }, [overview, judgement, project])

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

  const refresh = React.useCallback((): void => {
    setTick((value) => value + 1)
  }, [])

  return {
    load, reading, pageSpace, project, overview, stage, stranded, relayFaults, nodeConfigs,
    ready, lastDone, finishedNodes, inFlight, retry, notes, birthplaces, setPickedLeg, now, refresh,
  }
}
