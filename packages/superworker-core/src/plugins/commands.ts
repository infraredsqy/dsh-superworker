import { declarationProblems } from './declare';
import { commandsOf } from './tables';
import type { PluginCommandEntry, PluginFolder } from './types';

/**
 * The routing table of plugin command words: the words the plugins claim, judged against the words
 * the core answers itself.
 *
 * The table is the plugin framework's own (it reads declarations, like `tables.ts`); the core's word
 * set is the words layer's fact, so the caller that answers those words hands it in — the engine
 * reads it off the one word table (`CORE_COMMAND_WORDS`) and this framework never imports the words
 * layer. One judgement, two readers: the router's precedence and doctor's report both ask here, so a
 * word the table answers can never quietly belong to a plugin.
 */

/** The words a caller answers itself: the set the routing judgement subtracts. */
export type CoreWords = ReadonlySet<string>;

/** No word is the core's: what a caller that answers no words of its own hands in (a bare table read). */
export const NO_CORE_WORDS: CoreWords = new Set();

/**
 * The guard on a caller that forgot the core's own words: an empty set would let every plugin word
 * shadow a core one — `plan`, `cycle list` — with nothing said about it, so the omission is refused
 * here, by name, at the point the routing table is built. A caller that really answers no words of
 * its own says so with `NO_CORE_WORDS`, which is a decision rather than a default.
 */
export function requiredCoreWords(caller: string, coreWords: CoreWords | undefined): CoreWords {
  if (coreWords === undefined) {
    throw new TypeError(
      `${caller}: the core's own words are not in hand — a plugin routing table built without them ` +
        'would let an installed plugin shadow a word the core answers, silently. Hand the set in ' +
        '(`NO_CORE_WORDS` when this caller answers no words of its own).',
    );
  }
  return coreWords;
}

/**
 * The commands every plugin declares with a sound declaration surface, in folder order (the first to claim one
 * keeps it). Words belong to the declaration: whether code exists does not shake this cell (listing is never
 * executing).
 */
export function commandTable(folders: readonly PluginFolder[]): PluginCommandEntry[] {
  const out: PluginCommandEntry[] = [];
  const seen = new Set<string>();
  for (const folder of folders) {
    const decl = folder.decl;
    if (decl === null || declarationProblems(folder).length > 0) continue;
    const commands = (decl as Record<string, unknown>).commands;
    const cells = commands !== null && typeof commands === 'object' && !Array.isArray(commands)
      ? (commands as Record<string, unknown>)
      : {};
    for (const key of commandsOf(folder)) {
      if (seen.has(key)) continue;
      seen.add(key);
      const cell = cells[key] as Record<string, unknown>;
      const keep = cell.keep_name;
      out.push({
        name: key,
        plugin: folder.name,
        keepName: keep === undefined || keep === null ? true : keep === true,
        summary: typeof cell.summary === 'string' ? cell.summary.trim() : '',
      });
    }
  }
  return out;
}

/** The commands that collide with a core word: the core wins, the plugin's word does not route, and doctor says one line. */
export function commandClashes(folders: readonly PluginFolder[], coreWords: CoreWords): string[] {
  return commandTable(folders)
    .filter((entry) => coreWords.has(entry.name))
    .map((entry) =>
      `plugin ${JSON.stringify(entry.plugin)}: command ${JSON.stringify(entry.name)} is a word this core ` +
      'already answers, so the core keeps it and this one never routes');
}

/** The routing table: commands colliding with a core word are taken off (the core wins), and when two plugins collide the first one keeps the word. */
export function routableCommands(folders: readonly PluginFolder[], coreWords: CoreWords): PluginCommandEntry[] {
  return commandTable(folders).filter((entry) => !coreWords.has(entry.name));
}

/**
 * The entry one word routes to: the routing table's one lookup. "Is this word a plugin's at all" (the
 * router's question, which decides between running the word and answering the listing) and "which
 * plugin answers it" (`context.routeCommand`, inside the run) are the same question asked of the same
 * table, so the table answers it here once and both readers take that answer.
 */
export function commandEntryOf(
  routable: readonly PluginCommandEntry[],
  word: string,
): PluginCommandEntry | undefined {
  return routable.find((entry) => entry.name === word);
}
