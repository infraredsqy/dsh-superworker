import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { open } from '../src/open';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * The graph command face: add, update, link, the three states, approval, revival, single-node
 * reads and the gates. Only invariants are pinned — a rejection has to give its reason
 * (dependents listed, the cycle spelt out), timestamps move where they should, keys that should
 * go are dropped; internal details (the read/write order inside) are not pinned.
 */

let root: string;
let superworker: ReturnType<typeof open>;

const MICRO_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The pristine template, built once for the whole file; every case copies it in (`makePristineRig`). */
let pristine: PristineRig;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-dag-cmd-pristine-');
});

beforeEach(() => {
  root = pristine.fresh('superworker-dag-cmd-');
  superworker = open(root);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
  superworker = undefined!;
});

afterAll(() => {
  pristine.cleanup();
});

describe('add: registering a node', () => {
  it('the default shape: todo, auto, no dependencies, and weight only gets a key when really given', async () => {
    const plain = await superworker.ledger.dag.add({ title: 'plain node' });
    expect(plain).toMatchObject({
      title: 'plain node',
      status: 'todo',
      mode: 'auto',
      dependencies: [],
    });
    expect(plain.weight).toBeUndefined();
    // A person-added node carries no `inserted_by`: that cell is a plugin's signature.
    expect(plain.inserted_by).toBeUndefined();
    expect(plain.created_at).toBe(plain.updated_at);
    expect(plain.created_at).toMatch(MICRO_SHAPE);

    const dressed = await superworker.ledger.dag.add({
      title: 'dressed up',
      weight: 'light',
      mode: 'checkpoint',
    });
    expect(dressed.weight).toBe('light');
    expect(dressed.mode).toBe('checkpoint');
  });

  it('an empty title is rejected', async () => {
    await expect(superworker.ledger.dag.add({ title: '' })).rejects.toThrow('title cannot be empty');
  });

  it('the node directory is created and holds nothing yet; specPath hands out the location before the file exists', async () => {
    const node = await superworker.ledger.dag.add({ title: 'the one with a directory' });
    const dir = join(root, '.superworker', 'nodes', node.id);
    expect(existsSync(dir)).toBe(true);
    // Absence of the file expresses "no requirements written yet": add pre-creates no spec.md.
    expect(existsSync(join(dir, 'spec.md'))).toBe(false);
    // specPath asks the layout, not the disk.
    const specPath = await superworker.ledger.dag.specPath(node.id);
    expect(specPath).toBe(join(dir, 'spec.md').split('\\').join('/'));
  });

  it('depends_on pointing at a node that does not exist: the add refuses before any byte moves — the graph keeps no trace and no node directory is ever created', async () => {
    await expect(
      superworker.ledger.dag.add({ title: 'dangling', depends_on: ['not-a-node'] }),
    ).rejects.toThrow('dependency not-a-node not found');
    const graph = await superworker.ledger.dag.list();
    expect(graph).toEqual([]);
    expect(existsSync(join(root, '.superworker', 'nodes', 'not-a-node'))).toBe(false);
    // The dependency is resolved before the node's own directory is set up: nothing of this call
    // was ever on the disk, so there is no orphan and no rollback either.
    const nodesDir = join(root, '.superworker', 'nodes');
    if (existsSync(nodesDir)) expect(readdirSync(nodesDir)).toEqual([]);
  });

  it('a dependency spelling that is only an inherited key (toString) is not a node: the add is refused and the graph keeps no trace', async () => {
    // The node table is a plain object: a membership test that walked the prototype would read
    // `toString` as a member and let a phantom edge land; the check owns the table, so the
    // spelling refuses like any unknown name.
    await expect(
      superworker.ledger.dag.add({ title: 'phantom edge', depends_on: ['toString'] }),
    ).rejects.toThrow('dependency toString not found');
    const graph = await superworker.ledger.dag.list();
    expect(graph).toEqual([]);
  });
});

describe('update: changing a node', () => {
  it('changing title or mode all touch updated_at', async () => {
    const node = await superworker.ledger.dag.add({ title: 'old title' });
    const updated = await superworker.ledger.dag.update(node.id, { title: 'new title', mode: 'manual' });
    expect(updated.title).toBe('new title');
    expect(updated.mode).toBe('manual');
    expect(updated.updated_at > node.updated_at).toBe(true);
  });

  it('writing weight back to standard drops the key', async () => {
    const node = await superworker.ledger.dag.add({ title: 'light and heavy', weight: 'light' });
    expect(node.weight).toBe('light');
    const standard = await superworker.ledger.dag.update(node.id, { weight: 'standard' });
    expect(standard.weight).toBeUndefined();
  });

  it('nothing changed means no record is written: updated_at does not move', async () => {
    const node = await superworker.ledger.dag.add({ title: 'the one that does not move' });
    const same = await superworker.ledger.dag.update(node.id, {});
    expect(same.updated_at).toBe(node.updated_at);
  });
});

describe('link / unlink: dependency edges', () => {
  it('a self edge is rejected', async () => {
    const node = await superworker.ledger.dag.add({ title: 'itself' });
    await expect(superworker.ledger.dag.link(node.id, node.id)).rejects.toThrow('self-dependency');
  });

  it('a cycle is rejected: the edge is not added and no timestamp is touched', async () => {
    const a = await superworker.ledger.dag.add({ title: 'A' });
    const b = await superworker.ledger.dag.add({ title: 'B', depends_on: [a.id] });
    await expect(superworker.ledger.dag.link(a.id, b.id)).rejects.toThrow(/cycle detected: .* → .*/);
    const after = await superworker.ledger.dag.get(a.id);
    expect(after!.dependencies).toEqual([]);
    expect(after!.updated_at).toBe(a.updated_at);
  });

  it('adding a duplicate edge is a no-op, but the timestamp still moves and the record is still written', async () => {
    const a = await superworker.ledger.dag.add({ title: 'A' });
    const b = await superworker.ledger.dag.add({ title: 'B', depends_on: [a.id] });
    await superworker.ledger.dag.link(b.id, a.id);
    const after = await superworker.ledger.dag.get(b.id);
    expect(after!.dependencies).toEqual([a.id]);
    expect(after!.updated_at > b.updated_at).toBe(true);
  });

  it('link takes a list as one batch: every edge lands, and one missing dependency refuses all of them', async () => {
    const first = await superworker.ledger.dag.add({ title: 'first' });
    const second = await superworker.ledger.dag.add({ title: 'second' });
    const node = await superworker.ledger.dag.add({ title: 'batch dependent' });

    await superworker.ledger.dag.link(node.id, [first.id, second.id]);
    const wired = await superworker.ledger.dag.get(node.id);
    expect(wired!.dependencies).toEqual([first.id, second.id]);

    const stale = wired!.updated_at;
    await expect(
      superworker.ledger.dag.link(node.id, [first.id, 'missing']),
    ).rejects.toThrow('node missing not found');
    const afterRefusal = await superworker.ledger.dag.get(node.id);
    // Nothing of the refused batch is written — not the timestamp, not the edge that did resolve.
    expect(afterRefusal!.dependencies).toEqual([first.id, second.id]);
    expect(afterRefusal!.updated_at).toBe(stale);
  });

  it('a dependency that does not exist is rejected', async () => {
    const node = await superworker.ledger.dag.add({ title: 'A' });
    await expect(superworker.ledger.dag.link(node.id, 'missing')).rejects.toThrow('node missing not found');
  });

  it('removing an edge touches the timestamp; an edge already gone, with the node still on the graph, is nothing to do and writes nothing', async () => {
    const a = await superworker.ledger.dag.add({ title: 'A' });
    const b = await superworker.ledger.dag.add({ title: 'B', depends_on: [a.id] });
    await superworker.ledger.dag.unlink(b.id, a.id);
    const after = await superworker.ledger.dag.get(b.id);
    expect(after!.dependencies).toEqual([]);
    expect(after!.updated_at > b.updated_at).toBe(true);

    const stale = after!.updated_at;
    await superworker.ledger.dag.unlink(b.id, a.id);
    const final = await superworker.ledger.dag.get(b.id);
    expect(final!.updated_at).toBe(stale);
  });

  it('a mistyped dependency (no such node on the graph) stops on the spot', async () => {
    const a = await superworker.ledger.dag.add({ title: 'A' });
    await expect(superworker.ledger.dag.unlink(a.id, 'typo')).rejects.toThrow('node typo not found');
  });

  it('removing an edge takes a unique prefix', async () => {
    const a = await superworker.ledger.dag.add({ title: 'A' });
    const b = await superworker.ledger.dag.add({ title: 'B', depends_on: [a.id] });
    await superworker.ledger.dag.unlink(b.id, a.id.slice(0, 8));
    const after = await superworker.ledger.dag.get(b.id);
    expect(after!.dependencies).toEqual([]);
  });
});

describe('setStatus / approve / revive: the three states and delivery', () => {
  it('landing on completed writes the completion timestamp; leaving drops it', async () => {
    const node = await superworker.ledger.dag.add({ title: 'the delivered one' });
    const done = await superworker.ledger.dag.setStatus(node.id, 'completed');
    expect(done.status).toBe('completed');
    expect(done.completed_at).toBe(done.updated_at);
    expect(done.completed_at).toMatch(MICRO_SHAPE);

    const back = await superworker.ledger.dag.setStatus(node.id, 'todo');
    expect(back.status).toBe('todo');
    expect(back.completed_at).toBeUndefined();
    // Leaving completed never drops approved_at: whether an approval still counts is the
    // criterion's question, not the writer's.
    expect(back.approved_at).toBeUndefined();
  });

  it('a status outside the vocabulary is rejected', async () => {
    const node = await superworker.ledger.dag.add({ title: 'well behaved' });
    await expect(superworker.ledger.dag.setStatus(node.id, 'done' as never)).rejects.toThrow('invalid status');
  });

  it('an undelivered node is refused approval, and the refusal names which node it is', async () => {
    const node = await superworker.ledger.dag.add({ title: 'not done yet' });
    await expect(superworker.ledger.dag.approve(node.id)).rejects.toThrow(
      new RegExp(`^node ${node.id}.*has not been delivered yet`),
    );
  });

  it('approval writes the timestamp it is given and moves updated_at with it', async () => {
    const node = await superworker.ledger.dag.add({ title: 'the delivered one' });
    await superworker.ledger.dag.setStatus(node.id, 'completed');
    const at = '2026-01-02T03:04:05.000006Z';
    const approved = await superworker.ledger.dag.approve(node.id, at);
    expect(approved.approved_at).toBe(at);
    expect(approved.updated_at).toBe(at);
  });

  it('a default approval timestamp takes now (microsecond shape)', async () => {
    const node = await superworker.ledger.dag.add({ title: 'the delivered one' });
    await superworker.ledger.dag.setStatus(node.id, 'completed');
    const approved = await superworker.ledger.dag.approve(node.id);
    expect(approved.approved_at).toMatch(MICRO_SHAPE);
  });

  it('revive works only on shelved; any other state points at status', async () => {
    const node = await superworker.ledger.dag.add({ title: 'the shelved one' });
    await expect(superworker.ledger.dag.revive(node.id)).rejects.toThrow('node is not shelved');
    await superworker.ledger.dag.setStatus(node.id, 'shelved');
    const revived = await superworker.ledger.dag.revive(node.id);
    expect(revived.status).toBe('todo');
    expect(revived.updated_at > node.updated_at).toBe(true);
    await superworker.ledger.dag.setStatus(node.id, 'completed');
    await expect(superworker.ledger.dag.revive(node.id)).rejects.toThrow(/status="completed"/);
  });
});

describe('remove: taking a node away', () => {
  it('with dependents it is refused and they are listed; only force removes it and tears the edges apart', async () => {
    const a = await superworker.ledger.dag.add({ title: 'the depended-on one' });
    const b = await superworker.ledger.dag.add({ title: 'dependent', depends_on: [a.id] });
    await expect(superworker.ledger.dag.remove(a.id)).rejects.toThrow(
      new RegExp(`the following nodes depend on this node:\\s*${b.id}\\s+dependent`),
    );
    expect(await superworker.ledger.dag.get(a.id)).not.toBeNull();

    await superworker.ledger.dag.remove(a.id, { force: true });
    expect(await superworker.ledger.dag.get(a.id)).toBeNull();
    const survivor = await superworker.ledger.dag.get(b.id);
    expect(survivor!.dependencies).toEqual([]);
    expect(existsSync(join(root, '.superworker', 'nodes', a.id))).toBe(false);
  });

  it('a node with no dependents is removed straight away and its directory goes with it', async () => {
    const node = await superworker.ledger.dag.add({ title: 'alone' });
    await superworker.ledger.dag.remove(node.id);
    expect(await superworker.ledger.dag.get(node.id)).toBeNull();
    expect(existsSync(join(root, '.superworker', 'nodes', node.id))).toBe(false);
  });

  it('the line account lets go of the removed id: no subgraph colors it and no roster holds it', async () => {
    const node = await superworker.ledger.dag.add({ title: 'colored and held' });
    await superworker.ledger.cycles.create({ id: 'line-rm', title: 'the line' });
    await superworker.ledger.cycles.attach('line-rm', node.id);
    await superworker.ledger.cycles.hold('line-rm', node.id);
    await superworker.ledger.dag.remove(node.id);
    const line = await superworker.ledger.cycles.show('line-rm');
    // Absent is the empty subgraph: a line that colored nothing keeps no `nodes` key.
    expect(line.nodes).toBeUndefined();
    expect(line.holding).toEqual([]);
  });

  it('the walked history lets go too: no path step keeps naming the removed node', async () => {
    const walked = await superworker.ledger.dag.add({ title: 'walked and then taken away' });
    await superworker.ledger.cycles.create({ id: 'line-path', title: 'the line' });
    await superworker.ledger.cycles.hold('line-path', walked.id);
    await superworker.ledger.cycles.close('line-path', { node: walked.id, result: 'completed' });
    expect((await superworker.ledger.cycles.show('line-path')).path).toHaveLength(1);

    await superworker.ledger.dag.remove(walked.id);
    const line = await superworker.ledger.cycles.show('line-path');
    // A path step naming a node the graph no longer holds is a reference to nothing: it goes with
    // the node, and the record on disk does not cite the id any more.
    expect(line.path).toEqual([]);
    expect(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')).not.toContain(walked.id);
  });

  it('a record that cannot be read refuses the whole call: the node stays, and the line account is not rewritten', async () => {
    // Taking the id out of the subgraphs and rosters is part of taking the node away, so an
    // unreadable line account refuses the call before a byte moves (stated in `docs/api.md`);
    // a node removed with lines still naming it is the dangling record `doctor` reports.
    const node = await superworker.ledger.dag.add({ title: 'kept because the lines cannot be read' });
    await superworker.ledger.cycles.create({ id: 'line-broken', title: 'the line' });
    await superworker.ledger.cycles.attach('line-broken', node.id);
    const ideasPath = join(root, '.superworker', 'ideas.json');
    const statePath = join(root, '.superworker', 'state.json');
    const ideasBefore = readFileSync(ideasPath, 'utf8');
    const stateBefore = readFileSync(statePath, 'utf8');
    writeFileSync(statePath, '{ this line account does not parse', 'utf8');

    await expect(superworker.ledger.dag.remove(node.id)).rejects.toThrow(/parse failure/u);
    expect(readFileSync(ideasPath, 'utf8')).toBe(ideasBefore);
    expect(readFileSync(statePath, 'utf8')).toBe('{ this line account does not parse');
    expect(await superworker.ledger.dag.get(node.id)).not.toBeNull();
  });

  it('a node that does not exist is rejected', async () => {
    await expect(superworker.ledger.dag.remove('ghost')).rejects.toThrow('node ghost not found');
  });
});

describe('get / specPath: single-node reads', () => {
  it('a node not on the graph comes back as null', async () => {
    expect(await superworker.ledger.dag.get('nobody')).toBeNull();
  });

  it('a spelling that only names an inherited key (toString) is no node: get answers null, never a borrowed function', async () => {
    const node = await superworker.ledger.dag.add({ title: 'findable' });
    expect(await superworker.ledger.dag.get('toString')).toBeNull();
    expect((await superworker.ledger.dag.get(node.id))!.title).toBe('findable');
  });

  it('a unique prefix matches, and an ambiguous prefix is rejected', async () => {
    const node = await superworker.ledger.dag.add({ title: 'findable' });
    expect((await superworker.ledger.dag.get(node.id.slice(0, 8)))!.title).toBe('findable');
    // The ambiguous spelling is planted, not hoped for: two nodes sharing an id prefix (the shape
    // a truncated hand merge lands), so the rejection branch runs on every run.
    const shared = 'dddddddd-4444-4ddd-8ddd-';
    const twins = [`${shared}dddddddddd`, `${shared}ddddddddde`];
    const ideasJson = join(root, '.superworker', 'ideas.json');
    const ideas = JSON.parse(readFileSync(ideasJson, 'utf8')) as { nodes: Record<string, unknown> };
    for (const id of twins) {
      ideas.nodes[id] = {
        title: 'a twin of the findable one',
        status: 'todo',
        mode: 'auto',
        dependencies: [],
        created_at: '2026-01-01T00:00:00.000000Z',
        updated_at: '2026-01-01T00:00:00.000000Z',
      };
    }
    const { atomicWriteJson, jsonOptionsForRecord } = await import('../src/jsonio');
    await atomicWriteJson(ideasJson, ideas, jsonOptionsForRecord('ideas'));
    await expect(superworker.ledger.dag.get('dddddddd')).rejects.toThrow('matches multiple nodes');
    // The full spelling still answers, next to its planted twins.
    expect((await superworker.ledger.dag.get(node.id))!.title).toBe('findable');
  });
});

describe('the init gate: a `.superworker` that was never init-ed gets not one byte', () => {
  it('add is rejected and the `.superworker` directory is never even created', async () => {
    const bare = mkdtempSync(join(tmpdir(), 'superworker-dag-gate-'));
    try {
      const naked = open(bare);
      await expect(naked.ledger.dag.add({ title: 'the one that cannot get in' })).rejects.toThrow(
        /was never init-ed .*Ask `init` first/,
      );
      expect(existsSync(join(bare, '.superworker'))).toBe(false);
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe('whole-file read-modify-write of ideas.json: other top-level keys stay as they are', () => {
  /** Plant an outside top-level key into ideas.json by hand (the shape a hand merge lands in). */
  async function plantForeignKey(): Promise<void> {
    const ideasJson = join(root, '.superworker', 'ideas.json');
    const data = JSON.parse(readFileSync(ideasJson, 'utf8')) as Record<string, unknown>;
    data.hand_merged = { keep: 'me', nested: { v: 1 } };
    const { atomicWriteJson, jsonOptionsForRecord } = await import('../src/jsonio');
    await atomicWriteJson(ideasJson, data, jsonOptionsForRecord('ideas'));
  }

  function readIdeasFile(): { nodes: Record<string, { title: string }>; hand_merged?: unknown } {
    return JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8'));
  }

  it('after update writes back the outside top-level key is still there and the nodes table changes as usual', async () => {
    const node = await superworker.ledger.dag.add({ title: 'A' });
    await plantForeignKey();
    await superworker.ledger.dag.update(node.id, { title: 'A changed' });
    const data = readIdeasFile();
    expect(data.hand_merged).toEqual({ keep: 'me', nested: { v: 1 } });
    expect(data.nodes[node.id]!.title).toBe('A changed');
  });

  it('after remove writes back the outside key is still there; when the nodes table was taken away whole, the write puts it back', async () => {
    const node = await superworker.ledger.dag.add({ title: 'B' });
    await plantForeignKey();
    await superworker.ledger.dag.remove(node.id);
    expect(readIdeasFile().hand_merged).toEqual({ keep: 'me', nested: { v: 1 } });

    // The nodes table taken away whole: the next write puts it back, outside keys stay.
    const ideasJson = join(root, '.superworker', 'ideas.json');
    const data = JSON.parse(readFileSync(ideasJson, 'utf8')) as Record<string, unknown>;
    delete data.nodes;
    const { atomicWriteJson, jsonOptionsForRecord } = await import('../src/jsonio');
    await atomicWriteJson(ideasJson, data, jsonOptionsForRecord('ideas'));
    await superworker.ledger.dag.add({ title: 'C' });
    const after = readIdeasFile();
    expect(after.hand_merged).toEqual({ keep: 'me', nested: { v: 1 } });
    expect(Object.keys(after.nodes)).toHaveLength(1);
  });
});
