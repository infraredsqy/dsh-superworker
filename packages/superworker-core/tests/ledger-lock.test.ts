import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isRecordError, type RecordError } from '../src/errors.ts';
import { withLedgerLock } from '../src/ledgerlock.ts';
import { ledgerLockPath, recordPaths, type RecordPaths } from '../src/paths.ts';
import { SLOW } from './helpers/slow';

/**
 * The cross-process lock: while held, the lock file exists and is empty; released, it is gone.
 * The same process may re-enter, and only the outermost frame writes to disk. Two record trees
 * give two unrelated locks. Two processes writing the same record at once make one wait and one
 * write. Waiting past the timeout yields a judgeable lock_timeout, never a quiet carry-on.
 */

const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);

// The worker has to load src's .ts: --experimental-strip-types exists from 22.6 on (enough for
// TS that is nothing but type annotations), 23.6+/24+ load it natively; only 22.0–22.5, which
// truly has no flag, skips the two cross-process cases.
const workerLoadsTs = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 6);

let workdir: string | undefined;

function tempPaths(): RecordPaths {
  workdir = mkdtempSync(join(tmpdir(), 'superworker-lock-'));
  return recordPaths(workdir);
}

afterEach(() => {
  if (workdir !== undefined) {
    rmSync(workdir, { recursive: true, force: true });
    workdir = undefined;
  }
});

// Wait for the other process to take the lock (the lock file appears): there is no callback to
// hang on the other process, and fs.watch is unreliable over a meta/ directory that does not
// exist yet, so this is a bounded handshake poll (a look every 10ms, 5 seconds at most).
function waitFor(condition: () => boolean, what: string, limitMs = 5000): Promise<void> {
  const deadline = Date.now() + limitMs;
  return new Promise((resolveWait, rejectWait) => {
    const tick = (): void => {
      if (condition()) {
        resolveWait();
        return;
      }
      if (Date.now() > deadline) {
        rejectWait(new Error(`timed out waiting for: ${what}`));
        return;
      }
      setTimeout(tick, 10);
    };
    tick();
  });
}

/** The record as the worker last wrote it, or `undefined` while it is still the holder's bytes. */
function writtenBy(path: string): { payload: string; contendedMs?: number } | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as { payload: string; contendedMs?: number };
  } catch {
    return undefined;
  }
}

const workerPath = fileURLToPath(new URL('./fixtures/lock-worker.mjs', import.meta.url));

interface WorkerResult {
  code: number | null;
  stdout: string;
}

function runWorker(args: string[]): Promise<WorkerResult> {
  return new Promise((resolveRun) => {
    // Below 24 a .ts file will not load without the flag (native support starts at 23.6+); from 22.6 on, --experimental-strip-types is enough.
    const loadTsArgs = nodeMajor < 24 ? ['--experimental-strip-types'] : [];
    const child = spawn(process.execPath, [...loadTsArgs, workerPath, ...args], { windowsHide: true });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('close', (code) => {
      resolveRun({ code, stdout: stdout.trim() });
    });
  });
}

describe('in-process lock invariants', () => {
  it('while held the lock file exists and is empty; once released it is gone', async () => {
    const paths = tempPaths();
    const lock = ledgerLockPath(paths);
    let observedSize = -1;
    await withLedgerLock(paths, async () => {
      observedSize = statSync(lock).size;
    });
    expect(observedSize).toBe(0);
    expect(existsSync(lock)).toBe(false);
  });

  it('a lock file nobody is releasing: a decidable lock_timeout naming the path, and how to clear it', async () => {
    const paths = tempPaths();
    const lock = ledgerLockPath(paths);
    // A 0-byte file is the whole of what a holder that died leaves behind.
    mkdirSync(join(paths.recordDir, 'meta'), { recursive: true });
    writeFileSync(lock, '');
    const failure: unknown = await withLedgerLock(paths, async () => 'never reached', { timeoutMs: 0 }).catch(
      (error: unknown) => error,
    );
    expect(isRecordError(failure, 'lock_timeout')).toBe(true);
    const error = failure as RecordError;
    // The code is the contract; the sentence still has to let a person act on their own.
    expect(error.path).toBe(lock);
    expect(error.message).toContain(lock);
    expect(error.message).toContain('delete that path');
    // Nothing is swept for the caller: clearing a lock file stays a person's call.
    expect(existsSync(lock)).toBe(true);
  });

  it('re-entrant within one process: nested holds do not stall, and only the outermost frame writes to disk', async () => {
    const paths = tempPaths();
    const lock = ledgerLockPath(paths);
    const seen: string[] = [];
    await withLedgerLock(paths, async () => {
      seen.push(`outer:${existsSync(lock)}`);
      await withLedgerLock(paths, async () => {
        seen.push(`inner:${existsSync(lock)}`);
      });
      seen.push(`back:${existsSync(lock)}`);
    });
    expect(seen).toEqual(['outer:true', 'inner:true', 'back:true']);
    expect(existsSync(lock)).toBe(false);
  });

  it('two concurrent writers in one process: both changes land, neither is lost', async () => {
    const paths = tempPaths();
    const lock = ledgerLockPath(paths);
    const readTokens = (): string[] => {
      if (!existsSync(paths.stateJson)) return [];
      return (JSON.parse(readFileSync(paths.stateJson, 'utf8')) as { tokens: string[] }).tokens;
    };
    const appendToken = (token: string, base: string[]): void => {
      writeFileSync(paths.stateJson, JSON.stringify({ tokens: [...base, token] }), 'utf8');
    };
    // The first writer parks mid-body with the lock held: base state read, write not yet made.
    let openFirst: (() => void) | undefined;
    const firstAtGate = new Promise<void>((resolveGate) => {
      openFirst = resolveGate;
    });
    let releaseFirst: (() => void) | undefined;
    const firstThroughGate = new Promise<void>((resolveThrough) => {
      releaseFirst = resolveThrough;
    });
    const first = withLedgerLock(paths, async () => {
      const base = readTokens();
      openFirst!();
      await firstThroughGate;
      appendToken('first', base);
    });
    await firstAtGate;
    // The lock is provably held mid-body: start the second writer from outside, then let the first
    // finish. Invariant under test: both changes land, none lost (arrival order is not pinned).
    const second = withLedgerLock(paths, async () => {
      appendToken('second', readTokens());
    });
    releaseFirst!();
    await Promise.all([first, second]);
    const tokens = (JSON.parse(readFileSync(paths.stateJson, 'utf8')) as { tokens: string[] }).tokens;
    expect([...tokens].sort()).toEqual(['first', 'second']);
    expect(existsSync(lock)).toBe(false);
  });

  it('two record trees, two locks: held at the same time, they do not interfere', async () => {
    const first = tempPaths();
    const second = tempPaths();
    await withLedgerLock(first, async () => {
      await withLedgerLock(second, async () => {
        expect(existsSync(ledgerLockPath(first))).toBe(true);
        expect(existsSync(ledgerLockPath(second))).toBe(true);
      });
    });
    expect(existsSync(ledgerLockPath(first))).toBe(false);
    expect(existsSync(ledgerLockPath(second))).toBe(false);
  });
});

describe.skipIf(!workerLoadsTs || !SLOW)('cross-process lock behaviour', () => {
  it('two writers on one record at once: one waits, one writes, and the record is always whole', async () => {
    const paths = tempPaths();
    const lock = ledgerLockPath(paths);
    // The holder lets go on the sentinel below, not on a timer: the window has to still be open when
    // the contender reaches it, and how long a child takes to start is not something this case can
    // assume on a loaded machine.
    const release = join(paths.root, 'release-holder');
    const holder = runWorker(['hold', paths.root, paths.stateJson, 'holder', release, '30000']);
    await waitFor(() => existsSync(lock), 'the lock holder has the lock');

    // The contender announces that it has reached the lock (its marker), and only then is the holder
    // released. Waiting on the contender's *write* instead would deadlock: it cannot write until the
    // lock is free, and the lock stays held until this line.
    const reached = join(paths.root, 'contender-reached');
    const contender = runWorker(['contend', paths.root, paths.stateJson, 'contender', '10000', reached]);
    await waitFor(() => existsSync(reached), 'the contender reached the lock and is waiting', 15000);
    writeFileSync(release, '', 'utf8');
    const result = await contender;

    expect(result.stdout).toBe('ACQUIRED');
    expect(result.code).toBe(0);
    // The contender writes the last one: the record is whole, parses, and holds its payload.
    const parsed = writtenBy(paths.stateJson)!;
    expect(parsed.payload).toBe('contender');
    // Contention really happened: the lock was held when the contender arrived (its marker is only
    // laid down once the holder is known to be holding), so its acquire could not be immediate.
    // Only "it waited" is asserted — pinning the wait to a range would measure this machine's
    // speed rather than the protocol, which is what made this case flaky on a loaded box.
    expect(parsed.contendedMs).toBeGreaterThan(0);

    await holder;
    // Releasing deletes the file; on Windows a deleted directory entry may stay visible for a
    // moment, so wait for it to go before asserting.
    await waitFor(() => !existsSync(lock), 'the lock holder lets go');
  }, 60000);

  it('waiting past the timeout: a judgeable lock_timeout, nothing written, no quiet carry-on', async () => {
    const paths = tempPaths();
    const lock = ledgerLockPath(paths);
    const release = join(paths.root, 'release-holder');
    const holder = runWorker(['hold', paths.root, paths.stateJson, 'holder', release, '30000']);
    await waitFor(() => existsSync(lock), 'the lock holder has the lock');

    // The bound this case is about is the engine's own: the contender asks for 300 ms and the
    // refusal says so. How long the child took to start, and how coarsely a loaded machine lets a
    // 50 ms probe fire, are not that bound — a wall-clock assertion around a child process measured
    // machine speed, not the protocol, and reds on a busy box while the engine did exactly right.
    const contender = runWorker(['contend', paths.root, paths.stateJson, 'contender', '300']);
    const result = await contender;

    // The number in the refusal is the one asked for: the limit was read and enforced, not ignored.
    expect(result.stdout).toBe('TIMEOUT:300');
    expect(result.code).toBe(3);
    // Entering the lock late never writes: the record holds only what the holder laid down.
    expect(writtenBy(paths.stateJson)?.payload).toBe('holder');

    writeFileSync(release, '', 'utf8');
    const holderResult = await holder;
    expect(holderResult.code).toBe(0);
    await waitFor(() => !existsSync(lock), 'the lock holder lets go');
  }, 60000);
});
