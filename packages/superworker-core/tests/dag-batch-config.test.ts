import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isRecordError } from '../src/errors';
import { open } from '../src/open';
import { answer } from '../src/words/router';
import type { WordsIO } from '../src/words/types';

/**
 * Batch node-layer `config` in `dag add --from-file` and `dag split --from-file`:
 * - Validates against the engine's dynamic knob registry (built-ins + loaded plugins).
 * - Writes `.superworker/nodes/<id>/config.json` atomically alongside the graph write (LF, never in `ideas.json`).
 * - Refuses unknown top-level fields, non-object `config`, unknown keys, non-node-layer keys, and invalid values
 *   with whole-batch rollback (zero residue on disk).
 */

const dirs: string[] = [];

function makeProject(pluginsDir?: string, disabledPlugins?: readonly string[]): { root: string; io: WordsIO } {
  const root = mkdtempSync(join(tmpdir(), 'superworker-batch-config-'));
  dirs.push(root);
  const io: WordsIO = {
    root,
    homeDir: join(root, '.home'),
    ...(pluginsDir === undefined ? {} : { pluginsDir }),
    ...(disabledPlugins === undefined ? {} : { disabledPlugins }),
  };
  return { root, io };
}

function idOn(line: string): string {
  const match = line.match(/^Node created: (\S+)/u);
  if (match === null) throw new Error(`expected Node created line, got: ${line}`);
  return match[1]!;
}

async function call(io: WordsIO, argv: readonly string[]): Promise<string> {
  const res = await answer(argv, io);
  expect(res.code, `command ${argv.join(' ')} failed: ${res.stderr}`).toBe(0);
  return res.stdout;
}

function nodeDirsOf(root: string): string[] {
  const dir = join(root, '.superworker', 'nodes');
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

beforeEach(() => {
  dirs.length = 0;
});

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('dag add --from-file with config', () => {
  it('writes each node config.json atomically (LF) and config get --node reads them immediately; ideas.json stays clean', async () => {
    const { root, io } = makeProject();
    await call(io, ['init']);
    await call(io, ['cycle', 'create', 'line-a']);

    const batchFile = join(root, 'batch.json');
    writeFileSync(
      batchFile,
      JSON.stringify([
        {
          ref: 'a',
          title: 'node with string model',
          config: {
            host: 'dsh',
            model: 'deepseek-reasoner',
            node_review_rounds: 2,
          },
        },
        {
          ref: 'b',
          title: 'node with route map model',
          depends_on: ['a'],
          config: {
            host: 'claude',
            model: { dsh: 'deepseek-chat', claude: 'claude-opus-4-6' },
            on_review_limit: 'continue',
          },
        },
        {
          ref: 'c',
          title: 'node without config',
          depends_on: ['b'],
        },
      ]),
    );

    const out = await call(io, ['dag', 'add', '--from-file', batchFile, '--cycle', 'line-a']);
    const created = out.trim().split('\n').filter((line) => line.startsWith('Node created:'));
    expect(created).toHaveLength(3);
    const [a, b, c] = created.map(idOn);

    // Config files exist only for nodes that carried non-empty config, written with LF.
    const aConfigPath = join(root, '.superworker', 'nodes', a!, 'config.json');
    const bConfigPath = join(root, '.superworker', 'nodes', b!, 'config.json');
    const cConfigPath = join(root, '.superworker', 'nodes', c!, 'config.json');
    expect(existsSync(aConfigPath)).toBe(true);
    expect(existsSync(bConfigPath)).toBe(true);
    expect(existsSync(cConfigPath)).toBe(false);
    expect(readFileSync(aConfigPath, 'utf8')).not.toContain('\r\n');

    // NodeRecord in ideas.json must not contain `config`.
    const ideas = JSON.parse(readFileSync(join(root, '.superworker', 'ideas.json'), 'utf8'));
    expect(ideas.nodes[a!].config).toBeUndefined();
    expect(ideas.nodes[b!].config).toBeUndefined();

    // `config get --node <id>` immediately reads the written settings.
    expect(await call(io, ['config', 'get', 'host', '--node', a!])).toContain('dsh');
    expect(await call(io, ['config', 'get', 'model', '--node', a!])).toContain('deepseek-reasoner');
    expect(await call(io, ['config', 'get', 'node_review_rounds', '--node', a!])).toContain('2');
    expect(await call(io, ['config', 'get', 'host', '--node', b!])).toContain('claude');
    expect(await call(io, ['config', 'get', 'model', '--node', b!])).toContain('claude-opus-4-6');
    expect(await call(io, ['config', 'get', 'on_review_limit', '--node', b!])).toContain('continue');
  });

  it('validates against dynamic plugin-declared node knobs and rejects them when the plugin is disabled', async () => {
    const { root, io } = makeProject();
    await call(io, ['init']);

    const pluginDir = join(root, 'plugins', 'custom-knob');
    mkdirSync(pluginDir, { recursive: true });
    writeFileSync(
      join(pluginDir, 'plugin.json'),
      JSON.stringify({
        name: 'custom-knob',
        version: '0.1.0',
        knobs: {
          custom_retries: {
            kind: 'integer',
            default: 1,
            layers: ['node', 'project'],
            summary: 'custom node-level retry count',
          },
        },
      }),
    );

    const batchFile = join(root, 'batch.json');
    writeFileSync(
      batchFile,
      JSON.stringify([
        {
          title: 'uses plugin knob',
          config: { custom_retries: 3 },
        },
      ]),
    );

    // Enabled plugin: succeeds and config get reads it.
    const out = await call(io, ['dag', 'add', '--from-file', batchFile]);
    const id = idOn(out.trim().split('\n')[0]!);
    expect(await call(io, ['config', 'get', 'custom_retries', '--node', id])).toContain('3');

    // Disabled plugin: rejected with unknown_key (exit 2) and zero new node dirs.
    const disabledIo: WordsIO = { ...io, disabledPlugins: ['custom-knob'] };
    const before = readFileSync(join(root, '.superworker', 'ideas.json'));
    const dirsBefore = nodeDirsOf(root);

    const refused = await answer(['dag', 'add', '--from-file', batchFile], disabledIo);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('unknown key "custom_retries"');
    expect(readFileSync(join(root, '.superworker', 'ideas.json')).equals(before)).toBe(true);
    expect(nodeDirsOf(root)).toEqual(dirsBefore);
  });

  it('rejects unknown top-level fields, non-object config, unknown config keys, non-node-layer keys, and invalid values with zero residue', async () => {
    const { root, io } = makeProject();
    await call(io, ['init']);
    const existing = idOn((await call(io, ['dag', 'add', 'existing node'])).trim().split('\n')[0]!);
    const ideasBefore = readFileSync(join(root, '.superworker', 'ideas.json'));
    const dirsBefore = nodeDirsOf(root);

    const badPayloads: Array<{ label: string; rows: unknown[]; expectMsg: RegExp; expectCode: number }> = [
      {
        label: 'unknown top-level field',
        rows: [{ tittle: 'typo' }],
        expectMsg: /row 1: unknown field "tittle"/,
        expectCode: 1,
      },
      {
        label: 'non-object config',
        rows: [{ title: 'bad config type', config: ['host'] }],
        expectMsg: /row 1: config must be a plain object/,
        expectCode: 1,
      },
      {
        label: 'unknown key in config (after a valid row)',
        rows: [
          { title: 'valid row', config: { host: 'dsh' } },
          { title: 'bad key row', config: { no_such_knob: 1 } },
        ],
        expectMsg: /row 2: unknown key "no_such_knob"/,
        expectCode: 2,
      },
      {
        label: 'non-node-layer key (parallel)',
        rows: [{ title: 'parallel on node', config: { parallel: 2 } }],
        expectMsg: /row 1: parallel does not take the node layer/,
        expectCode: 2,
      },
      {
        label: 'invalid value (negative node_review_rounds)',
        rows: [{ title: 'bad count', config: { node_review_rounds: -1 } }],
        expectMsg: /row 1: node_review_rounds wants a count/,
        expectCode: 2,
      },
      {
        label: 'empty route map for model',
        rows: [{ title: 'empty model map', config: { model: {} } }],
        expectMsg: /row 1: model wants a map of host name/,
        expectCode: 2,
      },
    ];

    const batchFile = join(root, 'bad-batch.json');
    for (const { label, rows, expectMsg, expectCode } of badPayloads) {
      writeFileSync(batchFile, JSON.stringify(rows));
      const refused = await answer(['dag', 'add', '--from-file', batchFile], io);
      expect(refused.code, `${label}: expected exit ${expectCode}`).toBe(expectCode);
      expect(refused.stderr, label).toMatch(expectMsg);
      expect(readFileSync(join(root, '.superworker', 'ideas.json')).equals(ideasBefore), label).toBe(true);
      expect(nodeDirsOf(root), label).toEqual(dirsBefore);
      expect(dirsBefore).toEqual([existing]);
    }
  });

  it('rolls back created node directories and config.json if a later write inside the transaction fails', async () => {
    const { root, io } = makeProject();
    await call(io, ['init']);
    const superworker = open(root);
    const existing = await superworker.ledger.dag.add({ title: 'existing' });
    const ideasBefore = readFileSync(join(root, '.superworker', 'ideas.json'));
    const dirsBefore = nodeDirsOf(root);

    // Passing a non-existent cycle id with valid configs must refuse before/without leaving node dirs.
    await expect(
      superworker.ledger.dag.addMany(
        [
          { ref: 'a', title: 'first', config: { host: 'dsh', model: 'deepseek-chat' } },
          { ref: 'b', title: 'second', depends_on: ['a'], config: { node_review_rounds: 1 } },
        ],
        { cycle: 'missing-cycle' },
      ),
    ).rejects.toThrow(/cycle "missing-cycle" not found/);

    expect(readFileSync(join(root, '.superworker', 'ideas.json')).equals(ideasBefore)).toBe(true);
    expect(nodeDirsOf(root)).toEqual([existing.id]);
    expect(dirsBefore).toEqual([existing.id]);
    // Smoke-check `io` still works cleanly after rollback.
    expect(await call(io, ['dag', 'list'])).toContain('existing');
  });

  it('a bad row config names that row\'s own node config in the refusal location, never the project layer file', async () => {
    const { root, io } = makeProject();
    await call(io, ['init']);
    const superworker = open(root);
    let caught: unknown;
    try {
      await superworker.ledger.dag.addMany([{ title: 'bad config row', config: { no_such_knob: 1 } }]);
    } catch (error) {
      caught = error;
    }
    expect(isRecordError(caught, 'unknown_key')).toBe(true);
    // The sentence still names the row; the location is the file the entries are bound for —
    // this row's node config — and never the project layer's config.json.
    expect((caught as Error).message).toContain('row 1: unknown key "no_such_knob"');
    expect((caught as { path: string }).path).not.toBe(join(root, '.superworker', 'config.json'));
    expect((caught as { path: string }).path).toContain(join('.superworker', 'nodes'));
    expect((caught as { path: string }).path.endsWith('config.json')).toBe(true);
  });
});

describe('dag split --from-file with config', () => {
  it('writes config.json for replacement nodes and rolls back cleanly on invalid config', async () => {
    const { root, io } = makeProject();
    await call(io, ['init']);
    const target = idOn((await call(io, ['dag', 'add', 'to be split'])).trim().split('\n')[0]!);

    const badFile = join(root, 'bad-split.json');
    writeFileSync(
      badFile,
      JSON.stringify([
        { ref: 'a', title: 'ok part', config: { host: 'dsh' } },
        { ref: 'b', title: 'bad part', depends_on: ['a'], config: { parallel: 3 } },
      ]),
    );
    const ideasBefore = readFileSync(join(root, '.superworker', 'ideas.json'));
    const dirsBefore = nodeDirsOf(root);

    const refused = await answer(['dag', 'split', target, '--from-file', badFile], io);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('row 2: parallel does not take the node layer');
    expect(readFileSync(join(root, '.superworker', 'ideas.json')).equals(ideasBefore)).toBe(true);
    expect(nodeDirsOf(root)).toEqual(dirsBefore);

    const goodFile = join(root, 'good-split.json');
    writeFileSync(
      goodFile,
      JSON.stringify([
        { ref: 'a', title: 'first half', config: { host: 'dsh', model: 'deepseek-reasoner', node_review_rounds: 0 } },
        { ref: 'b', title: 'second half', depends_on: ['a'], config: { host: 'claude', model: { claude: 'claude-sonnet-4-6' } } },
      ]),
    );

    const out = await call(io, ['dag', 'split', target, '--from-file', goodFile]);
    const created = out.trim().split('\n').filter((line) => line.startsWith('Node created:'));
    expect(created).toHaveLength(2);
    const [a, b] = created.map(idOn);

    expect(existsSync(join(root, '.superworker', 'nodes', target))).toBe(false);
    expect(await call(io, ['config', 'get', 'host', '--node', a!])).toContain('dsh');
    expect(await call(io, ['config', 'get', 'model', '--node', a!])).toContain('deepseek-reasoner');
    expect(await call(io, ['config', 'get', 'node_review_rounds', '--node', a!])).toContain('0');
    expect(await call(io, ['config', 'get', 'host', '--node', b!])).toContain('claude');
    expect(await call(io, ['config', 'get', 'model', '--node', b!])).toContain('claude-sonnet-4-6');
  });
});
