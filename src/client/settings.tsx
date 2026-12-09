/**
 * The panel's own section inside DSH's settings: one navigation row plus the page it opens.
 *
 * This section lives in DSH's own settings panel, not in the same tree as the main panel, so it
 * cannot wear the sheets scoped to the panel's page root — it has a sheet of its own
 * (`styles/settings-section.css`), built and handed to this slot beside the product, class names
 * all use the `superworker-settings-` prefix, and colors use only DSH's theme tokens. The page holds
 * the one switch that has no control on the panel itself -- the injection of the instructions in
 * force -- and the knobs that travel with the person rather than with a workspace: the terminology
 * level, the starter preset new workspaces begin with, and — folded, with the plugin switches —
 * the machine defaults of the per-node review, the code kit's own switch, and the dependency state
 * of the plugins that hang under it: while the kit switch reads off, those plugins' rows stand
 * grayed — installed or not — under a word that says what they wait for. Those read and write through the port, the one
 * road the engine answers settings verbs on, and they borrow the current session's workspace for
 * it. It reads the same settings form as the panel, so flipping the injection switch changes that
 * injection on the spot. A pane's own filter (which history a list page puts back) is the pane's
 * band's business and takes no row here.
 */
import * as React from 'react'
import settingsSheet from 'virtual:superworker-settings-section'
import { DEFAULT_SOURCE, PANEL_PREF_DEFAULTS, PANEL_PREF_FIELDS, PLUGGABLE_PLUGIN_IDS } from './prefs.ts'
import type { PluggablePluginId, PrefField, PrefsForm, PrefsSource, PrefsStore } from './prefs.ts'
import type { PanelPort } from './data.ts'
import { currentSessionOf } from './sessions-view.ts'
import { bridgedSessions } from './session-bridge.ts'
import type { ConfigEntry, SuperworkerConfigReading } from '../host/project-config.ts'
import { dependencyGateOf, KIT_DEPENDENT_IDS, PLUGIN_SWITCH_KEYS, UNLIMITED_VALUE } from './config-rows.ts'
import { failureOf } from './failure.ts'
import type { Failure } from './failure.ts'
import type { Load as LoadOf } from './outcome.ts'
import { serviceAt } from './data.ts'
import { injectAt, report, serveOn, type SlotsService } from './context.ts'
import { localeOf, LOCALE_NS, LocaleProvider, useT, type LocaleSource } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { failureWord, presetNameWord } from './words.ts'
import { SETTINGS_STYLE_ID, dropStyleTag, ensureStyleTag } from './style-tags.ts'
import { CommitNumberInput } from './widgets.tsx'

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
  /**
   * The id the description line carries, when a control states it as its description
   * (`aria-describedby`): an id that names nothing would leave the box described by silence.
   */
  readonly descId?: string | undefined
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
        <span className="superworker-settings-desc" id={props.descId}>{props.desc}</span>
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
  /* One machine-layer read for the whole page: the rows that live on that layer are read together,
   * because the plugins one of them talks about are the plugins the form above decides — two reads
   * would let the plugin list and its own action switch disagree within one frame. The kit switch's
   * word on that same reading is what grays the dependent plugins' rows below. */
  const machine = useMachineLayer(props.port)
  const machineEntries = machine.load?.phase === 'ok' && machine.load.reading.ok
    ? machine.load.reading.entries
    : {}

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
      <MachinePickRow
        knob="starter_preset"
        label="settings.preset.label"
        desc="settings.preset.desc"
        machine={machine}
        nameOf={(value) => presetNameWord(t, value)}
      />
      <MachinePickRow knob="answer" label="settings.answer.label" desc="settings.answer.desc" machine={machine} />
      <AdvancedSection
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
 * The machine layer as this page reads it: one `config list --global` for every row that shows a
 * value from that layer, the one way to ask for it again, and the one way to write it.
 *
 * The read is skipped when the panel has no port to ask through, and a failure is a reading of its
 * own rather than a missing one — a row drawn over values nobody could read is the case this shape
 * exists to prevent.
 *
 * The session the read borrows is resolved here, once: the settings page is drawn in DSH's own tree
 * and holds no seat of its own, so it asks the bridge which session the panel was opened for. That
 * session's workspace is what the engine answers settings verbs on; with no session bridged the
 * rows say so instead of drawing controls that would stand dead.
 *
 * A write is followed by a re-read and never drawn optimistically, and its refusal is kept beside
 * the reading: a control that snapped back with nothing said is the one thing a settings row must
 * not do.
 */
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
  return {
    sessionId,
    connected,
    load,
    failure,
    write: (key: string, value: string) => {
      if (port === undefined || !connected) return
      port.setGlobalConfig(sessionId, '', key, value).then(
        (outcome) => {
          setFailure(outcome.ok ? null : { code: outcome.code, ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}) })
          setTick((round) => round + 1)
        },
        (error: unknown) => {
          setFailure(failureOf(error))
          setTick((round) => round + 1)
        },
      )
    },
    /* No write of its own — just the re-read: an installation toggle changes which knobs the engine
     * prints on this layer (a plugin that is not loaded prints none), so the rows are re-asked right
     * after one, and the drawer never reasons over a reading the switches just left behind. */
    refresh: () => {
      if (port === undefined || !connected) return
      setTick((round) => round + 1)
    },
  }
}

/** What the page's one machine-layer read is worth to a row: the reading, the refusal beside it, and the two ways to move it. */
interface MachineLayer {
  /** The session whose workspace the engine answers settings verbs on; empty when none is bridged. */
  readonly sessionId: string
  /** Whether there is a port to ask at all: a row with no channel says so rather than drawing a dead control. */
  readonly connected: boolean
  /** The read: still loading, arrived, or refused. `null` while the port is not connected at all. */
  readonly load: LoadOf<SuperworkerConfigReading> | null
  /** What the last write said when it did not land; `null` when the last one did. */
  readonly failure: Failure | null
  /** Write one knob onto the machine layer, then read it back. */
  write(key: string, value: string): void
  /** Read the machine layer again, without writing: the reading follows a change made outside it. */
  refresh(): void
}

/**
 * A machine-layer row whose value is a word out of a declaration: the knob the row is named by, its
 * candidates read off the reading, and — when the caller hands one in — the reader's word for each
 * candidate value. It draws only what the one machine-layer read can answer: no port, a read still
 * on its way, or a refusal each stand as their own sentence instead of a control that would stand
 * there dead, and a knob the reading does not hold draws no row at all. No optimistic updates, the
 * write is followed by a re-read.
 */
function MachinePickRow(props: {
  /** The machine-layer knob the row reads and writes. */
  readonly knob: string
  readonly label: WordKey
  readonly desc: WordKey
  readonly machine: MachineLayer
  /** The reader's word for a candidate value; absent, the value itself is the label. */
  readonly nameOf?: (value: string) => string
}): React.ReactElement | null {
  const t = useT()
  const machine = props.machine
  const landed = machine.load?.phase === 'ok' ? machine.load.reading : null
  const entry = landed !== null && landed.ok ? landed.entries[props.knob] : undefined
  /* A read that landed and does not hold the knob draws no row: nothing is drawn for what does not
   * exist. A read that did not land — no session, a refusal, a failed call — still draws the row,
   * so the page says what stood in the way instead of going quiet about one of its rows. */
  if (entry === undefined && landed !== null && landed.ok) return null
  const candidates = entry?.options ?? []
  const nameOf = props.nameOf ?? ((value: string) => value)

  const control = !machine.connected
    ? <p className="superworker-settings-msg">{t('settings.answer.no-session')}</p>
    : machine.load?.phase === 'failed'
      ? <p className="superworker-settings-msg">{failureWord(t, machine.load.failure)}</p>
      : landed !== null && !landed.ok
        ? <p className="superworker-settings-msg">{failureWord(t, landed.refusal ?? { code: 'config-unreadable' })}</p>
        : (
          <span className="superworker-settings-pick">
            <select
              aria-label={t(props.label)}
              value={entry?.value ?? ''}
              onChange={(event) => {
                machine.write(props.knob, event.target.value)
              }}
            >
              {entry?.value.length === 0 ? <option value="" hidden /> : null}
              {candidates.map((option) => <option key={option} value={option}>{nameOf(option)}</option>)}
              {/* A value the declaration does not name still shows: the record is the truth, not the table. */}
              {entry !== undefined && entry.value.length > 0 && !candidates.includes(entry.value)
                ? <option value={entry.value}>{entry.value}</option>
                : null}
            </select>
          </span>
        )
  return <Row label={t(props.label)} desc={t(props.desc)} control={control} />
}

/**
 * A machine-layer row whose value is a count with an unbounded state: the per-node review round cap,
 * whose empty box is the engine's own word for "no bound" and whose typed value is a whole number.
 * The same three stands as the picker above, and a knob the reading does not hold draws no row.
 */
function MachineNumberRow(props: {
  readonly knob: string
  readonly label: WordKey
  readonly desc: WordKey
  readonly machine: MachineLayer
}): React.ReactElement | null {
  const t = useT()
  const machine = props.machine
  const landed = machine.load?.phase === 'ok' ? machine.load.reading : null
  const entry = landed !== null && landed.ok ? landed.entries[props.knob] : undefined
  /* The same stand as the picker above: an absent knob on a landed read draws no row; a read that
   * did not land still says what stood in the way. */
  if (entry === undefined && landed !== null && landed.ok) return null
  const held = entry?.value ?? ''
  const unlimited = held === UNLIMITED_VALUE
  const numeric = held.length > 0 && Number.isFinite(Number(held))

  const control = !machine.connected
    ? <p className="superworker-settings-msg">{t('settings.answer.no-session')}</p>
    : machine.load?.phase === 'failed'
      ? <p className="superworker-settings-msg">{failureWord(t, machine.load.failure)}</p>
      : landed !== null && !landed.ok
        ? <p className="superworker-settings-msg">{failureWord(t, landed.refusal ?? { code: 'config-unreadable' })}</p>
        : (
          <CommitNumberInput
            held={held}
            unset={!numeric}
            min={0}
            placeholder={unlimited ? t('config.unlimited') : undefined}
            label={t(props.label)}
            describedBy={`superworker-settings-num-${props.knob}`}
            /* The section's own box: this sheet is the one source of its face (the page root that
             * states the shared box does not load here), so the class is this page's own word. */
            className="superworker-settings-numin"
            onCommit={(typed) => {
              if (typed.length === 0) {
                if (unlimited) return true
                machine.write(props.knob, UNLIMITED_VALUE)
                return true
              }
              if (!/^\d+$/u.test(typed)) return false
              const whole = Number(typed)
              if (!Number.isSafeInteger(whole)) return false
              const value = String(whole)
              if (value === held) return true
              machine.write(props.knob, value)
              return true
            }}
          />
        )
  return (
    <Row
      label={t(props.label)}
      desc={t(props.desc)}
      descId={`superworker-settings-num-${props.knob}`}
      control={control}
    />
  )
}

/**
 * The code kit's own switch on the machine layer: the row the dependent plugins' grayed state
 * reads, and the one switch that is not an installation toggle — the kit always ships, and this is
 * whether work runs as code work. A reading that holds no kit knob predates the kit, and draws no
 * row.
 */
function MachineSwitchRow(props: {
  readonly knob: string
  /** The record's own word for the knob, worn beside the name the way every settings row states its key. */
  readonly id: string
  readonly label: WordKey
  readonly desc: WordKey
  readonly machine: MachineLayer
}): React.ReactElement | null {
  const t = useT()
  const machine = props.machine
  const entry = machine.load?.phase === 'ok' && machine.load.reading.ok
    ? machine.load.reading.entries[props.knob]
    : undefined
  if (entry === undefined) return null
  const on = entry.value === 'on'
  const label = t(props.label)
  return (
    <div className="superworker-settings-plugin-row">
      <div className="superworker-settings-text">
        <div className="superworker-settings-plugin-meta">
          <span className="superworker-settings-label">{label}</span>
          <span className="superworker-settings-plugin-id">{props.id}</span>
        </div>
        <span className="superworker-settings-desc">{t(props.desc)}</span>
      </div>
      <button
        type="button"
        className="superworker-settings-switch"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => machine.write(props.knob, on ? 'off' : 'on')}
      >
        <span className="superworker-settings-swthumb" />
      </button>
    </div>
  )
}

/**
 * The action switch a plugin carries beside its installation switch: the knob its declaration
 * enables, and the two lines that say what it does.
 *
 * Only a plugin that both keeps records and inserts into the graph states one. A pure inspection
 * plugin acts the moment it is installed — its installation switch *is* its action switch — and a
 * plugin with no timing at all has no action to switch. Stating the cell per plugin, on the row that
 * draws it, keeps those three shapes from being flattened into one vocabulary nothing really has.
 */
interface PluginAction {
  /** The knob the plugin's own declaration enables (`enable_knob`); read and written on the machine layer. */
  readonly knob: string
  readonly name: WordKey
  readonly desc: WordKey
  /* A `switch` cell in the declaration: the two words are the engine's, so they are not repeated here. */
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
  /* The action this plugin can also take, when installing it does not already give that action. */
  readonly act?: PluginAction
}

const WORKSPACE_PLUGINS: readonly PluginItemSpec[] = [
  {
    id: 'issue',
    name: 'settings.plugin.issue.name',
    desc: 'settings.plugin.issue.desc',
    scope: 'settings.plugin.issue.scope',
    /* The one hybrid: the pool is a record surface with a page of its own, and the same plugin
     * inserts a maintenance node when that pool grows too heavy. Keeping the pool and acting on it
     * are two answers, so they are two switches. */
    act: {
      knob: 'issue_pool',
      name: 'settings.plugin.issue.act.name',
      desc: 'settings.plugin.issue.act.desc',
    },
  },
  { id: 'instruction', name: 'settings.plugin.instruction.name', desc: 'settings.plugin.instruction.desc', scope: 'settings.plugin.instruction.scope' },
  { id: 'spark', name: 'settings.plugin.spark.name', desc: 'settings.plugin.spark.desc', scope: 'settings.plugin.spark.scope' },
]

const HOOK_PLUGINS: readonly PluginItemSpec[] = [
  { id: 'review', name: 'settings.plugin.review.name', desc: 'settings.plugin.review.desc', scope: 'settings.plugin.review.scope', experimental: true },
  { id: 'file-split', name: 'settings.plugin.file-split.name', desc: 'settings.plugin.file-split.desc', scope: 'settings.plugin.file-split.scope', experimental: true },
  { id: 'test-audit', name: 'settings.plugin.test-audit.name', desc: 'settings.plugin.test-audit.desc', scope: 'settings.plugin.test-audit.scope' },
]

/**
 * One installed plugin: the switch that puts it in or takes it out, and — under it — the action
 * switch, when installing the plugin did not already give that action.
 *
 * The action row stands only while the plugin is installed *and* the machine-layer reading still
 * states its knob. Both halves are asked: an installation just switched off is not read any more, so
 * the engine prints no such knob, while the reading in hand is still the one taken a moment before
 * it was switched.
 *
 * A plugin whose parent kit is not in force stands grayed under the dependency word: the engine's
 * own gate keeps it silent, so its installation switch stands dead rather than promising an effect
 * it cannot have.
 */
function PluginToggleRow(props: {
  readonly item: PluginItemSpec
  readonly enabled: boolean
  /** The parent kit is off: the row grays, and its switches stand dead until the kit is back on. */
  readonly gated?: boolean | undefined
  readonly onToggle: (id: PluggablePluginId) => void
  readonly machine: MachineLayer
}): React.ReactElement {
  const t = useT()
  const name = t(props.item.name)
  const act = props.item.act
  const gated = props.gated === true
  const actEntry = act === undefined || !props.enabled ? undefined : actionEntryOf(props.machine, act.knob)
  return (
    <div className={`superworker-settings-plugin-group${gated ? ' is-gated' : ''}`}>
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
            {gated ? <span className="superworker-settings-tag">{t('settings.plugin.needs-kit')}</span> : null}
          </div>
          <span className="superworker-settings-desc">{t(props.item.desc)}</span>
        </div>
        <button
          type="button"
          className="superworker-settings-switch"
          role="switch"
          aria-checked={props.enabled}
          aria-label={name}
          disabled={gated}
          onClick={() => props.onToggle(props.item.id)}
        >
          <span className="superworker-settings-swthumb" />
        </button>
      </div>
      {act === undefined || actEntry === undefined ? null : (
        <ActionRow act={act} entry={actEntry} machine={props.machine} gated={gated} />
      )}
    </div>
  )
}

/**
 * The knob one action switch shows, or `undefined` when the machine layer prints no such key.
 *
 * Absent means the plugin is not installed (the scan drops the whole folder, so its knobs leave the
 * reading with it), or the reading itself did not arrive. Either way there is no value to stand a
 * switch over, and one is not invented.
 */
function actionEntryOf(machine: MachineLayer, knob: string): ConfigEntry | undefined {
  const reading = machine.load?.phase === 'ok' && machine.load.reading.ok ? machine.load.reading : null
  return reading?.entries[knob]
}

/**
 * The action sub-row: the plugin's own switch, drawn under the installation row it belongs to and
 * indented to say so. It names its own key the way the panel's settings rows do, so the record's
 * word and the reader's word stand together — the value it edits is this machine's, which the row
 * says rather than leaving the reader to guess which of the two switches the workspace owns.
 */
function ActionRow(props: {
  readonly act: PluginAction
  readonly entry: ConfigEntry
  readonly machine: MachineLayer
  /** The parent kit is off: the action stands dead with the installation switch above it. */
  readonly gated?: boolean | undefined
}): React.ReactElement {
  const t = useT()
  const on = props.entry.value === 'on'
  const label = t(props.act.name)
  const gated = props.gated === true
  return (
    <div className="superworker-settings-plugin-row is-action">
      <div className="superworker-settings-text">
        <div className="superworker-settings-plugin-meta">
          <span className="superworker-settings-label">{label}</span>
          <span className="superworker-settings-plugin-id">{props.act.knob}</span>
        </div>
        <span className="superworker-settings-desc">{t(props.act.desc)}</span>
      </div>
      <button
        type="button"
        className="superworker-settings-switch"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={gated}
        onClick={() => props.machine.write(props.act.knob, on ? 'off' : 'on')}
      >
        <span className="superworker-settings-swthumb" />
      </button>
    </div>
  )
}

/**
 * Collapsible advanced section: the machine defaults of the per-node review, the code kit's own
 * switch, and the per-plugin enable/disable toggles for the six pluggable modules — the three that
 * hang under the kit standing grayed while the kit switch reads off.
 * Collapsed by default so the top-level settings page stays clean; expands in place without shifting chrome.
 */
function AdvancedSection(props: {
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly machine: MachineLayer
  /** The machine-layer reading's own entries: where the kit switch's word and each gate come from. */
  readonly machineEntries: Readonly<Record<string, ConfigEntry>>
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
  /* The per-node review defaults, and the kit's own switch: each drawn only when the machine-layer
   * reading holds its knob — a reading that predates them draws neither group. */
  const reviewDefaults = props.machineEntries['node_review_rounds'] !== undefined
    || props.machineEntries['on_review_limit'] !== undefined
  const kitPresent = props.machineEntries['code'] !== undefined
  /* Which plugins hang under the kit: the gate each one's own declaration states, read off the
   * machine layer the same way the panel's configuration page reads it — plus the kit's own switch,
   * which holds the door on every child it declares whether or not that child is loaded (a plugin
   * that is not installed prints no knob of its own, so its declaration's `requires` cell cannot
   * speak for it; the kit switch is the only witness left). A reading that prints no kit switch
   * predates the kit, and gates nothing. */
  const gateOf = (id: PluggablePluginId): boolean => {
    const kit = props.machineEntries['code']
    if (kit !== undefined && kit.value !== 'on' && KIT_DEPENDENT_IDS.includes(id)) return true
    const keys = PLUGIN_SWITCH_KEYS[id]
    if (keys === undefined) return false
    for (const key of keys) {
      const entry = props.machineEntries[key]
      if (entry === undefined) continue
      return dependencyGateOf(key, entry, props.machineEntries) !== undefined
    }
    return false
  }

  const togglePlugin = (id: PluggablePluginId): void => {
    const next = new Set(disabledSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    props.write(
      PANEL_PREF_FIELDS.disabledPlugins,
      PLUGGABLE_PLUGIN_IDS.filter((candidate) => next.has(candidate)),
    )
    /* The install change is live on the machine layer the moment the engine is asked again: the
     * knobs an install adds (or takes away) are what the action rows and the gates below read. */
    props.machine.refresh()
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
          {reviewDefaults ? (
            <React.Fragment>
              <div className="superworker-settings-adv-group">{t('settings.defaults.label')}</div>
              <MachineNumberRow
                knob="node_review_rounds"
                label="config.row.node_review_rounds.name"
                desc="settings.defaults.review-rounds.desc"
                machine={props.machine}
              />
              <MachinePickRow
                knob="on_review_limit"
                label="config.row.on_review_limit.name"
                desc="settings.defaults.review-limit.desc"
                machine={props.machine}
              />
            </React.Fragment>
          ) : null}
          {kitPresent ? (
            <React.Fragment>
              <div className="superworker-settings-adv-group">{t('settings.advanced.group.kit')}</div>
              <MachineSwitchRow
                knob="code"
                id="code"
                label="settings.plugin.code.name"
                desc="settings.plugin.code.desc"
                machine={props.machine}
              />
            </React.Fragment>
          ) : null}
          <div className="superworker-settings-adv-group">{t('settings.advanced.group.workspace')}</div>
          {WORKSPACE_PLUGINS.map((item) => (
            <PluginToggleRow
              key={item.id}
              item={item}
              enabled={!disabledSet.has(item.id)}
              gated={gateOf(item.id)}
              onToggle={togglePlugin}
              machine={props.machine}
            />
          ))}
          <div className="superworker-settings-adv-group">{t('settings.advanced.group.hooks')}</div>
          {HOOK_PLUGINS.map((item) => (
            <PluginToggleRow
              key={item.id}
              item={item}
              enabled={!disabledSet.has(item.id)}
              gated={gateOf(item.id)}
              onToggle={togglePlugin}
              machine={props.machine}
            />
          ))}
          {/* A write that did not land says so here, under the switches that made it: the control
              has already snapped back to the reading, and the reason is the one thing it cannot say. */}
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