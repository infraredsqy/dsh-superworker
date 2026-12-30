/**
 * The source stamp and the factory defaults: an untouched chain reports `builtin` throughout, a written
 * layer changes the stamp with it, and `worktree_mode`'s factory value follows the project on disk.
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveConfig, worktreeModeOf } from '../../src/config';
import { open } from '../../src/open';
import { cleanupProjects, DECLARED, makeProject, rejection, seedProjectConfig } from './helpers';
cleanupProjects();

describe('the source stamp and factory defaults', () => {
  it('an empty chain reports factory defaults throughout; write one layer and the source changes with it', async () => {
    const { root, home, config } = await makeProject(DECLARED);
    seedProjectConfig(root, '{}');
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
  });

  it('the default of worktree_mode follows the project: fork with a .git, off without one', async () => {
    const { root, config } = await makeProject();
    seedProjectConfig(root, '{}');
    expect(await config.get('worktree_mode')).toEqual({ value: 'off', source: 'builtin' });
    mkdirSync(join(root, '.git'));
    expect(await config.get('worktree_mode')).toEqual({ value: 'fork', source: 'builtin' });
    rmSync(join(root, '.git'), { recursive: true });
    expect(await config.get('worktree_mode')).toEqual({ value: 'off', source: 'builtin' });
  });

  it('the mode read off the chain: off / fork come back as they are, a mode this engine does not have is refused', async () => {
    const { root, home } = await makeProject();
    seedProjectConfig(root, '{}');
    expect(await worktreeModeOf(root, { homeDir: home })).toBe('off');
    // The factory default is worked out per project, so a `.git` flips the mode by itself.
    mkdirSync(join(root, '.git'));
    expect(await worktreeModeOf(root, { homeDir: home })).toBe('fork');
    // A mode stated on the chain wins over the factory value and is handed back as it is.
    seedProjectConfig(root, '{"worktree_mode": "off"}');
    expect(await worktreeModeOf(root, { homeDir: home })).toBe('off');

    seedProjectConfig(root, '{"worktree_mode": "reuse"}');
    const refusal = await rejection(() => worktreeModeOf(root, { homeDir: home }));
    expect(refusal.code).toBe('worktree_mode_unsupported');
    expect(refusal.message).toContain('off');
    expect(refusal.message).toContain('fork');
  });

  it('worktree_mode honors cycle > project > global > builtin and preserves explicit cycle off on both write paths', async () => {
    const { root, home, config } = await makeProject();
    const superworker = open(root, { homeDir: home });
    mkdirSync(join(root, '.git'));
    seedProjectConfig(root, '{}');
    await config.set('worktree_mode', 'off', { global: true });
    expect(await worktreeModeOf(root, { homeDir: home })).toBe('off');

    await config.set('worktree_mode', 'fork', { project: true });
    expect(await worktreeModeOf(root, { homeDir: home })).toBe('fork');

    const n1 = await superworker.ledger.dag.add({ title: 'node-a' });
    const n2 = await superworker.ledger.dag.add({ title: 'node-b' });
    await superworker.ledger.cycles.start({ id: 'c-off', nodes: [n1.id] });
    await superworker.ledger.cycles.start({ id: 'c-fork', nodes: [n2.id] });

    // Both config.set and ledger.cycles.setPolicy must persist explicit 'off' (not clear it!).
    await config.set('worktree_mode', 'off', { cycle: 'c-off' });
    expect(await config.get('worktree_mode', { cycle: 'c-off' })).toEqual({ value: 'off', source: 'cycle' });
    expect(await worktreeModeOf(root, { homeDir: home, cycle: 'c-off' })).toBe('off');
    expect(await worktreeModeOf(root, { homeDir: home, node: n1.id })).toBe('off');
    expect(await worktreeModeOf(root, { homeDir: home, cycle: 'c-fork' })).toBe('fork');
    expect(await worktreeModeOf(root, { homeDir: home, node: n2.id })).toBe('fork');

    // Clear with unset -> falls back to project fork.
    await config.unset('worktree_mode', { cycle: 'c-off' });
    expect(await worktreeModeOf(root, { homeDir: home, cycle: 'c-off' })).toBe('fork');

    // setPolicy('worktree_mode', 'off') must also persist explicit 'off', while null clears it.
    const setOff = await superworker.ledger.cycles.setPolicy('c-off', 'worktree_mode', 'off');
    expect(setOff['worktree_mode']).toBe('off');
    expect(await worktreeModeOf(root, { homeDir: home, cycle: 'c-off' })).toBe('off');
    expect((await superworker.ledger.cycles.show('c-off')).policies?.worktree_mode).toBe('off');

    const cleared = await superworker.ledger.cycles.setPolicy('c-off', 'worktree_mode', null);
    expect(cleared['worktree_mode']).toBe('fork');
    expect((await superworker.ledger.cycles.show('c-off')).policies?.worktree_mode).toBeUndefined();

    // reuse on cycle layer is refused by worktreeModeOf.
    await superworker.ledger.cycles.setPolicy('c-off', 'worktree_mode', 'reuse');
    const refusal = await rejection(() => worktreeModeOf(root, { homeDir: home, cycle: 'c-off' }));
    expect(refusal.code).toBe('worktree_mode_unsupported');
  });
});
