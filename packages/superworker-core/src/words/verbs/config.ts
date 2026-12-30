/**
 * The settings words: the `config` group — one chain's readings, writes and the scope's description.
 */
import {
  acceptedLayers,
  BUILTIN_KNOBS,
  createConfigNamespace,
  knobInForce,
  knobSpecs,
  mootOf,
  routesExpectation,
  selectionForHostOf,
  type ConfigLayer,
  type ConfigLayerName,
  type ConfigRouteMap,
  type KnobSpec,
} from '../../config';
import { MISSING_CODE_HINT } from '../../doctor';
import { formatRosterLines, readRoster } from '../../roster';
import { isJsonObject } from '../../fs-helpers';
import { starterPresetStanding } from '../../presets';
import { pluginAssemblyOf } from '../../plugins/assembly';
import { enableKnobOf, group } from '../../plugins/cells';
import { pluginGateOn, requiresBreakOf, usable, type RequiresBreak } from '../../plugins/declare';
import { resolveGuidePath } from '../../plugins/guides';
import { declaredKnobSpecs, guidesOf } from '../../plugins/tables';
import type { PluginFolder } from '../../plugins/types';
import { posix, pyCompact, pyScalar, run, short } from '../out';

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
 * purpose: only text that starts with `{` and parses to an object of well-formed entries is a map —
 * an entry is that host's bare route (the model at its default effort) or the bound entry object
 * `{"model": ..., "effort": ...}` with the model required. Everything else is one host's route, which
 * is what `--host` names. A word that *parses* as an object but carries a broken entry (an effort
 * without its model, an empty route) is refused rather than stored as a route string: an
 * object-shaped value is plainly meant as a map, and silently filing it under one host's route would
 * bury the mistake in the record.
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
  if (!isJsonObject(parsed)) return null;
  const out: Record<string, string | { model: string; effort?: string }> = {};
  for (const [host, entry] of Object.entries(parsed as Record<string, unknown>)) {
    if (host.trim().length === 0) return null;
    if (typeof entry === 'string') {
      if (entry.trim().length === 0) return null;
      out[host] = entry;
      continue;
    }
    if (!isJsonObject(entry)) return null;
    if (Object.keys(entry).some((field) => field !== 'model' && field !== 'effort')) return null;
    const model = entry['model'];
    const effort = entry['effort'];
    if (typeof model !== 'string' || model.trim().length === 0) return null;
    if (effort !== undefined && (typeof effort !== 'string' || effort.trim().length === 0)) return null;
    const trimmedEffort = effort === undefined ? undefined : effort.trim();
    out[host] = trimmedEffort === undefined ? { model } : { model, effort: trimmedEffort };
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
  if (sources === undefined || !isJsonObject(value)) {
    return [`  value: ${shownValue(value ?? null)} (from ${layerLabel(reading?.source ?? 'builtin', cycle, node)})`];
  }
  const hosts = Object.entries(value);
  const width = hosts.reduce((wide, [host]) => Math.max(wide, host.length), 0);
  return hosts.map(([host, route], index) => {
    const lead = index === 0 ? '  value: ' : '         ';
    const layer = layerLabel(sources[host] ?? reading?.source ?? 'builtin', cycle, node);
    // A bare route string keeps the scalar spelling; a bound entry (model beside its effort) keeps
    // the compact JSON, the shape a reader can hand back to `config set` as a map.
    return `${lead}${host.padEnd(width)} = ${typeof route === 'string' ? pyScalar(route) : pyCompact(route)} (from ${layer})`;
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
    `config ${verb} ${key} took --host ${values.host}, but ${key} is not keyed by host: only a routes cell is ` +
      '(the model knobs, the core\'s and the plugins\' own). A scalar setting is one value, the same for every host. Drop --host.',
  );
}

/**
 * Refuse `--effort` everywhere it cannot travel: on a verb other than `config set` (a read answers
 * the entry whole, and an unset drops the entry whole — neither has an effort of its own to name),
 * and on a knob that is not a routes cell (an effort is bound to a model route, and a scalar has
 * none to bind to). The bound spelling is refused with the routes expectation, the same sentence
 * the engine's own write gate answers with.
 */
function refuseEffort(key: string, kind: string | undefined, values: Record<string, any>, verb: string): void {
  const named = typeof values.effort === 'string' && values.effort !== '' ? values.effort : '';
  if (named === '') return;
  if (verb !== 'set') {
    throw new Error(
      `config ${verb} ${key} took --effort ${named}, but only \`config set\` states an effort: a read answers ` +
        'the entry whole and an unset drops the entry whole, so there is no effort of its own to name here. Drop --effort.',
    );
  }
  if (kind === undefined || kind === 'routes') return;
  throw new Error(
    `config set ${key} took --effort ${named}, but ${key} wants ${routesExpectation()}: an effort is bound to a ` +
      'model route and never lands alone. Drop --effort.',
  );
}

export const configGetVerb = run("config get", async (call) => {
  const { values, io, superworker, root } = call;
  const key = call.at(0)!;
  const reading = await superworker.config.get(key, readLayerOf(values));
  /* A host-keyed knob answers for one host: with `--host` the selection that host would open on,
   * which is the question a caller really has ("what will this cost me over there?"). Without it the
   * map is printed whole, because a route in the abstract says nothing about whose it is. An entry
   * that states no effort prints as the bare route (the reading every older caller parses); one that
   * binds an effort prints the bound entry as JSON, because flattening it into one word would be a
   * spelling no gate accepts back. */
  if (typeof values.host === 'string' && values.host !== '') {
    const kind = await knobKindOf(root, io, key);
    refuseHostOnScalar(key, kind, values, 'get');
    refuseEffort(key, kind, values, 'get');
    const selection = selectionForHostOf(reading.value, values.host, io.drivingHost);
    if (selection === undefined) return { stdout: '-' };
    return { stdout: selection.effort === undefined ? selection.model : pyCompact(selection) };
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
  /* A `routes` knob is a map of host to bound selection, so one write states one host's entry: the
   * named host, or the harness running this command. The other hosts' entries are kept — the engine
   * lays the one key on inside its write lock (`config.setRoute`) — so two calls (one per host) build
   * the whole map without either overwriting the other, and neither races a third call on a read made
   * outside that lock (the merge used to live here, in the words layer, where two callers could both
   * read the cell before either wrote and the later write dropped the earlier host's route). The
   * effort (`--effort`) rides on the same one-host entry: it lands bound to the model, and the words
   * layer refuses it anywhere it cannot travel. */
  const host = typeof values.host === 'string' && values.host !== '' ? values.host : io.drivingHost;
  const effort = typeof values.effort === 'string' && values.effort !== '' ? values.effort : '';
  const kind = await knobKindOf(root, io, key);
  refuseHostOnScalar(key, kind, values, 'set');
  refuseEffort(key, kind, values, 'set');
  if (kind === 'routes') {
    /* The value may arrive two ways, and they mean the same thing:
     *
     * - one host's selection — `config set model zhipu/glm-5.3-flash --host dsh [--effort high]` —
     *   laid onto the map the layer already states;
     * - a whole map as JSON — `{"dsh":"a/b"}` or `{"dsh":{"model":"a/b","effort":"high"}}` — for a
     *   caller that holds the map already (the shape `config get model` prints, and the road a hand
     *   edit takes).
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
      if (effort !== '') {
        throw new Error(
          `config set ${key} took a whole map and --effort ${effort} together: a map already names each ` +
            'host\'s effort beside its model, so the flag has nothing left to say. Put the effort in the ' +
            'map, or drop it.',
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
    // An object-shaped value that is not a well-formed map is refused, never filed under one host's
    // route: the mistake would land in the record and read as a (broken) route there.
    if (raw.trim().startsWith('{')) {
      throw new Error(
        `config set ${key} read a JSON object that is not a well-formed route map: ${key} wants ` +
          `${routesExpectation()}, but read ${JSON.stringify(raw)}`,
      );
    }
    if (host === undefined || host === '') {
      throw new Error(
        `config set ${key} needs the host this route belongs to: pass --host <name> ` +
          '(a route is a word only the host that serves it can read, so one value cannot stand for every host)',
      );
    }
    const stated = effort === '' ? raw : { model: raw, effort };
    await superworker.config.setRoute(key, host, stated, target.at);
    const reading = await superworker.config.get(key, target.at);
    return {
      stdout:
        `CONFIG: ${key}[${host}] = ${typeof stated === 'string' ? pyScalar(stated) : pyCompact(stated)} (written to ${layerLabel(target.layer, values.cycle, values.node)})\n` +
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
   * silently unroute the rest. The engine's own locked take-off (`config.unsetRoute`) rewrites the
   * layer's own cell with that one entry gone; with no `--host` (and nothing but this harness
   * standing in, which is not a statement) the whole cell goes, which is what "take this setting off
   * this layer" means for a cell that names no host. An entry carries its effort beside it, so one
   * take-off drops model and effort together — `--effort` has nothing to name here and is refused. */
  const namedHost = typeof values.host === 'string' && values.host !== '' ? values.host : '';
  const kind = namedHost === '' && (values.effort === undefined || values.effort === '')
    ? undefined
    : await knobKindOf(root, io, key);
  if (namedHost !== '') refuseHostOnScalar(key, kind, values, 'unset');
  refuseEffort(key, kind, values, 'unset');
  if (namedHost !== '' && kind === 'routes') {
    /* The last host's entry going leaves an empty cell, and an empty map is a hand edit with no
     * meaning to honour — the engine takes the cell itself off the layer in that case, and treats a
     * cell that stated nothing the same way. */
    await superworker.config.unsetRoute(key, namedHost, target.at);
    const after = await superworker.config.get(key, target.at);
    return {
      stdout:
        `CONFIG: ${key}[${namedHost}] dropped from ${layerLabel(target.layer, values.cycle, values.node)}\n` +
        `CONFIG: effective ${key} = ${shownValue(after.value)} (from ${sourceText(after, values.cycle, values.node)})`,
    };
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
  // Why a plugin's chain does not hold, one walk per declared plugin through the shared transitive
  // walk (`requiresBreakOf`) — the same walk the runtime gate and the ticket template take, with the
  // same `pluginGateOn` switch reading.
  const requiresBreakReason = (broken: RequiresBreak): string => {
    if (broken.kind === 'missing') return `requires ${broken.name} (not installed)`;
    if (broken.kind === 'broken') return `requires ${broken.name} (broken declaration)`;
    if (broken.kind === 'off') return `requires ${broken.name} = off`;
    return `requires ${broken.name} is unreadable`;
  };
  const chainReasons = new Map<string, string | undefined>();
  for (const folder of folders) {
    if (folder.decl === null) continue;
    const broken = await requiresBreakOf(folder, {
      folders: byName,
      knobOf: (key) => effective[key]?.value,
    });
    chainReasons.set(folder.name, broken === undefined ? undefined : requiresBreakReason(broken));
  }
  const chainReasonOf = (folder: PluginFolder): string | undefined => chainReasons.get(folder.name);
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
    if (own !== undefined && own !== key && !pluginGateOn(effective[own]?.value)) return `${own} = off`;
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
  const cycleLabel = values.cycle ?? (
    values.node !== undefined
      ? (await superworker.ledger.cycles.holder(values.node)).holders[0]?.id
      : undefined
  );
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
    lines.push(...valueLines(reading, cycleLabel, values.node));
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
  if (named.length === 0) {
    const rosterLines = formatRosterLines(await readRoster(io.homeDir));
    if (rosterLines.length > 0) lines.push(...(lines.length > 0 ? [''] : []), 'roster:', ...rosterLines);
  }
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
