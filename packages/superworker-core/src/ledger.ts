import { createCyclesNamespace } from './cycles.ts';
import type { ConfigRouteMap, ConfigValue, DeclaredKnobSource } from './config.ts';
import { createDagNamespace } from './dag.ts';
import { initLedger, registerLedger } from './initledger.ts';
import type { InitReport, LedgerInitOptions, LedgerRegisterOptions } from './initledger.ts';
import { migrateLedger } from './migrate.ts';
import type { LedgerMigrateOptions, MigrationReport } from './migrate.ts';
import { recordPaths } from './paths.ts';
import { cleanTemp } from './tempclean.ts';
import type { CleanTempOptions, CleanTempReport } from './tempclean.ts';
import type {
  CycleRecord,
  MicroTimestamp,
  NodeMode,
  NodeRecord,
  NodeResult,
  NodeStatus,
  NodeWeight,
  SecondsTimestamp,
  SessionNoteEntry,
} from './types.ts';

// ── dag: the graph ───────────────────────────────────────────────────────────

/** What registering a node takes: the title is required, the rest has defaults. */
export interface DagAddInput {
  title: string;
  mode?: NodeMode;
  weight?: NodeWeight;
  /**
   * The plugin that puts this node on the graph (its identity: the folder name, or the dedupe
   * identity the offer handed in). Lands in the record as `inserted_by`, and it is what dedupe
   * reads — one inserted node per identity stays live at a time. Never spelled by a person.
   */
  inserted_by?: string;
  /** Dependencies declared right at node creation (node ids). */
  depends_on?: string[];
}

/**
 * One row of a batch registration: the same cells as a single add, plus a `ref` this batch's own
 * `depends_on` may name instead of the id the engine generates.
 */
export interface DagAddManyRow {
  /** A name for this row inside the batch: unique among the rows, and never an id already on the graph. */
  ref?: string;
  title: string;
  mode?: NodeMode;
  weight?: NodeWeight;
  /** Dependency ids, or refs of other rows of this batch. */
  depends_on?: string[];
  /** Node-layer configuration values to write to `.superworker/nodes/<id>/config.json`. */
  config?: Readonly<Record<string, ConfigValue>>;
}

/**
 * What a batch registration takes beside its rows: the line the whole batch is born into. Coloring is
 * not a row's cell — one batch names one line, the way one `add` names one line — so a batch cannot
 * scatter itself across lines, and a single `dag add --from-file --cycle` call is not a per-row option.
 */
export interface DagAddManyOptions {
  /** The line to color the whole batch into (its `nodes` subgraph), after the graph write lands. */
  cycle?: string;
}

/**
 * What one split did, as the engine read it: the node that left the graph, the batch that took its
 * place, and the wiring across the seam — which rows are the subgraph's entries (they inherit the old
 * node's upstreams) and which are its exits (they take over its downstreams), plus the lines whose
 * subgraph now colors the batch in.
 */
export interface DagSplitReading {
  /** The node that left the graph (its full id). */
  replaced: string;
  /** What it was called: the receipt says which node went away. */
  replaced_title: string;
  /** The nodes that took its place, in row order: the added record, its id, and the row's `ref` when it carried one. */
  nodes: Array<AddedNode & { ref?: string }>;
  /** The rows that wait on no other row of the batch (their internal in-degree is 0): each inherited the old node's upstreams. */
  entries: string[];
  /** The rows nothing else in the batch waits on (their internal out-degree is 0): each took over the old node's downstreams. */
  exits: string[];
  /** The upstream ids the entries inherited, in the old record's order. */
  upstream: string[];
  /** The dependent ids the exits took over, in the node table's order. */
  downstream: string[];
  /** The lines whose subgraph now colors the batch in, instead of the old node (empty when no line colored it in). */
  cycles: string[];
}

/** Change one node: whichever key is given is the key that changes. */
export interface DagUpdateInput {
  title?: string;
  mode?: NodeMode;
  /** Writing standard takes the weight key off (a missing key means standard). */
  weight?: NodeWeight;
}

export interface DagRemoveOptions {
  /** Force the removal even when other nodes depend on it (the dependency edges are torn down with it). */
  force?: boolean;
}

export interface DagListFilter {
  status?: NodeStatus[];
  /** Ready ones only (the node itself is todo and every dependency is completed). */
  ready?: boolean;
  limit?: number;
}

export interface DagSearchOptions {
  /** Search only nodes that are not finished. */
  activeOnly?: boolean;
  limit?: number;
  /**
   * The deep tier: every candidate's `spec.md` body is read (through the one spelling `paths`
   * holds) and matched too. Without it the search is the default tier — titles only, matched in
   * memory, and no file under the node directories is opened.
   */
  verbose?: boolean;
}

/** A list row: the skeleton fields are all there; scores are given only on runnable nodes, blocked and completed ones have none. */
export interface NodeSummary {
  id: string;
  title: string;
  status: NodeStatus;
  mode: NodeMode;
  /** The node itself is todo and every dependency is completed. */
  ready: boolean;
  /** Lands only on an unfinished node no line colors in and no line holds: it waits to be taken in (`cycle add <cycle> <node…>` / `dag add --cycle`). */
  unassigned?: true;
  weight?: NodeWeight;
  urgency_level?: number;
  importance_score?: number;
}

/** One upstream / downstream entry of context: depth starts at 1. */
export interface NodeContextEntry {
  id: string;
  title: string;
  status: string;
  depth: number;
}

/** The transitive closure of one node's upstream and downstream. */
export interface NodeContext {
  id: string;
  title: string;
  status: NodeStatus;
  upstream: NodeContextEntry[];
  downstream: NodeContextEntry[];
}

/** One row a search hit: the node's own cells, from the title that matched. */
export interface DagSearchHit {
  id: string;
  title: string;
  status: NodeStatus;
  ready: boolean;
  /**
   * Deep tier only: which cell matched — the title, or the node's `spec.md` body. The default
   * tier carries no such cell: a hit there is a title hit by definition.
   */
  match?: 'title' | 'spec';
  /** Deep tier only, a body hit: a short excerpt around the match — never the whole spec. */
  snippet?: string;
}

/** The check one validation problem fails, carried as its own field: a reader groups by it instead of parsing the sentence, so rewording a problem cannot move it into another check's group. */
export type DagValidationCheck = 'no_cycles' | 'no_dangling' | 'no_duplicate_edges';

/** One problem of a validation: the check it fails (`kind` — the field a reader groups by), and the sentence that says it (`text` — display only, the wording may move). */
export interface DagValidationProblem {
  kind: DagValidationCheck;
  text: string;
}

export interface DagValidationReport {
  ok: boolean;
  total: number;
  status_counts: Record<string, number>;
  /** One entry per problem (cycle paths, dangling references, duplicate edges): grouped by `kind`, printed from `text`. */
  problems: DagValidationProblem[];
  /** The isolated nodes found (ids of nodes with no `dependencies` and no dependents, in on-disk order).
   *  Isolated nodes are only named, not marked red: the verdict of `ok` still covers only cycles / dangling / duplicate edges. */
  isolated?: string[];
}

/** A registered node: the on-disk record plus an `id`. The on-disk record does not carry its own id (it
 *  is the key of the ideas.json node table), but add is the only verb where the engine generates an id,
 *  and without handing it back the caller cannot reach any following verb. */
export type AddedNode = NodeRecord & { id: string };

export interface DagInfoOptions {
  /** Read the extended fields too: the two timestamps and the status of every edge's other end. */
  verbose?: boolean;
}

/**
 * One end of a dependency edge in the node detail: the node's id and title, and — under `verbose` —
 * the word its own record carries. A dependency the graph no longer holds reads `(unknown)` for both;
 * a dependent that names no status reads the empty string (the two defaults the read side has).
 */
export interface DagInfoEdge {
  id: string;
  title: string;
  status?: NodeStatus | '(unknown)' | '';
}

/**
 * The node detail: everything one node's record says, plus what only the graph can answer — who it
 * waits on and who waits on it, whether it is ready, where it stands in the ordering, and the two
 * session lists only this machine holds.
 *
 * Key order is the read side's own and is fixed: id, title, status, mode, depends_on,
 * depended_by, ready, urgency_level, importance_score, then the optional cells in this order —
 * weight (only light), created_at / updated_at (only under `verbose`), sessions (only when a note
 * has something in it), completed_at, approved_at (each only when its moment was written).
 */
export interface DagInfo {
  id: string;
  title: string;
  status: NodeStatus;
  mode: NodeMode;
  depends_on: DagInfoEdge[];
  depended_by: DagInfoEdge[];
  ready: boolean;
  /** The urgency reading, worked out on the unfinished graph; a shelved node does not rank and reads 0. */
  urgency_level: number;
  /** The importance reading, worked out the same way; a shelved node reads 0 too. */
  importance_score: number;
  /** Lands only for light; standard does not write this key. */
  weight?: NodeWeight;
  created_at?: MicroTimestamp;
  updated_at?: MicroTimestamp;
  /** Both lists of this node's session file; the key is absent when both are empty. */
  sessions?: { discussion: SessionNoteEntry[]; run: SessionNoteEntry[] };
  completed_at?: MicroTimestamp;
  approved_at?: MicroTimestamp;
  /** Lands only on an unfinished node no line colors in and no line holds (the same reading `list` marks). */
  unassigned?: true;
}

/** The graph namespace: reading and writing nodes and edges, these seventeen verbs. */
export interface DagNamespace {
  add(input: DagAddInput): Promise<AddedNode>;
  /**
   * Register a batch of nodes as one graph write: the rows may name one another by `ref`, and a bad
   * row, an unknown dependency or a cycle refuses the whole batch, writing not one byte. Naming a line
   * (`options.cycle`) colors the whole batch into its subgraph, after the graph write, under the same
   * lock; a line that is not on the account refuses the batch before anything lands.
   */
  addMany(
    rows: readonly DagAddManyRow[],
    options?: DagAddManyOptions,
  ): Promise<Array<AddedNode & { ref?: string }>>;
  /**
   * Replace one node that has not started yet with a whole subgraph — the batch takes `addMany`'s rows
   * (the same cells, the same bad-row refusals, the same `ref` / `depends_on` vocabulary). The rows no
   * other row depends on inherit every upstream the old node had; the rows nothing depends on take over
   * every downstream; the rows land with the old node's status (todo / shelved), the old node leaves the
   * graph in the same write, and the lines that colored it in color the batch in instead. A node that
   * has started (delivered, held, or already walked) is refused with `node_started` and not one byte is
   * written.
   */
  split(id: string, rows: readonly DagAddManyRow[]): Promise<DagSplitReading>;
  remove(id: string, options?: DagRemoveOptions): Promise<void>;
  update(id: string, patch: DagUpdateInput): Promise<NodeRecord>;
  /**
   * Add dependency edges (id depends on dependsOn); the edge is checked for cycles itself and refused
   * on one. An array is one batch, one write: every dependency is resolved first, and all or none of
   * them land.
   */
  link(id: string, dependsOn: string | readonly string[]): Promise<void>;
  /** Take one dependency edge off. */
  unlink(id: string, dependency: string): Promise<void>;
  /** Change the status; landing completed writes completed_at, leaving completed takes it off. */
  setStatus(id: string, status: NodeStatus): Promise<NodeRecord>;
  /** Record a person's approval of this delivery; the timestamp defaults to now and only counts after the completion timestamp. */
  approve(id: string, at?: MicroTimestamp): Promise<NodeRecord>;
  /** Put a shelved node back to todo. */
  revive(id: string): Promise<NodeRecord>;
  /** Read one node's record; null when it is not on the graph. */
  get(id: string): Promise<NodeRecord | null>;
  /** Read the full node table in one snapshot. */
  snapshot(): Promise<Readonly<Record<string, NodeRecord>>>;
  /** Read one node's detail: the record, both directions of its edges, readiness, the two readings and the session lists. */
  info(id: string, options?: DagInfoOptions): Promise<DagInfo>;
  /** Read the transitive closure of one node's upstream and downstream. */
  context(id: string): Promise<NodeContext>;
  /** Search titles by regex; the deep tier (`verbose`) reads each candidate's spec.md body too. */
  search(query: string, options?: DagSearchOptions): Promise<DagSearchHit[]>;
  list(filter?: DagListFilter): Promise<NodeSummary[]>;
  /** The location path of one node's spec.md. */
  specPath(id: string): Promise<string>;
  /** Validate the whole graph: cycles, dangling references, duplicate edges and isolated nodes (isolated ones are only named, not marked red). */
  validate(): Promise<DagValidationReport>;
}

// ── cycles: lines ────────────────────────────────────────────────────────────

/** Set up a line: the id is required; no key beyond what was stated lands on the record. */
export interface CycleCreateInput {
  id: string;
  title?: string;
}

/** Set up a line and color and pin its opening nodes: the nodes are the line's first subgraph, the ready ones are pinned up to `parallel`. */
export interface CycleStartInput extends CycleCreateInput {
  /** The node ids (or unique prefixes) to color into this line at birth. Required: a start pins. */
  nodes: string | readonly string[];
  /** How many nodes this line claims at once; absent leaves the slot unset and the chain answers (project layer, machine layer, factory 1). */
  parallel?: number;
}

/** One policy value: word / integer / number / switch / host-keyed route map; null takes this entry off and drops back to the next layer. */
export type CyclePolicyValue = string | number | boolean | ConfigRouteMap | null;

/** The effective policy set of one line (the current values, as read). */
export type CyclePolicySet = Record<string, string | number | boolean | ConfigRouteMap>;

/** Settle one step of a line: hand back the verdict and the line records this step in path. */
export interface CycleCloseInput {
  node: string;
  result: NodeResult;
  summary?: string;
  outputs?: Record<string, unknown>;
}

/** One step a line walked, as the standing reading hands it back (both moments spelled out). */
export interface CycleStandingStep {
  result: NodeResult;
  started_at: SecondsTimestamp | null;
  ended_at: SecondsTimestamp | null;
}

/** The ticket on disk for one (line, node), as the standing reading hands it back. */
export interface CycleStandingSignal {
  status: string;
  summary: string;
  outputs: Record<string, unknown> | null;
}

/** One node's standing in one line: held now, walked before, or nothing; plus the ticket on disk. */
export interface CycleStanding {
  cycle: string;
  node: string;
  standing: 'holding' | 'walked' | 'nothing';
  /** The claim's moment; present only while holding. */
  since?: SecondsTimestamp | null;
  /** The most recent walked step naming this node; present only after a walk. */
  step?: CycleStandingStep;
  signal: CycleStandingSignal | null;
}

/**
 * Which line holds one node now: every line that claims it, the lines that already walked it, and
 * every line on the record (what a "nobody holds it" sentence names).
 */
export interface CycleHolder {
  /** Every line holding it: two lines side by side can both claim one node. */
  readonly holders: readonly CycleRecord[];
  /** The lines whose `path` already walked it. */
  readonly closedOn: readonly CycleRecord[];
  /** Every line on this record. */
  readonly lines: readonly CycleRecord[];
}

/** The cycles namespace: setting up, coloring, running and settling one work line, these sixteen verbs. */
export interface CyclesNamespace {
  create(input: CycleCreateInput): Promise<CycleRecord>;
  start(input: CycleStartInput): Promise<CycleRecord>;
  /**
   * Remove one or more unstarted lines from `state.json` (batch all-or-nothing under one lock):
   * refuses if any target is holding a node, has walked any step (`path` non-empty), or is `archived`.
   * Any colored-but-unstarted nodes return to `unassigned`; `current` is cleared if it pointed to a
   * removed line; sidecar directories (`signals/<id>/`, `meta/launch/<id>/`, `meta/routes/<id>.json`)
   * are cleaned after the ledger write; removed ids may be reused.
   */
  remove(ids: string | readonly string[]): Promise<CycleRecord[]>;
  rename(id: string, title: string): Promise<CycleRecord>;
  /**
   * Color nodes into one line's subgraph (the word `cycle add`): explicit ownership, exclusive per
   * unfinished node. Coloring unfinished work into an archived line is the explicit un-archive.
   */
  attach(id: string, nodes: string | readonly string[]): Promise<CycleRecord>;
  /** Put one line on pause: the explicit bit that stops it claiming and opening anything new. Idempotent. */
  pause(id: string): Promise<CycleRecord>;
  /** Take one line off pause. Idempotent. */
  resume(id: string): Promise<CycleRecord>;
  /** Write one policy of a line's own and hand back the whole effective set. */
  setPolicy(id: string, key: string, value: CyclePolicyValue): Promise<CyclePolicySet>;
  list(): Promise<CycleRecord[]>;
  /** The line an unnamed call lands on: the explicit pointer (`current`) first, the single line holding nodes underneath. */
  current(): Promise<CycleRecord | null>;
  show(id: string): Promise<CycleRecord>;
  /** Which line holds one node now: the claim read in one place, for whoever has to say it in words. */
  holder(node: string): Promise<CycleHolder>;
  /** One line's effective policy set: the defaults this line's picks read, then whatever it states. */
  policies(id: string): Promise<CyclePolicySet>;
  /** One node's standing in this line: held now / walked before / nothing, plus the ticket on disk. */
  standing(id: string, node: string): Promise<CycleStanding>;
  /** Claim one node — or a batch of them — onto this line's roster: one write, and all or none of it. */
  hold(id: string, nodes: string | readonly string[]): Promise<CycleRecord>;
  /** Settle one step: the verdict goes into path, and the claim is laid down with it. */
  close(id: string, input: CycleCloseInput): Promise<CycleRecord>;
  /** Pick a line that did not run to the end back up and run it again; `drop` also clears the claim, which is what a dead session needs, and `summary` is the sentence the new pending ticket carries. */
  retry(id: string, node?: string, options?: { drop?: boolean; summary?: string }): Promise<CycleRecord>;
}


// ── ledger: the record directory and the three sub-namespaces ────────────────

export type {
  ExcludeReading,
  InitPresetReading,
  InitReport,
  LedgerInitOptions,
  LedgerRegisterOptions,
  MergeDriverReading,
  OwnRepoReading,
} from './initledger.ts';

export type {
  KnownGeneration,
  LedgerMigrateOptions,
  MigrationReport,
} from './migrate.ts';

/** The record directory (`.superworker/`) namespace: init, register, migrate, and the graph and cycles sub-spaces. */
export interface LedgerNamespace {
  /**
   * Set up the `.superworker/` record directory for a project and hand back what it did: the layout files
   * (always), plus the three best-effort attachments — a repository of `.superworker`'s own, the project
   * repository's `info/exclude` line, the merge driver's two git config keys — each missing one
   * named in `warnings` rather than thrown. A record directory the project's git tracks is the one
   * refusal, thrown before a byte lands.
   */
  init(options?: LedgerInitOptions): Promise<InitReport>;
  /**
   * Write the merge driver into this project's git config (the `[merge "superworker"]` section), unless a
   * registration this machine already answers is there — that one is kept as it is. Hands back the
   * command now in force, or null when nothing was registered (no runner, or not a git checkout).
   */
  register(options?: LedgerRegisterOptions): Promise<string | null>;
  /**
   * Move this workspace's records from the old record directory into `.superworker/`, one generation at
   * a time (`0.1.0` is the one known). The refusals are `migrationPreconditions`' — `absent` is the
   * quiet empty-work answer, the other five throw — and the report names what moved and what was
   * skipped, in the shape `init` reports in.
   */
  migrate(generation?: string, options?: LedgerMigrateOptions): Promise<MigrationReport>;
  /** List (or, with `remove`, delete) every node's `temp/` directory: one sweep, whole directories only. */
  cleanTemp(options?: CleanTempOptions): Promise<CleanTempReport>;
  readonly dag: DagNamespace;
  readonly cycles: CyclesNamespace;
}

// ── assembly ─────────────────────────────────────────────────────────────────

/**
 * Assemble the ledger namespace: init, register, migrate, the temp sweep and the three blocks of
 * graph and lines (the locations come from the caller's project root). The machine layer's home is
 * shut in by the caller — the lines' chain reads go through it, and `init`'s starter-preset fallback
 * reads the same home (the named `preset` wins over it).
 */
export function createLedgerNamespace(
  root: string,
  options: { homeDir?: string; drivingHost?: string; declaredKnobsOf?: DeclaredKnobSource['declaredKnobsOf'] } = {},
): LedgerNamespace {
  return {
    init: (initOptions) => initLedger(root, { homeDir: options.homeDir, ...initOptions }),
    register: (registerOptions) => registerLedger(root, registerOptions),
    migrate: (generation, migrateOptions) => migrateLedger(root, generation, migrateOptions),
    cleanTemp: (cleanOptions) => cleanTemp(recordPaths(root), cleanOptions),
    dag: createDagNamespace(
      root,
      options.declaredKnobsOf === undefined ? {} : { declaredKnobsOf: options.declaredKnobsOf },
    ),
    cycles: createCyclesNamespace(root, {
      ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
      ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
    }),
  };
}
