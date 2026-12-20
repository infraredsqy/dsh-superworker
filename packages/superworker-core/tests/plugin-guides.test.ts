import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { declarationProblems } from '../src/plugins/declare';
import { verifyPlugins } from '../src/plugins/doctor';
import { guideLanguages, guideRelativeCandidates, resolveGuidePath } from '../src/plugins/guides';
import { folderProblems, usable } from '../src/plugins/registry';
import { loadPlugins } from '../src/plugins/scan';
import { guidesOf } from '../src/plugins/tables';
import { closeInsertDecl, makeLab, type PluginLab } from './helpers/plugin-lab';

/**
 * Declared guides: the shape the declaration gate asks, the file-on-disk finding (`folderProblems`
 * names it — a `{lang}` path counts as there when any fallback language's file is — doctor reports
 * the sentence and usability gates on it like on any other missing file), and the one resolution
 * every reader shares — wanted language first, then the shipped fallbacks.
 */

const IMPL = 'export function offer() { return null; }\n';

/** Every lab a case builds is remembered here and taken away together: a case that trials two or
 * three plugin folders in one go must not leave the middle benches behind. */
const labs: PluginLab[] = [];

afterEach(() => {
  for (const lab of labs.splice(0)) lab.cleanup();
});

/** One trial bench, registered for the cleanup. */
function newLab(): PluginLab {
  const lab = makeLab('superworker-plugin-guides-');
  labs.push(lab);
  return lab;
}

async function folderNamed(lab: PluginLab, name: string) {
  const scan = await loadPlugins(join(lab.root, 'plugins'));
  return scan.folders.find((folder) => folder.name === name)!;
}

/** A guide-carrying plugin folder: `docs` maps the files to lay beside the declaration. */
async function guidePlugin(docs: Record<string, string>) {
  const lab = newLab();
  lab.plugin(
    'probe',
    closeInsertDecl({ guides: { intro: { path: 'docs/{lang}/intro.md', summary: 'the intro' } } }),
    { 'impl.mjs': IMPL, ...docs },
  );
  return folderNamed(lab, 'probe');
}

describe('guide cells pass the declaration gate by shape alone', () => {
  it('a well-shaped guide cell is no declaration problem, wherever the files stand', async () => {
    const folder = await guidePlugin({});
    expect(declarationProblems(folder)).toEqual([]);
  });

  it('a reader the vocabulary does not carry is a declaration problem, and an absent reader reads as main', async () => {
    const lab = newLab();
    lab.plugin(
      'probe',
      closeInsertDecl({
        guides: {
          intro: { path: 'docs/{lang}/intro.md', reader: 'everyone' },
          roster: { path: 'docs/{lang}/intro.md' },
        },
      }),
      { 'impl.mjs': IMPL, 'docs/zh/intro.md': '# intro\n', 'docs/en/intro.md': '# intro\n' },
    );
    const folder = await folderNamed(lab, 'probe');
    const problems = declarationProblems(folder);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('guide "intro" takes reader as main or subagent');
    // The unnamed half answers for the run that declared it: an absent cell is not a gap.
    expect(guidesOf(folder).find((guide) => guide.key === 'roster')?.reader).toBe('main');
  });

  it('a guide no language carries gates usability, and one fallback language restores it', async () => {
    const missing = await guidePlugin({});
    const sentence = folderProblems(missing).find((line) => line.includes('guide'))!;
    expect(sentence).toContain('guide "intro" names docs/{lang}/intro.md');
    expect(usable(missing)).toBe(false);

    const zhOnly = await guidePlugin({ 'docs/zh/intro.md': '# intro (zh)\n' });
    expect(folderProblems(zhOnly)).toEqual([]);
    expect(usable(zhOnly)).toBe(true);

    const enOnly = await guidePlugin({ 'docs/en/intro.md': '# intro (en)\n' });
    expect(usable(enOnly)).toBe(true);
  });

  it('the doctor names a guide whose file no fallback language carries, with every looked-for path', async () => {
    const folder = await guidePlugin({});
    // One sentence only: the check lives in `folderProblems`, which this walk reads once.
    const sentences = (await verifyPlugins([folder])).filter((line) => line.includes('guide'));
    expect(sentences).toHaveLength(1);
    const [sentence] = sentences;
    expect(sentence).toContain('plugin "probe"');
    expect(sentence).toContain('guide "intro" names docs/{lang}/intro.md');
    expect(sentence).toContain('looked for docs/zh/intro.md, docs/en/intro.md');
  });

  it('one fallback language on disk is enough, in either language', async () => {
    const zhOnly = await guidePlugin({ 'docs/zh/intro.md': '# intro (zh)\n' });
    expect((await verifyPlugins([zhOnly])).filter((line) => line.includes('guide'))).toEqual([]);

    const enOnly = await guidePlugin({ 'docs/en/intro.md': '# intro (en)\n' });
    expect((await verifyPlugins([enOnly])).filter((line) => line.includes('guide'))).toEqual([]);
  });

  it('a guide path without the placeholder is one file, there or not', async () => {
    const lab = newLab();
    lab.plugin(
      'probe',
      closeInsertDecl({ guides: { readme: { path: 'docs/intro.md' } } }),
      { 'impl.mjs': IMPL },
    );
    const missing = await folderNamed(lab, 'probe');
    expect((await verifyPlugins([missing])).find((line) => line.includes('guide'))).toContain(
      'guide "readme" names docs/intro.md, and no language of it is in its folder (looked for docs/intro.md)',
    );

    lab.plugin('probe2', closeInsertDecl({ guides: { readme: { path: 'docs/intro.md' } } }), {
      'impl.mjs': IMPL,
      'docs/intro.md': '# intro\n',
    });
    const present = (await loadPlugins(join(lab.root, 'plugins'))).folders.find((f) => f.name === 'probe2')!;
    expect((await verifyPlugins([present])).filter((line) => line.includes('guide'))).toEqual([]);
  });
});

describe('the one resolution of a declared guide path', () => {
  it('resolves wanted language first, then the shipped fallbacks, without a repeat', async () => {
    expect(guideLanguages('en')).toEqual(['en', 'zh']);
    expect(guideLanguages('zh')).toEqual(['zh', 'en']);
    expect(guideLanguages('fr')).toEqual(['fr', 'zh', 'en']);
    expect(guideLanguages(undefined)).toEqual(['zh', 'en']);
    expect(guideRelativeCandidates('docs/{lang}/intro.md')).toEqual(['docs/zh/intro.md', 'docs/en/intro.md']);
    expect(guideRelativeCandidates('docs/intro.md')).toEqual(['docs/intro.md']);
  });

  it('prefers the wanted language and falls back only when it is not on disk', async () => {
    const folder = await guidePlugin({
      'docs/zh/intro.md': '# intro (zh)\n',
      'docs/en/intro.md': '# intro (en)\n',
    });
    expect(resolveGuidePath(folder.folder, 'docs/{lang}/intro.md', 'zh')).toBe(join(folder.folder, 'docs', 'zh', 'intro.md'));
    expect(resolveGuidePath(folder.folder, 'docs/{lang}/intro.md', 'en')).toBe(join(folder.folder, 'docs', 'en', 'intro.md'));
    // A language the folder does not ship falls through to the fallbacks, wanted first.
    expect(resolveGuidePath(folder.folder, 'docs/{lang}/intro.md', 'fr')).toBe(join(folder.folder, 'docs', 'zh', 'intro.md'));
    // No wanted language: the fallback order answers.
    expect(resolveGuidePath(folder.folder, 'docs/{lang}/intro.md')).toBe(join(folder.folder, 'docs', 'zh', 'intro.md'));
    // A path without the placeholder is one file.
    expect(resolveGuidePath(folder.folder, 'docs/en/intro.md')).toBe(join(folder.folder, 'docs', 'en', 'intro.md'));
    expect(resolveGuidePath(folder.folder, 'docs/fr/intro.md')).toBeUndefined();
  });

  it('the merged guide table keeps declaration order and drops unusable paths', async () => {
    const lab = newLab();
    lab.plugin(
      'probe',
      closeInsertDecl({
        guides: {
          second: { path: 'docs/{lang}/second.md' },
          escape: { path: '../outside.md' },
          first: { path: 'docs/{lang}/first.md', when_knob: 'plugin_on', summary: 'the first' },
        },
      }),
      { 'impl.mjs': IMPL },
    );
    const folder = await folderNamed(lab, 'probe');
    const guides = guidesOf(folder);
    expect(guides.map((guide) => guide.key)).toEqual(['second', 'first']);
    expect(guides[1]).toMatchObject({ path: 'docs/{lang}/first.md', whenKnob: 'plugin_on', summary: 'the first' });
    expect(guides[0]).toMatchObject({ path: 'docs/{lang}/second.md', whenKnob: '', summary: '' });
  });
});
