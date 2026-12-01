import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
// The surface under test is the plugin folder's own implementation (the very files the host loads
// by path), plus the worker fixture that runs it in a second process. The record base the plugin
// takes its mechanics from is handed in the way the host hands it in.
import { pluginBase } from '../src/plugins/base';
import { sparksLockPath } from '../plugins/spark/tools/storage.mjs';
import { SLOW } from './helpers/slow';

/**
 * The spark pool's one-writer rule **across processes**, and its recovery from a holder that died.
 *
 * The in-process queue is `plugin-spark-ledger-lock.test.ts`; this file pins the other half: two
 * processes each parking one spark must both be in the pool. The overlap is brought about for real —
 * a worker takes the lock, snapshots the pool, announces `HELD`, and only writes after a pause; the
 * second process starts during that pause. Without the lock file the second write lands inside the
 * window and the first snapshot puts it back out; with it, the second process waits. The same pause
 * is opened from **both** sides in the second case, so neither the test's start order nor a lucky
 * scheduling gap can stand in for the lock.
 *
 * The crash case is the residue half of the same contract: a worker that dies mid-write leaves a
 * temporary file and the lock file behind, the pool itself is untouched, and — once the lock file is
 * cleared, the one recovery step the lock error's own sentence describes — the next process writes
 * normally.
 */

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);

// The worker loads the engine's .ts (the record base): --experimental-strip-types exists from 22.6
// on, 23.6+/24+ load it natively; only 22.0–22.5, which truly has no flag, skips the slow cases.
const workerLoadsTs = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 6);

let root: string;
let base: ReturnType<typeof pluginBase>;

const POOL = (): string => join(root, '.superworker', 'sparks.json');

/** The titles parked in the pool as it stands on disk, sorted. */
function parkedTitles(): string[] {
  const data = JSON.parse(readFileSync(POOL(), 'utf8')) as { sparks: Record<string, { title?: string }> };
  return Object.values(data.sparks).map((one) => String(one.title)).sort();
}

/** The record directory's leftover temporary files (the writer's own naming shape). */
function tempResidues(): string[] {
  return readdirSync(join(root, '.superworker')).filter((name) => name.endsWith('.tmp'));
}

const workerPath = fileURLToPath(new URL('./fixtures/spark-pool-worker.mjs', import.meta.url));

interface WorkerResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface RunningWorker {
  /** Settles when the process is gone. */
  readonly done: Promise<WorkerResult>;
  /** Resolves once the worker's stdout carries this text (the worker prints its own handshake). */
  readonly whenOutput: (needle: string) => Promise<void>;
}

function startWorker(args: string[]): RunningWorker {
  // Below 24 a .ts file will not load without the flag (native support starts at 23.6+); from 22.6
  // on, --experimental-strip-types is enough.
  const loadTsArgs = workerLoadsTs && nodeMajor < 24 ? ['--experimental-strip-types'] : [];
  const child = spawn(process.execPath, [...loadTsArgs, workerPath, ...args], { windowsHide: true });
  let stdout = '';
  let stderr = '';
  const waiters: Array<{ needle: string; resolveSeen: () => void }> = [];
  const settleWaiters = (): void => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index]!;
      if (stdout.includes(waiter.needle)) {
        waiters.splice(index, 1);
        waiter.resolveSeen();
      }
    }
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    settleWaiters();
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  const done = new Promise<WorkerResult>((resolveDone) => {
    child.on('close', (code) => {
      resolveDone({ code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
  // The handshake hangs on the stdout event; a worker that dies before printing it fails the wait
  // with its own output instead of leaving the case to time out.
  const whenOutput = (needle: string): Promise<void> =>
    Promise.race([
      new Promise<void>((resolveSeen) => {
        waiters.push({ needle, resolveSeen });
        settleWaiters();
      }),
      done.then((result) => {
        throw new Error(`worker exited before "${needle}" (code ${String(result.code)}): ${result.stderr}`);
      }),
    ]);
  return { done, whenOutput };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-spark-xproc-'));
  base = pluginBase();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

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
  }, 20_000);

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
  }, 20_000);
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
  }, 20_000);
});

describe("the pool's lock is its own file", () => {
  it('the pool lock lands beside the other records\' locks under `meta/` and shares a path with none of them', () => {
    const mine = sparksLockPath(root, base);
    expect(mine).toBe(join(root, '.superworker', 'meta', 'sparks.lock'));
    const others = ['ledger.lock', 'issues.lock', 'instructions.lock']
      .map((name) => join(root, '.superworker', 'meta', name));
    expect(others).not.toContain(mine);
    // Nothing was taken by merely reading the path: the lock is the write's, not the module's.
    expect(existsSync(mine)).toBe(false);
  });
});
