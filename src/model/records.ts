/**
 * The raw records: field-for-field copies of the five record files' own
 * fields — no field renamed, no unit converted, no moment folded, and any
 * other fields a record carries come along untouched — plus the result shape
 * the host half hands back from one fetch.
 *
 * One thing here is not a record: {@link PoolWeights}, the issue pool's weight table. It sits on this
 * file because it travels with the reading rather than inside any collection, and because this is the
 * one module the host half's compile face includes (see `tsconfig.host.json`) — the host has to name
 * the table's shape to carry it, and a second alias for the shape would be one name too many.
 *
 * This is the model layer's bottom layer: apart from that shape it describes only the records
 * themselves and imports nothing; the host and browser halves both take these
 * shapes from here in turn (on the host side via `src/host/contract.ts`).
 */

/**
 * The weight table: how many times a tier written in the pool counts.
 *
 * Its one home is the issue plugin's own declaration of it (`SEVERITY_WEIGHTS` in that plugin's
 * storage layer), which is also what its `issue weight` command adds up by. Nothing else writes those
 * numbers down: the host half reads that declaration (`src/host/pool-weights.ts`), hands the table
 * over with the reading, and every weighted reading is derived from this one copy.
 */
export type PoolWeights = Readonly<Record<string, number>>

/** The outcome of one source's fetch this round. */
export type SuperworkerSourceState =
  /** Fetched; the collection holds its content. */
  | 'read'
  /** The workspace has no such piece (not listed in the directory). */
  | 'missing'
  /** Listed but unreadable: not readable JSON text, or an error midway. */
  | 'unusable'
  /**
   * The only record directory here is the older layer this reader does not
   * open: nothing was fetched, and no file of that layer was parsed to produce
   * the empty collections this state travels with.
   */
  | 'legacy'

/**
 * Which record layer one fetch answered for. `records` is the layer this
 * reader reads — present and read, or simply absent, which is the ordinary
 * empty reading. `legacy` says the workspace's records sit only in the older
 * layer, and it is a state of its own rather than an empty reading because the
 * two mean different things on the screen: "nothing happened here" and "this
 * workspace needs a migration before anything can be shown" are not one
 * answer, and the panel draws the second one's notice from this state alone.
 */
export type SuperworkerReadingState = 'records' | 'legacy'

/** A node in the records: fields copied from the record, value types as written by whichever spelling actually appears in the record. */
export interface SuperworkerNode {
  readonly title?: string
  /** The mode this node runs in, e.g. `auto`／`manual`／`checkpoint`. */
  readonly mode?: string
  /** The node's current verdict: `completed`／`shelved`／`todo`. */
  readonly status?: string
  /** The record writes it as text; copied as such. */
  readonly weight?: string
  readonly dsh_session?: string
  /** The plugin that laid this node onto the graph, by its dedupe identity (`review`／`sw-split`／…); absent for a node the plan itself named. */
  readonly inserted_by?: string
  /** The list of prerequisite node ids; each one a dependency edge. */
  readonly dependencies?: readonly string[]
  readonly created_at?: string | null
  readonly completed_at?: string | null
  /** The moment a human approved this delivery; it counts only at or after that delivery. */
  readonly approved_at?: string | null
  readonly updated_at?: string | null
  readonly [field: string]: unknown
}

/** One step walked on a cycle. */
export interface SuperworkerStep {
  readonly node?: string
  readonly started_at?: string | null
  readonly ended_at?: string | null
  readonly result?: string | null
  readonly [field: string]: unknown
}

/** The entry where a cycle holds a node. */
export interface SuperworkerHolding {
  readonly id?: string
  readonly since?: string | null
  readonly [field: string]: unknown
}

/** One cycle in the records. */
export interface SuperworkerCycle {
  readonly id?: string
  readonly title?: string
  readonly created_at?: string | null
  readonly updated_at?: string | null
  /** The policies this cycle hangs: keys and values as in the record. */
  readonly policies?: Readonly<Record<string, unknown>>
  /** The subgraph this cycle colors in: the ids it may schedule. Absent when nothing was colored into it. */
  readonly nodes?: readonly string[]
  /** The work kind the cycle declared (`code`／`art`／`doc`／`none`); absent reads as the default `code`. */
  readonly kind?: string
  /** The explicit pause bit; absent means the cycle is not paused. */
  readonly paused?: boolean
  /** Who is working it: the list-of-holdings spelling. */
  readonly holding?: readonly SuperworkerHolding[]
  /** Who is working it: the single-value spelling. */
  readonly current_node?: string | null
  /** The hold moment paired with `current_node`, the record's verbatim text. */
  readonly current_started_at?: string | null
  /** The steps this cycle has walked, in record order. */
  readonly path?: readonly SuperworkerStep[]
  readonly [field: string]: unknown
}

/** One instruction in the records. */
export interface SuperworkerInstruction {
  readonly id?: string
  readonly text?: string
  readonly scope?: string
  /** Which kind of object this instruction lands on. */
  readonly target?: string
  readonly state?: string
  /** Which cycle it binds to; `null` when unbound. */
  readonly cycle?: string | null
  /** Which node it binds to; `null` when unbound. */
  readonly node?: string | null
  /** Which round it takes effect in; `null` when unrecorded. */
  readonly round?: number | null
  /** At which beat it takes effect; `null` when unrecorded. */
  readonly stage?: number | null
  readonly said_by?: string
  readonly at?: string | null
  readonly resolved_at?: string | null
  readonly resolved_by?: string | null
  readonly superseded_by?: string | null
  readonly note?: string | null
  /** Stop after walking so many nodes; only a few entries in the records carry this number. */
  readonly stop_after_nodes?: number | null
  readonly applied_rounds?: readonly unknown[]
  readonly applied?: readonly unknown[]
  readonly [field: string]: unknown
}

/** One issue in the pool. */
export interface SuperworkerIssue {
  readonly id?: string
  readonly title?: string
  /** The severity tier. */
  readonly severity?: string | null
  readonly status?: string
  readonly module?: string
  /** Who reported it. */
  readonly source?: string | null
  /** The verdict. */
  readonly decision?: string | null
  readonly discovered?: string | null
  readonly updated_at?: string | null
  readonly check_count?: number | null
  readonly files?: readonly string[]
  readonly functions?: readonly string[]
  readonly description?: string | null
  readonly suggestion?: string | null
  readonly reason?: string | null
  readonly plan_path?: string | null
  readonly [field: string]: unknown
}

/** One spark in the pool: an idea parked outside the graph, and what it became (if anything). */
export interface SuperworkerSpark {
  readonly id?: string
  readonly title?: string
  /** The reader's own words about the idea; an empty string when the record carries none. */
  readonly note?: string | null
  /** `open` / `promoted` / `dropped` as the record wrote it; read by the projection, never repaired here. */
  readonly status?: string
  /** What a promotion turned it into: a node id or a cycle name, verbatim; `null` while it is not promoted. */
  readonly promoted_to?: string | null
  readonly created_at?: string | null
  readonly [field: string]: unknown
}

/** The key of each source in a fetch result, one-to-one with the records' own top-level collections. */
export type RecordSourceKey = 'nodes' | 'cycles' | 'instructions' | 'issues' | 'sparks'

/** The result of one fetch. */
export interface SuperworkerReading {
  /** Which workspace root this reading was taken from — the caller-named one, or this session's own when none was named. Absolute path. */
  readonly workspaceRoot: string
  /** The directory layer holding the records, workspace-relative. */
  readonly recordPath: string
  /**
   * Which record layer this reading answers for ({@link SuperworkerReadingState}).
   * On `legacy` every source below answers `legacy` and every collection is
   * empty: the content area's whole job in such a workspace is the migration
   * notice, and nothing else is drawn from this reading.
   */
  readonly state: SuperworkerReadingState
  /**
   * Each source's outcome this round, keyed by {@link RecordSourceKey}.
   * Sources that could not be fetched yield empty collections below: the panel draws "absent from the records".
   */
  readonly sources: Readonly<Record<RecordSourceKey, SuperworkerSourceState>>
  /**
   * The issue pool's weight table, read off the issue plugin's own declaration of it — the same
   * constant its `issue weight` command adds up by. Not one of the five records and not a record
   * field: it travels with the reading because every weighted reading is computed from it.
   * `null` when this host could not obtain it, and then no weight is printed anywhere.
   */
  readonly poolWeights: PoolWeights | null
  /** Keys are node ids. */
  readonly nodes: Readonly<Record<string, SuperworkerNode>>
  readonly cycles: readonly SuperworkerCycle[]
  readonly instructions: readonly SuperworkerInstruction[]
  /** Keys are issue ids. */
  readonly issues: Readonly<Record<string, SuperworkerIssue>>
  /** Keys are spark ids: the plugin-owned pool of ideas parked outside the graph. */
  readonly sparks: Readonly<Record<string, SuperworkerSpark>>
}
