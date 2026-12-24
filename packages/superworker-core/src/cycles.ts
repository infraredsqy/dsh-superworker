import { createCycleContext } from './cycles/context.ts';
import { cycleReadVerbs } from './cycles/verbs-read.ts';
import { cycleSettleVerbs } from './cycles/verbs-settle.ts';
import { cycleWriteVerbs } from './cycles/verbs-write.ts';
import type { CycleChainOptions } from './cycles/record.ts';
import type { CyclesNamespace } from './ledger.ts';

/* The record-layer primitives this module's callers ask through: defined in `state.ts` and
   `signals.ts`, which depend on neither the settings chain nor the cycles verbs. The settings chain
   no longer imports this module, and this module depends one way on `config.ts`, so the two no
   longer form a module cycle. Re-exported here so the public surface of this module does not move. */
export {
  cycleHoldingIds,
  cycleHoldingOf,
  cycleRecordOrRefuse,
  findCycleRecord,
  holdingCycles,
  holdingIdsOfAll,
  readStateLedger,
  writeStateLedger,
} from './state.ts';
export type { StateLedger } from './state.ts';
export { writeHandoffTicket } from './signals.ts';

/* The record-level readings and writers of the line layer, from `cycles/record.ts`: their names are
   the module surface the rest of the engine asks through this entry. */
export {
  VALID_NODE_RESULTS,
  defaultRunningCycle,
  severalRunningCyclesSentence,
  isEmptyCycle,
  defaultCycleId,
  resolveDefaultCycle,
  cycleNodesOf,
  cycleUnfinished,
  cycleArchived,
  cycleDrainReady,
  cycleSinkIds,
  cyclePaused,
  cycleScheduleBlock,
  cycleEmptySubgraphReason,
  assignedNodeIds,
  unassignedNode,
  cyclePolicy,
  cycleParallel,
  cycleWhenShelved,
  cycleModel,
  cycleSelection,
  cycleHost,
  canonicalCycleRecord,
  cycleWalkedIn,
  splitColoringOf,
  colorNodesInto,
  swapColoredNode,
  dropNodeFromCycles,
  notHoldingError,
  cycleViewFromLedger,
  deliveryApproved,
} from './cycles/record.ts';
export type { DefaultRunningCycle, CycleChainOptions, SplitColoring } from './cycles/record.ts';

/**
 * Assemble the cycles namespace: the line account's sixteen verbs are split into verb groups under
 * `cycles/` — the line writes (`cycles/verbs-write.ts`), the read-side queries (`cycles/verbs-read.ts`)
 * and the claim/settle verbs (`cycles/verbs-settle.ts`) — over the per-root context
 * (`cycles/context.ts`) and the record-level readings (`cycles/record.ts`). This entry only captures
 * the project root, builds the context and wires the verbs back together. Behaviour and on-disk bytes:
 *
 * - every verb that changes state.json holds the record tree's lock through the whole "read → change →
 *   write"; the init gate comes before the lock (the gate sits before the lock creates any directory, so a
 *   `.superworker` that was never initialised gets not one byte). Read-side verbs (list / current / show) hold no
 *   lock and ask no gate: writes are atomic, and a never-initialised line account reads as an empty one.
 * - state.json is read and rewritten as a whole document: the lines own only the `cycles` table, and every
 *   other top-level key is carried back as it was. The top-level `current` key (a line id, or absent) is the
 *   explicit default-line pointer: `cycle start` writes it, and every unnamed-line reading takes the line it
 *   names when it is on the record, falling back to "the single line holding nodes" when it is not. Key order
 *   lands in the writer's construction order (no sorting); the timestamps of line records are always the
 *   seconds shape.
 * - a line's subgraph is colored in explicitly (its `nodes` set): `cycle start --node`, `cycle add` and
 *   `dag add --cycle` write it, and only nodes in the set are ever scheduled, by DAG dependency order.
 *   Ownership is exclusive: an unfinished node is colored into at most one line at a time. Claiming
 *   (`hold`) colors the node in too, in the same write. The graph layer's `split` is the one write that
 *   takes a node back out: it swaps the old id for the batch that replaced it, in place, under the
 *   graph's own lock (`splitColoringOf` reads the standing, `swapColoredNode` swaps, this module writes).
 * - starting a line colors and pins its opening nodes (`--node`): ready = todo and every dependency
 *   delivered (absent counts as delivered); the ranking puts importance first and urgency after (the same
 *   ordering rule as `dag list`); the claim ceiling is the line's `parallel` read off the chain (a line
 *   that states none inherits the project layer, then the machine layer, then the factory 1), and a line
 *   whose opening nodes hold nothing ready refuses to start.
 * - claims are mutually exclusive across lines: one node is on only one line's roster at a time
 *   (re-claiming one's own is legitimate, the restart reading).
 * - settling writes only the line account: the verdict goes into path, the claim is laid down; the handoff
 *   ticket is a conductor-layer action and is not written here.
 * - the reading of a re-run: the old ticket of that step is cleared and rewritten as pending (the marker a
 *   re-run leaves), and the line account is not changed by one character; node defaults to the single step
 *   in hand, otherwise the step walked most recently.
 * - the pause bit is explicit (`cycle pause` / `cycle resume`); archived and every other state word are
 *   derived readings of the graph, the claims and the walked path — none of them is stored.
 */

/** Build the cycles namespace: one per project root; the machine layer's home is shut in by the caller (tests use a temporary directory). */
export function createCyclesNamespace(root: string, options: CycleChainOptions = {}): CyclesNamespace {
  const context = createCycleContext(root, options);
  const write = cycleWriteVerbs(context);
  const read = cycleReadVerbs(context);
  const settle = cycleSettleVerbs(context);
  return {
    create: write.create,
    start: write.start,
    attach: write.attach,
    pause: write.pause,
    resume: write.resume,
    remove: write.remove,
    rename: write.rename,
    setPolicy: write.setPolicy,
    list: read.list,
    current: read.current,
    show: read.show,
    holder: read.holder,
    policies: read.policies,
    standing: read.standing,
    hold: settle.hold,
    close: settle.close,
    retry: settle.retry,
  };
}
