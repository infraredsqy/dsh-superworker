import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { nowMicro } from './clock.ts';
import { envSessionId } from './env.ts';
import { RecordError } from './errors.ts';
import { messageOf, rmDirWithRetry, unlinkWithRetry } from './fs-helpers.ts';
import {
  atomicWriteJson,
  jsonOptionsForRecord,
  recordTransaction,
  utf8Text,
} from './jsonio.ts';
import { assertLedgerInitialized } from './initledger.ts';
import {
  assignedNodeIds,
  colorNodesInto,
  cycleRecordOrRefuse,
  dropNodeFromCycles,
  readStateLedger,
  splitColoringOf,
  swapColoredNode,
  unassignedNode,
  writeStateLedger,
} from './cycles.ts';
import type {
  AddedNode,
  DagAddInput,
  DagAddManyOptions,
  DagAddManyRow,
  DagInfo,
  DagInfoEdge,
  DagInfoOptions,
  DagListFilter,
  DagNamespace,
  DagRemoveOptions,
  DagValidationProblem,
  DagSearchHit,
  DagSearchOptions,
  DagSplitReading,
  DagUpdateInput,
  DagValidationReport,
  NodeContext,
  NodeContextEntry,
  NodeSummary,
} from './ledger.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { appendSessionNote, readSessionNote } from './sessions.ts';
import { nodeDir, nodeSpecPath, recordPaths, sessionNotePath, type RecordPaths } from './paths.ts';
import type { MicroTimestamp, NodeMode, NodeRecord, NodeStatus, NodeWeight } from './types.ts';
import {
  adjacency,
  canReach,
  detectCycle,
  eisenhowerOrder,
  graphTables,
  nodeReady,
  normalizeWordList,
  ownsKey,
  rankScores,
  readNodeTable,
  resolveNodeId,
  resolveNodeKey,
  uniqueKeyOf,
  type NodeMap,
  type NodeTable,
  type RankScores,
} from './graph.ts';

/**
 * The real implementation of the graph namespace: the whole command surface for nodes and edges, the three
 * states and reviving, node directories and spec paths, whole-graph validation and ordering. Behaviour and
 * on-disk bytes read like this:
 *
 * - every verb that changes the graph holds the record tree's lock through the whole "read → change → write";
 *   the init gate comes before the lock (a `.superworker` that was never initialised gets not one byte — the lock's
 *   directory creation is the only trace that would be left, so the gate has to come before it).
 * - read-side verbs (get / info / context / search / list / specPath / validate) hold no lock and ask no
 *   gate: writes are atomic and what is read is one complete record; a graph that was never initialised
 *   reads as an empty graph.
 * - every rewrite touches `updated_at`; landing completed writes `completed_at` and leaving takes it off;
 *   `approved_at` only moves on an approval and is not taken off when the node leaves completed (whether an
 *   approval still counts is up to "the approval timestamp is not earlier than the completion timestamp", and
 *   the write side does not block it).
 * - ideas.json is read and rewritten as a whole document: the graph owns only the `nodes` table, and every
 *   other top-level key (manual merges, foreign sections) is carried back as it was, so one dag write never
 *   clears them.
 * - validate's isolated-node detection (no dependencies and no dependents) is an item the spec asks for
 *   explicitly: it only names them (the isolated field), and the verdict of ok still covers only cycles /
 *   dangling / duplicate edges.
 * - the node directory `<record>/nodes/<id>/` is set up by add and holds no artifact yet; add lays down no
 *   spec.md, so the file being absent is how "the requirements are not written yet" is expressed. rm takes
 *   the directory away as a whole.
 * - the verbs that change the graph and the line account at once — a batch born into a line
 *   (`addMany` with `cycle`), rm and split — land both records as one transaction
 *   (`jsonio.recordTransaction`): a second write that fails puts both back by byte, so no node is
 *   ever removed from one record and left standing in the other.
 * - split is the one verb that moves more than one node's edges: the batch lands with the old node's
 *   status, entries inherit its upstreams, exits take over its downstreams, the whole seam is checked for
 *   cycles before anything lands, and the graph and the line account's subgraph are written back under
 *   the one record lock (the graph first). A node that has started — delivered, held, or walked — is
 *   refused with `node_started`, not one byte written.
 */

const VALID_STATUSES: readonly NodeStatus[] = ['todo', 'shelved', 'completed'];
const DEFAULT_MODE: NodeMode = 'auto';
/** A missing key (or an unrecognised word) always reads as standard: better to send one person too many than to let a node skip the standard path. */
const DEFAULT_WEIGHT: NodeWeight = 'standard';
const VALID_MODES: readonly NodeMode[] = ['auto', 'checkpoint', 'manual'];
const VALID_WEIGHTS: readonly NodeWeight[] = ['light', 'standard'];
/** The cells one batch row may carry; any other key is a typo the batch is refused for. */
const BATCH_ROW_KEYS: readonly string[] = ['ref', 'title', 'mode', 'weight', 'depends_on'];

/** One row's string-array cell: anything but an array of strings is a bad row. */
function stringArrayCell(value: unknown, field: string, row: number): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`row ${row}: ${field} must be an array of strings`);
  }
  return value as string[];
}

/** The weight reading of a node: only light ever landed on disk; everything else is standard. */
function weightOf(node: NodeRecord): NodeWeight {
  return node.weight === 'light' ? 'light' : DEFAULT_WEIGHT;
}

/**
 * The initial shape of a node record, one construction for the two write points that mint nodes —
 * `add` one at a time, `shapeBatchRows` one row at a time — so the on-disk bytes cannot drift
 * between the single and the batch: six keys in the record writer's order, both timestamps the one
 * `now` the write carries, and the weight rule in its one place (only light lands as a key; a
 * missing key is the one reading of standard, `weightOf`).
 */
function newNodeRecord(
  title: string,
  status: NodeStatus,
  mode: NodeMode,
  weight: NodeWeight | undefined,
  now: MicroTimestamp,
): NodeRecord {
  const node: NodeRecord = {
    title,
    status,
    mode,
    dependencies: [],
    created_at: now,
    updated_at: now,
  };
  if (weight === 'light') node.weight = 'light';
  return node;
}

/** Add dep to uid's dependencies and look for a cycle; a self-edge is refused, a duplicate edge comes back as false as it was (no-op), and a cycle is rolled back and refused. */
function tryAddDependency(nodes: NodeMap, uid: string, dep: string): boolean {
  if (dep === uid) throw new Error('self-dependency is not allowed');
  const deps = nodes[uid]!.dependencies;
  if (deps.includes(dep)) return false;
  deps.push(dep);
  const [found, path] = canReach(adjacency(nodes), dep, uid);
  if (found) {
    deps.pop();
    throw new Error(`cycle detected: ${[uid, ...path].join(' → ')}`);
  }
  return true;
}

/**
 * Push one edge in memory if it is not there yet, and refuse a self-edge. This is the seam-wiring
 * spelling of a batch: `split` decides the whole seam before anything lands, and the edge-level cycle
 * check of `tryAddDependency` cannot judge a graph that is only half rewired — the whole-graph check
 * (`detectCycle`) does that once, after the seam is complete.
 */
function linkOnce(nodes: NodeMap, uid: string, dep: string): void {
  if (dep === uid) throw new Error('self-dependency is not allowed');
  const node = nodes[uid]!;
  const deps = node.dependencies ?? (node.dependencies = []);
  if (!deps.includes(dep)) deps.push(dep);
}

/** One row of a batch, shaped into the record that will land and the raw dependency spellings its edges are wired from. */
interface ShapedRow {
  /** The row's 1-based number in the file, so every refusal can name it. */
  at: number;
  uid: string;
  ref?: string;
  node: NodeRecord;
  dependsOn: string[];
}

/**
 * Shape and validate a whole batch in memory — the one reading of a batch row: `addMany`
 * (`dag add --from-file`) and `split` (`dag split --from-file`) both come through here, so the two
 * words take the same cells, refuse the same rows with the same sentences and write the same node
 * shape. The only difference is the `status` every row lands as (a split hands the old node's status
 * down) and the one `now` covering the batch. Nothing is inserted into the table here: the caller
 * decides when the batch becomes part of the graph, and every row is judged before any of it lands.
 */
function shapeBatchRows(
  nodes: NodeMap,
  rows: readonly DagAddManyRow[],
  now: MicroTimestamp,
  status: NodeStatus,
): { prepared: ShapedRow[]; byRef: Map<string, string> } {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('a batch needs a non-empty array of rows (one object per node)');
  }
  const prepared: ShapedRow[] = [];
  const byRef = new Map<string, string>();

  for (const [index, raw] of rows.entries()) {
    const at = index + 1;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`row ${at}: expected an object with a title`);
    }
    const cells = raw as unknown as Record<string, unknown>;
    for (const key of Object.keys(cells)) {
      if (!BATCH_ROW_KEYS.includes(key)) {
        throw new Error(`row ${at}: unknown field "${key}" (allowed: ${BATCH_ROW_KEYS.join(', ')})`);
      }
    }
    if (typeof cells.title !== 'string' || cells.title === '') {
      throw new Error(`row ${at}: title cannot be empty`);
    }
    if (cells.mode !== undefined && !VALID_MODES.includes(cells.mode as NodeMode)) {
      throw new Error(`row ${at}: mode must be one of ${VALID_MODES.join(', ')}`);
    }
    if (cells.weight !== undefined && !VALID_WEIGHTS.includes(cells.weight as NodeWeight)) {
      throw new Error(`row ${at}: weight must be one of ${VALID_WEIGHTS.join(', ')}`);
    }
    const dependsOn = cells.depends_on === undefined
      ? []
      : stringArrayCell(cells.depends_on, 'depends_on', at);
    const ref = cells.ref;
    if (ref !== undefined) {
      if (typeof ref !== 'string' || ref === '') {
        throw new Error(`row ${at}: ref must be a non-empty string`);
      }
      if (byRef.has(ref)) throw new Error(`row ${at}: ref "${ref}" is carried by an earlier row`);
      if (ownsKey(nodes, ref)) throw new Error(`row ${at}: ref "${ref}" is already a node id on the graph`);
    }

    const uid = randomUUID();
    // The same shape a single add writes (`newNodeRecord` — the weight rule lives there).
    const node = newNodeRecord(
      cells.title,
      status,
      (cells.mode as NodeMode | undefined) ?? DEFAULT_MODE,
      cells.weight as NodeWeight | undefined,
      now,
    );
    if (ref !== undefined) byRef.set(ref, uid);
    prepared.push({ at, uid, ...(ref === undefined ? {} : { ref }), node, dependsOn });
  }
  return { prepared, byRef };
}

/** The spec.md location: `<root>/.superworker/nodes/<id>/spec.md` — the one source of the spelling is paths (`nodeSpecPath`). */
function specPathOf(paths: RecordPaths, uid: string): string {
  return nodeSpecPath(paths, uid);
}

/**
 * The spec.md body of one node, or `null` when the file cannot be read — the file's absence is how
 * "the requirements are not written yet" is expressed, and a deep search skips such a candidate
 * instead of failing. The decoding is the record-IO foundation's one (`jsonio.utf8Text`), so bytes
 * that are not UTF-8 are unreadable the same way. The location always comes from paths; nothing
 * here spells a second one.
 */
async function readSpecText(specPath: string): Promise<string | null> {
  try {
    return utf8Text(await readFile(specPath));
  } catch {
    return null;
  }
}

/**
 * The one `node_started` refusal of `split`: the code and the sentence frame are one, and each gate
 * hands in only its own fact (`why` — delivered, held, or walked), so a started node reads the same
 * way whichever gate met it first.
 */
function nodeStartedError(path: string, uid: string, title: string, why: string): RecordError {
  return new RecordError(
    'node_started',
    path,
    `node ${uid}${title ? ` (${title})` : ''} ${why}` +
      'dag split replaces a node that has not started yet. Nothing was changed.',
  );
}

/**
 * The discard one transaction hands back: the node directory and the session note file of one node
 * id, both best effort (`force` reads an already-gone target as gone, not a failure). The one
 * construction is shared by every write point that can leave an orphan behind — `add`'s rollback,
 * the `recordTransaction` discard of `addMany` and `split`, and the settle's — so an artifact a node
 * carries is taken away in one place instead of one per caller.
 */
export function discardNodeArtifacts(paths: RecordPaths, id: string): void {
  rmSync(nodeDir(paths, id), { recursive: true, force: true });
  rmSync(sessionNotePath(paths, id), { force: true });
}

/**
 * The session these nodes were born in, noted per node, best effort: the id is read at this call,
 * never cached, and failing to write a note must not undo nodes that already landed — the error is
 * swallowed, the note being local corroboration that can be rebuilt from the session at hand. The
 * one construction behind `add`, `addMany` and `split`, so a note's spelling cannot drift apart
 * between the three write points.
 */
export async function noteSessionBestEffort(root: string, ids: readonly string[]): Promise<void> {
  const session = envSessionId();
  if (session === undefined) return;
  for (const uid of ids) {
    try {
      await appendSessionNote(root, uid, 'discussion', session);
    } catch {
      // The note is local corroboration that can be rebuilt from the session at hand.
    }
  }
}

/**
 * One node's record read off an already-read table: the same reading `get` answers (an absence
 * folds to `null`, a spelling naming several refuses), without re-reading ideas.json — a caller
 * holding the table (`prepareDispatch`'s one read for all its slots) asks here per id instead of
 * reopening the file once per slot.
 */
export function nodeFromTable(nodes: NodeMap, id: string): NodeRecord | null {
  const key = resolveNodeKey(id, nodes);
  return key === null ? null : nodes[key]!;
}

/**
 * The excerpt a deep search hands back for a body hit: a short window around the first match,
 * whitespace flattened onto one line, `...` where the window was cut — never the whole spec
 * (reading it in full is `dag open`'s business, after the node is found).
 */
const SNIPPET_PAD = 40;
function specSnippetOf(pattern: RegExp, text: string): string {
  const found = pattern.exec(text);
  if (found === null) return '';
  const start = Math.max(0, found.index - SNIPPET_PAD);
  const end = Math.min(text.length, found.index + found[0].length + SNIPPET_PAD);
  let excerpt = text.slice(start, end).split(/\s+/).filter(Boolean).join(' ').trim();
  if (start > 0) excerpt = `...${excerpt}`;
  if (end < text.length) excerpt = `${excerpt}...`;
  return excerpt;
}

/** Build the dag namespace: one per project root. */
export function createDagNamespace(root: string): DagNamespace {
  const paths = recordPaths(root);

  /** Write ideas.json: the whole document is written back as it was (only the nodes table is changed), in the ideas writer's key order (sorted deeply). */
  async function writeIdeas(ledger: NodeTable): Promise<void> {
    mkdirSync(paths.nodesDir, { recursive: true });
    await atomicWriteJson(paths.ideasJson, ledger.data, jsonOptionsForRecord('ideas'));
  }

  /** The one gate the verbs that change the graph share: the init decision first (which creates no directory), then the lock and the read-change-write. */
  function mutate<T>(body: (ledger: NodeTable) => Promise<T>): Promise<T> {
    assertLedgerInitialized(paths);
    return withLedgerLock(paths, async () => {
      const ledger = await readNodeTable(paths);
      return body(ledger);
    });
  }

  return {
    async add(input: DagAddInput): Promise<AddedNode> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        if (!input.title) throw new Error('title cannot be empty');
        const uid = randomUUID();
        const now = nowMicro();
        // The one initial shape (`newNodeRecord`, the weight rule with it); the one cell this write
        // adds on its own is `inserted_by` — that is a plugin's signature alone, and a person-added
        // node carries none.
        const node = newNodeRecord(input.title, 'todo', input.mode ?? DEFAULT_MODE, input.weight, now);
        if (input.inserted_by !== undefined && input.inserted_by !== '') {
          node.inserted_by = input.inserted_by;
        }
        nodes[uid] = node;

        // The node directory is set up by add; spec.md is left for the one who writes the requirements, so a
        // missing file says "nothing written yet" and an empty one never has to stand in for it.
        mkdirSync(nodeDir(paths, uid), { recursive: true });

        for (const dep of normalizeWordList(input.depends_on ?? [])) {
          if (!ownsKey(nodes, dep)) {
            // The dependency does not exist: the node just set up is withdrawn as a whole — wiped from the record
            // (write back atomically) and its artifacts taken away (the one discard every write
            // point shares, `discardNodeArtifacts`; the note file cannot exist yet on a fresh id).
            delete nodes[uid];
            await writeIdeas(ledger);
            discardNodeArtifacts(paths, uid);
            throw new Error(`dependency ${dep} not found`);
          }
          // A cycle is impossible here (the new node has no dependents yet), and the check is kept as it is all the same.
          tryAddDependency(nodes, uid, dep);
        }

        await writeIdeas(ledger);
        // The session this node was born in is noted here, after the graph write: a dependency check
        // that rolled the node back leaves no note behind. Best effort, as every note write is
        // (`noteSessionBestEffort`).
        await noteSessionBestEffort(root, [uid]);
        // The on-disk record does not carry an id (it is the key of the node table); the one handed back does, so the caller can go on with it.
        return { ...node, id: uid };
      });
    },

    /**
     * Register a batch of nodes as one graph write. Every row is validated and every node is shaped in
     * memory first, then the edges are wired (a `depends_on` naming a row's `ref` points at that row;
     * anything else is resolved against the graph), and only then are the node directories set up, the
     * whole document written once and the session notes appended. So a bad row, an unknown dependency or
     * a cycle leaves not one byte behind: the node directories are not even created.
     *
     * A batch may name the line it is born into (`options.cycle`): the whole batch then colors into that
     * line's subgraph, in the same lock and after the graph write — the graph first, so nobody is ever
     * pointed at a node that is not on the table. The line is resolved before the graph lands, so an
     * unknown line id refuses the batch with not one byte written; the coloring is the same one
     * `cycles.attach` performs, and the receipt's line is the caller's own. The graph and the line
     * account land together or not at all (`recordTransaction`), the same transaction `dag rm` and
     * `dag split` land through.
     */
    async addMany(
      rows: readonly DagAddManyRow[],
      options: DagAddManyOptions = {},
    ): Promise<Array<AddedNode & { ref?: string }>> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const { prepared, byRef } = shapeBatchRows(nodes, rows, nowMicro(), 'todo');
        // The line is read under this same lock and before anything lands: a batch born into a line that
        // is not on the account is refused whole, and the graph is not touched.
        const state = options.cycle === undefined ? null : await readStateLedger(paths);
        if (state !== null) cycleRecordOrRefuse(paths, state, options.cycle!);
        for (const row of prepared) nodes[row.uid] = row.node;

        // Edges come after every row is a node, so a row may name a ref any later row carries; the batch's
        // own ref table is consulted first, and the graph's prefix resolution after it.
        for (const row of prepared) {
          for (const dep of normalizeWordList(row.dependsOn)) {
            tryAddDependency(nodes, row.uid, byRef.get(dep) ?? resolveNodeId(dep, nodes));
          }
        }

        // Only now does anything land: one directory per node, one write of the whole document, then
        // — when the batch named a line — that line account's own write. The two records land as one
        // transaction (`jsonio.recordTransaction`, the same guarantee `dag rm` and `dag split` give):
        // a second write that fails puts the graph back by byte and takes the directories this round
        // set up away with it, so a batch is never on the graph while its line still reads
        // `unassigned`. The session notes come after, best effort, as they always have.
        await recordTransaction(
          {
            files: [paths.ideasJson, paths.stateJson],
            dirs: [paths.nodesDir],
            discard: (id) => discardNodeArtifacts(paths, id),
          },
          async () => {
            for (const row of prepared) mkdirSync(nodeDir(paths, row.uid), { recursive: true });
            await writeIdeas(ledger);
            // The line account's write, under this same lock and after the graph's: the batch colors
            // into the line that was resolved above, in row order.
            if (state !== null) {
              colorNodesInto(paths, state, options.cycle!, prepared.map((row) => row.uid));
              await writeStateLedger(paths, state);
            }
          },
        );
        // The session these nodes were born in is noted per node, best effort (`noteSessionBestEffort`).
        await noteSessionBestEffort(root, prepared.map((row) => row.uid));

        return prepared.map((row) => ({
          ...row.node,
          id: row.uid,
          ...(row.ref === undefined ? {} : { ref: row.ref }),
        }));
      });
    },

    /**
     * Replace one node that has not started yet with a whole subgraph. The rows are `addMany`'s — one
     * reading of a batch row (`shapeBatchRows`), the same `ref` / `depends_on` grammar and the same
     * bad-row refusals — and the seam is decided from the old node's own record: the rows that wait on
     * no other row of the batch (the entries) inherit the old node's upstream dependencies, the rows
     * nothing in the batch waits on (the exits) take over its downstream dependents, and the old node
     * leaves the table in the same write. The batch lands with the old node's status (todo or shelved);
     * a node that has already started — delivered, held by a line, or walked in a line's `path` — is
     * refused with `node_started` before a byte moves. The whole seam is wired in memory and checked
     * for cycles as a whole (`detectCycle`), because the edge-level check cannot judge a half-rewired
     * graph; then both records land under this one lock: the graph first, then the line account's
     * subgraph (the lines that colored the old node in color the batch in instead), and the old node's
     * directory and session file go with it, as `dag rm` takes them.
     */
    async split(id: string, rows: readonly DagAddManyRow[]): Promise<DagSplitReading> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const uid = resolveNodeId(id, nodes);
        const old = nodes[uid]!;
        const title = old.title ?? '';
        // The line account is read under this same lock: whether the node has started is a fact of the
        // lines (a claim, a walked step), and the subgraph it is colored into is rewritten below.
        const state = await readStateLedger(paths);
        const coloring = splitColoringOf(state, uid);
        if ((old.status ?? 'todo') === 'completed') {
          throw nodeStartedError(
            paths.ideasJson,
            uid,
            title,
            'is already delivered (status=completed); ',
          );
        }
        if (coloring.holding.length > 0) {
          throw nodeStartedError(
            paths.stateJson,
            uid,
            title,
            `is held by cycle ${JSON.stringify(coloring.holding)} right now: it is work in hand, and `,
          );
        }
        if (coloring.walked.length > 0) {
          throw nodeStartedError(
            paths.stateJson,
            uid,
            title,
            `has already been walked in cycle ${JSON.stringify(coloring.walked)}'s path; `,
          );
        }

        // The batch is shaped and every row judged before anything is inserted: a bad row refuses the
        // call with the graph and the line account untouched.
        const status: NodeStatus = (old.status ?? 'todo') === 'shelved' ? 'shelved' : 'todo';
        const { prepared, byRef } = shapeBatchRows(nodes, rows, nowMicro(), status);
        // A row may name the graph's own ids as dependencies, but not the node that is leaving: that
        // node's upstreams are the entries' inheritance, not a dependency anybody may write down.
        for (const row of prepared) {
          for (const dep of normalizeWordList(row.dependsOn)) {
            if (byRef.has(dep)) continue;
            if (resolveNodeKey(dep, nodes) === uid) {
              throw new Error(
                `row ${row.at}: depends_on names the node being split (${uid}); ` +
                  "its upstream dependencies pass to the subgraph's entry nodes",
              );
            }
          }
        }

        // The seam, read off the old record before it leaves the table: what it waited on and who
        // waits on it (the graph layer's one reverse adjacency). A dangling upstream is not inherited
        // (an edge to nothing was no edge).
        const upstream = [...(old.dependencies ?? [])].filter((dep) => ownsKey(nodes, dep));
        const downstream = [...(graphTables(nodes).rev[uid] ?? [])];

        // The batch's two ends: a row no other row names is an exit (a row without a `ref` can be named
        // by nobody, so it is an exit too), and a row waiting on no other row is an entry.
        const namedByOther = new Set<string>();
        for (const row of prepared) {
          for (const dep of normalizeWordList(row.dependsOn)) {
            const named = byRef.get(dep);
            if (named !== undefined) namedByOther.add(named);
          }
        }
        const entries = prepared.filter((row) =>
          normalizeWordList(row.dependsOn).every((dep) => !byRef.has(dep)),
        );
        const exits = prepared.filter((row) => !namedByOther.has(row.uid));

        // The replacement, wired entirely in memory: the old node leaves, the batch arrives, every
        // dependent waits on every exit instead, every entry takes the upstreams over, and the batch's
        // own edges are wired last (a ref of this batch first, then the graph's ids, as `addMany` reads).
        delete nodes[uid];
        for (const row of prepared) nodes[row.uid] = row.node;
        for (const dependent of downstream) {
          const deps = nodes[dependent]!.dependencies ?? (nodes[dependent]!.dependencies = []);
          const at = deps.indexOf(uid);
          if (at >= 0) deps.splice(at, 1);
          for (const exit of exits) linkOnce(nodes, dependent, exit.uid);
        }
        for (const entry of entries) {
          for (const dep of upstream) linkOnce(nodes, entry.uid, dep);
        }
        for (const row of prepared) {
          for (const dep of normalizeWordList(row.dependsOn)) {
            linkOnce(nodes, row.uid, byRef.get(dep) ?? resolveNodeId(dep, nodes));
          }
        }
        // One whole-graph check, now that the seam is complete: an edge-level one would judge a graph
        // that is half rewired, and a cycle that only the whole seam makes visible is exactly the one
        // this check is here for.
        const [hasCycle, cyclePath] = detectCycle(adjacency(nodes));
        if (hasCycle) throw new Error(`cycle detected: ${cyclePath.join(' → ')}`);

        // Only now does anything land: the batch's directories, then the two records as one transaction —
        // the graph write, then the lines that colored the old node in color the batch in instead (in
        // place, keeping the order they had). The graph lands first, so nobody is ever pointed at a node
        // that is not on the table; a second write that fails puts both records back by byte and takes the
        // directories this round set up away with it (the round's directory listing is taken before its
        // body runs). The old node's directory and session file go only once both records are on disk —
        // the same departure `dag rm` gives a node.
        let cycles: string[] = [];
        await recordTransaction(
          {
            files: [paths.ideasJson, paths.stateJson],
            dirs: [paths.nodesDir],
            discard: (id) => discardNodeArtifacts(paths, id),
          },
          async () => {
            for (const row of prepared) mkdirSync(nodeDir(paths, row.uid), { recursive: true });
            await writeIdeas(ledger);
            cycles = swapColoredNode(state, uid, prepared.map((row) => row.uid));
            if (cycles.length > 0) await writeStateLedger(paths, state);
          },
        );
        await rmDirWithRetry(nodeDir(paths, uid));
        await unlinkWithRetry(sessionNotePath(paths, uid));
        // The session this batch was born in is noted per node, best effort (`noteSessionBestEffort`).
        await noteSessionBestEffort(root, prepared.map((row) => row.uid));

        return {
          replaced: uid,
          replaced_title: title,
          nodes: prepared.map((row) => ({
            ...row.node,
            id: row.uid,
            ...(row.ref === undefined ? {} : { ref: row.ref }),
          })),
          entries: entries.map((row) => row.uid),
          exits: exits.map((row) => row.uid),
          upstream,
          downstream,
          cycles,
        };
      });
    },

    async remove(id: string, options: DagRemoveOptions = {}): Promise<void> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const uid = resolveNodeId(id, nodes);
        const dependents = (graphTables(nodes).rev[uid] ?? []).map(
          (nid) => [nid, nodes[nid]?.title ?? ''] as const,
        );
        if (dependents.length > 0 && options.force !== true) {
          const lines = dependents.map(([nid, title]) => `  ${nid}  ${title}`);
          throw new Error(
            'the following nodes depend on this node:\n' +
              `${lines.join('\n')}\n` +
              'Use --force to remove anyway.',
          );
        }
        // The lines are read under this same lock: the node leaving the table leaves the subgraph and the
        // roster of every line that colored or held it, and the `path` steps that named it go with them —
        // a step pointing at a node the graph no longer has is a reference to nothing. A record that cannot
        // be read refuses the whole call here, before a byte moves: taking it out of the subgraphs is part
        // of taking the node away, and a node removed with its lines still naming it is a dangling record
        // `doctor` would go on reporting.
        const state = await readStateLedger(paths);
        for (const node of Object.values(nodes)) {
          const deps = node.dependencies ?? [];
          const at = deps.indexOf(uid);
          if (at >= 0) deps.splice(at, 1);
        }
        delete nodes[uid];
        // The two records land as one transaction, under the same lock: the graph first, then the line
        // account (the ids out of every subgraph, roster and path). A second write that fails puts both
        // back by byte, so the node is never removed from one record and left standing in the other. The
        // node's own directory and session file are not records — they go only once both writes are done.
        await recordTransaction(
          { files: [paths.ideasJson, paths.stateJson] },
          async () => {
            await writeIdeas(ledger);
            const cycles = dropNodeFromCycles(state, uid);
            if (cycles.length > 0) await writeStateLedger(paths, state);
          },
        );
        await rmDirWithRetry(nodeDir(paths, uid));
        // The node's session file goes with the node: a record that is gone with a session still pointing at it left behind is a dead signpost.
        await unlinkWithRetry(sessionNotePath(paths, uid));
      });
    },

    async update(id: string, patch: DagUpdateInput): Promise<NodeRecord> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const node = nodes[resolveNodeId(id, nodes)]!;
        let changed = false;
        if (patch.title !== undefined) {
          node.title = patch.title;
          changed = true;
        }
        if (patch.mode !== undefined) {
          node.mode = patch.mode;
          changed = true;
        }
        if (patch.weight !== undefined) {
          // Writing standard back takes the key off: only light lands in the record, and a missing key is standard.
          if (patch.weight === 'light') node.weight = 'light';
          else delete node.weight;
          changed = true;
        }
        if (changed) {
          node.updated_at = nowMicro();
          await writeIdeas(ledger);
        }
        return node;
      });
    },

    /**
     * Add dependency edges. One graph write covers the whole call: every dependency is resolved first,
     * so a spelling the graph does not hold refuses before an edge is touched, and an array lands all
     * its edges or none of them. An existing edge is a no-op, but the timestamp is touched and the
     * record is written just the same.
     */
    async link(id: string, dependsOn: string | readonly string[]): Promise<void> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const uid = resolveNodeId(id, nodes);
        const spellings = typeof dependsOn === 'string' ? [dependsOn] : [...dependsOn];
        const deps = spellings.map((spelling) => resolveNodeId(spelling, nodes));
        for (const dep of deps) tryAddDependency(nodes, uid, dep);
        nodes[uid]!.updated_at = nowMicro();
        await writeIdeas(ledger);
      });
    },

    async unlink(id: string, dependency: string): Promise<void> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const uid = resolveNodeId(id, nodes);
        const node = nodes[uid]!;
        const deps = node.dependencies ?? [];
        // The one prefix reading of the edge list (`uniqueKeyOf` — the graph layer's one reading, the
        // same verdict `resolveNodeKey` gives an id spelling): the full id first, then a prefix that
        // names exactly one edge; several refuse. When neither names an edge, the id is confirmed as
        // a node on the graph (otherwise it is a typo and stops the call), and with that confirmed
        // there is nothing to do, so nothing is written.
        const target = uniqueKeyOf(dependency, deps, 'dependencies');
        if (target === null) {
          resolveNodeId(dependency, nodes);
        } else {
          deps.splice(deps.indexOf(target), 1);
          node.updated_at = nowMicro();
          await writeIdeas(ledger);
        }
      });
    },

    async setStatus(id: string, status: NodeStatus): Promise<NodeRecord> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const node = nodes[resolveNodeId(id, nodes)]!;
        if (!VALID_STATUSES.includes(status)) {
          throw new Error(
            `invalid status "${String(status)}". Valid: ${[...VALID_STATUSES].sort().join(', ')}`,
          );
        }
        node.status = status;
        node.updated_at = nowMicro();
        // The completion timestamp is a fact of the node itself: landing completed writes it down, leaving takes it off.
        if (status === 'completed') node.completed_at = node.updated_at;
        else delete node.completed_at;
        await writeIdeas(ledger);
        return node;
      });
    },

    async approve(id: string, at?: MicroTimestamp): Promise<NodeRecord> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const uid = resolveNodeId(id, nodes);
        const node = nodes[uid]!;
        const delivered = node.status === 'completed' || node.completed_at !== undefined;
        if (!delivered) {
          const title = node.title ?? '';
          throw new Error(
            `node ${uid}${title ? ` (${title})` : ''} has not been delivered yet ` +
              `(status=${node.status ?? 'todo'}, and no completion moment): there is nothing ` +
              'here to approve. What an approval is about is a delivery, and that is what ' +
              'closing out the round which delivered it writes down.',
          );
        }
        // The approval is written as given (now by default), and the approval timestamp moves together with updated_at: the record changed.
        const moment = at ?? nowMicro();
        node.approved_at = moment;
        node.updated_at = moment;
        await writeIdeas(ledger);
        return node;
      });
    },

    async revive(id: string): Promise<NodeRecord> {
      return mutate(async (ledger) => {
        const { nodes } = ledger;
        const node = nodes[resolveNodeId(id, nodes)]!;
        const status = node.status;
        if (status !== 'shelved') {
          throw new Error(
            `node is not shelved (status=${JSON.stringify(status ?? null)}); ` +
              'use "status <id> todo" to change it',
          );
        }
        node.status = 'todo';
        node.updated_at = nowMicro();
        await writeIdeas(ledger);
        return node;
      });
    },

    async get(id: string): Promise<NodeRecord | null> {
      const { nodes } = await readNodeTable(paths);
      // The one id reading of the table (`nodeFromTable` — `resolveNodeKey` underneath, an absence
      // folded to `null`, a spelling naming several still refusing), shared with the callers that
      // bring their own already-read table.
      return nodeFromTable(nodes, id);
    },

    /**
     * One node's detail: the record plus what only the graph can answer. Read-only, like `get`: no lock,
     * no init gate, and a record that is not on the graph stops on the spot.
     *
     * The two readings (urgency, importance) are computed on the unfinished subgraph — the same
     * algorithm `list` uses, never a second copy — and a shelved node is not ranked, so both read 0.
     * A dependency the graph no longer holds still shows up: it reads `(unknown)`, and it counts as
     * delivered for `ready` (the one readiness rule of the graph layer).
     *
     * The session lists come from this machine's note file, read through the one session-note reading:
     * the key is absent when both lists are empty, so "a key that is not here was never written" holds.
     */
    async info(id: string, options: DagInfoOptions = {}): Promise<DagInfo> {
      const verbose = options.verbose === true;
      const { nodes } = await readNodeTable(paths);
      const uid = resolveNodeId(id, nodes);
      const node = nodes[uid]!;
      const assigned = assignedNodeIds(await readStateLedger(paths));

      // Upstream: the edges this node's own record names, in the order the record has them. A dependency
      // the graph no longer holds reads (unknown) — the same two defaults the read side always gives.
      const dependsOn: DagInfoEdge[] = [];
      for (const depId of node.dependencies ?? []) {
        const dep = nodes[depId];
        const edge: DagInfoEdge = { id: depId, title: dep?.title ?? '(unknown)' };
        if (verbose) edge.status = dep?.status ?? '(unknown)';
        dependsOn.push(edge);
      }

      // Downstream: every node on the graph whose record names this one, in table order — the graph
      // layer's one reverse adjacency, taken once here and handed to the ranking below as well: the
      // two readings are built from the same pair of tables instead of turning the graph inside out
      // twice.
      const tables = graphTables(nodes);
      const dependedBy: DagInfoEdge[] = [];
      for (const otherId of tables.rev[uid] ?? []) {
        const other = nodes[otherId]!;
        const edge: DagInfoEdge = { id: otherId, title: other.title ?? '' };
        if (verbose) edge.status = other.status ?? '';
        dependedBy.push(edge);
      }

      const scores = rankScores(nodes, tables);
      const blocked = (node.status ?? 'todo') === 'shelved';

      const info: DagInfo = {
        id: uid,
        title: node.title ?? '',
        // The read side's own default: a record that says nothing reads `todo` (as `api.md` states),
        // exactly as readiness below already reads an absent status as todo.
        status: node.status ?? 'todo',
        mode: node.mode ?? DEFAULT_MODE,
        depends_on: dependsOn,
        depended_by: dependedBy,
        ready: nodeReady(uid, nodes),
        urgency_level: blocked ? 0 : (scores.urgency[uid] ?? 0),
        importance_score: blocked ? 0 : (scores.importance[uid] ?? 0),
      };
      if (weightOf(node) === 'light') info.weight = 'light';
      if (verbose) {
        // The two timestamps keep their cells under `verbose` even when the record wrote none: the
        // read side's own default is the empty string, so the shape does not depend on the writer.
        info.created_at = node.created_at ?? '';
        info.updated_at = node.updated_at ?? '';
      }
      // The session note is read off the record itself: the host column is this engine's own host,
      // and there is no machine layer to consult for it.
      const note = await readSessionNote(root, uid);
      if (note.discussion.length > 0 || note.run.length > 0) {
        info.sessions = { discussion: note.discussion, run: note.run };
      }
      if (node.completed_at !== undefined) info.completed_at = node.completed_at;
      if (node.approved_at !== undefined) info.approved_at = node.approved_at;
      // The ownership reading: the line layer's one judgement (`cycles.unassignedNode`: unfinished,
      // and no line colors it in or holds it) — the same one `list` asks, named here so a query says
      // it as plainly as the listing does.
      if (unassignedNode(uid, node, assigned)) info.unassigned = true;
      return info;
    },

    async context(id: string): Promise<NodeContext> {
      const { nodes } = await readNodeTable(paths);
      const uid = resolveNodeId(id, nodes);
      const node = nodes[uid]!;
      // The one pair of tables (the graph layer's `graphTables`), not a reverse table rebuilt inline.
      const { rev } = graphTables(nodes);

      // Upstream follows dependency edges, downstream follows reverse edges, one breadth-first pass each; a missing node enters the list as (unknown).
      const upstream: NodeContextEntry[] = [];
      const visitedUp = new Set<string>([uid]);
      const upQueue: Array<[string, number]> = (node.dependencies ?? []).map((dep) => [dep, 1]);
      while (upQueue.length > 0) {
        const [depId, depth] = upQueue.shift()!;
        if (visitedUp.has(depId)) continue;
        visitedUp.add(depId);
        const depNode = nodes[depId];
        upstream.push({
          id: depId,
          title: depNode?.title ?? '(unknown)',
          status: depNode?.status ?? '(unknown)',
          depth,
        });
        for (const grand of depNode?.dependencies ?? []) {
          if (!visitedUp.has(grand)) upQueue.push([grand, depth + 1]);
        }
      }

      const downstream: NodeContextEntry[] = [];
      const visitedDown = new Set<string>([uid]);
      const downQueue: Array<[string, number]> = (rev[uid] ?? []).map((did) => [did, 1]);
      while (downQueue.length > 0) {
        const [did, depth] = downQueue.shift()!;
        if (visitedDown.has(did)) continue;
        visitedDown.add(did);
        const dependent = nodes[did];
        downstream.push({
          id: did,
          title: dependent?.title ?? '(unknown)',
          status: dependent?.status ?? '(unknown)',
          depth,
        });
        for (const grand of rev[did] ?? []) {
          if (!visitedDown.has(grand)) downQueue.push([grand, depth + 1]);
        }
      }

      return { id: uid, title: node.title ?? '', status: node.status, upstream, downstream };
    },

    async search(query: string, options: DagSearchOptions = {}): Promise<DagSearchHit[]> {
      const { nodes } = await readNodeTable(paths);
      const selected: NodeMap = options.activeOnly === true
        ? Object.fromEntries(
            Object.entries(nodes).filter(([, node]) => node.status !== 'completed'),
          )
        : nodes;
      let pattern: RegExp;
      try {
        pattern = new RegExp(query, 'i');
      } catch (error) {
        throw new Error(`invalid regex: ${messageOf(error)}`);
      }
      const deep = options.verbose === true;

      // The default tier is the read a title search has always been: the record's cells matched in
      // memory, and no file under the node directories is opened — the deep option cannot carry that
      // away. The deep tier reads each candidate's spec.md (the spelling comes from paths alone) and
      // says which cell matched; a candidate with no readable spec.md is skipped, not an error. Both
      // tiers walk the table in its own order, and the limit caps the same list the same way.
      const hits: DagSearchHit[] = [];
      for (const [uid, node] of Object.entries(selected)) {
        const cells = {
          id: uid,
          title: node.title ?? '',
          status: node.status,
          ready: nodeReady(uid, nodes),
        };
        if (pattern.test(cells.title)) {
          hits.push(deep ? { ...cells, match: 'title' } : cells);
          continue;
        }
        if (!deep) continue;
        const body = await readSpecText(specPathOf(paths, uid));
        if (body === null || !pattern.test(body)) continue;
        hits.push({ ...cells, match: 'spec', snippet: specSnippetOf(pattern, body) });
      }
      const limit = options.limit ?? 5;
      return limit > 0 ? hits.slice(0, limit) : hits;
    },

    async list(filter: DagListFilter = {}): Promise<NodeSummary[]> {
      const { nodes } = await readNodeTable(paths);
      const assigned = assignedNodeIds(await readStateLedger(paths));

      // The accumulator is an own-key table like the one reading's (`Object.create(null)`): a node
      // whose id spells `__proto__` would otherwise be assigned onto this object's prototype instead
      // of becoming an own key, and `Object.entries` below would leave that node out of the listing
      // while every other verb on the graph reads it as a node.
      const selected: NodeMap = Object.create(null) as NodeMap;
      for (const [uid, node] of Object.entries(nodes)) {
        if (filter.status === undefined || filter.status.includes(node.status)) {
          selected[uid] = node;
        }
      }

      // The two scores are computed only on the unfinished subgraph (completed nodes sink), through
      // the graph layer's one ranking; filtering only drops rows, it does not change what the
      // ordering is computed on.
      const scores = rankScores(nodes);

      const rows: NodeSummary[] = [];
      for (const [uid, node] of Object.entries(selected)) {
        const status = node.status;
        const blocked = status === 'shelved';
        const entry: NodeSummary = {
          id: uid,
          title: node.title ?? '',
          status,
          mode: node.mode ?? DEFAULT_MODE,
          ready: nodeReady(uid, nodes),
        };
        // The same ownership judgement `info` asks (the line layer's one reading): unfinished and
        // claimed by no line. `status` above stays the raw cell the row prints; the judgement
        // normalizes an absent one to `todo` itself.
        if (unassignedNode(uid, node, assigned)) entry.unassigned = true;
        if (weightOf(node) === 'light') entry.weight = 'light';
        if (status !== 'completed' && !blocked) {
          entry.urgency_level = scores.urgency[uid] ?? 0;
          entry.importance_score = scores.importance[uid] ?? 0;
        }
        rows.push(entry);
      }

      const filtered = rows
        .filter((entry) => filter.ready !== true || entry.ready);

      // The Eisenhower reading: importance first, urgency after; the ones with no score (completed
      // and shelved) sink. The ordering itself is the graph layer's own, run over the cells the rows
      // carry, so a row that emits no score ties at 0.
      const orderScores: Pick<RankScores, 'urgency' | 'importance'> = {
        urgency: Object.create(null) as Record<string, number>,
        importance: Object.create(null) as Record<string, number>,
      };
      for (const entry of filtered) {
        orderScores.urgency[entry.id] = entry.urgency_level ?? 0;
        orderScores.importance[entry.id] = entry.importance_score ?? 0;
      }
      const byId = new Map(filtered.map((entry) => [entry.id, entry]));
      const ordered = eisenhowerOrder(filtered.map((entry) => entry.id), orderScores).map(
        (id) => byId.get(id)!,
      );

      const limit = filter.limit ?? 0;
      return limit > 0 ? ordered.slice(0, limit) : ordered;
    },

    async specPath(id: string): Promise<string> {
      const { nodes } = await readNodeTable(paths);
      const uid = resolveNodeId(id, nodes);
      return specPathOf(paths, uid);
    },

    async validate(): Promise<DagValidationReport> {
      const { nodes } = await readNodeTable(paths);
      const total = Object.keys(nodes).length;
      // The pair of tables the whole check reads off, built once — the same construction `info`
      // asks — instead of a reverse table rebuilt inline per question.
      const tables = graphTables(nodes);

      const statusCounts: Record<string, number> = Object.create(null) as Record<string, number>;
      for (const node of Object.values(nodes)) {
        const status = node.status ?? 'unknown';
        statusCounts[status] = (statusCounts[status] ?? 0) + 1;
      }

      const problems: DagValidationProblem[] = [];
      const [hasCycle, cyclePath] = detectCycle(tables.adj);
      if (hasCycle) {
        problems.push({
          kind: 'no_cycles',
          text: `FAIL  check=no_cycles  reason="cycle detected: ${cyclePath.join(' → ')}"  nodes=${total}`,
        });
      }
      const seenEdges = new Set<string>();
      for (const [uid, node] of Object.entries(nodes)) {
        for (const dep of node.dependencies ?? []) {
          if (!ownsKey(nodes, dep)) {
            problems.push({ kind: 'no_dangling', text: `FAIL  check=no_dangling  node=${uid}  references=${dep}` });
          }
          const edge = `${uid}->${dep}`;
          if (seenEdges.has(edge)) {
            problems.push({
              kind: 'no_duplicate_edges',
              text: `FAIL  check=no_duplicate_edges  node=${uid}  references=${dep}`,
            });
          }
          seenEdges.add(edge);
        }
      }

      // Isolated nodes: nodes with no dependencies and no dependents. The scope of the spec asks for them to be
      // detectable explicitly, so the spec governs here; they are only named (the isolated field) and the
      // verdict of ok does not change (the completion criteria report FAIL only for cycles / dangling /
      // duplicate edges).
      const isolated: string[] = [];
      const dependentsOf = tables.rev;
      for (const [uid, node] of Object.entries(nodes)) {
        if ((node.dependencies ?? []).length > 0) continue;
        if ((dependentsOf[uid] ?? []).length === 0) isolated.push(uid);
      }

      const report: DagValidationReport = {
        ok: problems.length === 0,
        total,
        status_counts: statusCounts,
        problems,
      };
      if (isolated.length > 0) report.isolated = isolated;
      return report;
    },
  };
}
