import { createDagNamespace } from './dag';
import { createCyclesNamespace } from './cycles';
import { recordPaths } from './paths';
import type { DoctorReport } from './doctor';
import type { Executor, OpenedSession } from './executor';
import type { HostModelsReading } from './hosts/types';
import type { CyclePreflightReport, HostPreflightProbe } from './preflight';
import type { GitRunner } from './git';
import type { ConductorTarget, NextPlan, NextQuery } from './plan-types';
import type { PreparedDispatch } from './prepare';
import type { CycleRecord, HandoffRecord, NodeResult } from './types';
import type { PluginAssembly } from './plugins/assembly';
import type { PluginCommandEntry } from './plugins/types';
import { createConductorContext } from './conductor/context';
import { conductorDispatchVerbs } from './conductor/dispatch';
import { conductorSettleVerbs } from './conductor/settle';
import { conductorHandoffVerbs } from './conductor/handoff';
import { conductorDoctorVerbs } from './conductor/doctor';
import { createAdvanceVerb } from './conductor/advance';

/** The bound on one git question the check-up asks (milliseconds): it lives with the record/git face and is re-exported here, so the surface does not move. */
export { DOCTOR_GIT_TIMEOUT_MS } from './doctor';

/** The exit for WARNING lines on the tolerant path (`conductor/warnings.ts`): re-exported so callers keep asking this entry. */
export { warningsOf } from './conductor/warnings';

/**
 * The plan vocabulary is the planner's (see `plan-types.ts`): re-exported here so the namespace that
 * answers a plan keeps handing those names out — the export surface does not move.
 */
export type {
  AskPlan,
  ConductorTarget,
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

/**
 * What one dispatch names on the call itself: the line, the node, and the bound selection — the model
 * route with the thinking effort beside it. The route resolves the most specific answer first: the
 * call's own names beat the line's `model` knob, which beats the project's, the machine layer and the
 * machine's switch (`DSH_CONDUCT_MODEL`); left out, the executor's own default opens the session. The
 * effort travels only beside the model it is bound to — naming it without a model is refused at the
 * words layer, and naming a model without an effort leaves that model's own default in charge. The
 * model is the ecosystem's route spelling (`provider/model`), carried whole.
 */
export interface ConductorDispatchInput extends ConductorTarget {
  model?: string;
  /** The thinking effort bound to the named model (a host's own reasoning-level word); meaningful only beside `model`. */
  effort?: string;
  host?: string;
}

/**
 * What one advance names on the call itself: which line, and — handed down to every session it opens —
 * the bound selection (model, its optional effort) and optional host override. The line defaults to
 * the one active line, as every verb of this namespace does.
 */
export interface ConductorAdvanceInput extends ConductorTarget {
  model?: string;
  /** The thinking effort bound to the named model; meaningful only beside `model`. */
  effort?: string;
  host?: string;
  /**
   * Whether this step opens sessions. `false` claims the free slots and lands their material only —
   * what a process with no opener can do, and what `close` asks for. Absent means `true`.
   */
  openSessions?: boolean;
}

/**
 * What one advance did, step by step: the nodes it claimed for the line, the cells it handed to the
 * executor (with their receipts), whether it turned the line out of service, and the plan read after the
 * steps — the line's state as the next caller will read it.
 */
export interface AdvanceFailure {
  readonly node_id: string;
  readonly error: string;
}

export interface AdvanceReceipt {
  readonly cycle: string;
  /** The nodes this call pinned (empty when there was no free slot, a stop gate applies, or nothing in the picking range). */
  readonly pinned: readonly string[];
  /** The cells this call dispatched, in plan order; `receipt.action` says opened or already open. */
  readonly dispatches: ReadonlyArray<{ node_id: string; receipt: DispatchReceipt }>;
  /** Cells whose dispatch failed in this wave; absent when every cell opened or was already open. */
  readonly failures?: readonly AdvanceFailure[];
  /** The plan read after these steps. */
  readonly plan: NextPlan;
}

/**
 * The receipt of one dispatch: the node was handed to a session, and that is all this says.
 *
 * `action` has two words. `opened` — a session was opened just now, and `session` is its receipt.
 * `already_open` — the claim of an earlier dispatch is on disk for this (line, node), so this call
 * opened nothing and wrote nothing; `session` is absent because that receipt belongs to the call
 * that opened it. The node's result is not in here: the worker files its ticket (`conductor.handoff`)
 * and `conductor.close` settles it.
 */
export interface DispatchReceipt {
  action: 'opened' | 'already_open';
  cycle: string;
  node_id: string;
  node_title: string;
  /** Where this node's prompt lives (`<record>/meta/launch/<line>/<node>/prompt.txt`). */
  prompt: string;
  /** The one line that file holds. */
  prompt_text: string;
  /** The session this call opened; absent on `already_open`. */
  session?: OpenedSession;
}

/**
 * What one dispatch's rehearsal answers (`dispatchPreview`): the cell as the executor would receive it, with
 * nothing written and nothing opened. `material` says whether the prompt is already on disk or the real dispatch
 * would land it, and `ready` says whether the real dispatch would run this cell at all — the two are
 * different facts, and a rehearsal that reads `material` alone reads a refusal as a start: a cell whose
 * material can be prepared (`to_land`) is still one the plan may refuse to run, and the pair spells that.
 * `blocked` carries every reason the real call would not open a session — a dispatch-time plugin gate's
 * refusal, the plan's own refusal (a ticket already in, a cell not on the dispatch list), or the started
 * claim of an earlier dispatch (the real call answers `already_open`) — in the same shape the real refusal
 * prints (a rehearsal answers them instead of throwing, since refusing is the thing being rehearsed).
 */
export interface DispatchPreview {
  readonly action: 'dispatch';
  readonly dry_run: true;
  readonly cycle: string;
  readonly node_id: string;
  readonly node_title: string;
  /** Where the prompt lives (`<record>/meta/launch/<line>/<node>/prompt.txt`). */
  readonly prompt: string;
  /** The one line that file holds (or would hold). */
  readonly prompt_text: string;
  readonly material: 'on_disk' | 'to_land';
  /** Whether the real dispatch would open a session for this cell right now: false exactly when `blocked` names a reason. */
  readonly ready: boolean;
  readonly model?: string;
  /** The thinking effort bound to the model in this cell, when the selection states one. */
  readonly effort?: string;
  readonly host?: string;
  readonly blocked: readonly string[];
  readonly warnings: readonly string[];
}

/** One insertion a close-time plugin says it would make, as a rehearsal reads it (the node has no uuid yet, so no body). */
export interface SettlePreviewSeam {
  readonly plugin: string;
  readonly title: string;
  /** The dedupe identity the node would carry (`inserted_by`): the plugin's method name, or the plugin itself. */
  readonly identity: string;
  readonly note: string;
  readonly why: string;
}

/**
 * What one settle's rehearsal answers (`settlePreview`): the step the verdict would write into `path`, the graph
 * mark, which freed slot the line would fill, what the close-time seam would insert and in front of which node, and
 * the plan the line would read afterwards — with not one record written.
 */
export interface SettlePreview {
  readonly action: 'settle';
  readonly dry_run: true;
  readonly cycle: string;
  readonly node_id: string;
  /** The verdict word the ticket states (the word that would land in `path`). */
  readonly result: 'completed' | 'failed' | 'stopped';
  readonly delivered: boolean;
  readonly graph: 'completed' | 'shelved';
  /** The node the close would have opened next: where an offered node is wired in front of (`null` when the line stops or has no free slot). */
  readonly target: string | null;
  /** The freed slots the criteria would fill. */
  readonly filled: readonly string[];
  readonly seam: readonly SettlePreviewSeam[];
  readonly warnings: readonly string[];
  readonly plan: NextPlan;
}

export interface ConductorHandoffInput {
  cycle: string;
  node: string;
  status: NodeResult;
  summary: string;
  outputs?: Record<string, unknown>;
}

export interface HandoffFormReading {
  key: string;
  ask: string;
}

export interface HandoffForm {
  cycle: string;
  /** The reading slots (`source: ticket`) in force on this line; empty means nobody reports a number. */
  readings: HandoffFormReading[];
}

export interface ConductorPluginCommandInput {
  word: string;
  argv?: readonly string[];
  /**
   * The round's own assembly, when the caller already holds one: the word is then routed through the
   * very scan the caller read its listing from, so one line of words scans the plugin directory once
   * (the words layer does exactly this when it has to decide whether a word is a plugin's at all).
   * Left out, this call assembles the directory for itself.
   */
  readonly assembly?: PluginAssembly;
}

/**
 * What one routed plugin command did: which plugin answered, whether it ran to its end, the text it answered
 * with, and — when it did not run — the sentence the failure leaves. `main` may hand back a number as its
 * answer: that number is the exit code the run asks for, and it lands in `code` (null when the plugin asked
 * for none). A caller that runs a word keeps it, the way a process's own exit code is kept.
 */
export interface PluginCommandAnswer {
  word: string;
  /** The plugin folder that answered; null when no installed plugin claims this word. */
  plugin: string | null;
  ran: boolean;
  text: string | null;
  /** The exit code the plugin handed back (a number from `main`, or the `code` a thrown refusal carries); null when it handed back none. */
  code: number | null;
  error: string | null;
}

/** One check of doctor, and the whole report: the shape lives with the record/git face (`doctor.ts`) and is re-exported here, so the surface this namespace hands out does not move. */
export type { DoctorCheck, DoctorReport } from './doctor';

/**
 * The per-call options of `doctor`: the git capability is handed in by the caller of that one call, the
 * same shape as `ledger.init` / `ledger.register`. The handle holds no git of its own.
 */
export interface ConductorDoctorOptions {
  /** The git capability for the merge-driver cell; without it the cell is not asked (and so never red). */
  readonly git?: GitRunner;
}

/**
 * The own options of the conductor namespace when it is assembled (not on the frozen surface, the same
 * way as config).
 */
export interface ConductorNamespaceOptions {
  /** The home of the machine-layer settings (`<home>/.superworker/config.json`); this machine's user home directory by default, which tests shut into a temporary directory. */
  readonly homeDir?: string;
  /** The location of the plugin directory; `<root>/plugins` by default, one folder per plugin. */
  readonly pluginsDir?: string;
  /** Plugin folder names disabled by the caller. */
  readonly disabledPlugins?: readonly string[];
  /** The bound on one git question the check-up asks (milliseconds); `DOCTOR_GIT_TIMEOUT_MS` by default — a caller that cannot wait it out (a test standing in a git that never answers) hands in a much smaller one. */
  readonly gitTimeoutMs?: number;
  /** Optional read-only host preflight probe invoked by `preflight()`. */
  readonly preflightHost?: HostPreflightProbe;
  /** Optional host model catalog reader invoked by `preflight()` to flag unknown configured efforts. */
  readonly modelsCatalog?: (host: string) => Promise<HostModelsReading | null>;
  /** Host name of the driving process when node/cycle/project layers leave `host` unset. */
  readonly drivingHost?: string;
}

export interface ConductorNamespace {
  /** Read what the next step is: a plan (dispatch / pin / stop / wait / ask a person / no line yet). */
  next(input?: NextQuery): Promise<NextPlan>;
  /**
   * Land the material of one dispatch and open no session: the prompt at its location, this round's
   * run doc in the node directory, and the handoff template handed back with them. This is the
   * write-side half the step that pins a node calls (`next` in the shell in front of this package);
   * `dispatch` is the same preparation followed by the session. Only a dispatch plan has material to
   * land: called on any other plan it says so on the spot and writes not one byte.
   */
  prepare(input?: ConductorTarget): Promise<PreparedDispatch>;
  /**
   * Hand the next step to the executor: the node goes to a session, and the promise ends when that
   * session is **open**. The result is not here — the worker files a ticket and `close` settles it.
   */
  dispatch(input?: ConductorDispatchInput): Promise<DispatchReceipt>;
  /**
   * The rehearsal of one dispatch: the cell as the executor would receive it — the material's spot and whether it
   * is already on disk, the model route, and the lines a dispatch-time gate would refuse with.
   * Nothing is written, nothing claims the cell, and the opener is not asked for a session.
   */
  dispatchPreview(input?: ConductorDispatchInput): Promise<DispatchPreview>;
  /** Write one handoff ticket, landing at "line id / node id" under signals. */
  handoff(input: ConductorHandoffInput): Promise<HandoffRecord>;
  /**
   * Which of this line's held nodes already had their session started: the dispatch claim on disk,
   * read here instead of letting a caller test the marker file itself. A read verb: no lock, no write.
   */
  startedHolding(input?: ConductorTarget): Promise<readonly string[]>;
  /**
   * Settle one node, and nothing else: the verdict goes into the line's `path`, the claim is laid down, the
   * graph node lands `completed` / `shelved`, and the close-time plugin seam runs (an offer may put a node
   * into the graph). No slot is claimed, no line is parked, no material lands and no session opens; those
   * are `advance`'s steps (and `close`'s, which settles and then takes them without a session).
   */
  settle(input?: ConductorTarget): Promise<CycleRecord>;
  /**
   * The rehearsal of one settle: the same two gates, the same criteria, and the close-time seam asked its own
   * preview — the path step, the graph mark, the slot it would fill and what would be inserted in front of that
   * node, with not one record written. A plugin that ships no close preview is skipped with one WARNING line.
   */
  settlePreview(input?: ConductorTarget): Promise<SettlePreview>;
  /** The settle plus the applier's steps with no session opened: claim the freed slots, park a stopped line. */
  close(input?: ConductorTarget): Promise<CycleRecord>;
  /**
   * Carry the line one step: claim the nodes it has free slots for, hand the cells in hand to the executor
   * (one session per cell), park a line that stopped with nothing left. The composed entry — its name says
   * what it does, and every step in it is one of the primitives above.
   */
  advance(input?: ConductorAdvanceInput): Promise<AdvanceReceipt>;
  /**
   * Route one plugin command: the word and the rest of the line go to the installed plugin that declares it,
   * run in this process through the plugin contract, and its answer comes back — the text it answered with,
   * and the exit code it handed back when `main` answered a number. A word no installed plugin claims answers
   * `plugin: null, ran: false` — the caller says "no such command".
   */
  pluginCommand(input: ConductorPluginCommandInput): Promise<PluginCommandAnswer>;
  /** The plugin commands installed here claim, in folder order, with the name the router matches. */
  pluginCommands(): Promise<PluginCommandEntry[]>;
  /** The ticket shape this line asks for: which reading slots a worker reports (writes nothing). */
  handoffForm(input?: ConductorTarget): Promise<HandoffForm>;
  /** Check-up: the installed plugins are listed one by one, the records are complete, no reference dangles, nothing cycles; the merge-driver cell is asked with the git handed in on this call (without one it is not asked). */
  doctor(options?: ConductorDoctorOptions): Promise<DoctorReport>;
  /** Read-only preflight over a cycle's unfinished nodes, grouped by resolved host. */
  preflight(input?: { readonly cycle?: string }): Promise<CyclePreflightReport>;
}

/**
 * Assemble the conductor namespace: how the verbs are wired.
 *
 * The implementation is split by verb group under `conductor/`: the planning and dispatch-side verbs
 * (`conductor/dispatch.ts`), the settlement and close-time seam verbs (`conductor/settle.ts`), the
 * ticket verbs (`conductor/handoff.ts`), the check-up and plugin-surface verbs (`conductor/doctor.ts`),
 * and the composed `advance` (`conductor/advance.ts`), over the shared scenes and gates
 * (`conductor/context.ts`) and the WARNING seam (`conductor/warnings.ts`). This entry only captures the
 * project root, builds the graph and line namespaces and the context, and wires the verbs back together.
 *
 * - `prepare` **lands the material** of one dispatch without the session — the write-side half of the step
 *   that pins a node, so the shell can land the prompt on the pinning call and open the session on the
 *   next one. The line is resolved (an id that is not on the record is refused like every verb), the plan
 *   is read, and only a dispatch plan has material — the prompt at its location, the run doc in the node
 *   directory, the handoff template with them; any other plan is answered on the spot with not one byte
 *   written.
 * - `dispatch` reads the claim of an earlier dispatch first: a `started` marker already on disk for this
 *   (line, node) answers `already_open` with no executor call and no write. Otherwise the line's own
 *   schedule gate is asked before any plugin gate (a paused or archived line opens nothing new), then:
 *   the plugin blocking seam (a blocker lists every reason and throws `dispatch_blocked`) → dispatch
 *   preparation → the `DispatchRequest` (identities carried as they are, `role` carried by the request,
 *   the prompt being the one line preparation handed back) → the injected executor → the `OpenedSession`
 *   as the receipt → the claim (`started`) landed, after which the plan treats the cell as in flight and
 *   never dispatches it a second time. Preparation is skipped for a cell whose prompt is **already on
 *   disk**: prompt there with no `started` stamp is a dispatch of its own (the dispatch gate), so only
 *   the claim is written. An executor that throws means no session was opened — no marker lands, no
 *   record moves. A claim that cannot be written is **not** a warning: the call throws with the session
 *   id in the message (dispatching again would open a second session) — success is never handed back
 *   without the claim.
 * - `close` runs the closing settle and the applier's steps under the record tree's lock: the blockers
 *   refuse first (no ticket, or one still `pending`), the criteria are shared with the plan
 *   (`settleClose`) — the verdict into path, the claim laid down, the node `completed` / `shelved`, the
 *   filled slots pinned one by one, a stopped line reading as parked (a derived reading; a stop records
 *   nothing on the line itself); the close seams run inside that same lock, in the settle's four serial
 *   steps. A broken plugin's WARNING hangs on the returned line record (read with `warningsOf`).
 * - `handoff` refuses, writing nothing, unless the line exists and the node is on its claim list; the
 *   ticket's six keys land in `signals/<line>/<node>.json` in a fixed shape and key order (atomic write;
 *   a second ticket for the same node is legitimate and overwrites the whole file).
 * - `doctor` lists the installed plugins one by one (folder name, summary, knobs with kind and default,
 *   requires, methods, sources, commands — all read off the declarations), then the bad spots one by
 *   one (declaration, implementation load, skills, sources, a real question against a stand-in project),
 *   plus two tables — a knob shadowing a built-in name, a command claiming a core word. The **record
 *   face** has four cells (`init`'s four layout files, graph cycles and dangling references, held nodes
 *   still on the graph, the merge driver's two git-config keys); that last cell is asked with the git
 *   handed in on this one call (`doctor({ git })`), never one kept on the handle, and every git question
 *   carries a bound (`DOCTOR_GIT_TIMEOUT_MS`, narrowed through the namespace options): an unanswered
 *   question reds its cell and names the question and the wait instead of holding the check-up open.
 *   Between the record cells and the migration cells sit the two starter-preset hints, each present
 *   only when the state it names is here.
 *
 * The executor is taken on the green-light path of `dispatch` only; `next` is still a read-only plan,
 * and `prepare` needs no executor at all.
 */
export function createConductorNamespace(
  root: string,
  executor?: Executor,
  options: ConductorNamespaceOptions = {},
): ConductorNamespace {
  const paths = recordPaths(root);
  const dag = createDagNamespace(root);
  const cycles = createCyclesNamespace(root, { homeDir: options.homeDir });
  const context = createConductorContext(root, executor, options, paths, dag, cycles);
  const dispatch = conductorDispatchVerbs(context);
  const settle = conductorSettleVerbs(context);
  const handoff = conductorHandoffVerbs(context);
  const doctor = conductorDoctorVerbs(context);
  const base: Omit<ConductorNamespace, 'advance'> = {
    next: dispatch.next,
    prepare: dispatch.prepare,
    handoff: handoff.handoff,
    dispatch: dispatch.dispatch,
    dispatchPreview: dispatch.dispatchPreview,
    settle: settle.settle,
    startedHolding: dispatch.startedHolding,
    settlePreview: settle.settlePreview,
    close: settle.close,
    pluginCommand: doctor.pluginCommand,
    pluginCommands: doctor.pluginCommands,
    handoffForm: handoff.handoffForm,
    doctor: doctor.doctor,
    preflight: doctor.preflight,
  };
  return { ...base, advance: createAdvanceVerb(context, base) };
}
