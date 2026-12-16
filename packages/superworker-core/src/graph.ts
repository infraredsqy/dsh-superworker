import { RecordError } from './errors.ts';
import { isJsonObject } from './fs-helpers.ts';
import { readJsonFile } from './jsonio.ts';
import type { RecordPaths } from './paths.ts';
import type { NodeRecord } from './types.ts';

/**
 * Graph algorithms: adjacency, reverse adjacency, reachability, ordering, urgency and importance
 * scores, cycles, readiness. Pure functions, no disk, no locks: the caller hands in the existing
 * node table and gets answers back. Handling of dangling references is included — a dangling
 * dependency does not count as in-degree, is skipped on unreachable paths, and counts as delivered
 * in the readiness decision.
 *
 * The one exception is the reading of that record — `readNodeTable` and the snapshot derived from it —
 * which lives here too: the graph is where the node table lives, so its one reader sits with it, and a
 * caller that wants a snapshot hands it in to the plugin seam instead of the seam reading the record itself.
 */

/** The node table: the `nodes` table of ideas.json, keyed by node id. */
export type NodeMap = Record<string, NodeRecord>;

/**
 * The reading of ideas.json — the record tree's node table — for the whole engine: the graph verbs, the
 * planner, the settings chain, the session book and the line verbs all ask it, so "where the table is,
 * how an entry is recognised, what a bad shape reads as" is written here once.
 *
 * The whole document is handed back (the graph owns only the `nodes` table, every other top-level key is
 * carried back as it was), and the table is normalized in place: a missing or non-table `nodes` is an
 * empty table, and entries that are not node records are dropped. Those cells cannot be read as nodes,
 * and the read side keeps that kind of silence everywhere else — dropping them here is what keeps a
 * hand-edited table from crashing one reader while another looks past it.
 *
 * Two shapes are refused rather than normalized. A document whose top level is not a JSON object (an
 * array, a bare word, a number, `null`) is not a record at all: reading it as an empty graph would hand
 * every reader "there is no node on the graph" from a document that says nothing of the kind — and a
 * verb that acts on that (a line start pinning nothing, a node write over the whole document) would
 * report an absence it never established. So the gate is here, once: every reader meets the same answer,
 * and no reader has a reason to judge the shape a second time.
 *
 * The table is built as a plain own-key table (no prototype to borrow from), so an inherited name
 * (`toString`, `constructor`, `__proto__`) cannot answer as a node through any caller's plain lookup:
 * the one membership test (`ownsKey`) and a bare `nodes[id]` now agree.
 */
export interface NodeTable {
  /** The whole document object of ideas.json: the graph owns only the `nodes` table, and every other top-level key is carried back as it was. */
  data: Record<string, unknown>;
  /** The normalized node table (see the head of `readNodeTable`): own keys only, node records only. */
  nodes: NodeMap;
}

/** Whether one cell of the `nodes` table is a node record: a JSON object (an array or a bare word is not). */
function isNodeRecord(value: unknown): value is NodeRecord {
  return isJsonObject(value);
}

export async function readNodeTable(paths: RecordPaths): Promise<NodeTable> {
  const read = await readJsonFile(paths.ideasJson, 'ideas.json');
  const document = read.kind === 'present' ? read.value : {};
  if (!isJsonObject(document)) {
    throw new RecordError(
      'parse_failure',
      paths.ideasJson,
      'ideas.json is not an object with a nodes table; refusing to read it as a record',
    );
  }
  const data = document as Record<string, unknown>;
  const raw: unknown = data.nodes;
  const nodes = Object.create(null) as NodeMap;
  if (isJsonObject(raw)) {
    for (const [uid, record] of Object.entries(raw as Record<string, unknown>)) {
      if (isNodeRecord(record)) nodes[uid] = record;
    }
  }
  data.nodes = nodes;
  return { data, nodes };
}

/**
 * The node table as one snapshot: the records read once by the caller (absent means an empty graph).
 * The plugin seam takes this shape and never reads ideas.json itself; the reading underneath is the one
 * above, so the seam and the engine cannot disagree about what a bad table reads as.
 */
export async function readGraphSnapshot(paths: RecordPaths): Promise<{ readonly nodes: Readonly<Record<string, NodeRecord>> }> {
  return { nodes: (await readNodeTable(paths)).nodes };
}

// ── word-list cells ──────────────────────────────────────────────────────────
// The graph record's string-list cells — a node's dependencies, a line's subgraph — are the only
// ones, and they share the one normalisation (`normalizeWordList`): the record carries no filter
// vocabulary, and ownership is the line's explicit subgraph.

/** Normalise a list of words: trim each word, drop the empty ones, keep the given order, drop duplicates. */
export function normalizeWordList(raw: Iterable<unknown>): string[] {
  const out: string[] = [];
  for (const item of raw) {
    const word = typeof item === 'string' ? item.trim() : '';
    if (word && !out.includes(word)) out.push(word);
  }
  return out;
}

/** The adjacency table: {node: [the nodes it depends on, ...]}. */
export type Adjacency = Record<string, string[]>;

/**
 * The short spelling of an id: the eight characters the plan, the receipt and a line record cite a
 * node by. The one definition of the width: `words/out`'s printer and the other print faces of the
 * word layer cite this rule rather than slicing an id themselves; the merge driver's own id cells
 * (`ledgermerge/`) are a separate face and still spell their own.
 */
export function short(id: string): string {
  return id.slice(0, 8);
}

/**
 * Whether a keyed table owns this name itself: the node table and the adjacency tables are plain
 * objects, so a membership test that walked the prototype would read `constructor`, `toString`,
 * `__proto__` and their kin as members of a graph that never heard of them — a read would answer
 * from a wider layer under a name the graph has never heard of, and a write would mint an edge to
 * one. The one membership test of the node table and the adjacency tables; the settings chain
 * gates its own tables the same way (`Object.hasOwn` in `config.ts`).
 */
export function ownsKey(table: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.hasOwn(table, key);
}

/**
 * The one unique-prefix reading of a list of names: the name itself first, then a prefix long enough
 * to name exactly one; several matches refuse (no guessing), none answers `null`. The node table's
 * ids read through it (`resolveNodeKey` over the table's keys), and so do one record's dependency
 * edges (`dag.unlink` over the deps list) — the same judgement two faces of the graph used to spell
 * twice, so a prefix cannot get two verdicts. `noun` is what the refusal calls the things matched.
 */
export function uniqueKeyOf(uid: string, keys: readonly string[], noun: string): string | null {
  if (keys.includes(uid)) return uid;
  const matches = keys.filter((key) => key.startsWith(uid));
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    throw new Error(`"${uid}" matches multiple ${noun} (${matches.join(', ')})`);
  }
  return null;
}

/**
 * The key one id spelling names on the node table: a full id is taken as it is, and a prefix long
 * enough to be unique is taken too. A prefix matching several keys is refused (no guessing), and
 * one matching none comes back as `null` — `resolveNodeId` throws that absence, `dag.get` folds it
 * into `null`. The one matching of an id spelling: every verb on the graph that speaks in ids
 * shares it, so one prefix gets the same verdict on every verb. The matching itself is the graph
 * layer's one unique-prefix reading (`uniqueKeyOf`), over the table's own keys.
 */
export function resolveNodeKey(uid: string, nodes: Readonly<Record<string, unknown>>): string | null {
  return uniqueKeyOf(uid, Object.keys(nodes), 'nodes');
}

/** The id spelling resolved all the way: the key `resolveNodeKey` names, refused when it names nothing. */
export function resolveNodeId(uid: string, nodes: Readonly<Record<string, unknown>>): string {
  const key = resolveNodeKey(uid, nodes);
  if (key === null) throw new Error(`node ${uid} not found`);
  return key;
}

export function adjacency(nodes: NodeMap): Adjacency {
  // Own-key table (like the one reading): a node whose id spells `__proto__` has a cell of its own here
  // too, rather than silently setting this object's prototype.
  const adj: Adjacency = Object.create(null) as Adjacency;
  for (const [uid, node] of Object.entries(nodes)) {
    adj[uid] = [...(node.dependencies ?? [])];
  }
  return adj;
}

/** The reverse adjacency table: {node: [the nodes that depend on it, ...]}; edges pointing outside the adjacency table do not enter it. */
export function reverseAdjacency(adj: Adjacency): Adjacency {
  const rev: Adjacency = Object.create(null) as Adjacency;
  for (const uid of Object.keys(adj)) rev[uid] = [];
  for (const [uid, deps] of Object.entries(adj)) {
    for (const dep of deps) {
      if (ownsKey(rev, dep)) rev[dep]!.push(uid);
    }
  }
  return rev;
}

/**
 * The adjacency of one node table together with its reverse: the pair every reading that needs both
 * asks for once. `dag.info` reads a node's dependents off the reverse table and hands the same pair
 * to the ranking, so one graph is turned inside out once instead of once per question.
 */
export interface GraphTables {
  /** {node: [the nodes it depends on, ...]}. */
  readonly adj: Adjacency;
  /** {node: [the nodes that depend on it, ...]}: the same edges read the other way. */
  readonly rev: Adjacency;
  /**
   * The node ids the pair was built from. A pair is only good for the table it was read off; the
   * ranking asks this mark before it trusts a caller's tables, so a pair from another graph cannot
   * silently order this one (`rankScores`).
   */
  readonly nodeIds: ReadonlySet<string>;
}

/** The pair above, built once from one node table. */
export function graphTables(nodes: NodeMap): GraphTables {
  const adj = adjacency(nodes);
  return { adj, rev: reverseAdjacency(adj), nodeIds: new Set(Object.keys(nodes)) };
}

/** Whether the pair above was built from exactly this node table: the same ids, none missing, none extra. */
function tablesDescribe(tables: GraphTables, nodes: NodeMap): boolean {
  const ids = Object.keys(nodes);
  if (ids.length !== tables.nodeIds.size) return false;
  return ids.every((uid) => tables.nodeIds.has(uid));
}

/**
 * The same pair kept to the nodes still in play: a completed node is not ranked, and an edge to one
 * is an edge out of the subgraph. Dropping those keys and those ends in one pass over the whole
 * graph's pair gives what `adjacency` / `reverseAdjacency` would build from that subgraph alone — the
 * order of the dependents included, which is the order they were read in.
 */
function unfinishedTables(tables: GraphTables, nodes: NodeMap): GraphTables {
  const playing = (uid: string): boolean => {
    const node = nodes[uid];
    return node !== undefined && (node.status ?? 'todo') !== 'completed';
  };
  const adj: Adjacency = Object.create(null) as Adjacency;
  for (const [uid, deps] of Object.entries(tables.adj)) {
    if (!playing(uid)) continue;
    adj[uid] = deps.filter((dep) => playing(dep));
  }
  const rev: Adjacency = Object.create(null) as Adjacency;
  for (const [uid, dependents] of Object.entries(tables.rev)) {
    if (!playing(uid)) continue;
    rev[uid] = dependents.filter((dependent) => playing(dependent));
  }
  return { adj, rev, nodeIds: tables.nodeIds };
}

/** Whether start can reach target along dependency edges; if so the path comes back with it (both ends are in the path). */
export function canReach(
  adj: Adjacency,
  start: string,
  target: string,
  visited: Set<string> = new Set(),
): [boolean, string[]] {
  if (start === target) return [true, [target]];
  if (visited.has(start)) return [false, []];
  visited.add(start);
  for (const next of adj[start] ?? []) {
    if (!ownsKey(adj, next)) continue; // a dangling dependency: skip it
    const [found, path] = canReach(adj, next, target, visited);
    if (found) return [true, [start, ...path]];
  }
  return [false, []];
}

/** Kahn topological order: dependencies first, dependents after; nodes left on a cycle are appended at the end in their original order. The reverse table is the caller's when it already holds one (`GraphTables.rev`). */
export function topologicalOrder(adj: Adjacency, rev: Adjacency = reverseAdjacency(adj)): string[] {
  const inDegree: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [uid, deps] of Object.entries(adj)) {
    let count = 0;
    for (const dep of deps) {
      if (ownsKey(adj, dep)) count += 1;
    }
    inDegree[uid] = count;
  }
  const order: string[] = [];
  const queue = Object.keys(inDegree).filter((uid) => inDegree[uid] === 0);
  while (queue.length > 0) {
    const uid = queue.shift()!;
    order.push(uid);
    for (const dependent of rev[uid] ?? []) {
      if (ownsKey(inDegree, dependent)) {
        inDegree[dependent] -= 1;
        if (inDegree[dependent] === 0) queue.push(dependent);
      }
    }
  }
  for (const uid of Object.keys(adj)) {
    if (!order.includes(uid)) order.push(uid);
  }
  return order;
}

/**
 * The urgency score: the fewer unfinished downstream blocks a node has, the more urgent it is.
 * Normalised by the size of the transitive dependency set, so the least urgent node on the graph
 * gets 0.
 */
export function urgencyScores(adj: Adjacency, rev: Adjacency = reverseAdjacency(adj)): Record<string, number> {
  const topo = topologicalOrder(adj, rev);
  const depSet: Record<string, Set<string>> = Object.create(null) as Record<string, Set<string>>;
  for (const uid of topo) {
    const set = new Set<string>([uid]);
    for (const dep of adj[uid] ?? []) {
      // The dep-set table is keyed by node id and owns its keys: a dependency naming an inherited key
      // has no set of its own (the same membership test as the tables above).
      if (!ownsKey(depSet, dep)) continue;
      for (const item of depSet[dep]!) set.add(item);
    }
    depSet[uid] = set;
  }
  const raw: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [uid, set] of Object.entries(depSet)) raw[uid] = -(set.size - 1);
  const values = Object.values(raw);
  if (values.length === 0) return raw;
  const offset = -Math.min(...values);
  const scores: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [uid, value] of Object.entries(raw)) scores[uid] = value + offset;
  return scores;
}

/** The importance score: count the transitive dependents (itself excluded); the more nodes depend on it, the more important it is. */
export function importanceScores(adj: Adjacency, rev: Adjacency = reverseAdjacency(adj)): Record<string, number> {
  const topo = topologicalOrder(adj, rev);
  const dependentSet: Record<string, Set<string>> = Object.create(null) as Record<string, Set<string>>;
  for (const uid of [...topo].reverse()) {
    const set = new Set<string>([uid]);
    for (const dependent of rev[uid] ?? []) {
      // The same membership test as the dep-set table above: an inherited key is no member.
      if (!ownsKey(dependentSet, dependent)) continue;
      for (const item of dependentSet[dependent]!) set.add(item);
    }
    dependentSet[uid] = set;
  }
  const scores: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const [uid, set] of Object.entries(dependentSet)) scores[uid] = set.size - 1;
  return scores;
}

// ── the ordering of the unfinished subgraph ──────────────────────────────────

/** The two readings of the unfinished subgraph (completed nodes are not ranked), computed once for everything that orders by them. */
export interface RankScores {
  readonly urgency: Record<string, number>;
  readonly importance: Record<string, number>;
  /**
   * Where the tables came from: `given` when the caller's pair described the table in hand, `rebuilt`
   * when it did not and the pair was built from `nodes` instead. The named reading of "the tables
   * handed in were not this graph's".
   */
  readonly tablesFrom: 'given' | 'rebuilt';
}

/**
 * Read urgency and importance off the unfinished subgraph: the one place either score is computed.
 * `tables` is the graph's own pair when the caller already read it (`dag.info` reads one node's
 * dependents off the same tables); left out, the pair is built from the table in hand.
 *
 * A pair carries the ids it was built from (`GraphTables.nodeIds`), and a pair describing another
 * table is refused rather than trusted: ranking this graph by another graph's edges would order it
 * silently wrong. The ranking falls back to a pair built from `nodes` and says so through
 * `tablesFrom`.
 */
export function rankScores(nodes: NodeMap, tables: GraphTables = graphTables(nodes)): RankScores {
  const fromGiven = tablesDescribe(tables, nodes);
  const { adj, rev } = unfinishedTables(fromGiven ? tables : graphTables(nodes), nodes);
  return {
    urgency: urgencyScores(adj, rev),
    importance: importanceScores(adj, rev),
    tablesFrom: fromGiven ? 'given' : 'rebuilt',
  };
}

/**
 * The Eisenhower ordering of a set of ids: importance first, urgency after. An id with no score
 * (completed, shelved, or absent from the table) counts as 0, and ties keep the order the ids came
 * in — `Array.prototype.sort` is stable. The one ordering rule of the graph layer: `dag.list`,
 * `dag.info` and a line's ranking all read from here.
 */
export function eisenhowerOrder(ids: readonly string[], scores: Pick<RankScores, 'urgency' | 'importance'>): string[] {
  const order = [...ids];
  order.sort(
    (a, b) =>
      (scores.importance[b] ?? 0) - (scores.importance[a] ?? 0) ||
      (scores.urgency[b] ?? 0) - (scores.urgency[a] ?? 0),
  );
  return order;
}

// ── ready ────────────────────────────────────────────────────────────────────

/**
 * The one reading of ready: **the node itself is todo** (an absent status reads todo, as `api.md`
 * says; only a node that left todo is out of the game), **every dependency is delivered** (a
 * dangling dependency counts as delivered — that is what `validate` should name, and it must not
 * stall the whole line), and — when the caller names the closing moment — a node in
 * `assumeCompleted` reads as already delivered.
 *
 * `assumeCompleted` is the closing reading: the node being closed has not been written back to its
 * status yet, so counting it delivered is what shows the downstream it just unlocked; the same set
 * also drops the closing node itself from the ready set. The criterion is not copied anywhere else:
 * `dag.list` / `dag.search` / `dag.info`, a line's ranking and the planner all call this.
 */
export function nodeReady(uid: string, allNodes: NodeMap, options: ReadyOptions = {}): boolean {
  const assumed = options.assumeCompleted;
  if (assumed !== undefined && assumed.has(uid)) return false;
  const node = allNodes[uid];
  if (node === undefined) return false;
  if ((node.status ?? 'todo') !== 'todo') return false;
  for (const dep of node.dependencies ?? []) {
    if (!ownsKey(allNodes, dep)) continue; // a dangling dependency: delivered
    if (assumed !== undefined && assumed.has(dep)) continue;
    if ((allNodes[dep]!.status ?? 'todo') !== 'completed') return false;
  }
  return true;
}

/** The reading of ready a caller may narrow: the nodes of the closing moment, which count as delivered. */
export interface ReadyOptions {
  readonly assumeCompleted?: ReadonlySet<string>;
}

/** Three-colour DFS for cycles; on finding one it returns (true, cycle path), whose ends are the same node. */
export function detectCycle(adj: Adjacency): [boolean, string[]] {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const colour: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const uid of Object.keys(adj)) colour[uid] = WHITE;
  const parent: Record<string, string> = Object.create(null) as Record<string, string>;
  const outPath: string[] = [];

  const visit = (uid: string): boolean => {
    colour[uid] = GRAY;
    for (const next of adj[uid] ?? []) {
      if (!(next in colour)) continue;
      if (colour[next] === GRAY) {
        const path: string[] = [next];
        let current: string | undefined = uid;
        while (current !== next && current !== undefined) {
          path.push(current);
          current = parent[current];
        }
        path.push(next);
        path.reverse();
        outPath.push(...path);
        return true;
      }
      if (colour[next] === WHITE) {
        parent[next] = uid;
        if (visit(next)) return true;
      }
    }
    colour[uid] = BLACK;
    return false;
  };

  for (const uid of Object.keys(adj)) {
    if (colour[uid] === WHITE && visit(uid)) return [true, outPath];
  }
  return [false, []];
}
