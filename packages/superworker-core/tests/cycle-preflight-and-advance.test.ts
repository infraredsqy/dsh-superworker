import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { recordRouteSession } from '../src/sessions';
import { answer } from '../src/words/router';
import { makePristineRig, type PristineRig } from './helpers/pristine';
import { makeTempRoots } from './helpers/temp-roots';

const roots = makeTempRoots();
let pristine: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('sw-preflight-pristine-');
});

function freshProjectRoot(prefix: string): string {
  const root = pristine.fresh(prefix);
  roots.keep(root);
  return root;
}

function tempRoot(prefix: string): string {
  return roots.make(prefix);
}

afterEach(() => {
  roots.cleanup();
});

afterAll(() => {
  pristine.cleanup();
});

describe('advance per-cell isolation', () => {
  it('continues dispatching ready siblings when one cell throws in a parallel wave', async () => {
    const root = freshProjectRoot('sw-advance-iso-');
    const homeDir = tempRoot('sw-home-iso-');
    const setup = open(root, { homeDir });
    const n1 = await setup.ledger.dag.add({ title: 'Node 1' });
    const n2 = await setup.ledger.dag.add({ title: 'Node 2' });
    const n3 = await setup.ledger.dag.add({ title: 'Node 3' });
    await setup.ledger.cycles.start({
      id: 'wave',
      title: 'Parallel wave',
      parallel: 3,
      nodes: [n1.id, n2.id, n3.id],
    });

    const executor = new SimulatedExecutor((req) => (req.node === n2.id ? 'throw' : 'open'));
    const driver = open(root, { homeDir, executor });
    const receipt = await driver.conductor.advance({ cycle: 'wave' });

    expect(receipt.dispatches.map((d) => d.node_id).sort()).toEqual([n1.id, n3.id].sort());
    expect(receipt.failures).toHaveLength(1);
    expect(receipt.failures?.[0]?.node_id).toBe(n2.id);
    expect(receipt.failures?.[0]?.error).toContain('simulated executor');

    const started = await driver.conductor.startedHolding({ cycle: 'wave' });
    expect(started.sort()).toEqual([n1.id, n3.id].sort());
    expect(started).not.toContain(n2.id);
  });

  it('surfaces failures in advance --json and exits 3 when every cell in the wave fails', async () => {
    const root = freshProjectRoot('sw-advance-cli-');
    const homeDir = tempRoot('sw-home-cli-');
    const setup = open(root, { homeDir });
    const n1 = await setup.ledger.dag.add({ title: 'Only node' });
    await setup.ledger.cycles.start({
      id: 'solo',
      title: 'Solo wave',
      nodes: [n1.id],
    });

    const executor = new SimulatedExecutor('throw');
    const res = await answer(['advance', '--json'], {
      root,
      homeDir,
      executor,
      openerAvailable: true,
    });
    expect(res.code).toBe(3);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.spawned).toEqual([]);
    expect(parsed.failures).toHaveLength(1);
    expect(parsed.failures[0].node_id).toBe(n1.id);
  });
});

describe('cycle preflight', () => {
  it('groups unfinished nodes by resolved host, reads each group the route its own host serves, and runs the injected probe', async () => {
    const root = freshProjectRoot('sw-preflight-');
    const homeDir = tempRoot('sw-home-preflight-');
    const setup = open(root, { homeDir });

    const dshNode = await setup.ledger.dag.add({ title: 'DSH node' });
    const agNode = await setup.ledger.dag.add({ title: 'AG node' });
    const doneNode = await setup.ledger.dag.add({ title: 'Done node' });
    await setup.config.set('host', 'antigravity', { node: agNode.id });

    await setup.ledger.cycles.start({
      id: 'mix',
      title: 'Mixed host cycle',
      nodes: [dshNode.id, agNode.id, doneNode.id],
    });
    await setup.ledger.dag.setStatus(doneNode.id, 'completed');
    // Two hosts, two routes, one map: each cell is read for the host it will open on, so the group's
    // `models` says what that harness will actually be asked to run, in that harness's own spelling.
    await setup.config.set('model', { dsh: 'deepseek/chat', antigravity: 'hydrogen' }, { cycle: 'mix' });

    const seenHosts: string[] = [];
    const blockRes = await answer(['cycle', 'preflight', 'mix', '--json'], {
      root,
      homeDir,
      drivingHost: 'dsh',
      preflightHost: async ({ host }) => {
        seenHosts.push(host);
        if (host === 'antigravity') {
          return [
            {
              check: 'host-workspace-unregistered',
              severity: 'block',
              summary: 'workspace not registered in Antigravity',
              remediation: 'Open this folder in Antigravity once.',
            },
          ];
        }
        return [{ check: 'dsh-ready', severity: 'ok', summary: 'DSH ready' }];
      },
    });

    expect(seenHosts).toEqual(['dsh', 'antigravity']);
    expect(blockRes.code).toBe(2);
    const report = JSON.parse(blockRes.stdout);
    expect(report.ok).toBe(false);
    expect(report.status).toBe('block');
    const agHost = report.hosts.find((h: any) => h.host === 'antigravity');
    expect(agHost.nodes).toEqual([agNode.id]);
    // Each group carries its own host's route: the words are not interchangeable, which is why the
    // engine reports them per host instead of judging one against the other's format.
    expect(agHost.models).toEqual(['hydrogen']);
    expect(report.hosts.find((h: any) => h.host === 'dsh').models).toEqual(['deepseek/chat']);
    // The engine no longer judges one harness's model spelling from the other's seat.
    expect(agHost.checks.some((c: any) => c.check === 'model-format')).toBe(false);
    expect(agHost.checks.some((c: any) => c.check === 'host-workspace-unregistered' && c.severity === 'block')).toBe(true);

    const warnRes = await answer(['cycle', 'preflight', 'mix'], {
      root,
      homeDir,
      drivingHost: 'dsh',
      preflightHost: async ({ host }) => [{ check: `${host}-ok`, severity: 'ok', summary: `${host} reachable` }],
    });
    expect(warnRes.code).toBe(0);
    // Every check the probe answered is green, and no cell judges one harness's model spelling from
    // another's seat any more: the report is clean rather than carrying a warning it had no standing to make.
    expect(warnRes.stdout).toContain('PREFLIGHT: mix [ok]');
    expect(warnRes.stdout).toContain('host dsh (1 unfinished node(s))');
    expect(warnRes.stdout).toContain('host antigravity (1 unfinished node(s))');
  });

  it('warns when review_auto is on without fork capability, clears when cycle review_auto is off, and passes when fork is supported', async () => {
    const root = freshProjectRoot('sw-preflight-review-');
    const homeDir = tempRoot('sw-home-preflight-review-');
    const pluginsDir = fileURLToPath(new URL('../plugins', import.meta.url));
    const setup = open(root, { homeDir, pluginsDir });

    const n1 = await setup.ledger.dag.add({ title: 'Pending work' });
    await setup.ledger.cycles.start({ id: 'rev-warn', title: 'Review preflight', nodes: [n1.id] });
    await setup.config.set('review_auto', 'on', { project: true });

    const agWarn = await answer(['cycle', 'preflight', 'rev-warn', '--json'], {
      root,
      homeDir,
      pluginsDir,
      drivingHost: 'antigravity',
      preflightHost: async ({ host }) => [{ check: `${host}-ok`, severity: 'ok', summary: `${host} ready` }],
    });
    expect(agWarn.code).toBe(0);
    const agReport = JSON.parse(agWarn.stdout);
    expect(agReport.ok).toBe(true);
    expect(agReport.status).toBe('warn');
    const agCheck = agReport.hosts
      .flatMap((h: any) => h.checks)
      .find((c: any) => c.check === 'review-auto-fork-unavailable');
    expect(agCheck).toBeDefined();
    expect(agCheck.severity).toBe('warn');
    expect(agCheck.summary).toContain('review_auto');
    expect(agCheck.summary).toContain('node_review_rounds');
    expect(agCheck.remediation).toContain('review_auto');
    expect(agCheck.remediation).toContain('off');

    const dshMissing = await answer(['cycle', 'preflight', 'rev-warn', '--json'], {
      root,
      homeDir,
      pluginsDir,
      drivingHost: 'dsh',
      preflightHost: async ({ host }) => [{ check: `${host}-ok`, severity: 'ok', summary: `${host} ready` }],
    });
    expect(dshMissing.code).toBe(0);
    const dshReport = JSON.parse(dshMissing.stdout);
    expect(dshReport.status).toBe('warn');
    expect(dshReport.hosts.flatMap((h: any) => h.checks).some((c: any) => c.check === 'review-auto-fork-unavailable')).toBe(true);

    await recordRouteSession(root, 'rev-warn', 'codex-plan', 'codex');
    const preflightHost = async () => [{ check: 'online', severity: 'ok' as const, summary: 'ready' }];
    const executor = { reviewFork: true, dispatch: async () => ({}) };
    const codex = open(root, { homeDir, pluginsDir, drivingHost: 'codex', executor, preflightHost });
    expect((await codex.conductor.preflight({ cycle: 'rev-warn' })).status).toBe('ok');
    await setup.config.set('host', 'antigravity', { cycle: 'rev-warn' });
    const mismatch = await codex.conductor.preflight({ cycle: 'rev-warn' });
    expect(mismatch.hosts.flatMap(h => h.checks).some(c => c.check === 'review-auto-fork-unavailable')).toBe(true);

    await setup.config.set('review_auto', 'off', { cycle: 'rev-warn' });
    const cleared = await answer(['cycle', 'preflight', 'rev-warn', '--json'], {
      root,
      homeDir,
      pluginsDir,
      drivingHost: 'antigravity',
      preflightHost: async ({ host }) => [{ check: `${host}-ok`, severity: 'ok', summary: `${host} ready` }],
    });
    expect(cleared.code).toBe(0);
    const clearedReport = JSON.parse(cleared.stdout);
    expect(clearedReport.status).toBe('ok');
    expect(clearedReport.hosts.flatMap((h: any) => h.checks).some((c: any) => c.check === 'review-auto-fork-unavailable')).toBe(false);
  });
});
