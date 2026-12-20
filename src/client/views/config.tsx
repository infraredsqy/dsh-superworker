/**
 * The sixth pane of the main panel: this workspace's own project settings.
 *
 * The page is read in one of two scopes, switched at the top: the project's own defaults, or the
 * chain one line can see. The frequent settings stand first; the code kit stands together — its own
 * knobs and the plugins that declare it their parent, every one of them grayed under a dependency
 * word while the kit switch reads off — then the per-node review rounds, in a group of their own so
 * they never read as the drained-line acceptance the inspection block holds; and the settings a
 * project touches once — plus the limits of the plugins that are on — fold into an advanced block
 * that starts closed. On the line scope every one of those blocks folds, each under its own subhead.
 * Nothing narrates the page: a row is the key's name over its one sentence and its control, and the
 * state a reader has to know is carried by the row itself.
 *
 * Three states are drawn on the row and nowhere else. A value set on the scope's own layer takes the
 * override ink and a plain text button that drops it (reset on the project, inherit on a line), set
 * before the control. A row whose parent is not in force draws its control grayed under the
 * dependency word. The folded advanced head says how much of what is inside it lives on this layer,
 * so a closed block never hides a touched row.
 *
 * The project page carries the starter-preset standing beside the rows: a project whose explicit
 * preset fields differ from the machine's starter preset says so in one quiet line — the project's
 * own settings govern — and a project that states no explicit `code` setting says that instead,
 * with the one press that writes the current starter preset's fields onto the project layer.
 *
 * Both reading and writing go through the tool: which keys exist, the valid values, and "which
 * layer a value comes from" all come off the reading (the values are the engine's own declaration,
 * handed along by the host); row order and grouping follow this side's table, and writes land on
 * the scope's layer. This layer makes no second set of judgments — the tool says whether keys and
 * values are valid. No optimistic updates on the page: controls always show the most recently
 * read-back reading; a change is written, then read again, and when the tool refuses, the control
 * returns to its place on its own.
 *
 * The page stands as one centered column the reader sizes: a grip on each edge, one edge moving Δ
 * changing the width by 2Δ with the center fixed, and the dragged width remembered in the browser
 * tab like every other place-the-reader-was value. The column caps at the stage it stands in,
 * so a narrow pane simply reads the column full width.
 */
import * as React from 'react'
import type { ConfigEntry, SuperworkerConfigReading } from '../../host/project-config.ts'
import type { PluginEventRecord } from '../../host/contract.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import { CONFIG_WIDTH_DEFAULT, CONFIG_WIDTH_MAX, CONFIG_WIDTH_MIN } from '../../host/settings-fields.ts'
import type { CycleState } from '../../model/contract.ts'
import {
  configPageOf,
  LOCAL_HOST,
  type ConfigPage,
  type ConfigScope,
} from '../shared/config-rows.ts'
import {
  configLockKey,
  configLockPrefix,
  ModulesSection,
  Section,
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
import { writeToNote } from '../shared/outcome.ts'
import { SettingsSection } from './settings.tsx'
import type { PrefsSource } from '../seams/prefs.ts'
import { clampConfigWidth, type PluggablePluginId } from '../seams/prefs.ts'
import { ALL_SCOPE_WORDS, LINE_STATE_WORDS, presetStandingWords } from '../shared/words.ts'
import { ChevronMark, CollapseCard, Grip, LensControl, PaneFrame, TokenFootprintBar } from '../shared/widgets.tsx'
import { useWriteLocks, useWriteReadback } from '../shared/write-locks.ts'

/** The two project/line scopes, in the order the band offers them. */
const PROJECT_SCOPES: readonly Exclude<ConfigScope, 'node'>[] = ['project', 'line']

type ConfigPaneScope = 'global' | 'project' | 'line'

/** How far one keyboard step of the column's edge travels, and the big one under Shift. */
const CFG_WIDTH_STEP = 24
const CFG_WIDTH_BIG = 48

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
  /** Session identity: the workspace file gateway resolves paths by it. */
  readonly sessionId: string
  /** Which workspace to read and write: the root picked at the top of the panel; an empty string means this session's own. */
  readonly workspaceRoot: string
  /** This workspace has a current `.superworker/` record directory, so its project settings can be read and written. */
  readonly initialized: boolean
  /** Whether this pane is visible right now: the read happens only on the pass it becomes visible. */
  readonly active: boolean
  /** The record's lines: candidates for the line picker, running > waiting > newest winning the default. A line's title rides along — the picker names the line the reader's way. */
  readonly cycles: readonly { readonly id: string; readonly title?: string; readonly state: CycleState }[]
  readonly disabledPlugins?: readonly PluggablePluginId[] | undefined
  /**
   * The note line at the bottom of the panel: what this pane has to say. Taking a word back is
   * written in the updater form, and the update clears only when the line still holds exactly the
   * note this pane left — a word another pane left in between is not this pane's to take back.
   */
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
  /** Nodes carrying a non-empty `.superworker/nodes/<id>/config.json` override file. */
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  /** Lightweight node references for the single-pipeline overridden-nodes jump list. */
  readonly nodes?: readonly ConfigNodeRef[] | undefined
  /** Jump to the map, select the given node, and open its right-side Inspector. */
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}

export function ConfigPane(props: ConfigPaneProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, initialized, active, cycles, disabledPlugins = [], width, onWidth, onWidthCommit, includeGlobal = false } = props
  const panelHost: PanelHost = props.host ?? LOCAL_HOST
  /* Every word this pane prints comes from here; the translator reads the active language at call
   * time, so a redraw after a language switch says the new one. */
  const t = useT()
  const [scope, setScope] = React.useState<ConfigPaneScope>(includeGlobal && !initialized ? 'global' : 'project')
  /* The line the line page reads: the reader's own pick. Derived beside the reading, not stored as
   * truth: the in-service line wins until the reader picks, and a line the record no longer has
   * falls back to the reading's own order instead of a stale id squatting in the state. */
  const [picked, setPicked] = React.useState<string | null>(null)
  const line = picked !== null && cycles.some((one) => one.id === picked)
    ? picked
    : (
      cycles.find((one) => one.state === 'running')
      ?? cycles.find((one) => one.state === 'waiting')
      ?? cycles[cycles.length - 1]
    )?.id ?? null
  /* The scope in force: a record with no lines has no line page to offer, and a workspace with
   * no .superworker/ record cannot edit project/line settings. Zero nodes is not that state: an
   * initialized workspace can still edit its project settings before the graph has its first
   * cell. When `includeGlobal` is active, all three scope buttons remain visible (with
   * unavailable ones disabled) so the user can see that project and line scopes exist. */
  const enabledScopes: readonly ConfigPaneScope[] = includeGlobal
    ? (initialized
      ? (cycles.length > 0 ? ['global', ...PROJECT_SCOPES] : ['global', 'project'])
      : ['global'])
    : (cycles.length > 0 ? PROJECT_SCOPES : ['project'])
  const displayedScopes: readonly ConfigPaneScope[] = includeGlobal
    ? ['global', ...PROJECT_SCOPES]
    : enabledScopes
  const scopeNow: ConfigPaneScope = enabledScopes.includes(scope) ? scope : enabledScopes[0]!
  const projectScope: ConfigScope = scopeNow === 'line' ? 'line' : 'project'
  /* The two loads, the pending keys and the locked writes live in the hook
   * (`useConfigLoadsWithWrite`): the whole read → write → read-back road is its own function, out
   * of this component's body, so it can be exercised without the pane around it. */
  const { load, lineLoad, revision, pendingKeys, send, writeProject, writeLine } = useConfigLoadsWithWrite({
    port,
    sessionId,
    workspaceRoot,
    initialized,
    active,
    scope: scopeNow,
    line,
    onNote: props.onNote,
  })

  /* The readings, each drawn only once it really arrived: a failed read is a sentence on the
   * note line, never a page over values nobody read. */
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
  const pluginEventsTarget = initialized && sessionId.length > 0 && scopeNow !== 'global'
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
  }, [port, sessionId, workspaceRoot, props.onNote])

  /* One bundle of what every row of this page shares — the reading, its marker, and the write road —
   * handed whole to the row drawings, so no call site restates the twelve props. */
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
    dismissingEvents,
    onDismissPluginEvent: dismissPluginEvent,
  }
  const held = cycles.find((one) => one.id === line) ?? null
  const overriddenNodes = React.useMemo((): readonly ConfigNodeRef[] => {
    if (scopeNow !== 'line' || line === null) return []
    const cfgSet = props.nodeConfigs
    if (cfgSet === undefined || cfgSet.size === 0) return []
    return (props.nodes ?? []).filter((node) => cfgSet.has(node.id) && node.owners.includes(line))
  }, [scopeNow, line, props.nodeConfigs, props.nodes])
  const standing = scopeNow === 'project' && reading !== null && reading.ok ? reading.preset ?? null : null
  const notice = standing === null ? null : presetStandingWords(t, standing)
  const canComplete = standing !== null && !standing.configUnreadable && standing.missingCode
  const completeStarter = React.useCallback((): void => {
    if (standing === null || standing.configUnreadable || !standing.missingCode) return
    const affected = [
      configLockKey('project', null, '@backfill'),
      ...Object.keys(entries).map((key) => configLockKey('project', null, key)),
    ]
    send(
      () => port.backfillProjectPreset(sessionId, workspaceRoot, standing.globalPreset ?? 'custom'),
      affected,
      { scope: 'project', line: null },
    )
  }, [standing, entries, port, sessionId, workspaceRoot, send])

  const showStage = scopeNow === 'global' || reading !== null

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
                    <div className="superworker-seg" role="group" aria-label={t('config.scope.aria')}>
                      {displayedScopes.map((one) => {
                        const isEnabled = enabledScopes.includes(one)
                        const disabledReason = isEnabled
                          ? undefined
                          : !initialized
                            ? t('config.scope.disabled.no-nodes')
                            : t('config.scope.disabled.no-lines')
                        return (
                          <button
                            key={one}
                            type="button"
                            className="superworker-segbtn"
                            aria-pressed={scopeNow === one}
                            disabled={!isEnabled}
                            title={disabledReason}
                            onClick={() => {
                              if (isEnabled) setScope(one)
                            }}
                          >
                            {t(ALL_SCOPE_WORDS[one])}
                          </button>
                        )
                      })}
                    </div>
                  )}
                {scopeNow === 'line' && held !== null ? <LinePicker cycles={cycles} line={line} onPick={setPicked} /> : null}
                <code className="superworker-cfgband-path">
                  {scopeNow === 'global' ? '~/.superworker/config.json' : scopeNow === 'line' ? 'state.json · policies' : '.superworker/config.json'}
                </code>
              </div>
              {scopeNow === 'global' || page === null ? null : <ConfigTokenRow disabledPlugins={disabledPlugins} entries={entries} />}
            </div>
            <div
              className="superworker-cfgpage"
              role="region"
              aria-label={t('common.settings')}
              tabIndex={0}
            >
              {scopeNow === 'global' ? (
                <div className="superworker-cfg-global">
                  <SettingsSection source={props.prefs} port={port} host={panelHost} />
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
                        onClick={completeStarter}
                      >
                        {notice.complete}
                      </button>
                    ) : null}
                  </div>
                )}
                {page.common.length > 0 ? (
                  <Section
                    block="common"
                    title={t(scopeNow === 'line' ? 'config.section.line.common' : 'config.section.common')}
                    rows={page.common}
                    wiring={wiring}
                  />
                ) : null}
                <ModulesSection page={page} wiring={wiring} />
                {overriddenNodes.length > 0 ? (
                  <OverriddenNodesCard
                    nodes={overriddenNodes}
                    onInspect={props.onInspectNode}
                  />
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
  readonly send: (write: () => Promise<Outcome>, lockKeys: readonly string[], target: WriteTarget) => void
  readonly writeProject: Write
  readonly writeLine: Write
}

/**
 * The config page's two loads and its locked writes, lifted whole out of the pane body so the
 * read → write → read-back road stands as one function, callable without the component: the
 * project page's load, the picked line's load, the note-line bookkeeping both share, and the writes
 * that lock, write, arm their read-back through {@link useWriteReadback} and re-read on landing.
 * The scope and the line come in, so the hook knows which page to read and which lock prefix the
 * pane's pending keys wear.
 */
export function useConfigLoadsWithWrite(options: {
  readonly port: PanelPort
  readonly sessionId: string
  readonly workspaceRoot: string
  /** No current record directory yet: no read starts at all. */
  readonly initialized: boolean
  /** The pane off stage reads nothing: one read costs a tool command. */
  readonly active: boolean
  /** The scope in force; `global` reads neither page here. */
  readonly scope: ConfigPaneScope
  /** The picked line while the line scope stands. */
  readonly line: string | null
  /** The note line this pane speaks on. */
  readonly onNote: React.Dispatch<React.SetStateAction<Note | null>>
}): ConfigLoadsAndWrite {
  const { port, sessionId, workspaceRoot, initialized, active, scope, line } = options
  const locks = useWriteLocks()
  /* The write → read-back → release protocol is the shared one (`write-locks.ts`): this page's
   * scope keys are the project/line lock prefixes. */
  const readback = useWriteReadback(locks)
  const [load, setLoad] = React.useState<Load>({ phase: 'loading' })
  /* The picked line's own reading, beside the wide one: two loads, because the two pages are read
   * for different targets and a refusal of one is not a refusal of the other. The reading carries
   * the line it was read for, so a pick made a moment ago never draws the previous line's values
   * under the new line's name while its own read is in flight. */
  const [lineLoad, setLineLoad] = React.useState<{ readonly line: string; readonly load: Load } | null>(null)
  const [revision, setRevision] = React.useState(0)
  const currentPrefix = configLockPrefix(scope === 'line' ? 'line' : 'project', line)
  const pendingKeys = React.useMemo((): ReadonlySet<string> => {
    const out = new Set<string>()
    for (const key of locks.pending) {
      if (key.startsWith(currentPrefix)) out.add(key.slice(currentPrefix.length))
    }
    return out
  }, [locks.pending, currentPrefix])
  /* This page's own last word on the note line, kept as the exact note object it handed over: a
   * successful read takes back only what this page said, and only while the line still holds that
   * object — a note another pane left in between stays where it is. (The shell's `keep` writes the
   * same discipline for its own notes.) */
  const said = React.useRef<{ readonly who: 'read' | 'write'; readonly note: Note } | null>(null)
  const speak = React.useRef(options.onNote)
  React.useEffect(() => { speak.current = options.onNote }, [options.onNote])
  const note = React.useCallback((next: Note | null | ((held: Note | null) => Note | null)): void => {
    speak.current(next)
  }, [])

  /* One read body for both targets this page reads — the project's own page and the picked line's
   * page differ only in which door they ask and which load they land in. Reading is skipped while the
   * pane is hidden (one read costs a tool command), and the note line's bookkeeping is the same on
   * either: a successful read retracts only the previous failed-read note; the failed-write note is
   * the write's own business — otherwise every refused write would be wiped away on the spot by the
   * re-read that follows, and the reader would see nothing. The retraction is the updater form and
   * clears only while the line still holds this page's own note object. */
  const readInto = React.useCallback((read: () => Promise<SuperworkerConfigReading>, land: (next: Load) => void, prefix: string, startedAt: number): (() => void) => {
    let live = true
    read().then(
      (reading) => {
        if (!live) return
        land({ phase: 'ok', reading })
        if (reading.ok) {
          readback.settle(prefix, startedAt)
          const held = said.current
          if (held !== null && held.who === 'read') {
            said.current = null
            note((onLine) => (onLine === held.note ? null : onLine))
          }
        } else {
          said.current = { who: 'read', note: { kind: 'failure', failure: reading.refusal ?? { code: 'config-unreadable' } } }
          /* The tool's run failed: why is a code, spelled by the shell when the note line is drawn.
           * A refusal carrying nothing at all still reads as "the settings could not be read". */
          note(said.current.note)
        }
      },
      (error: unknown) => {
        if (!live) return
        land({ phase: 'failed', failure: failureOf(error) })
      },
    )
    return () => { live = false }
  }, [note, readback])

  /* The wide page, read only while this pane is actually visible: one read costs a tool command, and
   * panes nobody is looking at need not spend it. */
  React.useEffect(() => {
    if (!initialized || !active || sessionId.length === 0 || scope === 'global') return undefined
    return readInto(
      () => port.readConfig(sessionId, workspaceRoot),
      setLoad,
      configLockPrefix('project', null),
      readback.startedAt(),
    )
  }, [initialized, active, sessionId, workspaceRoot, scope, port, revision, readInto, readback])

  /* The picked line's page, read only while the line scope is the one in hand — the project page
   * costs one read, and a reader who never opens a line should not pay for its chain. Kept a second
   * effect rather than folded into the first so picking another line reads that line alone. */
  React.useEffect(() => {
    if (!initialized || !active || sessionId.length === 0 || scope !== 'line' || line === null) return undefined
    return readInto(
      () => port.readLineConfig(sessionId, workspaceRoot, line),
      (next) => setLineLoad({ line, load: next }),
      configLockPrefix('line', line),
      readback.startedAt(),
    )
  }, [initialized, active, sessionId, workspaceRoot, port, scope, line, revision, readInto, readback])

  /* One write: the tool's word is final, then read again — what controls show always follows the
     re-read copy. No key filtering: unregistered keys are passed through as well, and when the
     tool does not recognize one, its refusal lands on the note line. The loop is the shell's own
     (`writeToNote`); what is this page's is who owns the note and that a re-read follows either
     way. The two doors share the one note loop: the project rows write the project layer, the line
     rows write the picked line's layer — a `null` value meaning "take the entry off", a door both
     layers have. */
  const afterWrite = React.useCallback((left: Note | null): void => {
    /* A silent success takes the page's own last word back — and only while the line still
     * holds it, the same compare the read retraction makes. A word that arrived in the meantime
     * is someone else's; this write has nothing to say over it. */
    if (left === null) {
      const held = said.current
      said.current = null
      if (held !== null) note((onLine) => (onLine === held.note ? null : onLine))
      return
    }
    said.current = left.kind === 'failure' ? { who: 'write', note: left } : null
    note(left)
  }, [note])

  /**
   * One locked write. The lock is taken before the call goes out; a successful answer waits for the
   * post-write read-back, a failure releases at once, and a timeout reports through the same note
   * line without cancelling the write. A late success still bumps the revision so its reading lands.
   */
  const send = React.useCallback((write: () => Promise<Outcome>, lockKeys: readonly string[], target: WriteTarget): void => {
    let token: number | null = null
    token = locks.start(lockKeys, () => {
      if (token !== null) readback.forget(token)
      afterWrite({ kind: 'failure', failure: { code: 'config-write-failed' } })
    })
    if (token === null) return
    void writeToNote(write, {
      note: afterWrite,
      after: (landed) => {
        if (landed) readback.arm(token, configLockPrefix(target.scope, target.line))
        else locks.release(token)
        setRevision((round) => round + 1)
      },
    })
  }, [afterWrite, locks.active, locks.release, locks.start, readback])

  const writeProject = React.useCallback<Write>((key, next, host): void => {
    send(
      () => next === null
        ? port.unsetConfig(sessionId, workspaceRoot, key, host ?? '')
        : port.setConfig(sessionId, workspaceRoot, key, next),
      [configLockKey('project', null, key)],
      { scope: 'project', line: null },
    )
  }, [port, sessionId, workspaceRoot, send])

  const writeLine = React.useCallback<Write>((key, value, host): void => {
    if (line === null) return
    send(
      () => value === null
        ? port.unsetLineConfig(sessionId, workspaceRoot, line, key, host ?? '')
        : port.setLineConfig(sessionId, workspaceRoot, line, key, value),
      [configLockKey('line', line, key)],
      { scope: 'line', line },
    )
  }, [port, sessionId, workspaceRoot, line, send])

  return { load, lineLoad, revision, pendingKeys, send, writeProject, writeLine }
}

/** The scope band's token-footprint row: the shared bar (`widgets.tsx`), wearing this sheet's own face inside the band. */
function ConfigTokenRow(props: {
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
}): React.ReactElement {
  return (
    <TokenFootprintBar
      face="superworker-cfgband-token"
      disabledPlugins={props.disabledPlugins}
      entries={props.entries}
    />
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

function OverriddenNodesCard(props: {
  readonly nodes: readonly ConfigNodeRef[]
  readonly onInspect?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  return (
    <section className="superworker-cfgsec" data-block="overridden-nodes">
      <CollapseCard
        cardClass="superworker-cfgmod"
        headClass="superworker-cfgmod-head"
        chevronClass="superworker-cfgmod-chevbtn"
        bodyClass="superworker-cfgmod-body"
        chevronFace={() => <ChevronMark className="superworker-cfgmod-chevron" />}
        chevronLabel={t('config.line.overridden-nodes')}
        canExpand
        hasBody
        cardData={{ 'data-block': 'overridden-nodes' }}
        title={(
          <div className="superworker-cfgmod-title">
            <span className="superworker-cfgadvname">{t('config.line.overridden-nodes')}</span>
          </div>
        )}
        right={(
          <div className="superworker-cfgmod-end">
            <span className="superworker-cfgmod-override-pill superworker-num">
              {t('config.section.line.overridden', { count: String(props.nodes.length) })}
            </span>
          </div>
        )}
      >
        <div className="superworker-cfgnodes">
          {props.nodes.map((node) => (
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
      </CollapseCard>
    </section>
  )
}

/**
 * The line picker in the scope band: the pill every view answers "which line am I reading" through.
 * The pill names the picked line the record's way (its title, or its id when none was written), the
 * list stands the record's lines in two labelled groups — the work still in play, then the delivered
 * ones — every line a row, whether or not it holds a cell yet (a line just opened is exactly the one
 * that needs its knobs set). The state word beside the pill says whether that line is in service.
 * The list is pinned to the pill's viewport box, since the page scrolls under it.
 */
function LinePicker(props: {
  readonly cycles: readonly { readonly id: string; readonly title?: string; readonly state: CycleState }[]
  readonly disabledPlugins?: readonly PluggablePluginId[] | undefined
  readonly line: string | null
  readonly onPick: (id: string) => void
}): React.ReactElement {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const held = props.cycles.find((one) => one.id === props.line) ?? null
  const stateClass = held?.state === 'running'
    ? ' is-live'
    : held?.state === 'waiting'
      ? ' is-waiting'
      : ''
  /* The list's two groups: the work still in play in the record's own order, then the delivered
   * ones. Labels are drawn only while both groups hold a line — a lone group is the list's own
   * shape, and a header over it would say what the list already shows. */
  const inPlay = props.cycles.filter((one) => one.state !== 'archived')
  const delivered = props.cycles.filter((one) => one.state === 'archived')
  const labelled = inPlay.length > 0 && delivered.length > 0
  const rowsOf = (list: typeof inPlay, group: string | undefined) => list.map((one) => ({
    id: one.id,
    /* The run mark says a round is in hand on that line right now — the head's word reads the
     * picked line's whole state, so the mark stays for the one state it names exactly. */
    mark: one.state === 'running',
    name: lineName(one.title, one.id),
    hover: lineHover(one.title, one.id),
    group,
  }))
  const rows = [
    ...rowsOf(inPlay, labelled ? t('config.line.group.open') : undefined),
    ...rowsOf(delivered, labelled ? t('config.line.group.archived') : undefined),
  ]
  return (
    <span className="superworker-cfgline">
      <LensControl
        pillAria={t('config.line.pick.aria')}
        popAria={t('config.line.pick.aria')}
        label={held === null ? '' : lineName(held.title, held.id)}
        hover={held === null ? undefined : lineHover(held.title, held.id)}
        open={open}
        onToggle={() => setOpen((value) => !value)}
        anchor="fixed"
        markTitle={t('state.running')}
        picked={props.line}
        rows={rows}
        onPick={(id) => {
          props.onPick(id)
          setOpen(false)
        }}
      />
      {held === null ? null : (
        <span className={`superworker-linehead-state${stateClass}`}>
          {t(LINE_STATE_WORDS[held.state])}
        </span>
      )}
    </span>
  )
}
