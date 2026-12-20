/**
 * Type contract between the host and the browser half: where the records live
 * and the shape of the reading service.
 *
 * The raw record shapes (field-for-field copies of the five records) and the
 * reading result types are owned by the model layer in `src/model/records.ts`;
 * this module re-exports them and keeps only the path constants and the
 * service shape.
 *
 * Paths are always workspace-relative: the host resolves absolute roots from
 * the session identity, so no machine-specific path appears here.
 */

import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RECORD_DIR_NAME, SIGNALS_DIR_NAME } from 'superworker-core'
import type { SuperworkerReading, RecordSourceKey } from '../model/records.ts'
import type { SuperworkerSessionsReading } from './sessions.ts'

export type {
  SuperworkerCycle,
  SuperworkerHolding,
  SuperworkerInstruction,
  SuperworkerIssue,
  SuperworkerNode,
  SuperworkerReading,
  SuperworkerReadingState,
  SuperworkerSourceState,
  SuperworkerSpark,
  SuperworkerStep,
} from '../model/records.ts'

/**
 * The plugin degradation-event record is the engine's own shape (`superworker-core`), re-exported
 * here so the browser half reads it through this contract the way it reads every other record shape
 * — the core's cell stays the one definition, and the client spells no copy of it.
 */
export type { PluginEventRecord } from 'superworker-core'

/**
 * The directory layer holding the records, workspace-relative.
 *
 * The name comes from the engine, never respelled here: the engine is the side
 * that lays the directory down and reads it back, and a second spelling on this
 * side would let the panel and the records disagree about where the records
 * are while both sides still compile.
 */
export const RECORD_DIR = RECORD_DIR_NAME

/** Workspace-relative locations of the record sources; keys match the model layer's source keys ({@link RecordSourceKey}). */
export const RECORD_SOURCES: Readonly<Record<RecordSourceKey, string>> = {
  /** `nodes` of `ideas.json`, keyed by node id. */
  nodes: `${RECORD_DIR}/ideas.json`,
  /** `cycles` of `state.json`, each cycle carrying its own `path`. */
  cycles: `${RECORD_DIR}/state.json`,
  /** `instructions` of `instructions.json`. */
  instructions: `${RECORD_DIR}/instructions.json`,
  /** `issues` of `issues/issues.json`, keyed by issue id. */
  issues: `${RECORD_DIR}/issues/issues.json`,
  /** `sparks` of `sparks.json`, keyed by spark id: the spark plugin's own pool, outside the graph. */
  sparks: `${RECORD_DIR}/sparks.json`,
}

/**
 * The directory layer holding session notes, workspace-relative: one small
 * file per node, named by the node id.
 *
 * Session identity belongs to this machine and does not travel with the
 * records — on a new machine or a fresh clone of the records this directory
 * is absent, and the panel reads those nodes as "no notes on this machine".
 */
export const RECORD_SESSIONS = `${RECORD_DIR}/meta/sessions`

/**
 * The directory layer holding the route-session anchors, workspace-relative: one small file per
 * line (`<routes>/<line>.json`), written by the engine's own words when a session that carries an
 * identity creates or first binds the line. The acceptance-review rounds chain their fork sources
 * from it. Machine-local, like the session notes: a tree that never met a session-carrying host has
 * no directory at all.
 */
export const RECORD_ROUTES = `${RECORD_DIR}/meta/routes`

/**
 * The file stating what this host can do for the acceptance-review dispatch, workspace-relative:
 * whether a session fork is reachable and whether the compaction seam is present. The review
 * plugin reads it at the drain (no fork grounds, no inserted round), and this half keeps it true
 * wherever it drives the pipeline.
 */
export const HOST_CAPABILITY_FILE = `${RECORD_DIR}/meta/host.json`

/**
 * The directory layer holding the dispatch cells, workspace-relative:
 * `<launch>/<line>/<node>/`, the cell where the plan's prompt and the
 * dispatch claim (`started`, written by the dispatch itself) live. The claim
 * is what keeps a dispatched cell from being dispatched again — reading
 * which cells carry one is read-only and answers "which rounds are out".
 */
export const RECORD_LAUNCH = `${RECORD_DIR}/meta/launch`

/**
 * The directory layer holding per-node record directories (`<nodes>/<node>/`), workspace-relative.
 * A node carries its own config override layer at `<nodes>/<node>/config.json`.
 */
export const RECORD_NODES = `${RECORD_DIR}/nodes`

/**
 * The directory layer holding per-node latest background relay faults, workspace-relative:
 * one small JSON file per node (`<relay-faults>/<node>.json`), overwritten in place and cleared
 * when a dispatch succeeds or the node settles.
 */
export const RECORD_RELAY_FAULTS = `${RECORD_DIR}/meta/relay-faults`

/**
 * The directory layer holding the handoff tickets, workspace-relative:
 * `<signals>/<line>/<node>.json`, the verdict sheet one step of work hands back.
 *
 * The panel reads this layer for one judgment the conversation's own log cannot make: whether a
 * node's session stopped **before** handing its work in. The log's last `turn/end` says a turn
 * closed — the same word whether the step delivered its work or gave up before it — while the
 * ticket on disk is the record's own proof either way (see `settleGate` in the engine: absent or
 * still `pending` means nothing was handed in).
 */
export const RECORD_SIGNALS = `${RECORD_DIR}/${SIGNALS_DIR_NAME}`

/**
 * The file holding one cell's launch prompt, under the cell's own directory
 * (`<launch>/<line>/<node>/`): the plan's first instruction, read verbatim. Named
 * here so the launch layer's shape is stated in this one module.
 */
export const LAUNCH_PROMPT_FILE = 'prompt.txt'

export interface SuperworkerReadOptions {
  readonly signal?: AbortSignal
}

/**
 * One push of the panel's reading: what the stream endpoint sends, and the one
 * shape every pane of this plugin draws from.
 *
 * The two halves — the five records, and the session side (notes, dispatch
 * claims, the live roster) — travel in one frame because they are read at one
 * moment and any pane reads across both. A half that could not be read stands
 * `null` inside a frame that says so (`failure`); the panel keeps showing the
 * last reading it had rather than an invented empty one.
 */
export interface SuperworkerFrame {
  /** The absolute workspace root this frame reads. */
  readonly workspaceRoot: string
  /** When the read happened, epoch milliseconds by this host's clock. */
  readonly at: number
  /** The five records' reading; `null` when this pass could not read them. */
  readonly reading: SuperworkerReading | null
  /** The records' session side; `null` on the same terms as {@link reading}. */
  readonly sessions: SuperworkerSessionsReading | null
  /** Why the halves are `null`, when they are: a code, and whatever the far side said as the detail. */
  readonly failure?: { readonly code: string; readonly detail?: string }
}

/**
 * The service the host exposes to the browser half: given a session id and a
 * workspace root, it reads that workspace's records into a reading. A
 * workspace with no `.superworker/` directory yields the `uninitialized`
 * reading (all five sources `missing`, all collections empty). An initialized
 * directory whose source files have not been written yet also has all five
 * sources `missing`, but stays the `records` reading, so project settings
 * remain available before the first node exists. A workspace whose records sit
 * only in the older layer yields the `legacy` reading instead — all five
 * sources `legacy`, all collections empty, and no old file read to produce
 * them.
 *
 * The workspace root is named by the caller, selecting which workspace to
 * read; an empty string means "not named", in which case it is resolved from
 * the session identity.
 */
export interface SuperworkerRecords {
  read(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerReading>
}
