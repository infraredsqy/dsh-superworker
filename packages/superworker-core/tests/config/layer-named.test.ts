/**
 * The layer a write names: exactly one, never defaulted, and one the knob's kind accepts.
 */
import { describe, expect, it } from 'vitest';
import { cleanup, DECLARED, makeProject, NO_LAYER, projectConfigText, refusalOf, seedCycle } from './helpers';

describe('the layer a write names: one, and never defaulted', () => {
  it('set and unset with no layer named are refused, and nothing is written', async () => {
    const { root, config } = await makeProject();
    try {
      const before = projectConfigText(root);
      const setRefusal = await config.set('on_review_limit', 'continue', NO_LAYER).then(
        () => {
          throw new Error('a write with no layer named went through');
        },
        (error: unknown) => error as Error,
      );
      expect(setRefusal).toBeInstanceOf(TypeError);
      expect(setRefusal.message).toContain('needs the layer it writes: project / global / cycle / node');
      const unsetRefusal = await config.unset('on_review_limit', NO_LAYER).then(
        () => {
          throw new Error('an unset with no layer named went through');
        },
        (error: unknown) => error as Error,
      );
      expect(unsetRefusal).toBeInstanceOf(TypeError);
      expect(projectConfigText(root)).toBe(before);
    } finally {
      cleanup(root);
    }
  });

  it('a layer spelling that names two layers has no answer for where to land, so it refuses on the spot', async () => {
    const { root, config } = await makeProject();
    try {
      await expect(config.set('max_agents', 4, { global: true, project: true })).rejects.toThrow(TypeError);
      await expect(config.set('max_agents', 4, { global: true, cycle: 'c1' })).rejects.toThrow(TypeError);
    } finally {
      cleanup(root);
    }
  });

  it('a built-in setting takes the wide two layers only: the cycle and node layers are refused, and the refusal names the layers it takes', async () => {
    const { root, config } = await makeProject();
    try {
      seedCycle(root, 'c1');
      const cycleRefusal = await refusalOf(() => config.set('max_agents', 4, { cycle: 'c1' }));
      expect(cycleRefusal.code).toBe('layer_not_allowed');
      expect(cycleRefusal.message).toContain('project, global');
      const nodeRefusal = await refusalOf(() => config.set('max_agents', 4, { node: 'node-x' }));
      expect(nodeRefusal.code).toBe('layer_not_allowed');
      expect(nodeRefusal.message).toContain('project, global');
      // The read side meets the same wall and says it in its own half of the one sentence: the code, the
      // layer list and the key are the same text on both sides, and only the "nothing was …" cell differs.
      const readRefusal = await refusalOf(() => config.get('max_agents', { cycle: 'c1' }));
      expect(readRefusal.code).toBe('layer_not_allowed');
      expect(readRefusal.message).toContain('it takes: project, global');
      expect(readRefusal.message).toContain('nothing was read');
      expect(cycleRefusal.message).toContain('nothing was written');
    } finally {
      cleanup(root);
    }
  });

  it('a knob a declaration narrowed: a write beyond its layers is refused, a declared layer is let through', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const refusal = await refusalOf(() => config.set('narrow_limit', 5, { global: true }));
      expect(refusal.code).toBe('layer_not_allowed');
      expect(refusal.message).toContain('it takes: project');
      await config.set('narrow_limit', 5, { project: true });
      expect(projectConfigText(root)).toContain('"narrow_limit": 5');
    } finally {
      cleanup(root);
    }
  });

  it('a knob narrowed to a narrow layer alone: a wide read refuses naming that layer\'s own flag', async () => {
    const { root, config } = await makeProject({
      node_switch: { kind: 'switch', default: 'on', layers: ['node'], summary: 'declared knob narrowed to the node layer' },
      line_peg: { kind: 'switch', default: 'on', layers: ['cycle'], summary: 'declared knob narrowed to the cycle layer' },
    });
    try {
      // The hint is read off the knob's own accepted layers: a node-layer knob names --node,
      // never the line layer's word.
      const refusal = await refusalOf(() => config.get('node_switch'));
      expect(refusal.code).toBe('layer_not_allowed');
      expect(refusal.message).toContain('takes only the node layer');
      expect(refusal.message).toContain('--node <id> names the node');
      expect(refusal.message).not.toContain('--cycle');
      // A cycle-layer knob keeps its own word: the hint follows the knob, not a fixed text.
      // (`when_shelved`, the one builtin that once lived only on the cycle layer, now takes the
      // wide layers too — so the narrow read's hint is pinned on a declaration of its own.)
      const cycleRefusal = await refusalOf(() => config.get('line_peg'));
      expect(cycleRefusal.message).toContain('--cycle <id> names the line');
      expect(cycleRefusal.message).not.toContain('--node');
    } finally {
      cleanup(root);
    }
  });

  it('a name not on the list: get / set / unset all refuse, and the refusal names the keys that can be configured', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      for (const run of [
        () => config.set('nope', 1, { project: true }),
        () => config.get('nope'),
        () => config.unset('nope', { project: true }),
      ]) {
        const refusal = await refusalOf(run);
        expect(refusal.code).toBe('unknown_key');
        expect(refusal.message).toContain('max_agents');
      }
      // The names every object inherits are not on the list either: the merged table owns the knobs, so
      // `constructor` is an unknown name like any other — never a function handed back as a value.
      for (const inherited of ['constructor', '__proto__', 'toString']) {
        const refusal = await refusalOf(() => config.get(inherited));
        expect(refusal.code, inherited).toBe('unknown_key');
        expect(refusal.message, inherited).toContain('max_agents');
        expect((await refusalOf(() => config.set(inherited, 1, { project: true }))).code, inherited)
          .toBe('unknown_key');
        expect((await refusalOf(() => config.unset(inherited, { project: true }))).code, inherited)
          .toBe('unknown_key');
      }
    } finally {
      cleanup(root);
    }
  });
});
