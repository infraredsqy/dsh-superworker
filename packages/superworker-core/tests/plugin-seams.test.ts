import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRecordError } from '../src/errors';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { recordPaths } from '../src/paths';
import { declarationProblems, loadPlugins, usable } from '../src/plugins/registry';
import { closeInsertDecl, dispatchBlockDecl, makeLab } from './helpers/plugin-lab';

/**
 * End to end on two actions: close — the settlement (the verdict goes into path, the hold is
 * dropped, the three node states) and the close insertion seam (the inserted content becomes part
 * of the graph: node, spec.md, edges, tags) each land their own part in the same close; dispatch —
 * the preparation (prompt landing spot, run doc) and the gate seam (all reasons listed, nothing
 * touched), so only a green light hands a request carrying the real prompt to the injected executor.
 * Plugin directories, knob layer files and graph operations all land in a temporary project root.
 */

const SPEC_A = '# Greeter spec\n\nInserted by the greeter plugin at the close.\n';
/** The same text as the file has it: a spec.md is a record, so its line endings are LF on every platform. */
const SPEC_A_BYTES = SPEC_A;
const SPEC_B = '# Second spec\n';

function greeterFiles(spec: string): Record<string, string> {
  return {
    'impl.mjs': [
      'const SPEC = ' + JSON.stringify(spec) + ';',
      'export function offer() {',
      "  return { title: 'Greeter: say hello', identity: 'greeter:demo', spec_of: () => SPEC,",
      "          why: 'greeter fires at every close', note: 'fixed offer' };",
      '}',
    ].join('\n'),
  };
}

/**
 * Lay down a terminal handoff signal (the on-disk shape of the write-side handoff verb; this scene
 * is staged without the public verb).
 */
function putSignal(root: string, cycle: string, node: string, status = 'completed'): void {
  const path = join(root, '.superworker', 'signals', cycle, `${node}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      { cycle, node, status, summary: 'done', outputs: {}, timestamp: '2026-01-01T00:00:03Z' },
      null,
      2,
    ),
    'utf8',
  );
}

async function seededLab(prefix: string, options: { readonly ticket?: boolean } = {}) {
  const lab = makeLab(prefix);
  await lab.superworker.ledger.init();
  const nodeId = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
  lab.cycle('c1', [nodeId]);
  // Closing settles against a ticket that has said its result; the dispatch faces (blocked, green)
  // want a node that has not reported yet.
  if (options.ticket !== false) putSignal(lab.root, 'c1', nodeId);
  return { lab, nodeId };
}

describe('close: settlement and the insertion seam each land their own part', () => {
  it('close lands the node, writes the spec and links the edge; the verdict enters path and the hold drops; the cycle record comes back', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('greeter', closeInsertDecl({ name: undefined }), greeterFiles(SPEC_A));
      const returned = await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      expect(returned.id).toBe('c1');

      const graph = await lab.superworker.ledger.dag.list();
      const inserted = graph.find((row) => row.title === 'Greeter: say hello');
      expect(inserted).toBeDefined();
      expect(inserted!.unassigned).toBeUndefined(); // it colored into c1's subgraph
      const record = await lab.superworker.ledger.dag.get(inserted!.id);
      expect(record).not.toBeNull();
      expect(record!.status).toBe('todo');
      expect(record!.mode).toBe('auto');
      // The dedupe identity is the landed node's `inserted_by` cell.
      expect(record!.inserted_by).toBe('greeter:demo');
      // The text travels one way: it is the new node's spec.md and nothing else is copied onto the record.
      expect(Object.keys(record!).sort()).toEqual([
        'created_at', 'dependencies', 'inserted_by', 'mode', 'status', 'title', 'updated_at',
      ]);
      expect(record!.dependencies).toEqual([nodeId]);
      expect(readFileSync(join(recordPaths(lab.root).nodesDir, inserted!.id, 'spec.md'), 'utf8')).toBe(SPEC_A_BYTES);
      // Settlement and insertion in one close: the verdict enters path, the closed node lands completed, and the
      // freed slot is claimed for the inserted node — it is this line's work now (colored in), and it precedes
      // the next pick in the ranking. The subgraph carries both: the closed node it walked, and the insertion.
      expect(returned.holding.map((item) => item.id)).toEqual([inserted!.id]);
      expect(returned.nodes).toEqual([nodeId, inserted!.id]);
      expect(returned.path).toHaveLength(1);
      expect(returned.path[0]).toMatchObject({ node: nodeId, result: 'completed' });
      expect((await lab.superworker.ledger.dag.get(nodeId))!.status).toBe('completed');
    } finally {
      lab.cleanup();
    }
  });

  it('two sources are siblings, not a chain: both hang behind the closed node and neither depends on the other', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('greeter', closeInsertDecl(), greeterFiles(SPEC_A));
      lab.plugin('second', closeInsertDecl(), {
        'impl.mjs': [
          'const SPEC = ' + JSON.stringify(SPEC_B) + ';',
          'export function offer() {',
          "  return { title: 'Second node', identity: 'second:probe', spec_of: () => SPEC };",
          '}',
        ].join('\n'),
      });
      await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      const graph = await lab.superworker.ledger.dag.list();
      const firstRow = graph.find((row) => row.title === 'Greeter: say hello')!;
      const secondRow = graph.find((row) => row.title === 'Second node')!;
      // list rows do not carry edges: the full record comes from get.
      const first = await lab.superworker.ledger.dag.get(firstRow.id);
      const second = await lab.superworker.ledger.dag.get(secondRow.id);
      expect(first!.dependencies).toEqual([nodeId]);
      expect(second!.dependencies).toEqual([nodeId]);
      expect(first!.dependencies.includes(secondRow.id)).toBe(false);
    } finally {
      lab.cleanup();
    }
  });

  it('one source blowing up only costs itself: the other enters the graph as usual and close still returns', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('thrower', closeInsertDecl(), {
        'impl.mjs': 'export function offer() { return { title: "x", spec_of: () => { throw new Error("no text"); } }; }\n',
      });
      lab.plugin('greeter', closeInsertDecl(), greeterFiles(SPEC_A));
      const returned = await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      expect(returned.id).toBe('c1');
      const graph = await lab.superworker.ledger.dag.list();
      expect(graph.find((row) => row.title === 'Greeter: say hello')).toBeDefined();
      expect(graph.find((row) => row.title === 'x')).toBeUndefined();
    } finally {
      lab.cleanup();
    }
  });

  it('an illegal cell is rejected: a timing outside the closed set is a declaration problem, so the close never asks it', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      // A cell the runtime has no gate for is not in the vocabulary: the declaration is red, not silently idle.
      lab.plugin('picker', closeInsertDecl({ timing: 'pick' }), greeterFiles(SPEC_A));
      const scan = await loadPlugins(join(lab.root, 'plugins'));
      const folder = scan.folders.find((row) => row.name === 'picker')!;
      expect(declarationProblems(folder).join('\n')).toContain('timing "pick" is not one of');
      expect(usable(folder)).toBe(false);
      // A rejected declaration takes no part in the close, and the close settles as usual.
      const returned = await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      expect(returned.id).toBe('c1');
      const graph = await lab.superworker.ledger.dag.list();
      expect(graph.find((row) => row.title === 'Greeter: say hello')).toBeUndefined();
      expect((await lab.superworker.ledger.dag.get(nodeId))!.status).toBe('completed');
    } finally {
      lab.cleanup();
    }
  });

  it('the switch turned off: the plugin takes no part this round (a project-layer off beats the declaration\'s on)', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('greeter', closeInsertDecl(), greeterFiles(SPEC_A));
      // closeInsertDecl's switch is called plugin_on: a project-layer off beats the declaration's on.
      writeFileSync(join(lab.root, '.superworker', 'config.json'), JSON.stringify({ plugin_on: 'off' }), 'utf8');
      await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      const graph = await lab.superworker.ledger.dag.list();
      expect(graph.find((row) => row.title === 'Greeter: say hello')).toBeUndefined();
    } finally {
      lab.cleanup();
    }
  });

  it('no plugin directory: close settles as usual (verdict into path, hold dropped) and inserts nothing', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      const graphBefore = await lab.superworker.ledger.dag.list();
      const returned = await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      expect(returned.id).toBe('c1');
      expect((await lab.superworker.ledger.dag.list()).length).toBe(graphBefore.length);
      expect(returned.holding).toEqual([]);
      expect(returned.path[0]).toMatchObject({ node: nodeId, result: 'completed' });
    } finally {
      lab.cleanup();
    }
  });

  it('a spec handed over in CRLF lands as LF, one break per line: a record does not follow the platform', async () => {
    // A plugin's `spec_of` usually reads a template file, and a Windows-authored template is CRLF. The
    // landing writes the record spelling: LF, with every spelling of a line break — `\r\n`, a doubled
    // `\r\r\n`, a lone `\r` — read as one break and never doubled.
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('greeter', closeInsertDecl({ name: undefined }), greeterFiles('# Greeter spec\r\n\r\nline two\r\n'));
      await lab.superworker.conductor.close({ cycle: 'c1', node: nodeId });
      const inserted = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'Greeter: say hello')!;
      const landed = readFileSync(join(recordPaths(lab.root).nodesDir, inserted.id, 'spec.md'));
      expect([...landed]).toEqual([...Buffer.from('# Greeter spec\n\nline two\n', 'utf8')]);
    } finally {
      lab.cleanup();
    }
  });
});

describe('blocked before dispatch: a block carries its reason, and only a green light reaches the executor', () => {
  it('one gate saying no means no: RecordError(dispatch_blocked) with the reason carried as is', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('gate', dispatchBlockDecl(), {
        'impl.mjs': 'export function check() { return "tests are red, fix them first"; }\n',
      });
      let caught: unknown;
      try {
        await lab.superworker.conductor.dispatch({ cycle: 'c1', node: nodeId });
      } catch (error) {
        caught = error;
      }
      expect(isRecordError(caught, 'dispatch_blocked')).toBe(true);
      expect((caught as Error).message).toContain('tests are red, fix them first');
    } finally {
      lab.cleanup();
    }
  });

  it('two gates each say their line: every reason is listed, none dropped', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-');
    try {
      lab.plugin('gateA', dispatchBlockDecl(), {
        'impl.mjs': 'export function check() { return "reason alpha"; }\n',
      });
      lab.plugin('gateB', dispatchBlockDecl(), {
        'impl.mjs': 'export function check() { return "reason beta"; }\n',
      });
      let caught: unknown;
      try {
        await lab.superworker.conductor.dispatch({ cycle: 'c1', node: nodeId });
      } catch (error) {
        caught = error;
      }
      const message = (caught as Error).message;
      expect(isRecordError(caught, 'dispatch_blocked')).toBe(true);
      expect(message).toContain('reason alpha');
      expect(message).toContain('reason beta');
    } finally {
      lab.cleanup();
    }
  });

  it('the gate turned off: green light, the preparation lands (the receipt and request body are the executor seam\'s own pins)', async () => {
    const { lab, nodeId } = await seededLab('superworker-plugin-seam-', { ticket: false });
    try {
      lab.plugin('gate', dispatchBlockDecl(), {
        'impl.mjs': 'export function check() { return "never with the gate off"; }\n',
      });
      writeFileSync(join(lab.root, '.superworker', 'config.json'), JSON.stringify({ gate_on: 'off' }), 'utf8');
      const sim = new SimulatedExecutor();
      const superworker = open(lab.root, { executor: sim });
      await superworker.conductor.dispatch({ cycle: 'c1', node: nodeId });
      // The dispatch went through (a block would have stopped it) and the session's marker is on disk.
      expect(readFileSync(
        join(lab.root, '.superworker', 'meta', 'launch', 'c1', nodeId, 'started'),
        'utf8',
      )).toContain('started');
    } finally {
      lab.cleanup();
    }
  });
});
