import { rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { globalDoorPath, globalDoorsDir } from '../src/index';
import type { HostsProbe, ProbedHost } from '../src/hosts/types';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import { makeLab } from './helpers/plugin-lab';

describe('node-level opaque model resolution', () => {
  it('resolves the route of the host each cell opens on, without judging its format', async () => {
    const lab = makeLab('superworker-node-model-');
    const prevEnvModel = process.env.DSH_CONDUCT_MODEL;
    try {
      await lab.superworker.ledger.init();
      const n1 = await lab.superworker.ledger.dag.add({ title: 'node 1' });
      const n2 = await lab.superworker.ledger.dag.add({ title: 'node 2' });
      const n3 = await lab.superworker.ledger.dag.add({ title: 'node 3' });
      lab.cycle('c1', [n1.id, n2.id, n3.id]);

      const sim = new SimulatedExecutor();
      const sw = open(lab.root, { executor: sim, drivingHost: 'dsh' });

      // env fallback — the driving host's entry, and only that one
      process.env.DSH_CONDUCT_MODEL = 'env/model';
      await sw.conductor.dispatch({ cycle: 'c1', node: n1.id });
      expect(sim.dispatched.at(-1)?.model).toBe('env/model');

      // project overrides env, stated under the host that will read it
      await sw.config.set('model', { dsh: 'project/model' }, { project: true });
      const p1 = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n1.id });
      expect(p1.model).toBe('project/model');

      // cycle overrides project, and it can name two hosts at once without either reading the other's word
      await sw.config.set('model', { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen-model-id' }, { cycle: 'c1' });
      const p2 = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id });
      expect(p2.model).toBe('zhipu/glm-5.3-flash');

      // the same line, routed to the other harness: the map's other entry, no format judgement anywhere
      const p2Ag = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id, host: 'antigravity' });
      expect(p2Ag.model).toBe('hydrogen-model-id');
      expect(p2Ag.host).toBe('antigravity');

      // node overrides cycle (an AG-style bare id, under that host's own key)
      await sw.config.set('model', { antigravity: 'flash_lite' }, { node: n2.id });
      const p2Node = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id, host: 'antigravity' });
      expect(p2Node.model).toBe('flash_lite');
      // ...and the node's entry is laid on the line's host by host: it speaks for antigravity alone, so
      // dsh keeps the route the line gave it. One host naming one model is not a statement about the
      // other hosts, which is the whole reason the cell is keyed that way.
      const p2NodeDsh = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id, host: 'dsh' });
      expect(p2NodeDsh.model).toBe('zhipu/glm-5.3-flash');

      // n3 still inherits the cycle's dsh entry
      const p3 = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n3.id });
      expect(p3.model).toBe('zhipu/glm-5.3-flash');

      // ...and the same inheritance answers each host with its own entry: one map, two harnesses.
      const p3Ag = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n3.id, host: 'antigravity' });
      expect(p3Ag.model).toBe('hydrogen-model-id');

      // A host the map never names opens on that host's own default: no model word at all.
      const p3Other = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n3.id, host: 'zcode' });
      expect(p3Other.model).toBeUndefined();

      // explicit call --model overrides every layer
      const p2Explicit = await sw.conductor.dispatchPreview({
        cycle: 'c1',
        node: n2.id,
        host: 'antigravity',
        model: 'pro',
      });
      expect(p2Explicit.model).toBe('pro');
    } finally {
      if (prevEnvModel === undefined) delete process.env.DSH_CONDUCT_MODEL;
      else process.env.DSH_CONDUCT_MODEL = prevEnvModel;
      lab.cleanup();
    }
  });

  it('reads a legacy bare-string route as the driving host\'s entry and no other', async () => {
    const lab = makeLab('superworker-legacy-model-');
    try {
      await lab.superworker.ledger.init();
      const n1 = await lab.superworker.ledger.dag.add({ title: 'node 1' });
      lab.cycle('c1', [n1.id]);
      const sw = open(lab.root, { drivingHost: 'dsh' });

      // A file written by a build before the map shape: one word stood for "the model" whole.
      writeFileSync(
        join(lab.root, '.superworker', 'config.json'),
        JSON.stringify({ model: 'legacy/one-word' }, null, 2),
      );
      expect((await sw.config.get('model')).value).toBe('legacy/one-word');
      // It resolves for the harness reading it — the same meaning as `{ dsh: 'legacy/one-word' }`.
      expect((await sw.conductor.dispatchPreview({ cycle: 'c1', node: n1.id })).model).toBe('legacy/one-word');
      // And for no other: a legacy word is one harness's spelling, which is the leak the map removes.
      expect(
        (await sw.conductor.dispatchPreview({ cycle: 'c1', node: n1.id, host: 'antigravity' })).model,
      ).toBeUndefined();
    } finally {
      lab.cleanup();
    }
  });
});

/** One synthetic online host that exists in no door directory on disk. */
const SYNTHETIC_HOST: ProbedHost = {
  capability: {
    host: 'seam-host',
    pid: 4242,
    port: 45999,
    modelFormat: '<vendor>/<model>',
    defaultModel: 'seam/default',
    capabilities: ['models'],
    requireExplicitModel: false,
  },
  token: 'seam-token',
  address: '127.0.0.1',
  startedAt: '2026-01-01T00:00:00Z',
};

describe('hosts word answers through the injected WordsIO.hostsProbe seam', () => {
  it('lists what the injected probe discovers, not what is on disk', async () => {
    const fakeHome = join(tmpdir(), `sw-hosts-seam-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    let discoverCalls = 0;
    const probe: HostsProbe = {
      discover: async () => {
        discoverCalls += 1;
        return [SYNTHETIC_HOST];
      },
      fetchModels: async () => {
        throw new Error('fetchModels must not be called for a plain hosts listing');
      },
    };
    try {
      const result = await answer(['hosts', '--json'], { root: fakeHome, homeDir: fakeHome, hostsProbe: probe });
      expect(result.code).toBe(0);
      expect(discoverCalls).toBe(1);
      expect(JSON.parse(result.stdout)).toEqual({ hosts: [SYNTHETIC_HOST.capability] });

      const text = await answer(['hosts'], { root: fakeHome, homeDir: fakeHome, hostsProbe: probe });
      expect(text.code).toBe(0);
      expect(text.stdout).toContain('Online hosts:');
      expect(text.stdout).toContain('  seam-host  (pid 4242, port 45999)');
      expect(discoverCalls).toBe(2);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('reads the synthetic model list from the injected probe for --models', async () => {
    const fakeHome = join(tmpdir(), `sw-hosts-seam-models-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const calls: string[] = [];
    const reading = {
      host: 'seam-host',
      supported: true,
      defaultModel: { id: 'seam/default', label: 'Seam Default' },
      models: [{ id: 'seam-model', label: 'Seam Model', group: 'Seam' }],
      complete: true,
      modelFormat: '<vendor>/<model>',
      requireExplicitModel: false,
    };
    const probe: HostsProbe = {
      discover: async (homeDir?: string) => {
        calls.push(`discover:${homeDir ?? ''}`);
        return [SYNTHETIC_HOST];
      },
      fetchModels: async (host: ProbedHost) => {
        calls.push(`fetchModels:${host.capability.host}`);
        return reading;
      },
    };
    try {
      const result = await answer(['hosts', '--models', 'seam-host', '--json'], {
        root: fakeHome,
        homeDir: fakeHome,
        hostsProbe: probe,
      });
      expect(result.code).toBe(0);
      expect(calls).toEqual([`discover:${fakeHome}`, 'fetchModels:seam-host']);
      expect(JSON.parse(result.stdout)).toEqual({ hosts: [SYNTHETIC_HOST.capability], models: reading });
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('discovers no host when no probe is injected', async () => {
    const fakeHome = join(tmpdir(), `sw-hosts-no-probe-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    try {
      const json = await answer(['hosts', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(json.code).toBe(0);
      expect(JSON.parse(json.stdout)).toEqual({ hosts: [] });

      const text = await answer(['hosts'], { root: fakeHome, homeDir: fakeHome });
      expect(text.code).toBe(0);
      expect(text.stdout).toContain('no online superworker hosts discovered on this machine.');

      const models = await answer(['hosts', '--models', 'seam-host', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(models.code).toBe(0);
      expect(JSON.parse(models.stdout)).toEqual({ hosts: [], models: null });
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

describe('unified door directory resolution', () => {
  it('prefers the dedicated override, then the machine home, then the user home', () => {
    const fakeHome = join(tmpdir(), `sw-doors-dir-test-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const saved = {
      SW_DOORS_DIR: process.env.SW_DOORS_DIR,
      SUPERWORKER_HOME_DIR: process.env.SUPERWORKER_HOME_DIR,
    };
    try {
      delete process.env.SW_DOORS_DIR;
      const machineHome = join(fakeHome, 'machine');
      process.env.SUPERWORKER_HOME_DIR = machineHome;
      expect(globalDoorsDir()).toBe(join(machineHome, '.superworker', 'doors'));
      expect(globalDoorPath('zcode', 77)).toBe(join(machineHome, '.superworker', 'doors', 'zcode-77.json'));
      const explicitHome = join(fakeHome, 'explicit');
      expect(globalDoorsDir(explicitHome)).toBe(join(explicitHome, '.superworker', 'doors'));

      const dedicated = join(fakeHome, 'dedicated', 'doors');
      process.env.SW_DOORS_DIR = dedicated;
      expect(globalDoorsDir(explicitHome)).toBe(dedicated);
      expect(globalDoorPath('dsh', 1, explicitHome)).toBe(join(dedicated, 'dsh-1.json'));
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });

  it('an injected env answers the two fallback corners exactly as the process-env reading does', () => {
    // Corner one: a `~` at the head of an injected SW_DOORS_DIR is expanded, the same way the
    // switch's own reading expands it — the injected path goes through the one reader
    // (`globalDoorsDir`), so the two callers cannot spell the rule differently.
    expect(globalDoorsDir(undefined, { SW_DOORS_DIR: '~/sw-injected-doors' })).toBe(
      join(homedir(), 'sw-injected-doors'),
    );
    // Corner two: both switches absent and no home option — this machine's user home is the
    // canonical fallback (`globalHomeDir`), and the doors directory hangs under it.
    expect(globalDoorsDir(undefined, {})).toBe(join(homedir(), '.superworker', 'doors'));
    // Corner three, the refutable one: the injected HOME/USERPROFILE ladder the old inline carried
    // is gone — those two names no longer move the doors directory, whatever they name (the old
    // chain would have landed the doors under the injected fake home, and this assertion is red
    // there, green here).
    const fake = join(tmpdir(), 'sw-injected-not-the-home');
    expect(globalDoorsDir(undefined, { HOME: fake, USERPROFILE: fake })).toBe(
      join(homedir(), '.superworker', 'doors'),
    );
  });
});
