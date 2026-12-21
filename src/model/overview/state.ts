/**
 * One window's standing: whether it waits at a person's gate, wears the check, or
 * owes work nobody is doing — the single judgment the frame, the rail bar and a
 * ghost seat all read.
 *
 * The judgment is {@link verdictOf}, and everything here either states it or
 * organizes its inputs: a conversation's own admission (is it a step of the line,
 * is it at rest, did its turn close itself, is anything of its own still on the
 * way back) and the record's own words about its cell. Splitting those facts from
 * the verdict is what keeps one step from wearing two words on one page.
 */
import type { OverviewCellVerdict, OverviewJudgement } from './judgement.ts'
import { strandedOf } from './judgement.ts'
import type { ChildLinks, SessionDerived } from './per-session.ts'
import { derivedIn } from './per-session.ts'
import type { OverviewEnding, OverviewSessionRow, OverviewWindow } from './types.ts'

/**
 * What the verdict chain reads, bundled once where the reading opens: the
 * list's rows, the parent links, the rows the list knows, the sessions the
 * record names, the record's packet with its per-reading admissions packed
 * beside it ({@link VerdictSets}), and the per-session event index. Each of
 * the chain's helpers takes this plus its own specific inputs — the same
 * bundle-and-pass shape the window builder's `WindowContext` gives — so the
 * same readables are never threaded one position at a time, where a call site
 * can hand one window's reading to another's question.
 */
export interface VerdictContext {
  readonly rows: Readonly<Record<string, OverviewSessionRow>>
  /** The snapshot's parent links, scanned once by the reading and never re-read by a verdict. */
  readonly links: ChildLinks
  /** The rows the list knows, in the list's own order plus the parent-linked ones. */
  readonly rowIds: readonly string[]
  /** The sessions the record names as steps of the line; `undefined` when the caller says nothing about the pipeline. */
  readonly named: ReadonlySet<string> | undefined
  readonly judgement: OverviewJudgement | undefined
  readonly derived: Readonly<Record<string, SessionDerived>>
  /** The record's admissions for this reading, read once off the packet and packed. */
  readonly sets: VerdictSets
}

/**
 * The record's admissions for one reading, read once off the judgement packet:
 * which conversations hold a cell (a line is on them), which wait at a person's
 * gate, whose work the record calls handed in (the pipeline's own hand-in
 * included), and whose work the record still owes. Packed one structure and
 * carried on {@link VerdictContext}, so no helper re-derives a set and no call
 * site can thread one reading's set where another's was asked.
 */
export interface VerdictSets {
  /** A session holding a cell of the record's: a line is on that conversation. */
  readonly held: ReadonlySet<string>
  /** A session the packet calls waiting: a person is owed a word at its cell. */
  readonly waiting: ReadonlySet<string>
  /** A session whose work the record calls handed in, the pipeline's own hand-in included. */
  readonly delivered: ReadonlySet<string>
  /** A session whose work the record still owes. */
  readonly undelivered: ReadonlySet<string>
}

/** Whether a conversation was cut off rather than closing its own turn: a readable ending that is not `completed`. */
export function cutShortOf(ending: OverviewEnding | undefined): boolean {
  return ending !== undefined && ending.kind !== 'completed'
}

/**
 * One window's standing, in the order the drawing reads it: `waiting` (a person is owed a word),
 * `delivered` (the record says the work is in and the conversation is over), `alert` (work is owed
 * and nobody is doing it), or `null` (nothing to say).
 *
 * This is the **one** judgment the frame, the rail bar and a ghost seat read: each of them only
 * organizes the inputs below — its own admission of the conversation, its own cell's verdict, and
 * what its children are doing — so a step can never wear one word on one of the three and another
 * on the next.
 *
 * - A gate decides first, and only a settled window stands at one: a gate is a stop, and a window
 *   still running is being worked, so it is waiting on nobody.
 * - A delivery is a verdict about a piece of work that is over: while the conversation still runs,
 *   the record naming the node completed is the *previous* round's word, and stamping a moving
 *   window with a check would claim a run that has not ended.
 * - A debt is about work nobody is doing: the window must be at rest, and — unless its own turn was
 *   cut short — nothing of its own may still be running. A *sibling* leg still working is not this
 *   window's business — whether another step of the line is busy says nothing about whether this one
 *   stopped owing its work. A turn the log cut short is the one break that motion does not quench: it
 *   is read before the children's motion (`verdictOf`'s own order), because a step killed mid-round
 *   was not doing anybody's work when it died.
 * - `alert` is never read off the turn's own ending alone. DSH closes a turn with `completed`
 *   whether the step handed its work in or gave up before it — the word says the model stopped
 *   talking, never that the node was delivered — so the proof is the record's own: a **ticket**
 *   handed in for the cell (a clean end owes the record a settle, not the reader a red frame), and
 *   the record still owing the work.
 * - An unreadable ending accuses nobody, unless the record's own claim outlived the session
 *   (`stranded`): a silence is not a debt being dropped, and only the record can witness one.
 * - A turn the log cut short (aborted, errored, interrupted) is a break, wherever it stands: a step
 *   killed mid-round is not excused by a worker of its own coming home afterwards. A turn that
 *   closed itself is a quit only while nothing of its own is on the way back — a child that came
 *   home after this conversation's last word is a yield, and the notice that wakes it is still
 *   crossing.
 * - A conversation the record names no cell for owes nobody a delivery — a subagent's work is its
 *   dispatcher's — so only a turn the log cut short is its break. A record-named **leg** the packet
 *   carries no cell for reads the same way: which cell a session works is the packet's own word, and
 *   "no ticket stands behind this work" is a verdict about a cell — one this input does not have. The
 *   absence of a cell entry accuses nobody; the ending is the only witness left, and only a cut-short
 *   one is a break.
 */
export type WindowVerdict = 'waiting' | 'delivered' | 'alert' | null

export function verdictOf(input: {
  /** The record's verdict about the cell this conversation works; absent when it works none. */
  readonly cell: OverviewCellVerdict | undefined
  /** The list's own bit, negated: the rows will not move again. */
  readonly settled: boolean
  /** Whether the record calls this conversation's work handed in. */
  readonly delivered: boolean
  /** Whether the record still owes this conversation's work — its cell's, or the work it was dispatched for. */
  readonly owed: boolean
  /** Whether a child of its own is still running. */
  readonly moving: boolean
  /** Whether a child of its own came home after this conversation's last word. */
  readonly yielding: boolean
  /** How its last turn ended, verbatim; `undefined` when the log carried no `turn/end`. */
  readonly ending: OverviewEnding | undefined
}): WindowVerdict {
  if (input.cell?.waiting === true && input.settled) return 'waiting'
  if (input.delivered && input.settled) return 'delivered'
  if (!input.settled || !input.owed) return null
  const ending = input.ending
  /* No readable ending: a child of its own still running, or one that came home after this
   * conversation's last word (`yielding`), means work is being handed over rather than paused or
   * abandoned. Otherwise a held manual cell paused without a `turn/end` (e.g. `ask_question`, or
   * before a ticket is handed in) waits on the user even if the idle conversation dropped out of the
   * live roster. For any other cell, the record's own claim outliving its session (`stranded`) is
   * the only witness there is. */
  if (ending === undefined) {
    if (input.moving || input.yielding) return null
    if (input.cell?.manual === true) return input.cell.handed === true ? null : 'waiting'
    return input.cell?.stranded === true ? 'alert' : null
  }
  /* The ticket first, then the cut: a handoff ticket on disk says the work was handed in, and that
   * outranks whatever the log's last word was. With no ticket in hand, a turn the log cut short is a
   * break **wherever it stands** — a step killed mid-round is not excused by a worker of its own still
   * running, exactly as it is never excused by one that came home afterwards — so this read stands
   * ahead of the motion below. */
  if (input.cell?.handed === true) return null
  if (cutShortOf(ending)) return 'alert'
  /* A child of its own still running is work being done: the debt is nobody's break yet. */
  if (input.moving) return null
  /* No cell at all: nobody is owed a delivery here, and the record's own silence about a cell is
   * not a word about a ticket. Only the ending can prove a break — and a cut-short one already did. */
  if (input.cell === undefined) return null
  if (input.yielding) return null
  /* A held manual cell that ended its turn cleanly without handing in a ticket is waiting on the
   * user's reply, not dropping its work. */
  return input.cell.manual === true ? 'waiting' : 'alert'
}

/**
 * The two words a rail bar wears, picked off the one judgment: nothing when
 * that judgment leaves the bar no standing of its own to state.
 */
export function barWordsOf(verdict: WindowVerdict): { readonly waiting?: boolean; readonly alert?: boolean } {
  if (verdict === 'waiting') return { waiting: true }
  return verdict === 'alert' ? { alert: true } : {}
}

/**
 * The window fields a standing is drawn with: the three verdicts on the window, and the two facts
 * that ride beside every one of them — `settled` (the list's own bit, negated) and the ending
 * verbatim.
 *
 * The judgment itself is {@link verdictOf}, the same one the rail bar and a ghost seat read; this
 * only organizes the main window's inputs (its own cell's verdict, its children's motion) and lays
 * the answer out as window fields.
 */
export function factsOf(input: {
  readonly cell: OverviewCellVerdict | undefined
  readonly settled: boolean
  readonly delivered: boolean
  readonly owed: boolean
  readonly moving: boolean
  readonly yielding: boolean
  readonly ending: OverviewEnding | undefined
}): Pick<OverviewWindow, 'settled' | 'delivered' | 'alert' | 'waiting' | 'ending'> {
  const ending = input.ending === undefined ? {} : { ending: input.ending }
  const settled = input.settled ? { settled: true } : {}
  const verdict = verdictOf(input)
  if (verdict === 'waiting') return { ...settled, ...ending, waiting: true }
  if (verdict === 'delivered') return { ...settled, ...ending, delivered: true }
  if (verdict === 'alert') return { ...settled, ...ending, alert: true }
  return { ...settled, ...ending }
}

/* Whether this session owes work somebody was on: the record holding its cell, or the record's
   judgment that the claim outlived the session. */
export function debtOf(id: string, ctx: VerdictContext): boolean {
  return ctx.sets.held.has(id) || strandedOf(ctx.judgement, id)
}

/* Whether a session is a step of the line rather than a subagent of one: the record
    names it for a node. A step of the line is a **leg** — the rail's entries — and
    never a child of the window that happened to dispatch it, which is what keeps a
    pipeline's parallel nodes from standing beside each other on one stage. */
export function isLegOf(id: string, ctx: VerdictContext): boolean {
  return ctx.named !== undefined && ctx.named.has(id)
}

/**
 * The record's gate word, held at rest: the session owes a person a word and its
 * conversation is not running — a gate is a stop, and a window still running is
 * being worked.
 */
export function atGateOf(id: string, ctx: VerdictContext): boolean {
  return ctx.sets.waiting.has(id) && ctx.rows[id]?.running !== true
}

/* Whether this step has **left the line**: the record delivered its work and no gate stands
   on it. Its check is the last thing it has to tell the reader, and once the line has
   somewhere else to be, that is not the stage's subject any more — the page the reader was
   reading is a finished step while the line it belongs to goes on. It is also the one
   replacement the drawing hands over rather than swaps (`overview.tsx`). */
export function leftOf(id: string, ctx: VerdictContext): boolean {
  return ctx.sets.delivered.has(id) && !atGateOf(id, ctx)
}

/* Whether this conversation is waiting on work of its own: a session it dispatched is still
    running, or ended **after** this conversation's own last word — its result came home and the
    conversation has not spoken since, so the notice that wakes it is still on its way. That is a
    yield, and a yield is not a quit: the beat between a background subagent finishing and the turn
    it woke is the one beat nothing of the window is running, and it is not a break. A subagent is
    never a leg of this comparison — the notice a step's own dispatch leaves behind is the
    conductor's business, not a step's — and a child whose
    log cannot place it in that order is not read as owed an answer either. */
export function yieldingOf(
  id: string,
  ctx: VerdictContext,
): boolean {
  const spoken = derivedIn(ctx.derived, id).turnedAt
  const mine = ctx.links.of.get(id)
  if (mine === undefined) return false
  for (const child of mine) {
    if (child === id || isLegOf(child, ctx)) continue
    if (ctx.rows[child]?.running === true) return true
    const ended = derivedIn(ctx.derived, child).turnedAt
    if (ended !== null && (spoken === null || ended >= spoken)) return true
  }
  return false
}

/* A conversation that began after another one took its place on the **stage**: the line is standing
    where the newest of them stands. Only this line's own conversations count — the session list is
    every workspace's, and a conversation opened afterwards in another one is no step of this
    pipeline. A conversation with no readable word of its own cannot be placed in that order, and
    stands. A dead **child** is held to one more judgment, the same one the stage has always kept:
    it stands while the line stands still, because a step still running means that cut is history
    rather than where the line is.

    This is a judgment about *which page the stage draws*, never about *which steps the line still
    has*. It is read in exactly one place — the seat a dead child keeps — and it compares against
    `mainId`, which the reader's own pick decides. Which steps are on the table is the record's
    answer, read at `legIds` below.

    Membership has one spelling here: a **child** of the main conversation (the bond, read off the
    link index) or a session **the record names** — the list's own order standing in for the names
    only when the caller named none. With no main window at all (`mainId === undefined`, which is
    what a record naming nothing the list holds answers) only the named side stands: an unnamed
    top-level conversation is somebody else's, and reading the list's order as a bond would let the
    next session opened in the workspace supersede a step of this line and take its seat away. */
function ofThisLineOf(
  id: string,
  mainId: string | undefined,
  order: readonly string[],
  ctx: VerdictContext,
): boolean {
  const ofMain = mainId !== undefined && ctx.links.of.get(mainId)?.has(id) === true
  return ofMain || (ctx.named === undefined ? order.includes(id) : ctx.named.has(id))
}

export function supersededByOf(
  id: string,
  mainId: string | undefined,
  order: readonly string[],
  ctx: VerdictContext,
): boolean {
  const end = derivedIn(ctx.derived, id).endedAt
  if (end === null) return false
  for (const other of order) {
    if (other === id || other === mainId || !ofThisLineOf(other, mainId, order, ctx)) continue
    const start = derivedIn(ctx.derived, other).startedAt
    if (start !== null && start.getTime() > end.getTime()) return true
  }
  return false
}

/* Whether anything of this line is still moving: a running leg, or — with no record side at all — a
   session of the list the caller handed over. A pipeline with a leg still running has not stopped,
   which is what keeps the red off every window of it. */
export function movingOf(
  movingLegs: readonly string[],
  kids: readonly string[],
  ctx: VerdictContext,
  order: readonly string[],
): boolean {
  return movingLegs.length > 0 || kids.length > 0
    || (ctx.named === undefined ? order : [...ctx.named]).some((id) => ctx.rows[id]?.running === true)
}

/* Whether **this** conversation has work of its own still running: the children it dispatched. That
    is the only motion that keeps a debt from being drawn, and it is deliberately narrower than
    {@link movingOf}: a parallel sibling leg still working says nothing about whether this step stopped
    owing its work. A sibling's progress is the line's business, and the line's business is not what a
    break on this window would be reporting. */
export function ownMovingOf(kids: readonly string[]): boolean {
  return kids.length > 0
}

/**
 * A caller that hands over no packet has said nothing about the record's debts, and the
 * rail then falls back to what the session list alone can prove — a step the list still
 * calls running. There is no second witness in that branch: every verdict about a cell is
 * read off the packet, so a reading with no packet knows no held cell either, and promising
 * one here would promise a fact this branch cannot state. Silence is never read as "the
 * line owes nothing": that would empty the rail of every leg the caller did not enumerate.
 */
export function owesOf(
  id: string,
  ctx: VerdictContext,
): boolean {
  return ctx.judgement === undefined
    ? ctx.rows[id]?.running === true
    : ctx.sets.undelivered.has(id) || ctx.rows[id]?.running === true || atGateOf(id, ctx)
}
