import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Declared byte-copies between the bundled plugins' skills trees. The issue plugin's repair skill
 * mirrors the pipeline skill's subagent prompt pages (`fix.md` / `review.md`); a copy that drifts
 * splits the two wordings agents actually read. Each pair is compared by SHA-256, not by text.
 */

const pluginsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../plugins');

const COPIES = [
  ['zh', 'subagent-prompts/fix.md'],
  ['en', 'subagent-prompts/fix.md'],
  ['zh', 'subagent-prompts/review.md'],
  ['en', 'subagent-prompts/review.md'],
] as const;

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(join(pluginsRoot, path))).digest('hex');
}

describe('declared byte-copies between skill trees stay aligned', () => {
  for (const [lang, page] of COPIES) {
    it(`sw-issue-repair ${lang} ${page} is a byte copy of sw-conduct's`, () => {
      const conduct = sha256(`pipeline/skills/${lang}/sw-conduct/${page}`);
      const issue = sha256(`issue/skills/${lang}/sw-issue-repair/${page}`);
      expect(issue).toBe(conduct);
    });
  }
});
