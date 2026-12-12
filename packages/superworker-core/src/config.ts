import { join, resolve } from 'node:path';
import { nowSeconds } from './clock.ts';
import { cycleRecordOrRefuse, holdingCycles, readStateLedger, type StateLedger } from './cycles.ts';
import { RecordError } from './errors.ts';
import { isDirectoryThere, isOccupied } from './fs-helpers.ts';
import { readNodeTable } from './graph.ts';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio.ts';
import { assertLedgerInitialized } from './initledger.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { DEFAULT_STARTER_PRESET, STARTER_PRESET_KNOB, STARTER_PRESET_NAMES } from './presets.ts';
import { globalConfigPath, globalHomeDir, nodeConfigPath, RECORD_DIR_NAME, recordPaths, type RecordPaths } from './paths.ts';
import type { CyclePolicies, CycleRecord } from './types.ts';

/**
 * Settings: reading and writing along one resolution chain — the same set of knobs is written on the
 * narrower layer and resolved by the chain into the value in use.
 *
 * The layers of the chain, narrowest first; narrow overrides wide, whoever states it first wins:
 *
 *     node      `<root>/.superworker/nodes/<id>/config.json`   one node's own round
 *     cycle     the `policies` slot of the line record one work line
 *     project   `<root>/.superworker/config.json`             travels with the project (init lands the starter preset's fields there)
 *     global    `<home>/.superworker/config.json`             travels with this machine (nobody generates it for you)
 *     builtin   the `default` of the knob list       where it lands when nobody said anything
 *
 * How the four verbs divide the work:
 *
 * - `set` / `unset` land on exactly one layer, and that layer is **named** by the caller — there is no
 *   default layer, because a hidden default is the easiest way to change a setting in the wrong place.
 *   The four spellings are `{ project: true }`, `{ global: true }`, `{ cycle: '<line id>' }` and
 *   `{ node: '<node id>' }`; naming none, or naming two, is refused on the spot. A line id or a node id
 *   that does not exist is refused as well (nothing is created for the caller), and so is a layer the
 *   knob does not accept — that refusal names the layers it does accept.
 * - `get` reads one setting and hands back `{ value, source }`; `list` reads every setting and hands
 *   back the same pair per key. Both read the chain from the widest layer inward and stop at the layer
 *   the caller named (`at`), the two wide layers when nothing was named; `source` says which layer the
 *   value in force came from, and `builtin` says nobody on the chain stated anything (the declaration's
 *   default is in force — see the defaults rule below). The line layer sits between the project layer
 *   and a node's own: a `{ node }` read is placed on the one line holding that node — no holder means
 *   the node has no line-layer value and the line layer is skipped, and a record putting one node in
 *   two lines' hands is refused by name instead of guessed past. A `{ node }` read resolves its id the
 *   way a write does: an id that is not on the graph is refused `node_not_found`, while a node on the
 *   graph with no settings file of its own is no error — that layer states nothing and the reading goes
 *   on below it.
 * - Every verb takes an optional directory to work in. Left out, the handle's own project root is
 *   used; either way that directory has to hold a `.superworker` of its own — a directory that is not a superworker
 *   project root is refused outright, never guessed upward to a wider directory. A fork-mode node works
 *   in a worktree of its own, and that checkout carries no `.superworker` (the records stay out of every
 *   repository), so the agent there is told the directory is not a superworker project instead of being handed
 *   the main tree's settings. A relative path is resolved against the process's current directory.
 *
 * There are only five kinds: `number` (a positive numeric value), `integer` (a positive integer), `count`
 * (a non-negative whole number, or the single word `unlimited` for "no bound at all"), `word` (a
 * word from a vocabulary), `switch` (on / off). The read side and the write side go through the same
 * `parseConfigValue` — a JSON value read from disk and a string handed in by a word pass the
 * same gate, so the boundary of a kind is written once, positivity included: number / integer take
 * positive values only (0 would put every reading over the bound), and a layer file carrying 0 or a
 * negative number is skipped on the read side exactly as `set` refuses it. `count` is the one kind
 * that takes 0: there the stated 0 is "this many, and that is none" — a value in force, never the
 * alias of an absence — and `unlimited` states a bound that is not there at all, while `unset` still
 * means "this layer says nothing" and falls through to the layer below or the factory default. The
 * write side has one extra
 * rule: `off` is a value for a switch, and for a non-switch kind writing `off` is refused just like
 * writing any other word outside the vocabulary — taking a layer off is the job of `unset`. A knob
 * may also raise its own floor above the kind's 0 (`floor` on its cell): the knob gate
 * (`parseKnobValue`) applies it wherever the kind gate runs, so a stated value below the floor is
 * refused on a write exactly as it is skipped on a read; a count with no floor carries the kind's
 * three answers unchanged.
 *
 * Which layers each knob accepts is stated in its own cell: a built-in setting governs the whole project
 * or the whole machine, so it takes only the project / global layers; a knob a plugin declares is read by
 * the host along the whole chain, taking all four layers by default, and a declaration that narrows it is
 * followed. `set` / `unset` refuse a layer the knob does not take, naming the layers it does take, and
 * `get` refuses the same way; `list` has no key to refuse, so it shows the chain up to the named layer — a
 * knob that does not take that layer is shown from the layer below it. The line record's own policy keys
 * (`when_shelved` / `model`) ride in its `policies` slot and are written by `ledger.cycles.setPolicy`;
 * `parallel` takes both wide layers as well, so the chain answers it and no fold sees it. This module
 * does not know them.
 *
 * Defaults: every setting the engine declares carries one — a literal, or a function of the project root
 * when the answer is worked out per project (the worktree mode follows whether the project has a `.git`).
 * A core declaration that carries none, or carries a `null`, is refused the moment the list is merged,
 * naming the setting, so no core reading runs into "not configured": the factory value is always there
 * and its source is `builtin`. A plugin declaration is not put through that gate, but its cells state a
 * default too: there `null` is the spelling for "no factory value", its way of saying "this line was never
 * set up", and `null` stays a reading (the plugin knob reader keeps that meaning); a cell that leaves the
 * key out is turned away where the declaration is read. A declared default that is not of its own
 * kind is a broken cell: the cell does not enter the list, the knob then reads as unknown, and — because a
 * broken cell is a declaration problem — the whole plugin it belongs to takes no part (its close-time work
 * is skipped) until the cell is fixed; doctor names the plugin and the knob. A malformed declaration never
 * stops a settings verb or a dispatch: the read side keeps answering for every knob that can be honoured.
 *
 * Only two kinds of thing stop a reading: the caller's pointer — a layer the knob does not accept, or
 * a line / node id that is not on the record — and a layer file that cannot be read or parsed.
 * Everything else about the files is silent, because none of it changes a reading: an unknown name (a
 * plugin was removed, a key was renamed), a known name sitting in a layer that does not take it, and a
 * value that is not of its kind are all skipped — the value that counts is the next layer's, or the
 * declaration's default. The write side is where those mistakes are caught: `set` refuses the wrong
 * layer, the unknown name and the value of the wrong kind, so a file carrying one of them was edited by
 * hand and the person who edited it knows which layer it went into.
 *
 * Writing the line layer: the `policies` slot of `state.json` is written from this one place
 * (`ledger.cycles.setPolicy` goes through the same slot), read and rewritten as a whole document, holding
 * the record tree's lock throughout, past the init gate first. Writing the machine
 * layer is one record
 * file's write under the lock of the record directory it lives in (`<home>/.superworker/meta/ledger.lock`) — the
 * same protocol, its own file, never the project tree's.
 */

/** A setting value: word, number, true/false. */
export type ConfigValue = string | number | boolean;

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

/** The reading of one setting: the value in force, and the layer it came from. */
export interface ConfigReading {
  readonly value: ConfigValue | null;
  readonly source: ConfigSource;
}

/**
 * The config namespace: reading and writing along one settings chain, these five verbs. Each takes an
 * optional directory to work in (the handle's project root when left out).
 */
export interface ConfigNamespace {
  /** Read one setting up to the named layer (the two wide layers when no layer is named); the value and its source. */
  get(key: string, at?: ConfigLayer, dir?: string): Promise<ConfigReading>;
  /** Write one setting onto exactly the named layer. */
  set(key: string, value: ConfigValue, at: ConfigLayer, dir?: string): Promise<void>;
  /** Take one setting off exactly the named layer, so the next layer shows through. */
  unset(key: string, at: ConfigLayer, dir?: string): Promise<void>;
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
}

// ── the knob list: kind, layers, default ─────────────────────────────────────

/** The kind of a value: numeric / integer / count / word / switch, five and no others. */
export type ConfigKind = 'number' | 'integer' | 'count' | 'word' | 'switch';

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
  /**
   * The value a plugin recommends for its knob, stated beside the factory default as display
   * metadata: the host bridges it to the settings pane, and nothing in the engine reads it as a
   * value in force. Only a value of the knob's own kind is folded into the cell (`tables.ts`
   * `knobSpecOf`), and a stated one that cannot be honoured is a declaration problem
   * (`declare.ts`), so no caller ever sees a recommendation the knob could not take. Absent on the
   * engine's own cells: a built-in setting states no recommendation.
   */
  readonly recommended?: ConfigValue;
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
    layers: SETTING_LAYERS,
    summary: 'whether a node gets a worktree of its own: fork by default in a git project, off otherwise',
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
    kind: 'word',
    // No factory value: the call that opens the session decides when neither the line nor the project
    // states a route. A free-word cell has no vocabulary to fall back into (`assertDefault`).
    default: null,
    layers: ['cycle', 'project'],
    summary: "which model the sessions this line opens use (`provider/model`, carried whole to the opener; a call's own --model wins over it); a line that states none inherits the project layer, and unset everywhere leaves the call and the host's own default in charge",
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
 * The declaration gate: a setting the engine declares carries a factory value, written down or worked
 * out from the project root. A declaration that leaves it out is refused right here, at the moment the
 * list is merged, and the refusal names the setting; a literal that is not of its own kind is refused
 * the same way. A `null` default is refused too — unless the knob's absence is itself a reading: a knob
 * that takes no wide layer has no wide reader to reach, and a free-word knob has no vocabulary to fall
 * back into (see `KnobSpec.default`).
 *
 * A plugin declaration is not put through that gate, but its cells state a default too — `null` is its
 * spelling for "no factory value" (see `KnobSpec.default`), and a cell that leaves the key out is turned
 * away where the declaration is read. The kind of a declared default is judged where the declaration is
 * read (`declaredKnobSpecs`): a cell that cannot be honoured keeps out of the list, and doctor says why.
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
    // Two shapes of absence are a reading rather than a gap. A knob that takes no wide layer has no
    // wide reader at all, so "no factory value" never reaches one. A free-word knob — a vocabulary of
    // any word — has no finite set to fall back into, so on every layer it takes, absence is the
    // answer; the line's model route is the one such cell, and what is in force then comes from the
    // call and the host's own default.
    if (!acceptedLayers(spec).some((layer) => layer === 'project' || layer === 'global')) return;
    if (spec.kind === 'word' && spec.values === undefined) return;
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
 * One value of one kind, moved into the knob's own domain; `null` when it does not move.
 * A boolean never becomes a number: it is a decision JSON spells out, and reading it as 1 would go wrong.
 * Number spellings: an integer string takes `1_000` = 1000 (underscores between digits are typography), and
 * `4.0` or `0x10` are not taken at all; a numeric string only takes a decimal spelling. `literal` is the raw
 * on-disk literal of this number (present only on the file-layer read side): a JS number has no
 * integer/float distinction, `4.0` lands as 4, and only the on-disk text tells an "integer literal" and
 * "a decimal written into an integer cell" apart — the latter is not taken.
 *
 * A numeric kind takes positive values only — `integer` at least 1, `number` above 0 — and that boundary
 * is written here, once: the write gate and the layer-file reading both come through this function, so a
 * hand-written `-1` on disk is skipped exactly as `set` refuses it instead of being read as a value in
 * force. `count` is the one exception, and a spelled-out one: it takes a whole number 0 and up — the
 * stated 0 means "this many, and that is none" — plus the exact word `unlimited` for a bound that is
 * not there at all; `unset` stays outside this gate as the way a layer says nothing at all, so a count
 * knob's 0, `unlimited` and unset are three different answers.
 */
export function parseConfigValue(
  kind: ConfigKind,
  value: unknown,
  values?: readonly string[],
  literal?: string,
): ConfigValue | null {
  if (kind === 'integer') {
    if (typeof value === 'boolean') return null;
    if (typeof value === 'string') {
      const text = value.trim();
      if (!/^[+-]?\d+(?:_\d+)*$/.test(text)) return null;
      value = Number(text.replace(/_/g, ''));
    }
    if (typeof value === 'number') {
      if (literal !== undefined && !/^-?\d+$/.test(literal)) return null;
      return Number.isInteger(value) && value >= 1 ? value : null;
    }
    return null;
  }
  if (kind === 'count') {
    // The word is exact: `unlimited` is the one spelling of "no bound at all", and every other
    // word is refused just as it is for the word kinds. A numeric string parses like an integer's,
    // down to the on-disk literal rule — `2.5` or `4.0` written into a count cell is not taken.
    if (typeof value === 'boolean') return null;
    if (typeof value === 'string') {
      const text = value.trim();
      if (text === 'unlimited') return 'unlimited';
      if (!/^[+-]?\d+(?:_\d+)*$/.test(text)) return null;
      value = Number(text.replace(/_/g, ''));
    }
    if (typeof value === 'number') {
      if (literal !== undefined && !/^-?\d+$/.test(literal)) return null;
      return Number.isInteger(value) && value >= 0 ? value : null;
    }
    return null;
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
  if (kind === 'switch') {
    return value === 'on' || value === 'off' ? value : null;
  }
  return null;
}

/**
 * Whether one parsed value sits under a count's own floor: the half of the count gate the kind does
 * not know (`parseConfigValue` takes no knob), shared by the knob gate (`parseKnobValue`) and the
 * declaration checks, so a default, a recommendation and a stated value all read "below the floor"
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
  if (at === null || typeof at !== 'object') {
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
async function specsFor(
  root: string,
  options: DeclaredKnobSource,
): Promise<Record<string, KnobSpec>> {
  if (options.declaredKnobs !== undefined) return knobSpecs(options.declaredKnobs);
  if (options.declaredKnobsOf !== undefined) return knobSpecs(await options.declaredKnobsOf(root));
  return knobSpecs();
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
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new RecordError('invalid_config_file', path, `${path} must be a JSON object (key -> value)`);
  }
  return mergeLayerValues(data as Record<string, unknown>, specs, layer, read.numberLiterals);
}

/** The line layer: the knobs recognised in the `policies` slot, read loosely — an unrecognised value counts as unsaid (the old rule of the state record). */
function cycleLayerValues(
  policies: unknown,
  specs: Readonly<Record<string, KnobSpec>>,
): Record<string, ConfigValue> {
  if (policies === null || typeof policies !== 'object' || Array.isArray(policies)) return {};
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
      out[key] = { value, source: layer };
    }
  }
  return out;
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
    out[key] = { value, source: 'node' };
  }
  return out;
}

// ── writing: one layer at a time ────────────────────────────────────────────

/** The read-change-write of one layer file as a whole document: unknown keys are kept as they are, and a document that is not an object is rewritten as an empty table. */
async function writeLayerFile(path: string, key: string, stored: ConfigValue | null): Promise<void> {
  const read = await readJsonFile(path);
  let data: Record<string, unknown> = {};
  if (read.kind === 'present' && read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value)) {
    data = read.value as Record<string, unknown>;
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
    const stated: CyclePolicies = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as CyclePolicies)
      : {};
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
      if (point !== undefined && !acceptedLayers(spec).includes(point.layer)) {
        throw layerNotAllowedRefusal(
          paths.configJson,
          key,
          spec,
          point.layer,
          'nothing was read',
        );
      }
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

    list: async (at?: ConfigLayer, dir?: string) => {
      const { point, rootHere, specs, paths } = await scopeOf(at, dir, 'list', true);
      await resolveReadNode(point, paths);
      const chain = chainUpTo(point);
      return chainValues(rootHere, options, chain.narrow, chain.wide, specs);
    },

    keys: async (at?: ConfigLayer, dir?: string) => {
      const { point, specs } = await scopeOf(at, dir, 'keys', true);
      // No layer named: the settings a get / set / unset answers about on the wide two (the project layer
      // or the machine layer, the two the three verbs reach), in the order the help lists them (the names
      // sorted). A machine-only knob belongs here too — `--global` is the word that names it. A layer
      // named: that layer's own vocabulary — the line's policies are read off it, so the settings verbs'
      // `key` widens exactly when the line names one.
      const wanted: readonly string[] = point === undefined ? ['project', 'global'] : [point.layer];
      return Object.keys(specs)
        .filter((name) => acceptedLayers(specs[name]!).some((layer) => wanted.includes(layer)))
        .sort();
    },
  };
}

// ── the worktree mode: one knob read as a mode ──────────────────────────────

/** The mode this engine works in: `off` works straight on the main tree, `fork` gives every node a worktree of its own. The third mode `reuse` is refused as soon as it is read. */
export type WorktreeMode = 'off' | 'fork';

/** The options of `worktreeModeOf`: where the machine layer's home is shut in (tests shut it into a temporary directory). */
export interface WorktreeModeOptions {
  readonly homeDir?: string;
}

/**
 * This project's worktree mode right now: the `worktree_mode` knob read through the whole chain of
 * this module (the factory default is worked out per project — `fork` in a git project, `off`
 * otherwise). `reuse` is refused on the spot: this engine has the `off` and `fork` modes, and the
 * `reuse` mode is not built here yet — the mode is handed back instead of a pool being kept.
 */
export async function worktreeModeOf(
  root: string,
  options: WorktreeModeOptions = {},
): Promise<WorktreeMode> {
  const config = createConfigNamespace(root, { homeDir: options.homeDir });
  const value = (await config.get('worktree_mode')).value;
  if (value === 'off' || value === 'fork') return value;
  throw new RecordError(
    'worktree_mode_unsupported',
    recordPaths(root).configJson,
    `worktree_mode is ${JSON.stringify(value)}; this engine works in the off and fork modes, and ` +
      `the reuse mode is not built here yet. Set the mode on the chain (worktree_mode off|fork) ` +
      `and run again.`,
  );
}
