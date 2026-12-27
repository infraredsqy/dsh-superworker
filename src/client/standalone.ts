/**
 * The standalone browser export: the same panel, mounted by a host that is not DSH.
 *
 * DSH's own artifact leaves React to the shell's module table and wraps the result in the global
 * loader, so it cannot leave the shell that defines both. This entry is the seam that lets it
 * leave: the component, the hand that mounts it, the pure interfaces a foreign host fills in —
 * the port, the preferences, the language, the workspace list, the session-event windows — and
 * the bundled word tables, all re-exported from the same sources the DSH artifact bundles. A host
 * implements the seams and calls the mount hand; the stylesheet travels beside the artifact as a
 * file of its own, laid down by the build that assembles this one. Nothing DSH-owned crosses,
 * because the browser half's runtime imports stop at this half's own modules — every host-side
 * name here is a type, and types leave no trace in the artifact.
 *
 * React travels inside the artifact — that is what makes it standalone — so the mount hand is the
 * road a host without a React of its own renders through; the component is exported beside it for
 * a host that already keeps one and wants to seat the panel in a tree of its own.
 *
 * The mount contract, in one place:
 *
 * - A host fills in the seams as props on {@link SuperworkerPanelMount}: the port (every read and
 *   write), the workspace list, the preferences source, the language, and the host word (`host`)
 *   for the usage notice. A port with `source: 'none'` draws the refusals instead of readings; a
 *   host without a seam simply omits it.
 * - Workspace identity and session identity are separate. With a `sessionId` the panel reads that
 *   session's own workspace until the reader picks another. **Without a `sessionId`**, pass an
 *   explicit `workspaces` list: the picked workspace's path drives every read, nothing is read
 *   before a pick (an empty selection reads no workspace at all — never a guessed root), the
 *   ungrouped bucket is not offered, and switching or unmounting releases the previous
 *   subscription.
 * - `readonly: true` is the read-only browsing seat. It draws the record — the map, the node
 *   detail, the pools, the instruction ledger and the in-panel navigation — and keeps the display
 *   preferences writable, but hides every ledger write, dispatch, consult door, business-settings
 *   edit and session jump, so no write request can be sent at all.
 */
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { SuperworkerPanel, type PanelProps } from './views/panel.tsx'
import { LocaleProvider, type LocaleSource } from './seams/locale.ts'

/* ---- the component and the mount hand ---- */

export { SuperworkerPanel } from './views/panel.tsx'
export type { PanelProps } from './views/panel.tsx'
export type { PanelHost } from './views/notice.tsx'
export { SettingsSection } from './views/settings.tsx'
export type { SettingsSectionProps } from './views/settings.tsx'

/** What a mount call takes: the panel's own props, a container to draw into, and the language source when the host owns one. */
export interface SuperworkerPanelMount extends PanelProps {
  /** The element the panel draws into. The panel fills it; the host owns everything around it. */
  readonly container: HTMLElement
  /** The host's language port; the bundled fallback (`zh`) applies when absent. */
  readonly locale?: LocaleSource | undefined
}

/** The handle a mount call returns: one move, taking the panel off the page. */
export interface PanelHandle {
  unmount(): void
}

/**
 * Mount the panel the way the seat side does on DSH: the language provider at the root (the panel
 * reads words while drawing, so the provider has to sit above it), the panel under it. Unmounting
 * is the returned handle's business — a root of its own is created per call, so tearing one mount
 * down never reaches a panel a host stood up beside it.
 */
export function mountSuperworkerPanel(mount: SuperworkerPanelMount): PanelHandle {
  const { container, locale, includeGlobalSettings = true, ...props } = mount
  const root = createRoot(container)
  root.render(
    React.createElement(
      LocaleProvider,
      { source: locale },
      React.createElement(SuperworkerPanel, { ...props, includeGlobalSettings }),
    ),
  )
  return { unmount: () => root.unmount() }
}

/* ---- the seams a host fills in ---- */

/** The port: every reading the panel draws arrives through it, every write goes back over it. */
export type { PanelPort, WriteVerb } from './seams/data.ts'

/** The record shapes one frame carries, and the settings and session readings beside them. */
export type { SuperworkerFrame, SuperworkerReading } from '../host/contract.ts'
export type { SuperworkerSessionsReading } from '../host/sessions.ts'
export type { SuperworkerConfigReading } from '../host/project-config.ts'
export type { InstructionScope } from '../host/gateway.ts'
export type { SessionOpenOutcome } from '../host/executor.ts'

/** The refusal vocabulary a port implementation answers with, on reads and writes alike. */
export type { Failure, FailureCode, Outcome } from './shared/failure.ts'

/** The preferences seam: the panel's own switches, remembered wherever the host remembers things. */
export type { PrefsSource, PrefsSnapshot, PanelPrefs, PrefField } from './seams/prefs.ts'
export { DEFAULT_PREFS, PANEL_PREF_FIELDS, VIEW_IDS } from './seams/prefs.ts'

/** The language seam: the tables are the bundled ones; the source decides which is in force. */
export type { LocaleSource, LocaleSnapshot, Translate } from './seams/locale.ts'
export { FALLBACK_LOCALE } from './seams/locale.ts'
export type { WordKey, WordTable } from './locales/index.ts'
export { WORD_TABLES, zh, en } from './locales/index.ts'

/** The workspace list and the session-event windows: both optional, each degrading to a stable empty. */
export type { WorkspaceSource, WorkspaceChoice, WorkspaceSnapshot } from './seams/workspaces.ts'
export { NO_WORKSPACES, workspaceOf } from './seams/workspaces.ts'
export type { SessionWindows } from './seams/session-events.ts'
export { NO_WINDOWS } from './seams/session-events.ts'

/** The session-list projections: which conversation is current and which this machine knows. */
export { currentSessionOf, knownSessionsOf, sessionsSnapshotOf } from './shared/sessions-view.ts'
