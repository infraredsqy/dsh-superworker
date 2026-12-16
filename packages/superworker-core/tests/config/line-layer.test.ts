/**
 * The line layer: a line's policies are knobs like any other, and they land on the line record its own
 * verbs write — one home on disk, so the planner and the word surface cannot drift.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { open } from '../../src/open';
import { cleanup, DECLARED, makeProject, seedCycle } from './helpers';

describe('the line layer: the policies of a line are knobs', () => {
  it('the line policies ride the chain: `set --cycle` writes the slot the readings read, so the planner and the word surface cannot drift', async () => {
    const { root, config } = await makeProject();
    try {
      seedCycle(root, 'c1');
      await config.set('when_shelved', 'continue', { cycle: 'c1' });
      await config.set('parallel', 2, { cycle: 'c1' });
      await config.set('model', { dsh: 'deepseek/deepseek-v4.1' }, { cycle: 'c1' });
      expect(await config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'continue', source: 'cycle' });
      expect(await config.get('parallel', { cycle: 'c1' })).toEqual({ value: 2, source: 'cycle' });
      // The chain lays the line's own slot on top of the folded set: one whole reading, no second table.
      const effective = await open(root).ledger.cycles.policies('c1');
      expect(effective.when_shelved).toBe('continue');
      expect(effective.parallel).toBe(2);
      // The route in force is the map itself: which host owns which route is the fact being stored, so
      // a set that named no host would have to pick whose entry to print.
      expect(effective.model).toEqual({ dsh: 'deepseek/deepseek-v4.1' });

      // Unset drops the line's entry and the factory cell shows: the route disappears for the opener.
      await config.unset('model', { cycle: 'c1' });
      expect(await config.get('model', { cycle: 'c1' })).toEqual({ value: null, source: 'builtin' });
      expect((await open(root).ledger.cycles.policies('c1')).model).toBeUndefined();
    } finally {
      cleanup(root);
    }
  });

  it('when_shelved and model inherit wide layers, and naming the line overrides them', async () => {
    const { root, config } = await makeProject();
    try {
      seedCycle(root, 'c1');
      // `when_shelved` takes cycle, project, and global layers.
      expect(await config.keys()).toContain('when_shelved');
      expect(await config.keys({ cycle: 'c1' })).toContain('when_shelved');
      await config.set('when_shelved', 'continue', { project: true });
      expect(await config.get('when_shelved')).toEqual({ value: 'continue', source: 'project' });
      expect(await config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'continue', source: 'project' });
      await config.set('when_shelved', 'stop', { cycle: 'c1' });
      expect(await config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'stop', source: 'cycle' });
      // `model` takes the project layer too, so the wide reading answers it and a project write lands.
      expect(await config.keys()).toContain('model');
      await config.set('model', { dsh: 'zai/glm-5.4' }, { project: true });
      // A host-keyed cell answers one layer per host: `source` is the narrowest layer that said
      // anything, and `sources` says which layer stated *this* host's route.
      expect(await config.get('model')).toEqual({
        value: { dsh: 'zai/glm-5.4' },
        source: 'project',
        sources: { dsh: 'project' },
      });
      // The line's own route covers the project's for the host it names, and only for that host: the
      // cell is laid on host by host, so a narrower layer stating one harness never silences the wider
      // layer's answer for the rest.
      await config.set('model', { dsh: 'deepseek/deepseek-v4.1', antigravity: 'hydrogen' }, { cycle: 'c1' });
      expect(await config.get('model', { cycle: 'c1' })).toEqual({
        value: { dsh: 'deepseek/deepseek-v4.1', antigravity: 'hydrogen' },
        source: 'cycle',
        sources: { dsh: 'cycle', antigravity: 'cycle' },
      });
      expect(await config.get('model')).toEqual({
        value: { dsh: 'zai/glm-5.4' },
        source: 'project',
        sources: { dsh: 'project' },
      });
    } finally {
      cleanup(root);
    }
  });

  it('a line-layer value covers the project one, and the list behind `--cycle` says which layer spoke', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      await config.set('proj_depth', 4, { project: true });
      await config.set('proj_depth', 8, { cycle: 'c1' });
      expect(await config.get('proj_depth', { cycle: 'c1' })).toEqual({ value: 8, source: 'cycle' });
      // The same chain without the line named still answers the project layer: naming the line is what reads it.
      expect(await config.get('proj_depth')).toEqual({ value: 4, source: 'project' });
    } finally {
      cleanup(root);
    }
  });

  it('the kind knob is retired: no settings door names it, and a record carrying the old key reads as an unknown key', async () => {
    const { root, config } = await makeProject();
    const stateOf = (): Array<Record<string, unknown>> =>
      (JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
        cycles: Array<Record<string, unknown>>;
      }).cycles;
    try {
      seedCycle(root, 'c1');
      // Every door refuses the name: the write gate, the read gate and the wide vocabulary alike.
      const refusal = await config.set('kind', 'art', { cycle: 'c1' }).then(
        () => {
          throw new Error('a write of the retired kind knob went through');
        },
        (error: unknown) => error as Error,
      );
      expect(refusal.message).toContain('unknown key');
      expect(refusal.message).not.toContain('kind,');
      await expect(config.get('kind', { cycle: 'c1' })).rejects.toThrow('unknown key');
      expect(await config.keys({ cycle: 'c1' })).not.toContain('kind');
      // The record-side writer refuses it by name too: `setPolicy` never carried it and still does not.
      await expect(open(root).ledger.cycles.setPolicy('c1', 'kind', 'doc')).rejects.toThrow('unknown policy');
      // A hand-edited record carrying the old key is an unknown key on the read side: nothing crashes,
      // nothing reads it, and creating never writes one.
      expect(stateOf()[0]!['kind']).toBeUndefined();
      const created = await open(root).ledger.cycles.create({ id: 'c2', title: 'two' });
      expect('kind' in created).toBe(false);
    } finally {
      cleanup(root);
    }
  });
});
