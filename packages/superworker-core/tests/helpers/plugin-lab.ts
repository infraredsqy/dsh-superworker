import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { open, type Superworker } from '../../src/open';
import { crossesLine, maintenanceSpecText } from '../../src/plugins/context';
import { pluginBase } from '../../src/plugins/base';
import { projectRootOf } from '../../src/paths';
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
  const path = join(root, '.superworker', 'state.json');
  const data = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as { cycles: unknown[] })
    : { cycles: [] };
  const rest = data.cycles.filter((entry) => (entry as { id?: unknown } | null)?.id !== id);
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
