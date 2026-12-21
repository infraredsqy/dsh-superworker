/**
 * The judgement packet: the record's verdicts about the cells its sessions work,
 * assembled once and read everywhere.
 *
 * Read off the record side alone — the session notes turned round, each cell's
 * gate, delivery, hold, ticket and claim, the work still owed, and the one
 * conversation the whole pipeline's delivery lands on — so a step's window and
 * the rail's bar for that step can never be given two verdicts. What each word
 * means is the record's judgment, made where the record is read; this file only
 * carries it.
 */
import type { NodeReading } from '../contract.ts'
import { text } from '../fields.ts'

/**
 * The record's verdicts about one cell, as far as the overview reads them.
 *
 * One cell, one entry: the words a window's state is drawn from are read off
 * this and nowhere else, so a step's window and the rail's bar for that same step
 * can never be given two verdicts. What each word means is the record's own
 * judgement, made where the record is read; this layer only carries it.
 */
export interface OverviewCellVerdict {
  /**
   * Whether a person is owed a word here: a **checkpoint** (delivered, that
   * delivery not approved, and the line not yet walked past it), a cell put out to
   * wait (`shelved`), or a **manual** node nobody has started. A gate is a person
   * being owed, never a conversation being quiet; the manual kind therefore only
   * sets this while no line holds the cell — a held manual cell that pauses at rest
   * is read off {@link manual} instead.
   */
  readonly waiting: boolean
  /**
   * Whether the record's gate marks this cell `manual`: carried alongside `waiting`
   * so a held manual conversation that stops cleanly (or pauses with no `turn/end`,
   * e.g. `ask_question`) still reads as waiting for the user without masking an
   * aborted or errored turn.
   */
  readonly manual?: boolean
  /** Whether the record calls this cell's work delivered: its state is `completed`. The one fact the check is drawn on. */
  readonly delivered: boolean
  /**
   * Whether a line still holds this cell: the record's own `running` reading. It is
   * the debt a red window is drawn on, and it is narrower than "not delivered" on
   * purpose — a cell nobody has started and nobody holds is the line's next work,
   * not money owed.
   */
  readonly held: boolean
  /**
   * Whether this cell's work was **handed in**: a handoff ticket on disk stating a
   * verdict (anything but `pending`, the mark a re-run leaves). It is the proof a
   * stopped conversation is read against, and it exists because the conversation's
   * own log cannot give that proof: DSH closes a turn with the same `completed`
   * word whether the step delivered or gave up first.
   */
  readonly handed: boolean
  /**
   * Whether the claim on this cell outlived the session it names: a claim on disk,
   * the cell still held by a line, and that session absent from this host's live
   * agents. It is the one debt that can be named as owed by nobody.
   */
  readonly stranded: boolean
}

/**
 * The judgement packet: the record's verdicts about its cells, keyed by node id,
 * with each cell's session turned round beside them — assembled once, by
 * {@link readJudgement}, and read here and by the shell's watch list.
 */
export interface OverviewJudgement {
  /**
   * Which cell each session works, keyed by session id: the record's session notes
   * turned round once. A session absent from here works no cell of the record, and
   * then no verdict about a cell applies to it.
   */
  readonly nodeOf: Readonly<Record<string, string>>
  /**
   * Each cell's verdicts, keyed by node id: every cell the project holds, **plus** every cell a
   * session is noted for even when the project has since let it go. An entry for a cell the project
   * no longer states is a cell whose delivery is unproved — `delivered` is false there, not because
   * the record denied it, but because nothing can state it — while its other words come from the
   * ticket and the claim read by node id. So a reader sees an entry for every cell a session works,
   * and `cells[id] === undefined` means only "no session is noted for this cell".
   */
  readonly cells: Readonly<Record<string, OverviewCellVerdict>>
  /**
   * The session the pipeline's own delivery lands on: the conversation the panel
   * reads the workspace for, when every cell **the project holds** has been
   * delivered and that conversation works none of them itself. The whole pipeline
   * handing itself in is what that conversation carries, even with no cell of its
   * own; `null` while any cell of the project is still owed, and when that session
   * works a cell (its own cell then says so, and one fact is never said twice).
   *
   * It is a verdict about the project's cells, not about every debt the record
   * carries: a session noted for a cell the project has let go of is owed
   * ({@link OverviewJudgement.owed}) without clearing this one, so the two can be
   * true at once — the project's work is all in, and one leg is still owed a look.
   */
  readonly pipelineDeliveredOn: string | null
  /**
   * The sessions whose work the record still owes: every session working a cell
   * its own record has not delivered, plus any session the record names as owing
   * work with no cell of its own to say it on.
   *
   * It is one fact, assembled here, and the window a stopped leg keeps hangs off
   * it: the stage shows where the line stands **now**, so a leg the record has not
   * delivered keeps its window (and the shell keeps its log open) after its
   * conversation stopped, because the window is the only place that debt is said.
   * Read off the packet rather than derived again by each reader, so the ids the
   * stage draws its ghosts from and the ids the shell keeps open cannot disagree.
   */
  readonly owed: readonly string[]
}

/** What the judgement packet is assembled from: the record-side facts, one entry each. */
export interface JudgementInput {
  /** Which session works each node — the record's session notes read (`readSessions`), keyed by node id. */
  readonly sessions: Readonly<Record<string, string>>
  /** The project's node readings, keyed by id: a cell's gate, delivery and hold are read off them. */
  readonly nodes: Readonly<Record<string, NodeReading>>
  /** The nodes the dispatch reading calls stranded, keyed by node: the cycle whose claim outlived its session. */
  readonly stranded?: Readonly<Record<string, string>> | undefined
  /** The cells whose work was handed in, keyed by node: the handoff tickets on disk, verdict already read. */
  readonly handed?: Readonly<Record<string, string>> | undefined
  /**
   * The sessions a caller knows to owe work that no cell of the record can say on its
   * behalf — a site with no record side, or a step whose cell the record has already let
   * go of. Each one is carried into {@link OverviewJudgement.owed} as it comes; the
   * judgements about cells are not touched, because a session with no cell has no cell
   * verdict to touch.
   */
  readonly owedSessions?: readonly unknown[] | undefined
  /** The conversation this panel reads the workspace for — the one the pipeline's own delivery lands on. */
  readonly panelSession?: unknown
}

/**
 * The judgement packet's one assembly: the record's session notes turned round,
 * and every verdict the overview draws a window's state from, read off the
 * record once ({@link OverviewJudgement}).
 *
 * It lives here rather than in the shell because the judgement is a fact about
 * the record, not about the page: the words a window is drawn with — a person's
 * gate, a delivery, a hold, a ticket, a claim nobody will settle — are read where
 * the record is read, and the shell only hands the packet over. That is what keeps
 * a step's window and its rail bar from ever being given two verdicts: both read
 * this one entry.
 *
 * `stranded` and `handed` are keyed by their own word — a node id, whether or not
 * the id names a cell the project holds — because a ticket is a fact about a cell
 * the record may already have let go of, and the debt it excuses is read by node
 * id rather than by the other map's shape.
 */
export function readJudgement(input: JudgementInput): OverviewJudgement {
  const nodeOf: Record<string, string> = {}
  for (const [nodeId, session] of Object.entries(input.sessions)) nodeOf[session] = nodeId
  const stranded = input.stranded ?? {}
  const handed = input.handed ?? {}
  const cells: Record<string, OverviewCellVerdict> = {}
  /* Every cell the project holds, plus every cell a session is noted for even when the project has
     since let it go: a session the notes name works a cell, and a cell the project no longer states
     is a cell whose delivery is unproved — not a delivered one. Reading the absence as delivery
     would let such a leg leave the stage owing its work. */
  const ids = new Set<string>(Object.keys(input.nodes))
  for (const nodeId of Object.values(nodeOf)) ids.add(nodeId)
  for (const id of ids) {
    const node = input.nodes[id]
    /* The gate's three kinds, read off the record's own gate reading. A manual node is a person
        being owed only while nobody is working it: a cell a line holds is being worked, and a
        conversation being quiet is not the same fact. `shelved` is a cell put out to wait, which is
        the record asking for the person who has to decide it. */
    const waiting = node?.gate?.kind === 'checkpoint' || node?.gate?.kind === 'shelved'
      || (node?.gate?.kind === 'manual' && node.running !== true)
    cells[id] = {
      waiting,
      ...(node?.gate?.kind === 'manual' ? { manual: true } : {}),
      delivered: node?.state === 'completed',
      held: node?.running === true,
      handed: Object.hasOwn(handed, id),
      stranded: Object.hasOwn(stranded, id),
    }
  }
  /* The whole pipeline handing itself in is a verdict about the workspace, and the conversation this
      panel reads it for carries that verdict even when it works no cell of its own. A conversation
      whose own cell already says it delivered says nothing twice. */
  const panelSession = text(input.panelSession)
  const project = Object.values(input.nodes)
  const pipelineDeliveredOn = panelSession !== undefined && project.length > 0
    && project.every((node) => node.state === 'completed')
    && cellOf({ nodeOf, cells, pipelineDeliveredOn: null, owed: [] }, panelSession)?.delivered !== true
    ? panelSession
    : null
  /* The work the record still owes, session by session: every session working a cell its own record has
      not delivered, plus the sessions a caller knows owe work with no cell of their own. A session noted
      for a cell the project no longer holds is owed too — a cell no reading can call delivered states no
      delivery, and reading that absence as one would let the leg leave the stage owing its work. */
  const owed: string[] = []
  for (const [session, nodeId] of Object.entries(nodeOf)) {
    if (cells[nodeId]?.delivered !== true) owed.push(session)
  }
  for (const session of input.owedSessions ?? []) {
    if (typeof session === 'string' && session.length > 0 && !owed.includes(session)) owed.push(session)
  }
  return { nodeOf, cells, pipelineDeliveredOn, owed }
}

/**
 * The sessions whose cell's verdict answers this: one walk over the packet, keyed by session. It is
 * the only way a session-keyed question is asked here — every one of them reads the one packet, so a
 * verdict added to a cell is read by everyone who asks about it, and never re-derived per reader.
 *
 * A session noted for a cell the project does not hold still has a verdict, and it is not "no":
 * that cell's entry is assembled anyway ({@link OverviewJudgement.cells}), with `delivered` false —
 * the one word no reading can state for a cell the project has let go of — and its other words read
 * off the ticket and the claim by node id. So such a session answers whatever those words say, quite
 * apart from delivery; only a session the notes do not map to a cell has no verdict, and answers
 * `false`.
 */
export function sessionsWhere(
  judgement: OverviewJudgement | undefined,
  pick: (cell: OverviewCellVerdict) => boolean,
): ReadonlySet<string> {
  const out = new Set<string>()
  for (const [session, nodeId] of Object.entries(judgement?.nodeOf ?? {})) {
    const cell = judgement?.cells[nodeId]
    if (cell !== undefined && pick(cell)) out.add(session)
  }
  return out
}

/**
 * The sessions whose work the record still owes — the packet's own {@link OverviewJudgement.owed},
 * handed over as the list the stage outlives a conversation by and the list the shell keeps its logs
 * open for. Assembled once, in {@link readJudgement}; read by everyone who needs it, so the two can
 * never disagree.
 */
export function owedSessions(judgement: OverviewJudgement | undefined): readonly string[] {
  return judgement?.owed ?? []
}

/**
 * One cell's verdict, or none: a session that works no cell of the record has no
 * verdict to answer with, and so reads `undefined` here. Which ids have an entry at
 * all is the packet's own statement ({@link OverviewJudgement.cells}) — this reader
 * only turns a session into the cell it works, and states nothing about the map.
 */
export function cellOf(judgement: OverviewJudgement | undefined, id: string): OverviewCellVerdict | undefined {
  const node = nodeIdOf(judgement, id)
  return node === undefined ? undefined : judgement?.cells[node]
}

/**
 * The node a session works, by id; a session that works none — or a caller with no
 * record side at all — names no node.
 */
export function nodeIdOf(judgement: OverviewJudgement | undefined, id: string): string | undefined {
  return judgement?.nodeOf[id]
}

/** Whether this session's cell's claim outlived the session: the debt nobody is left to settle. */
export function strandedOf(judgement: OverviewJudgement | undefined, id: string): boolean {
  return cellOf(judgement, id)?.stranded === true
}
