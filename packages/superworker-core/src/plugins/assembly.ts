import type { KnobSpec } from '../config';
import { declaredKnobSpecs, declaredReadingKeys, readingsOf } from './tables';
import { usable } from './declare';
import { requiredCoreWords, routableCommands, type CoreWords } from './commands';
import { loadPlugins, pluginsDirOf, type PluginScan } from './scan';
import type { PluginCommandEntry, PluginFolder, PluginReadingEntry } from './types';

/**
 * One assembly of the plugin directory, for one use: the folder scan and every table read off it are worked
 * out once and handed to every point of that use, so a step that asks for the declarations and then for
 * the folders does not read the directory twice — and the doors of one round do not validate the same folder again
 * for every plugin at every timing.
 *
 * The memo lives exactly as long as the assembly does, and every use makes its own. The folder on disk is the
 * only answer: a plugin installed or removed, a knob added, a command word changed, all have to be visible on
 * the next use, which is the freshness the check-up states out loud. Sharing one assembly among the points of
 * a single call is the whole of the sharing here; keeping one on a handle across calls would make the folder
 * on disk stop being the answer, so nothing does that.
 *
 * The core's own words are handed in with the assembly (`coreWords`): the routing table subtracts them, and
 * the plugin framework never reads the word table itself. A caller that answers no words of its own — a bare
 * read of the folder tables — says `NO_CORE_WORDS` out loud; the cell is not defaulted, because an
 * assembly whose routing table silently subtracted nothing would let a plugin word take `plan`'s place.
 * Only `routable()` reads it, so a caller that reads knobs or folders alone is not asked for it.
 */
export interface PluginAssembly {
  /** The loaded plugin folders, in folder order. */
  folders(): Promise<PluginFolder[]>;
  /** The problems of the plugin directory itself (an absent directory is a normal state, not a problem). */
  scanProblems(): Promise<readonly string[]>;
  /** The knobs the installed plugins declare, merged into one settings table. */
  knobs(): Promise<Record<string, KnobSpec>>;
  /** The merged reading table of this round (a declared reading whose source nobody serves is taken off). */
  readings(): Promise<PluginReadingEntry[]>;
  /**
   * The names the declarations state, whether or not their source is served: the raw side of
   * `readings()`. A context reading the ticket fallback needs both sides of the same scan — a name
   * nobody declared is the ticket's own, a name declared and taken off the registry is no number at
   * all — so this is computed here, beside the merged table, from the very folders that table came
   * from. One assembly, one scan, no second folder set.
   */
  declaredReadings(): Promise<Set<string>>;
  /** The routing table of this round: the words the plugins claim that no core word keeps. */
  routable(): Promise<PluginCommandEntry[]>;
  /** The plugins that may act this round: the usable set, worked out once (one disk ask per folder, not per door). */
  available(): Promise<PluginFolder[]>;
}

/** Assemble the plugin directory of one project (or of one named plugin directory) for one use. */
export function pluginAssemblyOf(
  root: string,
  pluginsDir?: string,
  coreWords?: CoreWords,
  disabledPlugins?: readonly string[] | ReadonlySet<string>,
): PluginAssembly {
  let scan: Promise<PluginScan> | null = null;
  const scanned = (): Promise<PluginScan> => {
    if (scan === null) scan = loadPlugins(pluginsDirOf(root, pluginsDir), disabledPlugins);
    return scan;
  };
  const memo = <T>(read: (folders: PluginFolder[]) => T): (() => Promise<T>) => {
    let held: Promise<T> | null = null;
    return () => {
      if (held === null) held = scanned().then((loaded) => read(loaded.folders));
      return held;
    };
  };
  return {
    async folders() {
      return (await scanned()).folders;
    },
    async scanProblems() {
      return (await scanned()).problems;
    },
    knobs: memo((folders) => declaredKnobSpecs(folders)),
    readings: memo((folders) => readingsOf(folders)),
    declaredReadings: memo((folders) => declaredReadingKeys(folders)),
    // The routing table is the one cell that subtracts the core's words, so it is where an omission
    // shows up: a caller that never handed the set in gets a nameable failure instead of a table in
    // which every plugin word is routable.
    routable: memo((folders) =>
      routableCommands(folders, requiredCoreWords('pluginAssemblyOf', coreWords)),
    ),
    available: memo((folders) => folders.filter((folder) => usable(folder))),
  };
}
