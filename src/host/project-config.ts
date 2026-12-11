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
 * The declaration read carries two more plugin-owned cells beside the
 * vocabulary, laid onto entries the same way: a knob's `recommended` value
 * (display metadata the plugin states for its knob; the pane offers it, and
 * nothing here reads it as a value in force) and the declaring plugin's own
 * identity together with the parent plugins its declaration names
 * (`requires`). Both belong to the plugin's declaration, so they
 * are bridged, never spelled here — the engine edit and the plugin edit move
 * the reading without a host or client change.
 */
import { acceptedLayers, BUILTIN_KNOBS, declaredKnobSpecs, knobSpecs, loadPlugins } from 'superworker-core'
import type { PluginFolder, StarterPresetName, StarterPresetStanding } from 'superworker-core'
import { shippedPluginsDir } from './skill-paths.ts'
import type { RecordRefusal } from './failure.ts'
import type { ModelRoute } from './seams.ts'

/** Which layer a value actually lives on. */
export type ConfigLayer = 'default' | 'cycle' | 'project' | 'global'

/**
 * What a layer's overwrite tag looks like in the tool's printed line: recognized by the first two
 * characters; an unreadable layer name gets no layer rather than inventing a reading the tool never
 * gave.
 *
 * Both spellings the tool has printed are accepted — the Chinese words and the English ones — and
 * they map to the same three layers. These are INBOUND tokens matched against the tool's stdout, not
 * words this plugin says: they are never rendered, so they are not in the client's dictionary and
 * must not move there. Accepting both is what keeps this reader working across the tool's own
 * wording changes; a layer name neither spelling covers still yields no layer.
 */
const LAYER_HEADS: readonly (readonly [ConfigLayer, string])[] = [
  ['default', '出厂默认'],
  ['cycle', 'cycle '],
  ['project', '项目 '],
  ['global', '全局 '],
  ['default', 'factory default'],
  ['project', 'project '],
  ['global', 'global '],
]

/**
 * The printed line. Key names are alphanumerics and underscores; the value
 * sits between the equals sign and the parentheses, the layer name inside the
 * parentheses and itself free of parentheses.
 *
 * Either width of parenthesis is accepted: the tool has printed the full-width
 * pair and the half-width pair, and this reader's job is to read what it is
 * given rather than to insist on one of them.
 *
 * The value group is lazy: values like `worktree_mode = off` contain no
 * spaces, but if a value with spaces ever shows up, the trailing "space +
 * parenthesis" is the separator — the greedy version would swallow the value up
 * to just before the last parenthesis.
 */
const CONFIG_LINE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*[（(]([^（）()]*)[）)]\s*$/u

/** What one parsed line yields. */
export interface ConfigEntry {
  /** The effective value as the tool printed it. */
  readonly value: string
  /** Which layer this value lives on; `null` when the layer name is unreadable. */
  readonly layer: ConfigLayer | null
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
   * The value the declaring plugin recommends for this knob, as its declaration states it. Present
   * only for a plugin knob whose declaration states one (a number/word as the knob's kind takes it);
   * a built-in setting carries none, and the pane offers it without this half reading it as a value.
   */
  readonly recommended?: string | number | boolean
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
 * (`src/client/words.ts`). What the tool itself said, when it said anything, rides along in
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
   * it is read at the same moment as the values and goes stale exactly when they do. Absent means this
   * host carries no model registry; the row then offers nothing and still takes a typed route.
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

/** Parse a layer name into a layer; `null` when unreadable. */
function layerOf(word: string): ConfigLayer | null {
  const head = LAYER_HEADS.find(([, text]) => word === text || word.startsWith(text))
  return head === undefined ? null : head[0]
}

/**
 * Parse the lines `superworker config list` prints into a table. Unrecognizable lines
 * are skipped (the tool also prints things like `Warning:` on that stream —
 * that is other output); a line whose value is empty is skipped too: an empty
 * value yields no reading.
 */
export function parseConfigList(text: string): Record<string, ConfigEntry> {
  const out: Record<string, ConfigEntry> = {}
  for (const line of text.split(/\r?\n/u)) {
    const matched = CONFIG_LINE.exec(line)
    if (matched === null) continue
    const [, key, value, layer] = matched
    if (key === undefined || value === undefined || layer === undefined) continue
    if (value.length === 0) continue
    out[key] = { value, layer: layerOf(layer) }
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
 * Two plugin-owned cells ride beside the vocabulary: the knob's `recommended` value (off the same
 * merged spec, which only folds one the knob could actually take) and the declaring plugin's own
 * identity with the parents its declaration names — the plugin a key belongs to being the folder the
 * merge itself folds for it (`knobOwnersOf`, below), so the cells describe the declaration the value
 * in force came from.
 */
export async function declaredKnobs(disabledPlugins?: readonly string[]): Promise<Record<string, DeclaredKnob>> {
  const scan = await loadPlugins(shippedPluginsDir(), disabledPlugins)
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
          ...(spec.recommended !== undefined ? { recommended: spec.recommended } : {}),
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

/** One knob cell as the reading carries it: the candidate words, the layers it takes, and the two plugin-owned cells. */
export interface DeclaredKnob {
  /** The words the declaration accepts, in the engine's order; absent when it states no vocabulary. */
  readonly options?: readonly string[]
  /** The layers the declaration takes, in the engine's chain order. */
  readonly layers: readonly string[]
  /** The value the declaring plugin recommends; absent when its declaration states none. */
  readonly recommended?: string | number | boolean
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
 * without a word said, which is exactly how the plugin vocabularies went missing once — the caller
 * that has the reading makes the one call that reads the whole declaration.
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
          ...(declared.recommended === undefined ? {} : { recommended: declared.recommended }),
          ...(declared.plugin === undefined ? {} : { plugin: declared.plugin }),
          ...(declared.requires === undefined ? {} : { requires: declared.requires }),
          layers: declared.layers,
        }
  }
  return out
}