import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConductorNamespace } from '../../src/conductor';
import { open, type Superworker } from '../../src/open';
import { isLedgerInitialized, type LedgerInitOptions } from '../../src/initledger';
import { crossesLine, maintenanceSpecText } from '../../src/plugins/context';
import { pluginBase } from '../../src/plugins/base';
import { projectRootOf, recordPaths } from '../../src/paths';
import type { PluginContext, PluginMaintenanceWords } from '../../src/plugins/types';

/**
 * The stage for plugin tests: a project root (already initialised), a home walled into the root,
 * and a helper that writes plugin folders. Engine work stays in temp dirs; the whole tree is
 * taken away when a test ends.
 */

export interface PluginLab {
  readonly root: string;
  /** The machine-level home, walled into the temp project root: `<root>/_home`. */
  readonly home: string;
  readonly superworker: Superworker;
  /** Write one plugin folder: a declaration (object or raw text) plus any number of accompanying files. */
  plugin(name: string, decl: unknown, files?: Record<string, string>): string;
  /**
   * Stage one line record in state.json — `stageCycle` on this lab's root. The holding is the
   * subgraph too unless `nodes` says otherwise; an options object carries the rest (`since`,
   * `policies`, `path`). The `status` key stays legacy on purpose: the reading must tolerate a
   * record that carries it.
   */
  cycle(id: string, holding: readonly string[], extra?: readonly string[] | CycleStageOptions): void;
  cleanup(): void;
}

/** One walked step of a line's path, as a staged record spells it. */
export interface StagedPathStep {
  readonly node: string;
  readonly started_at?: string | null;
  readonly ended_at: string;
  readonly result: string;
}

/** The cells a staged line can carry beyond its holding: its subgraph, its claim moment, its tags, its line-layer knobs, its walked path. */
export interface CycleStageOptions {
  /** The subgraph the line colors in (default: its holding). */
  readonly nodes?: readonly string[];
  /** The claim moment on every holding entry (default: null — the record carries no claim). */
  readonly since?: string | null;
  /** The line's tags (default: none). */
  readonly tags?: readonly string[];
  /** The line-layer knobs in force for this line. */
  readonly policies?: Record<string, unknown>;
  /** The walked rounds behind the line (default: none). */
  readonly path?: readonly StagedPathStep[];
}

/** The fixed stamp every staged/seeded record carries: no case cares when, only that it is constant. */
export const STAGED_STAMP = '2020-01-01T00:00:00Z';

/**
 * The claim moment the close-time plugin scenes stage on their lines — distinct from
 * `STAGED_STAMP` (the record's own stamps) so a scene can tell "the record was written" from "the
 * line was claimed". No case cares which moment it is, only that every suite says the same one.
 */
export const SCENE_SINCE = '2020-01-01T00:00:02Z';

/**
 * A close handle for a lab's scene: home walled into the temp project root, plugin dir at the
 * default `<root>/plugins` — the one wiring the real round runs with, spelled once here.
 */
export function closer(lab: PluginLab) {
  return createConductorNamespace(lab.root, undefined, { homeDir: lab.home });
}

const SHIPPED_PLUGINS = fileURLToPath(new URL('../../plugins', import.meta.url));

/**
 * Copy one shipped plugin folder (this repo's `plugins/<name>`) into a project's plugin dir —
 * the very files the host loads by path, which is the point when the shipped declaration or impl
 * is the thing under test. The parents the declaration hangs off (`requires`) are copied beside
 * it (skipping one already installed), so the installed set is usable as it stands. Returns the
 * installed folder.
 */
export function installShippedPlugin(projectRoot: string, name: string): string {
  const folder = join(projectRoot, 'plugins', name);
  cpSync(join(SHIPPED_PLUGINS, name), folder, { recursive: true });
  const decl = JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8')) as { requires?: readonly string[] };
  for (const parent of decl.requires ?? []) {
    const parentFolder = join(projectRoot, 'plugins', parent);
    if (!existsSync(parentFolder)) cpSync(join(SHIPPED_PLUGINS, parent), parentFolder, { recursive: true });
  }
  return folder;
}

/**
 * Change the declaration of an installed plugin copy in place — the folder the host loads by path,
 * so a scene that needs a declaration the shipped bytes do not state (a knob with no factory
 * number, a reading with no source) edits the copy's `plugin.json`; the next load reads the edit.
 */
export function editInstalledDecl(
  folder: string,
  change: (decl: Record<string, unknown>) => void,
): void {
  const path = join(folder, 'plugin.json');
  const decl = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  change(decl);
  writeFileSync(path, JSON.stringify(decl, null, 2), 'utf8');
}

/** The impl source of the routed-insert test plugin the two routing suites install. */
export const ROUTED_INSERT_IMPL = [
  'export function offer() {',
  "  return { title: 'routed insert', identity: 'probe:route', spec_of: () => '# routed insert\\n', why: 'test', note: 'test' };",
  '}',
].join('\n');

const TRIO_KNOBS: Record<string, Record<string, unknown>> = {
  plugin_on: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' },
  plugin_host: {
    kind: 'word',
    default: null,
    layers: ['cycle', 'project', 'global'],
    summary: 'where the inserted node opens',
  },
  plugin_model: {
    kind: 'routes',
    default: null,
    layers: ['cycle', 'project', 'global'],
    summary: 'the route map of the inserted node',
  },
  plugin_on_offline: {
    kind: 'word',
    values: ['skip', 'fallback', 'wait'],
    default: 'skip',
    layers: ['cycle', 'project', 'global'],
    summary: 'what an offline target costs this insert',
  },
};

/**
 * A declaration with the full routing trio (tests overwrite cells as they need): `overrides`
 * replace whole top-level cells as spelled (a `knobs` key there replaces the whole table, for the
 * misshapen shapes), while `knobCells` merge one declaration cell at a time over the factory trio
 * — the way a scene states "this one cell answers differently" without re-spelling the rest.
 */
export function trioDecl(
  overrides: Record<string, unknown> = {},
  knobCells: Record<string, Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    summary: 'a test plugin that routes the node it inserts',
    enable_knob: 'plugin_on',
    timing: 'close',
    action: 'insert',
    knobs: Object.fromEntries(
      Object.entries({ ...TRIO_KNOBS, ...knobCells }).map(([name, cell]) => [name, { ...TRIO_KNOBS[name]!, ...cell }]),
    ),
    ...overrides,
  };
}

/**
 * The record skeleton every staged/seeded line shares, here so the shape lives in one place
 * (config's seed writers build on it too): the identity cells plus the two stamps, `holding`
 * arriving in its final on-disk shape — both shapes read as a claim list. A caller adds its own
 * cells on top; the `status` key stays legacy on purpose: the reading must tolerate a record that
 * carries it.
 */
export function cycleRecordSkeleton(id: string, holding: unknown): Record<string, unknown> {
  return {
    id,
    title: `cycle ${id}`,
    status: 'active',
    holding,
    path: [],
    created_at: STAGED_STAMP,
    updated_at: STAGED_STAMP,
  };
}

/**
 * A line record in an extreme old shape the staged writer cannot spell: the staged skeleton with
 * whole cells overridden as spelled — a retired key put back (`kind`), a cell taken off the record
 * (pass `null`: a `status`-less record), a path step in a spelling the walker no longer writes.
 * The factory only builds the record; `stageCycleRecord` plants it. One spelling in one place, so
 * a suite never re-hand-writes the field table a staged record already answers for.
 */
export function legacyCycle(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const record: Record<string, unknown> = cycleRecordSkeleton(id, []);
  for (const [cell, value] of Object.entries(overrides)) {
    if (value === null) delete record[cell];
    else record[cell] = value;
  }
  return record;
}

/**
 * Lay one line record down in state.json: a record with the same id is replaced, the rest of the
 * table stays, so a scene can stage several lines one after another.
 */
export function stageCycle(
  root: string,
  id: string,
  holding: readonly string[],
  options: CycleStageOptions = {},
): void {
  const record = cycleRecordSkeleton(id, holding.map((node) => ({ id: node, since: options.since ?? null })));
  if (options.path !== undefined) record.path = [...options.path];
  const colored = options.nodes ?? holding;
  if (colored.length > 0) record.nodes = [...colored];
  if (options.tags !== undefined) record.tags = [...options.tags];
  if (options.policies !== undefined) record.policies = options.policies;
  stageCycleRecord(root, record);
}

/**
 * Lay one already-built line record down in state.json — the staged write for a record a factory
 * (or the suite) built whole: same id replaced, the rest of the table kept.
 */
export function stageCycleRecord(root: string, record: Record<string, unknown>): void {
  const path = join(root, '.superworker', 'state.json');
  const data = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as { cycles: unknown[] })
    : { cycles: [] };
  const rest = data.cycles.filter((entry) => (entry as { id?: unknown } | null)?.id !== record.id);
  writeFileSync(path, JSON.stringify({ cycles: [...rest, record] }, null, 2), 'utf8');
}

/** The cells one dropped ticket can state beyond the default: the verdict word, the words that go with it, and the outputs table as it stands. */
export interface SignalOptions {
  readonly status?: 'completed' | 'failed' | 'stopped';
  readonly summary?: string;
  readonly outputs?: Record<string, unknown>;
}

/**
 * Drop one finished handoff ticket (`signals/<line>/<node>.json`) — the verdict sheet the settle
 * gate reads. A finished round's ticket answers `completed`, the delivered words, and the delivered
 * outputs (the node's deliverable path and an empty touched list); pass `status` / `summary` /
 * `outputs` to lay down a different verdict — given cells stand as spelled, nothing merges under.
 */
export function putSignal(root: string, cycle: string, node: string, options: SignalOptions = {}): void {
  const outputs = options.outputs ?? { deliverable: `.superworker/nodes/${node}/sw-conduct.md`, touched: [] };
  const path = join(root, '.superworker', 'signals', cycle, `${node}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      { cycle, node, status: options.status ?? 'completed', summary: options.summary ?? 'delivered', outputs, timestamp: '2020-01-01T00:00:03Z' },
      null,
      2,
    ),
    'utf8',
  );
}

export function makeLab(prefix: string): PluginLab {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  const superworker = open(root);
  const lab: PluginLab = {
    root,
    home,
    superworker,
    plugin(name, decl, files = {}) {
      const folder = join(root, 'plugins', name);
      mkdirSync(folder, { recursive: true });
      const declText = typeof decl === 'string' ? decl : JSON.stringify(decl, null, 2);
      writeFileSync(join(folder, 'plugin.json'), declText, 'utf8');
      for (const [rel, content] of Object.entries(files)) {
        const path = join(folder, ...rel.split('/'));
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content, 'utf8');
      }
      return folder;
    },
    cycle(id, holding, extra) {
      stageCycle(root, id, holding, Array.isArray(extra) ? { nodes: extra } : extra);
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
  return lab;
}

/**
 * The ticketed-line stage, shared by the suites that open with "init → the node(s) on the graph →
 * the line takes its work → the completed verdict on disk": one node per title is added, the line
 * takes the first one, and a completed handoff ticket is filed for it when `ticket` names a
 * verdict. Records that already stand (a pristine copy) are recognised and init is skipped. How the
 * line takes the work: `staged` writes the claim as a record (the stage's `cycle`), `held` claims
 * through the cycles verbs, `started` colors and pins in one `start`. The ids come back; everything
 * beyond the combination (edges between the nodes, a prepare before the ticket) stays the caller's.
 */
export interface TicketedStage {
  /** The record handle the scene works through (a lab's `superworker`, or one opened on a plain root). */
  readonly superworker: Superworker;
  /** The staged-claim writer (a lab's `cycle`); only the `staged` claim asks for it. */
  cycle?(id: string, holding: readonly string[], extra?: readonly string[] | CycleStageOptions): void;
}

export interface StageTicketedLineOptions {
  /** The line id (default `c1`). */
  readonly cycle?: string;
  /** The node titles, in add order (default one node, `held node`). */
  readonly titles?: readonly string[];
  /** Hand `init` these options (a preset the scene needs); the init itself is skipped when the records already stand. */
  readonly init?: LedgerInitOptions;
  /** How the line takes its work (default `staged`). */
  readonly claim?: 'staged' | 'held' | 'started';
  /** The staged claim's extra cells, built once the ids are known (`staged` claim only). */
  readonly staged?: (ids: readonly string[]) => CycleStageOptions;
  /** The completed verdict's summary, filed for the first node once the line takes it (default: nothing is filed). */
  readonly ticket?: string;
}

export interface StagedTicketedLine {
  /** The line id, as staged. */
  readonly cycle: string;
  /** The added nodes' ids, in add order. */
  readonly ids: string[];
}

export async function stageTicketedLine(
  stage: TicketedStage,
  options: StageTicketedLineOptions = {},
): Promise<StagedTicketedLine> {
  const cycle = options.cycle ?? 'c1';
  const titles = options.titles ?? ['held node'];
  const { superworker } = stage;
  if (!isLedgerInitialized(recordPaths(superworker.root))) {
    await superworker.ledger.init(options.init);
  }
  const ids: string[] = [];
  for (const title of titles) ids.push((await superworker.ledger.dag.add({ title })).id);
  const claim = options.claim ?? 'staged';
  if (claim === 'staged') {
    stage.cycle!(cycle, [ids[0]!], options.staged?.(ids));
  } else if (claim === 'held') {
    await superworker.ledger.cycles.create({ id: cycle });
    await superworker.ledger.cycles.hold(cycle, ids[0]!);
  } else {
    await superworker.ledger.cycles.start({ id: cycle, nodes: [ids[0]!] });
  }
  if (options.ticket !== undefined) {
    await superworker.conductor.handoff({ cycle, node: ids[0]!, status: 'completed', summary: options.ticket });
  }
  return { cycle, ids };
}

/** A valid close-time insert declaration (tests overwrite cells as they need). */
export function closeInsertDecl(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: undefined,
    summary: 'a test plugin that inserts a node at the close',
    enable_knob: 'plugin_on',
    timing: 'close',
    action: 'insert',
    knobs: {
      plugin_on: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' },
    },
    ...overrides,
  };
}

/**
 * One hand-laid issue-pool record: the full field table a pool record carries, the cells a scene
 * states merged over it — `id` first, the way every reader names a record. The suites that stage a
 * pool by hand (the command surface, the close-time insert, the migration fixtures) build their rows
 * through this one factory, so a cell the pool grows lands once here, not once per suite.
 */
export function issueRow(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    severity: 'P3',
    module: '',
    title: id,
    decision: 'unknown',
    source: 'scan',
    status: 'open',
    discovered: '2026-01-01T00:00:00.000001Z',
    updated_at: '2026-01-01T00:00:00.000001Z',
    check_count: 1,
    files: [],
    functions: [],
    description: '',
    suggestion: '',
    reason: null,
    plan_path: null,
    ...overrides,
  };
}

/** A valid declaration that blocks a dispatch. */
export function dispatchBlockDecl(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    summary: 'a test plugin that may block a dispatch',
    enable_knob: 'gate_on',
    timing: 'dispatch',
    action: 'block',
    knobs: {
      gate_on: { kind: 'switch', default: 'on', summary: 'whether the gate is armed' },
    },
    ...overrides,
  };
}

/**
 * The plugin context one door is asked with, for the tests that call a door directly instead of
 * going through a round: an empty scene (no line, no node, no ticket, no target, empty graph), the
 * engine's own `projectRootOf`, an empty knobs chain, no readings, and the host's record base
 * (`pluginBase()`). One spelling in one place: a door that starts reading a new context cell does
 * not turn every hand-built context red at once — the defaults answer, and a test names only the
 * cells its judgement is about. `root` defaults to a directory that need not exist: a cell a test
 * does not ask for is never touched.
 */
export function fakeContext(overrides: Partial<PluginContext> = {}): PluginContext {
  const root = overrides.root ?? join(tmpdir(), 'superworker-fake-context');
  return {
    root,
    projectRootOf,
    cycle: {},
    nodeId: null,
    sig: null,
    dag: { nodes: {} },
    target: null,
    async knob() {
      return null;
    },
    async reading() {
      return null;
    },
    nodesInsertedBy() {
      return [];
    },
    // The judgement cells are the engine's own (the one comparison and the one spec skeleton), so a
    // hand-built context answers a door that asks them exactly as a real one would; the landing
    // path follows this context's own `specPath` spelling.
    crossesLine,
    maintenanceSpec: (nodeId: string, words: PluginMaintenanceWords): string =>
      maintenanceSpecText(words, join(root, '.superworker', 'nodes', nodeId, 'spec.md')),
    async capture() {
      return null;
    },
    async run() {
      return false;
    },
    specPath: (nodeId: string) => join(root, '.superworker', 'nodes', nodeId, 'spec.md'),
    base: pluginBase(),
    ...overrides,
  };
}
