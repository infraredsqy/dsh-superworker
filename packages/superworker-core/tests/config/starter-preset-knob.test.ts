/**
 * The `starter_preset` knob: the machine layer's own word for "which starter preset a new workspace
 * begins with". It takes the machine layer alone (a project has nothing to say about what *new*
 * workspaces begin with — a project is decoupled from this setting at init), it is on the wide
 * vocabulary and off the line's, and only its two words are taken.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_STARTER_PRESET, STARTER_PRESET_KNOB } from '../../src/presets';
import { cleanup, homeConfigText, makeProject, refusalOf, seedCycle } from './helpers';

describe('the starter_preset knob', () => {
  it('it is on the wide vocabulary, off the line\'s, and takes the machine layer alone', async () => {
    const { root, home, config } = await makeProject();
    try {
      seedCycle(root, 'c1');
      expect((await config.keys())).toContain(STARTER_PRESET_KNOB);
      // The names are the chain's, not the layer's: a line's read sits on top of the machine layer, so
      // the machine layer's own setting is carried — and named — there too, exactly as it is listed.
      expect(await config.list({ cycle: 'c1' })).toHaveProperty(STARTER_PRESET_KNOB);
      expect((await config.keys({ cycle: 'c1' }))).toContain(STARTER_PRESET_KNOB);
      // The factory default answers while nobody states it — on the wide door, from the builtin cell.
      expect(await config.get(STARTER_PRESET_KNOB)).toEqual({ value: DEFAULT_STARTER_PRESET, source: 'builtin' });
      const refusal = await refusalOf(() => config.set(STARTER_PRESET_KNOB, 'general', { project: true }));
      expect(refusal.code).toBe('layer_not_allowed');
      expect(refusal.message).toContain('global');
    } finally {
      cleanup(root);
    }
  });

  it('the machine layer carries it: the set lands there, the words are the two preset names, and unset returns to the factory', async () => {
    const { root, home, config } = await makeProject();
    try {
      for (const bad of ['minimal', 'off', 0, true]) {
        const refusal = await refusalOf(() => config.set(STARTER_PRESET_KNOB, bad as string, { global: true }));
        expect(refusal.code, String(bad)).toBe('invalid_value');
        expect(refusal.message).toContain('code');
        expect(refusal.message).toContain('general');
      }
      await config.set(STARTER_PRESET_KNOB, 'general', { global: true });
      expect(await config.get(STARTER_PRESET_KNOB)).toEqual({ value: 'general', source: 'global' });
      expect(await config.get(STARTER_PRESET_KNOB, { global: true })).toEqual({ value: 'general', source: 'global' });
      expect(homeConfigText(home)).toContain('"starter_preset": "general"');
      await config.unset(STARTER_PRESET_KNOB, { global: true });
      expect(await config.get(STARTER_PRESET_KNOB)).toEqual({ value: DEFAULT_STARTER_PRESET, source: 'builtin' });
    } finally {
      cleanup(root);
    }
  });
});
