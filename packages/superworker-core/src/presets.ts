/**
 * The starter presets: the two field tables a new workspace is born with, the machine knob naming the
 * default one, and the read-only standing of one project against the preset in force.
 *
 * - **Two presets, written out whole.** `code` is the code-engineering starter, `general` the office /
 *   general one (the factory default: see `DEFAULT_STARTER_PRESET`). The tables are the one spelling of
 *   "what a starter carries": `init` lands them, the standing reads them, and a caller that shows the
 *   choices (`STARTER_PRESET_NAMES`) reads them here.
 * - **`init` lands the fields explicitly, once.** A fresh (or force-reset) `.superworker/config.json`
 *   carries the preset's fields as ordinary settings, so the project is decoupled from the machine's
 *   default from birth: later switching it never reaches back into an existing project. An existing
 *   `config.json` is never touched by the landing — `config set` is the only writer afterwards.
 * - **The machine's own default is one knob.** `starter_preset` takes the machine layer alone; reading
 *   it for the landing tolerates a machine layer that cannot be read — `init` is the bottom line and
 *   does not refuse over it, so the raw read answers the factory default instead of throwing.
 */
import { readJsonFile, jsonBytes, utf8Text } from './jsonio.ts';
import { isJsonObject } from './fs-helpers.ts';
import { globalConfigPath, recordPaths } from './paths.ts';

/**
 * The names of the two starter presets, in display order (`code` first); the factory default: see
 * `DEFAULT_STARTER_PRESET`.
 */
export const STARTER_PRESET_NAMES = ['code', 'general'] as const;

/** One starter preset's name. */
export type StarterPresetName = (typeof STARTER_PRESET_NAMES)[number];

/** The starter preset a new workspace gets when nobody named one: the factory default (`general`). */
export const DEFAULT_STARTER_PRESET: StarterPresetName = 'general';

/** The knob that names the machine's starter preset for new workspaces (`config set starter_preset … --global`). */
export const STARTER_PRESET_KNOB = 'starter_preset';

/** The preset fields as raw config values (`string | number`), typed here so the table states its own shape. */
export type PresetValue = string | number;

/**
 * The two starter presets, verbatim: what `init` lands into a fresh project config, and what the
 * standing compares the project's explicit fields against.
 */
export const STARTER_PRESETS: Readonly<Record<StarterPresetName, Readonly<Record<string, PresetValue>>>> = {
  code: { code: 'on', node_review_rounds: 'unlimited' },
  general: { code: 'off', node_review_rounds: 0, worktree_mode: 'off' },
};

/** The preset name a raw value stands for: one of the two words, or the factory default for anything else. */
export function starterPresetNameOf(raw: unknown): StarterPresetName {
  return raw === 'general' ? 'general' : raw === 'code' ? 'code' : DEFAULT_STARTER_PRESET;
}

/**
 * The machine layer's config document as the raw object it states, or `null` when the file is
 * absent, cannot be read, or states no object — the one tolerant read the two machine-layer entries
 * share (`globalStarterPreset`, `effectiveGlobalStarterFields`): their callers (`init` above all)
 * must not refuse over the machine layer's own state, so a file that is there but says nothing
 * readable answers as "nothing stated" and the factory defaults stand.
 */
async function readMachineConfigDocument(homeDir?: string): Promise<Record<string, unknown> | null> {
  try {
    const read = await readJsonFile(globalConfigPath(homeDir), 'the machine layer config');
    if (read.kind === 'present' && isJsonObject(read.value)) {
      return read.value;
    }
  } catch {
    // The machine layer is not readable (or not parsable): nothing is stated here.
  }
  return null;
}

/**
 * The machine's starter preset for new workspaces: the `starter_preset` word of the machine layer's
 * config (`<home>/.superworker/config.json`), factory default: see `DEFAULT_STARTER_PRESET`. A
 * machine layer that is absent, cannot
 * be read, or does not parse states nothing here — the factory default answers — because the callers
 * of this read (`init` above all) must not refuse over the machine layer's own state.
 */
export async function globalStarterPreset(homeDir?: string): Promise<StarterPresetName> {
  const raw = await readMachineConfigDocument(homeDir);
  return starterPresetNameOf(raw?.[STARTER_PRESET_KNOB]);
}

/** The document a fresh (or force-reset) `.superworker/config.json` lands with: the preset's fields, in the record writers' byte rule (two-space JSON, LF, no trailing newline). */
export function starterPresetBody(name: StarterPresetName): string {
  return utf8Text(jsonBytes(STARTER_PRESETS[name]));
}

/** Serialize an arbitrary starter-field map into the `.superworker/config.json` byte format. */
export function starterFieldsBody(fields: Readonly<Record<string, PresetValue>>): string {
  return utf8Text(jsonBytes(fields));
}

/**
 * Read the machine's effective starter fields from `<home>/.superworker/config.json`.
 * Starts from the named `starter_preset` (or factory `general`), overlays any valid explicit
 * global starter fields (`code`, `node_review_rounds`, `worktree_mode`),
 * and omits `worktree_mode` when `code === 'on'` and `worktree_mode` is not explicitly pinned.
 */
export async function effectiveGlobalStarterFields(homeDir?: string): Promise<Record<string, PresetValue>> {
  // The three fields are judged by the settings chain's own kind gate (`parseConfigValue`) — the
  // starter fields' value domains are the knobs' domains, so the rule is not kept twice. The gate is
  // reached at call time, not at import: `config.ts` spells its knob table with the starter names
  // above, so a top-level import here would close an initialisation loop between the two modules.
  const { BUILTIN_KNOBS, parseConfigValue } = await import('./config.ts');
  const raw = await readMachineConfigDocument(homeDir);
  const baseName = raw !== null && raw[STARTER_PRESET_KNOB] !== undefined
    ? starterPresetNameOf(raw[STARTER_PRESET_KNOB])
    : DEFAULT_STARTER_PRESET;
  const fields: Record<string, PresetValue> = { ...STARTER_PRESETS[baseName] };
  if (raw !== null) {
    const code = parseConfigValue('switch', raw['code']);
    if (typeof code === 'string') fields['code'] = code;
    const rounds = parseConfigValue('count', raw['node_review_rounds']);
    if (typeof rounds === 'string' || typeof rounds === 'number') fields['node_review_rounds'] = rounds;
    // The mode's vocabulary is the knob cell's own (`BUILTIN_KNOBS`), never a second list here.
    const mode = parseConfigValue('word', raw['worktree_mode'], BUILTIN_KNOBS['worktree_mode']?.values);
    if (typeof mode === 'string') {
      fields['worktree_mode'] = mode;
    } else if (fields['code'] === 'on') {
      delete fields['worktree_mode'];
    } else {
      fields['worktree_mode'] = 'off';
    }
  }
  return fields;
}

/** Match a field map against the two built-in starter presets, or `null` when custom. */
export function matchStarterPreset(fields: Readonly<Record<string, unknown>>): StarterPresetName | null {
  for (const name of STARTER_PRESET_NAMES) {
    const table = STARTER_PRESETS[name];
    const matchesTable = Object.entries(table).every(([key, value]) => fields[key] === value);
    if (!matchesTable) continue;
    if (name === 'code' && fields['worktree_mode'] !== undefined) continue;
    return name;
  }
  return null;
}

/** The standing of one project's starter preset against the machine's own: the facts a host reads, plus the names behind them. */
export interface StarterPresetStanding {
  /** The starter preset the machine's effective global starter fields match, or `null` when customized. */
  readonly globalPreset: StarterPresetName | null;
  /** The machine's effective starter fields that new workspaces inherit on `init`. */
  readonly globalFields: Readonly<Record<string, PresetValue>>;
  /** The starter preset whose whole field table this project's config states exactly; null when it states none. */
  readonly projectPreset: StarterPresetName | null;
  /** The project's explicit preset fields differ from the current global starter fields — a field the project does not state differs too. */
  readonly differsFromGlobal: boolean;
  /** The project config carries no explicit `code` setting: no key, or a value the switch kind does not take (`on` / `off` are the two). */
  readonly missingCode: boolean;
  /**
   * The project config file is there, but no object document could be taken from it (unparsable bytes,
   * JSON that is not an object, or a read that failed). The file states nothing, so every other fact of
   * this standing is a guess over it — a reader that would act on one (a migration hint, a one-click
   * write) asks this fact first and stays out of a file it cannot read.
   */
  readonly configUnreadable: boolean;
  /**
   * Whether the no-explicit-`code` hint applies to this standing: `missingCode` judged against
   * `configUnreadable`, in its one place. "No explicit code" is a guess over a file nobody could
   * take a document from, so a hint over it would name writes that cannot land — both hint writers
   * read this one field (`doctor.presetChecks`, `config describe`), and the state cannot present
   * two faces.
   */
  readonly hintApplies: boolean;
}

/** The options of `starterPresetStanding`: where the machine layer's home is (tests shut it into a temporary directory). */
export interface StarterPresetStandingOptions {
  readonly homeDir?: string;
}

/**
 * The read-only standing of one project: the global starter preset in force, the preset this
 * project's config states (if either), and the facts a host acts on — the project's explicit preset
 * fields differing from that global starter fields, the project config lacking an explicit `code` setting
 * (the legacy shape, the one the migration hint names), and whether the config file is there but
 * unreadable (the state over which no hint is honest). Nothing is written; a project config that is
 * absent, unreadable, or not an object reads as one stating nothing.
 */
export async function starterPresetStanding(
  root: string,
  options: StarterPresetStandingOptions = {},
): Promise<StarterPresetStanding> {
  const globalFields = await effectiveGlobalStarterFields(options.homeDir);
  const globalPreset = matchStarterPreset(globalFields);
  const { document, unreadable } = await projectConfigDocument(root);
  const code = document?.['code'];
  const missingCode = !(code === 'on' || code === 'off');
  const differsFromGlobal =
    document === null || Object.entries(globalFields).some(([key, value]) => document[key] !== value);
  let projectPreset: StarterPresetName | null = null;
  if (document !== null) {
    // The project side answers through the same matcher the global side reads — the guard that
    // keeps a table carrying `worktree_mode` out of the code preset is the matcher's, so both
    // sides of the standing give the same fields the same answer.
    projectPreset = matchStarterPreset(document);
  }
  const hintApplies = missingCode && !unreadable;
  return { globalPreset, globalFields, projectPreset, differsFromGlobal, missingCode, configUnreadable: unreadable, hintApplies };
}

/**
 * The project config document as the raw JSON object it states, with the reading's own third state:
 * `document` is null when the file is absent or states no object, and `unreadable` is true only when
 * the file is there but no document could be taken from it — unparsable bytes, JSON that is not an
 * object, or a read that failed. The distinction is the whole point: an absent file is the legacy
 * shape a migration hint may name, while a file that is there and cannot be read is a state the
 * cells that own that file report, and a hint over it would be a guess.
 */
async function projectConfigDocument(
  root: string,
): Promise<{ readonly document: Record<string, unknown> | null; readonly unreadable: boolean }> {
  try {
    const read = await readJsonFile(recordPaths(root).configJson, 'config.json');
    if (read.kind === 'present') {
      if (isJsonObject(read.value)) {
        return { document: read.value, unreadable: false };
      }
      // There, but not an object: the file answers, and it names no fields.
      return { document: null, unreadable: true };
    }
  } catch {
    // Present but unparsable (or unreadable for another reason): no document can be taken from it.
    return { document: null, unreadable: true };
  }
  return { document: null, unreadable: false };
}
