/**
 * The model layer's outward shapes: what goes in is the five records plus a
 * moment; what comes out is the reading at that moment.
 *
 * The input is the records' own shapes, all five passed in verbatim — no
 * field renamed, no default filled in. Readings are always given as lists:
 * when a reading has nothing at all, an empty list is produced, never a `0`
 * for someone to print.
 */
import type {
  SuperworkerCycle,
  SuperworkerInstruction,
  SuperworkerIssue,
  SuperworkerNode,
  SuperworkerSpark,
  PoolWeights,
} from './records.ts'

/** What the model needs: the five records, plus "read up to which moment". */
export interface RecordsAtMoment {
  /** Keys are node ids; entries are the records verbatim. */
  readonly nodes: Readonly<Record<string, SuperworkerNode>>
  readonly cycles: readonly SuperworkerCycle[]
  readonly instructions: readonly SuperworkerInstruction[]
  /** The issue pool reading's own input: which entries are on the books is decided by each one's discovered moment. */
  readonly issues: Readonly<Record<string, SuperworkerIssue>>
  /** The spark pool's own input: ideas parked outside the graph, each read in its own three words. */
  readonly sparks: Readonly<Record<string, SuperworkerSpark>>
  /**
   * The issue pool's weight table, when this host could read it: not one of the five records, but
   * the issue plugin's own declaration of how each tier counts, carried in beside them because the
   * pool reading is computed from both. `null` (or absent) means no table was obtained — and then
   * the reading says so rather than inventing a weight.
   */
  readonly poolWeights?: PoolWeights | null
  readonly at: Date
}

/**
 * A card's own state, only three words. A card currently worked on by some
 * cycle is still `todo`: who is working it is recorded in the cycle's
 * holdings (see {@link NodeReading.running}); the two facts each get their
 * own field.
 */
export type NodeState = 'todo' | 'shelved' | 'completed'

/**
 * The one bucket a card sits in on the boards: the reading its frame, ring and mark are all drawn
 * from. Judged once per node, from the criteria the reading already holds — the gate, the line's
 * hold, the card's own state — so the drawing layer maps a bucket to a class and never re-judges.
 *
 * What a bucket is called on the screen is a word, and words are the client's business; this is
 * the bucket and nothing else.
 */
export type NodeBucket = 'gate' | 'run' | 'shelved' | 'todo' | 'done'

/**
 * Where a card stands in the triage order the board draws its page in, 0 first: a card that wants a
 * person, then one in someone's hands, then what may start, then what still owes a prerequisite, and
 * only then what has already settled.
 *
 * An order over the one classification rather than a second one: the two halves of `todo` are the
 * only place a rank says more than its {@link NodeBucket}, and "ready" is the reading's own answer,
 * not a judgment made again here.
 */
export type NodeRank = 0 | 1 | 2 | 3 | 4

/**
 * The human gate: when a node needs a person. Which of the three it is plus a moment, all criteria
 * in the records — no new data here.
 *
 * The kind is the whole fact. What a reader calls it is a word, and words are the client's business
 * (see `src/client/words.ts`): a reading that carried the word as well as the kind would carry two
 * spellings of one fact, and only one of them could be the reader's language.
 */
export interface GateReading {
  readonly kind: 'shelved' | 'manual' | 'checkpoint'
  /** That moment; `null` when the records have no such moment — none is invented. */
  readonly since: Date | null
}

/** One step a node has taken, at that moment. */
export interface StepReading {
  /** Which cycle took this step; an empty id when the cycle's record has no id. */
  readonly cycleId: string
  readonly node?: string
  /** When the step started, cut by the moment: not yet started means absent. */
  readonly startedAt: Date | null
  /** When the step ended, cut by the moment: not yet ended means absent. */
  readonly endedAt: Date | null
  readonly result?: string
  /** How long the step took; `null` when either end is missing. */
  readonly seconds: number | null
}

/**
 * Which of a card's moments the stamp is the moment of — the four turns a card's life takes that a
 * time reading can name. The value is the model's; what a reader calls each turn is the client's
 * word (see `src/client/words.ts`).
 */
export type StampKind = 'added' | 'started' | 'delivered' | 'shelved'

/** One node's reading at that moment. */
export interface NodeReading {
  readonly id: string
  readonly title?: string
  readonly state: NodeState
  /**
   * Running: at that moment its state is `todo` and some cycle holds it; the cycle records' holdings
   * are the authority for the hold, and the card's own state decides whether a hold is running at all.
   * A `shelved` cell is parked waiting on a person even while a line still holds it — the parked
   * verdict wins over the hold — and a delivered cell is never running.
   */
  readonly running: boolean
  /**
   * Ready to start: itself `todo`, every dependency completed, and no cycle
   * holding it. All three conditions are required.
   */
  readonly ready: boolean
  /** The word the record itself wrote, verbatim; absent when not written. */
  readonly recordStatus?: string
  /** The mode this node runs in, verbatim. */
  readonly mode?: string
  /** Which session this node was opened on: carried out when the record itself has the field, absent otherwise. */
  readonly session?: string
  /**
   * The plugin that laid this node onto the graph, carried out when the record itself has the field.
   * A node the plan itself named has no source: absent stays absent, no default is invented.
   */
  readonly insertedBy?: string
  /** The dependencies written in the record, verbatim, not one dropped. */
  readonly dependencies: readonly string[]
  /** The dependencies not yet completed at that moment: not one of them counts as completed. */
  readonly openDependencies: readonly string[]
  /** Ids of the cycles holding it at that moment, in record order. */
  readonly heldBy: readonly string[]
  /**
   * Ids of the cycles that color it into their subgraph (`nodes`), in record order: the ownership the
   * record states explicitly. A card no cycle colors in and no cycle holds is owned by nobody — the
   * reading reports it as unowned rather than guessing a line from the steps it walked.
   */
  readonly ownedBy: readonly string[]
  /** The holdings' own moment: when it was first picked up; `null` when unrecorded or not yet reached. */
  readonly heldSince: Date | null
  /** Creation moment, cut by that moment. */
  readonly createdAt: Date | null
  /** Completion moment, cut by that moment. */
  readonly completedAt: Date | null
  /** When a person approved that delivery, cut by that moment; `null` when the record never wrote one. */
  readonly approvedAt: Date | null
  /** When its own step started. */
  readonly startedAt: Date | null
  /** When its own step ended. */
  readonly endedAt: Date | null
  /** How long its own step took. */
  readonly seconds: number | null
  /** How long it has been running (up to that moment); `null` when not running or the moment is absent. */
  readonly elapsedSeconds: number | null
  /** The shelved moment: the verdict step's end moment; `null` when there is none (not 0). */
  readonly parkedSince: Date | null
  /** The steps it has taken. */
  readonly steps: readonly StepReading[]
  /** The cycles that passed through it. */
  readonly cycleIds: readonly string[]
  /** The human gate: which kind, and which moment, if this node needs a person; `null` when it does not. */
  readonly gate: GateReading | null
  /**
   * The one moment this card speaks of: the gate's moment, else the pick-up, else the step's end,
   * else the delivery, else the creation.
   *
   * Which moment is news about this card is a judgment of the reading's, made once here; a card
   * drawn on a board prints this field and does not pick among the moments again.
   */
  readonly stampAt: Date | null
  /**
   * Which transition {@link stampAt} is the moment of: the plan took the card in, a line took it
   * over, it was delivered, or it was parked. Judged by the same chain that picked the moment and
   * produced beside it, so a drawing reads the pair and never judges again.
   */
  readonly stampKind: StampKind
  /**
   * Whether the card carries a checkpoint the line has not reached yet: the mode says one is
   * coming, no gate stands on it now, and it is not delivered. Delivered and waiting on a person,
   * or delivered and released, each already says so through the gate — neither is ahead.
   */
  readonly checkpointAhead: boolean
}

/**
 * What a node answers on the dependency field: whether it may start, or how
 * many prerequisites it still owes.
 *
 * Which of the two belongs to a node is stated by the reading's own `ready`;
 * the UI does not re-judge the three conditions. Completed, running, and
 * shelved nodes owe no such answer — dependencies are written only for work
 * not yet started.
 *
 * The sentence itself is not here: a reader's wording differs per language, so
 * the client spells it from these two facts (`src/client/words.ts`).
 */
export interface DepsReading {
  /** Whether it is the ready-to-start answer. */
  readonly ready: boolean
  /** The owed-prerequisite count in the not-ready answer; the ready one has no number. */
  readonly count: number | null
}

/** A cycle holding at that moment. */
export interface HoldingReading {
  readonly nodeId: string
  /** When the hold was taken; `null` when unrecorded or not yet reached. */
  readonly since: Date | null
}

/**
 * The work kind a line declares, the record's own vocabulary. What the record's field carries
 * verbatim is a word; this is the set of words the engine writes and reads, quoted here because
 * this layer never imports the engine.
 */
export type CycleKind = 'code' | 'art' | 'doc' | 'none'

/** The {@link CycleKind} words, in the record's own order: a word on the record outside this set reads as the default `code`, the engine's own tolerant read. */
export const CYCLE_KINDS: readonly CycleKind[] = ['code', 'art', 'doc', 'none']

/**
 * Derived view of a cycle, the record's own five words: the explicit pause bit (`paused` dominates,
 * whatever else is true), the derived archive (its subgraph is fully delivered and nothing is held),
 * holding nodes (`running`), a human gate on the last step (`waiting`), and `idle` underneath.
 */
export type CycleState = 'running' | 'waiting' | 'paused' | 'archived' | 'idle'

/** One cycle's reading at that moment. */
export interface CycleReading {
  readonly id: string
  readonly title?: string
  /** Derived state at that moment, in the record's five words. */
  readonly state: CycleState
  /** The work kind the line declared: the record's own word read the engine's way — absent or unknown is the default `code`. */
  readonly kind: CycleKind
  readonly holding: readonly HoldingReading[]
  /** The steps it has walked by that moment (a step not yet ended in the records does not count as walked). */
  readonly path: readonly StepReading[]
  /** Its last walked step at that moment; `null` if it has walked none. */
  readonly lastStep: StepReading | null
  /** Ids of the nodes parked under it: which nodes it stopped at, waiting for a person. */
  readonly parked: readonly string[]
}

/**
 * One delivered line, folded: the milestone a drawing may stand in place of its cells.
 *
 * A line is archived when its subgraph is fully delivered and nothing is held — a derived reading of
 * the records, never a stored flag (see {@link CycleReading.state}). These are the facts a milestone
 * card is made of and nothing more: which cells it stands for, how many of them, when the last of
 * them was delivered, how much work they measured, and the outside cells the line as a whole waits
 * on and is waited on by — aggregated per outside cell, so a dozen edges into one neighbour read as
 * the one relation they are.
 */
export interface MilestoneReading {
  /** The line's own id: what the record calls this milestone. */
  readonly cycleId: string
  /** The line's own title, when the record wrote one. */
  readonly title?: string
  /** The work kind the line declared, read the same way its {@link CycleReading} reads it: absent or unknown on the record is the default `code`. */
  readonly kind: CycleKind
  /** The cells this milestone stands for, in reading order. A cell already claimed by an earlier line's milestone of this list belongs to that one. */
  readonly nodeIds: readonly string[]
  /** How many cells it stands for: the length of {@link nodeIds}, stated once so a reader need not count. */
  readonly count: number
  /** The latest delivery moment among its cells; `null` when not one of them carries one — no moment is invented. */
  readonly completedAt: Date | null
  /**
   * How long the cells this line stands for really took, summed off their own duration readings —
   * `{@link NodeReading.seconds}`, each cell's first walk over the record's whole life, whoever
   * walked it — so a milestone and the cells it stands for never state two figures for the same
   * work. A cell the record gave no duration for contributes nothing, and a line whose cells carry
   * no duration at all says `null` — the panel never fills a gap with a `0` that reads as "exactly
   * no time".
   */
  readonly seconds: number | null
  /** The outside cells its cells wait on, one entry per cell, in reading order. */
  readonly up: readonly string[]
  /** The outside cells that wait on its cells, one entry per cell, in reading order. */
  readonly down: readonly string[]
}

/**
 * What a record's delivered lines come to, project-wide: one delivered line per entry and the three
 * totals a nameplate stands on. The totals are sums of the readings above and nothing else — no
 * count of a thing the record does not track.
 */
export interface AchievementsReading {
  /** The delivered lines in the order the past is read: latest delivery first ({@link byDelivery}). */
  readonly milestones: readonly MilestoneReading[]
  /** How many lines the record has delivered. */
  readonly achievements: number
  /** How many cells those lines stand for, each counted once: a cell two delivered lines colored in lands on the earlier one. */
  readonly nodes: number
  /** The measured time of all of them; `null` when not one of them carried a duration. */
  readonly seconds: number | null
  /**
   * How many of the delivered lines that {@link seconds} actually covers: at most
   * {@link achievements}, and equal to it when every line was measured. `0` when {@link seconds} is
   * `null`. A reader is told when the time is a part's total rather than the whole's.
   */
  readonly measuredLines: number
  /**
   * How many of the {@link nodes} the time actually covers: the cells whose own
   * {@link NodeReading.seconds} carried a duration, `0` when {@link seconds} is `null`. This is the
   * granularity the time is summed at — a line can measure some of its cells and not others — so a
   * reader that has to say which reading it is printing reads this one, and the total is the whole
   * record's only when it stands at {@link nodes}.
   */
  readonly measuredCells: number
}

/**
 * One group on the instruction ledger: the section piled by scope. A key as
 * the group head, a stack of entries beneath.
 *
 * The key is read in exactly one place, where readings are produced: the
 * globals first, then each cycle in record order, then the entries a cycle
 * name could not be read for; empty groups are not collected. What the head
 * says is the client's business — the key is what identifies the bucket, and
 * one of them is headed by a cycle's own id, which is a record's word and
 * reads the same in every language.
 */
export interface InstructionGroupReading {
  /** This group's id: `global` / the bound cycle (`cycle:<cycle id>`). */
  readonly key: string
  /** The entries in this group: still-counting ones first, newly spoken ones first. */
  readonly entries: readonly InstructionReading[]
}

/** One instruction's reading at that moment. */
export interface InstructionReading {
  readonly id: string
  readonly text?: string
  /** The note the record itself wrote, verbatim; absent when not written. */
  readonly note?: string
  /** The scope, verbatim: global / bound to a cycle, plus any other spellings the records carry; absent when not written. */
  readonly scope?: string
  /** Which cycle it is bound to; `null` when unbound. */
  readonly cycleId: string | null
  /** When it was spoken, cut by that moment. */
  readonly saidAt: Date | null
  /** When it was closed, cut by that moment: not yet closed at that moment means absent. */
  readonly closedAt: Date | null
  /** The word the record itself wrote, verbatim (legacy old values come out verbatim too, no folding); absent when not written. */
  readonly recordState?: string
  /**
   * Whether it still stands at that moment: the word says `live`, and no
   * already-reached moment has collected it.
   */
  readonly standing: boolean
  /** Whether it applies at that moment: the scope says "whose head this sentence counts on". */
  readonly inScope: boolean
  /** In force = spoken (hence present in the reading) + still standing + in scope. */
  readonly inForce: boolean
}

/** Each of the four columns on the word table, mutually exclusive: a node appears in exactly one. */
export interface ColumnReadings {
  readonly completed: readonly NodeReading[]
  /** Running: in somebody's hands at that moment — its state is `todo` and a cycle holds it (see {@link NodeReading.running}). */
  readonly running: readonly NodeReading[]
  /** Shelved: parked waiting for a person at that moment; when there are none, the column is an empty list — not drawn, and no 0 written. */
  readonly shelved: readonly NodeReading[]
  /** Not started: in play, not yet completed, and nobody working it (running nodes are not in this column). */
  readonly todo: readonly NodeReading[]
  /** Ready: the half of not-started whose dependencies are all completed and which nobody holds. */
  readonly ready: readonly NodeReading[]
  /** The half with uncompleted prerequisites. */
  readonly blocked: readonly NodeReading[]
}

/** An edge on the dependency field: `from` is the prerequisite, `to` the node waiting on it, and `span` how many layers apart the two are (at least 1). */
export interface GraphEdge {
  readonly from: string
  readonly to: string
  readonly span: number
}

/**
 * The dependency field's reading at that moment: a layered graph.
 *
 * A node's layer number is its longest-path tier: it stands one layer to the
 * right of its deepest prerequisite.
 */
export interface GraphReading {
  /** The nodes in each layer, in record order. Empty when there are no nodes at all. */
  readonly layers: readonly (readonly NodeReading[])[]
  readonly maxDepth: number
  readonly edges: readonly GraphEdge[]
}

/** The four states of an issue in the pool, the records' own words. */
export type IssueState = 'open' | 'acknowledged' | 'rejected' | 'resolved'

/** One issue at that moment. */
export interface IssueReading {
  readonly id: string
  readonly title?: string
  /** The severity tier, verbatim. */
  readonly severity?: string
  /**
   * How many times that tier counts in the weight table; `null` when no table was obtained, and `0`
   * when the table has no such tier. No table is not a weight of zero: the two read differently.
   */
  readonly weight: number | null
  /** Which state it sits in at that moment: the record's own word, `open` when not yet written down by that moment. */
  readonly status: IssueState
  /** The word the record itself wrote, verbatim; absent when not written. */
  readonly recordStatus?: string
  readonly module?: string
  /** Who reported it. */
  readonly source?: string
  /** The verdict. */
  readonly decision?: string
  /** Whether this issue weighs on the line: `false` when the verdict exempts it from the scale — still on the books, still standing, just left out of the weighted sum. */
  readonly payable: boolean
  /** When it was discovered, cut by that moment: not yet discovered at that moment means absent. */
  readonly discoveredAt: Date | null
  /** Last modified moment, cut by that moment. */
  readonly updatedAt: Date | null
  readonly checkCount: number | null
  readonly files: readonly string[]
  readonly description?: string
  readonly suggestion?: string
  readonly reason?: string
  readonly planPath?: string
}

/** One pile in the issue pool: the issues under one state. */
export interface IssueGroupReading {
  /** Which state this pile holds; what it is called is the client's word. */
  readonly key: IssueState
  /** Whether this pile counts as still owed by the pool: the two standing piles count, the two set-down piles do not. */
  readonly standing: boolean
  /** The issues in this pile, ordered as in {@link PoolReading}. */
  readonly entries: readonly IssueReading[]
  readonly count: number
  /** This pile's weighted sum: non-paying issues stay out of the sum; `null` when a term could not be weighed (no table). */
  readonly weight: number | null
}

/**
 * The weight table: how many times a tier written in the pool counts.
 *
 * Its one home is the issue plugin's own declaration (`SEVERITY_WEIGHTS` in that plugin's storage
 * layer), which is also what its `issue weight` command adds up by. Nothing else writes the numbers
 * down: the host reads that declaration, and this layer is handed the table rather than looking for
 * it in the records.
 */
export type { PoolWeights }

/** The issue pool's reading at that moment. */
export interface PoolReading {
  /** The policy line: the number a cycle set via `issue_pool_weight_limit`; `null` when no record sets it — 0 is never printed. */
  readonly line: number | null
  /** The table the weights were read by: `null` when none was obtained, and then no weight is printed at all. */
  readonly weights: PoolWeights | null
  readonly rows: readonly IssueReading[]
  /** The four piles, in the order a reader meets them; empty piles are not collected. */
  readonly groups: readonly IssueGroupReading[]
  /**
   * The issues still owed: open followed by acknowledged. The pool's weight
   * is the weight of the entries in this list that enter the sum; the list is
   * collected whether or not a weight table was obtained — without one, every
   * weight on it is `null`.
   */
  readonly standing: readonly IssueReading[]
  /** The weighted sum of the standing issues, non-paying ones excluded; `null` when the weight table cannot be read. */
  readonly weight: number | null
  /** Four counts, plus a total. */
  readonly census: PoolCensus
}

/** The issue pool's counts. */
export interface PoolCensus {
  /** How many issues are on the books in total. */
  readonly total: number
  /** How many are standing in total. */
  readonly standing: number
  readonly open: number
  readonly acknowledged: number
  readonly rejected: number
  readonly resolved: number
}

/** The three states a spark sits in, the record's own words: parked, turned into work, or set aside. */
export type SparkState = 'open' | 'promoted' | 'dropped'

/**
 * One spark at that moment: an idea parked outside the graph, and — once promoted — what it became.
 *
 * The association is the record's own value, carried verbatim: which node or cycle a spark's words
 * were turned into is a fact the promoting caller wrote down, and this layer neither invents nor
 * resolves it. A spark that was set aside carries no association at all.
 */
export interface SparkReading {
  readonly id: string
  readonly title?: string
  readonly note?: string
  /** Which state it sits in: the record's own word, `open` when the word is outside the vocabulary. */
  readonly state: SparkState
  /** What a promotion turned it into (a node id or a cycle name), verbatim; absent unless promoted. */
  readonly promotedTo?: string
  /** When it was parked, cut by that moment; `null` when the record carries no readable moment. */
  readonly createdAt: Date | null
}

/** The spark pool's counts, one per state plus the total. */
export interface SparkCensus {
  readonly total: number
  readonly open: number
  readonly promoted: number
  readonly dropped: number
}

/** The spark pool at that moment. */
export interface SparkPoolReading {
  /** The sparks in reading order: open first (newest first), then promoted, then dropped. */
  readonly rows: readonly SparkReading[]
  readonly census: SparkCensus
}

/** The project reading at that moment. */
export interface ProjectReading {
  readonly at: Date
  readonly nodes: readonly NodeReading[]
  /** The same readings keyed by id. */
  readonly nodeById: Readonly<Record<string, NodeReading>>
  readonly columns: ColumnReadings
  /**
   * The cells no cycle owns and no cycle holds: unfinished, and outside every cycle's explicit subgraph.
   * Only the record's own ownership reading counts here (`ownedBy` / `heldBy`), never the steps a cell
   * walked; an empty list is the ordinary answer, and nothing is drawn for it.
   */
  readonly unassigned: readonly NodeReading[]
  readonly cycles: readonly CycleReading[]
  /** The same readings keyed by id. */
  readonly cycleById: Readonly<Record<string, CycleReading>>
  /** The instructions in force at that moment. */
  readonly instructions: readonly InstructionReading[]
  /** The dependency field at that moment: who blocks whom. */
  readonly graph: GraphReading
  readonly pool: PoolReading
  /** The spark pool at that moment: the ideas parked outside the graph, and what became of them. */
  readonly sparks: SparkPoolReading
}