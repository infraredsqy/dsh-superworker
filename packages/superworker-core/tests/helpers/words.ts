import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'vitest';
import { answer } from '../../src/words/router';
import type { WordsIO } from '../../src/words/types';

/**
 * The words layer's staging: a temp project root, the IO pointed at it with the home walled inside,
 * and the two moves every words-layer case opens with — the call that must exit 0, and the id one
 * `Node created:` receipt line names.
 */

/** One words-layer project: a temp root plus the IO pointed at it (`extra` carries the seams past the defaults). */
export function makeWordsProject(prefix: string, extra: Partial<WordsIO> = {}): { root: string; io: WordsIO } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const io: WordsIO = { root, homeDir: join(root, '_home'), ...extra };
  return { root, io };
}

/** One words call that must exit 0: its stdout comes back, and a failure names the command and its stderr on the spot. */
export async function expectOkCall(io: WordsIO, argv: readonly string[]): Promise<string> {
  const res = await answer(argv, io);
  expect(res.code, `command ${argv.join(' ')} failed: ${res.stderr}`).toBe(0);
  return res.stdout;
}

/** The node id one `Node created:` receipt line names. */
export function idOn(line: string): string {
  const match = line.match(/^Node created: (\S+)/u);
  if (match === null) throw new Error(`expected Node created line, got: ${line}`);
  return match[1]!;
}
