import { resolveConfig } from '../config.ts';
import { unlinkWithRetry } from '../fs-helpers.ts';
import { eisenhowerOrder, nodeReady, rankScores, short, type NodeMap } from '../graph.ts';
import { assertLedgerInitialized } from '../initledger.ts';
import type { CycleCreateInput, CyclePolicySet } from '../ledger.ts';
import { withLedgerLock } from '../ledgerlock.ts';
import { recordPaths, signalPath, type RecordPaths } from '../paths.ts';
import { holdingIds, readStateLedger, writeStateLedger, type StateLedger } from '../state.ts';
import type { CycleRecord, SecondsTimestamp } from '../types.ts';
import { chainKnobsOf, cycleNodesOf, cyclePolicy, type CycleChainOptions } from './record.ts';

/**
 * What every cycles verb group shares: the project root and its record paths, the one gate the
 * write verbs go through (init decision first, then the lock and the read-change-write), the
 * canonical policy-set reading, the line's opening creation and ranking helpers, and the one
 * signal-clearing step the retry verb uses.
 */
export interface CycleContext {
  readonly root: string;
  readonly paths: RecordPaths;
  readonly options: CycleChainOptions;
  /** The record's one reading (see `readStateLedger`), on this tree's paths. */
  readState(): Promise<StateLedger>;
  writeState(ledger: StateLedger): Promise<void>;
  /** The one gate the verbs that change the line account share: the init decision first (which creates no directory), then the lock and the read-change-write. */
  mutate<T>(body: (ledger: StateLedger) => Promise<T>): Promise<T>;
  /**
   * The set the verbs print: the folded policies, then the chain knobs laid on top — the width and the
   * two routing knobs take the wide layers too, so neither is folded and both are answered by the chain.
   *
   * `model` is printed as **the map it is**, not as one host's route: the value in force is a table of
   * host to route, and a verb that named no host would have to pick whose entry to show. Which route a
   * given host opens on is a separate question, answered where a host is actually known (`cycleModel`
   * with `host`, `config get model --host <name>`, and the dispatch path).
   */
  policySetOf(record: CycleRecord, id: string): Promise<CyclePolicySet>;
  createEntry(ledger: StateLedger, input: CycleCreateInput, now: SecondsTimestamp): CycleRecord;
  /**
   * The ranking of ready nodes: todo and every dependency delivered (the graph layer's one ready
   * criterion); importance first, urgency after (the graph layer's one ordering, the same rule as
   * `dag list`, and the stable sort keeps the on-disk order); nodes another line holds right now do
   * not enter the ranking; only the line's own subgraph (`scope`) is visible — coloring is the one
   * path to scheduling, so an uncolored node is never ranked, whatever its readiness.
   */
  rankedReadyNodes(nodes: NodeMap, busyElsewhere: Set<string>, scope: readonly string[]): string[];
  /** The nodes another line holds right now: the reading of claim exclusivity, which the ranking of a starting line has to subtract first. */
  nodesHeldElsewhere(ledger: StateLedger, exceptCycleId: string | null): Set<string>;
  /**
   * The refusal of a coloring that would break exclusive ownership: an unfinished node belongs to at
   * most one line at a time, by subgraph and by claim alike. Throws with the sentence that names the
   * other line; returns silently when the node is free. `selfId` is the line being colored (null while
   * it is still being created).
   */
  refuseColorConflict(ledger: StateLedger, selfId: string | null, nodeId: string): void;
  /** Clear one old ticket: a file that is not there counts as cleared (the ordinary case on the re-run path), and a standoff backs off and retries at the foundation's cadence. */
  dropSignal(cycleId: string, nodeId: string): Promise<void>;
}

/** Build the per-root context the cycles verb groups are wired over. */
export function createCycleContext(root: string, options: CycleChainOptions = {}): CycleContext {
  const paths = recordPaths(root);

  async function policySetOf(record: CycleRecord, id: string): Promise<CyclePolicySet> {
    // One reading of the chain for the whole set: the four knobs used to be four `resolveConfig`
    // calls (one per helper), but they are readings of the same chain, so they come off one here.
    const knobs = chainKnobsOf(await resolveConfig(root, { homeDir: options.homeDir, cycle: id }));
    return {
      ...cyclePolicy(record),
      when_shelved: knobs.whenShelved,
      parallel: knobs.parallel,
      ...(knobs.worktreeMode === undefined ? {} : { worktree_mode: knobs.worktreeMode }),
      ...(knobs.model === null || knobs.model === undefined ? {} : { model: knobs.model }),
      ...(knobs.host === undefined ? {} : { host: knobs.host }),
    };
  }

  /** The record's one reading (see `readStateLedger`), on this tree's paths. */
  async function readState(): Promise<StateLedger> {
    return readStateLedger(paths);
  }

  async function writeState(ledger: StateLedger): Promise<void> {
    await writeStateLedger(paths, ledger);
  }

  /** The one gate the verbs that change the line account share: the init decision first (which creates no directory), then the lock and the read-change-write. */
  function mutate<T>(body: (ledger: StateLedger) => Promise<T>): Promise<T> {
    assertLedgerInitialized(paths);
    return withLedgerLock(paths, async () => {
      const ledger = await readState();
      return body(ledger);
    });
  }

  function createEntry(ledger: StateLedger, input: CycleCreateInput, now: SecondsTimestamp): CycleRecord {
    if (ledger.cycles.some((record) => record.id === input.id)) {
      throw new Error(`cycle "${input.id}" already exists`);
    }
    const entry: CycleRecord = {
      id: input.id,
      title: input.title !== undefined && input.title !== null && input.title !== ''
        ? input.title
        : `Cycle ${now.slice(0, 10)}`,
      holding: [],
      path: [],
      created_at: now,
      updated_at: now,
    };
    ledger.cycles.push(entry);
    return entry;
  }

  function rankedReadyNodes(nodes: NodeMap, busyElsewhere: Set<string>, scope: readonly string[]): string[] {
    const inScope = new Set(scope);
    const ready = Object.entries(nodes)
      .filter(([uid]) => inScope.has(uid))
      .filter(([uid]) => nodeReady(uid, nodes))
      .filter(([uid]) => !busyElsewhere.has(uid))
      .map(([uid]) => uid);
    return eisenhowerOrder(ready, rankScores(nodes));
  }

  function nodesHeldElsewhere(ledger: StateLedger, exceptCycleId: string | null): Set<string> {
    const busy = new Set<string>();
    for (const record of ledger.cycles) {
      if (record.id === exceptCycleId) continue;
      for (const id of holdingIds(record)) busy.add(id);
    }
    return busy;
  }

  function refuseColorConflict(ledger: StateLedger, selfId: string | null, nodeId: string): void {
    const coloredBy = ledger.cycles.find(
      (other) => other.id !== selfId && cycleNodesOf(other).includes(nodeId),
    );
    if (coloredBy !== undefined) {
      throw new Error(
        `node "${short(nodeId)}" is already colored into cycle "${String(coloredBy.id)}" ` +
          '-- one unfinished node belongs to one cycle at a time. ' +
          'Run it there, or take it in there first.',
      );
    }
    const heldBy = ledger.cycles.find(
      (other) => other.id !== selfId && holdingIds(other).includes(nodeId),
    );
    if (heldBy !== undefined) {
      throw new Error(
        `node "${short(nodeId)}" is already held by cycle "${String(heldBy.id)}" ` +
          '-- one node belongs to one cycle at a time. ' +
          'Close it there first, or pick another node.',
      );
    }
  }

  /** Clear one old ticket: a file that is not there counts as cleared (the ordinary case on the re-run path), and a standoff backs off and retries at the foundation's cadence. */
  async function dropSignal(cycleId: string, nodeId: string): Promise<void> {
    await unlinkWithRetry(signalPath(paths, cycleId, nodeId));
  }

  return {
    root,
    paths,
    options,
    readState,
    writeState,
    mutate,
    policySetOf,
    createEntry,
    rankedReadyNodes,
    nodesHeldElsewhere,
    refuseColorConflict,
    dropSignal,
  };
}
