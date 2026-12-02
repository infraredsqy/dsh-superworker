/**
 * The panel's own section inside DSH's settings: one navigation row plus the page it opens.
 *
 * This section lives in DSH's own settings panel, not in the same tree as the main panel, so it
 * cannot wear the sheets scoped to the panel's page root — it has a sheet of its own
 * (`styles/settings-section.css`), built and handed to this slot beside the product, class names
 * all use the `superworker-settings-` prefix, and colors use only DSH's theme tokens. The page holds
 * the one switch that has no control on the panel itself -- the injection of the instructions in
 * force -- and one machine-layer knob, the terminology level, which travels with the person: its
 * read and write borrow the current session's workspace through the port, the one road the engine
 * answers settings verbs on. It reads the same settings form as the panel, so flipping the switch
 * changes that injection on the spot. A pane's own filter (which history a list page puts back) is
 * the pane's band's business and takes no row here.
 */
import * as React from 'react'
import settingsSheet from 'virtual:superworker-settings-section'
import { DEFAULT_SOURCE, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS } from './prefs.ts'
import type { PluggablePluginId, PrefField, PrefsForm, PrefsSource, PrefsStore } from './prefs.ts'
import type { PanelPort } from './data.ts'
import { currentSessionOf } from './sessions-view.ts'
import { bridgedSessions } from './session-bridge.ts'
import type { SuperworkerConfigReading } from '../host/project-config.ts'
import { failureOf } from './failure.ts'
import type { Load as LoadOf } from './outcome.ts'
import { serviceAt } from './data.ts'
import { injectAt, report, serveOn, type SlotsService } from './context.ts'
import { localeOf, LOCALE_NS, LocaleProvider, useT, type LocaleSource } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { failureWord } from './words.ts'
import { SETTINGS_STYLE_ID, dropStyleTag, ensureStyleTag } from './style-tags.ts'

/**
 * The settings slot this section occupies: one registration is both the navigation row and the page
 * it opens.
 *
 * The official Plugins set would collide with the official settings pages' own rules, so the named
 * `settings.section` is used instead.
 */
export const SECTION_SLOT = 'settings.section'

/**
 * The settings namespace, i.e. the id of that `- insert:` line in `cordis.patch.yml`.
 *
 * In DSH a settings namespace is one plugin line: the host collects the namespace by that id, and
 * the browser half asks for the form by it. The two spots spell the same word with no second place
 * validating in between — changing the word here moves this page onto a namespace nobody serves.
 */
export const SETTINGS_NAMESPACE = 'superworker'

export const SECTION_ORDER = 60

/**
 * What this section's navigation row is called.
 *
 * A key: DSH calls this `label` function while drawing the row, so the word is looked up per frame
 * and a language switch needs no re-registration.
 */
export const SECTION_WORD: WordKey = 'settings.section'

const STYLE_ID = SETTINGS_STYLE_ID

/**
 * This section's stylesheet, as the build hands it out.
 *
 * Row shape is DSH's own settings row: the name with one description line under it, the control at
 * the right end. The numbers are DSH's, so this page reads as a continuation of the pages around it:
 * 16px 0 padding, 24px gap, a 14/20 name and a 12/18 caption. The declarations themselves live in
 * `styles/settings-section.css`, where `node tools/css-check.mjs` reads them with every other sheet.
 */
export const SETTINGS_CSS: string = settingsSheet

export function ensureSettingsStyle(): void {
  ensureStyleTag(STYLE_ID, SETTINGS_CSS)
}

export function dropSettingsStyle(): void {
  dropStyleTag(STYLE_ID)
}

export interface SettingsSectionProps {
  /** The port the panel uses to read and write settings; factory defaults apply when absent. */
  readonly source?: PrefsSource | undefined
  /** Which language to speak; the bundled fallback applies when absent. */
  readonly locale?: LocaleSource | undefined
  /** The panel's record port: the machine-layer row reads and writes the engine through it. */
  readonly port?: PanelPort | undefined
}

/** One row: the name, optional inline tag, the line that says what the switch does, and the switch itself. */
function Row(props: {
  readonly label: string
  readonly desc: string
  readonly control: React.ReactNode
  readonly disabled?: boolean | undefined
  readonly tag?: string | undefined
}): React.ReactElement {
  return (
    <div className={`superworker-settings-row${props.disabled ? ' is-disabled' : ''}`}>
      <div className="superworker-settings-text">
        <div className="superworker-settings-title-line">
          <span className="superworker-settings-label">{props.label}</span>
          {props.tag !== undefined && props.tag.length > 0
            ? <span className="superworker-settings-tag">{props.tag}</span>
            : null}
        </div>
        <span className="superworker-settings-desc">{props.desc}</span>
      </div>
      {props.control}
    </div>
  )
}

/**
 * One row whose control is the switch: the row's words and the settings-document field are the
 * caller's, and the switch drawing itself stands once here — one more switch is one more row, not
 * one more copy.
 */
function SwitchRow(props: {
  readonly label: string
  readonly desc: string
  /** Which settings-document field this switch writes. */
  readonly field: PrefField
  readonly value: boolean
  readonly disabled?: boolean | undefined
  readonly tag?: string | undefined
  readonly write: (field: PrefField, value: unknown) => void
}): React.ReactElement {
  return (
    <Row
      label={props.label}
      desc={props.desc}
      disabled={props.disabled}
      tag={props.tag}
      control={(
        <button
          type="button"
          className="superworker-settings-switch"
          role="switch"
          aria-checked={props.value}
          aria-label={props.label}
          disabled={props.disabled}
          onClick={() => props.write(props.field, !props.value)}
        >
          <span className="superworker-settings-swthumb" />
        </button>
      )}
    />
  )
}

/**
 * The section's page.
 *
 * It wraps itself in the language provider: DSH draws this page inside its own settings panel, a
 * different tree from the main panel, so it cannot inherit the provider that one mounts. Both are
 * handed the same port by `apply`, so the two speak one language.
 */
export function SettingsSection(props: SettingsSectionProps): React.ReactElement {
  ensureSettingsStyle()
  return React.createElement(
    LocaleProvider,
    { source: props.locale },
    React.createElement(SettingsPage, { source: props.source, port: props.port }),
  )
}

function SettingsPage(props: SettingsSectionProps): React.ReactElement {
  const t = useT()
  const source = props.source ?? DEFAULT_SOURCE
  const snapshot = React.useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  const prefs = snapshot.prefs
  const write = (field: PrefField, value: unknown): void => {
    void source.write(field, value)
  }

  const instructionDisabled = prefs.disabledPlugins.includes('instruction')

  return (
    <div className="superworker-settings-page">
      <SwitchRow
        label={t('settings.inject.label')}
        desc={t('settings.inject.desc')}
        field={PANEL_PREF_FIELDS.injectInstructions}
        value={instructionDisabled ? false : prefs.injectInstructions}
        disabled={instructionDisabled}
        tag={instructionDisabled ? t('settings.inject.disabled-tag') : undefined}
        write={write}
      />
      <AnswerRow port={props.port} />
      <AdvancedSection disabledPlugins={prefs.disabledPlugins} write={write} />
      {snapshot.status === 'unavailable'
        ? (
          <p className="superworker-settings-msg">
            {t('settings.unavailable', { ns: SETTINGS_NAMESPACE })}
          </p>
        )
        : null}
      {/* This is the row shown when a write-back is refused: `mutate` returns only a `false`, the
          panel's `void …write(…)` call sites drop it, and all the reader sees is the control
          snapping back. The reason is a code on the port's reading, spelled here — the same refusal
          the panel spells on its own note line. */}
      {snapshot.refused
        ? <p className="superworker-settings-msg" role="status">{failureWord(t, { code: 'settings-refused' })}</p>
        : null}
    </div>
  )
}

/**
 * The machine-layer row: the terminology level, which travels with the person and the machine.
 *
 * The read and the write borrow the current session's workspace through the panel's port — the one
 * road the engine answers settings verbs on — and the row draws only what that road can answer: no
 * session bridged (the panel never opened on this page load) draws the remedy sentence instead of a
 * control that would stand there dead. The candidates are the declaration's own words, riding on the
 * reading; no optimistic updates, the write is followed by a re-read.
 */
function AnswerRow(props: { readonly port?: PanelPort | undefined }): React.ReactElement {
  const t = useT()
  const port = props.port
  const connected = port !== undefined && port.source !== 'none'
  /* The bridge carries the seat's latest session snapshot (bridged during the panel's own render,
   * where the hook legally runs); reading it here is a plain module read. Invoking the bridged hook
   * from inside a render callback threaded foreign hook slots into this component's chain mid-body,
   * and the first update render walked them as its own — the blank settings section (#311). */
  const sessionId = currentSessionOf(bridgedSessions()) ?? ''
  const [load, setLoad] = React.useState<LoadOf<SuperworkerConfigReading> | null>(null)
  const [tick, setTick] = React.useState(0)
  React.useEffect(() => {
    if (!connected) return undefined
    let live = true
    port.readGlobalConfig(sessionId, '').then(
      (reading) => { if (live) setLoad({ phase: 'ok', reading }) },
      (error: unknown) => { if (live) setLoad({ phase: 'failed', failure: failureOf(error) }) },
    )
    return () => { live = false }
  }, [port, connected, sessionId, tick])
  const entry = load?.phase === 'ok' && load.reading.ok ? load.reading.entries['answer'] : undefined
  const candidates = entry?.options ?? []

  const control = !connected
    ? <p className="superworker-settings-msg">{t('settings.answer.no-session')}</p>
    : load?.phase === 'failed'
      ? <p className="superworker-settings-msg">{failureWord(t, load.failure)}</p>
      : load?.phase === 'ok' && !load.reading.ok
        ? <p className="superworker-settings-msg">{failureWord(t, load.reading.refusal ?? { code: 'config-unreadable' })}</p>
        : (
          <span className="superworker-settings-pick">
            <select
              aria-label={t('settings.answer.label')}
              value={entry?.value ?? ''}
              onChange={(event) => {
                void port.setGlobalConfig(sessionId, '', 'answer', event.target.value)
                  .then(() => setTick((round) => round + 1))
              }}
            >
              {entry?.value === undefined || entry.value.length === 0 ? <option value="" hidden /> : null}
              {candidates.map((option) => <option key={option} value={option}>{option}</option>)}
              {/* A value the declaration does not name still shows: the record is the truth, not the table. */}
              {entry !== undefined && entry.value.length > 0 && !candidates.includes(entry.value)
                ? <option value={entry.value}>{entry.value}</option>
                : null}
            </select>
          </span>
        )
  return <Row label={t('settings.answer.label')} desc={t('settings.answer.desc')} control={control} />
}

interface PluginItemSpec {
  readonly id: PluggablePluginId
  readonly name: WordKey
  readonly desc: WordKey
  readonly scope: WordKey
  /* A mark for an inspection still being changed under the reader's feet. It says how settled the
   * feature is; whether it starts installed is a separate question, answered by the panel's own
   * defaults. The two never stand in for each other. */
  readonly experimental?: true
}

const WORKSPACE_PLUGINS: readonly PluginItemSpec[] = [
  { id: 'issue', name: 'settings.plugin.issue.name', desc: 'settings.plugin.issue.desc', scope: 'settings.plugin.issue.scope' },
  { id: 'instruction', name: 'settings.plugin.instruction.name', desc: 'settings.plugin.instruction.desc', scope: 'settings.plugin.instruction.scope' },
  { id: 'spark', name: 'settings.plugin.spark.name', desc: 'settings.plugin.spark.desc', scope: 'settings.plugin.spark.scope' },
]

const HOOK_PLUGINS: readonly PluginItemSpec[] = [
  { id: 'review', name: 'settings.plugin.review.name', desc: 'settings.plugin.review.desc', scope: 'settings.plugin.review.scope', experimental: true },
  { id: 'file-split', name: 'settings.plugin.file-split.name', desc: 'settings.plugin.file-split.desc', scope: 'settings.plugin.file-split.scope', experimental: true },
  { id: 'test-audit', name: 'settings.plugin.test-audit.name', desc: 'settings.plugin.test-audit.desc', scope: 'settings.plugin.test-audit.scope' },
]

function PluginToggleRow(props: {
  readonly item: PluginItemSpec
  readonly enabled: boolean
  readonly onToggle: (id: PluggablePluginId) => void
}): React.ReactElement {
  const t = useT()
  const name = t(props.item.name)
  return (
    <div className="superworker-settings-plugin-row">
      <div className="superworker-settings-text">
        <div className="superworker-settings-plugin-meta">
          {/* The mark leads the name it qualifies: it is read before the word, not after it. */}
          {props.item.experimental === true
            ? <span className="superworker-settings-plugin-tag">{t('settings.plugin.experimental')}</span>
            : null}
          <span className="superworker-settings-label">{name}</span>
          <span className="superworker-settings-plugin-id">{props.item.id}</span>
          <span className="superworker-settings-plugin-scope">{t(props.item.scope)}</span>
        </div>
        <span className="superworker-settings-desc">{t(props.item.desc)}</span>
      </div>
      <button
        type="button"
        className="superworker-settings-switch"
        role="switch"
        aria-checked={props.enabled}
        aria-label={name}
        onClick={() => props.onToggle(props.item.id)}
      >
        <span className="superworker-settings-swthumb" />
      </button>
    </div>
  )
}

/**
 * Collapsible advanced section: per-plugin enable/disable toggles for the six pluggable modules.
 * Collapsed by default so the top-level settings page stays clean; expands in place without shifting chrome.
 */
function AdvancedSection(props: {
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly write: (field: PrefField, value: unknown) => void
}): React.ReactElement {
  const t = useT()
  const [expanded, setExpanded] = React.useState(false)
  const disabledSet = React.useMemo(() => new Set<PluggablePluginId>(props.disabledPlugins), [props.disabledPlugins])
  const total = PLUGGABLE_PLUGIN_IDS.length
  const enabledCount = total - disabledSet.size
  /* The factory list, in the order the panel states: the one answer `Reset defaults` gives back, so
   * the button and a fresh document can never disagree about where a machine starts. */
  const factory = PANEL_PREF_DEFAULTS.disabledPlugins
  const atFactory = factory.length === disabledSet.size && factory.every((id) => disabledSet.has(id))

  const togglePlugin = (id: PluggablePluginId): void => {
    const next = new Set(disabledSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    props.write(
      PANEL_PREF_FIELDS.disabledPlugins,
      PLUGGABLE_PLUGIN_IDS.filter((candidate) => next.has(candidate)),
    )
  }

  const resetDefaults = (): void => {
    if (atFactory) return
    props.write(PANEL_PREF_FIELDS.disabledPlugins, [...factory])
  }

  return (
    <div className="superworker-settings-adv">
      <button
        type="button"
        className="superworker-settings-adv-trigger"
        aria-expanded={expanded}
        aria-controls="superworker-settings-adv-drawer"
        onClick={() => setExpanded((open) => !open)}
      >
        <div className="superworker-settings-text">
          <span className="superworker-settings-label">{t('settings.advanced.label')}</span>
          <span className="superworker-settings-desc">{t('settings.advanced.desc')}</span>
        </div>
        <div className="superworker-settings-adv-right">
          <span className="superworker-settings-adv-summary">
            {t('settings.advanced.summary', { enabled: String(enabledCount), total: String(total) })}
          </span>
          <svg
            className="superworker-settings-adv-chevron"
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 6l4 4 4-4" />
          </svg>
        </div>
      </button>

      {expanded ? (
        <div className="superworker-settings-adv-drawer" id="superworker-settings-adv-drawer">
          <div className="superworker-settings-adv-group">{t('settings.advanced.group.workspace')}</div>
          {WORKSPACE_PLUGINS.map((item) => (
            <PluginToggleRow
              key={item.id}
              item={item}
              enabled={!disabledSet.has(item.id)}
              onToggle={togglePlugin}
            />
          ))}
          <div className="superworker-settings-adv-group">{t('settings.advanced.group.hooks')}</div>
          {HOOK_PLUGINS.map((item) => (
            <PluginToggleRow
              key={item.id}
              item={item}
              enabled={!disabledSet.has(item.id)}
              onToggle={togglePlugin}
            />
          ))}
          <div className="superworker-settings-adv-footer">
            <span className="superworker-settings-adv-note">{t('settings.advanced.footer')}</span>
            <button
              type="button"
              className="superworker-settings-reset"
              disabled={atFactory}
              onClick={resetDefaults}
            >
              {t('settings.advanced.reset')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Wire this section onto settings: first attach the panel's port to
 * `configForms.get(SETTINGS_NAMESPACE)` (panel and settings page read the same form from then on),
 * then register one entry into `settings.section`. Each is hung on its own `effect`, and each is
 * contained in its own `try` (the shared-assembly layer's containment); when `slots` is
 * unreachable, the first still attaches and is still withdrawn.
 *
 * Services are awaited with dynamic `ctx.inject` (`ctx.get` comes up empty in this deployment, and
 * silently); when `slots` cannot be fetched, quietly do nothing. The section is
 * deliberately not hung on the `configForms.whileServed`
 * gate: that gate omits the registration entirely when the host does not serve this namespace, and
 * the omission is reported nowhere — the settings simply lack this page. A page that stands there
 * and states what it cannot do beats a page that silently never appears.
 *
 * `configForms` is deliberately **not** one of the awaited names. It is looked for on the owner the
 * `slots` round hands back (below), because the two questions it answers are not the same question:
 * "is the settings service here" is asked and answered by that look, while "is it still coming" has
 * no answer at all — Cordis runs an injection callback once every name it declares is served, so a
 * dependency nobody serves is a callback that never comes. Waiting on it therefore could not tell a
 * host with no settings service from one whose form is a beat late, and it settled on neither: the
 * assembly stayed unsettled forever, the panel read that as "a document may still arrive", and a
 * first run stopped opening the quick start by itself. The round's own completion is the fact this
 * layer settles on instead (see the `settle` at the end of the callback).
 *
 * The registration must especially never repeat: `slots.register` throws when the same id is
 * already registered, and that throw lands inside the slot registry's notification — React's own
 * subscription sits on that same notification, so the page stays visible, the controls stay lit,
 * and yet everything is dead to mouse and keyboard.
 * @param ctx - The browser-half plugin context.
 * @param store - The settings port read by both the panel and the settings page.
 * @param locale - The same language port the panel speaks through, handed to the page so the two do not drift.
 * @param port - The panel's record port, handed to the page for the machine-layer row.
 */
export function registerSettingsSection(ctx: unknown, store: PrefsStore, locale: LocaleSource, port?: PanelPort): void {
  /* A context with no injection capability can never reach the settings service: the assembly has
   * looked and found nothing to attach, and the port says so rather than leaving the panel waiting. */
  const holder = ctx as { inject?: unknown } | null | undefined
  if (holder === null || holder === undefined || typeof holder.inject !== 'function') store.settle();
  injectAt(ctx, ['slots'], 'the settings page did not attach', (owner) => {
    /* The form the page reads and the panel's prefs stand on, taken from whatever this owner serves
     * at this moment. The returned withdrawer hangs on its own `effect`: the settings form belongs to
     * ui-settings' service, which outlives this plugin — every attached subscriber must be given
     * back, or each reload leaves one more behind on it. */
    const takeForm = (from: unknown): (() => void) => {
      const forms = serviceAt(from, 'configForms')
      const getForm = forms?.get
      if (typeof getForm !== 'function') {
        /* The assembly looked and there is no settings form on this owner: nothing is coming, and
         * the panel may read the silence as a seat with no document to consult. */
        store.settle()
        return () => undefined
      }
      try {
        const form = (getForm as (namespace: string) => PrefsForm | null | undefined).call(forms, SETTINGS_NAMESPACE)
        const withdraw = store.attach(form ?? null)
        /* A form is attached — even one still loading — so the assembly has settled: its word is the
         * document's from here on, and the panel may trust "no document" when it says so. */
        store.settle()
        return withdraw
      } catch (error) {
        report('the settings form did not attach; the panel draws the factory rows', error)
        /* The wiring reached the service and could not use it: settled either way. */
        store.settle()
        return () => undefined
      }
    }
    /** Whether the look above found a settings form to attach — read before the look installs anything. */
    const servesForm = typeof (serviceAt(owner, 'configForms') as { get?: unknown } | undefined)?.get === 'function'
    serveOn(owner, () => takeForm(owner), 'dsh-superworker: settings form')

    const slots = serviceAt(owner, 'slots') as SlotsService | undefined
    if (slots !== undefined && typeof slots.inject === 'function' && typeof slots.register === 'function') {
      let registration: unknown = null
      const contribute = (): void => {
        if (registration !== null) return
        try {
          registration = slots.inject?.(SECTION_SLOT, () => slots.register?.({
            name: SECTION_SLOT,
            id: SETTINGS_NAMESPACE,
            order: SECTION_ORDER,
            /* Marked with the dictionary this outlet speaks, and the word is looked up per frame, so
             * a language switch redraws the row. */
            locale: LOCALE_NS,
            label: () => localeOf(locale).t(SECTION_WORD),
            /* The reading binds only when the slot actually renders: this layer does not read it early on the slot's behalf. */
            inject: () => ({ source: store, locale, port }),
          }, SettingsSection))
        } catch (error) {
          registration = null
          report('the settings page did not register', error)
        }
      }
      const withdraw = (): void => {
        if (registration === null) return
        const dispose = registration
        registration = null
        try {
          if (typeof dispose === 'function') dispose()
        } catch (error) {
          report('the settings page did not withdraw', error)
        }
      }
      serveOn(owner, () => {
        contribute()
        return withdraw
      }, 'dsh-superworker: settings page')
    }
    /* The round is over: `slots` arrived and the form wiring has had its one look. Whichever way that
     * look went, the assembly has said its say, so a host that serves no settings service settles
     * here — the port reads "no document", and a first run opens the quick start on the factory
     * default. This is the fact the panel's automatic open waits for (`PrefsSnapshot.settled`), and
     * it is a fact about the wiring rather than about time: no timer, no timeout. */
    store.settle()
    /* A settings service that was not on the host for this round but arrives later still takes the
     * page: the reading moves from "no document" to the document's own word when it lands. The quick
     * start may already have opened on the factory default by then — that is the trade this rule
     * makes, and it is the direction the panel prefers: a guide shown once more rather than a first
     * run that never opens it. */
    if (!servesForm) {
      injectAt(ctx, ['configForms'], 'the settings form arrived after the round', (later) => {
        serveOn(later, () => takeForm(later), 'dsh-superworker: settings form, late')
      })
    }
  })
}