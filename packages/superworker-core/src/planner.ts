import type {
  AskPlan,
  DispatchPlan,
  NextPlan,
  NextQuery,
  NoCyclePlan,
  OpenNodePlan,
  PlanAttention,
  PlanNodeEntry,
  StopPlan,
  WaitPlan,
} from './plan-types';
import {
  cycleHoldingIds,
  cycleParallel,
  cyclePolicy,
  cycleNodesOf,
  cycleEmptySubgraphReason,
  cyclePaused,
  cycleArchived,
  cycleScheduleBlock,
  cycleUnfinished,
  resolveDefaultCycle,
  deliveryApproved,
  readStateLedger,
  type CycleChainOptions,
  type StateLedger,
} from './cycles';
import {
  eisenhowerOrder,
  nodeReady,
  rankScores,
  readNodeTable,
  short,
  type NodeMap,
} from './graph';
import { isFileThere } from './fs-helpers';
import { readJsonFile } from './jsonio';
import {
  launchDir,
  launchPromptPath,
  recordPaths,
  signalPath,
  startedMarkerPath,
  type RecordPaths,
} from './paths';
import type { CycleRecord, CycleStateWord, NodeMode, NodeRecord } from './types';

/**
 * The planner layer: read the graph, the lines and the dispatch pieces, and hand back "what
 * the next step is" — a plan, not one byte written.
 *
 * This module is the whole of planning, and its reading is:
 *
 * - **read-only**: it holds no lock, passes no init gate and writes not one byte. The write-side verbs
 *   (closing, claiming, landing the prompt) are not in this module; the plan only answers "who to dispatch /
 *   why it stopped / whether to ask a person".
 * - **derived values do not land**: `ready` = todo, every dependency delivered (a dangling dependency counts
 *   as delivered), and no other line holding it; `running` = a todo some line is holding right now. Both are
 *   labels computed when read; on disk there are only the three states (todo / shelved / completed) and the
 *   line's `holding`; the two things each keep a field of their own and neither explains the other.
 * - **ordering has one place**: the full ordering comes from the graph side (`dag.list`'s urgency ×
 *   importance and its tie order), and this module only deletes rows by readiness, by the line's picking range
 *   and by another line's holdings — it never rewrites the scoring.
 * - **stopping has one place**: the node's own `mode` speaks (`checkpoint` stops at the close, `manual`'s gate
 *   is inside the session, `auto` opens the next one at the close), and the line's own `stop_after_nodes`
 *   count can only tighten that rule — it adds a stop point, never takes one away. The line's own
 *   `when_shelved` decides whether the line goes on after "this node did not deliver".
 * - **the bytes of a plan are fixed byte for byte**: the action bag's key order is construction order (the
 *   corpus compares directly against the output of `plan --json`), and the preview keeps the "mechanical steps not
 *   run yet" outside the action, leaving only one `settling` note — that is the preview rule: **when the
 *   preview is in hand, the mechanical steps are still behind it**.
 */

// ── reading the records ──────────────────────────────────────────────────────

/** A record read as a table at the top level: empty, an array or absent all read as an empty table — the read side tolerates. */
function asObject(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function readRecord(path: string, label: string): Promise<Record<string, unknown> | null> {
  const read = await readJsonFile(path, label);
  return read.kind === 'present' ? asObject(read.value) : null;
}

/** The node table the planner works on: the graph's one reading of ideas.json (`readNodeTable`), with the mode cell normalized — a missing `mode` reads `auto`, the same default the graph side gives it. */
async function loadNodes(paths: RecordPaths): Promise<NodeMap> {
  const { nodes } = await readNodeTable(paths);
  for (const node of Object.values(nodes)) node.mode = normalizeMode(node.mode);
  return nodes;
}

/** One handoff ticket; absent or still `pending` both read as "no answer". */
async function loadSignal(
  paths: RecordPaths,
  cycleId: string,
  nodeId: string,
): Promise<Record<string, unknown> | null> {
  return readRecord(signalPath(paths, cycleId, nodeId), `signals/${cycleId}/${nodeId}.json`);
}

/**
 * The two facts of one cell that decide a dispatch, read in one place: **the material** (is this
 * cell's prompt already landed?) and **the claim** (is a session already out for it, the `started`
 * marker?). The dispatch gate is this pair — a prompt on disk with no `started` stamp is a dispatch
 * of its own — and the plan, the real dispatch and its rehearsal all read the cell through here, so
 * the three cannot drift apart.
 */
export interface CellMaterial {
  /** The prompt this cell's dispatch hands over is already at its location. */
  readonly prompt_on_disk: boolean;
  /** This cell's `started` claim is on disk: a session is out for it, and it is not dispatchable again. */
  readonly started: boolean;
}

/**
 * One cell's state: the material and the claim above, plus the ticket as it is (`null` when absent).
 * The ticket is the plan's business — the dispatch and its rehearsal take `CellMaterial` and spend no
 * read on it.
 */
export interface CellState extends CellMaterial {
  /** The ticket on disk, as it is; `null` when it is absent (or holds something that is not a table). */
  readonly ticket: Record<string, unknown> | null;
}

/** Read one cell's material and claim (`CellMaterial`): two presence questions (`fs-helpers.isFileThere`), no record read. */
export async function materialOf(
  root: string,
  cycleId: string,
  nodeId: string,
): Promise<CellMaterial> {
  const paths = recordPaths(root);
  return {
    prompt_on_disk: isFileThere(launchPromptPath(paths, cycleId, nodeId)),
    started: isFileThere(startedMarkerPath(paths, cycleId, nodeId)),
  };
}

/** Read one cell's state (`CellState`): the material and the claim, plus the ticket. */
export async function cellState(
  root: string,
  cycleId: string,
  nodeId: string,
): Promise<CellState> {
  return {
    ...(await materialOf(root, cycleId, nodeId)),
    ticket: await loadSignal(recordPaths(root), cycleId, nodeId),
  };
}

/**
 * The gate's answer: open, with the ticket in hand; or closed, with the one sentence saying why.
 * Handing the ticket back on the open side is the point — no caller narrows a `null` of its own.
 */
export type SettleGate =
  | { readonly ok: true; readonly ticket: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string };

/**
 * The one gate of "is there a verdict to settle": a ticket that is absent, or one still stating
 * `pending` (the mark a re-run leaves), has said nothing — and this is also the one sentence that says
 * so. The write side folds it into its refusal (`nothing_to_settle`) and the plan folds it into a
 * `wait`; the criterion, the sentence and the reading of what an open gate carries are not written a
 * second time on either side.
 */
export function settleGate(
  cycleId: string,
  nodeId: string,
  ticket: Record<string, unknown> | null,
): SettleGate {
  if (ticket !== null && ticket.status !== 'pending') return { ok: true, ticket };
  return {
    ok: false,
    reason:
      `${short(nodeId)} has not handed in a verdict yet ` +
      `(signals/${cycleId}/${short(nodeId)}….json is absent, or still pending) -- ` +
      'there is nothing to settle',
  };
}

/** The node's own `mode`, a missing key meaning `auto`; an unrecognised word is read as it is (only the write side refuses it). */
function normalizeMode(mode: unknown): NodeMode {
  const word = typeof mode === 'string' ? mode : '';
  return (word || 'auto') as NodeMode;
}

/**
 * The single running line by default: the explicit pointer first (`state.json`'s top-level
 * `current`), the single line holding nodes underneath it; a named line that is not on the account
 * hands back null.
 */
function findCycle(ledger: StateLedger, cycleId: string | null): CycleRecord | null {
  if (cycleId !== null) return ledger.cycles.find((cycle) => cycle.id === cycleId) ?? null;
  const pick = resolveDefaultCycle(ledger);
  return pick.kind === 'one' ? pick.cycle : null;
}

/** {node: line}: one node appears on only one line's roster at a time (the first to register keeps it). */
function nodeHolders(cycles: CycleRecord[]): Map<string, string> {
  const holders = new Map<string, string>();
  for (const cycle of cycles) {
    for (const node of cycleHoldingIds(cycle)) {
      if (!holders.has(node)) holders.set(node, String(cycle.id));
    }
  }
  return holders;
}

// ── quoting and list spellings in the body ───────────────────────────────────
// A few places in the plan's body put ids, tag lists and state words inside a sentence, and the
// spelling is part of the product: the byte-for-byte comparison requires the quotes and commas to
// match, so they are gathered in one place here.

/** The quoted spelling of one string: single quotes by default; when the string already has a single quote and no double one, double quotes are used instead. */
function pyQuote(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  const escaped = text
    .split('\\')
    .join('\\\\')
    .split(quote)
    .join(`\\${quote}`)
    .split('\n')
    .join('\\n')
    .split('\r')
    .join('\\r')
    .split('\t')
    .join('\\t');
  return `${quote}${escaped}${quote}`;
}

/** The spelling of a list of words (or an empty table): `['a', 'b']` / `[]`. The run doc quotes a holding list the same way. */
export function pyList(items: readonly string[]): string {
  return `[${items.map(pyQuote).join(', ')}]`;
}

/** The short spelling of a node id: the eight characters the plan and the run doc use to cite it (the graph layer's one spelling). */
export { short } from './graph';

// ── readiness, ordering and picking ──────────────────────────────────────────

/** One readiness candidate: id, title, mode (the cells of a graph row). */
export interface ReadyRow {
  id: string;
  title: string;
  mode: NodeMode;
}

/** The group of conditions used when picking. */
interface RankOptions {
  limit?: number;
  exclude?: string | null;
  excludeMany?: readonly string[];
  assumeCompleted?: readonly string[];
  /** The line's own subgraph: only these ids may enter the ranking (coloring is the one path to scheduling). */
  scope?: readonly string[];
}

/**
 * The ready set, ordered by the graph's ordering: the graph layer's one ready criterion (`nodeReady`)
 * with the closing moment's `assumeCompleted`, and — this is all this layer adds — the named
 * exclusions.
 *
 * The holding and the subgraph deletions are left to the three readers below, each deleting its
 * own rows: one ordering serves three uses (what can be picked, what the subgraph keeps out, what
 * another line holds), and the ordering is computed once, from the node table already in hand.
 */
function readyRows(
  nodes: NodeMap,
  options: RankOptions = {},
): ReadyRow[] {
  const assumed = new Set((options.assumeCompleted ?? []).filter((id) => id !== ''));
  const scores = rankScores(nodes);
  const drop = new Set(options.excludeMany ?? []);
  if (options.exclude !== undefined && options.exclude !== null) drop.add(options.exclude);
  const rows: ReadyRow[] = [];
  for (const [uid, node] of Object.entries(nodes)) {
    if (drop.has(uid)) continue;
    if (!nodeReady(uid, nodes, { assumeCompleted: assumed })) continue;
    rows.push({
      id: uid,
      title: node.title ?? '',
      mode: normalizeMode(node.mode),
    });
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  return eisenhowerOrder(rows.map((row) => row.id), scores).map((id) => byId.get(id)!);
}

/**
 * The ready set this line can pick right now, ordered by the graph's order.
 *
 * Four deletions, none of them touching the ordering: the readiness criteria (`nodeReady`), the named
 * exclusions, **nodes another line holds right now** (that line has it, so this one cannot pick it),
 * and everything outside this line's own subgraph (which only deletes rows, never reorders).
 * `limit` counts slots: it cuts a stretch as wide as the slots this line can occupy at once (the
 * line's own `parallel`), and the graph's order still runs from the top.
 */
function rankedReady(
  nodes: NodeMap,
  cycles: CycleRecord[],
  options: RankOptions = {},
): ReadyRow[] {
  const ready = readyRows(nodes, options);
  if (ready.length === 0) return [];
  const drop = new Set(options.excludeMany ?? []);
  if (options.exclude !== undefined && options.exclude !== null) drop.add(options.exclude);
  const scope = new Set(options.scope ?? []);
  const holders = nodeHolders(cycles);
  // A named exclusion is "the caller's own", and must not be counted as "somebody else holds it" a second time.
  const visible = ready.filter((row) =>
    scope.has(row.id) &&
    (drop.has(row.id) || !holders.has(row.id)),
  );
  return options.limit === undefined ? visible : visible.slice(0, options.limit);
}

/**
 * How many cells this line may still pin: the width the chain answers for (`cycleParallel`) minus what it
 * holds right now. A line wider than that cap (a record edited by hand) answers 0 rather than a negative.
 */
export async function freeSlots(
  root: string,
  cycle: CycleRecord,
  options: CycleChainOptions = {},
): Promise<number> {
  const cap = await cycleParallel(root, { ...options, cycle: String(cycle.id) });
  return Math.max(cap - cycleHoldingIds(cycle).length, 0);
}

/**
 * The nodes this line should pin right now, in the graph's ordering: as many as it has **free slots**,
 * one per slot — the same reading the plan's `open_node` carries, asked of a line that may already hold
 * cells (a close that freed one slot, a line that started on a sparse graph).
 *
 * Read-only: the caller claims them (`ledger.cycles.hold`). The nodes a line already holds do not come
 * back here (the claim table drops them), and neither does a node another line holds, nor one outside
 * the line's picking range, nor one whose dependencies are not delivered.
 */
export async function pinSlots(
  root: string,
  cycle: CycleRecord,
  options: CycleChainOptions = {},
): Promise<ReadyRow[]> {
  const slots = await freeSlots(root, cycle, options);
  if (slots === 0) return [];
  const view = await readLedger(recordPaths(root));
  const line = view.cycles.find((row) => String(row.id) === String(cycle.id)) ?? cycle;
  // A stop gate (an unapproved checkpoint, a shelved stop, the node count) or the explicit pause /
  // archive bits — any of them means this line claims nothing: the plan answers the stop itself.
  if (lineStopGate(line, view.nodes) !== null) return [];
  if (cycleScheduleBlock(line, view.nodes) !== null) return [];
  return rankedReady(view.nodes, view.cycles, { limit: slots, scope: cycleNodesOf(line) });
}

/** The ready nodes another line holds right now: this one cannot pick them, whatever its own subgraph says. */
function holdingReady(
  nodes: NodeMap,
  cycles: CycleRecord[],
  options: RankOptions = {},
): ReadyRow[] {
  const holders = nodeHolders(cycles);
  const ranked = readyRows(nodes, options);
  return ranked.filter((row) => holders.has(row.id));
}

/** The reading of one node's graph row (the row carries the id); when it is not on the graph, an empty row with only the id. */
function nodeRow(nodes: NodeMap, nodeId: string): NodeRecord & { id: string } {
  const row = nodes[nodeId];
  return row === undefined ? ({ id: nodeId } as NodeRecord & { id: string }) : { ...row, id: nodeId };
}

// ── the stopping criteria ────────────────────────────────────────────────────

/**
 * (whether to stop, and why). **The line's own count can only tighten the stopping rule, never loosen it.**
 *
 * Whether a line goes on is decided first by this node's own `mode`, and the three gates each take one
 * position: `auto` has no human confirmation point (the close opens the next one itself), `manual`'s gate is
 * inside that node's session (the whole cell is the back-and-forth with the user, and `completed` is the user's
 * "done, go on", so the closing step adds no second gate), and `checkpoint`'s gate is at the closing step
 * itself (one round runs, then it stops once, and the next one opens only when a person says continue).
 *
 * Only then does the line's own `stop_after_nodes` get its word: once this many of its nodes have closed, the
 * line stops too. That count is the line policy's (`config set stop_after_nodes <n> --cycle <line>`), it is read
 * after the mode, and it can therefore add a stop point but never take the checkpoint gate away; absent, it
 * adds nothing.
 *
 * Closing this node's own run follows the same reading: `--continue` cannot pry it open, and `--stop` can only
 * tighten it further.
 */
/**
 * A derived stop gate read off the line's path, its policies and the graph: whether this line is
 * blocked from picking any new node right now without human action.
 *
 * Three gates, checked in order (node-level human gates first, then line count):
 * 1. Unapproved checkpoint: the most recent step on the path delivered a `mode=checkpoint` node
 *    whose current graph status is still `completed` and whose `approved_at` does not cover that
 *    delivery (`dag approve <node>` clears it).
 * 2. Shelved stop: the most recent step on the path did not deliver (`result !== 'completed'`),
 *    the line's `when_shelved` is not `continue`, and that node is still `shelved` on the graph
 *    (`dag revive <node>` or marking it completed clears it).
 * 3. `stop_after_nodes`: the path has already reached the configured node limit
 *    (`config unset stop_after_nodes --cycle <id>` or raising the limit clears it).
 */
export interface LineStopGate {
  readonly kind: 'checkpoint' | 'shelved' | 'stop_after_nodes';
  readonly nodeId: string | null;
  readonly reason: string;
}

export function lineStopGate(cycle: CycleRecord, nodes: NodeMap): LineStopGate | null {
  const path = Array.isArray(cycle.path) ? cycle.path : [];
  const last = path[path.length - 1];
  const policy = cyclePolicy(cycle);

  if (last !== undefined && typeof last.node === 'string' && last.node !== '') {
    const node = nodes[last.node];
    if (
      last.result === 'completed' &&
      node !== undefined &&
      node.status === 'completed' &&
      normalizeMode(node.mode) === 'checkpoint' &&
      !deliveryApproved(node)
    ) {
      return {
        kind: 'checkpoint',
        nodeId: last.node,
        reason:
          `node mode=checkpoint (${short(last.node)}): this round is done, and the next node opens only once ` +
          `you approve it; to carry on: dag approve ${last.node}, then advance --cycle ${cycle.id}`,
      };
    }
    if (
      last.result !== 'completed' &&
      policy.when_shelved !== 'continue' &&
      node !== undefined &&
      node.status === 'shelved'
    ) {
      return {
        kind: 'shelved',
        nodeId: last.node,
        reason:
          `node ${short(last.node)} did not deliver (${last.result}) and is shelved; ` +
          `to carry on: dag revive ${last.node}, then advance --cycle ${cycle.id}`,
      };
    }
  }

  const cap = policy.stop_after_nodes;
  if (typeof cap === 'number' && path.length >= cap) {
    return {
      kind: 'stop_after_nodes',
      nodeId: last?.node ?? null,
      reason:
        `stop_after_nodes=${cap}: stop after ${cap} nodes (ran ${path.length}); ` +
        `to carry on: config unset stop_after_nodes --cycle ${cycle.id}`,
    };
  }

  return null;
}

/**
 * Derived state word of a cycle — on disk there is none of it. Checked in this order: the explicit
 * pause bit (`paused` dominates: a paused line claims nothing new, whatever else is true), the
 * derived archive (its subgraph is fully delivered and nothing is held), holding nodes (`running`),
 * a human gate (`waiting`), and `idle` underneath.
 */
export function cycleDerivedState(cycle: CycleRecord, nodes: NodeMap): CycleStateWord {
  if (cyclePaused(cycle)) return 'paused';
  if (cycleArchived(cycle, nodes)) return 'archived';
  if (cycleHoldingIds(cycle).length > 0) return 'running';
  const gate = lineStopGate(cycle, nodes);
  if (gate !== null && (gate.kind === 'checkpoint' || gate.kind === 'shelved')) return 'waiting';
  return 'idle';
}

function stopCriterion(cycle: CycleRecord, node: { id: string; mode?: unknown } | null): [boolean, string] {
  const mode = normalizeMode(node?.mode);
  if (mode === 'checkpoint') {
    return [
      true,
      'node mode=checkpoint: this round is done, and the next node opens only once ' +
        'you say continue',
    ];
  }
  const cap = cyclePolicy(cycle).stop_after_nodes;
  if (typeof cap === 'number') {
    // "stop after N nodes": this close is the N-th — by now all N are delivered.
    const done = (Array.isArray(cycle.path) ? cycle.path.length : 0) + 1;
    if (done >= cap) {
      return [true, `stop_after_nodes=${cap}: stop after ${cap} nodes`];
    }
  }
  return [false, ''];
}

/**
 * One cell read as a string, with "not there" reading as the empty string: a missing key and an empty
 * string mean the same thing on every read side. The one reader of such a cell — the planner's own
 * sentences and the closing reason both come through it.
 */
export function stringCellOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// ── the action bags ──────────────────────────────────────────────────────────
// The key order is the product: the caller serializes the JSON, and the byte-for-byte comparison requires the
// key order and the body's spelling to be identical. The preview strips the mechanical steps and keeps only
// `settling` — `settling` is always appended last, so it always ends up at the end.

/** The "stop" action bag: the reason it stopped is for a reader, and `attention` is what a person should look at on this sheet. */
function stopAction(
  nodes: NodeMap,
  cycle: CycleRecord,
  reason: string,
  options: {
    nodeId?: string | null;
    shelvedNodes?: readonly string[];
    stopLine?: boolean;
  } = {},
): StopPlan {
  const stopLine = options.stopLine ?? true;
  return {
    action: 'stop_pipeline',
    cycle: String(cycle.id),
    node_id: options.nodeId ?? null,
    reason,
    note: stopLine
      ? 'cycle parked; nothing more to do without a human'
      : 'the line stays in service: the nodes still in hand carry it on when their own closes run',
    attention: attentionItems(nodes, cycle, options.shelvedNodes ?? []),
    // There are always mechanical steps left on this path (closing the node, marking the graph, pinning the next
    // one / leaving the line reading as parked): the preview therefore always carries settling. This tree has no plugins,
    // so the "not one command" gate (a plugin blocking the dispatch) is never reached and this cell is always
    // true.
    settling: true,
  };
}

/**
 * The loose ends a person should look at: the nodes this action is about to shelve, plus the ones already
 * shelved on the graph.
 *
 * The node just closed is still todo on disk (the command that marks the graph has not run), so it is named in
 * by the caller — otherwise the one sheet that should explain this stop the most would be the only place not
 * mentioning it. Delivered nodes **deliberately stay off this sheet**: the sheet reads as "go look at these",
 * and naming a success would send the reader off to revive work that is already done.
 */
function attentionItems(
  nodes: NodeMap,
  cycle: CycleRecord,
  shelvedNodes: readonly string[],
): PlanAttention[] {
  const shelved: string[] = [];
  for (const id of [...shelvedNodes, ...Object.keys(nodes).filter((uid) => nodes[uid]!.status === 'shelved')]) {
    if (id === '' || shelved.includes(id)) continue;
    shelved.push(id);
  }
  return shelved.map((uid) => ({
    kind: 'node_shelved' as const,
    cycle: String(cycle.id),
    node_id: uid,
    node_title: nodes[uid]?.title ?? '',
    hint:
      `dag revive ${uid} puts it back to todo (shelved → todo), or handle it by hand ` +
      'and restart the cycle',
  }));
}

/** Ask a person: the state cannot explain itself, or there is no line to push at all. */
function askAction(question: string, extra: Partial<AskPlan> = {}): AskPlan {
  return { action: 'ask_user', cycle: null, question, ...extra };
}

/** The two lines of "no line to push": none at all, and lines that exist but none is currently holding a node. */
function noLineAction(cycles: readonly CycleRecord[]): NextPlan {
  const running = cycles.filter((cycle) => cycleHoldingIds(cycle).length > 0).map((cycle) => String(cycle.id));
  if (running.length > 1) {
    return askAction('several running cycles: continue which one?', { candidates: running });
  }
  if (cycles.length === 0) {
    return {
      action: 'no_cycle',
      cycle: null,
      note:
        'no cycle yet. Creating one needs human intent (which nodes, unattended or not); ' +
        'this planner will not invent it.',
      known_cycles: [],
    } satisfies NoCyclePlan;
  }
  const idle = cycles.map((cycle) => String(cycle.id));
  if (idle.length === 1) {
    const only = idle[0]!;
    return askAction(`no cycle is currently running; name ${pyQuote(only)} with --cycle to continue it`, {
      requested: only,
      candidates: idle,
      known_cycles: idle,
      hint: `advance --cycle ${only}`,
    });
  }
  return askAction(`no cycle is currently running; known cycles: ${pyList(idle)}`, {
    candidates: idle,
    known_cycles: idle,
    hint: 'advance --cycle <cycle>',
  });
}

/** The one line handed to the session at dispatch: `/sw-conduct <node id> [pipeline]`, with nothing after it. */
export function promptTextOf(nodeId: string): string {
  return `/sw-conduct ${nodeId} [pipeline]\n`;
}

/** One node's cell in one dispatch: id, title, mode, the prompt's location and its body. */
function nodeEntry(paths: RecordPaths, cycle: CycleRecord, row: ReadyRow): PlanNodeEntry {
  return {
    node_id: row.id,
    node_title: row.title,
    mode: normalizeMode(row.mode),
    prompt: launchPromptPath(paths, String(cycle.id), row.id),
    prompt_text: promptTextOf(row.id),
  };
}

/**
 * The answer when nodes are in hand and their sessions are not open yet: as many cells as the line is wide, one
 * node per cell.
 *
 * On a multi-node line every cell has its own prompt file, its own session and its own close; a single-node line
 * gets the same shape, with only one cell in `nodes`.
 */
function dispatchAction(
  paths: RecordPaths,
  cycle: CycleRecord,
  nodeIds: readonly string[],
  nodes: NodeMap,
): DispatchPlan {
  const entries = nodeIds.map((nodeId) =>
    nodeEntry(paths, cycle, {
      id: nodeId,
      title: nodes[nodeId]?.title ?? '',
      mode: normalizeMode(nodes[nodeId]?.mode),
    }),
  );
  const head = entries[0]!;
  return {
    action: 'dispatch',
    cycle: String(cycle.id),
    node_id: head.node_id,
    node_title: head.node_title,
    nodes: entries,
    // A multi-node dispatch cannot say "which one is that prompt": the singular pair is left empty and the reader
    // goes by `nodes`.
    mode: head.mode,
    prompt: entries.length === 1 ? head.prompt : '',
    prompt_text: entries.length === 1 ? head.prompt_text : '',
    steps: [
      `write each node's prompt text to its own prompt.txt under ` +
        `${launchDir(paths, String(cycle.id))}`,
      'DSH: spawn one session per node (`dispatch <cycle>` does all of them; ' +
        '`advance --cycle <cycle>` is the one-shot spelling: pin the free slots, then dispatch)',
    ],
  };
}

/**
 * Pinning: when the line holds no node, the first few nodes the ordering picked (as many as the line is wide)
 * are handed to `apply` to pin down.
 *
 * Several ready rows are arbitrated by the ordering directly: the ordering decides unattended at every close (it
 * takes the first row), and the first pick when a line opens uses the same ordering. The line fills the slots
 * `parallel` allows — one pin per slot, in ordering order.
 */
function openAction(cycle: CycleRecord, chosen: readonly ReadyRow[]): OpenNodePlan {
  const head = chosen[0]!;
  const titles = chosen.map((row) => row.title || row.id).join(', ');
  const plan: OpenNodePlan = {
    action: 'open_node',
    cycle: String(cycle.id),
    node_id: head.id,
    node_title: head.title ?? '',
    nodes: chosen.map((row) => row.id),
    note: `the next pick is ${titles}`,
    // The claiming command has not run yet: the preview therefore says "not settled yet", and `settling` is always true.
    settling: true,
  };
  return plan;
}

/**
 * The tail a wait sentence or a stop reason ends with when the line still has other nodes in hand:
 * `closed` says whether those nodes' own closes are what will collect their notes (the ticket is on disk
 * and the node is being closed) or whether their sessions simply keep running. One wording, one pair of
 * brackets, one home.
 */
function holdingTail(others: readonly string[], closed: boolean): string {
  if (others.length === 0) return '';
  const state = closed ? 'their notes are collected as they arrive' : 'they keep running';
  return ` (still holding ${others.map(short).join(', ')}, ${state})`;
}

/**
 * The one sentence for "these nodes of the subgraph are ready, but another line holds them": one line per
 * row, naming the line holding it. The plan's stop reason (`pickNext`) and the close's answer
 * (`settleAnswers`) both read it, so one situation reads one way.
 */
function blockedByOtherCycles(rows: readonly ReadyRow[], holders: ReadonlyMap<string, string>): string {
  const holdingLines = rows.map(
    (row) =>
      `  - ${row.title || '(untitled)'} (${row.id}): cycle ` +
      `${holders.get(row.id) ?? '?'} is holding it`,
  );
  return (
    'These nodes of this line\'s subgraph are ready, but another cycle already occupies ' +
    'them, so this line cannot pick them:\n' +
    holdingLines.join('\n') +
    '\nTo get them, wait for that line to run them out (another line being ' +
    'busy is not a fault of this line).'
  );
}

/**
 * The one sentence for "these nodes of the subgraph are still waiting on their dependencies": the
 * count and the ids, and then whatever tail the caller's own situation adds — the plan names what
 * unblocks the pick (`pickNext`), the close just stops at the sentence (`settleAnswers`). One body,
 * one home: the plan's stop reason and the close's answer cannot drift into two wordings.
 */
function unfinishedReason(ids: readonly string[], tail = ''): string {
  const body =
    `this cycle's subgraph still has ${ids.length} unfinished node(s) waiting on their ` +
    `dependencies: ${ids.map(short).join(', ')}.`;
  return tail === '' ? body : `${body} ${tail}`;
}

/**
 * The node's work is handed back and the close has not run — that stable state.
 *
 * It always has to be a path with an exit: whoever lands here takes the closing command from `note` (and
 * `close_with`), and asking any number of times answers the same line. The step that opens the next session is
 * deliberately left outside `close_with`: closing the node and opening the next session are two steps, and the
 * session doing the work still has to commit and push first — only after the push does the next session start
 * on the same tree.
 */
function ticketWait(cycle: CycleRecord, nodeId: string, holding: readonly string[]): WaitPlan {
  const settleCommand = `settle ${nodeId}`;
  const others = holding.filter((id) => id !== nodeId);
  const tail = holdingTail(others, true);
  return {
    action: 'wait',
    cycle: String(cycle.id),
    node_id: nodeId,
    close_with: settleCommand,
    note:
      `The note for ${short(nodeId)} is already on disk, but this node has not been closed ` +
      'out yet -- do not poll, and do not move the state yourself. ' +
      `Closing it out is one command: ${settleCommand} (the tool reads this node's note, ` +
      'records it in the line and on the graph, and runs the close-time plugin seam; it pins ' +
      'nothing and opens nothing).' +
      `${tail} The next session comes after this run's commit and push: ` +
      `\`advance --cycle ${cycle.id}\` pins the free slots and dispatches them (the host ` +
      'does that by itself when it runs this line).',
  };
}

/** Every cell in hand already has its session open: there is nothing to dispatch, so wait for their tickets — never poll. */
function sessionsWait(cycle: CycleRecord, nodeIds: readonly string[], holding: readonly string[]): WaitPlan {
  const others = holding.filter((id) => !nodeIds.includes(id));
  const tail = holdingTail(others, false);
  const names = nodeIds.map(short).join(', ');
  return {
    action: 'wait',
    cycle: String(cycle.id),
    node_id: nodeIds[0]!,
    note:
      `${names}: their sessions are already open (the \`started\` stamp is on disk) -- ` +
      'there is nothing to dispatch, so wait for their notes and never poll. ' +
      `Their own closes: settle <node id>.${tail}`,
  };
}

/** A ticket still `pending` is a blocker: wait, and name the commands that unwind it. */
function retryWait(cycle: CycleRecord, nodeId: string, holding: readonly string[]): WaitPlan {
  const others = holding.filter((id) => id !== nodeId);
  const tail = holdingTail(others, false);
  return {
    action: 'wait',
    cycle: String(cycle.id),
    node_id: nodeId,
    note:
      `The note for ${short(nodeId)} is still pending (no verdict yet, or somebody ` +
      'cleared the note to retry); do not poll. Three commands unwind it: ' +
      `cycle retry ${cycle.id} ${nodeId} --drop --summary "retry", then ` +
      `hold ${nodeId} --cycle ${cycle.id}, then dispatch ${cycle.id}.` +
      `${tail}`,
  };
}

// ── planning ─────────────────────────────────────────────────────────────────

/** One whole reading that planning uses: what was read from disk, handed once to the judgements below to share. The document travels with it, so the default-line pointer answers without a second read. */
interface LedgerView {
  nodes: NodeMap;
  cycles: CycleRecord[];
  ledger: StateLedger;
}

/** Read the two records on disk in one go (graph, lines; tickets are read per node when needed). */
async function readLedger(paths: RecordPaths): Promise<LedgerView> {
  const ledger = await readStateLedger(paths);
  return {
    nodes: await loadNodes(paths),
    cycles: ledger.cycles,
    ledger,
  };
}

/**
 * When the line holds no node: name the next one (or several), or stop at a place whose reason can be read.
 *
 * The ordering decides unattended at every close, so a line's first pick and its slot-filling use the same rows.
 * The reading answers only within the line's own subgraph: the pause and archive bits stop first with their own
 * sentence, then whatever is ready inside the subgraph, then — nothing ready — the two honest reasons left:
 * another line holds the ready ones, or the unfinished ones still wait on their dependencies.
 */
async function pickNext(cycle: CycleRecord, view: LedgerView, parallel: number): Promise<NextPlan> {
  const blocked = cycleScheduleBlock(cycle, view.nodes);
  if (blocked !== null) return stopAction(view.nodes, cycle, blocked);
  const gate = lineStopGate(cycle, view.nodes);
  if (gate !== null) {
    return stopAction(view.nodes, cycle, gate.reason, { nodeId: gate.nodeId });
  }
  const scope = cycleNodesOf(cycle);
  if (scope.length === 0) {
    return stopAction(view.nodes, cycle, cycleEmptySubgraphReason(cycle));
  }
  const slots = parallel;
  const ready = rankedReady(view.nodes, view.cycles, { limit: slots, scope });
  if (ready.length > 0) return openAction(cycle, ready);
  const holders = nodeHolders(view.cycles);
  const holding = holdingReady(view.nodes, view.cycles).filter((row) => scope.includes(row.id));
  if (holding.length > 0) {
    return stopAction(view.nodes, cycle, blockedByOtherCycles(holding, holders));
  }
  const unfinished = cycleUnfinished(cycle, view.nodes).filter((id) => !holders.has(id));
  if (unfinished.length > 0) {
    return stopAction(
      view.nodes,
      cycle,
      unfinishedReason(
        unfinished,
        'Deliver the blockers (on this line or another) and it picks again.',
      ),
    );
  }
  return stopAction(view.nodes, cycle, 'the DAG has no ready node left');
}

/**
 * The settlement answer of one close: the verdict word, the walk-or-stop decision, the slot-filling list, and
 * whether the line should be turned out of service.
 *
 * This is the one shape of the closing criteria: the planner (`closeOwnNode` → the closing rehearsal of `next`)
 * folds it into an action bag, and the write side (`conductor.close`) folds it into mechanical steps on the
 * records — both criteria come from the same place, and neither copies the other. The fields are fixed as
 * follows:
 *
 * - `outcome` is the ticket's own verdict word (the word landing in path; a non-delivered node lands `shelved` on
 *   the graph, which is a different thing);
 * - `filled` are the nodes the slots opened by this close were filled with (the precondition for filling: it was
 *   delivered, or the line's `when_shelved=continue` lets the line carry on, and no stop gate fired).
 */
export interface CloseSettlement {
  readonly cycleId: string;
  readonly nodeId: string;
  /** The ticket's verdict word: completed / failed / stopped (the word landing in path). */
  readonly outcome: 'completed' | 'failed' | 'stopped';
  /** Whether it was delivered (every verdict other than `completed` is not a delivery). */
  readonly delivered: boolean;
  /** The decision of this close: carry on (fill the slot) or stop. */
  readonly decision: 'continue' | 'stop';
  /** The slot-filling list: the nodes the ordering picked after this close opened its slots. */
  readonly filled: ReadonlyArray<{ id: string; title: string }>;
  /** The reason sentence for stopping (filled only in the stopping case). */
  readonly reason: string;
}

export async function settleClose(
  root: string,
  cycle: CycleRecord,
  nodeId: string,
  signal: Record<string, unknown>,
  options: CycleChainOptions = {},
): Promise<CloseSettlement> {
  const view = await readLedger(recordPaths(root));
  const parallel = await cycleParallel(root, { ...options, cycle: String(cycle.id) });
  return settleAnswers(cycle, nodeId, signal, view, parallel);
}

/**
 * The body of the settlement criteria: the deciding block exists only here — `closeOwnNode` folds it into an
 * action bag (the closing rehearsal of the plan), `conductor.settle` folds it into mechanical steps on the
 * records, and neither side copies a second one.
 */
async function settleAnswers(
  cycle: CycleRecord,
  nodeId: string,
  signal: Record<string, unknown>,
  view: LedgerView,
  parallel: number,
): Promise<CloseSettlement> {
  const nodes = view.nodes;
  const delivered = signal.status === 'completed';
  const policy = cyclePolicy(cycle);
  // A non-delivered node is always shelved; whether the line goes on is decided separately by the line's own
  // `when_shelved` (stop by default).
  const policyCarries = policy.when_shelved === 'continue';
  const carryOn = delivered || policyCarries;
  const others = cycleHoldingIds(cycle).filter((id) => id !== nodeId);
  let decision: 'continue' | 'stop' = carryOn ? 'continue' : 'stop';
  const scope = cycleNodesOf(cycle);
  // How many slots this close can open, and whether the line takes one at a time or several: the width the
  // chain answered for (`cycleParallel`, read by the entry that handed it down) minus what is still in hand.
  // The closing command has not run yet and this node is still todo on the graph. Only by reading "delivered" in
  // can the downstream it just unlocked be asked about — excluding it would only hide those nodes, and the slots
  // would not fill with the ones just released.
  const slots = Math.max(parallel - others.length, 0);
  const several = parallel > 1;
  const assumed = delivered ? [nodeId] : [];

  // ── filling the slots: one node per empty slot ────────────────────────────
  let filled: ReadyRow[] = [];
  if (carryOn && decision === 'continue' && slots > 0) {
    filled = rankedReady(nodes, view.cycles, {
      limit: slots,
      exclude: nodeId,
      excludeMany: others,
      assumeCompleted: assumed,
      scope,
    });
  }

  // ── the stopping criteria: the gates are exactly the two numbers above ────
  let stopWhy = '';
  if (carryOn) {
    // The node's own mode is asked first, always, whatever the line's parallel width is. A
    // checkpoint that finished owes a person a word, and a slot that *could* be filled does not
    // answer for them: filling it would carry the line past the one gate it exists to stop at.
    // So the stop is decided before the slots are read below, and a decided stop fills nothing.
    const [mustStop, why] = stopCriterion(cycle, nodeRow(nodes, nodeId));
    if (mustStop) {
      decision = 'stop';
      stopWhy = why;
      filled = [];
    }
  }

  const outcome = delivered
    ? 'completed'
    : (String(signal.status ?? 'failed') as CloseSettlement['outcome']);

  if (decision === 'stop' || filled.length === 0) {
    const openNotes = decision === 'stop' ? holdingTail(others, true) : '';
    let reason: string;
    if (!delivered && !policyCarries) {
      const slipped = stringCellOf(signal.summary) || '(no reason written)';
      reason = `this node did not deliver (${outcome}): ${slipped}`;
    } else if (stopWhy !== '') {
      reason = stopWhy;
      if (normalizeMode(nodes[nodeId]?.mode) === 'checkpoint') {
        reason +=
          `; to carry on: dag approve ${nodeId}, ` +
          `then advance --cycle ${cycle.id}`;
      }
    } else if (filled.length === 0 && carryOn) {
      if (others.length > 0) {
        reason =
          `${short(nodeId)} is closed; still holding ${others.map(short).join(', ')}, their ` +
          'notes are collected as they arrive (settle <node id>) -- ' +
          'the remaining held nodes carry this line on when their own closes run.';
      } else {
        const assumedForBlocked = several ? [] : assumed;
        const holding = holdingReady(nodes, view.cycles, {
          exclude: nodeId,
          excludeMany: others,
          assumeCompleted: assumedForBlocked,
        }).filter((row) => scope.includes(row.id));
        if (holding.length > 0) {
          reason = blockedByOtherCycles(holding, nodeHolders(view.cycles));
        } else {
          const unfinished = cycleUnfinished(cycle, nodes, delivered ? nodeId : undefined);
          reason = unfinished.length > 0
            ? unfinishedReason(unfinished)
            : 'the graph has no ready node left';
        }
      }
    } else {
      reason = 'stopping at the close';
    }
    if (openNotes !== '') reason += openNotes;
    return {
      cycleId: String(cycle.id),
      nodeId,
      outcome,
      delivered,
      decision: 'stop',
      filled: [],
      reason,
    };
  }

  // ── the slots are filled: the whole list is handed out together, one pin per cell ──
  return {
    cycleId: String(cycle.id),
    nodeId,
    outcome,
    delivered,
    decision: 'continue',
    filled: filled.map((row) => ({ id: row.id, title: row.title })),
    reason: '',
  };
}

async function closeOwnNode(
  cycle: CycleRecord,
  nodeId: string,
  signal: Record<string, unknown>,
  view: LedgerView,
  parallel: number,
): Promise<NextPlan> {
  const settle = await settleAnswers(cycle, nodeId, signal, view, parallel);
  const nodes = view.nodes;
  const several = parallel > 1;
  const others = cycleHoldingIds(cycle).filter((id) => id !== nodeId);
  if (settle.decision === 'stop' || settle.filled.length === 0) {
    return stopAction(nodes, cycle, settle.reason, {
      nodeId,
      shelvedNodes: settle.delivered ? [] : [nodeId],
      stopLine: others.length === 0,
    });
  }
  const head = settle.filled[0]!;
  const opening = several
    ? settle.filled.map((row) => row.title || row.id).join(', ')
    : head.title ?? '';
  return {
    action: 'open_node',
    cycle: String(cycle.id),
    node_id: head.id,
    node_title: head.title ?? '',
    ...(several ? { nodes: settle.filled.map((row) => row.id) } : {}),
    note: `${short(nodeId)} closed; opening ${opening}`,
    follow: {
      action: 'dispatch' as const,
      cycle: String(cycle.id),
      node_id: head.id,
      node_title: head.title ?? '',
    },
    settling: true as const,
  };
}

/**
 * The one entry of planning: read the records and hand back "what the next step is", writing not one byte.
 *
 * Two entries, two things:
 * - without `after`: the reading that drives the next step — with a node in hand, dispatch it / wait for its
 *   ticket; with an empty hand, pick the next one off the graph, and if nothing can be picked, say clearly why it
 *   stopped.
 * - with `after`: **the closing rehearsal** — that node's work is already handed back (its ticket is on disk), and
 *   settling on it, where would this line go. This is only computation; settling and dispatching still belong to
 *   the write side (`conductor.close` / `conductor.dispatch`).
 *
 * Both paths answer with the same action bag (the closing rehearsal goes through another read-only pure function,
 * and the caller is the one hooking it onto the closing action).
 */
export async function planNext(
  root: string,
  query: NextQuery = {},
  options: CycleChainOptions & { parallel?: number } = {},
): Promise<NextPlan> {
  const paths = recordPaths(root);
  const view = await readLedger(paths);
  const requested = query.cycle ?? null;
  const cycle = findCycle(view.ledger, requested);
  if (cycle === null) {
    if (requested !== null) {
      return askAction(
        `no cycle named ${pyQuote(requested)}; known cycles: ` +
          `${pyList(view.cycles.map((row) => String(row.id)))}`,
        { requested },
      );
    }
    return noLineAction(view.cycles);
  }

  const selfVerified = query.after !== undefined && query.after !== null;
  const holding = cycleHoldingIds(cycle);
  // The pause bit speaks before every branch: a paused line opens nothing new — not a pick, and not
  // a session for a cell already in hand. (Settling what is in hand still works; the pause is on
  // the line's forward motion, not on recording what finished.) An archived line cannot be here:
  // the archive requires an empty hand, and pickNext answers it below.
  if (cyclePaused(cycle) && !selfVerified) {
    return stopAction(view.nodes, cycle, cycleScheduleBlock(cycle, view.nodes) ?? '');
  }
  // The width every branch below plans against: one the caller already resolved is taken as it is (a
  // preparation reads the chain once for the whole round), otherwise the chain answers here.
  const parallel =
    options.parallel ??
    (await cycleParallel(root, { homeDir: options.homeDir, cycle: String(cycle.id) }));

  // Nothing in hand: the line just opened, or everything it held is settled. Both cases ask the same question, and
  // the answer follows the same rule.
  if (holding.length === 0) return pickNext(cycle, view, parallel);

  if (selfVerified) {
    // A session's own close: settle the node that has already written its ticket. The other nodes the same line
    // holds stay in hand — each is settled by its own close.
    const closing = query.after ?? (holding.length === 1 ? holding[0]! : null);
    if (closing === null || !holding.includes(closing)) {
      return {
        action: 'wait',
        cycle: String(cycle.id),
        note:
          `${closing === null ? '(unnamed)' : short(closing)} is not in the hand of ` +
          `${cycle.id} (it is holding ${holding.map(short).join(', ')}) -- ` +
          'there is nothing to settle.',
      };
    }
    const cell = await cellState(root, String(cycle.id), closing);
    const gate = settleGate(String(cycle.id), closing, cell.ticket);
    if (!gate.ok) {
      return {
        action: 'wait',
        cycle: String(cycle.id),
        node_id: closing,
        note: `${gate.reason}.`,
      };
    }
    return closeOwnNode(cycle, closing, gate.ticket, view, parallel);
  }

  // Every node in hand already has a ticket in a terminal state: this batch is over, and the close is what consumes
  // them (one at a time, always that stable state). A node whose ticket is not written yet is a dispatch target (the
  // session that writes the ticket is already running); a `pending` ticket is the re-run case, with nothing to open.
  const cells = new Map<string, CellState>();
  for (const nodeId of holding) cells.set(nodeId, await cellState(root, String(cycle.id), nodeId));
  const terminal = holding.filter((nodeId) => {
    const status = cells.get(nodeId)!.ticket?.status;
    return status !== undefined && status !== null && status !== 'pending';
  });
  if (terminal.length > 0) return ticketWait(cycle, terminal[0]!, holding);
  const fresh = holding.filter((nodeId) => cells.get(nodeId)!.ticket === null);
  const waiting = fresh.filter((nodeId) => !cells.get(nodeId)!.started);
  if (waiting.length > 0) {
    return dispatchAction(paths, cycle, waiting, view.nodes);
  }
  if (fresh.length > 0) return sessionsWait(cycle, fresh, holding);
  return retryWait(cycle, holding[0]!, holding);
}