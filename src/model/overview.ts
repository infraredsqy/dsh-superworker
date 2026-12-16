/**
 * The overview's reading: which windows the overview draws, and which rows
 * each one draws.
 *
 * What comes in is what the browser already holds: the session list's own
 * snapshot (a pushed state, so liveness is read straight off its running bit —
 * it is never probed by opening a session, an act that would wake an ended
 * one), each session's own events, and the record side: the judgement packet
 * the record's verdicts about its cells are assembled into once
 * ({@link readJudgement}), and those cells' own records verbatim. What comes
 * out is only the reading — which windows, which rows, what each row carries.
 * Sizes, positions, motion, pixels: none of that lives here.
 *
 * Which conversation is the main window is the pipeline's own fact, not the
 * window manager's: only a session this workspace's record names is ever drawn
 * (`pipelineSessions`), and among those the panel's own session wins, then the
 * one still running, then the one that moved last. DSH's `retainedBy.mainView`
 * is a browser-side count of who holds a session open — a conversation the
 * record never named can carry it — so it is read only when the caller says
 * nothing at all about which sessions this pipeline owns.
 *
 * A child window is a session that is still working this round: the list's own
 * bit says alive, or there is no window at all. Which sessions those are is two
 * admissions read together — a session the record names (the run notes' legs: a
 * relay reopens the next leg after one reads "closed", so the parent links it
 * leaves behind point wherever the last trigger stood and decide nothing), and
 * the main session's own `parentId` children, which is the whole admission when
 * the caller says nothing about the pipeline. A session with nothing readable —
 * no nameplate word, no row its own events fold into — is a box, not a window,
 * and the running bit alone never stands one up. A child that ended is not
 * drawn: the window it had is taken off the page by the client's leave
 * animation, which is why the drawing never has to keep a finished one.
 *
 * Unless its work is still on the table. The stage shows where the line stands
 * **now**, so a leg the record has not delivered keeps its window after its
 * conversation stopped — but only while the line stands still: a leg that
 * stopped is no shape of a stall while another leg of the line runs, and a leg
 * whose conversation began after this one's last word has taken its place. That
 * is one reading, not a memory of events: reloading the page shows the same
 * picture, and the red that says "broken" comes back with the stall rather than
 * being cleared once and forgotten. A delivered leg is never a window; it owes
 * nobody.
 *
 * Which word a stopped window wears — waiting at a gate, delivered, alert, or
 * silence — is one judgment, read once and told in full where it is made
 * (`verdictOf` in `overview/state.ts`).
 *
 * A session DSH ran **for** one of these windows — its row carries the
 * `parentId` of the session that dispatched it, and the ordered list leaves it
 * out — is a child of that window: a window while it runs, and, when it was cut
 * off while its dispatcher's cell was still held and the line has stopped, a
 * window afterwards too. It works no node of its own, so its debt is its
 * dispatcher's: the work it was doing is still on the table and nothing took it
 * over. One that closed its own turn hands the work back and leaves; one whose
 * turn was cut keeps a red seat while the line stands, because that cut is where
 * the line stands.
 *
 * The main window is the conversation this panel lives in, and it carries the
 * facts the drawing's states are read from; each field says what it means on
 * `OverviewWindow`, and the words about the work are the one judgment's answer.
 *
 * The snapshot's and the log's field spellings are DSH's own (`running`,
 * `parentId`, `updatedAt`, `tool/call`, …), read defensively: a field that is
 * not there reads as absent, and no default pretends to know it. No "still
 * running this round" projection folded out of logs is read either — that word
 * stops at its old value when a session dies mid-round, and the list's own
 * running bit is the authority.
 *
 * This file is the entry and the assembly alone. The reading's shapes
 * (`overview/types.ts`), its per-session index (`overview/per-session.ts`), the
 * window builder (`overview/window.ts`), the state judgment
 * (`overview/state.ts`), the seats and the rail (`overview/seats.ts`) and the
 * judgement packet (`overview/judgement.ts`) each stand in their own module
 * under `overview/`, and what they export for each other stays off this entry's
 * surface: the exports below are exactly the ones the drawing and the shell
 * have always read. The two bundles this reading passes down — the window
 * builder's stock (`WindowContext`) and the verdict chain's own reading
 * (`VerdictContext`) — are each assembled once here.
 */
import { text } from './fields.ts'
import type { OverviewInput, OverviewReading } from './overview/types.ts'
import { atOf, childLinksOf, derivedAll, derivedIn, foldsOnce, listedIds, rowIdsOf, rowsOf } from './overview/per-session.ts'
import { cellOf, owedSessions, readJudgement, sessionsWhere } from './overview/judgement.ts'
import { childSeatsOf, legIdsOf, legsOf, seatKindsOf, standingOf } from './overview/seats.ts'
import { debtOf, factsOf, leftOf, movingOf, ownMovingOf, yieldingOf } from './overview/state.ts'
import type { VerdictContext, VerdictSets } from './overview/state.ts'
import type { WindowContext } from './overview/window.ts'
import { windowFor } from './overview/window.ts'
import { dispatchAnchorsOf } from './overview-fold.ts'
import { mainIdOf, pipelineOf } from './overview-main.ts'

export { owedSessions, readJudgement }
export type { JudgementInput, OverviewCellVerdict, OverviewJudgement } from './overview/judgement.ts'
export type { OverviewInput, OverviewReading }
export type {
  OverviewEnding,
  OverviewLeg,
  OverviewSessionRow,
  OverviewSnapshot,
  OverviewWindow,
} from './overview/types.ts'

/**
 * The window cap: more than this many child windows, and the overview draws
 * only the most recent ones. The cap counts the children alone — the main window
 * is the conversation this panel lives in, and it is one of the windows whenever
 * the record names it and the list has it.
 */
const WINDOW_CAP = 5

/**
 * Read the overview's windows and rows off one snapshot.
 *
 * The main window is the one conversation the stage draws
 * ({@link mainIdOf}): the leg the reader picked on the rail while the list
 * still holds it, else this pipeline's own session when the record names it,
 * else a named session still running, else the named one that moved last — and
 * no window at all when the record names none, or names only sessions the list
 * does not hold.
 *
 * A child counts as a window while the list's running bit says it is still
 * running and its `parentId` is that main session — which is the whole
 * admission a caller without a record side has. A session the record names for
 * a node is **never** a child, however it was dispatched: it is a leg, because a
 * step of the line is not a subagent of the step that happened to open it. That
 * one boundary is what keeps two parallel nodes off one stage. A child with no
 * readable head and no readable events is no window: the box it would draw says
 * nothing. A child that ended is not drawn and not counted, because the window it
 * had is taken off the page by the client's leave animation — unless the main
 * owes the work it was dispatched for and the line has stopped: that cut is where
 * the line stands, and it keeps its seat. A session of another conversation, and
 * any child of one, is never drawn here. Over five child windows the most recent
 * five are taken — taken whole from whoever is running at that moment, never the
 * first five pinned, never a gap filled at the end — and the seats the five leave
 * out are counted, not drawn: `hiddenChildren` is how many window seats the cap
 * folded away, the dead seats standing after the live ones included.
 *
 * The legs are the rail's entries and no windows at all (`OverviewLeg`): the
 * record-named steps the list still calls running, the ones that stopped while the
 * record still owes their work, the ones at a person's gate, and the main window's
 * own leg among them. They are the set a switch chooses from, so a reader can move
 * the stage to another step of the line without that step ever standing beside the
 * one it is replacing. A **child** is never one of them, however it is drawn: a
 * seat on the stage is a conversation to read, not a step to switch to.
 *
 * The window's state is one judgment, told in full at `verdictOf` in
 * `overview/state.ts`: the frame, the rail bar and a ghost seat all carry that
 * same answer, so one step can never wear two words on one page.
 *
 * While a window's step streams, its two tail rows — each the newest slice of
 * one live buffer, read off the transient chunks the caller hands over — hang
 * after the settled rows and move with the stream; the step's message settling
 * folds them away into the ordinary rows again. The settled rows' shape does
 * not move.
 *
 * Which call dispatched a child is read off the main session's own events, whole
 * — outside the row capacity, because a dispatch row falling off the top of the
 * feed is the fade's business and not the anchor's: the fact stays even when the
 * row that carries it is no longer drawn. Its rows are that same session's
 * events, so the window and its anchors can never be read off two conversations.
 */
export function readOverview(input: OverviewInput): OverviewReading {
  const rows = rowsOf(input.sessions)
  const order = listedIds(input.sessions)
  const named = pipelineOf(input)
  const at = atOf(input.at)
  const judgement = input.judgement
  /* Every session-keyed question this reading asks is asked of the one judgement packet: a cell's
     verdicts come from there, never from a second reading of the record beside it. */
  const held = sessionsWhere(judgement, (cell) => cell.held)
  /* A person's gate is a **stop**, so the record's word is read with the one fact that is the
     conversation's own: a window still running is being worked, and it is not waiting on anybody. A
     pause drawn over a live stream says what the stream contradicts, and a rail bar lit for it says
     the same thing twice. */
  const waiting = sessionsWhere(judgement, (cell) => cell.waiting)
  const delivered = new Set(sessionsWhere(judgement, (cell) => cell.delivered))
  /* The whole pipeline handing itself in lands on the conversation this panel reads the workspace
     for, even one that works no cell of its own: that conversation carries the verdict. */
  const deliveredOn = judgement?.pipelineDeliveredOn
  if (deliveredOn !== null && deliveredOn !== undefined) delivered.add(deliveredOn)
  /* Built once for the whole reading: the per-session event index the four derived
     moments read, and the fold taken once per session and shared — a window's rows
     and its leg's row count never fold the same log twice. */
  const derived = derivedAll(input.events)
  const folded = foldsOnce(input.events)
  /* The snapshot's parent links, scanned once: the seats, the rail's order, the yield test and the
      watch list all read this index instead of the rows' `parentId` again. */
  const links = childLinksOf(rows)
  const rowIds = rowIdsOf(order, links)
  const stock: WindowContext = {
    rows,
    links,
    judgement,
    nodes: input.nodes,
    capacity: input.capacity,
    live: input.live,
    at,
    derived,
    folded,
  }
  /* The record's admissions for this reading, read once off the packet and packed one
     structure: every set a verdict asks for comes from here, so no call site can hand one
     reading's set to another's question. */
  const sets: VerdictSets = {
    held,
    waiting,
    delivered,
    undelivered: new Set(owedSessions(judgement)),
  }
  /* The verdict chain's bundle, assembled once off this reading's own indexes:
      the chain's helpers take it plus their own inputs, the way the window
      builder takes its stock — and no call site can hand one window's reading
      to another's question. */
  const verdict: VerdictContext = { rows, links, rowIds, named, judgement, derived, sets }
  /* The leaving test is {@link leftOf}'s; the choice asks it of this reading's own sets. */
  const left = (id: string): boolean => leftOf(id, verdict)
  const choice = mainIdOf(input, rows, order, sets.held, left)
  const mainId = choice?.id
  const main = mainId === undefined ? undefined : rows[mainId]
  const mainWindowDebt = mainId === undefined ? false : debtOf(mainId, verdict)
  const { kids, movingLegs, ghosts } = seatKindsOf(mainId, verdict, mainWindowDebt)
  const moving = movingOf(movingLegs, kids, verdict, order)
  const ownMoving = ownMovingOf(kids)
  const standing = standingOf(ghosts, mainId, order, verdict, moving)
  const self = text(input.ownSession)
  const legIds = legIdsOf(verdict, mainId, self)
  const mainWindow = main === undefined || mainId === undefined
    ? null
    : {
      ...windowFor(mainId, stock),
      ...factsOf({
        cell: cellOf(judgement, mainId),
        settled: main.running !== true,
        delivered: verdict.sets.delivered.has(mainId),
        owed: mainWindowDebt,
        moving: ownMoving,
        yielding: yieldingOf(mainId, verdict),
        ending: derivedIn(derived, mainId).ending,
      }),
    }
  const anchors = dispatchAnchorsOf(mainId === undefined ? undefined : input.events?.[mainId])
  const seats = childSeatsOf(kids, standing, stock, verdict)
  const drawn = seats.slice(-WINDOW_CAP)
  const legs = legsOf(legIds, stock, verdict)
  /* The main's parented children, untruncated: the set the panel holds event windows open
      for. It is the raw admission universe — running seats, dead seats, ended children no seat
      keeps — deliberately wider than the drawn `children` (the five the cap kept), because each
      child's own log decides whether its seat stays and that log has to be open before the seat
      exists. The parent links are read once where the reading opens its index; the ids come out in
      the map's own key order, which the watch list reads as a set. */
  const mainChildIds = mainId === undefined ? [] : [...(links.of.get(mainId) ?? [])]
  return {
    main: mainWindow,
    mainFrom: mainWindow === null || choice === undefined ? null : choice.from,
    children: drawn.map((window) => {
      const dispatchCallId = anchors.get(window.id)
      return dispatchCallId === undefined ? window : { ...window, dispatchCallId }
    }),
    mainChildIds,
    legs,
    /* Counted off the seats, never off the five the cap kept: what the cap folded away is the
        windows it left out. */
    hiddenChildren: seats.length - drawn.length,
  }
}
