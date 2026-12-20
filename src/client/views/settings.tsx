/**
 * The panel's own section inside DSH's settings: one navigation row plus the page it opens.
 *
 * It lives outside the panel's own tree, so it cannot wear the sheets scoped to the panel's page
 * root: it ships its own sheet (`styles/settings-section.css`), every class uses the
 * `superworker-settings-` prefix, and colors use only DSH's theme tokens.
 */
import * as React from 'react'
import settingsSheet from 'virtual:superworker-settings-section'
import { CONDUCT_SKILL, ROUTE_SKILL } from '../shared/constants.ts'
import { DEFAULT_SOURCE, MAP_STYLE_MODES, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS, UPDATE_CHANNELS } from '../seams/prefs.ts'
import type { MapStyle, PanelPrefs, PluggablePluginId, PrefField, PrefsForm, PrefsSource, PrefsStore, UpdateChannel } from '../seams/prefs.ts'
import { sameList } from '../shared/store.ts'
import type { PanelPort } from '../seams/data.ts'
import { currentSessionOf } from '../shared/sessions-view.ts'
import { bridgedSessions, subscribeBridgedSessions } from '../seams/session-bridge.ts'
import type { ConfigEntry, SuperworkerConfigReading } from '../../host/project-config.ts'
import { CONFIG_PLUGINS, CORE_KNOB_ROWS, configText, KNOWN_CONFIG_ROWS, KIT_DEPENDENT_IDS, KIT_KNOB_ROWS, LOCAL_HOST, localizedConfigOption, PLAIN_NUM_KEYS, rowCapabilityNote } from '../shared/config-rows.ts'
import type { ConfigPlugin, SettingsKnobRow } from '../shared/config-rows.ts'
import type { PanelHost } from './notice.tsx'
import { FaultGlyph } from '../shared/marks.tsx'
import { failureOf } from '../shared/failure.ts'
import type { Failure } from '../shared/failure.ts'
import type { Load as LoadOf } from '../shared/outcome.ts'
import { serviceAt } from '../seams/data.ts'
import { injectAt, registerSlot, report, serveOn, type SlotsService } from '../seams/context.ts'
import { localeOf, LOCALE_NS, LocaleProvider, useT, type LocaleSource } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import { failureWord } from '../shared/words.ts'
import { SETTINGS_STYLE_ID, dropStyleTag, ensureStyleTag } from '../shared/style-tags.ts'
import { GLOBAL_PRESET_KEYS, PresetPicker, presetSwitchHasCost } from './preset-picker.tsx'
import { ChevronMark, CollapseCard, CommitNumberInput, CountModeInput, TokenFootprintBar, wholeCountCommit } from '../shared/widgets.tsx'
import { useWriteLocks, useWriteReadback } from '../shared/write-locks.ts'
import { ModelRosterCard } from './roster-card.tsx'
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
      includeUpdateSettings: props.includeUpdateSettings,
    }),
  )
}

/** Whether the settings document now states the value a pending preference write asked for. */
function prefMatches(prefs: PanelPrefs, field: PrefField, value: unknown): boolean {
  switch (field) {
    case PANEL_PREF_FIELDS.mapStyle:
      return MAP_STYLE_MODES.includes(value as MapStyle) && prefs.mapStyle === value
    case PANEL_PREF_FIELDS.disabledPlugins:
      return Array.isArray(value) && sameList(prefs.disabledPlugins, value as readonly PluggablePluginId[])
    case PANEL_PREF_FIELDS.inboundDoor:
      return prefs.inboundDoor === value
    case PANEL_PREF_FIELDS.requireExplicitModel:
      return prefs.requireExplicitModel === value
    case PANEL_PREF_FIELDS.checkUpdates:
      return prefs.checkUpdates === value
    case PANEL_PREF_FIELDS.updateChannel:
      return prefs.updateChannel === value
    default:
      return false
  }
}

function SettingsPage(props: SettingsSectionProps): React.ReactElement {
  const t = useT()
  const source = props.source ?? DEFAULT_SOURCE
  const snapshot = React.useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  const prefs = snapshot.prefs
  const prefLocks = useWriteLocks()
  /* The preference write's confirming read has no read generation to compare — the document's next
   * value is the whole answer — so its wait is the shared readback's predicate form (`armMatch`);
   * the timeout skeleton is the same lock's, and the surface only reports the timeout word. */
  const prefReadback = useWriteReadback(prefLocks)
  const [prefTimeout, setPrefTimeout] = React.useState(false)
  /* Re-run the match pass once a write arms its wait, so a document value that landed between the
   * arm and this render still confirms the write on the spot. */
  const [prefArmed, setPrefArmed] = React.useState(0)
  /* The reading the armed predicates ask: this render's snapshot, kept fresh for the closures the
   * readback holds. */
  const snapshotRef = React.useRef(snapshot)
  snapshotRef.current = snapshot

  const write = (field: PrefField, value: unknown): boolean => {
    let token: number | null = null
    token = prefLocks.start([`pref:${field}`], () => {
      if (token !== null) prefReadback.forget(token)
      setPrefTimeout(true)
    })
    if (token === null) return false
    setPrefTimeout(false)
    void source.write(field, value).then(
      (accepted) => {
        if (!accepted) {
          prefLocks.release(token)
          return
        }
        if (!prefLocks.active(token)) return
        prefReadback.armMatch(token, () => prefMatches(snapshotRef.current.prefs, field, value))
        setPrefArmed((round) => round + 1)
      },
      () => { prefLocks.release(token) },
    )
    return true
  }

  React.useEffect(() => {
    prefReadback.settleMatches()
  }, [prefs, prefArmed, prefReadback])

  const machine = useMachineLayer(props.port)
  const machineReady = machine.connected && machine.load?.phase === 'ok' && machine.load.reading.ok
  const machineEntries = machine.load?.phase === 'ok' && machine.load.reading.ok
    ? machine.load.reading.entries
    : {}
  const mapStylePending = prefLocks.has(`pref:${PANEL_PREF_FIELDS.mapStyle}`)
  const disabledPluginsPending = prefLocks.has(`pref:${PANEL_PREF_FIELDS.disabledPlugins}`)
  const inboundDoorPending = prefLocks.has(`pref:${PANEL_PREF_FIELDS.inboundDoor}`)
  const requireExplicitModelPending = prefLocks.has(`pref:${PANEL_PREF_FIELDS.requireExplicitModel}`)
  const checkUpdatesPending = prefLocks.has(`pref:${PANEL_PREF_FIELDS.checkUpdates}`)
  const updateChannelPending = prefLocks.has(`pref:${PANEL_PREF_FIELDS.updateChannel}`)
  const resetPending =
    machine.pending.size > 0
    || disabledPluginsPending
    || inboundDoorPending
    || requireExplicitModelPending
    || checkUpdatesPending
    || updateChannelPending

  return (
    <div className="superworker-settings-page">
      <PresetModeBar machine={machine} />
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
        disabledPluginsPending={disabledPluginsPending}
        inboundDoorPending={inboundDoorPending}
        requireExplicitModelPending={requireExplicitModelPending}
        checkUpdatesPending={checkUpdatesPending}
        updateChannelPending={updateChannelPending}
        resetPending={resetPending}
        write={write}
      />
      {snapshot.status === 'unavailable'
        ? (
          <p className="superworker-settings-msg">
            {t('settings.unavailable', { ns: SETTINGS_NAMESPACE })}
          </p>
        )
        : null}
      {snapshot.refused || prefTimeout
        ? <p className="superworker-settings-msg" role="status">{failureWord(t, { code: 'settings-refused' })}</p>
        : null}
    </div>
  )
}

interface MachineLayer {
  readonly sessionId: string
  readonly connected: boolean
  readonly load: LoadOf<SuperworkerConfigReading> | null
  readonly failure: Failure | null
  /** Keys with a global config write still waiting for its read-back. */
  readonly pending: ReadonlySet<string>
  write(key: string, value: string): void
  unset(key: string): void
  applyPreset(preset: 'code' | 'general'): void
  resetAll(): void
  refresh(): void
}

function useMachineLayer(port: PanelPort | undefined): MachineLayer {
  const sessionSnapshot = React.useSyncExternalStore(
    subscribeBridgedSessions,
    bridgedSessions,
    bridgedSessions,
  )
  const sessionId = currentSessionOf(sessionSnapshot) ?? ''
  const connected = port !== undefined && port.source !== 'none'
  const locks = useWriteLocks()
  /* This surface has one scope: its writes and its confirming reads share the empty prefix, which
   * is the readback's scope key here. */
  const readback = useWriteReadback(locks)
  const [load, setLoad] = React.useState<LoadOf<SuperworkerConfigReading> | null>(null)
  const [failure, setFailure] = React.useState<Failure | null>(null)
  const [tick, setTick] = React.useState(0)

  React.useEffect(() => {
    if (!connected) return undefined
    let live = true
    const startedAt = readback.startedAt()
    port.readGlobalConfig(sessionId, '').then(
      (reading) => {
        if (!live) return
        setLoad({ phase: 'ok', reading })
        if (!reading.ok) return
        readback.settle('', startedAt)
      },
      (error: unknown) => { if (live) setLoad({ phase: 'failed', failure: failureOf(error) }) },
    )
    return () => { live = false }
  }, [port, connected, sessionId, tick, readback])

  const run = React.useCallback((keys: readonly string[], call: () => Promise<{ ok: boolean; code?: string; detail?: string }>): void => {
    let token: number | null = null
    token = locks.start(keys, () => {
      if (token !== null) readback.forget(token)
      setFailure({ code: 'config-write-failed' })
    })
    if (token === null) return
    call().then(
      (outcome) => {
        if (outcome.ok) {
          readback.arm(token, '')
          setFailure(null)
        } else {
          locks.release(token)
          setFailure({ code: (outcome.code ?? 'tool-refused') as Failure['code'], ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}) })
        }
        setTick((round) => round + 1)
      },
      (error: unknown) => {
        locks.release(token)
        setFailure(failureOf(error))
        setTick((round) => round + 1)
      },
    )
  }, [locks.active, locks.release, locks.start, readback])

  return {
    sessionId,
    connected,
    load,
    failure,
    pending: locks.pending,
    write: (key: string, value: string) => {
      if (port === undefined || !connected) return
      run([`g:${key}`], () => port.setGlobalConfig(sessionId, '', key, value))
    },
    unset: (key: string) => {
      if (port === undefined || !connected) return
      run([`g:${key}`], () => port.unsetGlobalConfig(sessionId, '', key))
    },
    applyPreset: (preset: 'code' | 'general') => {
      if (port === undefined || !connected) return
      run(['action:preset', ...GLOBAL_PRESET_KEYS.map((key) => `g:${key}`)], () => port.applyGlobalPreset(sessionId, '', preset))
    },
    resetAll: () => {
      if (port === undefined || !connected) return
      const keys = ['action:reset', 'g:starter_preset', ...Object.keys(load?.phase === 'ok' && load.reading.ok ? load.reading.entries : {}).map((key) => `g:${key}`)]
      run(keys, () => port.resetGlobalConfig(sessionId, ''))
    },
    refresh: () => {
      if (port === undefined || !connected) return
      setTick((round) => round + 1)
    },
  }
}

function PresetModeBar(props: {
  readonly machine: MachineLayer
}): React.ReactElement {
  const t = useT()
  const landed = props.machine.load?.phase === 'ok' ? props.machine.load.reading : null
  const presetMode = landed !== null && landed.ok ? landed.presetMode ?? null : undefined

  return (
    <div className="superworker-settings-mode-block">
      <div className="superworker-settings-row superworker-settings-mode-head">
        <div className="superworker-settings-text">
          <div className="superworker-settings-title-line">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
          </div>
          <span className="superworker-settings-desc">{t('settings.preset.desc')}</span>
        </div>
      </div>
      {!props.machine.connected
        ? <p className="superworker-settings-msg">{t('settings.answer.no-session')}</p>
        : props.machine.load?.phase === 'failed'
          ? <p className="superworker-settings-msg">{failureWord(t, props.machine.load.failure)}</p>
          : landed === null
            ? null
            : !landed.ok
              ? <p className="superworker-settings-msg">{failureWord(t, landed.refusal ?? { code: 'config-unreadable' })}</p>
              : (
                <PresetPicker
                  variant="settings"
                  presetMode={presetMode}
                  hasCost={presetSwitchHasCost(landed)}
                  pending={props.machine.pending.has('action:preset')}
                  onApply={(preset) => props.machine.applyPreset(preset)}
                />
              )}
    </div>
  )
}

function SwitchButton(props: {
  readonly checked: boolean
  readonly label: string
  readonly disabled?: boolean | undefined
  readonly pending?: boolean | undefined
  readonly onClick: () => void
}): React.ReactElement {
  const pending = props.pending === true
  return (
    <button
      type="button"
      className={`superworker-settings-switch${pending ? ' is-pending' : ''}`}
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      aria-disabled={pending ? true : undefined}
      aria-busy={pending ? true : undefined}
      disabled={props.disabled}
      onClick={() => {
        if (pending) return
        props.onClick()
      }}
    >
      <span className="superworker-settings-swthumb" />
    </button>
  )
}

function SubPickRow(props: {
  readonly knob: string
  readonly label: WordKey
  readonly desc: WordKey
  readonly entry: ConfigEntry | undefined
  readonly machine: MachineLayer
  readonly disabled?: boolean | undefined
  readonly allowAutoUnset?: boolean | undefined
}): React.ReactElement | null {
  const t = useT()
  const entry = props.entry
  if (entry === undefined) return null
  const candidates = entry.options ?? []
  const isUnsetAuto = props.allowAutoUnset === true && entry.layer !== 'global'
  const selectValue = isUnsetAuto ? '' : configText(entry)
  const pending = props.machine.pending.has(`g:${props.knob}`)

  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}${pending ? ' is-pending' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{t(props.label)}</span>
        <span className="superworker-settings-desc">{t(props.desc)}</span>
      </div>
      <span className="superworker-settings-pick">
        <select
          aria-label={t(props.label)}
          aria-disabled={pending ? true : undefined}
          aria-busy={pending ? true : undefined}
          disabled={props.disabled}
          value={selectValue}
          onChange={(event) => {
            if (pending) return
            const next = event.target.value
            if (props.allowAutoUnset === true && next === '') {
              props.machine.unset(props.knob)
            } else {
              props.machine.write(props.knob, next)
            }
          }}
        >
          {props.allowAutoUnset === true ? (
            <option value="">{t('settings.core.worktree.auto')}</option>
          ) : null}
          {candidates.map((option) => (
            <option key={option} value={option}>{localizedConfigOption(t, props.knob, option)}</option>
          ))}
        </select>
      </span>
    </div>
  )
}

function SubNumberRow(props: {
  readonly knob: string
  readonly label: WordKey
  readonly desc: WordKey
  readonly entry: ConfigEntry | undefined
  readonly machine: MachineLayer
  readonly min: number
  readonly allowUnlimited?: boolean | undefined
  /** The state pick's word for a stated count, on a row whose states are choices. */
  readonly fixedWord?: WordKey | undefined
  readonly disabled?: boolean | undefined
}): React.ReactElement | null {
  const t = useT()
  const entry = props.entry
  if (entry === undefined) return null
  const held = configText(entry)
  const numeric = held.length > 0 && Number.isFinite(Number(held))
  const pending = props.machine.pending.has(`g:${props.knob}`)

  /* A row whose states are choices draws the state pick and the stepped count: no bound is a choice
   * of the pick's own, never an empty box, and a pass state is never a typed 0. */
  const control = props.allowUnlimited === true ? (
    <CountModeInput
      held={held}
      floor={props.min}
      fixedWord={t(props.fixedWord ?? 'config.count.fixed')}
      label={t(props.label)}
      describedBy={`superworker-settings-num-${props.knob}`}
      pickClass="superworker-settings-pick"
      pending={pending}
      write={(value) => { if (value !== null) props.machine.write(props.knob, value) }}
    />
  ) : (
    <CommitNumberInput
      held={held}
      unset={!numeric}
      min={props.min}
      stepper={!PLAIN_NUM_KEYS.includes(props.knob)}
      label={t(props.label)}
      describedBy={`superworker-settings-num-${props.knob}`}
      className={PLAIN_NUM_KEYS.includes(props.knob) ? 'superworker-settings-numin' : undefined}
      pending={pending}
      onCommit={(typed) => {
        if (pending) return true
        /* The machine page's empty box means no change: only a typed whole number at the floor
         * writes. */
        return wholeCountCommit({
          typed,
          held,
          floor: props.min,
          empty: () => false,
          write: (value) => props.machine.write(props.knob, value),
        })
      }}
    />
  )

  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}${pending ? ' is-pending' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{t(props.label)}</span>
        <span className="superworker-settings-desc" id={`superworker-settings-num-${props.knob}`}>{t(props.desc)}</span>
      </div>
      <fieldset className="superworker-settings-gate" disabled={props.disabled}>
        {control}
      </fieldset>
    </div>
  )
}

function SubSwitchRow(props: {
  readonly knob: string
  readonly label: WordKey
  readonly desc: WordKey
  readonly entry: ConfigEntry | undefined
  readonly machine: MachineLayer
  readonly host?: PanelHost | undefined
  readonly disabled?: boolean | undefined
}): React.ReactElement | null {
  const t = useT()
  const entry = props.entry
  if (entry === undefined) return null
  const on = configText(entry) === 'on'
  const label = t(props.label)
  const pending = props.machine.pending.has(`g:${props.knob}`)
  const capabilityNote = rowCapabilityNote(props.knob, props.host ?? LOCAL_HOST)
  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}${pending ? ' is-pending' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{label}</span>
        <span className="superworker-settings-desc">{t(props.desc)}</span>
        {capabilityNote === undefined ? null : (
          <span className="superworker-settings-row-hint" data-capability-note={props.knob}>
            <FaultGlyph stroke={1.3} size={12} />
            <span>{t(capabilityNote)}</span>
          </span>
        )}
      </div>
      <SwitchButton
        checked={on}
        label={label}
        disabled={props.disabled}
        pending={pending}
        onClick={() => props.machine.write(props.knob, on ? 'off' : 'on')}
      />
    </div>
  )
}

interface ModuleCapability {
  readonly tab?: WordKey | undefined
  readonly skills?: readonly string[] | undefined
}

function CollapsibleModule(props: {
  readonly id: string
  readonly title: string
  readonly desc: string
  readonly capability?: ModuleCapability | undefined
  readonly notice?: WordKey | undefined
  readonly tag?: 'experimental' | 'updated' | undefined
  readonly gated?: boolean | undefined
  readonly pending?: boolean | undefined
  readonly canExpand: boolean
  readonly rightControl?: React.ReactNode
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  const hasCap = props.capability !== undefined
    && (props.capability.tab !== undefined || (props.capability.skills !== undefined && props.capability.skills.length > 0))
  const hasBody = hasCap || props.notice !== undefined || props.children !== undefined
  const cardState = `${props.gated === true ? ' is-gated' : ''}${props.pending === true ? ' is-pending' : ''}`

  return (
    <CollapseCard
      cardClass="superworker-settings-mod"
      headClass="superworker-settings-mod-head"
      chevronClass="superworker-settings-mod-chevbtn"
      bodyClass="superworker-settings-mod-body"
      chevronFace={(canExpand) => canExpand
        ? <ChevronMark className="superworker-settings-mod-chevron" />
        : <span className="superworker-settings-mod-chev-spacer" />}
      canExpand={props.canExpand}
      hasBody={hasBody}
      cardState={cardState}
      bodyId={`superworker-settings-mod-${props.id}`}
      cardData={{ 'data-module': props.id }}
      chevronLabel={props.title}
      title={(
        <div className="superworker-settings-text">
          <div className="superworker-settings-plugin-meta">
            <span className="superworker-settings-label">{props.title}</span>
            {props.tag === 'experimental'
              ? <span className="superworker-settings-plugin-tag">{t('settings.plugin.experimental')}</span>
              : props.tag === 'updated'
                ? <span className="superworker-settings-plugin-tag is-updated">{t('settings.plugin.updated')}</span>
                : null}
            {props.gated ? <span className="superworker-settings-tag">{t('settings.plugin.needs-kit')}</span> : null}
          </div>
          <span className="superworker-settings-desc">{props.desc}</span>
        </div>
      )}
      right={props.rightControl === undefined
        ? undefined
        : <div className="superworker-settings-mod-right">{props.rightControl}</div>}
    >
      {hasCap && props.capability !== undefined ? (
        <div className="superworker-settings-cap">
          <span className="superworker-settings-cap-title">{t('settings.cap.label')}</span>
          {props.capability.tab !== undefined ? (
            <span className="superworker-settings-cap-item">
              <span className="superworker-settings-cap-key">{t('settings.cap.tab')}:</span>
              <span className="superworker-settings-cap-tab">{t(props.capability.tab)}</span>
            </span>
          ) : null}
          {props.capability.skills !== undefined && props.capability.skills.length > 0 ? (
            <span className="superworker-settings-cap-item">
              <span className="superworker-settings-cap-key">{t('settings.cap.skills')}:</span>
              {props.capability.skills.map((skill) => (
                <code key={skill} className="superworker-settings-cap-skill">{skill}</code>
              ))}
            </span>
          ) : null}
        </div>
      ) : null}
      {props.notice !== undefined ? (
        <div className="superworker-settings-cap-note">{t(props.notice)}</div>
      ) : null}
      {props.children}
    </CollapseCard>
  )
}

function CollapsibleGroup(props: {
  readonly id: string
  readonly title: string
  readonly children: React.ReactNode
}): React.ReactElement {
  const [open, setOpen] = React.useState(false)
  const bodyId = `superworker-settings-group-${props.id}`
  return (
    <section
      className={`superworker-settings-group${open ? ' is-open' : ''}`}
      data-group={props.id}
    >
      <button
        type="button"
        className="superworker-settings-adv-group"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((was) => !was)}
      >
        <span className="superworker-settings-group-title">{props.title}</span>
        <ChevronMark className="superworker-settings-group-chevron" />
      </button>
      {open ? (
        <div className="superworker-settings-group-body" id={bodyId}>
          {props.children}
        </div>
      ) : null}
    </section>
  )
}

function ModulesTree(props: {
  readonly port?: PanelPort | undefined
  readonly host?: PanelHost | undefined
  readonly mapStyle: MapStyle
  readonly mapStylePending: boolean
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly inboundDoor: boolean
  readonly requireExplicitModel: boolean
  readonly checkUpdates: boolean
  readonly updateChannel: UpdateChannel
  readonly includeUpdateSettings: boolean
  readonly machine: MachineLayer
  readonly machineEntries: Readonly<Record<string, ConfigEntry>>
  readonly disabledPluginsPending: boolean
  readonly inboundDoorPending: boolean
  readonly requireExplicitModelPending: boolean
  readonly checkUpdatesPending: boolean
  readonly updateChannelPending: boolean
  readonly resetPending: boolean
  readonly write: (field: PrefField, value: unknown) => boolean
}): React.ReactElement {
  const t = useT()
  const [confirmReset, setConfirmReset] = React.useState(false)
  const [resetStarted, setResetStarted] = React.useState(false)
  const disabledSet = React.useMemo(() => new Set<PluggablePluginId>(props.disabledPlugins), [props.disabledPlugins])
  const entries = props.machineEntries

  const kitEntry = entries['code']
  const kitOn = kitEntry === undefined || configText(kitEntry) === 'on'
  const gateOf = (id: string): boolean => kitEntry !== undefined && !kitOn && KIT_DEPENDENT_IDS.includes(id)

  const togglePlugin = (id: PluggablePluginId): void => {
    if (props.disabledPluginsPending) return
    const next = new Set(disabledSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    const started = props.write(
      PANEL_PREF_FIELDS.disabledPlugins,
      PLUGGABLE_PLUGIN_IDS.filter((candidate) => next.has(candidate)),
    )
    if (started) props.machine.refresh()
  }

  const factory = PANEL_PREF_DEFAULTS.disabledPlugins
  const pluginsAtFactory = factory.length === disabledSet.size && factory.every((id) => disabledSet.has(id))
  const anyGlobalEntry = Object.values(entries).some((entry) => entry.layer === 'global')
  const atFactory = pluginsAtFactory
    && props.mapStyle === PANEL_PREF_DEFAULTS.mapStyle
    && props.inboundDoor === PANEL_PREF_DEFAULTS.inboundDoor
    && props.requireExplicitModel === PANEL_PREF_DEFAULTS.requireExplicitModel
    && !anyGlobalEntry

  /* One plugin's limit or extra row: the row table names and kinds it, the plugin's own state
   * decides whether the row asks anything. A key this table does not know draws nothing — nothing
   * is asked of what does not exist. */
  const limitRowOf = (key: string, disabled: boolean): React.ReactElement | null => knobRowOf({ key }, disabled)

  /* One knob row of a declaration-driven card (`CORE_KNOB_ROWS` / `KIT_KNOB_ROWS`): the row table
   * names and kinds the knob, the declaration's words stand in where the drawer says it
   * differently, and `disabled` is the dependency the card states — the row asks nothing while it
   * holds. */
  const knobRowOf = (spec: SettingsKnobRow, disabled: boolean): React.ReactElement | null => {
    const known = KNOWN_CONFIG_ROWS[spec.key]
    if (known === undefined) return null
    const shared = {
      knob: spec.key,
      label: spec.label ?? known.name ?? known.caption,
      desc: spec.desc ?? known.caption,
      entry: entries[spec.key],
      machine: props.machine,
      disabled,
    }
    if (known.kind === 'toggle') return <SubSwitchRow {...shared} />
    if (known.kind === 'pick') return <SubPickRow {...shared} allowAutoUnset={spec.allowAutoUnset === true} />
    if (known.kind !== 'num') return null
    return (
      <SubNumberRow
        {...shared}
        min={known.min ?? 1}
        allowUnlimited={known.modeCount === true}
        fixedWord={known.fixedWord}
      />
    )
  }

  /* One plugin's card, grown from its declaration in `CONFIG_PLUGINS`: the head's words, the
   * install switch, the act row on the plugin's first present switch spelling, and the limit and
   * extras the row table describes — grayed while the kit the plugin hangs under is off, while
   * the plugin is not installed, or (short of the cap that reads on its own) while the plugin's
   * switch is off. */
  const pluginCardOf = (plugin: ConfigPlugin): React.ReactElement => {
    const installed = !disabledSet.has(plugin.id as PluggablePluginId)
    const gated = gateOf(plugin.id)
    const switchKey = plugin.switches.find((key) => entries[key] !== undefined)
    const on = switchKey !== undefined && configText(entries[switchKey]) === 'on'
    const rowDisabled = gated || !installed
    const limitDisabled = rowDisabled || (plugin.limitWhenOn !== false && !on)
    return (
      <CollapsibleModule
        id={plugin.id}
        title={t(plugin.face.title)}
        desc={t(plugin.face.desc)}
        capability={plugin.face.capability}
        notice={gated ? 'settings.cap.gated' : !installed ? 'settings.cap.disabled' : undefined}
        tag={plugin.face.tag}
        gated={gated}
        canExpand
        rightControl={(
          <SwitchButton
            checked={installed}
            label={t(plugin.face.title)}
            disabled={gated}
            pending={props.disabledPluginsPending}
            onClick={() => togglePlugin(plugin.id as PluggablePluginId)}
          />
        )}
      >
        <SubSwitchRow
          knob={switchKey ?? ''}
          label={plugin.face.act.name}
          desc={plugin.face.act.desc}
          entry={switchKey === undefined ? undefined : entries[switchKey]}
          machine={props.machine}
          host={props.host}
          disabled={rowDisabled}
        />
        {limitRowOf(plugin.limit, limitDisabled)}
        {(plugin.extras ?? []).map((key) => (
          <React.Fragment key={key}>{limitRowOf(key, limitDisabled)}</React.Fragment>
        ))}
      </CollapsibleModule>
    )
  }

  const kitPlugins = CONFIG_PLUGINS.filter((plugin) => plugin.parent !== undefined)
  const standalonePlugins = CONFIG_PLUGINS.filter((plugin) => plugin.parent === undefined)

  React.useEffect(() => {
    if (!resetStarted || props.resetPending) return
    setResetStarted(false)
    setConfirmReset(false)
  }, [resetStarted, props.resetPending])

  return (
    <div className="superworker-settings-modules">
      <CollapsibleGroup id="appearance" title={t('settings.advanced.group.appearance')}>
        {/* The map's one control sits on the same module row shape as the switches below, using
            the locked chevron spacer so its label and dropdown align vertically and horizontally
            with every expandable row. */}
        <CollapsibleModule
          id="map-style"
          title={t('settings.mapstyle.name')}
          desc={t('settings.mapstyle.desc')}
          canExpand={false}
          pending={props.mapStylePending}
          rightControl={(
            <span className="superworker-settings-pick">
              <select
                aria-label={t('settings.mapstyle.name')}
                aria-disabled={props.mapStylePending ? true : undefined}
                aria-busy={props.mapStylePending ? true : undefined}
                disabled={props.mapStylePending}
                value={props.mapStyle}
                onChange={(event) => {
                  if (props.mapStylePending) return
                  props.write(PANEL_PREF_FIELDS.mapStyle, event.target.value)
                }}
              >
                {MAP_STYLE_MODES.map((style) => (
                  <option key={style} value={style}>{t(`settings.mapstyle.${style}` as const)}</option>
                ))}
              </select>
            </span>
          )}
        />
      </CollapsibleGroup>

      <CollapsibleGroup id="interop" title={t('settings.advanced.group.interop')}>
        <CollapsibleModule
          id="interop"
          title={t('settings.interop.inbound.name')}
          desc={t('settings.interop.inbound.desc')}
          tag="experimental"
          canExpand
          rightControl={(
            <SwitchButton
              checked={props.inboundDoor}
              label={t('settings.interop.inbound.name')}
              pending={props.inboundDoorPending}
              onClick={() => props.write(PANEL_PREF_FIELDS.inboundDoor, !props.inboundDoor)}
            />
          )}
        >
          <div className={`superworker-settings-sub-row${props.inboundDoor ? '' : ' is-disabled'}${props.requireExplicitModelPending ? ' is-pending' : ''}`}>
            <div className="superworker-settings-text">
              <span className="superworker-settings-sub-label">{t('settings.interop.requireModel.name')}</span>
              <span className="superworker-settings-desc">{t('settings.interop.requireModel.desc')}</span>
            </div>
            <SwitchButton
              checked={props.requireExplicitModel}
              label={t('settings.interop.requireModel.name')}
              disabled={!props.inboundDoor}
              pending={props.requireExplicitModelPending}
              onClick={() => props.write(PANEL_PREF_FIELDS.requireExplicitModel, !props.requireExplicitModel)}
            />
          </div>
        </CollapsibleModule>

        <CollapsibleModule
          id="roster"
          title={t('settings.roster.title')}
          desc={t('settings.roster.desc')}
          canExpand
        >
          <ModelRosterCard
            port={props.port}
            sessionId={props.machine.sessionId}
            connected={props.machine.connected}
          />
        </CollapsibleModule>

        {props.includeUpdateSettings ? (
          <CollapsibleModule
            id="updates"
            title={t('settings.updates.title')}
            desc={t('settings.updates.enabledDesc')}
            canExpand
            rightControl={(
              <SwitchButton
                checked={props.checkUpdates}
                label={t('settings.updates.enabled')}
                pending={props.checkUpdatesPending}
                onClick={() => props.write(PANEL_PREF_FIELDS.checkUpdates, !props.checkUpdates)}
              />
            )}
          >
            <div className={`superworker-settings-sub-row${props.checkUpdates ? '' : ' is-disabled'}${props.updateChannelPending ? ' is-pending' : ''}`}>
              <div className="superworker-settings-text">
                <span className="superworker-settings-sub-label">{t('settings.updates.channel')}</span>
                <span className="superworker-settings-desc">{t('settings.updates.channelDesc')}</span>
              </div>
              <span className="superworker-settings-pick">
                <select
                  aria-label={t('settings.updates.channel')}
                  disabled={!props.checkUpdates || props.updateChannelPending}
                  value={props.updateChannel}
                  onChange={(event) => props.write(PANEL_PREF_FIELDS.updateChannel, event.target.value)}
                >
                  {UPDATE_CHANNELS.map((channel) => (
                    <option key={channel} value={channel}>
                      {t(`settings.updates.channel.${channel}` as const)}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          </CollapsibleModule>
        ) : null}
      </CollapsibleGroup>

      <CollapsibleGroup id="general" title={t('settings.advanced.group.general')}>
        <CollapsibleModule
          id="core"
          title={t('settings.core.name')}
          desc={t('settings.core.desc')}
          capability={{ skills: [ROUTE_SKILL, CONDUCT_SKILL] }}
          canExpand
          rightControl={<span className="superworker-settings-tag">{t('settings.core.badge')}</span>}
        >
          {CORE_KNOB_ROWS.map((spec) => (
            <React.Fragment key={spec.key}>
              {knobRowOf(spec, spec.waitsForNonZero !== undefined && configText(entries[spec.waitsForNonZero]) === '0')}
            </React.Fragment>
          ))}
        </CollapsibleModule>

        <CollapsibleModule
          id="instruction"
          title={t('settings.plugin.instruction.name')}
          desc={t('settings.plugin.instruction.desc')}
          capability={{ tab: 'view.notes', skills: ['/sw-instruct'] }}
          notice={disabledSet.has('instruction') ? 'settings.cap.disabled' : undefined}
          canExpand
          rightControl={(
            <SwitchButton
              checked={!disabledSet.has('instruction')}
              label={t('settings.plugin.instruction.name')}
              pending={props.disabledPluginsPending}
              onClick={() => togglePlugin('instruction')}
            />
          )}
        />

        <CollapsibleModule
          id="spark"
          title={t('settings.plugin.spark.name')}
          desc={t('settings.plugin.spark.desc')}
          capability={{ tab: 'view.spark' }}
          notice={disabledSet.has('spark') ? 'settings.cap.disabled' : undefined}
          canExpand
          rightControl={(
            <SwitchButton
              checked={!disabledSet.has('spark')}
              label={t('settings.plugin.spark.name')}
              pending={props.disabledPluginsPending}
              onClick={() => togglePlugin('spark')}
            />
          )}
        />

        {standalonePlugins.map((plugin) => (
          <React.Fragment key={plugin.id}>{pluginCardOf(plugin)}</React.Fragment>
        ))}
      </CollapsibleGroup>

      <CollapsibleGroup id="code" title={t('settings.advanced.group.code')}>
        {kitEntry !== undefined ? (
          <CollapsibleModule
            id="code"
            title={t('settings.plugin.code.name')}
            desc={t('settings.plugin.code.desc')}
            notice={!kitOn ? 'settings.cap.disabled' : undefined}
            canExpand
            rightControl={(
              <SwitchButton
                checked={kitOn}
                label={t('settings.plugin.code.name')}
                pending={props.machine.pending.has('g:code')}
                onClick={() => props.machine.write('code', kitOn ? 'off' : 'on')}
              />
            )}
          >
            {KIT_KNOB_ROWS.map((spec) => (
              <React.Fragment key={spec.key}>{knobRowOf(spec, !kitOn)}</React.Fragment>
            ))}
          </CollapsibleModule>
        ) : null}

        {kitPlugins.map((plugin) => (
          <React.Fragment key={plugin.id}>{pluginCardOf(plugin)}</React.Fragment>
        ))}
      </CollapsibleGroup>

      {props.machine.failure === null ? null : (
        <p className="superworker-settings-msg" role="status">
          {failureWord(t, props.machine.failure)}
        </p>
      )}

      <div className="superworker-settings-adv-footer">
        <span className="superworker-settings-adv-note">{t('settings.advanced.footer')}</span>
        <button
          type="button"
          className={`superworker-settings-reset${props.resetPending ? ' is-pending' : ''}`}
          disabled={atFactory}
          aria-disabled={props.resetPending ? true : undefined}
          aria-busy={props.resetPending ? true : undefined}
          onClick={() => {
            if (props.resetPending) return
            setConfirmReset((open) => !open)
          }}
        >
          {t('settings.advanced.reset')}
        </button>
      </div>

      {confirmReset ? (
        <div className="superworker-settings-confirm-bar" role="region" aria-live="polite">
          <span className="superworker-settings-confirm-text">{t('settings.reset.confirm.text')}</span>
          <div className="superworker-settings-confirm-actions">
            <button
              type="button"
              className="superworker-settings-reset"
              aria-disabled={props.resetPending ? true : undefined}
              aria-busy={props.resetPending ? true : undefined}
              onClick={() => { if (!props.resetPending) setConfirmReset(false) }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className={`superworker-settings-btn-primary${props.resetPending ? ' is-pending' : ''}`}
              aria-disabled={props.resetPending ? true : undefined}
              aria-busy={props.resetPending ? true : undefined}
              onClick={() => {
                if (props.resetPending) return
                setResetStarted(true)
                props.write(PANEL_PREF_FIELDS.disabledPlugins, [...factory])
                props.write(PANEL_PREF_FIELDS.mapStyle, PANEL_PREF_DEFAULTS.mapStyle)
                props.write(PANEL_PREF_FIELDS.inboundDoor, PANEL_PREF_DEFAULTS.inboundDoor)
                props.write(PANEL_PREF_FIELDS.requireExplicitModel, PANEL_PREF_DEFAULTS.requireExplicitModel)
                props.machine.resetAll()
              }}
            >
              {t('settings.reset.confirm.apply')}
            </button>
          </div>
        </div>
      ) : null}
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
