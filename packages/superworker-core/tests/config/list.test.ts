/**
 * The listing: one entry per key the named chain can carry, each with the value and the layer it came
 * from, and get answering with the same mouth.
 */
import { describe, expect, it } from 'vitest';
import { acceptedLayers, knobSpecs } from '../../src/config';
import { cleanup, DECLARED, homeConfigText, makeProject, seedCycle, seedProjectConfig } from './helpers';

describe('list: every setting with its value and source', () => {
  it('an untouched chain lists every declared setting with the factory value and the builtin source', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const listed = await config.list();
      expect(listed['max_agents']).toEqual({ value: 3, source: 'builtin' });
      expect(listed['on_review_limit']).toEqual({ value: 'stop', source: 'builtin' });
      // The starter preset `init` lands states the preset's fields at the project layer, so this one
      // knob reads from there; everything the preset does not carry still answers from the factory cell.
      expect(listed['node_review_rounds']).toEqual({ value: 'unlimited', source: 'project' });
      expect(listed['worktree_mode']).toEqual({ value: 'off', source: 'builtin' });
      expect(listed['sandbox_number']).toEqual({ value: null, source: 'builtin' });
      // One entry per key the wide chain can carry, no more and no fewer: a knob only a narrow layer
      // takes (the line's own policies) is not here — the wide list is the project pane's vocabulary.
      expect(Object.keys(listed).sort()).toEqual(
        Object.entries(knobSpecs(DECLARED))
          .filter(([, spec]) =>
            acceptedLayers(spec).some((layer) => layer === 'project' || layer === 'global'))
          .map(([name]) => name)
          .sort(),
      );
    } finally {
      cleanup(root);
    }
  });

  it('list and get speak with the same mouth: each entry of the list is exactly what get answers', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      await config.set('on_review_limit', 'continue', { project: true });
      const listed = await config.list();
      expect(listed['on_review_limit']).toEqual(await config.get('on_review_limit'));
    } finally {
      cleanup(root);
    }
  });

  it('a machine-layer value shows through the project-level list, and naming a layer stops the list there', async () => {
    const { root, home, config } = await makeProject();
    try {
      await config.set('max_agents', 9, { global: true });
      await config.set('max_agents', 4, { project: true });
      expect((await config.list())['max_agents']).toEqual({ value: 4, source: 'project' });
      expect((await config.list({ global: true }))['max_agents']).toEqual({ value: 9, source: 'global' });
      expect((await config.list({ project: true }))['max_agents']).toEqual({ value: 4, source: 'project' });
      expect(homeConfigText(home)).toContain('"max_agents": 9');
    } finally {
      cleanup(root);
    }
  });

  it('the cycle layer puts the line own values on top; a name the file does not know stays out of the reading', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      await config.set('proj_depth', 2, { cycle: 'c1' });
      expect((await config.list({ cycle: 'c1' }))['proj_depth']).toEqual({ value: 2, source: 'cycle' });
      seedProjectConfig(root, '{"someone_elses": 1, "max_agents": 2}');
      const listed = await config.list();
      expect(listed['max_agents']).toEqual({ value: 2, source: 'project' });
      expect('someone_elses' in listed).toBe(false);
    } finally {
      cleanup(root);
    }
  });
});
