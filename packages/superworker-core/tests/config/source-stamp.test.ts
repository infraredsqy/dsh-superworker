/**
 * The source stamp and the factory defaults: an untouched chain reports `builtin` throughout, a written
 * layer changes the stamp with it, and `worktree_mode`'s factory value follows the project on disk.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveConfig, worktreeModeOf } from '../../src/config';
import { cleanup, DECLARED, makeProject, refusalOf, seedProjectConfig } from './helpers';

describe('the source stamp and factory defaults', () => {
  it('an empty chain reports factory defaults throughout; write one layer and the source changes with it', async () => {
    const { root, home, config } = await makeProject(DECLARED);
    seedProjectConfig(root, '{}');
    try {
      const fresh = await resolveConfig(root, { homeDir: home, declaredKnobs: DECLARED });
      expect(fresh['max_agents']).toEqual({ value: 3, source: 'builtin' });
      expect(fresh['on_review_limit']).toEqual({ value: 'stop', source: 'builtin' });
      // There is no .git under the temp root: the conditional default of worktree_mode lands on off.
      expect(fresh['worktree_mode']).toEqual({ value: 'off', source: 'builtin' });
      expect(fresh['sandbox_on']).toEqual({ value: 'on', source: 'builtin' });
      expect(fresh['sandbox_number']).toEqual({ value: null, source: 'builtin' });

      await config.set('max_agents', 4, { project: true });
      const stated = await resolveConfig(root, { homeDir: home, declaredKnobs: DECLARED });
      expect(stated['max_agents']).toEqual({ value: 4, source: 'project' });
      expect(stated['on_review_limit']).toEqual({ value: 'stop', source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('the default of worktree_mode follows the project: fork with a .git, off without one', async () => {
    const { root, config } = await makeProject();
    seedProjectConfig(root, '{}');
    try {
      expect(await config.get('worktree_mode')).toEqual({ value: 'off', source: 'builtin' });
      mkdirSync(join(root, '.git'));
      expect(await config.get('worktree_mode')).toEqual({ value: 'fork', source: 'builtin' });
      rmSync(join(root, '.git'), { recursive: true });
      expect(await config.get('worktree_mode')).toEqual({ value: 'off', source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('the mode read off the chain: off / fork come back as they are, a mode this engine does not have is refused', async () => {
    const { root, home } = await makeProject();
    seedProjectConfig(root, '{}');
    try {
      expect(await worktreeModeOf(root, { homeDir: home })).toBe('off');
      // The factory default is worked out per project, so a `.git` flips the mode by itself.
      mkdirSync(join(root, '.git'));
      expect(await worktreeModeOf(root, { homeDir: home })).toBe('fork');
      // A mode stated on the chain wins over the factory value and is handed back as it is.
      seedProjectConfig(root, '{"worktree_mode": "off"}');
      expect(await worktreeModeOf(root, { homeDir: home })).toBe('off');

      seedProjectConfig(root, '{"worktree_mode": "reuse"}');
      const refusal = await refusalOf(() => worktreeModeOf(root, { homeDir: home }));
      expect(refusal.code).toBe('worktree_mode_unsupported');
      expect(refusal.message).toContain('off');
      expect(refusal.message).toContain('fork');
    } finally {
      cleanup(root);
    }
  });
});
