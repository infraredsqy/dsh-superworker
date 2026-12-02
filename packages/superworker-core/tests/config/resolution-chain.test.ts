/**
 * The resolution chain: the narrower layer wins, a layer's absence falls through to the next one, and
 * the narrow two enter a reading only when the caller names them.
 */
import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../../src/config';
import { open } from '../../src/open';
import {
  cleanup,
  DECLARED,
  makeProject,
  refusalOf,
  seedBareHoldingCycles,
  seedCycle,
  seedHoldingCycles,
  seedNodeLayer,
} from './helpers';

describe('the resolution chain: the narrower wins, layer by layer', () => {
  it('four layers all state one name, the narrowest takes effect and its source travels with it; unset them one by one and the next layer shows', async () => {
    const { root, home, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      await config.set('proj_depth', 5, { global: true });
      await config.set('proj_depth', 4, { project: true });
      await config.set('proj_depth', 2, { cycle: 'c1' });
      seedNodeLayer(root, 'node-x', { proj_depth: 7 });

      const full = await resolveConfig(root, { cycle: 'c1', node: 'node-x', homeDir: home, declaredKnobs: DECLARED });
      expect(full['proj_depth']).toEqual({ value: 7, source: 'node' });

      const line = await resolveConfig(root, { cycle: 'c1', homeDir: home, declaredKnobs: DECLARED });
      expect(line['proj_depth']).toEqual({ value: 2, source: 'cycle' });

      await config.unset('proj_depth', { cycle: 'c1' });
      const project = await resolveConfig(root, { homeDir: home, declaredKnobs: DECLARED });
      expect(project['proj_depth']).toEqual({ value: 4, source: 'project' });

      await config.unset('proj_depth', { project: true });
      const machine = await resolveConfig(root, { homeDir: home, declaredKnobs: DECLARED });
      expect(machine['proj_depth']).toEqual({ value: 5, source: 'global' });

      await config.unset('proj_depth', { global: true });
      const factory = await resolveConfig(root, { homeDir: home, declaredKnobs: DECLARED });
      // Nobody on the chain says anything, so the declaration's default is in force and its source
      // says exactly that.
      expect(factory['proj_depth']).toEqual({ value: 6, source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('get hands back the value with the layer it came from; a layer named reads the chain up to that layer only', async () => {
    const { root, config } = await makeProject();
    try {
      await config.set('max_agents', 4, { project: true });
      await config.set('max_agents', 5, { global: true });
      expect(await config.get('max_agents')).toEqual({ value: 4, source: 'project' });
      // Up to the machine layer: the machine's own value, which the project layer would otherwise hide.
      expect(await config.get('max_agents', { global: true })).toEqual({ value: 5, source: 'global' });
      expect(await config.get('max_agents', { project: true })).toEqual({ value: 4, source: 'project' });
      await config.unset('max_agents', { project: true });
      expect(await config.get('max_agents')).toEqual({ value: 5, source: 'global' });
      await config.unset('max_agents', { global: true });
      expect(await config.get('max_agents')).toEqual({ value: 3, source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('a node read takes the line holding the node as its line layer: no holder skips it, one holder is read through, two holders are refused', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const node = (await open(root).ledger.dag.add({ title: 'C' })).id;
      await config.set('proj_depth', 4, { project: true });
      // No line holds the node: there is no line-layer value for it, so the project layer answers.
      expect(await config.get('proj_depth', { node })).toEqual({ value: 4, source: 'project' });
      // One line holds it: the reading passes through that line's own layer.
      seedHoldingCycles(root, [{ id: 'c1', holding: [node] }]);
      await config.set('proj_depth', 2, { cycle: 'c1' });
      expect(await config.get('proj_depth', { node })).toEqual({ value: 2, source: 'cycle' });
      // The node's own layer still sits on top of the line that holds it.
      seedNodeLayer(root, node, { proj_depth: 7 });
      expect(await config.get('proj_depth', { node })).toEqual({ value: 7, source: 'node' });
      // Two lines claiming one node is a record inconsistency: refuse and name both, never guess.
      seedHoldingCycles(root, [
        { id: 'c1', holding: [node] },
        { id: 'c2', holding: [node] },
      ]);
      const refusal = await refusalOf(() => config.get('proj_depth', { node }));
      expect(refusal.code).toBe('ambiguous_holder');
      expect(refusal.message).toContain('c1');
      expect(refusal.message).toContain('c2');
      expect((await refusalOf(() => config.list({ node }))).code).toBe('ambiguous_holder');
    } finally {
      cleanup(root);
    }
  });

  it('a line holding the node as a bare id string is a holder too: the old on-disk shape reaches the line layer', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const node = (await open(root).ledger.dag.add({ title: 'E' })).id;
      await config.set('proj_depth', 4, { project: true });
      // `holding: ["<node id>"]` is the old spelling of the claim list; it counts as a claim, so the
      // line layer is read instead of being silently skipped.
      seedBareHoldingCycles(root, [{ id: 'c1', holding: [node] }]);
      await config.set('proj_depth', 2, { cycle: 'c1' });
      expect(await config.get('proj_depth', { node })).toEqual({ value: 2, source: 'cycle' });
      // Two lines holding it in that shape are just as inconsistent as two canonical ones.
      seedBareHoldingCycles(root, [
        { id: 'c1', holding: [node] },
        { id: 'c2', holding: [node] },
      ]);
      const refusal = await refusalOf(() => config.list({ node }));
      expect(refusal.code).toBe('ambiguous_holder');
      expect(refusal.message).toContain('c1');
      expect(refusal.message).toContain('c2');
    } finally {
      cleanup(root);
    }
  });

  it('the two narrow layers enter a reading only when they are named: the wide reading does not see them', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const node = (await open(root).ledger.dag.add({ title: 'D' })).id;
      seedCycle(root, 'c1');
      seedNodeLayer(root, node, { proj_depth: 7 });
      await config.set('proj_depth', 2, { cycle: 'c1' });
      // No layer named: the two wide layers are read, and neither narrow one shows.
      expect(await config.get('proj_depth')).toEqual({ value: 6, source: 'builtin' });
      expect(await config.get('proj_depth', { cycle: 'c1' })).toEqual({ value: 2, source: 'cycle' });
      // The node layer shows once it is named: a node on the graph with a file of its own.
      expect(await config.get('proj_depth', { node })).toEqual({ value: 7, source: 'node' });
    } finally {
      cleanup(root);
    }
  });
});
