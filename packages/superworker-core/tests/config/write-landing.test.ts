/**
 * Where a write lands: the machine file, the project file, a line's own record, a node's own file —
 * each layer on its own, plus the record lock the node layer is looked up inside.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { open } from '../../src/open';
import { nodeConfigPath, recordPaths } from '../../src/paths';
import {
  cleanup,
  DECLARED,
  homeConfigText,
  makeProject,
  projectConfigText,
  refusalOf,
  seedCycle,
  seedProjectConfig,
  thrownBy,
} from './helpers';

/**
 * A hook that runs just before the ledger lock's body, so one test can land another writer in the
 * window a locked write is meant to close. It is null in every other test, and the wrapper only
 * passes through to the real lock.
 */
let beforeLockBody: (() => Promise<void>) | null = null;

vi.mock('../../src/ledgerlock', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/ledgerlock')>();
  return {
    ...actual,
    withLedgerLock: async (
      paths: Parameters<typeof actual.withLedgerLock>[0],
      body: () => Promise<unknown>,
      options?: Parameters<typeof actual.withLedgerLock>[2],
    ) => {
      const hook = beforeLockBody;
      beforeLockBody = null;
      if (hook !== null) await hook();
      return actual.withLedgerLock(paths, body, options);
    },
  };
});

describe('where a write lands: one layer at a time', () => {
  it('writing the machine layer leaves the project alone; each layer keeps its own value and source', async () => {
    const { root, home, config } = await makeProject();
    try {
      // The starter preset's fields stay out of the way: this case is about the two layers keeping
      // their own bytes, so the project layer is seeded to the empty document first.
      seedProjectConfig(root, '{}');
      await config.set('max_agents', 4, { project: true });
      await config.set('max_agents', 5, { global: true });
      expect(homeConfigText(home)).toBe('{\n  "max_agents": 5\n}');
      expect(projectConfigText(root)).toBe('{\n  "max_agents": 4\n}');
      expect(await config.get('max_agents')).toEqual({ value: 4, source: 'project' });
    } finally {
      cleanup(root);
    }
  });

  it('the line layer rides on the line record: the value lands in the policies slot, updated_at takes the seconds shape, the rest stays as it is', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      await config.set('proj_depth', 3, { cycle: 'c1' });
      const state = JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
        cycles: Array<{ id: string; title: string; policies?: Record<string, unknown>; updated_at: string }>;
      };
      expect(state.cycles[0]!.policies).toEqual({ proj_depth: 3 });
      expect(state.cycles[0]!.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(state.cycles[0]!.updated_at).not.toBe('2020-01-01T00:00:00Z');
      expect(state.cycles[0]!.id).toBe('c1');
      expect(state.cycles[0]!.title).toBe('cycle c1');
      await config.unset('proj_depth', { cycle: 'c1' });
      const after = JSON.parse(readFileSync(join(root, '.superworker', 'state.json'), 'utf8')) as {
        cycles: Array<{ policies?: Record<string, unknown> }>;
      };
      // Unset means unset: the emptied policies slot stays on the record, and the default is not
      // written down.
      expect(after.cycles[0]!.policies).toEqual({});
    } finally {
      cleanup(root);
    }
  });

  it('the node layer lands in nodes/<id>/config.json; a read resolves its id exactly like a write, while a known id with no file falls through', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const node = (await open(root).ledger.dag.add({ title: 'A' })).id;
      await config.set('proj_depth', 8, { node });
      const written = readFileSync(join(root, '.superworker', 'nodes', node, 'config.json'), 'utf8');
      expect(written).toContain('"proj_depth": 8');
      expect(await config.get('proj_depth', { node })).toEqual({ value: 8, source: 'node' });

      // A node on the graph without a file of its own is the ordinary no-file state: that layer states
      // nothing, it is not an error, and the reading goes on to the layer below.
      const bare = (await open(root).ledger.dag.add({ title: 'B' })).id;
      await config.set('proj_depth', 4, { project: true });
      expect(await config.get('proj_depth', { node: bare })).toEqual({ value: 4, source: 'project' });

      // An id that is not on the graph is refused by both sides: the read path resolves its target the
      // way the write path does, so a mistyped id never answers with a wider layer's value.
      const unknownNode = '00000000-0000-4000-8000-000000000000';
      expect((await refusalOf(() => config.set('proj_depth', 1, { node: unknownNode }))).code).toBe('node_not_found');
      expect((await refusalOf(() => config.get('proj_depth', { node: unknownNode }))).code).toBe('node_not_found');
      expect((await refusalOf(() => config.list({ node: unknownNode }))).code).toBe('node_not_found');
    } finally {
      cleanup(root);
    }
  });

  it('unset at the node layer takes the value off that file alone: the reading falls to the layer below, and no wider layer changes', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const node = (await open(root).ledger.dag.add({ title: 'A' })).id;
      await config.set('proj_depth', 4, { project: true });
      await config.set('proj_depth', 8, { node });
      expect(await config.get('proj_depth', { node })).toEqual({ value: 8, source: 'node' });

      await config.unset('proj_depth', { node });
      // Unset means unset on that one file: the layer is emptied and not rewritten with a value, and the
      // emptied table stays (the shape the line layer keeps as well).
      expect(JSON.parse(readFileSync(join(root, '.superworker', 'nodes', node, 'config.json'), 'utf8'))).toEqual({});
      // The narrow layer states nothing any more, so the value that counts is the layer below it.
      expect(await config.get('proj_depth', { node })).toEqual({ value: 4, source: 'project' });
      expect((await config.list({ node }))['proj_depth']).toEqual({ value: 4, source: 'project' });
      // An unset at { node } is not an unset at the wide layers: the project file keeps its value.
      expect(projectConfigText(root)).toContain('"proj_depth": 4');
    } finally {
      cleanup(root);
    }
  });

  it('an id that is not one directory name is refused before it becomes a path, and an id the graph does not own is no node whatever its name', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      await config.set('proj_depth', 4, { project: true });
      // `..` joins one directory above `nodes/<id>/`, where the project layer's own file sits: reading
      // it as a node layer answered with project data stamped `source: 'node'`.
      for (const bad of ['..', '.', '../..', 'a/b', 'a\\b']) {
        expect((await refusalOf(() => config.get('proj_depth', { node: bad }))).code, bad).toBe('node_not_found');
        expect((await refusalOf(() => config.list({ node: bad }))).code, bad).toBe('node_not_found');
        expect((await refusalOf(() => config.set('proj_depth', 1, { node: bad }))).code, bad).toBe('node_not_found');
      }
      // Nothing was written to the project layer on the way.
      expect(projectConfigText(root)).toContain('"proj_depth": 4');
      // The guard sits at the id-to-path boundary, so the boundary itself refuses those spellings and an
      // empty id, which joins to the `nodes/` directory rather than to one node's directory.
      for (const bad of ['..', '.', 'a/b', 'a\\b', '']) {
        expect(thrownBy(() => nodeConfigPath(recordPaths(root), bad)).code, bad).toBe('node_not_found');
      }
      // An ordinary id still lands where the layout says.
      expect(nodeConfigPath(recordPaths(root), 'df5129ce')).toBe(join(root, '.superworker', 'nodes', 'df5129ce', 'config.json'));
      // The names every object inherits are not nodes: the graph owns an id or it does not, and none of
      // these three is on it. A membership test that walked the prototype counted them, so a write
      // minted `.superworker/nodes/<name>/` for a node the graph had never heard of and a read answered from a
      // wider layer. Refused now on both sides, and the graph record is not touched on the way.
      const ideasPath = join(root, '.superworker', 'ideas.json');
      const ideasBefore = existsSync(ideasPath) ? readFileSync(ideasPath, 'utf8') : null;
      for (const inherited of ['constructor', '__proto__', 'toString']) {
        expect((await refusalOf(() => config.get('proj_depth', { node: inherited }))).code, inherited)
          .toBe('node_not_found');
        expect((await refusalOf(() => config.list({ node: inherited }))).code, inherited)
          .toBe('node_not_found');
        expect((await refusalOf(() => config.set('proj_depth', 1, { node: inherited }))).code, inherited)
          .toBe('node_not_found');
        expect(existsSync(join(root, '.superworker', 'nodes', inherited)), inherited).toBe(false);
      }
      expect(existsSync(ideasPath), 'the graph record is not minted by a refused pointer').toBe(ideasBefore !== null);
      expect(existsSync(ideasPath) ? readFileSync(ideasPath, 'utf8') : null).toBe(ideasBefore);
    } finally {
      cleanup(root);
    }
  });

  it('a graph that really carries one of those names is a node like any other: the gate asks what the table owns', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      await config.set('proj_depth', 4, { project: true });
      // A hand-written graph holding an own `constructor` node: a blacklist of suspicious names would
      // refuse it, while the table does own it — the question is ownership, not the spelling.
      writeFileSync(
        join(root, '.superworker', 'ideas.json'),
        '{"nodes": {"constructor": {"title": "x", "dependencies": []}}}',
        'utf8',
      );
      expect(await config.get('proj_depth', { node: 'constructor' })).toEqual({ value: 4, source: 'project' });
    } finally {
      cleanup(root);
    }
  });

  it('a write to a name the graph owns lands on the node layer even though every object inherits that name', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      // The same hand-written graph, now on the write side: refusing a node by the spelling of its id
      // would make a genuine node unwritable, so the write asks the table the one ownership question.
      writeFileSync(
        join(root, '.superworker', 'ideas.json'),
        '{"nodes": {"constructor": {"title": "x", "dependencies": []}}}',
        'utf8',
      );
      const graph = readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8');
      await config.set('proj_depth', 9, { node: 'constructor' });
      // The write is the node layer's ordinary landing: one file under nodes/<id>/, and no wider layer.
      expect(readFileSync(join(root, '.superworker', 'nodes', 'constructor', 'config.json'), 'utf8'))
        .toContain('"proj_depth": 9');
      expect(await config.get('proj_depth', { node: 'constructor' })).toEqual({ value: 9, source: 'node' });
      // No wider layer was made on the way: the project file init lays down carries nothing of this key.
      const projectFile = join(root, '.superworker', 'config.json');
      expect(existsSync(projectFile) ? readFileSync(projectFile, 'utf8') : '').not.toContain('proj_depth');
      // The graph record is read, not rewritten on the way.
      expect(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8')).toBe(graph);
      // The names the graph does not own are still refused on the write side: ownership is the question,
      // not the spelling.
      for (const name of ['__proto__', 'toString']) {
        expect((await refusalOf(() => config.set('proj_depth', 1, { node: name }))).code, name)
          .toBe('node_not_found');
      }
    } finally {
      cleanup(root);
    }
  });

  it('a node layer write holds the record lock and looks the node up inside it: a removal landing in the window does not get its directory back', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      const superworker = open(root);
      const node = (await superworker.ledger.dag.add({ title: 'B' })).id;
      const dir = join(root, '.superworker', 'nodes', node);
      // The racing writer: it runs after the write's existence check and before its write lands.
      beforeLockBody = async () => {
        await superworker.ledger.dag.remove(node);
      };
      const refusal = await refusalOf(() => config.set('proj_depth', 4, { node }));
      expect(refusal.code).toBe('node_not_found');
      // The deletion stands: no settings file, and no node directory, was put back for it.
      expect(existsSync(join(dir, 'config.json'))).toBe(false);
      expect(existsSync(dir)).toBe(false);
      expect(beforeLockBody).toBeNull();
    } finally {
      beforeLockBody = null;
      cleanup(root);
    }
  });

  it('a cycle id that is not on the record: both writes and reads refuse', async () => {
    const { root, config } = await makeProject(DECLARED);
    try {
      seedCycle(root, 'c1');
      expect((await refusalOf(() => config.set('proj_depth', 1, { cycle: 'nope' }))).code).toBe('cycle_not_found');
      expect((await refusalOf(() => config.unset('proj_depth', { cycle: 'nope' }))).code).toBe('cycle_not_found');
      expect((await refusalOf(() => config.list({ cycle: 'nope' }))).code).toBe('cycle_not_found');
      expect((await refusalOf(() => config.get('proj_depth', { cycle: 'nope' }))).code).toBe('cycle_not_found');
    } finally {
      cleanup(root);
    }
  });

  it('unset down to an already empty layer: the file is rewritten as an empty object', async () => {
    const { root, config } = await makeProject();
    try {
      // Seeded to one stated entry: the case is about the unset's whole-document rewrite, so the
      // starter preset's fields stay out of the way.
      seedProjectConfig(root, '{\n  "max_agents": 3\n}');
      await config.unset('max_agents', { project: true });
      // The same byte shape any record lands with: `jsonBytes` formatting, no trailing newline.
      expect(projectConfigText(root)).toBe('{}');
    } finally {
      cleanup(root);
    }
  });
});
