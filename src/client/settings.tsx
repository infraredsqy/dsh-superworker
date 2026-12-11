/**
 * The panel's own section inside DSH's settings: one navigation row plus the page it opens.
 *
 * This section lives in DSH's own settings panel, not in the same tree as the main panel, so it
 * cannot wear the sheets scoped to the panel's page root — it has a sheet of its own
 * (`styles/settings-section.css`), built and handed to this slot beside the product, class names
 * all use the `superworker-settings-` prefix, and colors use only DSH's theme tokens.
 */
import * as React from 'react'
import settingsSheet from 'virtual:superworker-settings-section'
import { DEFAULT_SOURCE, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS } from './prefs.ts'
import type { PluggablePluginId, PrefField, PrefsForm, PrefsSource, PrefsStore } from './prefs.ts'
import type { PanelPort } from './data.ts'
import { currentSessionOf } from './sessions-view.ts'
import { bridgedSessions } from './session-bridge.ts'
import type { ConfigEntry, SuperworkerConfigReading } from '../host/project-config.ts'
import { KIT_DEPENDENT_IDS, UNLIMITED_VALUE } from './config-rows.ts'
import { failureOf } from './failure.ts'
import type { Failure } from './failure.ts'
import type { Load as LoadOf } from './outcome.ts'
import { serviceAt } from './data.ts'
import { injectAt, report, serveOn, type SlotsService } from './context.ts'
import { localeOf, LOCALE_NS, LocaleProvider, useT, type LocaleSource, type Translate } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { failureWord } from './words.ts'
import { SETTINGS_STYLE_ID, dropStyleTag, ensureStyleTag } from './style-tags.ts'
import { CommitNumberInput } from './widgets.tsx'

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
}

function localizedOption(t: Translate, knob: string, option: string): string {
  const map: Readonly<Record<string, Readonly<Record<string, WordKey>>>> = {
    answer: {
      plain: 'config.option.answer.plain',
      technical: 'config.option.answer.technical',
    },
    on_review_limit: {
      stop: 'config.option.on_review_limit.stop',
      continue: 'config.option.on_review_limit.continue',
    },
    test_tier: {
      full: 'config.option.test_tier.full',
      minimal: 'config.option.test_tier.minimal',
    },
    worktree_mode: {
      off: 'config.option.worktree_mode.off',
      fork: 'config.option.worktree_mode.fork',
      reuse: 'config.option.worktree_mode.reuse',
    },
    when_shelved: {
      stop: 'config.option.when_shelved.stop',
      continue: 'config.option.when_shelved.continue',
    },
    test_audit_delete: {
      conservative: 'config.option.test_audit_delete.conservative',
      strict: 'config.option.test_audit_delete.strict',
    },
  }
  const key = map[knob]?.[option]
  return key === undefined ? option : t(key)
}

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

  const machine = useMachineLayer(props.port)
  const machineEntries = machine.load?.phase === 'ok' && machine.load.reading.ok
    ? machine.load.reading.entries
    : {}

  return (
    <div className="superworker-settings-page">
      <PresetModeBar
        machine={machine}
        machineEntries={machineEntries}
        disabledPlugins={prefs.disabledPlugins}
      />
      <ModulesTree
        disabledPlugins={prefs.disabledPlugins}
        machine={machine}
        machineEntries={machineEntries}
        write={write}
      />
      {snapshot.status === 'unavailable'
        ? (
          <p className="superworker-settings-msg">
            {t('settings.unavailable', { ns: SETTINGS_NAMESPACE })}
          </p>
        )
        : null}
      {snapshot.refused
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
  write(key: string, value: string): void
  unset(key: string): void
  applyPreset(preset: 'code' | 'general'): void
  resetAll(): void
  refresh(): void
}

function useMachineLayer(port: PanelPort | undefined): MachineLayer {
  const sessionId = currentSessionOf(bridgedSessions()) ?? ''
  const connected = port !== undefined && port.source !== 'none'
  const [load, setLoad] = React.useState<LoadOf<SuperworkerConfigReading> | null>(null)
  const [failure, setFailure] = React.useState<Failure | null>(null)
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

  const settleWrite = React.useCallback((promise: Promise<{ ok: boolean; code?: string; detail?: string }>) => {
    promise.then(
      (outcome) => {
        setFailure(outcome.ok ? null : { code: (outcome.code ?? 'tool-refused') as Failure['code'], ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}) })
        setTick((round) => round + 1)
      },
      (error: unknown) => {
        setFailure(failureOf(error))
        setTick((round) => round + 1)
      },
    )
  }, [])

  return {
    sessionId,
    connected,
    load,
    failure,
    write: (key: string, value: string) => {
      if (port === undefined || !connected) return
      settleWrite(port.setGlobalConfig(sessionId, '', key, value))
    },
    unset: (key: string) => {
      if (port === undefined || !connected) return
      settleWrite(port.unsetGlobalConfig(sessionId, '', key))
    },
    applyPreset: (preset: 'code' | 'general') => {
      if (port === undefined || !connected) return
      settleWrite(port.applyGlobalPreset(sessionId, '', preset))
    },
    resetAll: () => {
      if (port === undefined || !connected) return
      settleWrite(port.resetGlobalConfig(sessionId, ''))
    },
    refresh: () => {
      if (port === undefined || !connected) return
      setTick((round) => round + 1)
    },
  }
}

type DerivedMode = 'code' | 'general' | 'custom'

function deriveGlobalMode(
  entries: Readonly<Record<string, ConfigEntry>>,
  disabledPlugins: readonly PluggablePluginId[],
): DerivedMode {
  const reviewInstalled = !disabledPlugins.includes('review')
  const code = entries['code']?.value
  const rounds = entries['node_review_rounds']?.value
  const answer = entries['answer']?.value
  const worktree = entries['worktree_mode']
  const reviewAuto = entries['review_auto']?.value

  const matchesCode = code === 'on'
    && rounds === 'unlimited'
    && answer === 'technical'
    && worktree?.layer !== 'global'
    && (!reviewInstalled || reviewAuto === 'on')
  if (matchesCode) return 'code'

  const matchesGeneral = code === 'off'
    && rounds === '0'
    && answer === 'plain'
    && (worktree?.value === 'off' || worktree?.layer !== 'global')
    && (!reviewInstalled || reviewAuto === 'off')
  if (matchesGeneral) return 'general'

  return 'custom'
}

function PresetModeBar(props: {
  readonly machine: MachineLayer
  readonly machineEntries: Readonly<Record<string, ConfigEntry>>
  readonly disabledPlugins: readonly PluggablePluginId[]
}): React.ReactElement {
  const t = useT()
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [pendingPreset, setPendingPreset] = React.useState<'code' | 'general' | null>(null)
  const menuRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!menuOpen) return undefined
    const onDocClick = (event: MouseEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('click', onDocClick)
    return () => document.removeEventListener('click', onDocClick)
  }, [menuOpen])

  const landed = props.machine.load?.phase === 'ok' ? props.machine.load.reading : null
  const ready = props.machine.connected && landed !== null && landed.ok
  const mode: DerivedMode = ready ? deriveGlobalMode(props.machineEntries, props.disabledPlugins) : 'general'
  const statusLabel = mode === 'code'
    ? t('common.preset.code')
    : mode === 'general'
      ? t('common.preset.general')
      : t('settings.preset.custom')

  return (
    <div className="superworker-settings-mode-block">
      <div className="superworker-settings-row">
        <div className="superworker-settings-text">
          <div className="superworker-settings-title-line">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
          </div>
          <span className="superworker-settings-desc">{t('settings.preset.desc')}</span>
        </div>
        {!props.machine.connected
          ? <p className="superworker-settings-msg">{t('settings.answer.no-session')}</p>
          : props.machine.load?.phase === 'failed'
            ? <p className="superworker-settings-msg">{failureWord(t, props.machine.load.failure)}</p>
            : landed !== null && !landed.ok
              ? <p className="superworker-settings-msg">{failureWord(t, landed.refusal ?? { code: 'config-unreadable' })}</p>
              : (
                <div className="superworker-settings-mode-ctrl" ref={menuRef}>
                  <span className={`superworker-settings-mode-pill${mode === 'custom' ? ' is-custom' : ''}`}>
                    {statusLabel}
                  </span>
                  <button
                    type="button"
                    className="superworker-settings-reset"
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    onClick={() => setMenuOpen((open) => !open)}
                  >
                    {t('settings.preset.switch')} ▾
                  </button>
                  {menuOpen ? (
                    <div className="superworker-settings-preset-menu" role="group" aria-label={t('settings.preset.menu.aria')}>
                      {(['code', 'general'] as const).map((candidate) => (
                        <button
                          key={candidate}
                          type="button"
                          className={`superworker-settings-preset-opt${mode === candidate ? ' is-active' : ''}`}
                          onClick={() => {
                            setMenuOpen(false)
                            if (mode === candidate) {
                              setPendingPreset(null)
                              return
                            }
                            setPendingPreset(candidate)
                          }}
                        >
                          <span className="superworker-settings-preset-opt-title">{t(`common.preset.${candidate}`)}</span>
                          <span className="superworker-settings-preset-opt-desc">{t(`settings.preset.option.${candidate}.desc`)}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
      </div>
      {pendingPreset !== null ? (
        <div className="superworker-settings-confirm-bar" role="region" aria-live="polite">
          <span className="superworker-settings-confirm-text">
            {t('settings.preset.confirm.text', { preset: t(`common.preset.${pendingPreset}`) })}
          </span>
          <div className="superworker-settings-confirm-actions">
            <button
              type="button"
              className="superworker-settings-reset"
              onClick={() => setPendingPreset(null)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="superworker-settings-btn-primary"
              onClick={() => {
                const chosen = pendingPreset
                setPendingPreset(null)
                props.machine.applyPreset(chosen)
              }}
            >
              {t('settings.preset.confirm.apply')}
            </button>
          </div>
        </div>
      ) : null}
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
  readonly onClick: () => void
}): React.ReactElement {
  return (
    <button
      type="button"
      className="superworker-settings-switch"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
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
  const selectValue = isUnsetAuto ? '' : entry.value

  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{t(props.label)}</span>
        <span className="superworker-settings-desc">{t(props.desc)}</span>
      </div>
      <span className="superworker-settings-pick">
        <select
          aria-label={t(props.label)}
          disabled={props.disabled}
          value={selectValue}
          onChange={(event) => {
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
            <option key={option} value={option}>{localizedOption(t, props.knob, option)}</option>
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
  readonly disabled?: boolean | undefined
}): React.ReactElement | null {
  const t = useT()
  const entry = props.entry
  if (entry === undefined) return null
  const held = entry.value
  const unlimited = props.allowUnlimited === true && held === UNLIMITED_VALUE
  const numeric = held.length > 0 && Number.isFinite(Number(held))

  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{t(props.label)}</span>
        <span className="superworker-settings-desc" id={`superworker-settings-num-${props.knob}`}>{t(props.desc)}</span>
      </div>
      <fieldset className="superworker-settings-gate" disabled={props.disabled}>
        <CommitNumberInput
          held={held}
          unset={!numeric}
          min={props.min}
          placeholder={unlimited ? t('config.unlimited') : undefined}
          label={t(props.label)}
          describedBy={`superworker-settings-num-${props.knob}`}
          className="superworker-settings-numin"
          onCommit={(typed) => {
            if (typed.length === 0) {
              if (props.allowUnlimited === true) {
                if (!unlimited) props.machine.write(props.knob, UNLIMITED_VALUE)
                return true
              }
              return false
            }
            if (!/^\d+$/u.test(typed)) return false
            const whole = Number(typed)
            if (!Number.isSafeInteger(whole) || whole < props.min) return false
            const value = String(whole)
            if (value === held) return true
            props.machine.write(props.knob, value)
            return true
          }}
        />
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
  const on = entry.value === 'on'
  const label = t(props.label)
  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{label}</span>
        <span className="superworker-settings-desc">{t(props.desc)}</span>
      </div>
      <SwitchButton
        checked={on}
        label={label}
        disabled={props.disabled}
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
  readonly experimental?: boolean | undefined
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
            {props.experimental === true
              ? <span className="superworker-settings-plugin-tag">{t('settings.plugin.experimental')}</span>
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
  readonly machine: MachineLayer
  readonly machineEntries: Readonly<Record<string, ConfigEntry>>
  readonly write: (field: PrefField, value: unknown) => void
}): React.ReactElement {
  const t = useT()
  const [confirmReset, setConfirmReset] = React.useState(false)
  const disabledSet = React.useMemo(() => new Set<PluggablePluginId>(props.disabledPlugins), [props.disabledPlugins])
  const entries = props.machineEntries

  const kitEntry = entries['code']
  const kitOn = kitEntry === undefined || kitEntry.value === 'on'
  const gateOf = (id: PluggablePluginId): boolean => kitEntry !== undefined && !kitOn && KIT_DEPENDENT_IDS.includes(id)

  const togglePlugin = (id: PluggablePluginId): void => {
    const next = new Set(disabledSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    props.write(
      PANEL_PREF_FIELDS.disabledPlugins,
      PLUGGABLE_PLUGIN_IDS.filter((candidate) => next.has(candidate)),
    )
    props.machine.refresh()
  }

  const factory = PANEL_PREF_DEFAULTS.disabledPlugins
  const pluginsAtFactory = factory.length === disabledSet.size && factory.every((id) => disabledSet.has(id))
  const anyGlobalEntry = Object.values(entries).some((entry) => entry.layer === 'global')
  const atFactory = pluginsAtFactory && !anyGlobalEntry

  const issueInstalled = !disabledSet.has('issue')
  const issueGated = gateOf('issue')
  const issuePoolOn = entries['issue_pool']?.value === 'on'

  const reviewInstalled = !disabledSet.has('review')
  const fileSplitInstalled = !disabledSet.has('file-split')
  const fileSplitGated = gateOf('file-split')
  const fileSplitOn = entries['file_split']?.value === 'on'

  const testAuditInstalled = !disabledSet.has('test-audit')
  const testAuditGated = gateOf('test-audit')
  const testAuditOn = entries['test_audit']?.value === 'on'

  const roundsZero = entries['node_review_rounds']?.value === '0'

  return (
    <div className="superworker-settings-modules">
      <div className="superworker-settings-adv-group">{t('settings.advanced.group.core')}</div>
      <CollapsibleModule
        id="core"
        title={t('settings.core.name')}
        desc={t('settings.core.desc')}
        capability={{ skills: ['/sw-route', '/sw-conduct'] }}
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

      <div className="superworker-settings-adv-group">{t('settings.advanced.group.workspace')}</div>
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
            onClick={() => togglePlugin('spark')}
          />
        )}
      />

      <div className="superworker-settings-adv-group">{t('settings.advanced.group.hooks')}</div>
      <CollapsibleModule
        id="review"
        title={t('settings.plugin.review.name')}
        desc={t('settings.plugin.review.desc')}
        capability={{ skills: ['/sw-review'] }}
        notice={!reviewInstalled ? 'settings.cap.disabled' : undefined}
        experimental
        canExpand
        rightControl={(
          <SwitchButton
            checked={reviewInstalled}
            label={t('settings.plugin.review.name')}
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
          min={0}
          allowUnlimited
          disabled={!reviewInstalled}
        />
      </CollapsibleModule>

      <CollapsibleModule
        id="file-split"
        title={t('settings.plugin.file-split.name')}
        desc={t('settings.plugin.file-split.desc')}
        capability={{ skills: ['/sw-split'] }}
        notice={fileSplitGated ? 'settings.cap.gated' : !fileSplitInstalled ? 'settings.cap.disabled' : undefined}
        experimental
        gated={fileSplitGated}
        canExpand
        rightControl={(
          <SwitchButton
            checked={fileSplitInstalled}
            label={t('settings.plugin.file-split.name')}
            disabled={fileSplitGated}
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

      <CollapsibleModule
        id="test-audit"
        title={t('settings.plugin.test-audit.name')}
        desc={t('settings.plugin.test-audit.desc')}
        capability={{ skills: ['/sw-test-audit'] }}
        notice={testAuditGated ? 'settings.cap.gated' : !testAuditInstalled ? 'settings.cap.disabled' : undefined}
        gated={testAuditGated}
        canExpand
        rightControl={(
          <SwitchButton
            checked={testAuditInstalled}
            label={t('settings.plugin.test-audit.name')}
            disabled={testAuditGated}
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

      {props.machine.failure === null ? null : (
        <p className="superworker-settings-msg" role="status">
          {failureWord(t, props.machine.failure)}
        </p>
      )}

      <div className="superworker-settings-adv-footer">
        <span className="superworker-settings-adv-note">{t('settings.advanced.footer')}</span>
        <button
          type="button"
          className="superworker-settings-reset"
          disabled={atFactory}
          onClick={() => setConfirmReset((open) => !open)}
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
              onClick={() => setConfirmReset(false)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="superworker-settings-btn-primary"
              onClick={() => {
                setConfirmReset(false)
                props.write(PANEL_PREF_FIELDS.disabledPlugins, [...factory])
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
    store.settle()
    if (!servesForm) {
      injectAt(ctx, ['configForms'], 'the settings form arrived after the round', (later) => {
        serveOn(later, () => takeForm(later), 'dsh-superworker: settings form, late')
      })
    }
  })
}
