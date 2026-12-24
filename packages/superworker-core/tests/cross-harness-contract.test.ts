import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { open, type Superworker } from '../src/open';
import { pluginBase } from '../src/plugins/base';
import { CORE_HELP_WORDS, CORE_SELF_VERBS } from '../src/words/core-words';
import { COMMAND_ROWS, TABLE_TOP } from '../src/words/table';
import { validate } from '../fixtures/cross-harness/check.mjs';
import { walkTree } from './helpers/record-tree';

/**
 * The cross-harness contract: the fixture under `fixtures/cross-harness/` locks the `.superworker`
 * record shapes and the public word list, and this suite locks the fixture to the runtime — every
 * invariant, no snapshots. Three arms:
 *
 * 1. fixture hygiene — LF bytes, no reference outside the folder (a consumer may vendor it whole);
 * 2. the fixture agrees with itself — every sample validates against its schema, and the checker
 *    refuses the mutations that would let a shape drift;
 * 3. the fixture agrees with the engine — the words listing matches the runtime table, and the
 *    records the engine really writes (graph, line, ticket, session note, issue pool) validate
 *    against the fixture schemas and carry the record byte habits (LF, no trailing newline).
 */

const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/cross-harness/', import.meta.url));

/** Every file under the fixture folder, full paths in the walk's stable order. */
function fixtureFiles(dir = FIXTURE_DIR): string[] {
  const out: string[] = [];
  walkTree(dir, (entry) => {
    if (!entry.directory) out.push(entry.full);
  });
  return out;
}

function readJson(path: string): any {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const SCHEMA = (name: string) => join(FIXTURE_DIR, 'schemas', `${name}.schema.json`);
const SAMPLE = (name: string) => join(FIXTURE_DIR, 'records', `${name}.json`);

/** One (sample, schema) pair: the fixture's own agreement. */
const SAMPLE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['node-record', 'node-record'],
  ['cycle-record', 'cycle-record'],
  ['issue-record', 'issue-record'],
  ['issue-ledger', 'issue-ledger'],
  ['handoff-record', 'handoff-record'],
  ['session-note', 'session-note'],
  ['sidecar-discovery', 'sidecar-discovery'],
  ['sidecar-session', 'sidecar-session'],
  ['control-plane-request', 'control-plane-request'],
  ['control-plane-response', 'control-plane-response'],
  ['door', 'door'],
  ['models-response', 'models-response'],
  ['door-refusal', 'door-refusal'],
];

// ── arm 1: hygiene ───────────────────────────────────────────────────────────

describe('cross-harness fixture hygiene', () => {
  it('every fixture file is LF-only — a consumer on any platform reads the same bytes', () => {
    const offenders = fixtureFiles().filter((path) => readFileSync(path).includes(0x0d));
    expect(offenders).toEqual([]);
  });

  it('no fixture file references anything outside the folder (self-contained, vendored whole)', () => {
    const offenders: string[] = [];
    for (const path of fixtureFiles()) {
      const text = readFileSync(path, 'utf8');
      if (/design\//.test(text)) offenders.push(`${path}: names a design/ document`);
      // The folder never points at the repo around it: no src/, no tests/, no checkout path.
      if (/\.\.\/src|\.\.\/tests|superworker-core\/src|superworker-core\/tests/.test(text)) {
        offenders.push(`${path}: names a path outside the fixture`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// ── arm 2: the fixture agrees with itself ────────────────────────────────────

describe('cross-harness fixture samples', () => {
  it('every record sample validates against its schema', () => {
    for (const [sampleName, schemaName] of SAMPLE_PAIRS) {
      const errors = validate(readJson(SCHEMA(schemaName)), readJson(SAMPLE(sampleName)));
      expect(errors, `${sampleName} against ${schemaName}`).toEqual([]);
    }
  });

  it('the checker refuses the shapes a drift would take', () => {
    const node = readJson(SCHEMA('node-record'));
    const cycle = readJson(SCHEMA('cycle-record'));
    const handoff = readJson(SCHEMA('handoff-record'));
    const discovery = readJson(SCHEMA('sidecar-discovery'));
    const door = readJson(SCHEMA('door'));
    const refusal = readJson(SCHEMA('door-refusal'));

    // an unexpected key: the record shapes are closed
    const extraKey = { ...readJson(SAMPLE('handoff-record')), extra: 1 };
    expect(validate(handoff, extraKey).some((line: string) => line.includes('extra'))).toBe(true);

    // a word outside the vocabulary
    const foreignWord = { ...readJson(SAMPLE('node-record')), status: 'doing' };
    expect(validate(node, foreignWord).some((line: string) => line.includes('doing'))).toBe(true);

    // the wrong timestamp shape (seconds instead of microseconds)
    const wrongShape = { ...readJson(SAMPLE('node-record')), created_at: '2026-01-01T00:00:00Z' };
    expect(validate(node, wrongShape).some((line: string) => line.includes('created_at'))).toBe(true);

    // a constant that moved
    const movedConstant = { ...readJson(SAMPLE('cycle-record')), paused: false };
    expect(validate(cycle, movedConstant).some((line: string) => line.includes('paused'))).toBe(true);

    // the control plane only ever binds the loopback
    const remoteHost = { ...readJson(SAMPLE('sidecar-discovery')), host: '0.0.0.0' };
    expect(validate(discovery, remoteHost).some((line: string) => line.includes('0.0.0.0'))).toBe(true);

    // a unified door names its host and pins the loopback address in its own field
    const remoteDoor = { ...readJson(SAMPLE('door')), address: '0.0.0.0' };
    expect(validate(door, remoteDoor).some((line: string) => line.includes('0.0.0.0'))).toBe(true);

    // the explicit-model policy refusal carries its own word, and an unknown code is refused
    const foreignRefusal = { ...readJson(SAMPLE('door-refusal')), code: 'model_optional' };
    expect(validate(refusal, foreignRefusal).some((line: string) => line.includes('model_optional'))).toBe(true);
  });

  it('the checker compares values structurally: key order is nothing, and minItems stands on its own', () => {
    // Equal objects spelled in different key orders are the same value — a full-text comparison
    // would call a reordered object unequal and report a false INVALID.
    expect(validate({ const: { a: 1, b: [1, { c: 2 }] } }, { b: [1, { c: 2 }], a: 1 })).toEqual([]);
    expect(validate({ const: { a: 1 } }, { a: 2 })).toHaveLength(1);
    expect(validate({ const: { a: 1 } }, { a: 1, b: 2 })).toHaveLength(1);
    // minItems bounds the array whether or not the schema also declares `items`.
    expect(validate({ type: 'array', minItems: 2 }, ['one'])).toHaveLength(1);
    expect(validate({ type: 'array', minItems: 2 }, ['one', 'two'])).toEqual([]);
    expect(validate({ type: 'array', minItems: 1 }, ['only'])).toEqual([]);
  });

  it('the fixture lists every word the public table answers, and only those', () => {
    const words = readJson(join(FIXTURE_DIR, 'words.json'));
    expect(words.prog).toBe(TABLE_TOP.prog);
    expect(words.verbs).toEqual([...TABLE_TOP.verbs]);
    expect(Object.keys(words.groups)).toEqual([...TABLE_TOP.groups]);
    for (const group of TABLE_TOP.groups) {
      const expected = Object.keys(COMMAND_ROWS)
        .filter((key) => key.startsWith(`${group} `))
        .map((key) => key.slice(group.length + 1));
      expect(words.groups[group], `group ${group}`).toEqual(expected);
    }
    expect(words.self_verbs).toEqual(CORE_SELF_VERBS.map(([word]) => word));
    expect(words.help_words).toEqual([...CORE_HELP_WORDS]);
  });
});

// ── arm 3: the fixture agrees with the engine ────────────────────────────────

let root: string;
let home: string;
let superworker: Superworker;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-contract-root-'));
  home = mkdtempSync(join(tmpdir(), 'superworker-contract-home-'));
  superworker = open(root, { homeDir: home });
  return superworker.ledger.init();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  root = undefined!;
  home = undefined!;
  superworker = undefined!;
});

/** One runtime record file: raw bytes, parsed JSON. */
function written(path: string): { bytes: Buffer; json: any } {
  return { bytes: readFileSync(path), json: JSON.parse(readFileSync(path, 'utf8')) };
}

/** The record byte habits: LF on every platform, no trailing newline. */
function expectRecordBytes(bytes: Buffer, label: string): void {
  expect(bytes.includes(0x0d), `${label}: carries a carriage return`).toBe(false);
  expect(bytes.length > 0 && bytes[bytes.length - 1] === 0x0a, `${label}: ends in a newline`).toBe(false);
}

describe('records the engine writes validate against the fixture', () => {
  it('the node record (graph), with the optional completed and approved moments', async () => {
    const node = await superworker.ledger.dag.add({ title: 'Contract sample node', mode: 'checkpoint', weight: 'light' });
    await superworker.ledger.dag.setStatus(node.id, 'completed');
    await superworker.ledger.dag.approve(node.id);
    const { bytes, json } = written(join(root, '.superworker', 'ideas.json'));
    expectRecordBytes(bytes, 'ideas.json');
    const record = json.nodes[node.id];
    expect(record).toBeDefined();
    expect(validate(readJson(SCHEMA('node-record')), record)).toEqual([]);
  });

  it('the line record (state.json), with its policies layer', async () => {
    const node = await superworker.ledger.dag.add({ title: 'Pinned node' });
    await superworker.ledger.cycles.start({ id: 'demo', title: 'Demo line', nodes: [node.id], parallel: 2 });
    await superworker.ledger.cycles.setPolicy('demo', 'when_shelved', 'continue');
    const { bytes, json } = written(join(root, '.superworker', 'state.json'));
    expectRecordBytes(bytes, 'state.json');
    const line = json.cycles.find((entry: { id: string }) => entry.id === 'demo');
    expect(line).toBeDefined();
    expect(validate(readJson(SCHEMA('cycle-record')), line)).toEqual([]);
  });

  it('the line record carrying a bound model selection: the effort beside its model, or the bare route', async () => {
    const node = await superworker.ledger.dag.add({ title: 'Routed node' });
    await superworker.ledger.cycles.start({ id: 'demo', title: 'Demo line', nodes: [node.id] });
    // The engine's own writes land both entry spellings: the bare route (the model at its default
    // effort) and the bound entry object (the effort beside its model).
    await superworker.ledger.cycles.setPolicy('demo', 'model', { dsh: 'zhipu/glm-5.3-flash', antigravity: { model: 'hydrogen', effort: 'high' } });
    const { json } = written(join(root, '.superworker', 'state.json'));
    const line = json.cycles.find((entry: { id: string }) => entry.id === 'demo');
    expect(line.policies.model).toEqual({ dsh: 'zhipu/glm-5.3-flash', antigravity: { model: 'hydrogen', effort: 'high' } });
    expect(validate(readJson(SCHEMA('cycle-record')), line)).toEqual([]);
  });

  it('the handoff ticket (signals/<cycle>/<node>.json)', async () => {
    const node = await superworker.ledger.dag.add({ title: 'Ticketed node' });
    await superworker.ledger.cycles.start({ id: 'demo', title: 'Demo line', nodes: [node.id] });
    await superworker.conductor.handoff({
      cycle: 'demo',
      node: node.id,
      status: 'completed',
      summary: 'the contract sample ticket',
      outputs: { done: true },
    });
    const { bytes, json } = written(join(root, '.superworker', 'signals', 'demo', `${node.id}.json`));
    expectRecordBytes(bytes, 'handoff ticket');
    expect(validate(readJson(SCHEMA('handoff-record')), json)).toEqual([]);
  });

  it('the session note (meta/sessions/<node>.json)', async () => {
    const node = await superworker.ledger.dag.add({ title: 'Noted node' });
    await superworker.sessions.note(node.id, 'run', 'session-contract-run');
    const { bytes, json } = written(join(root, '.superworker', 'meta', 'sessions', `${node.id}.json`));
    expectRecordBytes(bytes, 'session note');
    expect(validate(readJson(SCHEMA('session-note')), json)).toEqual([]);
  });

  it('the issue pool (issues/issues.json) as the issue plugin writes it', async () => {
    const { main } = await import('../plugins/issue/tools/commands.mjs');
    await (main as (argv: string[], ctx: { root: string; base: unknown }) => Promise<unknown>)(
      ['add', '--id', 'probe-1', '--title', 'Probe', '--module', 'probe'],
      { root, base: pluginBase() },
    );
    const { bytes, json } = written(join(root, '.superworker', 'issues', 'issues.json'));
    expectRecordBytes(bytes, 'issues.json');
    expect(validate(readJson(SCHEMA('issue-ledger')), json)).toEqual([]);
    expect(validate(readJson(SCHEMA('issue-record')), json.issues['probe-1'])).toEqual([]);
  });
});
