import { describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Markdown links inside the bundled plugins' skills. A skill's pages may only point at files the
 * skill tree itself carries: a plugin installs and removes by folder, so when only one plugin is
 * installed its skills sit alone on a bare skills root and nothing outside the tree is there to
 * read. Both shapes are pinned here — the repo tree, and the same tree copied to a bare root.
 */

const pluginsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../plugins');

const LINK_PATTERN = /\[[^\]]*\]\(([^)\s]+)\)/g;

/**
 * The links that dangle on purpose until the manual pass rewrites the sheets' copy: the code kit's
 * `code.md` and `doc-sync.md` moved back to the declaring plugin's own `docs/` (declared through
 * plugin.json `guides` and handed out by `config describe`), while the two skill sheets still name
 * the old in-tree paths. Keyed by the file's path inside its own `skills/` tree, so the repo tree
 * and the bare-root copy answer under the same key.
 */
const TRANSITIONAL_LINKS: Readonly<Record<string, ReadonlySet<string>>> = {
  'zh/sw-conduct/SKILL.md': new Set(['docs/code.md']),
  'en/sw-conduct/SKILL.md': new Set(['docs/code.md']),
  'zh/sw-route/SKILL.md': new Set(['../sw-conduct/docs/code.md', '../sw-conduct/docs/doc-sync.md']),
  'en/sw-route/SKILL.md': new Set(['../sw-conduct/docs/code.md', '../sw-conduct/docs/doc-sync.md']),
};

/** The file's key in the transitional table: its path after the nearest `skills/` segment. */
function skillRelativeFile(file: string, root: string): string {
  const rel = relative(root, file).replaceAll('\\', '/');
  const at = rel.indexOf('skills/');
  return at >= 0 ? rel.slice(at + 'skills/'.length) : rel;
}

function* markdownFiles(root: string): Generator<string> {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) yield* markdownFiles(path);
    else if (entry.isFile() && entry.name.endsWith('.md')) yield path;
  }
}

/** Every relative link target in the tree's .md files that does not resolve to an existing file, the transitional ones set aside. */
function brokenRelativeLinks(skillsRoot: string): string[] {
  const broken: string[] = [];
  for (const file of markdownFiles(skillsRoot)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(LINK_PATTERN)) {
      const target = match[1] ?? '';
      const path = target.split('#')[0] ?? '';
      // Pure anchors, other schemes (https:, mailto:, …) and absolute paths are outside this invariant.
      if (path === '' || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/')) continue;
      if (TRANSITIONAL_LINKS[skillRelativeFile(file, skillsRoot)]?.has(path)) continue;
      if (!existsSync(join(dirname(file), path))) {
        broken.push(`${relative(skillsRoot, file).replaceAll('\\', '/')} -> ${target}`);
      }
    }
  }
  return broken;
}

describe('bundled plugins carry every file their skills link to', () => {
  it('every relative link in a plugin skills tree resolves to a file in the repo tree', () => {
    expect(brokenRelativeLinks(pluginsRoot)).toEqual([]);
  });

  it('the skills trees keep resolving when moved to a bare skills root, the shape they install as', () => {
    const bare = mkdtempSync(join(tmpdir(), 'sw-skill-links-'));
    try {
      for (const plugin of readdirSync(pluginsRoot)) {
        const skills = join(pluginsRoot, plugin, 'skills');
        if (!statSync(skills, { throwIfNoEntry: false })?.isDirectory()) continue;
        cpSync(skills, join(bare, plugin, 'skills'), { recursive: true });
      }
      expect(brokenRelativeLinks(bare)).toEqual([]);
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});
