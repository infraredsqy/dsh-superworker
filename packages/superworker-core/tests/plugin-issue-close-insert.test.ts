import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { warningsOf } from '../src/conductor';
import { open, type Superworker } from '../src/open';
import { recordPaths } from '../src/paths';
import { offer } from '../plugins/issue/impl.mjs';
import { fakeContext } from './helpers/plugin-lab';

/**
 * The issue-pool plugin's close-time insert: it inserts only past the line, and right on the line
 * too (the comparison is >=); one live node per metric; with no line stated, below the line,
 * or on a line that is not about code it stays quiet for the round (it does not even ask the
 * pool's command); with the switch off the whole round gives way; a pool that cannot be read is
 * never read as 0 (one WARNING, and the main path carries on). Engine work always happens in a
 * temp dir; the repo's plugin is copied into the temp project as it is.
 *
 * The declaration ships with the switch off and a weighted-sum line of 40 (the settings page's
 * factory), so a case that wants the round to happen states the switch on and its own line.
 */

const REPO_PLUGIN = new URL('../plugins/issue', import.meta.url);
const REPO_CODE = new URL('../plugins/code', import.meta.url);

interface Lab {
  root: string;
  superworker: Superworker;
}

let root: string;
let superworker: Superworker;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'superworker-issue-close-'));
  superworker = open(root);
  await superworker.ledger.init({ preset: 'code' });
  cpSync(REPO_PLUGIN, join(root, 'plugins', 'issue'), { recursive: true });
  // The shipped child hangs off `requires: ["code"]: the kit has to be installed beside it.
  cpSync(REPO_CODE, join(root, 'plugins', 'code'), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function poolPath(): string {
  return join(root, '.superworker', 'issues', 'issues.json');
}

function seedPool(entries: Record<string, Record<string, unknown>>): void {
  mkdirSync(join(root, '.superworker', 'issues'), { recursive: true });
  writeFileSync(poolPath(), JSON.stringify({ version: 1, issues: entries }, null, 2), 'utf8');
}

function breakPool(): void {
  mkdirSync(join(root, '.superworker', 'issues'), { recursive: true });
  writeFileSync(poolPath(), '{ this is not json', 'utf8');
}

function row(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    severity: 'P3',
    module: 'plugins',
    title: id,
    decision: 'autofix',
    source: 'scan',
    status: 'open',
    discovered: '2026-01-01T00:00:00.000001Z',
    updated_at: '2026-01-01T00:00:00.000001Z',
    check_count: 1,
    files: [],
    functions: [],
    description: '',
    suggestion: '',
    reason: null,
    plan_path: null,
    ...overrides,
  };
}

function setConfig(values: Record<string, unknown>): void {
  writeFileSync(join(root, '.superworker', 'config.json'), JSON.stringify({ code: 'on', ...values }, null, 2), 'utf8');
}

/**
 * Take the factory number out of the copied declaration, the one state in which a line can be
 * unstated: the shipped four all carry a factory number, so "no line anywhere" is reachable only
 * through a declaration that states none (what a third-party plugin may do). The scan is not cached,
 * so the next close reads the edited folder.
 */
function unstateLine(key: string): void {
  const path = join(root, 'plugins', 'issue', 'plugin.json');
  const decl = JSON.parse(readFileSync(path, 'utf8')) as { knobs: Record<string, { default: unknown }> };
  decl.knobs[key].default = null;
  writeFileSync(path, JSON.stringify(decl, null, 2), 'utf8');
}

async function addHeldNode(title: string): Promise<string> {
  return (await superworker.ledger.dag.add({ title })).id;
}

/** A line in service, holding the nodes given to it. */
function stageCycle(id: string, holding: string[]): void {
  const record: Record<string, unknown> = {
    id,
    title: `cycle ${id}`,
    status: 'active',
    holding: holding.map((node) => ({ id: node, since: '2026-01-01T00:00:02Z' })),
    path: [],
    created_at: '2026-01-01T00:00:02Z',
    updated_at: '2026-01-01T00:00:02Z',
  };
  const path = join(root, '.superworker', 'state.json');
  const data = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as { cycles: unknown[] })
    : { cycles: [] };
  data.cycles.push(record);
  writeFileSync(path, JSON.stringify(data, null, 2), 'utf8');
}

function putSignal(cycle: string, node: string): void {
  const path = join(root, '.superworker', 'signals', cycle, `${node}.json`);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify(
      { cycle, node, status: 'completed', summary: 'done', outputs: {}, timestamp: '2026-01-01T00:00:03Z' },
      null,
      2,
    ),
    'utf8',
  );
}

async function graph(): Promise<Array<Record<string, unknown>>> {
  return (await superworker.ledger.dag.list()) as unknown as Array<Record<string, unknown>>;
}

const MAINTENANCE_TITLE = "Maintenance: the issue pool's weighted sum = 6, over the line 4";

describe("the issue pool's close-time insert", () => {
  it('weight past the line: close inserts one maintenance node, hung after the node that was closed, and its spec lands on disk', async () => {
    const closed = await addHeldNode('the closed node');
    stageCycle('c1', [closed]);
    putSignal('c1', closed);
    seedPool({ p1: row('p1', { severity: 'P1' }), p2: row('p2', { severity: 'P2' }) });
    setConfig({ issue_pool: 'on', issue_pool_weight_limit: 4 });

    const returned = await superworker.conductor.close({ cycle: 'c1', node: closed });
    expect(warningsOf(returned as object)).toEqual([]);

    const inserted = (await graph()).find((rowNode) => rowNode.title === MAINTENANCE_TITLE);
    expect(inserted).toBeDefined();
    expect(inserted!.status).toBe('todo');
    expect(inserted!.mode).toBe('auto');
    const record = await superworker.ledger.dag.get(String(inserted!.id));
    // The dedupe identity is the landed node's `inserted_by` cell, and the node colored into c1's
    // subgraph (the full record is where the marker lives; the list row does not carry it).
    expect(record!.inserted_by).toBe('sw-issue-repair');
    expect(record!.unassigned).toBeUndefined();
    expect(record!.dependencies).toEqual([closed]);
    const specPath = join(recordPaths(root).nodesDir, String(inserted!.id), 'spec.md');
    expect(existsSync(specPath)).toBe(true);
    const spec = readFileSync(specPath, 'utf8');
    expect(spec).toContain('# Maintenance node (generated by the tool)');
    expect(spec).toContain('`issue weight`');
    expect(spec).toContain(`(this spec lands at: ${specPath.split('\\').join('/')})`);
    // The pool itself is not rewritten by the close.
    expect(JSON.parse(readFileSync(poolPath(), 'utf8')).issues.p1.severity).toBe('P1');
  });

  it('exactly on the line still inserts: the comparison is >=, so the line is the last number still accepted', async () => {
    const closed = await addHeldNode('the closed node');
    stageCycle('c1', [closed]);
    putSignal('c1', closed);
    seedPool({ a: row('a', { severity: 'P2' }), b: row('b', { severity: 'P2' }) });
    setConfig({ issue_pool: 'on', issue_pool_weight_limit: 4 });

    await superworker.conductor.close({ cycle: 'c1', node: closed });
    expect((await graph()).some((rowNode) => rowNode.title === "Maintenance: the issue pool's weighted sum = 4, over the line 4")).toBe(true);
  });

  it('below the line nothing is inserted; with no line configured nothing is inserted and the pool is never asked; a line not about code stays just as quiet', async () => {
    // Below the line: weight 2 < 4.
    const below = await addHeldNode('below the line');
    stageCycle('c1', [below]);
    putSignal('c1', below);
    seedPool({ p2: row('p2', { severity: 'P2' }) });
    setConfig({ issue_pool: 'on', issue_pool_weight_limit: 4 });
    const returnedBelow = await superworker.conductor.close({ cycle: 'c1', node: below });
    expect((await graph()).some((rowNode) => String(rowNode.title).startsWith('Maintenance:'))).toBe(false);
    expect(warningsOf(returnedBelow as object)).toEqual([]);

    // No line stated anywhere: not even one pool command starts — and with the pool left as
    // unreadable bytes it says nothing either. The factory number goes first, so this is really the
    // unstated line.
    const unlined = await addHeldNode('no line configured');
    stageCycle('c2', [unlined]);
    putSignal('c2', unlined);
    breakPool();
    unstateLine('issue_pool_weight_limit');
    setConfig({ issue_pool: 'on' });
    const returnedUnlined = await superworker.conductor.close({ cycle: 'c2', node: unlined });
    expect(warningsOf(returnedUnlined as object)).toEqual([]);
    expect((await graph()).some((rowNode) => String(rowNode.title).startsWith('Maintenance:'))).toBe(false);

    // A line with no line configured on it: just as quiet, and the pool is never asked.
    const docs = await addHeldNode('docs line');
    stageCycle('c3', [docs]);
    putSignal('c3', docs);
    const returnedDocs = await superworker.conductor.close({ cycle: 'c3', node: docs });
    expect(warningsOf(returnedDocs as object)).toEqual([]);
    expect((await graph()).some((rowNode) => String(rowNode.title).startsWith('Maintenance:'))).toBe(false);
  });

  it('one live node per metric: with the tagged todo still there, the next crossing waits', async () => {
    const first = await addHeldNode('first');
    const second = await addHeldNode('second');
    stageCycle('c1', [first]);
    stageCycle('c2', [second]);
    putSignal('c1', first);
    putSignal('c2', second);
    seedPool({ p1: row('p1', { severity: 'P1' }), p2: row('p2', { severity: 'P2' }) });
    setConfig({ issue_pool: 'on', issue_pool_weight_limit: 4 });

    await superworker.conductor.close({ cycle: 'c1', node: first });
    await superworker.conductor.close({ cycle: 'c2', node: second });
    const maintenance = (await graph()).filter((rowNode) => String(rowNode.title).startsWith('Maintenance:'));
    expect(maintenance).toHaveLength(1);
    const record = await superworker.ledger.dag.get(String(maintenance[0]!.id));
    expect(record!.inserted_by).toBe('sw-issue-repair');
  });

  it("with the switch turned off the whole round gives way and the pool's tool never starts; an unreadable pool leaves no warning either", async () => {
    const closed = await addHeldNode('the closed node');
    stageCycle('c1', [closed]);
    putSignal('c1', closed);
    breakPool();
    setConfig({ issue_pool: 'off', issue_pool_weight_limit: 4 });

    const returned = await superworker.conductor.close({ cycle: 'c1', node: closed });
    expect(warningsOf(returned as object)).toEqual([]);
    expect((await graph()).some((rowNode) => String(rowNode.title).startsWith('Maintenance:'))).toBe(false);
    expect(returned.holding).toEqual([]);
  });

  it('an unreadable pool: this round does not know and never reads it as 0 — one WARNING, no insert, and close returns as usual', async () => {
    const closed = await addHeldNode('the closed node');
    stageCycle('c1', [closed]);
    putSignal('c1', closed);
    breakPool();
    setConfig({ issue_pool: 'on', issue_pool_weight_limit: 4 });

    const returned = await superworker.conductor.close({ cycle: 'c1', node: closed });
    const warnings = warningsOf(returned as object);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('plugin issue');
    // The reading is a function of the pool's own tools now, not the output of a command run through
    // `ctx.capture`: the pool reader's refusal is what the host records, and the number stays unknown.
    expect(warnings[0]).toContain('failed to compute "issue_pool_weight"');
    expect((await graph()).some((rowNode) => String(rowNode.title).startsWith('Maintenance:'))).toBe(false);
    expect(returned.holding).toEqual([]);
    expect(returned.path[0]).toMatchObject({ node: closed, result: 'completed' });
  });

  it('an absent pool reads as an empty pool: weight 0 sits below the line, so nothing is inserted and no warning comes', async () => {
    const closed = await addHeldNode('the closed node');
    stageCycle('c1', [closed]);
    putSignal('c1', closed);
    setConfig({ issue_pool: 'on', issue_pool_weight_limit: 4 });

    const returned = await superworker.conductor.close({ cycle: 'c1', node: closed });
    expect(warningsOf(returned as object)).toEqual([]);
    expect((await graph()).some((rowNode) => String(rowNode.title).startsWith('Maintenance:'))).toBe(false);
  });

  it("the switch is the host's gate alone: this door hands its offer back even when the switch reads off, and asks no knob for the switch at all", async () => {
    const asked: string[] = [];
    const shown = await (offer as (ctx: unknown) => Promise<Record<string, unknown> | null>)(fakeContext({
      cycle: { id: 'c1' },
      nodeId: 'n-1',
      target: { id: 't-1', title: 'the target' },
      dag: { nodes: {} },
      async knob(name: string) {
        asked.push(name);
        return name === 'issue_pool_weight_limit' ? 4 : 'off';
      },
      async reading() {
        return 6;
      },
    }));
    // The gate lives in `enabled()` (`src/plugins/host.ts`, walked by this file's switch test above):
    // a plugin asking again would be a second implementation of one rule, with its own tolerance.
    expect(shown).not.toBeNull();
    expect(asked).toEqual(['issue_pool_weight_limit']);
  });
});
