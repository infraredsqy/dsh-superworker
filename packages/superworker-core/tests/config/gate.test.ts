/**
 * The gate and its edges: a project that was never init-ed refuses the project and line layers while the
 * machine layer writes as usual.
 */
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createConfigNamespace } from '../../src/config';
import { cleanup, DECLARED, homeConfigText, seedCycle } from './helpers';

describe('the gate and its edges', () => {
  it('a project never init-ed: the project and cycle layers refuse while the machine layer writes as usual', async () => {
    const root = mkdtempSync(join(tmpdir(), 'superworker-config-raw-'));
    const home = join(root, '_home');
    mkdirSync(join(root, '.superworker'), { recursive: true });
    mkdirSync(home, { recursive: true });
    const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: DECLARED });
    try {
      await expect(config.set('max_agents', 4, { project: true })).rejects.toThrow(/init/);
      expect(existsSync(join(root, '.superworker', 'config.json'))).toBe(false);
      seedCycle(root, 'c1');
      // The cycle-layer gate: a declared knob (a built-in hits layer validation first and never
      // reaches the gate).
      await expect(config.set('proj_depth', 1, { cycle: 'c1' })).rejects.toThrow(/init/);
      expect(existsSync(join(root, '.superworker', 'config.json'))).toBe(false);
      await config.set('max_agents', 6, { global: true });
      expect(homeConfigText(home)).toContain('"max_agents": 6');
    } finally {
      cleanup(root);
    }
  });
});
