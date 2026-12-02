/**
 * The knob list and its layers: how a declared cell joins the four layers, which default the engine
 * gate refuses, and which broken plugin declaration is only `doctor`'s to name.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { acceptedLayers, assertDefault, createConfigNamespace, knobSpecs, type KnobSpec } from '../../src/config';
import { declarationProblems, declaredKnobSpecs, loadPlugins } from '../../src/plugins/registry';
import { cleanup, DECLARED, makeProject, refusalOf } from './helpers';

describe('the knob list and its layers', () => {
  it('the merging point: a declared knob joins all four layers, a narrowed one follows its declaration, a built-in name keeps its own cell', () => {
    const specs = knobSpecs(DECLARED);
    expect(acceptedLayers(specs['proj_depth']!)).toEqual(['node', 'cycle', 'project', 'global']);
    expect(acceptedLayers(specs['narrow_limit']!)).toEqual(['project']);
    // A built-in name ignores a declaration: bring in a declaration of the same name and the cell
    // stays the core's own.
    const hijack = knobSpecs({ max_agents: { kind: 'word', default: 'x', summary: 'a declaration that tried' } });
    expect(hijack['max_agents']!.kind).toBe('integer');
    expect(acceptedLayers(hijack['max_agents']!)).toEqual(['project', 'global']);
  });

  it('the package exit hands the plugin-declared half over under its own name: the same read doctor takes, not a respell', async () => {
    const exit = await import('../../src/index');
    expect(exit.declaredKnobSpecs).toBe(declaredKnobSpecs);

    // A plugin folder's word knob, read through the exit's name, carries the vocabulary it declares:
    // the shape a caller folds into `knobSpecs` to state a key's candidate words.
    const { root } = await makeProject();
    try {
      const folder = join(root, 'plugins', 'wordy');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
        name: 'wordy',
        summary: 'a plugin declaring one word knob',
        timing: 'close',
        action: 'insert',
        knobs: {
          voice: { kind: 'word', values: ['laconic', 'wordy'], default: 'laconic', summary: 'how it speaks' },
        },
      }, null, 2), 'utf8');
      writeFileSync(join(folder, 'impl.mjs'), 'export function offer() { return null; }\n', 'utf8');

      const { folders } = await loadPlugins(join(root, 'plugins'));
      expect(exit.declaredKnobSpecs(folders)['voice']?.values).toEqual(['laconic', 'wordy']);
    } finally {
      cleanup(root);
    }
  });

  it('a declaration that leaves the default out is refused when the list is merged, and the refusal names the setting', () => {
    const noDefault = { kind: 'number', summary: 'nothing in force' } as unknown as KnobSpec;
    expect(() => knobSpecs({ no_default: noDefault })).toThrow(TypeError);
    expect(() => knobSpecs({ no_default: noDefault })).toThrow(/no_default/);
    expect(() => knobSpecs({ no_default: noDefault })).toThrow(/default/);
  });

  it('a default of the wrong kind: the engine gate refuses it, while a declared cell is left out of the list instead of stopping every read', () => {
    const wrong: KnobSpec = { kind: 'integer', default: 'three', summary: 'a word in an integer cell' };
    // The engine's own declarations are gated strictly, and the refusal names the setting.
    expect(() => assertDefault('wrong_default', wrong)).toThrow(TypeError);
    expect(() => assertDefault('wrong_default', wrong)).toThrow(/wrong_default/);
    expect(() => assertDefault('wrong_default', wrong)).toThrow(/has a default that is not a integer/);
    // A declared cell is not put through that gate: a default that cannot be honoured keeps the cell
    // out of the merged list (it is not coerced into a value, and it does not stop the other knobs), so
    // the knob reads as unknown rather than breaking the settings surface.
    const merged = knobSpecs({ wrong_default: wrong });
    expect(() => knobSpecs({ wrong_default: wrong })).not.toThrow();
    expect(Object.hasOwn(merged, 'wrong_default')).toBe(false);
    expect(Object.keys(merged)).toContain('max_agents');
  });

  it('a plugin.json knob whose default is not of its kind is dropped with a doctor line: no settings verb stops over it', async () => {
    const { root, home } = await makeProject();
    try {
      // A real plugin folder: the plausible hand-written mistake is a switch written as a boolean, and
      // a number cell in the same shape, with one sound knob beside them.
      const folder = join(root, 'plugins', 'weird');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
        name: 'weird',
        summary: 'a declaration with two broken defaults',
        timing: 'close',
        action: 'insert',
        enable_knob: 'weird_switch',
        knobs: {
          weird_switch: { kind: 'switch', default: true, summary: 'a switch written as a boolean' },
          weird_number: { kind: 'number', default: false, summary: 'a number written as a boolean' },
          sound_knob: { kind: 'number', default: 2, summary: 'a sound knob' },
        },
      }, null, 2), 'utf8');
      writeFileSync(join(folder, 'impl.mjs'), 'export function offer() { return null; }\n', 'utf8');

      const { folders } = await loadPlugins(join(root, 'plugins'));
      const declared = declaredKnobSpecs(folders);
      // The broken cells stay out of the spec list; the sound one enters as it is.
      expect(Object.hasOwn(declared, 'weird_switch')).toBe(false);
      expect(Object.hasOwn(declared, 'weird_number')).toBe(false);
      expect(declared['sound_knob']?.default).toBe(2);
      // Doctor is where the plugin is told about it, naming the plugin and the knob.
      const problems = declarationProblems(folders[0]!);
      expect(problems).toContainEqual(expect.stringContaining('plugin "weird"'));
      expect(problems).toContainEqual(expect.stringContaining('knob "weird_switch"'));
      expect(problems).toContainEqual(expect.stringContaining('has a default that is not a switch'));
      expect(problems).toContainEqual(expect.stringContaining('knob "weird_number"'));

      // The whole settings surface answers: a broken plugin declaration does not stop a read, and the
      // dropped names are the ordinary unknown-key refusal (never a value read off the prototype).
      const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: declared });
      const listed = await config.list();
      expect(listed['sound_knob']).toEqual({ value: 2, source: 'builtin' });
      expect(Object.hasOwn(listed, 'weird_switch')).toBe(false);
      expect(listed['max_agents']).toEqual({ value: 3, source: 'builtin' });
      expect((await refusalOf(() => config.get('weird_switch'))).code).toBe('unknown_key');
      // The same cell reaching the merge point directly is dropped as well: no throw on that path either.
      const viaMerge = createConfigNamespace(root, {
        homeDir: home,
        declaredKnobs: { weird_switch: { kind: 'switch', default: true, summary: 'broken' } },
      });
      expect(Object.hasOwn(await viaMerge.list(), 'weird_switch')).toBe(false);
      expect((await refusalOf(() => viaMerge.get('weird_switch'))).code).toBe('unknown_key');
    } finally {
      cleanup(root);
    }
  });

  it('a null default is refused for the engine and says a default is required and may not be null; the plugin door keeps its meaning', () => {
    const nulled: KnobSpec = { kind: 'number', default: null, summary: 'no factory value' };
    expect(() => assertDefault('nulled', nulled)).toThrow(TypeError);
    expect(() => assertDefault('nulled', nulled)).toThrow(/nulled/);
    expect(() => assertDefault('nulled', nulled)).toThrow(/a default is required and may not be null/);
    // A plugin declaration is not put through that gate: a cell without a factory value keeps its own
    // "this line was never set up" meaning, so the merged list still reads it as no value.
    expect(() => assertDefault('nulled', nulled, 'plugin')).not.toThrow();
    expect(knobSpecs(DECLARED)['sandbox_number']!.default).toBeNull();
  });
});
