/**
 * Why a superworker operation was refused, as a code rather than a sentence.
 *
 * The host half cannot know which language the reader is looking at: the panel's language is a
 * browser-side fact, decided in the browser and stored in the Host's settings document, and a host
 * method is called per request without one. So a refusal crosses the boundary as a code, and the
 * panel spells the sentence (`src/client/shared/words.ts`).
 *
 * `detail` carries what no dictionary on this side owns: the offending argument, the name of what
 * is missing, or another program's own output. A refusal whose words come from a program we do not
 * own says so by carrying them here rather than inventing a translation for them.
 */

/** Every reason this half can refuse an operation. */
export type RecordRefusalCode =
  /** An argument cannot address a record: the segment gate in `executor.ts` refused it. */
  | 'arg-not-allowed'
  /**
   * The workspace root handed to a gateway endpoint is neither a string nor absent (`['x']`,
   * `{ length: 1 }`, `42`, …): the gateway boundary refused it before any resolver saw it, so
   * nothing was read, written, or opened on a tree the call never named.
   */
  | 'root-not-string'
  /** The words layer answered non-zero; `detail` is its own output. */
  | 'tool-refused'
  /** The scope word is not one the instruction account's own vocabulary issues (`VALID_SCOPES` in the plugin). */
  | 'scope-unknown'
  /** An empty verbatim sentence: nothing to record. */
  | 'empty-text'
  /** The host exposes no session side for a native open; `detail` names the missing piece (`sessions` / `agents`). */
  | 'no-session-service'
  /** The plan's launch prompt for this cell is not in the record store (or holds no line). */
  | 'prompt-missing'
  /** The open did not complete; `detail` carries what went wrong, verbatim. */
  | 'open-failed'
  /** The dispatch path refused — the engine's gates, preparation or the opener inside it said no; `detail` carries its reason, verbatim. */
  | 'dispatch-refused'
  /** The four host-refusal words, spelled once in the table below. */
  | HostRefusalCode

/** Target host has not opened/registered this workspace yet (e.g. Antigravity project-not-mapped). */
export const HOST_WORKSPACE_UNREGISTERED = 'host-workspace-unregistered'
/** Target host is offline or unreachable. */
export const HOST_OFFLINE = 'host-offline'
/** Target host rejected authentication (e.g. sidecar token mismatch). */
export const HOST_AUTH_FAILED = 'host-auth-failed'
/** Target host requires manual command approval, which is blocked in unattended mode. */
export const HOST_APPROVAL_REQUIRED = 'host-approval-required'

/**
 * The host-refusal words, one home: the four codes a *target host*'s state can
 * refuse a dispatch with, and — keyed by the word itself — the error prefix each
 * classifies from. The preflight names its checks with the same words
 * (`preflight.ts`) and the relay's classifier reads the same table (`relay.ts`),
 * so the "a preflight check corresponds to a refusal code" link holds by
 * construction: a new word is added here once, the type alias above is the
 * compile guard, and every reader follows.
 */
export const HOST_REFUSAL_PREFIXES = {
  [HOST_WORKSPACE_UNREGISTERED]: /^project-not-mapped\b/i,
  [HOST_OFFLINE]: /^(?:no-hub|sidecar-unreachable|host-offline)\b/i,
  [HOST_AUTH_FAILED]: /^(?:sidecar-auth|sidecar-unauthorized|host-auth-failed)\b/i,
  [HOST_APPROVAL_REQUIRED]: /^approval-required\b/i,
} as const

/** The four host-refusal codes, as the table above spells them. */
export type HostRefusalCode = keyof typeof HOST_REFUSAL_PREFIXES

/** A refusal: which one, plus the untranslatable detail that goes with it. */
export interface RecordRefusal {
  readonly code: RecordRefusalCode
  readonly detail?: string
}

/**
 * What a write returns.
 *
 * On success `text` is the words layer's own output, carried out verbatim: those are its words, not
 * this plugin's, and the config reader parses exactly this stream. On failure the reason is a code,
 * with the words layer's own words — when it said any — in `detail`.
 */
export type RecordOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: RecordRefusalCode; readonly detail?: string }

/** The failure branch of an outcome, named so a launcher can return it before an outcome exists. */
export type RecordFailure = Extract<RecordOutcome, { readonly ok: false }>

/**
 * Why a skills-layer reading or take-back was refused, as a code rather than a sentence.
 *
 * The provider registers when the line loads and serves the shipped folders, so this vocabulary
 * names the only readings that can still refuse — the session-view diagnostic (`view.ts`: no
 * registry to read back through, an unreadable catalog, a name shadowed by a nearer entry) and the
 * legacy take-back (`legacy.ts`, through `manifest.ts`: a placement record that cannot be trusted,
 * so nothing is overwritten or taken back). Skills serve before any request exists, so these codes
 * never reach the panel's word tables; nobody reads them in a language of their choosing. What
 * they must be is decidable: a caller (or a log reader) can tell which of the facts went wrong
 * without reading prose.
 *
 * `detail` carries the names this half does not own: the two places a shadowed skill was found in,
 * the resolved paths, or another program's own words.
 */
export type SkillRefusalCode =
  /** The host exposes no skills service, so the session's own catalog view cannot be read. */
  | 'no-skill-registry'
  /** The winning entry for a name, in the view that was read, is not the copy this line serves. */
  | 'skill-shadowed'
  /** The catalog could not be read, so the view's winners cannot be judged. */
  | 'catalog-unreadable'
  /** The record of what this line placed before cannot be read, so nothing is overwritten or taken back. */
  | 'manifest-unreadable'

/** A skill-install refusal: which one, plus the names and paths that go with it. */
export interface SkillRefusal {
  readonly ok: false
  readonly code: SkillRefusalCode
  readonly detail: string
}

/**
 * What one session-view diagnostic read of the served skills returns.
 *
 * A view is a workspace's skill catalog as a session reads it (`list({ cwd, scope })`); the same
 * read a session's own catalog does. A refusal here is the diagnostic's finding, not a verdict on
 * what is served. An empty `names` means this line serves nothing for the workspace, so there is
 * nothing to read back — an empty outcome is not a claim of victory.
 */
export type SkillViewOutcome =
  | { readonly ok: true; readonly names: readonly string[] }
  | SkillRefusal
