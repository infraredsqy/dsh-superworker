import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The surface under test is this plugin folder's own implementation (the very files the host loads
// by path), plus the one entry the pool's read-modify-write goes through. The record base the plugin
// takes its mechanics from is handed in the way the host hands it in.
import { pluginBase } from '../src/plugins/base';
import { main as spark } from '../plugins/spark/tools/commands.mjs';
import { sparksLockPath, withSparksLock } from '../plugins/spark/tools/storage.mjs';

/**
 * The spark pool's one-writer rule inside one process.
 *
 * One process runs commands side by side; when two of them take their snapshot of the pool before
 * either write landed, the pool comes back without one of the two sparks and nobody is told. The
 * overlap is brought about for real below: the first write misses its rename once, which sends it
 * back for the retry the atomic write already backs off from — while it waits, the second command
 * runs all the way through unless something holds the pool's lock for it.
 *
 * The "rename blocked" step is forced through a module double: everything but `rename` of the record
 * base's own landing (`node:fs/promises`, the engine's `src/jsonio.ts`) is the real implementation.
 */

const renameProbe = vi.hoisted(() => ({ failRemaining: 0 }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rename: (from: unknown, to: unknown) => {
      if (renameProbe.failRemaining > 0) {
        renameProbe.failRemaining -= 1;
        const error = new Error('rename blocked (test double)') as { code?: string };
        error.code = 'EPERM';
        return Promise.reject(error);
      }
      return actual.rename(from as string, to as string);
    },
  };
});

let root: string;
let base: ReturnType<typeof pluginBase>;

const POOL = (): string => join(root, '.superworker', 'sparks.json');

/** The ids in the pool as it stands on disk, sorted. */
function parkedIds(): string[] {
  const data = JSON.parse(readFileSync(POOL(), 'utf8')) as { sparks: Record<string, unknown> };
  return Object.keys(data.sparks).sort();
}

async function run(argv: string[]): Promise<string> {
  const main = spark as (argv: string[], ctx: { root: string; base: typeof base }) => Promise<unknown>;
  return String(await main(argv, { root, base }));
}

/** The id one `Spark created:` answer names. */
function idOf(answer: string): string {
  const at = answer.indexOf('Spark created: ');
  if (at < 0) throw new Error(`no created id in: ${answer}`);
  return answer.slice(at + 'Spark created: '.length).trim();
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-spark-lock-'));
  base = pluginBase();
  renameProbe.failRemaining = 0;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('two writes at once', () => {
  it('a write that lost its rename once cannot drop the write that ran in the meantime: both sparks are parked', async () => {
    renameProbe.failRemaining = 1;
    const first = run(['add', 'first idea']);
    const second = run(['add', 'second idea']);
    const answers = await Promise.all([first, second]);
    // The double ate the missed rename: had it not been hit, neither write would have looked at a
    // snapshot the other one had already replaced, and this test would pass without the lock.
    expect(renameProbe.failRemaining).toBe(0);
    // A loss here would be silent: both commands report success either way, the pool is the witness.
    expect(parkedIds()).toEqual([idOf(answers[0]!), idOf(answers[1]!)].sort());
  });

  it('every mutating verb goes through the same lock: a write waits for the one in front of it', async () => {
    const become = idOf(await run(['add', 'becomes a node']));
    const aside = idOf(await run(['add', 'set aside']));
    // The same overlap as above, between two different verbs: the promote is held back by a missed
    // rename, and the drop running in the meantime must not land on a snapshot that lacks it.
    renameProbe.failRemaining = 1;
    const promoted = run(['promote', become, '--node', 'node-1']);
    const dropped = run(['drop', aside]);
    await Promise.all([promoted, dropped]);
    expect(renameProbe.failRemaining).toBe(0);
    const stored = (JSON.parse(readFileSync(POOL(), 'utf8')) as {
      sparks: Record<string, { status: string; promoted_to: string | null }>;
    }).sparks;
    // Both landed, each on its own record: the promote's association and the drop's state are both
    // on disk, so the second body read what the first one wrote.
    expect(stored[become]!.status).toBe('promoted');
    expect(stored[become]!.promoted_to).toBe('node-1');
    expect(stored[aside]!.status).toBe('dropped');
  });
});

describe('the writers queue, the readers do not', () => {
  it('a write started while the lock is held waits for it, while the reading verb answers right away', async () => {
    let release!: () => void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let entered!: () => void;
    const inside = new Promise<void>((done) => {
      entered = done;
    });
    const holding = withSparksLock(root, async () => {
      entered();
      await held;
    }, base);
    await inside;

    const adding = run(['add', 'queued idea']);
    await Promise.resolve();
    await Promise.resolve();
    // The write has not started: it is behind the held body, and nothing has landed yet.
    expect(existsSync(POOL())).toBe(false);

    // The reader's answer is computed when it is called: had it queued behind the held body as well,
    // it would have answered after the write landed and seen the new spark.
    const reading = run(['list', '--json']);
    release();
    const [, answer] = await Promise.all([holding, adding]);
    expect(JSON.parse(String(await reading))).toEqual([]);
    expect(parkedIds()).toEqual([idOf(String(answer))]);
  });
});

describe("the pool's lock is its own file", () => {
  it('a write holds `<root>/.superworker/meta/sparks.lock` and no other record lock', () => {
    const ledgerLock = join(root, '.superworker', 'meta', 'ledger.lock');
    const issuesLock = join(root, '.superworker', 'meta', 'issues.lock');
    const seen: boolean[] = [];
    return withSparksLock(root, async () => {
      seen.push(existsSync(sparksLockPath(root, base)), existsSync(ledgerLock), existsSync(issuesLock));
    }, base).then(() => {
      expect(seen).toEqual([true, false, false]);
      expect(existsSync(sparksLockPath(root, base))).toBe(false);
    });
  });
});
