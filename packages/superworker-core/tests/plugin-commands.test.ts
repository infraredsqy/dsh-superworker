import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { pluginAssemblyOf } from '../src/plugins/assembly';
import { NO_CORE_WORDS } from '../src/plugins/commands';
import { createContext } from '../src/plugins/context';
import { commandClashes, commandTable, conflicts, loadPlugins, routableCommands } from '../src/plugins/registry';
import { CORE_COMMAND_WORDS } from '../src/words/core-words';
import { answer } from '../src/words/router';
import { makeLab } from './helpers/plugin-lab';

// What one `answer()` call reads off the plugin directory. The scan is the engine's own reading
// (`loadPlugins` -> `readJsonFile` -> `node:fs/promises` `readFile`), so the count is taken there:
// one declaration file per installed plugin is what a single scan costs, and nothing else in the
// round reads a `plugin.json`. Arming the counter keeps every other use of `readFile` untouched.
const reads = vi.hoisted(() => ({ armed: false, declarations: [] as string[] }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: ((...args: Parameters<typeof actual.readFile>) => {
      const path = String(args[0]);
      if (reads.armed && path.endsWith('plugin.json')) reads.declarations.push(path);
      return (actual.readFile as (...call: unknown[]) => unknown)(...args);
    }) as typeof actual.readFile,
  };
});

function countDeclarations(armed: boolean): void {
  reads.armed = armed;
  if (armed) reads.declarations.length = 0;
}

/**
 * Words of plugin commands: a word is declared (a sound declaration gets it into the table), but
 * routing is the core's call -- clash with a word the core already answers and the core wins, the
 * plugin's word never routes, and doctor reports exactly that; when two plugins clash, the first
 * claim stays and doctor reports that too. Commands run inside this process: capture/run only walk
 * the routing table.
 */

function commandsOnlyDecl(words: Record<string, string>): Record<string, unknown> {
  const commands: Record<string, { summary: string; keep_name?: boolean }> = {};
  for (const [word, summary] of Object.entries(words)) {
    commands[word] = { summary };
  }
  return {
    summary: 'commands only',
    commands,
  };
}

const TALKER_IMPL = [
  'export function offer() { return null; }',
  'export function main(argv, ctx) { return "said:" + argv.join("|"); }',
].join('\n');

describe('the core\'s own words are not a default', () => {
  it('an assembly that was told nothing refuses to answer a routing table, naming what is missing', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('talker', commandsOnlyDecl({ plan: 'shadows a core verb' }), { 'impl.mjs': TALKER_IMPL });
      // The third argument left out: before the guard, this table routed the plugin's `plan` — a word
      // the core answers — with nothing said about it, which is the shadowing this judgment exists to
      // stop. A caller that answers no words of its own says `NO_CORE_WORDS` out loud.
      const forgotten = pluginAssemblyOf(lab.root);
      await expect(forgotten.routable()).rejects.toThrow(/core's own words are not in hand/u);
      // A bare read of the folder tables asks no routing question, so it is still answered.
      expect(await forgotten.folders()).toHaveLength(1);
      // The stated cell (`NO_CORE_WORDS`) is a decision, and its consequence is visible: `plan` routes.
      const stated = pluginAssemblyOf(lab.root, undefined, NO_CORE_WORDS);
      expect((await stated.routable()).map((entry) => entry.name)).toEqual(['plan']);
    } finally {
      lab.cleanup();
    }
  });

  it('a context built on bare folders refuses on the call, before any table is read', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      expect(() =>
        createContext({ root: lab.root, folders, homeDir: lab.home, warnings: [], dag: { nodes: {} } }),
      ).toThrow(/core's own words are not in hand/u);
    } finally {
      lab.cleanup();
    }
  });
});

describe('a command clash: the core wins and the clash is reported', () => {
  it('the word table keeps the clashing word (the word is declared), the routing table drops it (the core wins)', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('talker', commandsOnlyDecl({
        plan: 'shadows a core verb',
        issuelist: 'the plugin own word',
        list: 'a method inside `dag`, not a word the core answers',
      }), {
        'impl.mjs': TALKER_IMPL,
      });
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const table = commandTable(folders);
      expect(table.map((entry) => entry.name).sort()).toEqual(['issuelist', 'list', 'plan']);
      const routable = routableCommands(folders, CORE_COMMAND_WORDS);
      // `plan` is a word the word table answers, so the core keeps it. `list` is a verb inside the `dag`
      // group, not a word of its own: it is not a core word and it routes to the plugin that declares it.
      expect(routable.map((entry) => entry.name)).toEqual(['issuelist', 'list']);
      expect(commandClashes(folders, CORE_COMMAND_WORDS).join('\n')).toContain(
        'command "plan" is a word this core already answers',
      );
      expect(commandClashes(folders, CORE_COMMAND_WORDS).join('\n')).not.toContain('"list"');
      // Routing inside this process follows the routing table: a word the core keeps answers
      // nothing, while a word the core only has inside a group runs the plugin's own command. The
      // context is handed the core's own words, exactly as the engine's round does.
      const warnings: string[] = [];
      const ctx = createContext({
        root: lab.root,
        folders,
        homeDir: lab.home,
        warnings,
        dag: { nodes: {} },
        coreWords: CORE_COMMAND_WORDS,
      });
      expect(await ctx.capture(['plan'])).toBeNull();
      expect(await ctx.capture(['list'])).toBe('said:list');
      expect(await ctx.capture(['issuelist', 'a', 'b'])).toBe('said:issuelist|a|b');
    } finally {
      lab.cleanup();
    }
  });

  it('two plugins claim one word: the first claim stays routable, doctor reports the conflict', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('first', commandsOnlyDecl({ samecmd: 'first claim' }), { 'impl.mjs': TALKER_IMPL });
      lab.plugin('second', commandsOnlyDecl({ samecmd: 'second claim' }), { 'impl.mjs': TALKER_IMPL });
      const folders = (await loadPlugins(join(lab.root, 'plugins'))).folders;
      const routable = routableCommands(folders, CORE_COMMAND_WORDS).filter((entry) => entry.name === 'samecmd');
      expect(routable.length).toBe(1);
      expect(routable[0]!.plugin).toBe('first');
      expect(conflicts(folders).join('\n')).toContain(
        'command "samecmd" is claimed by both "first" and "second"',
      );
    } finally {
      lab.cleanup();
    }
  });

  it('the clash surfaces through conductor.doctor: ok turns red, the sentence sits in the plugins check detail', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('talker', commandsOnlyDecl({ plan: 'shadows a core verb' }), { 'impl.mjs': TALKER_IMPL });
      const report = await lab.superworker.conductor.doctor();
      expect(report.ok).toBe(false);
      const commands = report.checks.find((check) => check.name === 'commands')!;
      expect(commands.ok).toBe(false);
      expect(commands.detail).toContain('the core keeps it and this one never routes');
    } finally {
      lab.cleanup();
    }
  });

  it('a command without a clash keeps doctor green, and the commands check says routing is clean', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('talker', commandsOnlyDecl({ issuelist: 'own word' }), { 'impl.mjs': TALKER_IMPL });
      const report = await lab.superworker.conductor.doctor();
      expect(report.ok).toBe(true);
      expect(report.checks.find((check) => check.name === 'commands')!.detail)
        .toContain('no plugin command claims a core word');
    } finally {
      lab.cleanup();
    }
  });
});

describe('a word nobody claims: the probe into the plugin directory is not a second way to fail', () => {
  it('a misspelled word in a project whose ideas.json will not parse still answers the code-2 refusal', async () => {
    // The probe used to build a whole plugin round — settings chain, graph snapshot — before it could
    // say "nobody claims this", so a broken node table turned every misspelled word into a thrown
    // `RecordError` out of `answer()`, which neither the host tool nor the write verb catches. Nothing
    // is installed here: a word outside the table is a word outside the table, whatever state the
    // project's own records are in.
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      writeFileSync(join(lab.root, '.superworker', 'ideas.json'), '{ not json', 'utf8');
      const answered = await answer(['nosuchword'], { root: lab.root, homeDir: lab.home });
      expect(answered.code).toBe(2);
      expect(answered.stdout).toBe('');
      expect(answered.stderr).toContain('no word `nosuchword` in this table.');
      // The same page a project with no plugin section prints: the listing answered too.
      expect(answered.stderr).toContain('  the tool itself:');
      expect(answered.stderr).toContain('  verbs:');
    } finally {
      lab.cleanup();
    }
  });

  it('the same with a plugin installed: the broken record is not read for a word nobody claims', async () => {
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('talker', commandsOnlyDecl({ talk: 'a word of its own' }), { 'impl.mjs': TALKER_IMPL });
      writeFileSync(join(lab.root, '.superworker', 'ideas.json'), '{ not json', 'utf8');
      const answered = await answer(['nosuchword'], { root: lab.root, homeDir: lab.home });
      expect(answered.code).toBe(2);
      expect(answered.stderr).toContain('no word `nosuchword` in this table.');
      // The listing came from the one scan the probe made: the installed plugin word is on it.
      expect(answered.stderr).toContain('talk');
    } finally {
      lab.cleanup();
    }
  });

  it('a claimed word runs through the plugin contract, and a broken record is answered with a diagnosable code-2 refusal', async () => {
    // A word somebody claims is a plugin round, records included — so a node table that will not
    // parse does stop it. What it stops with is the line's own answer: the words layer names the
    // plugin, the record's failure and where to look next, and both callers that await a line (the
    // host tool and the panel's write path) carry that sentence instead of being handed a throw.
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('talker', commandsOnlyDecl({ talk: 'a word of its own' }), { 'impl.mjs': TALKER_IMPL });
      expect((await answer(['talk', 'a'], { root: lab.root, homeDir: lab.home })).stdout).toBe('said:talk|a\n');
      writeFileSync(join(lab.root, '.superworker', 'ideas.json'), '{ not json', 'utf8');
      const answered = await answer(['talk', 'a'], { root: lab.root, homeDir: lab.home });
      expect(answered.code).toBe(2);
      expect(answered.stdout).toBe('');
      expect(answered.stderr).toContain('plugin "talker"');
      expect(answered.stderr).toContain('`talk`');
      expect(answered.stderr).toContain('ideas.json');
      expect(answered.stderr).toContain('Nothing was');
      expect(answered.stderr).toContain('doctor');
      // The broken record is still the broken record: the word wrote not one byte of it.
      expect(readFileSync(join(lab.root, '.superworker', 'ideas.json'), 'utf8')).toBe('{ not json');
    } finally {
      lab.cleanup();
    }
  });
});

describe('one answer reads the plugin directory once', () => {
  it('a misspelled word and a claimed word each read plugin.json once per installed plugin', async () => {
    // The probe that decides "nobody claims this word" and the plugin round that runs a claimed word
    // are the same scan: what the caller assembled travels into `conductor.pluginCommand`. Before the
    // assembly was handed over, one answer read every declaration twice (once to build the routing
    // table, once inside the round), and nothing here was red — the answers were identical.
    const lab = makeLab('superworker-plugin-cmd-');
    try {
      await lab.superworker.ledger.init();
      lab.plugin('first', commandsOnlyDecl({ firstcmd: 'a word of the first plugin' }), { 'impl.mjs': TALKER_IMPL });
      lab.plugin('second', commandsOnlyDecl({ secondcmd: 'a word of the second plugin' }), { 'impl.mjs': TALKER_IMPL });
      countDeclarations(true);
      const missed = await answer(['nosuchword'], { root: lab.root, homeDir: lab.home });
      expect(missed.code).toBe(2);
      expect(missed.stderr).toContain('no word `nosuchword` in this table.');
      expect(reads.declarations).toHaveLength(2);
      countDeclarations(true);
      const ran = await answer(['firstcmd', 'x'], { root: lab.root, homeDir: lab.home });
      expect(ran.stdout).toBe('said:firstcmd|x\n');
      expect(reads.declarations).toHaveLength(2);
    } finally {
      countDeclarations(false);
      lab.cleanup();
    }
  });
});
