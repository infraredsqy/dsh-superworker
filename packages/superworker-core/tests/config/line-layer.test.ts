/**
 * The line layer: a line's policies and its kind are knobs like any other, and they land on the line
 * record its own verbs write — one home on disk, so the planner and the word surface cannot drift.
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
      await config.set('model', 'deepseek/deepseek-v4.1', { cycle: 'c1' });
      expect(await config.get('when_shelved', { cycle: 'c1' })).toEqual({ value: 'continue', source: 'cycle' });
      expect(await config.get('parallel', { cycle: 'c1' })).toEqual({ value: 2, source: 'cycle' });
      // The chain lays the line's own slot on top of the folded set: one whole reading, no second table.
      const effective = await open(root).ledger.cycles.policies('c1');
      expect(effective.when_shelved).toBe('continue');
      expect(effective.parallel).toBe(2);
      expect(effective.model).toBe('deepseek/deepseek-v4.1');

      // Unset drops the line's entry and the factory cell shows: the route disappears for the opener.
      await config.unset('model', { cycle: 'c1' });
      expect(await config.get('model', { cycle: 'c1' })).toEqual({ value: null, source: 'builtin' });
      expect((await open(root).ledger.cycles.policies('c1')).model).toBeUndefined();
    } finally {
      cleanup(root);
    }
  });

  it('the wide vocabulary carries the project-layer route, and naming the line widens `key` to the line-only policy', async () => {
    const { root, config } = await makeProject();
    try {
      seedCycle(root, 'c1');
      // `when_shelved` takes the line layer alone: the wide reading has no word for it, and naming a
      // line is what makes it writable.
      expect(await config.keys()).not.toContain('when_shelved');
      expect(await config.keys({ cycle: 'c1' })).toContain('when_shelved');
      await expect(config.set('when_shelved', 'continue', { project: true }))
        .rejects.toThrow('does not take the project layer');
      // `model` takes the project layer too, so the wide reading answers it and a project write lands.
      expect(await config.keys()).toContain('model');
      await config.set('model', 'zai/glm-5.4', { project: true });
      expect(await config.get('model')).toEqual({ value: 'zai/glm-5.4', source: 'project' });
      // The line's own route covers the project's, the way every narrower layer does.
      await config.set('model', 'deepseek/deepseek-v4.1', { cycle: 'c1' });
      expect(await config.get('model', { cycle: 'c1' })).toEqual({ value: 'deepseek/deepseek-v4.1', source: 'cycle' });
      expect(await config.get('model')).toEqual({ value: 'zai/glm-5.4', source: 'project' });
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

  it('the line kind rides the chain like a knob and lands on the record field its cell names, never in the policies slot', async () => {
    const { root, config } = await makeProject();
    const stateOf = (): Array<Record<string, unknown>> =>
      (JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
        cycles: Array<Record<string, unknown>>;
      }).cycles;
    try {
      seedCycle(root, 'c1');
      // A line that states no kind reads the record's default; the wide door does not answer it.
      expect(await config.get('kind', { cycle: 'c1' })).toEqual({ value: 'code', source: 'builtin' });
      expect(await config.keys()).not.toContain('kind');
      expect(await config.keys({ cycle: 'c1' })).toContain('kind');
      await expect(config.get('kind')).rejects.toThrow('takes only the cycle layer');
      await expect(config.set('kind', 'art', { project: true })).rejects.toThrow('does not take the project layer');
      await expect(config.set('kind', 'word', { cycle: 'c1' })).rejects.toThrow('wants one of');

      await config.set('kind', 'art', { cycle: 'c1' });
      expect(await config.get('kind', { cycle: 'c1' })).toEqual({ value: 'art', source: 'cycle' });
      expect((await config.list({ cycle: 'c1' }))['kind']).toEqual({ value: 'art', source: 'cycle' });
      expect(stateOf()[0]!['kind']).toBe('art');
      expect(Object.hasOwn(stateOf()[0]!, 'policies')).toBe(false);
      // Not a policy: the record-side writer refuses it by name, and the effective set leaves it out.
      await expect(open(root).ledger.cycles.setPolicy('c1', 'kind', 'doc')).rejects.toThrow('unknown policy');
      expect((await open(root).ledger.cycles.policies('c1')).kind).toBeUndefined();

      // The record's own rule: the default word writes no key at all, so absence and `code` read the same.
      await config.set('kind', 'code', { cycle: 'c1' });
      expect(Object.hasOwn(stateOf()[0]!, 'kind')).toBe(false);
      expect(await config.get('kind', { cycle: 'c1' })).toEqual({ value: 'code', source: 'builtin' });

      // A line set up through the record's own verbs reads back through the chain: one home on disk.
      await config.set('kind', 'doc', { cycle: 'c1' });
      await config.unset('kind', { cycle: 'c1' });
      expect(Object.hasOwn(stateOf()[0]!, 'kind')).toBe(false);
      const created = await open(root).ledger.cycles.create({ id: 'c2', title: 'two', kind: 'none' });
      expect(created.kind).toBe('none');
      expect(await config.get('kind', { cycle: 'c2' })).toEqual({ value: 'none', source: 'cycle' });
    } finally {
      cleanup(root);
    }
  });
});
