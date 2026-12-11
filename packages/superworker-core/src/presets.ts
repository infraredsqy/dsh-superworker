/**
 * The starter presets: the two field tables a new workspace is born with, the one knob naming the
 * machine's own default, the tolerant read of that knob, and the read-only standing of one project
 * against the preset in force.
 *
 * - **Two presets, written out whole.** `code` is the code-engineering starter, `general` the
 *   office / general one (the factory default: see `DEFAULT_STARTER_PRESET`). Each names the
 *   fields that say how the work runs —
 *   `code` (the kit switch), `node_review_rounds` (the per-node review ceiling), `review_auto`
 *   (the drained-line acceptance) and `answer` (whether reports unfold concept names) — and
 *   `general` also sets `worktree_mode` to `off` so office tasks work on the main tree without
 *   per-node worktrees; every other knob keeps its factory cell.
 *   The tables are the one spelling of "what a starter carries": `init` lands them, the standing
 *   reads them, and a caller that shows the choices (`STARTER_PRESET_NAMES`) reads them here.
 * - **`init` lands the fields explicitly, once.** A fresh (or force-reset) `.superworker/config.json`
 *   carries the preset's fields as ordinary settings, so the project is decoupled from the
 *   global starter preset from birth: later switching the machine's default never reaches back into
 *   an existing project. An existing `config.json` is never touched by this landing — `config set`
 *   is the only writer afterwards.
 * - **The machine's own default is one knob.** `starter_preset` (word: `code` / `general`, the
 *   factory default: see `DEFAULT_STARTER_PRESET`) takes the machine layer alone; `config set
 *   starter_preset general --global` is how a
 *   person switches what *new* workspaces start with. Reading it for the landing tolerates a machine
 *   layer that cannot be read: `init` is the bottom line and does not refuse over it, so the raw
 *   read answers the factory default instead of throwing (the strict chain read answers the same for
 *   a sound file).
 * - **The standing is read-only.** `starterPresetStanding` hands the structured facts a host
 *   needs — whether the project's explicit preset fields differ from the current global starter
 *   preset, whether the project config carries no explicit `code` setting, and whether the config
 *   file is there but no document could be taken from it — plus the two names (the global one in
 *   force, the preset the project states, if either). The facts are compared at
 *   the explicit layer: a field the project does not state differs from the preset's value, and an
 *   explicit `code` setting is one the switch kind honours (`on` / `off`). A project config that
 *   cannot be read or parsed states nothing — the same tolerance the settings chain's host-side
 *   readers keep — and says so (`configUnreadable`): a fact judged over a file nobody can read
 *   would misreport, so the readers that act on it ask this one first.
 */
import { readJsonFile, jsonBytes, utf8Text } from './jsonio.ts';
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
  code: { code: 'on', node_review_rounds: 'unlimited', review_auto: 'on', answer: 'technical' },
  general: { code: 'off', node_review_rounds: 0, review_auto: 'off', answer: 'plain', worktree_mode: 'off' },
};

/** The preset name a raw value stands for: one of the two words, or the factory default for anything else. */
export function starterPresetNameOf(raw: unknown): StarterPresetName {
  return raw === 'general' ? 'general' : raw === 'code' ? 'code' : DEFAULT_STARTER_PRESET;
}

/**
 * The machine's starter preset for new workspaces: the `starter_preset` word of the machine layer's
 * config (`<home>/.superworker/config.json`), factory default: see `DEFAULT_STARTER_PRESET`. A
 * machine layer that is absent, cannot
 * be read, or does not parse states nothing here — the factory default answers — because the callers
 * of this read (`init` above all) must not refuse over the machine layer's own state.
 */
export async function globalStarterPreset(homeDir?: string): Promise<StarterPresetName> {
  try {
    const read = await readJsonFile(globalConfigPath(homeDir), 'the machine layer config');
    if (read.kind === 'present' && read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value)) {
      return starterPresetNameOf((read.value as Record<string, unknown>)[STARTER_PRESET_KNOB]);
    }
  } catch {
    // The machine layer is not readable (or not parsable): the factory default answers.
  }
  return DEFAULT_STARTER_PRESET;
}

/** The document a fresh (or force-reset) `.superworker/config.json` lands with: the preset's fields, in the record writers' byte rule (two-space JSON, LF, no trailing newline). */
export function starterPresetBody(name: StarterPresetName): string {
  return utf8Text(jsonBytes(STARTER_PRESETS[name]));
}

/** Serialize an arbitrary starter-field map into the `.superworker/config.json` byte format. */
export function starterFieldsBody(fields: Readonly<Record<string, PresetValue>>): string {
  return utf8Text(jsonBytes(fields));
}

function isValidSwitch(value: unknown): value is 'on' | 'off' {
  return value === 'on' || value === 'off';
}

function isValidRounds(value: unknown): value is 'unlimited' | number {
  return value === 'unlimited' || (typeof value === 'number' && Number.isInteger(value) && value >= 0);
}

function isValidAnswer(value: unknown): value is 'plain' | 'technical' {
  return value === 'plain' || value === 'technical';
}

function isValidWorktreeMode(value: unknown): value is 'off' | 'fork' | 'reuse' {
  return value === 'off' || value === 'fork' || value === 'reuse';
}

/**
 * Read the machine's effective starter fields from `<home>/.superworker/config.json`.
 * Starts from the named `starter_preset` (or factory `general`), overlays any valid explicit
 * global starter fields (`code`, `node_review_rounds`, `review_auto`, `answer`, `worktree_mode`),
 * and omits `worktree_mode` when `code === 'on'` and `worktree_mode` is not explicitly pinned.
 */
export async function effectiveGlobalStarterFields(homeDir?: string): Promise<Record<string, PresetValue>> {
  let raw: Record<string, unknown> | null = null;
  try {
    const read = await readJsonFile(globalConfigPath(homeDir), 'the machine layer config');
    if (read.kind === 'present' && read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value)) {
      raw = read.value as Record<string, unknown>;
    }
  } catch {
    // Unreadable global config falls back to factory defaults.
  }
  const baseName = raw !== null && raw[STARTER_PRESET_KNOB] !== undefined
    ? starterPresetNameOf(raw[STARTER_PRESET_KNOB])
    : DEFAULT_STARTER_PRESET;
  const fields: Record<string, PresetValue> = { ...STARTER_PRESETS[baseName] };
  if (raw !== null) {
    if (isValidSwitch(raw['code'])) fields['code'] = raw['code'];
    if (isValidRounds(raw['node_review_rounds'])) fields['node_review_rounds'] = raw['node_review_rounds'];
    if (isValidSwitch(raw['review_auto'])) fields['review_auto'] = raw['review_auto'];
    if (isValidAnswer(raw['answer'])) fields['answer'] = raw['answer'];
    if (isValidWorktreeMode(raw['worktree_mode'])) {
      fields['worktree_mode'] = raw['worktree_mode'];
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
  return { globalPreset, globalFields, projectPreset, differsFromGlobal, missingCode, configUnreadable: unreadable };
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
      if (read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value)) {
        return { document: read.value as Record<string, unknown>, unreadable: false };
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
