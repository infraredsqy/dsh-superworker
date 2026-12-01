import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { open } from '../src/open';

/**
 * The transaction of the verbs that write both records — `dag rm`, `dag split`, and a batch born into
 * a line (`addMany` with `cycle`): the graph lands first, then the line account, and a second write
 * that fails puts both back by byte. Without it a removed node stayed colored and held (a split's old
 * node left the graph while the lines still named it; a batch stayed on the graph while its line read
 * the rows as unassigned), which `doctor` reports as a dangling record.
 *
 * The mid-way failure is forced with a module double on the cycles namespace: `writeStateLedger` is
 * made to throw once, after the graph write has landed. Everything else goes through the real
 * implementation.
 */

const probe = vi.hoisted(() => ({ failNextStateWrite: false }));

vi.mock('../src/cycles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/cycles')>();
  return {
    ...actual,
    writeStateLedger: async (...args: Parameters<typeof actual.writeStateLedger>) => {
      if (probe.failNextStateWrite) {
        probe.failNextStateWrite = false;
        throw new Error('state write failed on purpose (rollback test double)');
      }
      return actual.writeStateLedger(...args);
    },
  };
});

let root: string;
let superworker: ReturnType<typeof open>;

afterEach(() => {
  probe.failNextStateWrite = false;
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  root = undefined!;
  superworker = undefined!;
});

async function stage(): Promise<void> {
  root = mkdtempSync(join(tmpdir(), 'superworker-dag-tx-'));
  superworker = open(root);
  await superworker.ledger.init();
}

function ideasText(): string {
  return readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8');
}

function stateText(): string {
  return readFileSync(join(root, '.superworker', 'state.json'), 'utf8');
}

/** The node directories on disk (`nodes/<id>/`, names only). */
function nodeDirs(): string[] {
  const dir = join(root, '.superworker', 'nodes');
  return existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
    : [];
}

describe('dag rm: the two records land as one transaction', () => {
  it('a line write that fails puts the graph back by byte, and the node stays on the graph, colored and held', async () => {
    await stage();
    const node = (await superworker.ledger.dag.add({ title: 'colored and held' })).id;
    await superworker.ledger.cycles.create({ id: 'line-tx', title: 'the line' });
    await superworker.ledger.cycles.attach('line-tx', node);
    await superworker.ledger.cycles.hold('line-tx', node);
    const ideasBefore = ideasText();
    const stateBefore = stateText();
    const dirsBefore = nodeDirs();

    probe.failNextStateWrite = true;
    await expect(superworker.ledger.dag.remove(node)).rejects.toThrow('state write failed on purpose');

    // Both records are the bytes they were: the node is on the graph and the line still colors and
    // holds it, so nothing reads as dangling.
    expect(ideasText()).toBe(ideasBefore);
    expect(stateText()).toBe(stateBefore);
    expect(await superworker.ledger.dag.get(node)).not.toBeNull();
    const line = await superworker.ledger.cycles.show('line-tx');
    expect(line.nodes).toEqual([node]);
    expect(line.holding.map((item) => item.id)).toEqual([node]);
    // The node's own directory was not taken away either: it goes only once both writes are done.
    expect(nodeDirs()).toEqual(dirsBefore);

    // The same call with the write working lands both records and takes the directory with it.
    await superworker.ledger.dag.remove(node);
    expect(await superworker.ledger.dag.get(node)).toBeNull();
    expect((await superworker.ledger.cycles.show('line-tx')).holding).toEqual([]);
    expect(existsSync(join(root, '.superworker', 'nodes', node))).toBe(false);
  });
});

describe('dag addMany: the two records land as one transaction', () => {
  it('a line write that fails on a batch born into a line puts the graph back by byte and takes the new node directories away', async () => {
    await stage();
    await superworker.ledger.dag.add({ title: 'the node already there' });
    await superworker.ledger.cycles.create({ id: 'line-batch', title: 'the line' });
    const ideasBefore = ideasText();
    const stateBefore = stateText();
    const dirsBefore = nodeDirs();

    probe.failNextStateWrite = true;
    let caught: unknown;
    try {
      await superworker.ledger.dag.addMany(
        [{ title: 'a', ref: 'a' }, { title: 'b', ref: 'b', depends_on: ['a'] }],
        { cycle: 'line-batch' },
      );
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).message).toContain('state write failed on purpose');

    // Both records are the bytes they were, and the directories this round set up went with the
    // rollback: the batch is never on the graph while the line still reads it as unassigned.
    expect(ideasText()).toBe(ideasBefore);
    expect(stateText()).toBe(stateBefore);
    expect(nodeDirs()).toEqual(dirsBefore);
    expect((await superworker.ledger.dag.list()).map((row) => row.title)).toEqual(['the node already there']);
    // The line recorded no subgraph at all (the key is absent, not an empty list): the batch's coloring
    // never landed — the half record the transaction closes.
    expect((await superworker.ledger.cycles.show('line-batch')).nodes ?? []).toEqual([]);

    // The same batch with the write working lands both records and both node directories.
    const added = await superworker.ledger.dag.addMany(
      [{ title: 'a', ref: 'a' }, { title: 'b', ref: 'b', depends_on: ['a'] }],
      { cycle: 'line-batch' },
    );
    expect(added.map((row) => row.title)).toEqual(['a', 'b']);
    expect((await superworker.ledger.cycles.show('line-batch')).nodes).toEqual(added.map((row) => row.id));
    expect(nodeDirs()).toEqual([...dirsBefore, ...added.map((row) => row.id)].sort());
  });
});

describe('dag split: the two records land as one transaction', () => {
  it('a line write that fails puts the graph back by byte and takes the replacement directories away with it', async () => {
    await stage();
    const old = (await superworker.ledger.dag.add({ title: 'the node being replaced' })).id;
    await superworker.ledger.cycles.create({ id: 'line-split', title: 'the line' });
    await superworker.ledger.cycles.attach('line-split', old);
    const ideasBefore = ideasText();
    const stateBefore = stateText();
    const dirsBefore = nodeDirs();

    probe.failNextStateWrite = true;
    let caught: unknown;
    try {
      await superworker.ledger.dag.split(old, [{ title: 'a', ref: 'a' }, { title: 'b', ref: 'b' }]);
    } catch (error) {
      caught = error;
    }
    expect((caught as Error).message).toContain('state write failed on purpose');

    // The graph is the one it was — the old node is still there and no row of the batch landed — and
    // the directories this round set up went with the rollback.
    expect(ideasText()).toBe(ideasBefore);
    expect(stateText()).toBe(stateBefore);
    expect(await superworker.ledger.dag.get(old)).not.toBeNull();
    expect((await superworker.ledger.dag.list()).map((row) => row.title)).toEqual(['the node being replaced']);
    expect((await superworker.ledger.cycles.show('line-split')).nodes).toEqual([old]);
    expect(nodeDirs()).toEqual(dirsBefore);
  });
});
