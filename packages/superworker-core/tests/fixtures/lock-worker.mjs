// A worker for the lock cross-process case (plain JS, node runs it directly; src is type-annotated
// TS only: Node 22.6–23.x loads it with --experimental-strip-types passed in by the test, 24+ loads
// it natively, 22.0–22.5 does not run it without the flag).
//
//   node lock-worker.mjs hold    <projectRoot> <recordAbsPath> <payload> <releasePath> <maxMs>
//     take the lock → write one record (payload=<payload>) → hold it until <releasePath> appears
//     (never longer than <maxMs>) → let go → exit 0.
//
//   node lock-worker.mjs contend <projectRoot> <recordAbsPath> <payload> <timeoutMs> [markerPath]
//     take the lock with a timeout, then write the same record (payload=the second argument):
//     print ACQUIRED and exit 0 on success; print TIMEOUT:<askedMs> and exit 3 on timeout.
//     With a markerPath, that file is laid down immediately before the wait begins — the caller's
//     signal that this process has reached the lock, so a case can release the holder knowing the
//     contender is really contending instead of guessing at a duration.
//
// The hold is released by a sentinel file, not by a fixed duration. A duration is a guess about how
// long the *other* process takes to start, and on a loaded machine that guess is wrong: the holder
// finishes before the contender has even begun waiting, and a case that means to test contention
// ends up testing nothing. A sentinel makes the window the caller's to close.
//
// Every landing place comes from recordPaths; the engine operations only touch the temporary record
// tree the caller hands in.

import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as sleepMs } from 'node:timers/promises';
import { atomicWriteJson } from '../../src/jsonio.ts';
import { withLedgerLock } from '../../src/ledgerlock.ts';
import { recordPaths } from '../../src/paths.ts';

const [, , mode, projectRoot, recordPath, value, extra, maxMs] = process.argv;
const paths = recordPaths(projectRoot);

if (mode === 'hold') {
  const releasePath = extra;
  const ceiling = Number(maxMs ?? 30000);
  await withLedgerLock(paths, async () => {
    await atomicWriteJson(recordPath, { payload: value });
    const deadline = Date.now() + ceiling;
    while (!existsSync(releasePath) && Date.now() < deadline) {
      await sleepMs(10);
    }
  });
  process.exit(0);
}

if (mode === 'contend') {
  const markerPath = process.argv[7];
  const startedAt = Date.now();
  try {
    // Announce that this process has got as far as the lock, before the wait starts: the caller
    // releases the holder on this file, so the window is closed by the contender itself and not by
    // a duration that a loaded machine can outrun.
    if (markerPath !== undefined) writeFileSync(markerPath, `${startedAt}\n`, 'utf8');
    await withLedgerLock(
      paths,
      async () => {
        // How long the wait for the lock really took, timed around the acquire alone: this is the
        // number the case judges, and it is taken where the protocol lives instead of around the
        // whole child process (whose start-up on a loaded machine is not contention).
        await atomicWriteJson(recordPath, {
          payload: value,
          contendedMs: Date.now() - startedAt,
        });
      },
      { timeoutMs: Number(extra) },
    );
    console.log('ACQUIRED');
    process.exit(0);
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'lock_timeout') {
      // The wait the engine itself reports, so the case judges that bound instead of re-timing the
      // child: a process start on a loaded machine is not what this case is about, and the error
      // already carries the number the protocol actually enforced.
      const asked = /stayed busy for (\d+) ms/u.exec(error.message ?? '')?.[1];
      console.log(`TIMEOUT:${asked ?? 'unknown'}`);
      process.exit(3);
    }
    console.log(`UNEXPECTED:${error && error.message}`);
    process.exit(2);
  }
}

console.log(`UNKNOWN-MODE:${mode}`);
process.exit(64);
