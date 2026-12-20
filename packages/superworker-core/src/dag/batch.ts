import { mkdirSync } from 'node:fs';
import { nowMicro } from '../clock.ts';
import {
  specsFor,
  validateNodeConfigEntries,
  type ConfigValue,
  type DeclaredKnobSource,
} from '../config.ts';
import {
  colorNodesInto,
  cycleRecordOrRefuse,
  readStateLedger,
  splitColoringOf,
  swapColoredNode,
  writeStateLedger,
} from '../cycles.ts';
import { rmDirWithRetry, unlinkWithRetry } from '../fs-helpers.ts';
import {
  adjacency,
  detectCycle,
  graphTables,
  normalizeWordList,
  ownsKey,
  resolveNodeId,
  resolveNodeKey,
} from '../graph.ts';
import { atomicWriteJson, recordTransaction } from '../jsonio.ts';
import type {
  AddedNode,
  DagAddManyOptions,
  DagAddManyRow,
  DagNamespace,
  DagSplitReading,
} from '../ledger.ts';
import { nodeConfigPath, nodeDir, sessionNotePath, type RecordPaths } from '../paths.ts';
import type { NodeStatus } from '../types.ts';
import type { DagCore } from './core.ts';
import {
  discardNodeArtifacts,
  linkOnce,
  nodeStartedError,
  noteSessionBestEffort,
  shapeBatchRows,
  tryAddDependency,
  type ShapedRow,
} from './shared.ts';

type BatchVerbs = Pick<DagNamespace, 'addMany' | 'split'>;

/**
 * Validate every row's optional `config` object against the merged knob registry (built-ins +
 * currently loaded plugins) before anything touches disk. Returns a map of `uid -> normalized config`
 * for rows with at least one config key.
 */
async function validateBatchConfigs(
  root: string,
  paths: RecordPaths,
  prepared: readonly ShapedRow[],
  knobSource: DeclaredKnobSource,
): Promise<Map<string, Record<string, ConfigValue>>> {
  const out = new Map<string, Record<string, ConfigValue>>();
  if (!prepared.some((row) => row.config !== undefined)) return out;
  const specs = await specsFor(root, knobSource);
  for (const row of prepared) {
    if (row.config === undefined) continue;
    // The location a refusal names is the file the entries are bound for — this row's own node
    // config — never the project layer's `config.json`, which has nothing to do with a batch row
    // whose `config` object holds a typo.
    const normalized = validateNodeConfigEntries(nodeConfigPath(paths, row.uid), row.config, specs, row.at);
    if (Object.keys(normalized).length > 0) out.set(row.uid, normalized);
  }
  return out;
}

/** The batch verbs: `addMany` (one graph write for a whole batch) and `split` (replace one unstarted node with a whole subgraph). */
export function dagBatchVerbs(core: DagCore, knobSource: DeclaredKnobSource = {}): BatchVerbs {
  const { paths } = core;

  return {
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
      return core.mutate(async (ledger) => {
        const { nodes } = ledger;
        const { prepared, byRef } = shapeBatchRows(nodes, rows, nowMicro(), 'todo');
        const validatedConfigs = await validateBatchConfigs(core.root, paths, prepared, knobSource);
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
            for (const row of prepared) {
              mkdirSync(nodeDir(paths, row.uid), { recursive: true });
              const nodeConfig = validatedConfigs.get(row.uid);
              if (nodeConfig !== undefined) {
                await atomicWriteJson(nodeConfigPath(paths, row.uid), nodeConfig);
              }
            }
            await core.writeIdeas(ledger);
            // The line account's write, under this same lock and after the graph's: the batch colors
            // into the line that was resolved above, in row order.
            if (state !== null) {
              colorNodesInto(paths, state, options.cycle!, prepared.map((row) => row.uid));
              await writeStateLedger(paths, state);
            }
          },
        );
        // The session these nodes were born in is noted per node, best effort (`noteSessionBestEffort`).
        await noteSessionBestEffort(core.root, prepared.map((row) => row.uid));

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
      return core.mutate(async (ledger) => {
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
        const validatedConfigs = await validateBatchConfigs(core.root, paths, prepared, knobSource);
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
            for (const row of prepared) {
              mkdirSync(nodeDir(paths, row.uid), { recursive: true });
              const nodeConfig = validatedConfigs.get(row.uid);
              if (nodeConfig !== undefined) {
                await atomicWriteJson(nodeConfigPath(paths, row.uid), nodeConfig);
              }
            }
            await core.writeIdeas(ledger);
            cycles = swapColoredNode(state, uid, prepared.map((row) => row.uid));
            if (cycles.length > 0) await writeStateLedger(paths, state);
          },
        );
        await rmDirWithRetry(nodeDir(paths, uid));
        await unlinkWithRetry(sessionNotePath(paths, uid));
        // The session this batch was born in is noted per node, best effort (`noteSessionBestEffort`).
        await noteSessionBestEffort(core.root, prepared.map((row) => row.uid));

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
  };
}
