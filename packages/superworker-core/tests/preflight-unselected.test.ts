import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { open, type Superworker } from '../src/open';
import { preflightCycle, type HostPreflightProbe, type HostPreflightCheck } from '../src/preflight';
import type { HostModelsReading } from '../src/hosts/types';

/**
 * The preflight keeps the per-node model facts of one host group: which node resolves a bound
 * selection and which resolves none. A host that requires an explicit model refuses the missing
 * nodes one by one — named, never counted — so a group of two nodes with one model configured is
 * one block (the unconfigured node, named), not a pass. The selection a node resolves is the same
 * reading a dispatch resolves its request by, the machine's own default included on the driving
 * host; the route a selection states is judged whole against the serving catalog, so two providers
 * listing one bare model name never lend each other an entry or an effort list.
 */

interface Scene {
  readonly root: string;
  readonly home: string;
  readonly sw: Superworker;
  readonly ids: readonly string[];
  readonly cleanup: () => void;
}

const scenes: Scene[] = [];

afterEach(() => {
  for (const scene of scenes.splice(0)) scene.cleanup();
});

async function makeScene(prefix: string, nodeCount = 2): Promise<Scene> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  const sw = open(root);
  await sw.ledger.init();
  const ids: string[] = [];
  for (const title of ['first', 'second', 'third'].slice(0, nodeCount)) {
    ids.push((await sw.ledger.dag.add({ title })).id);
  }
  await sw.ledger.cycles.create({ id: 'c1' });
  for (const id of ids) await sw.ledger.cycles.hold('c1', id);
  const scene: Scene = {
    root,
    home,
    sw,
    ids,
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
  scenes.push(scene);
  return scene;
}

function catalogOf(overrides: Partial<HostModelsReading> = {}): HostModelsReading {
  return {
    host: 'dsh',
    supported: true,
    defaultModel: null,
    models: [],
    complete: true,
    modelFormat: null,
    requireExplicitModel: true,
    ...overrides,
  };
}

async function reportOf(
  scene: Scene,
  catalog?: HostModelsReading,
  probe?: HostPreflightProbe,
  drivingHost = 'dsh',
) {
  const line = await scene.sw.ledger.cycles.show('c1');
  return preflightCycle(scene.root, line, {
    homeDir: scene.home,
    drivingHost,
    ...(catalog === undefined ? {} : { modelsCatalog: async () => catalog }),
    ...(probe === undefined ? {} : { preflightHost: probe }),
  });
}

function checksNamed(report: { hosts: ReadonlyArray<{ checks: readonly HostPreflightCheck[] }> }, name: string) {
  return report.hosts.flatMap((host) => host.checks.filter((check) => check.check === name));
}

describe('a host that requires an explicit model refuses its unselected nodes one by one', () => {
  it('no configuration at all blocks every node on a cross-host target, each named', async () => {
    const scene = await makeScene('sw-preflight-unselected-none-');
    await scene.sw.config.set('host', 'dsh', { cycle: 'c1' });
    const report = await reportOf(scene, catalogOf(), undefined, 'other');
    expect(report.ok).toBe(false);
    const blocks = checksNamed(report, 'model-unselected');
    expect(blocks).toHaveLength(scene.ids.length);
    const named = blocks.map((check) => check.summary).join('\n');
    for (const id of scene.ids) expect(named).toContain(id);
  });

  it('one node of two configured blocks the other on a cross-host target, named, and passes the configured one', async () => {
    const scene = await makeScene('sw-preflight-unselected-one-');
    await scene.sw.config.set('host', 'dsh', { cycle: 'c1' });
    await scene.sw.config.set('model', { dsh: { model: 'known/model', effort: 'high' } }, { node: scene.ids[0]! });
    const report = await reportOf(scene, catalogOf(), undefined, 'other');
    expect(report.ok).toBe(false);
    const blocks = checksNamed(report, 'model-unselected');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.summary).toContain(scene.ids[1]!);
    expect(blocks[0]!.summary).not.toContain(scene.ids[0]!);
  });

  it('two nodes sharing one explicit model on the line pass (inherited selection)', async () => {
    const scene = await makeScene('sw-preflight-unselected-shared-');
    await scene.sw.ledger.cycles.setPolicy('c1', 'model', { dsh: 'shared/model' });
    const report = await reportOf(scene, catalogOf());
    expect(report.ok).toBe(true);
    expect(checksNamed(report, 'model-unselected')).toEqual([]);
  });

  it('two nodes under one project-layer model pass the same way', async () => {
    const scene = await makeScene('sw-preflight-unselected-project-');
    await scene.sw.config.set('model', { dsh: 'project/model' }, { project: true });
    const report = await reportOf(scene, catalogOf());
    expect(report.ok).toBe(true);
    expect(checksNamed(report, 'model-unselected')).toEqual([]);
  });

  it('the machine default fills the driving host, so a node it serves is not read as unselected', async () => {
    const scene = await makeScene('sw-preflight-unselected-env-');
    process.env.DSH_CONDUCT_MODEL = 'env-default/model';
    try {
      const report = await reportOf(scene, catalogOf());
      expect(report.ok).toBe(true);
      expect(checksNamed(report, 'model-unselected')).toEqual([]);
    } finally {
      delete process.env.DSH_CONDUCT_MODEL;
    }
  });

  it('a host inbound door requireExplicitModel never blocks local drivingHost self-dispatch', async () => {
    const scene = await makeScene('sw-preflight-unselected-local-');
    const report = await reportOf(scene, catalogOf({ host: 'dsh', requireExplicitModel: true }));
    expect(report.ok).toBe(true);
    expect(checksNamed(report, 'model-unselected')).toEqual([]);
  });

  it('a host that states no requirement never blocks an unselected node', async () => {
    const scene = await makeScene('sw-preflight-unselected-unstated-');
    const report = await reportOf(scene, catalogOf({ requireExplicitModel: null }));
    expect(report.ok).toBe(true);
    expect(checksNamed(report, 'model-unselected')).toEqual([]);
  });
});

describe('the probe input keeps the per-node selection facts', () => {
  it('unselected names the nodes without a route; models keeps the routes behind them', async () => {
    const scene = await makeScene('sw-preflight-unselected-probe-');
    await scene.sw.config.set('model', { dsh: 'known/model' }, { node: scene.ids[0]! });
    const seen: Array<{ models: readonly string[]; unselected: readonly string[]; nodeIds: readonly string[] }> = [];
    const report = await reportOf(scene, undefined, async (input) => {
      seen.push({ models: input.models, unselected: input.unselected, nodeIds: input.nodeIds });
      return [{ check: 'probe-ok', severity: 'ok', summary: 'up' }];
    });
    expect(report.ok).toBe(true);
    expect(seen).toEqual([
      {
        models: ['known/model'],
        unselected: [scene.ids[1]!],
        nodeIds: [...scene.ids],
      },
    ]);
  });

  it('the machine default rides the probe input on the driving host too', async () => {
    const scene = await makeScene('sw-preflight-unselected-probe-env-');
    process.env.DSH_CONDUCT_MODEL = 'env-default/model';
    try {
      const seen: Array<{ unselected: readonly string[] }> = [];
      await reportOf(scene, undefined, async (input) => {
        seen.push({ unselected: input.unselected });
        return [{ check: 'probe-ok', severity: 'ok', summary: 'up' }];
      });
      expect(seen[0]!.unselected).toEqual([]);
    } finally {
      delete process.env.DSH_CONDUCT_MODEL;
    }
  });
});

describe('a prefixed route is judged by its own provider entry alone', () => {
  it('the same bare name under another provider never lends its effort list', async () => {
    const scene = await makeScene('sw-preflight-unselected-prefix-');
    await scene.sw.config.set(
      'model',
      { dsh: { model: 'codex/claude-x', effort: 'high' } },
      { project: true },
    );
    // `ag/claude-x` lists the configured level; the configured route is `codex/claude-x`, whose own
    // entry does not: the judgement answers from the codex entry, so the ag list must not silence it.
    const catalog = catalogOf({
      requireExplicitModel: null,
      models: [
        { id: 'ag/claude-x', label: 'AG Claude', efforts: ['high'] },
        { id: 'codex/claude-x', label: 'Codex Claude', efforts: ['low'] },
      ],
    });
    const judged = await reportOf(scene, catalog);
    const warns = checksNamed(judged, 'model-effort-unknown');
    expect(warns).toHaveLength(1);
    expect(warns[0]!.summary).toContain('codex/claude-x');
    expect(warns[0]!.summary).toContain('low');

    // The catalog naming the level on the very route configured: judged silent, whole word for word.
    const listed = await reportOf(scene, catalogOf({
      requireExplicitModel: null,
      models: [
        { id: 'ag/claude-x', label: 'AG Claude', efforts: ['low'] },
        { id: 'codex/claude-x', label: 'Codex Claude', efforts: ['high'] },
      ],
    }));
    expect(checksNamed(listed, 'model-effort-unknown')).toEqual([]);
  });

  it('an effort the catalog declares nowhere stays unconfirmed: silent, never a block', async () => {
    const scene = await makeScene('sw-preflight-unselected-no-efforts-');
    await scene.sw.config.set('model', { dsh: { model: 'ag/claude-x', effort: 'high' } }, { project: true });
    const report = await reportOf(scene, catalogOf({
      requireExplicitModel: null,
      models: [{ id: 'ag/claude-x', label: 'AG Claude' }],
    }));
    expect(report.ok).toBe(true);
    expect(checksNamed(report, 'model-effort-unknown')).toEqual([]);
    expect(checksNamed(report, 'model-unselected')).toEqual([]);
  });
});

describe('the merged check list keeps one entry per distinct finding', () => {
  it('a probe echoing the catalog gate word for word lands one block per node, not two', async () => {
    // A host plugin can wire both seams at once — its own probe and the catalog judgement — and
    // the real hosts probe states the per-node model gate with the very words the catalogue
    // judgement states. The merged list must carry that finding once per node: the same statement
    // twice is one finding read twice, and per-node counts would double. Only entries identical in
    // every field collapse; a probe check with its own wording is a different statement and stays.
    const scene = await makeScene('sw-preflight-unselected-dedupe-');
    await scene.sw.config.set('host', 'dsh', { cycle: 'c1' });
    const report = await reportOf(scene, catalogOf(), async (input) => [
      ...input.unselected.map((nodeId): HostPreflightCheck => ({
        check: 'model-unselected',
        severity: 'block',
        summary:
          `host "${input.host}" requires an explicit model, and node "${nodeId}" resolves none: ` +
          'no layer of the settings chain states a model for this host',
        remediation:
          `Set one for this node or its line (config set model <route> --host ${input.host} --node ${nodeId}), ` +
          'or name the model in the dispatch call itself.',
      })),
      {
        check: 'model-unselected',
        severity: 'block',
        summary: `probe wording the catalog gate does not state for "${scene.ids[0]!}"`,
        remediation: 'a probe-shaped remediation',
      },
    ], 'other');
    const blocks = checksNamed(report, 'model-unselected');
    expect(blocks).toHaveLength(scene.ids.length + 1);
    for (const id of scene.ids) {
      expect(blocks.filter((check) => check.summary.includes(`node "${id}" resolves none`))).toHaveLength(1);
    }
    expect(blocks.some((check) => check.summary.includes('probe wording the catalog gate does not state'))).toBe(true);
  });
});
