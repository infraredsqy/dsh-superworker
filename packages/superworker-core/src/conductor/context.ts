import { lstatSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { nowSeconds } from '../clock.ts';
import { envModel } from '../env.ts';
import { RecordError } from '../errors.ts';
import { discardNodeArtifacts } from '../dag.ts';
import type { Executor, OpenedSession } from '../executor.ts';
import { effortsOf, modelListedIn } from '../hosts/catalog.ts';
import type { HostModelsReading } from '../hosts/types.ts';
import {
  errorCodeOf,
  isExistingPath,
  isFileThere,
  messageOf,
  tryUnlinkWithRetry,
  unlinkWithRetry,
} from '../fs-helpers.ts';
import { readGraphSnapshot, readNodeTable, resolveNodeKey } from '../graph.ts';
import { assertLedgerInitialized } from '../initledger.ts';
import {
  atomicWriteBytes,
  exclusiveCreateBytes,
  recordTransaction,
  textBytes,
  utf8Text,
} from '../jsonio.ts';
import { withLedgerLock } from '../ledgerlock.ts';
import { dispatchingMarkerPath, signalPath, startedMarkerPath } from '../paths.ts';
import type { RecordPaths } from '../paths.ts';
import { materialOf, pinSlots, planNext, settleClose, settleGate, short } from '../planner.ts';
import type { CellMaterial } from '../planner.ts';
import type { ConductorTarget } from '../plan-types.ts';
import type { PrepareOptions } from '../prepare.ts';
import { createContext } from '../plugins/context.ts';
import { collectOffers } from '../plugins/host.ts';
import { pluginAssemblyOf, type PluginAssembly } from '../plugins/assembly.ts';
import type {
  NormalizedOffer,
  PluginContext,
  PluginFolder,
} from '../plugins/types.ts';
import { readHandoffTicket } from '../signals.ts';
import { washRelayFault } from '../relay-faults.ts';
import type { CycleRecord, NodeRecord } from '../types.ts';
import { CORE_COMMAND_WORDS } from '../words/core-words.ts';
import {
  cycleDrainReady,
  cycleHoldingIds,
  cycleHost,
  cycleSelection,
  cycleRecordOrRefuse,
  cycleScheduleBlock,
  cycleSinkIds,
  notHoldingError,
  readStateLedger,
  resolveDefaultCycle,
  severalRunningCyclesSentence,
} from '../cycles.ts';
import type {
  AdvanceReceipt,
  AdvanceFailure,
  ConductorNamespaceOptions,
  DispatchReceipt,
} from '../conductor.ts';
import type { DagNamespace, CyclesNamespace } from '../ledger.ts';
import { setWarnings } from './warnings.ts';
import { createSeamLanding } from './seam.ts';
import { createFaultObserver } from './observe.ts';
import { reviewForkBlock } from './review-fork.ts';

/**
 * Whether a pid names a process this machine still has: signal 0 asks existence, not permission —
 * a process that answers at all (even one this one may not signal) keeps its claim.
 */
function holderAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCodeOf(error) !== 'ESRCH';
  }
}

/**
 * Whether a `dispatching` placeholder names a holder still able to finish its claim. The first
 * word of the content is the holder's pid (`claimDispatch`'s own landing): a pid this machine no
 * longer finds is a dispatcher that died between winning the placeholder and landing its claim,
 * and content without a readable pid has no one a liveness probe could clear — both read as a
 * leftover a person would have had to delete by hand. On read errors, only `ENOENT` (the
 * placeholder vanished before it could be read) reads as gone; any other read failure (`EBUSY`,
 * `EACCES`, `EPERM`, ...) fails closed and keeps the claim so a transient disk error cannot open
 * a duplicate session.
 */
async function placeholderHolderGone(file: string): Promise<boolean> {
  let text: string;
  try {
    text = utf8Text(await readFile(file));
  } catch (error) {
    return errorCodeOf(error) === 'ENOENT';
  }
  const pid = Number.parseInt(text.trim().split(/\s+/u)[0] ?? '', 10);
  if (!Number.isInteger(pid) || pid <= 0) return true;
  return !holderAlive(pid);
}

interface DispatchClaim {
  readonly cycleId: string;
  readonly nodeId: string;
  readonly owner: string;
  readonly settled: number;
}

// A pid can open the same cell twice in one second, so the text alone cannot distinguish owners.
function placeholderOwner(path: string): string | undefined {
  const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return file?.isFile() ? `${file.dev}:${file.ino}:${file.ctimeNs}:${file.size}` : undefined;
}

// A node can be closed and held again within one clock tick. Only its own settlements
// distinguish those holds: a sibling finishing in parallel leaves this dispatch valid.
function holdOrdinal(cycle: CycleRecord, nodeId: string): number | undefined {
  if (!cycleHoldingIds(cycle).includes(nodeId)) return undefined;
  return (cycle.path ?? []).filter((step) => step?.node === nodeId).length;
}

/**
 * The scene one plugin context is built on: the line and the node it stands on (both absent for a
 * plugin command run from outside the pipeline, which stands on neither), the ticket already read,
 * and whether this is a rehearsal (`preview: true`, where `run` refuses).
 */
export interface PluginScene {
  readonly cycle: CycleRecord | null;
  readonly nodeId: string | null;
  readonly sig?: unknown;
  readonly preview?: boolean;
}

/** What every conductor verb group is wired over: the root, paths, executor and options, plus the shared scenes and gates of the pipeline steps. */
export interface ConductorContext {
  readonly root: string;
  readonly paths: RecordPaths;
  readonly executor: Executor | undefined;
  readonly options: ConductorNamespaceOptions;
  readonly dag: DagNamespace;
  readonly cycles: CyclesNamespace;
  /** The machine layer's home as one read for the planner calls: `applySteps` shadows `options` with its own steps, so the chain reads take this copy. */
  readonly chainOptions: { homeDir: string | undefined };
  /**
   * The reading of a line record: the named id via the engine's one find-and-refuse (`cycleRecordOrRefuse`),
   * or the default line via `resolveDefaultCycle` (explicit pointer first, then the single line holding
   * nodes; none and several refuse). The table is `readStateLedger`'s — normalized once, so a hand-edited
   * entry cannot crash this reader.
   */
  resolveCycle(targetCycle: string | undefined): Promise<CycleRecord>;
  /**
   * The node this call acts on, one reading for every dispatch-shaped gate and path: the caller's
   * own spelling resolved to the graph's full id (the one unique-prefix reading, `resolveNodeKey`),
   * or — unnamed — the first node the line holds. A spelling that names nothing falls through as it
   * came, and the scene's `node … not found` refusal still names it.
   */
  heldNodeId(cycle: CycleRecord, targetNode: string | undefined): Promise<string>;
  /** The refusal of a close with nothing to settle: no verdict on disk (absent ticket, or the `pending` mark a re-run leaves) — the criterion and sentence come from `settleGate`. */
  nothingToSettle(cycleId: string, nodeId: string, reason: string): RecordError;
  claimMissingError(nodeId: string, session: OpenedSession, error: unknown): Error;
  /**
   * The dispatch's mutual exclusion, judged under the record tree's lock: the claim and the
   * in-flight placeholder are re-read on the disk as it stands now — the same re-read a settle
   * judges its gates by — and the caller that finds neither takes the placeholder by exclusive
   * creation. A caller that lost the race answers `already_open` without consulting the executor.
   */
  claimDispatch(cycle: CycleRecord, nodeId: string): Promise<DispatchClaim | undefined>;
  /** Release this attempt's placeholder, stamping only a successful opening of the same hold; returns whether this call still owned the claim. */
  finishDispatch(claim: DispatchClaim, opened: { warnings: string[] } | null): Promise<boolean>;
  /** Write one machine-local relay-fault slot without throwing into the caller. */
  noteDispatchFault(cycleId: string, nodeId: string, error: unknown, source?: string): Promise<void>;
  /**
   * The opening of one dispatch-shaped call, shared by the dispatch, its rehearsal and the settle scene:
   * the line, the node, the node's graph record, and the cell's disk facts (`node … not found` is the one
   * refusal of a node absent from the graph).
   */
  dispatchScene(input: ConductorTarget | undefined): Promise<{
    cycle: CycleRecord;
    cycleId: string;
    nodeId: string;
    known: NodeRecord;
    material: CellMaterial;
  }>;
  /**
   * The line's own schedule gate (`cycleScheduleBlock`): a paused or an archived line opens nothing new.
   * A dispatch and its rehearsal ask it before any plugin gate — a landed prompt with no `started` stamp
   * counts as a dispatch by the material gate, and without this question such a cell would pull a fresh
   * session out of a line that has none to give. The block's own sentence is the refusal (it already
   * names the way back).
   */
  refuseBlockedSchedule(cycle: CycleRecord): Promise<void>;
  /**
   * The two gates of a settle, and the scene they read: the line must hold the node, and the ticket on disk must
   * state a verdict. The write and its rehearsal share this one block — a rehearsal refuses exactly what the write
   * refuses (refusing is not a write), and neither copies the other's sentences.
   */
  settleScene(input: ConductorTarget | undefined): Promise<{
    cycle: CycleRecord;
    cycleId: string;
    nodeId: string;
    sig: Record<string, unknown>;
  }>;
  /**
   * The one factory of a plugin round's context: the folders, the context itself (built on the scene
   * the caller already read) and where its WARNING lines land.
   *
   * Every door a plugin is asked through goes through here — the three timings (`offer` / `check` on
   * the close and the dispatch, and their rehearsals) and the command word, which hands an empty line
   * and node in. A rehearsal asks the same scene with `preview: true`, and there `run` refuses — the
   * plugin may read (`knob`, `reading`, `capture`), and an effect waits for the real timing.
   */
  pluginContext(
    scene: PluginScene,
    assembly?: PluginAssembly,
  ): Promise<{ assembly: PluginAssembly; folders: PluginFolder[]; ctx: PluginContext; warnings: string[] }>;
  reviewForkBlock(cycleId: string, dispatch?: { readonly targetHost?: string }): Promise<string | null>;
  /**
   * The options bag both `prepareDispatch` calls share: the machine home, the plugin folder, the
   * host-disabled names and the driving host, spelled once here. `dispatch`'s call hands the round's
   * own assembly in (already scanned for its gate), so the folder is not read a second time; `prepare`'s
   * lets the preparation read it.
   */
  prepareOptions(assembly?: PluginAssembly): PrepareOptions;
  /**
   * Land every offer one seam collected, inside the settle's transaction: each insertion is applied with
   * the seam's own anchors (the close seam's closed node and the node this close would have opened next,
   * the drain seam's sinks), its node colors into this line's subgraph, and a landing that fails after the
   * node was added is contained here — a landed node is this line's work, never left reading `unassigned`,
   * and the failure folds to one WARNING line.
   *
   * `onInserted` is the caller's count: it is called the moment `dag.add` lands the node, because a node on
   * the graph is an insertion even when the rest of that landing fails, so the drain gate must see it.
   *
   * The landing itself is the seam module's one reading (`conductor/seam.ts`, with the degradation-event
   * writes beside it); the context only wires it into the settle's orchestration.
   */
  landOffers(
    cycleId: string,
    offers: readonly NormalizedOffer[],
    anchors: { readonly closed: string | readonly string[] | null; readonly target: string | null },
    ctx: PluginContext,
    folders: readonly PluginFolder[],
    warnings: string[],
    onInserted: () => void,
  ): Promise<void>;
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
   *
   * `onSettledNode` hands the caller the node this settle actually closes — the caller's spelling
   * resolved (`heldNodeId`), the first held node when none was named — the moment the scene reads it,
   * so the caller's follow-up (the relay-fault wash) names the truly settled node instead of
   * re-guessing from its own input.
   */
  settleNode(
    input: ConductorTarget | undefined,
    onSettledNode?: (nodeId: string) => void,
  ): Promise<CycleRecord>;
  /**
   * The **bound selection** this dispatch opens with, **for one host**: the model route and its
   * thinking effort travel together. The call's own names (`named` model, `namedEffort`) win
   * outright — the person saying "this one, now" is an instruction rather than an inheritance — and
   * an effort named beside a model is the only way an effort beats the chain. Otherwise the chain's
   * `model` map is read for `host` (`cycleSelection`): the winning entry hands back model and
   * effort together, or neither — nothing leaves the target host's own default (model and default
   * effort) in charge.
   *
   * `host` is not a detail of the reading, it is its subject: the `model` cell is a map of host to
   * bound selection, and a route one harness spells one way is a word another may not resolve. So
   * the host is resolved **first** (`hostOf`) and handed in here; a reading that named no host would
   * be answering for no host, which is the leak this shape closes.
   *
   * The machine's own default fills the driving host's key and no other: one env value cannot name
   * a route for a harness it was never written for, and it names no effort — a bare word has no
   * effort bound to it.
   */
  selectionOf(
    line: CycleRecord,
    nodeId: string,
    named: string | undefined,
    namedEffort: string | undefined,
    host: string | undefined,
  ): Promise<{ readonly model?: string; readonly effort?: string }>;
  /** Which harness opens this cell: call override > node > cycle > project; absent leaves the driving host in charge. */
  hostOf(line: CycleRecord, nodeId: string, named: string | undefined): Promise<string | undefined>;
  /**
   * The catalog warnings the final selection of one dispatch (a call-time override included — the
   * resolution has already folded it in) carries, when the caller wired the `modelsCatalog` seam:
   * a route the served catalog does not list is named, and so is a bound effort the model's own
   * list contradicts. Every answer is a warning line, never a block — the route is the serving
   * host's own word, and an unconfirmed route is a fact to read before paying, not a refusal this
   * layer may invent. No seam, no catalog, a degraded (`supported: false`) or truncated
   * (`complete: false`) reading judging the model unknown: all silent. The route is matched whole,
   * the way the host spells it, so two providers listing one bare model name never lend each
   * other's entries.
   */
  selectionWarnings(
    host: string | undefined,
    selection: { readonly model?: string; readonly effort?: string },
  ): Promise<readonly string[]>;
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
  applySteps(
    cycleId: string,
    options: {
      openSessions: boolean;
      dispatch?: (nodeId: string, skipFault: () => void) => Promise<DispatchReceipt>;
    },
  ): Promise<AdvanceReceipt>;
}

/**
 * Validate and trim an explicit call-time `(model, effort)` selection: whitespace-only `effort`
 * is refused, and `effort` without a non-empty `model` is refused so it cannot be orphaned from
 * its route. Returns `undefined` when the call names neither (leaving the chain to decide).
 */
export function normalizeNamedSelection(
  path: string,
  named: string | undefined,
  namedEffort: string | undefined,
): { readonly model?: string; readonly effort?: string } | undefined {
  const trimmedModel = named === undefined ? undefined : named.trim();
  const trimmedEffort = namedEffort === undefined ? undefined : namedEffort.trim();
  if (namedEffort !== undefined && trimmedEffort === '') {
    throw new RecordError(
      'invalid_value',
      path,
      'effort must be a non-empty string when provided (omit it to use the model\'s default effort)',
    );
  }
  if (trimmedEffort !== undefined && (trimmedModel === undefined || trimmedModel === '')) {
    throw new RecordError(
      'invalid_value',
      path,
      `effort ${JSON.stringify(trimmedEffort)} requires a model: pass model beside effort, or omit effort`,
    );
  }
  if (trimmedModel !== undefined && trimmedModel !== '') {
    return { model: trimmedModel, ...(trimmedEffort === undefined ? {} : { effort: trimmedEffort }) };
  }
  return undefined;
}

/** Build the per-root context the conductor verb groups are wired over. */
export function createConductorContext(
  root: string,
  executor: Executor | undefined,
  options: ConductorNamespaceOptions,
  paths: RecordPaths,
  dag: DagNamespace,
  cycles: CyclesNamespace,
): ConductorContext {
  const chainOptions = { homeDir: options.homeDir };
  // The two families the orchestration calls into: the seam landing (offers become graph work)
  // and the observability writes (advance failures become machine-local slots). Their homes are
  // `conductor/seam.ts` and `conductor/observe.ts`; the context only wires them.
  const { landOffers } = createSeamLanding({ root, dag, cycles, options });
  const { noteDispatchFault } = createFaultObserver(root, options.drivingHost);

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

  async function heldNodeId(cycle: CycleRecord, targetNode: string | undefined): Promise<string> {
    if (targetNode !== undefined && targetNode !== '') {
      // The caller's spelling becomes the graph's own id before any gate or path reads it: the one
      // unique-prefix reading (`resolveNodeKey`), so an eight-character citation lands everywhere
      // below as the full id. A spelling that names nothing falls through as it came — the scene's
      // `node … not found` refusal still names the caller's own word.
      const { nodes } = await readNodeTable(paths);
      const key = resolveNodeKey(targetNode, nodes);
      return key ?? targetNode;
    }
    const [first] = cycleHoldingIds(cycle);
    if (first !== undefined) return first;
    throw new Error(
      `cycle "${String(cycle.id ?? '')}" holds no node to act on; name one with { node }`,
    );
  }

  function nothingToSettle(cycleId: string, nodeId: string, reason: string): RecordError {
    return new RecordError(
      'nothing_to_settle',
      signalPath(paths, cycleId, nodeId),
      `${reason}; nothing was changed.`,
    );
  }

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

  async function claimDispatch(cycle: CycleRecord, nodeId: string): Promise<DispatchClaim | undefined> {
    const cycleId = cycle.id;
    const settled = holdOrdinal(cycle, nodeId);
    if (settled === undefined) return;
    const marker = startedMarkerPath(paths, cycleId, nodeId);
    const placeholder = dispatchingMarkerPath(paths, cycleId, nodeId);
    return withLedgerLock(paths, async () => {
      // The one re-read under the lock: a claim or a placeholder that landed while this call was
      // preparing its material is a cell already spoken for — `already_open`, whatever the scene
      // read outside the lock said. Nothing else writes these two names, so inside the lock the
      // exclusive creation below cannot lose a race; the EEXIST reading stays for the disk's own
      // verdict all the same.
      if (isFileThere(marker)) return;
      // A prompt survives settlement. A late dispatch walking an earlier plan must not
      // launch that prompt again after the first opener has released its placeholder.
      if (holdOrdinal(await resolveCycle(cycleId), nodeId) !== settled) return;
      if (isFileThere(placeholder)) {
        // A placeholder whose holder died before its claim landed is not an occupied cell: the
        // file names the pid that wrote it, and a pid this machine no longer finds is a dead
        // holder — the placeholder is taken back here, so the cell returns to dispatchable
        // without a hand-deleted file. A holder that answers is a dispatch opening right now:
        // `already_open`, as ever. (The ledger lock itself has no such liveness read; this
        // liveness check is the placeholder's own.)
        if (!(await placeholderHolderGone(placeholder))) return;
        await unlinkWithRetry(placeholder);
      }
      try {
        await exclusiveCreateBytes(placeholder, textBytes(`${process.pid} dispatching ${nowSeconds()}\n`));
      } catch (error) {
        if (isExistingPath(error)) return;
        throw error;
      }
      try {
        const owner = placeholderOwner(placeholder);
        if (owner === undefined) throw new Error(`dispatching placeholder missing for ${nodeId}`);
        return { cycleId, nodeId, owner, settled };
      } catch (error) {
        await tryUnlinkWithRetry(placeholder);
        throw error;
      }
    });
  }

  async function finishDispatch(claim: DispatchClaim, opened: { warnings: string[] } | null): Promise<boolean> {
    const { cycleId, nodeId, owner, settled } = claim;
    const placeholder = dispatchingMarkerPath(paths, cycleId, nodeId);
    return withLedgerLock(paths, async () => {
      // No lock spans the executor. A replacement opener owns its own marker and fault.
      const current = placeholderOwner(placeholder);
      if (current !== undefined && current !== owner) return false;
      try {
        if (opened === null) {
          return current === owner && holdOrdinal(await resolveCycle(cycleId), nodeId) === settled;
        }
        if (holdOrdinal(await resolveCycle(cycleId), nodeId) !== settled) return false;
        if (current === undefined) {
          if (isFileThere(startedMarkerPath(paths, cycleId, nodeId))) return false;
          throw new Error(`dispatching placeholder missing for ${nodeId}`);
        }
        await writeStartedMarker(cycleId, nodeId);
        await washRelayFault(root, nodeId, opened.warnings);
        return true;
      } finally {
        if (current === owner) await tryUnlinkWithRetry(placeholder);
      }
    });
  }

  async function dispatchScene(input: ConductorTarget | undefined): Promise<{
    cycle: CycleRecord;
    cycleId: string;
    nodeId: string;
    known: NodeRecord;
    material: CellMaterial;
  }> {
    const cycle = await resolveCycle(input?.cycle);
    const cycleId = String(cycle.id ?? '');
    const nodeId = await heldNodeId(cycle, input?.node);
    const known = await dag.get(nodeId);
    if (known === null) {
      throw new Error(`node ${nodeId} not found`);
    }
    return { cycle, cycleId, nodeId, known, material: await materialOf(root, cycleId, nodeId) };
  }

  async function refuseBlockedSchedule(cycle: CycleRecord): Promise<void> {
    const block = cycleScheduleBlock(cycle, (await readGraphSnapshot(paths)).nodes);
    if (block !== null) {
      throw new RecordError('dispatch_blocked', paths.stateJson, `${block}; nothing was opened`);
    }
  }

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
    const sig = await readHandoffTicket(paths, cycleId, nodeId);
    const gate = settleGate(cycleId, nodeId, sig);
    if (!gate.ok) throw nothingToSettle(cycleId, nodeId, gate.reason);
    return { cycle, cycleId, nodeId, sig: gate.ticket };
  }

  const reviewBlock = (cycleId: string, dispatch?: { readonly targetHost?: string }) => reviewForkBlock(
    root, cycleId, { ...options, reviewFork: executor?.reviewFork }, dispatch,
  );

  async function pluginContext(
    scene: PluginScene,
    assembly: PluginAssembly = pluginAssemblyOf(root, options.pluginsDir, CORE_COMMAND_WORDS, options.disabledPlugins),
  ): Promise<{ assembly: PluginAssembly; folders: PluginFolder[]; ctx: PluginContext; warnings: string[] }> {
    const warnings: string[] = [];
    const folders = await assembly.folders();
    const cycleId = scene.cycle?.id;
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
      ...(typeof cycleId === 'string' ? { reviewForkBlock: () => reviewBlock(cycleId) } : {}),
      ...(scene.preview === true ? { preview: true } : {}),
    });
    return { assembly, folders, ctx, warnings };
  }

  function prepareOptions(assembly?: PluginAssembly): PrepareOptions {
    return {
      homeDir: options.homeDir,
      pluginsDir: options.pluginsDir,
      disabledPlugins: options.disabledPlugins,
      ...(assembly === undefined ? {} : { assembly }),
      ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
    };
  }

  const settleNode = async (
    input: ConductorTarget | undefined,
    onSettledNode?: (nodeId: string) => void,
  ): Promise<CycleRecord> => {
    const { cycleId, nodeId } = await settleScene(input);
    // The actually-settled node id, handed over before the lock: the scene has already resolved the
    // caller's spelling (or picked the first held node), and the caller's follow-up — the relay-fault
    // wash — needs that id, which it cannot re-derive when it named no node.
    onSettledNode?.(nodeId);
    return withLedgerLock(paths, async () => {
      // The first thing under the lock: the line and the ticket are read again, and the settle answers to these
      // bytes — the gates are the same ones the rehearsal ran, judged on the records as they stand now.
      const line = await resolveCycle(cycleId);
      const ticket = await readHandoffTicket(paths, cycleId, nodeId);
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
          discard: (id) => discardNodeArtifacts(paths, id),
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
            await landOffers(cycleId, offers, { closed: nodeId, target }, seam.ctx, seam.folders, warnings, () => {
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
              await landOffers(cycleId, drainOffers, { closed: sinks, target: null }, drain.ctx, drain.folders, warnings, () => {
                inserted += 1;
              });
              current = await cycles.show(cycleId);
            }
          }
          // ── step 4: archive is a reading, not a byte — a drained line no drain plugin re-opened reads
          // as archived (the milestone) from here on; every gate and listing derives it.
          setWarnings(current, warnings);
          return current;
        },
      );
    });
  };

  async function selectionOf(
    line: CycleRecord,
    nodeId: string,
    named: string | undefined,
    namedEffort: string | undefined,
    host: string | undefined,
  ): Promise<{ readonly model?: string; readonly effort?: string }> {
    const explicit = normalizeNamedSelection(paths.stateJson, named, namedEffort);
    if (explicit !== undefined) return explicit;
    const target = host ?? options.drivingHost;
    const bound = await cycleSelection(root, {
      homeDir: options.homeDir,
      cycle: String(line.id ?? ''),
      node: nodeId,
      ...(target === undefined ? {} : { host: target }),
      ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
    });
    if (bound !== undefined) {
      return { model: bound.model, ...(bound.effort === undefined ? {} : { effort: bound.effort }) };
    }
    // The machine's own default fills the driving host's key and no other: one env value cannot name a
    // route for a harness it was never written for, and a bare env word carries no effort.
    const fromEnv = envModel();
    if (fromEnv === undefined) return {};
    return target === undefined || options.drivingHost === undefined || target === options.drivingHost
      ? { model: fromEnv }
      : {};
  }

  async function hostOf(line: CycleRecord, nodeId: string, named: string | undefined): Promise<string | undefined> {
    if (named !== undefined && named !== '') return named;
    return cycleHost(root, { homeDir: options.homeDir, cycle: String(line.id ?? ''), node: nodeId });
  }

  async function selectionWarnings(
    host: string | undefined,
    selection: { readonly model?: string; readonly effort?: string },
  ): Promise<readonly string[]> {
    const model = selection.model;
    // The subject host is the one the selection itself resolved by (`selectionOf`'s own reading):
    // the cell's host, or the driving host when no layer names one.
    const target = host ?? options.drivingHost;
    if (model === undefined || target === undefined) return [];
    const read = options.modelsCatalog;
    if (read === undefined) return [];
    let catalog: HostModelsReading | null;
    try {
      catalog = await read(target);
    } catch {
      return [];
    }
    if (catalog === null) return [];
    const warnings: string[] = [];
    // The model-unlisted judgement asks the reading's own reach first: a truncated or degraded
    // reading names less than the host serves, and may not stand for "the host lacks it".
    if (catalog.supported && catalog.complete && !modelListedIn(catalog, model)) {
      warnings.push(
        `host "${target}" does not list model ${JSON.stringify(model)} in the catalog it serves; ` +
          'the route is unconfirmed here (a prefixed route must spell the model the way this host lists it)',
      );
    }
    if (selection.effort !== undefined) {
      const efforts = effortsOf(catalog, model);
      if (efforts !== undefined && !efforts.includes(selection.effort)) {
        warnings.push(
          `host "${target}" serves ${JSON.stringify(model)} without the configured effort ` +
            `${JSON.stringify(selection.effort)} (its catalog lists: ${efforts.join(', ')})`,
        );
      }
    }
    return warnings;
  }

  async function applySteps(
    cycleId: string,
    steps: {
      openSessions: boolean;
      dispatch?: (nodeId: string, skipFault: () => void) => Promise<DispatchReceipt>;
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
    if (plan.action === 'dispatch' && steps.openSessions && steps.dispatch !== undefined) {
      // One cell at a time, serially isolated: each dispatch is awaited here, and a refusal lands
      // in `failures` instead of aborting the siblings that follow it.
      for (const cell of plan.nodes) {
        let faultHandled = false;
        try {
          // An earlier opener may have already driven the rest of this wave to completion.
          // A stale sibling on the old list is no dispatch failure, even on a now archived line.
          if (plan.nodes.length > 1 && !cycleHoldingIds(await resolveCycle(cycleId)).includes(cell.node_id)) continue;
          dispatches.push({
            node_id: cell.node_id,
            receipt: await steps.dispatch(cell.node_id, () => {
              faultHandled = true;
            }),
          });
        } catch (error) {
          const message = messageOf(error);
          failures.push({ node_id: cell.node_id, error: message });
          if (!faultHandled) await noteDispatchFault(cycleId, cell.node_id, error);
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

  return {
    root,
    paths,
    executor,
    options,
    dag,
    cycles,
    chainOptions,
    resolveCycle,
    heldNodeId,
    nothingToSettle,
    claimMissingError,
    claimDispatch,
    finishDispatch,
    noteDispatchFault,
    dispatchScene,
    refuseBlockedSchedule,
    settleScene,
    pluginContext,
    reviewForkBlock: reviewBlock,
    prepareOptions,
    landOffers,
    settleNode,
    selectionOf,
    selectionWarnings,
    hostOf,
    applySteps,
  };
}
