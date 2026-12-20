/**
 * The router: one line of words in, one answer out — the two streams and the exit code, spelled the
 * same way the transport layer in front of the engine writes them.
 *
 * Level 2 is a verb (it acts on the project or on the pipeline itself); level 3 is a noun plus the
 * verb that acts on it. The router walks the same table the help prints, so a word cannot be
 * printable and unroutable at once; a word an installed plugin declares is routed last, after the
 * words this layer owns, and is run through the plugin contract in this process.
 *
 * Nothing here is a second implementation of anything: a word either lands on an engine action
 * (through the verbs modules) or on the plugin that declared it. The three words that are answers
 * about the *process* — the checkout's doctor, its version, and the merge driver's process hand-off —
 * are routed here like every other word; what the transport in front of this layer decides is whether
 * it carries them, not whether this table does.
 */
import { specOf, rowFor, groupFor } from './spec';
import { CORE_COMMAND_WORDS, CORE_HELP_WORDS, CORE_SELF_VERBS } from './core-words';
import { helpText, listingBlock, parse, senseColumnOf, usageError, wrap } from './argparse';
import type { ListingGeometry } from './argparse';
import { handleOf, messageOf, projectRootOf, refuse } from './out';
import {
  knobSpecs,
  readableKnobNames,
  writableKnobNames,
  type ConfigLayer,
  type ConfigLayerName,
  type KnobSpec,
} from '../config';
import type { VerbHandler } from './out';
import { commandEntryOf } from '../plugins/commands';
import { pluginAssemblyOf } from '../plugins/assembly';
import type { PluginCommandAnswer } from '../conductor';
import type { PluginCommandEntry } from '../plugins/types';
import { TABLE_TOP } from './table';
import * as verbs from './verbs';
import { hostsVerb } from './hosts';
import { rosterListVerb, rosterPolicyVerb, rosterRmVerb, rosterSetVerb } from './roster';
import { planVerb } from './plan';
import { settleVerb } from './settle';
import { advanceVerb, dispatchVerb } from './advance';
import type { VerbAnswer, VerbCall, WordRow, WordSpec, WordsIO } from './types';

/** The words this layer answers before it consults any table: the listing and the two help flags (one spelling, shared with the core's own word set). */
const HELP_WORDS = CORE_HELP_WORDS;

/** The words the tool itself runs: word → the form `--help` prints, the one line of sense (one home, shared with the core's own word set). */
const SELF_VERBS = CORE_SELF_VERBS;

/**
 * The scene one call's words act on: the project root this layer resolves and the engine handle opened
 * on the call's own seams. Every place that needs either asks here, so a call reads its project once
 * and no second spelling of these two lines appears in this file.
 */
function sceneOf(io: WordsIO): { root: string; superworker: ReturnType<typeof handleOf> } {
  const root = projectRootOf(undefined, io.root);
  return { root, superworker: handleOf(root, io) };
}

/**
 * Every routed word and the handler that answers it: the top-level verbs by their word, a group's
 * verbs as `"<group> <verb>"`. The references are typed, so a renamed handler is a compile error
 * rather than a word that only degrades to "not wired" at run time.
 */
const HANDLERS: Record<string, VerbHandler> = {
  init: verbs.initVerb,
  register: verbs.registerVerb,
  migrate: verbs.migrateVerb,
  plan: planVerb,
  hold: verbs.holdVerb,
  settle: settleVerb,
  advance: advanceVerb,
  dispatch: dispatchVerb,
  'clean-temp': verbs.cleanTempVerb,
  handoff: verbs.handoffVerb,
  hosts: hostsVerb,
  doctor: verbs.doctorVerb,
  version: verbs.versionVerb,
  'merge-ledger': verbs.mergeLedgerVerb,
  'cycle create': verbs.cycleCreateVerb,
  'cycle start': verbs.cycleStartVerb,
  'cycle add': verbs.cycleAddVerb,
  'cycle pause': verbs.cyclePauseVerb,
  'cycle resume': verbs.cycleResumeVerb,
  'cycle rename': verbs.cycleRenameVerb,
  'cycle list': verbs.cycleListVerb,
  'cycle current': verbs.cycleCurrentVerb,
  'cycle show': verbs.cycleShowVerb,
  'cycle close': verbs.cycleCloseVerb,
  'cycle retry': verbs.cycleRetryVerb,
  'cycle rm': verbs.cycleRmVerb,
  'cycle preflight': verbs.cyclePreflightVerb,
  'dag add': verbs.dagAddVerb,
  'dag split': verbs.dagSplitVerb,
  'dag rm': verbs.dagRmVerb,
  'dag update': verbs.dagUpdateVerb,
  'dag depend': verbs.dagDependVerb,
  'dag undepend': verbs.dagUndependVerb,
  'dag status': verbs.dagStatusVerb,
  'dag approve': verbs.dagApproveVerb,
  'dag revive': verbs.dagReviveVerb,
  'dag list': verbs.dagListVerb,
  'dag info': verbs.dagInfoVerb,
  'dag context': verbs.dagContextVerb,
  'dag search': verbs.dagSearchVerb,
  'dag open': verbs.dagOpenVerb,
  'dag validate': verbs.dagValidateVerb,
  'dag help': verbs.dagHelpVerb,
  'config get': verbs.configGetVerb,
  'config set': verbs.configSetVerb,
  'config unset': verbs.configUnsetVerb,
  'config list': verbs.configListVerb,
  'config describe': verbs.configDescribeVerb,
  'roster list': rosterListVerb,
  'roster set': rosterSetVerb,
  'roster rm': rosterRmVerb,
  'roster policy': rosterPolicyVerb,
  'session show': verbs.sessionShowVerb,
  'session list': verbs.sessionListVerb,
} satisfies Record<string, VerbHandler>;

// ── the top-level listing ───────────────────────────────────────────────────

/**
 * The listing's own geometry: twelve spaces in, a hundred columns wide, one blank between the word
 * cell and its sense, and a sense column that never opens left of 42. The rows are laid out by the
 * same printer the help pages use (`listingBlock`), only with these numbers.
 */
const LISTING: ListingGeometry = {
  margin: 12,
  width: 100,
  gap: 1,
  floor: 42,
  ceiling: Number.POSITIVE_INFINITY,
};

/** The shape description printed above the tables, then the tables grown from the router's rows. */
const USAGE_SHAPE = `superworker -- the agent pipeline's own words

  Level 2 is a verb: it acts on the project or on the pipeline itself. Level 3 is a noun -- a record
  with an identity -- plus the verb that acts on it. So \`plan\` and \`settle\` are verbs, and
  \`cycle list\`, \`dag add\` are a group's verbs.
`;

/** The plugin command words the installed plugins claim, or nothing when none are installed. */
async function pluginCommands(io: WordsIO) {
  try {
    return await sceneOf(io).superworker.conductor.pluginCommands();
  } catch {
    // The listing answers even when the folder behind it cannot be read; `doctor` names that.
    return [];
  }
}

/** One pair of the listing as the printer's row: the word column and the sense beside it. */
function rowOf([invocation, sense]: readonly [string, string]): { invocation: string; sense: string } {
  return { invocation, sense };
}

/** One table of the listing, laid out by the shared printer. */
function listingText(rows: ReadonlyArray<readonly [string, string]>): string {
  const cells = rows.map(rowOf);
  return listingBlock(cells, senseColumnOf(cells, LISTING), LISTING).join('\n');
}

/** The listing rows of the words this layer carries, static part. */
export interface WordsIndex {
  /** The shape description printed above the tables. */
  readonly shape: string;
  /** The words about this checkout itself (`doctor`, `version`), as the listing prints them. */
  readonly self: ReadonlyArray<readonly [string, string]>;
  /** The verbs, with their one-line senses. */
  readonly verbs: ReadonlyArray<readonly [string, string]>;
  /** The groups, with their one-line senses. */
  readonly groups: ReadonlyArray<readonly [string, string]>;
  /** The listing's layout constants, for a caller that renders the same table its own way. */
  readonly layout: { readonly margin: number; readonly column: number; readonly width: number };
}

/**
 * The static index of the words: the data both the top listing and the agent-facing help page render.
 * The word order is the table's top, and each line of sense is the row's own `summary` — one home per
 * fact, so adding a word is adding a row. The plugin words are a project's own reading
 * (`answer(["--help"])` carries them); everything here is the layer's own table.
 */
export function describe(): WordsIndex {
  return {
    shape: USAGE_SHAPE,
    self: SELF_VERBS.map(([, display, blurb]) => [display, blurb] as const),
    verbs: TABLE_TOP.verbs.map((word) => [word, rowFor(word)?.summary ?? ''] as const),
    groups: TABLE_TOP.groups.map((word) => [word, groupFor(word)?.summary ?? ''] as const),
    layout: { margin: LISTING.margin, column: LISTING.floor, width: LISTING.width },
  };
}

/**
 * `--help`: the shape of the listing, then every word the router walks. `installed` is the plugin
 * listing the caller has already scanned — a word nobody claimed prints the same page off the same
 * scan; left out, the page reads the plugin directory itself.
 */
export async function topHelp(io: WordsIO, installed?: readonly PluginCommandEntry[]): Promise<string> {
  const index = describe();
  const groupRows = index.groups.map(([word, sense]) => [`${word} <verb>`, sense] as const);
  // The routing table this call is handed has already had the core's own words taken off it (the
  // assembly subtracts them when it builds the table). The filter stays for the other face of this
  // exported function: a caller that hands its own listing in — the package exit is public — must
  // still never see a word the core answers printed under "plugins", because a word printed here is
  // a word the reader will try on this layer's own routing.
  const plugins = (installed ?? (await pluginCommands(io))).filter((entry) => !CORE_COMMAND_WORDS.has(entry.name));
  let text =
    USAGE_SHAPE +
    '\n  the tool itself:\n' +
    listingText(index.self) +
    '\n\n  verbs:    (each one takes the rest of the line as `args`)\n' +
    listingText(index.verbs) +
    "\n\n  groups:   (a group's verbs are the group's own: `help` with the group answers them)\n" +
    listingText(groupRows);
  if (plugins.length > 0) {
    const rows = plugins.map((entry) => [entry.name, entry.summary ?? ''] as const);
    const cells = rows.map(rowOf);
    const column = senseColumnOf(cells, LISTING);
    const title =
      '(a word an installed plugin contributes, answered by that plugin: `help` with the word\n' +
      wrap('answers its own page, and `doctor` lists what is installed)', Math.max(LISTING.width - column, 11))
        .map((line) => `${' '.repeat(column)}${line}`)
        .join('\n');
    text += `\n\n  plugins:  ${title}\n${listingText(rows)}`;
  }
  return (
    text +
    "\n\n  `word` takes the first word of a line, `args` takes the rest; `help` answers that word's page,\n" +
    // The listing closes on one blank line.
    "  and a word with its `args` and no `help` runs it.\n\n"
  );
}

// ── the router ──────────────────────────────────────────────────────────────

/** Run one parsed line: the help word, a refusal, or the handler's answer. */
async function runRow(spec: WordSpec, parsed: any, io: WordsIO) {
  if (parsed.help === true) return { stdout: helpText(spec) };
  if (parsed.error !== undefined) {
    return { code: 2, stderr: usageError(spec, parsed.error) };
  }
  const key = spec.group === undefined ? spec.word : `${spec.group} ${spec.word}`;
  const handler = HANDLERS[key];
  if (handler === undefined) {
    return refuse(`\`${key}\` is not wired to an engine action yet`, 2);
  }
  const call: VerbCall = {
    values: parsed.values ?? {},
    positionals: parsed.positionals ?? [],
    spec,
    helpText,
    specOf,
    groupFor,
    io,
  };
  return handler(call);
}

/** One group word: the group's own listing, or the verb it names — then that verb's own line. */
async function runGroupWord(groupSpec: WordSpec, rest: readonly string[], io: WordsIO) {
  const subparsers = groupSpec.actions().find((action) => action.kind === 'subparsers');
  // The words in front of the verb are the group line's own: they go through the group row's own
  // parse, so a `--help` before the verb answers — the verb's page when one is named, the group's
  // listing when none is — and a flag the group does not take is refused as unrecognized instead of
  // being silently dropped in front of the verb's own parse. The words after the verb belong to the
  // verb's own line.
  const at = rest.findIndex((word) => !word.startsWith('-'));
  const headWords = at < 0 ? rest : rest.slice(0, at);
  const head = headWords.length > 0 ? parse(groupSpec, headWords) : undefined;
  if (head?.help === true) {
    const named = at < 0 ? undefined : subparsers?.commands?.find((entry) => entry.word === rest[at]);
    return { stdout: helpText(named ?? groupSpec) };
  }
  if (head?.error !== undefined) return { code: 2, stderr: usageError(groupSpec, head.error) };
  if (at < 0) {
    return {
      code: 2,
      stderr: usageError(groupSpec, `the following arguments are required: ${subparsers?.cellName}`),
    };
  }
  const command = subparsers?.commands?.find((entry) => entry.word === rest[at]);
  if (command === undefined) {
    return {
      code: 2,
      stderr: usageError(
        groupSpec,
        `argument ${subparsers?.dest ?? subparsers?.cellName}: invalid choice: '${rest[at]}' ` +
          `(choose from ${(subparsers?.commands ?? []).map((entry) => `'${entry.word}'`).join(', ')})`,
      ),
    };
  }
  return runRow(command, parse(command, rest.slice(at + 1)), io);
}

/**
 * One plugin word: the rest of the line goes to the plugin that declares it, in this process, through
 * the plugin contract. Whatever the plugin answers comes back as it answered it — the text, and the
 * exit code a plugin that says how its run ended hands back (`main` may answer a number, and a thrown
 * refusal may carry one: a usage error carries 2, the code the core's own parser answers a refused
 * line with). A throw that carries no code is the failure this layer names `main failed` at 1. A
 * plugin that cannot be run is one sentence on stderr naming the plugin, with the non-zero code a
 * failure answers with; the plugin's own streams went out from this same process, so nothing of its
 * stderr is swallowed here.
 */
function pluginAnswer(
  plugin: string,
  word: string,
  answer: { readonly ran: boolean; readonly text: string | null; readonly code: number | null; readonly error: string | null },
): VerbAnswer {
  if (!answer.ran) {
    if (answer.error !== null) {
      return { code: answer.code ?? 1, stderr: `${pluginRefusal(plugin, answer.error, answer.code)}\n` };
    }
    return {
      code: 1,
      stderr: `plugin '${plugin}': the command \`${word}\` could not be run\n`,
    };
  }
  return {
    stdout: answer.text ?? '',
    ...(typeof answer.code === 'number' ? { code: answer.code } : {}),
  };
}

/** The line a plugin word that did not run leaves: a refusal that named its own code is answered as it is, anything else is a failure at 1. */
function pluginRefusal(plugin: string, error: string, code: number | null): string {
  return code === null ? `plugin '${plugin}': main failed: ${error}` : `plugin '${plugin}': ${error}`;
}

function parseConfigScopeArgs(rest: readonly string[]): {
  subverb: string | undefined;
  layer: ConfigLayerName | undefined;
  at: ConfigLayer | undefined;
} {
  const named = (flag: string): string | undefined => {
    const prefix = `${flag}=`;
    for (let i = 0; i < rest.length; i++) {
      const token = rest[i]!;
      if (token === '--') break;
      if (token === flag) return rest[i + 1] ?? '';
      if (token.startsWith(prefix)) return token.slice(prefix.length);
    }
    return undefined;
  };
  const spoken = rest.findIndex((word) => !word.startsWith('-'));
  const subverb = spoken >= 0 ? rest[spoken] : undefined;
  const cycle = named('--cycle');
  if (cycle !== undefined) return { subverb, layer: 'cycle', at: { cycle } };
  const node = named('--node');
  if (node !== undefined) return { subverb, layer: 'node', at: { node } };
  if (rest.includes('--global')) return { subverb, layer: 'global', at: { global: true } };
  if (rest.includes('--project')) return { subverb, layer: 'project', at: { project: true } };
  return { subverb, layer: undefined, at: undefined };
}

/**
 * The knob names in force for this run: read once, before any settings page is built. A `--cycle` /
 * `--node` / `--global` spelling on the line shapes the vocabulary: read verbs (`get` / `list` /
 * `describe`) list the inheritance chain up to that layer, while write verbs (`set` / `unset`) list
 * only the knobs writable at that single target layer (defaulting to `project`).
 */
async function configKeysOf(io: WordsIO, rest: readonly string[]): Promise<string[]> {
  const { subverb, layer, at } = parseConfigScopeArgs(rest);
  const isWrite = subverb === 'set' || subverb === 'unset';
  try {
    const superworker = sceneOf(io).superworker;
    if (isWrite) {
      return await superworker.config.writableKeys(at);
    }
    const readAt = layer === 'project' ? undefined : at;
    const keys = await superworker.config.keys(readAt);
    // `config describe` is the one settings word whose key vocabulary reads past the loaded table: a
    // host-disabled plugin's knobs are known-but-dormant keys there (naming one answers it marked
    // `(inactive: ...)`), so for this word the bundled declarations are read whole, the disabled
    // folders included. The other settings verbs keep the loaded table's names — a disabled plugin's
    // knob stays unknown to them, which is the engine's own reading of "not installed".
    if (subverb !== 'describe' || (io.disabledPlugins?.length ?? 0) === 0) return keys;
    const bundled = await pluginAssemblyOf(projectRootOf(undefined, io.root), io.pluginsDir, undefined, undefined).knobs();
    const dormant = readableKnobNames(bundled, layer === 'project' ? undefined : layer);
    return [...new Set([...keys, ...dormant])].sort();
  } catch {
    // A folder with no `.superworker` of its own (or an unparseable layer id) still answers its
    // help page with the full knob vocabulary for the requested scope, including bundled plugins.
    let declared: Readonly<Record<string, KnobSpec>> = {};
    try {
      const disabled = !isWrite && subverb === 'describe' ? undefined : io.disabledPlugins;
      declared = await pluginAssemblyOf(projectRootOf(undefined, io.root), io.pluginsDir, undefined, disabled).knobs();
    } catch {
      declared = {};
    }
    const specs = knobSpecs(declared);
    if (isWrite) {
      return writableKnobNames(specs, layer ?? 'project');
    }
    return readableKnobNames(specs, layer === 'project' ? undefined : layer);
  }
}

/** One answer's bytes as the streams get them: only non-empty text, always newline-terminated. */
function streamText(text: string | undefined): string {
  if (text === undefined || text === '') return '';
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * The whole line of words: argv in, one answer out. Every word in the table answers here, the three
 * about this checkout included — a transport that answers one of them itself simply never asks.
 */
export async function answer(argv: readonly string[], io: WordsIO): Promise<{ code: number; stdout: string; stderr: string }> {
  if (argv.length === 0 || HELP_WORDS.includes(argv[0] ?? '')) {
    return { code: 0, stdout: await topHelp(io), stderr: '' };
  }
  const verb = argv[0]!;
  const rest = argv.slice(1);

  // The settings verbs print the knob names the engine accepts here: the list is read before the row is
  // turned into a spec, so the help, the usage line and the refusal all carry this run's own names. It
  // travels with the call (never through module state): one long-lived process answers several projects.
  const knobs = verb === 'config' ? await configKeysOf(io, rest) : undefined;

  const row: WordRow | undefined = rowFor(verb);
  if (row !== undefined) {
    const parsed = parse(specOf(row, knobs), rest);
    if (parsed.verb !== undefined) {
      // A group: the sub-command's own row is what prints and what runs.
      return normalize(await runRow(parsed.subcommand!, parsed, io));
    }
    return normalize(await runRow(specOf(row, knobs), parsed, io));
  }
  const group = groupFor(verb);
  if (group !== undefined) {
    return normalize(await runGroupWord(specOf(group, knobs), rest, io));
  }
  // ── a word outside the table: an installed plugin may claim it ──────────────
  //
  // One scan of the plugin directory answers both questions this branch asks: whether the word is
  // really a plugin's (it is then run through the plugin contract in this process) and, when nobody
  // claims it, the listing the refusal prints. A scan that cannot be
  // read — a plugins directory that will not open — answers "nothing installed", the same tolerance
  // the listing has, so the refusal below still answers instead of a throw leaving this layer: a
  // project whose own records are unreadable must not turn every misspelled word into a crash.
  const { root, superworker } = sceneOf(io);
  const assembly = pluginAssemblyOf(root, io.pluginsDir, CORE_COMMAND_WORDS, io.disabledPlugins);
  let installed: readonly PluginCommandEntry[] = [];
  try {
    installed = await assembly.routable();
  } catch {
    // The plugin folder cannot be read: as far as this line can tell, nothing is installed.
    installed = [];
  }
  const claimed = commandEntryOf(installed, verb);
  if (claimed !== undefined) {
    // A claimed word runs through the same scan, its own failures included.
    //
    // The engine's record read happens inside that run (the plugin's command gets a context built on
    // this project's graph), so a record that cannot be read arrives here as a throw. It is answered
    // as a diagnosable refusal instead: the word is a plugin's, this layer is what answers for it, and
    // both callers that await a line — the agent tool (`src/host/tool.ts`) and the panel's write path
    // (`src/host/write.ts`) — carry this answer to their reader rather than being left with a throw
    // and no sentence. Nothing of it is swallowed: the reason, the record, and what to run next all
    // land in the one sentence.
    try {
      const routed: PluginCommandAnswer = await superworker.conductor.pluginCommand({
        word: verb,
        argv: [...rest],
        assembly,
      });
      if (routed.plugin !== null) return normalize(pluginAnswer(routed.plugin, verb, routed));
    } catch (error) {
      return normalize(
        refuse(
          `plugin ${JSON.stringify(claimed.plugin)}: the command \`${verb}\` reads this project's ` +
            `records before it runs, and they could not be read (${messageOf(error)}). Nothing was ` +
            'run; `doctor` reads out what is wrong with the record tree.',
          2,
        ),
      );
    }
  }
  return normalize({
    code: 2,
    stderr: `no word \`${verb}\` in this table.\n\n${await topHelp(io, installed)}`,
  });
}

/** Normalize one answer's two streams (non-empty, newline-terminated) and keep its exit code. */
function normalize(answer: VerbAnswer) {
  return {
    code: answer.code ?? 0,
    stdout: streamText(answer.stdout),
    stderr: streamText(answer.stderr),
  };
}
