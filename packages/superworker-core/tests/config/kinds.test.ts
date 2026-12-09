/**
 * The kinds of value a knob can hold and the refusals that go with them: bounds on the write side, the
 * same gate on a hand-written layer file, the count kind that takes 0 and the word unlimited, and the
 * refused write that lands not one byte.
 */
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { knobSpecs, type KnobSpec } from '../../src/config';
import { open } from '../../src/open';
import {
  cleanup,
  DECLARED,
  makeProject,
  projectConfigText,
  refusalOf,
  seedCycle,
  seedProjectConfig,
  SHIPPED,
} from './helpers';

describe('kinds and refusals', () => {
  it('integer bounds: 0, negatives, decimals, booleans and words are all refused; the string "4" passes the same gate and lands as 4', async () => {
    const { root, config } = await makeProject();
    try {
      seedProjectConfig(root, '{}');
      for (const bad of [0, -2, 4.5, true, 'three', '']) {
        const refusal = await refusalOf(() => config.set('max_agents', bad as number, { project: true }));
        expect(refusal.code).toBe('invalid_value');
        expect(refusal.message).toContain('max_agents');
      }
      await config.set('max_agents', '4', { project: true });
      expect(projectConfigText(root)).toBe('{\n  "max_agents": 4\n}');
    } finally {
      cleanup(root);
    }
  });

  it('number spellings: a 1_000 written for an integer comes in as 1000, while 0x10 is refused for a number knob', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedProjectConfig(root, '{}');
      await config.set('max_agents', '1_000', { project: true });
      expect(await config.get('max_agents')).toEqual({ value: 1000, source: 'project' });
      expect(projectConfigText(root)).toBe('{\n  "max_agents": 1000\n}');
      const hexRefusal = await refusalOf(() => config.set('proj_depth', '0x10', { project: true }));
      expect(hexRefusal.code).toBe('invalid_value');
      expect(hexRefusal.message).toContain('wants a positive number');
    } finally {
      cleanup(root);
    }
  });

  it('word bounds: a word outside the vocabulary is refused, and the refusal names the vocabulary', async () => {
    const { root, config } = await makeProject();
    try {
      seedProjectConfig(root, '{}');
      const refusal = await refusalOf(() => config.set('on_review_limit', 'halt', { project: true }));
      expect(refusal.code).toBe('invalid_value');
      expect(refusal.message).toContain('stop');
      expect(refusal.message).toContain('continue');
      const offRefusal = await refusalOf(() => config.set('on_review_limit', 'off', { project: true }));
      expect(offRefusal.code).toBe('invalid_value');
      await config.set('on_review_limit', 'continue', { project: true });
      expect(projectConfigText(root)).toBe('{\n  "on_review_limit": "continue"\n}');
    } finally {
      cleanup(root);
    }
  });

  it('switch: off counts as a value and gets written, a word outside the vocabulary is refused', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedProjectConfig(root, '{}');
      await config.set('sandbox_on', 'off', { project: true });
      expect(projectConfigText(root)).toBe('{\n  "sandbox_on": "off"\n}');
      expect((await refusalOf(() => config.set('sandbox_on', 'maybe', { project: true }))).code).toBe('invalid_value');
    } finally {
      cleanup(root);
    }
  });

  it('a declared number takes decimals and decimal strings, while negatives and booleans are refused', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedProjectConfig(root, '{}');
      await config.set('proj_depth', '12.5', { project: true });
      expect(projectConfigText(root)).toBe('{\n  "proj_depth": 12.5\n}');
      expect((await refusalOf(() => config.set('proj_depth', -2, { project: true }))).code).toBe('invalid_value');
      expect((await refusalOf(() => config.set('proj_depth', true, { project: true }))).code).toBe('invalid_value');
    } finally {
      cleanup(root);
    }
  });

  it('the positivity of a numeric knob is one gate on both sides: a hand-written 0 or -1 on disk is skipped, not read as a value in force', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      // The read side stays silent about a value that does not move: that layer states nothing and the
      // next one (here the declaration's default) shows through — exactly what `set` refusing it means.
      // Before this gate was one, the reading took -1 and 0 as values in force while `set` refused them.
      seedProjectConfig(root, '{\n  "proj_depth": -1,\n  "narrow_limit": 0\n}');
      expect(await config.get('proj_depth')).toEqual({ value: 6, source: 'builtin' });
      expect(await config.get('narrow_limit')).toEqual({ value: 1, source: 'builtin' });
      // A positive value in the very same file is read as before: the skip is the kind's boundary, not
      // the whole layer file being given up on.
      seedProjectConfig(root, '{\n  "proj_depth": 4,\n  "narrow_limit": 0\n}');
      expect(await config.get('proj_depth')).toEqual({ value: 4, source: 'project' });
    } finally {
      cleanup(root);
    }
  });

  it('count bounds: 0 and the exact word unlimited are values in force, while negatives, decimals and other words are refused', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedProjectConfig(root, '{}');
      // 0 is a stated value ("this many, and that is none"), not the alias of an absence: the write
      // lands and the reading names the layer it came from.
      await config.set('cap_rounds', 0, { project: true });
      expect(await config.get('cap_rounds')).toEqual({ value: 0, source: 'project' });
      expect(projectConfigText(root)).toBe('{\n  "cap_rounds": 0\n}');
      // The explicit "no bound at all" spelling travels whole, and only that word is taken.
      await config.set('cap_rounds', 'unlimited', { project: true });
      expect(await config.get('cap_rounds')).toEqual({ value: 'unlimited', source: 'project' });
      // A numeric string lands as the number, the way an integer's does.
      await config.set('cap_rounds', '3', { project: true });
      expect(await config.get('cap_rounds')).toEqual({ value: 3, source: 'project' });
      for (const bad of [-1, 1.5, '-1', '1.5', true, 'none', 'off', 'unbounded', '']) {
        const refusal = await refusalOf(() => config.set('cap_rounds', bad as number, { project: true }));
        expect(refusal.code, String(bad)).toBe('invalid_value');
        expect(refusal.message, String(bad)).toContain('cap_rounds');
      }
    } finally {
      cleanup(root);
    }
  });

  it('a count knob unset falls to its default, and a hand-written illegal value on disk is skipped by the same gate', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      await config.set('cap_rounds', 5, { project: true });
      await config.unset('cap_rounds', { project: true });
      // Unset means "this layer says nothing": the declaration's default answers, its source says so.
      expect(await config.get('cap_rounds')).toEqual({ value: 1, source: 'builtin' });
      // The read side keeps the count kind's own boundary: a layer file carrying -1 or a decimal
      // states nothing (never a value in force), and the factory cell answers instead.
      seedProjectConfig(root, '{\n  "cap_rounds": -1\n}');
      expect(await config.get('cap_rounds')).toEqual({ value: 1, source: 'builtin' });
      seedProjectConfig(root, '{\n  "cap_rounds": 2.5\n}');
      expect(await config.get('cap_rounds')).toEqual({ value: 1, source: 'builtin' });
      seedProjectConfig(root, '{\n  "cap_rounds": 4.0\n}');
      expect(await config.get('cap_rounds')).toEqual({ value: 1, source: 'builtin' });
      // The one word the kind takes on disk is the unlimited spelling, exactly as a write stores it.
      seedProjectConfig(root, '{\n  "cap_rounds": "unlimited"\n}');
      expect(await config.get('cap_rounds')).toEqual({ value: 'unlimited', source: 'project' });
    } finally {
      cleanup(root);
    }
  });

  it('a count declaration is gated like any kind: a default of the wrong kind is a broken cell, 0 and unlimited fit', () => {
    const enters = (stated: unknown): boolean =>
      Object.hasOwn(
        knobSpecs({ cap: { kind: 'count', default: stated, summary: 's' } as unknown as KnobSpec }),
        'cap',
      );
    expect(enters(0)).toBe(true);
    expect(enters(4)).toBe(true);
    expect(enters('unlimited')).toBe(true);
    expect(enters(-1)).toBe(false);
    expect(enters(1.5)).toBe(false);
    expect(enters('three')).toBe(false);
  });

  it('the other numeric knobs keep their positivity: parallel and the declared number knobs refuse 0 and negatives', async () => {
    // The count kind is the one exception; every number/integer knob — a built-in like max_agents
    // (locked above) or parallel, a plugin-declared one like a pool weight or a seconds line —
    // still reads 0 as nothing it could honour, on the write side and on the layer file alike.
    const { root, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      for (const bad of [0, -2]) {
        expect((await refusalOf(() => config.set('parallel', bad, { cycle: 'c1' }))).code, `parallel ${bad}`)
          .toBe('invalid_value');
        expect((await refusalOf(() => config.set('proj_depth', bad, { project: true }))).code, `proj_depth ${bad}`)
          .toBe('invalid_value');
        expect((await refusalOf(() => config.set('narrow_limit', bad, { project: true }))).code, `narrow_limit ${bad}`)
          .toBe('invalid_value');
      }
      seedProjectConfig(root, '{\n  "proj_depth": 0\n}');
      expect(await config.get('proj_depth')).toEqual({ value: 6, source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });

  it('the shipped numeric knobs by name: the pool weight, the seconds line and the split threshold refuse 0 and negatives', async () => {
    // The completion check names these three beside the built-ins, and each is a plugin-declared cell two
    // folders away from the engine's own table: they are asked of a handle naming the shipped folder, so
    // the gate is the one the tool really answers from rather than a stand-in declaration here.
    const root = mkdtempSync(join(tmpdir(), 'superworker-config-shipped-'));
    const home = join(root, '_home');
    mkdirSync(home, { recursive: true });
    try {
      await open(root).ledger.init();
      const superworker = open(root, { homeDir: home, pluginsDir: SHIPPED });
      const keys = await superworker.config.keys();
      for (const name of ['issue_pool_weight_limit', 'test_seconds_limit', 'split_line_threshold']) {
        expect(keys, name).toContain(name);
        for (const bad of [0, -1]) {
          const refusal = await refusalOf(() => superworker.config.set(name, bad, { project: true }));
          expect(refusal.code, `${name} ${bad}`).toBe('invalid_value');
          expect(refusal.message).toContain(name);
        }
        // The same cell still takes a positive value: the refusal is the kind's boundary, not a dead name.
        await superworker.config.set(name, 5, { project: true });
        expect(await superworker.config.get(name)).toEqual({ value: 5, source: 'project' });
      }
    } finally {
      cleanup(root);
    }
  });

  it('a refused write lands not one byte: the file stays as it was', async () => {
    const { root, config } = await makeProject();
    try {
      const before = projectConfigText(root);
      await refusalOf(() => config.set('max_agents', 0, { project: true }));
      expect(projectConfigText(root)).toBe(before);
    } finally {
      cleanup(root);
    }
  });
});
