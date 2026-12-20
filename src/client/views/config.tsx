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
  configText,
  configPageOf,
  LOCAL_HOST,
  localizedConfigOption,
  modelHostOf,
  overriddenOn,
  pickState,
  PLAIN_NUM_KEYS,
  pluginEventsFor,
  routeGroupsOf,
  routeOfHost,
  routeStatedOn,
  routeState,
  routesOfferableFor,
  rowWords,
  withRouteOfHost,
  type ConfigPage,
  type ConfigPluginPair,
  type ConfigRow,
  type ConfigScope,
} from '../shared/config-rows.ts'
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
import { ChevronMark, CollapseCard, CommitNumberInput, CountModeInput, Grip, LensControl, PaneFrame, TokenFootprintBar, wholeCountCommit } from '../shared/widgets.tsx'
import { useWriteLocks, useWriteReadback } from '../shared/write-locks.ts'

/** The two project/line scopes, in the order the band offers them. */
const PROJECT_SCOPES: readonly ConfigScope[] = ['project', 'line']

type ConfigPaneScope = 'global' | ConfigScope

/** How far one keyboard step of the column's edge travels, and the big one under Shift. */
const CFG_WIDTH_STEP = 24
const CFG_WIDTH_BIG = 48

/**
 * A config row's lock identity: the scope, the picked line when the scope is a line, and the key.
 * The same key under another scope or line is an independent write.
 */
function configLockPrefix(scope: ConfigScope, line: string | null): string {
  return scope === 'line' ? `line:${line ?? ''}:` : 'project:'
}

function configLockKey(scope: ConfigScope, line: string | null, key: string): string {
  return `${configLockPrefix(scope, line)}${key}`
}

interface WriteTarget {
  readonly scope: ConfigScope
  readonly line: string | null
}

type Load = LoadOf<SuperworkerConfigReading>

/**
 * One write's road: a value onto the scope's layer, or `null` to take the entry off it. The scope
 * hands its own door in, so a row never learns there are two.
 *
 * The third argument names the host whose entry a host-keyed round is about (`model`): a reset there
 * drops that one host's route and leaves every other host's alone. A round that is not keyed by host
 * passes none, and the whole entry is written or taken off.
 */
type Write = (key: string, value: string | null, host?: string) => void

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
                  <SettingsSection source={props.prefs} port={port} />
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

/**
 * What every row of one page's run shares: the reading, its marker, and the write road. The row
 * drawings take the bundle whole, so no call site restates the twelve props apiece.
 */
interface RowWiring {
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined
  readonly routes: readonly ModelRoute[]
  readonly host: PanelHost
  readonly revision: number
  readonly scope: ConfigScope
  readonly line: string | null
  readonly pendingKeys: ReadonlySet<string>
  readonly write: Write
  readonly pluginEvents: readonly PluginEventRecord[]
  readonly dismissingEvents: ReadonlySet<string>
  readonly onDismissPluginEvent: (cycle: string, plugin: string) => void
}

/** One run of rows over the page's shared wiring: every drawing of rows funnels through this one. */
function Rows(props: {
  readonly rows: readonly ConfigRow[]
  readonly wiring: RowWiring
  /** A row drawn dimmed under the page's own rule; the wiring carries no such rule. */
  readonly dimmedOf?: (row: ConfigRow) => boolean
}): React.ReactElement {
  return (
    <React.Fragment>
      {props.rows.map((row) => (
        <Row
          key={row.key}
          row={row}
          entry={props.wiring.entries[row.key]}
          entries={props.wiring.entries}
          globalEntry={props.wiring.globalEntries?.[row.key]}
          routes={props.wiring.routes}
          host={props.wiring.host}
          revision={props.wiring.revision}
          idPrefix="cfg-note"
          scope={props.wiring.scope}
          dimmed={props.dimmedOf?.(row)}
          pending={props.wiring.pendingKeys.has(row.key)}
          write={props.wiring.write}
        />
      ))}
    </React.Fragment>
  )
}

/** One named run of rows: its head, then the two-column grid the rows stand in. */
function Section(props: {
  /** Which block this is, as the page's own name for it: tests and probes read it, and the sheet keys nothing off it. */
  readonly block: string
  readonly title: string
  readonly rows: readonly ConfigRow[]
  readonly wiring: RowWiring
}): React.ReactElement {
  return (
    <section className="superworker-cfgsec" data-block={props.block}>
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">{props.title}</h2>
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgrows">
        <Rows rows={props.rows} wiring={props.wiring} />
      </div>
    </section>
  )
}

function countOverriddenKeys(
  keys: readonly string[],
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined,
): number {
  let count = 0
  for (const key of keys) {
    if (overriddenOn(entries[key], scope, globalEntries?.[key])) count += 1
  }
  return count
}

/** One folded module card: the shared shell (`widgets.tsx`) wears this page's classes and hands the
 * head's contents and the body back to the caller. */
function ModuleCard(props: {
  readonly block: string
  readonly title: string
  readonly desc: string
  readonly canExpand: boolean
  readonly overrideCount?: number | undefined
  readonly rightControl?: React.ReactNode
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  return (
    <CollapseCard
      cardClass="superworker-cfgmod"
      headClass="superworker-cfgmod-head"
      chevronClass="superworker-cfgmod-chevbtn"
      bodyClass="superworker-cfgmod-body"
      chevronFace={() => <ChevronMark className="superworker-cfgmod-chevron" />}
      chevronLabel={props.title}
      canExpand={props.canExpand}
      hasBody={props.children !== undefined}
      lockedClass=" is-collapsed-locked"
      cardData={{ 'data-block': props.block }}
      title={(
        <div className="superworker-cfgmod-title">
          <span className="superworker-cfgadvname">{props.title}</span>
          <span className="superworker-cfgadvcaption">{props.desc}</span>
        </div>
      )}
      right={(
        <div className="superworker-cfgmod-end">
          {props.overrideCount !== undefined && props.overrideCount > 0 ? (
            <span className="superworker-cfgmod-override-pill">
              {t('config.section.line.overridden', { count: String(props.overrideCount) })}
            </span>
          ) : null}
          {props.rightControl}
        </div>
      )}
    >
      {props.children}
    </CollapseCard>
  )
}

function PluginEventChip(props: {
  readonly event: PluginEventRecord
  readonly showCycle: boolean
  readonly dismissing: boolean
  readonly onDismiss: (cycle: string, plugin: string) => void
}): React.ReactElement {
  const t = useT()
  const { event } = props
  const action = t(event.kind === 'fallback' ? 'config.plugin-event.fallback' : 'config.plugin-event.skipped')
  const route = event.kind === 'fallback' && event.actualHost !== undefined
    ? `${event.targetHost} → ${event.actualHost}`
    : event.targetHost
  return (
    <span className="superworker-cfgmod-event" data-kind={event.kind} data-plugin={event.plugin} data-cycle={event.cycle}>
      <span className="superworker-cfgmod-event-action">{action}</span>
      <span className="superworker-cfgmod-event-host">{route}</span>
      {event.count > 1 ? <span className="superworker-cfgmod-event-count">{`×${String(event.count)}`}</span> : null}
      {props.showCycle ? <span className="superworker-cfgmod-event-cycle">{event.cycle}</span> : null}
      <button
        type="button"
        className="superworker-cfgmod-event-dismiss"
        aria-label={t('config.plugin-event.dismiss')}
        title={t('config.plugin-event.dismiss')}
        aria-disabled={props.dismissing ? true : undefined}
        aria-busy={props.dismissing ? true : undefined}
        onClick={() => {
          if (props.dismissing) return
          props.onDismiss(event.cycle, event.plugin)
        }}
      >
        ×
      </button>
    </span>
  )
}

function PluginPairRows(props: {
  readonly pair: ConfigPluginPair
  readonly wiring: RowWiring
}): React.ReactElement {
  const { pluginId, switchRow, limitRow, extraRows } = props.pair
  const switchEntry = props.wiring.entries[switchRow.key]
  const subRows: ConfigRow[] = switchEntry?.value === 'on'
    ? [
      ...(limitRow === null ? [] : [limitRow]),
      ...(extraRows ?? []),
    ]
    : []
  const events = pluginId === undefined
    ? []
    : pluginEventsFor(props.wiring.pluginEvents, pluginId, props.wiring.scope, props.wiring.line)
  return (
    <div className="superworker-cfgmod-pair">
      <Rows rows={[switchRow]} wiring={props.wiring} />
      {events.length > 0 ? (
        <div className="superworker-cfgmod-events">
          {events.map((event) => (
            <PluginEventChip
              key={`${event.cycle}:${event.plugin}`}
              event={event}
              showCycle={props.wiring.scope === 'project'}
              dismissing={props.wiring.dismissingEvents.has(`${event.cycle}\0${event.plugin}`)}
              onDismiss={props.wiring.onDismissPluginEvent}
            />
          ))}
        </div>
      ) : null}
      {subRows.length > 0 ? (
        <div className="superworker-cfgmod-inline-sub">
          <Rows rows={subRows} wiring={props.wiring} />
        </div>
      ) : null}
    </div>
  )
}

function ModulesSection(props: {
  readonly page: ConfigPage
  readonly wiring: RowWiring
}): React.ReactElement | null {
  const t = useT()
  const { modules } = props.page
  const { entries, scope, globalEntries, pendingKeys, write } = props.wiring
  const hasKit = modules.kitSwitch !== null || modules.kitKnobs.length > 0 || modules.kitPlugins.length > 0
  const hasReview = modules.reviewRows.length > 0 || modules.acceptance !== null
  const hasGeneral = modules.generalRows.length > 0
  if (!hasKit && !hasReview && !hasGeneral) return null

  const kitSwitch = modules.kitSwitch
  const kitEntry = kitSwitch === null ? undefined : entries[kitSwitch.key]
  const kitOn = kitEntry === undefined || kitEntry.value === 'on'
  const kitOverridden = kitSwitch !== null && overriddenOn(kitEntry, scope, globalEntries?.[kitSwitch.key])
  const kitBodyCount = modules.kitKnobs.length + modules.kitPlugins.length

  const kitKeys = [
    ...(kitSwitch ? [kitSwitch.key] : []),
    ...modules.kitKnobs.map((row) => row.key),
    ...modules.kitPlugins.flatMap((pair) => [
      pair.switchRow.key,
      ...(pair.limitRow ? [pair.limitRow.key] : []),
      ...(pair.extraRows ?? []).map((row) => row.key),
    ]),
  ]
  const kitOverrideCount = scope === 'line'
    ? countOverriddenKeys(kitKeys, entries, scope, globalEntries)
    : 0

  const reviewKeys = [
    ...modules.reviewRows.map((row) => row.key),
    ...(modules.acceptance
      ? (modules.acceptance.limitRow ? [modules.acceptance.switchRow.key, modules.acceptance.limitRow.key] : [modules.acceptance.switchRow.key])
      : []),
  ]
  const reviewOverrideCount = scope === 'line'
    ? countOverriddenKeys(reviewKeys, entries, scope, globalEntries)
    : 0
  const roundsZero = entries['node_review_rounds']?.value === '0'

  return (
    <section className="superworker-cfgsec" data-block="modules">
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">
          {t(scope === 'line' ? 'config.section.line.modules' : 'config.section.modules')}
        </h2>
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgmods">
        {hasKit ? (
          <ModuleCard
            block="kit"
            title={t('config.section.kit')}
            desc={t('config.section.kit.desc')}
            canExpand={kitOn && kitBodyCount > 0}
            overrideCount={kitOverrideCount}
            rightControl={kitSwitch === null ? undefined : (
              <div className="superworker-cfgmod-kitctrl">
                {kitOverridden ? (
                  <button
                    type="button"
                    className="superworker-cfgreset"
                    aria-disabled={pendingKeys.has(kitSwitch.key) ? true : undefined}
                    aria-busy={pendingKeys.has(kitSwitch.key) ? true : undefined}
                    onClick={() => write(kitSwitch.key, null)}
                  >
                    {t(scope === 'project' ? 'config.action.reset' : 'config.action.inherit')}
                  </button>
                ) : null}
                <Toggle
                  row={kitSwitch}
                  entry={kitEntry}
                  noteId={`cfg-note-${kitSwitch.key}`}
                  pending={pendingKeys.has(kitSwitch.key)}
                  write={write}
                />
              </div>
            )}
          >
            {modules.kitKnobs.length > 0 ? (
              <div className="superworker-cfgrows">
                <Rows rows={modules.kitKnobs} wiring={props.wiring} />
              </div>
            ) : null}
            {modules.kitPlugins.map((pair) => (
              <PluginPairRows
                key={pair.switchRow.key}
                pair={pair}
                wiring={props.wiring}
              />
            ))}
          </ModuleCard>
        ) : null}

        {hasReview ? (
          <ModuleCard
            block="review"
            title={t('config.section.node-review')}
            desc={t('config.section.node-review.desc')}
            canExpand
            overrideCount={reviewOverrideCount}
          >
            {modules.reviewRows.length > 0 ? (
              <div className="superworker-cfgrows">
                <Rows
                  rows={modules.reviewRows}
                  wiring={props.wiring}
                  dimmedOf={(row) => row.key === 'on_review_limit' && roundsZero}
                />
              </div>
            ) : null}
            {modules.acceptance === null ? null : (
              <PluginPairRows pair={modules.acceptance} wiring={props.wiring} />
            )}
          </ModuleCard>
        ) : null}

        {hasGeneral ? (
          <ModuleCard
            block="general"
            title={t('config.section.general')}
            desc={t('config.section.general.desc')}
            canExpand
          >
            <div className="superworker-cfgrows">
              <Rows rows={modules.generalRows} wiring={props.wiring} />
            </div>
          </ModuleCard>
        ) : null}
      </div>
    </section>
  )
}

/**
 * One settings row: the key's name over its one sentence, the control at the right, and the way off
 * this layer set before the control, so the button's appearance moves only the space to its left —
 * the box a reader types in holds still.
 * The project's page and a line's draw through this one shell — what differs between them is the
 * entry's own layer and what an empty commit means, and both arrive from the scope rather than as a
 * second copy of the row.
 *
 * A row whose parent is not in force draws its control grayed under the dependency word: the
 * disabled state is the fieldset's own, so every control inside it — picker, box, switch —
 * stands dead together, and the record's word for the parent it waits for is
 * spelled beside the name rather than as a second sentence under the row.
 */
function Row(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  /** Every entry of this page: a `model` row reads this page's `host` to know whose route it states. */
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntry?: ConfigEntry | undefined
  /** The host's live route list; empty on a host with no model registry, which types the route instead. */
  readonly routes: readonly ModelRoute[]
  readonly host: PanelHost
  readonly revision: number
  /** The prefix the control's description id wears: the two scopes name their rows separately. */
  readonly idPrefix: string
  readonly scope: ConfigScope
  readonly dimmed?: boolean | undefined
  /** This key's write is settling: every control in the row waits, while keeping its focus. */
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const { row, entry, scope } = props
  const localHost = props.host
  const noteId = `${props.idPrefix}-${row.key}`
  const words = rowWords(t, row, localHost)
  /* A `model` row states one host's entry, and which host that is comes from the page: a line's own
   * `host` when the line page names one, this panel's own harness otherwise. Only this harness's
   * routes are ever offered as choices — another host's are a vocabulary this product does not serve,
   * so that entry is typed instead of listed. */
  const modelHost = row.kind === 'model' ? modelHostOf(props.entries, scope, localHost, row.key) : localHost
  /* Whether this row is overridden *for the host it speaks for*. Every other row asks the layer
   * alone; a host-keyed cell cannot, because the layer may well hold entries for other hosts while
   * stating nothing about this one — and "reset" there must not be offered, since the button would
   * drop all of them. */
  const overridden = row.kind === 'model'
    ? routeStatedOn(entry, scope, modelHost, props.globalEntry, localHost)
    : overriddenOn(entry, scope, props.globalEntry)
  const gate = row.gate
  const disabled = gate !== undefined || props.dimmed === true
  const nameClass = overridden ? ' is-override' : ''
  const pending = props.pending
  const offerRoutes = row.kind === 'model' && routesOfferableFor(modelHost, localHost) && props.routes.length > 0
  const control = (
    <React.Fragment>
      {row.kind === 'pick'
        ? <Pick row={row} entry={entry} noteId={noteId} pending={pending} write={props.write} />
        : row.kind === 'num'
          ? <NumberBox row={row} entry={entry} noteId={noteId} revision={props.revision} scope={scope} overridden={overridden} pending={pending} write={props.write} />
          : row.kind === 'toggle'
            ? <Toggle row={row} entry={entry} noteId={noteId} pending={pending} write={props.write} />
            : offerRoutes
              /* This harness's own routes, offered from its own registry; the row's value is the entry
               * this host holds in the layer's host-keyed map. */
              ? <ModelPick row={row} entry={entry} host={modelHost} localHost={localHost} routes={props.routes} noteId={noteId} scope={scope} overridden={overridden} pending={pending} write={props.write} />
              : row.kind === 'model'
                /* Either the route belongs to another harness (so this product has no catalog to offer)
                 * or this one has no registry to read: a typed box in both cases, never a list that
                 * pretends to know another host's models. */
                ? <ModelText row={row} entry={entry} host={modelHost} localHost={localHost} noteId={noteId} overridden={overridden} pending={pending} write={props.write} />
                : <TextBox row={row} entry={entry} noteId={noteId} revision={props.revision} overridden={overridden} pending={pending} write={props.write} />}
    </React.Fragment>
  )
  return (
    <div
      className={`superworker-cfgrow${disabled ? ' is-gated' : ''}${pending ? ' is-pending' : ''}`}
      data-key={row.key}
      data-override={overridden ? '' : undefined}
      aria-busy={pending ? true : undefined}
    >
      <div className="superworker-cfgrowname">
        {/* The key itself rides along as the hint: the name is the reader's word, the record's word is what the tool takes. */}
        <span className="superworker-cfgrowlabel">
          <span className={`superworker-setlabel${nameClass}`} title={row.name === null ? undefined : row.key}>{words.name}</span>
          {gate === undefined ? null : <span className="superworker-cfgrownote">{t('config.dep.hint', { knob: gate.knob })}</span>}
        </span>
        <span className="superworker-setcaption" id={noteId}>{words.caption}</span>
      </div>
      <div className="superworker-cfgrowvalue">
        {/* The way off this layer stands before the control: the cell hugs the row's right edge, so
         * the button's appearance and exit move only the space to its left — the control's own right
         * edge holds still. The grayed state is the browser's own disabled semantics on the control
         * alone: the button stays live outside the fieldset, since taking a gated row's entry off is
         * allowed whatever its parent is doing. */}
        {overridden ? (
          <button
            type="button"
            className="superworker-cfgreset"
            aria-disabled={pending ? true : undefined}
            aria-busy={pending ? true : undefined}
            onClick={() => props.write(row.key, null, row.kind === 'model' ? modelHost : undefined)}
          >
            {t(scope === 'project' ? 'config.action.reset' : 'config.action.inherit')}
          </button>
        ) : null}
        {/* The grayed state rides the one fieldset, so no control learns about gating on its own; the
         * fieldset's chrome is reset in the sheet. */}
        {!disabled ? control : <fieldset className="superworker-cfggate" disabled>{control}</fieldset>}
      </div>
    </div>
  )
}

function Pick(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const pick = pickState(props.entry, props.row.options ?? [])
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        aria-disabled={props.pending ? true : undefined}
        aria-busy={props.pending ? true : undefined}
        value={pick.value}
        onChange={(event) => {
          if (props.pending) return
          if (event.target.value === pick.value) return
          props.write(props.row.key, event.target.value)
        }}
      >
        {/* No value: leave an empty slot for it to land on, so the browser does not pick the first option; this option is not offered for picking. */}
        {pick.value === '' ? <option value="" hidden /> : null}
        {(props.row.options ?? []).map((option) => (
          <option key={option} value={option}>{localizedConfigOption(t, props.row.key, option)}</option>
        ))}
        {/* A value in the reading but not among the options: laid out as its own option, keeping the view consistent with the record. */}
        {pick.extra === null ? null : <option value={pick.extra}>{pick.extra}</option>}
      </select>
    </span>
  )
}

/**
 * The route control: the host's own model catalogue, grouped by provider, with the value spelled the
 * way the engine carries it (`provider/model`) and the label the provider's own name for the model.
 *
 * The one choice that is not a route is the empty one, and what it means is the layer's own: a line
 * says "inherit the project", the project says "the host's own default model". `scope` carries that,
 * because the same control stands on both pages and one word over both would leave the reader unable
 * to tell which of the two they are choosing.
 *
 * A value in the reading that the catalogue does not offer is drawn as its own option rather than
 * snapped away (`routeState`'s rule): the record is the truth, and a route the host stopped advertising
 * is exactly the one a reader needs to see in order to change it.
 */
function ModelPick(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  /** The host whose entry this row states: the page's own line host, or this panel's harness. */
  readonly host: string
  readonly localHost: PanelHost
  readonly routes: readonly ModelRoute[]
  readonly noteId: string
  /** Which page this row stands on: the empty choice means the layer below a line, and the host's own default on a project. */
  readonly scope: ConfigScope
  /** Whether the value in force lives on the page's own layer: only then is the empty choice a write. */
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = routeState(props.entry, props.routes, props.host, props.localHost)
  const groups = routeGroupsOf(props.routes)
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        aria-disabled={props.pending ? true : undefined}
        aria-busy={props.pending ? true : undefined}
        value={held.value}
        onChange={(event) => {
          if (props.pending) return
          const next = event.target.value
          /* The empty choice is the way off this layer: offered always, spent only when there is
           * something on this layer to take off. */
          if (next === '') {
            if (props.overridden) props.write(props.row.key, null, props.host)
            return
          }
          if (next === held.value) return
          /* Only this host's entry is written. The engine lays it onto the layer's own cell host by
           * host, so an entry this layer already stated for another host survives, and one it never
           * stated keeps following the layer below instead of being frozen here. */
          props.write(props.row.key, withRouteOfHost(props.host, next))
        }}
      >
        <option value="">{t(props.scope === 'line' ? 'config.model.inherit' : 'config.model.host-default')}</option>
        {held.extra === null ? null : <option value={held.extra}>{held.extra}</option>}
        {groups.map((group) => (
          <optgroup key={group.provider} label={group.name}>
            {group.models.map((model) => (
              <option key={model.value} value={model.value}>{model.name}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </span>
  )
}

/**
 * The route of a host whose vocabulary this panel does not serve: a typed word, written into that
 * host's entry of the layer's map without touching any other host's entry.
 *
 * This is not a fallback for a missing feature — it is the honest control. A route is a word only the
 * host that serves it can resolve, so this product listing another harness's models would mean keeping
 * a copy of another product's catalog, and that copy would rot the moment that product changed its
 * line-up. The reader types the word their other harness understands; this panel stores it faithfully
 * and never judges it.
 */
function ModelText(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly host: string
  readonly localHost: PanelHost
  readonly noteId: string
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = routeOfHost(props.entry, props.host, props.localHost)
  const [draft, setDraft] = React.useState<string | null>(null)
  // A re-read after the write replaces the box's copy: a refused word never squats here.
  React.useEffect(() => setDraft(null), [held])
  const value = draft ?? held
  const commit = (): void => {
    if (props.pending) return
    if (draft === null) return
    setDraft(null)
    if (draft === held) return
    /* Clearing the box takes this one host's entry off, not the whole cell: `props.host` travels with
     * the unset so the other hosts keep the routes this layer already states for them. */
    props.write(
      props.row.key,
      draft.length === 0 ? null : withRouteOfHost(props.host, draft),
      draft.length === 0 ? props.host : undefined,
    )
  }
  return (
    <span className="superworker-pick">
      <input
        type="text"
        className="superworker-textbox"
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        aria-disabled={props.pending ? true : undefined}
        aria-busy={props.pending ? true : undefined}
        value={value}
        placeholder={props.host}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </span>
  )
}

/**
 * The number control: writes only on commit (Enter or blur); keystrokes in between live only in the box.
 *
 * `revision` flips on every write, and on each flip the box swaps to the re-read copy — a refused
 * number does not squat in the box. The caller's commit rule hands back whether it was taken at all,
 * and a refused one puts the reading's copy back on the spot.
 *
 * The box takes whole numbers only, at the row's own floor: a limit that is not a whole number is a
 * refusal on this page rather than a word the tool has to have rejected.
 *
 * A row whose states are answers of their own (`modeCount`, the two review caps) draws the state
 * pick and the stepped count instead of one bare box: the pick names the states — the line's way
 * off its layer, the cap's pass state, the fixed word, no bound — and the box states the count
 * alone, dead under every other state, so no state hides in an empty box or a typed 0.
 *
 * A number box cannot hold the tool's dash: such a row draws as unset instead — the reading says no
 * number stands there, and the box says the same.
 */
function NumberBox(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly revision: number
  readonly scope: ConfigScope
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = configText(props.entry)
  const numeric = held.length > 0 && Number.isFinite(Number(held))
  const floor = props.row.min ?? 1
  if (props.row.modeCount === true) {
    return (
      <CountModeInput
        held={held}
        floor={floor}
        fixedWord={t(props.row.fixedWord ?? 'config.count.fixed')}
        lineInherit={props.scope === 'line'}
        label={rowWords(t, props.row).name}
        describedBy={props.noteId}
        revision={props.revision}
        pending={props.pending}
        write={(value) => {
          /* The line's empty choice is the way off this layer, spent only when something stands on
           * it to take off — a chain value shown here is not this layer's own. */
          if (value === null) {
            if (props.overridden) props.write(props.row.key, null)
            return
          }
          props.write(props.row.key, value)
        }}
      />
    )
  }
  /* An ordinary line number row (the width) keeps the dictionary's "unset" — the prototype does the
   * same and it is not this row's fact; only a plugin's own limit row names the layer it inherits. */
  const inherits = props.scope === 'line' && props.row.plug !== undefined
  return (
    <CommitNumberInput
      held={held}
      unset={!numeric}
      min={floor}
      stepper={!PLAIN_NUM_KEYS.includes(props.row.key)}
      placeholder={inherits ? t('config.threshold.inherit') : undefined}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      pending={props.pending}
      onCommit={(typed) => {
        if (props.pending) return true
        return wholeCountCommit({
          typed,
          held,
          floor,
          empty: () => {
            /* The empty box is the way off whichever layer this is; nothing stands on this layer to
             * take off, so nothing is written. */
            if (!props.overridden) return false
            props.write(props.row.key, null)
            return true
          },
          write: (value) => props.write(props.row.key, value),
        })
      }}
    />
  )
}

/**
 * The text control: the number control's commit rules on the shared input — writes only on commit
 * (Enter or blur), keystrokes in between live only in the box, and a refused commit puts the reading
 * back.
 *
 * The tool marks an empty entry with its own word (a dash). A row whose value lives on this page's
 * layer can take the entry off, so such a row reads as blank and an empty commit is that door; a row
 * inherited from below shows the reading as it stands and an empty commit is no change.
 */
function TextBox(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly revision: number
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = configText(props.entry)
  const unset = held.length === 0 || held === '-'
  return (
    <CommitNumberInput
      type="text"
      spellCheck={false}
      className="superworker-cfgtext"
      held={unset ? '' : held}
      unset={unset}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      pending={props.pending}
      onCommit={(typed) => {
        if (props.pending) return true
        if (typed.length === 0) {
          if (unset || !props.overridden) return false
          props.write(props.row.key, null)
          return true
        }
        if (typed === held) return true
        props.write(props.row.key, typed)
        return true
      }}
    />
  )
}

/**
 * The on / off control: a switch in DSH's own shape — the same track and thumb the settings
 * section's rows wear, the checked track the theme's link ink. The control is two-state, and the
 * press writes the opposite of what the chain carries; the way off this layer is the row's reset
 * button, which stands beside the control exactly while this layer holds a value, so one press
 * never has to mean two things.
 */
function Toggle(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const on = configText(props.entry) === 'on'
  return (
    <button
      type="button"
      className="superworker-cfgswitch"
      role="switch"
      aria-checked={on}
      aria-label={rowWords(t, props.row).name}
      aria-describedby={props.noteId}
      aria-disabled={props.pending ? true : undefined}
      aria-busy={props.pending ? true : undefined}
      onClick={() => {
        if (props.pending) return
        props.write(props.row.key, on ? 'off' : 'on')
      }}
    >
      <span className="superworker-cfgswthumb" />
    </button>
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
