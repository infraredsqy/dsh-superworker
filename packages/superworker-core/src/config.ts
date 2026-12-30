import { join, resolve } from 'node:path';
import { nowSeconds } from './clock.ts';
import { cycleRecordOrRefuse, holdingCycles, readStateLedger, type StateLedger } from './state.ts';
import { RecordError } from './errors.ts';
import { isDirectoryThere, isJsonObject, isOccupied } from './fs-helpers.ts';
import { readNodeTable } from './graph.ts';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio.ts';
import { assertLedgerInitialized } from './initledger.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { DEFAULT_STARTER_PRESET, STARTER_PRESET_KNOB, STARTER_PRESET_NAMES } from './presets.ts';
import { globalConfigPath, globalHomeDir, nodeConfigPath, RECORD_DIR_NAME, recordPaths, type RecordPaths } from './paths.ts';
import type { CyclePolicies, CycleRecord, ModelRouteMap, ModelSelectionEntry } from './types.ts';

/**
 * Settings: reading and writing along one resolution chain — the same set of knobs is written on the
 * narrower layer and resolved by the chain into the value in use. The layers, narrowest first;
 * narrow overrides wide, whoever states it first wins:
 *
 *     node      `<root>/.superworker/nodes/<id>/config.json`   one node's own round
 *     cycle     the `policies` slot of the line record         one work line
 *     project   `<root>/.superworker/config.json`              travels with the project (init lands the starter preset's fields there)
 *     global    `<home>/.superworker/config.json`              travels with this machine (nobody generates it for you)
 *     builtin   the `default` of the knob list                 where it lands when nobody said anything
 *
 * The four verbs divide the work: `set` / `unset` land on exactly one layer **named by the caller** —
 * there is no default layer, because a hidden default is the easiest way to change a setting in the
 * wrong place; naming none, naming two, a line / node id that does not exist, or a layer the knob does
 * not accept is refused on the spot (nothing is created for the caller; that refusal names the layers
 * the knob does accept). `get` / `list` read the chain from the widest layer inward, stopping at the
 * layer the caller named (`at`) — the two wide layers when nothing was named — and hand back
 * `{ value, source }`: `source` says which layer the value in force came from, and `builtin` says
 * nobody on the chain stated anything. A `{ node }` read resolves its id the way a write does
 * (`node_not_found` off the graph) and is placed on the one line holding that node — no holder skips
 * the line layer, and a record putting one node in two lines' hands is refused by name instead of
 * guessed past; a node on the graph with no settings file of its own is no error, that layer states
 * nothing and the reading goes on below it. Every verb takes an optional directory to work in; it has
 * to hold a `.superworker` of its own and is never guessed upward to a wider directory — a fork-mode
 * node's worktree carries no `.superworker` (the records stay out of every repository), so the agent
 * there is told the directory is not a superworker project instead of being handed the main tree's
 * settings. A relative path is resolved against the process's current directory.
 *
 * There are only five kinds: `number` (a positive numeric value), `integer` (a positive integer),
 * `count` (a non-negative whole number, or the single word `unlimited` for "no bound at all"), `word`
 * (a word from a vocabulary), `switch` (on / off). The read side and the write side go through the
 * same gate (`parseConfigValue`, then the knob's `parseKnobValue`), so the boundary of a kind is
 * written once: number / integer take positive values only (a layer file carrying 0 or a negative is
 * skipped exactly as `set` refuses it); `count` is the one kind that takes 0 — the stated 0 is a
 * value in force ("this many, and that is none"), never the alias of an absence, while `unset` stays
 * the way a layer says nothing, so a count's 0, `unlimited` and unset are three different answers;
 * for a non-switch kind writing `off` is refused just like any word outside the vocabulary — taking a
 * layer off is the job of `unset`. A knob may raise its own floor above the kind's 0 (`floor` on its
 * cell); the knob gate applies it wherever the kind gate runs, and a count with no floor carries the
 * kind's three answers unchanged.
 *
 * Which layers each knob accepts is stated in its own cell: a built-in setting governs the whole
 * project or the whole machine, so it takes only the project / global layers; a knob a plugin declares
 * is read along the whole chain, taking all four layers by default, and a declaration that narrows it
 * is followed. `set` / `unset` refuse a layer the knob does not take, naming the layers it does take,
 * and `get` refuses the same way; `list` has no key to refuse, so it shows the chain up to the named
 * layer — a knob that does not take that layer is shown from the layer below it. The line record's own
 * policy keys (`when_shelved` / `model`) ride in its `policies` slot and are written by
 * `ledger.cycles.setPolicy`; `parallel` takes both wide layers as well, so the chain answers it and no
 * fold sees it. This module does not know them.
 *
 * Defaults: every setting the engine declares carries one — a literal, or a function of the project
 * root when the answer is worked out per project (the worktree mode follows whether the project has a
 * `.git`). A core declaration that carries none, or carries a `null`, is refused the moment the list
 * is merged, naming the setting, so no core reading runs into "not configured": the factory value is
 * always there and its source is `builtin`. A plugin declaration is not put through that gate, but
 * `null` in its cells is the spelling for "no factory value" and stays a reading; a declared default
 * that is not of its own kind is a broken cell — the cell does not enter the list, the knob reads as
 * unknown, and the whole plugin it belongs to takes no part until the cell is fixed (doctor names the
 * plugin and the knob). A malformed declaration never stops a settings verb or a dispatch: the read
 * side keeps answering for every knob that can be honoured.
 *
 * Only two kinds of thing stop a reading: the caller's pointer — a layer the knob does not accept, or
 * a line / node id that is not on the record — and a layer file that cannot be read or parsed.
 * Everything else about the files is silent, because none of it changes a reading: an unknown name (a
 * plugin was removed, a key was renamed), a known name sitting in a layer that does not take it, and
 * a value that is not of its kind are all skipped — the value that counts is the next layer's, or the
 * declaration's default. The write side is where those mistakes are caught: `set` refuses the wrong
 * layer, the unknown name and the value of the wrong kind, so a file carrying one of them was edited
 * by hand.
 *
 * Writing the line layer goes through the `policies` slot of the line's record in `state.json` from
 * this one place (`ledger.cycles.setPolicy` goes through the same slot), read and rewritten as a whole
 * document, past the init gate first, holding the record tree's lock throughout. Writing the machine
 * layer is one record file's write under the lock of the record directory it lives in
 * (`<home>/.superworker/meta/ledger.lock`) — the same protocol, its own file, never the project
 * tree's.
 */

/**
 * One host's bound model selection, keyed by the host that owns it: `{ dsh: "zhipu/glm-5.3-flash",
 * antigravity: { model: "hydrogen", effort: "high" } }`.
 *
 * A route is a name only the host that serves it can read — DSH spells one `provider/model`, another
 * harness spells one its own way — so a single route cannot stand for "the model of this project":
 * inheriting one blanket value across hosts hands a harness a word it cannot resolve. The key is the
 * host, and the value is that host's own **bound selection**: the route plus, where one is stated,
 * the thinking effort bound to it (`ModelSelectionEntry`). The binding is the rule — an effort never
 * lands without the model it belongs to — so a narrower layer restating a host's model without an
 * effort *is* the statement "this model, at its own default effort": the wider layer's effort is
 * never carried onto the newly named model, because silently moving a strong (expensive) effort onto
 * a different model is exactly the bill the binding exists to prevent. An entry without an effort,
 * and an older record's bare route string, read the same way: the model, at its default. A host
 * with no key here reads as "this host's own default (model and effort)", the only answer one host
 * may give about another.
 */
export type ConfigRouteMap = Readonly<ModelRouteMap>;

/** The bound selection one host's entry resolves to: the model, and the effort when one is stated. */
export type ConfigSelection = ModelSelectionEntry;

/**
 * A setting value: word, number, true/false, or a host-keyed route map (the one `routes` kind).
 *
 * A route map is one cell of one layer, but it does not travel the chain as a whole: the `routes` kind
 * reads per host, so the value in force is the layers' maps laid one on another with the narrower
 * layer winning **for each host separately** (`chainValues`). One layer naming the host it cares about
 * therefore never silences a wider layer's answer for the hosts it did not mention — which is the
 * whole point of keying by host: a harness's route is that harness's business, and stating one is not
 * a statement about the rest.
 */
export type ConfigValue = string | number | boolean | ConfigRouteMap;

/**
 * The layer one verb works on, named explicitly by the caller: one layer at a time, and there is no
 * default layer. `project` is the project root's own file, `global` is this machine's, `cycle` is one
 * line's own layer (it rides on the line record) and `node` is one node's own file.
 */
export type ConfigLayer =
  | { readonly project: true }
  | { readonly global: true }
  | { readonly cycle: string }
  | { readonly node: string };

/**
 * The reading of one setting: the value in force, and the layer it came from.
 *
 * `source` is spelled in the value's own shape. A scalar value's source is one layer word, because a
 * scalar cell is one statement. A host-keyed cell (`routes`) is several statements that can come from
 * several layers at once — a line stating its own harness's route while the project keeps the other
 * harness's — so its source is a map keyed the same way the value is, and `sources` carries it.
 *
 * `sources` is present exactly for a `routes` cell that states at least one host, and absent for every
 * scalar. It is absent for a legacy bare-word cell too: that shape names no host, so there is no key
 * to put a layer under (the one host it resolves for is the one reading the record, `routeForHostOf`).
 */
export interface ConfigReading {
  readonly value: ConfigValue | null;
  /**
   * The layer the cell's value in force came from. For a host-keyed cell this is the narrowest layer
   * that stated anything about it — a true statement about the cell, not about any one host; ask
   * `sources` for "why is this host on that route".
   */
  readonly source: ConfigSource;
  /** A host-keyed cell's layer per host, spelled like the value it describes. Absent for a scalar. */
  readonly sources?: Readonly<Record<string, ConfigSource>>;
}

/**
 * The config namespace: reading and writing along one settings chain, these seven verbs. Each takes
 * an optional directory to work in (the handle's project root when left out).
 */
export interface ConfigNamespace {
  /** Read one setting up to the named layer (the two wide layers when no layer is named); the value and its source. */
  get(key: string, at?: ConfigLayer, dir?: string): Promise<ConfigReading>;
  /** Write one setting onto exactly the named layer. */
  set(key: string, value: ConfigValue, at: ConfigLayer, dir?: string): Promise<void>;
  /** Take one setting off exactly the named layer, so the next layer shows through. */
  unset(key: string, at: ConfigLayer, dir?: string): Promise<void>;
  /**
   * Lay one host's selection onto exactly the named layer's `routes` cell, keeping the other hosts'
   * entries: the layer's own cell is read, that one key is laid on and the cell is written back —
   * read, merge and write inside the same lock `set` holds, so two calls each naming one host queue
   * behind one another and both entries land. The route is the older bare spelling (the model at
   * its default effort) or the bound entry object carrying its effort; a cell that states nothing
   * (or a legacy bare word) merges over an empty map, and a knob that takes no map is refused at
   * the door.
   */
  setRoute(
    key: string,
    host: string,
    route: string | ModelSelectionEntry,
    at: ConfigLayer,
    dir?: string,
  ): Promise<void>;
  /**
   * Take one host's entry off exactly the named layer's `routes` cell, keeping the others, under the
   * same lock `unset` holds. When the last entry goes the cell itself comes off the layer (an empty
   * map on disk is a hand edit with no meaning to honour), and a cell that stated nothing lands
   * there as well — taking one host's entry off an absent cell reads the same as taking the cell off.
   */
  unsetRoute(key: string, host: string, at: ConfigLayer, dir?: string): Promise<void>;
  /** Every setting with the value in force and its source, up to the named layer. */
  list(at?: ConfigLayer, dir?: string): Promise<Record<string, ConfigReading>>;
  /**
   * The names the settings verbs accept here, sorted. No layer named: the knob list in force narrowed
   * to the names that take one of the two wide layers, which is what a `get` / `set` / `unset` answer
   * is about on the wide layers (the project pane's vocabulary). A layer named: every knob that layer
   * takes — naming `--cycle <id>` widens `key` to the line's own policies, which no wide layer carries.
   * A name narrowed to the machine layer alone is on the wide list too: refusing it here would leave a
   * knob doctor lists and `list` prints with no word able to name it. A caller printing the vocabulary
   * prints these names.
   */
  keys(at?: ConfigLayer, dir?: string): Promise<string[]>;
  /**
   * The names the write verbs (`set` / `unset`) accept at the named layer (project layer when
   * omitted), sorted: every knob whose declared layers include that single target layer.
   */
  writableKeys(at?: ConfigLayer, dir?: string): Promise<string[]>;
}

// ── the knob list: kind, layers, default ─────────────────────────────────────

/**
 * The kind of a value: numeric / integer / count / word / switch / routes, six and no others.
 *
 * `routes` is the one kind whose value is a table rather than a scalar: a host-keyed route map, for
 * the knobs that name a model. It is a kind of its own rather than six `word` knobs or a free-form
 * object because the *shape* is the rule the engine enforces — a host name keying one opaque route —
 * while which routes exist is the serving host's business and is never judged here.
 */
export type ConfigKind = 'number' | 'integer' | 'count' | 'word' | 'switch' | 'routes';

/** The layer names on the resolution chain, narrowest first. */
export type ConfigLayerName = 'node' | 'cycle' | 'project' | 'global';

/** The source layer of one reading; `builtin` is the declaration's default, where it lands when nobody on the chain said anything. */
export type ConfigSource = ConfigLayerName | 'builtin';

/** A factory value that is worked out per project rather than written down (the worktree mode follows the project). */
export type ConfigDefault = ConfigValue | ((root: string) => ConfigValue);

/** One knob-list cell: kind, factory default, the vocabulary of a word, which layers it accepts, a one-line description. */
export interface KnobSpec {
  readonly kind: ConfigKind;
  /**
   * The factory value in force when nobody on the chain states anything: a literal, or a function of the
   * project root for a value worked out per project. A declaration that leaves the key out is refused
   * when the list is merged, and so is one stating `null` — a default is required and may not be null,
   * except in the two shapes of absence that are a reading rather than a gap: a knob that takes no wide
   * layer (no wide reader exists, so `null` never reaches one), and a free-word knob (no vocabulary to
   * fall back into, so "no word" is a real answer on every layer it takes). The line's model route is
   * the second shape today: unset everywhere, the call and the host's own default decide. A default that
   * is not of its own kind is a broken cell wherever it comes from: it keeps out of the merged list, so
   * the knob reads as unknown and doctor names the plugin and the knob.
   */
  readonly default: ConfigValue | ConfigDefault | null;
  /** The vocabulary of a word; absent means any word is taken. */
  readonly values?: readonly string[];
  /**
   * The smallest whole number a count takes, stated by the knob's own cell; absent keeps the kind's
   * own floor of 0. The knob gate (`parseKnobValue`) applies it wherever the kind gate runs — write
   * side, layer reading, defaults — so a stated value below the floor is refused on a write exactly
   * as it is skipped on a read, the way a value outside the kind is. Only a count carries one (a
   * floor on another kind is a declaration problem), and it is a whole number 1 and up when stated.
   */
  readonly floor?: number;
  /** Which layers this knob accepts; absent takes all four (the reading of a plugin knob). */
  readonly layers?: readonly ConfigLayerName[];
  readonly summary: string;
}

/** All four layers of the resolution chain, narrowest first. */
export const CHAIN_LAYERS: readonly ConfigLayerName[] = ['node', 'cycle', 'project', 'global'];

/** The layers a built-in setting accepts: a setting governs the whole project or the whole machine, and the two narrow layers have no reader. */
export const SETTING_LAYERS: readonly ConfigLayerName[] = ['project', 'global'];

/** The settings the core itself reads. Vocabulary and defaults are in the table below. The line policies live here too: a line policy is a knob the line layer takes, and `config set --cycle` is their door. */
export const BUILTIN_KNOBS: Readonly<Record<string, KnobSpec>> = {
  max_agents: {
    kind: 'integer',
    default: 3,
    layers: SETTING_LAYERS,
    summary: 'how many subagents one session may have in flight at once',
  },
  node_review_rounds: {
    kind: 'count',
    default: 0,
    layers: CHAIN_LAYERS,
    summary: "how many independent review rounds one node may run inside itself: 0 skips the review-fix loop, unlimited keeps it until the criticals are gone",
  },
  on_review_limit: {
    kind: 'word',
    values: ['stop', 'continue'],
    default: 'stop',
    layers: CHAIN_LAYERS,
    summary: "what a node does when its capped review rounds end with a critical still open: stop and report to a person, or note the item and carry on to the wrap-up",
  },
  worktree_mode: {
    kind: 'word',
    values: ['off', 'fork', 'reuse'],
    // Worked out per project: a git project forks by default, anything else works on the main tree.
    // `.git` is a directory in a checkout and a file in a linked worktree, so the question is whether
    // the position is occupied at all (`fs-helpers.isOccupied`), not whether it is a directory.
    default: (root: string) => (isOccupied(join(root, '.git')) ? 'fork' : 'off'),
    layers: ['cycle', 'project', 'global'],
    summary: 'whether a node gets a worktree of its own: fork by default in a git project, off otherwise; resolves cycle > project > global > factory default',
  },
  [STARTER_PRESET_KNOB]: {
    kind: 'word',
    values: STARTER_PRESET_NAMES,
    default: DEFAULT_STARTER_PRESET,
    // The machine layer alone: the starter preset names what *new* workspaces begin with, and a
    // project layer has nothing to say about it — a project is decoupled from this setting at
    // `init`, where its own preset fields land.
    layers: ['global'],
    summary: 'which starter preset a new workspace begins with (`code` or `general`): the one `init` lands into a fresh config.json',
  },
  when_shelved: {
    kind: 'word',
    values: ['stop', 'continue'],
    default: 'stop',
    layers: ['cycle', 'project', 'global'],
    summary: 'what this line does when a node comes back not delivered: stop and wait for a person, or mark it shelved and carry on; a line that states none inherits the project layer, then the machine layer',
  },
  parallel: {
    kind: 'integer',
    default: 1,
    layers: ['cycle', 'project', 'global'],
    summary: "how many nodes this line holds and how many sessions it opens at once (a cap: whether they can run side by side is the graph's call); a line that states none inherits the project layer, then the machine layer",
  },
  model: {
    kind: 'routes',
    // No factory value: the call that opens the session decides when no layer — node, line, project
    // or machine — states a route. A free-word cell has no vocabulary to fall back into
    // (`assertDefault`).
    default: null,
    layers: CHAIN_LAYERS,
    summary: "which model the sessions this node, line or workspace opens use, per host: a map of host name to that host's own bound selection — the route, with an optional thinking effort beside it (`{\"dsh\": {\"model\": \"provider/model\", \"effort\": \"high\"}}`; a bare route string reads as the model at its default effort). The map is laid on host by host (node > cycle > project > global): a narrower layer stating one host leaves every other host on the wider layer's entry, and restating a host's model without an effort resets that host to the new model's default effort — an effort is bound to its model and never carried across a model change. Only a host no layer names opens on that host's own default, which is the only thing one host may say about another; a call's own --model wins over the whole chain",
  },
  host: {
    kind: 'word',
    default: null,
    // The project layer is not here on purpose: a host choice is this machine's and this person's,
    // while the project file travels with the repository into other machines that may not run that
    // harness at all. What a project says about "where its work goes by default" is the panel's own
    // dispatch switch, which lives on the machine layer; a project file naming a host would be a
    // second, worse answer to that question. A line and a node are work in hand, and work in hand is
    // routed on purpose.
    layers: ['node', 'cycle'],
    summary: "which harness opens this cell (e.g. dsh, antigravity); resolves node > cycle, and unset everywhere leaves the driving host in charge",
  },
};

/** Who declares a cell: the engine's own list (the gate applies) or a plugin's `plugin.json` data (the gate is not put on it). */
export type KnobDeclarant = 'engine' | 'plugin';

/** The merge point of the knob list: the core built-ins plus the plugin declarations. A built-in name keeps its own cell and declarations are appended after it. */
export function knobSpecs(
  declared: Readonly<Record<string, KnobSpec>> = {},
): Record<string, KnobSpec> {
  const out: Record<string, KnobSpec> = {};
  for (const [name, cell] of Object.entries(BUILTIN_KNOBS)) {
    assertDefault(name, cell);
    out[name] = { ...cell };
  }
  for (const [name, cell] of Object.entries(declared)) {
    if (Object.hasOwn(out, name)) continue;
    assertDefault(name, cell, 'plugin');
    const merged: KnobSpec = { layers: [...CHAIN_LAYERS], ...cell };
    // A stated default that cannot be honoured is a broken cell: it keeps out of the list instead of
    // stopping every read (the plugin door drops the same cell before it gets here, and doctor says why).
    if (defaultFits(merged)) out[name] = merged;
  }
  return out;
}

/** Whether a cell's stated default can be honoured by it: a cell stating none or `null` keeps the plugin door's meaning, and a function is worked out when it is read. */
function defaultFits(spec: KnobSpec): boolean {
  const stated = spec.default;
  if (stated === undefined || stated === null || typeof stated === 'function') return true;
  return parseKnobValue(spec, stated) !== null;
}

/**
 * The declaration gate: a setting the engine declares carries a factory value — written down or
 * worked out from the project root — and a declaration that leaves it out, states `null` (unless the
 * knob's absence is itself a reading — see `KnobSpec.default`), or states a literal that is not of
 * its own kind is refused right here, at the moment the list is merged, naming the setting. A plugin
 * declaration is not put through this gate: `null` keeps its "no factory value" meaning, and the kind
 * of a declared default is judged where the declaration is read (`declaredKnobSpecs`) — a cell that
 * cannot be honoured keeps out of the list, and doctor says why.
 */
export function assertDefault(
  name: string,
  spec: KnobSpec,
  declaredBy: KnobDeclarant = 'engine',
): void {
  const stated = spec.default;
  if (stated === undefined) {
    throw new TypeError(
      `the setting ${JSON.stringify(name)} has no default: every declaration carries one ` +
        '(a literal, or a function of the project root)',
    );
  }
  if (stated === null) {
    if (declaredBy === 'plugin') return;
    // Two shapes of absence are a reading rather than a gap (see `KnobSpec.default`): a knob that
    // takes no wide layer has no wide reader to reach, and a free-word knob has no vocabulary to
    // fall back into — the line's model route is the one such cell, and it says `null` because a
    // route map has no factory value to state: which hosts exist is the deployment's answer.
    if (!acceptedLayers(spec).some((layer) => layer === 'project' || layer === 'global')) return;
    if (spec.kind === 'word' && spec.values === undefined) return;
    if (spec.kind === 'routes') return;
    throw new TypeError(
      `the setting ${JSON.stringify(name)} has a default of null: a default is required and may not ` +
        'be null (a literal, or a function of the project root)',
    );
  }
  // A value worked out per project is checked when it is read (it takes the project root).
  if (typeof stated === 'function') return;
  if (declaredBy === 'plugin') return;
  if (parseKnobValue(spec, stated) === null) {
    throw new TypeError(
      `the setting ${JSON.stringify(name)} has a default that is not a ${spec.kind}: ${JSON.stringify(stated)}`,
    );
  }
}

/** Which layers a knob accepts: what its cell declares is followed, otherwise all four are taken. */
export function acceptedLayers(spec: KnobSpec): readonly ConfigLayerName[] {
  return spec.layers ?? CHAIN_LAYERS;
}

/**
 * The knob names readable along the inheritance chain ending at `layer` (or the two wide layers
 * when omitted), sorted.
 */
export function readableKnobNames(
  specs: Readonly<Record<string, KnobSpec>>,
  layer?: ConfigLayerName,
): string[] {
  const wanted: readonly ConfigLayerName[] = layer === undefined
    ? ['project', 'global']
    : CHAIN_LAYERS.slice(CHAIN_LAYERS.indexOf(layer));
  return Object.keys(specs)
    .filter((name) => acceptedLayers(specs[name]!).some((accepted) => wanted.includes(accepted)))
    .sort();
}

/**
 * The knob names writable at the single target `layer` (default: `project`), sorted.
 */
export function writableKnobNames(
  specs: Readonly<Record<string, KnobSpec>>,
  layer: ConfigLayerName = 'project',
): string[] {
  return Object.keys(specs)
    .filter((name) => acceptedLayers(specs[name]!).includes(layer))
    .sort();
}

/**
 * Whether a knob's value in force lets a gated cell through — a guide's `when_knob`, a plugin's own
 * switch: stated on the chain, and neither the switch's `off` nor the count's `0` nor the "nobody
 * said anything" `null` of a knob without a factory value. Those are the three spellings of "this
 * knob is dormant" across the kinds the settings chain carries, judged here so every reader keeps
 * the one rule.
 */
export function knobInForce(value: ConfigValue | null | undefined): boolean {
  return value !== undefined && value !== null && value !== 'off' && value !== 0;
}

/**
 * Why one engine knob's cell is moot given the chain's values in force — the reason a dormancy mark
 * spells, or `undefined` when the knob governs. The engine declares one such rule itself: a review
 * ceiling of 0 skips the review-fix loop (`node_review_rounds`' summary says so), so
 * `on_review_limit` — what a node does when the capped rounds end with a critical still open — has
 * nothing left to govern. The describe listing, the run doc's settings lines and any other reader
 * of that dormancy ask here, so the rule lives once.
 */
export function mootOf(key: string, chain: Readonly<Record<string, ConfigReading>>): string | undefined {
  if (key === 'on_review_limit' && chain['node_review_rounds']?.value === 0) return 'node_review_rounds = 0';
  return undefined;
}

/**
 * One knob of a merged list: only a name the table owns counts. Every object inherits `constructor`,
 * `toString`, `__proto__` and the like, so a membership test that walks the prototype would read those
 * as settings and hand back a function where a value belongs; the table owns the knob list, and nothing
 * else does.
 */
function knobOf(
  specs: Readonly<Record<string, KnobSpec>>,
  key: string,
): KnobSpec | undefined {
  return Object.hasOwn(specs, key) ? specs[key] : undefined;
}

// ── the shape of a value: one gate per kind ──────────────────────────────────

/**
 * The one reading of an integral value — the twin core the two integral kinds (`integer`, `count`)
 * share: a boolean never becomes a number, an integer string takes `1_000` = 1000 (underscores
 * between digits are typography) and nothing else (`4.0`, `0x10` are not taken), and a number is
 * judged against the on-disk `literal` (a JS number has no integer/float distinction, so only the
 * text tells `4` from `4.0`, and the latter is not taken). The whole number comes back, or `null`;
 * each kind applies its own floor after it (`parseConfigValue`).
 */
function parseIntegralText(value: unknown, literal?: string): number | null {
  if (typeof value === 'boolean') return null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!/^[+-]?\d+(?:_\d+)*$/.test(text)) return null;
    value = Number(text.replace(/_/g, ''));
  }
  if (typeof value === 'number') {
    if (literal !== undefined && !/^-?\d+$/.test(literal)) return null;
    return Number.isInteger(value) ? value : null;
  }
  return null;
}

/**
 * One value of one kind, moved into the knob's own domain; `null` when it does not move.
 * A boolean never becomes a number: it is a decision JSON spells out, and reading it as 1 would go wrong.
 * Number spellings: an integer string takes `1_000` = 1000 (underscores between digits are typography), and
 * `4.0` or `0x10` are not taken at all; a numeric string only takes a decimal spelling.
 *
 * A numeric kind takes positive values only — `integer` at least 1, `number` above 0 — and that boundary
 * is written here, once: the write gate and the layer-file reading both come through this function, so a
 * hand-written `-1` on disk is skipped exactly as `set` refuses it instead of being read as a value in
 * force. `count` is the one exception, and a spelled-out one: it takes a whole number 0 and up — the
 * stated 0 means "this many, and that is none" — plus the exact word `unlimited` for a bound that is
 * not there at all; `unset` stays outside this gate as the way a layer says nothing at all, so a count
 * knob's 0, `unlimited` and unset are three different answers. The two integral kinds share the one
 * reading of an integral value (`parseIntegralText`) and each states only its own floor and word here.
 */
export function parseConfigValue(
  kind: ConfigKind,
  value: unknown,
  values?: readonly string[],
  literal?: string,
): ConfigValue | null {
  if (kind === 'integer') {
    const parsed = parseIntegralText(value, literal);
    return parsed !== null && parsed >= 1 ? parsed : null;
  }
  if (kind === 'count') {
    // The word is exact: `unlimited` is the one spelling of "no bound at all", and every other
    // word is refused just as it is for the word kinds. The numeric spellings are the integer's
    // (the shared integral reading), down to the on-disk literal rule — `2.5` or `4.0` written
    // into a count cell is not taken — and the floor is the count's own: a whole number 0 and up.
    if (typeof value === 'string' && value.trim() === 'unlimited') return 'unlimited';
    const parsed = parseIntegralText(value, literal);
    return parsed !== null && parsed >= 0 ? parsed : null;
  }
  if (kind === 'number') {
    if (typeof value === 'boolean') return null;
    if (typeof value === 'string') {
      const text = value.trim();
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
      value = Number(text);
    }
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  }
  if (kind === 'word') {
    if (typeof value !== 'string') return null;
    return values === undefined || values.includes(value) ? value : null;
  }
  if (kind === 'routes') {
    /* The legacy shape is read, never written: a build before this kind could store one word for "the
     * model" whole, and a hand-edited file may still carry one. Reading it here keeps such a file
     * loadable (the value then resolves for the driving host alone — see `routeForHostOf`); every write
     * goes through the words layer, which spells a bare route into its host's key before it lands. */
    if (typeof value === 'string') {
      const word = value.trim();
      return word.length === 0 ? null : word;
    }
    return parseRouteMap(value);
  }
  if (kind === 'switch') {
    return value === 'on' || value === 'off' ? value : null;
  }
  return null;
}

/**
 * One host-keyed route map, moved into the knob's own domain; `null` when it does not move.
 *
 * The shape is the whole rule this gate enforces, and it is deliberately the *only* rule: a plain
 * object whose every key is a non-empty host name and every value that host's own entry — a
 * non-empty route (the older spelling, the model at its default effort), or the bound entry object
 * `{"model": route, "effort": effort}` where the model is required and the effort optional. Nothing
 * here judges what a route or an effort looks like — `provider/model` is one harness's spelling and
 * another's is a bare alias, and the effort is that harness's own reasoning-level word — because a
 * word only its own host can resolve is exactly the fact this kind exists to keep. The one thing
 * judged about the binding is its shape: an entry carrying an effort without a model is refused,
 * whole, exactly as the write side refuses it.
 * An empty map is refused rather than read as "nothing stated": a layer that wants to say nothing
 * leaves the key out (`unset`), so `{}` on disk is a hand edit with no meaning to honour. The one
 * string form taken is the legacy one (`parseRouteMap` never sees it) — see {@link legacyRouteOf}.
 */
function parseRouteMap(value: unknown): ConfigRouteMap | null {
  if (!isJsonObject(value)) return null;
  const out: Record<string, string | ModelSelectionEntry> = {};
  const keys = Object.keys(value as Record<string, unknown>);
  if (keys.length === 0) return null;
  for (const key of keys) {
    if (typeof key !== 'string' || key.trim().length === 0) return null;
    const entry = (value as Record<string, unknown>)[key];
    // The older entry spelling: the route alone, which reads as the model at its default effort.
    if (typeof entry === 'string') {
      if (entry.trim().length === 0) return null;
      out[key] = entry;
      continue;
    }
    // The bound entry: the model is required, the effort may ride beside it — and an effort
    // without a model is refused here exactly as the write side refuses it, because an orphan
    // effort has nothing to be bound to.
    if (!isJsonObject(entry)) return null;
    if (Object.keys(entry).some((field) => field !== 'model' && field !== 'effort')) return null;
    const model = entry['model'];
    const effort = entry['effort'];
    if (typeof model !== 'string' || model.trim().length === 0) return null;
    if (effort !== undefined && (typeof effort !== 'string' || effort.trim().length === 0)) return null;
    const trimmedEffort = effort === undefined ? undefined : effort.trim();
    out[key] = trimmedEffort === undefined ? { model } : { model, effort: trimmedEffort };
  }
  return out;
}

/**
 * The one route a `routes` value states for one host, or `undefined` when it states none for it.
 *
 * Two shapes are read, and they are not the same statement:
 *
 * - a **map** names its hosts, so the answer is the entry under `host` — a host the map does not
 *   name gets no route at all, which is the reading this kind exists for: one host never speaks for
 *   another;
 * - a **bare string** is the legacy shape a build before this kind could write, where one word stood
 *   for "the model" whole. It is read as that one route **for the host reading it and no other**
 *   (`host === drivingHost`) — the same meaning as if the file had said `{ [drivingHost]: word }`.
 *   A legacy word is one harness's spelling, so handing it to a different harness is exactly the
 *   leak this kind removes; doctor names the file so the person can rewrite it once.
 *
 * Neither shape is judged for what a route looks like: only the serving host knows that.
 *
 * The route is the model half of the host's **bound selection**: the entry object may carry a
 * thinking effort beside the model, and this reader hands both back (`selectionForHostOf`) so a
 * caller that spells selections can carry the effort with it. An effort an entry states without a
 * model never gets this far — the map gate refuses the whole cell first.
 */
export function selectionForHostOf(
  value: ConfigValue | null | undefined,
  host: string | undefined,
  drivingHost: string | undefined,
): ConfigSelection | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const word = value.trim();
    if (word.length === 0) return undefined;
    if (host === undefined || drivingHost === undefined) return undefined;
    return host === drivingHost ? { model: word } : undefined;
  }
  if (typeof value !== 'object') return undefined;
  if (host === undefined) return undefined;
  const held = (value as ConfigRouteMap)[host];
  if (typeof held === 'string') return held.trim().length > 0 ? { model: held } : undefined;
  if (isJsonObject(held)) {
    if (Object.keys(held).some((key) => key !== 'model' && key !== 'effort')) return undefined;
    const model = held['model'];
    if (typeof model !== 'string' || model.trim().length === 0) return undefined;
    const effort = held['effort'];
    if (effort === undefined) return { model };
    if (typeof effort !== 'string') return undefined;
    const trimmedEffort = effort.trim();
    return trimmedEffort.length === 0 ? undefined : { model, effort: trimmedEffort };
  }
  return undefined;
}

/**
 * The one model route a `routes` value states for one host, or `undefined` when it states none for
 * it — the model half of the bound selection (`selectionForHostOf`), for every caller that only
 * speaks in routes and never judges an effort.
 */
export function routeForHostOf(
  value: ConfigValue | null | undefined,
  host: string | undefined,
  drivingHost: string | undefined,
): string | undefined {
  return selectionForHostOf(value, host, drivingHost)?.model;
}

/**
 * Whether one parsed value sits under a count's own floor: the half of the count gate the kind does
 * not know (`parseConfigValue` takes no knob), shared by the knob gate (`parseKnobValue`) and the
 * declaration checks, so a default and a stated value both read "below the floor"
 * the one way. A floor of 0 — the kind's own, and what an absent floor spells — puts nothing under it.
 */
export function underCountFloor(floor: number | undefined, parsed: ConfigValue): boolean {
  return typeof parsed === 'number' && (floor ?? 0) > parsed;
}

/**
 * The one gate a knob's value passes: the kind's own gate (`parseConfigValue`), then the knob's own
 * floor. A count carries the kind's three answers unchanged unless its cell raises the floor, and a
 * stated value below that floor is refused on a write exactly as it is skipped on a layer read — the
 * boundary travels with the knob, not with the caller. Every caller that holds a spec comes through
 * here; the bare kind gate stays for the callers that judge a kind alone (the line policies, and the
 * declaration checks that run before a spec exists to hold the floor).
 */
export function parseKnobValue(
  spec: Pick<KnobSpec, 'kind' | 'values' | 'floor'>,
  value: unknown,
  literal?: string,
): ConfigValue | null {
  const parsed = parseConfigValue(spec.kind, value, spec.values, literal);
  if (parsed === null || underCountFloor(spec.floor, parsed)) return null;
  return parsed;
}

/**
 * The factory value of a knob: what the cell states, or what its function works out from the project
 * root. A plugin cell stating `null` reads as no value (the engine's own cells never state it).
 */
function defaultOf(spec: KnobSpec, root: string): ConfigValue | null {
  const stated = spec.default;
  if (stated === null) return null;
  const value = typeof stated === 'function' ? stated(root) : stated;
  return parseKnobValue(spec, value);
}

/**
 * What a `routes` value takes, spelled once: the write gate's refusal (`refuseMessage`) and the
 * record-side line-policy writer's refusal (`policyValueForRecord` in `cycles.ts`) both name the
 * expectation with these words, so the sentence cannot drift apart between the two gates.
 */
export function routesExpectation(): string {
  return (
    'a map of host name to that host\'s own model route (for example {"dsh": "provider/model"} or ' +
    '{"dsh": {"model": "provider/model", "effort": "high"}}; an effort never lands without its model)'
  );
}

/** The refusal sentence of the write side: it names the key and what this kind takes (a knob with a vocabulary names the vocabulary along with it, and a count with its own floor names the floor). */
function refuseMessage(key: string, spec: KnobSpec, value: unknown): string {
  const read = JSON.stringify(value) ?? String(value);
  if (spec.kind === 'number') return `${key} wants a positive number, but read ${read}`;
  if (spec.kind === 'integer') return `${key} wants a positive integer, but read ${read}`;
  if (spec.kind === 'count') {
    const floor = spec.floor ?? 0;
    const range = floor > 0 ? `a whole number ${floor} and up, or unlimited` : 'a whole number 0 or up, or unlimited';
    return `${key} wants a count (${range}), but read ${read}`;
  }
  if (spec.kind === 'switch') return `${key} wants on or off, but read ${read}`;
  if (spec.kind === 'routes') {
    return `${key} wants ${routesExpectation()}, but read ${read}`;
  }
  if (spec.values !== undefined) {
    return `${key} wants one of ${JSON.stringify(spec.values)}, but read ${read}`;
  }
  return `${key} wants a word, but read ${read}`;
}

/**
 * The refusal of a name that is not on the list, in the one spelling every verb uses: the code, the
 * sentence and the list of configurable names are written here, and the verbs only hand in the file
 * they were pointed at (the project layer of the directory being asked).
 */
function unknownKeyRefusal(
  path: string,
  key: string,
  specs: Readonly<Record<string, KnobSpec>>,
): RecordError {
  return new RecordError(
    'unknown_key',
    path,
    `unknown key ${JSON.stringify(key)}; configurable: ${Object.keys(specs).sort().join(', ')}`,
  );
}

/**
 * The refusal of a layer the knob does not take, in the one spelling every verb uses: the layers it does
 * take are read off the knob, and `did` is the verb's own half of the sentence — `nothing was written`
 * for the two write verbs, `nothing was read` for `get`.
 */
function layerNotAllowedRefusal(
  path: string,
  key: string,
  spec: KnobSpec,
  layer: ConfigLayerName,
  did: string,
): RecordError {
  return new RecordError(
    'layer_not_allowed',
    path,
    `${key} does not take the ${layer} layer (it takes: ${acceptedLayers(spec).join(', ')}); ${did}`,
  );
}

/**
 * The flag spelling that names each narrow layer on a settings line: the hint a wide read's refusal
 * prints when the knob asked takes no wide layer at all, read off the knob's own accepted layers —
 * a declaration narrowed to one narrow layer gets that layer's word, never a fixed one.
 */
function narrowLayerHints(layers: readonly ConfigLayerName[]): readonly string[] {
  return layers.map((layer) => (layer === 'cycle' ? '--cycle <id> names the line' : '--node <id> names the node'));
}

// ── the layer a verb points at ──────────────────────────────────────────────

/**
 * The layer a verb points at, already read out of its spelling. A union, not one shape with two optional
 * ids: which id a layer needs is stated by the layer itself, so a reading or a writing of the line layer
 * cannot be written without the line it belongs to, and the two wide layers carry no id at all.
 */
type LayerPoint =
  | { readonly layer: 'project' }
  | { readonly layer: 'global' }
  | { readonly layer: 'cycle'; readonly cycle: string }
  | { readonly layer: 'node'; readonly node: string };

/** What one verb does with its layer, for the refusal sentence: a write names the layer it writes, a read the layer it reads up to. */
const LAYER_VERBS: Readonly<Record<string, string>> = {
  set: 'writes',
  unset: 'writes',
  get: 'reads up to',
  list: 'reads up to',
};

/**
 * Read the layer out of its spelling: exactly one of the four has to be named. None named, two named,
 * or a spelling that is not an object at all is refused on the spot — there is no default layer.
 */
function layerPointOf(at: ConfigLayer | undefined, verb: string): LayerPoint {
  const does = LAYER_VERBS[verb] ?? 'works on';
  if (!isJsonObject(at)) {
    throw new TypeError(`${verb} needs the layer it ${does}: project / global / cycle / node.`);
  }
  const named: LayerPoint[] = [];
  const raw = at as Record<string, unknown>;
  if (raw['project'] === true) named.push({ layer: 'project' });
  if (raw['global'] === true) named.push({ layer: 'global' });
  const cycle = raw['cycle'];
  if (typeof cycle === 'string' && cycle !== '') named.push({ layer: 'cycle', cycle });
  const node = raw['node'];
  if (typeof node === 'string' && node !== '') named.push({ layer: 'node', node });
  if (named.length !== 1) {
    throw new TypeError(`${verb} points at one layer at a time: project / global / cycle / node.`);
  }
  return named[0]!;
}

/**
 * The directory one verb works in: the handle's own project root when none is named; a named directory
 * has to hold a `.superworker` itself, because guessing upward would read a wider project's settings without
 * the caller noticing. A relative path is taken against the process's current directory.
 *
 * The handle's own root is a directory like any other here, and the same `.superworker` refusal applies to it: a
 * fork-mode node works in its own worktree, and that checkout carries no `.superworker` of
 * its own (the records stay out of every repository), so the answer an agent gets there has to be "this is
 * not a superworker project" — never the main tree's settings read quietly from a wider layer.
 */
function rootOf(dir: string | undefined, fallback: string, requireProject = true): string {
  let root: string;
  if (dir === undefined || dir === null) {
    root = fallback;
  } else {
    if (typeof dir !== 'string' || dir === '') {
      throw new TypeError('the directory a setting verb works in has to be a non-empty path');
    }
    root = resolve(dir);
  }
  if (requireProject && !isDirectoryThere(join(root, RECORD_DIR_NAME))) {
    throw new RecordError(
      'not_a_project',
      root,
      `${root} holds no ${RECORD_DIR_NAME} of its own: this is not a superworker project root. Pass the directory of ` +
        'a superworker project (a directory with a .superworker in it); no directory above it is tried instead.',
    );
  }
  return root;
}

// ── reading: layer by layer from the bottom ─────────────────────────────────

/**
 * Where the knobs a plugin declares come in from: a table the caller already read (the package entry for one
 * call reads the plugin folder once and hands the same copy to every reader in that call), or a reader that
 * goes and gets them for the directory being asked. The handle uses the reader: `open` keeps no plugin table
 * of its own, so the folder on disk is the answer on the call that asks, exactly as it is for every other
 * reader of a declaration.
 */
export interface DeclaredKnobSource {
  /** The knobs a plugin declares, merged into the built-in list (a built-in name keeps its own cell). */
  readonly declaredKnobs?: Readonly<Record<string, KnobSpec>>;
  /** The same table, read for the project being asked when the caller holds none. */
  readonly declaredKnobsOf?: (root: string) => Promise<Readonly<Record<string, KnobSpec>>>;
}

/** The context of `resolveConfig`: the line and node layers enter the reading only when named; home and plugin declarations go the same way as in the namespace. */
export interface ConfigResolutionOptions extends DeclaredKnobSource {
  readonly cycle?: string;
  readonly node?: string;
  readonly homeDir?: string;
}

/** The own options taken when assembling the namespace: where home is shut in, where the plugin declarations come from (not on the frozen surface). */
export interface ConfigNamespaceOptions extends DeclaredKnobSource {
  /** The home of the machine layer (`<home>/.superworker/config.json`); this machine's user home directory by default, which tests shut into a temporary directory. */
  readonly homeDir?: string;
}

/**
 * The merged settings list of one project: the built-ins plus the knobs the plugins of that project declare.
 * An explicit table wins; otherwise the reader is asked with the directory this call was pointed at, so a verb
 * pointed at another project reads that project's declarations (and a handle opened where no plugin directory
 * is reads an empty list, the same way it would read no folders).
 */
export async function specsFor(
  root: string,
  options: DeclaredKnobSource = {},
): Promise<Record<string, KnobSpec>> {
  if (options.declaredKnobs !== undefined) return knobSpecs(options.declaredKnobs);
  if (options.declaredKnobsOf !== undefined) return knobSpecs(await options.declaredKnobsOf(root));
  return knobSpecs();
}

/**
 * Validate a map of node-layer config entries against the merged knob registry (`specs`) and return
 * the normalized values ready to write to `.superworker/nodes/<id>/config.json`. Throws `RecordError`
 * (`unknown_key`, `layer_not_allowed`, `invalid_value`) on any invalid entry, matching `config.set`.
 * `location` is the file the refusal names — the caller says where these entries are bound (the node
 * config a batch row would land, or the project layer a verb writes), so an error never points at a
 * file the entries have nothing to do with.
 */
export function validateNodeConfigEntries(
  location: string,
  raw: Readonly<Record<string, unknown>>,
  specs: Readonly<Record<string, KnobSpec>>,
  rowAt?: number,
): Record<string, ConfigValue> {
  const out: Record<string, ConfigValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    const spec = knobOf(specs, key);
    if (spec === undefined) {
      const err = unknownKeyRefusal(location, key, specs);
      throw rowAt === undefined ? err : new RecordError(err.code, err.path, `row ${rowAt}: ${err.message}`);
    }
    if (!acceptedLayers(spec).includes('node')) {
      const err = layerNotAllowedRefusal(location, key, spec, 'node', 'nothing was written');
      throw rowAt === undefined ? err : new RecordError(err.code, err.path, `row ${rowAt}: ${err.message}`);
    }
    const stored = parseKnobValue(spec, value);
    if (stored === null) {
      const msg = refuseMessage(key, spec, value);
      throw new RecordError('invalid_value', location, rowAt === undefined ? msg : `row ${rowAt}: ${msg}`);
    }
    out[key] = stored;
  }
  return out;
}

/**
 * The one merge of a layer's raw key/value pairs into settings: a name the list does not know is skipped,
 * a known name this layer does not take is skipped, and a value that does not match its kind is skipped —
 * none of the three changes a reading, so this side stays silent about them.
 *
 * Both layers go through here; a layer only fetches its own raw pairs. `literals` is the file layer's
 * extra evidence (the on-disk literal of each top-level number, so `4.0` written into an integer cell is
 * not taken); the line layer has no such text and passes none.
 */
function mergeLayerValues(
  raw: Readonly<Record<string, unknown>>,
  specs: Readonly<Record<string, KnobSpec>>,
  layer: ConfigLayerName,
  literals?: Readonly<Record<string, string>>,
): Record<string, ConfigValue> {
  const out: Record<string, ConfigValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    const spec = knobOf(specs, key);
    if (spec === undefined) continue;
    if (!acceptedLayers(spec).includes(layer)) continue;
    const parsed = parseKnobValue(spec, value, literals?.[key]);
    if (parsed === null) continue;
    out[key] = parsed;
  }
  return out;
}

/**
 * The knobs one file layer declares, parsed by kind. A missing file means an empty table (the ordinary
 * state); everything else is the merge's business (`mergeLayerValues`). A file that cannot be read or
 * parsed is the one thing this refuses, because then no data is there.
 */
async function readLayerValues(
  path: string,
  specs: Readonly<Record<string, KnobSpec>>,
  layer: ConfigLayerName,
): Promise<Record<string, ConfigValue>> {
  const read = await readJsonFile(path, path, { numberLiterals: true });
  if (read.kind === 'missing') return {};
  const data = read.value;
  if (!isJsonObject(data)) {
    throw new RecordError('invalid_config_file', path, `${path} must be a JSON object (key -> value)`);
  }
  return mergeLayerValues(data as Record<string, unknown>, specs, layer, read.numberLiterals);
}

/** The line layer: the knobs recognised in the `policies` slot, read loosely — an unrecognised value counts as unsaid. */
function cycleLayerValues(
  policies: unknown,
  specs: Readonly<Record<string, KnobSpec>>,
): Record<string, ConfigValue> {
  if (!isJsonObject(policies)) return {};
  return mergeLayerValues(policies as Record<string, unknown>, specs, 'cycle');
}

/** Find one line's record in state.json through the engine's one lines reading; an id that is not there reports `cycle_not_found` — the one finding-and-refusing (`cycleRecordOrRefuse`) the cycles verbs and the conductor's line reader answer through too. */
async function cycleRecordOf(paths: RecordPaths, cycleId: string): Promise<CycleRecord> {
  return cycleRecordOrRefuse(paths, await readStateLedger(paths), cycleId);
}

/**
 * A node id that is not on this project's graph reports `node_not_found`: the node layer is never
 * created for the caller.
 *
 * The table comes from the graph's one reading of ideas.json (`readNodeTable`), so this gate asks what
 * that reading hands back and nothing more: a bad document is refused there (one answer for every
 * caller), and the table it does hand back owns only its own keys — an inherited name
 * (`constructor`, `__proto__`, `toString`) is not on the graph, so a write mints no directory for one of
 * them and a read answers from no wider layer.
 */
async function requireNode(paths: RecordPaths, nodeId: string): Promise<void> {
  const { nodes } = await readNodeTable(paths);
  if (!Object.hasOwn(nodes, nodeId)) {
    throw new RecordError('node_not_found', paths.ideasJson, `this project's graph has no node "${nodeId}"`);
  }
}

/**
 * The one line holding this node right now: `null` when no line holds it (then the node has no
 * line-layer value and the line layer is skipped), and a refusal naming the lines when more than one
 * holds it — a record that puts one node in two lines' hands is inconsistent, and guessing which one is
 * meant would answer with a value that is not in force. The claim list is read through the engine's one
 * holder reader (`holdingCycles`), so both on-disk shapes count: the canonical `[{ id, since }]` and
 * the old bare id string. The lines table is handed in: the caller already read it once.
 */
function cycleHoldingNode(ledger: StateLedger, paths: RecordPaths, nodeId: string): string | null {
  const holders = holdingCycles(ledger, nodeId).map((record) =>
    typeof record.id === 'string' ? record.id : '(a line with no id)',
  );
  if (holders.length > 1) {
    throw new RecordError(
      'ambiguous_holder',
      paths.stateJson,
      `the node ${JSON.stringify(nodeId)} is held by ${String(holders.length)} lines at once ` +
        `(${holders.join(', ')}): one node is held by one line at a time, so this node's reading ` +
        'cannot be placed on the line layer; nothing was read from it.',
    );
  }
  return holders[0] ?? null;
}

/**
 * The reading of the chain: the declaration's default underneath, then the wide layers (global →
 * project, unless the caller reads up to the machine layer alone) → the line layer, then the node layer,
 * each laid on top; the one laid on last takes effect, and the source follows the last layer that laid a
 * value. A node read takes the line holding that node as its line layer (see `cycleHoldingNode`).
 */
async function chainValues(
  root: string,
  options: ConfigResolutionOptions,
  narrow: { readonly cycle?: string; readonly node?: string },
  wide: readonly ConfigLayerName[] = ['global', 'project'],
  resolved?: Record<string, KnobSpec>,
): Promise<Record<string, ConfigReading>> {
  const paths = recordPaths(root);
  const specs = resolved ?? (await specsFor(root, options));
  // A knob the chain being read cannot carry has no reading here: a wide reading never answers for a
  // line-only knob (the wide `list` is the project pane's vocabulary — the line's own policies live
  // behind `--cycle`), so it is left out rather than printed at its factory value.
  const chainLayers: readonly string[] = [...wide, ...Object.keys(narrow)];
  const carried = Object.entries(specs).filter(([, spec]) =>
    acceptedLayers(spec).some((layer) => chainLayers.includes(layer)),
  );
  const out: Record<string, ConfigReading> = {};
  for (const [key, spec] of carried) {
    out[key] = { value: defaultOf(spec, root), source: 'builtin' };
  }
  const stated: Array<[ConfigLayerName, Record<string, ConfigValue>]> = [];
  for (const layer of wide) {
    if (layer === 'global') {
      stated.push(['global', await readLayerValues(globalConfigPath(options.homeDir), specs, 'global')]);
    } else if (layer === 'project') {
      stated.push(['project', await readLayerValues(paths.configJson, specs, 'project')]);
    }
  }
  if (narrow.cycle !== undefined || narrow.node !== undefined) {
    // The lines table is read once per reading: a node read takes the line holding that node as its
    // line layer (none means the node has no value there), and a line read names its line.
    const ledger = await readStateLedger(paths);
    const lineId = narrow.cycle ?? (narrow.node === undefined ? null : cycleHoldingNode(ledger, paths, narrow.node));
    if (lineId !== null) {
      const record = cycleRecordOrRefuse(paths, ledger, lineId);
      stated.push(['cycle', cycleLayerValues(record.policies, specs)]);
    }
  }
  if (narrow.node !== undefined) {
    stated.push(['node', await readLayerValues(nodeConfigPath(paths, narrow.node), specs, 'node')]);
  }
  for (const [layer, values] of stated) {
    for (const [key, value] of Object.entries(values)) {
      const spec = specs[key];
      out[key] = spec !== undefined && spec.kind === 'routes'
        ? layRoutes(out[key], value, layer)
        : { value, source: layer };
    }
  }
  return out;
}

/**
 * One `routes` layer laid onto the reading beneath it: the narrower layer's cell wins **host by
 * host**, and every host it does not name keeps the entry — and the source layer — it already had.
 *
 * This is what keying a cell by host is for. A line that routes its sessions to another harness says
 * nothing about the harness it did not name, so reading its whole cell as one unit would silently drop
 * the project's entry for this one. `source` and `sources` therefore move together: `sources` maps each
 * host to the layer that stated **that host's** entry, and `source` stays the layer that spoke most
 * recently, which is a true statement about the cell rather than about any one host.
 *
 * An entry travels **whole**: the narrower layer's selection for a host replaces the wider layer's
 * entry for that host, model and effort together. That is the binding kept honest — a narrower layer
 * that restates a host's model without an effort lands as "the new model at its default effort", not
 * as the old model's effort carried across the model change; and an effort alone can never travel,
 * because the gate refuses an entry that carries one without a model.
 *
 * A legacy bare word is not a map and cannot be keyed for a host it never named, so it travels whole
 * and leaves no per-host source behind: that shape belongs to the host reading the record
 * (`routeForHostOf`), and inventing a key for it here would guess which harness wrote it.
 */
function layRoutes(
  before: ConfigReading | undefined,
  over: ConfigValue,
  layer: ConfigLayerName,
): ConfigReading {
  const wider = before?.value ?? null;
  /* A bare word on either side is the legacy shape: it names no host, so nothing can be keyed and the
   * narrower cell replaces the value whole. A bare *narrower* cell then has no per-host source either —
   * its value is a string, and a string's source is one layer word. */
  if (typeof over !== 'object' || over === null) return { value: over, source: layer };
  const widerMap: ConfigRouteMap = typeof wider === 'object' && wider !== null ? (wider as ConfigRouteMap) : {};
  const overMap = over as ConfigRouteMap;
  const sources: Record<string, ConfigSource> = {};
  /* Every host beneath keeps the layer that stated it; a reading beneath that carries no per-host map
   * credits them to its own `source` (the declaration's `builtin` for every route map the engine ships). */
  for (const host of Object.keys(widerMap)) {
    sources[host] = before?.sources?.[host] ?? before?.source ?? 'builtin';
  }
  for (const host of Object.keys(overMap)) sources[host] = layer;
  return { value: { ...widerMap, ...overMap }, source: layer, sources };
}

/** The chain one named layer asks for: reading up to `global` stops at the machine layer, up to `project` takes both wide layers, and the two narrow layers add themselves on top. */
function chainUpTo(at: LayerPoint | undefined): {
  narrow: { readonly cycle?: string; readonly node?: string };
  wide: readonly ConfigLayerName[];
} {
  if (at === undefined) return { narrow: {}, wide: ['global', 'project'] };
  if (at.layer === 'global') return { narrow: {}, wide: ['global'] };
  if (at.layer === 'project') return { narrow: {}, wide: ['global', 'project'] };
  if (at.layer === 'cycle') return { narrow: { cycle: at.cycle }, wide: ['global', 'project'] };
  return { narrow: { node: at.node }, wide: ['global', 'project'] };
}

/**
 * The reading of the whole chain of one project: the declaration's default underneath, global → project,
 * and the line / node layers when they are named. The namespace's `get` / `list` reach the same reading
 * through a named layer; this entry is the whole chain, for the callers inside the package.
 */
export async function resolveConfig(
  root: string,
  options: ConfigResolutionOptions = {},
): Promise<Record<string, ConfigReading>> {
  return chainValues(root, options, { cycle: options.cycle, node: options.node });
}

/**
 * One node's own layer laid on top of a whole-chain reading the caller already holds: `readings` comes
 * back with that node's settings file merged in, the same way the chain lays it (the narrow layer wins
 * over whatever is beneath), and without re-reading the wide layers the caller has just read. A caller
 * that resolves one chain for a whole round and needs the per-node layer on top of it per slot asks
 * here instead of re-reading the chain once per slot.
 */
export async function withNodeLayer(
  root: string,
  readings: Record<string, ConfigReading>,
  options: ConfigResolutionOptions & { readonly node: string },
): Promise<Record<string, ConfigReading>> {
  const specs = await specsFor(root, options);
  const stated = await readLayerValues(
    nodeConfigPath(recordPaths(root), options.node),
    specs,
    'node',
  );
  const out: Record<string, ConfigReading> = { ...readings };
  for (const [key, value] of Object.entries(stated)) {
    /* The same host-by-host lay the chain makes (`layRoutes`): a node naming one host leaves the other
     * hosts — and their sources — on whatever the line or the project said for them. */
    const spec = specs[key];
    out[key] = spec !== undefined && spec.kind === 'routes'
      ? layRoutes(out[key], value, 'node')
      : { value, source: 'node' };
  }
  return out;
}

// ── writing: one layer at a time ────────────────────────────────────────────

/**
 * One layer's own cell for every knob it states, and nothing inherited.
 *
 * The chain reads (`resolveConfig`, `get`, `list`) answer "the value in force"; a host-keyed cell
 * also has to be written back without absorbing its wider layers, or `config set model X --host h`
 * would copy the project's whole map onto the line and freeze it there — the line would then stop
 * following a project edited later. So a read-modify-write of one cell reads the cell, not the chain.
 *
 * A layer that states nothing, or cannot be read, answers an empty table: this is the write side's
 * preparatory read, and the write itself is where a missing node or line is refused.
 */
export async function layerValuesOf(
  root: string,
  at: ConfigLayer,
  options: ConfigResolutionOptions = {},
): Promise<Record<string, ConfigValue>> {
  const paths = recordPaths(root);
  const specs = await specsFor(root, options);
  const point = layerPointOf(at, 'set');
  if (point.layer === 'cycle') {
    const record = await cycleRecordOf(paths, point.cycle);
    return cycleLayerValues(record.policies, specs);
  }
  return readLayerValues(layerPathOf(paths, point, options), specs, point.layer);
}

/** The read-change-write of one layer file as a whole document: unknown keys are kept as they are, and a document that is not an object is rewritten as an empty table. */
async function writeLayerFile(path: string, key: string, stored: ConfigValue | null): Promise<void> {
  const read = await readJsonFile(path);
  let data: Record<string, unknown> = {};
  if (read.kind === 'present' && isJsonObject(read.value)) {
    data = read.value;
  }
  if (stored === null) delete data[key];
  else data[key] = stored;
  await atomicWriteJson(path, data);
}

/**
 * Writing the line layer: the `policies` slot of this line's record in `state.json`, read and rewritten as
 * a whole document, past the init gate first, holding the lock throughout. After everything is taken off,
 * the emptied `policies` slot stays on the record, and `updated_at` moves with every write.
 */
async function writeCyclePolicy(
  paths: RecordPaths,
  cycleId: string,
  key: string,
  stored: ConfigValue | null,
): Promise<void> {
  assertLedgerInitialized(paths);
  await withLedgerLock(paths, async () => {
    const ledger = await readStateLedger(paths);
    const record = cycleRecordOrRefuse(paths, ledger, cycleId);
    const raw: unknown = record.policies;
    const stated: CyclePolicies = isJsonObject(raw) ? (raw as CyclePolicies) : {};
    if (stored === null) delete stated[key];
    else stated[key] = stored;
    record.policies = stated;
    record.updated_at = nowSeconds();
    await atomicWriteJson(paths.stateJson, ledger.data, jsonOptionsForRecord('state'));
  });
}

/**
 * Where one of these three layers lands: the project file, the machine file, one node's own file. The
 * line layer is not here — its values ride on that line's record in `state.json` and are written by
 * `writeCyclePolicy`, so naming a file for it would be a second answer to one question.
 */
function layerPathOf(
  paths: RecordPaths,
  point: Exclude<LayerPoint, { readonly layer: 'cycle' }>,
  options: ConfigNamespaceOptions,
): string {
  if (point.layer === 'global') return globalConfigPath(options.homeDir);
  if (point.layer === 'node') return nodeConfigPath(paths, point.node);
  return paths.configJson;
}

/**
 * The one gate of writing: the name is on the list, this layer takes it, the line or node it points at
 * exists, the value matches the kind — only all four open the way to a location. The merged list is worked
 * out once per call and handed in, so the name's kind and the layers it takes are read off one table.
 */
async function validated(
  root: string,
  key: string,
  value: ConfigValue | null,
  point: LayerPoint,
  specs: Readonly<Record<string, KnobSpec>>,
): Promise<{ spec: KnobSpec; stored: ConfigValue | null }> {
  const paths = recordPaths(root);
  const spec = knobOf(specs, key);
  if (spec === undefined) throw unknownKeyRefusal(paths.configJson, key, specs);
  if (!acceptedLayers(spec).includes(point.layer)) {
    throw layerNotAllowedRefusal(paths.configJson, key, spec, point.layer, 'nothing was written');
  }
  // The narrow layers point at a line or a node by id: an id that is not there is refused, never created.
  if (point.layer === 'cycle') await cycleRecordOf(paths, point.cycle);
  if (point.layer === 'node') await requireNode(paths, point.node);
  let stored: ConfigValue | null = null;
  if (value !== null) {
    // The boundary a knob's value takes is written once in the knob gate (`parseKnobValue`): the
    // kind's own, then the knob's floor, so the write side and the read side take the same gate and
    // nothing is refused here that a hand-edited layer file would still be read as.
    stored = parseKnobValue(spec, value);
    if (stored === null) {
      throw new RecordError('invalid_value', paths.configJson, refuseMessage(key, spec, value));
    }
  }
  return { spec, stored };
}

/**
 * Land one write on exactly one layer, every one of them with its read → change → write inside a lock.
 * The project and node layers go past the init gate first and hold the record tree's lock throughout;
 * the line layer goes through the record's own writer (the same gate and lock), and the machine layer —
 * this machine's own file, outside any project tree — holds the lock of the record directory it lives in.
 * One operation never holds two locks.
 *
 * The node layer is looked up again inside the lock: the check in `validated` is a read with no lock, so
 * a `dag.remove` landing between the two would otherwise have its directory brought back by the atomic
 * write (which makes the directory it writes into). Inside the lock the node is either still on the
 * graph or the write refuses with `node_not_found`.
 */
async function landWrite(
  paths: RecordPaths,
  point: LayerPoint,
  key: string,
  stored: ConfigValue | null,
  options: ConfigNamespaceOptions,
): Promise<void> {
  if (point.layer === 'cycle') {
    await writeCyclePolicy(paths, point.cycle, key, stored);
    return;
  }
  const path = layerPathOf(paths, point, options);
  if (point.layer === 'project') {
    assertLedgerInitialized(paths);
    await withLedgerLock(paths, () => writeLayerFile(path, key, stored));
    return;
  }
  if (point.layer === 'node') {
    assertLedgerInitialized(paths);
    const nodeId = point.node;
    await withLedgerLock(paths, async () => {
      await requireNode(paths, nodeId);
      await writeLayerFile(path, key, stored);
    });
    return;
  }
  // The machine layer: one record file with one writer at a time, across processes too. It belongs to
  // no project tree, so it holds the lock of the record directory it does live in — `<home>/.superworker/meta/
  // ledger.lock`, the same protocol on its own file — and never the project tree's lock: one operation
  // never holds two locks. Two processes both running `set --global` therefore queue behind one
  // another instead of each rewriting the whole document from its own stale reading.
  await withLedgerLock(recordPaths(globalHomeDir(options.homeDir)), () => writeLayerFile(path, key, stored));
}

/**
 * The routes-only verbs' own gate, run before the lock: the host named has to be a word — an empty
 * one would lay an entry nobody can ask for — and the knob has to be one of the `routes` kind. The
 * words layer refuses `--host` on a scalar before it calls; the engine repeats the gate in its own
 * refusal, so a caller that skips the words layer is refused by the same sentence the whole-cell
 * write would answer with.
 */
function refuseNotARouteCell(key: string, spec: KnobSpec, shown: unknown, host: string, path: string): void {
  if (typeof host !== 'string' || host.trim() === '') {
    throw new TypeError(
      `writing ${JSON.stringify(key)} one host at a time needs the host the entry belongs to: a non-empty host name.`,
    );
  }
  if (spec.kind !== 'routes') {
    throw new RecordError('invalid_value', path, refuseMessage(key, spec, shown));
  }
}

/**
 * One routes cell merged with one host's statement, as the value that lands: the layer's own cell is
 * read through the knob gate (`parseKnobValue`), a well-formed map is the map the merge lays onto,
 * and anything else it answers (a cell that states nothing, the legacy bare word, a broken shape)
 * merges over an empty map — the same preparatory reading `layerValuesOf` gives the words layer.
 * The merge lays one key on (`route`: the older bare route string, or the bound entry object with
 * its effort) or takes one off (`null`); a map emptied by the merge lands as "no cell" (`null`),
 * because an empty map on disk is a hand edit with no meaning to honour (`parseRouteMap`). The
 * merged value goes back through the knob gate: a map that does not parse — an orphan effort
 * included — is a refusal naming the key, thrown inside the caller's lock.
 */
function mergedRouteCell(
  spec: KnobSpec,
  key: string,
  path: string,
  raw: unknown,
  host: string,
  route: string | ModelSelectionEntry | null,
): ConfigValue | null {
  const parsed = parseKnobValue(spec, raw);
  const map: Record<string, string | ModelSelectionEntry> = parsed !== null && typeof parsed === 'object'
    ? { ...(parsed as ConfigRouteMap) }
    : {};
  if (route === null) delete map[host];
  else map[host] = route;
  if (Object.keys(map).length === 0) return null;
  const stored = parseKnobValue(spec, map);
  if (stored === null) throw new RecordError('invalid_value', path, refuseMessage(key, spec, map));
  return stored;
}

/**
 * Land one routes write on exactly one layer, the host-keyed way: the read of the layer's own cell,
 * the one host key laid on it (or taken off it) and the write back all run inside the same lock
 * `landWrite` holds. The words layer hands in the host and the route only, so two callers each
 * naming one host queue behind one another instead of each rewriting the whole map from its own
 * stale reading — that stale-reading race is the one `setRoute` / `unsetRoute` exist to close. The
 * per-layer lock, the init gate and the in-lock node check are `landWrite`'s own, spelled again here
 * because the value is computed inside the lock rather than handed in.
 */
async function landRouteWrite(
  paths: RecordPaths,
  point: LayerPoint,
  key: string,
  spec: KnobSpec,
  host: string,
  route: string | ModelSelectionEntry | null,
  options: ConfigNamespaceOptions,
): Promise<void> {
  if (point.layer === 'cycle') {
    await withLedgerLock(paths, async () => {
      const ledger = await readStateLedger(paths);
      const record = cycleRecordOrRefuse(paths, ledger, point.cycle);
      const stated: CyclePolicies = isJsonObject(record.policies) ? { ...(record.policies as CyclePolicies) } : {};
      const raw: unknown = isJsonObject(record.policies) ? (record.policies as Record<string, unknown>)[key] : undefined;
      const stored = mergedRouteCell(spec, key, paths.stateJson, raw, host, route);
      if (stored === null) delete stated[key];
      else stated[key] = stored;
      record.policies = stated;
      record.updated_at = nowSeconds();
      await atomicWriteJson(paths.stateJson, ledger.data, jsonOptionsForRecord('state'));
    });
    return;
  }
  const path = layerPathOf(paths, point, options);
  const body = async (): Promise<void> => {
    const read = await readJsonFile(path);
    const data: Record<string, unknown> = read.kind === 'present' && isJsonObject(read.value) ? read.value : {};
    const stored = mergedRouteCell(spec, key, path, data[key], host, route);
    if (stored === null) delete data[key];
    else data[key] = stored;
    await atomicWriteJson(path, data);
  };
  if (point.layer === 'project') {
    assertLedgerInitialized(paths);
    await withLedgerLock(paths, body);
    return;
  }
  if (point.layer === 'node') {
    assertLedgerInitialized(paths);
    const nodeId = point.node;
    await withLedgerLock(paths, async () => {
      await requireNode(paths, nodeId);
      await body();
    });
    return;
  }
  // The machine layer: `landWrite`'s own reading again — this file belongs to no project tree, so
  // the lock it holds is the record directory it lives in, and the merge queues behind any other
  // writer of the machine layer's own file.
  await withLedgerLock(recordPaths(globalHomeDir(options.homeDir)), body);
}

// ── the namespace ───────────────────────────────────────────────────────────

/** The scope one verb works in: the layer it points at (a read verb may name none), the directory it works in, that directory's merged settings list, and its record locations. */
interface ConfigScope {
  readonly point: LayerPoint | undefined;
  readonly rootHere: string;
  readonly specs: Record<string, KnobSpec>;
  readonly paths: RecordPaths;
}

/** Assemble the config namespace (the real implementation; home and the source of the plugin declarations are taken from its own options, and the frozen surface does not change). */
export function createConfigNamespace(
  root: string,
  options: ConfigNamespaceOptions = {},
): ConfigNamespace {
  // The merged list is worked out once per call and handed down: a caller that has a table or a reader is
  // asked one time, and every reader of the name's kind, layers and default looks at the same copy.
  const specsHere = (rootHere: string): Promise<Record<string, KnobSpec>> => specsFor(rootHere, options);

  /**
   * The one opening every verb shares: read the layer out of the spelling (`layerPointOf`), the
   * directory the verb works in (`rootOf` — the handle's own project root when none is named, and no
   * project at all for the `global` layer), the merged settings list of that directory, and its record
   * locations. The five verbs differ in what they do with the scope, never in how it is read.
   *
   * `layerMayBeAbsent` is the read verbs' half: `get` / `list` / `keys` may name no layer (they read
   * up to one), while the two write verbs always need one — a write with none is the refusal
   * `layerPointOf` spells.
   */
  const scopeOf = async (
    at: ConfigLayer | undefined,
    dir: string | undefined,
    verb: string,
    layerMayBeAbsent: boolean,
  ): Promise<ConfigScope> => {
    const unnamed = at === undefined || at === null;
    const point = unnamed && layerMayBeAbsent ? undefined : layerPointOf(at, verb);
    const rootHere = rootOf(dir, root, point?.layer !== 'global');
    return { point, rootHere, specs: await specsHere(rootHere), paths: recordPaths(rootHere) };
  };

  /**
   * The read side's gate on a node layer, the same one a write goes through: the id is resolved against
   * the graph before anything is read, so a mistyped id is refused instead of answering with a wider
   * layer's value. A node that is on the graph but has no settings file of its own is not an error —
   * that layer yields nothing and the reading goes on below it.
   */
  const resolveReadNode = async (point: LayerPoint | undefined, paths: RecordPaths): Promise<void> => {
    if (point !== undefined && point.layer === 'node') {
      await requireNode(paths, point.node);
    }
  };

  return {
    get: async (key: string, at?: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'get', true);
      // The key side is an own-property question too: a name every object inherits is not a setting,
      // and answering it would hand back a function where `{ value, source }` belongs.
      const spec = knobOf(specs, key);
      if (spec === undefined) throw unknownKeyRefusal(paths.configJson, key, specs);
      if (point === undefined && !acceptedLayers(spec).some((layer) => layer === 'project' || layer === 'global')) {
        // A wide read of a knob that only a narrow layer carries has no answer: the value in force
        // would always be the factory cell, and printing it would dress "not a wide setting" up as a
        // reading. The refusal names the layer to name, in the spelling the knob's own accepted
        // layers give.
        throw new RecordError(
          'layer_not_allowed',
          paths.configJson,
          `${key} takes only the ${acceptedLayers(spec).join(' / ')} layer: name it to read it ` +
            `(${narrowLayerHints(acceptedLayers(spec)).join(' / ')}).`,
        );
      }
      await resolveReadNode(point, paths);
      const chain = chainUpTo(point);
      const readings = await chainValues(rootHere, options, chain.narrow, chain.wide, specs);
      return readings[key]!;
    },

    set: async (key: string, value: ConfigValue, at: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'set', false);
      const { stored } = await validated(rootHere, key, value, point!, specs);
      await landWrite(paths, point!, key, stored, options);
    },

    unset: async (key: string, at: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'unset', false);
      await validated(rootHere, key, null, point!, specs);
      await landWrite(paths, point!, key, null, options);
    },

    setRoute: async (key: string, host: string, route: string | ModelSelectionEntry, at: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'set', false);
      const { spec } = await validated(rootHere, key, null, point!, specs);
      refuseNotARouteCell(key, spec, route, host, paths.configJson);
      await landRouteWrite(paths, point!, key, spec, host, route, options);
    },

    unsetRoute: async (key: string, host: string, at: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'unset', false);
      const { spec } = await validated(rootHere, key, null, point!, specs);
      refuseNotARouteCell(key, spec, host, host, paths.configJson);
      await landRouteWrite(paths, point!, key, spec, host, null, options);
    },

    list: async (at?: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'list', true);
      await resolveReadNode(point, paths);
      const chain = chainUpTo(point);
      return chainValues(rootHere, options, chain.narrow, chain.wide, specs);
    },

    keys: async (at?: ConfigLayer, dir?: string) => {
      const { point, specs } = await scopeOf(at, dir, 'keys', true);
      // The names are the chain's, not the layer's: a read named up to a layer answers every knob that
      // chain carries, which is every knob the layers below that name accept. So `--node` names all
      // four (a node's run sees the line's policies and the project's wide settings too), `--cycle`
      // names three, and the wide read names the two the write verbs reach. This is the same
      // vocabulary `list` prints for that scope — a name `list` answers and `get` refuses would be
      // one table telling two stories.
      return readableKnobNames(specs, point?.layer);
    },

    writableKeys: async (at?: ConfigLayer, dir?: string) => {
      const target = at ?? { project: true };
      const { point, specs } = await scopeOf(target, dir, 'writableKeys', false);
      return writableKnobNames(specs, point!.layer);
    },
  };
}

// ── the worktree mode: one knob read as a mode ──────────────────────────────

/** The mode this engine works in: `off` works straight on the main tree, `fork` gives every node a worktree of its own. The third mode `reuse` is refused as soon as it is read. */
export type WorktreeMode = 'off' | 'fork';

/** The options of `worktreeModeOf`: where the machine layer's home is shut in, and optional cycle / node scope. */
export interface WorktreeModeOptions {
  readonly homeDir?: string;
  readonly cycle?: string;
  readonly node?: string;
}

/**
 * The worktree mode in force along the chain (`node`'s holding cycle or `cycle` > `project` >
 * `global` > factory default worked out per project — `fork` in a git project, `off` otherwise).
 * `reuse` is refused on the spot: this engine works in the `off` and `fork` modes.
 */
export async function worktreeModeOf(
  root: string,
  options: WorktreeModeOptions = {},
): Promise<WorktreeMode> {
  const config = createConfigNamespace(root, { homeDir: options.homeDir });
  const at: ConfigLayer | undefined =
    options.node !== undefined
      ? { node: options.node }
      : options.cycle !== undefined
        ? { cycle: options.cycle }
        : undefined;
  const value = (await config.get('worktree_mode', at)).value;
  if (value === 'off' || value === 'fork') return value;
  throw new RecordError(
    'worktree_mode_unsupported',
    recordPaths(root).configJson,
    `worktree_mode is ${JSON.stringify(value)}; this engine works in the off and fork modes, and ` +
      `the reuse mode is not built here yet. Set the mode on the chain (worktree_mode off|fork) ` +
      `and run again.`,
  );
}
