import type { ConfigKind, ConfigValue } from '../config.ts';
import type { NodeRecord } from '../types.ts';
import type { PluginBase } from './base.ts';

/**
 * The declaration surface and the runtime contract of plugins: the kinds, the timings, the actions, the closed
 * sets of declaration keys, the shape of an offer / gate / command, and the context the host hands to an
 * implementation. The closed sets and vocabularies are fixed cell by cell:
 *
 * - **six kinds and no others** (number / integer / count / word / switch / routes): a declared kind cell may only use these
 *   six, and a seventh would be a change to the core that must not come in with a plugin. `count` is the
 *   grammar of a ceiling a plugin can lift: a whole number 0 and up (0 = "never", a value in force) or
 *   the exact word `unlimited` (no bound), with `unset` — the key off the layer — left as the way a
 *   layer says nothing and the factory default answers. `routes` is the host-keyed route table: a plugin
 *   that names a model carries one map of host to that host's own route, and a factory value of `null`
 *   is its spelling for "no route anywhere" (the chain's hosts are the deployment's answer).
 * - **three timings** (close / dispatch / cycle_drain) and **two actions** (insert / block), the two axes making
 *   one cell: the cells the core really serves are (close, insert), (cycle_drain, insert) and (dispatch, block).
 *   A declaration outside that table is refused as a declaration problem, so every cell the vocabulary accepts
 *   is one a gate really asks about. A plugin with no cell at all — only knobs, or only commands — is a
 *   declaration too: it never acts at a timing, it carries its knobs and words.
 * - **`requires` is the dependency**: a declaration naming parent plugins is asked only while every parent is
 *   installed, usable, and on with its own `enable_knob` at the level in force; the gate is silent — a
 *   dependency that does not hold skips the plugin this round, it is never an error. A declaration without
 *   `requires` has no parent and is asked on its own merits.
 * - **a declaration is a pure data file**: listing, help and the check-up all read it, and loading never
 *   executes it; the implementation (the impl entry) is another thing in the folder, called only by a timing's
 *   gate.
 * - the merge strategy is the driver's word, and only its word: a declaration may name one of the rules the
 *   merge driver implements (`MERGE_STRATEGIES`), and a strategy nothing implements is a declaration problem. The
 *   cell stops at declaration time on purpose: a merge is one process call with no plugin loaded, so the driver
 *   merges the record with the rule it has (see `src/ledgermerge/`).
 */

/** The kind of a declared knob cell: the settings chain's kinds; plugins add no kind. */
export type PluginKnobKind = ConfigKind;

/** The timing a plugin may act at: close (a node's settle) / dispatch / cycle_drain (the line's subgraph finished). */
export type PluginTiming = 'close' | 'dispatch' | 'cycle_drain';

/** What a plugin may do at a timing: put a node into the graph, or block a gate. */
export type PluginAction = 'insert' | 'block';

/** The (timing, action) cells the core really serves; a declaration outside this table is a declaration problem. */
export const TIMING_ACTION_CELLS: ReadonlyArray<readonly [PluginTiming, PluginAction]> = [
  ['close', 'insert'],
  ['cycle_drain', 'insert'],
  ['dispatch', 'block'],
];

/** The reading source the core ships with: the number a worker reports under outputs.reading of its ticket. Other sources are the ones a declaration claims. */
export const CORE_READING_SOURCES: readonly string[] = ['ticket'];

/** The closed set of top-level declaration keys; a key outside this set is a declaration problem (an unknown key is refused). */
export const DECLARATION_KEYS: readonly string[] = [
  'name',
  'summary',
  'enable_knob',
  'requires',
  'timing',
  'action',
  'commands',
  'sources',
  'files',
  'knobs',
  'readings',
  'metrics',
  'guides',
  'merge',
];

/** The closed set of keys of a knob cell (an unknown key is refused). `default` is on the list and is always stated: `null` is the one spelling for "no factory value". `floor` is a count knob's own smallest whole number. */
export const KNOB_CELL_KEYS: readonly string[] = ['kind', 'default', 'values', 'layers', 'floor', 'summary'];

/** The closed set of keys of a reading cell. */
export const READING_CELL_KEYS: readonly string[] = ['source', 'ask', 'when_knob'];

/** The closed set of keys of a metric cell. */
export const METRIC_CELL_KEYS: readonly string[] = ['line', 'method'];

/**
 * The closed set of keys of a guide cell: the path of one document the plugin ships beside itself
 * (`{lang}` is the one placeholder the words layer resolves by language), the knob whose value in
 * force gates the guide, who reads it, and the one-line description `config describe` prints beside
 * the path under `--verbose`.
 */
export const GUIDE_CELL_KEYS: readonly string[] = ['path', 'when_knob', 'reader', 'summary'];

/**
 * Who a declared guide is for. `main` is the session that runs the pipeline — the document is a
 * runbook it works from, so `config describe` hands its path out. `subagent` is material for a
 * session the pipeline dispatches (a role card): that session is handed the path when it is
 * dispatched, and the conductor's own context never carries it. Absent reads as `main` — a document
 * a plugin bothers to declare is for the run that declared it, unless it says otherwise.
 */
export type GuideReader = 'main' | 'subagent';

/** The readers a guide cell may state, in the order the refusal lists them. */
export const GUIDE_READERS: readonly GuideReader[] = ['main', 'subagent'];

/** What a guide cell's `reader` reads as: the stated reader, or `main` when the cell states none. */
export function guideReaderOf(cell: { readonly reader?: unknown }): GuideReader {
  return cell.reader === 'subagent' ? 'subagent' : 'main';
}

/** The closed set of keys of a source cell: a claimed source names the implementation function that computes this number. */
export const SOURCE_CELL_KEYS: readonly string[] = ['by'];

/**
 * The closed set of keys of the merge cell: the strategy this plugin's own record needs when two machines' records
 * are brought back together. The vocabulary is the driver's, not this layer's: `MERGE_STRATEGIES` in
 * `src/ledgermerge/generic.ts` lists the rules that driver implements, and a declaration may name one of those and
 * nothing else — a strategy nothing implements is refused at declaration time, because at merge time there is no
 * plugin context to run it in.
 */
export const MERGE_CELL_KEYS: readonly string[] = ['strategy'];

/** The closed set of keys of a command cell: the one line printed by `--help`, and whether the command word travels with argv. */
export const COMMAND_CELL_KEYS: readonly string[] = ['summary', 'keep_name'];

/**
 * One declared knob cell: the kind and the default are required, the rest follows the kind (a word's
 * vocabulary, narrowed layers, one-line description). `default` is always stated and takes `null` as the
 * one spelling for "no factory value at all"; leaving the key out is a declaration problem, and a plugin
 * with a declaration problem takes no part at all.
 */
export interface PluginKnobCell {
  readonly kind?: unknown;
  readonly default: unknown;
  readonly values?: unknown;
  readonly layers?: unknown;
  /**
   * A count knob's own smallest whole number, 1 and up: the knob gate applies it wherever the kind
   * gate runs, so a stated value below the floor is refused on a write exactly as it is skipped on
   * a read. Optional (`null` reads as absent, like `layers`); absent keeps the kind's own floor of
   * 0. A floor on a knob of another kind, or one that is not such a number, is a declaration problem.
   */
  readonly floor?: unknown;
  readonly summary?: unknown;
}

/** One declared reading cell: which source the number comes from (the core's ticket, or one the plugin claims), when it is asked, and the question it asks. */
export interface PluginReadingCell {
  readonly source?: unknown;
  readonly ask?: unknown;
  readonly when_knob?: unknown;
}

/** One declared metric cell: which line it is compared against, and what the skill method is called. */
export interface PluginMetricCell {
  readonly line?: unknown;
  readonly method?: unknown;
}

/** One claimed reading source: `by` names the function in the impl entry that computes this number. */
export interface PluginSourceCell {
  readonly by?: unknown;
}

/** One declared guide cell: where the document sits inside the plugin folder, which knob gates it, and the one-line description. */
export interface PluginGuideCell {
  readonly path?: unknown;
  readonly when_knob?: unknown;
  readonly summary?: unknown;
}

/** One declared command: a one-line description (required), and whether the command word travels with argv (it does by default). */
export interface PluginCommandCell {
  readonly summary?: unknown;
  readonly keep_name?: unknown;
}

/** One declaration (the content of plugin.json). Read-only once parsed; a cell key outside its own closed set is a declaration problem. */
export interface PluginDeclaration {
  readonly name?: unknown;
  readonly summary?: unknown;
  readonly enable_knob?: unknown;
  readonly requires?: unknown;
  readonly timing?: unknown;
  readonly action?: unknown;
  readonly commands?: unknown;
  readonly sources?: unknown;
  readonly files?: unknown;
  readonly knobs?: unknown;
  readonly readings?: unknown;
  readonly metrics?: unknown;
  readonly guides?: unknown;
  readonly merge?: unknown;
}

/** One cell of the load scan: a plugin folder, whose folder name is its identity. When the declaration cannot be read, decl is null and problems says why. */
export interface PluginFolder {
  /** The folder name: the plugin's identity; the name in the declaration must match it. */
  readonly name: string;
  /** The absolute path of the folder. */
  readonly folder: string;
  /** The parsed declaration; null when it cannot be read. */
  readonly decl: PluginDeclaration | null;
  /** The problems of reading the declaration (no declaration, bad bytes, does not parse, not an object); an empty table means the declaration is readable. */
  readonly problems: readonly string[];
}

/** The insertion wish a plugin hands back: one node declared (title, dedupe identity, body builder) together with its own words (why, a one-line account). */
export interface PluginOffer {
  /** The node title: a non-empty string. */
  readonly title: string;
  /**
   * The dedupe identity the node carries once landed (its `inserted_by` cell): the plugin's method
   * name for a metric, or the plugin's own name. One live node per identity — the next crossing of
   * the same metric waits while this one is still open. Absent reads as the plugin's own name.
   */
  readonly identity?: string;
  /** The node body: a builder taking the node id (the uuid does not exist before the node is set up, so a placeholder stands in first). */
  readonly spec_of: (nodeId: string) => string | Promise<string>;
  /** A one-line account (prose, carried to the reader as it is). */
  readonly note?: string;
  /** The plugin's own reason sentence (prose, printed as it is). */
  readonly why?: string;
}

/** The insertion wish after shape validation (the host's internal shape: spec_of has settled into a function, the identity defaulted to the plugin's name). */
export interface NormalizedOffer {
  readonly plugin: string;
  readonly title: string;
  readonly identity: string;
  readonly specOf: (nodeId: string) => string | Promise<string>;
  readonly note: string;
  readonly why: string;
}

/**
 * The shape of a plugin implementation entry: an insert timing asks offer, a block timing asks check, and a command hands argv to main.
 *
 * **A timing also owes its rehearsal.** A plugin that wants to act at a timing must ship the preview of that
 * action beside it (`offer_preview` / `check_preview`), answering the same question on a context that may read
 * but must not write. A plugin without one still works at the real timing; in a rehearsal (`--dry-run`) it is
 * skipped and the round carries one WARNING naming it, because a preview that skipped it silently would be a
 * picture that lies by omission.
 */
export interface PluginImplModule {
  /** The gate of the insert timing: hand back a PluginOffer, or "I have nothing to say this round" (null / empty). */
  offer?: (ctx: PluginContext) => unknown | Promise<unknown>;
  /** The rehearsal of the insert gate: what this timing would offer, on a context that may read but must not write. */
  offer_preview?: (ctx: PluginContext) => unknown | Promise<unknown>;
  /** The gate of the block timing: hand back the blocking reason sentence, or an empty value to let it through. */
  check?: (ctx: PluginContext) => unknown | Promise<unknown>;
  /** The rehearsal of the block gate: what it would say now, on a context that may read but must not write. */
  check_preview?: (ctx: PluginContext) => unknown | Promise<unknown>;
  /** The gate of a command: run this word in this process and hand back an output string, an exit code, or just do the work. */
  main?: (argv: readonly string[], ctx: PluginContext) => unknown | Promise<unknown>;
  /**
   * The migration's cross-record door (`doors.ts` `PLAN_PATHS_MOVED_DOOR`): the folder that owns a
   * record carrying pointers into the record directory is asked to carry them across a rename. `change`
   * is the two directory names the engine hands over (it reads no byte of that record itself), and the
   * answer is the two counts the migration's report carries: the values still naming the old directory
   * and the ones repointed. A folder without this door leaves the step undone, named in one WARNING.
   */
  plan_paths_moved?: (
    change: { readonly from: string; readonly to: string },
    ctx: PluginContext,
  ) => unknown | Promise<unknown>;
  /** The computing function of a claimed source: its name comes from the declaration's sources.<name>.by. */
  [key: string]: unknown;
}

/** The graph reading handed to a plugin: the node table snapshot the caller already read (a plugin cannot bypass it and read the records again). */
export interface PluginGraphSnapshot {
  readonly nodes: Readonly<Record<string, NodeRecord>>;
}

/** Where a plugin inserts at close time: behind the node being closed, before the node originally picked. */
export interface PluginInsertTarget {
  readonly id?: string;
  readonly title?: string;
}

/**
 * The words one maintenance spec is rendered from: what the plugin's close judged (the metric, the
 * read, the line and its knob, the method that owns the work), the mechanical completion rule, and
 * the plugin's own closing paragraph (how the next close reads the debt back). The sections and the
 * layout are the engine's (`ctx.maintenanceSpec`); these are only the words that differ from one
 * metric to the next.
 */
export interface PluginMaintenanceWords {
  /** The metric's own name for itself, as the reader sees it. */
  readonly subject: string;
  /** Where this number comes from (the metric's `where` cell). */
  readonly where: string;
  /** The number read at the close. */
  readonly value: number;
  /** The unit the number is read in (`''` when the metric carries none). */
  readonly unit: string;
  /** The line in force for this close. */
  readonly line: number;
  /** The knob the line was read from. */
  readonly lineKnob: string;
  /** The skill method that owns the work. */
  readonly method: string;
  /** The mechanical completion rule: what the next close must read. */
  readonly criterion: string;
  /** How to see the number the completion rule judges. */
  readonly remedy: string;
  /** The plugin's own closing-out paragraph: how the next close reads the number back. */
  readonly closingReading: string;
  /** Extra bullets under "How to do it" — this plugin's own policy words, whole lines without their line break; none by default. */
  readonly howExtras?: readonly string[];
}

/**
 * The host context: everything a plugin can see at one timing, and nothing outside this surface.
 * What it gets is the scene the caller has already read — the line record, the node in hand, the ticket, the
 * graph snapshot — and not the path of the record directory, nor any gate that would read the records again;
 * a plugin therefore cannot read behind the project.
 */
export interface PluginContext {
  /** Whether the current cycle's host-bound route can be forked, or undefined for the legacy check. */
  reviewFork?(): Promise<boolean | undefined>;
  /** The project root (the spelling open received, as it is). */
  readonly root: string;
  /** Whether this round is a rehearsal (`--dry-run`), and the door being asked is its preview: the context can read, and `run` refuses. */
  readonly preview?: boolean;
  /**
   * The project root a directory named on a command line acts on — `projectRootOf(named, start)` of
   * `src/paths.ts`, handed in rather than copied: the engine's resolution (a linked worktree's
   * checkout root leads back to the main tree that really holds the record directory, everything else
   * is the directory it is) is the one answer, and a plugin's command surface asks here instead of
   * carrying a second implementation of the rule. An argument the engine's own words accept: an
   * explicit directory, or `undefined` / `''` for "the caller's own root", which is `start`. A named
   * directory is resolved the way the engine's own words resolve it — against the process's working
   * directory, as `resolve(named)` — not against `start`: `start` only decides the nameless fallback.
   */
  projectRootOf(named: string | undefined, start: string): string;
  /** This line's record (the scene of a close / dispatch); an empty object when there is no line. */
  readonly cycle: Readonly<Record<string, unknown>>;
  /** The id of the node in hand (the one being closed, at close time); null when there is none. */
  readonly nodeId: string | null;
  /** This node's handoff record (outputs.reading of the ticket is where the ticket reading comes from); null when there is none. */
  readonly sig: unknown;
  /** The graph snapshot: the node table the caller already read. */
  readonly dag: PluginGraphSnapshot;
  /** Where the insertion lands (the node originally picked); the closing seam has no picking step, so it is always null (the shape is left for downstream). */
  readonly target: PluginInsertTarget | null;
  /** The chain-wide effective value of one knob; null when nobody on the chain says anything and there is no factory value. */
  knob(name: string): Promise<ConfigValue | null>;
  /**
   * One reading's number: the one the ticket reports, or the one computed by a claimed source; null
   * when there is none. A key no declaration names is read off the ticket (the caller asked for that
   * name); a key a declaration names but whose source the plugins do not serve reads null — the claim
   * `doctor` reports as unserved is not a number here either.
   */
  reading(key: string): Promise<number | null>;
  /** The ids of the unresolved nodes (`todo` or `shelved`) that one plugin identity inserted (the `inserted_by` cell), handed back sorted. */
  nodesInsertedBy(identity: string): string[];
  /**
   * Whether one reading crosses the line in force: the line is the last number still acceptable, so
   * reading exactly the line is a crossing (the comparison is `>=`). A half that is not a number is
   * not a crossing — a string is never guessed into a number and a boolean is a decision JSON spells
   * out, the same reading `reading` applies. One comparison in one place: the plugins that judge a
   * metric against its knob's line ask here instead of each carrying a comparison of its own.
   */
  crossesLine(value: unknown, line: unknown): boolean;
  /**
   * The one copy of a maintenance node's generated spec: why the node exists, the scope of this one
   * pass, which skill owns it, and how done is counted. The sections and the landing path (this
   * tree's own layout, for the node id handed in) are the engine's; the plugin hands the words that
   * differ from one metric to the next. Written by the tool, not by the session that will run the
   * node later — the judgement is mechanical by design, so the node is not handed the judgement
   * along with it.
   */
  maintenanceSpec(nodeId: string, words: PluginMaintenanceWords): string;
  /** Run one plugin command in this process and hand back the text it answers; null when there is no answer (no such command, a failure, not text). */
  capture(argv: readonly string[]): Promise<string | null>;
  /**
   * Run one plugin command in this process, where the effect is the point, and hand back whether it really
   * ran: `false` for a word nobody routes, for a routed command whose implementation has no `main()`, and for
   * a command that threw (a failure leaves one warning besides); `true` for a command that ran to its end,
   * whether or not it answered any text. In a rehearsal (`preview`) this refuses — `false`, and one WARNING
   * line naming the command: an effect belongs to the real timing.
   */
  run(argv: readonly string[]): Promise<boolean>;
  /** The location of one node's spec.md (this tree's own layout, told to the plugin as it is). */
  specPath(nodeId: string): string;
  /**
   * The record base (`src/plugins/base.ts`): the byte format of a record on disk, the atomic
   * landing, the reader, the cross-process record lock with its in-process queue, the two
   * timestamp spellings, and the command-surface mechanics. A plugin's own record layer takes its
   * mechanics from here instead of carrying a second implementation — the plugin names its own
   * record's landing path, its lock path and its command words, the engine owns the foundation.
   */
  readonly base: PluginBase;
}

/** One plugin command in the routing table: the word, the owning plugin, whether the word travels with argv, and the one line of `--help`. */
export interface PluginCommandEntry {
  readonly name: string;
  readonly plugin: string;
  readonly keepName: boolean;
  readonly summary: string;
}

/** One row of the merged reading table: which plugin's which key, from what source, and which function computes it when the source is a claimed one. */
export interface PluginReadingEntry {
  readonly plugin: string;
  readonly key: string;
  readonly source: string;
  /** The implementation function name of a claimed source; an empty string for the core's own ticket source. */
  readonly by: string;
  readonly ask: string;
  readonly whenKnob: string;
}

/** One declared guide of one plugin: its name, the document's path inside the plugin folder (`{lang}` as the placeholder), the knob gating it ('' = always), who reads it, and the one-line description ('' = none). */
export interface PluginGuideEntry {
  readonly plugin: string;
  readonly key: string;
  readonly path: string;
  readonly whenKnob: string;
  readonly reader: GuideReader;
  readonly summary: string;
}

/** One cell of a plugin's own skill in the doctor listing: the language, the method name, the skill folder. */
export interface PluginSkillFolder {
  readonly lang: string;
  readonly method: string;
  readonly folder: string;
}
