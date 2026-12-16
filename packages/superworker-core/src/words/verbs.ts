/**
 * The verbs: one handler per word, each a thin reading of engine answers into the line a person
 * reads. No record is ever written here — every write goes through the engine handle — and no word
 * has a second implementation elsewhere.
 *
 * The conventions the lines follow: the same field order in a JSON reading, the same two-space
 * indent, the same short id (the first eight characters) when a longer one would only make the line
 * longer.
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptedLayers, BUILTIN_KNOBS, createConfigNamespace, knobInForce, knobSpecs, layerValuesOf, mootOf, routeForHostOf, type ConfigLayer, type ConfigLayerName, type ConfigRouteMap, type KnobSpec } from '../config';
import { MISSING_CODE_HINT } from '../doctor';
import { readNodeTable } from '../graph';
import type { DagAddManyRow, LedgerMigrateOptions, NodeSummary } from '../ledger';
import { runMergeDriver, USAGE_SENTENCE } from '../ledgermerge/driver';
import { starterPresetStanding, type StarterPresetName } from '../presets';
import { recordPaths } from '../paths';
import { handoffFieldSheet } from '../prepare';
import { cycleDerivedState } from '../planner';
import { cycleHoldingIds, cycleWhenShelved } from '../cycles';
import { pluginAssemblyOf } from '../plugins/assembly';
import { enableKnobOf, group } from '../plugins/cells';
import { createContext } from '../plugins/context';
import { requiresOf, usable } from '../plugins/declare';
import { PLAN_PATHS_MOVED_DOOR } from '../plugins/doors';
import { resolveGuidePath } from '../plugins/guides';
import { implOf } from '../plugins/scan';
import type { PluginContext, PluginFolder } from '../plugins/types';
import { declaredKnobSpecs, guidesOf } from '../plugins/tables';
import { recordRouteSession } from '../sessions';
import type { NodeResult, NodeStatus } from '../types';
import { renderListing } from '../listing';
import type { ListingGroup } from '../listing';
import { usageError } from './argparse';
import { CORE_COMMAND_WORDS } from './core-words';
import {
  EXIT,
  messageOf,
  posix,
  pyCompact,
  pyIndented,
  pyScalar,
  readCount,
  refuse,
  run,
  short,
  splitWords,
} from './out';
import type { Superworker } from '../open';
import type { WordsIO } from './types';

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
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { error: '-o must be a JSON object' };
    }
    return { value };
  } catch (error) {
    return { error: `-o is not valid JSON: ${messageOf(error)}` };
  }
}

// ═══ cycle: one line of work ═════════════════════════════════════════════════

function createdLine(record: { id: unknown }): string {
  return `CREATED: cycle "${record.id}"`;
}

function policyLine(policy: object): string {
  return Object.entries(policy).map(([name, held]) => `${name}=${pyScalar(held)}`).join(', ');
}

/**
 * Note the caller's session as one line's route-session anchor: the words that create or first bind
 * a line ask here with the line's id. The anchor is machine-local corroboration for the
 * acceptance-review rounds — a caller that hands no session identity in (the CLI) records nothing,
 * and a failed note changes no answer (the anchor is never part of a word's own work).
 */
async function noteRouteSession(call: { readonly root: string; readonly io: WordsIO }, cycleId: string): Promise<void> {
  const session = call.io.callerSession;
  if (session === undefined || session === '') return;
  try {
    await recordRouteSession(call.root, cycleId, session);
  } catch {
    /* The anchor is corroboration: a note that could not land is not this word's failure. */
  }
}

export const cycleCreateVerb = run("cycle create", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const record = await superworker.ledger.cycles.create({
    id,
    ...(values.title === undefined ? {} : { title: values.title }),
  });
  await noteRouteSession(call, String(record.id));
  return { stdout: createdLine(record) };
});

export const cycleStartVerb = run("cycle start", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  // `--parallel off` says "leave the slot unset" (`readCount` answers nothing for it), so the chain
  // underneath answers the count: the project layer, the machine layer, then the factory.
  const parallel = values.parallel === undefined ? undefined : readCount(values.parallel);
  const record = await superworker.ledger.cycles.start({
    id,
    ...(values.title === undefined ? {} : { title: values.title }),
    nodes: values.nodes === undefined ? [] : splitWords(values.nodes),
    ...(parallel === undefined ? {} : { parallel: parallel as number }),
  });
  await noteRouteSession(call, String(record.id));
  const holding = Array.isArray(record.holding) ? record.holding : [];
  const pin = holding[0];
  const title = pin === undefined
    ? ''
    : String((await superworker.ledger.dag.get(pin.id))?.title ?? '');
  return {
    stdout:
      `${createdLine(record)}\n` +
      `STARTED: cycle "${record.id}" → ${title}` +
      (holding.length > 1 ? `  (${holding.length} node(s) pinned)` : ''),
  };
});

/** `cycle add`: color nodes into one line's subgraph — the way an `unassigned` node is taken in. */
export const cycleAddVerb = run("cycle add", async (call) => {
  const { positionals, superworker } = call;
  const [id, nodeWords] = positionals;
  const nodes = (nodeWords ?? []).filter((node) => node !== '');
  if (nodes.length === 0) {
    return refuse('cycle add names at least one node id. Nothing was changed.', EXIT.refused);
  }
  const record = await superworker.ledger.cycles.attach(String(id), nodes);
  await noteRouteSession(call, record.id);
  return {
    stdout:
      `COLORED: ${record.id} ← ${nodes.map(short).join(', ')}` +
      `  (its subgraph now holds ${Array.isArray(record.nodes) ? record.nodes.length : 0} node(s))`,
  };
});

export const cyclePauseVerb = run("cycle pause", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  await superworker.ledger.cycles.pause(id);
  return { stdout: `PAUSED: ${id} (it claims and opens nothing new; what it holds keeps settling)` };
});

export const cycleResumeVerb = run("cycle resume", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  await superworker.ledger.cycles.resume(id);
  return { stdout: `RESUMED: ${id}` };
});

export const cycleRenameVerb = run("cycle rename", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const record = await superworker.ledger.cycles.rename(id, values.title);
  return { stdout: `RENAMED: "${record.id}" → "${record.title}"` };
});

export const cycleRmVerb = run("cycle rm", async (call) => {
  const { positionals, superworker } = call;
  const ids = (positionals[0] ?? []).filter((id) => id !== '');
  if (ids.length === 0) {
    return refuse('cycle rm names at least one cycle id. Nothing was changed.', EXIT.refused);
  }
  const removed = await superworker.ledger.cycles.remove(ids);
  return {
    stdout: removed.map((record) => `REMOVED: cycle "${record.id}"`).join('\n'),
  };
});

export const cycleListVerb = run("cycle list", async (call) => {
  const { superworker, root, io } = call;
  const cycles = await superworker.ledger.cycles.list();
  if (cycles.length === 0) return { stdout: 'No cycles found.' };
  const { nodes } = await readNodeTable(recordPaths(root));
  const lines: string[] = [
    `${'ID'.padEnd(22)} ${'Title'.padEnd(34)} ${'State'.padEnd(12)} ${'Steps'.padEnd(6)} ${'Node'.padEnd(10)}`,
    '-'.repeat(88),
  ];
  for (const cycle of cycles) {
    const holding = Array.isArray(cycle.holding) ? cycle.holding : [];
    let node = holding.length === 0 ? '-' : short(holding[0]!.id);
    if (holding.length > 1) node += `+${holding.length - 1}`;
    const steps = String((cycle.path ?? []).length);
    // The machine layer answers at the home this words IO carries: the same seam every other
    // chain read of this file goes through, so a listed line's derived state cannot read a
    // stranger's home.
    const whenShelved = await cycleWhenShelved(root, { homeDir: io.homeDir, cycle: String(cycle.id) });
    const state = cycleDerivedState(cycle, nodes, whenShelved);
    lines.push(
      `${String(cycle.id).padEnd(22)} ${String(cycle.title ?? '?').padEnd(34)} ` +
        `${state.padEnd(12)} ${steps.padEnd(6)} ${node.padEnd(10)}`,
    );
  }
  return { stdout: lines.join('\n') };
});

export const cycleCurrentVerb = run("cycle current", async (call) => {
  const { superworker, root, io } = call;
  const cycles = await superworker.ledger.cycles.list();
  const { nodes } = await readNodeTable(recordPaths(root));
  const entries: Array<{ cycle: (typeof cycles)[number]; state: ReturnType<typeof cycleDerivedState> }> = [];
  for (const cycle of cycles) {
    const whenShelved = await cycleWhenShelved(root, { homeDir: io.homeDir, cycle: String(cycle.id) });
    const state = cycleDerivedState(cycle, nodes, whenShelved);
    if (state !== 'idle' && state !== 'archived') entries.push({ cycle, state });
  }
  if (entries.length === 0) return { stdout: 'No running cycles.' };
  const out: string[] = [];
  for (const { cycle, state } of entries) {
    const mark = state === 'running' ? '●' : '○';
    const policy = await superworker.ledger.cycles.policies(String(cycle.id));
    out.push(`${mark} ${cycle.id} — ${cycle.title ?? ''}  [${state}]`);
    out.push(
      `  Policy: ${policyLine(policy)}  ` +
        `Steps walked: ${(cycle.path ?? []).length}`,
    );
    const holding = Array.isArray(cycle.holding) ? cycle.holding : [];
    if (holding.length === 0) out.push('  Node: (none in hand)');
    for (const item of holding) out.push(`  Node: ${item.id}  (since ${item.since ?? '?'})`);
  }
  return { stdout: out.join('\n') };
});

export const cycleShowVerb = run("cycle show", async (call) => {
  const { positionals, superworker } = call;
  const [id, node] = positionals.map((words) => words[0]);
  const standing = await superworker.ledger.cycles.standing(id, node);
  const lines: string[] = [];
  if (standing.standing === 'holding') {
    lines.push(`cycle ${standing.cycle}: holding ${standing.node} since ${standing.since ?? '?'}`);
  } else if (standing.standing === 'walked' && standing.step !== undefined) {
    lines.push(
      `cycle ${standing.cycle}: walked ${standing.node} → ${standing.step.result} ` +
        `(${standing.step.started_at} .. ${standing.step.ended_at})`,
    );
  } else {
    lines.push(`cycle ${standing.cycle}: nothing about ${standing.node} (not in hand, not in the path)`);
  }
  if (standing.signal === null) {
    lines.push('  signal: (none)');
  } else {
    lines.push(`  signal: ${standing.signal.status}  ${standing.signal.summary}`);
    if (standing.signal.outputs !== null && Object.keys(standing.signal.outputs).length > 0) {
      lines.push(`  outputs: ${pyCompact(standing.signal.outputs)}`);
    }
  }
  return { stdout: lines.join('\n') };
});

/**
 * `hold`: the claim step. The nodes are the operand and the line is where they are held — without
 * `--cycle` the single active line is taken. The words are written in one record, so a batch lands
 * whole or not at all, and the answer is the line's hand after the write: the head as `CURRENT_NODE`
 * (the cell a dispatch would send first) and the rest as `HOLDING`.
 */
export const holdVerb = run("hold", async (call) => {
  const { values, positionals, superworker } = call;
  const nodes = (positionals[0] ?? []).filter((node) => node !== '');
  if (nodes.length === 0) {
    return refuse('hold names at least one node. Nothing was changed.', EXIT.refused);
  }
  let cycleId: string | undefined = values.cycle;
  if (cycleId === undefined) {
    const line = await superworker.ledger.cycles.current();
    if (line === null) {
      return refuse(
        `hold needs the line to put ${nodes.map(short).join(', ')} in hand, and no cycle is currently running. ` +
          'Name one with `--cycle <id>`, or read them with `cycle list`.',
        EXIT.refused,
      );
    }
    cycleId = String(line.id);
  }
  const record = await superworker.ledger.cycles.hold(cycleId, nodes);
  await noteRouteSession(call, cycleId);
  const holding = Array.isArray(record.holding) ? record.holding : [];
  const lines = holding.map((item, index) =>
    `${index === 0 ? 'CURRENT_NODE' : 'HOLDING   '}: ${cycleId} → ${item.id}`,
  );
  return { stdout: lines.join('\n') };
});

export const cycleCloseVerb = run("cycle close", async (call) => {
  const { values, positionals, superworker } = call;
  const [id, node] = positionals.map((words) => words[0]);
  const record = await superworker.ledger.cycles.close(id, { node, result: values.result });
  return {
    stdout: `NODE_CLOSED: ${id} → ${node} ${values.result} (path is now ${(record.path ?? []).length} step(s))`,
  };
});

/** `cycle retry`: the old ticket is taken down; with `--drop`, the claim too. */
export const cycleRetryVerb = run("cycle retry", async (call) => {
  const { values, positionals, superworker } = call;
  const [id, node] = positionals.map((words) => words[0]);
  await superworker.ledger.cycles.retry(id, node, {
    ...(values.drop === true ? { drop: true } : {}),
    ...(values.summary === undefined ? {} : { summary: values.summary }),
  });
  const ticket = superworker.locations.signal(String(id), String(node));
  return {
    stdout:
      values.drop === true
        ? `Signal dropped (no ticket left): ${ticket}`
        : `Signal cleared and rewritten as pending: ${ticket}`,
  };
});

/** `cycle preflight [id] [--json]`: read-only check of unfinished nodes by effective host. */
export const cyclePreflightVerb = run("cycle preflight", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0);
  const report = await superworker.conductor.preflight({
    ...(id === undefined || id === '' ? {} : { cycle: id }),
  });
  if (values.json === true) {
    return {
      ...(report.ok ? {} : { code: EXIT.refused }),
      stdout: pyIndented(report),
    };
  }
  const lines: string[] = [`PREFLIGHT: ${report.cycle} [${report.status}]`];
  if (report.hosts.length === 0) {
    lines.push('  (no unfinished nodes in this cycle)');
  }
  for (const host of report.hosts) {
    lines.push(`  host ${host.host} (${host.nodes.length} unfinished node(s)):`);
    for (const check of host.checks) {
      lines.push(`    [${check.severity}] ${check.check}: ${check.summary}`);
      if (check.remediation !== undefined && check.remediation !== '') {
        lines.push(`      -> ${check.remediation}`);
      }
    }
  }
  return {
    ...(report.ok ? {} : { code: EXIT.refused }),
    stdout: lines.join('\n'),
  };
});

// ═══ dag: the graph ══════════════════════════════════════════════════════════

/**
 * The one reading of a row file: the file resolved by the caller (against the project root), its bytes
 * parsed as the JSON array of rows a batch takes. The two batch words (`dag add --from-file` and
 * `dag split --from-file`) both come through here, so the three refusals — unreadable, invalid JSON,
 * not an array — are one set of sentences, and a row's own shape is judged once, by the engine.
 */
async function batchRowsFrom(
  file: string,
): Promise<{ rows: DagAddManyRow[] } | { refusal: ReturnType<typeof refuse> }> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    return { refusal: refuse(`--from-file ${file} could not be read (${messageOf(error)})`) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { refusal: refuse(`--from-file ${file} is not valid JSON (${messageOf(error)})`) };
  }
  if (!Array.isArray(parsed)) {
    return {
      refusal: refuse(`--from-file ${file} must hold a JSON array of rows (one object per node)`),
    };
  }
  return { rows: parsed as DagAddManyRow[] };
}

/**
 * The receipt one freshly created node prints: its id (and the row's `ref`, when it carried one), then
 * the directory its requirements go in. `dag add` and `dag split` both spell their batch this way, so
 * the two lines live here and each word adds only its own.
 */
async function nodeReceiptLines(
  superworker: Superworker,
  node: { readonly id: string; readonly ref?: string },
): Promise<string[]> {
  const specPath = await superworker.ledger.dag.specPath(node.id);
  return [
    node.ref === undefined ? `Node created: ${node.id}` : `Node created: ${node.id}  (ref ${node.ref})`,
    `Node dir: ${posix(dirname(specPath))}`,
  ];
}

/**
 * `dag add`: one node from a title, or a whole batch from a file. The file form is the same graph
 * write for every row: each row prints its id (and its `ref`, when it carried one) and the node
 * directory the requirements go in. `--cycle` colors into a line: a single node at birth (two serial
 * writes, a refused coloring leaving the node on the graph), or the whole batch (one lock, the graph
 * first; a line that is not on the account refuses the batch with not one byte written).
 */
export const dagAddVerb = run("dag add", async (call) => {
  const { values, positionals, superworker, root } = call;
  const titleWords = positionals[0] ?? [];
  const title = titleWords[0] ?? '';
  if (values.from_file === undefined && titleWords.length === 0) {
    // The title cell is optional on the row because the file form carries the titles instead: a call
    // with neither is refused with the sentence a required missing cell would answer with.
    return { code: 2, stderr: usageError(call.spec, 'the following arguments are required: title') };
  }
  if (values.from_file !== undefined) {
    if (titleWords.length > 0) return refuse('give either a title or --from-file', 2);
    // A batch carries the rows' own fields: a per-node option alongside it has nothing to shape. The one
    // exception is `--cycle`, which is not a row cell but the line the whole batch is born into — one
    // batch names one line, exactly as one `add` names one line.
    const alongside = ['mode', 'weight', 'depends_on']
      .filter((cell) => values[cell] !== undefined)
      .map((cell) => `--${cell.replace(/_/gu, '-')}`);
    if (alongside.length > 0) {
      return refuse(
        `--from-file takes the rows' own fields; drop ${alongside.join(', ')} (the rows carry them)`,
        2,
      );
    }
    const file = resolve(root, String(values.from_file));
    const read = await batchRowsFrom(file);
    if ('refusal' in read) return read.refusal;
    const cycle =
      values.cycle === undefined || values.cycle === '' ? undefined : String(values.cycle);
    const added = await superworker.ledger.dag.addMany(
      read.rows,
      cycle === undefined ? {} : { cycle },
    );
    const lines: string[] = [];
    if (cycle !== undefined) lines.push(`Colored into cycle: ${cycle}  (${added.length} node(s))`);
    for (const node of added) lines.push(...(await nodeReceiptLines(superworker, node)));
    return { stdout: lines.join('\n') };
  }
  const node = await superworker.ledger.dag.add({
    title,
    ...(values.mode === undefined ? {} : { mode: values.mode }),
    ...(values.weight === undefined ? {} : { weight: values.weight }),
    ...(values.depends_on === undefined ? {} : { depends_on: splitWords(values.depends_on) }),
  });
  // `--cycle` colors the fresh node into a line's subgraph right at birth: explicit ownership from
  // the first byte. The two writes are the graph's and the line's, in that order — a coloring that
  // is refused (the line does not exist, or the exclusivity gate) leaves the node on the graph,
  // plainly `unassigned`, to be taken in later with `cycle add`.
  let colored: string | undefined;
  if (values.cycle !== undefined && values.cycle !== '') {
    const line = await superworker.ledger.cycles.attach(String(values.cycle), node.id);
    colored = String(line.id);
  }
  const specPath = await superworker.ledger.dag.specPath(node.id);
  return {
    stdout:
      `Node created: ${node.id}${colored !== undefined ? `  (cycle ${colored})` : ''}\n` +
      `Node dir: ${posix(dirname(specPath))}`,
  };
});

/**
 * `dag split`: replace one not-yet-started node with a subgraph read from a row file — the same rows
 * `dag add --from-file` takes. A refused target (delivered, held, or already walked) is the engine's
 * own sentence, and not one byte moves.
 */
export const dagSplitVerb = run("dag split", async (call) => {
  const { values, superworker, root } = call;
  const id = call.at(0)!;
  if (values.from_file === undefined) {
    return refuse(
      'dag split takes the replacement subgraph from a file: ' +
        '`dag split <node-id> --from-file <subgraph.json>` (a JSON array of rows, one object per node)',
      EXIT.refused,
    );
  }
  const read = await batchRowsFrom(resolve(root, String(values.from_file)));
  if ('refusal' in read) return read.refusal;
  const split = await superworker.ledger.dag.split(id, read.rows);
  const lines: string[] = [
    `Replaced: ${split.replaced}  (${split.replaced_title})  →  ${split.nodes.length} node(s)`,
  ];
  for (const node of split.nodes) lines.push(...(await nodeReceiptLines(superworker, node)));
  lines.push(
    split.upstream.length === 0
      ? 'Inherited upstream: none'
      : `Inherited upstream: ${split.upstream.length} node(s) → ${split.entries.length} entry node(s)`,
  );
  lines.push(
    split.downstream.length === 0
      ? 'Took over downstream: none'
      : `Took over downstream: ${split.downstream.length} node(s) → ${split.exits.length} exit node(s)`,
  );
  for (const cycle of split.cycles) lines.push(`Cycle ${cycle} colors the batch in instead`);
  return { stdout: lines.join('\n') };
});

export const dagRmVerb = run("dag rm", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  await superworker.ledger.dag.remove(id, { ...(values.force === true ? { force: true } : {}) });
  return { stdout: `Removed ${id}` };
});

export const dagUpdateVerb = run("dag update", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const patch: Record<string, unknown> = {};
  if (values.title !== undefined) patch.title = values.title;
  if (values.mode !== undefined) patch.mode = values.mode;
  if (values.weight !== undefined) patch.weight = values.weight;
  if (Object.keys(patch).length === 0) {
    return refuse(
      'No changes: provide --title, --mode and/or --weight',
      EXIT.refused,
    );
  }
  await superworker.ledger.dag.update(id, patch);
  return { stdout: `Updated ${short(id)}` };
});

/**
 * `dag depend` / `dag undepend`: the edge edits. `--on` takes a comma-separated list: the whole list
 * is one batch and one graph write, so a missing id refuses every edge of it. A single edge stays
 * silent; a list answers with a receipt, since one write otherwise has nothing to confirm it landed.
 */
export const dagDependVerb = run("dag depend", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const deps = splitWords(values.on);
  if (deps.length === 0) {
    return refuse('dag depend needs --on with at least one dependency id: `--on a,b,c`', EXIT.refused);
  }
  await superworker.ledger.dag.link(id, deps);
  if (deps.length === 1) return {};
  return { stdout: `Linked ${short(id)} → ${deps.length} dependencies: ${deps.map(short).join(', ')}` };
});

export const dagUndependVerb = run("dag undepend", async (call) => {
  const { values, positionals, superworker } = call;
  const id = call.at(0)!;
  const [dep] = (positionals[1] ?? []);
  const dependency = dep ?? values.from;
  if (dependency === undefined) {
    return refuse('specify dependency to remove via positional arg or --from', EXIT.refused);
  }
  await superworker.ledger.dag.unlink(id, dependency);
  return { stdout: `UNLINKED: ${short(id)} → ${short(dependency)}` };
});

export const dagStatusVerb = run("dag status", async (call) => {
  const { positionals, superworker } = call;
  const [id, status] = positionals.map((words) => words[0]);
  await superworker.ledger.dag.setStatus(id, status as NodeStatus);
  return { stdout: `STATUS: ${short(id)} → ${status}` };
});

export const dagApproveVerb = run("dag approve", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const node = await superworker.ledger.dag.approve(id, values.at);
  return { stdout: `APPROVED: ${id} at ${node.approved_at ?? values.at}` };
});

export const dagReviveVerb = run("dag revive", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  const node = await superworker.ledger.dag.revive(id);
  return { stdout: `REVIVED: ${node.title ?? ''} -> todo` };
});

/**
 * `dag list`: one line per node under a status heading, the shape `issue list` answers with too
 * (`src/listing.ts`). The default listing keeps `completed` rows back here rather than by the
 * engine's own status filter — completed nodes are history that would pour into the caller's
 * context, and filtering here lets `--limit` count the rows this line shows; the hidden count is one
 * sentence on stderr, never on stdout.
 *
 * A row is the eight-character id a verb takes, the title, and whatever changes what a reader would
 * do with it: `unassigned` (no line owns this work), `in flight` (a line holds it and its session is
 * out), `light` / `manual` / `checkpoint` (a non-default weight or mode). Those cells are the
 * exception and stay sparse, so the common row is two cells. `--verbose` is the other answer
 * entirely: the full structured rows, dependencies included, for a caller that means to compute.
 */
export const dagListVerb = run("dag list", async (call) => {
  const { values, superworker } = call;
  const statuses: NodeStatus[] | undefined =
    values.status === undefined || values.status.length === 0 ? undefined : values.status;
  const unfinished = statuses === undefined && values.all !== true;
  const limit = values.limit === undefined ? 0 : Number(values.limit);
  const filter: Record<string, unknown> = {};
  if (values.ready === true) filter.ready = true;
  if (statuses !== undefined) filter.status = statuses;
  if (!unfinished) filter.limit = limit;
  const listed = await superworker.ledger.dag.list(filter);
  const shown = unfinished ? listed.filter((row) => row.status !== 'completed') : listed;
  const rows = unfinished && limit > 0 ? shown.slice(0, limit) : shown;
  const stdout = values.verbose === true
    ? pyCompact(await verboseList(superworker, rows))
    : thinListing(rows, await heldNodeIds(superworker), unfinished);
  const hidden = listed.length - shown.length;
  return hidden > 0 ? { stdout, stderr: hiddenNote(hidden) } : { stdout };
});

/**
 * The thin listing, or one sentence when it has no row to show: a caller that asked what is on the
 * graph must not be left with an empty answer it cannot tell from a command that said nothing at
 * all. The sentence names which view came back empty, because `--all` on a graph with nothing on it
 * and the default view on a graph whose work is all delivered are two different facts.
 */
function thinListing(
  rows: readonly NodeSummary[],
  held: ReadonlySet<string>,
  unfinished: boolean,
): string {
  const listing = renderListing(dagGroups(rows, held));
  if (listing !== '') return listing;
  return unfinished ? 'No unfinished nodes.' : 'No nodes.';
}

/**
 * The graph as the thin listing: one block per status the rows carry, `todo` first (the state a
 * reader acts on), then `shelved`, then `completed` when `--all` put the history back. The order
 * inside a block is the one the engine answered with — urgency × importance, or whatever filter the
 * caller named — so the grouping never reorders the ranking, it only puts a heading over the rows
 * that already stood together.
 */
function dagGroups(rows: readonly NodeSummary[], held: ReadonlySet<string>): ListingGroup[] {
  const groups = new Map<string, ListingGroup['rows'][number][]>();
  for (const row of rows) {
    const bucket = groups.get(row.status) ?? [];
    bucket.push([short(row.id), row.title, ...nodeMarks(row, held)]);
    groups.set(row.status, bucket);
  }
  const order = ['todo', 'shelved', 'completed'];
  return order.map((status) => ({
    header: status,
    rows: groups.get(status) ?? [],
  }));
}

/**
 * The cells a thin row carries beside its id and title: the sparse marks, in one fixed order. Each
 * is its own cell — a mark is one word a reader scans for, not a sentence glued onto the row.
 */
function nodeMarks(row: NodeSummary, held: ReadonlySet<string>): string[] {
  const marks: string[] = [];
  if (row.unassigned === true) marks.push('unassigned');
  if (held.has(row.id)) marks.push('in flight');
  if (row.weight === 'light') marks.push('light');
  if (row.mode !== 'auto') marks.push(row.mode);
  return marks;
}

/**
 * The nodes some line holds right now — the claim, read through the line layer's own reader. The
 * listing prints it because a node's persisted status cannot say it: a claimed node is still `todo`
 * on the graph, and "is somebody already on this" is the one thing a reader must not get wrong.
 */
async function heldNodeIds(superworker: Superworker): Promise<ReadonlySet<string>> {
  const cycles = await superworker.ledger.cycles.list();
  const out = new Set<string>();
  for (const record of cycles) {
    for (const id of cycleHoldingIds(record)) out.add(id);
  }
  return out;
}

function hiddenNote(hidden: number): string {
  return `(${hidden} completed node(s) hidden; pass --all or --status completed, or run dag search, to see them)`;
}

async function verboseList(superworker: Superworker, rows: readonly unknown[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const row of rows) {
    const one = row as { id: string };
    const info = await superworker.ledger.dag.info(one.id, { verbose: true });
    out.push({
      ...one,
      deps: info.depends_on.map((edge) => edge.id),
      dependents: info.depended_by.map((edge) => edge.id),
    });
  }
  return out;
}

export const dagInfoVerb = run("dag info", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const info = await superworker.ledger.dag.info(id, { ...(values.verbose === true ? { verbose: true } : {}) });
  return { stdout: pyCompact(info) };
});

export const dagContextVerb = run("dag context", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  return { stdout: pyCompact(await superworker.ledger.dag.context(id)) };
});

export const dagSearchVerb = run("dag search", async (call) => {
  const { values, superworker } = call;
  const query = call.at(0)!;
  const hits = await superworker.ledger.dag.search(query, {
    ...(values.limit === undefined ? {} : { limit: Number(values.limit) }),
    ...(values.active_only === true ? { activeOnly: true } : {}),
    ...(values.verbose === true ? { verbose: true } : {}),
  });
  return { stdout: pyCompact(hits) };
});

export const dagOpenVerb = run("dag open", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  return { stdout: posix(await superworker.ledger.dag.specPath(id)) };
});

export const dagValidateVerb = run("dag validate", async (call) => {
  const { superworker } = call;
  const report = await superworker.ledger.dag.validate();
  const lines: string[] = [];
  // The grouping reads the report's own `kind` field, never the sentence: the wording is display
  // only (`text`), so a reworded problem still lands in the check it failed.
  const cycleLines = report.problems.filter((problem) => problem.kind === 'no_cycles');
  const danglingLines = report.problems.filter((problem) => problem.kind === 'no_dangling');
  const otherLines = report.problems.filter(
    (problem) => problem.kind !== 'no_cycles' && problem.kind !== 'no_dangling',
  );
  if (cycleLines.length === 0) lines.push(`PASS  check=no_cycles  nodes=${report.total}`);
  else lines.push(...cycleLines.map((problem) => problem.text));
  if (danglingLines.length === 0) lines.push('PASS  check=no_dangling');
  else lines.push(...danglingLines.map((problem) => problem.text));
  lines.push(...otherLines.map((problem) => problem.text));
  lines.push(`Total nodes: ${report.total}`);
  for (const [status, count] of Object.entries(report.status_counts).sort(([a], [b]) => (a < b ? -1 : 1))) {
    lines.push(`  ${status}: ${count}`);
  }
  return { stdout: lines.join('\n'), ...(report.ok ? {} : { code: 1 }) };
});

export const dagHelpVerb = run('dag help', async (call) => {
  return { stdout: call.helpText(call.specOf(call.groupFor('dag')!)) };
});

// ═══ config: one chain ═══════════════════════════════════════════════════════

function layerLabel(source: unknown, cycle: unknown, node: unknown): string {
  if (source === 'cycle') return `cycle ${typeof cycle === 'string' ? cycle : (cycle as { id?: unknown } | undefined)?.id ?? '?'}`;
  if (source === 'node') return `node ${short(node ?? '?')}`;
  if (source === 'builtin') return 'factory default';
  if (source === 'project') return 'project .superworker/config.json';
  if (source === 'global') return 'global ~/.superworker/config.json';
  return String(source);
}

/**
 * Where a reading's value came from, as prose: one layer for a scalar, and **one layer per host** for a
 * host-keyed cell.
 *
 * A cell keyed by host is several statements that can come from several layers at once — a line stating
 * its own harness's route while the project keeps the other harness's — so one layer word cannot answer
 * for it. Printing the narrowest layer alone (what this used to do) is not a summary but a false claim:
 * it credited the line with a route the project wrote.
 */
function sourceText(
  reading: { source: unknown; sources?: Readonly<Record<string, unknown>> } | undefined,
  cycle: unknown,
  node: unknown,
): string {
  const sources = reading?.sources;
  if (sources === undefined) return layerLabel(reading?.source ?? 'builtin', cycle, node);
  const hosts = Object.entries(sources);
  if (hosts.length === 0) return layerLabel(reading?.source ?? 'builtin', cycle, node);
  return hosts
    .map(([host, source]) => `${host} from ${layerLabel(source, cycle, node)}`)
    .join(', ');
}

/**
 * One reading as a printable word. A `routes` value is a host-keyed map, printed one host per line so
 * a reader can see whose word is whose: the map's meaning is exactly that the entries are not
 * interchangeable, and a one-line collapse would hide it.
 */
const shownValue = (value: unknown): string => {
  if (value === null || value === undefined) return '-';
  /* A `routes` cell is a host-keyed map, and it prints as compact JSON rather than a flattened
   * sentence: the map's meaning is that its entries are not interchangeable, and a one-line collapse
   * would hide exactly that. Every other value keeps the plain scalar spelling. */
  if (typeof value === 'object' && !Array.isArray(value)) return pyCompact(value);
  return pyScalar(value);
};

/**
 * A whole route map spelled as JSON on the command line, moved into the map it stands for; `null`
 * when the word is not one.
 *
 * One host's route is also a legal word and may contain slashes and spaces, so the test is narrow on
 * purpose: only text that starts with `{` and parses to an object of non-empty string routes is a
 * map. Everything else is one host's route, which is what `--host` names. This is the road a caller
 * takes when it already holds a whole map — the shape `config get model` prints without `--host`.
 */
function routeMapText(raw: string): ConfigRouteMap | null {
  const text = raw.trim();
  if (!text.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out: Record<string, string> = {};
  for (const [host, route] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof route !== 'string' || route.trim().length === 0) return null;
    if (host.trim().length === 0) return null;
    out[host] = route;
  }
  return Object.keys(out).length === 0 ? null : out;
}

function targetLayer(values: Record<string, any>): { layer: string; at: ConfigLayer } {
  if (values.global === true) return { layer: 'global', at: { global: true } };
  if (values.cycle !== undefined) return { layer: 'cycle', at: { cycle: values.cycle } };
  if (values.node !== undefined) return { layer: 'node', at: { node: values.node } };
  return { layer: 'project', at: { project: true } };
}

/** The layer cells a read names: `undefined` reads the two wide layers, `--global` the machine layer alone. */
function readLayerOf(values: Record<string, any>): ConfigLayer | undefined {
  if (values.global === true) return { global: true };
  const at: Record<string, string> = {
    ...(values.cycle === undefined ? {} : { cycle: values.cycle }),
    ...(values.node === undefined ? {} : { node: values.node }),
  };
  return Object.keys(at).length === 0 ? undefined : (at as ConfigLayer);
}

/**
 * One reading as the lines a `config describe` entry carries: the value and where it came from.
 *
 * A scalar is one line, spelled as it always was. A host-keyed cell is one line per host, because that
 * is how many statements it holds and each of them can come from a different layer — a single line
 * could only show one of them, and either choice would be a claim the record does not make. The hosts
 * are aligned so the reader compares the routes rather than hunting for where each one starts.
 */
function valueLines(
  reading: { value: unknown; source: unknown; sources?: Readonly<Record<string, unknown>> } | undefined,
  cycle: unknown,
  node: unknown,
): string[] {
  const value = reading?.value;
  const sources = reading?.sources;
  if (sources === undefined || value === null || typeof value !== 'object') {
    return [`  value: ${shownValue(value ?? null)} (from ${layerLabel(reading?.source ?? 'builtin', cycle, node)})`];
  }
  const hosts = Object.entries(value as Record<string, unknown>);
  const width = hosts.reduce((wide, [host]) => Math.max(wide, host.length), 0);
  return hosts.map(([host, route], index) => {
    const lead = index === 0 ? '  value: ' : '         ';
    const layer = layerLabel(sources[host] ?? reading?.source ?? 'builtin', cycle, node);
    return `${lead}${host.padEnd(width)} = ${pyScalar(route)} (from ${layer})`;
  });
}

/**
 * One reading as the table spells it: `{"value": …, "source": …}`.
 *
 * `source` is spelled in the value's own shape, which is the one rule this output follows — a scalar
 * cell is one statement and answers one layer word; a host-keyed cell is several statements that can
 * come from several layers at once, so it answers one layer word per host, keyed exactly like the value
 * beside it. Nothing here has a second spelling for a table: a knob added by a plugin, a value kind
 * added by the engine, both land in this shape without an edit.
 *
 * A layer is spelled as the layer's own name — `project`, `cycle`, `global`, `node`, `builtin` — never
 * as a path or a sentence: this output has readers that parse it, and a layer word a reader has to
 * un-spell is a second vocabulary between the two halves of the product.
 */
function readingCell(reading: { value: unknown; source: string; sources?: Readonly<Record<string, string>> }): Record<string, unknown> {
  return reading.sources === undefined
    ? { value: reading.value, source: reading.source }
    : { value: reading.value, source: reading.sources };
}

export const configListVerb = run("config list", async (call) => {
  const { values, superworker } = call;
  const at = readLayerOf(values);
  const readings = await superworker.config.list(at);
  /* One JSON document, keys in the engine's own order. It is spelled with one key per line because a
   * person reads it too: JSON allows the newlines, a parser does not care, and the alternative — every
   * knob's value on one line — is unreadable exactly for the knobs that carry the most (a route map). */
  const cells = Object.entries(readings).map(([key, reading]) =>
    `  ${JSON.stringify(key)}: ${pyCompact(readingCell(reading))}`,
  );
  return { stdout: cells.length === 0 ? '{}' : `{\n${cells.join(',\n')}\n}` };
});

/**
 * Refuse `--host` on a knob that is not keyed by host.
 *
 * `--host` names one host's entry, and only a `routes` cell has entries to name. Left unrefused on
 * any other knob, the flag turns a true answer into a false one: `config get max_agents --host dsh`
 * printed the dash that means "nobody stated a value", a scalar `set` wrote as if the flag were not
 * there, and a scalar `unset` took the whole entry off while the caller asked for one host's. The
 * three verbs refuse it the way `config set model '<map>' --host x` refuses two spellings that would
 * fight: the flag has nothing to say here, and saying so is cheaper than answering a question the
 * record cannot answer.
 */
function refuseHostOnScalar(key: string, kind: string | undefined, values: Record<string, any>, verb: string): void {
  if (typeof values.host !== 'string' || values.host === '') return;
  if (kind === undefined || kind === 'routes') return;
  throw new Error(
    `config ${verb} ${key} took --host ${values.host}, but ${key} is not keyed by host: only \`model\` is. ` +
      'A scalar setting is one value, the same for every host. Drop --host.',
  );
}

export const configGetVerb = run("config get", async (call) => {
  const { values, io, superworker, root } = call;
  const key = call.at(0)!;
  const reading = await superworker.config.get(key, readLayerOf(values));
  /* A host-keyed knob answers for one host: with `--host` the route that host would open on, which is
   * the question a caller really has ("what will this cost me over there?"). Without it the map is
   * printed whole, because a route in the abstract says nothing about whose it is. */
  if (typeof values.host === 'string' && values.host !== '') {
    refuseHostOnScalar(key, await knobKindOf(root, io, key), values, 'get');
    const route = routeForHostOf(reading.value, values.host, io.drivingHost);
    return { stdout: route === undefined ? '-' : route };
  }
  return { stdout: shownValue(reading.value) };
});

/**
 * One knob's kind, read off the merged table the settings chain itself uses (the built-ins plus the
 * declarations of the plugins this project really loads — the same two halves `config describe`
 * folds). A name the table does not own answers `undefined`, and the write goes ahead to meet the
 * chain's own refusal: this reader tells the two *shapes* of write apart, it does not pre-judge a key.
 */
async function knobKindOf(
  root: string,
  io: { readonly pluginsDir?: string | undefined; readonly disabledPlugins?: readonly string[] | undefined },
  key: string,
): Promise<string | undefined> {
  const folders = await pluginAssemblyOf(root, io.pluginsDir, undefined, io.disabledPlugins).folders();
  const specs = knobSpecs(declaredKnobSpecs(folders));
  return Object.hasOwn(specs, key) ? specs[key]!.kind : undefined;
}

export const configSetVerb = run("config set", async (call) => {
  const { values, positionals, io, superworker, root } = call;
  const [key, raw] = positionals.map((words) => words[0]);
  const target = targetLayer(values);
  /* A `routes` knob is a map of host to route, so one write states one host's entry: the named host,
   * or the harness running this command. The other hosts' entries are kept — the map is read, one key
   * laid on, and written back — so two calls (one per host) build the whole map without either
   * overwriting the other. */
  const host = typeof values.host === 'string' && values.host !== '' ? values.host : io.drivingHost;
  const kind = await knobKindOf(root, io, key);
  refuseHostOnScalar(key, kind, values, 'set');
  if (kind === 'routes') {
    /* The value may arrive two ways, and they mean the same thing:
     *
     * - one host's route — `config set model zhipu/glm-5.3-flash --host dsh` — laid onto the map the
     *   layer already states;
     * - a whole map as JSON — `{"dsh":"a/b","antigravity":"hydrogen"}` — for a caller that holds the
     *   map already (the shape `config get model` prints, and the road a hand edit takes).
     *
     * The read is the *layer's own* cell (`layerValuesOf`), never the chain's reading: taking the chain
     * here would copy the project's whole map onto the line, and the line would stop following a
     * project whose routes change later. */
    const whole = routeMapText(raw);
    if (whole !== null) {
      /* A map already names its hosts, so an explicitly named `--host` has nothing left to say and the
       * two spellings would fight. The resolved default is not that: it is this harness standing in
       * for an absent flag, and it never overrides a map that says more than the flag could. */
      const namedHost = typeof values.host === 'string' && values.host !== '' ? values.host : '';
      if (namedHost !== '') {
        throw new Error(
          `config set ${key} took a whole map and --host ${namedHost} together: a map already names its ` +
            'hosts, so the flag has nothing left to say. Drop one of the two.',
        );
      }
      await superworker.config.set(key, whole, target.at);
      const reading = await superworker.config.get(key, target.at);
      return {
        stdout:
          `CONFIG: ${key} = ${shownValue(whole)} (written to ${layerLabel(target.layer, values.cycle, values.node)})\n` +
          `CONFIG: effective ${key} = ${shownValue(reading.value)} (from ${sourceText(reading, values.cycle, values.node)})`,
      };
    }
    if (host === undefined || host === '') {
      throw new Error(
        `config set ${key} needs the host this route belongs to: pass --host <name> ` +
          '(a route is a word only the host that serves it can read, so one value cannot stand for every host)',
      );
    }
    const held = (await layerValuesOf(root, target.at, { homeDir: io.homeDir }))[key];
    const map: Record<string, string> = {};
    if (held !== null && held !== undefined && typeof held === 'object' && !Array.isArray(held)) {
      for (const [name, route] of Object.entries(held as Record<string, unknown>)) {
        if (typeof route === 'string') map[name] = route;
      }
    }
    await superworker.config.set(key, { ...map, [host]: raw }, target.at);
    const reading = await superworker.config.get(key, target.at);
    return {
      stdout:
        `CONFIG: ${key}[${host}] = ${pyScalar(raw)} (written to ${layerLabel(target.layer, values.cycle, values.node)})\n` +
        `CONFIG: effective ${key} = ${shownValue(reading.value)} (from ${sourceText(reading, values.cycle, values.node)})`,
    };
  }
  // The word travels to the gate exactly as typed: the gate parses it by the knob's kind, which is
  // where a switch's two strings `on` / `off` belong. The first line prints that same word, so
  // `max_agents 1_000` reads back as typed while the effective cell shows the parsed 1000.
  await superworker.config.set(key, raw, target.at);
  const reading = await superworker.config.get(key, target.at);
  return {
    stdout:
      `CONFIG: ${key} = ${pyScalar(raw)} (written to ${layerLabel(target.layer, values.cycle, values.node)})\n` +
      `CONFIG: effective ${key} = ${shownValue(reading.value)} (from ${sourceText(reading, values.cycle, values.node)})`,
  };
});

export const configUnsetVerb = run("config unset", async (call) => {
  const { values, io, superworker, root } = call;
  const key = call.at(0)!;
  const target = targetLayer(values);
  /* A host-keyed knob is taken off one host at a time when `--host` names one: dropping the *whole*
   * cell would erase the other hosts' routes as well, and a reader clearing one harness's model would
   * silently unroute the rest. The layer's own cell is read and rewritten with that one entry gone;
   * with no `--host` (and nothing but this harness standing in, which is not a statement) the whole
   * cell goes, which is what "take this setting off this layer" means for a cell that names no host. */
  const namedHost = typeof values.host === 'string' && values.host !== '' ? values.host : '';
  const kind = namedHost === '' ? undefined : await knobKindOf(root, io, key);
  if (namedHost !== '') refuseHostOnScalar(key, kind, values, 'unset');
  if (namedHost !== '' && kind === 'routes') {
    const held = (await layerValuesOf(root, target.at, { homeDir: io.homeDir }))[key];
    if (held !== null && held !== undefined && typeof held === 'object' && !Array.isArray(held)) {
      const kept: Record<string, string> = {};
      for (const [name, route] of Object.entries(held as Record<string, unknown>)) {
        if (name !== namedHost && typeof route === 'string') kept[name] = route;
      }
      /* The last host's entry going leaves an empty cell, and an empty map is a hand edit with no
       * meaning to honour (`parseRouteMap` refuses `{}`) — so the cell itself comes off the layer. */
      if (Object.keys(kept).length === 0) await superworker.config.unset(key, target.at);
      else await superworker.config.set(key, kept, target.at);
      const after = await superworker.config.get(key, target.at);
      return {
        stdout:
          `CONFIG: ${key}[${namedHost}] dropped from ${layerLabel(target.layer, values.cycle, values.node)}\n` +
          `CONFIG: effective ${key} = ${shownValue(after.value)} (from ${sourceText(after, values.cycle, values.node)})`,
      };
    }
  }
  await superworker.config.unset(key, target.at);
  const reading = await superworker.config.get(key, target.at);
  return {
    stdout:
      `CONFIG: ${key} override dropped from ${layerLabel(target.layer, values.cycle, values.node)}\n` +
      `CONFIG: effective ${key} = ${shownValue(reading.value)} (from ${sourceText(reading, values.cycle, values.node)})`,
  };
});


// ── config describe: one scope's knobs in force, and the guides that hold ────

/** One knob's kind and legal values, spelled the way the doctor's listing does (`switch: on / off`). */
function kindText(spec: KnobSpec): string {
  return spec.values !== undefined && spec.values.length > 0
    ? `${spec.kind}: ${spec.values.join(' / ')}`
    : spec.kind;
}

/**
 * One knob's factory default as the line spells it: a per-project default (the worktree mode) is
 * worked out at the root being read, because that is what the factory promise is — and `None` is
 * the plugin door's "no factory value at all".
 */
function defaultText(spec: KnobSpec, root: string): string {
  return pyScalar(typeof spec.default === 'function' ? spec.default(root) : spec.default);
}

/**
 * `config describe [key ...] [--cycle <id>] [--node <id>] [--global] [--all] [--verbose]`: one
 * scope's knobs in force, and the guides that hold here.
 *
 * The listing walks the same merged table and the same chain reading `config list` answers from. What
 * it adds is the zero-leak default: a knob whose declaring plugin is silently dormant this round stays
 * out of the default listing — a host-disabled plugin's knobs (the scan does not load the folder, so
 * they never reach the table), a plugin whose `requires` ancestor is missing, broken or off stays out
 * with its siblings, a plugin whose own switch reads off hides everything but the switch itself, and
 * the engine's `on_review_limit` reads as moot while `node_review_rounds = 0`. The top switch itself
 * (`code`, `node_review_rounds`, `worktree_mode`) stays listed whatever it reads: turning a kit off is
 * a fact a reader must still be able to see and name. Naming keys answers exactly those; a named key
 * that is dormant prints marked `(inactive: ...)`, and `--all` lists every known knob that way. A
 * host-disabled plugin's knobs are known but dormant: the default listing keeps them out entirely,
 * while naming one — or asking `--all` — answers its facts with the mark and a reason naming the
 * disabled plugin, visible only on purpose, never poured into a reader's context unasked.
 *
 * **Two depths.** A knob's own sentence — what the setting means — is the half a caller asking for a
 * value already has: the skill that dispatched the read carries the meaning of the settings it reads.
 * So the default answer prints the facts (kind, vocabulary, factory default, accepted layers, the value
 * in force and its source) and leaves the sentence out; `--verbose` adds it back, for a person reading
 * the page or an agent that really is exploring a setting for the first time. The cheap answer is the
 * default because the cheap answer is what a repeated read pays for, and a missing flag may never cost
 * a reader more than it saves.
 *
 * The `guides:` block at the end names the absolute paths of the documents the installed plugins
 * declare and that are in force in this scope — the plugin itself usable and switched on, every
 * `requires` ancestor holding, the guide's own `when_knob` in force, the guide's reader being this
 * caller (`reader: main`; a `reader: subagent` role card belongs to a session the close dispatches,
 * and is not poured into the conductor's context), and the file really on disk at the language the
 * caller serves (`io.language`, wanted first). No guide in force, no block at all.
 */
export const configDescribeVerb = run("config describe", async (call) => {
  const { values, positionals, io, root, superworker } = call;
  const named = (positionals[0] ?? []).filter((key) => key !== '');
  const showAll = named.length === 0 && values.all === true;
  const verbose = values.verbose === true;
  const at = readLayerOf(values);
  // One folder scan for the whole word — the same copy the handle's own settings readers fold: the
  // disabled plugins are not loaded at all, so their knobs and guides are out of every table here.
  const folders = await pluginAssemblyOf(root, io.pluginsDir, undefined, io.disabledPlugins).folders();
  // The bundled declarations the load left out: describe is the one word that must know a disabled
  // plugin's knobs by name, so their folders are scanned again here without the host's disable list.
  // A name on that list that no bundled folder answers to resolves to no declaration and stays an
  // unknown key, refused like any name nobody declares.
  const disabledNames = new Set(io.disabledPlugins ?? []);
  const disabledFolders = disabledNames.size === 0
    ? []
    : (await pluginAssemblyOf(root, io.pluginsDir, undefined, undefined).folders())
        .filter((folder) => disabledNames.has(folder.name));
  const byName = new Map(folders.map((folder) => [folder.name, folder] as const));
  // Who declares what: the engine's own names stay the engine's, and the first folder that states a
  // name owns it — the same order the merged table folds the declarations in. A loaded folder owns a
  // shared name first; a disabled folder's declaration fills only the names nothing loaded holds.
  const declared = { ...declaredKnobSpecs(disabledFolders), ...declaredKnobSpecs(folders) };
  const specs = knobSpecs(declared);
  const owner = new Map<string, string>();
  for (const key of Object.keys(declared)) {
    if (Object.hasOwn(BUILTIN_KNOBS, key)) continue;
    const holder = [...folders, ...disabledFolders].find((folder) =>
      folder.decl !== null && Object.hasOwn(group(folder.decl, 'knobs'), key),
    );
    if (holder !== undefined) owner.set(key, holder.name);
  }
  // One chain reading for the whole word: the knobs' values in force and the guides' gates answer
  // from the same reading `config list` hands back for this scope.
  const effective = await superworker.config.list(at);
  // Why a plugin's chain does not hold, one walk per plugin with a visited set so a hand-written
  // `requires` cycle costs one pass — the same walk the runtime gate and the ticket template take.
  const chainReasons = new Map<string, string | undefined>();
  const chainReasonOf = (folder: PluginFolder): string | undefined => {
    if (chainReasons.has(folder.name)) return chainReasons.get(folder.name);
    const visited = new Set<string>([folder.name]);
    const pending = [...requiresOf(folder)];
    let reason: string | undefined;
    while (pending.length > 0 && reason === undefined) {
      const parentName = pending.pop()!;
      if (visited.has(parentName)) continue;
      visited.add(parentName);
      const parent = byName.get(parentName);
      if (parent === undefined) {
        reason = `requires ${parentName} (not installed)`;
      } else if (!usable(parent)) {
        reason = `requires ${parentName} (broken declaration)`;
      } else {
        pending.push(...requiresOf(parent));
        const key = enableKnobOf(parent.decl!);
        if (key !== undefined && effective[key]?.value === 'off') reason = `requires ${parentName} = off`;
      }
    }
    chainReasons.set(folder.name, reason);
    return reason;
  };
  // Why one knob stays out of the default listing: the engine's own dormancy for the built-ins, the
  // declaring plugin's standing for the declared ones. A knob with no reason is active here.
  const dormantOf = (key: string): string | undefined => {
    const holder = owner.get(key);
    if (holder === undefined) {
      // A built-in's dormancy is the engine's own moot rule, read off the same chain reading the
      // whole word answers from (`on_review_limit` sleeps while `node_review_rounds = 0`).
      return mootOf(key, effective);
    }
    // A host-disabled plugin's knob is dormant by the disable itself, before any chain question: the
    // plugin is not loaded this round, so nothing of it holds however the layers read.
    if (disabledNames.has(holder)) return `plugin ${holder} disabled by the host`;
    const folder = byName.get(holder);
    if (folder === undefined || folder.decl === null) return undefined;
    const broken = chainReasonOf(folder);
    if (broken !== undefined) return broken;
    const own = enableKnobOf(folder.decl);
    if (own !== undefined && own !== key && effective[own]?.value === 'off') return `${own} = off`;
    return undefined;
  };
  // The disabled knobs this scope's vocabulary carries: named or asked for with `--all`, they join
  // the walk — but a knob that takes none of the layers being read stays out, exactly as a loaded
  // knob of the same shape never reaches `keys` or this listing for that scope.
  const wanted: readonly ConfigLayerName[] = at === undefined || 'global' in at
    ? ['project', 'global']
    : 'cycle' in at ? ['cycle'] : ['node'];
  const disabledKeys = named.length > 0 || showAll
    ? [...owner.entries()]
        .filter(([key, holder]) => {
          if (!disabledNames.has(holder)) return false;
          const spec = specs[key];
          return spec !== undefined && acceptedLayers(spec).some((layer) => wanted.includes(layer));
        })
        .map(([key]) => key)
    : [];
  // The dormant knobs' own readings: one chain reading under their declarations, the same walk and
  // the same layer spelling `config list` answers from — the value the layers state for a knob the
  // loaded table has no cell for (its factory default underneath, a written layer on top of it).
  const disabledReadings = disabledKeys.length > 0
    ? await createConfigNamespace(root, {
        homeDir: io.homeDir,
        declaredKnobs: declaredKnobSpecs(disabledFolders),
      }).list(at)
    : undefined;
  const lines: string[] = [];
  for (const key of [...Object.keys(effective), ...disabledKeys]) {
    const spec = specs[key];
    if (spec === undefined) continue;
    if (named.length > 0 && !named.includes(key)) continue;
    const dormant = dormantOf(key);
    if (named.length === 0 && !showAll && dormant !== undefined) continue;
    if (lines.length > 0) lines.push('');
    const nameLine = `${key}${dormant === undefined ? '' : ` (inactive: ${dormant})`}`;
    lines.push(!verbose || spec.summary === '' ? nameLine : `${nameLine} — ${spec.summary}`);
    lines.push(`  ${kindText(spec)} — default: ${defaultText(spec, root)} — layers: ${acceptedLayers(spec).join(', ')}`);
    const reading = effective[key] ?? disabledReadings?.[key];
    lines.push(...valueLines(reading, values.cycle, values.node));
  }
  const guideLines: string[] = [];
  for (const folder of folders) {
    const decl = folder.decl;
    if (decl === null || !usable(folder) || chainReasonOf(folder) !== undefined) continue;
    const own = enableKnobOf(decl);
    if (own !== undefined && !knobInForce(effective[own]?.value)) continue;
    for (const guide of guidesOf(folder)) {
      if (guide.whenKnob !== '' && !knobInForce(effective[guide.whenKnob]?.value)) continue;
      // A guide's reader decides where it lands: the conductor reads the runbooks it works from, while
      // a subagent's role card is material for a session the close dispatches — handing that to the
      // conductor pours another session's brief into this one's context, where it is never acted on.
      if (guide.reader !== 'main') continue;
      const path = resolveGuidePath(folder.folder, guide.path, io.language);
      if (path === undefined) continue;
      guideLines.push(`  ${posix(path)}${!verbose || guide.summary === '' ? '' : ` — ${guide.summary}`}`);
    }
  }
  if (guideLines.length > 0) lines.push(...(lines.length > 0 ? [''] : []), 'guides:', ...guideLines);
  if (at === undefined || 'project' in at) {
    const standing = await starterPresetStanding(root, { homeDir: io.homeDir });
    // The hint's applicability is the standing's own reading (`hintApplies`), the same field the
    // doctor's preset cells ask.
    if (standing.hintApplies) {
      lines.push(
        ...(lines.length > 0 ? [''] : []),
        // The fixed sentence the state has is `doctor`'s hint, byte for byte (`MISSING_CODE_HINT`);
        // this word adds its own advice after it: confirm with the user before pinning.
        `notice: ${MISSING_CODE_HINT} Confirm with the user whether this workspace is code-engineering (\`code = on\`) or general/office (\`code = off\`).`,
      );
    }
  }
  return { stdout: lines.join('\n') };
});


// ═══ session: a node's own conversations, on this machine only ═══════════════

export const sessionShowVerb = run("session show", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const shown = await superworker.sessions.show(id);
  if (values.json === true) {
    return { stdout: pyIndented({ node: shown.node, v: shown.v, discussion: shown.discussion, run: shown.run }) };
  }
  const lines: string[] = [`${shown.node}  ${shown.title}`.trimEnd()];
  const entries = [...shown.discussion.map((entry) => ['discussion', entry] as const), ...shown.run.map((entry) => ['run', entry] as const)];
  if (entries.length === 0) {
    lines.push('  no session note: this machine did not record a discussion or a run for it');
    return { stdout: lines.join('\n') };
  }
  for (const [role, entry] of entries) {
    lines.push(`  ${String(role).padEnd(10)} ${entry.session}  ${entry.host ?? '?'}  ${entry.at ?? 'time unknown'}`);
  }
  return { stdout: lines.join('\n') };
});

export const sessionListVerb = run("session list", async (call) => {
  const { values, superworker } = call;
  const notes = await superworker.sessions.list();
  if (values.json === true) {
    // Keyed by node id, so the table is an own-key table (`Object.create(null)`) like the reading's
    // own: assigning a node whose id spells `__proto__` on a plain `{}` sets a prototype instead of
    // minting a cell, and the machine view would come back without that node.
    const table: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const row of notes) table[row.node] = { v: 1, discussion: row.note.discussion, run: row.note.run };
    return { stdout: pyIndented(table) };
  }
  if (notes.length === 0) {
    return { stdout: `no session notes under ${superworker.locations.paths.sessionsDir}` };
  }
  const lines: string[] = [];
  for (const row of notes) {
    const stamps = [...row.note.discussion, ...row.note.run]
      .map((entry) => entry.at)
      .filter((at) => typeof at === 'string' && at !== '');
    const latest = stamps.length === 0 ? 'time unknown' : stamps.sort().at(-1);
    lines.push(
      `${row.node}  discussion ${row.note.discussion.length}  run ${row.note.run.length}  ` +
        `latest ${latest}  ${row.title ?? ''}`.trimEnd(),
    );
  }
  return { stdout: lines.join('\n') };
});

// ═══ the words about where this is standing ══════════════════════════════════

/**
 * The package root this module answers from, when the call handed in no seam of its own: the nearest
 * ancestor that carries a manifest. `WordsIO.packageRoot` is the seam; this is its documented default.
 */
function packageRoot(): string {
  const dir = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    resolve(dir, '..'),
    resolve(dir, '..', '..'),
    resolve(dir, '..', '..', '..'),
  ]) {
    try {
      JSON.parse(readFileSync(join(candidate, 'package.json'), 'utf8'));
      return candidate;
    } catch {
      // Not this one: the bundle sits two levels above its module, the engine product three.
    }
  }
  return resolve(dir, '..', '..');
}

/** The one line `version` prints, and the first line `doctor` prints: the package root this call was handed, or this module's own. */
function standingLine(io: WordsIO): string {
  const root = io.packageRoot ?? packageRoot();
  try {
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: string; version?: string };
    return `${manifest.name ?? 'superworker-core'} ${manifest.version ?? '0.0.0'} at ${root}`;
  } catch {
    return `superworker-core 0.0.0 at ${root}`;
  }
}

export const versionVerb = run('version', async (call) => ({ stdout: standingLine(call.io) }));

/**
 * `doctor [--fix]`: the engine's check-up, printed cell by cell. With `--fix` it runs `init` once
 * afterwards — `init` recognizes what is already there, so the cell a missing layout file turned
 * red comes back green without a second setup act. An `init` that refuses (the one refusal is a
 * record directory the project's git tracks) leaves one line saying so and the check-up itself
 * printed: the repair of a history problem is a person's, and a `--fix` that swallowed the report
 * on its way to the refusal would be the least useful answer of all.
 */
export const doctorVerb = run("doctor", async (call) => {
  const { values, io, root, superworker } = call;
  const report = await superworker.conductor.doctor({ git: io.git });
  const lines: string[] = [standingLine(io), `project root: ${root}`];
  for (const check of report.checks) {
    const detail = (check.detail ?? '').split('\n');
    const one = detail.length === 1 && detail[0] !== '';
    lines.push(`  ${check.ok ? '✓' : '✗'} ${check.name}${one ? `: ${detail[0]}` : ''}`);
    if (!one) for (const line of detail) lines.push(`      ${line}`);
  }
  if (values.fix === true) {
    try {
      await superworker.ledger.init({ git: io.git });
      lines.push('  → `init` ran once to fill the layout files in (it recognizes what is already there)');
    } catch (error) {
      lines.push(`  → \`init\` did not run: ${messageOf(error)}`);
    }
  }
  lines.push(report.ok ? 'every health check passed.' : `${report.checks.filter((check) => !check.ok).length} check(s) still red.`);
  return { stdout: lines.join('\n'), ...(report.ok ? {} : { code: 1 }) };
});

/**
 * `merge-ledger`: the record merge driver git calls, answered in this process. The rule itself is
 * the driver's own (`ledgermerge/`); this word only hands the four paths over and carries the exit
 * code back out.
 */
export const mergeLedgerVerb = run("merge-ledger", async (call) => {
  const [base, ours, theirs, path] = (call.positionals ?? []).flatMap((words) => [...words]);
  if (base === undefined || ours === undefined || theirs === undefined) {
    return refuse(
      `the merge driver takes four paths ${USAGE_SENTENCE}`,
      EXIT.refused,
    );
  }
  const out: string[] = [];
  const err: string[] = [];
  const code = await runMergeDriver(
    { base, ours, theirs, path: path ?? ours },
    { stdout: (text) => out.push(text), stderr: (text) => err.push(text) },
  );
  return { code, stdout: out.join(''), stderr: err.join('') };
});
