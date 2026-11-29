import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isRecordError, type RecordErrorCode } from '../src/errors';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';

/**
 * `dag split`: replacing one node that has not started with a whole subgraph. Only invariants are
 * locked — where the seam landed (which rows inherited the old upstreams, which took over the
 * downstreams: in a serial, a parallel and a mixed subgraph), that the batch inherits the old status,
 * that a started node is refused with not one byte written, that the line account swaps its subgraph in
 * place, and that a one-row subgraph lands the shape a single add lands.
 */

let root: string;
let superworker: ReturnType<typeof open>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'superworker-dag-split-'));
  superworker = open(root);
  await superworker.ledger.init();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  superworker = undefined!;
});

function ideasFile(): string {
  return join(root, '.superworker', 'ideas.json');
}

function stateFile(): string {
  return join(root, '.superworker', 'state.json');
}

/** One record's bytes, or null when the file is not there: a refusal must leave both records as they were. */
function fileBytes(file: string): Buffer | null {
  return existsSync(file) ? readFileSync(file) : null;
}

/** The node table as it stands on disk. */
function tableOnDisk(): Record<string, { dependencies?: string[]; status?: string; mode?: string }> {
  const document = JSON.parse(readFileSync(ideasFile(), 'utf8')) as {
    nodes?: Record<string, { dependencies?: string[]; status?: string; mode?: string }>;
  };
  return document.nodes ?? {};
}

/** The node directories on disk, sorted. */
function nodeDirs(): string[] {
  const dir = join(root, '.superworker', 'nodes');
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

async function addNode(title: string, dependsOn?: string): Promise<string> {
  const node = await superworker.ledger.dag.add({
    title,
    ...(dependsOn === undefined ? {} : { depends_on: [dependsOn] }),
  });
  return node.id;
}

/** The ids of the nodes whose record names `uid` in its dependencies, in table order. */
function dependentsOf(uid: string): string[] {
  return Object.entries(tableOnDisk())
    .filter(([, node]) => (node.dependencies ?? []).includes(uid))
    .map(([id]) => id)
    .sort();
}

/** The house shape of a fresh record: the two timestamps, the (empty) dependency list, status and mode — no weight, no completion. */
const LEAN_KEYS = ['created_at', 'dependencies', 'mode', 'status', 'title', 'updated_at'];

/** The refusal one call made: asserted to be a coded `RecordError` with this code and this sentence. */
async function expectRefused(attempt: Promise<unknown>, code: RecordErrorCode, pattern: RegExp): Promise<void> {
  const caught = await attempt.then(
    () => {
      throw new Error('this call was expected to be refused');
    },
    (error: unknown) => error,
  );
  expect(isRecordError(caught, code), `expected ${code}, got ${String(caught)}`).toBe(true);
  expect((caught as Error).message).toMatch(pattern);
}

describe('dag split: the seam', () => {
  it('pure serial: the head row inherits every upstream, the tail row takes over every downstream', async () => {
    const upstream = await addNode('the work before');
    const old = await addNode('a coarse node', upstream);
    const after = await addNode('the work after', old);
    const unrelated = await addNode('nothing to do with it');

    const split = await superworker.ledger.dag.split(old, [
      { ref: 'a', title: 'first half' },
      { ref: 'b', title: 'second half', depends_on: ['a'] },
    ]);

    expect(split.replaced).toBe(old);
    expect(split.replaced_title).toBe('a coarse node');
    expect(split.nodes.map((node) => node.ref)).toEqual(['a', 'b']);
    expect(split.entries).toEqual([split.nodes[0]!.id]);
    expect(split.exits).toEqual([split.nodes[1]!.id]);
    expect(split.upstream).toEqual([upstream]);
    expect(split.downstream).toEqual([after]);
    expect(split.cycles).toEqual([]);

    const [first, second] = split.nodes;
    const table = tableOnDisk();
    expect(table[first!.id]!.dependencies).toEqual([upstream]);
    expect(table[second!.id]!.dependencies).toEqual([first!.id]);
    expect(table[after]!.dependencies).toEqual([second!.id]);
    expect(table[unrelated]!.dependencies).toEqual([]);
    expect(table[old]).toBeUndefined();
    expect(nodeDirs()).not.toContain(old);
    expect(nodeDirs()).toEqual([upstream, first!.id, second!.id, after, unrelated].sort());
    expect(await superworker.ledger.dag.validate()).toMatchObject({ ok: true, problems: [] });
    // A split with no line behind it writes the graph alone: no line account is invented.
    expect(existsSync(stateFile())).toBe(false);
  });

  it('pure parallel: every row inherits every upstream, and every downstream waits on every row', async () => {
    const upstream = await addNode('the work before');
    const old = await addNode('a coarse node', upstream);
    const after = await addNode('the work after', old);

    const split = await superworker.ledger.dag.split(old, [
      { ref: 'left', title: 'left branch' },
      { ref: 'right', title: 'right branch' },
    ]);

    const ids = split.nodes.map((node) => node.id);
    expect(split.entries).toEqual(ids);
    expect(split.exits).toEqual(ids);
    const table = tableOnDisk();
    for (const id of ids) expect(table[id]!.dependencies).toEqual([upstream]);
    expect(table[after]!.dependencies).toEqual(ids);
    expect(await superworker.ledger.dag.validate()).toMatchObject({ ok: true });
  });

  it('a diamond with a loose entry row: both entries inherit the upstreams, both exits carry the downstreams', async () => {
    const upstream = await addNode('the work before');
    const old = await addNode('a coarse node', upstream);
    const after = await addNode('the work after', old);

    const split = await superworker.ledger.dag.split(old, [
      { ref: 'a', title: 'left root' },
      { ref: 'b', title: 'left mid', depends_on: ['a'] },
      { ref: 'c', title: 'right mid', depends_on: ['a'] },
      { ref: 'd', title: 'the join', depends_on: ['b', 'c'] },
      { ref: 'e', title: 'a loose branch' },
    ]);

    const byRef = new Map(split.nodes.map((node) => [node.ref, node.id]));
    const id = (ref: string): string => byRef.get(ref)!;
    expect(split.entries).toEqual([id('a'), id('e')]);
    expect(split.exits).toEqual([id('d'), id('e')]);
    expect(split.upstream).toEqual([upstream]);
    expect(split.downstream).toEqual([after]);

    const table = tableOnDisk();
    expect(table[id('a')]!.dependencies).toEqual([upstream]);
    expect(table[id('e')]!.dependencies).toEqual([upstream]);
    expect(table[id('b')]!.dependencies).toEqual([id('a')]);
    expect(table[id('c')]!.dependencies).toEqual([id('a')]);
    expect(table[id('d')]!.dependencies).toEqual([id('b'), id('c')]);
    expect(table[after]!.dependencies).toEqual([id('d'), id('e')]);
    expect(await superworker.ledger.dag.validate()).toMatchObject({ ok: true, problems: [] });
    // The seam is wired, not doubled: no dependent names an old and a new end at once.
    expect(dependentsOf(id('a'))).toEqual([id('b'), id('c')].sort());
  });

  it('the batch lands with the old status: a shelved node hands shelved down', async () => {
    const old = await addNode('parked coarse node');
    await superworker.ledger.dag.setStatus(old, 'shelved');

    const split = await superworker.ledger.dag.split(old, [
      { ref: 'a', title: 'first half' },
      { ref: 'b', title: 'second half', depends_on: ['a'] },
    ]);

    for (const node of split.nodes) {
      expect(node.status).toBe('shelved');
      expect(tableOnDisk()[node.id]!.status).toBe('shelved');
    }
    expect(await superworker.ledger.dag.validate()).toMatchObject({
      ok: true,
      status_counts: { shelved: 2 },
    });
  });

  it('N=1: one row is both an entry and an exit, and it lands the shape a single add lands', async () => {
    const upstream = await addNode('the work before');
    const old = await addNode('a coarse node', upstream);
    const after = await addNode('the work after', old);

    const split = await superworker.ledger.dag.split(old, [{ title: 'the same shape' }]);
    const only = split.nodes[0]!;
    expect(split.entries).toEqual([only.id]);
    expect(split.exits).toEqual([only.id]);
    expect(split.nodes).toHaveLength(1);

    // The edges the old node had, the record shape an `add` writes, and the old node gone with its directory.
    expect(tableOnDisk()[only.id]!.dependencies).toEqual([upstream]);
    expect(tableOnDisk()[after]!.dependencies).toEqual([only.id]);
    expect(dependentsOf(only.id)).toEqual([after]);
    expect(tableOnDisk()[old]).toBeUndefined();
    expect(Object.keys(tableOnDisk()[only.id]!).sort()).toEqual(LEAN_KEYS);
    expect(only.mode).toBe('auto');
    expect(only.created_at).toBe(only.updated_at);
    expect(nodeDirs()).toEqual([upstream, only.id, after].sort());
    expect(await superworker.ledger.dag.validate()).toMatchObject({ ok: true, problems: [] });
  });

  it('a row may name a node already on the graph as a dependency, the same way a batch row may', async () => {
    const elsewhere = await addNode('a node that stays put');
    const old = await addNode('a coarse node');

    const split = await superworker.ledger.dag.split(old, [
      { ref: 'a', title: 'first half', depends_on: [elsewhere] },
      { ref: 'b', title: 'second half', depends_on: ['a'] },
    ]);
    expect(tableOnDisk()[split.nodes[0]!.id]!.dependencies).toEqual([elsewhere]);
    expect(await superworker.ledger.dag.validate()).toMatchObject({ ok: true });
  });
});

describe('dag split: only a node that has not started', () => {
  it('a delivered node is refused with node_started, and neither record moves', async () => {
    const old = await addNode('already delivered');
    await superworker.ledger.dag.setStatus(old, 'completed');
    const ideasBefore = fileBytes(ideasFile());
    const dirsBefore = nodeDirs();

    await expectRefused(
      superworker.ledger.dag.split(old, [{ title: 'never lands' }]),
      'node_started',
      /already delivered/,
    );

    expect(fileBytes(ideasFile())!.equals(ideasBefore!)).toBe(true);
    expect(nodeDirs()).toEqual(dirsBefore);
  });

  it('a node a line holds is refused with node_started, and the line account is not written', async () => {
    const old = await addNode('in somebody hands');
    await superworker.ledger.cycles.start({ id: 'line', nodes: [old] });
    const stateBefore = fileBytes(stateFile());
    const ideasBefore = fileBytes(ideasFile());

    await expectRefused(
      superworker.ledger.dag.split(old, [{ title: 'never lands' }]),
      'node_started',
      /is held by cycle/,
    );

    expect(fileBytes(stateFile())!.equals(stateBefore!)).toBe(true);
    expect(fileBytes(ideasFile())!.equals(ideasBefore!)).toBe(true);
    expect(tableOnDisk()[old]).toBeDefined();
  });

  it('a node that already walked a step in a line path is refused with node_started, and nothing is written', async () => {
    const old = await addNode('already walked');
    await superworker.ledger.cycles.start({ id: 'line', nodes: [old] });
    await superworker.ledger.cycles.close('line', { node: old, result: 'failed' });
    const stateBefore = fileBytes(stateFile());
    const ideasBefore = fileBytes(ideasFile());

    await expectRefused(
      superworker.ledger.dag.split(old, [{ title: 'never lands' }]),
      'node_started',
      /already been walked/,
    );

    expect(fileBytes(stateFile())!.equals(stateBefore!)).toBe(true);
    expect(fileBytes(ideasFile())!.equals(ideasBefore!)).toBe(true);
    expect(tableOnDisk()[old]).toBeDefined();
  });

  it('a bad row or a bad subgraph refuses the whole call, and the graph keeps every byte it had', async () => {
    const old = await addNode('a coarse node');
    const ideasBefore = fileBytes(ideasFile());
    const dirsBefore = nodeDirs();

    // A dependency the graph does not hold.
    await expect(
      superworker.ledger.dag.split(old, [
        { ref: 'a', title: 'first half' },
        { title: 'a row with nowhere to wait', depends_on: ['no-such-node'] },
      ]),
    ).rejects.toThrow('node no-such-node not found');

    // A ring inside the subgraph.
    await expect(
      superworker.ledger.dag.split(old, [
        { ref: 'a', title: 'one', depends_on: ['b'] },
        { ref: 'b', title: 'two', depends_on: ['a'] },
      ]),
    ).rejects.toThrow(/cycle detected/);

    // A row waiting on the very node it would replace.
    await expect(
      superworker.ledger.dag.split(old, [{ title: 'waits on what it replaces', depends_on: [old] }]),
    ).rejects.toThrow(/names the node being split/);

    // A subgraph with no rows at all, one carrying the same ref twice, and a row waiting on itself.
    await expect(superworker.ledger.dag.split(old, [])).rejects.toThrow('non-empty array of rows');
    await expect(
      superworker.ledger.dag.split(old, [
        { ref: 'same', title: 'one' },
        { ref: 'same', title: 'two' },
      ]),
    ).rejects.toThrow(/ref "same" is carried by an earlier row/);
    await expect(
      superworker.ledger.dag.split(old, [{ ref: 'loop', title: 'one', depends_on: ['loop'] }]),
    ).rejects.toThrow('self-dependency is not allowed');

    expect(fileBytes(ideasFile())!.equals(ideasBefore!)).toBe(true);
    expect(nodeDirs()).toEqual(dirsBefore);
    expect(tableOnDisk()[old]).toBeDefined();
  });

  it('an id the graph does not hold is refused as an absence, and nothing is written', async () => {
    const old = await addNode('a coarse node');
    const ideasBefore = fileBytes(ideasFile());
    await expect(superworker.ledger.dag.split('no-such-node', [{ title: 'x' }])).rejects.toThrow(
      'node no-such-node not found',
    );
    expect(fileBytes(ideasFile())!.equals(ideasBefore!)).toBe(true);
    expect(tableOnDisk()[old]).toBeDefined();
  });
});

describe('dag split: the line account follows', () => {
  it('the line that colored the old node in colors the batch in instead, in place, and no other line moves', async () => {
    const before = await addNode('colored before');
    const old = await addNode('the node being split');
    const after = await addNode('colored after');
    const elsewhere = await addNode('belongs to the other line');
    await superworker.ledger.cycles.create({ id: 'line' });
    await superworker.ledger.cycles.create({ id: 'other line' });
    await superworker.ledger.cycles.attach('line', [before, old, after]);
    await superworker.ledger.cycles.attach('other line', elsewhere);

    const split = await superworker.ledger.dag.split(old, [
      { ref: 'a', title: 'first half' },
      { ref: 'b', title: 'second half', depends_on: ['a'] },
    ]);
    const ids = split.nodes.map((node) => node.id);

    expect(split.cycles).toEqual(['line']);
    const lines = await superworker.ledger.cycles.list();
    const line = lines.find((record) => record.id === 'line')!;
    // The batch stands where the old id stood: the order the line already had is kept.
    expect(line.nodes).toEqual([before, ...ids, after]);
    const other = lines.find((record) => record.id === 'other line')!;
    expect(other.nodes).toEqual([elsewhere]);
    // The old node is off the graph, and the line's subgraph is the only place its id used to be.
    expect(tableOnDisk()[old]).toBeUndefined();
    expect(nodeDirs()).toContain(ids[0]!);
    expect(await superworker.ledger.dag.validate()).toMatchObject({ ok: true });
  });
});

describe('dag split at the words layer', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function project(): { root: string; io: WordsIO } {
    const dir = mkdtempSync(join(tmpdir(), 'superworker-dag-split-words-'));
    dirs.push(dir);
    return { root: dir, io: { root: dir, homeDir: join(dir, '_home') } };
  }

  function idOn(line: string): string {
    return /^Node created: (\S+)/u.exec(line)![1]!;
  }

  it('the word table prints and routes it: dag help lists the split verb, and its own page carries --from-file', async () => {
    const { io } = project();
    const help = await answer(['dag', 'help'], io);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('Replace one not-yet-started node with a subgraph');
    const page = await answer(['dag', 'split', '--help'], io);
    expect(page.stdout).toContain('--from-file');
  });

  it('--from-file replaces the node and answers one created line per row plus what crossed the seam', async () => {
    const { root: projectRoot, io } = project();
    await answer(['init'], io);
    const old = idOn((await answer(['dag', 'add', 'a coarse node'], io)).stdout);
    const after = idOn((await answer(['dag', 'add', 'the work after', '--depends-on', old], io)).stdout);

    const file = join(projectRoot, 'subgraph.json');
    writeFileSync(
      file,
      JSON.stringify([
        { ref: 'a', title: 'first half' },
        { ref: 'b', title: 'second half', depends_on: ['a'] },
      ]),
    );

    const result = await answer(['dag', 'split', old, '--from-file', file], io);
    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.trim().split('\n');
    expect(lines[0]).toMatch(/^Replaced: \S+ {2}\(a coarse node\)/u);
    const created = lines.filter((line) => line.startsWith('Node created:'));
    expect(created).toHaveLength(2);
    // The receipt names each created node's directory, the same line `dag add` answers with.
    const dirs = lines.filter((line) => line.startsWith('Node dir:'));
    expect(dirs).toHaveLength(2);
    expect(lines.join('\n')).not.toContain('Spec path');
    expect(lines).toContain('Inherited upstream: none');
    expect(lines).toContain('Took over downstream: 1 node(s) → 1 exit node(s)');

    const nodes = JSON.parse(readFileSync(join(projectRoot, '.superworker', 'ideas.json'), 'utf8')).nodes;
    const [first, second] = created.map((line) => idOn(line));
    expect(nodes[second!].dependencies).toEqual([first]);
    expect(nodes[after].dependencies).toEqual([second]);
    expect(nodes[old]).toBeUndefined();

    const checked = await answer(['dag', 'validate'], io);
    expect(checked.code).toBe(0);
    expect(checked.stdout).toContain('PASS  check=no_cycles');
    expect(checked.stdout).toContain('PASS  check=no_dangling');
  });

  it('no --from-file is a usage refusal (exit 2) and nothing is written', async () => {
    const { root: projectRoot, io } = project();
    await answer(['init'], io);
    const old = idOn((await answer(['dag', 'add', 'a coarse node'], io)).stdout);
    const before = readFileSync(join(projectRoot, '.superworker', 'ideas.json'));

    const refused = await answer(['dag', 'split', old], io);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('takes the replacement subgraph from a file');
    expect(readFileSync(join(projectRoot, '.superworker', 'ideas.json')).equals(before)).toBe(true);
  });

  it('a started node answers its own code (2), the engine sentence, and not one byte moves', async () => {
    const { root: projectRoot, io } = project();
    await answer(['init'], io);
    const old = idOn((await answer(['dag', 'add', 'already delivered'], io)).stdout);
    await answer(['dag', 'status', old, 'completed'], io);
    const before = readFileSync(join(projectRoot, '.superworker', 'ideas.json'));
    const file = join(projectRoot, 'subgraph.json');
    writeFileSync(file, JSON.stringify([{ title: 'never lands' }]));

    const refused = await answer(['dag', 'split', old, '--from-file', file], io);
    expect(refused.code).toBe(2);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toContain('already delivered');
    expect(readFileSync(join(projectRoot, '.superworker', 'ideas.json')).equals(before)).toBe(true);
  });
});
