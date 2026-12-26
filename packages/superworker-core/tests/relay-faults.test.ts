import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  clearRelayFault,
  open,
  readRelayFaults,
  recordRelayFault,
  SimulatedExecutor,
} from '../src/index';

const tempDirs: string[] = [];

function makeWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sw-relay-faults-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('relay-faults', () => {
  it('overwrites per-node fault in place, surfaces in next(), and washes out on dispatch', async () => {
    const root = makeWorkspace();
    const home = makeWorkspace();
    const sw = open(root, { homeDir: home, executor: new SimulatedExecutor() });
    await sw.ledger.init();
    const added = await sw.ledger.dag.add({ title: 'Test node', description: 'Check relay fault lifecycle' });
    await sw.ledger.cycles.start({ id: 'c1', title: 'Cycle 1', nodes: [added.id] });

    const first = await recordRelayFault(root, {
      node: added.id,
      cycle: 'c1',
      code: 'host-offline',
      detail: 'dsh-offline: no live door',
      source: 'relay',
      host: 'dsh',
    });
    expect(first.count).toBe(1);

    const second = await recordRelayFault(root, {
      node: added.id,
      cycle: 'c1',
      code: 'host-auth-failed',
      detail: 'sidecar-unauthorized: 401',
      source: 'relay',
      host: 'antigravity',
    });
    expect(second.count).toBe(2);
    expect(second.code).toBe('host-auth-failed');

    const all = await readRelayFaults(root);
    expect(Object.keys(all)).toEqual([added.id]);
    expect(all[added.id]!.count).toBe(2);

    const planWithFault = (await sw.conductor.next({ cycle: 'c1' })) as Record<string, unknown>;
    expect(planWithFault.last_relay_fault).toMatchObject({
      code: 'host-auth-failed',
      count: 2,
      host: 'antigravity',
    });

    await sw.conductor.dispatch({ cycle: 'c1', node: added.id });
    expect(await readRelayFaults(root)).toEqual({});
    expect(existsSync(join(root, '.superworker', 'meta', 'relay-faults', `${added.id}.json`))).toBe(false);

    const planAfterDispatch = (await sw.conductor.next({ cycle: 'c1' })) as Record<string, unknown>;
    expect(planAfterDispatch.last_relay_fault).toBeUndefined();

    await clearRelayFault(root, added.id);
  });

  it('flattens detail to one line and hard-truncates it at 240 characters, and drops a detail that is all whitespace', async () => {
    const root = makeWorkspace();
    const flat = await recordRelayFault(root, {
      node: 'n-1',
      cycle: 'c1',
      code: 'host-offline',
      detail: 'line one\nline\ttwo\r\n  spaced   out\n' + 'z'.repeat(300),
      source: 'relay',
    });
    expect(flat.detail).toBeDefined();
    expect(flat.detail).not.toMatch(/[\n\r\t]/u);
    expect(Array.from(flat.detail!).length).toBeLessThanOrEqual(240);
    expect(flat.detail).toContain('line one');
    expect(flat.detail).toContain('spaced out');
    expect((await readRelayFaults(root))['n-1']!.detail).toBe(flat.detail);

    const washed = await recordRelayFault(root, {
      node: 'n-2',
      cycle: 'c1',
      code: 'host-offline',
      detail: '\n \t ',
      source: 'relay',
    });
    expect(washed.detail).toBeUndefined();
  });

  it('the core advance writes the fault itself on a dispatch failure, one line bounded, and a clean dispatch washes it', async () => {
    const root = makeWorkspace();
    const home = makeWorkspace();
    const failing = {
      dispatch: async () => {
        throw new Error('host refused\n  at relay (step 3)\n' + 'y'.repeat(400));
      },
    };
    const sw = open(root, { homeDir: home, drivingHost: 'dsh', executor: failing });
    await sw.ledger.init();
    const added = await sw.ledger.dag.add({ title: 'Test node', description: 'Check the advance fault write' });
    await sw.ledger.cycles.start({ id: 'c1', title: 'Cycle 1', nodes: [added.id] });

    const receipt = (await sw.conductor.advance({ cycle: 'c1' })) as { failures?: Array<{ node_id: string }> };
    expect(receipt.failures).toHaveLength(1);
    const fault = (await readRelayFaults(root))[added.id]!;
    expect(fault.source).toBe('advance');
    expect(fault.code).toBe('dispatch-failed');
    expect(fault.host).toBe('dsh');
    expect(fault.cycle).toBe('c1');
    expect(fault.count).toBe(1);
    expect(fault.detail).not.toMatch(/[\n\r\t]/u);
    expect(Array.from(fault.detail!).length).toBeLessThanOrEqual(240);
    expect(fault.detail).toContain('host refused');

    // The slot is the plan's to show and the next successful dispatch's to wash, whatever host drives it.
    const sw2 = open(root, { homeDir: home, executor: new SimulatedExecutor() });
    await sw2.conductor.dispatch({ cycle: 'c1', node: added.id });
    expect(await readRelayFaults(root)).toEqual({});
  });

  it('standalone dispatch writes a dispatch fault on executor failure, skips pre-claim errors, and washes on success', async () => {
    const root = makeWorkspace();
    const home = makeWorkspace();
    const failing = {
      dispatch: async () => {
        throw new Error('door unreachable\n  retry later');
      },
    };
    const sw = open(root, { homeDir: home, drivingHost: 'codex', executor: failing });
    await sw.ledger.init();
    const added = await sw.ledger.dag.add({ title: 'Test node', description: 'Check standalone dispatch fault write' });
    await sw.ledger.cycles.start({ id: 'c1', title: 'Cycle 1', nodes: [added.id] });

    // Pre-claim errors do not stamp a fault on the node.
    await expect(sw.conductor.dispatch({ cycle: 'c1', node: 'no-such-node' })).rejects.toThrow();
    expect(await readRelayFaults(root)).toEqual({});

    await expect(sw.conductor.dispatch({ cycle: 'c1', node: added.id })).rejects.toThrow('door unreachable');
    const fault = (await readRelayFaults(root))[added.id]!;
    expect(fault.source).toBe('dispatch');
    expect(fault.code).toBe('dispatch-failed');
    expect(fault.host).toBe('codex');
    expect(fault.cycle).toBe('c1');
    expect(fault.count).toBe(1);
    expect(fault.detail).toBe('door unreachable retry later');

    const sw2 = open(root, { homeDir: home, executor: new SimulatedExecutor() });
    await sw2.conductor.dispatch({ cycle: 'c1', node: added.id });
    expect(await readRelayFaults(root)).toEqual({});
  });

  it('advance does not overwrite a replacement fault when a late executor failure lost its claim', async () => {
    const root = makeWorkspace();
    const home = makeWorkspace();
    const sw = open(root, {
      homeDir: home,
      drivingHost: 'dsh',
      executor: {
        async dispatch() {
          throw new Error('should not run yet');
        },
      },
    });
    await sw.ledger.init();
    const added = await sw.ledger.dag.add({ title: 'Test node', description: 'Check late advance failure' });
    await sw.ledger.cycles.start({ id: 'c1', title: 'Cycle 1', nodes: [added.id] });

    const { writeFileSync } = await import('node:fs');
    const placeholder = join(root, '.superworker', 'meta', 'launch', 'c1', added.id, 'dispatching');
    const lateAdvance = open(root, {
      homeDir: home,
      drivingHost: 'dsh',
      executor: {
        async dispatch() {
          writeFileSync(placeholder, `${process.pid} dispatching replacement\n`);
          await recordRelayFault(root, { cycle: 'c1', node: added.id, code: 'replacement', source: 'dispatch' });
          throw new Error('late failure');
        },
      },
    });

    const receipt = (await lateAdvance.conductor.advance({ cycle: 'c1' })) as { failures?: Array<{ node_id: string }> };
    expect(receipt.failures).toHaveLength(1);
    expect((await readRelayFaults(root))[added.id]?.code).toBe('replacement');
  });
});
