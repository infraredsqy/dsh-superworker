/**
 * This workspace's project settings: the lines printed by the tool's command,
 * read into a reading.
 *
 * Only the tool knows the effective value and which layer it came from (the
 * global layer lives in the home directory, out of the workspace file
 * gateway's sight), so this module only parses each line `config list`
 * prints and makes no second set of judgments. Which keys the tool accepts is
 * also the tool's business: no key list is kept here — whatever is printed
 * gets read.
 *
 * The reading carries one more thing the printed lines never did: each key's
 * candidate words, read off the engine's own declaration (`knobSpecs`, the
 * one merge of the engine's built-ins and the plugins' declarations — the
 * plugin half scanned from the same folder this half hands the engine on
 * every words call). That declaration is the only copy of a vocabulary there
 * is — the client spells none of it, so an engine edit moves the panel
 * without a client change. A key whose declaration states no vocabulary
 * carries no candidates, and the row drawn for it falls back to a text box.
 *
 * The declaration read carries the declaring plugin's own identity together
 * with the parent plugins its declaration names (`requires`), beside the
 * vocabulary, laid onto entries the same way. Both belong to the plugin's
 * declaration, so they are bridged, never spelled here — the engine edit and
 * the plugin edit move the reading without a host or client change.
 */
import { acceptedLayers, BUILTIN_KNOBS, declaredKnobSpecs, knobSpecs, loadPlugins } from 'superworker-core'
import type { ConfigValue, PluginFolder, StarterPresetName, StarterPresetStanding } from 'superworker-core'
import { shippedPluginsDir } from './skill-paths.ts'
import type { RecordRefusal } from './failure.ts'
import type { ModelRoute } from './model-catalog.ts'

/**
 * Which layer a value actually lives on: the engine's own layer words, at the engine's own spelling.
 *
 * The engine prints one of these per value, so this half reads the word the engine wrote rather than
 * decoding a sentence the engine wrapped around it. A tag this half has to un-spell — a file path, a
 * Chinese phrase, a parenthesised glob — is a second vocabulary sitting between the two halves, and it
 * breaks silently the day the other half rewords a line. Five words cover the chain, and `builtin` is
 * the declaration's own factory value.
 */
export type ConfigLayer = 'builtin' | 'node' | 'cycle' | 'project' | 'global'

export interface ConfigEntry {
  /**
   * The value in force, as the engine printed it: a JSON scalar (`3`, `"full"`, `true`) or, for the one
   * host-keyed kind, a `{ host: route }` table. Nothing is re-spelled into a string here — the engine
   * hands a typed value and this half passes the type through, so a count really is a number and a
   * table really is a table wherever a reader asks.
   */
  readonly value: ConfigValue | null
  /**
   * Which layer this value lives on. For a host-keyed cell — the one kind whose entries can come from
   * several layers at once — this is the layer of the **single host the reader asks about**, resolved
   * through {@link sourceOfHost}; the whole table is {@link sourcesOf}.
   */
  readonly layer: ConfigLayer | null
  /** A host-keyed cell's layer per host, as the engine printed it; absent for every scalar value. */
  readonly sources?: Readonly<Record<string, ConfigLayer>>
  /**
   * The words this key's declaration accepts, in the order the engine states them. Absent for a key
   * whose declaration states no vocabulary: the row drawn for it falls back to a text box, and no
   * options are invented for it.
   */
  readonly options?: readonly string[]
  /**
   * The layers this key's declaration takes, narrowest spelling as the engine spells them
   * (`cycle` / `project` / `global` / `node`). The client reads it to place a row (a key that takes
   * no project layer gets none in the project pane) and to offer the line's own knobs behind the
   * line picker; absent when the declaration is unreadable, which the row then treats as "the wide
   * layers only".
   */
  readonly layers?: readonly string[]
  /**
   * The folder name of the plugin that declares this key. Present only for a plugin-declared key; a
   * built-in setting subscribes to no plugin, so it carries none.
   */
  readonly plugin?: string
  /**
   * The parent plugins the declaring plugin's `requires` names, as its declaration spells them.
   * Present only for a plugin-declared key whose declaration states the cell — the dependency the
   * engine's own gate asks before the plugin is ever triggered.
   */
  readonly requires?: readonly string[]
}

/**
 * A reading of the project settings.
 *
 * `ok` says whether the tool's run succeeded (command failed to start, non-zero exit); a failure of
 * the reading side itself is a separate layer, handled by the caller via throws. When the tool
 * fails, `entries` is empty and the panel draws "absent from the records".
 *
 * A failure's reason is a code, not a sentence: the tool speaks a language this half cannot know,
 * and neither can it know which language the reader is looking at — the panel spells it
 * (`src/client/shared/words.ts`). What the tool itself said, when it said anything, rides along in
 * `refusal.detail`.
 */
export interface SuperworkerConfigReading {
  /** The absolute workspace root read this time, same name as the five-records reading; settings land in its record. */
  readonly workspaceRoot: string
  readonly ok: boolean
  /** The tool's own output on success; empty on failure, whose reason is a code. */
  readonly text: string
  /** Why the tool's run failed; `null` when it did not. */
  readonly refusal: RecordRefusal | null
  /** Every printed line, keyed by setting key. Keys never printed are not here. */
  readonly entries: Readonly<Record<string, ConfigEntry>>
  /**
   * The model routes this host can open a session on, for the one knob whose value names one.
   *
   * It rides on the reading for the same reason the candidate words do: the side that draws a control
   * spells no vocabulary of its own. This one is not a declaration though — it is the live registry, so
   * it is read at the same moment as the values and goes stale exactly when they do. Each route carries
   * the reasoning levels its model serves, and the level it opens at when none is named, exactly as the
   * host's own registry states them; absent means this host carries no model registry, or states no
   * levels for that model — the row then offers nothing and still takes a typed route.
   */
  readonly routes?: readonly ModelRoute[]
  /**
   * The project's standing against the machine's starter preset, read straight off the engine's own
   * judgment (`starterPresetStanding`): the global preset in force, the preset this project's config
   * states whole, and the two difference facts — the explicit preset fields differing from that
   * global preset, and the config lacking an explicit `code` setting. Present on the project door
   * only: the line door names a line and the machine door names no project, so neither carries
   * facts about one.
   */
  readonly preset?: StarterPresetStanding
  /**
   * The machine layer's own starter-preset answer, read straight off the engine's judgment
   * (`starterPresetStanding`'s global half): the preset the machine's effective global starter
   * fields match whole — `code` / `general` — or `null` when they match neither table. Present on
   * the machine door only: the project door carries the whole standing (`preset`), the line door
   * names a line. The panel's preset pill reads this, and no client-side field table re-derives it.
   */
  readonly presetMode?: StarterPresetName | null
  /**
   * The machine's global layer entries (`config list --global`), read alongside the project config
   * so the project defaults pane can tell whether an explicit project value actually differs from
   * the global value (blue override) or matches it (white).
   */
  readonly globalEntries?: Readonly<Record<string, ConfigEntry>>
}

/** The engine's layer words, as a set: anything else a reading states is not a layer this half knows. */
const LAYERS: ReadonlySet<string> = new Set(['builtin', 'node', 'cycle', 'project', 'global'])

/** One layer word, narrowed; a word this half does not know yields `null` rather than a guess. */
function layerOf(word: unknown): ConfigLayer | null {
  return typeof word === 'string' && LAYERS.has(word) ? (word as ConfigLayer) : null
}

/**
 * Parse the JSON document `superworker config list` prints into a table.
 *
 * One document, one parse: the engine hands `{ key: { value, source } }`, where `source` is a layer word
 * for a scalar cell and a `{ host: layer }` table for the one host-keyed kind — spelled like the value
 * beside it, so nothing here has to know which kinds exist. A document that is not the shape promised
 * yields no entries (the panel then draws "absent from the records"), which is the one honest answer for
 * output this half cannot read: inventing a partial table would draw rows the engine never stated.
 */
export function parseConfigList(text: string): Record<string, ConfigEntry> {
  const out: Record<string, ConfigEntry> = {}
  const trimmed = text.trim()
  if (trimmed.length === 0) return out
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return out
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return out
  for (const [key, cell] of Object.entries(parsed as Record<string, unknown>)) {
    if (cell === null || typeof cell !== 'object' || Array.isArray(cell)) continue
    const reading = cell as { value?: unknown; source?: unknown }
    if (!Object.hasOwn(reading, 'value')) continue
    const value = reading.value
    if (value === null || value === undefined) {
      out[key] = { value: null, layer: layerOf(reading.source) }
      continue
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
      /* The host-keyed shape: `source` is the same table's keys, one layer each. A cell that states a
       * table but no per-host sources (a legacy bare-word cell resolved for nobody) keeps `layer` from
       * the scalar spelling, which the engine still states. */
      const sources: Record<string, ConfigLayer> = {}
      const stated = reading.source
      if (stated !== null && typeof stated === 'object' && !Array.isArray(stated)) {
        for (const [host, layer] of Object.entries(stated as Record<string, unknown>)) {
          const narrowed = layerOf(layer)
          if (narrowed !== null) sources[host] = narrowed
        }
      }
      out[key] = { value: value as ConfigValue, layer: layerOf(reading.source), sources }
      continue
    }
    out[key] = { value: value as ConfigValue, layer: layerOf(reading.source) }
  }
  return out
}

/**
 * The declaration's own cells, keyed by setting name: read off the engine's one list — the built-ins
 * plus the knobs the shipped plugins declare, folded through the engine's one merge
 * (`knobSpecs(declaredKnobSpecs(...))`, the same table doctor reads) — so the reading carries the
 * declaration itself rather than a copy of it. The plugin folder is the one this half hands the engine
 * on every words call (`shippedPluginsDir()`), so the cells describe the same declaration the printed
 * lines were answered from. A key absent from this table is one the tool never declared here; the row
 * drawn for it invents nothing. The table is a plain copy, so no caller can reach back into the
 * engine's cells through it.
 *
 * Two plugin-owned cells ride beside the vocabulary: the declaring plugin's own identity with the
 * parents its declaration names — the plugin a key belongs to being the folder the merge itself
 * folds for it (`knobOwnersOf`, below), so the cells describe the declaration the value in force
 * came from.
 *
 * **The read is cached, not repeated.** Every settings door pays for this table on its way through,
 * and the scan it folds (the shipped plugins folder, the merge, the per-folder ownership walk) is
 * disk work each time — so the whole read is keyed by the two things that decide it, the plugins
 * folder and the disabled list, and its promise is kept once per key, the way
 * `plugin-declarations.ts` keeps a per-folder promise: two callers asking at once open the folder
 * once, and a list of settings doors in one frame share the one answer. The bound is the load scope,
 * not a watch: a frozen declaration cannot change under a running process, and a read that fails is
 * dropped from the cache so a caller can ask again.
 */
export async function declaredKnobs(disabledPlugins?: readonly string[]): Promise<Record<string, DeclaredKnob>> {
  const folder = shippedPluginsDir()
  const key = JSON.stringify([folder, disabledPlugins ?? null])
  const known = declaredKnobsCache.get(key)
  if (known !== undefined) return known
  const reading = readDeclaredKnobs(folder, disabledPlugins)
  declaredKnobsCache.set(key, reading)
  /* A failed read is no answer: drop it so the next caller asks again instead of
     inheriting a rejection forever. */
  reading.catch(() => { declaredKnobsCache.delete(key) })
  return reading
}

/** The per-(plugins folder, disabled list) promises already obtained; the promise is cached, not the value, so two frames asking at once scan once. */
const declaredKnobsCache = new Map<string, Promise<Record<string, DeclaredKnob>>>()

/** The uncached read: one plugin-folder scan, one merge, one ownership walk, folded into the cells the reading carries. */
async function readDeclaredKnobs(pluginsFolder: string, disabledPlugins?: readonly string[]): Promise<Record<string, DeclaredKnob>> {
  const scan = await loadPlugins(pluginsFolder, disabledPlugins)
  const specs = knobSpecs(declaredKnobSpecs(scan.folders))
  const owners = knobOwnersOf(scan.folders)
  const out: Record<string, DeclaredKnob> = {}
  for (const [key, spec] of Object.entries(specs)) {
    const cell: DeclaredKnob = { layers: [...acceptedLayers(spec)] }
    const withWords = spec.values !== undefined && spec.values.length > 0 ? { ...cell, options: [...spec.values] } : cell
    const owner = owners.get(key)
    out[key] = owner === undefined
      ? withWords
      : {
          ...withWords,
          plugin: owner.plugin,
          ...(owner.requires.length > 0 ? { requires: [...owner.requires] } : {}),
        }
  }
  return out
}

/**
 * Which plugin each declared knob belongs to, keyed by knob name: the folder the merged table itself
 * folds for that name, read off the engine's own cell gate one folder at a time —
 * `declaredKnobSpecs([folder])` is exactly the set of cells that folder really contributes, so a cell
 * the gate turns away claims no name and the name passes to the next folder that can take it. That is
 * the same first-claim rule `declaredKnobSpecs` folds by, which is why one reading can never pair a
 * knob's spec with another plugin's dependency list.
 *
 * A name the engine's own list already holds belongs to no plugin: `knobSpecs` keeps the built-in cell
 * when a folder declares the same name, so no plugin's identity may be laid on such a setting — a
 * built-in subscribes to no plugin.
 */
export function knobOwnersOf(folders: readonly PluginFolder[]): Map<string, KnobOwner> {
  const out = new Map<string, KnobOwner>()
  for (const folder of folders) {
    const decl = folder.decl
    if (decl === null) continue
    for (const key of Object.keys(declaredKnobSpecs([folder]))) {
      if (Object.hasOwn(BUILTIN_KNOBS, key)) continue
      if (out.has(key)) continue
      out.set(key, { plugin: folder.name, requires: requiresOf(decl as Record<string, unknown>) })
    }
  }
  return out
}

/** One knob cell as the reading carries it: the candidate words, the layers it takes, and the declaring plugin's own cells. */
export interface DeclaredKnob {
  /** The words the declaration accepts, in the engine's order; absent when it states no vocabulary. */
  readonly options?: readonly string[]
  /** The layers the declaration takes, in the engine's chain order. */
  readonly layers: readonly string[]
  /** The folder name of the plugin that declares this knob; absent for a built-in. */
  readonly plugin?: string
  /** The parent plugins the declaring plugin's `requires` names; absent when its declaration does not state the cell. */
  readonly requires?: readonly string[]
}

/** The plugin one knob's reading belongs to: which folder claims it, and the parents that folder names. */
export interface KnobOwner {
  /** The folder name of the plugin the merged table folded this knob from. */
  readonly plugin: string
  /** The parent plugins that folder's `requires` names; empty when its declaration does not state the cell. */
  readonly requires: readonly string[]
}

/**
 * The parent plugin names one declaration's `requires` cell states, read structurally: an absent or
 * misshapen cell names none, an empty word inside the list is dropped — the shape the engine's own
 * reader keeps (`superworker-core` `declare.ts` `requiresOf`), spelled once on the host side here and
 * shared by both host readers of a decl (the settings reading below, and the skills provider's gate in
 * `skills/provider.ts`), so one decl answers the same parents whichever door reads it. The engine's own
 * gate still judges the cell's shape; this half only bridges it.
 */
export function requiresOf(decl: Record<string, unknown>): readonly string[] {
  const requires = decl['requires']
  return Array.isArray(requires)
    ? requires.filter((word): word is string => typeof word === 'string' && word !== '')
    : []
}

/**
 * The switch a declaration names as its own (`enable_knob`), when it names one; `undefined` when it
 * states none and is always on. The one host-side spelling of this decl-unit reading, shared with the
 * skills provider's gate the same way `requiresOf` above is.
 */
export function enableKnobOf(decl: Record<string, unknown>): string | undefined {
  const key = decl['enable_knob']
  return typeof key === 'string' && key !== '' ? key : undefined
}

/**
 * Lay the declaration's cells onto the parsed entries: an entry keeps whatever its key declares,
 * and a key the declaration says nothing about — or one the tool never printed — is left untouched,
 * since candidates, layers and the plugin's own cells ride on readings and are never fabricated for
 * a key the reading does not hold.
 *
 * The cells are handed in, not defaulted: a default would fall back to a partial declaration
 * without a word said — the caller that has the reading makes the one call that reads the whole
 * declaration.
 */
export function withDeclaredKnobs(
  entries: Record<string, ConfigEntry>,
  knobs: Readonly<Record<string, DeclaredKnob>>,
): Record<string, ConfigEntry> {
  const out: Record<string, ConfigEntry> = {}
  for (const [key, entry] of Object.entries(entries)) {
    const declared = knobs[key]
    out[key] = declared === undefined
      ? entry
      : {
          ...entry,
          ...(declared.options === undefined ? {} : { options: declared.options }),
          ...(declared.plugin === undefined ? {} : { plugin: declared.plugin }),
          ...(declared.requires === undefined ? {} : { requires: declared.requires }),
          layers: declared.layers,
        }
  }
  return out
}
