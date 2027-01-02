import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { open, type Pf } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';
import { EOL } from '../src/jsonio';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * How one `spark …` line ends, at the words layer: the plugin's word reaches this plugin and nowhere
 * else, and its two endings keep the codes every plugin word uses. A **usage error** — an unknown
 * verb, a value outside the `--status` set, a promotion with no target or with two — carries
 * `code: 2` and prints the usage spelling instead of folding into `main failed`; any other failure
 * is about the pool rather than the line (an id that is not there), carries no code, and keeps that
 * fold at `1`. A successful line answers its text and `0`. Engine work lands in a temp project
 * root, with this repo's plugin copied into it as it is.
 */

const REPO_PLUGIN = new URL('../plugins/spark', import.meta.url);

let pristine: PristineRig;
let sparkPluginsDir: string;
let emptyPluginsDir: string;
let root: string;
let superworker: Pf;
let io: WordsIO;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-spark-word-pristine-');
  sparkPluginsDir = mkdtempSync(join(tmpdir(), 'superworker-spark-only-'));
  cpSync(REPO_PLUGIN, join(sparkPluginsDir, 'spark'), { recursive: true });
  emptyPluginsDir = mkdtempSync(join(tmpdir(), 'superworker-spark-empty-'));
});

beforeEach(() => {
  root = pristine.fresh('superworker-spark-word-');
  superworker = open(root, { pluginsDir: sparkPluginsDir });
  io = {
    root,
    homeDir: join(root, '_home'),
    pluginsDir: sparkPluginsDir,
    executor: new SimulatedExecutor(),
    openerAvailable: true,
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

afterAll(() => {
  rmSync(sparkPluginsDir, { recursive: true, force: true });
  rmSync(emptyPluginsDir, { recursive: true, force: true });
  pristine.cleanup();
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
    const missing = await answer(['spark', 'list'], { ...io, pluginsDir: emptyPluginsDir });
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('no word `spark` in this table');
  });
});

/**
 * The default listing opens on the open sparks: a closed one (`promoted` / `done` / `dropped`) is history,
 * and a pool holding hundreds of closed ones would pour all of it into a caller that only asked
 * what is live. Invariants: the bare listing carries the open rows plus one line naming what it
 * kept back; an explicit `--status` or `--all` has named its view and answers it whole, with no
 * note; the `--json` answer stays a parseable array — the kept-back count lives in the caller's
 * knowledge of the default, not in the payload.
 */
describe('the default listing: open sparks only, the closed ones one line away', () => {
  /** Parks one spark and answers its id (the record itself, through `--json`). */
  async function park(title: string): Promise<string> {
    const added = await answer(['spark', 'add', title, '--json'], io);
    expect(added.code, added.stderr).toBe(0);
    return (JSON.parse(added.stdout) as { id: string }).id;
  }

  it('a bare listing answers the open rows plus one parenthesized line about what it kept back', async () => {
    const live = await park('a live idea');
    const promoted = await park('a taken idea');
    const dropped = await park('a set-aside idea');
    expect((await answer(['spark', 'promote', promoted, '--node', 'n1'], io)).code).toBe(0);
    expect((await answer(['spark', 'drop', dropped], io)).code).toBe(0);

    const listed = await answer(['spark', 'list'], io);
    expect(listed.code).toBe(0);
    expect(listed.stderr).toBe('');
    expect(listed.stdout).toContain(`${live}  open  a live idea`);
    expect(listed.stdout).not.toContain('a taken idea');
    expect(listed.stdout).not.toContain('a set-aside idea');
    expect(listed.stdout).toContain(
      '(hidden 2 closed spark(s): 1 promoted, 1 dropped; pass --all or --status promoted / done / dropped to see them)',
    );
  });

  it('a spelled `--status` or `--all` has named its view: the whole view, and no kept-back note', async () => {
    const promoted = await park('a taken idea');
    const dropped = await park('a set-aside idea');
    await answer(['spark', 'promote', promoted, '--node', 'n1'], io);
    await answer(['spark', 'drop', dropped], io);

    for (const [argv, seen, absent] of [
      [['spark', 'list', '--status', 'dropped'], [`  dropped  a set-aside idea`], ['a taken idea', 'hidden']],
      [['spark', 'list', '--status', 'promoted'], [`  promoted  a taken idea  -> n1`], ['a set-aside idea', 'hidden']],
      [['spark', 'list', '--all'], ['a taken idea', 'a set-aside idea'], ['hidden']],
    ] as const) {
      const listed = await answer([...argv], io);
      expect(listed.code, argv.join(' ')).toBe(0);
      for (const wanted of seen) expect(listed.stdout, argv.join(' ')).toContain(wanted);
      for (const unwanted of absent) expect(listed.stdout, argv.join(' ')).not.toContain(unwanted);
    }
  });

  it('the `--json` answer stays a pure array of the default view: no prose in the parseable contract', async () => {
    const live = await park('a live idea');
    const dropped = await park('a set-aside idea');
    await answer(['spark', 'drop', dropped], io);

    const listed = await answer(['spark', 'list', '--json'], io);
    expect(listed.code).toBe(0);
    const rows = JSON.parse(listed.stdout) as { id: string; status: string }[];
    expect(rows.map((row) => row.id)).toEqual([live]);
    expect(listed.stdout).not.toContain('hidden');
  });

  it('an empty default view still says what is behind it; a truly empty pool says nothing is parked', async () => {
    const empty = await answer(['spark', 'list'], io);
    expect(empty.stdout).toBe(`No sparks.${EOL}`);

    const only = await park('a set-aside idea');
    await answer(['spark', 'drop', only], io);
    const closed = await answer(['spark', 'list'], io);
    expect(closed.code).toBe(0);
    expect(closed.stdout).toBe(
      `No open sparks.${EOL}`
        + '(hidden 1 closed spark(s): 1 dropped; pass --all or --status promoted / done / dropped to see them)'
        + `${EOL}`,
    );
    // The same line through `--status` answers the row itself: the caller has said which view it wants.
    const named = await answer(['spark', 'list', '--status', 'dropped'], io);
    expect(named.stdout).toContain(`${only}  dropped  a set-aside idea`);
    expect(named.stdout).not.toContain('hidden');
  });
});
