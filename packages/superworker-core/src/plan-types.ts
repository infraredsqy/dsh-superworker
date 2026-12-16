import type { NodeMode } from './types';
import type { RelayFaultRecord } from './relay-faults';

/**
 * The plan's vocabulary: the questions planning is asked and the action bags it answers with.
 *
 * These types live here rather than in `conductor.ts` because the producers are the planner
 * (`planNext`) and the preparation (`prepareDispatch`), and a type's home is where its producer is —
 * a type-only import back into `conductor` would close a module cycle around the namespace that
 * collects both halves. `conductor` re-exports every name here, so the package's export surface does
 * not move.
 */

/** Which line and which node to answer about; by default the line currently in service is read. */
export interface ConductorTarget {
  cycle?: string;
  node?: string;
}

/**
 * One query of `next`: which line, and the closing rehearsal.
 *
 * - `cycle` — the line to read; without a name the one active line is taken.
 * - `after` — the closing rehearsal: name the node whose work is already handed back (the ticket is on
 *   disk) and ask "settling on it, where would this line go". Nothing is written on this path: the
 *   rehearsal is a reading of the criteria the settle itself uses, and the settle is `conductor.settle`.
 *
 * There is no "execute it on the way" mode here: this action reads the records and hands back what the
 * next step is, and the action that carries a step out is `conductor.advance` (or `dispatch`).
 */
export interface NextQuery extends ConductorTarget {
  after?: string;
}

/**
 * The next step: a plan that can be read and explained and is not executed.
 *
 * The literals of the action bag and their key order are fixed (the output of `plan --json`), and
 * the byte-for-byte comparison rests on exactly that; the six actions each take one word:
 *
 * - `dispatch` — the node is pinned and the prompt's location is named too: hand this step to the executor.
 * - `open_node` — the line holds no node, and the one (or ones) the ranking picked should be pinned down.
 * - `stop_pipeline` — nothing left to do / someone called a stop / this line is not in service: close out and
 *   explain how it ended.
 * - `wait` — the time has not come yet: read `note` (and `close_with`), never poll.
 * - `ask_user` — the state cannot explain itself and a person has to be asked.
 * - `no_cycle` — there is no line yet: opening one is a person's intent.
 *
 * An action carries no command for the caller to run: mechanical steps belong to the write side
 * (`conductor.dispatch` / `conductor.close`), and the plan only calls the "not settled yet" of it `settling`.
 */
export type NextPlan =
  | DispatchPlan
  | OpenNodePlan
  | StopPlan
  | WaitPlan
  | AskPlan
  | NoCyclePlan;

/** The latest background relay fault carried on any plan that names a node, when one is recorded. */
export interface RelayFaultCarrier {
  last_relay_fault?: RelayFaultRecord;
}

/** One node's cell in one dispatch. */
export interface PlanNodeEntry {
  node_id: string;
  node_title: string;
  mode: NodeMode;
  /** Where this node's prompt lands (`<record>/meta/launch/<line>/<node>/prompt.txt`). */
  prompt: string;
  /** The one line to write into that file. */
  prompt_text: string;
}

/** Dispatch: the node and the prompt are both ready, hand it to the executor. */
export interface DispatchPlan extends RelayFaultCarrier {
  action: 'dispatch';
  cycle: string;
  node_id: string;
  node_title: string;
  nodes: PlanNodeEntry[];
  mode: NodeMode;
  prompt: string;
  prompt_text: string;
  steps: string[];
}

/** Pinning: claim the nodes the ranking picked (this step still carries mechanical steps, which is what `settling` speaks of). */
export interface OpenNodePlan extends RelayFaultCarrier {
  action: 'open_node';
  cycle: string;
  node_id: string;
  node_title: string;
  nodes?: string[];
  note: string;
  follow?: { action: 'dispatch'; cycle: string; node_id: string; node_title: string };
  settling?: true;
}

/** One loose end handed to a person when it stops: which node was shelved, and how to put it back. */
export interface PlanAttention {
  kind: 'node_shelved';
  cycle: string;
  node_id: string;
  node_title: string;
  hint: string;
}

/** Stop: nothing left to do, or someone called a stop. The reason is in `reason`. */
export interface StopPlan extends RelayFaultCarrier {
  action: 'stop_pipeline';
  cycle: string;
  node_id: string | null;
  reason: string;
  note: string;
  attention: PlanAttention[];
  settling?: true;
}

/** Wait: the ticket has no verdict yet, the session is still running, the ticket is still pending — read `note`, do not poll. */
export interface WaitPlan extends RelayFaultCarrier {
  action: 'wait';
  cycle: string;
  node_id?: string;
  /** The one command that settles this node (given when `wait` lands in the cell "the ticket is in, the node is not settled yet"). */
  close_with?: string;
  note: string;
}

/** Ask a person: the state cannot explain itself. */
export interface AskPlan extends RelayFaultCarrier {
  action: 'ask_user';
  cycle: null;
  question: string;
  requested?: string;
  candidates?: string[];
  known_cycles?: string[];
  hint?: string;
}

/** No line yet: opening one comes from a person's intent, and the plan does not invent one for them. */
export interface NoCyclePlan extends RelayFaultCarrier {
  action: 'no_cycle';
  cycle: null;
  note: string;
  known_cycles: string[];
}
