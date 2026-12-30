import {
  BUILTIN_KNOBS,
  acceptedLayers,
  parseConfigValue,
  resolveConfig,
  routeForHostOf,
  routesExpectation,
  selectionForHostOf,
} from '../config.ts';
import type { ConfigReading, ConfigValue, ConfigRouteMap, ConfigSelection } from '../config.ts';
import { nowSeconds } from '../clock.ts';
import { RecordError } from '../errors.ts';
import { isJsonObject } from '../fs-helpers.ts';
import { normalizeWordList, short, type NodeMap } from '../graph.ts';
import type { CyclePolicySet, CyclePolicyValue } from '../ledger.ts';
import type { RecordPaths } from '../paths.ts';
import {
  cycleHoldingIds,
  cycleHoldingOf,
  cycleRecordOrRefuse,
  holdingIds,
  type StateLedger,
} from '../state.ts';
import type {
  CycleHolding,
  CyclePolicies,
  CycleRecord,
  NodeRecord,
  NodeResult,
} from '../types.ts';

/**
 * The record-level readings and writers of the cycles layer: pure functions of one line account or
 * one line record, plus the policy tables and chain readings. The namespace verbs live beside this
 * in `cycles/verbs-*.ts`; the entry `cycles.ts` re-exports what callers outside this module ask for.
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
 * at import time: it is a reading of the knob list, and the module graph is now one-way (this module
 * imports `config.ts`; `config.ts` reads the line-table primitives from `state.ts`), so no module cycle
 * requires the laziness — it is kept as the table's own derivation.
 */
function buildPolicyTable(wide: boolean): PolicyTable {
  const out: PolicyTable = {};
  for (const [name, spec] of Object.entries(BUILTIN_KNOBS)) {
    const layers = acceptedLayers(spec);
    if (!layers.includes('cycle')) continue;
    if (!wide && layers.some((layer) => layer === 'project' || layer === 'global')) continue;
    // A function-valued default (the worktree mode's per-project default) takes wide layers and
    // is never folded here, so it collapses to `null` for the write-gate table.
    out[name] = {
      kind: spec.kind === 'integer' ? 'integer' : spec.kind === 'routes' ? 'routes' : 'word',
      ...(spec.values === undefined ? {} : { values: spec.values }),
      default: typeof spec.default === 'function' ? null : (spec.default as string | number | null),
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
export function isSafeCycleSegment(id: string): boolean {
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
  if (!isJsonObject(stated)) return out;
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

/** The chain readings one policy set lays on top — the width, the not-delivered verdict, the worktree mode, the host, and the route — taken from one resolved chain. The knobs' own gates live here once (`parallel`'s floor of one, `when_shelved`'s two words, `worktree_mode`'s vocabulary, `host`'s non-empty word), so no knob is read two ways: `policySetOf` reads them all off one `resolveConfig` instead of one per knob, and the single-knob readers answer from the same table. */
export function chainKnobsOf(readings: Record<string, ConfigReading>): {
  parallel: number;
  whenShelved: 'stop' | 'continue';
  worktreeMode: 'off' | 'fork' | 'reuse' | undefined;
  host: string | undefined;
  model: ConfigValue | null | undefined;
} {
  const width = readings['parallel']?.value;
  const host = readings['host']?.value;
  const wt = readings['worktree_mode']?.value;
  return {
    parallel: typeof width === 'number' && width >= 1 ? width : 1,
    whenShelved: readings['when_shelved']?.value === 'continue' ? 'continue' : 'stop',
    worktreeMode: wt === 'off' || wt === 'fork' || wt === 'reuse' ? wt : undefined,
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
 * The **bound selection** one line's or node's sessions open with for one host: the model route and,
 * when the winning entry states one, the thinking effort bound to it. The resolution is `cycleModel`'s
 * own — the chain's `model` cell read for the host this session will really run on — and the effort
 * travels only while it stays bound: a narrower layer that restated the model without an effort has
 * already reset it to the new model's default (the effort is absent here), and an effort can never
 * appear without the model, because no gate lets one land alone. The empty answer (neither field) is
 * the host's own default speaking, model and effort alike.
 */
export async function cycleSelection(
  root: string,
  options: CycleChainOptions & { cycle?: string; node?: string; host?: string; drivingHost?: string } = {},
): Promise<ConfigSelection | undefined> {
  const readings = await resolveConfig(root, {
    homeDir: options.homeDir,
    cycle: options.cycle,
    ...(options.node === undefined ? {} : { node: options.node }),
  });
  return selectionForHostOf(readings['model']?.value, options.host, options.drivingHost);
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

/** One policy value on the write side: `null` clears the entry (and `off` clears it only when `off` is not itself a valid value in the policy's vocabulary); the value is judged by the one gate (`parsePolicyValue`), and a value that fails it is refused. */
export function policyValueForRecord(key: string, value: CyclePolicyValue): string | number | ConfigRouteMap | null {
  const spec = cycleGateTable()[key];
  if (spec === undefined) {
    throw new Error(`unknown policy ${JSON.stringify(key)}; valid keys: ${Object.keys(cycleGateTable()).join(', ')}`);
  }
  if (value === null) return null;
  const offIsValue = spec.values?.includes('off') === true;
  // A route map is a value of its own, not the word `off`; and a knob whose own vocabulary includes
  // `off` (such as `worktree_mode`) treats `off` as an explicit setting rather than a clear sentinel.
  if (!offIsValue && typeof value === 'string' && value.trim().toLowerCase() === 'off') return null;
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
    const clearHint = offIsValue ? 'null' : '`off`';
    throw new Error(
      `policy ${key} must be one of ${JSON.stringify(spec.values ?? [])} or ${clearHint}, ` +
        `got ${JSON.stringify(value)}`,
    );
  }
  return parsed;
}

/**
 * One line record with its roster turned into the canonical shape (`cycleHoldingOf`): what the plugin
 * seam's `readCycles` cell hands a plugin's storage. The roster rules stay in the record layer
 * (`state.ts`) — a plugin reads `holding` as `[{id, since}]` and never judges the two on-disk shapes
 * itself.
 */
export function canonicalCycleRecord(record: CycleRecord): CycleRecord {
  return { ...record, holding: cycleHoldingOf(record) };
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
export function deliveredNodeRefusal(cycleId: string, key: string): Error {
  return new Error(
    `node "${short(key)}" is already delivered; coloring is for work, and a delivered node ` +
      `cannot enter cycle "${cycleId}"'s subgraph.`,
  );
}

/** Write the canonical shape back onto this line: `holding` has exactly one shape. */
export function setHolding(record: CycleRecord, items: CycleHolding[]): void {
  record.holding = items.map((item) => ({ id: item.id, since: item.since ?? null }));
}

/**
 * Write the subgraph back onto this line: `nodes` lands only when there is something in it — a line
 * that colors nothing keeps today's shape (no key at all). The canonical shape (trimmed, deduped,
 * order kept) comes from the same normalization the read side uses, so the write and the read of one
 * spelling cannot part ways.
 */
export function setNodes(record: CycleRecord, ids: readonly string[]): void {
  const colored = normalizeWordList(ids);
  if (colored.length === 0) delete record.nodes;
  else record.nodes = colored;
}

/**
 * The canonical view of one line handed back by a verb: the claims and the subgraph both normalized
 * (the old bare-id holding shape reads as since null; the `nodes` key stays absent when the record
 * has none). The on-disk bytes are not touched by a read.
 */
export function viewOf(record: CycleRecord): CycleRecord {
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
