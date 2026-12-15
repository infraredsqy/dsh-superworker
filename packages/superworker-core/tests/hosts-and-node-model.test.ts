import { createServer } from 'node:http';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import { makeLab } from './helpers/plugin-lab';

describe('node-level opaque model resolution', () => {
  it('resolves explicit > node > cycle > project > env without format validation', async () => {
    const lab = makeLab('superworker-node-model-');
    const prevEnvModel = process.env.DSH_CONDUCT_MODEL;
    try {
      await lab.superworker.ledger.init();
      const n1 = await lab.superworker.ledger.dag.add({ title: 'node 1' });
      const n2 = await lab.superworker.ledger.dag.add({ title: 'node 2' });
      const n3 = await lab.superworker.ledger.dag.add({ title: 'node 3' });
      lab.cycle('c1', [n1.id, n2.id, n3.id]);

      const sim = new SimulatedExecutor();
      const sw = open(lab.root, { executor: sim });

      // env fallback
      process.env.DSH_CONDUCT_MODEL = 'env/model';
      await sw.conductor.dispatch({ cycle: 'c1', node: n1.id });
      expect(sim.dispatched.at(-1)?.model).toBe('env/model');

      // project overrides env
      await sw.config.set('model', 'project/model', { project: true });
      const p1 = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n1.id });
      expect(p1.model).toBe('project/model');

      // cycle overrides project
      await sw.config.set('model', 'zhipu/glm-5.3-flash', { cycle: 'c1' });
      const p2 = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id });
      expect(p2.model).toBe('zhipu/glm-5.3-flash');

      // node overrides cycle (opaque AG-style bare id)
      await sw.config.set('model', 'hydrogen-model-id', { node: n2.id });
      const p2Node = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id });
      expect(p2Node.model).toBe('hydrogen-model-id');

      // n3 still inherits cycle
      const p3 = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n3.id });
      expect(p3.model).toBe('zhipu/glm-5.3-flash');

      // explicit call --model overrides node
      const p2Explicit = await sw.conductor.dispatchPreview({ cycle: 'c1', node: n2.id, model: 'flash_lite' });
      expect(p2Explicit.model).toBe('flash_lite');
    } finally {
      if (prevEnvModel === undefined) delete process.env.DSH_CONDUCT_MODEL;
      else process.env.DSH_CONDUCT_MODEL = prevEnvModel;
      lab.cleanup();
    }
  });
});

describe('hosts self-discovery verb', () => {
  it('probes live AG sidecar and DSH door and reports model formats', async () => {
    const fakeHome = join(tmpdir(), `sw-hosts-test-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const agDir = join(fakeHome, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker');
    const dshDir = join(fakeHome, '.dsh', 'superworker', 'doors');
    mkdirSync(agDir, { recursive: true });
    mkdirSync(dshDir, { recursive: true });
    /* The verb reads its DSH home off the process (`DSH_HOME`), so the case pins it into its own
     * sandbox: without this, a machine running a live DSH instance answers with that instance's door
     * instead of the one this case just wrote. */
    const pinned = ['DSH_HOME', 'SW_DSH_DOOR_FILE', 'SW_DSH_DOORS_DIR', 'SW_SIDECAR_DISCOVERY_FILE'] as const;
    const savedEnv = new Map(pinned.map((name) => [name, process.env[name]]));
    for (const name of pinned) delete process.env[name];
    process.env.DSH_HOME = join(fakeHome, '.dsh');

    const agToken = 'ag-token-1234567890abcdef';
    const dshToken = 'dsh-token-1234567890abcdef';

    const agServer = createServer((req, res) => {
      if (req.url === '/health' && req.headers.authorization === `Bearer ${agToken}`) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          pid: process.pid,
          host: 'antigravity',
          modelFormat: '<model_id | flash_lite | flash | pro>',
          modelExample: 'flash',
          defaultModel: null,
        }));
        return;
      }
      res.writeHead(404).end();
    });

    const dshServer = createServer((req, res) => {
      if (req.url === '/health' && req.headers.authorization === `Bearer ${dshToken}`) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          pid: process.pid,
          host: 'dsh',
          modelFormat: '<provider>/<model>',
          modelExample: 'zhipu/glm-5.3-flash',
          defaultModel: 'zhipu/glm-5.3-flash',
        }));
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => agServer.listen(0, '127.0.0.1', () => resolve()));
    await new Promise<void>((resolve) => dshServer.listen(0, '127.0.0.1', () => resolve()));

    const agPort = (agServer.address() as { port: number }).port;
    const dshPort = (dshServer.address() as { port: number }).port;

    try {
      writeFileSync(
        join(agDir, 'sidecar-discovery.json'),
        JSON.stringify({
          kind: 'superworker-sidecar',
          protocolVersion: '1',
          pid: process.pid,
          port: agPort,
          token: agToken,
          startedAt: '2026-12-15T00:00:00Z',
        }),
      );
      writeFileSync(
        join(dshDir, `${process.pid}.json`),
        JSON.stringify({
          kind: 'superworker-dsh-door',
          protocolVersion: '1',
          pid: process.pid,
          port: dshPort,
          host: '127.0.0.1',
          token: dshToken,
          startedAt: '2026-12-15T00:00:01Z',
        }),
      );

      const jsonRes = await answer(['hosts', '--json'], { root: fakeHome, homeDir: fakeHome });
      expect(jsonRes.code).toBe(0);
      const parsed = JSON.parse(jsonRes.stdout) as { hosts: Array<Record<string, unknown>> };
      expect(parsed.hosts).toHaveLength(2);
      expect(parsed.hosts.find((h) => h.host === 'antigravity')).toMatchObject({
        host: 'antigravity',
        port: agPort,
        modelFormat: '<model_id | flash_lite | flash | pro>',
        modelExample: 'flash',
        defaultModel: null,
      });
      expect(parsed.hosts.find((h) => h.host === 'dsh')).toMatchObject({
        host: 'dsh',
        port: dshPort,
        modelFormat: '<provider>/<model>',
        modelExample: 'zhipu/glm-5.3-flash',
        defaultModel: 'zhipu/glm-5.3-flash',
      });

      const textRes = await answer(['hosts'], { root: fakeHome, homeDir: fakeHome });
      expect(textRes.code).toBe(0);
      expect(textRes.stdout).toContain('Online hosts:');
      expect(textRes.stdout).toContain('antigravity');
      expect(textRes.stdout).toContain('dsh');
      expect(textRes.stdout).toContain('zhipu/glm-5.3-flash');
    } finally {
      agServer.close();
      dshServer.close();
      for (const [name, held] of savedEnv) {
        if (held === undefined) delete process.env[name];
        else process.env[name] = held;
      }
      rmSync(fakeHome, { recursive: true, force: true });
    }
  });
});
