/**
 * The settings page's machine layer: this machine's own global config, read and written through the
 * tool, drawn as the guarded mode bar over collapsible module cards.
 *
 * The layer's write road is the shared config loop (`config-write-loop.ts`) wearing a failure line
 * of its own: a refused write names its code on that line, a landed one takes the word back, and the
 * lock's timeout reports there too — the note-line discipline the panel keeps is not this page's,
 * because this page is drawn in DSH's settings tree where no note line hangs.
 *
 * The row drawings share one shell (`SubRow`): the knob's label over its sentence, grayed under the
 * dependency the card states and busy under a pending write. What differs per row is the control
 * side alone — a switch, a pick, a stepped count — and the row tables (`CORE_KNOB_ROWS`,
 * `KIT_KNOB_ROWS`, `CONFIG_PLUGINS`) decide which of them a knob wears.
 */
import * as React from 'react'
import { CONDUCT_SKILL, ROUTE_SKILL } from '../shared/constants.ts'
import { MAP_STYLE_MODES, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS, UPDATE_CHANNELS } from '../seams/prefs.ts'
import type { MapStyle, PluggablePluginId, UpdateChannel } from '../seams/prefs.ts'
import { currentSessionOf } from '../shared/sessions-view.ts'
import { bridgedSessions, subscribeBridgedSessions } from '../seams/session-bridge.ts'
import type { PanelPort } from '../seams/data.ts'
import type { ConfigEntry, SuperworkerConfigReading } from '../../host/project-config.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import { CONFIG_PLUGINS, CORE_KNOB_ROWS, configText, findPickerModel, KNOWN_CONFIG_ROWS, KIT_DEPENDENT_IDS, KIT_KNOB_ROWS, LOCAL_HOST, localizedConfigOption, pickerGroupsOf, PLAIN_NUM_KEYS, routeOfHost, rowCapabilityNote, selectionOfHost, sourceOfHost, withRouteOfHost } from '../shared/config-rows.ts'
import type { ConfigPlugin, SettingsKnobRow } from '../shared/config-rows.ts'
import type { PanelHost } from './notice.tsx'
import { FaultGlyph } from '../shared/marks.tsx'
import type { Failure, Outcome } from '../shared/failure.ts'
import type { Load as LoadOf } from '../shared/outcome.ts'
import { useT } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import { failureWord } from '../shared/words.ts'
import { GLOBAL_PRESET_KEYS, PresetPicker, presetSwitchHasCost } from './preset-picker.tsx'
import { comparisonBasisOf, type PresetName, type PresetPreview } from '../shared/preset-state.ts'
import { TOKEN_FACTOR_KEYS, TOKEN_LEVEL_KEYS, estimateTokenFootprint, type TokenFactor } from '../shared/token-footprint.ts'
import { ChevronMark, CollapseCard, CommitNumberInput, CountModeInput, wholeCountCommit } from '../shared/widgets.tsx'
import { useConfigWriteLoop, type LoopNotes } from '../shared/config-write-loop.ts'
import { ModelPicker } from '../shared/model-picker.tsx'
import type { SettingsPrefField } from './settings-prefs.tsx'
import { ModelRosterCard } from './roster-card.tsx'

export type MachineFailedAction = 'preset' | 'write' | 'reset' | null

export interface MachineLayer {
  readonly sessionId: string
  readonly connected: boolean
  readonly load: LoadOf<SuperworkerConfigReading> | null
  readonly failure: Failure | null
  readonly failedAction: MachineFailedAction
  /** Keys with a global config write still waiting for its read-back. */
  readonly pending: ReadonlySet<string>
  write(key: string, value: string): void
  /** `host` names one entry of a host-keyed knob (a model route); absent takes the whole cell off. */
  unset(key: string, host?: string): void
  applyPreset(preset: 'code' | 'general'): void
  resetAll(): void
  refresh(): void
}

export function useMachineLayer(port: PanelPort | undefined): MachineLayer {
  const sessionSnapshot = React.useSyncExternalStore(
    subscribeBridgedSessions,
    bridgedSessions,
    bridgedSessions,
  )
  const sessionId = currentSessionOf(sessionSnapshot) ?? ''
  const connected = port !== undefined && port.source !== 'none'
  const [load, setLoad] = React.useState<LoadOf<SuperworkerConfigReading> | null>(null)
  const [failure, setFailure] = React.useState<Failure | null>(null)
  const [failedAction, setFailedAction] = React.useState<MachineFailedAction>(null)
  const lastActionRef = React.useRef<MachineFailedAction>(null)
  const [tick, setTick] = React.useState(0)
  /* The machine page's words are this failure line, not the panel's note line: a write's word lands
   * here, a silent success takes it back, and the reads say nothing — a refused reading is already
   * the load's own word, drawn where the reading is. */
  const machineNotes = React.useMemo<LoopNotes>(() => ({
    write: (left) => {
      if (left === null || left.kind !== 'failure') {
        setFailure(null)
        setFailedAction(null)
        return
      }
      setFailure({ code: left.failure.code ?? 'tool-refused', ...(left.failure.detail !== undefined ? { detail: left.failure.detail } : {}) })
      setFailedAction(lastActionRef.current)
    },
    readRefused: () => undefined,
    readLanded: () => undefined,
  }), [])
  /* This surface has one scope: its writes and its confirming reads share the empty prefix, which
   * is the loop's scope key here. */
  const loop = useConfigWriteLoop(machineNotes)

  React.useEffect(() => {
    if (!connected) return undefined
    return loop.read(
      () => port.readGlobalConfig(sessionId, ''),
      setLoad,
      '',
    )
  }, [port, connected, sessionId, tick, loop.read])

  const run = React.useCallback((action: Exclude<MachineFailedAction, null>, keys: readonly string[], call: () => Promise<Outcome>): void => {
    lastActionRef.current = action
    loop.send(call, keys, { prefix: '', after: () => setTick((round) => round + 1) })
  }, [loop.send])

  return {
    sessionId,
    connected,
    load,
    failure,
    failedAction,
    pending: loop.pending,
    write: (key: string, value: string) => {
      if (port === undefined || !connected) return
      run('write', [`g:${key}`], () => port.setGlobalConfig(sessionId, '', key, value))
    },
    unset: (key: string, host?: string) => {
      if (port === undefined || !connected) return
      run('write', [`g:${key}`], () => port.unsetGlobalConfig(sessionId, '', key, host))
    },
    applyPreset: (preset: 'code' | 'general') => {
      if (port === undefined || !connected) return
      run('preset', ['action:preset', ...GLOBAL_PRESET_KEYS.map((key) => `g:${key}`)], () => port.applyGlobalPreset(sessionId, '', preset))
    },
    resetAll: () => {
      if (port === undefined || !connected) return
      const keys = ['action:reset', 'g:starter_preset', ...Object.keys(load?.phase === 'ok' && load.reading.ok ? load.reading.entries : {}).map((key) => `g:${key}`)]
      run('reset', keys, () => port.resetGlobalConfig(sessionId, ''))
    },
    refresh: () => {
      if (port === undefined || !connected) return
      setTick((round) => round + 1)
    },
  }
}

function MeterChevronMark(): React.ReactElement {
  return (
    <svg className="superworker-settings-token-chev" viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 5.25 7 8.75l3.5-3.5" />
    </svg>
  )
}

function MeterArrowMark(): React.ReactElement {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 7h9M8 3.5 11.5 7 8 10.5" />
    </svg>
  )
}

function factorTextOf(
  t: (key: WordKey, vars?: Record<string, string | number>) => string,
  factor: TokenFactor,
): string {
  if (factor.id === 'rounds') {
    const raw = factor.rawValue ?? ''
    const display = raw === 'unlimited' ? t('config.unlimited') : raw === '0' ? t('config.count.pass') : raw
    return t(TOKEN_FACTOR_KEYS.rounds, { value: display })
  }
  return t(TOKEN_FACTOR_KEYS[factor.id])
}

function RelativeUsageMeter(props: {
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly preview: PresetPreview | null
}): React.ReactElement {
  const t = useT()
  const [expanded, setExpanded] = React.useState(false)
  const active = React.useMemo(
    () => estimateTokenFootprint(props.disabledPlugins, props.entries),
    [props.disabledPlugins, props.entries],
  )
  const next = React.useMemo(
    () => (props.preview === null ? null : estimateTokenFootprint(props.disabledPlugins, props.preview.projectedEntries)),
    [props.disabledPlugins, props.preview],
  )
  const shown = next ?? active
  const fillStyle = { '--superworker-token-pct': `${shown.pct}%` } as React.CSSProperties

  return (
    <div className="superworker-settings-meter-block">
      <button
        type="button"
        className="superworker-settings-token-bar"
        data-level={String(shown.level)}
        aria-expanded={expanded}
        aria-controls="superworker-settings-token-notes"
        aria-label={t('settings.token.label')}
        onClick={() => setExpanded((open) => !open)}
      >
        <span className="superworker-settings-token-label">{t('settings.token.label')}</span>
        <span className="superworker-settings-token-track" aria-hidden="true">
          <span className="superworker-settings-token-fill" style={fillStyle} />
          <span className="superworker-settings-token-ticks">
            <span className="superworker-settings-token-tick is-t1" />
            <span className="superworker-settings-token-tick is-t2" />
            <span className="superworker-settings-token-tick is-t3" />
            <span className="superworker-settings-token-tick is-t4" />
          </span>
        </span>
        <span className="superworker-settings-token-value" role="status">
          {next !== null && next.level !== active.level ? (
            <>
              <span className="superworker-settings-token-prev">{t(TOKEN_LEVEL_KEYS[active.level])}</span>
              <MeterArrowMark />
            </>
          ) : null}
          <span className="superworker-settings-token-level">{t(TOKEN_LEVEL_KEYS[shown.level])}</span>
        </span>
        <MeterChevronMark />
      </button>
      {expanded ? (
        <div className="superworker-settings-token-notes" id="superworker-settings-token-notes">
          <p className="superworker-settings-token-explain">
            {next !== null
              ? t('settings.token.explain.preview')
              : shown.partial
                ? t('settings.token.explain.limited')
                : t('settings.token.explain.active')}
          </p>
          {shown.parts.length > 0 ? (
            <div className="superworker-settings-token-factors">
              {shown.parts.map((factor) => (
                <span key={factor.id} className="superworker-settings-token-factor">
                  {factorTextOf(t, factor)}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function PresetModeBar(props: {
  readonly machine: MachineLayer
  readonly disabledPlugins?: readonly PluggablePluginId[] | undefined
  readonly host?: PanelHost | undefined
}): React.ReactElement {
  const t = useT()
  const landed = props.machine.load?.phase === 'ok' ? props.machine.load.reading : null
  const presetMode = landed !== null && landed.ok ? landed.presetMode ?? null : undefined
  const [rememberedBasis, setRememberedBasis] = React.useState<PresetName | null>(null)
  const localHost = props.host ?? LOCAL_HOST

  React.useEffect(() => {
    if (presetMode === 'code' || presetMode === 'general') {
      setRememberedBasis(presetMode)
    }
  }, [presetMode])

  const basis = comparisonBasisOf(landed, rememberedBasis)
  const presetError = props.machine.failedAction === 'preset' && props.machine.failure !== null
    ? `${t('settings.preset.error')} (${failureWord(t, props.machine.failure)})`
    : undefined

  if (!props.machine.connected) {
    return (
      <div className="superworker-settings-mode-block">
        <div className="superworker-settings-row superworker-settings-mode-head">
          <div className="superworker-settings-text">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
            <span className="superworker-settings-desc">{t('settings.preset.desc')}</span>
          </div>
        </div>
        <p className="superworker-settings-msg" role="status">{t('settings.answer.no-session')}</p>
      </div>
    )
  }

  if (props.machine.load?.phase === 'failed') {
    return (
      <div className="superworker-settings-mode-block">
        <div className="superworker-settings-row superworker-settings-mode-head">
          <div className="superworker-settings-text">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
            <span className="superworker-settings-desc">{t('settings.preset.desc')}</span>
          </div>
        </div>
        <div className="superworker-settings-load-error" role="alert">
          <span className="superworker-settings-msg">{failureWord(t, props.machine.load.failure)}</span>
          <button type="button" className="superworker-settings-reset" onClick={() => props.machine.refresh()}>
            {t('settings.action.retry')}
          </button>
        </div>
      </div>
    )
  }

  if (landed === null) {
    return (
      <div className="superworker-settings-mode-block">
        <div className="superworker-settings-row superworker-settings-mode-head">
          <div className="superworker-settings-text">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
            <span className="superworker-settings-desc">{t('settings.preset.desc')}</span>
          </div>
        </div>
      </div>
    )
  }

  if (!landed.ok) {
    return (
      <div className="superworker-settings-mode-block">
        <div className="superworker-settings-row superworker-settings-mode-head">
          <div className="superworker-settings-text">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
            <span className="superworker-settings-desc">{t('settings.preset.desc')}</span>
          </div>
        </div>
        <div className="superworker-settings-load-error" role="alert">
          <span className="superworker-settings-msg">{failureWord(t, landed.refusal ?? { code: 'config-unreadable' })}</span>
          <button type="button" className="superworker-settings-reset" onClick={() => props.machine.refresh()}>
            {t('settings.action.retry')}
          </button>
        </div>
      </div>
    )
  }

  const disabledPlugins = props.disabledPlugins ?? []
  const handleRevertKey = (key: string, target: string | null, controlled: boolean): void => {
    if (controlled) {
      if (target === null) props.machine.unset(key)
      else props.machine.write(key, target)
      return
    }
    if (key === 'model') {
      props.machine.unset('model', localHost)
      return
    }
    props.machine.unset(key)
  }

  return (
    <div className="superworker-settings-mode-block">
      <PresetPicker
        variant="settings"
        presetMode={presetMode}
        hasCost={presetSwitchHasCost(landed)}
        pending={props.machine.pending.has('action:preset')}
        entries={landed.entries}
        basis={basis}
        host={localHost}
        errorText={presetError}
        onApply={(preset) => props.machine.applyPreset(preset)}
        onRevertKey={handleRevertKey}
        renderMeter={(preview) => (
          <RelativeUsageMeter
            disabledPlugins={disabledPlugins}
            entries={landed.entries}
            preview={preview}
          />
        )}
      />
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

/**
 * The one row shell every machine knob wears: the knob's label over its one sentence, grayed under
 * the dependency the card states and busy under a pending write. The control side is the caller's —
 * the three kinds below differ in their control alone.
 */
function SubRow(props: {
  readonly label: string
  readonly desc: string
  /** The sentence's id, when a control names it its description (`aria-describedby`). */
  readonly descId?: string | undefined
  readonly pending: boolean
  readonly disabled?: boolean | undefined
  /** A capability note under the sentence, when the row has one to say. */
  readonly hint?: React.ReactNode
  readonly control: React.ReactNode
}): React.ReactElement {
  return (
    <div className={`superworker-settings-sub-row${props.disabled ? ' is-disabled' : ''}${props.pending ? ' is-pending' : ''}`}>
      <div className="superworker-settings-text">
        <span className="superworker-settings-sub-label">{props.label}</span>
        <span className="superworker-settings-desc" id={props.descId}>{props.desc}</span>
        {props.hint}
      </div>
      {props.control}
    </div>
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
    <SubRow
      label={t(props.label)}
      desc={t(props.desc)}
      pending={pending}
      disabled={props.disabled}
      control={(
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
      )}
    />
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
    <SubRow
      label={t(props.label)}
      desc={t(props.desc)}
      descId={`superworker-settings-num-${props.knob}`}
      pending={pending}
      disabled={props.disabled}
      control={<fieldset className="superworker-settings-gate" disabled={props.disabled}>{control}</fieldset>}
    />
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
    <SubRow
      label={label}
      desc={t(props.desc)}
      pending={pending}
      disabled={props.disabled}
      hint={capabilityNote === undefined ? undefined : (
        <span className="superworker-settings-row-hint" data-capability-note={props.knob}>
          <FaultGlyph stroke={1.3} size={12} />
          <span>{t(capabilityNote)}</span>
        </span>
      )}
      control={(
        <SwitchButton
          checked={on}
          label={label}
          disabled={props.disabled}
          pending={pending}
          onClick={() => props.machine.write(props.knob, on ? 'off' : 'on')}
        />
      )}
    />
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

export function ModulesTree(props: {
  readonly port?: PanelPort | undefined
  readonly host?: PanelHost | undefined
  /** The seat reads only: the display preferences stay; the machine layer's groups stand down. */
  readonly readonly?: boolean | undefined
  /** The live catalogue the machine's model row offers: the reading's own routes, or none while it is unread. */
  readonly routes: readonly ModelRoute[]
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
  readonly write: (field: SettingsPrefField, value: unknown) => boolean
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

  // Codex starts with all bundled plugins available. Its launcher owns the inbound door.
  const hasDoorSettings = props.host !== 'codex'
  const factory = props.host === 'codex' ? [] : PANEL_PREF_DEFAULTS.disabledPlugins
  const pluginsAtFactory = factory.length === disabledSet.size && factory.every((id) => disabledSet.has(id))
  const anyGlobalEntry = Object.values(entries).some((entry) => entry.layer === 'global')
  const atFactory = pluginsAtFactory
    && props.mapStyle === PANEL_PREF_DEFAULTS.mapStyle
    && (!hasDoorSettings || (props.inboundDoor === PANEL_PREF_DEFAULTS.inboundDoor
      && props.requireExplicitModel === PANEL_PREF_DEFAULTS.requireExplicitModel))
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

      {props.readonly === true ? null : (
      <CollapsibleGroup id="interop" title={t('settings.advanced.group.interop')}>
        {hasDoorSettings && <CollapsibleModule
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
        </CollapsibleModule>}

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
      )}

      {props.readonly === true ? null : (
      <>
      <CollapsibleGroup id="general" title={t('settings.advanced.group.general')}>
        <CollapsibleModule
          id="core"
          title={t('settings.core.name')}
          desc={t('settings.core.desc')}
          capability={{ skills: [ROUTE_SKILL, CONDUCT_SKILL] }}
          canExpand
          rightControl={<span className="superworker-settings-tag">{t('settings.core.badge')}</span>}
        >
          <MachineModelRow
            entry={entries['model']}
            routes={props.routes}
            host={props.host ?? LOCAL_HOST}
            pending={props.machine.pending.has('g:model')}
            write={(value) => (value === null ? props.machine.unset('model', props.host ?? LOCAL_HOST) : props.machine.write('model', value))}
          />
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
      </>
      )}

      {props.machine.failure === null || props.machine.failedAction === 'preset' ? null : (
        <p className="superworker-settings-msg" role="status">
          {failureWord(t, props.machine.failure)}
        </p>
      )}

      {props.readonly === true ? null : (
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
      )}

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
                if (hasDoorSettings) {
                  props.write(PANEL_PREF_FIELDS.inboundDoor, PANEL_PREF_DEFAULTS.inboundDoor)
                  props.write(PANEL_PREF_FIELDS.requireExplicitModel, PANEL_PREF_DEFAULTS.requireExplicitModel)
                }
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

/**
 * The machine layer's one model row: this machine's default model and thinking effort, written
 * as this panel host's entry on the global layer — a host-keyed cell like every other model row,
 * read through the same picker, with "follow the host's own default" as the unset state's word
 * and the reset that takes the entry off the machine layer.
 */
function MachineModelRow(props: {
  readonly entry: ConfigEntry | undefined
  readonly routes: readonly ModelRoute[]
  readonly host: PanelHost
  readonly pending: boolean
  readonly write: (value: string | null) => void
}): React.ReactElement | null {
  const t = useT()
  const entry = props.entry
  if (entry === undefined) return null
  /* The follow press is this host's road off the layer: the question is per host, like every model
   * row's — the cell may hold another harness's machine default while stating nothing about this
   * one, and a follow state there takes nothing off. */
  const overridden = sourceOfHost(entry, props.host, props.host) === 'global'
  const selection = React.useMemo(() => selectionOfHost(entry, props.host, props.host), [entry, props.host])
  const dropped = React.useMemo(() => {
    if (props.routes.length === 0 || selection === null) return false
    return findPickerModel(pickerGroupsOf(props.routes), selection.model) === null
  }, [props.routes, selection])
  const catalogless = props.routes.length === 0
  /* The trigger names the row's own sentence, as the config page's pickers do. */
  const descId = 'superworker-settings-model-desc'
  const hint = dropped ? (
    <span className="superworker-settings-row-hint" data-model-hint="dropped">
      <FaultGlyph stroke={1.3} size={12} />
      <span>{t('settings.model.dropped')}</span>
    </span>
  ) : catalogless ? (
    <span className="superworker-settings-row-hint is-quiet" data-model-hint="catalogless">
      <span>{t('settings.model.catalogless')}</span>
    </span>
  ) : undefined
  return (
    <SubRow
      label={t('settings.model.name')}
      desc={t('settings.model.desc')}
      descId={descId}
      pending={props.pending}
      hint={hint}
      control={props.routes.length > 0 ? (
        <ModelPicker
          label={t('settings.model.name')}
          describedBy={descId}
          rowKey="model"
          idBase="superworker-settings-model"
          entry={entry}
          routes={props.routes}
          host={props.host}
          localHost={props.host}
          scope="project"
          pending={props.pending}
          overridden={overridden}
          write={(_key, value) => props.write(value)}
          emptyWord="config.model.follow-host"
        />
      ) : (
        <MachineModelText
          label={t('settings.model.name')}
          describedBy={descId}
          entry={entry}
          host={props.host}
          pending={props.pending}
          overridden={overridden}
          write={props.write}
        />
      )}
    />
  )
}

/** Fallback editor when the model catalog is empty so the machine default remains editable. */
function MachineModelText(props: {
  readonly label: string
  readonly describedBy: string
  readonly entry: ConfigEntry
  readonly host: PanelHost
  readonly pending: boolean
  readonly overridden: boolean
  readonly write: (value: string | null) => void
}): React.ReactElement {
  const held = routeOfHost(props.entry, props.host, props.host)
  const [draft, setDraft] = React.useState<string | null>(null)
  const draftRef = React.useRef<string | null>(null)
  const composingRef = React.useRef(false)
  React.useEffect(() => {
    draftRef.current = null
    setDraft(null)
  }, [held])
  const commit = (): void => {
    const current = draftRef.current
    draftRef.current = null
    setDraft(null)
    if (props.pending || current === null) return
    const next = current.trim()
    if (next === held) return
    if (next.length === 0) {
      if (props.overridden) props.write(null)
      return
    }
    props.write(withRouteOfHost(props.host, next))
  }
  return (
    <input
      type="text"
      className="superworker-settings-model-input"
      aria-label={props.label}
      aria-describedby={props.describedBy}
      aria-disabled={props.pending ? true : undefined}
      aria-busy={props.pending ? true : undefined}
      value={draft ?? held}
      placeholder={props.host}
      onCompositionStart={() => { composingRef.current = true }}
      onCompositionEnd={() => { composingRef.current = false }}
      onChange={(event) => {
        draftRef.current = event.target.value
        setDraft(event.target.value)
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        commit()
      }}
    />
  )
}
