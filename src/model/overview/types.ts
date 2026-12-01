/**
 * The overview reading's own shapes: what it is handed, what a window and a leg
 * are, and what comes out.
 *
 * The reading's own shapes are spelled here — the window, the leg, the row, the
 * ending, the input and the reading. The judgement packet's shapes are not: they
 * ride with the packet that assembles them (`judgement.ts`: the cell's verdicts,
 * the packet itself and what it is assembled from), because they are stated
 * where the record is read, and this file only reads the packet. The window
 * builder, the seats and the assembly read all of them, and the model's entry
 * re-exports them unchanged — so the fields below are the reading's contract
 * with the drawing: a field added here is a field every reader sees.
 */
import type { OverviewEvent, OverviewRow } from '../overview-fold.ts'
import type { OverviewMainFrom } from '../overview-main.ts'
import type { SuperworkerNode } from '../records.ts'
import type { OverviewJudgement } from './judgement.ts'

/** One row of the session-list snapshot, as far as this reading reads it. */
export interface OverviewSessionRow {
  readonly id?: unknown
  /** The list's running bit: the authoritative alive word for a child, and the second thing the main window is chosen by. */
  readonly running?: unknown
  /** The parent's id: what makes a session one of the main session's children. */
  readonly parentId?: unknown
  /** The label the list itself spells: a window's title when the record names no node and nobody dispatched it. */
  readonly displayTitle?: unknown
  /**
   * DSH's own projections of this conversation, as far as this reading reads them: the `subagent`
   * identity carries the `label` its dispatching call wrote ({@link dispatchLabelOf}).
   */
  readonly projectionValues?: unknown
  /** When the list last moved this row: the last thing the main window is chosen by, the newest surviving. */
  readonly updatedAt?: unknown
  /**
   * DSH's main-view count: who holds this session open in the browser. It is
   * **not** a pipeline fact — a conversation this record never named can carry
   * it — so it decides nothing while the caller says which sessions the
   * pipeline owns ({@link OverviewInput.pipelineSessions}).
   */
  readonly retainedBy?: { readonly mainView?: unknown }
}

/** The session-list snapshot, as far as this reading reads it. */
export interface OverviewSnapshot {
  /** The host list's order: the arrival order the window cap reads. */
  readonly ids?: unknown
  /** The list rows, keyed by session id. */
  readonly byId?: unknown
}

/**
 * How a conversation's last turn ended, read off DSH's own `turn/end` event and
 * carried verbatim: this module judges nothing about it, the drawing words it.
 *
 * The vocabulary is DSH's (`TurnEndReason`, merge-extensible there), so both
 * fields stay open: `kind` is `completed` for a turn the model closed itself,
 * `aborted` for a cancellation, `interrupted` for a turn the log had left open
 * when the process died, `error` for a failed turn, and `blocked` / `max-tokens`
 * / `forked` for the other ways one ends. `cause` is the cancellation's own
 * cause — `user`, `parent`, `hook`, `disposed`, `legacy` — present only when the
 * kind is `aborted`. A kind this reading has never seen is carried as it is: an
 * unknown ending is still an ending, and never read as `completed`.
 */
export interface OverviewEnding {
  /** DSH's own reason kind, verbatim. */
  readonly kind: string
  /** The cancellation cause, when `kind` is `aborted`. */
  readonly cause?: string
}

/** One window on the overview. */
export interface OverviewWindow {
  /** Which session it is. */
  readonly id: string
  /** Its title: the node's own when it works one, else the name its dispatcher gave it, else the list's own label; absent when none is written. */
  readonly title: string | null
  /** The node's weight, read the engine's way: written `light` is light, anything else standard; absent without a node. */
  readonly weight: 'light' | 'standard' | null
  /** The node's mode, unwritten meaning `auto` — the engine's own default; absent without a node. */
  readonly mode: string | null
  /**
   * The plugin that laid the node onto the graph, carried when the record itself has the field
   * (`inserted_by`): the fact the nameplate says with a source word. A node the plan itself named
   * has no source — absent stays absent, no default is invented.
   */
  readonly insertedBy?: string
  /** When the conversation started: the earliest moment its own events carry; absent when none does. */
  readonly startedAt: Date | null
  /**
   * How long it has been running, in whole seconds: from {@link startedAt} to the
   * moment this reading was taken while the running bit says alive, and to the
   * conversation's own last word once it is over — a window nobody is in must
   * not keep counting. Absent when there is no start to count from.
   */
  readonly elapsedSeconds: number | null
  /** The rows it draws: the most recent it has room for, in the order they happened. */
  readonly rows: readonly OverviewRow[]
  /**
   * Which call dispatched this window: the main window's row whose `callId` is
   * this one is the anchor. Absent when no exact pairing is read off the log —
   * never stood in for by a neighbour in the log, a moment, or a title. The
   * field is either a call id or not there at all.
   */
  readonly dispatchCallId?: string
  /**
   * Whether this window's conversation is over: true when the session list's
   * running bit is not true. It says the rows will not move again — nothing
   * more. A conversation stops for many reasons, and only {@link delivered}
   * says the piece of work was handed in. A child carries it only as a **ghost**
   * — a leg that stopped while the record has still not delivered its work, and
   * while no other leg of the line runs, which keeps its window so the debt has
   * somewhere to be read; a leg that is still moving carries nothing. Absent
   * means it is running.
   */
  readonly settled?: boolean
  /**
   * Whether the record says this window's work is handed in: its node is
   * delivered, no gate stands on it, and the conversation is over — while it
   * still runs, the record's word belongs to the previous round. This is the one
   * fact the check is drawn on — never the conversation being quiet.
   */
  readonly delivered?: boolean
  /**
   * Whether this window owes work nobody is doing: the record still owes the work, no ticket stands
   * behind it, and the conversation is at rest. What motion excuses is read last, and the ending
   * decides it:
   *
   * - A turn the log cut short (aborted, errored, interrupted) is a break **wherever it stands**, and
   *   that read comes before any child of its own still running: a step killed mid-round was doing
   *   nobody's work when it died, and a worker of its own still running afterwards does not quench it.
   * - A turn that closed itself is no break while a child of its own still runs, nor while one came
   *   home after the conversation's last word — that child is the notice still crossing, a yield
   *   rather than a quit.
   *
   * So a window may carry `alert` while the stage draws a child of its own still running, and that is
   * not a contradiction: the break is about this window's own cut-off turn, not about who is busy
   * under it. The record's own claim outliving its session can accuse a conversation whose log says
   * nothing at all; one with no cell of its own owes nobody a delivery, so only a cut-short turn is
   * its break.
   *
   * This is the same judgment the rail's bar and a ghost seat read ({@link verdictOf}), carried as
   * the window's own word.
   */
  readonly alert?: boolean
  /**
   * How the conversation's last turn ended, verbatim off DSH's own `turn/end`
   * reason ({@link OverviewEnding}): the fact a reader is told the reason with.
   * Absent when no `turn/end` is readable in the window's own events.
   */
  readonly ending?: OverviewEnding
  /**
   * Whether this window stands at a person's gate: the record named this session
   * as one whose node owes a person a word — a checkpoint (delivered, not
   * approved, and the line not yet walked past it) or a manual node nobody has
   * started — **and** the conversation is at rest. A gate is a stop: a window
   * still running is being worked, so it is waiting on nobody. That judgment is
   * the record's own (`readProject`'s node gate), read into the packet's cell
   * verdicts; this module carries the fact the packet states and never re-reads
   * the record for it. The drawing reads it before anything else: a window at the
   * gate is drawn as waiting, never as finished and never as broken.
   *
   * Two kinds of window can carry it: the **main window**, and a **standing ghost
   * seat** — a child that stopped while the record still owes its work, which keeps
   * its window so the debt has somewhere to be read (see `seats.ts`'s
   * `childSeatsOf`). A window that is still moving never carries it: a gate is a
   * stop. The rail's bar carries the same judgment as its own word
   * ({@link OverviewLeg.waiting}), read off the same one verdict.
   */
  readonly waiting?: boolean
}

/**
 * One leg of the line the stage can be switched to: the node rail's entry.
 *
 * The stage draws **one** node's conversation — the main window and the sessions
 * that conversation itself dispatched — and every other leg of the line stands on
 * the rail as a bar. The rail is a switch, never an index: a press on a bar hands
 * the leg's session back to the caller, and which conversation the stage draws is
 * the caller's pick. Nothing is drawn for a leg that was not picked, so two steps
 * of one line never share a page.
 *
 * A leg carries no rows of its own: its window is read when it is picked. What the
 * bar needs is the one number it has always been drawn from — how many rows that
 * window would hold — and that is measured here, from the same events, so the
 * ruler and the window can never disagree.
 */
export interface OverviewLeg {
  /** Which session this leg is: what a press hands back. */
  readonly id: string
  /** Its title: the node's own, the same word its window's nameplate prints; absent when it works no node. */
  readonly title: string | null
  /** How many rows its window would draw at this moment — the bar's own length, and no other reading. */
  readonly rows: number
  /**
   * Whether this machine's own session list holds this leg's conversation. It is the one
   * fact that makes the bar a **switch**: the stage draws a conversation, and a press on a
   * bar can only move it to a window this machine can read. A leg the list does not hold
   * still keeps its bar — the record says the step is on the table, and the rail is where
   * that is said — but it is a mark, and no press lands on it.
   */
  readonly readable: boolean
  /** Whether it stands at a person's gate: the bar's amber ink, the record's own reading carried as it is — worn only at rest, because a step still running is being worked and not waiting on anybody. */
  readonly waiting?: boolean
  /** Whether it owes work nobody is doing: the bar's break ink, carried off the same verdict as {@link OverviewWindow.alert}. */
  readonly alert?: boolean
}

/** The overview's reading at this snapshot. */
export interface OverviewReading {
  /**
   * The main window: the conversation this panel's pipeline owns — the one the
   * reader picked on the rail when there is a pick, else its own session while the
   * record has not delivered it, else a step of the line still being worked, else a
   * named one still running, else the named one that moved last. Absent when the
   * record names none of the list's sessions: the stage stays empty rather than
   * showing a conversation the pipeline never mentioned. It is the one window the
   * gate and the delivery are read for; the gate is also read on a standing ghost
   * seat ({@link OverviewWindow.waiting} says how), never the delivery.
   */
  readonly main: OverviewWindow | null
  /**
   * How {@link main} was chosen ({@link OverviewMainFrom}); absent with no window. It
   * says nothing about *which* conversation is drawn — that is `main.id` — only about
   * the ask behind it, which is what the drawing reads to know whether a replacement
   * is a hand-over or an instant swap.
   */
  readonly mainFrom: OverviewMainFrom | null
  /**
   * The child windows, oldest first: the **subagent conversations this main window
   * dispatched** — the list's running rows whose parent is the main session — plus
   * the ghosts of a child its own dispatch cut short while the main still owes that
   * work, at most five, taken anew at every read. A node's own session is never a
   * child however it was dispatched: it is a leg ({@link legs}), because a pipeline
   * step is not a subagent of the step that happened to open it. A child that ended
   * owing nothing is not here, and neither is one with nothing readable: its window
   * leaves the page by the client's leave animation.
   */
  readonly children: readonly OverviewWindow[]
  /**
   * Every session the snapshot parents to the main window, **before** the
   * five-window cap: the drawn {@link children} are at most five windows of
   * these, and a child that ended — even one no seat keeps — is in here all the
   * same. This is the panel's watch list: a child's own log decides whether its
   * seat stays (the ghost's `turn/end`, read at the beat its dispatcher's cell
   * was still held), so that log has to be open before the seat exists, and the
   * cap must not fold a log this reading itself still reads. The snapshot's own
   * shape (`byId`, `parentId`) is read here and nowhere else — the shell never
   * re-spells it.
   */
  readonly mainChildIds: readonly string[]
  /**
   * The legs this stage can be switched to, in the reading's own order — the node
   * rail's entries and never windows. The set is the steps of the line still on the
   * table: the record-named legs the list calls running, the ones that stopped while
   * the record still owes their work (a ghost standing where the line stands), the
   * ones at a person's gate, and the main window's own leg, which is drawn lit. A leg
   * the record has delivered and left, and that owes nobody a word, is on none of
   * them: it owes nobody a look either.
   */
  readonly legs: readonly OverviewLeg[]
  /**
   * How many window seats the five-window cap folded away — a count, never a
   * window: 0 is 0. Dead seats count with live ones: the ghost seats stand after
   * the running children on the same column and compete for the same five, so a
   * seat the cap left out is counted here whatever its conversation is doing. A
   * session dropped for having nothing readable was never a window, so it is not
   * counted here either.
   */
  readonly hiddenChildren: number
}

/** What the overview's reading reads. */
export interface OverviewInput {
  /** The session-list snapshot as the browser holds it. */
  readonly sessions: OverviewSnapshot
  /** Each session's own events, keyed by session id; a session with none here draws none. */
  readonly events?: Readonly<Record<string, readonly OverviewEvent[]>>
  /**
   * Each session's transient live chunks, keyed by session id — DSH's own
   * `assistant/live-chunk` entries passed through verbatim by the forwarding
   * half. These are the conversation's Client-only presentation, never history:
   * they fold into the streaming step's tail rows and nothing else, and the
   * step's settlement retires them, so a session with none here (or none left)
   * draws no tail at all.
   */
  readonly live?: Readonly<Record<string, readonly OverviewEvent[]>>
  /**
   * The record's verdicts about the cells its sessions work, assembled once
   * ({@link readJudgement}): which cell each session works, and what the record
   * says about each cell. This module only carries them — it re-reads no record
   * and invents no verdict — so a cell's judgement is spelled in exactly one
   * place, and a new one is added there instead of in every list here.
   *
   * Absent, no session works a cell: every verdict is "the record says nothing",
   * which is what a caller with no record side at all hands over.
   */
  readonly judgement?: OverviewJudgement | undefined
  /** The nodes' records verbatim: a window's nameplate reads its title and its two readings here. */
  readonly nodes?: Readonly<Record<string, SuperworkerNode>>
  /** How many rows a window has room for; the most recent are kept. Absent means no cut. */
  readonly capacity?: unknown
  /**
   * Every session this workspace's record names — the node notes' `run` /
   * `discussion` entries. These are the **only** conversations the overview may
   * draw as its main window: a session the pipeline never named belongs to
   * something else, however open it is in the browser.
   *
   * Supplied as an empty array, the pipeline names nothing and no window is
   * drawn — better an empty stage than an unrelated conversation. Absent
   * altogether means the caller has no record side at all, and only then does
   * DSH's own `retainedBy.mainView` marker decide (see {@link OverviewSessionRow.retainedBy}).
   */
  readonly pipelineSessions?: readonly unknown[] | undefined
  /**
   * Which conversation this panel **stands in**, when the seat says so — DSH's
   * own `sessionId` for the cell the panel is mounted in. It is the main window
   * whenever the record names it: the reader's own conversation is the one they
   * expect to see, running or not.
   *
   * A seat that says nothing — the panel's own full page has no conversation of
   * its own — leaves this absent, and the browser's currently-open conversation
   * is **not** read in its place. A guess off `retainedBy.mainView` (or the
   * list's head) is the browser's fact, not the line's: it names whichever tab
   * the reader last had open, so a refresh would land the stage on an old step
   * of the pipeline. The stage follows the line instead (see {@link mainIdOf}).
   */
  readonly ownSession?: unknown
  /**
   * The leg the reader picked on the node rail, by session id: the one conversation
   * the stage draws, whatever the fallback rule would have picked.
   *
   * It wins over everything — including the panel's own session — because it is the
   * one thing on this input that a person said. An id the list does not hold is no
   * pick at all: the stage falls back rather than drawing a conversation this host
   * cannot see (a leg that just left its list, or a pick made in another workspace).
   */
  readonly shownSession?: unknown
  /**
   * The moment this reading is taken at, in epoch milliseconds (a moment string is
   * read the same way, the convention every other moment on this input follows).
   * It is read for one thing only: how long a window has been running
   * ({@link OverviewWindow.elapsedSeconds}), which is measured to it while the
   * conversation still runs. Absent, no running span is stated at all — a window
   * that cannot say how long it has run says nothing rather than a number
   * measured from the wrong end.
   */
  readonly at?: unknown
}
