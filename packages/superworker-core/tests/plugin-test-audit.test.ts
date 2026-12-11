import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createConductorNamespace, warningsOf } from '../src/conductor';
import { createContext } from '../src/plugins/context';
import { implOf, loadPlugins } from '../src/plugins/registry';
import type { PluginContext } from '../src/plugins/types';
import { CORE_COMMAND_WORDS } from '../src/words/core-words';
import { makeLab, type PluginLab } from './helpers/plugin-lab';

/**
 * End to end for the test-audit plugin (the first real plugin in this repo): what gets installed
 * into the plugin dir is the very copy under `plugins/test-audit/`, and the plugin works out its
 * verdict itself before offer -- all four situations (over the line, switch off, no reading,
 * already deduped) are walked here through the public handle; here the invariants a reader can
 * see are pinned.
 *
 * Engine operations all land in a temp project root; home is walled into `_home` inside that root,
 * so machine-wide settings never touch the real machine.
 */

const SHIPPED = fileURLToPath(new URL('../plugins/test-audit', import.meta.url));
/** The kit the shipped child hangs off: `requires: ["code"]`, so the parent folder has to be installed beside it. */
const SHIPPED_CODE = fileURLToPath(new URL('../plugins/code', import.meta.url));

/** The dedupe identity this metric hangs on a node — `metrics.test_seconds.method` in the declaration, spelled the same as the `inserted_by` cell it lands as. */
const DEDUPE_IDENTITY = 'sw-test-audit';

/** The mark that identifies this plugin. */
const TITLE_HEAD = 'Maintenance:';

/** Install this repo's copy into the temp project root, its `code` parent beside it: one plugin folder is its whole identity. */
function installShipped(lab: PluginLab): string {
  const folder = join(lab.root, 'plugins', 'test-audit');
  cpSync(SHIPPED, folder, { recursive: true });
  cpSync(SHIPPED_CODE, join(lab.root, 'plugins', 'code'), { recursive: true });
  return folder;
}

/** Lay a cycle down in state.json: the cycle-layer knob takes the given value (`line: 'unset'` means nothing configured). */
function holdingCycle(
  root: string,
  id: string,
  nodes: readonly string[],
  options: { readonly line?: number | 'unset' } = {},
): void {
  const record: Record<string, unknown> = {
    id,
    title: `cycle ${id}`,
    status: 'active',
    holding: nodes.map((node) => ({ id: node, since: '2020-01-01T00:00:02Z' })),
    path: [],
    created_at: '2020-01-01T00:00:02Z',
    updated_at: '2020-01-01T00:00:02Z',
  };
  if (options.line !== 'unset') record.policies = { test_seconds_limit: options.line ?? 300 };
  writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({ cycles: [record] }, null, 2), 'utf8');
}

/** Drop a finished handoff; when `reading` is not given the whole cell stays out (this round had no such number). */
function putSignal(
  root: string,
  cycle: string,
  node: string,
  reading?: Record<string, unknown>,
): void {
  const outputs: Record<string, unknown> = { deliverable: `.superworker/nodes/${node}/sw-conduct.md`, touched: [] };
  if (reading !== undefined) outputs.reading = reading;
  const path = join(root, '.superworker', 'signals', cycle, `${node}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      { cycle, node, status: 'completed', summary: 'delivered', outputs, timestamp: '2020-01-01T00:00:03Z' },
      null,
      2,
    ),
    'utf8',
  );
}

/** A handle for closing out: home walled into the temp project root, the plugin dir at the default `<root>/plugins`. */
function closer(lab: PluginLab) {
  return createConductorNamespace(lab.root, undefined, { homeDir: lab.home });
}

/** Lay out a scene: an init-ed root, a node this cycle holds, and a handoff that stated a result. */
async function seeded(
  prefix: string,
  options: {
    readonly reading?: Record<string, unknown>;
    readonly line?: number | 'unset';
  } = {},
) {
  const lab = makeLab(prefix);
  await lab.superworker.ledger.init({ preset: 'code' });
  const nodeId = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
  holdingCycle(lab.root, 'c1', [nodeId], { line: options.line });
  putSignal(lab.root, 'c1', nodeId, options.reading);
  installShipped(lab);
  return { lab, nodeId };
}

/** The rows this plugin inserted into the graph (titles starting with `Maintenance:`). */
async function insertedRows(lab: PluginLab) {
  return (await lab.superworker.ledger.dag.list()).filter((row) => row.title.startsWith(TITLE_HEAD));
}

describe('insertion at close: only over the line, one live node per cycle', () => {
  it('over the line: one node inserted, the dedupe identity on it and colored into the cycle, the body written into spec.md', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 900 } });
    try {
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe(
        "Maintenance: the default single-round verification wall clock (seconds) = 900s, over the line 300s",
      );
      expect(rows[0]!.unassigned).toBeUndefined(); // it colored into c1's subgraph
      const record = await lab.superworker.ledger.dag.get(rows[0]!.id);
      expect(record!.status).toBe('todo');
      expect(record!.mode).toBe('auto');
      expect(record!.dependencies).toEqual([nodeId]);
      // The dedupe identity is the landed node's `inserted_by` cell: one live node per identity.
      expect(record!.inserted_by).toBe(DEDUPE_IDENTITY);
      // The record carries no cell for the body: the node's text lives in spec.md alone, where the
      // self-reference is the real id while the offer spoke of the placeholder.
      expect(Object.keys(record!).sort()).toEqual([
        'created_at', 'dependencies', 'inserted_by', 'mode', 'status', 'title', 'updated_at',
      ]);
      const specFile = join(lab.root, '.superworker', 'nodes', rows[0]!.id, 'spec.md');
      const text = readFileSync(specFile, 'utf8');
      expect(text.startsWith('# Maintenance node (generated by the tool)')).toBe(true);
      expect(text).toContain('`method: sw-test-audit`');
      expect(text).toContain("must be **below** 300s");
      expect(text).toContain(rows[0]!.id);
      // The inserted node is c1's work now: the line's subgraph colored it in.
      const line = JSON.parse(readFileSync(join(lab.root, '.superworker', 'state.json'), 'utf8'))
        .cycles.find((cycle: { id: string }) => cycle.id === 'c1');
      expect(line.nodes).toContain(rows[0]!.id);
    } finally {
      lab.cleanup();
    }
  });

  it('reading exactly the line: the `>=` rule -- the line is still the last acceptable number, so it inserts', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 300 } });
    try {
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toHaveLength(1);
    } finally {
      lab.cleanup();
    }
  });

  it('below the line: nothing inserted, and the close still settles', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 299 } });
    try {
      const returned = await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(returned.id).toBe('c1');
      expect(returned.holding).toEqual([]);
      expect(returned.path[0]).toMatchObject({ node: nodeId, result: 'completed' });
      expect(warningsOf(returned as object)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('no duplicate on the same cycle: a todo node already carrying the dedupe identity means no insert, wait for it', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 900 } });
    try {
      await lab.superworker.ledger.dag.add({ title: 'already open audit debt', inserted_by: DEDUPE_IDENTITY });
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      // That debt stays on the graph by itself, waiting to be closed.
      const open = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'already open audit debt');
      expect(open!.status).toBe('todo');
    } finally {
      lab.cleanup();
    }
  });

  it('no duplicate when shelved: a shelved audit node blocks re-insertion until resolved, and completed allows a new insert', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 900 } });
    try {
      const debt = (await lab.superworker.ledger.dag.add({ title: 'shelved audit debt', inserted_by: DEDUPE_IDENTITY })).id;
      await lab.superworker.ledger.dag.setStatus(debt, 'shelved');
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);

      // Once resolved (completed), a subsequent crossing inserts a new maintenance node normally.
      await lab.superworker.ledger.dag.setStatus(debt, 'completed');
      holdingCycle(lab.root, 'c1', [nodeId]);
      putSignal(lab.root, 'c1', nodeId, { test_seconds: 900 });
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toHaveLength(1);
    } finally {
      lab.cleanup();
    }
  });

  it('no line stated anywhere: nothing judged and nothing asked, the close goes on (a third-party declaration that states no factory number is not touched by this plugin)', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 900 }, line: 'unset' });
    try {
      /* The shipped declaration states 60 seconds, so "unstated" is laid down by taking that cell
       * out of the copied folder: the number a plugin judges against has its one home there. */
      const path = join(lab.root, 'plugins', 'test-audit', 'plugin.json');
      const decl = JSON.parse(readFileSync(path, 'utf8')) as { knobs: Record<string, { default: unknown }> };
      decl.knobs.test_seconds_limit.default = null;
      writeFileSync(path, JSON.stringify(decl, null, 2), 'utf8');
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });
});

describe('switch and missing reading: the whole thing steps aside, and a missing number means "this round does not know"', () => {
  it('switch turned off: over the line still inserts nothing (project-level off overrides the declared on)', async () => {
    const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: 900 } });
    try {
      writeFileSync(join(lab.root, '.superworker', 'config.json'), JSON.stringify({ test_audit: 'off' }), 'utf8');
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('no reading cell on the handoff: nothing inserted, and a line of 0 still does not turn the missing number into 0', async () => {
    // A line written as 0 (the ordinary write path never takes 0; here the record is laid down
    // directly) is the only scene that separates "fill a missing reading with 0" from the rest:
    // were it read as 0, 0 >= 0 would insert.
    const { lab, nodeId } = await seeded('sw-test-audit-', { line: 0 });
    try {
      const returned = await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(warningsOf(returned as object)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the reading cell is there but is not a number (string / boolean): treated as no number, nothing inserted', async () => {
    for (const value of ['900', true]) {
      const { lab, nodeId } = await seeded('sw-test-audit-', { reading: { test_seconds: value } });
      try {
        await closer(lab).close({ cycle: 'c1', node: nodeId });
        expect(await insertedRows(lab), `reading=${JSON.stringify(value)}`).toEqual([]);
      } finally {
        lab.cleanup();
      }
    }
  });

  it('the reading is an empty table, or carries another key: this round does not know, nothing inserted', async () => {
    for (const reading of [{}, { test_seconds_other: 900 }]) {
      const { lab, nodeId } = await seeded('sw-test-audit-', { reading });
      try {
        await closer(lab).close({ cycle: 'c1', node: nodeId });
        expect(await insertedRows(lab), `reading=${JSON.stringify(reading)}`).toEqual([]);
      } finally {
        lab.cleanup();
      }
    }
  });
});

/**
 * The declaration cell the plugin's own gate reads: with the reading's `source` taken out the metric
 * is not judged at all, so no invented source picks the ticket's number up through the host's
 * fallback. Such a declaration is also a declaration problem, so a real close never asks this plugin
 * (the runtime gate skips a folder that is not usable); the question is put to `offer` directly, the
 * way doctor's stand-in does.
 */

/** Install this repo's copy and take `source` out of the reading's declaration cell. */
function installWithoutSource(lab: PluginLab): string {
  const folder = installShipped(lab);
  const path = join(folder, 'plugin.json');
  const decl = JSON.parse(readFileSync(path, 'utf8')) as {
    readings: { test_seconds: { source?: string } };
  };
  delete decl.readings.test_seconds.source;
  writeFileSync(path, JSON.stringify(decl, null, 2), 'utf8');
  return folder;
}

describe('a metric whose declared reading names no source is not judged', () => {
  let lab: PluginLab;
  let warnings: string[];

  beforeEach(async () => {
    lab = makeLab('sw-test-audit-offer-');
    await lab.superworker.ledger.init({ preset: 'code' });
    holdingCycle(lab.root, 'c1', [], { line: 600 });
    installWithoutSource(lab);
    warnings = [];
  });

  afterEach(() => {
    lab.cleanup();
  });

  it('a crossed line and a ticket stating 900s still insert nothing: the number never rides in through the host fallback', async () => {
    const { folders } = await loadPlugins(join(lab.root, 'plugins'));
    const ctx = createContext({
      coreWords: CORE_COMMAND_WORDS,
      root: lab.root,
      folders,
      homeDir: lab.home,
      warnings,
      cycle: { id: 'c1' },
      // The round's handoff ticket, stating the number a `ticket` source would read.
      sig: { outputs: { reading: { test_seconds: 900 } } },
    });
    const impl = (await implOf(folders.find((entry) => entry.name === 'test-audit')!)) as {
      offer(ctx: PluginContext): Promise<unknown>;
    };
    expect(await impl.offer(ctx)).toBeNull();
    expect(warnings).toEqual([]);
  });
});

describe('test-audit policy knobs: test_audit_delete and test_audit_split', () => {
  it('declares test_audit_delete (conservative/strict, default conservative) and test_audit_split (on/off, default on)', async () => {
    const lab = makeLab('sw-test-audit-knobs-');
    try {
      await lab.superworker.ledger.init({ preset: 'code' });
      installShipped(lab);
      const { folders } = await loadPlugins(join(lab.root, 'plugins'));
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings: [],
      });
      expect(await ctx.knob('test_audit_delete')).toBe('conservative');
      expect(await ctx.knob('test_audit_split')).toBe('on');

      await lab.superworker.config.set('test_audit_delete', 'strict', { project: true });
      await lab.superworker.config.set('test_audit_split', 'off', { project: true });
      const updated = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings: [],
      });
      expect(await updated.knob('test_audit_delete')).toBe('strict');
      expect(await updated.knob('test_audit_split')).toBe('off');
    } finally {
      lab.cleanup();
    }
  });
});
