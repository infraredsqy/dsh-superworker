import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createConfigNamespace, type KnobSpec } from '../src/config';
import { createCyclesNamespace } from '../src/cycles';
import { isRecordError } from '../src/errors';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { readNodeTable } from '../src/graph';
import { recordPaths } from '../src/paths';
import { answer } from '../src/words/router';
import { createSessionsNamespace } from '../src/sessions';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * The `nodes` table of `ideas.json` has one reading in the engine (`graph.readNodeTable`), and every
 * verb that needs the graph asks it: the dag verbs, the planner, the settings chain's node layer, the
 * session book and the line verbs. Two invariants of that reading are pinned here, and neither pins
 * how it is done:
 *
 * - **one rejection**: a document whose top level is not a JSON object (an array, a bare word, a
 *   number, `null`) is refused with the same decidable answer wherever it is met. Reading it as an
 *   empty graph would let every verb answer "there is no node on this graph" from a record that says
 *   nothing of the kind — so a bad document is one refusal, not six guesses.
 * - **the table owns its keys**: a name every object inherits (`toString`, `constructor`, `__proto__`)
 *   is not a node anywhere, while an own key of that same spelling is a node everywhere — the question
 *   is ownership, not the spelling.
 *
 * What a *missing* key reads as is pinned alongside: an absent `nodes` table is an empty graph to every
 * verb (never a crash), and a cell inside the table that cannot be a node record is dropped by the one
 * reading, so every verb sees the same table.
 *
 * Ownership holds on the **write** side too: landing a record rewrites the whole document (the issue
 * pool and the graph sort their keys deeply), so a rebuild of a table that lost an own key would drop a
 * node from disk while the verb reported success — the row that was just written being the one to go.
 */

/** A plugin-style knob taking the whole chain, so a `{ node }` read reaches the node layer's gate. */
const DECLARED: Record<string, KnobSpec> = {
  proj_depth: { kind: 'number', default: 6, summary: 'a knob walking the whole chain' },
};

let pristine: PristineRig;
let root: string;
let home: string;

beforeAll(async () => {
  pristine = await makePristineRig('superworker-node-table-pristine-');
});

afterAll(() => {
  pristine.cleanup();
});

function useFreshRoot(): void {
  beforeEach(() => {
    root = pristine.fresh('superworker-node-table-');
    home = join(root, '_home');
    mkdirSync(home, { recursive: true });
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });
}

function ideasPath(): string {
  return join(root, '.superworker', 'ideas.json');
}

/** Plant the whole ideas.json document as raw text (how a hand merge or hand edit gets here). */
function plantDocument(body: string): void {
  writeFileSync(ideasPath(), body, 'utf8');
}

/** The code of a refusal, or `null` when the call answered instead of refusing. */
async function refusalCodeOf(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (error) {
    return isRecordError(error) ? error.code : `(not a RecordError: ${String(error)})`;
  }
}

/**
 * Every verb that needs the graph, each asking it once: the six readers, the three remaining read
 * verbs (`info` / `context` / `specPath`), the nine graph-changing verbs (they read the table under
 * the lock, so a bad document stops them at the same gate), the planner, the settings chain's node
 * layer, the session book, the line verbs and the check-up's record face.
 *
 * The exception is a criterion, not a list: a verb that meets an earlier gate (the layer gate, the
 * line gate) answers that gate's code and is not collected, because its answer says nothing about
 * the node table's reading. `conductor.prepare` / `conductor.dispatchPreview` /
 * `conductor.settlePreview` are left out — with no active line, the line gate answers
 * `cycle_not_found` before the graph is ever asked. The settings verbs meet no such gate:
 * `DECLARED` takes the whole chain, so `{ node }` reaches the reading.
 */
function graphVerbs(): Array<[string, () => Promise<unknown>]> {
  const superworker = open(root);
  const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: DECLARED });
  const sessions = createSessionsNamespace(root);
  const cycles = createCyclesNamespace(root);
  const dag = superworker.ledger.dag;
  return [
    ['dag.get', () => dag.get('a')],
    ['dag.info', () => dag.info('a')],
    ['dag.context', () => dag.context('a')],
    ['dag.specPath', () => dag.specPath('a')],
    ['dag.list', () => dag.list()],
    ['dag.validate', () => dag.validate()],
    ['dag.search', () => dag.search('a')],
    ['dag.add', () => dag.add({ title: 'a new node' })],
    ['dag.addMany', () => dag.addMany([{ title: 'a new node' }])],
    ['dag.update', () => dag.update('a', { title: 'renamed' })],
    ['dag.remove', () => dag.remove('a', { force: true })],
    ['dag.link', () => dag.link('a', 'b')],
    ['dag.unlink', () => dag.unlink('a', 'b')],
    ['dag.setStatus', () => dag.setStatus('a', 'todo')],
    ['dag.approve', () => dag.approve('a')],
    ['dag.revive', () => dag.revive('a')],
    ['conductor.next', () => superworker.conductor.next()],
    ['conductor.doctor', () => superworker.conductor.doctor()],
    ['config.get { node }', () => config.get('proj_depth', { node: 'a' })],
    ['config.set { node }', () => config.set('proj_depth', 1, { node: 'a' })],
    ['config.unset { node }', () => config.unset('proj_depth', { node: 'a' })],
    ['sessions.list', () => sessions.list()],
    ['sessions.show', () => sessions.show('a')],
    ['cycles.start', () => cycles.start({ id: 'c1', nodes: ['a'] })],
  ];
}

describe('a bad document is one refusal, wherever the graph is read', () => {
  // Share one initialized root across the 4 non-object JSON shapes: each iteration only overwrites
  // `ideas.json` and verifies no verb touches or repairs it.
  beforeAll(() => {
    root = pristine.fresh('superworker-node-table-bad-');
    home = join(root, '_home');
    mkdirSync(home, { recursive: true });
    // One session note is required, not decoration: with none planted, the listing answers `[]`
    // off an empty notes directory and never reaches the table at all.
    mkdirSync(join(root, '.superworker', 'meta', 'sessions'), { recursive: true });
    writeFileSync(
      join(root, '.superworker', 'meta', 'sessions', 'a.json'),
      JSON.stringify({ v: 1, discussion: [{ session: 's', host: 'dsh', at: null }], run: [] }),
      'utf8',
    );
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it.each(['[]', '"x"', '123', 'null'])(
    'ideas.json is valid JSON but not an object (%s): every verb refuses with the same code',
    async (body) => {
      plantDocument(body);
      // The writers refuse *before* touching the document: a bad shape is not repaired into an
      // empty graph and written back.
      const planted = readFileSync(ideasPath(), 'utf8');
      const codes = new Map<string, string | null>();
      for (const [verb, call] of graphVerbs()) codes.set(verb, await refusalCodeOf(call));

      // One answer for every reader.
      for (const [verb, code] of codes) expect(code, verb).toBe('parse_failure');
      expect(readFileSync(ideasPath(), 'utf8')).toBe(planted);
    },
  );

  it('an unparsable document is refused the same way by that same one reading', async () => {
    plantDocument('{ this document does not parse');
    expect(await refusalCodeOf(() => readNodeTable(recordPaths(root)))).toBe('parse_failure');
    expect(await refusalCodeOf(() => open(root).ledger.dag.list())).toBe('parse_failure');
  });
});

describe('what a missing key reads as: one table, so every verb sees the same graph', () => {
  useFreshRoot();
  it('an absent nodes table is an empty graph to every verb, never a crash', async () => {
    plantDocument('{"some_other_section": {"kept": true}}');

    // The reading fills the table in and carries the rest of the document back.
    const read = await readNodeTable(recordPaths(root));
    expect(read.nodes).toEqual({});
    expect(read.data.some_other_section).toEqual({ kept: true });

    expect(await open(root).ledger.dag.list()).toEqual([]);
    expect(await open(root).ledger.dag.validate()).toMatchObject({ ok: true, total: 0 });
    expect(await createSessionsNamespace(root).list()).toEqual([]);
    const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: DECLARED });
    expect(await refusalCodeOf(() => config.get('proj_depth', { node: 'a' }))).toBe('node_not_found');
    // The graph's own reading answers first: the opening id resolves against nothing.
    await expect(createCyclesNamespace(root).start({ id: 'c1', nodes: ['a'] }))
      .rejects.toThrow('not found');
  });

  it('cells that cannot be a node record are dropped by the one reading, so no verb reads a phantom node', async () => {
    plantDocument(JSON.stringify({
      nodes: {
        real: { title: 'the real one', status: 'todo', mode: 'auto', dependencies: [] },
        nulled: null,
        worded: 'not a node',
        listed: ['not', 'a', 'node'],
      },
    }));
    const read = await readNodeTable(recordPaths(root));
    expect(Object.keys(read.nodes)).toEqual(['real']);

    const rows = await open(root).ledger.dag.list();
    expect(rows.map((row) => row.id)).toEqual(['real']);
    expect(await open(root).ledger.dag.validate()).toMatchObject({ total: 1 });
  });

  it('a nodes cell that is not a table at all reads as an empty graph (never as index-keyed nodes)', async () => {
    // An array is the likeliest hand-merge shape here: reading it as a table would mint nodes
    // named "0", "1", … off cells that were never node records.
    plantDocument('{"nodes": [{"title": "a"}, {"title": "b"}]}');
    expect((await readNodeTable(recordPaths(root))).nodes).toEqual({});
    expect(await open(root).ledger.dag.list()).toEqual([]);
  });
});

describe('the table owns its keys: an inherited name is no node', () => {
  useFreshRoot();
  it.each(['toString', 'constructor', '__proto__'])(
    'a spelling that only names an inherited key (%s) is no node on any verb',
    async (name) => {
      plantDocument('{"nodes": {"real": {"title": "the real one", "status": "todo", "mode": "auto", "dependencies": []}}}');
      const superworker = open(root);
      const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: DECLARED });
      const sessions = createSessionsNamespace(root);

      // A read answers "no such node", never a borrowed function or a phantom record.
      expect(await superworker.ledger.dag.get(name)).toBeNull();
      await expect(superworker.ledger.dag.info(name)).rejects.toThrow('not found');
      expect(await refusalCodeOf(() => config.get('proj_depth', { node: name }))).toBe('node_not_found');
      expect(await refusalCodeOf(() => config.set('proj_depth', 1, { node: name }))).toBe('node_not_found');
      // The book of session notes resolves ids against the same table.
      await expect(sessions.show(name)).rejects.toThrow('not found');
      // The reading itself says so: the table is an own-key table, not a wider layer.
      expect(Object.hasOwn((await readNodeTable(recordPaths(root))).nodes, name)).toBe(false);
    },
  );

  it('an own key of that same spelling is a node everywhere: ownership is the question, not the word', async () => {
    // A blacklist of suspicious names would refuse these; the table owns them, so they are nodes.
    plantDocument('{"nodes": {"constructor": {"title": "owned", "status": "todo", "mode": "auto", "dependencies": []}}}');
    const superworker = open(root);
    expect(await superworker.ledger.dag.get('constructor')).toMatchObject({ title: 'owned' });
    expect((await superworker.ledger.dag.list()).map((row) => row.id)).toEqual(['constructor']);
    const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: DECLARED });
    expect(await config.get('proj_depth', { node: 'constructor' })).toEqual({ value: 6, source: 'builtin' });
  });

  it('an own `__proto__` key is a node on every verb: the one spelling whose assignment is special', async () => {
    // `__proto__` is the one own key whose *assignment* on a plain object sets the prototype
    // instead of creating a key. Every derivative below the reading (adjacency, reverse adjacency,
    // score tables, cycle colouring) rebuilds a keyed table; one accumulating into a plain `{}`
    // would lose this node while its neighbours kept it.
    plantDocument(JSON.stringify({
      nodes: {
        ['__proto__']: { title: 'owned proto', status: 'todo', mode: 'auto', dependencies: [] },
        real: { title: 'the real one', status: 'todo', mode: 'auto', dependencies: [] },
      },
    }));
    const superworker = open(root);
    const dag = superworker.ledger.dag;
    const config = createConfigNamespace(root, { homeDir: home, declaredKnobs: DECLARED });
    const sessions = createSessionsNamespace(root);
    const cycles = createCyclesNamespace(root);

    expect(Object.hasOwn((await readNodeTable(recordPaths(root))).nodes, '__proto__')).toBe(true);
    expect(await dag.get('__proto__')).toMatchObject({ title: 'owned proto' });
    const info = await dag.info('__proto__');
    expect(info).toMatchObject({ id: '__proto__', title: 'owned proto' });
    // The two readings are numbers per the record contract: a score table that dropped this node
    // would hand back the empty object it inherited.
    expect(typeof info.urgency_level).toBe('number');
    expect(typeof info.importance_score).toBe('number');
    // `context` walks the graph layer's reverse adjacency, and it must answer, not throw.
    const context = await dag.context('__proto__');
    expect(context.id).toBe('__proto__');
    expect(context.upstream).toEqual([]);
    expect(context.downstream).toEqual([]);
    expect((await dag.specPath('__proto__')).replaceAll('\\', '/')).toBe(
      join(root, '.superworker', 'nodes', '__proto__', 'spec.md').replaceAll('\\', '/'),
    );
    expect((await dag.search('owned proto')).map((hit) => hit.id)).toEqual(['__proto__']);
    const listed = (await dag.list()).find((row) => row.id === '__proto__');
    expect(listed).toBeDefined();
    expect(typeof listed?.urgency_level).toBe('number');
    expect(typeof listed?.importance_score).toBe('number');
    expect(await dag.validate()).toMatchObject({ ok: true, total: 2, status_counts: { todo: 2 } });
    expect(await sessions.show('__proto__')).toMatchObject({ node: '__proto__', title: 'owned proto' });
    expect(await config.get('proj_depth', { node: '__proto__' })).toEqual({ value: 6, source: 'builtin' });
    // A line colors and pins it like any other node — the ranking runs over the same score tables.
    const line = await cycles.start({ id: 'c1', nodes: ['__proto__', 'real'] });
    expect(line.holding.map((cell) => cell.id)).toContain('__proto__');
  });

  it('the machine view keyed by node id carries an own `__proto__` key too', async () => {
    // `session list --json` builds its own table keyed by node id: the same spelling would set a
    // prototype there and drop the row from the output a machine reads.
    plantDocument(JSON.stringify({
      nodes: {
        ['__proto__']: { title: 'owned proto', status: 'todo', mode: 'auto', dependencies: [] },
        real: { title: 'the real one', status: 'todo', mode: 'auto', dependencies: [] },
      },
    }));
    mkdirSync(join(root, '.superworker', 'meta', 'sessions'), { recursive: true });
    for (const node of ['__proto__', 'real']) {
      writeFileSync(
        join(root, '.superworker', 'meta', 'sessions', `${node}.json`),
        JSON.stringify({ v: 1, discussion: [{ session: 's', host: 'dsh', at: null }], run: [] }),
        'utf8',
      );
    }
    const out = await answer(['session', 'list', '--json'], {
      root,
      homeDir: home,
      executor: new SimulatedExecutor(),
      openerAvailable: true,
    });
    const viewed = JSON.parse((out as { stdout: string }).stdout) as Record<string, unknown>;
    expect(Object.keys(viewed).sort()).toEqual(['__proto__', 'real']);
    expect((out as { stdout: string }).stdout).toContain('"__proto__"');
  });

  it('a cycle running through an own `__proto__` key is caught, like the same cycle spelled with any other id', async () => {
    // A DFS over a plain `{}` never marks this node, so a real cycle through it would read
    // `ok: true` — the check-up certifying a graph it had not walked.
    plantDocument('{"nodes": {' +
      '"__proto__": {"title": "p", "status": "todo", "mode": "auto", "dependencies": ["real"]},' +
      '"real": {"title": "r", "status": "todo", "mode": "auto", "dependencies": ["__proto__"]}}}');
    const report = await open(root).ledger.dag.validate();
    expect(report.ok).toBe(false);
    expect(report.total).toBe(2);
    expect(report.problems.some((problem) => problem.kind === 'no_cycles')).toBe(true);

    // The control is the same graph under an ordinary spelling: the verdict has to agree.
    plantDocument('{"nodes": {' +
      '"p": {"title": "p", "status": "todo", "mode": "auto", "dependencies": ["real"]},' +
      '"real": {"title": "r", "status": "todo", "mode": "auto", "dependencies": ["p"]}}}');
    expect((await open(root).ledger.dag.validate()).ok).toBe(false);
  });

  it('a write over a document carrying an own `__proto__` key keeps that cell on disk', async () => {
    // Landing a record sorts its keys deeply, rebuilding every table; a rebuild into a plain `{}`
    // assigns this key onto the prototype, so the node would vanish from disk while the verb
    // reported success.
    plantDocument(JSON.stringify({
      nodes: {
        ['__proto__']: { title: 'owned proto', status: 'todo', mode: 'auto', dependencies: [] },
        real: { title: 'the real one', status: 'todo', mode: 'auto', dependencies: [] },
      },
      note_top: { kept: true },
    }));
    const dag = open(root).ledger.dag;
    expect(await dag.setStatus('__proto__', 'completed')).toMatchObject({ title: 'owned proto' });

    // On disk the cell is still a key of the table.
    const landed = JSON.parse(readFileSync(ideasPath(), 'utf8')) as { nodes: Record<string, unknown>; note_top: unknown };
    expect(Object.keys(landed.nodes)).toContain('__proto__');
    expect(readFileSync(ideasPath(), 'utf8')).toContain('"__proto__"');
    expect(await dag.get('__proto__')).toMatchObject({ title: 'owned proto', status: 'completed' });
    expect(await dag.validate()).toMatchObject({ ok: true, total: 2 });
    expect(landed.note_top).toEqual({ kept: true });

    // A creating write lands beside it; it does not replace it.
    await dag.add({ title: 'delta' });
    const afterAdd = JSON.parse(readFileSync(ideasPath(), 'utf8')) as { nodes: Record<string, unknown> };
    expect(Object.keys(afterAdd.nodes)).toContain('__proto__');
    expect(await dag.get('__proto__')).toMatchObject({ title: 'owned proto' });
  });
});
