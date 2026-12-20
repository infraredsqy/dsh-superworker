// One worker for both pools' cross-process contract cases, the storage gate parameterized
// (`issue` / `spark`; plain JS at the top level, Node 24+ loads the engine's type-annotated TS it
// imports natively, 22.6–23.x with --experimental-strip-types passed in by the test, 22.0–22.5
// does not run it without the flag):
//
//   node pool-worker.mjs <pool> add   <projectRoot> <value>
//     run a real `<pool> add`: read → change → write, the whole stretch under the pool's lock.
//
//   node pool-worker.mjs <pool> slow  <projectRoot> <value> <holdMs>
//     go under the pool's lock but pull the read → write apart on purpose: take the snapshot first,
//     print HELD (telling the caller the lock is in hand), hold it for holdMs milliseconds, then
//     write the snapshot back with one more entry. The snapshot was taken before the other process
//     wrote — with no cross-process lock this write would cover that entry; with the lock the other
//     side waits, and both entries stay.
//
//   node pool-worker.mjs <pool> crash <projectRoot>
//     a holder that dies mid-write: it takes the pool's lock, reads the pool, and leaves a
//     temporary file of the writer's own naming shape (`.<pool file>.<entropy>.tmp` in the pool's
//     directory) — then hard-exits without releasing the lock and without renaming anything. The
//     pool itself is untouched (the temp was never renamed onto it), and the next process must
//     write normally once the lock file — the one thing a holder that died leaves behind, per the
//     error's own sentence — has been cleared.
//
// Every landing place only touches the temporary record tree the caller hands in.

import { closeSync, fsyncSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { setTimeout as sleepMs } from 'node:timers/promises';
import { pluginBase } from '../../src/plugins/base.ts';
import { main as issueMain } from '../../plugins/issue/tools/commands.mjs';
import { poolPath, readPool, withPoolLock, writePool } from '../../plugins/issue/tools/storage.mjs';
import { main as sparkMain } from '../../plugins/spark/tools/commands.mjs';
import { readSparks, sparksPath, withSparksLock, writeSparks } from '../../plugins/spark/tools/storage.mjs';

/** The two pools' storage gates: the same contract behind each pool's own names. */
const GATES = {
  issue: {
    add: (root, base, value) => issueMain(['add', '--id', value, '--title', value], { root, base }),
    underLock: (root, body, base) => withPoolLock(root, body, base),
    read: (root, base) => readPool(root, base),
    write: (root, data, base) => writePool(root, data, base),
    residue: (root, base) => join(dirname(poolPath(root, base)), `.issues.json.crash-${process.pid}.tmp`),
    emptyPool: { version: 1, issues: {} },
    // The pool's entry shape: the id is the caller's word, spelled into the record as it is.
    addEntry: (data, value) => {
      data.issues[value] = { id: value, severity: 'P3', status: 'open', title: value };
    },
  },
  spark: {
    add: (root, base, value) => sparkMain(['add', value], { root, base }),
    underLock: (root, body, base) => withSparksLock(root, body, base),
    read: (root, base) => readSparks(root, base),
    write: (root, data, base) => writeSparks(root, data, base),
    residue: (root, base) => join(dirname(sparksPath(root, base)), `.sparks.json.crash-${process.pid}.tmp`),
    emptyPool: { version: 1, sparks: {} },
    // The pool's entry shape: the pool owns the id (a uuid), the caller's word is the title.
    addEntry: (data, value) => {
      const id = randomUUID();
      data.sparks[id] = { id, title: value, note: '', status: 'open', promoted_to: null, created_at: base.nowSeconds() };
    },
  },
};

const [, , poolName, mode, root, value, holdMs] = process.argv;
const gate = GATES[poolName];
const base = pluginBase();
const ctx = { root, base };

if (mode === 'add') {
  await gate.add(root, base, value);
  process.exit(0);
}

if (mode === 'slow') {
  await gate.underLock(root, async () => {
    const data = await gate.read(root, base);
    process.stdout.write('HELD\n');
    await sleepMs(Number(holdMs));
    gate.addEntry(data, value);
    await gate.write(root, data, base);
  }, base);
  process.exit(0);
}

if (mode === 'crash') {
  await gate.underLock(root, async () => {
    await gate.read(root, base);
    // The writer's temp naming shape, in the target's own directory: the residue a crash leaves
    // between the temp's fsync and the rename onto the pool.
    const tmp = gate.residue(root, base);
    mkdirSync(dirname(tmp), { recursive: true });
    const handle = openSync(tmp, 'wx');
    try {
      writeSync(handle, Buffer.from(JSON.stringify(gate.emptyPool, null, 2), 'utf8'));
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    // Die exactly here: the temp is on disk, nothing was renamed, the lock file stays behind.
    process.exit(1);
  }, base);
  process.exit(0);
}

console.log(`UNKNOWN-MODE:${mode}`);
process.exit(64);
