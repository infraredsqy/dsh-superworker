/**
 * Entry of the browser-half plugin: mounts the panel as the service `ctx.superworkerPanel`, then
 * wires up the settings section, Superworker's sidebar items, and the center-column cell.
 *
 * Readings arrive through the port; the panel only draws. The panel's own preferences come from
 * settings and are written back to settings.
 */
import * as React from 'react'
import { report } from './seams/context.ts'
import { injectAt } from './seams/context.ts'
import { createPanelPort, NAMESPACE, REMOTE_PARAM_ORDER, REMOTE_STREAMS, serviceAt, type PanelPort } from './seams/data.ts'
import { createLocalePort, LocaleProvider, localeOf, type LocaleService, type LocaleSource } from './seams/locale.ts'
import { mountRemoteNamespace } from './seams/remote-mount.ts'
import {
  createSessionStatus,
  foldSessionStatus,
  sessionStatusSnapshotOf,
  type SessionStatusSource,
} from './seams/session-status.ts'
import { createSessionWindows, type SessionWindows } from './seams/session-events.ts'
import { currentSessionOf, knownSessionsOf, sessionsSnapshotOf } from './shared/sessions-view.ts'
import { registerSeats, SEAT_WORD } from './mount.ts'
import { SuperworkerPanel } from './views/panel.tsx'
import type { PanelProps } from './views/panel.tsx'
import { createDshPluginUpdate, type PluginUpdateSource } from './seams/plugin-update.ts'
import { createPrefsSource, type PrefsStore } from './seams/prefs.ts'
import { bridgeSessions } from './seams/session-bridge.ts'
import { dropSettingsStyle, registerSettingsSection } from './views/settings.tsx'
import { dropStyle, ensureStyle } from './shared/styles.ts'
import type { WorkspaceSource } from './seams/workspaces.ts'

/** The panel's identity: used as key by the center-column cell and as id by the sidebar row. */
export const PANEL_ID = 'superworker'

export const SERVICE_KEY = 'superworkerPanel'

/**
 * The body of the panel's stylesheet, as the bundle carries it: re-exported so a caller that holds
 * only `lib/client.js` can attach the same sheet the panel ships rather than fetch some other copy.
 */
export { PANEL_CSS } from './shared/styles.ts'

/** The settings section's identity and component, readable off the bundle. */
export {
  SECTION_ORDER,
  SECTION_SLOT,
  SECTION_WORD,
  SETTINGS_CSS,
  SETTINGS_NAMESPACE,
  SettingsSection,
  estimateTokenFootprint,
} from './views/settings.tsx'

/** The identities of the two Superworker spots, readable off the bundle. */
export { createWorkspaceNav, PANEL_ORDER, SEAT_WORD } from './mount.ts'

/** Why and which session a card opens: the session-list projections, readable off the bundle. */
export { currentSessionOf, knownSessionsOf, sessionsSnapshotOf } from './shared/sessions-view.ts'

/**
 * The optional session-status seam and the celebration judgment, readable off the bundle: the
 * duck-typed roads onto DSH's session-status table, and the dedupe-gated verdict over one
 * finished line. Types only besides the functions — nothing here imports the DSH package itself.
 */
export {
  celebrationOf,
  createCelebrationGate,
  createSessionStatus,
  factsOfLastDone,
  foldSessionStatus,
  sessionStatusAt,
  sessionStatusSnapshotOf,
} from './seams/session-status.ts'
export type {
  CelebrationFacts,
  CelebrationGate,
  CelebrationInput,
  CelebrationVerdict,
  SessionStatusRow,
  SessionStatusSnapshot,
  SessionStatusSource,
} from './seams/session-status.ts'

/**
 * The language machinery and the bundled tables, readable off the bundle.
 *
 * `FALLBACK_WORD_TABLE` is the source-of-truth table, which is also the one an unattached port
 * serves — so a caller that reads a word off the panel and compares it against this cannot drift
 * from what a deployment without a locale service really draws.
 */
export { createLocalePort, FALLBACK_LOCALE, localeOf, LOCALE_NS, LocaleProvider, useT } from './seams/locale.ts'
export type { LocaleService, LocaleSource, LocaleSnapshot, Translate } from './seams/locale.ts'
export { WORD_TABLES, zh as FALLBACK_WORD_TABLE } from './locales/index.ts'
export { failureWord } from './shared/words.ts'

/** The pane-level crash guard, readable off the bundle so a case can press it directly. */
export { PaneBoundary } from './shared/pane-boundary.tsx'

export { NO_WORKSPACES, workspaceOf, workspacesAt } from './seams/workspaces.ts'
export type { WorkspaceChoice, WorkspaceSnapshot, WorkspaceSource } from './seams/workspaces.ts'

/** Markers of the two injected stylesheets in the document: neither should remain after unmount. */
export { PANEL_STYLE_ID, SETTINGS_STYLE_ID } from './shared/style-tags.ts'

/** The panel's identity and service face: the port, preferences, language, session-event windows, and the panel itself. */
export interface SuperworkerPanelApi {
  readonly id: string
  /** The panel's declared name, in the language in force when it is read. */
  readonly title: string
  /** The port for talking to the host: reads the five records, writes archive / restore / delete and the three policy numbers. */
  readonly port: PanelPort
  /** The port the panel uses to read and write settings; the settings page reads it too. */
  readonly prefs: PrefsStore
  /** Where the words come from; the settings section is handed the same one, so both speak one language. */
  readonly locale: LocaleSource
  /** The session-event windows the overview's rows fold from. */
  readonly windows: SessionWindows
  /** DSH-only update check and navigation seam. */
  readonly pluginUpdate: PluginUpdateSource
  /** The optional session-status face: the empty reading until DSH's table lands, if it ever does. */
  readonly sessionStatus: SessionStatusSource
  /** The panel itself, passed directly as the second argument of `slots.register`. */
  readonly Panel: (props: PanelArgs) => React.ReactElement
}

/** What the panel receives: the port is bound at assembly time, sessions are passed in by the seat side. */
export interface PanelArgs {
  readonly port: PanelPort
  readonly sessionId?: string | undefined
  /** Which settings document holds the panel's own preferences; factory defaults apply when absent. */
  readonly prefs?: PrefsStore | undefined
  /** Which language to speak; the bundled fallback applies when absent. */
  readonly locale?: LocaleSource | undefined
  /** Where card clicks go: DSH's navigation gateway. Cards are inert without it. */
  readonly openSession?: ((target: string) => void) | undefined
  /** DSH's workspace list: candidates for the selector at the top of the panel. Nothing is pickable without it. */
  readonly workspaces?: WorkspaceSource | undefined
  /** The session-event windows behind the overview; absent, every window draws no rows. */
  readonly windows?: SessionWindows | undefined
  /** DSH-only update check and navigation seam; omitted on standalone hosts. */
  readonly pluginUpdate?: PluginUpdateSource | undefined
  /**
   * The session-status face, when this host has the seam: DSH's completion reminders behind one
   * duck-typed face. Absent on hosts without it, and the celebration judgment falls back to what
   * the panel knows on its own.
   */
  readonly sessionStatus?: SessionStatusSource | undefined
}

export function apply(ctx: unknown): void {
  /* The port comes first, so the panel has something to read even if the mount below never lands;
     and the mount comes second, before anything subscribes, so a deployment that can give out the
     namespace has it in place by the time the panel's first channel opens. */
  const port = createPanelPort(ctx)
  mountRemoteNamespace(
    ctx,
    { namespace: NAMESPACE, order: REMOTE_PARAM_ORDER, streams: REMOTE_STREAMS },
    /* The mount is asynchronous (the gateway queues it and hands back a promise): when it lands the
       port moves onto the mounted namespace and re-opens whatever channel is already watching, so a
       panel opened during that window ends up on the stream instead of the one-frame road. */
    () => { port.refresh() },
  )
  const prefs = createPrefsSource()
  /* DSH owns the language preference — its settings page has the row, it remembers the choice, and
   * it falls back to the browser's language and then to English. This attaches to that rather than
   * inventing a second preference: when the service is absent (an older DSH, a stand-in context)
   * the port keeps serving the bundled table, so the panel still says real words. */
  const locale = createLocalePort()
  injectAt(ctx, ['locale'], 'the locale layer did not attach', (owner) => {
    locale.attach((serviceAt(owner, 'locale') as LocaleService | undefined) ?? null)
  })
  /* The overview's session-event windows: DSH's own session windows behind a narrow face, adopted
   * whenever the service arrives. */
  const windows = createSessionWindows(ctx)
  const pluginUpdate = createDshPluginUpdate(ctx)
  const sessionStatus = createSessionStatus(ctx)
  const api: SuperworkerPanelApi = {
    id: PANEL_ID,
    /* A getter rather than a captured string: the panel's name is read by whoever asks, which may be
     * after the reader has changed language. The panel and the row it sits on are one object, so
     * both say the same word. */
    get title() {
      return localeOf(locale).t(SEAT_WORD)
    },
    port,
    prefs,
    locale,
    windows,
    pluginUpdate,
    sessionStatus,
    Panel: Entry,
  }
  try {
    const provide = (ctx as { provide?: (key: string, value: unknown) => void } | null | undefined)?.provide
    if (typeof provide === 'function') provide.call(ctx, SERVICE_KEY, api)
  } catch (error) {
    report('the panel seat did not mount', error)
  }
  registerSettingsSection(ctx, prefs, locale, port)
  /* The two seats' unmount hangs on the `effect` in `mount.ts`: this line only registers them. */
  registerSeats(ctx, api, () => {
    dropStyle()
    dropSettingsStyle()
  })
}

/**
 * The component actually rendered by the seat side.
 *
 * It adds one thing over {@link SuperworkerPanel}: the center-column cell sits at the root scope and
 * does not inject `sessionId`, so this layer picks the current one from the `useSessions` snapshot;
 * when the seat passes a `sessionId` itself, that one wins. The same snapshot also yields a roster
 * the panel uses to check whether a record's session exists on this machine, and it is the
 * overview's window list, handed down raw — the pushed state the overview reads its windows from.
 */
function Entry(props: PanelArgs & { readonly useSessions?: unknown; readonly useSessionStatus?: unknown }): React.ReactElement {
  ensureStyle()
  /* `useSessions` is a real hook: the snapshot is fetched unconditionally; only picking the session falls to `??`. */
  const snapshot = sessionsSnapshotOf(props.useSessions)
  /* The seat's session snapshot is bridged here for the settings page: that page is drawn in DSH's
   * settings tree, where no slot hands a hook over. The snapshot — not the hook — crosses the
   * bridge, so the page reads plain data instead of running a hook mid-render there (see
   * `session-bridge.ts`). */
  bridgeSessions(snapshot)
  const sessionId = props.sessionId ?? currentSessionOf(snapshot)
  const knownSessions = React.useMemo(() => knownSessionsOf(snapshot), [snapshot])
  /* The session-status roads, folded where the hooks legally run: the seat's own hook when the
   * composition provides it, the context's service face beside or beneath it, `undefined` when
   * this host has neither — the celebration judgment's fallback door. */
  const sessionStatus = foldSessionStatus(sessionStatusSnapshotOf(props.useSessionStatus), props.sessionStatus)
  /* The status source rides through to the panel as its own optional prop. The typed field lands
   * on `PanelProps` with the integration wiring; until then this intersection is the one hand
   * that carries it without widening the panel's own declared face. */
  const panelProps: PanelProps & { readonly sessionStatus?: SessionStatusSource | undefined } = {
    port: props.port,
    sessionId,
    /* The seat's own word, when it gave one: a cell that stands in a conversation hands it over,
     * and the panel's main window reads it ahead of the line. The picked-up fallback above is a
     * workspace key, not an identity, and is never handed over as this. */
    ownSession: props.sessionId,
    prefs: props.prefs,
    openSession: props.openSession,
    knownSessions,
    workspaces: props.workspaces,
    sessions: snapshot,
    windows: props.windows,
    pluginUpdate: props.pluginUpdate,
    sessionStatus,
  }
  /* The provider sits at this root rather than in `apply`: the language has to be readable while a
   * component draws, and this is the one point every pane passes through. The settings section is
   * not in this tree and wraps itself the same way. */
  return React.createElement(
    LocaleProvider,
    { source: props.locale },
    React.createElement(SuperworkerPanel, panelProps),
  )
}
