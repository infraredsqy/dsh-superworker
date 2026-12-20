import { assignedNodeIds, readStateLedger, unassignedNode } from '../cycles.ts';
import { messageOf } from '../fs-helpers.ts';
import {
  detectCycle,
  eisenhowerOrder,
  graphTables,
  nodeReady,
  ownsKey,
  rankScores,
  readNodeTable,
  resolveNodeId,
  type NodeMap,
  type RankScores,
} from '../graph.ts';
import type {
  DagInfo,
  DagInfoEdge,
  DagInfoOptions,
  DagListFilter,
  DagNamespace,
  DagSearchHit,
  DagSearchOptions,
  DagValidationProblem,
  DagValidationReport,
  NodeContext,
  NodeContextEntry,
  NodeSummary,
} from '../ledger.ts';
import { readSessionNote } from '../sessions.ts';
import type { NodeRecord } from '../types.ts';
import type { DagCore } from './core.ts';
import {
  DEFAULT_MODE,
  nodeFromTable,
  readSpecText,
  specPathOf,
  specSnippetOf,
  weightOf,
} from './shared.ts';

type ReadVerbs = Pick<
  DagNamespace,
  'get' | 'info' | 'context' | 'search' | 'list' | 'specPath' | 'validate'
>;

/** The read-side graph verbs: one node's record and detail, its context, search, listing, spec paths and whole-graph validation. */
export function dagReadVerbs(core: DagCore): ReadVerbs {
  const { paths } = core;

  return {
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
      // The session note is read off the record itself: each entry preserves its recorded host
      // (defaulting to 'dsh' for legacy records), and there is no machine layer to consult for it.
      const note = await readSessionNote(core.root, uid);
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
