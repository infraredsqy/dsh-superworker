import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The surface under test is the plugin folder's own implementation (the very files the host loads
// by path) plus the worker fixture that runs it in a second process.
import { pluginBase } from '../src/plugins/base';
import { withPoolLock, poolLockPath } from '../plugins/issue/tools/storage.mjs';
import { makeTempRoots } from './helpers/temp-roots';
import { SLOW, SLOW_IT_TIMEOUT } from './helpers/slow';
import { startXprocWorker, tempResidueNames } from './helpers/xproc-worker';

/**
 * The pool's one-writer rule **across processes**, and its recovery from a holder that died.
 *
 * The in-process queue is `plugin-issue-pool-lock.test.ts`; this file pins the other half: two
 * processes each adding one issue must both be in the pool. The overlap is brought about for real
 * — a worker takes the lock, snapshots the pool, announces `HELD`, and only writes after a pause;
 * the second process starts during that pause. Without the lock file the second write lands inside
 * the window and the first snapshot puts it back out; with it, the second process waits. The same
 * pause is opened from **both** sides in the second case, so neither the test's start order nor a
 * lucky scheduling gap can stand in for the lock.
 *
 * The crash case is the residue half of the same contract: a worker that dies mid-write leaves a
 * temporary file and the lock file behind, the pool itself is untouched, and — once the lock file
 * is cleared, the one recovery step the lock error's own sentence describes — the next process
 * writes normally, without the residue disturbing read or write.
 */

const roots = makeTempRoots();

let root: string;

beforeEach(() => {
  root = roots.make('superworker-issue-xproc-');
});

afterEach(() => {
  roots.cleanup();
  root = undefined!;
});

const POOL = (): string => join(root, '.superworker', 'issues', 'issues.json');

/** The ids in the pool as it stands on disk, sorted. */
function pooledIds(): string[] {
  const data = JSON.parse(readFileSync(POOL(), 'utf8')) as { issues: Record<string, unknown> };
  return Object.keys(data.issues).sort();
}

/** The pool directory's leftover temporary files (the writer's own naming shape). */
function tempResidues(): string[] {
  return tempResidueNames(join(root, '.superworker', 'issues'));
}

const workerPath = fileURLToPath(new URL('./fixtures/pool-worker.mjs', import.meta.url));

const startWorker = (args: string[]) => startXprocWorker(workerPath, ['issue', ...args]);

describe.skipIf(!SLOW)('two processes writing one pool', () => {
  it('a write held through its read → write window makes the other process wait: both issues are in the pool', async () => {
    const holder = startWorker(['slow', root, 'slow', '600']);
    await holder.whenOutput('HELD');
    const contender = startWorker(['add', root, 'fast']);
    const [held, added] = await Promise.all([holder.done, contender.done]);
    expect(held.code).toBe(0);
    expect(added.code).toBe(0);
    // A loss here would be silent: both commands report success either way; the pool is the witness.
    expect(pooledIds()).toEqual(['fast', 'slow']);
    // The lock is released when the last writer is done, not left behind for the next run.
    expect(existsSync(poolLockPath(root, pluginBase()))).toBe(false);
  }, SLOW_IT_TIMEOUT);

  it('two processes each adding one issue at the same time: both land', async () => {
    // Both sides run the slow writer, so the overlap happens from both sides: snapshot, pause,
    // write. Without the lock both snapshots are empty and the later write erases the earlier; with
    // it one waits and both survive. Both workers start before either handshake is awaited, so the
    // test's own ordering does not serialize them.
    const first = startWorker(['slow', root, 'first', '900']);
    const second = startWorker(['slow', root, 'second', '900']);
    await Promise.all([first.whenOutput('HELD'), second.whenOutput('HELD')]);
    const [one, two] = await Promise.all([first.done, second.done]);
    expect(one.code).toBe(0);
    expect(two.code).toBe(0);
    // Neither side is told about a loss; the pool is the only witness.
    expect(pooledIds()).toEqual(['first', 'second']);
    expect(existsSync(poolLockPath(root, pluginBase()))).toBe(false);
  }, SLOW_IT_TIMEOUT);
});

describe.skipIf(!SLOW)('a holder that died mid-write: the residue is recoverable', () => {
  it('the temp file and the lock file are left behind, the pool is untouched, and the next write is normal once the lock is cleared', async () => {
    // The crash: lock taken, pool read, a temp file on disk, then a hard exit — nothing renamed,
    // the lock never released. Exit code 1 is the worker's own.
    const crasher = startWorker(['crash', root, 'ghost']);
    const crashed = await crasher.done;
    expect(crashed.code).toBe(1);
    // What a dead holder leaves: its temp file, its lock file — and no pool file (the temp was
    // never renamed onto it).
    expect(tempResidues()).toHaveLength(1);
    expect(existsSync(poolLockPath(root, pluginBase()))).toBe(true);
    expect(existsSync(POOL())).toBe(false);

    // The one recovery step the lock error's sentence describes: a person deletes the lock path.
    // The residue temp stays — clearing it is nobody's urgent business, and the next write must
    // not need it gone.
    unlinkSync(poolLockPath(root, pluginBase()));

    const adder = startWorker(['add', root, 'recovered']);
    const added = await adder.done;
    expect(added.code).toBe(0);
    expect(pooledIds()).toEqual(['recovered']);
  }, SLOW_IT_TIMEOUT);
});

describe("the pool's lock is its own file", () => {
  it('a write holds `<root>/.superworker/meta/issues.lock` and never the record tree\'s `ledger.lock`', async () => {
    const ledgerLock = join(root, '.superworker', 'meta', 'ledger.lock');
    const seen: boolean[] = [];
    await withPoolLock(root, async () => {
      seen.push(existsSync(poolLockPath(root, pluginBase())), existsSync(ledgerLock));
    }, pluginBase());
    expect(seen).toEqual([true, false]);
    expect(existsSync(poolLockPath(root, pluginBase()))).toBe(false);
  });
});
