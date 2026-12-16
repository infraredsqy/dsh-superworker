import { rmSync } from 'node:fs';
import { createDagNamespace } from './dag';
import { nowSeconds } from './clock';
import { DOCTOR_GIT_TIMEOUT_MS, mergeDriverCheck, migrationChecks, modelChecks, presetChecks, recordChecks } from './doctor';
import type { DoctorCheck, DoctorReport } from './doctor';
import { preflightCycle } from './preflight';
import type { CyclePreflightReport, HostPreflightProbe } from './preflight';
import { pluginAssemblyOf, type PluginAssembly } from './plugins/assembly';
import { CORE_COMMAND_WORDS } from './words/core-words';
import { createContext, routeCommand, warnLine } from './plugins/context';
import { readGraphSnapshot } from './graph';
import { collectGates, collectOffers } from './plugins/host';
import { applyInsertion } from './plugins/insertion';
import {
  commandClashes,
  pluginListing,
  pluginsDirOf,
  previewGaps,
  shadowedKnobs,
  verifyPlugins,
} from './plugins/registry';
import { skillNamesOf } from './plugins/skills';
import type { DispatchRequest, Executor, OpenedSession } from './executor';
import { envModel, envSpawnDryRun } from './env';
import { RecordError } from './errors';
import type { GitRunner } from './git';
import { isFileThere, messageOf } from './fs-helpers';
import { atomicWriteBytes, atomicWriteJson, jsonOptionsForRecord, readJsonFile, recordTransaction, textBytes } from './jsonio';
import { assertLedgerInitialized } from './initledger';
import { materialOf, pinSlots, planNext, promptTextOf, settleClose, settleGate, short } from './planner';
import type { CellMaterial } from './planner';
import { prepareDispatch, ticketReadings } from './prepare';
import type { PreparedDispatch } from './prepare';
import { launchPromptPath, nodeDir, recordPaths, sessionNotePath, signalPath, startedMarkerPath } from './paths';
import { clearRelayFault, readRelayFaults } from './relay-faults';
import type { ConductorTarget, NextPlan, NextQuery } from './plan-types';
import type { CycleRecord, HandoffRecord, NodeRecord, NodeResult } from './types';
import type { NormalizedOffer, PluginCommandEntry, PluginContext, PluginFolder } from './plugins/types';
import { withLedgerLock } from './ledgerlock';
import {
  createCyclesNamespace,
  cycleDrainReady,
  cycleHoldingIds,
  cycleHost,
  cycleModel,
  cycleRecordOrRefuse,
  cycleScheduleBlock,
  cycleSinkIds,
  notHoldingError,
  readStateLedger,
  resolveDefaultCycle,
  severalRunningCyclesSentence,
} from './cycles';

/** The verdict words a handoff ticket takes: these three only (`pending` is the marker a re-run leaves, coming from the re-run verb, not from a session). */
const HANDOFF_RESULTS: readonly NodeResult[] = ['completed', 'failed', 'stopped'];

/** The bound on one git question the check-up asks (milliseconds): it lives with the record/git face and is re-exported here, so the surface does not move. */
export { DOCTOR_GIT_TIMEOUT_MS };

/**
 * The exit for WARNING lines on the tolerant path: close / dispatch hang each line a broken plugin folds
 * into on the **return value** (a module-level WeakMap, the record object itself keeps every byte), and
 * `warningsOf` reads it back out. The frozen surface has no warning channel (the return types may not
 * change), and this is the way to get warnings out to the caller without touching the types.
 */
const warningsByResult = new WeakMap<object, readonly string[]>();

export function warningsOf(result: object): readonly string[] {
  return warningsByResult.get(result) ?? [];
}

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
 * What one dispatch names on the call itself: the line, the node and the model route. The route
 * resolves the most specific answer first: the call's own name beats the line's `model` knob, which
 * beats the project's, which beats the machine's switch (`DSH_CONDUCT_MODEL`); left out, the executor's
 * own default opens the session. The model is the ecosystem's route spelling (`provider/model`),
 * carried whole.
 */
export interface ConductorDispatchInput extends ConductorTarget {
  model?: string;
  host?: string;
}

/**
 * What one advance names on the call itself: which line, and — handed down to every session it opens — the
 * model route and optional host override. The line defaults to the one active line, as every verb of this namespace does.
 */
export interface ConductorAdvanceInput extends ConductorTarget {
  model?: string;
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
 * would land it; `blocked` carries the lines a dispatch-time plugin gate would refuse with, in the same shape the
 * real refusal prints (a rehearsal answers them instead of throwing, since refusing is the thing being rehearsed).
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
  readonly model?: string;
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
export type { DoctorCheck, DoctorReport };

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
 * Why the check-up carries this note: nothing else in the surface says how fresh a plugin reading is, and
 * a person who changed a plugin without seeing the change take effect has nowhere else to read it. (The
 * string below is the note itself: implementation entries load once per process, while plugin.json is
 * re-read on every scan.)
 */
const PLUGIN_LOAD_NOTE =
  "a plugin's implementation entry is read once, when the plugin first loads in this process, and a " +
  'copy of the declaration the implementation reads for itself stays with it: an edit on disk takes ' +
  'effect after a restart. The declaration file (plugin.json) is not read once: every scan reads it ' +
  'off the folder again, so a plugin installed or removed, or a knob, a command word or a reading ' +
  'changed on disk, is in force on the next call without a restart';

/**
 * Assemble the conductor namespace: how the ten verbs are wired.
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
 *   nothing on the line itself); the records that moved get a byte snapshot first and a mid-way failure
 *   puts them back (no half record is left); the close seams run inside that same lock, in the settle's
 *   four serial steps. A broken plugin's WARNING hangs on the returned line record (read with
 *   `warningsOf`).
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
  // The machine layer's home as one read for the planner calls: `applySteps` shadows `options` with its own steps, so the chain reads take this copy.
  const chainOptions = { homeDir: options.homeDir };

  /**
   * The reading of a line record: the named id via the engine's one find-and-refuse (`cycleRecordOrRefuse`),
   * or the default line via `resolveDefaultCycle` (explicit pointer first, then the single line holding
   * nodes; none and several refuse). The table is `readStateLedger`'s — normalized once, so a hand-edited
   * entry cannot crash this reader.
   */
  async function resolveCycle(targetCycle: string | undefined): Promise<CycleRecord> {
    const ledger = await readStateLedger(paths);
    if (targetCycle !== undefined) return cycleRecordOrRefuse(paths, ledger, targetCycle);
    const pick = resolveDefaultCycle(ledger);
    if (pick.kind === 'none') {
      throw new RecordError(
        'cycle_not_found',
        paths.stateJson,
        'no running cycle to act on (name one with { cycle }); nothing was changed',
      );
    }
    if (pick.kind === 'several') {
      throw new RecordError(
        'cycle_not_found',
        paths.stateJson,
        `${severalRunningCyclesSentence(pick.ids)} (name one with { cycle }); nothing was changed`,
      );
    }
    return pick.cycle;
  }

  function heldNodeId(cycle: CycleRecord, targetNode: string | undefined): string {
    if (targetNode !== undefined && targetNode !== '') return targetNode;
    const [first] = cycleHoldingIds(cycle);
    if (first !== undefined) return first;
    throw new Error(
      `cycle "${String(cycle.id ?? '')}" holds no node to act on; name one with { node }`,
    );
  }

  /** The ticket of one cell as it is on disk, or `null` when absent or not an object — the read side presumes no shape (`pending` is not a verdict). */
  async function ticketOf(cycleId: string, nodeId: string): Promise<Record<string, unknown> | null> {
    const read = await readJsonFile(signalPath(paths, cycleId, nodeId), `signals/${cycleId}/${nodeId}.json`);
    return read.kind === 'present' && read.value !== null && typeof read.value === 'object'
      ? (read.value as Record<string, unknown>)
      : null;
  }

  /** The refusal of a close with nothing to settle: no verdict on disk (absent ticket, or the `pending` mark a re-run leaves) — the criterion and sentence come from `settleGate`. */
  function nothingToSettle(cycleId: string, nodeId: string, reason: string): RecordError {
    return new RecordError(
      'nothing_to_settle',
      signalPath(paths, cycleId, nodeId),
      `${reason}; nothing was changed.`,
    );
  }

  /** The claim of a dispatch that opened a session: this cell's `started` marker, so the plan no longer counts it as dispatchable. */
  async function writeStartedMarker(cycleId: string, nodeId: string): Promise<void> {
    const text = `${process.pid} started ${nowSeconds()}\n`;
    await atomicWriteBytes(startedMarkerPath(paths, cycleId, nodeId), textBytes(text));
  }

  function claimMissingError(nodeId: string, session: OpenedSession, error: unknown): Error {
    const reason = messageOf(error);
    const opened = session.sessionId === undefined ? 'the session' : `session ${session.sessionId}`;
    return new Error(
      `the \`started\` claim for ${short(nodeId)} could not be written (${reason}). ` +
        `${opened} is out already, but the claim that says so is missing: dispatching this cell ` +
        'again would open a second session. Write the claim before anything else.',
      { cause: error },
    );
  }

  /**
   * The opening of one dispatch-shaped call, shared by the dispatch, its rehearsal and the settle scene:
   * the line, the node, the node's graph record, and the cell's disk facts (`node … not found` is the one
   * refusal of a node absent from the graph).
   */
  async function dispatchScene(input: ConductorTarget | undefined): Promise<{
    cycle: CycleRecord;
    cycleId: string;
    nodeId: string;
    known: NodeRecord;
    material: CellMaterial;
  }> {
    const cycle = await resolveCycle(input?.cycle);
    const cycleId = String(cycle.id ?? '');
    const nodeId = heldNodeId(cycle, input?.node);
    const known = await dag.get(nodeId);
    if (known === null) {
      throw new Error(`node ${nodeId} not found`);
    }
    return { cycle, cycleId, nodeId, known, material: await materialOf(root, cycleId, nodeId) };
  }

  /**
   * The line's own schedule gate (`cycleScheduleBlock`): a paused or an archived line opens nothing new.
   * A dispatch and its rehearsal ask it before any plugin gate — a landed prompt with no `started` stamp
   * counts as a dispatch by the material gate, and without this question such a cell would pull a fresh
   * session out of a line that has none to give. The block's own sentence is the refusal (it already
   * names the way back).
   */
  async function refuseBlockedSchedule(cycle: CycleRecord): Promise<void> {
    const block = cycleScheduleBlock(cycle, (await readGraphSnapshot(paths)).nodes);
    if (block !== null) {
      throw new RecordError('dispatch_blocked', paths.stateJson, `${block}; nothing was opened`);
    }
  }

  /**
   * The two gates of a settle, and the scene they read: the line must hold the node, and the ticket on disk must
   * state a verdict. The write and its rehearsal share this one block — a rehearsal refuses exactly what the write
   * refuses (refusing is not a write), and neither copies the other's sentences.
   */
  async function settleScene(input: ConductorTarget | undefined): Promise<{
    cycle: CycleRecord;
    cycleId: string;
    nodeId: string;
    sig: Record<string, unknown>;
  }> {
    assertLedgerInitialized(paths);
    const { cycle, cycleId, nodeId } = await dispatchScene(input);
    // Gate one of the closing: the node must be on this line's claim list (the same gate as the closing itself).
    // The claim is read in one place for every shape on disk (`cycleHoldingIds`): the canonical `[{ id, since }]`
    // and the bare id string an older disc carries. The refusal is the one not_holding error (`notHoldingError`)
    // the ticket gate and the closing verb throw too.
    const inHand = cycleHoldingIds(cycle).includes(nodeId);
    if (!inHand) {
      throw notHoldingError(paths, cycle, nodeId, '; there is nothing to settle');
    }
    // Gate two of the closing: the ticket has to be on disk and it has to state a result. A missing ticket, or one
    // still pending, is a blocker (nothing was handed in, or it is a re-run marker) — there is no verdict to
    // settle, and not one byte moves. The criterion is the planner's one gate (`settleGate`).
    const sig = await ticketOf(cycleId, nodeId);
    const gate = settleGate(cycleId, nodeId, sig);
    if (!gate.ok) throw nothingToSettle(cycleId, nodeId, gate.reason);
    return { cycle, cycleId, nodeId, sig: gate.ticket };
  }

  /**
   * The scene one plugin context is built on: the line and the node it stands on (both absent for a
   * plugin command run from outside the pipeline, which stands on neither), the ticket already read,
   * and whether this is a rehearsal (`preview: true`, where `run` refuses).
   */
  interface PluginScene {
    readonly cycle: CycleRecord | null;
    readonly nodeId: string | null;
    readonly sig?: unknown;
    readonly preview?: boolean;
  }

  /**
   * The one factory of a plugin round's context: the folders, the context itself (built on the scene
   * the caller already read) and where its WARNING lines land.
   *
   * Every door a plugin is asked through goes through here — the three timings (`offer` / `check` on
   * the close and the dispatch, and their rehearsals) and the command word, which hands an empty line
   * and node in. A rehearsal asks the same scene with `preview: true`, and there `run` refuses — the
   * plugin may read (`knob`, `reading`, `capture`), and an effect waits for the real timing.
   */
  async function pluginContext(
    scene: PluginScene,
    assembly: PluginAssembly = pluginAssemblyOf(root, options.pluginsDir, CORE_COMMAND_WORDS, options.disabledPlugins),
  ): Promise<{ assembly: PluginAssembly; folders: PluginFolder[]; ctx: PluginContext; warnings: string[] }> {
    const warnings: string[] = [];
    const folders = await assembly.folders();
    const ctx = createContext({
      root,
      folders,
      assembly,
      homeDir: options.homeDir,
      warnings,
      cycle: (scene.cycle ?? {}) as Record<string, unknown>,
      nodeId: scene.nodeId,
      sig: scene.sig ?? null,
      dag: await readGraphSnapshot(paths),
      target: null,
      ...(scene.preview === true ? { preview: true } : {}),
    });
    return { assembly, folders, ctx, warnings };
  }

  /**
   * Land every offer one seam collected, inside the settle's transaction: each insertion is applied with
   * the seam's own anchors (the close seam's closed node and the node this close would have opened next,
   * the drain seam's sinks), its node colors into this line's subgraph, and a landing that fails after the
   * node was added is contained here — a landed node is this line's work, never left reading `unassigned`,
   * and the failure folds to one WARNING line.
   *
   * `onInserted` is the caller's count: it is called the moment `dag.add` lands the node, because a node on
   * the graph is an insertion even when the rest of that landing fails, so the drain gate must see it.
   */
  async function landOffers(
    cycleId: string,
    offers: readonly NormalizedOffer[],
    anchors: { readonly closed: string | readonly string[] | null; readonly target: string | null },
    warnings: string[],
    onInserted: () => void,
  ): Promise<void> {
    for (const offer of offers) {
      const landed: string[] = [];
      try {
        const applied = await applyInsertion(root, dag, offer, anchors.closed, anchors.target, {
          onAdded: (id) => {
            onInserted();
            landed.push(id);
          },
        });
        await cycles.attach(cycleId, applied.nodeId);
      } catch (error) {
        // The aftermath of a half-landed insertion: the node is on the graph but uncolored, so the catch
        // colors it in anyway — a landed node belongs to the line, never to nobody (uncolored, the
        // subgraph would read finished and the same round would read the milestone over work nobody owns).
        // The plugin's failure itself still folds to a WARNING line.
        for (const id of landed) await cycles.attach(cycleId, id);
        warnings.push(warnLine(offer.plugin, 'failed', error));
      }
    }
  }

  /**
   * The settle: one node's end, recorded — and the whole close-time seam under the same lock.
   *
   * The gates first (the line must hold the node; the ticket must be on disk with a verdict), then one
   * transaction holding the record tree's lock through **four steps, strictly serial**:
   *
   * 1. the settle itself: the verdict into `path`, the claim laid down, the graph node marked;
   * 2. every ('close', 'insert') node-level plugin is asked and landed — an offer lands its node into
   *    the graph and colors it into this line's subgraph. **Any insertion ends the round here**: the
   *    subgraph is not drained, and the drain seam is not asked.
   * 3. only when the line's subgraph has no unfinished node left and nothing is held, the
   *    ('cycle_drain', 'insert') plugins are asked and landed the same way;
   * 4. only when no drain plugin inserted anything (the subgraph is still fully delivered) the line
   *    reads as archived from here on — a derived reading, not one byte: the milestone is the state.
   *
   * The seam is asked on a snapshot of the scene taken after the settle, inside the lock: the plugins
   * judge the records as they now stand, and no writer can interleave between the insertions and the
   * drain reading. No slot is filled, no line is parked, no material lands and no session opens — those
   * are the applier's steps (`applySteps`), and which node they touch is the plan's answer.
   *
   * The close seam's target is the node this close **would have opened next** — the head of the
   * slot-filling list the criteria name, read before anything is inserted. An offered node is wired in
   * front of it, so the ordinary ranking picks the inserted node before the work that was going to run.
   */
  const settleNode = async (input: ConductorTarget | undefined): Promise<CycleRecord> => {
    const { cycleId, nodeId } = await settleScene(input);
    return withLedgerLock(paths, async () => {
      // The first thing under the lock: the line and the ticket are read again, and the settle answers to these
      // bytes — the gates are the same ones the rehearsal ran, judged on the records as they stand now.
      const line = await resolveCycle(cycleId);
      const ticket = await ticketOf(cycleId, nodeId);
      const gate = settleGate(cycleId, nodeId, ticket);
      if (!gate.ok) throw nothingToSettle(cycleId, nodeId, gate.reason);
      const settle = await settleClose(root, line, nodeId, gate.ticket, { homeDir: options.homeDir });
      const target = settle.filled[0]?.id ?? null;
      // Transactional: the records the round writes are snapshotted first — and the node directories are
      // counted with them, because the seams' `dag.add` sets directories and session notes up inside the
      // transaction and a byte snapshot does not carry them. A mid-way failure puts both back.
      return recordTransaction(
        {
          files: [paths.stateJson, paths.ideasJson],
          dirs: [paths.nodesDir],
          discard: (id) => {
            rmSync(nodeDir(paths, id), { recursive: true, force: true });
            rmSync(sessionNotePath(paths, id), { force: true });
          },
        },
        async () => {
          // ── step 1: the settle, and only the settle ──
          await cycles.close(cycleId, { node: nodeId, result: settle.outcome });
          await dag.setStatus(nodeId, settle.delivered ? 'completed' : 'shelved');
          let warnings: string[] = [];
          let inserted = 0;
          let current = await cycles.show(cycleId);
          // ── step 2: the node-level close seam, asked and landed inside this same lock ──
          // The seam's assembly is kept for the drain seam below: one transaction, one scan of the
          // plugin directory — the two seams of a settle read the same folders.
          const seam = await pluginContext({ cycle: current, nodeId, sig: gate.ticket });
          {
            warnings = seam.warnings;
            const offers = await collectOffers('close', seam.ctx, seam.folders, seam.warnings, false, seam.assembly);
            await landOffers(cycleId, offers, { closed: nodeId, target }, warnings, () => {
              inserted += 1;
            });
          }
          current = await cycles.show(cycleId);
          if (inserted === 0) {
            // ── step 3: the drain seam — only a finished subgraph with an empty hand reaches it ──
            const nodesNow = (await readGraphSnapshot(paths)).nodes;
            if (cycleDrainReady(current, nodesNow)) {
              // The drain has no "next node" to splice in front of: its insertions hang behind every sink
              // of the subgraph, so a landed round is downstream of the delivered bundle as a whole, not
              // of one step.
              const sinks = cycleSinkIds(current, nodesNow);
              const drain = await pluginContext({ cycle: current, nodeId: null }, seam.assembly);
              const drainOffers = await collectOffers('cycle_drain', drain.ctx, drain.folders, drain.warnings, false, drain.assembly);
              warnings = [...warnings, ...drain.warnings];
              await landOffers(cycleId, drainOffers, { closed: sinks, target: null }, warnings, () => {
                inserted += 1;
              });
              current = await cycles.show(cycleId);
            }
          }
          // ── step 4: archive is a reading, not a byte — a drained line no drain plugin re-opened reads
          // as archived (the milestone) from here on; every gate and listing derives it.
          warningsByResult.set(current, warnings);
          return current;
        },
      );
    });
  };

  /**
   * Which model route this dispatch opens with, **for one host**: the call's own name > the chain's
   * `model` map read for `host`, then nothing — and nothing leaves the target host's own default in
   * charge.
   *
   * `host` is not a detail of the reading, it is its subject: the `model` cell is a map of host to
   * route, and a route one harness spells one way is a word another may not resolve. So the host is
   * resolved **first** (`hostOf`) and handed in here; a reading that named no host would be answering
   * for no host, which is the leak this shape closes.
   *
   * `named` (the call's own `--model`) still wins outright: it is the person saying "this one, now",
   * and that is an instruction rather than an inheritance.
   */
  async function modelOf(
    line: CycleRecord,
    nodeId: string,
    named: string | undefined,
    host: string | undefined,
  ): Promise<string | undefined> {
    if (named !== undefined && named !== '') return named;
    const target = host ?? options.drivingHost;
    const policy = await cycleModel(root, {
      homeDir: options.homeDir,
      cycle: String(line.id ?? ''),
      node: nodeId,
      ...(target === undefined ? {} : { host: target }),
      ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
    });
    if (policy !== undefined) return policy;
    // The machine's own default fills the driving host's key and no other: one env value cannot name a
    // route for a harness it was never written for.
    const fromEnv = envModel();
    if (fromEnv === undefined) return undefined;
    return target === undefined || options.drivingHost === undefined || target === options.drivingHost
      ? fromEnv
      : undefined;
  }

  /** Which harness opens this cell: call override > node > cycle > project; absent leaves the driving host in charge. */
  async function hostOf(line: CycleRecord, nodeId: string, named: string | undefined): Promise<string | undefined> {
    if (named !== undefined && named !== '') return named;
    return cycleHost(root, { homeDir: options.homeDir, cycle: String(line.id ?? ''), node: nodeId });
  }

  /**
   * The mechanical steps behind a plan, in one place: claim the nodes the line has free slots for, hand the
   * cells in hand to the executor, and park a line that stopped with nothing left to run.
   *
   * One reading, then the steps in this order: `pinSlots` says who may be claimed (the head of the graph's
   * ordering within the line's own subgraph, as many as the line's `parallel` has room for), the claims are
   * written, the plan is read on that state (a `dispatch` is the cells in hand whose session is not out yet),
   * and the executor is called when this caller opens sessions. A stop with nothing in hand parks the line
   * only as a reading — a paused or archived line answers its own stop, and nothing is recorded for it.
   *
   * The executor is handed in as a function by the caller (`advance` passes the namespace's own dispatch),
   * so this one implementation serves `close` (no session) and `advance` (with sessions) alike.
   */
  async function applySteps(
    cycleId: string,
    options: {
      openSessions: boolean;
      dispatch?: (nodeId: string) => Promise<DispatchReceipt>;
    },
  ): Promise<AdvanceReceipt> {
    const line = await resolveCycle(cycleId);
    const pinned: string[] = [];
    for (const pick of await pinSlots(root, line, chainOptions)) {
      await cycles.hold(cycleId, pick.id);
      pinned.push(pick.id);
    }
    const plan = await planNext(root, { cycle: cycleId }, chainOptions);
    const dispatches: Array<{ node_id: string; receipt: DispatchReceipt }> = [];
    const failures: AdvanceFailure[] = [];
    if (plan.action === 'dispatch' && options.openSessions && options.dispatch !== undefined) {
      // Isolate each cell in a parallel wave so one host's refusal does not abort ready siblings.
      for (const cell of plan.nodes) {
        try {
          dispatches.push({ node_id: cell.node_id, receipt: await options.dispatch(cell.node_id) });
        } catch (error) {
          failures.push({ node_id: cell.node_id, error: messageOf(error) });
        }
      }
    }
    const after = await planNext(root, { cycle: cycleId }, chainOptions);
    return {
      cycle: cycleId,
      pinned,
      dispatches,
      ...(failures.length > 0 ? { failures } : {}),
      plan: after,
    };
  }

  const base: Omit<ConductorNamespace, 'advance'> = {
    next: async (input) => {
      const query = input ?? {};
      const plan = await planNext(root, query, { homeDir: options.homeDir });
      const faults = await readRelayFaults(root);
      const directId = 'node_id' in plan && typeof plan.node_id === 'string' ? plan.node_id : undefined;
      const listIds = 'nodes' in plan && Array.isArray(plan.nodes)
        ? plan.nodes
            .map((item) => (typeof item === 'object' && item !== null && 'node_id' in item && typeof item.node_id === 'string' ? item.node_id : undefined))
            .filter((id): id is string => id !== undefined)
        : [];
      const faultNodeId = [directId, ...listIds].find((id) => id !== undefined && faults[id] !== undefined);
      if (faultNodeId !== undefined) {
        return { ...plan, last_relay_fault: faults[faultNodeId] } as NextPlan;
      }
      return plan;
    },

    prepare: async (input) => {
      const cycle = await resolveCycle(input?.cycle);
      const cycleId = String(cycle.id ?? '');
      return prepareDispatch(
        root,
        { cycle: cycleId, ...(input?.node === undefined || input.node === '' ? {} : { node: input.node }) },
        {
          homeDir: options.homeDir,
          pluginsDir: options.pluginsDir,
          disabledPlugins: options.disabledPlugins,
          ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
        },
      );
    },

    handoff: async (input) => {
      assertLedgerInitialized(paths);
      const cycleId = input?.cycle;
      const nodeId = input?.node;
      if (typeof cycleId !== 'string' || cycleId === '' || typeof nodeId !== 'string' || nodeId === '') {
        throw new TypeError('conductor.handoff needs { cycle, node, status, summary } (outputs optional)');
      }
      const status = input.status;
      if (!HANDOFF_RESULTS.includes(status)) {
        throw new Error(
          `a ticket's status must be one of ${JSON.stringify([...HANDOFF_RESULTS].sort())}; ` +
            'a `pending` ticket is the mark a retry leaves behind (ledger.cycles.retry), ' +
            'not one a session files',
        );
      }
      const summary = input.summary;
      if (typeof summary !== 'string') {
        throw new TypeError('conductor.handoff needs a one-line summary (a string)');
      }
      const outputs = input.outputs ?? {};
      if (outputs === null || typeof outputs !== 'object' || Array.isArray(outputs)) {
        throw new TypeError('conductor.handoff outputs must be a JSON object');
      }
      // Two gates first, and the refusal writes nothing: the line must exist and the node must be on its
      // claim list — a ticket vouching for work nobody ran is worse than no ticket. The refusal is the one
      // not_holding error (`notHoldingError`).
      const cycle = await resolveCycle(cycleId);
      if (!cycleHoldingIds(cycle).includes(nodeId)) {
        throw notHoldingError(
          paths,
          cycle,
          nodeId,
          '; nothing was written. A node this line already closed out is the usual reason: ' +
            'put it back in play and pin the line on it again.',
        );
      }
      // The ticket's six keys land in the fixed shape and key order; the write is atomic, and a second ticket
      // for the same node is legitimate (a session changing its own answer overwrites it just the same).
      const record: HandoffRecord = {
        cycle: cycleId,
        node: nodeId,
        status,
        summary,
        outputs: outputs as Record<string, unknown>,
        timestamp: nowSeconds(),
      };
      await atomicWriteJson(signalPath(paths, cycleId, nodeId), record, jsonOptionsForRecord('signal'));
      return record;
    },

    dispatch: async (input) => {
      // The cell's disk facts come off the one scene reading; the prompt material this call hands over stays `material`.
      const { cycle, cycleId, nodeId, known, material: cell } = await dispatchScene(input);
      const nodeTitle = String(known.title ?? '');
      // The claim of an earlier dispatch, read first: this cell's session is out already, so there is
      // nothing to open and nothing to write — one executor call here would be a second session.
      if (cell.started) {
        return {
          action: 'already_open',
          cycle: cycleId,
          node_id: nodeId,
          node_title: nodeTitle,
          prompt: launchPromptPath(paths, cycleId, nodeId),
          prompt_text: promptTextOf(nodeId),
        };
      }
      await refuseBlockedSchedule(cycle);
      const {
        assembly,
        folders,
        ctx,
        warnings,
      } = await pluginContext({ cycle, nodeId });
      const reasons = await collectGates('dispatch', ctx, folders, warnings, false, assembly);
      if (reasons.length > 0) {
        throw new RecordError(
          'dispatch_blocked',
          paths.stateJson,
          `dispatch of node "${nodeId}" is blocked by plugin gate(s):\n` +
            reasons.map((reason) => `  - ${reason}`).join('\n'),
        );
      }
      if (executor === undefined) {
        throw new Error('conductor.dispatch needs an injected executor (RecordOpenOptions.executor)');
      }
      const promptPath = launchPromptPath(paths, cycleId, nodeId);
      let material: { readonly prompt: string; readonly prompt_text: string };
      if (cell.prompt_on_disk) {
        material = { prompt: promptPath, prompt_text: promptTextOf(nodeId) };
      } else {
        const prepared = await prepareDispatch(
          root,
          { cycle: cycleId, node: nodeId },
          {
            homeDir: options.homeDir,
            pluginsDir: options.pluginsDir,
            assembly,
            ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
          },
        );
        const slot = prepared.nodes[0];
        if (slot === undefined || slot.node_id !== nodeId) {
          throw new Error(
            `node ${nodeId} is not on this dispatch's list (not in hand, its session is ` +
              'already out, or it already filed a ticket); nothing was prepared',
          );
        }
        material = slot;
      }
      const host = await hostOf(cycle, nodeId, input?.host);
      const model = await modelOf(cycle, nodeId, input?.model, host);
      const dryRun = envSpawnDryRun();
      const request: DispatchRequest = {
        cycle: cycleId,
        node: nodeId,
        role: 'execute',
        // The node's own plugin identity, as the record states it: an executor side that needs to
        // tell a plugin-inserted step from a person's reads it here, not off the records again.
        ...(known.inserted_by === undefined ? {} : { inserted_by: known.inserted_by }),
        prompt: material.prompt_text,
        ...(model === undefined ? {} : { model }),
        ...(host === undefined ? {} : { host }),
        ...(dryRun ? { dryRun: true } : {}),
      };
      const session = await executor.dispatch(request);
      // The claim lands only after the session is out: success is never handed back without it — a missing
      // claim would let the next dispatch open a second session (a claim that cannot be written throws with
      // the session id, instead of folding into a warning). A drill opens no session, so it claims nothing:
      // the cell stays dispatchable and a rehearsal never has to be unwound.
      if (!dryRun) {
        try {
          await writeStartedMarker(cycleId, nodeId);
        } catch (error) {
          throw claimMissingError(nodeId, session, error);
        }
        await clearRelayFault(root, nodeId);
      }
      const receipt: DispatchReceipt = {
        action: 'opened',
        cycle: cycleId,
        node_id: nodeId,
        node_title: nodeTitle,
        prompt: material.prompt,
        prompt_text: material.prompt_text,
        session,
      };
      warningsByResult.set(receipt, warnings);
      return receipt;
    },

    /**
     * The rehearsal of one dispatch: the same gates (a dispatch-time block is reported, not thrown) and the same
     * resolution chains, with the material only *named*. Nothing is claimed, nothing is landed, and the executor is
     * not asked for a session — a rehearsal is a reading of what the real call would hand over.
     */
    dispatchPreview: async (input) => {
      const { cycle, cycleId, nodeId, known, material: cell } = await dispatchScene(input);
      // The schedule gate is part of what the rehearsal rehearses: it refuses the same way the real call
      // would — the exception itself, not a row in `blocked` (the block is the line's own gate, not a
      // plugin's reason).
      await refuseBlockedSchedule(cycle);
      const { assembly, folders, ctx, warnings } = await pluginContext({ cycle, nodeId, preview: true });
      const blocked = await collectGates('dispatch', ctx, folders, warnings, true, assembly);
      const prompt = launchPromptPath(paths, cycleId, nodeId);
      const host = await hostOf(cycle, nodeId, input?.host);
      const model = await modelOf(cycle, nodeId, input?.model, host);
      return {
        action: 'dispatch' as const,
        dry_run: true as const,
        cycle: cycleId,
        node_id: nodeId,
        node_title: String(known.title ?? ''),
        prompt,
        prompt_text: promptTextOf(nodeId),
        material: (cell.prompt_on_disk ? 'on_disk' : 'to_land') as 'on_disk' | 'to_land',
        ...(model === undefined ? {} : { model }),
        ...(host === undefined ? {} : { host }),
        blocked,
        warnings,
      };
    },

    settle: async (input) => {
      const settled = await settleNode(input);
      const settledNode = input?.node;
      if (typeof settledNode === 'string' && settledNode !== '') {
        await clearRelayFault(root, settledNode);
      }
      return settled;
    },

    startedHolding: async (input) => {
      assertLedgerInitialized(paths);
      const cycle = await resolveCycle(input?.cycle);
      const cycleId = String(cycle.id ?? '');
      return cycleHoldingIds(cycle).filter((nodeId) => isFileThere(startedMarkerPath(paths, cycleId, nodeId)));
    },

    settlePreview: async (input) => {
      const { cycle, cycleId, nodeId, sig } = await settleScene(input);
      const { assembly, folders, ctx, warnings } = await pluginContext({ cycle, nodeId, sig, preview: true });
      const settle = await settleClose(root, cycle, nodeId, sig, { homeDir: options.homeDir });
      const target = settle.filled[0]?.id ?? null;
      const offers = await collectOffers('close', ctx, folders, warnings, true, assembly);
      const plan = await planNext(root, { cycle: cycleId, after: nodeId }, { homeDir: options.homeDir });
      return {
        action: 'settle' as const,
        dry_run: true as const,
        cycle: cycleId,
        node_id: nodeId,
        result: settle.outcome,
        delivered: settle.delivered,
        graph: (settle.delivered ? 'completed' : 'shelved') as 'completed' | 'shelved',
        target,
        filled: settle.filled.map((row) => row.id),
        seam: offers.map((offer) => ({
          plugin: offer.plugin,
          title: offer.title,
          identity: offer.identity,
          note: offer.note,
          why: offer.why,
        })),
        warnings,
        plan,
      };
    },

    close: async (input) => {
      const settled = await settleNode(input);
      if (typeof input?.node === 'string' && input.node !== '') {
        await clearRelayFault(root, input.node);
      }
      const cycleId = String(settled.id ?? '');
      await applySteps(cycleId, { openSessions: false });
      const after = await cycles.show(cycleId);
      // The WARNING lines belong to the record this call hands back: the settle's own reading is carried over.
      warningsByResult.set(after, warningsOf(settled));
      return after;
    },

    pluginCommand: async (input) => {
      const word = String(input?.word ?? '');
      const argv = [word, ...(input?.argv ?? []).map(String)];
      const answer: PluginCommandAnswer = { word, plugin: null, ran: false, text: null, code: null, error: null };
      if (word === '') {
        answer.error = 'a plugin command needs a word';
        return answer;
      }
      // The context is the same one a timing's door gets, through the one factory. A plugin word run from
      // outside the pipeline stands on no node and no line, so the scene hands both cells empty; a caller
      // that already assembled the round hands its scan over (`input.assembly`), so nothing is read twice.
      const { assembly, folders, ctx, warnings } = await pluginContext({ cycle: null, nodeId: null }, input?.assembly);
      const route = await routeCommand(argv, folders, ctx, warnings, await assembly.routable());
      answer.plugin = route.plugin;
      answer.ran = route.ran;
      answer.text = route.text;
      answer.code = route.code;
      answer.error = route.error;
      return answer;
    },

    pluginCommands: async () => await pluginAssemblyOf(root, options.pluginsDir, CORE_COMMAND_WORDS, options.disabledPlugins).routable(),

    handoffForm: async (input) => {
      const cycle = await resolveCycle(input?.cycle);
      const cycleId = String(cycle.id ?? '');
      const nodeId = input?.node === undefined || input.node === '' ? undefined : String(input.node);
      const folders = await pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins).folders();
      // The reading slots are the ones this line asks for, resolved on the same chain the close judges with:
      // with a node named, that node's own layer counts too.
      const readings = await ticketReadings(root, folders, {
        homeDir: options.homeDir,
        cycle: cycleId,
        ...(nodeId === undefined ? {} : { node: nodeId }),
      });
      return { cycle: cycleId, readings: readings.map((slot) => ({ key: slot.key, ask: slot.ask })) };
    },

    doctor: async (input) => {
      const assembly = pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins);
      const folders: PluginFolder[] = await assembly.folders();
      const problems = [...(await assembly.scanProblems()), ...(await verifyPlugins(folders))];
      const shadows = shadowedKnobs(folders);
      const clashes = commandClashes(folders, CORE_COMMAND_WORDS);
      // The rehearsal gaps are a notice, never a declaration problem: the plugin still serves its timing, and a
      // `--dry-run` skip is where the gap is paid (one WARNING line on the round).
      const gaps = await previewGaps(folders);
      const pluginDetail = folders.length === 0
        ? `0 installed (the scan reads ${pluginsDirOf(root, options.pluginsDir)}; one folder per plugin)`
        : folders.length === 1
          ? '1 installed'
          : `${folders.length} installed`;
      const checks: DoctorCheck[] = [
        {
          name: 'plugins',
          ok: problems.length === 0,
          // The count, then one block per installed plugin (read off its declaration), then every bad
          // spot, then the freshness line: what is loaded stays loaded, so whoever changed a plugin can
          // read here why the change is not in force yet.
          detail: [pluginDetail, ...pluginListing(folders, skillNamesOf), ...problems, ...(gaps.length === 0
            ? []
            : ['', 'rehearsal (a --dry-run skips these, one WARNING line each):', ...gaps]), PLUGIN_LOAD_NOTE].join('\n'),
        },
        {
          name: 'knobs',
          ok: shadows.length === 0,
          detail: shadows.length === 0
            ? 'no declared knob shadows a built-in setting'
            : shadows.join('\n'),
        },
        {
          name: 'commands',
          ok: clashes.length === 0,
          detail: clashes.length === 0
            ? 'no plugin command claims a core word'
            : clashes.join('\n'),
        },
        ...(await recordChecks(paths, dag)),
        ...(await presetChecks(root, { homeDir: options.homeDir })),
        // The two cells about the shape of a stored route: a legacy one-word route (green, with the
        // hint that moves it on) and a map keyed by hosts this cell does not open on (red).
        ...(await modelChecks(root, { homeDir: options.homeDir })),
        // The two cells about which directory holds these records: they share `migrate`'s own
        // preconditions, so the check-up and the word that moves the records cannot disagree.
        ...(await migrationChecks(root, input?.git, options.gitTimeoutMs ?? DOCTOR_GIT_TIMEOUT_MS)),
        await mergeDriverCheck(root, input?.git, options.gitTimeoutMs ?? DOCTOR_GIT_TIMEOUT_MS),
      ];
      return { ok: checks.every((check) => check.ok), checks };
    },

    preflight: async (input) => {
      assertLedgerInitialized(paths);
      const cycle = await resolveCycle(input?.cycle);
      return preflightCycle(root, cycle, {
        homeDir: options.homeDir,
        drivingHost: options.drivingHost,
        preflightHost: options.preflightHost,
      });
    },
  };

  /**
   * The whole step: fill the line's free slots, hand the cells in hand to the executor, and park a line that
   * stopped with nothing left. This is the one composed word of this namespace, and its name says so — it is
   * `close`'s steps plus the session, called as one thing by a person, the relay and the shell alike.
   *
   * It does not settle anything: a line advances on the state it reads, and the node whose work ended is
   * recorded by `settle` (or by `close`, which settles and then takes these same steps without a session).
   */
  const advance = async (input?: ConductorAdvanceInput): Promise<AdvanceReceipt> => {
    const cycle = await resolveCycle(input?.cycle);
    const cycleId = String(cycle.id ?? '');
    const shared = {
      ...(input?.model === undefined ? {} : { model: input.model }),
      ...(input?.host === undefined ? {} : { host: input.host }),
    };
    return applySteps(cycleId, {
      openSessions: input?.openSessions !== false,
      dispatch: (nodeId) => base.dispatch({ cycle: cycleId, node: nodeId, ...shared }),
    });
  };

  return { ...base, advance };
}
