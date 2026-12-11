import { resolveConfig, type ConfigValue, type KnobSpec } from '../config';
import { messageOf } from '../fs-helpers';
import { nodeSpecPath, projectRootOf, recordPaths } from '../paths';
import { pluginBase } from './base';
import type { PluginAssembly } from './assembly';
import { implOf, PLUGIN_IMPL_NAME } from './scan';
import { warnLine } from './doors';
import { commandEntryOf, routableCommands, requiredCoreWords } from './commands';
import { declaredKnobSpecs, declaredReadingKeys, readingsOf } from './tables';
import type {
  PluginCommandEntry,
  PluginContext,
  PluginFolder,
  PluginGraphSnapshot,
  PluginInsertTarget,
  PluginReadingEntry,
} from './types';

/**
 * The record base, handed to every context as `ctx.base`: stateless cells over the engine's own
 * record IO, so a plugin's own record layer takes its mechanics from here — one foundation, no
 * per-plugin copy.
 */
const BASE = pluginBase();

/**
 * The host context: everything a plugin can see at one timing, and nothing outside this surface.
 * The caller reads the scene and hands it in — the line record, the node in hand, the ticket, the graph
 * snapshot — so the plugin gets no path of the record directory and no gate that would read the records
 * again, and therefore cannot read behind the project.
 *
 * The two kinds of gate each have their own tolerance: an unreadable knob answers null, a number that cannot
 * be computed answers null, and a command that produces no text answers null as well — each failure leaves one
 * WARNING line (data, not stderr) and the main flow goes on as usual. Whether a command ran at all is a
 * separate question from what text it answered: `run` tells the two apart (`false` for one that did not run),
 * and a command that ran and answered no text is a command that ran. A number asked a second time gets the
 * first answer (the computing function runs once per round); a self-question that goes round in circles is
 * named and then treated as "none this round".
 *
 * **One routing, two readers.** A plugin command is routed here once — find the word in the routing table,
 * load the implementation, cut argv by `keep_name`, call `main`, and read what it answered into the four
 * cells `ran / text / code / error`. This context's `capture` / `run` and `conductor.pluginCommand` both
 * read that one answer, so neither of them has to explain "it did not run" or "it ran without a word".
 */

/**
 * The one spelling of the WARNING line on the tolerant path: `WARNING: plugin <name> <what went wrong>: <detail>`.
 * The line itself is the door module's (`doors.warnLine`), cited here rather than written a second
 * time — the timing door's failure line and this layer's are the same line, so a door and the context
 * around it cannot describe the same fault two ways. Exported from here because the readers of this
 * layer are where they already look for it.
 */
export { warnLine };

/** Turn a reading into a number: a number is a number — a boolean is a decision JSON spells out, and strings are not guessed at. */
function asNumber(value: unknown): number | null {
  return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

/** The number reported inside a ticket (the outputs of a handoff ticket). */
function fromSig(sig: unknown, key: string): number | null {
  if (sig === null || typeof sig !== 'object') return null;
  const outputs = (sig as Record<string, unknown>).outputs;
  if (outputs === null || typeof outputs !== 'object') return null;
  const reading = (outputs as Record<string, unknown>).reading;
  if (reading === null || typeof reading !== 'object') return null;
  return asNumber((reading as Record<string, unknown>)[key]);
}

/**
 * What one routed plugin command did, in the four cells both readers take: whether a routed command was
 * found and ran to its end, the text it answered with, the exit code a `main` answered with a number, and
 * the sentence a failure leaves (`null` when it ran). The WARNING line for a failure is left here as well,
 * so the two readers cannot describe the same failure two ways.
 */
export interface CommandRoute {
  /** The plugin whose word this was; null when no installed plugin claims the word. */
  readonly plugin: string | null;
  /** Whether a routed command was found and its `main()` ran to its end. */
  readonly ran: boolean;
  /** The text the command answered with; null when it answered none (a failure, or an effectful command that answers no text). */
  readonly text: string | null;
  /** The exit code `main` answered with a number, or the `code: 2` a thrown usage refusal carries; null when neither. */
  readonly code: number | null;
  /** The sentence the failure leaves: no routed word, no `main()`, or the throw itself; null when it ran. */
  readonly error: string | null;
}

/**
 * The exit code a thrown plugin refusal asks for: `code: 2` is the one code this seam carries (a
 * usage error answers 2, the code the core's own parser answers a refused line with). Any other
 * thrown refusal, and any other number on it, asks for none — which folds to `main failed` at 1.
 * A number on a thrown error is not a general exit-code channel.
 */
export function refusalCodeOf(error: unknown): number | null {
  if (error === null || typeof error !== 'object') return null;
  return (error as { code?: unknown }).code === 2 ? 2 : null;
}

/**
 * Route one plugin command in this process: the word picks the owning plugin out of the routing table, its
 * `main` runs here, and the answer comes back in the four cells above. Every failure leaves one WARNING line
 * and reads as "it did not run"; a command that ran to its end ran even when it answered no text at all.
 * A thrown refusal may say how the run ended, and this seam carries exactly one code: `code: 2`, the code
 * a refused line of the core's own answers with; every other refusal carries no code and folds to 1.
 *
 * `routable` is the routing table itself, handed in: the core's words are its caller's fact (a word the
 * core answers never routes to a plugin), so this layer is told which words are on the table, and does
 * not work the judgement out again.
 */
export async function routeCommand(
  argv: readonly string[],
  folders: readonly PluginFolder[],
  ctx: PluginContext,
  warnings: string[],
  routable: readonly PluginCommandEntry[],
): Promise<CommandRoute> {
  const neverRan: CommandRoute = { plugin: null, ran: false, text: null, code: null, error: null };
  if (argv.length === 0 || typeof argv[0] !== 'string') return neverRan;
  const word = argv[0];
  // Which plugin owns the word: the routing table's one lookup (the same one the router asks before
  // it decides to run a word at all), never a second matching here.
  const entry = commandEntryOf(routable, word);
  if (entry === undefined) return neverRan;
  const folder = folders.find((f) => f.name === entry.plugin);
  const impl = folder === undefined ? null : await implOf(folder);
  const main = impl === null ? undefined : (impl as Record<string, unknown>).main;
  if (typeof main !== 'function') {
    const error = `plugin ${JSON.stringify(entry.plugin)} declares the command ${JSON.stringify(word)} ` +
      'but has no main() to run it';
    warnings.push(warnLine(entry.plugin, 'has no main()', `the command ${JSON.stringify(word)} cannot run`));
    return { plugin: entry.plugin, ran: false, text: null, code: null, error };
  }
  const callArgv = entry.keepName ? argv : argv.slice(1);
  try {
    const answered = await (main as (argv: readonly string[], ctx: PluginContext) => unknown)(callArgv, ctx);
    // The command ran to its end: what it answered is its business (an effectful one answers no text at all),
    // and a number is the exit code it asks its caller to leave with.
    return {
      plugin: entry.plugin,
      ran: true,
      text: typeof answered === 'string' ? answered : null,
      code: typeof answered === 'number' ? answered : null,
      error: null,
    };
  } catch (error) {
    warnings.push(warnLine(entry.plugin, `failed to run ${JSON.stringify(word)}`, error));
    return {
      plugin: entry.plugin,
      ran: false,
      text: null,
      code: refusalCodeOf(error),
      error: messageOf(error),
    };
  }
}

/** The options for assembling the context: the loaded plugin table, the home shut into a given directory, and where warnings land. */
export interface ContextOptions {
  readonly root: string;
  readonly folders: readonly PluginFolder[];
  readonly homeDir?: string;
  /** Where warnings are gathered: every line of the tolerant path is pushed here (data; the library has no stderr). */
  readonly warnings: string[];
  readonly cycle?: Record<string, unknown>;
  readonly nodeId?: string | null;
  readonly sig?: unknown;
  readonly dag?: PluginGraphSnapshot;
  readonly target?: PluginInsertTarget | null;
  /**
   * Whether this round is a rehearsal: the context then carries `preview: true`, and `run` refuses (its
   * effect belongs to the real timing). The read side — knobs, readings, `nodesInsertedBy`, `capture` —
   * is the same, so a plugin's preview sees the scene its real door would see.
   */
  readonly preview?: boolean;
  /**
   * The round's own assembly: the merged tables (knobs, readings, routing) are worked out once and read
   * from there, instead of being rebuilt by every question this context answers. The assembly was told
   * the core's own words when it was built, so its routing table has them taken off.
   */
  readonly assembly?: PluginAssembly;
  /**
   * The core's own words, for a context built on bare folders with no assembly: they are taken off the
   * routing table its `capture` / `run` walk. The engine's own contexts are built on the round's
   * assembly, which carries the set already; only a caller that reads the context outside a round —
   * a test, a one-off question — hands it in here, and a caller that answers no words of its own says
   * `NO_CORE_WORDS` rather than leaving the cell out (this one is not defaulted: see below).
   */
  readonly coreWords?: ReadonlySet<string>;
}

/** The merged tables one context reads: from the round's assembly when it was handed in, worked out from the folders in hand otherwise. */
async function tablesOf(options: ContextOptions): Promise<{
  knobs: Record<string, KnobSpec>;
  readings: readonly PluginReadingEntry[];
  declared: ReadonlySet<string>;
  routable: readonly PluginCommandEntry[];
}> {
  if (options.assembly !== undefined) {
    return {
      knobs: await options.assembly.knobs(),
      readings: await options.assembly.readings(),
      declared: await options.assembly.declaredReadings(),
      routable: await options.assembly.routable(),
    };
  }
  return {
    knobs: declaredKnobSpecs(options.folders),
    readings: readingsOf(options.folders),
    declared: declaredReadingKeys(options.folders),
    routable: routableCommands(options.folders, requiredCoreWords('createContext', options.coreWords)),
  };
}

export function createContext(options: ContextOptions): PluginContext {
  const { root, folders, warnings } = options;
  const paths = recordPaths(root);
  const cycle = options.cycle ?? {};
  const nodeId = options.nodeId ?? null;
  // The merged tables are read once per context (a table should not shift within one timing); a context
  // built on the round's assembly reads the assembly's own copy, which is one for the whole round.
  //
  // A context built on bare folders must be told the core's words here and now: refused before a single
  // table is read, so the caller learns it on this call rather than on the first `capture` — and never
  // quietly gets a routing table that subtracts nothing (`tablesOf` asks the same guard where it builds
  // that table, which is what narrows the type).
  if (options.assembly === undefined) requiredCoreWords('createContext', options.coreWords);
  const tables = tablesOf(options);

  // The names the declarations state, usable or not, come off the same table read above: the merged
  // reading table has already dropped the ones whose source nobody serves, and `reading` has to tell a
  // key nobody declared apart from one declared but unserved. One scan of one folder set — the
  // assembly's when the round handed one in, the folders in hand otherwise — so the two sides cannot
  // disagree about which folders answered.

  // Knobs: the whole chain is read once and cached for this round (a value should not shift within one timing).
  let chain: Promise<Record<string, ConfigValue | null>> | null = null;
  const readChain = (): Promise<Record<string, ConfigValue | null>> => {
    if (chain === null) {
      chain = tables.then((merged) => resolveConfig(root, {
        homeDir: options.homeDir,
        declaredKnobs: merged.knobs,
        cycle: typeof cycle.id === 'string' ? cycle.id : undefined,
        node: nodeId ?? undefined,
      })).then((readings) => {
        const out: Record<string, ConfigValue | null> = {};
        for (const [key, reading] of Object.entries(readings)) out[key] = reading.value;
        return out;
      }).catch((error) => {
        warnings.push(warnLine('<context>', 'could not read the knob chain', error));
        return {};
      });
    }
    return chain;
  };

  // Readings: a declared cell is supplied by the source it names; a ticket's number comes from outputs.reading of the handoff ticket.
  const computed = new Map<string, number | null>();
  const computing = new Set<string>();

  const cellFor = async (key: string): Promise<PluginReadingEntry | undefined> =>
    (await tables).readings.find((entry) => entry.key === key);

  const computedValue = async (key: string): Promise<number | null> => {
    if (computed.has(key)) return computed.get(key) ?? null;
    const cell = await cellFor(key);
    const by = cell?.by ?? '';
    const plugin = cell?.plugin ?? '?';
    let value: number | null = null;
    if (by !== '') {
      if (computing.has(key)) {
        warnings.push(warnLine(
          plugin,
          `asked for ${JSON.stringify(key)} while computing it`,
          'the number stays unknown this pass',
        ));
      } else {
        computing.add(key);
        try {
          const folder = folders.find((f) => f.name === plugin);
          const impl = folder === undefined ? null : await implOf(folder);
          const call = impl === null ? undefined : (impl as Record<string, unknown>)[by];
          if (folder === undefined || impl === null) {
            warnings.push(warnLine(plugin, 'has no usable implementation', `${PLUGIN_IMPL_NAME} is missing or will not load`));
          } else if (typeof call !== 'function') {
            warnings.push(warnLine(plugin, `has no ${by}()`, `its source for ${JSON.stringify(key)} cannot be computed`));
          } else {
            value = asNumber(await (call as (ctx: PluginContext) => unknown)(context));
          }
        } catch (error) {
          warnings.push(warnLine(plugin, `failed to compute ${JSON.stringify(key)}`, error));
          value = null;
        } finally {
          computing.delete(key);
        }
      }
    }
    computed.set(key, value);
    return value;
  };

  const context: PluginContext = {
    root,
    ...(options.preview === true ? { preview: true } : {}),
    cycle,
    nodeId,
    sig: options.sig ?? null,
    dag: options.dag ?? { nodes: {} },
    target: options.target ?? null,
    // Which project root a directory named on a command line acts on: the engine answers it in one
    // place (`src/paths.ts`), and this is the one way a plugin's command surface reaches that
    // answer. Nothing here re-spells the rule — a second copy would be the drift this seam exists to
    // prevent.
    projectRootOf,

    async knob(name: string) {
      if (name === '') return null;
      const chainRead = await readChain();
      return chainRead[name] ?? null;
    },

    async reading(key: string) {
      if (key === '') return null;
      const cell = await cellFor(key);
      // The ticket's own number is the answer for a key no declaration names at all: the caller is
      // asking for the number the handoff carried under that name. A key a declaration does name but
      // the registry took off (its `source` is not one the plugins serve) reads as unknown instead —
      // the same reading `doctor` reports, so a shape gate cannot judge on a number doctor calls
      // unserved. A ticket-sourced cell is the ticket's number by declaration.
      if (cell === undefined) {
        return (await tables).declared.has(key) ? null : fromSig(options.sig ?? null, key);
      }
      if (cell.source === 'ticket') return fromSig(options.sig ?? null, key);
      return computedValue(key);
    },

    nodesInsertedBy(identity: string): string[] {
      const out: string[] = [];
      for (const [id, node] of Object.entries(context.dag.nodes)) {
        if (
          node === null ||
          typeof node !== 'object' ||
          (node.status !== 'todo' && node.status !== 'shelved')
        ) {
          continue;
        }
        if (node.inserted_by === identity) out.push(id);
      }
      return out.sort();
    },

    capture: async (argv) => (await routeCommand(argv, folders, context, warnings, (await tables).routable)).text,
    // A rehearsal may read but must not act: a command whose effect is the point refuses here, and the
    // line it leaves says which word was not run — the picture stays whole instead of quietly missing it.
    run: options.preview === true
      ? async (argv) => {
          warnings.push(
            `WARNING: a rehearsal cannot run \`${argv.map(String).join(' ')}\`: ` +
              "the command's effect belongs to the timing itself",
          );
          return false;
        }
      : async (argv) => (await routeCommand(argv, folders, context, warnings, (await tables).routable)).ran,
    specPath: (nodeIdIn: string) => nodeSpecPath(paths, nodeIdIn),
    base: BASE,
  };

  return context;
}
