import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Markdown links inside the bundled plugins' tree. A plugin folder ships whole — shared sheets
 * live beside skills/ inside the plugin, and the plugins travel together under one root — so every
 * relative link must resolve inside the tree itself. Checking both existence and containment inside
 * `pluginsRoot` proves the tree stays self-contained when moved to any bare root.
 */

const pluginsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../plugins');

const LINK_PATTERN = /\[[^\]]*\]\(([^)\s]+)\)/g;

function* markdownFiles(root: string): Generator<string> {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) yield* markdownFiles(path);
    else if (entry.isFile() && entry.name.endsWith('.md')) yield path;
  }
}

/** Every relative link target in the tree's .md files that is broken or escapes `skillsRoot`. */
function relativeLinkIssues(skillsRoot: string): { broken: string[]; escaped: string[] } {
  const broken: string[] = [];
  const escaped: string[] = [];
  for (const file of markdownFiles(skillsRoot)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(LINK_PATTERN)) {
      const target = match[1] ?? '';
      const path = target.split('#')[0] ?? '';
      // Pure anchors, other schemes (https:, mailto:, …) and absolute paths are outside this invariant.
      if (path === '' || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/')) continue;
      const resolved = resolve(dirname(file), path);
      const rel = relative(skillsRoot, resolved);
      if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        escaped.push(`${relative(skillsRoot, file).replaceAll('\\', '/')} -> ${target}`);
      }
      if (!existsSync(resolved)) {
        broken.push(`${relative(skillsRoot, file).replaceAll('\\', '/')} -> ${target}`);
      }
    }
  }
  return { broken, escaped };
}

describe('bundled plugins carry every file their skills link to', () => {
  it('every relative link in a plugin skills tree resolves to a file in the repo tree', () => {
    expect(relativeLinkIssues(pluginsRoot).broken).toEqual([]);
  });

  it('every relative link stays contained inside the plugins root, so moving the tree to a bare root keeps resolving', () => {
    expect(relativeLinkIssues(pluginsRoot).escaped).toEqual([]);
  });
});
