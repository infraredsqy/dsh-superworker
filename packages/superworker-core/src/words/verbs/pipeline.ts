/**
 * The pipeline words: `init`, `register`, `migrate`, `clean-temp` and `handoff` — the words that set
 * up and carry the record directory, plus the seam `migrate` uses to hand a plugin-owned record its
 * move.
 */
import { readFile } from 'node:fs/promises';
import { isJsonObject } from '../../fs-helpers';
import type { LedgerMigrateOptions } from '../../ledger';
import type { StarterPresetName } from '../../presets';
import { handoffFieldSheet } from '../../prepare';
import { pluginAssemblyOf } from '../../plugins/assembly';
import { createContext } from '../../plugins/context';
import { usable } from '../../plugins/declare';
import { PLAN_PATHS_MOVED_DOOR } from '../../plugins/doors';
import { implOf } from '../../plugins/scan';
import type { PluginContext } from '../../plugins/types';
import type { NodeResult } from '../../types';
import { CORE_COMMAND_WORDS } from '../core-words';
import { EXIT, messageOf, pyIndented, refuse, run, short } from '../out';
import type { WordsIO } from '../types';

// ═══ the pipeline verbs ══════════════════════════════════════════════════════

/**
 * `init`: put the record directory in place. The engine's report is the reading; the lines below
 * are that reading spelled out (what was written, what was skipped and why). There is one layout:
 * the records stay out of the project repository, and a tracked record directory is `init`'s own
 * refusal, thrown before a byte lands. A fresh `config.json` carries the starter preset's fields
 * (`--preset code|general`, else the machine's `starter_preset` setting); an existing one is never
 * overwritten, so the project stays decoupled from the global starter preset once set up.
 */
export const initVerb = run("init", async (call) => {
  const { values, io, superworker } = call;
  const { recordDir, configJson } = superworker.locations.paths;
  const ownRepoAsked = values.no_own_repo !== true;
  const preset = typeof values.preset === 'string' ? (values.preset as StarterPresetName) : undefined;
  const report = await superworker.ledger.init({
    ownRepo: ownRepoAsked,
    git: io.git,
    ...(preset === undefined ? {} : { preset }),
  });
  const lines: string[] = [];
  lines.push(`Ledger: ${recordDir}`);
  const configFile = configJson;
  lines.push(
    report.written.includes('config.json')
      ? `Config file: ${configFile} (written with the ${report.preset.name} starter preset; \`config set\` is how to change one)`
      : `Config file: ${configFile} (already there, left alone; \`config set\` is how to change one)`,
  );
  lines.push(
    report.preset.applied === 'written'
      ? `Starter preset: ${report.preset.name} (landed into config.json; later changes of the global starter preset never reach back)`
      : `Starter preset: not landed (config.json was already there — re-init and global starter-preset changes never overwrite it)`,
  );
  const exclude = {
    written: 'the ignore line is in place in this repository\'s info/exclude',
    'skipped-not-a-checkout': 'this project is not a git checkout: there is no ignore line to speak of',
    failed: 'the ignore line could not be written',
  }[report.exclude];
  if (exclude !== undefined) lines.push(exclude);
  const ownRepo = ownRepoAsked
    ? ({
        created: `Gave ${recordDir} a repository of its own: local history starts here, and once a remote is attached to it, it can travel to another machine on its own.`,
        present: `${recordDir} already has a repository of its own; it was left alone.`,
      } as Record<string, string | undefined>)[report.ownRepo]
    : undefined;
  if (ownRepo !== undefined) lines.push(ownRepo);
  if (report.mergeDriverCommand !== null) {
    // What this run left in `merge.superworker.driver`: the string it wrote, or the working registration it kept.
    lines.push(`Merge driver registered: merge.superworker.driver = ${report.mergeDriverCommand}`);
  }
  for (const warning of report.warnings) lines.push(`Warning: ${warning}`);
  return { stdout: lines.join('\n') };
});

export const registerVerb = run("register", async (call) => {
  const { io, superworker } = call;
  const command = await superworker.ledger.register({ git: io.git });
  if (command === null) {
    return {
      stdout:
        'The merge driver was not registered: there is no git config to write here (this project is not a git checkout).',
    };
  }
  return { stdout: command };
});

/**
 * `migrate`: move a 0.1.x workspace's records into `.superworker/`. The engine's report is the
 * reading, spelled out the way `init`'s is — what moved, what was skipped and why. A refused
 * migration arrives here as the engine's own thrown sentence (the word carries it as it is), and
 * the listing question — no generation named — is answered from the report's own list.
 */
export const migrateVerb = run("migrate", async (call) => {
  const { values, positionals, io, superworker, root } = call;
  const generation = (positionals[0] ?? [])[0];
  // The pool's `plan_path` values are not the engine's to read or write: the plugin that owns the pool
  // is asked to carry them across the move (see `poolPlanPathsOf`), and only when a move is asked for.
  const poolPlanPaths = generation === undefined ? undefined : await poolPlanPathsOf(root, io);
  const migrateOptions: LedgerMigrateOptions = {
    git: io.git,
    ...(io.homeDir === undefined ? {} : { homeDir: io.homeDir }),
    ...(poolPlanPaths === undefined ? {} : { poolPlanPaths }),
  };
  const report = await superworker.ledger.migrate(generation, migrateOptions);
  if (values.json === true) return { stdout: pyIndented(report) };
  if (generation === undefined) {
    const lines = [
      'Known generations:',
      ...(report.known ?? []).map((entry) => `  ${entry.id} — ${entry.label}`),
      '',
      'Name one to move this workspace\'s records into `.superworker/`; with none named, nothing was done.',
    ];
    return { stdout: lines.join('\n') };
  }
  if (!report.moved) {
    return {
      stdout:
        'Nothing to move: this workspace holds no old record directory (re-running a finished migration is empty work).',
    };
  }
  const lines: string[] = [];
  lines.push(`Ledger: ${report.to} (moved from ${report.from})`);
  const exclude = {
    written: 'the old ignore line is out of this repository\'s info/exclude and the new one is in place',
    'skipped-not-a-checkout': 'this project is not a git checkout: no ignore line was touched',
    skipped: 'no ignore line was touched',
    failed: 'the ignore line could not be rewritten (the warning below names why)',
  }[report.exclude];
  if (exclude !== undefined) lines.push(`Exclude: ${exclude}.`);
  const gitattributes = {
    rewritten: 'the record directory\'s .gitattributes now names the current driver',
    unchanged: 'the record directory\'s .gitattributes already named the current driver',
    skipped: 'the record directory\'s .gitattributes was not touched',
    failed: 'the record directory\'s .gitattributes could not be rewritten (the warning below names why)',
  }[report.gitattributes];
  if (gitattributes !== undefined) lines.push(`Driver attribute: ${gitattributes}.`);
  if (report.mergeDriverCommand !== null) {
    // What this run left in `merge.superworker.driver`: the migration writes the registration, it does not keep an old one.
    lines.push(`Merge driver registered: merge.superworker.driver = ${report.mergeDriverCommand}`);
  }
  const machineLayer = {
    copied: 'the machine layer\'s settings were copied to the new home; the old machine layer was left as it was',
    'skipped-target-present': 'the machine layer already holds its settings; nothing was copied and the old copy was left alone',
    'skipped-no-source': 'the old machine layer held no settings file; nothing was copied',
    skipped: 'the machine layer was not looked at',
    failed: 'the machine layer\'s settings could not be copied (the warning below names why)',
  }[report.machineLayer];
  if (machineLayer !== undefined) lines.push(`Machine layer: ${machineLayer}.`);
  if (report.planPathsPending > 0) {
    lines.push(
      `Issue pool: ${report.planPathsPending} plan_path value(s) named the old record directory; its own writer ` +
        `repointed ${report.planPathsRewritten} of them under the pool's lock.`,
    );
  }
  for (const warning of report.warnings) lines.push(`Warning: ${warning}`);
  return { stdout: lines.join('\n') };
});

/**
 * The one cross-record step of `migrate`, asked of the plugin that owns that record: the issue pool's
 * `plan_path` values name paths inside the record directory, so a move has to carry them — but the
 * pool belongs to the issue plugin, who alone writes it under its own lock (`rules.md`). The engine
 * therefore hands the two directory names over instead of touching `issues.json`: a plugin folder that
 * carries the migration's door (`PLAN_PATHS_MOVED_DOOR`, `plugins/doors.ts`) is asked, its writer counts
 * the values still naming the old directory and repoints them, and the counts come back for the report.
 *
 * A folder without the door says nothing (an installed set that carries no pool owner leaves the step
 * undone, which the report names in one warning); a folder that throws is reported the same way by the
 * migration. Nothing here reads a record or writes one.
 */
async function poolPlanPathsOf(
  root: string,
  io: WordsIO,
): Promise<((change: { readonly from: string; readonly to: string }) => Promise<{
  readonly pending: number;
  readonly rewritten: number;
}>) | undefined> {
  const folders = await pluginAssemblyOf(root, io.pluginsDir, undefined, io.disabledPlugins).folders();
  const doors: Array<(change: { readonly from: string; readonly to: string }, ctx: PluginContext) => unknown> = [];
  for (const folder of folders) {
    if (!usable(folder)) continue;
    const impl = await implOf(folder);
    const door = impl === null ? undefined : impl[PLAN_PATHS_MOVED_DOOR];
    if (typeof door === 'function') doors.push(door);
  }
  if (doors.length === 0) return undefined;
  // The context is assembled the way every other plugin call gets one (the core's own words taken off
  // its routing table included); the pool's door reads no knob and no reading, so the tolerant path's
  // own warnings have nothing to say here.
  const ctx = createContext({
    root,
    folders,
    warnings: [],
    coreWords: CORE_COMMAND_WORDS,
    ...(io.homeDir === undefined ? {} : { homeDir: io.homeDir }),
  });
  return async (change) => {
    let pending = 0;
    let rewritten = 0;
    for (const door of doors) {
      const reading = (await door(change, ctx)) as { pending?: unknown; rewritten?: unknown } | null;
      if (typeof reading?.pending === 'number') pending += reading.pending;
      if (typeof reading?.rewritten === 'number') rewritten += reading.rewritten;
    }
    return { pending, rewritten };
  };
}

export const cleanTempVerb = run("clean-temp", async (call) => {
  const { values, superworker } = call;
  const report = await superworker.ledger.cleanTemp({
    ...(values.node === undefined ? {} : { node: values.node }),
    ...(values.yes === true ? { remove: true } : {}),
    ...(values.force === true ? { force: true } : {}),
  });
  const lines: string[] = [];
  if (report.targets.length === 0 && report.running.length === 0) {
    return { stdout: 'There is no temp directory to clear.' };
  }
  for (const entry of report.running) lines.push(`${short(entry.name)}  held by a cycle right now; skipped`);
  for (const entry of report.targets) {
    lines.push(`${short(entry.name)}  ${String(entry.files).padStart(4)} files  ${(entry.bytes / 1024).toFixed(1).padStart(8)} KB`);
  }
  lines.push(
    `${report.targets.length} temp directories can be cleared` +
      (report.running.length > 0
        ? `; another ${report.running.length} are working right now and skipped.`
        : '.'),
  );
  if (values.yes !== true) {
    lines.push('Add --yes to delete (no per-file judgement: the whole directory goes).');
  } else {
    lines.push(`Removed ${report.removed.length} temp directories.`);
  }
  return { stdout: lines.join('\n') };
});

export const handoffVerb = run("handoff", async (call) => {
  const { values, positionals, superworker } = call;
  const [cycle, node, status] = positionals.map((words) => words[0]);
  if (values.form === true) {
    if (cycle === undefined) {
      return refuse('the form needs <cycle>: `handoff --form <cycle>`', EXIT.refused);
    }
    const form = await superworker.conductor.handoffForm({ cycle, ...(node === undefined ? {} : { node }) });
    const lines = [
      `the ticket this line (${form.cycle}) asks for:`,
      '',
      // The field sheet is `handoffTemplate`'s one spelling (`src/prepare.ts`): the same bytes that
      // template prints inside `outputs:`, shown here inside the `-o` argument of the command line.
      `handoff ${form.cycle} ${node ?? '<node id>'} completed -s "<one-line summary>" -o '{${handoffFieldSheet(form.readings)}}'`,
    ];
    if (form.readings.length > 0) {
      lines.push(
        '',
        'drop the key of any reading you did not measure: a missing number reads as "this run does not know", a 0 reads as "measured zero".',
      );
    }
    return { stdout: lines.join('\n') };
  }
  if (node === undefined || status === undefined || values.summary === undefined) {
    return refuse(
      'a ticket needs <node> <status> -s "<one-line summary>"; `--form <cycle>` prints the shape',
      EXIT.refused,
    );
  }
  const outputs = await readOutputs(values.outputs, call.io);
  if (outputs.error !== undefined) return refuse(outputs.error, EXIT.failed);
  const ticket = await superworker.conductor.handoff({
    cycle: cycle,
    node,
    status: status as NodeResult,
    summary: values.summary,
    outputs: outputs.value,
  });
  return {
    stdout:
      `handoff: ${ticket.node} ticket written; the node is not closed yet -- record it with ` +
      `\`settle ${ticket.node}\` (no session is opened by that)`,
  };
});

async function readOutputs(
  raw: unknown,
  io: WordsIO,
): Promise<{ error?: string; value?: Record<string, unknown> }> {
  const text = raw === undefined ? '{}' : String(raw);
  let payload = text;
  if (text === '-') {
    // The input comes in through the seam and nowhere else (`WordsIO` says so): a call answered
    // inside a long-lived process has no stdin whose end ever arrives, so a call that hands in no
    // source is refused here, by name, instead of waiting.
    if (io.readInput === undefined) {
      return {
        error:
          '`-o -` takes the caller\'s input, and this call gave no input source; ' +
          'name a file with `-o @path` (or give the object inline)',
      };
    }
    try {
      payload = await io.readInput();
    } catch (error) {
      return {
        error:
          `\`-o -\` could not read the caller's input (${messageOf(error)}); ` +
          'name a file with `-o @path`',
      };
    }
  } else if (text.startsWith('@')) {
    payload = await readFile(text.slice(1), 'utf8');
  }
  try {
    const value = JSON.parse(payload);
    if (!isJsonObject(value)) {
      return { error: '-o must be a JSON object' };
    }
    return { value };
  } catch (error) {
    return { error: `-o is not valid JSON: ${messageOf(error)}` };
  }
}
