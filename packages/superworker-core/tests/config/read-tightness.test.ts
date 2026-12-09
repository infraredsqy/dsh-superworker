/**
 * How tight the read is: only a wrongly named layer and a file that cannot be parsed stop a reading —
 * a value of the wrong kind, a knob in a layer it does not take and a name the file does not know are all
 * silent, and a write keeps the bytes it does not own.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanup, DECLARED, makeProject, projectConfigText, refusalOf, seedCycle, seedProjectConfig } from './helpers';

describe('how tight the read is: only a wrong layer and an unreadable file stop it', () => {
  it('a value on disk that is not of its kind is silent: the next layer, or the declaration default, is what counts', async () => {
    const { root, config } = await makeProject();
    try {
      seedProjectConfig(root, '{"max_agents": "three"}');
      expect(await config.get('max_agents')).toEqual({ value: 3, source: 'builtin' });
      seedProjectConfig(root, '{"max_agents": 4.0}');
      expect(await config.get('max_agents')).toEqual({ value: 3, source: 'builtin' });
      seedProjectConfig(root, '{"on_review_limit": "nonsense", "max_agents": 4}');
      expect(await config.get('on_review_limit')).toEqual({ value: 'stop', source: 'builtin' });
      expect((await config.list())['max_agents']).toEqual({ value: 4, source: 'project' });
      // A number written as a string still reads: the gate is the same on both sides.
      seedProjectConfig(root, '{"max_agents": "3"}');
      expect(await config.get('max_agents')).toEqual({ value: 3, source: 'project' });
    } finally {
      cleanup(root);
    }
  });

  it('a known name sitting in a layer the knob does not take is silent as well: the narrower layer does not apply', async () => {
    const { root, home, config } = await makeProject(DECLARED);
    try {
      // A declaration narrowed to the project layer is not a global-layer setting: written into the
      // machine's file it simply does not apply.
      mkdirSync(join(home, '.superworker'), { recursive: true });
      writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify({ narrow_limit: 7 }, null, 2));
      expect(await config.get('narrow_limit')).toEqual({ value: 1, source: 'builtin' });
      expect((await config.list())['narrow_limit']).toEqual({ value: 1, source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('a file that is not an object: the reading refuses, because the file cannot be parsed as settings', async () => {
    const { root, config } = await makeProject();
    try {
      seedProjectConfig(root, '[1, 2]');
      expect((await refusalOf(() => config.list())).code).toBe('invalid_config_file');
      expect((await refusalOf(() => config.get('max_agents'))).code).toBe('invalid_config_file');
    } finally {
      cleanup(root);
    }
  });

  it('a name the file does not know: it stays out of the reading and is kept as it is when writing', async () => {
    const { root, config } = await makeProject();
    try {
      seedProjectConfig(root, '{"someone_elses": 1, "max_agents": 2}');
      expect((await config.list())['max_agents']).toEqual({ value: 2, source: 'project' });
      await config.set('on_review_limit', 'continue', { project: true });
      const kept = JSON.parse(projectConfigText(root)) as Record<string, unknown>;
      expect(kept['someone_elses']).toBe(1);
      expect(kept['max_agents']).toBe(2);
      expect(kept['on_review_limit']).toBe('continue');
    } finally {
      cleanup(root);
    }
  });

  it('a reading refuses a layer the knob does not accept, and the refusal names the layers it accepts', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      const refusal = await refusalOf(() => config.get('max_agents', { cycle: 'c1' }));
      expect(refusal.code).toBe('layer_not_allowed');
      expect(refusal.message).toContain('it takes: project, global');
    } finally {
      cleanup(root);
    }
  });
});
