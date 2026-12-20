import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { warningsOf } from '../src/conductor';
import { open, type Superworker } from '../src/open';
import { dismissPluginEvent, readPluginEvents, recordPluginEvent } from '../src/plugin-events';
import { pluginEventPath, recordPaths } from '../src/paths';
import type { HostPreflightProbe } from '../src/preflight';
import { readRelayFaults } from '../src/relay-faults';
import type { PluginEventInput } from '../src/plugin-events';
import { makeLab, stageCycle, type PluginLab } from './helpers/plugin-lab';
import { rejection } from './helpers/rejection';

/**
 * The degradation-event store: one overwrite-in-place slot per (cycle, plugin) under
 * `meta/plugin-events/`, whose fields are closed (no `why`, no prose), whose repeats only grow
 * `count` and refresh `at`, whose explicit dismiss and listing work, and — on the real close —
 * whose slot a skip or a fallback writes and the same plugin's next clean landing in the same
 * cycle washes out. A degradation never enters `meta/relay-faults/`.
 *
 * The engine work runs in temp dirs; the integration cases stage the same routed-insert plugin
 * the routing suite uses, with a probe stand-in that can flip between up and down.
 */

/** A declaration with the full routing trio (the same shape the routing suite routes on). */
function trioDecl(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    summary: 'a test plugin that routes the node it inserts',
    enable_knob: 'plugin_on',
    timing: 'close',
    action: 'insert',
    knobs: {
      plugin_on: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' },
      plugin_host: { kind: 'word', default: null, layers: ['cycle', 'project', 'global'], summary: 'where the inserted node opens' },
      plugin_model: { kind: 'routes', default: null, layers: ['cycle', 'project', 'global'], summary: 'the route map of the inserted node' },
      plugin_on_offline: {
        kind: 'word',
        values: ['skip', 'fallback', 'wait'],
        default: 'skip',
        layers: ['cycle', 'project', 'global'],
        summary: 'what an offline target costs this insert',
      },
    },
    ...overrides,
  };
}

const IMPL = [
  'export function offer() {',
  "  return { title: 'routed insert', identity: 'probe:route', spec_of: () => '# routed insert\\n', why: 'test', note: 'test' };",
  '}',
].join('\n');

/** A probe stand-in that answers up or down on demand — the tests flip it between closes. */
function flippingProbe(state: { up: boolean }): HostPreflightProbe {
  return async () =>
    state.up
      ? [{ check: 'probe-ok', severity: 'ok', summary: 'the host is up' }]
      : [{ check: 'probe-offline', severity: 'block', summary: 'the host is down' }];
}

interface Scene {
  readonly lab: PluginLab;
  readonly superworker: Superworker;
  readonly closed: readonly string[];
  readonly probe: { up: boolean };
}

/** One init-ed project with a routed-insert plugin and two ticketed nodes ready to close in turn. */
async function scene(prefix: string, policy: 'skip' | 'fallback'): Promise<Scene> {
  const lab = makeLab(prefix);
  await lab.superworker.ledger.init();
  lab.plugin('router', trioDecl({ knobs: {
    plugin_on: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' },
    plugin_host: { kind: 'word', default: null, layers: ['cycle', 'project', 'global'], summary: 'where the inserted node opens' },
    plugin_model: { kind: 'routes', default: null, layers: ['cycle', 'project', 'global'], summary: 'the route map of the inserted node' },
    plugin_on_offline: {
      kind: 'word',
      values: ['skip', 'fallback', 'wait'],
      default: policy,
      layers: ['cycle', 'project', 'global'],
      summary: 'what an offline target costs this insert',
    },
  } }), { 'impl.mjs': IMPL });
  const closed = [
    (await lab.superworker.ledger.dag.add({ title: 'closed one' })).id,
    (await lab.superworker.ledger.dag.add({ title: 'closed two' })).id,
  ];
  stageCycle(lab.root, 'c1', closed, { since: '2020-01-01T00:00:02Z' });
  for (const id of closed) {
    await lab.superworker.conductor.handoff({ cycle: 'c1', node: id, status: 'completed', summary: 'done', outputs: {} });
  }
  const probe = { up: false };
  const superworker = open(lab.root, { drivingHost: 'dsh', preflightHost: flippingProbe(probe) });
  const configPath = join(lab.root, '.superworker', 'config.json');
  const held = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown> : {};
  writeFileSync(configPath, JSON.stringify({
    ...held,
    plugin_host: 'remote-a',
    plugin_model: { 'remote-a': 'p/remote-a' },
  }, null, 2), 'utf8');
  return { lab, superworker, closed, probe };
}

const tempDirs: string[] = [];

function bareRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sw-plugin-events-'));
  tempDirs.push(dir);
  return dir;
}

let scenes: Array<{ lab: PluginLab }> = [];

beforeEach(() => {
  scenes = [];
});

afterEach(() => {
  for (const { lab } of scenes.splice(0)) lab.cleanup();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function keep(sceneKept: Scene): Promise<Scene> {
  scenes.push(sceneKept);
  return sceneKept;
}

function eventInput(overrides: Partial<PluginEventInput> = {}): PluginEventInput {
  return {
    kind: 'skipped',
    cycle: 'c1',
    plugin: 'router',
    targetHost: 'remote-a',
    node: 'n-1',
    ...overrides,
  };
}

describe('the plugin-events slot', () => {
  it('overwrites in place: a repeat only grows count and refreshes at, and the kind may flip without a second file', async () => {
    const root = bareRoot();
    const first = await recordPluginEvent(root, eventInput());
    expect(first.count).toBe(1);
    const second = await recordPluginEvent(root, eventInput());
    expect(second.count).toBe(2);
    const paths = recordPaths(root);
    expect(existsSync(pluginEventPath(paths, 'c1', 'router'))).toBe(true);
    expect(await readPluginEvents(root)).toHaveLength(1);
    // The kind flips, the slot stays the same one and the count keeps counting across kinds.
    const flipped = await recordPluginEvent(root, eventInput({ kind: 'fallback', actualHost: 'dsh' }));
    expect(flipped.kind).toBe('fallback');
    expect(flipped.count).toBe(3);
    expect(await readPluginEvents(root)).toHaveLength(1);
    expect((await readPluginEvents(root))[0]!.count).toBe(3);
  });

  it('carries the closed field set only: no why, no prose cell, and a skip never carries actualHost', async () => {
    const root = bareRoot();
    await recordPluginEvent(root, eventInput({ actualHost: 'dsh' }));
    const raw = JSON.parse(
      readFileSync(pluginEventPath(recordPaths(root), 'c1', 'router'), 'utf8'),
    ) as Record<string, unknown>;
    expect(Object.keys(raw).sort()).toEqual(['at', 'count', 'cycle', 'kind', 'node', 'plugin', 'reason', 'targetHost', 'v']);
    expect(raw.kind).toBe('skipped');
    expect(raw.reason).toBe('host_offline');

    await recordPluginEvent(root, eventInput({ kind: 'fallback', actualHost: 'dsh' }));
    const fell = JSON.parse(
      readFileSync(pluginEventPath(recordPaths(root), 'c1', 'router'), 'utf8'),
    ) as Record<string, unknown>;
    expect(Object.keys(fell).sort()).toEqual([
      'actualHost', 'at', 'count', 'cycle', 'kind', 'node', 'plugin', 'reason', 'targetHost', 'v',
    ]);
    expect(fell.actualHost).toBe('dsh');
    expect(fell.why).toBeUndefined();
  });

  it('dismiss washes one slot, reads as absent afterwards, and stays quiet when there is nothing to wash', async () => {
    const root = bareRoot();
    await recordPluginEvent(root, eventInput());
    await dismissPluginEvent(root, 'c1', 'router');
    expect(await readPluginEvents(root)).toEqual([]);
    expect(existsSync(pluginEventPath(recordPaths(root), 'c1', 'router'))).toBe(false);
    await expect(dismissPluginEvent(root, 'c1', 'router')).resolves.toBeUndefined();
  });

  it('lists every valid slot sorted by cycle then plugin, skipping corrupted files and absent directories', async () => {
    const root = bareRoot();
    expect(await readPluginEvents(root)).toEqual([]);
    await recordPluginEvent(root, eventInput({ cycle: 'c2' }));
    await recordPluginEvent(root, eventInput({ plugin: 'audit' }));
    await recordPluginEvent(root, eventInput());
    const paths = recordPaths(root);
    writeFileSync(pluginEventPath(paths, 'c2', 'broken'), '{ not json', 'utf8');
    const listed = await readPluginEvents(root);
    expect(listed.map((event) => `${event.cycle}/${event.plugin}`)).toEqual(['c1/audit', 'c1/router', 'c2/router']);
  });

  it('refuses a plugin name that could never be one slot name, as an invalid value against the events directory', async () => {
    const root = bareRoot();
    const refusal = await rejection(recordPluginEvent(root, eventInput({ plugin: '../escape' })));
    expect(refusal.code).toBe('invalid_value');
    expect(refusal.path).toBe(recordPaths(root).pluginEventsDir);
  });

  it('guards the cycle axis too: a cycle that could never be one directory name is refused before any write or wash', async () => {
    const root = bareRoot();
    const paths = recordPaths(root);
    // A record call carrying a parent-segment cycle is refused, not written outside the events store.
    const refusal = await rejection(recordPluginEvent(root, eventInput({ cycle: '../escape' })));
    expect(refusal.code).toBe('invalid_value');
    expect(existsSync(join(root, '.superworker', 'meta', 'escape'))).toBe(false);
    // A dismiss with the same spelling is refused the same way — it would have washed `<record>/meta/router.json`.
    const wash = await rejection(dismissPluginEvent(root, '..', 'router'));
    expect(wash.code).toBe('invalid_value');
    expect(existsSync(join(root, '.superworker', 'meta', 'router.json'))).toBe(false);
    // Both refusals fired before any scaffolding: not even the events directory was born.
    expect(existsSync(paths.pluginEventsDir)).toBe(false);
  });
});

describe('the landing writes and washes the slots', () => {
  it('a skip writes one structured event, the slot names the closed node, and the fault store stays empty', async () => {
    const line = await keep(await scene('superworker-plugin-events-skip-', 'skip'));
    const returned = await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[0]! });
    expect(warningsOf(returned as object)).toHaveLength(1);
    const events = await readPluginEvents(line.lab.root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'skipped',
      cycle: 'c1',
      plugin: 'router',
      targetHost: 'remote-a',
      reason: 'host_offline',
      node: line.closed[0],
      count: 1,
    });
    expect(events[0]!.actualHost).toBeUndefined();
    // A degradation is not a dispatch fault: the relay-fault store never hears of it.
    expect(await readRelayFaults(line.lab.root)).toEqual({});
    expect(existsSync(join(line.lab.root, '.superworker', 'meta', 'relay-faults'))).toBe(false);
  });

  it('repeated skips overwrite the same slot: one file, count grows, the node cell follows the round', async () => {
    const line = await keep(await scene('superworker-plugin-events-repeat-', 'skip'));
    await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[0]! });
    await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[1]! });
    const events = await readPluginEvents(line.lab.root);
    expect(events).toHaveLength(1);
    expect(events[0]!.count).toBe(2);
    expect(events[0]!.node).toBe(line.closed[1]);
    expect(existsSync(pluginEventPath(recordPaths(line.lab.root), 'c1', 'router'))).toBe(true);
  });

  it('the same plugin landing cleanly in the same cycle washes the slot on its own', async () => {
    const line = await keep(await scene('superworker-plugin-events-wash-', 'skip'));
    await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[0]! });
    expect(await readPluginEvents(line.lab.root)).toHaveLength(1);
    line.probe.up = true;
    const landed = await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[1]! });
    expect(warningsOf(landed as object)).toEqual([]);
    expect(await readPluginEvents(line.lab.root)).toEqual([]);
    expect(existsSync(pluginEventPath(recordPaths(line.lab.root), 'c1', 'router'))).toBe(false);
  });

  it('a fallback writes the event with actualHost, and a repeat keeps counting on the same slot', async () => {
    const line = await keep(await scene('superworker-plugin-events-fallback-', 'fallback'));
    await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[0]! });
    await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[1]! });
    const events = await readPluginEvents(line.lab.root);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: 'fallback',
      cycle: 'c1',
      plugin: 'router',
      targetHost: 'remote-a',
      actualHost: 'dsh',
      count: 2,
    });
    // The node really did land on the driving host both rounds.
    const landed = (await line.superworker.ledger.dag.list() as unknown as Array<Record<string, unknown>>)
      .filter((row) => row.title === 'routed insert');
    expect(landed).toHaveLength(2);
  });

  it('an explicit dismiss clears the slot a skip left, whatever the next round would have said', async () => {
    const line = await keep(await scene('superworker-plugin-events-dismiss-', 'skip'));
    await line.superworker.conductor.close({ cycle: 'c1', node: line.closed[0]! });
    expect(await readPluginEvents(line.lab.root)).toHaveLength(1);
    await dismissPluginEvent(line.lab.root, 'c1', 'router');
    expect(await readPluginEvents(line.lab.root)).toEqual([]);
  });
});
