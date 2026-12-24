import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open, type Superworker } from '../src/open';
import { preflightCycle, type HostPreflightProbe } from '../src/preflight';
import { answer } from '../src/words/router';
import type { HostsProbe, ProbedHost } from '../src/hosts/types';
import { stageTicketedLine } from './helpers/plugin-lab';

/**
 * The bound selection travels: whatever model + thinking effort the chain resolves for a node's own
 * host reaches the executor's payload (`model` beside its `effort`), the dispatch rehearsal, the run
 * doc's Policy line, and the preflight's probe — and the preflight judges a configured effort
 * against a host catalog only where the catalog itself speaks, staying silent (never a false alarm)
 * when no catalog, no effort list, or no effort exists. Every case works in a temp project with the
 * machine home walled inside it.
 */

interface Scene {
  readonly root: string;
  readonly home: string;
  readonly sw: Superworker;
  readonly sim: SimulatedExecutor;
  readonly node: string;
  readonly cleanup: () => void;
}

async function makeScene(prefix: string): Promise<Scene> {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  const sw = open(root);
  const sim = new SimulatedExecutor();
  const { ids } = await stageTicketedLine({ superworker: sw }, { cycle: 'c1', claim: 'held' });
  return {
    root,
    home,
    sw,
    sim,
    node: ids[0]!,
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
}

const scenes: Scene[] = [];

afterEach(() => {
  for (const scene of scenes.splice(0)) scene.cleanup();
});

async function keep(scene: Scene): Promise<Scene> {
  scenes.push(scene);
  return scene;
}

/** The driving handle the scene's conductor words answer through (executor + walled home). */
function driving(scene: Scene): Superworker {
  return open(scene.root, { homeDir: scene.home, executor: scene.sim, drivingHost: 'dsh' });
}

describe('the dispatch payload carries the bound selection', () => {
  it('model and its effort reach the request and the rehearsal, and only while bound', async () => {
    const scene = await keep(await makeScene('superworker-effort-payload-'));
    const sw = driving(scene);
    await sw.config.set('model', { dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' } }, { project: true });
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node });
    expect(preview.model).toBe('zhipu/glm-5.3-flash');
    expect(preview.effort).toBe('high');
    await sw.conductor.dispatch({ cycle: 'c1', node: scene.node });
    const request = scene.sim.dispatched.at(-1)!;
    expect(request.model).toBe('zhipu/glm-5.3-flash');
    expect(request.effort).toBe('high');
  });

  it('a model restated on the line without an effort resets it — the request carries no stale effort', async () => {
    const scene = await keep(await makeScene('superworker-effort-reset-'));
    const sw = driving(scene);
    await sw.config.set('model', { dsh: { model: 'cheap/model', effort: 'high' } }, { project: true });
    await sw.ledger.cycles.setPolicy('c1', 'model', { dsh: 'expensive/model' });
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node });
    expect(preview.model).toBe('expensive/model');
    expect(preview.effort).toBeUndefined();
    await sw.conductor.dispatch({ cycle: 'c1', node: scene.node });
    const request = scene.sim.dispatched.at(-1)!;
    expect(request.model).toBe('expensive/model');
    expect(request.effort).toBeUndefined();
    // The `effort` key itself stays off the payload, so a caller reading keys sees no effort at all.
    expect(Object.hasOwn(request, 'effort')).toBe(false);
  });

  it('the call\'s own names win: an effort only ever rides beside the model it is named with', async () => {
    const scene = await keep(await makeScene('superworker-effort-named-'));
    const sw = driving(scene);
    await sw.config.set('model', { dsh: { model: 'cheap/model', effort: 'high' } }, { project: true });
    const both = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'named/model', effort: 'minimal' });
    expect(both.model).toBe('named/model');
    expect(both.effort).toBe('minimal');
    // A named model without an effort names the model at its default: the chain's effort is not
    // carried onto it either.
    const bare = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'named/model' });
    expect(bare.model).toBe('named/model');
    expect(bare.effort).toBeUndefined();
  });

  it('advance hands the same names down to every session it opens', async () => {
    const scene = await keep(await makeScene('superworker-effort-advance-'));
    const sw = driving(scene);
    await sw.ledger.cycles.setPolicy('c1', 'model', { dsh: { model: 'policy/model', effort: 'low' } });
    await sw.conductor.advance({ cycle: 'c1' });
    const request = scene.sim.dispatched.at(-1)!;
    expect(request.model).toBe('policy/model');
    expect(request.effort).toBe('low');
  });

  it('the run doc\'s Policy line spells the model and its bound effort beside the width', async () => {
    const scene = await keep(await makeScene('superworker-effort-rundoc-'));
    const sw = driving(scene);
    await sw.config.set('model', { dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' } }, { project: true });
    const prepared = await sw.conductor.prepare({ cycle: 'c1' });
    const doc = prepared.nodes.find((entry) => entry.node_id === scene.node)!;
    const text = readFileSync(doc.run_doc, 'utf8');
    expect(text).toContain('model=zhipu/glm-5.3-flash');
    expect(text).toContain('model_effort=high');
  });
});

describe('the preflight carries the selections and judges them only where the catalog speaks', () => {
  /** The recorded probe: it hands back the input it saw and answers green. */
  function recordingProbe(seen: Array<{ models: readonly string[]; selections?: unknown }>): HostPreflightProbe {
    return async (input) => {
      seen.push({ models: input.models, selections: input.selections });
      return [{ check: 'probe-ok', severity: 'ok', summary: 'up' }];
    };
  }

  it('the probe input names the models and the bound selections behind them', async () => {
    const scene = await keep(await makeScene('superworker-effort-preflight-'));
    const sw = open(scene.root, { homeDir: scene.home, drivingHost: 'dsh' });
    await sw.config.set('model', { dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' } }, { project: true });
    const seen: Array<{ models: readonly string[]; selections?: unknown }> = [];
    const line = await sw.ledger.cycles.show('c1');
    const report = await preflightCycle(scene.root, line, {
      homeDir: scene.home,
      drivingHost: 'dsh',
      preflightHost: recordingProbe(seen),
    });
    expect(report.ok).toBe(true);
    expect(seen).toEqual([{ models: ['zhipu/glm-5.3-flash'], selections: [{ model: 'zhipu/glm-5.3-flash', effort: 'high' }] }]);
  });

  it('a catalog that lists efforts warns on an unknown one, and stays silent wherever it cannot judge', async () => {
    const scene = await keep(await makeScene('superworker-effort-catalog-'));
    const sw = open(scene.root, { homeDir: scene.home, drivingHost: 'dsh' });
    await sw.config.set('model', { dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' } }, { project: true });
    const line = await sw.ledger.cycles.show('c1');
    const catalog = {
      host: 'dsh',
      supported: true,
      defaultModel: null,
      models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM', efforts: ['minimal', 'standard'] }],
      complete: true,
      modelFormat: null,
      requireExplicitModel: null,
    };
    const judged = await preflightCycle(scene.root, line, { homeDir: scene.home, drivingHost: 'dsh', modelsCatalog: async () => catalog });
    const warn = judged.hosts[0]!.checks.find((check) => check.check === 'model-effort-unknown');
    expect(warn).toBeDefined();
    expect(warn!.severity).toBe('warn');
    expect(warn!.summary).toContain('high');

    // The same catalog listing the configured level: no cell.
    const listed = await preflightCycle(scene.root, line, {
      homeDir: scene.home,
      drivingHost: 'dsh',
      modelsCatalog: async () => ({ ...catalog, models: [{ ...catalog.models[0]!, efforts: ['minimal', 'high'] }] }),
    });
    expect(listed.hosts[0]!.checks.some((check) => check.check === 'model-effort-unknown')).toBe(false);

    // No efforts list for the model, no catalog at all, and a probe-only run: silent in every one.
    const noList = await preflightCycle(scene.root, line, {
      homeDir: scene.home,
      drivingHost: 'dsh',
      modelsCatalog: async () => ({ ...catalog, models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM' }] }),
    });
    expect(noList.hosts[0]!.checks.some((check) => check.check === 'model-effort-unknown')).toBe(false);
    const seamless = await preflightCycle(scene.root, line, { homeDir: scene.home, drivingHost: 'dsh' });
    expect(seamless.hosts[0]!.checks.some((check) => check.check === 'model-effort-unknown')).toBe(false);
    const probed = await preflightCycle(scene.root, line, {
      homeDir: scene.home,
      drivingHost: 'dsh',
      preflightHost: async () => [{ check: 'ok', severity: 'ok', summary: 'up' }],
      modelsCatalog: async () => catalog,
    });
    expect(probed.hosts[0]!.checks.some((check) => check.check === 'model-effort-unknown')).toBe(true);
  });
});

describe('hosts --models judges a configured effort against the served catalog', () => {
  const SYNTHETIC: ProbedHost = {
    capability: {
      host: 'seam-host',
      pid: 4242,
      port: 45999,
      modelFormat: null,
      defaultModel: 'a/b',
      capabilities: ['models'],
      requireExplicitModel: false,
    },
    token: 'seam-token',
    address: '127.0.0.1',
    startedAt: '2026-01-01T00:00:00Z',
  };

  function probeOf(reading: unknown): HostsProbe {
    return {
      discover: async () => [SYNTHETIC],
      fetchModels: async () => reading as never,
    };
  }

  const reading = {
    host: 'seam-host',
    supported: true,
    defaultModel: null,
    models: [{ id: 'a/b', label: 'A B', efforts: ['minimal', 'standard'] }],
    complete: true,
    modelFormat: null,
    requireExplicitModel: null,
  };

  it('warns when the project states an effort the catalog does not list, and stays silent otherwise', async () => {
    const scene = await keep(await makeScene('superworker-effort-hosts-'));
    const io = { root: scene.root, homeDir: scene.home, drivingHost: 'dsh' as const };
    await scene.sw.config.set('model', { 'seam-host': { model: 'a/b', effort: 'high' } }, { project: true });
    const warned = await answer(['hosts', '--models', 'seam-host'], { ...io, hostsProbe: probeOf(reading) });
    expect(warned.code).toBe(0);
    expect(warned.stdout).toContain('configured effort "high"');
    // The catalog listing the level: no warning line.
    const listed = await answer(['hosts', '--models', 'seam-host'], {
      ...io,
      hostsProbe: probeOf({
        ...reading,
        models: [{ id: 'a/b', label: 'A B', efforts: ['minimal', 'high'] }],
      }),
    });
    expect(listed.stdout).not.toContain('configured effort');
    // No efforts list on the model, or no project under the word: silent, never a false alarm.
    const bare = await answer(['hosts', '--models', 'seam-host'], {
      ...io,
      hostsProbe: probeOf({ ...reading, models: [{ id: 'a/b', label: 'A B' }] }),
    });
    expect(bare.stdout).not.toContain('configured effort');
    const noProject = await answer(['hosts', '--models', 'seam-host'], {
      root: join(tmpdir(), 'superworker-effort-hosts-noproject'),
      homeDir: scene.home,
      drivingHost: 'dsh',
      hostsProbe: probeOf(reading),
    });
    expect(noProject.code).toBe(0);
    expect(noProject.stdout).not.toContain('configured effort');
  });

  it('the JSON answer carries effort_warnings only when one exists', async () => {
    const scene = await keep(await makeScene('superworker-effort-hosts-json-'));
    const io = { root: scene.root, homeDir: scene.home, drivingHost: 'dsh' as const };
    const clean = await answer(['hosts', '--models', 'seam-host', '--json'], { ...io, hostsProbe: probeOf(reading) });
    expect(JSON.parse(clean.stdout)).toEqual({ hosts: [SYNTHETIC.capability], models: reading });
    await scene.sw.config.set('model', { 'seam-host': { model: 'a/b', effort: 'high' } }, { project: true });
    const warned = await answer(['hosts', '--models', 'seam-host', '--json'], { ...io, hostsProbe: probeOf(reading) });
    const parsed = JSON.parse(warned.stdout) as { effort_warnings?: string[] };
    expect(parsed.effort_warnings).toEqual([
      'configured effort "high" for "a/b" is not one this host lists (its catalog lists: minimal, standard)',
    ]);
    expect(existsSync(scene.root)).toBe(true);
  });
});
