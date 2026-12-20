import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { nowMicro } from '../clock.ts';
import { dropNodeFromCycles, readStateLedger, writeStateLedger } from '../cycles.ts';
import { rmDirWithRetry, unlinkWithRetry } from '../fs-helpers.ts';
import { graphTables, normalizeWordList, ownsKey, resolveNodeId, uniqueKeyOf } from '../graph.ts';
import { recordTransaction } from '../jsonio.ts';
import type {
  AddedNode,
  DagAddInput,
  DagNamespace,
  DagRemoveOptions,
  DagUpdateInput,
} from '../ledger.ts';
import { nodeDir, sessionNotePath } from '../paths.ts';
import type { MicroTimestamp, NodeRecord, NodeStatus } from '../types.ts';
import type { DagCore } from './core.ts';
import { DEFAULT_MODE, VALID_STATUSES, newNodeRecord, noteSessionBestEffort, tryAddDependency } from './shared.ts';

type WriteVerbs = Pick<
  DagNamespace,
  'add' | 'remove' | 'update' | 'link' | 'unlink' | 'setStatus' | 'approve' | 'revive'
>;

/** The single-node graph write verbs: `add`, `remove`, `update`, edge writes, status, approval and reviving. */
export function dagWriteVerbs(core: DagCore): WriteVerbs {
  const { paths } = core;

  return {
    async add(input: DagAddInput): Promise<AddedNode> {
      return core.mutate(async (ledger) => {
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

        // Every dependency is resolved before anything touches the disk: a spelling the graph does
        // not hold (or an edge that would close a cycle — impossible here, the new node has no
        // dependents yet, but the check is kept all the same) refuses here, while the record this
        // write would land is still only in memory. The rollback that rewrote an ideas.json this
        // call had never written — a restore of identical bytes that would swallow this very
        // refusal if it failed — and the orphan directory a crash mid-write could leave behind
        // are both gone with that ordering: not one byte moves before the last dependency is known.
        for (const dep of normalizeWordList(input.depends_on ?? [])) {
          if (!ownsKey(nodes, dep)) throw new Error(`dependency ${dep} not found`);
          tryAddDependency(nodes, uid, dep);
        }

        // Only now does anything land: the node directory first (add sets it up; spec.md is left
        // for the one who writes the requirements, so a missing file says "nothing written yet"
        // and an empty one never has to stand in for it), then the record.
        mkdirSync(nodeDir(paths, uid), { recursive: true });
        await core.writeIdeas(ledger);
        // The session this node was born in is noted here, after the graph write: a call the
        // dependency check refused never reaches it, so a refused add leaves no note behind.
        // Best effort, as every note write is (`noteSessionBestEffort`).
        await noteSessionBestEffort(core.root, [uid]);
        // The on-disk record does not carry an id (it is the key of the node table); the one handed back does, so the caller can go on with it.
        return { ...node, id: uid };
      });
    },

    async remove(id: string, options: DagRemoveOptions = {}): Promise<void> {
      return core.mutate(async (ledger) => {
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
            await core.writeIdeas(ledger);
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
      return core.mutate(async (ledger) => {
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
          await core.writeIdeas(ledger);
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
      return core.mutate(async (ledger) => {
        const { nodes } = ledger;
        const uid = resolveNodeId(id, nodes);
        const spellings = typeof dependsOn === 'string' ? [dependsOn] : [...dependsOn];
        const deps = spellings.map((spelling) => resolveNodeId(spelling, nodes));
        for (const dep of deps) tryAddDependency(nodes, uid, dep);
        nodes[uid]!.updated_at = nowMicro();
        await core.writeIdeas(ledger);
      });
    },

    async unlink(id: string, dependency: string): Promise<void> {
      return core.mutate(async (ledger) => {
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
          await core.writeIdeas(ledger);
        }
      });
    },

    async setStatus(id: string, status: NodeStatus): Promise<NodeRecord> {
      return core.mutate(async (ledger) => {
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
        await core.writeIdeas(ledger);
        return node;
      });
    },

    async approve(id: string, at?: MicroTimestamp): Promise<NodeRecord> {
      return core.mutate(async (ledger) => {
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
        await core.writeIdeas(ledger);
        return node;
      });
    },

    async revive(id: string): Promise<NodeRecord> {
      return core.mutate(async (ledger) => {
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
        await core.writeIdeas(ledger);
        return node;
      });
    },
  };
}
