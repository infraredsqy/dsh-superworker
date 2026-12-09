/**
 * The starter presets: the two field tables a new workspace is born with, the one knob naming the
 * machine's own default, the tolerant read of that knob, and the read-only standing of one project
 * against the preset in force.
 *
 * - **Two presets, written out whole.** `code` is the code-engineering starter (the factory default),
 *   `general` the office / general one. Each names the three fields that say how the work runs —
 *   `code` (the kit switch), `node_review_rounds` (the per-node review ceiling) and `review_auto`
 *   (the drained-line acceptance) — and every other knob keeps its factory cell. The tables are the
 *   one spelling of "what a starter carries": `init` lands them, the standing reads them, and a
 *   caller that shows the choices (`STARTER_PRESET_NAMES`) reads them here.
 * - **`init` lands the fields explicitly, once.** A fresh (or force-reset) `.superworker/config.json`
 *   carries the preset's three fields as ordinary settings, so the project is decoupled from the
 *   global starter preset from birth: later switching the machine's default never reaches back into
 *   an existing project. An existing `config.json` is never touched by this landing — `config set`
 *   is the only writer afterwards.
 * - **The machine's own default is one knob.** `starter_preset` (word: `code` / `general`, factory
 *   `code`) takes the machine layer alone; `config set starter_preset general --global` is how a
 *   person switches what *new* workspaces start with. Reading it for the landing tolerates a machine
 *   layer that cannot be read: `init` is the bottom line and does not refuse over it, so the raw
 *   read answers the factory default instead of throwing (the strict chain read answers the same for
 *   a sound file).
 * - **The standing is read-only.** `starterPresetStanding` hands the two structured facts a host
 *   needs — whether the project's explicit preset fields differ from the current global starter
 *   preset, and whether the project config carries no explicit `code` setting — plus the two names
 *   (the global one in force, the preset the project states, if either). The facts are compared at
 *   the explicit layer: a field the project does not state differs from the preset's value, and an
 *   explicit `code` setting is one the switch kind honours (`on` / `off`). A project config that
 *   cannot be read or parsed states nothing — the same tolerance the settings chain's host-side
 *   readers keep.
 */
import { readJsonFile, jsonBytes, utf8Text } from './jsonio.ts';
import { globalConfigPath, recordPaths } from './paths.ts';

/** The names of the two starter presets, in display order (`code` first: the factory default). */
export const STARTER_PRESET_NAMES = ['code', 'general'] as const;

/** One starter preset's name. */
export type StarterPresetName = (typeof STARTER_PRESET_NAMES)[number];

/** The starter preset a new workspace gets when nobody named one: the factory default. */
export const DEFAULT_STARTER_PRESET: StarterPresetName = 'code';

/** The knob that names the machine's starter preset for new workspaces (`config set starter_preset … --global`). */
export const STARTER_PRESET_KNOB = 'starter_preset';

/** The preset fields as raw config values (`string | number`), typed here so the table states its own shape. */
type PresetValue = string | number;

/**
 * The two starter presets, verbatim: what `init` lands into a fresh project config, and what the
 * standing compares the project's explicit fields against. Key order here is the order the fields
 * land in (`code`, `node_review_rounds`, `review_auto`).
 */
export const STARTER_PRESETS: Readonly<Record<StarterPresetName, Readonly<Record<string, PresetValue>>>> = {
  code: { code: 'on', node_review_rounds: 'unlimited', review_auto: 'on' },
  general: { code: 'off', node_review_rounds: 0, review_auto: 'off' },
};

/** The preset name a raw value stands for: one of the two words, or the factory default for anything else. */
export function starterPresetNameOf(raw: unknown): StarterPresetName {
  return raw === 'general' ? 'general' : raw === 'code' ? 'code' : DEFAULT_STARTER_PRESET;
}

/**
 * The machine's starter preset for new workspaces: the `starter_preset` word of the machine layer's
 * config (`<home>/.superworker/config.json`), factory `code`. A machine layer that is absent, cannot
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

/** The standing of one project's starter preset against the machine's own: the two facts a host reads, plus the names behind them. */
export interface StarterPresetStanding {
  /** The starter preset the machine names for new workspaces (`starter_preset`, factory `code`). */
  readonly globalPreset: StarterPresetName;
  /** The starter preset whose whole field table this project's config states exactly; null when it states none. */
  readonly projectPreset: StarterPresetName | null;
  /** The project's explicit preset fields differ from the current global starter preset's — a field the project does not state differs too. */
  readonly differsFromGlobal: boolean;
  /** The project config carries no explicit `code` setting: no key, or a value the switch kind does not take (`on` / `off` are the two). */
  readonly missingCode: boolean;
}

/** The options of `starterPresetStanding`: where the machine layer's home is (tests shut it into a temporary directory). */
export interface StarterPresetStandingOptions {
  readonly homeDir?: string;
}

/**
 * The read-only standing of one project: the global starter preset in force, the preset this
 * project's config states (if either), and the two facts a host acts on — the project's explicit
 * preset fields differing from that global preset, and the project config lacking an explicit `code`
 * setting (the legacy shape, the one the migration hint names). Nothing is written; a project config
 * that is absent, unreadable, or not an object reads as one stating nothing.
 */
export async function starterPresetStanding(
  root: string,
  options: StarterPresetStandingOptions = {},
): Promise<StarterPresetStanding> {
  const globalPreset = await globalStarterPreset(options.homeDir);
  const fields = STARTER_PRESETS[globalPreset];
  const document = await projectConfigDocument(root);
  const code = document?.['code'];
  const missingCode = !(code === 'on' || code === 'off');
  const differsFromGlobal =
    document === null || Object.entries(fields).some(([key, value]) => document[key] !== value);
  let projectPreset: StarterPresetName | null = null;
  if (document !== null) {
    for (const name of STARTER_PRESET_NAMES) {
      const table = STARTER_PRESETS[name];
      if (Object.entries(table).every(([key, value]) => document[key] === value)) {
        projectPreset = name;
        break;
      }
    }
  }
  return { globalPreset, projectPreset, differsFromGlobal, missingCode };
}

/** The project config document as the raw JSON it is, or null when it is absent, unreadable, or not an object — a reading that never throws. */
async function projectConfigDocument(root: string): Promise<Record<string, unknown> | null> {
  try {
    const read = await readJsonFile(recordPaths(root).configJson, 'config.json');
    if (read.kind === 'present' && read.value !== null && typeof read.value === 'object' && !Array.isArray(read.value)) {
      return read.value as Record<string, unknown>;
    }
  } catch {
    // Unreadable or unparsable: the project states nothing here.
  }
  return null;
}
