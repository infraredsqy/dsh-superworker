import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConfigNamespace } from '../src/config.ts';
import { globalConfigPath } from '../src/paths.ts';
import { SLOW } from './helpers/slow';

/**
 * The machine layer (`<home>/.superworker/config.json`) is one record file with one writer at a
 * time, across processes too — the same rule the project tree's records live under, on a file that
 * belongs to no project tree. Its lock is the machine record directory's own ledger lock
 * (`<home>/.superworker/meta/ledger.lock`), never the project's.
 *
 * The overlap is real, nothing leans on a pause: a worker holds the lock with a stale `{}` snapshot
 * and announces `HELD` until told to write, while this process's real `set --global` waits for the
 * lock to refuse its `open(lock, 'wx')` twice — a whole retry cycle, possible only while the holder
 * has the file. The keys left in the file afterwards witness the ordering: the stale snapshot went
 * down first, and the second writer read the fresh file inside the lock.
 */

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);

// The worker loads src's .ts: native from 23.6+/24+, --experimental-strip-types from 22.6 on
// (enough for TS that is nothing but type annotations); only 22.0–22.5 has no flag and skips.
const workerLoadsTs = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 6);

/**
 * Every `open(…, 'wx')` refused with EEXIST, in this process. Lives here because the mock is
 * hoisted above every case; `beforeEach` empties it so each case counts only its own refusals —
 * carried over, a later case would read as blocked before it had waited at all.
 */
const refusals = vi.hoisted(() => {
  const paths: string[] = [];
  const waiters: Array<{ path: string; count: number; done: () => void }> = [];
  const reset = (): void => {
    paths.length = 0;
    waiters.length = 0;
  };
  const notify = (): void => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index]!;
      if (paths.filter((path) => path === waiter.path).length >= waiter.count) {
        waiters.splice(index, 1);
        waiter.done();
      }
    }
  };
  return { paths, waiters, notify, reset };
});

// The one seam this needs: record an exclusive creation's EEXIST refusal, then rethrow — the
// call itself is unchanged.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open = actual.open as (path: string, flags?: string, mode?: number) => Promise<unknown>;
  return {
    ...actual,
    open: async (path: string, flags?: string, mode?: number): Promise<unknown> => {
      try {
        return await open(path, flags, mode);
      } catch (error) {
        if (flags === 'wx' && (error as { code?: string }).code === 'EEXIST') {
          refusals.paths.push(resolve(path));
          refusals.notify();
        }
        throw error;
      }
    },
  };
});

let root: string;
let home: string;
let workers: ChildProcess[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-config-global-xproc-'));
  // A settings verb is only answered inside a directory that holds a `.superworker` of its own.
  mkdirSync(join(root, '.superworker'), { recursive: true });
  home = join(root, '_home');
  workers = [];
  refusals.reset();
});

afterEach(() => {
  // A case that fails before telling the holder to finish must not leave a process behind.
  for (const worker of workers) worker.kill();
  workers = [];
  rmSync(root, { recursive: true, force: true });
});

const workerPath = fileURLToPath(new URL('./fixtures/config-global-worker.mjs', import.meta.url));

interface WorkerResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface RunningWorker {
  readonly done: Promise<WorkerResult>;
  /** Resolves once the worker's stdout carries this text (the worker prints its own handshake). */
  readonly whenOutput: (needle: string) => Promise<void>;
  /** Deliver one line on the worker's stdin: its next step is gated on it. */
  readonly send: (line: string) => void;
}

function startWorker(args: string[]): RunningWorker {
  // Below 24 a .ts file will not load without the flag; from 22.6 on the strip-types flag is enough.
  const loadTsArgs = nodeMajor < 24 ? ['--experimental-strip-types'] : [];
  const child = spawn(process.execPath, [...loadTsArgs, workerPath, ...args], { windowsHide: true });
  workers.push(child);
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
  // A write to a worker that is already gone reports nothing useful here; `done` says why it went.
  child.stdin.on('error', () => undefined);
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
  const send = (line: string): void => {
    child.stdin.write(`${line}\n`);
  };
  return { done, whenOutput, send };
}

function machineLock(): string {
  return join(home, '.superworker', 'meta', 'ledger.lock');
}

/** Resolve once `path` has refused the write `count` times — a whole retry cycle, still waiting. */
function whenLockRefuses(path: string, count: number): Promise<'blocked'> {
  const wanted = resolve(path);
  return new Promise<'blocked'>((done) => {
    refusals.waiters.push({ path: wanted, count, done: () => done('blocked') });
    refusals.notify();
  });
}

describe.skipIf(!workerLoadsTs || !SLOW)('two processes writing the machine layer', () => {
  it('a write held through its read → write window makes the other process wait: both keys are in the file', async () => {
    const config = createConfigNamespace(root, { homeDir: home });
    // 'slow' takes the machine lock with a stale `{}` snapshot, announces HELD, and writes and
    // releases only when told — the read→write window stays open as long as this case needs.
    const holder = startWorker(['slow', home]);
    await holder.whenOutput('HELD');
    // While it is held, the lock file is the machine record directory's own — not a project tree's.
    expect(existsSync(machineLock())).toBe(true);

    // The second writer's real `set` inside that window. It either lands (no lock in the write path)
    // or keeps being refused by the lock — the refusal is the witness that it is waiting on it.
    const attempt = config.set('on_review_limit', 'continue', { global: true });
    const outcome = await Promise.race([
      whenLockRefuses(machineLock(), 2),
      attempt.then(() => 'landed' as const),
      holder.done.then((result) => {
        throw new Error(`holder exited early (code ${String(result.code)}): ${result.stderr}`);
      }),
    ]);
    expect(outcome, 'the write landed while another process held the machine lock').toBe('blocked');
    // Still held, and this process really is the one being held out of it.
    expect(existsSync(machineLock())).toBe(true);

    // Let go: the holder lands its stale snapshot first, then drops the lock; only after that does
    // this process's write land, reading the fresh file inside the lock.
    holder.send('WROTE');
    await attempt;
    const result = await holder.done;
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('RELEASED');
    // A loss here is silent: both commands report success either way, the file is the witness.
    expect(JSON.parse(readFileSync(globalConfigPath(home), 'utf8'))).toEqual({
      max_agents: 4,
      on_review_limit: 'continue',
    });
    // Released when the last writer is done, not left behind for the next run to wait out.
    expect(existsSync(machineLock())).toBe(false);
  }, 20_000);
});
