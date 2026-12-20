import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The surface under test is the plugin folder's own implementation (the files the host loads by
// path), plus the worker fixture that runs it in a second process; the record base is handed in
// the way the host hands it in.
import { pluginBase } from '../src/plugins/base';
import { sparksLockPath } from '../plugins/spark/tools/storage.mjs';
import { makeTempRoots } from './helpers/temp-roots';
import { SLOW, SLOW_IT_TIMEOUT } from './helpers/slow';
import { startXprocWorker, tempResidueNames } from './helpers/xproc-worker';

/**
 * The spark pool's one-writer rule **across processes**, and its recovery from a holder that died.
 *
 * The in-process queue is `plugin-spark-ledger-lock.test.ts`; this file pins the other half: two
 * processes each parking one spark must both land in the pool. The overlap is real — a worker takes
 * the lock, snapshots the pool, announces `HELD`, and only writes after a pause; the second process
 * starts during that pause. Without the lock file the second write lands inside the window and the
 * first snapshot puts it back out; with it, the second process waits. The same pause is opened from
 * **both** sides in the second case, so neither start order nor a lucky scheduling gap stands in
 * for the lock. The crash case is the residue half of the same contract: a worker that dies
 * mid-write leaves a temporary file and the lock file behind, the pool untouched — and once the
 * lock file is cleared, the one recovery step the lock error's sentence describes, the next process
 * writes normally.
 */

const roots = makeTempRoots();

let root: string;
let base: ReturnType<typeof pluginBase>;

beforeEach(() => {
  root = roots.make('superworker-spark-xproc-');
  base = pluginBase();
});

afterEach(() => {
  roots.cleanup();
  root = undefined!;
});

const POOL = (): string => join(root, '.superworker', 'sparks.json');

/** The titles parked in the pool as it stands on disk, sorted. */
function parkedTitles(): string[] {
  const data = JSON.parse(readFileSync(POOL(), 'utf8')) as { sparks: Record<string, { title?: string }> };
  return Object.values(data.sparks).map((one) => String(one.title)).sort();
}

/** The record directory's leftover temporary files (the writer's own naming shape). */
function tempResidues(): string[] {
  return tempResidueNames(join(root, '.superworker'));
}

const workerPath = fileURLToPath(new URL('./fixtures/pool-worker.mjs', import.meta.url));

const startWorker = (args: string[]) => startXprocWorker(workerPath, ['spark', ...args]);

describe.skipIf(!SLOW)('two processes writing one pool', () => {
  it('a write held through its read → write window makes the other process wait: both sparks are parked', async () => {
    const holder = startWorker(['slow', root, 'slow', '600']);
    await holder.whenOutput('HELD');
    const contender = startWorker(['add', root, 'fast']);
    const [held, added] = await Promise.all([holder.done, contender.done]);
    expect(held.code).toBe(0);
    expect(added.code).toBe(0);
    // A loss here would be silent: both commands report success either way, the pool is the witness.
    expect(parkedTitles()).toEqual(['fast', 'slow']);
    // The lock is released when the last writer is done, not left behind for the next run.
    expect(existsSync(sparksLockPath(root, base))).toBe(false);
  }, SLOW_IT_TIMEOUT);

  it('two processes each parking one spark at the same time: both land', async () => {
    const first = startWorker(['slow', root, 'first', '900']);
    const second = startWorker(['slow', root, 'second', '900']);
    await Promise.all([first.whenOutput('HELD'), second.whenOutput('HELD')]);
    const [one, two] = await Promise.all([first.done, second.done]);
    expect(one.code).toBe(0);
    expect(two.code).toBe(0);
    // Neither side is told about a loss; the pool is the only witness.
    expect(parkedTitles()).toEqual(['first', 'second']);
    expect(existsSync(sparksLockPath(root, base))).toBe(false);
  }, SLOW_IT_TIMEOUT);
});

describe.skipIf(!SLOW)('a holder that died mid-write: the residue is recoverable', () => {
  it('the temp file and the lock file are left behind, the pool is untouched, and the next write is normal once the lock is cleared', async () => {
    const crasher = startWorker(['crash', root]);
    const crashed = await crasher.done;
    expect(crashed.code).toBe(1);
    expect(tempResidues()).toHaveLength(1);
    expect(existsSync(sparksLockPath(root, base))).toBe(true);
    expect(existsSync(POOL())).toBe(false);

    // The one recovery step the lock error's sentence describes: a person, sure nobody is writing,
    // deletes the lock path.
    unlinkSync(sparksLockPath(root, base));

    // The next process writes normally: the residue does not disturb read or write.
    const adder = startWorker(['add', root, 'recovered']);
    const added = await adder.done;
    expect(added.code).toBe(0);
    expect(parkedTitles()).toEqual(['recovered']);
  }, SLOW_IT_TIMEOUT);
});
