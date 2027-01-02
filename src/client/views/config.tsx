/**
 * The sixth pane of the main panel: this workspace's own project settings and the chain one line
 * can see. The page reads the record's readings through the shared row model and grows with them:
 * a project/line scope switch in the band, the project's work-mode panel (two presets, relative
 * usage, preview and adjustments), a searchable line picker, the line's node locator, and the
 * detailed settings as collapsible groups with search and a custom-only filter.
 *
 * Nothing is optimistic: every control shows the latest read-back reading, a refused write keeps
 * its typed value in the row with discard / retry beside it, and pending locks sweep the row's
 * keys so a second commit mid-flight is ignored. Targets keep their own search, folds and preview
 * state, and a failed draft survives switching target and returning. The project page applies a
 * preset only through writes the engine really accepts on the project layer; the line page has no
 * preset write, only the relative-usage readout.
 */
import * as React from 'react'
import type { ConfigEntry, SuperworkerConfigReading } from '../../host/project-config.ts'
import type { PluginEventRecord } from '../../host/contract.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import { CONFIG_WIDTH_DEFAULT, CONFIG_WIDTH_MAX, CONFIG_WIDTH_MIN } from '../../host/settings-fields.ts'
import type { CycleState } from '../../model/contract.ts'
import {
  configPageOf,
  KNOWN_CONFIG_ROWS,
  LOCAL_HOST,
  localizedConfigOption,
  modelHostOf,
  rowWords,
  type ConfigGroupId,
  type ConfigPage,
  type ConfigRow,
  type ConfigScope,
} from '../shared/config-rows.ts'
import {
  projectComparisonBasisOf,
  projectPresetAdjustmentsOf,
  projectPresetModeOf,
  projectPresetPlanOf,
  type ProjectPresetAdjustments,
  type ProjectPresetPlan,
} from '../shared/config-rows/preset.ts'
import { PRESET_CONTROLLED_KEYS, type PresetName } from '../shared/preset-state.ts'
import {
  configLockKey,
  configLockPrefix,
  ConfigGroups,
  rowValueText,
  type RowFailure,
  type RowWiring,
  type Write,
} from '../shared/config-form.tsx'
import type { PanelPort } from '../seams/data.ts'
import { failureOf } from '../shared/failure.ts'
import type { Outcome } from '../shared/failure.ts'
import { useT } from '../seams/locale.ts'
import { lineHover, lineName } from '../shared/nodes.ts'
import type { PanelHost } from './notice.tsx'
import type { Load as LoadOf, Note } from '../shared/outcome.ts'
import { SettingsSection } from './settings.tsx'
import type { PrefsSource } from '../seams/prefs.ts'
import { clampConfigWidth, type PluggablePluginId } from '../seams/prefs.ts'
import { ALL_SCOPE_WORDS, LINE_STATE_WORDS, presetStandingWords } from '../shared/words.ts'
import { ChevronMark, Grip, PaneFrame, Seg } from '../shared/widgets.tsx'
import { useConfigWriteLoop, useNoteLineNotes } from '../shared/config-write-loop.ts'
import { estimateTokenFootprint, TOKEN_FACTOR_KEYS, TOKEN_LEVEL_KEYS, type TokenFactor } from '../shared/token-footprint.ts'

/** The two project/line scopes, in the order the band offers them. */
const PROJECT_SCOPES: readonly Exclude<ConfigScope, 'node'>[] = ['project', 'line']

type ConfigPaneScope = 'global' | 'project' | 'line'

/** How far one keyboard step of the column's edge travels, and the big one under Shift. */
const CFG_WIDTH_STEP = 24
const CFG_WIDTH_BIG = 48

const PRESET_CARD_NAMES: Readonly<Record<PresetName, 'common.preset.code' | 'common.preset.general'>> = {
  code: 'common.preset.code',
  general: 'common.preset.general',
}

interface WriteTarget {
  readonly scope: ConfigScope
  readonly line: string | null
}

type Load = LoadOf<SuperworkerConfigReading>

export interface ConfigNodeRef {
  readonly id: string
  readonly title?: string
  readonly owners: readonly string[]
}

export interface ConfigPaneProps {
  readonly port: PanelPort
  /** Empty when the workspace was selected outside a chat. */
  readonly sessionId: string
  /** Which workspace to read and write: the root picked at the top of the panel; an empty string means this session's own. */
  readonly workspaceRoot: string
  /** This workspace has a current `.superworker/` record directory, so its project settings can be read and written. */
  readonly initialized: boolean
  /** Whether this pane is visible right now: the read happens only on the pass it becomes visible. */
  readonly active: boolean
  /** The record's lines: candidates for the line picker, running > waiting > paused > newest winning the default. A line's title rides along. */
  readonly cycles: readonly { readonly id: string; readonly title?: string; readonly state: CycleState }[]
  readonly disabledPlugins?: readonly PluggablePluginId[] | undefined
  /** The note line at the bottom of the panel: what this pane has to say. */
  readonly onNote: React.Dispatch<React.SetStateAction<Note | null>>
  /** The column's width in px: where the reader last dragged its edge, read from the document. */
  readonly width: number
  /** The width while the edge is under the pointer: the column follows it live. */
  readonly onWidth: (px: number) => void
  /** The width the reader settled on: the one value that is written back to the document. */
  readonly onWidthCommit: (px: number) => void
  /** Standalone / non-DSH hosts: expose the machine-global SettingsSection as a top-level scope. */
  readonly includeGlobal?: boolean | undefined
  /** Host preferences source passed to SettingsSection when `includeGlobal` is enabled. */
  readonly prefs?: PrefsSource | undefined
  /** Which host desktop app runs this panel (`'dsh'` by default); drives the local `model` row. */
  readonly host?: PanelHost | undefined
  /** The seat reads only: the business scopes (project and line) stand down; the global view stays only with `includeGlobal`. */
  readonly readonly?: boolean | undefined
  /**
   * The record on screen is a stale snapshot: the business scopes still read and browse, and send
   * no write; the host's own global settings keep their existing road.
   */
  readonly snapshot?: boolean | undefined
  /** Nodes carrying a non-empty `.superworker/nodes/<id>/config.json` override file. */
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  /** Lightweight node references for the single-pipeline node locator. */
  readonly nodes?: readonly ConfigNodeRef[] | undefined
  /** Jump to the map, select the given node, and open its right-side Inspector. */
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}

/** One target's own view state: search, custom filter, folds, adjustments, usage notes and preview. */
interface TargetViewState {
  readonly q: string
  readonly onlyCustom: boolean
  readonly folds: Readonly<Record<string, boolean>>
  readonly showDiff: boolean
  readonly meterOpen: boolean
}

const EMPTY_VIEW: TargetViewState = { q: '', onlyCustom: false, folds: {}, showDiff: false, meterOpen: false }

export function ConfigPane(props: ConfigPaneProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, initialized, active, cycles, disabledPlugins = [], width, onWidth, onWidthCommit, includeGlobal = false } = props
  const panelHost: PanelHost = props.host ?? LOCAL_HOST
  const readonlySeat = props.readonly === true
  const snapshotLocked = props.snapshot === true
  const t = useT()
  const [scope, setScope] = React.useState<ConfigPaneScope>(includeGlobal && !initialized ? 'global' : 'project')
  const [picked, setPicked] = React.useState<string | null>(null)
  /* A line with work in hand wins the default; an idle line beats an archived one; only an
   * all-archived record falls back to its last archived line. A missing pick never squats. */
  const line = picked !== null && cycles.some((one) => one.id === picked)
    ? picked
    : (
      cycles.find((one) => one.state === 'running')
      ?? cycles.find((one) => one.state === 'waiting')
      ?? cycles.find((one) => one.state === 'paused')
      ?? [...cycles].reverse().find((one) => one.state !== 'archived')
      ?? cycles[cycles.length - 1]
    )?.id ?? null
  const enabledScopes: readonly ConfigPaneScope[] = readonlySeat
    ? (includeGlobal ? ['global'] : [])
    : includeGlobal
    ? (initialized
      ? (cycles.length > 0 ? ['global', ...PROJECT_SCOPES] : ['global', 'project'])
      : ['global'])
    : (cycles.length > 0 ? PROJECT_SCOPES : ['project'])
  const displayedScopes: readonly ConfigPaneScope[] = readonlySeat
    ? enabledScopes
    : includeGlobal
    ? ['global', ...PROJECT_SCOPES]
    : enabledScopes
  const scopeNow: ConfigPaneScope = enabledScopes.includes(scope) ? scope : enabledScopes[0] ?? 'project'
  const projectScope: ConfigScope = scopeNow === 'line' ? 'line' : 'project'
  const { load, lineLoad, revision, pendingKeys, send, writeProject, writeLine, writeProjectPreset, failures: allFailures } = useConfigLoadsWithWrite({
    port,
    sessionId,
    workspaceRoot,
    initialized,
    active,
    readonly: readonlySeat,
    locked: snapshotLocked,
    scope: scopeNow,
    line,
    onNote: props.onNote,
  })

  const reading = load.phase === 'ok' && load.reading.ok ? load.reading : null
  const lineReading = lineLoad !== null && lineLoad.line === line
    && lineLoad.load.phase === 'ok' && lineLoad.load.reading.ok
    ? lineLoad.load.reading
    : null
  const page: ConfigPage | null = scopeNow === 'line'
    ? (lineReading === null ? null : configPageOf('line', lineReading.entries))
    : (reading === null ? null : configPageOf('project', reading.entries))
  const entries: Readonly<Record<string, ConfigEntry>> = scopeNow === 'line'
    ? (lineReading?.entries ?? {})
    : (reading?.entries ?? {})
  const globalEntries = scopeNow === 'project' ? reading?.globalEntries : undefined
  const routes: readonly ModelRoute[] = scopeNow === 'line' ? (lineReading?.routes ?? []) : (reading?.routes ?? [])
  const write: Write = scopeNow === 'line' ? writeLine : writeProject
  const pluginEventsTarget = initialized && scopeNow !== 'global'
    ? `${sessionId}\0${workspaceRoot}`
    : null
  const [pluginEventsState, setPluginEventsState] = React.useState<{
    readonly key: string | null
    readonly events: readonly PluginEventRecord[]
  }>({ key: null, events: [] })
  const pluginEvents = pluginEventsState.key === pluginEventsTarget ? pluginEventsState.events : []
  const [pluginEventsRevision, setPluginEventsRevision] = React.useState(0)
  const [dismissingEvents, setDismissingEvents] = React.useState<ReadonlySet<string>>(() => new Set())
  React.useEffect(() => {
    if (pluginEventsTarget === null) {
      setPluginEventsState((prev) => (prev.key === null && prev.events.length === 0 ? prev : { key: null, events: [] }))
      return undefined
    }
    if (!active) return undefined
    let live = true
    setPluginEventsState((prev) => (prev.key === pluginEventsTarget ? prev : { key: pluginEventsTarget, events: [] }))
    port.readPluginEvents(sessionId, workspaceRoot).then(
      (events) => {
        if (!live) return
        setPluginEventsState({ key: pluginEventsTarget, events })
      },
      () => {
        if (!live) return
        setPluginEventsState({ key: pluginEventsTarget, events: [] })
      },
    )
    return () => { live = false }
  }, [pluginEventsTarget, active, sessionId, workspaceRoot, port, revision, pluginEventsRevision])

  const dismissPluginEvent = React.useCallback((cycle: string, plugin: string): void => {
    if (snapshotLocked) return
    const slotKey = `${cycle}\0${plugin}`
    const targetKey = `${sessionId}\0${workspaceRoot}`
    setDismissingEvents((prev) => {
      if (prev.has(slotKey)) return prev
      const next = new Set(prev)
      next.add(slotKey)
      return next
    })
    port.dismissPluginEvent(sessionId, workspaceRoot, cycle, plugin).then(
      (outcome) => {
        setDismissingEvents((prev) => {
          const next = new Set(prev)
          next.delete(slotKey)
          return next
        })
        if (outcome.ok) {
          setPluginEventsState((prev) => (
            prev.key === targetKey
              ? { key: prev.key, events: prev.events.filter((item) => !(item.cycle === cycle && item.plugin === plugin)) }
              : prev
          ))
          setPluginEventsRevision((round) => round + 1)
        } else {
          props.onNote({ kind: 'failure', failure: { code: outcome.code, ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}) } })
        }
      },
      (error: unknown) => {
        setDismissingEvents((prev) => {
          const next = new Set(prev)
          next.delete(slotKey)
          return next
        })
        props.onNote({ kind: 'failure', failure: failureOf(error) })
      },
    )
  }, [snapshotLocked, port, sessionId, workspaceRoot, props.onNote])

  /* Per-target view state: search, custom-only, folds, adjustments, usage notes. Switching scope or
   * line returns to that target's own state instead of resetting or leaking another's. */
  const viewKey = scopeNow === 'line' ? `line:${line ?? ''}` : scopeNow
  const [views, setViews] = React.useState<Readonly<Record<string, TargetViewState>>>({})
  const view = views[viewKey] ?? EMPTY_VIEW
  const setView = React.useCallback((patch: Partial<TargetViewState>): void => {
    setViews((prev) => {
      const current = prev[viewKey] ?? EMPTY_VIEW
      return { ...prev, [viewKey]: { ...current, ...patch } }
    })
  }, [viewKey])
  const toggleFold = React.useCallback((id: ConfigGroupId): void => {
    const current = view.folds[id]
    const open = current ?? (scopeNow === 'line' && id === 'work')
    setView({ folds: { ...view.folds, [id]: !open } })
  }, [scopeNow, setView, view.folds])

  const repeat = configLockPrefix(projectScope, line)
  const failures = React.useMemo((): ReadonlyMap<string, RowFailure> => {
    const out = new Map<string, RowFailure>()
    for (const [lockKey, failure] of allFailures) {
      if (lockKey.startsWith(repeat)) out.set(lockKey.slice(repeat.length), failure)
    }
    return out
  }, [allFailures, repeat])

  const held = cycles.find((one) => one.id === line) ?? null
  const lineNodes = React.useMemo(
    () => (line === null ? [] : (props.nodes ?? []).filter((node) => node.owners.includes(line))),
    [line, props.nodes],
  )
  const overriddenNodes = React.useMemo((): readonly ConfigNodeRef[] => {
    if (scopeNow !== 'line' || line === null) return []
    const cfgSet = props.nodeConfigs
    if (cfgSet === undefined || cfgSet.size === 0) return []
    return lineNodes.filter((node) => cfgSet.has(node.id))
  }, [scopeNow, line, props.nodeConfigs, lineNodes])
  const standing = scopeNow === 'project' && reading !== null && reading.ok ? reading.preset ?? null : null
  const notice = standing === null ? null : presetStandingWords(t, standing)
  const canComplete = standing !== null && !standing.configUnreadable && standing.missingCode
  const [backfillError, setBackfillError] = React.useState(false)
  const completeStarter = React.useCallback((): void => {
    if (snapshotLocked) return
    if (standing === null || standing.configUnreadable || !standing.missingCode) return
    const affected = [
      configLockKey('project', null, '@backfill'),
      ...Object.keys(entries).map((key) => configLockKey('project', null, key)),
    ]
    setBackfillError(false)
    send(
      () => port.backfillProjectPreset(sessionId, workspaceRoot, standing.globalPreset ?? 'custom'),
      affected,
      { scope: 'project', line: null },
      (landed) => { if (!landed) setBackfillError(true) },
    )
  }, [snapshotLocked, standing, entries, port, sessionId, workspaceRoot, send])

  /* The project's work mode: what the effective combination reads as, the basis it is compared
   * with, and the apply preview that recomputes on every reading. */
  const projectMode = scopeNow === 'project' && reading !== null ? projectPresetModeOf(reading.entries) : null
  const [rememberedBasis, setRememberedBasis] = React.useState<PresetName | null>(null)
  React.useEffect(() => {
    if (projectMode !== null) setRememberedBasis(projectMode)
  }, [projectMode])
  const basis = React.useMemo(
    () => projectComparisonBasisOf(scopeNow === 'project' ? reading : null, rememberedBasis),
    [scopeNow, reading, rememberedBasis],
  )
  const adjustments = React.useMemo(
    (): ProjectPresetAdjustments | null => reading === null || scopeNow !== 'project'
      ? null
      : projectPresetAdjustmentsOf(reading.entries, basis, panelHost, reading.globalEntries),
    [reading, scopeNow, basis, panelHost],
  )
  const [pendingPreset, setPendingPreset] = React.useState<PresetName | null>(null)
  /* A target switch or a new workspace leaves no half-previewed mode standing. */
  React.useEffect(() => { setPendingPreset(null) }, [viewKey, workspaceRoot])
  /* A stale snapshot closes any half-confirmed mode choice too: the choice is made again once a
   * fresh reading stands. */
  React.useEffect(() => { if (snapshotLocked) setPendingPreset(null) }, [snapshotLocked])
  const previewPlan = React.useMemo(
    (): ProjectPresetPlan | null => pendingPreset !== null && reading !== null && scopeNow === 'project'
      ? projectPresetPlanOf(reading.entries, pendingPreset, panelHost, reading.globalEntries)
      : null,
    [pendingPreset, reading, scopeNow, panelHost],
  )
  React.useEffect(() => {
    if (pendingPreset === null) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setPendingPreset(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [pendingPreset])
  const choosePreset = React.useCallback((name: PresetName): void => {
    if (snapshotLocked) return
    if (pendingPreset === name || (pendingPreset === null && projectMode === name)) {
      setPendingPreset(null)
      return
    }
    setPendingPreset(name)
  }, [snapshotLocked, pendingPreset, projectMode])
  const applyPreset = React.useCallback((): void => {
    if (snapshotLocked) return
    if (pendingPreset === null || reading === null || scopeNow !== 'project') return
    const plan = projectPresetPlanOf(reading.entries, pendingPreset, panelHost, reading.globalEntries)
    for (const writeItem of plan.writes) writeProjectPreset(writeItem.key, writeItem.value)
    setPendingPreset(null)
    setView({ showDiff: false })
  }, [snapshotLocked, pendingPreset, reading, scopeNow, panelHost, writeProjectPreset, setView])
  const revertControlled = React.useCallback((key: string, target: string | null): void => {
    if (snapshotLocked) return
    writeProject(key, target)
  }, [snapshotLocked, writeProject])
  const revertIndependent = React.useCallback((key: string, row: ConfigRow): void => {
    if (snapshotLocked) return
    const host = row.kind === 'model' ? modelHostOf(entries, 'project', panelHost, row.key) : undefined
    writeProject(key, null, host)
  }, [snapshotLocked, entries, panelHost, writeProject])
  const modeBusy = PRESET_CONTROLLED_KEYS.some((key) => pendingKeys.has(key))
  const presetFailure = React.useMemo(
    () => [...allFailures.values()].some((failure) => failure.tag === 'preset' && failure.lockKey.startsWith('project:')),
    [allFailures],
  )
  /* A stale snapshot draws every plugin-event wash-out as already settling, so the chip's own
   * guard keeps its press off the record while the reading still stands. */
  const shownDismissing = React.useMemo((): ReadonlySet<string> => {
    if (!snapshotLocked) return dismissingEvents
    const out = new Set<string>()
    for (const event of pluginEvents) out.add(`${event.cycle}\0${event.plugin}`)
    return out
  }, [snapshotLocked, dismissingEvents, pluginEvents])

  const wiring: RowWiring = {
    entries,
    globalEntries,
    routes,
    host: panelHost,
    revision,
    scope: projectScope,
    line,
    pendingKeys,
    write,
    pluginEvents,
    dismissingEvents: shownDismissing,
    onDismissPluginEvent: dismissPluginEvent,
    failures,
    readOnly: readonlySeat || snapshotLocked,
    showSource: !readonlySeat,
    basis: scopeNow === 'project' ? basis : null,
  }

  const showStage = scopeNow === 'global' || (!readonlySeat && reading !== null)
  const headingKey = scopeNow === 'project'
    ? 'config.heading.project'
    : scopeNow === 'line' ? 'config.heading.line' : null

  return (
    <PaneFrame id="config" active={active} noNodes={!includeGlobal && !initialized} fill ariaLabel={t('common.settings')}>
      {!showStage ? null : (
        <div className="superworker-cfgstage">
          <ConfigGrip side="left" width={width} onWidth={onWidth} onWidthCommit={onWidthCommit} />
          <div className="superworker-cfg" style={{ ['--superworker-cfg-w' as string]: `${String(width)}px` }}>
            <div className="superworker-cfgband">
              <div className="superworker-cfgband-top">
                {displayedScopes.length <= 1
                  ? <span className="superworker-cfgscope">{t(ALL_SCOPE_WORDS[scopeNow])}</span>
                  : (
                    <Seg
                      ariaLabel={t('config.scope.aria')}
                      options={displayedScopes.map((one) => {
                        const isEnabled = enabledScopes.includes(one)
                        return {
                          id: one,
                          word: t(ALL_SCOPE_WORDS[one]),
                          disabled: !isEnabled,
                          title: isEnabled
                            ? undefined
                            : !initialized
                              ? t('config.scope.disabled.no-nodes')
                              : t('config.scope.disabled.no-lines'),
                        }
                      })}
                      picked={scopeNow}
                      onPick={setScope}
                    />
                  )}
                {headingKey === null ? null : <h2 className="superworker-cfghead">{t(headingKey)}</h2>}
                {scopeNow === 'line' && held !== null ? (
                  <ConfigLinePicker cycles={cycles} line={line} onPick={setPicked} />
                ) : null}
                <code className="superworker-cfgband-path">
                  {scopeNow === 'global' ? '~/.superworker/config.json' : scopeNow === 'line' ? 'state.json · policies' : '.superworker/config.json'}
                </code>
              </div>
            </div>
            <div
              className="superworker-cfgpage"
              role="region"
              aria-label={t('common.settings')}
              tabIndex={0}
            >
              {scopeNow === 'global' ? (
                <div className="superworker-cfg-global">
                  <SettingsSection source={props.prefs} port={port} host={panelHost} readonly={readonlySeat} />
                </div>
              ) : page === null ? null : (
                <React.Fragment>
                  {notice === null ? null : (
                    <div className="superworker-cfgnotice">
                      <span>{notice.said}</span>
                      {canComplete ? (
                        <button
                          type="button"
                          className={`superworker-cfgpreset${pendingKeys.has('@backfill') ? ' is-pending' : ''}`}
                          aria-disabled={pendingKeys.has('@backfill') ? true : undefined}
                          aria-busy={pendingKeys.has('@backfill') ? true : undefined}
                          disabled={snapshotLocked}
                          onClick={completeStarter}
                        >
                          {notice.complete}
                        </button>
                      ) : null}
                    </div>
                  )}
                  {backfillError && canComplete ? (
                    <div className="superworker-cfgbad" role="alert">{t('config.preset.backfill-error')}</div>
                  ) : null}
                  {scopeNow === 'line' ? (
                    <div className="superworker-cfglinemeter" data-block="line-meter">
                      <ConfigTokenMeter
                        id="superworker-cfg-line-token"
                        disabledPlugins={disabledPlugins}
                        entries={entries}
                        expanded={view.meterOpen}
                        onToggle={() => setView({ meterOpen: !view.meterOpen })}
                      />
                    </div>
                  ) : null}
                  {scopeNow === 'line' && lineNodes.length > 0 ? (
                    <LineNodeLocator
                      nodes={lineNodes}
                      overridden={overriddenNodes}
                      onInspect={props.onInspectNode}
                    />
                  ) : null}
                  {scopeNow === 'project' && adjustments !== null && reading !== null ? (
                    <ProjectModePanel
                      entries={entries}
                      host={panelHost}
                      disabledPlugins={disabledPlugins}
                      projectMode={projectMode}
                      basis={basis}
                      adjustments={adjustments}
                      pending={pendingPreset}
                      plan={previewPlan}
                      view={view}
                      busy={modeBusy}
                      locked={snapshotLocked}
                      presetFailure={presetFailure}
                      onChoose={choosePreset}
                      onCancel={() => setPendingPreset(null)}
                      onApply={applyPreset}
                      onToggleMeter={() => setView({ meterOpen: !view.meterOpen })}
                      onToggleDiff={() => setView({ showDiff: !view.showDiff })}
                      onRevertControlled={revertControlled}
                      onRevertIndependent={revertIndependent}
                    />
                  ) : null}
                  {page.groups.length > 0 ? (
                    <React.Fragment>
                      <div className="superworker-cfgtools">
                        <h3 className="superworker-cfgtools-title">{t('config.tools.title')}</h3>
                        <label className="superworker-cfgsearch">
                          <input
                            type="search"
                            aria-label={t('config.tools.search')}
                            placeholder={t('config.tools.search')}
                            value={view.q}
                            autoComplete="off"
                            spellCheck={false}
                            onChange={(event) => setView({ q: event.target.value })}
                          />
                          {view.q.length > 0 ? (
                            <button
                              type="button"
                              className="superworker-cfgsearch-clear"
                              aria-label={t('config.tools.clear')}
                              onClick={() => setView({ q: '' })}
                            >×</button>
                          ) : null}
                        </label>
                        <button
                          type="button"
                          className="superworker-cfgonly"
                          aria-pressed={view.onlyCustom}
                          onClick={() => setView({ onlyCustom: !view.onlyCustom })}
                        >
                          {t('config.tools.only-custom')}
                        </button>
                      </div>
                      <ConfigGroups
                        /* A fresh form per target and per record state: a draft typed on one
                         * scope or against the old reading dies instead of committing later to
                         * another target or outliving its snapshot. */
                        key={`${viewKey}\0${snapshotLocked ? 'locked' : 'live'}`}
                        page={page}
                        wiring={wiring}
                        query={view.q}
                        onlyCustom={view.onlyCustom}
                        folds={view.folds}
                        onToggle={toggleFold}
                        onReset={() => setView({ q: '', onlyCustom: false })}
                      />
                    </React.Fragment>
                  ) : null}
                </React.Fragment>
              )}
            </div>
          </div>
          <ConfigGrip side="right" width={width} onWidth={onWidth} onWidthCommit={onWidthCommit} />
        </div>
      )}
    </PaneFrame>
  )
}

function presetNameOf(t: ReturnType<typeof useT>, name: PresetName): string {
  return t(PRESET_CARD_NAMES[name])
}

function presetValueLabel(t: ReturnType<typeof useT>, key: string, value: string | null): string {
  if (value === null) return key === 'worktree_mode' ? t('settings.preset.preview.auto') : t('common.unset')
  if (key === 'code') return value === 'on' ? t('config.value.on') : t('config.value.off')
  if (key === 'node_review_rounds') {
    if (value === 'unlimited') return t('config.unlimited')
    if (value === '0') return t('config.count.pass')
    return value
  }
  if (key === 'worktree_mode') return localizedConfigOption(t, 'worktree_mode', value)
  return value
}

function tokenFactorText(t: ReturnType<typeof useT>, factor: TokenFactor): string {
  if (factor.id === 'rounds') {
    const raw = factor.rawValue ?? ''
    const display = raw === 'unlimited' ? t('config.unlimited') : raw === '0' ? t('config.count.pass') : raw
    return t(TOKEN_FACTOR_KEYS.rounds, { value: display })
  }
  return t(TOKEN_FACTOR_KEYS[factor.id])
}

/** The relative-usage row shared by the project mode panel and the line page's slim panel. */
function ConfigTokenMeter(props: {
  readonly id: string
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly projectedEntries?: Readonly<Record<string, ConfigEntry>> | null | undefined
  readonly expanded: boolean
  readonly onToggle: () => void
}): React.ReactElement {
  const t = useT()
  const active = React.useMemo(
    () => estimateTokenFootprint(props.disabledPlugins, props.entries),
    [props.disabledPlugins, props.entries],
  )
  const next = React.useMemo(
    () => (props.projectedEntries === undefined || props.projectedEntries === null
      ? null
      : estimateTokenFootprint(props.disabledPlugins, props.projectedEntries)),
    [props.disabledPlugins, props.projectedEntries],
  )
  const shown = next ?? active
  const fillStyle = { '--superworker-token-pct': `${shown.pct}%` } as React.CSSProperties
  return (
    <div className="superworker-cfgmeter" data-level={String(shown.level)}>
      <button
        type="button"
        className="superworker-cfgmeter-head"
        aria-expanded={props.expanded}
        aria-controls={props.id}
        aria-label={t('settings.token.label')}
        onClick={props.onToggle}
      >
        <span className="superworker-cfgmeter-label">{t('settings.token.label')}</span>
        <span className="superworker-cfgmeter-track" aria-hidden="true">
          <span className="superworker-cfgmeter-fill" style={fillStyle} />
          <span className="superworker-cfgmeter-ticks">
            <span className="superworker-cfgmeter-tick is-t1" />
            <span className="superworker-cfgmeter-tick is-t2" />
            <span className="superworker-cfgmeter-tick is-t3" />
            <span className="superworker-cfgmeter-tick is-t4" />
          </span>
        </span>
        <span className="superworker-cfgmeter-value" role="status">
          {next !== null && next.level !== active.level ? (
            <React.Fragment>
              <span className="superworker-cfgmeter-prev">{t(TOKEN_LEVEL_KEYS[active.level])}</span>
              <span className="superworker-cfgmeter-arrow" aria-hidden="true">→</span>
            </React.Fragment>
          ) : null}
          <span className="superworker-cfgmeter-level">{t(TOKEN_LEVEL_KEYS[shown.level])}</span>
        </span>
        <ChevronMark className="superworker-cfgmeter-chev" />
      </button>
      {props.expanded ? (
        <div className="superworker-cfgmeter-notes" id={props.id}>
          <p className="superworker-cfgmeter-explain">
            {next !== null
              ? t('settings.token.explain.preview')
              : shown.partial
                ? t('settings.token.explain.limited')
                : t('settings.token.explain.active')}
          </p>
          {shown.parts.length > 0 ? (
            <div className="superworker-cfgmeter-factors">
              {shown.parts.map((factor) => (
                <span key={factor.id} className="superworker-cfgmeter-factor">{tokenFactorText(t, factor)}</span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** The project's work mode: preset cards, usage readout, preview and adjustments. */
function ProjectModePanel(props: {
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly host: PanelHost
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly projectMode: PresetName | null
  readonly basis: PresetName
  readonly adjustments: ProjectPresetAdjustments
  readonly pending: PresetName | null
  readonly plan: ProjectPresetPlan | null
  readonly view: TargetViewState
  readonly busy: boolean
  /** The record on screen is a stale snapshot: the writing controls draw out, browsing stays. */
  readonly locked: boolean
  readonly presetFailure: boolean
  readonly onChoose: (name: PresetName) => void
  readonly onCancel: () => void
  readonly onApply: () => void
  readonly onToggleMeter: () => void
  readonly onToggleDiff: () => void
  readonly onRevertControlled: (key: string, target: string | null) => void
  readonly onRevertIndependent: (key: string, row: ConfigRow) => void
}): React.ReactElement {
  const t = useT()
  const { pending, projectMode, basis, adjustments, plan, view } = props
  return (
    <React.Fragment>
      <section
        className={`superworker-cfgmode${plan === null ? '' : ' is-previewing'}`}
        data-mode={projectMode ?? 'custom'}
        data-block="mode"
      >
        {props.presetFailure ? <p className="superworker-cfgmode-error" role="alert">{t('settings.preset.error')}</p> : null}
        <div className="superworker-cfgmode-bar">
          <div className="superworker-cfgmode-headrow">
            <h3 className="superworker-cfgmode-title">{t('config.mode.title')}</h3>
            <div className="superworker-cfgmode-state">
              {pending !== null ? (
                <span className="superworker-cfgmode-badge">{t('config.mode.preview.badge', { preset: presetNameOf(t, pending) })}</span>
              ) : projectMode === null ? (
                <span className="superworker-cfgmode-badge">{t('settings.preset.custom')}</span>
              ) : null}
              {pending === null && adjustments.total > 0 ? (
                <button
                  type="button"
                  className="superworker-cfgmode-delta"
                  aria-expanded={view.showDiff}
                  aria-controls="superworker-cfg-adjustments"
                  onClick={props.onToggleDiff}
                >
                  {t('settings.preset.adjustments', { count: String(adjustments.total) })}
                  <ChevronMark className="superworker-cfgmode-delta-chev" />
                </button>
              ) : null}
            </div>
          </div>
          <div className="superworker-cfgmode-cards" role="group" aria-label={t('config.mode.title')}>
            {(['general', 'code'] as const).map((name) => {
              const active = (pending ?? projectMode) === name
              const reference = pending === null && projectMode === null && basis === name
              return (
                <button
                  key={name}
                  type="button"
                  className={`superworker-cfgmode-card is-${name}${active ? ' is-picked' : ''}${reference ? ' is-basis' : ''}`}
                  aria-pressed={active}
                  disabled={props.busy || props.locked}
                  onClick={() => props.onChoose(name)}
                >
                  <span className="superworker-cfgmode-card-name">{presetNameOf(t, name)}</span>
                  <span className="superworker-cfgmode-card-desc">
                    {t(name === 'code' ? 'settings.preset.option.code.desc' : 'settings.preset.option.general.desc')}
                  </span>
                  {reference ? (
                    <span className="superworker-cfgmode-card-basis">{t('settings.preset.basis')}</span>
                  ) : active ? (
                    <span className="superworker-cfgmode-card-check" aria-hidden="true">✓</span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
        <ConfigTokenMeter
          id="superworker-cfg-project-token"
          disabledPlugins={props.disabledPlugins}
          entries={props.entries}
          projectedEntries={plan === null ? null : plan.projectedEntries}
          expanded={view.meterOpen}
          onToggle={props.onToggleMeter}
        />
        {plan === null ? null : (
          <div className="superworker-cfgmode-preview">
            <p className="superworker-cfgmode-preview-title">{t('config.mode.preview.title')}</p>
            {plan.changes.length === 0 ? (
              <p className="superworker-cfgmode-preview-summary">
                {t('settings.preset.preview.unchanged', { preset: presetNameOf(t, plan.target) })}
              </p>
            ) : (
              <React.Fragment>
                <p className="superworker-cfgmode-preview-summary">
                  {t('config.mode.preview.summary', {
                    preset: presetNameOf(t, plan.target),
                    changed: String(plan.changes.length),
                    kept: String(plan.kept),
                  })}
                </p>
                {plan.changes.map((change) => {
                  const row = KNOWN_CONFIG_ROWS[change.key]
                  return (
                    <div key={change.key} className="superworker-cfgmode-change">
                      <span className="superworker-cfgmode-change-name">
                        {row?.name === undefined || row.name === null ? change.key : t(row.name)}
                      </span>
                      <span className="superworker-cfgmode-change-value">
                        <span className="is-from">{presetValueLabel(t, change.key, change.from)}</span>
                        <span className="superworker-cfgmode-change-arrow" aria-hidden="true">→</span>
                        <strong>{presetValueLabel(t, change.key, change.to)}</strong>
                      </span>
                    </div>
                  )
                })}
              </React.Fragment>
            )}
            <div className="superworker-cfgmode-preview-foot">
              <button type="button" className="superworker-cfgmode-btn" onClick={props.onCancel}>{t('common.cancel')}</button>
              <button type="button" className="superworker-cfgmode-btn is-primary" disabled={props.locked} onClick={props.onApply}>{t('config.mode.apply')}</button>
            </div>
          </div>
        )}
        <p className="superworker-cfgmode-hint">{t('config.mode.desc')}</p>
      </section>
      {view.showDiff && pending === null && adjustments.total > 0 ? (
        <ProjectAdjustments
          adjustments={adjustments}
          entries={props.entries}
          host={props.host}
          locked={props.locked}
          onRevertControlled={props.onRevertControlled}
          onRevertIndependent={props.onRevertIndependent}
        />
      ) : null}
    </React.Fragment>
  )
}

function ProjectAdjustments(props: {
  readonly adjustments: ProjectPresetAdjustments
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly host: PanelHost
  readonly locked: boolean
  readonly onRevertControlled: (key: string, target: string | null) => void
  readonly onRevertIndependent: (key: string, row: ConfigRow) => void
}): React.ReactElement {
  const t = useT()
  const recipe = props.adjustments.controlled
  const other = props.adjustments.independent
  const preset = presetNameOf(t, props.adjustments.basis)
  const section = (subset: React.ReactNode, title: string): React.ReactElement => (
    <div className="superworker-cfgdelta-group">
      <h4 className="superworker-cfgdelta-title">{title}</h4>
      {subset}
    </div>
  )
  return (
    <section className="superworker-cfgdelta" id="superworker-cfg-adjustments">
      {recipe.length > 0 ? section(
        <React.Fragment>
          {recipe.map((item) => {
            const row = KNOWN_CONFIG_ROWS[item.key]
            const name = row?.name === undefined || row.name === null ? item.key : t(row.name)
            return (
              <div key={item.key} className="superworker-cfgdelta-row" data-key={item.key}>
                <span className="superworker-cfgdelta-name">{name}</span>
                <span className="superworker-cfgdelta-compare">
                  <span>{presetValueLabel(t, item.key, item.current)}</span>
                  <span className="superworker-cfgdelta-arrow" aria-hidden="true">→</span>
                  <strong>{presetValueLabel(t, item.key, item.target)}</strong>
                </span>
                <button
                  type="button"
                  className="superworker-cfgdelta-revert"
                  aria-label={t('settings.preset.revert.aria', { name, preset })}
                  disabled={props.locked}
                  onClick={() => props.onRevertControlled(item.key, item.target)}
                >
                  {t('settings.preset.revert')}
                </button>
              </div>
            )
          })}
        </React.Fragment>,
        t('settings.preset.diff.title', { preset }),
      ) : null}
      {other.length > 0 ? section(
        <React.Fragment>
          {other.map((item) => {
            const words = rowWords(t, item.row, props.host)
            return (
              <div key={item.key} className="superworker-cfgdelta-row" data-key={item.key}>
                <span className="superworker-cfgdelta-name">{words.name}</span>
                <span className="superworker-cfgdelta-compare">
                  <strong>{rowValueText(t, item.row, props.entries[item.key], props.entries, 'project', props.host)}</strong>
                </span>
                <button
                  type="button"
                  className="superworker-cfgdelta-revert"
                  aria-label={t('config.mode.revert-independent.aria', { name: words.name })}
                  disabled={props.locked}
                  onClick={() => props.onRevertIndependent(item.key, item.row)}
                >
                  {t('settings.preset.revert')}
                </button>
              </div>
            )
          })}
        </React.Fragment>,
        t(recipe.length > 0 ? 'settings.preset.other.title' : 'settings.preset.other.only'),
      ) : null}
    </section>
  )
}

/** The searchable line picker: the record's whole line list, grouped and filtered by a term. */
function ConfigLinePicker(props: {
  readonly cycles: readonly { readonly id: string; readonly title?: string; readonly state: CycleState }[]
  readonly line: string | null
  readonly onPick: (id: string) => void
}): React.ReactElement {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const [term, setTerm] = React.useState('')
  const wrapRef = React.useRef<HTMLSpanElement | null>(null)
  const pillRef = React.useRef<HTMLButtonElement | null>(null)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const held = props.cycles.find((one) => one.id === props.line) ?? null
  React.useEffect(() => {
    if (!open) return undefined
    setTerm('')
    const onDown = (event: MouseEvent): void => {
      if (wrapRef.current !== null && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  React.useEffect(() => {
    if (!open) return
    inputRef.current?.focus({ preventScroll: true })
  }, [open])
  const needle = term.trim().toLowerCase()
  const matches = (one: { readonly id: string; readonly title?: string }): boolean =>
    needle.length === 0 || `${one.title ?? ''} ${one.id}`.toLowerCase().includes(needle)
  const inPlay = props.cycles.filter((one) => one.state !== 'archived' && matches(one))
  const delivered = props.cycles.filter((one) => one.state === 'archived' && matches(one))
  const labelled = inPlay.length > 0 && delivered.length > 0
  const stateClass = held?.state === 'running'
    ? ' is-live'
    : held?.state === 'waiting' ? ' is-waiting' : ''
  const rowsOf = (list: typeof inPlay, group: string | undefined): React.ReactNode => (
    <React.Fragment>
      {group === undefined ? null : <div className="superworker-cfgline-group">{group}</div>}
      {list.map((one) => (
        <button
          key={one.id}
          type="button"
          role="option"
          aria-selected={one.id === props.line}
          className={`superworker-cfgline-item${one.id === props.line ? ' is-picked' : ''}`}
          data-cycle={one.id}
          title={lineHover(one.title, one.id)}
          onClick={() => {
            props.onPick(one.id)
            setOpen(false)
            pillRef.current?.focus({ preventScroll: true })
          }}
        >
          <span className="superworker-cfgline-item-name">{lineName(one.title, one.id)}</span>
          <span className="superworker-cfgline-item-state">{t(LINE_STATE_WORDS[one.state])}</span>
        </button>
      ))}
    </React.Fragment>
  )
  return (
    <span className="superworker-cfgline" ref={wrapRef}>
      <button
        ref={pillRef}
        type="button"
        className="superworker-cfgline-pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="superworker-cfgline-list"
        aria-label={t('config.line.pick.aria')}
        title={held === null ? undefined : lineHover(held.title, held.id)}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="superworker-cfgline-pill-name">
          {held === null ? t('config.line.pick.aria') : lineName(held.title, held.id)}
        </span>
        <ChevronMark className="superworker-cfgline-pill-chev" />
      </button>
      {held === null ? null : (
        <span className={`superworker-linehead-state${stateClass}`}>{t(LINE_STATE_WORDS[held.state])}</span>
      )}
      {open ? (
        <div className="superworker-cfgline-pop" id="superworker-cfgline-list">
          <input
            ref={inputRef}
            type="search"
            className="superworker-cfgline-search"
            aria-label={t('config.line.pick.aria')}
            placeholder={t('config.line.pick.aria')}
            autoComplete="off"
            spellCheck={false}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              setOpen(false)
              pillRef.current?.focus({ preventScroll: true })
            }}
          />
          <div className="superworker-cfgline-rows" role="listbox" aria-label={t('config.line.pick.aria')}>
            {rowsOf(inPlay, labelled ? t('config.line.group.open') : undefined)}
            {rowsOf(delivered, labelled ? t('config.line.group.archived') : undefined)}
            {inPlay.length === 0 && delivered.length === 0 ? (
              <div className="superworker-cfgline-empty" role="status">{t('config.line.pick.empty')}</div>
            ) : null}
          </div>
        </div>
      ) : null}
    </span>
  )
}

/**
 * The line page's node locator: overridden nodes jump straight to their map cell and inspector, and
 * a searchable list reaches every node the line owns. Nodes no line owns are not this line's to
 * show; the node inspector itself never gets a second editor here.
 */
function LineNodeLocator(props: {
  readonly nodes: readonly ConfigNodeRef[]
  readonly overridden: readonly ConfigNodeRef[]
  readonly onInspect?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const [term, setTerm] = React.useState('')
  const [open, setOpen] = React.useState(false)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const needle = term.trim().toLowerCase()
  const hits = needle.length === 0
    ? props.nodes
    : props.nodes.filter((node) => `${node.title ?? ''} ${node.id}`.toLowerCase().includes(needle))
  React.useEffect(() => {
    if (!open) return undefined
    const onDown = (event: MouseEvent): void => {
      if (wrapRef.current !== null && event.target instanceof Node && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const pick = (nodeId: string): void => {
    setOpen(false)
    setTerm('')
    props.onInspect?.(nodeId)
  }
  return (
    <section className="superworker-cfgnodebox" data-block="line-nodes">
      <div className="superworker-cfgnodebox-head">
        <h3 className="superworker-cfgnodebox-title">{t('config.line.nodes.title')}</h3>
        {props.onInspect === undefined ? null : (
          <div className="superworker-cfgnodesearch" ref={wrapRef}>
            <input
              type="search"
              className="superworker-cfgnodesearch-input"
              aria-label={t('config.line.nodes.search')}
              aria-expanded={open}
              aria-controls="superworker-cfg-node-list"
              role="combobox"
              aria-autocomplete="list"
              placeholder={t('config.line.nodes.search')}
              autoComplete="off"
              spellCheck={false}
              value={term}
              onChange={(event) => { setTerm(event.target.value); setOpen(true) }}
              onFocus={() => setOpen(true)}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return
                event.preventDefault()
                setOpen(false)
              }}
            />
            {open ? (
              <div className="superworker-cfgnodesearch-pop" id="superworker-cfg-node-list" role="listbox" aria-label={t('config.line.nodes.search')}>
                {hits.length === 0 ? (
                  <div className="superworker-cfgnodesearch-empty" role="status">{t('config.line.nodes.empty')}</div>
                ) : hits.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="superworker-cfgnodesearch-item"
                    data-node-id={node.id}
                    title={lineHover(node.title, node.id)}
                    aria-label={t('config.line.nodes.open.aria', { name: lineName(node.title, node.id) })}
                    onClick={() => pick(node.id)}
                  >
                    <span className="superworker-cfgnodesearch-item-name">{lineName(node.title, node.id)}</span>
                    {node.title !== undefined && node.title !== node.id ? (
                      <span className="superworker-cfgnodesearch-item-id">{node.id}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </div>
      {props.overridden.length > 0 ? (
        <details className="superworker-cfgnodebox-details" open={props.overridden.length <= 4}>
          <summary className="superworker-cfgnodebox-summary">
            <span>{t('config.line.overridden-nodes')}</span>
            <span className="superworker-cfgmod-override-pill superworker-num">
              {t('config.line.nodes.count', { count: String(props.overridden.length) })}
            </span>
          </summary>
          <div className="superworker-cfgnodes">
            {props.overridden.map((node) => (
              <button
                key={node.id}
                type="button"
                className="superworker-cfgnode-item"
                data-node-id={node.id}
                title={lineHover(node.title, node.id)}
                onClick={() => props.onInspect?.(node.id)}
              >
                <span className="superworker-cfgnode-title">{lineName(node.title, node.id)}</span>
                {node.title !== undefined && node.title !== node.id ? (
                  <span className="superworker-cfgnode-id">{node.id}</span>
                ) : null}
              </button>
            ))}
          </div>
        </details>
      ) : null}
    </section>
  )
}

/**
 * One edge of the column: drag, keyboard, double-click and aria all live on the shared Grip; this
 * only states how the pair is measured — one edge moving Δ changes the width by 2Δ with the center
 * fixed, so the pointer stays caught on the edge it grabs (outward = wider). The left grip's
 * `keyGain` is −1: the arrow keys move that side's edge, so pressing right narrows.
 */
function ConfigGrip(props: {
  readonly side: 'left' | 'right'
  readonly width: number
  readonly onWidth: (px: number) => void
  readonly onWidthCommit: (px: number) => void
}): React.ReactElement {
  const t = useT()
  const out = props.side === 'left' ? -1 : 1
  return (
    <Grip
      label={t('config.grip.aria')}
      value={props.width}
      min={CONFIG_WIDTH_MIN}
      max={CONFIG_WIDTH_MAX}
      clamp={clampConfigWidth}
      dragGain={out * 2}
      keyGain={out}
      step={CFG_WIDTH_STEP}
      bigStep={CFG_WIDTH_BIG}
      onChange={props.onWidth}
      onCommit={props.onWidthCommit}
      resetTo={CONFIG_WIDTH_DEFAULT}
    />
  )
}

/** A field write that did not land, with the closures that retry or discard it. */
export interface FieldFailure extends RowFailure {
  readonly lockKey: string
  readonly tag?: 'preset' | undefined
}

/** What the config page's two loads and its locked writes hand back to the pane. */
export interface ConfigLoadsAndWrite {
  /** The project page's load. */
  readonly load: Load
  /** The picked line's own load, with the line it was read for. */
  readonly lineLoad: { readonly line: string; readonly load: Load } | null
  /** The readings' marker: it flips when a write lands, so boxes swap to the re-read copy. */
  readonly revision: number
  /** The in-force scope's keys with a write settling, the lock prefix already stripped. */
  readonly pendingKeys: ReadonlySet<string>
  /** One locked write on an explicit target: the starter-preset backfill rides this too. */
  readonly send: (
    write: () => Promise<Outcome>,
    lockKeys: readonly string[],
    target: WriteTarget,
    onSettled?: (landed: boolean) => void,
  ) => void
  readonly writeProject: Write
  readonly writeLine: Write
  /** A project-layer write with the preset tag: its failure surfaces in the mode panel as well. */
  readonly writeProjectPreset: (key: string, value: string | null) => void
  /** Failed field writes by full lock key, each keeping the value that did not land. */
  readonly failures: ReadonlyMap<string, FieldFailure>
}

/**
 * The config page's two loads and its locked writes, lifted whole out of the pane body so the
 * read → write → read-back road stands as one function, callable without the component: the
 * project page's load, the picked line's load, the note-line bookkeeping both share, and the writes
 * that lock, write, arm their read-back through the shared loop (`config-write-loop.ts`) and
 * re-read on landing.
 */
export function useConfigLoadsWithWrite(options: {
  readonly port: PanelPort
  readonly sessionId: string
  readonly workspaceRoot: string
  /** No current record directory yet: no read starts at all. */
  readonly initialized: boolean
  /** The pane off stage reads nothing: one read costs a tool command. */
  readonly active: boolean
  /** The seat reads only: no project or line page is read, because neither is drawn. */
  readonly readonly?: boolean | undefined
  /** The record on screen is a stale snapshot: reads and re-reads stay, every write this hook sends stands down. */
  readonly locked?: boolean | undefined
  /** The scope in force; `global` reads neither page here. */
  readonly scope: ConfigPaneScope
  /** The picked line while the line scope stands. */
  readonly line: string | null
  /** The note line this pane speaks on. */
  readonly onNote: React.Dispatch<React.SetStateAction<Note | null>>
}): ConfigLoadsAndWrite {
  const { port, sessionId, workspaceRoot, initialized, active, scope, line } = options
  const notes = useNoteLineNotes(options.onNote)
  const loop = useConfigWriteLoop(notes)
  const [load, setLoad] = React.useState<Load>({ phase: 'loading' })
  const [lineLoad, setLineLoad] = React.useState<{ readonly line: string; readonly load: Load } | null>(null)
  const [revision, setRevision] = React.useState(0)
  const [failures, setFailures] = React.useState<ReadonlyMap<string, FieldFailure>>(() => new Map())
  /* Read at call time: a form pressed or a failed row retried under a snapshot that arrived after
   * the handler was made still sees the snapshot standing. */
  const lockedRef = React.useRef(options.locked === true)
  lockedRef.current = options.locked === true
  const currentPrefix = configLockPrefix(scope === 'line' ? 'line' : 'project', line)
  const pendingKeys = React.useMemo((): ReadonlySet<string> => {
    const out = new Set<string>()
    for (const key of loop.pending) {
      if (key.startsWith(currentPrefix)) out.add(key.slice(currentPrefix.length))
    }
    return out
  }, [loop.pending, currentPrefix])

  const readInto = React.useCallback((read: () => Promise<SuperworkerConfigReading>, land: (next: Load) => void, prefix: string): (() => void) =>
    loop.read(read, land, prefix)
  , [loop.read])

  React.useEffect(() => {
    if (options.readonly === true || !initialized || !active || scope === 'global') return undefined
    return readInto(
      () => port.readConfig(sessionId, workspaceRoot),
      setLoad,
      configLockPrefix('project', null),
    )
  }, [initialized, active, sessionId, workspaceRoot, scope, port, revision, readInto])

  React.useEffect(() => {
    if (options.readonly === true || !initialized || !active || scope !== 'line' || line === null) return undefined
    return readInto(
      () => port.readLineConfig(sessionId, workspaceRoot, line),
      (next) => setLineLoad({ line, load: next }),
      configLockPrefix('line', line),
    )
  }, [initialized, active, sessionId, workspaceRoot, port, scope, line, revision, readInto])

  const clearFailures = React.useCallback((keys: readonly string[]): void => {
    setFailures((prev) => {
      let changed = false
      const next = new Map(prev)
      for (const key of keys) {
        if (next.delete(key)) changed = true
      }
      return changed ? next : prev
    })
  }, [])
  const discardFailure = React.useCallback((lockKey: string): void => {
    setFailures((prev) => {
      if (!prev.has(lockKey)) return prev
      const next = new Map(prev)
      next.delete(lockKey)
      return next
    })
  }, [])

  interface SendMeta {
    readonly value: string | null
    readonly tag?: 'preset' | undefined
  }
  const sendRef = React.useRef<(
    write: () => Promise<Outcome>,
    lockKeys: readonly string[],
    target: WriteTarget,
    meta: SendMeta | undefined,
    onSettled: ((landed: boolean) => void) | undefined,
  ) => void>(() => undefined)
  const sendWith = React.useCallback((
    write: () => Promise<Outcome>,
    lockKeys: readonly string[],
    target: WriteTarget,
    meta?: SendMeta,
    onSettled?: (landed: boolean) => void,
  ): void => {
    if (lockedRef.current) return
    clearFailures(lockKeys)
    loop.send(write, lockKeys, {
      prefix: configLockPrefix(target.scope, target.line),
      after: (landedOk) => {
        if (landedOk) {
          clearFailures(lockKeys)
        } else if (meta !== undefined) {
          setFailures((prev) => {
            const next = new Map(prev)
            for (const lockKey of lockKeys) {
              const failure: FieldFailure = {
                lockKey,
                value: meta.value,
                ...(meta.tag === undefined ? {} : { tag: meta.tag }),
                retry: () => { sendRef.current(write, lockKeys, target, meta, onSettled) },
                discard: () => discardFailure(lockKey),
              }
              next.set(lockKey, failure)
            }
            return next
          })
        }
        onSettled?.(landedOk)
        setRevision((round) => round + 1)
      },
    })
  }, [loop.send, clearFailures, discardFailure])
  sendRef.current = sendWith

  const send = React.useCallback((
    write: () => Promise<Outcome>,
    lockKeys: readonly string[],
    target: WriteTarget,
    onSettled?: (landed: boolean) => void,
  ): void => {
    sendWith(write, lockKeys, target, undefined, onSettled)
  }, [sendWith])

  const writeProject = React.useCallback<Write>((key, next, host): void => {
    sendWith(
      () => next === null
        ? port.unsetConfig(sessionId, workspaceRoot, key, host ?? '')
        : port.setConfig(sessionId, workspaceRoot, key, next),
      [configLockKey('project', null, key)],
      { scope: 'project', line: null },
      { value: next },
    )
  }, [port, sessionId, workspaceRoot, sendWith])

  const writeLine = React.useCallback<Write>((key, value, host): void => {
    if (line === null) return
    sendWith(
      () => value === null
        ? port.unsetLineConfig(sessionId, workspaceRoot, line, key, host ?? '')
        : port.setLineConfig(sessionId, workspaceRoot, line, key, value),
      [configLockKey('line', line, key)],
      { scope: 'line', line },
      { value },
    )
  }, [port, sessionId, workspaceRoot, line, sendWith])

  const writeProjectPreset = React.useCallback((key: string, value: string | null): void => {
    sendWith(
      () => value === null
        ? port.unsetConfig(sessionId, workspaceRoot, key, '')
        : port.setConfig(sessionId, workspaceRoot, key, value),
      [configLockKey('project', null, key)],
      { scope: 'project', line: null },
      { value, tag: 'preset' },
    )
  }, [port, sessionId, workspaceRoot, sendWith])

  return {
    load,
    lineLoad,
    revision,
    pendingKeys,
    send,
    writeProject,
    writeLine,
    writeProjectPreset,
    failures,
  }
}
