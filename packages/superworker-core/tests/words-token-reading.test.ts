/**
 * The one token reading, pinned across both parsers: the core word-face parser (`words/argparse.ts`
 * `parse`) and a plugin command surface (`plugins/verb-surface.ts` `parseArgs`) collect a repeatable
 * option's following words through the same flag test (`looksLikeFlag`), so a line like
 * `--files -3` lands in the list in both — neither one truncates a negative number into a
 * positional word — and a `--` met inside a collection is a value like any word, not the end of
 * the flag zone: `--` ends the flags only where it is read as its own token, outside any
 * collection.
 */
import { describe, expect, it } from 'vitest';
import { parse } from '../src/words/argparse';
import { createVerbSurface } from '../src/plugins/verb-surface';
import type { WordSpec } from '../src/words/types';

/** One core word with a repeatable option and a catch-all positional behind it. */
const coreSpec: WordSpec = {
  word: 'collect',
  prog: 'collect',
  actions: () => [
    { kind: 'option', flags: ['--files'], metavar: 'FILE', nargs: '+', help: 'file(s) to take' },
    { kind: 'positional', name: 'rest', metavar: 'rest', nargs: '*' },
  ],
};

/** One plugin surface with the same shape: a list flag and unbounded positionals. */
const tables = {
  name: 'tool',
  head: 'usage: tool <verb> [options]',
  flags: { files: { long: '--files', kind: 'list' as const } },
  specs: { take: { options: ['files'], positional: { min: 0, max: Number.POSITIVE_INFINITY, label: 'ARGS' } } },
  runners: { take: () => 'ran' },
};
const surface = createVerbSurface(tables);

describe('one token reading across both parsers', () => {
  it('`--files -3 -4` collects the negative numbers as values, in the core parser and a plugin surface alike', () => {
    const core = parse(coreSpec, ['--files', '-3', '-4']);
    expect(core.error).toBeUndefined();
    expect(core.values?.files).toEqual(['-3', '-4']);
    expect(core.positionals).toEqual([[]]);

    const plugin = surface.parseArgs(['--files', '-3', '-4'], tables.specs.take);
    expect(plugin.options.files).toEqual(['-3', '-4']);
    expect(plugin.positional).toEqual([]);
  });

  it('plain words fill the list in both, and the leftover line keeps its shape in both', () => {
    const core = parse(coreSpec, ['--files', 'a', 'b', 'rest']);
    expect(core.values?.files).toEqual(['a', 'b', 'rest']);
    expect(core.positionals).toEqual([[]]);

    const plugin = surface.parseArgs(['--files', 'a', 'b', 'rest'], tables.specs.take);
    expect(plugin.options.files).toEqual(['a', 'b', 'rest']);
    expect(plugin.positional).toEqual([]);
  });

  it("`--` inside a repeatable option's collection is a value, in both parsers alike: the flag zone does not end mid-collection", () => {
    const core = parse(coreSpec, ['--files', 'a', '--', 'b']);
    expect(core.error).toBeUndefined();
    expect(core.values?.files).toEqual(['a', '--', 'b']);
    expect(core.positionals).toEqual([[]]);

    const plugin = surface.parseArgs(['--files', 'a', '--', 'b'], tables.specs.take);
    expect(plugin.options.files).toEqual(['a', '--', 'b']);
    expect(plugin.positional).toEqual([]);
  });

  it('`--` read as its own token outside a collection ends the flag zone in both: what follows is positional, even a flag spelling', () => {
    const core = parse(coreSpec, ['a', '--', '--files', 'b']);
    expect(core.error).toBeUndefined();
    expect(core.values?.files).toBeUndefined();
    expect(core.positionals).toEqual([['a', '--files', 'b']]);

    const plugin = surface.parseArgs(['a', '--', '--files', 'b'], tables.specs.take);
    expect(plugin.options.files).toBeUndefined();
    expect(plugin.positional).toEqual(['a', '--files', 'b']);
  });
});
