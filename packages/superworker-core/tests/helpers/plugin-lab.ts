import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { open, type Superworker } from '../../src/open';
import { pluginBase } from '../../src/plugins/base';
import { projectRootOf } from '../../src/paths';
import type { PluginContext } from '../../src/plugins/types';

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
   * Set up one active cycle in state.json: the items it holds come along, and (unless `nodes` is
   * given) they are its subgraph too. Pass `nodes` to color more work in (a successor the close will
   * refill the slot with, for one). The `status` key stays legacy on purpose: the reading must
   * tolerate a record that carries it.
   */
  cycle(id: string, holding: string[], nodes?: string[]): void;
  cleanup(): void;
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
    cycle(id, holding, nodes) {
      const colored = nodes ?? holding;
      const record: Record<string, unknown> = {
        id,
        title: `cycle ${id}`,
        status: 'active',
        holding: holding.map((node) => ({ id: node, since: null })),
        path: [],
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:00Z',
      };
      if (colored.length > 0) record.nodes = colored;
      writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({ cycles: [record] }, null, 2), 'utf8');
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
 * going through a round: a scene with no line, no node, no ticket, no target and an empty graph, the
 * engine's own `projectRootOf`, an empty knobs chain and no readings, and the record base the host
 * hands in (`pluginBase()`).
 *
 * The stand-in is one spelling in one place: a door that starts reading a new cell of the context
 * then does not turn every hand-built context red at once — the defaults answer, and a test names
 * only the cells its judgement is about. `root` defaults to a directory that need not exist: a cell
 * a test does not ask for is never touched.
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
