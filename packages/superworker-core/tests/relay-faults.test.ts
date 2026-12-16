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
});
