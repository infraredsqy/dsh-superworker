/**
 * The panel's own section inside DSH's settings: one navigation row plus the page it opens.
 *
 * It lives outside the panel's own tree, so it cannot wear the sheets scoped to the panel's page
 * root: it ships its own sheet (`styles/settings-section.css`), every class uses the
 * `superworker-settings-` prefix, and colors use only DSH's theme tokens.
 */
import * as React from 'react'
import settingsSheet from 'virtual:superworker-settings-section'
import { CONDUCT_SKILL, ROUTE_SKILL } from './constants.ts'
import { DEFAULT_SOURCE, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS, UPDATE_CHANNELS } from './prefs.ts'
import type { PanelPrefs, PluggablePluginId, PrefField, PrefsForm, PrefsSource, PrefsStore, UpdateChannel } from './prefs.ts'
import { sameList } from './store.ts'
import type { PanelPort } from './data.ts'
import { currentSessionOf } from './sessions-view.ts'
import { bridgedSessions } from './session-bridge.ts'
import type { ConfigEntry, SuperworkerConfigReading } from '../host/project-config.ts'
import { configText, KIT_DEPENDENT_IDS, localizedConfigOption, PLAIN_NUM_KEYS } from './config-rows.ts'
import { failureOf } from './failure.ts'
import type { Failure } from './failure.ts'
import type { Load as LoadOf } from './outcome.ts'
import { serviceAt } from './data.ts'
import { injectAt, report, serveOn, type SlotsService } from './context.ts'
import { localeOf, LOCALE_NS, LocaleProvider, useT, type LocaleSource } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { failureWord } from './words.ts'
import { SETTINGS_STYLE_ID, dropStyleTag, ensureStyleTag } from './style-tags.ts'
import { GLOBAL_PRESET_KEYS, PresetPicker, presetSwitchHasCost } from './preset-picker.tsx'
import { TOKEN_LEVEL_KEYS, estimateTokenFootprint } from './token-footprint.ts'
export { estimateTokenFootprint, type TokenFootprint, type TokenLevel } from './token-footprint.ts'
import { CommitNumberInput, CountModeInput } from './widgets.tsx'
import { useWriteLocks } from './write-locks.ts'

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
      includeUpdateSettings: props.includeUpdateSettings,
    }),
  )
}

/** Whether the settings document now states the value a pending preference write asked for. */
function prefMatches(prefs: PanelPrefs, field: PrefField, value: unknown): boolean {
  switch (field) {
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
  const prefAwaiting = React.useRef(new Map<number, { readonly field: PrefField; readonly value: unknown }>())
  const [prefAwaitVersion, setPrefAwaitVersion] = React.useState(0)
  const [prefTimeout, setPrefTimeout] = React.useState(false)

  const write = (field: PrefField, value: unknown): boolean => {
    let token: number | null = null
    token = prefLocks.start([`pref:${field}`], () => {
      if (token !== null) prefAwaiting.current.delete(token)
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
        prefAwaiting.current.set(token, { field, value })
        setPrefAwaitVersion((round) => round + 1)
      },
      () => { prefLocks.release(token) },
    )
    return true
  }

  React.useEffect(() => {
    for (const [token, target] of [...prefAwaiting.current]) {
      if (!prefLocks.active(token)) {
        prefAwaiting.current.delete(token)
        continue
      }
      if (!prefMatches(prefs, target.field, target.value)) continue
      prefAwaiting.current.delete(token)
      prefLocks.release(token)
    }
  }, [prefs, prefAwaitVersion, prefLocks.active, prefLocks.release])

  const machine = useMachineLayer(props.port)
  const machineReady = machine.connected && machine.load?.phase === 'ok' && machine.load.reading.ok
  const machineEntries = machine.load?.phase === 'ok' && machine.load.reading.ok
    ? machine.load.reading.entries
    : {}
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
        ? <TokenFootprintBar disabledPlugins={prefs.disabledPlugins} entries={machineEntries} />
        : null}
      <ModulesTree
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
  const sessionId = currentSessionOf(bridgedSessions()) ?? ''
  const connected = port !== undefined && port.source !== 'none'
  const locks = useWriteLocks()
  const readEpoch = React.useRef(0)
  const waitingRead = React.useRef(new Map<number, number>())
  const [load, setLoad] = React.useState<LoadOf<SuperworkerConfigReading> | null>(null)
  const [failure, setFailure] = React.useState<Failure | null>(null)
  const [tick, setTick] = React.useState(0)

  React.useEffect(() => {
    if (!connected) return undefined
    let live = true
    const startedAt = readEpoch.current
    port.readGlobalConfig(sessionId, '').then(
      (reading) => {
        if (!live) return
        setLoad({ phase: 'ok', reading })
        if (!reading.ok) return
        for (const [token, epoch] of [...waitingRead.current]) {
          if (epoch > startedAt) continue
          waitingRead.current.delete(token)
          locks.release(token)
        }
      },
      (error: unknown) => { if (live) setLoad({ phase: 'failed', failure: failureOf(error) }) },
    )
    return () => { live = false }
  }, [port, connected, sessionId, tick, locks.release])

  const run = React.useCallback((keys: readonly string[], call: () => Promise<{ ok: boolean; code?: string; detail?: string }>): void => {
    let token: number | null = null
    token = locks.start(keys, () => {
      if (token !== null) waitingRead.current.delete(token)
      setFailure({ code: 'config-write-failed' })
    })
    if (token === null) return
    call().then(
      (outcome) => {
        if (outcome.ok) {
          readEpoch.current += 1
          if (locks.active(token)) waitingRead.current.set(token, readEpoch.current)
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
  }, [locks.active, locks.release, locks.start])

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

function TokenFootprintBar(props: {
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
}): React.ReactElement {
  const t = useT()
  const footprint = estimateTokenFootprint(props.disabledPlugins, props.entries)
  const fillStyle = { '--superworker-token-pct': `${footprint.pct}%` } as React.CSSProperties

  return (
    <div className="superworker-settings-token-sticky">
      <div
        className="superworker-settings-token-bar"
        data-level={String(footprint.level)}
        role="status"
        aria-label={t('settings.token.label')}
      >
        <span className="superworker-settings-token-label">{t('settings.token.label')}</span>
        <div className="superworker-settings-token-track" aria-hidden="true">
          <div className="superworker-settings-token-fill" style={fillStyle} />
          <div className="superworker-settings-token-ticks">
            <span className="superworker-settings-token-tick is-t1" />
            <span className="superworker-settings-token-tick is-t2" />
            <span className="superworker-settings-token-tick is-t3" />
            <span className="superworker-settings-token-tick is-t4" />
          </div>
        </div>
        <span className="superworker-settings-token-level">{t(TOKEN_LEVEL_KEYS[footprint.level])}</span>
      </div>
    </div>
  )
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

function ChevronIcon(): React.ReactElement {
  return (
    <svg
      className="superworker-settings-mod-chevron"
      viewBox="0 0 16 16"
      width="12"
      height="12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 4l4 4-4 4" />
    </svg>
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
  readonly fixedWord?: WordKey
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
        if (typed.length === 0) return false
        if (!/^\d+$/u.test(typed)) return false
        const whole = Number(typed)
        if (!Number.isSafeInteger(whole) || whole < props.min) return false
        const value = String(whole)
        if (value === held) return true
        props.machine.write(props.knob, value)
        return true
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
  readonly disabled?: boolean | undefined
}): React.ReactElement | null {
  const t = useT()
  const entry = props.entry
  if (entry === undefined) return null
  const on = configText(entry) === 'on'
  const label = t(props.label)
  const pending = props.machine.pending.has(`g:${props.knob}`)
  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}${pending ? ' is-pending' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{label}</span>
        <span className="superworker-settings-desc">{t(props.desc)}</span>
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
  readonly canExpand: boolean
  readonly rightControl?: React.ReactNode
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  const [expanded, setExpanded] = React.useState(false)
  const hasCap = props.capability !== undefined
    && (props.capability.tab !== undefined || (props.capability.skills !== undefined && props.capability.skills.length > 0))
  const hasBody = hasCap || props.notice !== undefined || props.children !== undefined
  const isOpen = expanded && props.canExpand && hasBody

  const toggle = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!props.canExpand) return
    const target = event.target as HTMLElement | null
    if (target !== null && target.closest('button, input, select, a, label') !== null) return
    setExpanded((prev) => !prev)
  }

  return (
    <div
      className={`superworker-settings-mod${isOpen ? ' is-open' : ''}${props.gated ? ' is-gated' : ''}`}
      data-module={props.id}
    >
      <div
        className={`superworker-settings-mod-head${props.canExpand ? ' is-clickable' : ''}`}
        onClick={toggle}
      >
        <button
          type="button"
          className="superworker-settings-mod-chevbtn"
          aria-expanded={props.canExpand ? isOpen : undefined}
          aria-label={props.title}
          disabled={!props.canExpand}
          onClick={() => {
            if (props.canExpand) setExpanded((prev) => !prev)
          }}
        >
          {props.canExpand ? <ChevronIcon /> : <span className="superworker-settings-mod-chev-spacer" />}
        </button>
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
        {props.rightControl !== undefined ? <div className="superworker-settings-mod-right">{props.rightControl}</div> : null}
      </div>
      {isOpen ? (
        <div className="superworker-settings-mod-body" id={`superworker-settings-mod-${props.id}`}>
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
        </div>
      ) : null}
    </div>
  )
}

function ModulesTree(props: {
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
  const gateOf = (id: PluggablePluginId): boolean => kitEntry !== undefined && !kitOn && KIT_DEPENDENT_IDS.includes(id)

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
    && props.inboundDoor === PANEL_PREF_DEFAULTS.inboundDoor
    && props.requireExplicitModel === PANEL_PREF_DEFAULTS.requireExplicitModel
    && !anyGlobalEntry

  const issueInstalled = !disabledSet.has('issue')
  const issueGated = gateOf('issue')
  const issuePoolOn = configText(entries['issue_pool']) === 'on'

  const reviewInstalled = !disabledSet.has('review')
  const fileSplitInstalled = !disabledSet.has('file-split')
  const fileSplitGated = gateOf('file-split')
  const fileSplitOn = configText(entries['file_split']) === 'on'

  const testAuditInstalled = !disabledSet.has('test-audit')
  const testAuditGated = gateOf('test-audit')
  const testAuditOn = configText(entries['test_audit']) === 'on'

  const roundsZero = configText(entries['node_review_rounds']) === '0'

  React.useEffect(() => {
    if (!resetStarted || props.resetPending) return
    setResetStarted(false)
    setConfirmReset(false)
  }, [resetStarted, props.resetPending])

  return (
    <div className="superworker-settings-modules">
      <div className="superworker-settings-adv-group">{t('settings.advanced.group.interop')}</div>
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

      <div className="superworker-settings-adv-group">{t('settings.advanced.group.general')}</div>
      <CollapsibleModule
        id="core"
        title={t('settings.core.name')}
        desc={t('settings.core.desc')}
        capability={{ skills: [ROUTE_SKILL, CONDUCT_SKILL] }}
        canExpand
        rightControl={<span className="superworker-settings-tag">{t('settings.core.badge')}</span>}
      >
        <SubPickRow
          knob="answer"
          label="settings.answer.label"
          desc="settings.answer.desc"
          entry={entries['answer']}
          machine={props.machine}
        />
        <SubNumberRow
          knob="node_review_rounds"
          label="config.row.node_review_rounds.name"
          desc="settings.defaults.review-rounds.desc"
          entry={entries['node_review_rounds']}
          machine={props.machine}
          min={0}
          allowUnlimited
          fixedWord="config.count.fixed"
        />
        <SubPickRow
          knob="on_review_limit"
          label="config.row.on_review_limit.name"
          desc="settings.defaults.review-limit.desc"
          entry={entries['on_review_limit']}
          machine={props.machine}
          disabled={roundsZero}
        />
        <SubNumberRow
          knob="max_agents"
          label="config.row.max_agents.name"
          desc="config.row.max_agents.caption"
          entry={entries['max_agents']}
          machine={props.machine}
          min={1}
        />
        <SubNumberRow
          knob="parallel"
          label="config.row.parallel.name"
          desc="config.row.parallel.caption"
          entry={entries['parallel']}
          machine={props.machine}
          min={1}
        />
        <SubPickRow
          knob="when_shelved"
          label="config.row.when_shelved.name"
          desc="config.row.when_shelved.caption"
          entry={entries['when_shelved']}
          machine={props.machine}
        />
        <SubPickRow
          knob="worktree_mode"
          label="config.row.worktree_mode.name"
          desc="config.row.worktree_mode.caption"
          entry={entries['worktree_mode']}
          machine={props.machine}
          allowAutoUnset
        />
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

      <CollapsibleModule
        id="review"
        title={t('settings.plugin.review.name')}
        desc={t('settings.plugin.review.desc')}
        capability={{ skills: ['/sw-review'] }}
        notice={!reviewInstalled ? 'settings.cap.disabled' : undefined}
        canExpand
        rightControl={(
          <SwitchButton
            checked={reviewInstalled}
            label={t('settings.plugin.review.name')}
            pending={props.disabledPluginsPending}
            onClick={() => togglePlugin('review')}
          />
        )}
      >
        <SubSwitchRow
          knob="review_auto"
          label="settings.plugin.review.act.name"
          desc="settings.plugin.review.act.desc"
          entry={entries['review_auto']}
          machine={props.machine}
          disabled={!reviewInstalled}
        />
        <SubNumberRow
          knob="max_review_rounds"
          label="config.row.max_review_rounds.name"
          desc="config.row.max_review_rounds.caption"
          entry={entries['max_review_rounds']}
          machine={props.machine}
          min={1}
          allowUnlimited
          fixedWord="config.count.custom"
          disabled={!reviewInstalled}
        />
      </CollapsibleModule>

      <div className="superworker-settings-adv-group">{t('settings.advanced.group.code')}</div>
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
          <SubPickRow
            knob="test_tier"
            label="config.row.test_tier.name"
            desc="config.row.test_tier.caption"
            entry={entries['test_tier']}
            machine={props.machine}
            disabled={!kitOn}
          />
          <SubSwitchRow
            knob="doc_sync"
            label="config.row.doc_sync.name"
            desc="config.row.doc_sync.caption"
            entry={entries['doc_sync']}
            machine={props.machine}
            disabled={!kitOn}
          />
        </CollapsibleModule>
      ) : null}

      <CollapsibleModule
        id="issue"
        title={t('settings.plugin.issue.name')}
        desc={t('settings.plugin.issue.desc')}
        capability={{ tab: 'view.issue', skills: ['/sw-issue-scan', '/sw-issue-discuss', '/sw-issue-repair'] }}
        notice={issueGated ? 'settings.cap.gated' : !issueInstalled ? 'settings.cap.disabled' : undefined}
        gated={issueGated}
        canExpand
        rightControl={(
          <SwitchButton
            checked={issueInstalled}
            label={t('settings.plugin.issue.name')}
            disabled={issueGated}
            pending={props.disabledPluginsPending}
            onClick={() => togglePlugin('issue')}
          />
        )}
      >
        <SubSwitchRow
          knob="issue_pool"
          label="settings.plugin.issue.act.name"
          desc="settings.plugin.issue.act.desc"
          entry={entries['issue_pool']}
          machine={props.machine}
          disabled={issueGated || !issueInstalled}
        />
        <SubNumberRow
          knob="issue_pool_weight_limit"
          label="config.row.issue_pool_weight_limit.name"
          desc="config.row.issue_pool_weight_limit.caption"
          entry={entries['issue_pool_weight_limit']}
          machine={props.machine}
          min={1}
          disabled={issueGated || !issueInstalled || !issuePoolOn}
        />
      </CollapsibleModule>

      <CollapsibleModule
        id="test-audit"
        title={t('settings.plugin.test-audit.name')}
        desc={t('settings.plugin.test-audit.desc')}
        capability={{ skills: ['/sw-test-audit'] }}
        notice={testAuditGated ? 'settings.cap.gated' : !testAuditInstalled ? 'settings.cap.disabled' : undefined}
        tag="updated"
        gated={testAuditGated}
        canExpand
        rightControl={(
          <SwitchButton
            checked={testAuditInstalled}
            label={t('settings.plugin.test-audit.name')}
            disabled={testAuditGated}
            pending={props.disabledPluginsPending}
            onClick={() => togglePlugin('test-audit')}
          />
        )}
      >
        <SubSwitchRow
          knob="test_audit"
          label="settings.plugin.test-audit.act.name"
          desc="settings.plugin.test-audit.act.desc"
          entry={entries['test_audit']}
          machine={props.machine}
          disabled={testAuditGated || !testAuditInstalled}
        />
        <SubNumberRow
          knob="test_seconds_limit"
          label="config.row.test_seconds_limit.name"
          desc="config.row.test_seconds_limit.caption"
          entry={entries['test_seconds_limit']}
          machine={props.machine}
          min={1}
          disabled={testAuditGated || !testAuditInstalled || !testAuditOn}
        />
        <SubPickRow
          knob="test_audit_delete"
          label="config.row.test_audit_delete.name"
          desc="config.row.test_audit_delete.caption"
          entry={entries['test_audit_delete']}
          machine={props.machine}
          disabled={testAuditGated || !testAuditInstalled || !testAuditOn}
        />
        <SubSwitchRow
          knob="test_audit_split"
          label="config.row.test_audit_split.name"
          desc="config.row.test_audit_split.caption"
          entry={entries['test_audit_split']}
          machine={props.machine}
          disabled={testAuditGated || !testAuditInstalled || !testAuditOn}
        />
      </CollapsibleModule>

      <CollapsibleModule
        id="file-split"
        title={t('settings.plugin.file-split.name')}
        desc={t('settings.plugin.file-split.desc')}
        capability={{ skills: ['/sw-split'] }}
        notice={fileSplitGated ? 'settings.cap.gated' : !fileSplitInstalled ? 'settings.cap.disabled' : undefined}
        gated={fileSplitGated}
        canExpand
        rightControl={(
          <SwitchButton
            checked={fileSplitInstalled}
            label={t('settings.plugin.file-split.name')}
            disabled={fileSplitGated}
            pending={props.disabledPluginsPending}
            onClick={() => togglePlugin('file-split')}
          />
        )}
      >
        <SubSwitchRow
          knob="file_split"
          label="settings.plugin.file-split.act.name"
          desc="settings.plugin.file-split.act.desc"
          entry={entries['file_split']}
          machine={props.machine}
          disabled={fileSplitGated || !fileSplitInstalled}
        />
        <SubNumberRow
          knob="split_line_threshold"
          label="config.row.split_line_threshold.name"
          desc="config.row.split_line_threshold.caption"
          entry={entries['split_line_threshold']}
          machine={props.machine}
          min={1}
          disabled={fileSplitGated || !fileSplitInstalled || !fileSplitOn}
        />
      </CollapsibleModule>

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
      let registration: unknown = null
      const contribute = (): void => {
        if (registration !== null) return
        try {
          registration = slots.inject?.(SECTION_SLOT, () => slots.register?.({
            name: SECTION_SLOT,
            id: SETTINGS_NAMESPACE,
            order: SECTION_ORDER,
            locale: LOCALE_NS,
            label: () => localeOf(locale).t(SECTION_WORD),
            inject: () => ({ source: store, locale, port, includeUpdateSettings: true }),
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
    store.settle()
    if (!servesForm) {
      injectAt(ctx, ['configForms'], 'the settings form arrived after the round', (later) => {
        serveOn(later, () => takeForm(later), 'dsh-superworker: settings form, late')
      })
    }
  })
}
