/**
 * The panel's own section inside DSH's settings: one navigation row plus the page it opens.
 *
 * It lives outside the panel's own tree, so it cannot wear the sheets scoped to the panel's page
 * root: it ships its own sheet (`styles/settings-section.css`), every class uses the
 * `superworker-settings-` prefix, and colors use only DSH's theme tokens.
 *
 * Three concerns stand apart, after `panel.tsx`'s own split: this file is the assembly — the mount
 * side (`registerSettingsSection`) and the page shell that composes the parts; the preference
 * write/read-back road is `settings-prefs.tsx`; the machine-layer config page is
 * `settings-machine.tsx`.
 */
import * as React from 'react'
import settingsSheet from 'virtual:superworker-settings-section'
import { DEFAULT_SOURCE, PANEL_PREF_FIELDS } from '../seams/prefs.ts'
import type { PrefsForm, PrefsSource, PrefsStore } from '../seams/prefs.ts'
import type { PanelPort } from '../seams/data.ts'
import { serviceAt } from '../seams/data.ts'
import { injectAt, registerSlot, report, serveOn, type SlotsService } from '../seams/context.ts'
import { localeOf, LOCALE_NS, LocaleProvider, useT, type LocaleSource } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import { failureWord } from '../shared/words.ts'
import { SETTINGS_STYLE_ID, dropStyleTag, ensureStyleTag } from '../shared/style-tags.ts'
import { TokenFootprintBar } from '../shared/widgets.tsx'
import { useMachineLayer, ModulesTree, PresetModeBar } from './settings-machine.tsx'
import { usePanelPrefs } from './settings-prefs.tsx'
import type { PanelHost } from './notice.tsx'
export { estimateTokenFootprint, type TokenFootprint, type TokenLevel } from '../shared/token-footprint.ts'

export const SECTION_SLOT = 'settings.section'
export const SETTINGS_NAMESPACE = 'superworker'
export const SECTION_ORDER = 60
export const SECTION_WORD: WordKey = 'settings.section'
const STYLE_ID = SETTINGS_STYLE_ID

export const SETTINGS_CSS: string = settingsSheet

export function ensureSettingsStyle(): void {
  ensureStyleTag(STYLE_ID, SETTINGS_CSS)
}

export function dropSettingsStyle(): void {
  dropStyleTag(STYLE_ID)
}

export interface SettingsSectionProps {
  readonly source?: PrefsSource | undefined
  readonly locale?: LocaleSource | undefined
  readonly port?: PanelPort | undefined
  readonly host?: PanelHost | undefined
  /** The seat reads only: the display preferences stay, the machine layer's writes stand down. */
  readonly readonly?: boolean | undefined
  /** DSH host only: render the plugin update notice settings. */
  readonly includeUpdateSettings?: boolean | undefined
}

export function SettingsSection(props: SettingsSectionProps): React.ReactElement {
  ensureSettingsStyle()
  return React.createElement(
    LocaleProvider,
    { source: props.locale },
    React.createElement(SettingsPage, {
      source: props.source,
      port: props.port,
      host: props.host,
      readonly: props.readonly,
      includeUpdateSettings: props.includeUpdateSettings,
    }),
  )
}

function SettingsPage(props: SettingsSectionProps): React.ReactElement {
  const t = useT()
  const pref = usePanelPrefs(props.source ?? DEFAULT_SOURCE)
  const snapshot = pref.snapshot
  const prefs = snapshot.prefs
  const readonlySeat = props.readonly === true
  /* A read-only seat asks the machine layer nothing: no read, and every write road underneath is
   * drawn out with the layer's own groups. */
  const machine = useMachineLayer(readonlySeat ? undefined : props.port)
  const machineReady = machine.connected && machine.load?.phase === 'ok' && machine.load.reading.ok
  const machineEntries = machine.load?.phase === 'ok' && machine.load.reading.ok
    ? machine.load.reading.entries
    : {}
  const machineRoutes = machine.load?.phase === 'ok' && machine.load.reading.ok ? machine.load.reading.routes ?? [] : []
  const mapStylePending = pref.pending(PANEL_PREF_FIELDS.mapStyle)
  const disabledPluginsPending = pref.pending(PANEL_PREF_FIELDS.disabledPlugins)
  const inboundDoorPending = pref.pending(PANEL_PREF_FIELDS.inboundDoor)
  const requireExplicitModelPending = pref.pending(PANEL_PREF_FIELDS.requireExplicitModel)
  const checkUpdatesPending = pref.pending(PANEL_PREF_FIELDS.checkUpdates)
  const updateChannelPending = pref.pending(PANEL_PREF_FIELDS.updateChannel)
  const resetPending =
    machine.pending.size > 0
    || disabledPluginsPending
    || inboundDoorPending
    || requireExplicitModelPending
    || checkUpdatesPending
    || updateChannelPending

  return (
    <div className="superworker-settings-page">
      {readonlySeat ? null : <PresetModeBar machine={machine} />}
      {machineReady
        ? (
          <div className="superworker-settings-token-sticky">
            <TokenFootprintBar
              face="superworker-settings-token"
              bar="superworker-settings-token-bar"
              disabledPlugins={prefs.disabledPlugins}
              entries={machineEntries}
            />
          </div>
        )
        : null}
      <ModulesTree
        port={props.port}
        host={props.host}
        routes={machineRoutes}
        mapStyle={prefs.mapStyle}
        mapStylePending={mapStylePending}
        disabledPlugins={prefs.disabledPlugins}
        inboundDoor={prefs.inboundDoor}
        requireExplicitModel={prefs.requireExplicitModel}
        checkUpdates={prefs.checkUpdates}
        updateChannel={prefs.updateChannel}
        includeUpdateSettings={props.includeUpdateSettings === true}
        machine={machine}
        machineEntries={machineEntries}
        readonly={readonlySeat}
        disabledPluginsPending={disabledPluginsPending}
        inboundDoorPending={inboundDoorPending}
        requireExplicitModelPending={requireExplicitModelPending}
        checkUpdatesPending={checkUpdatesPending}
        updateChannelPending={updateChannelPending}
        resetPending={resetPending}
        write={pref.write}
      />
      {snapshot.status === 'unavailable'
        ? (
          <p className="superworker-settings-msg">
            {t('settings.unavailable', { ns: SETTINGS_NAMESPACE })}
          </p>
        )
        : null}
      {snapshot.refused || pref.timeout
        ? <p className="superworker-settings-msg" role="status">{failureWord(t, { code: 'settings-refused' })}</p>
        : null}
    </div>
  )
}

export function registerSettingsSection(ctx: unknown, store: PrefsStore, locale: LocaleSource, port?: PanelPort): void {
  const holder = ctx as { inject?: unknown } | null | undefined
  if (holder === null || holder === undefined || typeof holder.inject !== 'function') store.settle();
  injectAt(ctx, ['slots'], 'the settings page did not attach', (owner) => {
    const takeForm = (from: unknown): (() => void) => {
      const forms = serviceAt(from, 'configForms')
      const getForm = forms?.get
      if (typeof getForm !== 'function') {
        store.settle()
        return () => undefined
      }
      try {
        const form = (getForm as (namespace: string) => PrefsForm | null | undefined).call(forms, SETTINGS_NAMESPACE)
        const withdraw = store.attach(form ?? null)
        store.settle()
        return withdraw
      } catch (error) {
        report('the settings form did not attach; the panel draws the factory rows', error)
        store.settle()
        return () => undefined
      }
    }
    const servesForm = typeof (serviceAt(owner, 'configForms') as { get?: unknown } | undefined)?.get === 'function'
    serveOn(owner, () => takeForm(owner), 'dsh-superworker: settings form')

    const slots = serviceAt(owner, 'slots') as SlotsService | undefined
    if (slots !== undefined && typeof slots.inject === 'function' && typeof slots.register === 'function') {
      /* The inject + register move, the per-seat try and the withdraw-once dispose are the shared
       * registrar's (`context.ts`); this side declares only the seat itself. */
      serveOn(owner, () => registerSlot(slots, 'the settings page', SECTION_SLOT, {
        name: SECTION_SLOT,
        id: SETTINGS_NAMESPACE,
        order: SECTION_ORDER,
        locale: LOCALE_NS,
        label: () => localeOf(locale).t(SECTION_WORD),
        inject: () => ({ source: store, locale, port, includeUpdateSettings: true }),
      }, SettingsSection), 'dsh-superworker: settings page')
    }
    store.settle()
    if (!servesForm) {
      injectAt(ctx, ['configForms'], 'the settings form arrived after the round', (later) => {
        serveOn(later, () => takeForm(later), 'dsh-superworker: settings form, late')
      })
    }
  })
}
