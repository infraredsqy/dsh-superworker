import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cycleHost } from '../src/cycles';
import { warningsOf } from '../src/conductor';
import { open, type Superworker } from '../src/open';
import { recordPaths } from '../src/paths';
import type { HostPreflightProbe } from '../src/preflight';
import { routeKnobsOf } from '../src/plugins/routing';
import type { PluginDeclaration, PluginFolder } from '../src/plugins/types';
import { installShippedPlugin, makeLab, ROUTED_INSERT_IMPL, SCENE_SINCE, stageCycle, trioDecl, type PluginLab } from './helpers/plugin-lab';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * The route of a plugin-inserted node: the `*_host` / `*_model` / `*_on_offline` trio a declaration
 * carries is resolved at the landing — the node's own layer above the plugin's cells, the plugin's
 * cells above the line and project's generic pair, the driving host's default underneath — and only
 * the cells that actually resolved are written into the new node's `config.json`. When the resolved
 * target is a foreign host, the caller's probe decides whether it is up; offline, the plugin's policy
 * word picks skip (no insert, one recognizable line), fallback (the driving host, the model
 * re-resolved for it, never the offline host's route), or wait (the original route, unchanged).
 *
 * The engine work runs in temp dirs; the shipped plugins are copied in as they are where the real
 * declarations are the thing under test.
 */

const SHIPPED = fileURLToPath(new URL('../plugins', import.meta.url));

/** A probe stand-in that records the hosts it was asked about and answers up or down. */
function probeOf(answer: 'up' | 'down', calls: string[] = []): HostPreflightProbe {
  return async (input) => {
    calls.push(input.host);
    return answer === 'down'
      ? [{ check: 'probe-offline', severity: 'block', summary: 'the host is down' }]
      : [{ check: 'probe-ok', severity: 'ok', summary: 'the host is up' }];
  };
}

interface Scene {
  readonly lab: PluginLab;
  readonly superworker: Superworker;
  /** The line's held node, ticketed and ready to close. */
  readonly closed: string;
}

let sceneTemplate: PristineRig;
let sceneTemplateClosed: string;
let kitTemplate: PristineRig;

beforeAll(async () => {
  sceneTemplate = await makePristineRig('superworker-route-tpl-', {
    build: async (root, superworker) => {
      sceneTemplateClosed = (await superworker.ledger.dag.add({ title: 'the closed node' })).id;
      stageCycle(root, 'c1', [sceneTemplateClosed], { since: SCENE_SINCE });
      await superworker.conductor.handoff({ cycle: 'c1', node: sceneTemplateClosed, status: 'completed', summary: 'done', outputs: {} });
    },
  });
  kitTemplate = await makePristineRig('superworker-route-kit-tpl-', {
    preset: 'code',
    build: (root) => {
      for (const name of ['file-split', 'test-audit', 'issue'] as const) installShippedPlugin(root, name);
    },
  });
});

afterAll(() => {
  sceneTemplate.cleanup();
  kitTemplate.cleanup();
});

/** One init-ed project with a routed-insert plugin installed and one ticketed line ready to close. */
async function scene(prefix: string, decl: Record<string, unknown>, probe?: HostPreflightProbe): Promise<Scene> {
  const lab = makeLab(prefix);
  sceneTemplate.copyInto(lab.root);
  lab.plugin('router', decl, { 'impl.mjs': ROUTED_INSERT_IMPL });
  const superworker = open(lab.root, {
    drivingHost: 'dsh',
    ...(probe === undefined ? {} : { preflightHost: probe }),
  });
  return { lab, superworker, closed: sceneTemplateClosed };
}

/** Merge cells into the project's own config.json (the preset's seed stays). */
function projectConfig(root: string, values: Record<string, unknown>): void {
  const path = join(root, '.superworker', 'config.json');
  const held = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> : {};
  writeFileSync(path, JSON.stringify({ ...held, ...values }, null, 2), 'utf8');
}

/** Put the line's generic host / model pair on the line layer (a re-stage carries the claim). */
function linePolicies(root: string, closed: string, policies: Record<string, unknown>): void {
  stageCycle(root, 'c1', [closed], { since: SCENE_SINCE, policies });
}

/** The full record of the one node this run inserted (found by title), with its own config.json. */
async function insertedOf(superworker: Superworker): Promise<{ id: string; config: Record<string, unknown> | null }> {
  const listed = (await superworker.ledger.dag.list()) as unknown as Array<Record<string, unknown>>;
  const row = listed.find((entry) => entry.title === 'routed insert');
  if (row === undefined) return { id: '', config: null };
  const id = String(row.id);
  const record = await superworker.ledger.dag.get(id);
  expect(record?.inserted_by).toBe('probe:route');
  const path = join(recordPaths(superworker.root).nodesDir, id, 'config.json');
  return { id, config: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown> : null };
}

let scenes: Array<{ lab: PluginLab }> = [];

beforeEach(() => {
  scenes = [];
});

afterEach(() => {
  for (const { lab } of scenes.splice(0)) lab.cleanup();
});

async function keep(scene: Scene): Promise<Scene> {
  scenes.push(scene);
  return scene;
}

describe('the resolution priority of an inserted node', () => {
  it('the plugin cells outrank the generic pair, the winner lands on the node layer, and a later manual write beats it', async () => {
    const line = await keep(await scene('superworker-route-priority-', trioDecl()));
    projectConfig(line.lab.root, {
      plugin_host: 'remote-a',
      plugin_model: { 'remote-a': 'p/remote-a' },
    });
    // The line's generic pair points somewhere else entirely: it must lose to the plugin's cells.
    linePolicies(line.lab.root, line.closed, { host: 'generic-b', model: { 'generic-b': 'g/generic-b' } });

    const returned = await line.superworker.conductor.close({ cycle: 'c1', node: line.closed });
    expect(warningsOf(returned as object)).toEqual([]);
    const { id, config } = await insertedOf(line.superworker);
    expect(id).not.toBe('');
    expect(config).toEqual({ host: 'remote-a', model: { 'remote-a': 'p/remote-a' } });
    // Dispatch reads the node layer first, so the written decision is the one an opening carries out.
    expect(await cycleHost(line.lab.root, { cycle: 'c1', node: id })).toBe('remote-a');

    // The manual node write lands on the same file the landing wrote, and the later hand wins.
    await line.superworker.config.set('host', 'manual-c', { node: id });
    expect(await cycleHost(line.lab.root, { cycle: 'c1', node: id })).toBe('manual-c');
  });

  it('with the plugin silent the generic pair answers and still lands; with nothing anywhere no config.json is written', async () => {
    const generic = await keep(await scene('superworker-route-generic-', trioDecl()));
    linePolicies(generic.lab.root, generic.closed, { host: 'generic-b', model: { 'generic-b': 'g/generic-b' } });
    await generic.superworker.conductor.close({ cycle: 'c1', node: generic.closed });
    expect((await insertedOf(generic.superworker)).config).toEqual({
      host: 'generic-b',
      model: { 'generic-b': 'g/generic-b' },
    });

    const bare = await keep(await scene('superworker-route-bare-', trioDecl()));
    await bare.superworker.conductor.close({ cycle: 'c1', node: bare.closed });
    const untouched = await insertedOf(bare.superworker);
    expect(untouched.id).not.toBe('');
    expect(untouched.config).toBeNull();
  });

  it('the model resolves per host: the plugin map wins over the generic one', async () => {
    const pluginWins = await keep(await scene('superworker-route-model-plugin-', trioDecl()));
    projectConfig(pluginWins.lab.root, {
      plugin_host: 'remote-a',
      plugin_model: { 'remote-a': 'p/remote-a' },
    });
    linePolicies(pluginWins.lab.root, pluginWins.closed, { model: { 'remote-a': 'g/remote-a' } });
    await pluginWins.superworker.conductor.close({ cycle: 'c1', node: pluginWins.closed });
    expect((await insertedOf(pluginWins.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'p/remote-a' },
    });

    const genericWins = await keep(await scene('superworker-route-model-generic-', trioDecl()));
    projectConfig(genericWins.lab.root, { plugin_host: 'remote-a' });
    linePolicies(genericWins.lab.root, genericWins.closed, { model: { 'remote-a': 'g/remote-a' } });
    await genericWins.superworker.conductor.close({ cycle: 'c1', node: genericWins.closed });
    expect((await insertedOf(genericWins.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'g/remote-a' },
    });
  });

  it('a bound selection travels whole: the effort lands beside its model, and never crosses a model change', async () => {
    // The plugin map binds an effort to the model it names: the landing writes the bound entry, and
    // an effortless generic answer underneath stays effortless.
    const bound = await keep(await scene('superworker-route-model-bound-', trioDecl()));
    projectConfig(bound.lab.root, {
      plugin_host: 'remote-a',
      plugin_model: { 'remote-a': { model: 'p/remote-a', effort: 'high' } },
    });
    linePolicies(bound.lab.root, bound.closed, { model: { 'remote-a': { model: 'g/remote-a', effort: 'low' } } });
    await bound.superworker.conductor.close({ cycle: 'c1', node: bound.closed });
    expect((await insertedOf(bound.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': { model: 'p/remote-a', effort: 'high' } },
    });

    // The generic pair carries the only bound entry: the plugin map silent, the effort still bound.
    const genericBound = await keep(await scene('superworker-route-model-bound-generic-', trioDecl()));
    projectConfig(genericBound.lab.root, { plugin_host: 'remote-a' });
    linePolicies(genericBound.lab.root, genericBound.closed, {
      model: { 'remote-a': { model: 'g/remote-a', effort: 'low' } },
    });
    await genericBound.superworker.conductor.close({ cycle: 'c1', node: genericBound.closed });
    expect((await insertedOf(genericBound.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': { model: 'g/remote-a', effort: 'low' } },
    });

    // Fallback re-resolves for the driving host: its own bound entry, never the offline host's
    // model or effort.
    const offlineBound = await keep(await scene('superworker-route-model-bound-fallback-', trioDecl(), probeOf('down')));
    projectConfig(offlineBound.lab.root, {
      plugin_host: 'remote-a',
      plugin_on_offline: 'fallback',
      plugin_model: { 'remote-a': { model: 'p/remote-a', effort: 'high' }, dsh: 'p/dsh' },
    });
    await offlineBound.superworker.conductor.close({ cycle: 'c1', node: offlineBound.closed });
    const fallbackConfig = (await insertedOf(offlineBound.superworker)).config;
    expect(fallbackConfig).toEqual({ host: 'dsh', model: { dsh: 'p/dsh' } });
    expect(JSON.stringify(fallbackConfig)).not.toContain('p/remote-a');
    expect(JSON.stringify(fallbackConfig)).not.toContain('effort');
  });
});

describe('the three offline answers', () => {
  it('skip: an offline target inserts nothing, names itself on the round, and the close carries on', async () => {
    const calls: string[] = [];
    const line = await keep(await scene('superworker-route-skip-', trioDecl(), probeOf('down', calls)));
    projectConfig(line.lab.root, {
      plugin_host: 'remote-a',
      plugin_model: { 'remote-a': 'p/remote-a' },
    });

    const returned = await line.superworker.conductor.close({ cycle: 'c1', node: line.closed });
    expect(calls).toEqual(['remote-a']);
    const warnings = warningsOf(returned as object);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('plugin router');
    expect(warnings[0]).toContain("skipped this round's insert");
    expect(warnings[0]).toContain('remote-a');
    expect(warnings[0]).toContain('plugin_on_offline=skip');
    expect(await insertedOf(line.superworker)).toEqual({ id: '', config: null });
    // The main line moved: the settle recorded its verdict as ever.
    expect(returned.path[0]).toMatchObject({ node: line.closed, result: 'completed' });
  });

  it('fallback: the node lands on the driving host with the model re-resolved for it, and the offline route never crosses', async () => {
    const line = await keep(await scene('superworker-route-fallback-', trioDecl(), probeOf('down')));
    projectConfig(line.lab.root, {
      plugin_host: 'remote-a',
      plugin_on_offline: 'fallback',
      // The offline host's route and the driving host's, side by side: only the latter may cross.
      plugin_model: { 'remote-a': 'p/remote-a', dsh: 'p/dsh' },
    });
    linePolicies(line.lab.root, line.closed, { model: { dsh: 'g/dsh' } });

    const returned = await line.superworker.conductor.close({ cycle: 'c1', node: line.closed });
    const warnings = warningsOf(returned as object);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('fell back to the driving host');
    expect(warnings[0]).toContain('plugin_on_offline=fallback');
    const { config } = await insertedOf(line.superworker);
    expect(config).toEqual({ host: 'dsh', model: { dsh: 'p/dsh' } });
    expect(JSON.stringify(config)).not.toContain('p/remote-a');

    // The plugin map silent about the driving host: the generic pair answers, still never the
    // offline host's word.
    const fromGeneric = await keep(await scene('superworker-route-fallback-generic-', trioDecl(), probeOf('down')));
    projectConfig(fromGeneric.lab.root, {
      plugin_host: 'remote-a',
      plugin_on_offline: 'fallback',
      plugin_model: { 'remote-a': 'p/remote-a' },
    });
    linePolicies(fromGeneric.lab.root, fromGeneric.closed, { model: { dsh: 'g/dsh' } });
    await fromGeneric.superworker.conductor.close({ cycle: 'c1', node: fromGeneric.closed });
    const genericConfig = (await insertedOf(fromGeneric.superworker)).config;
    expect(genericConfig).toEqual({ host: 'dsh', model: { dsh: 'g/dsh' } });
    expect(JSON.stringify(genericConfig)).not.toContain('p/remote-a');

    // No route anywhere for the driving host: the host alone is written, its own default decides.
    const bare = await keep(await scene('superworker-route-fallback-bare-', trioDecl(), probeOf('down')));
    projectConfig(bare.lab.root, {
      plugin_host: 'remote-a',
      plugin_on_offline: 'fallback',
      plugin_model: { 'remote-a': 'p/remote-a' },
    });
    await bare.superworker.conductor.close({ cycle: 'c1', node: bare.closed });
    expect((await insertedOf(bare.superworker)).config).toEqual({ host: 'dsh' });
  });

  it('wait: an offline target inserts anyway on the original route, and an online one needs no policy', async () => {
    const waiting = await keep(await scene('superworker-route-wait-', trioDecl(), probeOf('down')));
    projectConfig(waiting.lab.root, {
      plugin_host: 'remote-a',
      plugin_model: { 'remote-a': 'p/remote-a' },
      plugin_on_offline: 'wait',
    });
    const waited = await waiting.superworker.conductor.close({ cycle: 'c1', node: waiting.closed });
    expect(warningsOf(waited as object)).toEqual([]);
    expect((await insertedOf(waiting.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'p/remote-a' },
    });

    const calls: string[] = [];
    const online = await keep(await scene('superworker-route-online-', trioDecl(), probeOf('up', calls)));
    projectConfig(online.lab.root, {
      plugin_host: 'remote-a',
      plugin_model: { 'remote-a': 'p/remote-a' },
      plugin_on_offline: 'skip',
    });
    const up = await online.superworker.conductor.close({ cycle: 'c1', node: online.closed });
    expect(calls).toEqual(['remote-a']);
    expect(warningsOf(up as object)).toEqual([]);
    expect((await insertedOf(online.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'p/remote-a' },
    });
  });

  it('a target that is the driving host, and a run with no probe wired, both land without asking anyone', async () => {
    const calls: string[] = [];
    const home = await keep(await scene('superworker-route-driving-', trioDecl(), probeOf('down', calls)));
    projectConfig(home.lab.root, { plugin_host: 'dsh', plugin_model: { dsh: 'p/dsh' } });
    const returned = await home.superworker.conductor.close({ cycle: 'c1', node: home.closed });
    expect(calls).toEqual([]);
    expect(warningsOf(returned as object)).toEqual([]);
    expect((await insertedOf(home.superworker)).config).toEqual({ host: 'dsh', model: { dsh: 'p/dsh' } });

    // No probe seam in this process: the offline question cannot be asked, and the insertion goes
    // out on its route unchanged.
    const unprobed = await keep(await scene('superworker-route-noprobe-', trioDecl()));
    projectConfig(unprobed.lab.root, { plugin_host: 'remote-a', plugin_model: { 'remote-a': 'p/remote-a' } });
    const landed = await unprobed.superworker.conductor.close({ cycle: 'c1', node: unprobed.closed });
    expect(warningsOf(landed as object)).toEqual([]);
    expect((await insertedOf(unprobed.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'p/remote-a' },
    });
  });

  it('a probe that raises is a seam fault on the warnings, judged usable, and the node still lands', async () => {
    const line = await keep(await scene('superworker-route-probe-raises-', trioDecl(), async () => {
      throw new Error('the probe is broken');
    }));
    projectConfig(line.lab.root, { plugin_host: 'remote-a', plugin_model: { 'remote-a': 'p/remote-a' } });
    const returned = await line.superworker.conductor.close({ cycle: 'c1', node: line.closed });
    const warnings = warningsOf(returned as object);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('could not probe its target host');
    expect((await insertedOf(line.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'p/remote-a' },
    });
  });
});

describe("the drain seam routes the same way", () => {
  const draining = trioDecl({ timing: 'cycle_drain' });

  it("a drained line's routed insert lands with its route written, and a skip names itself", async () => {
    const landed = await keep(await scene('superworker-route-drain-', draining, probeOf('up')));
    projectConfig(landed.lab.root, { plugin_host: 'remote-a', plugin_model: { 'remote-a': 'p/remote-a' } });
    await landed.superworker.conductor.close({ cycle: 'c1', node: landed.closed });
    expect((await insertedOf(landed.superworker)).config).toEqual({
      host: 'remote-a',
      model: { 'remote-a': 'p/remote-a' },
    });

    const skipped = await keep(await scene('superworker-route-drain-skip-', draining, probeOf('down')));
    projectConfig(skipped.lab.root, { plugin_host: 'remote-a' });
    const returned = await skipped.superworker.conductor.close({ cycle: 'c1', node: skipped.closed });
    expect(warningsOf(returned as object)).toHaveLength(1);
    expect(await insertedOf(skipped.superworker)).toEqual({ id: '', config: null });
  });
});

describe('the trio a declaration carries', () => {
  /** A folder shape good enough for the discovery read, which touches the declaration alone. */
  function folderOf(name: string, decl: unknown): PluginFolder {
    return { name, folder: name, decl: decl as PluginDeclaration, problems: [] };
  }

  it('is honored cell by cell: the kinds pin each cell, a misshapen cell contributes nothing, and no trio means no routing', () => {
    expect(routeKnobsOf(folderOf('router', trioDecl()))).toEqual({
      host: 'plugin_host',
      model: 'plugin_model',
      offline: 'plugin_on_offline',
    });
    expect(routeKnobsOf(folderOf('half', trioDecl({
      knobs: {
        plugin_on: { kind: 'switch', default: 'on', summary: 's' },
        plugin_model: { kind: 'routes', default: null, summary: 'routes alone' },
      },
    })))).toEqual({ host: '', model: 'plugin_model', offline: '' });
    // A `_host` knob that is not a word, and an `_on_offline` whose vocabulary lacks a policy word:
    // neither is the cell it looks like.
    expect(routeKnobsOf(folderOf('wrong', trioDecl({
      knobs: {
        plugin_on: { kind: 'switch', default: 'on', summary: 's' },
        plugin_host: { kind: 'switch', default: 'on', summary: 'not a word' },
        plugin_on_offline: { kind: 'word', values: ['skip'], default: 'skip', summary: 'partial vocabulary' },
      },
    })))).toEqual({ host: '', model: '', offline: '' });
    expect(routeKnobsOf(folderOf('plain', {
      summary: 'no trio',
      knobs: { plugin_on: { kind: 'switch', default: 'on', summary: 's' } },
    }))).toBeNull();
  });

  it('the anchor-bound review plugin carries no trio and stays out of the routing', () => {
    const decl = JSON.parse(
      readFileSync(join(SHIPPED, 'review', 'plugin.json'), 'utf8'),
    ) as { knobs: Record<string, unknown> };
    for (const key of Object.keys(decl.knobs)) {
      expect(key.endsWith('_host') || key.endsWith('_model') || key.endsWith('_on_offline')).toBe(false);
    }
    expect(routeKnobsOf(folderOf('review', decl))).toBeNull();
  });
});

describe('the shipped plugins carry the trio with the factory readings', () => {
  const NAMES = ['file-split', 'test-audit', 'issue'] as const;
  const TRIO: Record<(typeof NAMES)[number], readonly [string, string, string]> = {
    'file-split': ['split_host', 'split_model', 'split_on_offline'],
    'test-audit': ['test_audit_host', 'test_audit_model', 'test_audit_on_offline'],
    issue: ['issue_pool_host', 'issue_pool_model', 'issue_pool_on_offline'],
  };

  /** One temp project carrying the kit, so the real declarations answer the settings chain. */
  async function kitScene(prefix: string): Promise<Superworker> {
    const lab = makeLab(prefix);
    scenes.push({ lab });
    kitTemplate.copyInto(lab.root, { plugins: true });
    return open(lab.root);
  }

  it('each new knob declares its kind and layers, and the chain answers the factory values', async () => {
    const superworker = await kitScene('superworker-route-shipped-');
    for (const name of NAMES) {
      const [host, model, offline] = TRIO[name];
      const decl = JSON.parse(
        readFileSync(join(superworker.root, 'plugins', name, 'plugin.json'), 'utf8'),
      ) as { knobs: Record<string, { kind?: unknown; default?: unknown; layers?: string[] }> };
      expect(decl.knobs[host]).toMatchObject({ kind: 'word', default: null });
      expect(decl.knobs[model]).toMatchObject({ kind: 'routes', default: null });
      expect(decl.knobs[offline]).toMatchObject({ kind: 'word', default: 'skip' });
      for (const key of [host, model, offline]) {
        expect(decl.knobs[key]!.layers).toEqual(['cycle', 'project', 'global']);
      }
      // The chain answers each cell: the hosts and routes unstated, the policy at its factory word.
      expect(await superworker.config.get(host)).toEqual({ value: null, source: 'builtin' });
      expect(await superworker.config.get(model)).toEqual({ value: null, source: 'builtin' });
      expect(await superworker.config.get(offline)).toEqual({ value: 'skip', source: 'builtin' });
    }
  });

  it('take a project-layer write and give it back, and refuse the node layer by name', async () => {
    const superworker = await kitScene('superworker-route-roundtrip-');
    const node = (await superworker.ledger.dag.add({ title: 'one node' })).id;
    await superworker.config.set('test_audit_model', { dsh: 'zhipu/glm-5.3-flash' }, { project: true });
    expect(await superworker.config.get('test_audit_model')).toEqual({
      value: { dsh: 'zhipu/glm-5.3-flash' },
      source: 'project',
      sources: { dsh: 'project' },
    });
    await superworker.config.set('issue_pool_host', 'remote-a', { project: true });
    expect(await superworker.config.get('issue_pool_host', { project: true })).toEqual({
      value: 'remote-a',
      source: 'project',
    });
    await superworker.config.unset('issue_pool_host', { project: true });
    expect(await superworker.config.get('issue_pool_host')).toEqual({ value: null, source: 'builtin' });
    // The trio takes no node layer: the refusal names the layers it does take.
    await expect(superworker.config.set('split_host', 'remote-a', { node }))
      .rejects.toThrow('does not take the node layer');
  });
});
