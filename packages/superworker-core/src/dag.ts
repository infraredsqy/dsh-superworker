import type { DeclaredKnobSource } from './config.ts';
import { dagBatchVerbs } from './dag/batch.ts';
import { createDagCore } from './dag/core.ts';
import { dagReadVerbs } from './dag/read.ts';
import { dagWriteVerbs } from './dag/write.ts';
import { readNodeTable } from './graph.ts';
import type { DagNamespace } from './ledger.ts';

/** The artifact discard, session-note and node-table-reader seams every other module asks through this entry. */
export { discardNodeArtifacts, noteSessionBestEffort, nodeFromTable } from './dag/shared.ts';

/**
 * Assemble the graph namespace: the whole command surface for nodes and edges is split into verb
 * groups under `dag/` — the single-node writes (`dag/write.ts`), the batch and split verbs
 * (`dag/batch.ts`) and the read-side queries (`dag/read.ts`) — over the shared core (`dag/core.ts`)
 * and record primitives (`dag/shared.ts`). This entry only captures the project root, builds the
 * core and wires the verbs back together. Behaviour and on-disk bytes:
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

/** Build the dag namespace: one per project root. */
export function createDagNamespace(root: string, options: DeclaredKnobSource = {}): DagNamespace {
  const core = createDagCore(root);
  const write = dagWriteVerbs(core);
  const batch = dagBatchVerbs(core, options);
  const read = dagReadVerbs(core);
  return {
    add: write.add,
    addMany: batch.addMany,
    split: batch.split,
    remove: write.remove,
    update: write.update,
    link: write.link,
    unlink: write.unlink,
    setStatus: write.setStatus,
    approve: write.approve,
    revive: write.revive,
    get: read.get,
    snapshot: async () => (await readNodeTable(core.paths)).nodes,
    info: read.info,
    context: read.context,
    search: read.search,
    list: read.list,
    specPath: read.specPath,
    validate: read.validate,
  };
}
