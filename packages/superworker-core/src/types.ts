/**
 * The frozen record types: node, line, issue, handoff ticket, session file.
 *
 * Key names and value vocabularies are written as `.superworker` records are on disk (snake_case key names
 * included): whatever a record on disk looks like, the interface here looks the same. Optional keys land
 * only when their condition holds, and by default no key is written — whatever shape the record has on
 * disk is the shape it has here.
 *
 * There are two timestamp shapes, both UTC with a literal `Z`:
 * - the microsecond shape (`2026-01-01T00:00:00.000000Z`): used by the graph (node records) and by the
 *   records a plugin keeps of its own;
 * - the seconds shape (`2026-01-01T00:00:00Z`): used by lines (state.json), handoff tickets and
 *   session files.
 */

/** A seconds-shape timestamp (`2026-01-01T00:00:00Z`). */
export type SecondsTimestamp = string;

/** A microsecond-shape timestamp (`2026-01-01T00:00:00.000000Z`). */
export type MicroTimestamp = string;

// ── node ─────────────────────────────────────────────────────────────────────

/** Node status: `todo` is on the books and not delivered, `shelved` is off the books waiting for someone, `completed` is delivered. */
export type NodeStatus = 'todo' | 'shelved' | 'completed';

/** Node mode: `manual` is the discussion slot; `checkpoint` stops at the end of the line and waits for someone to continue; `auto` opens the next node by itself. */
export type NodeMode = 'manual' | 'checkpoint' | 'auto';

/** Node weight: `light` is implemented by the conductor alone; `standard` takes the standard path. A missing key means standard. */
export type NodeWeight = 'light' | 'standard';

/** A node record (a value of the `nodes` table in ideas.json). */
export interface NodeRecord {
  title: string;
  status: NodeStatus;
  mode: NodeMode;
  /** The ids of the nodes it depends on (the edges on the graph). */
  dependencies: string[];
  created_at: MicroTimestamp;
  updated_at: MicroTimestamp;
  /**
   * The plugin that put this node on the graph (its folder name, or the dedupe identity the
   * plugin handed in with its offer). Lands only for nodes a close-time or drain-time plugin
   * inserted; a node a person added carries no such key.
   */
  inserted_by?: string;
  /** Lands only for light; standard does not write this key. */
  weight?: NodeWeight;
  /** Present only while status is completed; leaving completed takes it off. */
  completed_at?: MicroTimestamp;
  /** When a person approved this delivery; present only once approved. An approval only counts for a delivery after the completion timestamp. */
  approved_at?: MicroTimestamp;
}

// ── line ─────────────────────────────────────────────────────────────────────

/** The verdict word of one step of work: completed / failed / stopped. */
export type NodeResult = 'completed' | 'failed' | 'stopped';

/** One current claim of a line: one node appears on only one line's roster at a time. */
export interface CycleHolding {
  id: string;
  since: SecondsTimestamp | null;
}

/** One step a line walked; one settle lands one entry. */
export interface CyclePathStep {
  node: string;
  started_at: SecondsTimestamp | null;
  ended_at: SecondsTimestamp | null;
  result: NodeResult;
}

/** The line state words a reading derives; on disk there is none of it (see `CycleRecord`). */
export type CycleStateWord = 'running' | 'waiting' | 'paused' | 'archived' | 'idle';

/**
 * One host's bound model selection, as the records and the settings chain spell it: that host's own
 * route, plus the thinking effort bound to it. The two travel together — an effort never lands
 * without the model it belongs to — and an entry without one reads as "this model at its own
 * default effort", which is also what an older record's bare route string spells.
 */
export interface ModelSelectionEntry {
  /** The model route, in the serving host's own spelling (`provider/model`, or a bare alias). */
  model: string;
  /** The thinking effort bound to this model (a host's own reasoning-level word); absent reads as the model's own default. */
  effort?: string;
}

/** One routes cell's map: keyed by the host that owns each entry, whose value is that host's bound selection — the older bare route string, or the entry object with its effort. */
export type ModelRouteMap = Record<string, string | ModelSelectionEntry>;

/** The policy layer a line declares itself; besides the core keys these are knobs a plugin declares, which land on this layer under the same name. */
export interface CyclePolicies {
  /** When a node is put down without being delivered: stop the line and wait for someone, or record it as shelved and keep picking. Defaults to stop. */
  when_shelved?: 'stop' | 'continue';
  /** How many nodes this line claims at once and how many sessions it opens. It is a ceiling: whether they can run in parallel is up to the graph. A line that states none inherits the chain (project layer, machine layer, factory 1). */
  parallel?: number;
  /** The bound model selection the sessions this line opens use, keyed by the host that owns each entry (a bare string is the older whole-cell shape). A line that states none inherits the project layer, then the machine layer, the call's own `--model`, and the host's default. */
  model?: string | ModelRouteMap;
  /** The harness that opens sessions for this line (e.g. `dsh`, `antigravity`). A line that states none inherits the project layer, and unset everywhere leaves the driving host in charge. */
  host?: string;
  /** Whether nodes in this line get a worktree of their own (`off` / `fork` / `reuse`). A line that states none inherits the project layer, machine layer, then the per-project factory default. */
  worktree_mode?: 'off' | 'fork' | 'reuse';
  /** Knobs a plugin declares and that are allowed to be declared on the line layer. */
  [key: string]: unknown;
}

/**
 * A line (an entry of the `cycles` table in state.json): one work line. Its subgraph is colored in
 * explicitly (the `nodes` set) — nothing is picked by a filter at runtime; running, waiting, paused,
 * finished and archived are all derived readings (of the graph, the claims, the walked path and the
 * explicit pause bit), never stored.
 */
export interface CycleRecord {
  id: string;
  title: string;
  /** The nodes it holds right now (its claims). */
  holding: CycleHolding[];
  /** Every step walked. */
  path: CyclePathStep[];
  created_at: SecondsTimestamp;
  updated_at: SecondsTimestamp;
  /**
   * The subgraph this line colors in: the ids of the nodes it may schedule. Explicit ownership is
   * the one path to execution — a node no line colors in is `unassigned` and never auto-runs.
   * Present only when non-empty; exclusive: an unfinished node belongs to at most one line.
   */
  nodes?: string[];
  /** The explicit pause bit; lands only when paused. A paused line claims and opens nothing new. */
  paused?: true;
  /** The policy layer the line declares itself. */
  policies?: CyclePolicies;
}

// ── issue ────────────────────────────────────────────────────────────────────

/** Issue severity: P0 is the heaviest (one P0 outweighs eight P3s). */
export type IssueSeverity = 'P0' | 'P1' | 'P2' | 'P3';

/** The disposal decision: fix it here / handle it outside / not decided yet. */
export type IssueDecision = 'autofix' | 'external' | 'unknown';

/** Where it came from: found by a scan / registered by hand / debt a working session reported along the way. */
export type IssueSource = 'scan' | 'manual' | 'conduct';

/** Issue status: open → acknowledged → resolving → resolved; or rejected, not to be fixed. */
export type IssueStatus = 'open' | 'acknowledged' | 'resolving' | 'resolved' | 'rejected';

/** An issue record (a value of the `issues` table in issues.json). */
export interface IssueRecord {
  id: string;
  severity: IssueSeverity;
  module: string;
  title: string;
  decision: IssueDecision;
  source: IssueSource;
  status: IssueStatus;
  discovered: MicroTimestamp;
  updated_at: MicroTimestamp;
  /** How many times it has been hit by a scan; 1 the first time. */
  check_count: number;
  files: string[];
  functions: string[];
  description: string;
  suggestion: string;
  /** A one-line reason the registrar gave; may be null. */
  reason: string | null;
  /** Where the fix plan lives; may be null. */
  plan_path: string | null;
}

/** The whole issues.json document. */
export interface IssueLedger {
  version: 1;
  issues: Record<string, IssueRecord>;
}

// ── handoff ticket ───────────────────────────────────────────────────────────

/** A handoff ticket (signals/<cycle>/<node>.json): the verdict sheet one step of work hands back, these six keys only. */
export interface HandoffRecord {
  cycle: string;
  node: string;
  status: NodeResult;
  summary: string;
  outputs: Record<string, unknown>;
  timestamp: SecondsTimestamp;
}

// ── session file ─────────────────────────────────────────────────────────────

/** The host that opens sessions (e.g. `'dsh'`, `'antigravity'`). */
export type SessionHost = string;

/** One entry of a session file: which session, which host opened it, when (null when unknown, no timestamp is made up). */
export interface SessionNoteEntry {
  session: string;
  /**
   * The host that opened this session (e.g. `'dsh'`, `'antigravity'`). Legacy entries without a
   * valid non-empty host read as `'dsh'`.
   */
  host: SessionHost;
  at: SecondsTimestamp | null;
  /** Marks where the value came from when it was taken over from an older field. */
  source?: string;
}

/** A session file (meta/sessions/<node id>.json): which session gave birth to this node, which sessions ran it. */
export interface SessionNoteRecord {
  v: 1;
  discussion: SessionNoteEntry[];
  run: SessionNoteEntry[];
}
