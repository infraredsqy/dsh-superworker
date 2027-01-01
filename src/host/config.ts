/**
 * The settings schema for this plugin line.
 *
 * schemastery is provided by the host and loaded via dynamic import: when the
 * package is absent the module still loads — DSH just won't expose this line
 * as a settings namespace, while the reading side and the panel remain.
 */
import type { Schema, Schemastery } from '@deepseek-ai/schemastery'
import {
  ANTIGRAVITY_APPROVAL_HANDLINGS,
  DISPATCH_HOSTS,
  LEGACY_LAST_TABS,
  LEGACY_NODE_MODES,
  MAP_LENS_BASES,
  MAP_STYLE_MODES,
  NODE_MODES,
  OVERVIEW_MODES,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
  UPDATE_CHANNELS,
  VIEW_IDS,
} from './settings-fields.ts'

/** The schemastery provided by the host; `null` when the package is absent. */
const schemastery: Schemastery | null = await import('@deepseek-ai/schemastery').then(
  (module) => module.default,
  () => null,
)

/**
 * Build this line's settings schema from the field table. Split into a
 * function so it can be tested in isolation: at runtime the schemastery
 * passed in is the one the host provides.
 *
 * Every field is marked volatile: the settings service only projects volatile
 * fields — an entry with none would vanish from settings entirely, while
 * marking extra ones is harmless. Older builds (3.18.1 era) lack
 * `.volatile()`, and calling it there would break module evaluation and take
 * the reading side down with it, so each field is probed before it is marked —
 * the declaration states the method as optional, which is what makes that probe
 * a real branch rather than dead code. If a host lacks it, the fields are handed
 * through unchanged, at the cost of them not showing in settings.
 */
export function buildConfig(z: Schemastery): Schema<Record<string, unknown>> {
  const live = <T extends Schema>(field: T): T => {
    const mark: Schema['volatile'] = field.volatile
    return typeof mark === 'function' ? (mark.call(field) as T) : field
  }
  return z.object({
    /* Retained for older settings documents only: the panel now remembers the view per browser tab
     * and never reads this field. The retired tab words (`LEGACY_LAST_TABS`) ride in the same union
     * so an old document left on one still loads; a schema that refused it would take the whole line
     * down before the panel ever ran — the same rule `pinnedTabs` below is read under. */
    [PANEL_PREF_FIELDS.lastTab]: live(
      z.union([...VIEW_IDS, ...LEGACY_LAST_TABS]).default(PANEL_PREF_DEFAULTS.lastTab),
    ),
    /* The row's own order, remembered: a list, nothing more. Which words the row can stand is
     * decided by the reader that reads this field back (`pinnedOrder` in `src/client/shared/tabs.ts`:
     * drop the settings page, drop words no view answers to, drop repeats, put a missing anchor
     * back) — so a hand-written document, or one spelled by an older version, still loads; a
     * schema that refused those words would take the whole line down before that reader ran.
     * `loose` covers the one shape a list cannot absorb — a scalar where a list belongs: the
     * factory order stands in, as for a missing field. */
    [PANEL_PREF_FIELDS.pinnedTabs]: live(
      z.array(z.any()).loose().default([...PANEL_PREF_DEFAULTS.pinnedTabs]),
    ),
    /* Retained for older documents only: the panel's view memory now lives in sessionStorage. The
     * schema keeps accepting these fields so a stored document still loads, without the client
     * reading or writing them. */
    [PANEL_PREF_FIELDS.nodeMode]: live(
      /* The retired drawing word rides in the same union so a document left on it still loads —
       * the drawing is the `wins` view now, and the reading side maps the word, not the schema. */
      z.union([...NODE_MODES, ...LEGACY_NODE_MODES]).default(PANEL_PREF_DEFAULTS.nodeMode),
    ),
    [PANEL_PREF_FIELDS.mapLens]: live(
      z.union(MAP_LENS_BASES).default(PANEL_PREF_DEFAULTS.mapLens),
    ),
    /* The map's two looks, the reader's own choice: a hand-edited document naming a word this
     * build does not spell still loads, and the reading side (`prefsFromSection` in
     * `src/client/seams/prefs.ts`) answers the factory flow skin for it. */
    [PANEL_PREF_FIELDS.mapStyle]: live(
      z.union(MAP_STYLE_MODES).default(PANEL_PREF_DEFAULTS.mapStyle),
    ),
    [PANEL_PREF_FIELDS.overviewMode]: live(
      z.union(OVERVIEW_MODES).default(PANEL_PREF_DEFAULTS.overviewMode),
    ),
    [PANEL_PREF_FIELDS.showArchived]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.showArchived),
    ),
    [PANEL_PREF_FIELDS.showOtherStates]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.showOtherStates),
    ),
    [PANEL_PREF_FIELDS.showClosedSparks]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.showClosedSparks),
    ),
    [PANEL_PREF_FIELDS.injectInstructions]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.injectInstructions),
    ),
    [PANEL_PREF_FIELDS.disabledPlugins]: live(
      z.array(z.any()).loose().default([...PANEL_PREF_DEFAULTS.disabledPlugins]),
    ),
    /* Legacy v1 quick-start memory: retained so older documents load and migrate to `guideVersions`. */
    [PANEL_PREF_FIELDS.guideSeen]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.guideSeen),
    ),
    /* Per-guide seen versions (`{ core: 3, ... }`): loose dict so future plugin guide ids or hand-edited
     * entries never fail schema validation. */
    [PANEL_PREF_FIELDS.guideVersions]: live(
      z.dict(z.any()).default({ ...PANEL_PREF_DEFAULTS.guideVersions }),
    ),
    /* Retained for older settings documents only: the panel's column width is browser-tab memory
     * now. No range here on purpose: a number a hand-edited document names still has to load, and a
     * schema that judged it would take the whole line down before anything could run. */
    [PANEL_PREF_FIELDS.configWidth]: live(
      z.number().default(PANEL_PREF_DEFAULTS.configWidth),
    ),
    /* Where the dispatch relay opens a cell: this host, or the external Antigravity harness the
     * adapter opens on. A hand-edited document naming a word this build does not spell still loads —
     * the reading side (`dispatchHostOf` in `src/host/settings-readers.ts`) answers the factory for it. */
    [PANEL_PREF_FIELDS.dispatchHost]: live(
      z.union([...DISPATCH_HOSTS]).default(PANEL_PREF_DEFAULTS.dispatchHost),
    ),
    /* The inbound local door, armed by one boolean and re-read live: the loose reader
     * (`inboundDoorEnabledOf` in `src/host/settings-readers.ts`) answers closed for anything but `true`, so a
     * hand-edited document this build cannot read never opens a listener on its own. */
    [PANEL_PREF_FIELDS.inboundDoor]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.inboundDoor),
    ),
    /* The inbound door's explicit-model requirement, re-read on every open: the loose reader
     * (`requireExplicitModelOf` in `src/host/settings-readers.ts`) answers the factory for anything but a
     * boolean, so a hand-edited document cannot change the standing by accident. */
    [PANEL_PREF_FIELDS.requireExplicitModel]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.requireExplicitModel),
    ),
    /* The command that may pull the Antigravity app back up when no alive hub is found. A
     * hand-edited document naming anything but a string still loads: the reading side
     * (`antigravityLaunchCommandOf` in `src/host/settings-readers.ts`) answers "not configured" for it, and
     * launching a desktop app on a word nobody wrote is the one thing the schema must not cause. */
    [PANEL_PREF_FIELDS.antigravityLaunchCommand]: live(
      z.string().default(PANEL_PREF_DEFAULTS.antigravityLaunchCommand),
    ),
    /* What a dispatch does when the Antigravity preflight reads a commandExecutionPolicy that
     * needs a manual approval. A hand-edited document naming a word this build does not spell
     * still loads: the reading side (`antigravityApprovalHandlingOf` in `src/host/settings-readers.ts`)
     * answers the factory `warn` for it — a broken word must never choose the strict refusal on
     * the reader's behalf. */
    [PANEL_PREF_FIELDS.antigravityApprovalHandling]: live(
      z.union([...ANTIGRAVITY_APPROVAL_HANDLINGS]).default(PANEL_PREF_DEFAULTS.antigravityApprovalHandling),
    ),
    /* Whether the panel asks DSH's plugin manager for newer registry versions of this bundle. */
    [PANEL_PREF_FIELDS.checkUpdates]: live(
      z.boolean().default(PANEL_PREF_DEFAULTS.checkUpdates),
    ),
    /* Which prerelease tier the update indicator surfaces; an unknown word falls back to `follow`. */
    [PANEL_PREF_FIELDS.updateChannel]: live(
      z.union([...UPDATE_CHANNELS]).default(PANEL_PREF_DEFAULTS.updateChannel),
    ),
    /* The update version the reader dismissed; an empty string spells "nothing dismissed". A loose
     * string on purpose: it is memory the panel reads back, and a hand-edited document naming any
     * word must still load. */
    [PANEL_PREF_FIELDS.updateDismissedVersion]: live(
      z.string().default(PANEL_PREF_DEFAULTS.updateDismissedVersion),
    ),
  })
}

/**
 * This line's settings schema: field names and factory defaults come from
 * {@link PANEL_PREF_FIELDS} / {@link PANEL_PREF_DEFAULTS}, so the rows in the
 * settings page, the write-back paths, and the keys the panel reads all line
 * up.
 *
 * When the host lacks schemastery this is `undefined` — DSH reads that as "no
 * form" and this line takes no place in settings.
 */
export const Config: Schema<Record<string, unknown>> | undefined = schemastery === null
  ? undefined
  : buildConfig(schemastery)
