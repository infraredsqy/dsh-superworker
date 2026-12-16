import { createServer, type Server } from 'node:http';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { globalDoorPath, globalDoorsDir } from '../src/index';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import { discoverOnlineHosts } from '../src/words/hosts';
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

/** Pin the discovery switches for one case and put every value back afterwards. */
function pinDiscoveryEnv(fakeHome: string): () => void {
  const pinned = [
    'HOME',
    'USERPROFILE',
    'DSH_HOME',
    'SW_DOORS_DIR',
    'SW_DSH_DOORS_DIR',
    'SW_DSH_DOOR_FILE',
    'SW_SIDECAR_DISCOVERY_FILE',
  ] as const;
  const saved = new Map(pinned.map((name) => [name, process.env[name]]));
  for (const name of pinned) delete process.env[name];
  process.env.DSH_HOME = join(fakeHome, '.dsh');
  return () => {
    for (const [name, held] of saved) {
      if (held === undefined) delete process.env[name];
      else process.env[name] = held;
    }
  };
}

/** One fake door's listener: `/health` self-description, plus `/models` when the case wants it. */
async function startHost(
  host: string,
  options: {
    readonly defaultModel: string | null;
    readonly modelFormat?: string;
    readonly capabilities?: readonly string[];
    readonly requireExplicitModel?: boolean;
    readonly models?: { readonly body: Record<string, unknown> } | { readonly status: number };
    readonly token: string;
  },
): Promise<{ server: Server; port: number; hits: { health: number; models: number } }> {
  const hits = { health: 0, models: 0 };
  const server = createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${options.token}`) {
      res.writeHead(401).end();
      return;
    }
    if (req.url === '/health') {
      hits.health += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          pid: process.pid,
          host,
          modelFormat: options.modelFormat,
          defaultModel: options.defaultModel,
          ...(options.capabilities === undefined ? {} : { capabilities: options.capabilities }),
          ...(options.requireExplicitModel === undefined ? {} : { requireExplicitModel: options.requireExplicitModel }),
        }),
      );
      return;
    }
    if (req.url === '/models' && options.models !== undefined) {
      hits.models += 1;
      const models = options.models;
      if ('status' in models) {
        res.writeHead(models.status).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(models.body));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return { server, port: (server.address() as { port: number }).port, hits };
}

function writeDoor(file: string, record: Record<string, unknown>): void {
  writeFileSync(file, JSON.stringify(record));
}

describe('unified host-door discovery', () => {
  it('scans the unified directory for any host, folds legacy double-writes, and reads /health only', async () => {
    const fakeHome = join(tmpdir(), `sw-hosts-test-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const restoreEnv = pinDiscoveryEnv(fakeHome);
    const doorsDir = globalDoorsDir(fakeHome);
    const dshLegacyDir = join(fakeHome, '.dsh', 'superworker', 'doors');
    const agDir = join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker');
    mkdirSync(doorsDir, { recursive: true });
    mkdirSync(dshLegacyDir, { recursive: true });
    mkdirSync(agDir, { recursive: true });

    const zcodeToken = 'zcode-token-1234567890abcdef';
    const dshToken = 'dsh-token-1234567890abcdef';
    const agToken = 'ag-token-1234567890abcdef';
    const zcode = await startHost('zcode', {
      token: zcodeToken,
      defaultModel: 'zed',
      modelFormat: '<model id>',
      requireExplicitModel: false,
      models: { status: 404 },
    });
    const dsh = await startHost('dsh', {
      token: dshToken,
      defaultModel: 'zhipu/glm-5.3-flash',
      modelFormat: '<provider>/<model>',
      capabilities: ['models'],
      requireExplicitModel: true,
      models: {
        body: {
          ok: true,
          protocolVersion: '1',
          host: 'dsh',
          defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
          models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu' }],
          complete: true,
        },
      },
    });
    const ag = await startHost('antigravity', {
      token: agToken,
      defaultModel: null,
      modelFormat: '<model_id | flash_lite | flash | pro>',
    });

    try {
      writeDoor(join(doorsDir, `zcode-${process.pid}.json`), {
        kind: 'superworker-door',
        protocolVersion: '1',
        host: 'zcode',
        pid: process.pid,
        address: '127.0.0.1',
        port: zcode.port,
        token: zcodeToken,
        startedAt: '2026-12-15T00:00:00Z',
      });
      writeDoor(join(doorsDir, `dsh-${process.pid}.json`), {
        kind: 'superworker-door',
        protocolVersion: '1',
        host: 'dsh',
        pid: process.pid,
        address: '127.0.0.1',
        port: dsh.port,
        token: dshToken,
        startedAt: '2026-12-15T00:00:01Z',
      });
      /* The same DSH door written to the legacy location: one pid, one port, one token — folded once. */
      writeDoor(join(dshLegacyDir, `${process.pid}.json`), {
        kind: 'superworker-dsh-door',
        protocolVersion: '1',
        pid: process.pid,
        host: '127.0.0.1',
        port: dsh.port,
        token: dshToken,
        startedAt: '2026-12-15T00:00:01Z',
      });
      writeDoor(join(agDir, 'sidecar-discovery.json'), {
        kind: 'superworker-sidecar',
        protocolVersion: '1',
        pid: process.pid,
        port: ag.port,
        host: '127.0.0.1',
        token: agToken,
        startedAt: '2026-12-15T00:00:02Z',
      });
      /* A stranger's residue in the unified directory is skipped, never guessed at. */
      writeDoor(join(doorsDir, 'broken.json'), { kind: 'superworker-door', pid: process.pid });

      const jsonRes = await answer(['hosts', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(jsonRes.code).toBe(0);
      const parsed = JSON.parse(jsonRes.stdout) as { hosts: Array<Record<string, unknown>> };
      expect(parsed.hosts).toHaveLength(3);
      expect(parsed.hosts.filter((h) => h['host'] === 'dsh')).toHaveLength(1);
      expect(parsed.hosts.find((h) => h['host'] === 'zcode')).toMatchObject({
        host: 'zcode',
        port: zcode.port,
        modelFormat: '<model id>',
        defaultModel: 'zed',
        requireExplicitModel: false,
      });
      expect(parsed.hosts.find((h) => h['host'] === 'dsh')).toMatchObject({
        host: 'dsh',
        port: dsh.port,
        modelFormat: '<provider>/<model>',
        defaultModel: 'zhipu/glm-5.3-flash',
        capabilities: ['models'],
        requireExplicitModel: true,
      });
      expect(parsed.hosts.find((h) => h['host'] === 'antigravity')).toMatchObject({
        host: 'antigravity',
        port: ag.port,
        defaultModel: null,
      });
      expect(zcode.hits.models + dsh.hits.models + ag.hits.models).toBe(0);

      const textRes = await answer(['hosts'], { root: fakeHome, homeDir: fakeHome });
      expect(textRes.code).toBe(0);
      expect(textRes.stdout).toContain('Online hosts:');
      expect(textRes.stdout).toContain('requireExplicitModel: true');
      expect(zcode.hits.models + dsh.hits.models + ag.hits.models).toBe(0);
    } finally {
      zcode.server.close();
      dsh.server.close();
      ag.server.close();
      restoreEnv();
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});

describe('targeted host model discovery', () => {
  it('queries only the named host and degrades when that host lacks /models', async () => {
    const fakeHome = join(tmpdir(), `sw-hosts-models-test-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const restoreEnv = pinDiscoveryEnv(fakeHome);
    const doorsDir = globalDoorsDir(fakeHome);
    mkdirSync(doorsDir, { recursive: true });

    const zcodeToken = 'zcode-token-1234567890abcdef';
    const dshToken = 'dsh-token-1234567890abcdef';
    const zcode = await startHost('zcode', {
      token: zcodeToken,
      defaultModel: 'zed',
      modelFormat: '<model id>',
      models: { status: 404 },
    });
    let dshComplete = true;
    const dsh = await startHost('dsh', {
      token: dshToken,
      defaultModel: 'zhipu/glm-5.3-flash',
      modelFormat: '<provider>/<model>',
      capabilities: ['models'],
      requireExplicitModel: true,
      models: {
        get body() {
          return {
            ok: true,
            protocolVersion: '1',
            host: 'dsh',
            defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
            models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu' }],
            complete: dshComplete,
          };
        },
      },
    });

    try {
      writeDoor(join(doorsDir, `zcode-${process.pid}.json`), {
        kind: 'superworker-door',
        protocolVersion: '1',
        host: 'zcode',
        pid: process.pid,
        address: '127.0.0.1',
        port: zcode.port,
        token: zcodeToken,
        startedAt: '2026-12-15T00:00:00Z',
      });
      writeDoor(join(doorsDir, `dsh-${process.pid}.json`), {
        kind: 'superworker-door',
        protocolVersion: '1',
        host: 'dsh',
        pid: process.pid,
        address: '127.0.0.1',
        port: dsh.port,
        token: dshToken,
        startedAt: '2026-12-15T00:00:01Z',
      });

      const targeted = await answer(['hosts', '--models', 'dsh', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(targeted.code).toBe(0);
      const parsed = JSON.parse(targeted.stdout) as {
        hosts: Array<Record<string, unknown>>;
        models: Record<string, unknown>;
      };
      expect(parsed.hosts).toHaveLength(1);
      expect(parsed.hosts[0]).toMatchObject({ host: 'dsh', requireExplicitModel: true });
      expect(parsed.models).toMatchObject({
        host: 'dsh',
        supported: true,
        defaultModel: { id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash' },
        models: [{ id: 'zhipu/glm-5.3-flash', label: 'GLM-5.3 Flash', group: 'Zhipu' }],
        complete: true,
      });
      expect(dsh.hits.models).toBe(1);
      expect(zcode.hits.models).toBe(0);

      dshComplete = false;
      const incomplete = await answer(['hosts', '--models', 'dsh', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect((JSON.parse(incomplete.stdout) as { models: Record<string, unknown> }).models).toMatchObject({
        supported: true,
        complete: false,
      });

      const degraded = await answer(['hosts', '--models', 'zcode', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(degraded.code).toBe(0);
      expect((JSON.parse(degraded.stdout) as { models: Record<string, unknown> }).models).toMatchObject({
        host: 'zcode',
        supported: false,
        complete: false,
        defaultModel: { id: 'zed', label: 'zed' },
        modelFormat: '<model id>',
        models: [],
      });
      expect(zcode.hits.models).toBe(1);

      const degradedText = await answer(['hosts', '--models', 'zcode'], { root: fakeHome, homeDir: fakeHome });
      expect(degradedText.code).toBe(0);
      expect(degradedText.stdout).toContain('unavailable');
      expect(degradedText.stdout).toContain('modelFormat: <model id>');
      expect(degradedText.stdout).toContain('zed');

      const missing = await answer(['hosts', '--models', 'nope', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(missing.code).toBe(0);
      expect(JSON.parse(missing.stdout)).toEqual({ hosts: [], models: null });
    } finally {
      zcode.server.close();
      dsh.server.close();
      restoreEnv();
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

  it('discoverOnlineHosts honors custom env SW_DOORS_DIR and SUPERWORKER_HOME_DIR', async () => {
    const fakeRoot = join(tmpdir(), `sw-custom-env-doors-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const customDoorsDir = join(fakeRoot, 'custom-doors');
    const customHome = join(fakeRoot, 'custom-home');
    const homeDoorsDir = join(customHome, '.superworker', 'doors');
    mkdirSync(customDoorsDir, { recursive: true });
    mkdirSync(homeDoorsDir, { recursive: true });
    const token = 'custom-env-token-1234567890';
    const hostA = await startHost('host-a', { token });
    const hostB = await startHost('host-b', { token });
    try {
      writeDoor(join(customDoorsDir, 'host-a.json'), {
        kind: 'superworker-door',
        protocolVersion: '1',
        host: 'host-a',
        pid: process.pid,
        address: '127.0.0.1',
        port: hostA.port,
        token,
        startedAt: '2026-12-15T00:00:01Z',
      });
      writeDoor(join(homeDoorsDir, 'host-b.json'), {
        kind: 'superworker-door',
        protocolVersion: '1',
        host: 'host-b',
        pid: process.pid,
        address: '127.0.0.1',
        port: hostB.port,
        token,
        startedAt: '2026-12-15T00:00:02Z',
      });

      const fromDedicated = await discoverOnlineHosts(fakeRoot, { SW_DOORS_DIR: customDoorsDir });
      expect(fromDedicated.map((h) => h.host)).toEqual(['host-a']);

      const fromHome = await discoverOnlineHosts(undefined, {
        HOME: fakeRoot,
        USERPROFILE: fakeRoot,
        SUPERWORKER_HOME_DIR: customHome,
      });
      expect(fromHome.map((h) => h.host)).toEqual(['host-b']);
    } finally {
      hostA.server.close();
      hostB.server.close();
      rmSync(fakeRoot, { recursive: true, force: true });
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
