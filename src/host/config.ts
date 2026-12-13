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
  MAP_LENS_BASES,
  NODE_MODES,
  OVERVIEW_MODES,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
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
    /* The landing is a memory, not a choice, so the live words are VIEW_IDS — and the retired tab
     * words (`LEGACY_LAST_TABS`) ride in the same union: an old document left on one of them has to
     * load and hand the word to the client reader that maps it (`LEGACY_TABS` in
     * `src/client/prefs.ts`), and a union that refused it would take the whole line down before
     * that reader ever ran — the same rule `pinnedTabs` below is read under. */
    [PANEL_PREF_FIELDS.lastTab]: live(
      z.union([...VIEW_IDS, ...LEGACY_LAST_TABS]).default(PANEL_PREF_DEFAULTS.lastTab),
    ),
    /* The row's own order, remembered: a list, nothing more. Which words the row can stand is
     * decided by the reader that reads this field back (`pinnedOrder` in `src/client/tabs.ts`:
     * drop the settings page, drop words no view answers to, drop repeats, put a missing anchor
     * back) — so a hand-written document, or one spelled by an older version, still loads; a
     * schema that refused those words would take the whole line down before that reader ran.
     * `loose` covers the one shape a list cannot absorb — a scalar where a list belongs: the
     * factory order stands in, as for a missing field. */
    [PANEL_PREF_FIELDS.pinnedTabs]: live(
      z.array(z.any()).loose().default([...PANEL_PREF_DEFAULTS.pinnedTabs]),
    ),
    [PANEL_PREF_FIELDS.nodeMode]: live(
      z.union(NODE_MODES).default(PANEL_PREF_DEFAULTS.nodeMode),
    ),
    [PANEL_PREF_FIELDS.mapLens]: live(
      z.union(MAP_LENS_BASES).default(PANEL_PREF_DEFAULTS.mapLens),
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
    /* Per-guide seen versions (`{ core: 2, ... }`): loose dict so future plugin guide ids or hand-edited
     * entries never fail schema validation. */
    [PANEL_PREF_FIELDS.guideVersions]: live(
      z.dict(z.any()).default({ ...PANEL_PREF_DEFAULTS.guideVersions }),
    ),
    /* The settings column's dragged width. No range here on purpose: the number a hand-edited
     * document names has to load — the browser reads it back into the bounds (`clampConfigWidth` in
     * `src/client/prefs.ts`), and a schema that judged the value would take the whole line down
     * before that reader ran, the same rule `lastTab` above is read under. Writes arrive pre-clamped:
     * the drag stops at the bounds before the value reaches the road. */
    [PANEL_PREF_FIELDS.configWidth]: live(
      z.number().default(PANEL_PREF_DEFAULTS.configWidth),
    ),
    /* Where the dispatch relay opens a cell: this host, or the external harness the stop bridge
     * listens for. A hand-edited document naming a word this build does not spell still loads —
     * the reading side (`dispatchHostOf` in `src/host/seams.ts`) answers the factory for it. */
    [PANEL_PREF_FIELDS.dispatchHost]: live(
      z.union([...DISPATCH_HOSTS]).default(PANEL_PREF_DEFAULTS.dispatchHost),
    ),
    /* The command that may pull the Antigravity app back up when no alive hub is found. A
     * hand-edited document naming anything but a string still loads: the reading side
     * (`antigravityLaunchCommandOf` in `src/host/seams.ts`) answers "not configured" for it, and
     * launching a desktop app on a word nobody wrote is the one thing the schema must not cause. */
    [PANEL_PREF_FIELDS.antigravityLaunchCommand]: live(
      z.string().default(PANEL_PREF_DEFAULTS.antigravityLaunchCommand),
    ),
    /* What a dispatch does when the Antigravity preflight reads a commandExecutionPolicy that
     * needs a manual approval. A hand-edited document naming a word this build does not spell
     * still loads: the reading side (`antigravityApprovalHandlingOf` in `src/host/seams.ts`)
     * answers the factory `warn` for it — a broken word must never choose the strict refusal on
     * the reader's behalf. */
    [PANEL_PREF_FIELDS.antigravityApprovalHandling]: live(
      z.union([...ANTIGRAVITY_APPROVAL_HANDLINGS]).default(PANEL_PREF_DEFAULTS.antigravityApprovalHandling),
    ),
    /* The bounded recovery chain an ERROR-terminated Antigravity round walks: same-model retries,
     * then the fallback model list, then this host's own adapter. No range on the two numbers on
     * purpose — a hand-edited document naming any number must still load, and the reading side
     * (`antigravityErrorRetryLimitOf` / `antigravityErrorBackoffMsOf` in `src/host/seams.ts`)
     * floors a negative at zero and answers the factory for a value this build cannot read, the
     * same rule `configWidth` above is read under. The model list is loose for the same reason:
     * the reading side keeps only the non-empty `provider/model` words it can spell. */
    [PANEL_PREF_FIELDS.antigravityErrorRetryLimit]: live(
      z.number().default(PANEL_PREF_DEFAULTS.antigravityErrorRetryLimit),
    ),
    [PANEL_PREF_FIELDS.antigravityErrorBackoffMs]: live(
      z.number().default(PANEL_PREF_DEFAULTS.antigravityErrorBackoffMs),
    ),
    [PANEL_PREF_FIELDS.antigravityFallbackModels]: live(
      z.array(z.any()).loose().default([...PANEL_PREF_DEFAULTS.antigravityFallbackModels]),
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
