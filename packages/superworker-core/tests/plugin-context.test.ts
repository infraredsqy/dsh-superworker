import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createContext } from '../src/plugins/context';
import { pluginAssemblyOf } from '../src/plugins/assembly';
import { CORE_COMMAND_WORDS } from '../src/words/core-words';
import { readGraphSnapshot, readNodeTable } from '../src/graph';
import { loadPlugins } from '../src/plugins/registry';
import { recordPaths } from '../src/paths';
import { projectRootOf } from '../src/words/out';
import { makeLab } from './helpers/plugin-lab';

/**
 * The capability surface of the host context: the two reading paths (ticket and claimed source;
 * booleans and strings are not read as a number, and a source is computed once per round), open
 * nodes by tag, and the identity of the spot.
 */

/** A test plugin with the full set of capabilities: two knobs, a claimed source, a ticket reading, two commands. */
function labPlugin(lab: ReturnType<typeof makeLab>, name: string): void {
  lab.plugin(name, {
    summary: 'capability probe',
    enable_knob: `${name}_on`,
    timing: 'close',
    action: 'insert',
    knobs: {
      [`${name}_on`]: { kind: 'switch', default: 'off', summary: 'whether the probe acts' },
      probe_limit: { kind: 'number', default: null, summary: 'a number the probe reads' },
    },
    sources: { pool: { by: 'pool_weight' } },
    readings: {
      pool_size: { source: 'pool' },
      measured: { source: 'ticket', ask: 'the measured number' },
    },
    commands: { hello: { summary: 'says hello' }, plain: { summary: 'wordless', keep_name: false } },
  }, {
    'impl.mjs': [
      'let poolCount = 0;',
      'export function offer() { return null; }',
      'export function pool_weight(ctx) { poolCount += 1; return 3.5; }',
      'export function readPoolCalls() { return poolCount; }',
      'export function main(argv, ctx) {',
      "  if (argv.includes('boom')) throw new Error('command boom');",
      "  if (argv.includes('quiet')) return undefined;",
      "  return 'hi ' + argv.join(' ');",
      '}',
    ].join('\n'),
  });
}

describe('readings: one path through the ticket, one through the claimed source', () => {
  it('a ticket number comes from outputs.reading of the handoff; booleans and strings are not guessed into a number', async () => {
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      labPlugin(lab, 'probe');
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const warnings: string[] = [];
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings,
        sig: { outputs: { reading: { measured: 12.5, flag: true, words: 'n/a' } } },
        dag: { nodes: {} },
      });
      expect(await ctx.reading('measured')).toBe(12.5);
      expect(await ctx.reading('flag')).toBeNull();
      expect(await ctx.reading('words')).toBeNull();
      expect(await ctx.reading('absent')).toBeNull();
      expect(await ctx.reading('')).toBeNull();
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a key a declaration names but whose source is not served reads as unknown, never as the ticket number beside it', async () => {
    // The ticket's own number is the answer only for a key no declaration names at all. A declared key
    // the registry took off (its source is one the plugins do not serve — the claim doctor reports as
    // unserved) reads as absent here too, so no shape gate can judge on a number the registry has
    // already refused to serve. The declaration below is the hand-edited shape that produces it: the
    // plugin itself never runs a round in this state (a broken declaration makes it unusable), which is
    // why the rule is pinned here, on the context that both readers of the table share.
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('probe', {
        summary: 'a reading whose source nobody serves',
        knobs: {},
        readings: { pool_size: { source: 'rumor' } },
      }, { 'impl.mjs': 'export function offer() { return null; }\n' });
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings: [],
        sig: { outputs: { reading: { pool_size: 12, measured: 3 } } },
        dag: { nodes: {} },
      });
      expect(await ctx.reading('pool_size')).toBeNull();
      // A key nobody declares is still the ticket's own number, and an absent key is still absent.
      expect(await ctx.reading('measured')).toBe(3);
      expect(await ctx.reading('absent')).toBeNull();
    } finally {
      lab.cleanup();
    }
  });

  it('the declaration side is the assembly\'s own scan: a context whose folders differ still judges by the table it reads', async () => {
    /* The usable reading table comes from the round's assembly; the names the declarations state have
     * to come from the same scan, or the two sides of one question answer about different folders — a
     * key the assembly declares but took off could read as "nobody declared it" and fall back to the
     * ticket's number beside it. The context here is handed no folders at all, so only the assembly can
     * say what was declared. */
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('probe', {
        summary: 'a reading whose source nobody serves',
        knobs: {},
        readings: { pool_size: { source: 'rumor' } },
      }, { 'impl.mjs': 'export function offer() { return null; }\n' });
      const assembly = pluginAssemblyOf(lab.root, join(lab.root, 'plugins'), CORE_COMMAND_WORDS);
      const ctx = createContext({
        root: lab.root,
        folders: [],
        assembly,
        homeDir: lab.home,
        warnings: [],
        sig: { outputs: { reading: { pool_size: 12, measured: 3 } } },
        dag: { nodes: {} },
      });
      expect(await ctx.reading('pool_size')).toBeNull();
      expect(await ctx.reading('measured')).toBe(3);
    } finally {
      lab.cleanup();
    }
  });

  it('a claimed source is computed on the spot by the named function; once per round (a second ask hits the cache)', async () => {
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      labPlugin(lab, 'probe');
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const warnings: string[] = [];
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings,
        dag: { nodes: {} },
      });
      expect(await ctx.reading('pool_size')).toBe(3.5);
      expect(await ctx.reading('pool_size')).toBe(3.5);
      const implPath = join(lab.root, 'plugins', 'probe', 'impl.mjs');
      const impl = (await import(pathToFileURL(implPath).href)) as { readPoolCalls(): number };
      expect(impl.readPoolCalls()).toBe(1);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the source function name is missing from the implementation: a warning instead, and the number reads as absent', async () => {
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('probe', {
        summary: 'missing by',
        knobs: {},
        sources: { pool: { by: 'no_such_function' } },
        readings: { pool_size: { source: 'pool' } },
      }, { 'impl.mjs': 'export function offer() { return null; }\n' });
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const warnings: string[] = [];
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings,
        dag: { nodes: {} },
      });
      expect(await ctx.reading('pool_size')).toBeNull();
      expect(warnings.join('\n')).toContain('has no no_such_function()');
    } finally {
      lab.cleanup();
    }
  });
});

describe('nodes by identity', () => {
  it('nodesInsertedBy returns unresolved (todo and shelved) nodes that one identity inserted, sorted', async () => {
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      const a = (await lab.superworker.ledger.dag.add({ title: 'a', inserted_by: 'issue' })).id;
      const b = (await lab.superworker.ledger.dag.add({ title: 'b', inserted_by: 'issue' })).id;
      const e = (await lab.superworker.ledger.dag.add({ title: 'e', inserted_by: 'issue' })).id;
      const c = (await lab.superworker.ledger.dag.add({ title: 'c', inserted_by: 'other' })).id;
      const d = (await lab.superworker.ledger.dag.add({ title: 'd' })).id;
      await lab.superworker.ledger.dag.setStatus(b, 'completed');
      await lab.superworker.ledger.dag.setStatus(e, 'shelved');
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders: [],
        homeDir: lab.home,
        warnings: [],
        dag: await readGraphSnapshot(recordPaths(lab.root)),
      });
      // b is completed, e is shelved (still unresolved), c carries another identity, d was added by a person.
      expect(ctx.nodesInsertedBy('issue')).toEqual([a, e].sort());
      expect(ctx.nodesInsertedBy('other')).toEqual([c]);
      expect(ctx.nodesInsertedBy('nothing')).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('run tells a command that ran from one that did not: a throw, a word nobody routes and a core word all read false, no text reads true', async () => {
    // The effect may be the whole point of a command, so "answered no text" and "did not run" must not
    // be the same reading: a plugin that acts on the answer needs the failure, the effect alone does not.
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      labPlugin(lab, 'probe');
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const warnings: string[] = [];
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings,
        dag: { nodes: {} },
      });
      expect(await ctx.run(['hello', 'effect'])).toBe(true);
      expect(await ctx.run(['hello', 'quiet'])).toBe(true); // it ran, it just answered no text at all
      expect(await ctx.capture(['hello', 'quiet'])).toBeNull(); // the text is still absent where text is what is asked for
      expect(await ctx.run(['hello', 'boom'])).toBe(false); // it threw
      expect(await ctx.run(['nobody', 'arg'])).toBe(false); // a word nobody claims
      expect(await ctx.run(['list', 'x'])).toBe(false); // a word the core keeps never routes to a plugin
      expect(await ctx.run([])).toBe(false);
      expect(warnings.join('\n')).toContain('failed to run "hello"');
    } finally {
      lab.cleanup();
    }
  });

});

describe('the record base on the context', () => {
  it('ctx.base hands the engine\u2019s record base in: the cells a plugin\u2019s own layer reads are on it, and they work', async () => {
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings: [],
        dag: { nodes: {} },
      });
      // The cells are the one foundation's: byte format, reader, atomic landing, record lock,
      // moments, command-surface mechanics, and the graph's one reading for a word that acts on the
      // graph. A function on every cell, reachable no other way.
      expect(typeof ctx.base.nowMicro).toBe('function');
      expect(typeof ctx.base.nowSeconds).toBe('function');
      expect(typeof ctx.base.readJson).toBe('function');
      expect(typeof ctx.base.writeJson).toBe('function');
      expect(typeof ctx.base.withLock).toBe('function');
      expect(typeof ctx.base.verbSurface).toBe('function');
      expect(typeof ctx.base.readGraph).toBe('function');
      expect(ctx.base.nowMicro()).toMatch(/\.\d{6}Z$/);
      // `readGraph` is the engine's one reading of the node table, not a second one: a project with
      // no graph reads as an empty table, and its answer is what `graph.readNodeTable` answers.
      expect(await ctx.base.readGraph(lab.root)).toEqual({ nodes: await (await readNodeTable(recordPaths(lab.root))).nodes });
    } finally {
      lab.cleanup();
    }
  });

  it('ctx.projectRootOf is the engine\u2019s own function, not a local rule that happens to answer alike', async () => {
    // The same one-foundation promise the record base above carries, for the other cell the assembly
    // hands in. `ctx.base` is observed cell by cell; the project root a `--project` line acts on is the
    // one cell whose absence would be invisible: a local rule has the identical signature `(named, start)
    // => string`, so `tsc` and every behavioural assertion pass while the plugin's command surface has
    // quietly stopped leading a worktree root back to the main tree. Identity is the assertion, not
    // behaviour: the rule itself may be spelled any way at all and this stays red only when the assembly
    // stopped handing the engine's own answer in.
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings: [],
        dag: { nodes: {} },
      });
      expect(ctx.projectRootOf).toBe(projectRootOf);
    } finally {
      lab.cleanup();
    }
  });
});

describe('one routing, two readers: capture / run and conductor.pluginCommand read the same answer', () => {
  it('a word whose implementation has no main() reads as "it did not run" on both paths, naming the same cause', async () => {
    // The routing used to exist twice — once for capture / run, once for the conductor's plugin word — and
    // the two explained "it did not run" differently. It is one function now, answering ran / text / code /
    // error, so both readers see the same four cells and neither invents its own wording for a failure.
    const lab = makeLab('superworker-plugin-ctx-');
    try {
      await lab.superworker.ledger.init();
      const folder = join(lab.root, 'plugins', 'doorless');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
        summary: 'declares a word and ships no main()',
        commands: { talk: { summary: 'the word nobody can run' } },
      }), 'utf8');
      writeFileSync(join(folder, 'impl.mjs'), 'export function offer() { return null; }\n', 'utf8');
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const warnings: string[] = [];
      const ctx = createContext({
        coreWords: CORE_COMMAND_WORDS,
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings,
        dag: { nodes: {} },
      });
      expect(await ctx.capture(['talk'])).toBeNull();
      expect(await ctx.run(['talk'])).toBe(false);
      const routed = await lab.superworker.conductor.pluginCommand({ word: 'talk', argv: [] });
      // The same four cells on both paths: the word belongs to the one plugin, it did not run, it answered
      // no text and no exit code, and the failure sentence says the one thing that is wrong with it.
      expect(routed.plugin).toBe('doorless');
      expect(routed.ran).toBe(false);
      expect(routed.text).toBeNull();
      expect(routed.code).toBeNull();
      expect(routed.error).toContain('has no main()');
      expect(warnings.join('\n')).toContain('has no main()');
      expect(warnings.join('\n')).toContain('"talk"');
    } finally {
      lab.cleanup();
    }
  });
});
