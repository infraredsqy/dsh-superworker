/**
 * The declared knobs of the project's own plugin folder: a handle from `open` lists what its plugins
 * declare, and the project and line layers written under those names are read back.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptedLayers, BUILTIN_KNOBS } from '../../src/config';
import { open } from '../../src/open';
import { cleanup, seedCycle, seedProjectConfig } from './helpers';

describe('the declared knobs of the project own plugin folder', () => {
  it('a handle from open() lists the knobs its plugins declare, and the project and line layers written under them are read back', async () => {
    const root = mkdtempSync(join(tmpdir(), 'superworker-config-declared-'));
    try {
      // The handle carries a `homeDir` seam: `open(root, { homeDir })` hands one home to every namespace
      // that reads the machine layer, so `open` can wall the machine layer in. The declaration table has
      // no option of its own — it is read from the project's plugin folder on each call. Like every other
      // case in this directory, this one walls its home inside the temp root: the wide-layer readings
      // below touch `<root>/_home` only, never this machine's own `~/.superworker`. The knob names below
      // belong to the declaration, so no wider layer can hold a value under them.
      const home = join(root, '_home');
      mkdirSync(home, { recursive: true });
      const superworker = open(root, { homeDir: home });
      await superworker.ledger.init();
      const folder = join(root, 'plugins', 'pool');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
        name: 'pool',
        summary: 'a stand-in declaration',
        timing: 'close',
        action: 'insert',
        knobs: {
          pool_limit: { kind: 'number', default: 5, summary: 'the pool sum the next close reads below' },
          pool_on: { kind: 'switch', default: 'on', summary: 'whether the pool acts' },
        },
      }, null, 2), 'utf8');

      // The list: the built-ins that take a wide layer plus the two declared knobs, each with its own
      // factory default. The line's own policies are built-ins too, but no wide layer carries them —
      // they live behind `--cycle`.
      const listed = await superworker.config.list();
      expect(Object.keys(listed).sort())
        .toEqual([
          ...Object.keys(BUILTIN_KNOBS).filter((name) =>
            acceptedLayers(BUILTIN_KNOBS[name]!).some((layer) => layer === 'project' || layer === 'global')),
          'pool_limit',
          'pool_on',
        ].sort());
      expect(listed['pool_limit']).toEqual({ value: 5, source: 'builtin' });
      expect(listed['pool_on']).toEqual({ value: 'on', source: 'builtin' });

      // The project layer, written into `.superworker/config.json` by hand: the reading names that layer.
      seedProjectConfig(root, '{"pool_limit": 9}');
      expect(await superworker.config.get('pool_limit')).toEqual({ value: 9, source: 'project' });

      // The line layer, in the `policies` slot of the line record: a declared knob takes the whole chain,
      // which is what lets a line state it (no built-in can sit there).
      seedCycle(root, 'c1');
      writeFileSync(join(root, '.superworker', 'state.json'), JSON.stringify({
        cycles: [{
          id: 'c1',
          title: 'line c1',
          status: 'active',
          holding: [],
          path: [],
          policies: { pool_limit: 2 },
          created_at: '2020-01-01T00:00:00Z',
          updated_at: '2020-01-01T00:00:00Z',
        }],
      }, null, 2), 'utf8');
      expect(await superworker.config.get('pool_limit', { cycle: 'c1' })).toEqual({ value: 2, source: 'cycle' });

      // And the write side takes one there too: the value lands in that same slot under its own name, while
      // the project layer stays where it was.
      await superworker.config.set('pool_on', 'off', { cycle: 'c1' });
      expect(await superworker.config.get('pool_on', { cycle: 'c1' })).toEqual({ value: 'off', source: 'cycle' });
      expect(await superworker.config.get('pool_on')).toEqual({ value: 'on', source: 'builtin' });
      const state = JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
        cycles: Array<{ policies?: Record<string, unknown> }>;
      };
      expect(state.cycles[0]!.policies).toEqual({ pool_limit: 2, pool_on: 'off' });
    } finally {
      cleanup(root);
    }
  });
});
