import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { folderProblems, declarationProblems, declaredKnobSpecs, loadPlugins, usable } from '../src/plugins/registry';
import { closeInsertDecl, makeLab, type PluginLab } from './helpers/plugin-lab';

/**
 * Closed-set validation of declarations: a legal declaration passes the gate, illegal ones turn
 * red class by class — unknown key (top level and per cell), missing implementation, bad timing,
 * bad action, bad kind, a knob cell with no default, plus the cell table, name agreement, the files
 * shape, and a few cells for readings and commands. Validation is a pure data question (a list of
 * problem sentences, nothing thrown anywhere); the runtime skips on it and doctor reports it.
 */

interface Case {
  readonly name: string;
  /** The declaration (object or raw text); the valid cases give a legal one. */
  readonly decl: unknown;
  /** Extra accompanying files (a legal impl.mjs is included by default; an explicit files wins). */
  readonly files?: Record<string, string>;
  /** Leave the implementation entry out (for the missing-implementation case). */
  readonly omitImpl?: boolean;
  /** A fragment the problem line must contain; an empty string means legal, zero problems. */
  readonly expect: string;
}

const IMPL = 'export function offer() { return null; }\n';

const CASES: readonly Case[] = [
  { name: 'a legal declaration has no problems', decl: closeInsertDecl(), expect: '' },
  {
    name: 'unknown key (top level)',
    decl: closeInsertDecl({ wat: 1 }),
    expect: 'unknown key "wat"',
  },
  {
    name: 'unknown key (inside a knob cell)',
    decl: closeInsertDecl({
      knobs: { plugin_on: { kind: 'switch', kinds: 'switch', default: 'on', summary: 's' } },
    }),
    expect: 'unknown key(s) "kinds"',
  },
  {
    name: 'unknown key (inside a command cell)',
    decl: closeInsertDecl({
      timing: undefined,
      action: undefined,
      enable_knob: undefined,
      knobs: undefined,
      commands: { word: { summary: 's', aliases: [] } },
    }),
    expect: 'unknown key(s) "aliases"',
  },
  {
    name: 'missing implementation (impl.mjs is absent)',
    decl: closeInsertDecl(),
    omitImpl: true,
    expect: 'no impl.mjs',
  },  {
    name: 'bad timing',
    decl: closeInsertDecl({ timing: 'weekly' }),
    expect: 'timing "weekly" is not one of',
  },
  {
    name: 'bad action',
    decl: closeInsertDecl({ action: 'notify' }),
    expect: 'action "notify" is not one of',
  },
  {
    name: 'a knob cell that states no default (the key is required, null is how "no factory value" is said)',
    decl: closeInsertDecl({
      knobs: { plugin_on: { kind: 'switch', summary: 's' } },
    }),
    expect: 'states no default',
  },
  {
    name: 'bad kind',
    decl: closeInsertDecl({
      knobs: { plugin_on: { kind: 'boolean', default: 'on', summary: 's' } },
    }),
    expect: 'which is not one of [number, integer, count, word, switch]',
  },
  {
    name: 'a recommended that is not of its kind',
    decl: closeInsertDecl({
      knobs: { plugin_on: { kind: 'switch', default: 'on', recommended: 'maybe', summary: 's' } },
    }),
    expect: 'has a recommended that is not a switch',
  },
  {
    name: 'a recommended outside a word knob\'s vocabulary',
    decl: closeInsertDecl({
      knobs: {
        plugin_on: { kind: 'switch', default: 'on', summary: 's' },
        plugin_word: { kind: 'word', values: ['a', 'b'], default: 'a', recommended: 'z', summary: 's' },
      },
    }),
    expect: 'has a recommended that is not a word',
  },
  {
    name: 'a floor on a count knob is legal',
    decl: closeInsertDecl({
      knobs: { plugin_rounds: { kind: 'count', default: 'unlimited', floor: 1, summary: 's' } },
    }),
    expect: '',
  },
  {
    name: 'a floor on a knob that is not a count',
    decl: closeInsertDecl({
      knobs: { plugin_on: { kind: 'switch', default: 'on', floor: 2, summary: 's' } },
    }),
    expect: 'takes `floor` on a count knob only',
  },
  {
    name: 'a floor that is not a whole number 1 and up',
    decl: closeInsertDecl({
      knobs: { plugin_rounds: { kind: 'count', default: 'unlimited', floor: 0, summary: 's' } },
    }),
    expect: 'takes `floor` as a whole number 1 and up',
  },
  {
    name: 'a default below the floor',
    decl: closeInsertDecl({
      knobs: { plugin_rounds: { kind: 'count', default: 2, floor: 5, summary: 's' } },
    }),
    expect: 'below its floor of 5',
  },
  {
    name: 'a recommended below the floor',
    decl: closeInsertDecl({
      knobs: { plugin_rounds: { kind: 'count', default: 'unlimited', floor: 2, recommended: 1, summary: 's' } },
    }),
    expect: 'has a recommended 1 below its floor of 2',
  },
  {
    name: 'a combination outside the cell table (stopped at the close)',
    decl: closeInsertDecl({ action: 'block' }),
    expect: 'is not a cell this core serves',
  },
  {
    name: 'only half of timing and action given (a declaration with commands needs both)',
    decl: closeInsertDecl({
      action: undefined,
      enable_knob: undefined,
      knobs: undefined,
      commands: { word: { summary: 's' } },
    }),
    expect: 'timing and action travel together',
  },
  {
    name: 'timing without action (no command exemption, and the absent action is named as it is)',
    decl: closeInsertDecl({ action: undefined }),
    expect: 'action null is not one of',
  },
  {
    name: 'enable_knob names an undeclared knob',
    decl: closeInsertDecl({ enable_knob: 'missing_switch' }),
    expect: 'does not declare as a knob',
  },
  {
    name: 'enable_knob is not a switch',
    decl: closeInsertDecl({
      enable_knob: 'plugin_word',
      knobs: {
        plugin_word: { kind: 'word', values: ['a', 'b'], default: 'a', summary: 's' },
      },
    }),
    expect: 'only a switch names on/off',
  },
  {
    name: 'the declared name does not match the folder',
    decl: closeInsertDecl({ name: 'other' }),
    expect: 'declares the name "other"',
  },
  {
    name: 'files point outside the folder',
    decl: closeInsertDecl({ files: ['../escape.mjs'] }),
    expect: 'not inside its own folder',
  },
  {
    name: 'files is not a list',
    decl: closeInsertDecl({ files: 'tools.mjs' }),
    expect: 'files must be a list',
  },
  {
    name: 'a reading source that is neither the core nor a claim of its own',
    decl: closeInsertDecl({
      readings: { test_seconds: { source: 'nowhere', ask: 'how long' } },
    }),
    expect: 'which is neither one of',
  },
  {
    name: 'a metric names a reading the plugin does not declare',
    decl: closeInsertDecl({
      metrics: { test_seconds: { line: 'plugin_on', tag: 't:t', method: 'm' } },
    }),
    expect: 'names a reading the plugin does not declare',
  },
  {
    name: 'a metric is judged against an undeclared line',
    decl: closeInsertDecl({
      readings: { test_seconds: { source: 'ticket', ask: 'how long' } },
      metrics: { test_seconds: { line: 'nope', tag: 't:t', method: 'm' } },
    }),
    expect: 'does not declare as a knob',
  },
  {
    name: 'claiming a source the core ships with',
    decl: closeInsertDecl({ sources: { ticket: { by: 'compute' } } }),
    expect: 'cannot be claimed',
  },
  {
    name: 'a claimed source with no function name for the arithmetic',
    decl: closeInsertDecl({ sources: { pool: {} } }),
    expect: 'needs a by',
  },
  {
    name: 'the command word is not one word',
    decl: closeInsertDecl({
      timing: undefined,
      action: undefined,
      enable_knob: undefined,
      knobs: undefined,
      commands: { 'two words': { summary: 's' } },
    }),
    expect: 'is not a word',
  },
  {
    name: 'the command has no one-line summary',
    decl: closeInsertDecl({
      timing: undefined,
      action: undefined,
      enable_knob: undefined,
      knobs: undefined,
      commands: { word: {} },
    }),
    expect: 'needs a summary',
  },
  {
    name: 'keep_name is not a boolean',
    decl: closeInsertDecl({
      timing: undefined,
      action: undefined,
      enable_knob: undefined,
      knobs: undefined,
      commands: { word: { summary: 's', keep_name: 'yes' } },
    }),
    expect: 'takes keep_name as true or false',
  },
  {
    name: 'a merge strategy the driver does not implement (the cell stops at declaration time)',
    decl: closeInsertDecl({ merge: { strategy: 'three-way-lines' } }),
    expect: 'merge strategy "three-way-lines"',
  },
  {
    name: 'a merge cell that names no strategy',
    decl: closeInsertDecl({ merge: {} }),
    expect: 'merge names no strategy',
  },
  {
    name: 'a merge cell that is not an object',
    decl: closeInsertDecl({ merge: 'by-entry' }),
    expect: 'merge must be an object',
  },
  {
    name: 'unknown key inside the merge cell',
    decl: closeInsertDecl({ merge: { strategy: 'by-entry', on_conflict: 'theirs' } }),
    expect: 'unknown key(s) "on_conflict"',
  },
  {
    name: 'requires is not a list of names',
    decl: closeInsertDecl({ requires: 'code' }),
    expect: 'requires must be a non-empty list of plugin names',
  },
  {
    name: 'requires holding an empty word',
    decl: closeInsertDecl({ requires: ['code', ''] }),
    expect: 'requires must be a non-empty list of plugin names',
  },
  {
    name: 'requires naming itself (the dependency could never hold)',
    decl: closeInsertDecl({ requires: ['probe'] }),
    expect: 'requires names itself',
  },
  {
    name: 'guides is not a table of guide cells',
    decl: closeInsertDecl({ guides: 'docs' }),
    expect: 'guides must be a table of guide cells',
  },
  {
    name: 'a guide cell with an unknown key',
    decl: closeInsertDecl({ guides: { intro: { path: 'docs/intro.md', alias: 'x' } } }),
    expect: 'unknown key(s) "alias"',
  },
  {
    name: 'a guide cell that states no path',
    decl: closeInsertDecl({ guides: { intro: { summary: 'the intro' } } }),
    expect: 'needs a path',
  },
  {
    name: 'a guide path that leaves its own folder',
    decl: closeInsertDecl({ guides: { intro: { path: '../escape.md' } } }),
    expect: 'takes its path inside its own folder',
  },
  {
    name: 'a guide when_knob that is not one knob name',
    decl: closeInsertDecl({ guides: { intro: { path: 'docs/intro.md', when_knob: 'two words' } } }),
    expect: 'takes when_knob as the name of one knob',
  },
  {
    name: 'a guide summary that states no line',
    decl: closeInsertDecl({ guides: { intro: { path: 'docs/intro.md', summary: '   ' } } }),
    expect: 'takes summary as one line',
  },
];

async function folderOf(lab: PluginLab, name: string, decl: unknown, files: Record<string, string>, omitImpl: boolean) {
  const all: Record<string, string> = omitImpl ? {} : { 'impl.mjs': IMPL };
  for (const [rel, content] of Object.entries(files)) all[rel] = content;
  lab.plugin(name, decl, all);
  const scan = await loadPlugins(join(lab.root, 'plugins'));
  return scan.folders.find((folder) => folder.name === name)!;
}

describe('closed-set declaration checks: each class turns red', () => {
  it.each(CASES.filter((c) => c.expect !== ''))('%s', async (c) => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const folder = await folderOf(lab, 'probe', c.decl, c.files ?? {}, c.omitImpl === true);
      // doctor's full reading of one folder (declaration problems plus whether the implementation and the listed files are there).
      const problems = folderProblems(folder);
      expect(problems.join('\n')).toContain(c.expect);
      expect(usable(folder)).toBe(false);
    } finally {
      lab.cleanup();
    }
  });

  it('a legal declaration has no problems and is usable', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const folder = await folderOf(lab, 'probe', closeInsertDecl(), {}, false);
      expect(folderProblems(folder)).toEqual([]);
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);

      // A declaration that carries guides beside everything else is legal too: the shape is all this
      // gate asks, while the files on disk are `folderProblems`' question — with one fallback language
      // on disk the folder is usable (plugin-guides.test.ts locks both sides of that gate).
      const withGuides = await folderOf(
        lab,
        'probe2',
        closeInsertDecl({ guides: { intro: { path: 'docs/{lang}/intro.md', when_knob: 'plugin_on', summary: 'the intro' } } }),
        { 'docs/zh/intro.md': '# intro\n' },
        false,
      );
      expect(declarationProblems(withGuides)).toEqual([]);
      expect(usable(withGuides)).toBe(true);
    } finally {
      lab.cleanup();
    }
  });

  it('a merge strategy the driver implements is legal, and a strategy it does not names the ones it does', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const folder = await folderOf(
        lab,
        'probe',
        closeInsertDecl({ merge: { strategy: 'by-entry' } }),
        {},
        false,
      );
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);

      const refused = await folderOf(
        lab,
        'probe',
        closeInsertDecl({ merge: { strategy: 'three-way-lines' } }),
        {},
        false,
      );
      // The line a person who wrote a rule the driver does not have needs: what is missing, and what is there.
      expect(declarationProblems(refused).join('\n')).toContain(
        'merge strategy "three-way-lines": the driver does not implement that rule yet',
      );
      expect(declarationProblems(refused).join('\n')).toContain('[by-entry]');
    } finally {
      lab.cleanup();
    }
  });

  it('a declaration with commands and no timing is legal (a command is not a timing and takes no cell)', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const decl = {
        summary: 'commands only',
        commands: { word: { summary: 'the word' } },
      };
      const folder = await folderOf(lab, 'probe', decl, {}, false);
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);
    } finally {
      lab.cleanup();
    }
  });

  it('a declaration with only knobs is legal (a kit plugin occupies no timing and claims no command)', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const decl = {
        summary: 'a kit of knobs',
        enable_knob: 'kit_on',
        knobs: {
          kit_on: { kind: 'switch', default: 'on', summary: 'whether the kit is on' },
          kit_tier: { kind: 'word', values: ['full', 'minimal'], default: 'full', summary: 'the tier' },
        },
      };
      const folder = await folderOf(lab, 'probe', decl, {}, false);
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);
    } finally {
      lab.cleanup();
    }
  });

  it('a declaration that states requires is legal, whether or not the named parent is installed (absence is the gate\'s question)', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const folder = await folderOf(lab, 'probe', closeInsertDecl({ requires: ['kit'] }), {}, false);
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);
    } finally {
      lab.cleanup();
    }
  });

  it('a knob stating `default: null` is legal, and the merged spec keeps "no factory value" exactly as before', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const decl = closeInsertDecl({
        knobs: { plugin_on: { kind: 'switch', default: null, summary: 'no factory value at all' } },
      });
      const folder = await folderOf(lab, 'probe', decl, {}, false);
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);
      const specs = declaredKnobSpecs([folder]);
      expect(specs['plugin_on']?.default).toBeNull();
    } finally {
      lab.cleanup();
    }
  });

  it('a knob cell that states no default: the whole plugin is unusable, and the cell enters no spec list', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const decl = closeInsertDecl({
        knobs: { plugin_on: { kind: 'switch', summary: 's' } },
      });
      const folder = await folderOf(lab, 'probe', decl, {}, false);
      const sentence = declarationProblems(folder).join('\n');
      // The line names the plugin, the knob, and what follows from the missing key.
      expect(sentence).toContain('plugin "probe"');
      expect(sentence).toContain('knob "plugin_on"');
      expect(sentence).toContain('no default');
      expect(usable(folder)).toBe(false);
      expect(Object.hasOwn(declaredKnobSpecs([folder]), 'plugin_on')).toBe(false);
    } finally {
      lab.cleanup();
    }
  });

  it('a knob may state a recommended value: it rides the merged spec, and only a value of its own kind folds', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      const decl = closeInsertDecl({
        knobs: {
          plugin_on: { kind: 'switch', default: 'on', recommended: 'off', summary: 's' },
          plugin_count: { kind: 'count', default: 1, recommended: 3, summary: 's' },
          plugin_plain: { kind: 'number', default: null, summary: 'no recommendation stated' },
        },
      });
      const folder = await folderOf(lab, 'probe', decl, {}, false);
      expect(declarationProblems(folder)).toEqual([]);
      expect(usable(folder)).toBe(true);
      const specs = declaredKnobSpecs([folder]);
      expect(specs['plugin_on']?.recommended).toBe('off');
      expect(specs['plugin_count']?.recommended).toBe(3);
      expect(specs['plugin_plain']?.recommended).toBeUndefined();

      // The recommended cell is metadata, never a value in force: a stated one the knob could not
      // take is a declaration problem (the whole plugin takes no part until it is fixed), while the
      // knob itself keeps out of no list — only the broken recommendation is not carried.
      const broken = closeInsertDecl({
        knobs: { plugin_on: { kind: 'switch', default: 'on', recommended: 1, summary: 's' } },
      });
      const badFolder = await folderOf(lab, 'probe2', broken, {}, false);
      const sentence = declarationProblems(badFolder).join('\n');
      expect(sentence).toContain('plugin "probe2"');
      expect(sentence).toContain('knob "plugin_on"');
      expect(sentence).toContain('has a recommended that is not a switch');
      expect(usable(badFolder)).toBe(false);
      expect(declaredKnobSpecs([badFolder])['plugin_on']?.recommended).toBeUndefined();
    } finally {
      lab.cleanup();
    }
  });

  it('an unreadable declaration (not an object) is one problem line too, and nothing throws', async () => {
    const lab = makeLab('superworker-plugin-declare-');
    try {
      lab.plugin('broken', 'not json at all', { 'impl.mjs': IMPL });
      const scan = await loadPlugins(join(lab.root, 'plugins'));
      const folder = scan.folders.find((f) => f.name === 'broken')!;
      expect(folder.decl).toBeNull();
      expect(folder.problems.join('\n')).toContain('could not be read');
      expect(scan.problems).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });
});
