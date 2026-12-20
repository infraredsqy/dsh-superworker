import { nowSeconds } from '../clock.ts';
import { envModel } from '../env.ts';
import { RecordError, isRecordError } from '../errors.ts';
import { discardNodeArtifacts } from '../dag.ts';
import type { Executor, OpenedSession } from '../executor.ts';
import { isExistingPath, isFileThere, messageOf, tryUnlinkWithRetry } from '../fs-helpers.ts';
import { readGraphSnapshot, readNodeTable, resolveNodeKey } from '../graph.ts';
import { assertLedgerInitialized } from '../initledger.ts';
import { atomicWriteBytes, exclusiveCreateBytes, recordTransaction, textBytes } from '../jsonio.ts';
import { withLedgerLock } from '../ledgerlock.ts';
import { dispatchingMarkerPath, signalPath, startedMarkerPath } from '../paths.ts';
import type { RecordPaths } from '../paths.ts';
import { materialOf, pinSlots, planNext, settleClose, settleGate, short } from '../planner.ts';
import type { CellMaterial } from '../planner.ts';
import type { ConductorTarget } from '../plan-types.ts';
import type { PrepareOptions } from '../prepare.ts';
import { createContext, warnLine } from '../plugins/context.ts';
import { collectOffers } from '../plugins/host.ts';
import { applyInsertion } from '../plugins/insertion.ts';
import { declaredKnobSpecs } from '../plugins/tables.ts';
import { dismissPluginEvent, recordPluginEvent } from '../plugin-events.ts';
import type { PluginEventInput } from '../plugin-events.ts';
import { recordRelayFault } from '../relay-faults.ts';
import {
  offlineFallbackLine,
  offlineSkipLine,
  resolveInsertRoute,
  type InsertRouteOverrides,
} from '../plugins/routing.ts';
import { pluginAssemblyOf, type PluginAssembly } from '../plugins/assembly.ts';
import type {
  NormalizedOffer,
  PluginContext,
  PluginFolder,
} from '../plugins/types.ts';
import { readHandoffTicket } from '../signals.ts';
import type { CycleRecord, NodeRecord } from '../types.ts';
import { CORE_COMMAND_WORDS } from '../words/core-words.ts';
import {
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
} from '../cycles.ts';
import type {
  AdvanceReceipt,
  AdvanceFailure,
  ConductorNamespaceOptions,
  DispatchReceipt,
} from '../conductor.ts';
import type { DagNamespace, CyclesNamespace } from '../ledger.ts';
import { setWarnings } from './warnings.ts';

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
  /** The claim of a dispatch that opened a session: this cell's `started` marker, so the plan no longer counts it as dispatchable. */
  writeStartedMarker(cycleId: string, nodeId: string): Promise<void>;
  claimMissingError(nodeId: string, session: OpenedSession, error: unknown): Error;
  /**
   * The dispatch's mutual exclusion, judged under the record tree's lock: the claim and the
   * in-flight placeholder are re-read on the disk as it stands now — the same re-read a settle
   * judges its gates by — and the caller that finds neither takes the placeholder by exclusive
   * creation. `true` lets the caller ask the executor for a session; `false` says the cell is
   * spoken for (a session already out, or another dispatch opening it right now), and the caller
   * answers `already_open` without consulting the executor.
   */
  claimDispatch(cycleId: string, nodeId: string): Promise<boolean>;
  /** The caller takes its in-flight placeholder back, best effort: after the claim landed, or when the session did not open. */
  withdrawDispatchClaim(cycleId: string, nodeId: string): Promise<void>;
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
  modelOf(
    line: CycleRecord,
    nodeId: string,
    named: string | undefined,
    host: string | undefined,
  ): Promise<string | undefined>;
  /** Which harness opens this cell: call override > node > cycle > project; absent leaves the driving host in charge. */
  hostOf(line: CycleRecord, nodeId: string, named: string | undefined): Promise<string | undefined>;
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
      dispatch?: (nodeId: string) => Promise<DispatchReceipt>;
    },
  ): Promise<AdvanceReceipt>;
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

  async function claimDispatch(cycleId: string, nodeId: string): Promise<boolean> {
    const marker = startedMarkerPath(paths, cycleId, nodeId);
    const placeholder = dispatchingMarkerPath(paths, cycleId, nodeId);
    return withLedgerLock(paths, async () => {
      // The one re-read under the lock: a claim or a placeholder that landed while this call was
      // preparing its material is a cell already spoken for — `already_open`, whatever the scene
      // read outside the lock said. Nothing else writes these two names, so inside the lock the
      // exclusive creation below cannot lose a race; the EEXIST reading stays for the disk's own
      // verdict all the same.
      if (isFileThere(marker) || isFileThere(placeholder)) return false;
      try {
        await exclusiveCreateBytes(placeholder, textBytes(`${process.pid} dispatching ${nowSeconds()}\n`));
      } catch (error) {
        if (isExistingPath(error)) return false;
        throw error;
      }
      return true;
    });
  }

  async function withdrawDispatchClaim(cycleId: string, nodeId: string): Promise<void> {
    // Never-throwing (`tryUnlinkWithRetry`): a placeholder that will not clear is left in place —
    // the cell then keeps answering `already_open`, a decidable state a person can clear by deleting
    // that one file, and never a second error covering the one being handed out.
    await tryUnlinkWithRetry(dispatchingMarkerPath(paths, cycleId, nodeId));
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

  function prepareOptions(assembly?: PluginAssembly): PrepareOptions {
    return {
      homeDir: options.homeDir,
      pluginsDir: options.pluginsDir,
      disabledPlugins: options.disabledPlugins,
      ...(assembly === undefined ? {} : { assembly }),
      ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
    };
  }

  async function landOffers(
    cycleId: string,
    offers: readonly NormalizedOffer[],
    anchors: { readonly closed: string | readonly string[] | null; readonly target: string | null },
    ctx: PluginContext,
    folders: readonly PluginFolder[],
    warnings: string[],
    onInserted: () => void,
  ): Promise<void> {
    // One merged knob table and one folder map for the whole landing: each offer's route question is
    // answered off the same picture, and a plugin that states no routing trio lands as it always has.
    const declaredKnobs = declaredKnobSpecs(folders);
    const byName = new Map(folders.map((folder) => [folder.name, folder] as const));
    for (const offer of offers) {
      const landed: string[] = [];
      try {
        // The route question first, the landing second: a skip answers before anything touches the
        // graph, a fallback rewrites the route, and both leave one recognizable line on the round's
        // warnings — the observation is data on the returned record, never a fault of the plugin.
        const folder = byName.get(offer.plugin);
        let route: InsertRouteOverrides | undefined;
        // Whether this round degraded (a skip answered, or a fallback rewrote the route): a
        // degraded round wrote its event slot and must not wash it; a clean trigger washes the
        // slot instead, so a slot says "the last trigger degraded" and lives until the same
        // plugin lands cleanly in this cycle again.
        let degraded = false;
        if (folder !== undefined) {
          const verdict = await resolveInsertRoute({
            root,
            cycleId,
            folder,
            ctx,
            declaredKnobs,
            homeDir: options.homeDir,
            ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
            ...(options.preflightHost === undefined ? {} : { probe: options.preflightHost }),
            warnings,
          });
          if (verdict.kind === 'skip') {
            warnings.push(offlineSkipLine(offer.plugin, verdict));
            await notePluginEvent({
              kind: 'skipped',
              cycle: cycleId,
              plugin: offer.plugin,
              targetHost: verdict.target,
              node: eventNodeOf(anchors),
            });
            continue;
          }
          if (verdict.kind === 'fallback') {
            warnings.push(offlineFallbackLine(offer.plugin, verdict));
            degraded = true;
            await notePluginEvent({
              kind: 'fallback',
              cycle: cycleId,
              plugin: offer.plugin,
              targetHost: verdict.target,
              ...(verdict.route.host === undefined ? {} : { actualHost: verdict.route.host }),
              node: eventNodeOf(anchors),
            });
          }
          if (verdict.kind === 'apply' || verdict.kind === 'fallback') route = verdict.route;
        }
        const applied = await applyInsertion(root, dag, offer, anchors.closed, anchors.target, {
          onAdded: (id) => {
            onInserted();
            landed.push(id);
          },
          ...(route === undefined ? {} : { route }),
        });
        await cycles.attach(cycleId, applied.nodeId);
        if (!degraded) await washPluginEvent(cycleId, offer.plugin);
      } catch (error) {
        // The aftermath of a half-landed insertion: the node is on the graph but uncolored, so the catch
        // colors it in anyway — a landed node belongs to the line, never to nobody (uncolored, the
        // subgraph would read finished and the same round would read the milestone over work nobody owns).
        // The plugin's failure itself still folds to a WARNING line. The recovery coloring is
        // tolerance too: each attach fails into its own WARNING line and never replaces the plugin
        // error this round is already reporting — a recovery that threw over it would abort the
        // whole settle round the plugin's failure was folded into.
        for (const id of landed) {
          try {
            await cycles.attach(cycleId, id);
          } catch (attachError) {
            warnings.push(
              `WARNING: coloring landed node ${short(id)} into cycle "${cycleId}" failed: ${messageOf(attachError)}`,
            );
          }
        }
        warnings.push(warnLine(offer.plugin, 'failed', error));
      }
    }
  }

  /**
   * The degradation-event write as the landing rides it: a refusal of the machine-local slot is
   * never the settle's own error — the recognizable WARNING line is the round's account, and the
   * slot is bounded observability beside it.
   */
  async function notePluginEvent(input: PluginEventInput): Promise<void> {
    try {
      await recordPluginEvent(root, input);
    } catch {
      // The slot is bounded, machine-local observability; a write refusal here must not abort
      // the settle round it merely observes.
    }
  }

  /** The slot wash a clean trigger rides, under the same never-throwing reading. */
  async function washPluginEvent(cycleId: string, plugin: string): Promise<void> {
    try {
      await dismissPluginEvent(root, cycleId, plugin);
    } catch {
      // A slot that cannot be washed now is washed by the next clean trigger or a consumer's dismiss.
    }
  }

  /**
   * The node whose close asked one offer, as the event's `node` cell names it: the close seam's
   * single closed node, or — the drain seam hangs its insertions behind every sink — the first
   * sink in the reading's order.
   */
  function eventNodeOf(anchors: { readonly closed: string | readonly string[] | null }): string {
    if (typeof anchors.closed === 'string') return anchors.closed;
    return anchors.closed?.[0] ?? '';
  }

  /**
   * The core's own relay-fault write on an advance dispatch failure: whichever host drives this
   * process, the failure of one cell's opening lands in that node's slot with the core's one
   * source word, and the writer flattens and truncates the detail before it lands.
   */
  async function noteDispatchFault(cycleId: string, nodeId: string, error: unknown): Promise<void> {
    try {
      await recordRelayFault(root, {
        node: nodeId,
        cycle: cycleId,
        code: isRecordError(error) ? error.code : 'dispatch-failed',
        detail: messageOf(error),
        source: 'advance',
        ...(options.drivingHost === undefined ? {} : { host: options.drivingHost }),
      });
    } catch {
      // Machine-local observability beside the receipt's own failures list; never a throw into the wave.
    }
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

  async function hostOf(line: CycleRecord, nodeId: string, named: string | undefined): Promise<string | undefined> {
    if (named !== undefined && named !== '') return named;
    return cycleHost(root, { homeDir: options.homeDir, cycle: String(line.id ?? ''), node: nodeId });
  }

  async function applySteps(
    cycleId: string,
    steps: {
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
    if (plan.action === 'dispatch' && steps.openSessions && steps.dispatch !== undefined) {
      // One cell at a time, serially isolated: each dispatch is awaited here, and a refusal lands
      // in `failures` instead of aborting the siblings that follow it.
      for (const cell of plan.nodes) {
        try {
          dispatches.push({ node_id: cell.node_id, receipt: await steps.dispatch(cell.node_id) });
        } catch (error) {
          const message = messageOf(error);
          failures.push({ node_id: cell.node_id, error: message });
          await noteDispatchFault(cycleId, cell.node_id, error);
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
    writeStartedMarker,
    claimMissingError,
    claimDispatch,
    withdrawDispatchClaim,
    dispatchScene,
    refuseBlockedSchedule,
    settleScene,
    pluginContext,
    prepareOptions,
    landOffers,
    settleNode,
    modelOf,
    hostOf,
    applySteps,
  };
}
