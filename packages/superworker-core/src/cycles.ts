import { join } from 'node:path';
import { acceptedLayers, BUILTIN_KNOBS, parseConfigValue, resolveConfig, routesExpectation, routeForHostOf } from './config.ts';
import type { ConfigReading, ConfigValue } from './config.ts';
import type { ConfigRouteMap } from './config.ts';
import { nowSeconds } from './clock.ts';
import { RecordError } from './errors.ts';
import { isJsonObject, rmDirWithRetry, unlinkWithRetry } from './fs-helpers.ts';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio.ts';
import { assertLedgerInitialized } from './initledger.ts';
import type {
  CycleCloseInput,
  CycleCreateInput,
  CycleHolder,
  CyclePolicySet,
  CyclePolicyValue,
  CycleStanding,
  CycleStartInput,
  CyclesNamespace,
} from './ledger.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { launchDir, recordPaths, routeSessionPath, signalPath, startedMarkerPath, type RecordPaths } from './paths.ts';
import type {
  CycleHolding,
  CyclePolicies,
  CycleRecord,
  HandoffRecord,
  NodeRecord,
  NodeResult,
  SecondsTimestamp,
} from './types.ts';
import {
  eisenhowerOrder,
  nodeReady,
  normalizeWordList,
  rankScores,
  readNodeTable,
  resolveNodeId,
  short,
  type NodeMap,
} from './graph.ts';

/**
 * The real implementation of the cycles namespace: set up a line, start it, rename it, color nodes
 * into its subgraph, pause and resume it, line-level policies, list, current, show the record, claim,
 * settle, re-run. Behaviour and on-disk bytes are fixed point by point:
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

/**
 * The verdict words one walked step takes — and a handoff ticket's status takes the same three
 * (`pending` is the marker a re-run leaves, coming from the re-run verb, not from a session): one
 * table, both gates read it (this module's settle gate and the conductor's handoff gate).
 */
export const VALID_NODE_RESULTS: readonly NodeResult[] = ['completed', 'failed', 'stopped'];

/**
 * The line's cycle-only policies, read off the settings list's one table: a folded policy is exactly a
 * knob the engine declares for the cycle layer and no wide layer (`when_shelved`, in `config.ts`), so the
 * kind, the vocabulary and the factory value are read from the knob cell and this module keeps no second
 * copy — the word surface (`config set <key> <value> --cycle <id>`), the chain's own reading and this
 * record-side writer cannot drift apart. A knob that also takes a wide layer (`parallel` and `model`, and
 * a plugin knob that takes the line layer) is a chain knob: the chain reads it with its own fall-through
 * to the project layer, and it is not folded here — the verbs that print a whole set lay the chain's
 * answer on top (`cycleParallel`, `cycleModel`).
 */
type PolicyKind = 'integer' | 'word' | 'routes';
type PolicySpec = { kind: PolicyKind; values?: readonly string[]; default: string | number | null };
type PolicyTable = Record<string, PolicySpec>;

let policyTableCell: PolicyTable | undefined;
let cycleGateCell: PolicyTable | undefined;

/**
 * Build the folded-policy table off the settings list's one knob table: every engine knob that takes the
 * cycle layer and rides in the `policies` slot, with the kind, vocabulary and factory default read from
 * the knob cell. `wide` decides whether the knobs that also take a wide layer are in: the write gate
 * opens them (the chain answers them, so a write to this line may set them), while the fold that reads
 * the record's own effective set leaves them to the chain. The table is derived on first use rather than
 * at import time: this module and `config.ts` import each other, so a module-scope read of the knob list
 * would run before that cell exists.
 */
function buildPolicyTable(wide: boolean): PolicyTable {
  const out: PolicyTable = {};
  for (const [name, spec] of Object.entries(BUILTIN_KNOBS)) {
    const layers = acceptedLayers(spec);
    if (!layers.includes('cycle')) continue;
    if (!wide && layers.some((layer) => layer === 'project' || layer === 'global')) continue;
    // An engine cell's default is a literal or `null` (the worktree mode's per-project function takes
    // wide layers, so it never reaches this fold).
    out[name] = {
      kind: spec.kind === 'integer' ? 'integer' : spec.kind === 'routes' ? 'routes' : 'word',
      ...(spec.values === undefined ? {} : { values: spec.values }),
      default: spec.default as string | number | null,
    };
  }
  return out;
}

/** The folded policies the record itself carries (the narrow table: no knob that also lands on a wide layer). */
function policyTable(): PolicyTable {
  policyTableCell ??= buildPolicyTable(false);
  return policyTableCell;
}

/** The gate table of the line layer: every engine knob that takes the cycle layer and rides in the `policies` slot — the same builder, plus the wide-layer knobs the chain answers, so a write refuses exactly what a read would skip. */
function cycleGateTable(): PolicyTable {
  cycleGateCell ??= buildPolicyTable(true);
  return cycleGateCell;
}

/** The defaults of the always-present folded policies: they go underneath when reading the effective set. */
function policyDefaults(): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, spec] of Object.entries(policyTable())) {
    if (spec.default !== null) out[key] = spec.default;
  }
  return out;
}

/** The reading of state.json the whole engine shares: the whole document, and its `cycles` table normalized into line records. */
export interface StateLedger {
  data: Record<string, unknown>;
  cycles: CycleRecord[];
}

function isCycleRecord(value: unknown): value is CycleRecord {
  return isJsonObject(value);
}

/**
 * The one reading of state.json — the record tree's lines table — for the whole engine: the cycles
 * verbs and the settings chain both ask it, so "where the table is, how an entry is recognized, what
 * a bad shape reads as" is written here once.
 *
 * The whole document is handed back (the lines own only the `cycles` table, every other top-level key
 * is carried back as it was), and the table is normalized in place: a missing or non-list `cycles` is
 * an empty table, and entries that are not line records are dropped — which keeps a hand-edited table
 * from crashing one reader while the other looks past it.
 *
 * One shape is refused rather than normalized: a document whose top level is not a JSON object is not
 * a record at all. Reading it as an empty table would hand every reader "nothing is held", and a reader
 * that acts on that (the temp sweep) would delete what a line holds — so the gate is here, once.
 */
export async function readStateLedger(paths: RecordPaths): Promise<StateLedger> {
  const read = await readJsonFile(paths.stateJson, 'state.json');
  const document = read.kind === 'present' ? read.value : {};
  if (!isJsonObject(document)) {
    throw new RecordError(
      'parse_failure',
      paths.stateJson,
      'state.json is not an object with a cycles list; refusing to read it as a record',
    );
  }
  const data = document as Record<string, unknown>;
  if (!Array.isArray(data.cycles)) data.cycles = [];
  const table = data.cycles as unknown[];
  for (let index = table.length - 1; index >= 0; index -= 1) {
    if (!isCycleRecord(table[index])) table.splice(index, 1);
  }
  return { data, cycles: table as CycleRecord[] };
}

/** One line by exact id — never a prefix guess for the caller; not on the table answers `undefined`. */
export function findCycleRecord(ledger: StateLedger, cycleId: string): CycleRecord | undefined {
  return ledger.cycles.find((record) => record.id === cycleId);
}

/**
 * Find one line by the exact id the caller named, and refuse `cycle_not_found` when the account does
 * not hold it — the one finding-and-refusing for every caller that names a line: the cycles verbs, the
 * settings chain's cycle layer and the conductor's line reader. The code is the error table's; the
 * sentence is written here, once, so one absence has one answer wherever a caller meets it.
 */
export function cycleRecordOrRefuse(paths: RecordPaths, ledger: StateLedger, cycleId: string): CycleRecord {
  const record = findCycleRecord(ledger, cycleId);
  if (record === undefined) {
    throw new RecordError('cycle_not_found', paths.stateJson, `cycle "${cycleId}" not found in state.json`);
  }
  return record;
}

/**
 * The default line when the caller names none, as the records alone answer it: exactly one line
 * currently holding nodes is taken; none reads as "no default"; several is a refusal that names the
 * lines — never a silent pick. The fallback reading: the explicit pointer above it decides first.
 */
export type DefaultRunningCycle =
  | { readonly kind: 'one'; readonly cycle: CycleRecord }
  | { readonly kind: 'none' }
  | { readonly kind: 'several'; readonly ids: readonly string[] };

export function defaultRunningCycle(cycles: readonly CycleRecord[]): DefaultRunningCycle {
  const running = cycles.filter((record) => holdingIds(record).length > 0);
  if (running.length === 1) return { kind: 'one', cycle: running[0]! };
  if (running.length === 0) return { kind: 'none' };
  return { kind: 'several', ids: running.map((record) => String(record.id)) };
}

/**
 * The sentence naming the lines that hold work right now when the caller named none: the one
 * spelling every unnamed-line reader asks with (the line account's `current`, the conductor's line
 * reader, the planner's ask). `ids` rides in its JSON shape — part of the product, so an answer
 * cannot be spelled two ways.
 */
export function severalRunningCyclesSentence(ids: readonly string[]): string {
  return `several running cycles: continue which one? ${JSON.stringify(ids)}`;
}

/** Whether a line id is a single safe path segment for cleaning per-cycle directories and route files. */
function isSafeCycleSegment(id: string): boolean {
  return id !== '' && id !== '.' && id !== '..' && !id.includes('/') && !id.includes('\\');
}

/** Whether a line has no colored subgraph, no active claims, and no walked history. */
export function isEmptyCycle(record: CycleRecord): boolean {
  return (
    cycleNodesOf(record).length === 0 &&
    cycleHoldingIds(record).length === 0 &&
    (!Array.isArray(record.path) || record.path.length === 0)
  );
}

/**
 * The default-line pointer of one state.json reading: the top-level `current` key, a line id. Absent,
 * empty, naming a line that is not on the record, or naming an empty line (no subgraph, no claims, no
 * walked history) all read as "no pointer" — the fallback derivation answers instead, so a hand-edited,
 * half-merged, or emptied pointer can never blackhole the unnamed reading.
 */
export function defaultCycleId(ledger: StateLedger): string | null {
  const pointer = ledger.data['current'];
  if (typeof pointer !== 'string' || pointer === '') return null;
  const record = ledger.cycles.find((r) => r.id === pointer);
  return record !== undefined && !isEmptyCycle(record) ? pointer : null;
}

/**
 * The one reading of "the line to act on when the caller names none": the explicit pointer first
 * (`cycle start` wrote it), the single line holding nodes underneath it. A pointed line answers even
 * when it holds nothing — the pointer is what makes the default explicit — and an archived pointed
 * line is refused by the callers' own gates, not silently swapped here.
 */
export function resolveDefaultCycle(ledger: StateLedger): DefaultRunningCycle {
  const pointer = defaultCycleId(ledger);
  if (pointer !== null) {
    const named = ledger.cycles.find((record) => record.id === pointer)!;
    return { kind: 'one', cycle: named };
  }
  return defaultRunningCycle(ledger.cycles);
}

// ── derived readings: subgraph, pause, archive ───────────────────────────────

/**
 * The subgraph one line colors in, canonical: a list of node ids, in the order they were colored,
 * duplicates dropped. A record without the key (an old line, or one nothing was colored into) reads
 * as an empty subgraph — the one exit of the read side. The list goes through the graph layer's one
 * normalization of a string-list cell (`normalizeWordList`), so an id spelled with spaces reads here
 * exactly as it does on a dependency edge.
 */
export function cycleNodesOf(record: CycleRecord): string[] {
  const nodes = record.nodes;
  if (!Array.isArray(nodes)) return [];
  return normalizeWordList(nodes);
}

/**
 * The ids of the nodes of one line's subgraph that are still unfinished (not `completed` on the graph); an
 * id no longer on the graph reads as finished — a removed node cannot hold a line open. The one reading of
 * that rule: the archive and drain gates and the planner's stopping reasons all ask it. `exclude` is the
 * closing reading's one exception — the node a close is about has not been written back to its status yet,
 * and there it reads as delivered.
 */
export function cycleUnfinished(record: CycleRecord, nodes: NodeMap, exclude?: string): string[] {
  return cycleNodesOf(record).filter((id) => {
    if (id === exclude) return false;
    const node = nodes[id];
    if (node === undefined) return false;
    return (node.status ?? 'todo') !== 'completed';
  });
}

/**
 * Whether one line is archived — a derived reading, never stored. A line with a colored subgraph is
 * archived when the subgraph is fully delivered and nothing is held; an old line without a `nodes`
 * key is archived when nothing is held and every node it walked is delivered (the smooth reading of a
 * pre-coloring account). A line that never colored anything and never walked anything is not archived:
 * there is nothing finished to have archived.
 *
 * A step naming a node the graph no longer holds reads as delivered: `dag rm` takes such steps out of
 * the account (`dropNodeFromCycles`), so what reaches this fallback is a record written before that
 * tidy-up or one edited by hand — a step with nothing behind it cannot hold a line open.
 */
export function cycleArchived(record: CycleRecord, nodes: NodeMap): boolean {
  if (cycleHoldingIds(record).length > 0) return false;
  const colored = cycleNodesOf(record);
  if (colored.length > 0) return cycleUnfinished(record, nodes).length === 0;
  const path = Array.isArray(record.path) ? record.path : [];
  if (path.length === 0) return false;
  return path.every((step) => {
    const id = (step as { node?: unknown }).node;
    const node = typeof id === 'string' ? nodes[id] : undefined;
    return node === undefined ? true : (node.status ?? 'todo') === 'completed';
  });
}

/** Whether one line is drained — the cycle_drain reading: its subgraph is colored, nothing is held, and nothing in the subgraph is unfinished. An old line without a subgraph never drains (it can never auto-archive). */
export function cycleDrainReady(record: CycleRecord, nodes: NodeMap): boolean {
  if (cycleNodesOf(record).length === 0) return false;
  return cycleHoldingIds(record).length === 0 && cycleUnfinished(record, nodes).length === 0;
}

/** The ends of one line's subgraph: the colored nodes no other colored node depends on — what the drain's insertions hang behind, so a landed round is downstream of the whole delivered bundle rather than of one step. */
export function cycleSinkIds(record: CycleRecord, nodes: NodeMap): string[] {
  const colored = cycleNodesOf(record);
  const depended = new Set<string>();
  for (const id of colored) {
    for (const dep of nodes[id]?.dependencies ?? []) depended.add(dep);
  }
  return colored.filter((id) => !depended.has(id));
}

/** The explicit pause bit: a line the word `cycle pause` put on pause. Absent reads as not paused. */
export function cyclePaused(record: CycleRecord): boolean {
  return record.paused === true;
}

/**
 * Whether one line may schedule right now — the one gate every picking reading passes through:
 * a paused line claims and opens nothing new (what it holds keeps settling), and an archived line
 * has nothing left to pick by definition. `reason` spells the refusal when the answer is no.
 */
export function cycleScheduleBlock(record: CycleRecord, nodes: NodeMap): string | null {
  if (cyclePaused(record)) {
    return (
      `cycle "${String(record.id)}" is paused (the \`cycle pause\` bit is on): it claims and opens ` +
      `nothing new. To carry on: cycle resume ${String(record.id)}`
    );
  }
  if (cycleArchived(record, nodes)) {
    return (
      `cycle "${String(record.id)}" is archived (its subgraph is fully delivered -- a milestone): ` +
      'it refuses new work until nodes are colored back in. To run again: ' +
      `\`cycle add ${String(record.id)} <node…>\` or \`dag add <title> --cycle ${String(record.id)}\``
    );
  }
  return null;
}

/**
 * The honest stopping reason when a cycle's subgraph (`nodes`) is empty: either a legacy line
 * written before cycles declared their subgraph (`path` non-empty, no `nodes` key), or a line
 * whose subgraph has no nodes colored in yet. Kept separate from `cycleScheduleBlock` because
 * dispatch and `pinSlots` share that gate.
 */
export function cycleEmptySubgraphReason(record: CycleRecord): string {
  const id = String(record.id);
  const path = Array.isArray(record.path) ? record.path : [];
  if (!Array.isArray(record.nodes) && path.length > 0) {
    return (
      `cycle "${id}" walked ${path.length} step(s) but colors no nodes into its subgraph ` +
      '(a line written before cycles declared their subgraph): it picks nothing until work is ' +
      `colored in with \`cycle add ${id} <node…>\``
    );
  }
  return (
    `cycle "${id}" has no nodes in its subgraph: it picks nothing until work is colored in ` +
    `with \`cycle add ${id} <node…>\` or \`dag add <title> --cycle ${id}\``
  );
}

/**
 * Every node id some line has a claim on — colored into a subgraph or held right now. The one
 * membership reading of "assigned"; the judgement built on it (an unfinished node nobody claims) is
 * `unassignedNode` below, and that is what the read verbs ask.
 */
export function assignedNodeIds(ledger: StateLedger): Set<string> {
  const out = new Set<string>();
  for (const record of ledger.cycles) {
    for (const id of cycleNodesOf(record)) out.add(id);
    for (const id of holdingIds(record)) out.add(id);
  }
  return out;
}

/**
 * The one ownership judgement of one node: an unfinished node no line colors in and no line holds
 * has nobody waiting on it and is `unassigned`. `dag info` and `dag list` both ask this, so the one
 * node cannot read two ways through the two verbs; the status cell is normalized here exactly as the
 * read side always reads it (an absent status is `todo`).
 */
export function unassignedNode(
  id: string,
  node: Pick<NodeRecord, 'status'>,
  assigned: ReadonlySet<string>,
): boolean {
  return (node.status ?? 'todo') !== 'completed' && !assigned.has(id);
}

/** The lines holding one node right now, read through the same claim reader: both on-disk shapes count. */
export function holdingCycles(ledger: StateLedger, nodeId: string): CycleRecord[] {
  return ledger.cycles.filter((record) => holdingIds(record).includes(nodeId));
}

/** Parse one policy value by kind, `undefined` when it does not parse: the one gate both sides of the line layer come through (the read side takes a failure as never written, the write side refuses), and both branches are the settings chain's own gate (`parseConfigValue`), so a write takes exactly the spellings a read takes. */
function parsePolicyValue(
  kind: PolicyKind,
  value: unknown,
  values?: readonly string[],
): string | number | ConfigRouteMap | undefined {
  if (kind === 'integer') {
    // The integer branch of the gate only ever answers a number (a boolean never becomes one); the wide
    // ConfigValue union is the settings chain's, not what this branch hands back.
    return parseConfigValue('integer', value) as number | null ?? undefined;
  }
  if (kind === 'routes') {
    const parsed = parseConfigValue('routes', value);
    if (parsed === null) return undefined;
    return typeof parsed === 'string' ? parsed : (parsed as ConfigRouteMap);
  }
  return parseConfigValue('word', value, values) as string | null ?? undefined;
}

/**
 * The effective set of one line's folded policies: the defaults underneath, the values written on the line
 * parsed by kind, and the ones that do not parse taken as never written. `parallel` is not in the set — it
 * takes the wide layers too, so the chain reads it (`cycleParallel`); the verbs that print a whole set lay
 * the chain's width on top. `model` is the same shape for the same reason (`cycleModel`).
 */
export function cyclePolicy(record: CycleRecord): CyclePolicySet {
  const out: CyclePolicySet = { ...policyDefaults() };
  const stated = record.policies;
  if (stated === undefined || stated === null || typeof stated !== 'object') return out;
  for (const [key, value] of Object.entries(stated as CyclePolicies)) {
    const spec = policyTable()[key];
    if (spec === undefined) continue;
    const parsed = parsePolicyValue(spec.kind, value, spec.values);
    if (parsed !== undefined) out[key] = parsed;
  }
  return out;
}

/** The home and line slot a chain read of the line layer names: tests shut the home into a temporary directory, and a line not yet on the record has no slot. */
export interface CycleChainOptions {
  /** The home of the machine layer (`<home>/.superworker/config.json`); absent falls back to `SUPERWORKER_HOME_DIR`, then this user's home. */
  readonly homeDir?: string;
  /**
   * The harness this process is: the one a legacy bare-string route resolves for, and the one a line
   * that states no host opens on. Absent means the caller has not said, and a legacy word then
   * resolves for nobody (`routeForHostOf`).
   */
  readonly drivingHost?: string;
}

/** The chain readings one policy set lays on top — the width, the not-delivered verdict, the host, and the route — taken from one resolved chain. The knobs' own gates live here once (`parallel`'s floor of one, `when_shelved`'s two words, `host`'s non-empty word), so no knob is read two ways: `policySetOf` reads them all off one `resolveConfig` instead of one per knob, and the single-knob readers answer from the same table. */
function chainKnobsOf(readings: Record<string, ConfigReading>): {
  parallel: number;
  whenShelved: 'stop' | 'continue';
  host: string | undefined;
  model: ConfigValue | null | undefined;
} {
  const width = readings['parallel']?.value;
  const host = readings['host']?.value;
  return {
    parallel: typeof width === 'number' && width >= 1 ? width : 1,
    whenShelved: readings['when_shelved']?.value === 'continue' ? 'continue' : 'stop',
    host: typeof host === 'string' && host !== '' ? host : undefined,
    model: readings['model']?.value,
  };
}

/**
 * The width one line claims at, read off the chain's one reading (`resolveConfig`): the line's own slot
 * when named, then the project layer, the machine layer, and the factory default underneath. The knob's own
 * gate has already judged every value the chain lays on, so the answer is always a number of at least one —
 * the callers read it and none of them guards the kind a second time. The verbs that plan a line's moves
 * (`start`'s opening pin, the planner's slot count) read the width here, and nowhere else.
 */
export async function cycleParallel(
  root: string,
  options: CycleChainOptions & { cycle?: string } = {},
): Promise<number> {
  return chainKnobsOf(await resolveConfig(root, { homeDir: options.homeDir, cycle: options.cycle })).parallel;
}

/**
 * What one line does when a node comes back not delivered, read off the same chain (`resolveConfig`):
 * the line's own slot when named, then the project layer, the machine layer, and `'stop'` underneath.
 */
export async function cycleWhenShelved(
  root: string,
  options: CycleChainOptions & { cycle?: string } = {},
): Promise<'stop' | 'continue'> {
  return chainKnobsOf(await resolveConfig(root, { homeDir: options.homeDir, cycle: options.cycle })).whenShelved;
}

/**
 * The model route one line's sessions open with, **read for one host**: the chain's `model` cell is a
 * map of host to route, so the answer is that map's entry for the host this session will really run on
 * — never a blanket value handed to whichever harness happens to open next.
 *
 * `host` is the host that will open this session (the caller resolves it first, `cycleHost`), and
 * `drivingHost` is the harness reading the records; a legacy bare-string cell (a build before the map
 * shape) resolves for the driving host alone, see `routeForHostOf`. Nothing anywhere leaves it
 * `undefined`, and the opener then sends no model at all — the target host's own default is in charge,
 * which is the only thing one host may say about another.
 *
 * The two readers are one shape because the two knobs are: both take the line layer and a wide one, so
 * neither is in the folded set `cyclePolicy` returns, and the verbs that print a whole set lay these on
 * top of it. The route is carried whole — splitting it is the opener's business.
 */
export async function cycleModel(
  root: string,
  options: CycleChainOptions & { cycle?: string; node?: string; host?: string; drivingHost?: string } = {},
): Promise<string | undefined> {
  const readings = await resolveConfig(root, {
    homeDir: options.homeDir,
    cycle: options.cycle,
    ...(options.node === undefined ? {} : { node: options.node }),
  });
  return routeForHostOf(readings['model']?.value, options.host, options.drivingHost);
}

/**
 * Which harness opens sessions for a node or line: the node layer, then the line's `host` policy,
 * then the project's `host` setting — read off the settings chain so all three layers follow the same
 * resolution rule. Returns `undefined` when unset everywhere (the driving host stays in charge).
 */
export async function cycleHost(
  root: string,
  options: CycleChainOptions & { cycle?: string; node?: string } = {},
): Promise<string | undefined> {
  const readings = await resolveConfig(root, {
    homeDir: options.homeDir,
    cycle: options.cycle,
    ...(options.node === undefined ? {} : { node: options.node }),
  });
  return chainKnobsOf(readings).host;
}

/** One policy value on the write side: `off` / null clears the entry; the value is judged by the one gate (`parsePolicyValue`), and a value that fails it is refused. */
function policyValueForRecord(key: string, value: CyclePolicyValue): string | number | ConfigRouteMap | null {
  const spec = cycleGateTable()[key];
  if (spec === undefined) {
    throw new Error(`unknown policy ${JSON.stringify(key)}; valid keys: ${Object.keys(cycleGateTable()).join(', ')}`);
  }
  if (value === null) return null;
  // A route map is a value of its own, not the word `off`: only the scalar spellings are read as the
  // clearing word, so a host literally named `off` in a map is still a host.
  if (typeof value === 'string' && value.trim().toLowerCase() === 'off') return null;
  const parsed = parsePolicyValue(spec.kind, value, spec.values);
  if (parsed === undefined) {
    if (spec.kind === 'integer') {
      throw new Error(
        `policy ${key} takes a positive integer (at least 1) or \`off\`, got ${JSON.stringify(value)}`,
      );
    }
    if (spec.kind === 'routes') {
      throw new Error(
        `policy ${key} takes ${routesExpectation()} or \`off\`, got ${JSON.stringify(value)}`,
      );
    }
    throw new Error(
      `policy ${key} must be one of ${JSON.stringify(spec.values ?? [])} or \`off\`, ` +
        `got ${JSON.stringify(value)}`,
    );
  }
  return parsed;
}

/**
 * The roster a line holds, canonical shape: `[{id, since}]`; the old on-disk shape (a bare id string)
 * reads as since null. **The one reading of "what a claim looks like on disk"** — the line verbs read it
 * through `holdingIds`, and the plugin seam's `readCycles` cell hands a plugin's storage the table with
 * every roster already turned through this, so a plugin never judges the two shapes a second time.
 */
export function cycleHoldingOf(record: CycleRecord): CycleHolding[] {
  const holding = record.holding;
  if (!Array.isArray(holding)) return [];
  const out: CycleHolding[] = [];
  for (const item of holding) {
    if (isJsonObject(item) && typeof (item as CycleHolding).id === 'string' && (item as CycleHolding).id !== '') {
      out.push({ id: (item as CycleHolding).id, since: (item as CycleHolding).since ?? null });
    } else if (typeof item === 'string' && item !== '') {
      out.push({ id: item, since: null });
    }
  }
  return out;
}

function holdingIds(record: CycleRecord): string[] {
  return cycleHoldingOf(record).map((item) => item.id);
}

/**
 * One line record with its roster turned into the canonical shape (`cycleHoldingOf`): what the plugin
 * seam's `readCycles` cell hands a plugin's storage. The roster rules stay in this file — a plugin reads
 * `holding` as `[{id, since}]` and never judges the two on-disk shapes itself.
 */
export function canonicalCycleRecord(record: CycleRecord): CycleRecord {
  return { ...record, holding: cycleHoldingOf(record) };
}

/** The ids of the nodes one line holds right now, accepting both on-disk shapes — the canonical one and a bare id string (the single exit of the read side). */
export function cycleHoldingIds(record: CycleRecord): string[] {
  return holdingIds(record);
}

/**
 * The lines whose `path` already walked one node: the one reading of "walked in a line's path" —
 * the split's standing (`splitColoringOf`) and the holder verb both come through here, so the
 * predicate is not spelled a second time.
 */
export function cycleWalkedIn(cycles: readonly CycleRecord[], nodeId: string): CycleRecord[] {
  return cycles.filter((record) =>
    ((record.path ?? []) as readonly { node?: unknown }[]).some((step) => step.node === nodeId),
  );
}

/**
 * The node ids every line holds right now, as one set: the `holding` ids of all lines through the one
 * claim reader (`cycleHoldingIds`). The temp sweep and the `dag list` marks read the same answer from
 * here, so the aggregation is not spelled a second time.
 */
export function holdingIdsOfAll(cycles: readonly CycleRecord[]): ReadonlySet<string> {
  const held = new Set<string>();
  for (const record of cycles) {
    for (const id of cycleHoldingIds(record)) held.add(id);
  }
  return held;
}

/**
 * One node's standing in the line account, as a replacement reads it before it changes anything: the
 * lines holding it right now (a claim is work already in hand), and the lines whose `path` already
 * walked it. The two readings come off the same readers every other consumer uses, so a split refuses
 * exactly what the rest of the engine reads as "started".
 */
export interface SplitColoring {
  readonly holding: readonly string[];
  readonly walked: readonly string[];
}

export function splitColoringOf(ledger: StateLedger, nodeId: string): SplitColoring {
  const ids = (records: CycleRecord[]): string[] => records.map((record) => String(record.id ?? ''));
  return {
    holding: ids(ledger.cycles.filter((record) => holdingIds(record).includes(nodeId))),
    walked: ids(cycleWalkedIn(ledger.cycles, nodeId)),
  };
}

/**
 * Color a batch of freshly registered nodes into one line's subgraph — `dag add --from-file --cycle`'s
 * second write, and the same coloring `cycle add` performs. The line is the call's operand and not a
 * row's cell: one batch, one line, the way one `add` names one line.
 *
 * The caller holds the record lock across both documents (the graph write is its own), so this only
 * touches the line account in memory and does not write it. An unknown line id refuses here — through
 * the same `cycleRecordOrRefuse` every caller naming a line comes through — and the caller's graph write
 * has not happened yet, so the whole batch is refused with not one byte written.
 */
export function colorNodesInto(
  paths: RecordPaths,
  ledger: StateLedger,
  cycleId: string,
  nodeIds: readonly string[],
): CycleRecord {
  const record = cycleRecordOrRefuse(paths, ledger, cycleId);
  setNodes(record, [...cycleNodesOf(record), ...nodeIds]);
  record.updated_at = nowSeconds();
  return record;
}

/**
 * Swap one node id for the batch that replaced it, in the subgraph of every line that colored it in:
 * the batch lands where the old id stood (the order the line already had is kept), and nothing else
 * about the line moves. The graph write that puts the batch on the table is the caller's — the one
 * caller is the graph layer's split, and it holds the record lock across both writes.
 *
 * Hands back the ids of the lines it changed. The document is not written here: the caller hands the
 * ledger to `writeStateLedger` when the list is not empty, so the swap and the caller's own change are
 * one landing rather than two.
 */
export function swapColoredNode(
  ledger: StateLedger,
  oldId: string,
  newIds: readonly string[],
): string[] {
  const changed: string[] = [];
  for (const record of ledger.cycles) {
    const colored = cycleNodesOf(record);
    if (!colored.includes(oldId)) continue;
    setNodes(record, colored.flatMap((id) => (id === oldId ? [...newIds] : [id])));
    record.updated_at = nowSeconds();
    changed.push(String(record.id ?? ''));
  }
  return changed;
}

/**
 * Take one node id out of the line account: every subgraph that colored it loses it, every roster
 * holding it lays the claim down, and every `path` step naming it is dropped — the line side of
 * "this node is gone". The graph layer's `remove` calls it under the same lock as its own write, so
 * no line is left coloring, holding or citing an id the graph no longer has (the tidy-up `split`
 * performs through `swapColoredNode`, for a node that has no replacement).
 *
 * A path step is history, and a history entry that names a node the graph no longer holds is a
 * reference to nothing: it is dropped with the rest. A line whose only evidence of work was such a
 * step therefore reads as "nothing finished to archive" rather than as archived — what is gone is
 * gone from the account too.
 *
 * Hands back the ids of the lines it changed. The document is not written here: the caller hands the
 * ledger to `writeStateLedger` when the list is not empty.
 */
export function dropNodeFromCycles(ledger: StateLedger, nodeId: string): string[] {
  const changed: string[] = [];
  for (const record of ledger.cycles) {
    const colored = cycleNodesOf(record);
    const held = cycleHoldingOf(record);
    const path = Array.isArray(record.path) ? record.path : [];
    const keptColored = colored.filter((id) => id !== nodeId);
    const keptHeld = held.filter((item) => item.id !== nodeId);
    const keptPath = path.filter((step) => (step as { node?: unknown }).node !== nodeId);
    const coloredChanged = keptColored.length !== colored.length;
    const heldChanged = keptHeld.length !== held.length;
    const pathChanged = keptPath.length !== path.length;
    if (!coloredChanged && !heldChanged && !pathChanged) continue;
    if (coloredChanged) setNodes(record, keptColored);
    if (heldChanged) setHolding(record, keptHeld);
    if (pathChanged) record.path = keptPath;
    if (ledger.data['current'] === record.id && isEmptyCycle(record)) {
      delete ledger.data['current'];
    }
    record.updated_at = nowSeconds();
    changed.push(String(record.id ?? ''));
  }
  return changed;
}

/**
 * Write state.json back: the whole document as it was, only the lines table changed, in construction
 * order (state is not sorted). The one spelling of that write — every line verb and the graph layer's
 * split (which changes the account under its own lock) come through here.
 */
export async function writeStateLedger(paths: RecordPaths, ledger: StateLedger): Promise<void> {
  await atomicWriteJson(paths.stateJson, ledger.data, jsonOptionsForRecord('state'));
}


/**
 * The one construction and landing of a handoff ticket's six-key shape (`HandoffRecord`: cycle /
 * node / status / summary / outputs / timestamp, in that key order, a byte contract the record
 * format fixes): the ticket a session files (`conductor.handoff`) and the `pending` marker a re-run
 * leaves (`cycles.retry`) both come through here, so the shape cannot be spelled twice. The write
 * is atomic, and a second ticket for the same (line, node) is legitimate and overwrites the whole
 * file. `outputs` left out lands the empty object — a ticket always states the key.
 */
export async function writeHandoffTicket(
  paths: RecordPaths,
  cycleId: string,
  nodeId: string,
  cells: {
    /** The verdict word: one of a session's three results, or the `pending` mark a re-run leaves. */
    readonly status: NodeResult | 'pending';
    readonly summary: string;
    readonly outputs?: Record<string, unknown>;
  },
): Promise<HandoffRecord> {
  // The typed record names a session's verdicts; the re-run's `pending` rides the same six keys as
  // the word it is.
  const record: HandoffRecord = {
    cycle: cycleId,
    node: nodeId,
    status: cells.status as NodeResult,
    summary: cells.summary,
    outputs: cells.outputs ?? {},
    timestamp: nowSeconds(),
  };
  await atomicWriteJson(signalPath(paths, cycleId, nodeId), record, jsonOptionsForRecord('signal'));
  return record;
}


/**
 * The refusal of "this node is not on this line's claim list": the criterion and the sentence in one
 * place. The code is the error table's `not_holding`; the settle's gate, the ticket's gate and the
 * closing verb all throw this one error, so the same absence presents the same (coded) face on every
 * caller. `tail` is the caller's own continuation after the shared sentence.
 */
export function notHoldingError(paths: RecordPaths, cycle: CycleRecord, nodeId: string, tail: string): RecordError {
  const cycleId = String(cycle.id ?? '');
  const names = cycleHoldingIds(cycle).map((id) => short(id)).join(', ') || 'nothing';
  return new RecordError(
    'not_holding',
    paths.stateJson,
    `cycle "${cycleId}" is not holding ${nodeId} (it is holding ${names})${tail}`,
  );
}

/**
 * The refusal of a delivered node in the verbs that put work on a line (`start`'s opening pin,
 * `attach`'s coloring, `hold`'s claim): one sentence for the three, so the same impossible request
 * presents the same face whichever verb met it. `cycleId` is the line the work was headed for; the
 * wording is the fullest of the three this one sentence replaces.
 */
function deliveredNodeRefusal(cycleId: string, key: string): Error {
  return new Error(
    `node "${short(key)}" is already delivered; coloring is for work, and a delivered node ` +
      `cannot enter cycle "${cycleId}"'s subgraph.`,
  );
}

/** Write the canonical shape back onto this line: `holding` has exactly one shape. */
function setHolding(record: CycleRecord, items: CycleHolding[]): void {
  record.holding = items.map((item) => ({ id: item.id, since: item.since ?? null }));
}

/**
 * Write the subgraph back onto this line: `nodes` lands only when there is something in it — a line
 * that colors nothing keeps today's shape (no key at all). The canonical shape (trimmed, deduped,
 * order kept) comes from the same normalization the read side uses, so the write and the read of one
 * spelling cannot part ways.
 */
function setNodes(record: CycleRecord, ids: readonly string[]): void {
  const colored = normalizeWordList(ids);
  if (colored.length === 0) delete record.nodes;
  else record.nodes = colored;
}

/**
 * The canonical view of one line handed back by a verb: the claims and the subgraph both normalized
 * (the old bare-id holding shape reads as since null; the `nodes` key stays absent when the record
 * has none). The on-disk bytes are not touched by a read.
 */
function viewOf(record: CycleRecord): CycleRecord {
  const view: CycleRecord = { ...record, holding: cycleHoldingOf(record) };
  if (Array.isArray(record.nodes)) view.nodes = cycleNodesOf(record);
  return view;
}

/** One line's canonical view (`viewOf`) read off an account the caller has already read — `show`'s reading without the re-read of state.json, refused the same way when the line is not on the account (`cycleRecordOrRefuse`). The dispatch preparation asks it once for its slots instead of re-opening the record per slot. */
export function cycleViewFromLedger(paths: RecordPaths, ledger: StateLedger, cycleId: string): CycleRecord {
  return viewOf(cycleRecordOrRefuse(paths, ledger, cycleId));
}

/** Both timestamp spellings parse into epoch microseconds, null when unrecognisable (comparisons are only made on these two shapes). */
function momentToUs(value: string): number | null {
  const seconds = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(value);
  if (seconds !== null) {
    const [, y, m, d, h, mi, s] = seconds;
    return Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(mi), Number(s)) * 1000;
  }
  const micro = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{6})Z$/.exec(value);
  if (micro !== null) {
    const [, y, m, d, h, mi, s, frac] = micro;
    return (
      Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(mi), Number(s)) * 1000 +
      Number(frac)
    );
  }
  return null;
}

/** Whether a person approved this batch of deliveries: the approval only counts when its timestamp is after the completion timestamp (one of the criteria for an approval holding). */
export function deliveryApproved(node: NodeRecord): boolean {
  const { approved_at: approved, completed_at: completed } = node;
  if (!approved || !completed) return false;
  const approvedUs = momentToUs(approved);
  const completedUs = momentToUs(completed);
  if (approvedUs !== null && completedUs !== null) return approvedUs >= completedUs;
  return approved >= completed;
}

/** Build the cycles namespace: one per project root; the machine layer's home is shut in by the caller (tests use a temporary directory). */
export function createCyclesNamespace(root: string, options: CycleChainOptions = {}): CyclesNamespace {
  const paths = recordPaths(root);

  /**
   * The set the verbs print: the folded policies, then the chain knobs laid on top — the width and the
   * two routing knobs take the wide layers too, so neither is folded and both are answered by the chain.
   *
   * `model` is printed as **the map it is**, not as one host's route: the value in force is a table of
   * host to route, and a verb that named no host would have to pick whose entry to show. Which route a
   * given host opens on is a separate question, answered where a host is actually known (`cycleModel`
   * with `host`, `config get model --host <name>`, and the dispatch path).
   */
  async function policySetOf(record: CycleRecord, id: string): Promise<CyclePolicySet> {
    // One reading of the chain for the whole set: the four knobs used to be four `resolveConfig`
    // calls (one per helper), but they are readings of the same chain, so they come off one here.
    const knobs = chainKnobsOf(await resolveConfig(root, { homeDir: options.homeDir, cycle: id }));
    return {
      ...cyclePolicy(record),
      when_shelved: knobs.whenShelved,
      parallel: knobs.parallel,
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

  /**
   * The ranking of ready nodes: todo and every dependency delivered (the graph layer's one ready
   * criterion); importance first, urgency after (the graph layer's one ordering, the same rule as
   * `dag list`, and the stable sort keeps the on-disk order); nodes another line holds right now do
   * not enter the ranking; only the line's own subgraph (`scope`) is visible — coloring is the one
   * path to scheduling, so an uncolored node is never ranked, whatever its readiness.
   */
  function rankedReadyNodes(nodes: NodeMap, busyElsewhere: Set<string>, scope: readonly string[]): string[] {
    const inScope = new Set(scope);
    const ready = Object.entries(nodes)
      .filter(([uid]) => inScope.has(uid))
      .filter(([uid]) => nodeReady(uid, nodes))
      .filter(([uid]) => !busyElsewhere.has(uid))
      .map(([uid]) => uid);
    return eisenhowerOrder(ready, rankScores(nodes));
  }

  /** The nodes another line holds right now: the reading of claim exclusivity, which the ranking of a starting line has to subtract first. */
  function nodesHeldElsewhere(ledger: StateLedger, exceptCycleId: string | null): Set<string> {
    const busy = new Set<string>();
    for (const record of ledger.cycles) {
      if (record.id === exceptCycleId) continue;
      for (const id of holdingIds(record)) busy.add(id);
    }
    return busy;
  }

  /**
   * The refusal of a coloring that would break exclusive ownership: an unfinished node belongs to at
   * most one line at a time, by subgraph and by claim alike. Throws with the sentence that names the
   * other line; returns silently when the node is free. `selfId` is the line being colored (null while
   * it is still being created).
   */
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

  /** The one gate the verbs that change the line account share: the init decision first (which creates no directory), then the lock and the read-change-write. */
  function mutate<T>(body: (ledger: StateLedger) => Promise<T>): Promise<T> {
    assertLedgerInitialized(paths);
    return withLedgerLock(paths, async () => {
      const ledger = await readState();
      return body(ledger);
    });
  }

  /** Clear one old ticket: a file that is not there counts as cleared (the ordinary case on the re-run path), and a standoff backs off and retries at the foundation's cadence. */
  async function dropSignal(cycleId: string, nodeId: string): Promise<void> {
    await unlinkWithRetry(signalPath(paths, cycleId, nodeId));
  }

  return {
    async create(input: CycleCreateInput): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        const entry = viewOf(createEntry(ledger, input, nowSeconds()));
        await writeState(ledger);
        return entry;
      });
    },

    async start(input: CycleStartInput): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        // Coloring happens before the account is written (under the same lock): the nodes the starting
        // line colors and pins are resolved against the graph's one reading of ideas.json, so an unknown
        // id is refused the same way here as on every other verb.
        // The one normalization of an id list (`normalizeWordList`): a padded spelling reads as the
        // graph's id, empties drop, duplicates land once — the same reading the subgraph's write and
        // read share.
        const wanted = normalizeWordList(
          typeof input.nodes === 'string' ? [input.nodes] : (input.nodes ?? []),
        );
        if (wanted.length === 0) {
          throw new Error(
            'ledger.cycles.start colors and pins the opening nodes: pass `nodes` (the ids to color ' +
              'into this line, or refs resolved on the graph). To set a line up without pinning, use ' +
              '`create`, then color work in with `attach` / the graph\'s `cycle` cell.',
          );
        }
        // parallel lands in the parallel slot of this line's policy layer: a positive integer lands on disk, off/null leaves the slot unset (the chain answers).
        let stated: number | null = null;
        if (input.parallel !== undefined && input.parallel !== null) {
          const parsed = policyValueForRecord('parallel', input.parallel);
          stated = parsed === null ? null : (parsed as number);
        }
        // The opening pin reads the width off the wide layers alone: the line's own slot is being created here, so no line layer exists to read.
        const cap = stated ?? (await cycleParallel(root, { homeDir: options.homeDir }));

        const { nodes } = await readNodeTable(paths);
        const keys = wanted.map((node) => resolveNodeId(node, nodes));
        // A delivered node cannot enter the subgraph here either: the same judgement `attach` makes,
        // made before the line exists — a start that names finished work colors nothing and creates
        // nothing.
        for (const key of keys) {
          const row = nodes[key]!;
          if ((row.status ?? 'todo') === 'completed') {
            throw deliveredNodeRefusal(String(input.id), key);
          }
          refuseColorConflict(ledger, null, key);
        }

        const now = nowSeconds();
        const entry = createEntry(ledger, input, now);
        if (stated !== null) {
          // The policies key is a cell added later: when the key is missing it lands at the end of this record, with the same byte order as the record writer.
          const policies: CyclePolicies = (entry.policies ?? {}) as CyclePolicies;
          policies.parallel = stated;
          entry.policies = policies;
        }
        setNodes(entry, keys);
        const busy = nodesHeldElsewhere(ledger, null);
        const ranked = rankedReadyNodes(nodes, busy, keys).slice(0, cap);
        if (ranked.length === 0) {
          throw new Error(
            `cycle "${entry.id}": none of its opening nodes is ready yet (each must be todo with ` +
              'every dependency delivered, and held by no other line). Color in the nodes whose ' +
              'dependencies are delivered, or deliver the blockers first.',
          );
        }
        setHolding(
          entry,
          ranked.map((uid) => ({ id: uid, since: entry.created_at })),
        );
        ledger.data['current'] = entry.id;
        await writeState(ledger);
        return viewOf(entry);
      });
    },

    /**
     * Color nodes into one line's subgraph — the word `cycle add` answers to. Explicit ownership is
     * the one path to scheduling: an unassigned node taken in here becomes this line's to run, and
     * coloring unfinished work into an archived line is the explicit un-archive. The whole batch is
     * one write: every id is resolved and judged first, and a refusal colors nothing.
     */
    async attach(id: string, nodes: string | readonly string[]): Promise<CycleRecord> {
      // The one normalization of an id list (`normalizeWordList`), as `start` and the read side use it.
      const wanted = normalizeWordList(typeof nodes === 'string' ? [nodes] : nodes);
      if (wanted.length === 0) {
        throw new Error('attach needs at least one node id; nothing was changed.');
      }
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        const { nodes: graph } = await readNodeTable(paths);
        const keys = wanted.map((node) => resolveNodeId(node, graph));
        for (const key of keys) {
          const row = graph[key]!;
          if ((row.status ?? 'todo') === 'completed') {
            throw deliveredNodeRefusal(String(record.id), key);
          }
          refuseColorConflict(ledger, id, key);
        }
        setNodes(record, [...cycleNodesOf(record), ...keys]);
        record.updated_at = nowSeconds();
        await writeState(ledger);
        return viewOf(record);
      });
    },

    /** Put one line on pause: the explicit bit that stops it claiming and opening anything new (what it holds keeps settling). Idempotent. */
    async pause(id: string): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        if (record.paused !== true) {
          record.paused = true;
          record.updated_at = nowSeconds();
          await writeState(ledger);
        }
        return viewOf(record);
      });
    },

    /** Take one line off pause: the bit comes off the record, and nothing else moves. Idempotent. */
    async resume(id: string): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        if (record.paused === true) {
          delete record.paused;
          record.updated_at = nowSeconds();
          await writeState(ledger);
        }
        return viewOf(record);
      });
    },

    async remove(ids: string | readonly string[]): Promise<CycleRecord[]> {
      // The one normalization of an id list (`normalizeWordList`), dedupe included: the same list
      // `start`, `attach` and `hold` read.
      const wanted = normalizeWordList(typeof ids === 'string' ? [ids] : ids);
      if (wanted.length === 0) {
        throw new Error('remove needs at least one cycle id; nothing was changed.');
      }
      return mutate(async (ledger) => {
        const { nodes: graph } = await readNodeTable(paths);
        const targets: CycleRecord[] = [];
        for (const id of wanted) {
          const record = cycleRecordOrRefuse(paths, ledger, id);
          const held = cycleHoldingIds(record);
          if (held.length > 0) {
            throw new Error(
              `cycle "${id}" is currently holding ${held.map(short).join(', ')} ` +
                '-- close or drop its claims first; nothing was changed.',
            );
          }
          const path = Array.isArray(record.path) ? record.path : [];
          if (path.length > 0) {
            throw new Error(
              `cycle "${id}" has walked ${path.length} step(s) (history cannot be removed); nothing was changed.`,
            );
          }
          if (cycleArchived(record, graph)) {
            throw new Error(
              `cycle "${id}" is archived (a milestone cannot be removed); nothing was changed.`,
            );
          }
          targets.push(record);
        }
        const removed = targets.map((record) => viewOf(record));
        const targetSet = new Set(wanted);
        for (let index = ledger.cycles.length - 1; index >= 0; index -= 1) {
          const id = ledger.cycles[index]?.id;
          if (typeof id === 'string' && targetSet.has(id)) {
            ledger.cycles.splice(index, 1);
          }
        }
        if (typeof ledger.data['current'] === 'string' && targetSet.has(ledger.data['current'])) {
          delete ledger.data['current'];
        }
        await writeState(ledger);
        for (const id of wanted) {
          if (!isSafeCycleSegment(id)) continue;
          await rmDirWithRetry(join(paths.signalsDir, id));
          await rmDirWithRetry(launchDir(paths, id));
          await unlinkWithRetry(routeSessionPath(paths, id));
        }
        return removed;
      });
    },

    async rename(id: string, title: string): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        record.title = title;
        record.updated_at = nowSeconds();
        await writeState(ledger);
        return viewOf(record);
      });
    },

    async setPolicy(id: string, key: string, value: CyclePolicyValue): Promise<CyclePolicySet> {
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        const stored = policyValueForRecord(key, value);
        const policies: CyclePolicies = (record.policies ?? {}) as CyclePolicies;
        if (stored === null) delete policies[key];
        else policies[key] = stored;
        record.policies = policies;
        record.updated_at = nowSeconds();
        await writeState(ledger);
        return policySetOf(record, id);
      });
    },

    async list(): Promise<CycleRecord[]> {
      const { cycles } = await readState();
      return cycles.map((record) => viewOf(record));
    },

    async current(): Promise<CycleRecord | null> {
      const ledger = await readState();
      const pick = resolveDefaultCycle(ledger);
      if (pick.kind === 'several') {
        throw new Error(severalRunningCyclesSentence(pick.ids));
      }
      if (pick.kind === 'none') return null;
      return viewOf(pick.cycle);
    },

    async show(id: string): Promise<CycleRecord> {
      return cycleViewFromLedger(paths, await readState(), id);
    },

    /**
     * Which line holds one node now, and which lines have already walked it. One record judgement, in
     * one place: the same reading the closing gate asks (`holding` / `path`), handed back to whoever
     * has to say it in words. A read verb: no lock, no write.
     */
    async holder(node: string): Promise<CycleHolder> {
      const { cycles } = await readState();
      const lines = cycles.map((record) => viewOf(record));
      const holders = lines.filter((line) => cycleHoldingOf(line).some((item) => item.id === node));
      const closedOn = cycleWalkedIn(lines, node);
      return {
        holders,
        closedOn,
        lines,
      };
    },

    /** One line's effective policy set: the folded defaults, then whatever this line states, with the width and the route the chain answers for. */
    async policies(id: string): Promise<CyclePolicySet> {
      const ledger = await readState();
      const record = cycleRecordOrRefuse(paths, ledger, id);
      return policySetOf(record, id);
    },

    /**
     * One node's standing in one line: whether this line holds it now (with the claim's moment), walked
     * it before (the most recent step naming it), or knows nothing about it -- plus the ticket on disk
     * for that (line, node), read as it is. A read verb: no lock, no init gate, not one byte written.
     */
    async standing(id: string, node: string): Promise<CycleStanding> {
      const ledger = await readState();
      const record = cycleRecordOrRefuse(paths, ledger, id);
      const standing: CycleStanding = { cycle: id, node, standing: 'nothing', signal: null };
      const held = cycleHoldingOf(record).find((item) => item.id === node);
      if (held !== undefined) {
        standing.standing = 'holding';
        standing.since = held.since ?? null;
      } else {
        const steps = record.path ?? [];
        const step = [...steps].reverse().find((item) => item.node === node);
        if (step !== undefined) {
          const raw = step as unknown as Record<string, unknown>;
          standing.standing = 'walked';
          standing.step = {
            result: step.result,
            started_at: (raw.started_at as string | null | undefined) ?? null,
            ended_at: (raw.ended_at as string | null | undefined) ?? null,
          };
        }
      }
      const read = await readJsonFile(signalPath(paths, id, node), 'signal');
      if (read.kind === 'present' && isJsonObject(read.value)) {
        const ticket = read.value;
        const outputs = ticket.outputs;
        standing.signal = {
          status: String(ticket.status ?? ''),
          summary: String(ticket.summary ?? ''),
          outputs: isJsonObject(outputs) ? outputs : null,
        };
      }
      return standing;
    },

    async hold(id: string, nodes: string | readonly string[]): Promise<CycleRecord> {
      // One claim or a batch: the whole batch lands or none of it does — a node another line holds,
      // or one colored into another line's subgraph, stops the call before anything is written.
      // The one normalization of an id list (`normalizeWordList`), as `start` and `attach` use it.
      const wanted = normalizeWordList(typeof nodes === 'string' ? [nodes] : nodes);
      if (wanted.length === 0) {
        throw new Error('hold needs at least one node id; nothing was changed.');
      }
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        const holding = cycleHoldingOf(record);
        const colored = cycleNodesOf(record);
        const now = nowSeconds();
        // The claim is a claim on work: the node has to be on the graph, and not delivered — a
        // delivered node is history, and a claim on it would strand a cell no session may run.
        const { nodes: graph } = await readNodeTable(paths);
        const keys = wanted.map((node) => resolveNodeId(node, graph));
        for (const key of keys) {
          const row = graph[key]!;
          if ((row.status ?? 'todo') === 'completed') {
            throw deliveredNodeRefusal(String(record.id), key);
          }
          refuseColorConflict(ledger, id, key);
          if (!holding.some((item) => item.id === key)) {
            holding.push({ id: key, since: now });
          }
          // The claim colors the node in: explicit ownership is the one path to scheduling, and a claim
          // is as explicit as it gets. The one dedupe is `setNodes`' normalization below — the key comes
          // from `resolveNodeId`, so it is already the graph's own spelling.
          colored.push(key);
        }
        setHolding(record, holding);
        setNodes(record, colored);
        record.updated_at = now;
        await writeState(ledger);
        return viewOf(record);
      });
    },

    async close(id: string, input: CycleCloseInput): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        if (!VALID_NODE_RESULTS.includes(input.result)) {
          throw new Error(
            `result must be one of ${JSON.stringify([...VALID_NODE_RESULTS].sort())}`,
          );
        }
        const holding = cycleHoldingOf(record);
        const item = holding.find((entry) => entry.id === input.node);
        if (item === undefined) {
          // The same coded refusal the settle gate and the ticket gate throw (`notHoldingError`): one absence, one error face.
          throw notHoldingError(paths, record, input.node, '; nothing was changed.');
        }
        const now = nowSeconds();
        // One settle lands one entry: who, from when to when, and with what result. The handoff ticket is not written here (a conductor-layer action).
        record.path = [...(record.path ?? []), {
          node: input.node,
          started_at: item.since,
          ended_at: now,
          result: input.result,
        }];
        setHolding(record, holding.filter((entry) => entry.id !== input.node));
        record.updated_at = now;
        await writeState(ledger);
        return viewOf(record);
      });
    },

    async retry(id: string, node?: string, options?: { drop?: boolean; summary?: string }): Promise<CycleRecord> {
      return mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        // The default step: the single one in hand, otherwise the one walked most recently; with neither there is nothing to re-run.
        let target = node;
        if (target === undefined || target === null) {
          const holding = holdingIds(record);
          if (holding.length === 1) target = holding[0]!;
          else {
            const steps = record.path ?? [];
            const last = steps[steps.length - 1];
            if (last !== undefined && last.node) target = last.node;
          }
        }
        if (target === undefined || target === null || target === '') {
          throw new Error(`cycle "${id}" has no node to retry (nothing in hand, nothing walked)`);
        }
        // A re-run only clears the ticket: the old one is taken down and rewritten as pending (the marker a
        // re-run leaves, which the read side waits on as a blocker). The line account is not changed by one
        // character — claiming again goes through hold, and the two jobs each keep to one place.
        await dropSignal(id, target);
        // `drop` is the retry a dead session needs: no ticket left at all, and the claim goes with it. The
        // claim is what makes a dispatch answer `already_open`, so leaving it behind strands the cell — the
        // plan waits on the pending ticket, and dispatching it again refuses on a session that is gone.
        if (options?.drop === true) {
          await unlinkWithRetry(startedMarkerPath(paths, id, target));
          return viewOf(record);
        }
        // The ticket is rewritten through the one construction and landing (`writeHandoffTicket`):
        // the caller's sentence when one was given, the plain note otherwise — a retry's ticket is
        // what the next reader of this line reads as the step's own words.
        await writeHandoffTicket(paths, id, target, {
          status: 'pending',
          summary:
            options?.summary !== undefined && options.summary !== ''
              ? options.summary
              : 'Node restarted (previous signal cleared)',
        });
        return viewOf(record);
      });
    },
  };
}
