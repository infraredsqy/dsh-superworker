import { describe, expect, it } from 'vitest';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';
import { cleanup, makeProject, refusalOf, seedCycle, seedNodeLayer, seedProjectConfig } from './config/helpers';
import { join } from 'node:path';

/**
 * The core convergence knobs: `node_review_rounds` (count: 0 / a positive integer / unlimited) and
 * `on_review_limit` (word: stop / continue). Both take the whole chain — node → cycle → project →
 * global — so one node, one line, one project or the machine can carry its own ceiling, and the
 * factory answers underneath. The defaults are the intention's: unlimited rounds, and `stop` when a
 * capped review still leaves a critical open.
 */

describe('node_review_rounds: the single-node review ceiling', () => {
  it('the factory value is unlimited, and 0 / a positive integer / unlimited are all values in force', async () => {
    const { root, config } = await makeProject();
    try {
      // A fresh init lands the starter preset's fields at the project layer, so the knob's factory
      // word answers from there until a set or unset moves it.
      expect(await config.get('node_review_rounds')).toEqual({ value: 'unlimited', source: 'project' });
      await config.set('node_review_rounds', 0, { project: true });
      expect(await config.get('node_review_rounds')).toEqual({ value: 0, source: 'project' });
      await config.set('node_review_rounds', 3, { project: true });
      expect(await config.get('node_review_rounds')).toEqual({ value: 3, source: 'project' });
      await config.set('node_review_rounds', 'unlimited', { project: true });
      expect(await config.get('node_review_rounds')).toEqual({ value: 'unlimited', source: 'project' });
      // Unset is the way back to the factory cell.
      await config.unset('node_review_rounds', { project: true });
      expect(await config.get('node_review_rounds')).toEqual({ value: 'unlimited', source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('the count kind bounds it: negatives and fractions are refused, on the write side and on disk alike', async () => {
    const { root, config } = await makeProject();
    try {
      for (const bad of [-1, 2.5, 'many', true]) {
        const refusal = await refusalOf(() => config.set('node_review_rounds', bad as number, { project: true }));
        expect(refusal.code).toBe('invalid_value');
        expect(refusal.message).toContain('node_review_rounds');
      }
      // A hand-edited layer file carrying an impossible count states nothing: the factory answers.
      seedProjectConfig(root, '{\n  "node_review_rounds": -1\n}');
      expect(await config.get('node_review_rounds')).toEqual({ value: 'unlimited', source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('the chain resolves it narrow over wide: node beats cycle beats project beats global beats the factory', async () => {
    const { root, home, config } = await makeProject();
    try {
      const { open } = await import('../src/open');
      const superworker = open(root);
      seedCycle(root, 'c1');
      const node = (await superworker.ledger.dag.add({ title: 'scoped work' })).id;
      // The starter preset's stated fields stay out of the way: this case walks every layer, so the
      // project layer is seeded to the empty document first.
      seedProjectConfig(root, '{}');

      await config.set('node_review_rounds', 5, { global: true });
      expect(await config.get('node_review_rounds')).toEqual({ value: 5, source: 'global' });
      await config.set('node_review_rounds', 4, { project: true });
      expect(await config.get('node_review_rounds')).toEqual({ value: 4, source: 'project' });
      await config.set('node_review_rounds', 2, { cycle: 'c1' });
      expect(await config.get('node_review_rounds', { cycle: 'c1' })).toEqual({ value: 2, source: 'cycle' });
      seedNodeLayer(root, node, { node_review_rounds: 1 });
      expect(await config.get('node_review_rounds', { node })).toEqual({ value: 1, source: 'node' });
      // The wide reading stops below the narrow layers: the machine layer is what it answers.
      expect(await config.get('node_review_rounds', { global: true })).toEqual({ value: 5, source: 'global' });
    } finally {
      cleanup(root);
    }
  });

  it('a node read takes its line layer from the line holding it', async () => {
    const { root, config } = await makeProject();
    try {
      const { open } = await import('../src/open');
      const superworker = open(root);
      const node = (await superworker.ledger.dag.add({ title: 'held work' })).id;
      await superworker.ledger.cycles.create({ id: 'c1' });
      await superworker.ledger.cycles.hold('c1', node);
      await config.set('node_review_rounds', 2, { cycle: 'c1' });
      expect(await config.get('node_review_rounds', { node })).toEqual({ value: 2, source: 'cycle' });
    } finally {
      cleanup(root);
    }
  });
});

describe('on_review_limit: the action past a capped review', () => {
  it('the factory value is stop, and only stop / continue are words it takes', async () => {
    const { root, config } = await makeProject();
    try {
      expect(await config.get('on_review_limit')).toEqual({ value: 'stop', source: 'builtin' });
      await config.set('on_review_limit', 'continue', { project: true });
      expect(await config.get('on_review_limit')).toEqual({ value: 'continue', source: 'project' });
      const refusal = await refusalOf(() => config.set('on_review_limit', 'halt', { project: true }));
      expect(refusal.code).toBe('invalid_value');
      expect(refusal.message).toContain('stop');
      expect(refusal.message).toContain('continue');
    } finally {
      cleanup(root);
    }
  });

  it('it takes the whole chain too: a line-level word covers the project one, and a node-level covers both', async () => {
    const { root, config } = await makeProject();
    try {
      seedCycle(root, 'c1');
      await config.set('on_review_limit', 'continue', { project: true });
      await config.set('on_review_limit', 'stop', { cycle: 'c1' });
      expect(await config.get('on_review_limit', { cycle: 'c1' })).toEqual({ value: 'stop', source: 'cycle' });
      expect(await config.get('on_review_limit')).toEqual({ value: 'continue', source: 'project' });
      // The cycle-layer value rides the record's policies slot: the same bytes `setPolicy` writes.
      const state = (await import('node:fs')).readFileSync(join(root, '.superworker', 'state.json'), 'utf8');
      expect(state).toContain('"on_review_limit": "stop"');
    } finally {
      cleanup(root);
    }
  });
});

describe('the word surface: the retired kind spelling is gone from cycle create', () => {
  it('`cycle create c1 --kind code` is a usage refusal: the word no longer carries the flag', async () => {
    const { root, home } = await makeProject();
    try {
      const io = {
        root,
        homeDir: home,
      } as WordsIO;
      const refused = await answer(['cycle', 'create', 'c1', '--kind', 'code'], io);
      expect(refused.code).toBe(2);
      expect(refused.stderr).toContain('--kind');
    } finally {
      cleanup(root);
    }
  });
});
