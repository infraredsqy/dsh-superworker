/**
 * The shared vocabulary of the config pages: the scope a page reads in, the control kinds a row
 * draws, the option words, the starter presets' names, and the dependency gate one row stands
 * behind (the kit's own knob list included — it is what the kit gate reads).
 */
import type { ConfigEntry } from '../../../host/project-config.ts'
import type { Translate } from '../../seams/locale.ts'
import type { WordKey } from '../../locales/index.ts'
/**
 * How a row's value is held. Every kind draws a control the tool can answer:
 * the write road judges, and a refusal returns the control to its place.
 *
 * `model` is the one kind whose candidates are not a declaration but a live reading of the host: the
 * routes it can open a session on, handed in with the reading (`SuperworkerConfigReading.routes`). It
 * draws as a picker with the value spelled `provider/model`, and its "nothing stated" choice is the
 * chain below this layer.
 */
export type ControlKind = 'pick' | 'num' | 'toggle' | 'text' | 'model'

/**
 * The scope a page is read in: this project's defaults, or the chain one line sees.
 *
 * The scope decides two things and nothing else does. Which layer is "the layer being edited" (the
 * project's own, or that line's), so "this row is overridden here" has one answer per page; and what
 * an empty commit means — the project page's knob always has a layer below it, the line page's does
 * not, so only the line page can take an entry off by clearing its control.
 */
export type ConfigScope = 'project' | 'line' | 'node'

/** Each scope's own word, as a dictionary key. */
export const SCOPE_WORDS: Readonly<Record<ConfigScope, WordKey>> = {
  project: 'config.scope.project',
  line: 'config.scope.line',
  node: 'config.scope.node',
}

/** The word a numeric box takes for "no bound": the engine's own spelling, carried as data and never translated. */
export const UNLIMITED_VALUE = 'unlimited'

/**
 * The numeric rows that draw the plain box, not the stepped one. The test threshold counts seconds,
 * which may carry a decimal — a stepper says one whole step at a time, and a second cannot be
 * stepped; the split threshold is a line count a reader types outright. Every other whole-number
 * row wears the hands.
 */
export const PLAIN_NUM_KEYS: readonly string[] = ['test_seconds_limit', 'split_line_threshold']

/**
 * The words a pick control's candidates read as, knob by knob: the engine's own option words are
 * data (the reading hands them over with the declaration), and this table only says them in the
 * reader's language. One table for every page that draws a candidate list — the project's and a
 * line's settings, and the panel's section inside DSH's own settings — so the two can never grow
 * a knob's words apart. A knob or an option the table does not know is a word out of the records,
 * and it prints as it stands in every language.
 */
const ON_OFFLINE_OPTIONS: Readonly<Record<string, WordKey>> = {
  skip: 'config.option.on_offline.skip',
  fallback: 'config.option.on_offline.fallback',
  wait: 'config.option.on_offline.wait',
}

export const CONFIG_OPTION_WORDS: Readonly<Record<string, Readonly<Record<string, WordKey>>>> = {
  answer: {
    plain: 'config.option.answer.plain',
    technical: 'config.option.answer.technical',
  },
  on_review_limit: {
    stop: 'config.option.on_review_limit.stop',
    continue: 'config.option.on_review_limit.continue',
  },
  test_tier: {
    full: 'config.option.test_tier.full',
    minimal: 'config.option.test_tier.minimal',
  },
  when_shelved: {
    stop: 'config.option.when_shelved.stop',
    continue: 'config.option.when_shelved.continue',
  },
  worktree_mode: {
    off: 'config.option.worktree_mode.off',
    fork: 'config.option.worktree_mode.fork',
    reuse: 'config.option.worktree_mode.reuse',
  },
  test_audit_delete: {
    conservative: 'config.option.test_audit_delete.conservative',
    strict: 'config.option.test_audit_delete.strict',
  },
  issue_pool_on_offline: ON_OFFLINE_OPTIONS,
  test_audit_on_offline: ON_OFFLINE_OPTIONS,
  split_on_offline: ON_OFFLINE_OPTIONS,
}

/**
 * One candidate's word, in the reader's language: the shared table's entry when it states one, the
 * engine's own word otherwise. The translator comes in as the first argument rather than being
 * reached for, the same discipline `rowWords` keeps.
 */
export function localizedConfigOption(t: Translate, knob: string, option: string): string {
  const key = CONFIG_OPTION_WORDS[knob]?.[option]
  return key === undefined ? option : t(key)
}

/**
 * The two starter presets' names, as this side spells them: the words the standing's facts carry,
 * and the keys `words.ts` reads the readers' names from. The field tables themselves live on the
 * engine alone — the completion press runs on the host, off the engine's own table — so this side
 * states no second copy of them.
 */
export type StarterPresetName = 'code' | 'general'

/** Whether the kit's switch is in force on the chain a reading states: absent predates the kit, and gates nothing. */
function kitSwitchOf(entries: Readonly<Record<string, ConfigEntry>>): ConfigEntry | undefined {
  return entries['code']
}

/**
 * The install switch keys each plugin id reads on the machine layer, first present wins (the issue
 * plugin's older spelling last) — the same spellings {@link CONFIG_PLUGINS} declares per plugin,
 * keyed by id for the reader that starts from the plugin id rather than the plugin's own entry.
 */
export const PLUGIN_SWITCH_KEYS: Readonly<Record<string, readonly string[]>> = {
  issue: ['issue_pool', 'issue_repair'],
  'file-split': ['file_split'],
  'test-audit': ['test_audit'],
}

/** The code kit's own knobs, in the order readers meet them; the kit switch leads. */
export const KIT_KNOB_KEYS: readonly string[] = ['code', 'test_tier', 'doc_sync']

/**
 * The dependency gate one row stands behind. A gate on a row says the parent it waits for is not
 * in force on this chain: the control draws grayed and carries the dependency word, because the
 * engine's own gate silences the plugin before it would ever fire.
 */
export interface ConfigGate {
  /** The parent knob the row waits for, as the record spells it. */
  readonly knob: string
}

/** Whether the row's own declaration lets the chain's parent gate close on it. */
export function dependencyGateOf(
  key: string,
  entry: ConfigEntry | undefined,
  entries: Readonly<Record<string, ConfigEntry>>,
): ConfigGate | undefined {
  if (key === 'code') return undefined
  const declared = entry?.requires
  if (declared !== undefined) {
    for (const parent of declared) {
      const knob = entries[parent]
      if (knob === undefined || knob.value !== 'on') return { knob: parent }
    }
    return undefined
  }
  /* The kit's own remaining knobs have no `requires` cell of their own — they are the kit — but
   * they are inert while the kit switch reads off, and the row says so the same way. A reading
   * that prints no kit switch predates the kit, and gate nothing. */
  if (KIT_KNOB_KEYS.includes(key)) {
    const kit = kitSwitchOf(entries)
    if (kit !== undefined && kit.value !== 'on') return { knob: 'code' }
  }
  return undefined
}
