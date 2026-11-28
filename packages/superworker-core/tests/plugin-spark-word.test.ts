import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open, type Pf } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';
import { EOL } from '../plugins/spark/tools/storage.mjs';

/**
 * How one `spark …` line ends, at the words layer: the plugin's word reaches this plugin and nowhere
 * else, and its two endings keep the codes every plugin word uses.
 *
 * A **usage error** — an unknown verb, a value outside the `--status` set, a promotion with no target
 * or with two — carries `code: 2` and prints the usage spelling instead of being folded into
 * `main failed`. Any other failure is about the pool rather than the line (an id that is not there),
 * carries no code, and keeps that fold at `1`. A successful line answers its text and `0`.
 *
 * Engine work lands in a temp project root, with this repo's plugin copied into it as it is.
 */

const REPO_PLUGIN = new URL('../plugins/spark', import.meta.url);

let root: string;
let superworker: Pf;
let io: WordsIO;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'superworker-spark-word-'));
  superworker = open(root);
  await superworker.ledger.init();
  cpSync(REPO_PLUGIN, join(root, 'plugins', 'spark'), { recursive: true });
  io = { root, homeDir: join(root, '_home'), executor: new SimulatedExecutor(), openerAvailable: true };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('how one spark line ends: the line was wrong, or the pool said no', () => {
  it('a successful line answers its text and 0, and the record lands where the plugin owns it', async () => {
    const added = await answer(['spark', 'add', 'a parked idea', '--note', 'why'], io);
    expect(added.code).toBe(0);
    expect(added.stdout).toContain('Spark created: ');
    const id = added.stdout.slice(added.stdout.indexOf('Spark created: ') + 'Spark created: '.length).trim();
    expect(added.stdout).toBe(`Spark created: ${id}${EOL}`);

    const listed = await answer(['spark', 'list'], io);
    expect(listed.code).toBe(0);
    expect(listed.stdout).toContain(`${id}  open  a parked idea`);

    const stored = JSON.parse(readFileSync(join(root, '.superworker', 'sparks.json'), 'utf8')) as {
      sparks: Record<string, { note: string }>;
    };
    expect(stored.sparks[id]!.note).toBe('why');
    // The record this word writes is its own: no node table came into being beside it.
    expect(() => readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')).toThrow();
  });

  it('every user error about the line is the code-2 ending: an unknown verb, a value outside the set, a target missing or doubled', async () => {
    for (const argv of [
      ['spark', 'frobnicate'],
      ['spark', 'list', '--status', 'maybe'],
      ['spark', 'promote', 'ghost'],
      ['spark', 'promote', 'ghost', '--node', 'n1', '--cycle', 'c1'],
    ]) {
      const refused = await answer(argv, io);
      expect(refused.code, argv.join(' ')).toBe(2);
      expect(refused.stdout, argv.join(' ')).toBe('');
      expect(refused.stderr, argv.join(' ')).toContain('usage: spark <verb> [options]');
      expect(refused.stderr, argv.join(' ')).not.toContain('main failed');
    }
  });

  it('a failure about the pool still answers 1 through the `main failed` fold', async () => {
    const refused = await answer(['spark', 'drop', 'ghost'], io);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("plugin 'spark': main failed: spark \"ghost\" not found");
    // The same word through the plugin seam keeps the code the plugin handed back.
    const direct = await superworker.conductor.pluginCommand({ word: 'spark', argv: ['frobnicate'] });
    expect(direct.ran).toBe(false);
    expect(direct.code).toBe(2);
  });

  it('without the plugin installed the word is not in the table at all', async () => {
    rmSync(join(root, 'plugins', 'spark'), { recursive: true, force: true });
    const missing = await answer(['spark', 'list'], io);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('no word `spark` in this table');
  });
});
