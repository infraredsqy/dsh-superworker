import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';

/**
 * The spawn + handshake harness the cross-process lock suites share: one version gate answering
 * whether a spawned node can load the engine's type-annotated TS, and one `startXprocWorker` that
 * runs a worker fixture as a real second process — its stdout gathered, its own handshake waited
 * for by `whenOutput`, its exit collected by `done`. A worker that dies before printing the
 * handshake fails the wait with its own output instead of leaving the case to time out.
 */

// The worker loads the engine's .ts (the record base): --experimental-strip-types exists from 22.6
// on, 23.6+/24+ load it natively; only 22.0–22.5, which truly has no flag, skips the slow cases.
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);

export const workerLoadsTs = nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 6);

export interface XprocWorkerResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface RunningXprocWorker {
  /** Settles when the process is gone. */
  readonly done: Promise<XprocWorkerResult>;
  /** Resolves once the worker's stdout carries this text (the worker prints its own handshake). */
  readonly whenOutput: (needle: string) => Promise<void>;
}

/** Run one worker fixture as a real second process with these arguments. */
export function startXprocWorker(workerPath: string, args: readonly string[]): RunningXprocWorker {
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
  const done = new Promise<XprocWorkerResult>((resolveDone) => {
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

/** The leftover temporary files of the writer's own naming shape (`.tmp` suffixes) in one directory. */
export function tempResidueNames(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith('.tmp'));
}
