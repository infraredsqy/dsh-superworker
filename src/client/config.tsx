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
 * Four states are drawn on the row and nowhere else. A value set on the scope's own layer takes the
 * override ink and a plain text button that drops it (重置 on the project, 恢复继承 on a line). A
 * plugin that is on and states no limit takes the warning ink, a triangle beside
 * its name, and a one-press button that fills the limit the declaration recommends. A row whose
 * parent is not in force draws its control grayed under the dependency word. The folded
 * advanced head says the same two things about what is inside it, so a closed block never hides a
 * warning.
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
 * changing the width by 2Δ with the center fixed, and the dragged width remembered in the settings
 * document like every other place-the-reader-was value. The column caps at the stage it stands in,
 * so a narrow pane simply reads the column full width.
 */
import * as React from 'react'
import type { ConfigEntry, SuperworkerConfigReading } from '../host/project-config.ts'
import type { ModelRoute } from '../host/seams.ts'
import { CONFIG_WIDTH_DEFAULT, CONFIG_WIDTH_MAX, CONFIG_WIDTH_MIN } from '../host/settings-fields.ts'
import type { CycleState } from '../model/contract.ts'
import {
  configPageOf,
  localizedConfigOption,
  overriddenOn,
  pickState,
  PLAIN_NUM_KEYS,
  routeGroupsOf,
  routeState,
  rowWords,
  SCOPE_WORDS,
  UNLIMITED_VALUE,
  type ConfigPage,
  type ConfigPluginPair,
  type ConfigRow,
  type ConfigScope,
} from './config-rows.ts'
import type { PanelPort } from './data.ts'
import { failureOf } from './failure.ts'
import type { Outcome } from './failure.ts'
import { useT } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { lineHover, lineName } from './nodes.ts'
import type { Load as LoadOf, Note } from './outcome.ts'
import { writeToNote } from './outcome.ts'
import { clampConfigWidth, type PluggablePluginId } from './prefs.ts'
import { estimateTokenFootprint, TOKEN_LEVEL_KEYS } from './token-footprint.ts'
import { presetStandingWords } from './words.ts'
import { CommitNumberInput, Grip, LensControl, PaneFrame } from './widgets.tsx'

/** The two words of the on / off control, as keys; the pressed one states the value the tool holds. */
const SIDES: readonly (readonly [WordKey, boolean])[] = [['config.toggle.on', true], ['config.toggle.off', false]]

/** The two scopes, in the order the band offers them: the project's defaults, then one line. */
const SCOPES: readonly ConfigScope[] = ['project', 'line']

/** How far one keyboard step of the column's edge travels, and the big one under Shift. */
const CFG_WIDTH_STEP = 24
const CFG_WIDTH_BIG = 48

/**
 * What the line picker's head says about the picked line: the record's own five state words, one key
 * per word. Which word a line wears is the model's one derivation (`CycleReading.state`); this table
 * only says it in the reader's language.
 */
const LINE_STATE_WORDS: Readonly<Record<CycleState, WordKey>> = {
  running: 'config.line.state.running',
  waiting: 'config.line.state.waiting',
  paused: 'config.line.state.paused',
  archived: 'config.line.state.archived',
  idle: 'config.line.state.idle',
}

/** How far this pane's own read has got; the shape is the client's one reading-of-a-read. */
type Load = LoadOf<SuperworkerConfigReading>

/**
 * One write's road: a value onto the scope's layer, or `null` to take the entry off it. The scope
 * hands its own door in, so a row never learns there are two.
 */
type Write = (key: string, value: string | null) => void

export interface ConfigPaneProps {
  readonly port: PanelPort
  /** Session identity: the workspace file gateway resolves paths by it. */
  readonly sessionId: string
  /** Which workspace to read and write: the root picked at the top of the panel; an empty string means this session's own. */
  readonly workspaceRoot: string
  /** This workspace has no node record yet: the pane collapses to one sentence and the read command is not even started. */
  readonly noNodes: boolean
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
}

export function ConfigPane(props: ConfigPaneProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, noNodes, active, cycles, disabledPlugins = [], width, onWidth, onWidthCommit } = props
  /* Every word this pane prints comes from here; the translator reads the active language at call
   * time, so a redraw after a language switch says the new one. */
  const t = useT()
  const [load, setLoad] = React.useState<Load>({ phase: 'loading' })
  const [scope, setScope] = React.useState<ConfigScope>('project')
  const [tick, setTick] = React.useState(0)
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
  /* The scope in force: a record with no lines has no line page to offer, so the project page stands
   * even when the reader left the band on the other choice. */
  const scopeNow: ConfigScope = cycles.length > 0 ? scope : 'project'
  /* This pane's own last word on the note line, kept as the exact note object it handed over: a
   * successful read takes back only what this pane said, and only while the line still holds that
   * object — a note another pane left in between stays where it is. (The shell's `keep` writes the
   * same discipline for its own notes.) */
  const said = React.useRef<{ readonly who: 'read' | 'write'; readonly note: Note } | null>(null)
  const speak = React.useRef(props.onNote)
  React.useEffect(() => { speak.current = props.onNote }, [props.onNote])
  const note = React.useCallback((next: Note | null | ((held: Note | null) => Note | null)): void => {
    speak.current(next)
  }, [])

  /* The picked line's own reading, beside the wide one: two loads, because the two pages are read
   * for different targets and a refusal of one is not a refusal of the other. The reading carries the
   * line it was read for, so a pick made a moment ago never draws the previous line's values under
   * the new line's name while its own read is in flight. */
  const [lineLoad, setLineLoad] = React.useState<{ readonly line: string; readonly load: Load } | null>(null)

  /* One read body for both targets this pane reads — the project's own page and the picked line's
   * page differ only in which door they ask and which load they land in. Reading is skipped while the
   * pane is hidden (one read costs a tool command), and the note line's bookkeeping is the same on
   * either: a successful read retracts only the previous failed-read note; the failed-write note is
   * the write's own business — otherwise every refused write would be wiped away on the spot by the
   * re-read that follows, and the reader would see nothing. The retraction is the updater form and
   * clears only while the line still holds this pane's own note object. */
  const readInto = React.useCallback((read: () => Promise<SuperworkerConfigReading>, land: (next: Load) => void): (() => void) => {
    let live = true
    read().then(
      (reading) => {
        if (!live) return
        land({ phase: 'ok', reading })
        if (reading.ok) {
          const held = said.current
          if (held !== null && held.who === 'read') {
            said.current = null
            note((line) => (line === held.note ? null : line))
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
  }, [note])

  /* The wide page, read only while this pane is actually visible: one read costs a tool command, and
   * panes nobody is looking at need not spend it. */
  React.useEffect(() => {
    if (noNodes || !active || sessionId.length === 0) return undefined
    return readInto(() => port.readConfig(sessionId, workspaceRoot), setLoad)
  }, [noNodes, active, sessionId, workspaceRoot, port, tick, readInto])

  /* The picked line's page, read only while the line scope is the one in hand — the project page
   * costs one read, and a reader who never opens a line should not pay for its chain. Kept a second
   * effect rather than folded into the first so picking another line reads that line alone. */
  React.useEffect(() => {
    if (noNodes || !active || sessionId.length === 0 || scopeNow !== 'line' || line === null) return undefined
    return readInto(
      () => port.readLineConfig(sessionId, workspaceRoot, line),
      (next) => setLineLoad({ line, load: next }),
    )
  }, [noNodes, active, sessionId, workspaceRoot, port, scopeNow, line, tick, readInto])

  /* One write: the tool's word is final, then read again — what controls show always follows the
     re-read copy. No key filtering: unregistered keys are passed through as well, and when the
     tool does not recognize one, its refusal lands on the note line. The loop is the shell's own
     (`writeToNote`); what is this pane's is who owns the note and that a re-read follows either
     way. The two doors share the one note loop: the project rows write the project layer, the line
     rows write the picked line's layer — a `null` value meaning "take the entry off", a door both
     layers have. */
  const afterWrite = React.useCallback((left: Note | null): void => {
    /* A silent success takes the pane's own last word back — and only while the line still
     * holds it, the same compare the read retraction makes. A word that arrived in the meantime
     * is someone else's; this write has nothing to say over it. */
    if (left === null) {
      const held = said.current
      said.current = null
      if (held !== null) note((line) => (line === held.note ? null : line))
      return
    }
    said.current = left.kind === 'failure' ? { who: 'write', note: left } : null
    note(left)
  }, [note])

  const send = React.useCallback((write: () => Promise<Outcome>): void => {
    void writeToNote(write, {
      note: afterWrite,
      after: () => { setTick((round) => round + 1) },
    })
  }, [afterWrite])

  const writeProject = React.useCallback<Write>((key, next): void => {
    send(() => next === null
      ? port.unsetConfig(sessionId, workspaceRoot, key)
      : port.setConfig(sessionId, workspaceRoot, key, next))
  }, [port, sessionId, workspaceRoot, send])

  const writeLine = React.useCallback<Write>((key, value): void => {
    if (line === null) return
    send(() => value === null
      ? port.unsetLineConfig(sessionId, workspaceRoot, line, key)
      : port.setLineConfig(sessionId, workspaceRoot, line, key, value))
  }, [port, sessionId, workspaceRoot, line, send])

  /* The two readings, each drawn only once it really arrived: a failed read is a sentence on the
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
  const held = cycles.find((one) => one.id === line) ?? null
  const standing = scopeNow === 'project' && reading !== null && reading.ok ? reading.preset ?? null : null
  const notice = standing === null ? null : presetStandingWords(t, standing)
  const canComplete = standing !== null && !standing.configUnreadable && standing.missingCode
  const completeStarter = React.useCallback((): void => {
    if (standing === null || standing.configUnreadable || !standing.missingCode) return
    send(() => port.backfillProjectPreset(sessionId, workspaceRoot, standing.globalPreset ?? 'custom'))
  }, [standing, port, sessionId, workspaceRoot, send])

  return (
    <PaneFrame id="config" active={active} noNodes={noNodes} fill ariaLabel={t('common.settings')}>
      {reading === null ? null : (
        <div className="superworker-cfgstage">
          <ConfigGrip side="left" width={width} onWidth={onWidth} onWidthCommit={onWidthCommit} />
          <div className="superworker-cfg" style={{ ['--superworker-cfg-w' as string]: `${String(width)}px` }}>
            <div className="superworker-cfgband">
              <div className="superworker-cfgband-top">
                {cycles.length === 0
                  ? <span className="superworker-cfgscope">{t(SCOPE_WORDS.project)}</span>
                  : (
                    <div className="superworker-seg" role="group" aria-label={t('config.scope.aria')}>
                      {SCOPES.map((one) => (
                        <button
                          key={one}
                          type="button"
                          className="superworker-segbtn"
                          aria-pressed={scopeNow === one}
                          onClick={() => setScope(one)}
                        >
                          {t(SCOPE_WORDS[one])}
                        </button>
                      ))}
                    </div>
                  )}
                {scopeNow === 'line' && held !== null ? <LinePicker cycles={cycles} line={line} onPick={setPicked} /> : null}
                <code className="superworker-cfgband-path">
                  {scopeNow === 'line' ? 'state.json · policies' : '.superworker/config.json'}
                </code>
              </div>
              {page === null ? null : <ConfigTokenRow disabledPlugins={disabledPlugins} entries={entries} />}
            </div>
            <div
              className="superworker-cfgpage"
              role="region"
              aria-label={t('common.settings')}
              tabIndex={0}
            >
              {page === null ? null : (
              <React.Fragment>
                {notice === null ? null : (
                  <div className="superworker-cfgnotice">
                    <span>{notice.said}</span>
                    {canComplete ? (
                      <button
                        type="button"
                        className="superworker-cfgpreset"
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
                    entries={entries}
                    globalEntries={globalEntries}
                    routes={routes}
                    revision={tick}
                    scope={scopeNow}
                    write={write}
                  />
                ) : null}
                <ModulesSection
                  page={page}
                  entries={entries}
                  globalEntries={globalEntries}
                  routes={routes}
                  revision={tick}
                  scope={scopeNow}
                  write={write}
                />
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

function ConfigTokenRow(props: {
  readonly disabledPlugins: readonly PluggablePluginId[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
}): React.ReactElement {
  const t = useT()
  const footprint = estimateTokenFootprint(props.disabledPlugins, props.entries)
  const fillStyle = { '--superworker-token-pct': `${footprint.pct}%` } as React.CSSProperties

  return (
    <div
      className="superworker-cfgband-token"
      data-level={String(footprint.level)}
      role="status"
      aria-label={t('settings.token.label')}
    >
      <span className="superworker-cfgband-token-label">{t('settings.token.label')}</span>
      <div className="superworker-cfgband-token-track" aria-hidden="true">
        <div className="superworker-cfgband-token-fill" style={fillStyle} />
        <div className="superworker-cfgband-token-ticks">
          <span className="superworker-cfgband-token-tick is-t1" />
          <span className="superworker-cfgband-token-tick is-t2" />
          <span className="superworker-cfgband-token-tick is-t3" />
          <span className="superworker-cfgband-token-tick is-t4" />
        </div>
      </div>
      <span className="superworker-cfgband-token-level">{t(TOKEN_LEVEL_KEYS[footprint.level])}</span>
    </div>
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

/** One named run of rows: its head, then the two-column grid the rows stand in. */
function Section(props: {
  /** Which block this is, as the page's own name for it: tests and probes read it, and the sheet keys nothing off it. */
  readonly block: string
  readonly title: string
  readonly rows: readonly ConfigRow[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  readonly scope: ConfigScope
  readonly write: Write
}): React.ReactElement {
  return (
    <section className="superworker-cfgsec" data-block={props.block}>
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">{props.title}</h2>
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgrows">
        {props.rows.map((row) => (
          <Row
            key={row.key}
            row={row}
            entry={props.entries[row.key]}
            globalEntry={props.globalEntries?.[row.key]}
            routes={props.routes}
            revision={props.revision}
            idPrefix="cfg-note"
            scope={props.scope}
            write={props.write}
          />
        ))}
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

function ModuleChevron(): React.ReactElement {
  return (
    <svg className="superworker-cfgmod-chevron" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 4l4 4-4 4" />
    </svg>
  )
}

function ModuleCard(props: {
  readonly block: string
  readonly title: string
  readonly desc: string
  readonly canExpand: boolean
  readonly overrideCount?: number | undefined
  readonly warning?: boolean | undefined
  readonly rightControl?: React.ReactNode
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  const [expanded, setExpanded] = React.useState(false)
  const bodyId = React.useId()
  const isOpen = expanded && props.canExpand

  const onHeadClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!props.canExpand) return
    const target = event.target as HTMLElement | null
    if (target !== null && target.closest('button, input, select, a, label') !== null) return
    setExpanded((open) => !open)
  }

  return (
    <div className={`superworker-cfgmod${isOpen ? ' is-open' : ''}${!props.canExpand ? ' is-collapsed-locked' : ''}`} data-block={props.block}>
      <div className={`superworker-cfgmod-head${props.canExpand ? ' is-clickable' : ''}`} onClick={onHeadClick}>
        <button
          type="button"
          className="superworker-cfgmod-chevbtn"
          aria-expanded={props.canExpand ? isOpen : undefined}
          aria-controls={props.canExpand ? bodyId : undefined}
          aria-label={props.title}
          disabled={!props.canExpand}
          onClick={() => {
            if (props.canExpand) setExpanded((open) => !open)
          }}
        >
          <ModuleChevron />
        </button>
        <div className="superworker-cfgmod-title">
          <span className={`superworker-cfgadvname${props.warning ? ' is-warning' : ''}`}>{props.title}</span>
          <span className="superworker-cfgadvcaption">{props.desc}</span>
        </div>
        <div className="superworker-cfgmod-end">
          {props.warning ? <span className="superworker-cfgadvwarn">{t('config.advanced.warning')}</span> : null}
          {props.overrideCount !== undefined && props.overrideCount > 0 ? (
            <span className="superworker-cfgmod-override-pill">
              {t('config.section.line.overridden', { count: String(props.overrideCount) })}
            </span>
          ) : null}
          {props.rightControl}
        </div>
      </div>
      {isOpen && props.children !== undefined ? (
        <div className="superworker-cfgmod-body" id={bodyId}>
          {props.children}
        </div>
      ) : null}
    </div>
  )
}

function PluginPairRows(props: {
  readonly pair: ConfigPluginPair
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  readonly scope: ConfigScope
  readonly write: Write
}): React.ReactElement {
  const { switchRow, limitRow } = props.pair
  const switchEntry = props.entries[switchRow.key]
  const showInlineLimit = limitRow !== null && switchEntry?.value === 'on'
  return (
    <div className="superworker-cfgmod-pair">
      <Row
        row={switchRow}
        entry={switchEntry}
        globalEntry={props.globalEntries?.[switchRow.key]}
        routes={props.routes}
        revision={props.revision}
        idPrefix="cfg-note"
        scope={props.scope}
        write={props.write}
      />
      {showInlineLimit ? (
        <div className="superworker-cfgmod-inline-sub">
          <Row
            row={limitRow}
            entry={props.entries[limitRow.key]}
            globalEntry={props.globalEntries?.[limitRow.key]}
            routes={props.routes}
            revision={props.revision}
            idPrefix="cfg-note"
            scope={props.scope}
            write={props.write}
          />
        </div>
      ) : null}
    </div>
  )
}

function ModulesSection(props: {
  readonly page: ConfigPage
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  readonly scope: ConfigScope
  readonly write: Write
}): React.ReactElement | null {
  const t = useT()
  const { modules } = props.page
  const hasKit = modules.kitSwitch !== null || modules.kitKnobs.length > 0 || modules.kitPlugins.length > 0
  const hasReview = modules.reviewRows.length > 0 || modules.acceptance !== null
  const hasGeneral = modules.generalRows.length > 0
  if (!hasKit && !hasReview && !hasGeneral) return null

  const kitSwitch = modules.kitSwitch
  const kitEntry = kitSwitch === null ? undefined : props.entries[kitSwitch.key]
  const kitOn = kitEntry === undefined || kitEntry.value === 'on'
  const kitOverridden = kitSwitch !== null && overriddenOn(kitEntry, props.scope, props.globalEntries?.[kitSwitch.key])
  const kitBodyCount = modules.kitKnobs.length + modules.kitPlugins.length
  const kitWarning = modules.kitPlugins.some((pair) => pair.switchRow.plug?.warning === true)

  const kitKeys = [
    ...(kitSwitch ? [kitSwitch.key] : []),
    ...modules.kitKnobs.map((row) => row.key),
    ...modules.kitPlugins.flatMap((pair) => (pair.limitRow ? [pair.switchRow.key, pair.limitRow.key] : [pair.switchRow.key])),
  ]
  const kitOverrideCount = props.scope === 'line'
    ? countOverriddenKeys(kitKeys, props.entries, props.scope, props.globalEntries)
    : 0

  const reviewKeys = [
    ...modules.reviewRows.map((row) => row.key),
    ...(modules.acceptance
      ? (modules.acceptance.limitRow ? [modules.acceptance.switchRow.key, modules.acceptance.limitRow.key] : [modules.acceptance.switchRow.key])
      : []),
  ]
  const reviewOverrideCount = props.scope === 'line'
    ? countOverriddenKeys(reviewKeys, props.entries, props.scope, props.globalEntries)
    : 0
  const reviewWarning = modules.acceptance?.switchRow.plug?.warning === true
  const roundsZero = props.entries['node_review_rounds']?.value === '0'

  return (
    <section className="superworker-cfgsec" data-block="modules">
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">
          {t(props.scope === 'line' ? 'config.section.line.modules' : 'config.section.modules')}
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
            warning={kitOn && kitWarning}
            rightControl={kitSwitch === null ? undefined : (
              <div className="superworker-cfgmod-kitctrl">
                {kitOverridden ? (
                  <button
                    type="button"
                    className="superworker-cfgreset"
                    onClick={() => props.write(kitSwitch.key, null)}
                  >
                    {t(props.scope === 'project' ? 'config.action.reset' : 'config.action.inherit')}
                  </button>
                ) : null}
                <Toggle
                  row={kitSwitch}
                  entry={kitEntry}
                  noteId={`cfg-note-${kitSwitch.key}`}
                  overridden={kitOverridden}
                  write={props.write}
                />
              </div>
            )}
          >
            {modules.kitKnobs.length > 0 ? (
              <div className="superworker-cfgrows">
                {modules.kitKnobs.map((row) => (
                  <Row
                    key={row.key}
                    row={row}
                    entry={props.entries[row.key]}
                    globalEntry={props.globalEntries?.[row.key]}
                    routes={props.routes}
                    revision={props.revision}
                    idPrefix="cfg-note"
                    scope={props.scope}
                    write={props.write}
                  />
                ))}
              </div>
            ) : null}
            {modules.kitPlugins.map((pair) => (
              <PluginPairRows
                key={pair.switchRow.key}
                pair={pair}
                entries={props.entries}
                globalEntries={props.globalEntries}
                routes={props.routes}
                revision={props.revision}
                scope={props.scope}
                write={props.write}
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
            warning={reviewWarning}
          >
            {modules.reviewRows.length > 0 ? (
              <div className="superworker-cfgrows">
                {modules.reviewRows.map((row) => (
                  <Row
                    key={row.key}
                    row={row}
                    entry={props.entries[row.key]}
                    globalEntry={props.globalEntries?.[row.key]}
                    routes={props.routes}
                    revision={props.revision}
                    idPrefix="cfg-note"
                    scope={props.scope}
                    dimmed={row.key === 'on_review_limit' && roundsZero}
                    write={props.write}
                  />
                ))}
              </div>
            ) : null}
            {modules.acceptance === null ? null : (
              <PluginPairRows
                pair={modules.acceptance}
                entries={props.entries}
                globalEntries={props.globalEntries}
                routes={props.routes}
                revision={props.revision}
                scope={props.scope}
                write={props.write}
              />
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
              {modules.generalRows.map((row) => (
                <Row
                  key={row.key}
                  row={row}
                  entry={props.entries[row.key]}
                  globalEntry={props.globalEntries?.[row.key]}
                  routes={props.routes}
                  revision={props.revision}
                  idPrefix="cfg-note"
                  scope={props.scope}
                  write={props.write}
                />
              ))}
            </div>
          </ModuleCard>
        ) : null}
      </div>
    </section>
  )
}

/** The warning triangle beside a name: the row's own mark, its sentence carried as the hover title. */
function WarningMark(props: { readonly title: string }): React.ReactElement {
  return (
    <svg className="superworker-cfgwarn" viewBox="0 0 16 16" role="img" aria-label={props.title}>
      <title>{props.title}</title>
      <path d="M8 2.2L14.2 13.2H1.8L8 2.2Z" strokeLinejoin="round" />
      <path d="M8 6.2v3.3" strokeLinecap="round" />
      <circle cx="8" cy="11.4" r="0.65" fill="currentColor" stroke="none" />
    </svg>
  )
}

/**
 * The one-press fill a plugin's rows offer: the limit the declaration recommends, written on this
 * scope's layer. Offered only where the chain states no limit at all and the declaration states one,
 * so a value the reader already set is never written over.
 *
 * The switch row offers it only while the row warns (a limit missing on a plugin that is on); the
 * limit row offers it whenever the chain has none.
 */
function presetOf(row: ConfigRow): string | null {
  const plug = row.plug
  if (plug === undefined || plug.recommended === null || !plug.limitUnset) return null
  if (row.kind === 'toggle') return plug.warning ? plug.recommended : null
  return plug.recommended
}

/**
 * One settings row: the key's name over its one sentence, the plugin's warning mark beside the name,
 * the control at the right, and the way off this layer after it.
 * The project's page and a line's draw through this one shell — what differs between them is the
 * entry's own layer and what an empty commit means, and both arrive from the scope rather than as a
 * second copy of the row.
 *
 * A row whose parent is not in force draws its control grayed under the dependency word: the
 * disabled state is the fieldset's own, so every control inside it — picker, box, switch, the
 * one-press fill — stands dead together, and the record's word for the parent it waits for is
 * spelled beside the name rather than as a second sentence under the row.
 */
function Row(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly globalEntry?: ConfigEntry | undefined
  /** The host's live route list; empty on a host with no model registry, which types the route instead. */
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  /** The prefix the control's description id wears: the two scopes name their rows separately. */
  readonly idPrefix: string
  readonly scope: ConfigScope
  readonly dimmed?: boolean | undefined
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const { row, entry, scope } = props
  const noteId = `${props.idPrefix}-${row.key}`
  const words = rowWords(t, row)
  const overridden = overriddenOn(entry, scope, props.globalEntry)
  const plug = row.plug
  const preset = presetOf(row)
  const gate = row.gate
  const disabled = gate !== undefined || props.dimmed === true
  const nameClass = plug?.warning ? ' is-warning' : overridden ? ' is-override' : ''
  const control = (
    <React.Fragment>
      {preset === null ? null : (
        <button
          type="button"
          className={`superworker-cfgpreset${plug?.warning === true ? ' is-warning' : ''}`}
          onClick={() => props.write(plug?.limitKey ?? row.key, preset)}
        >
          {t('config.action.use-recommended', { value: preset })}
        </button>
      )}
      {row.kind === 'pick'
        ? <Pick row={row} entry={entry} noteId={noteId} write={props.write} />
        : row.kind === 'num'
          ? <NumberBox row={row} entry={entry} noteId={noteId} revision={props.revision} scope={scope} overridden={overridden} write={props.write} />
          : row.kind === 'toggle'
            ? <Toggle row={row} entry={entry} noteId={noteId} overridden={overridden} write={props.write} />
            : row.kind === 'model' && props.routes.length > 0
              /* A host that can name routes offers them; one that cannot keeps the text box below, so
               * the route is never unreachable — a control with nothing in it is not drawn. */
              ? <ModelPick row={row} entry={entry} routes={props.routes} noteId={noteId} scope={scope} overridden={overridden} write={props.write} />
              : <TextBox row={row} entry={entry} noteId={noteId} revision={props.revision} overridden={overridden} write={props.write} />}
    </React.Fragment>
  )
  return (
    <div className={`superworker-cfgrow${disabled ? ' is-gated' : ''}`} data-key={row.key} data-override={overridden ? '' : undefined}>
      <div className="superworker-cfgrowname">
        {/* The key itself rides along as the hint: the name is the reader's word, the record's word is what the tool takes. */}
        <span className="superworker-cfgrowlabel">
          <span className={`superworker-setlabel${nameClass}`} title={row.name === null ? undefined : row.key}>{words.name}</span>
          {plug?.warning ? <WarningMark title={t('config.warning.unset-threshold')} /> : null}
          {gate === undefined ? null : <span className="superworker-cfgrownote">{t('config.dep.hint', { knob: gate.knob })}</span>}
        </span>
        <span className="superworker-setcaption" id={noteId}>{words.caption}</span>
      </div>
      <div className="superworker-cfgrowvalue">
        {/* The grayed state is the browser's own disabled semantics: one fieldset carries it, so no
         * control learns about gating on its own. The fieldset's chrome is reset in the sheet. */}
        {!disabled ? control : <fieldset className="superworker-cfggate" disabled>{control}</fieldset>}
      </div>
      {overridden ? (
        <button
          type="button"
          className="superworker-cfgreset"
          onClick={() => props.write(row.key, null)}
        >
          {t(scope === 'project' ? 'config.action.reset' : 'config.action.inherit')}
        </button>
      ) : null}
    </div>
  )
}

function Pick(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const pick = pickState(props.entry, props.row.options ?? [])
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        value={pick.value}
        onChange={(event) => {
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
  readonly routes: readonly ModelRoute[]
  readonly noteId: string
  /** Which page this row stands on: the empty choice means the layer below a line, and the host's own default on a project. */
  readonly scope: ConfigScope
  /** Whether the value in force lives on the page's own layer: only then is the empty choice a write. */
  readonly overridden: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = routeState(props.entry, props.routes)
  const groups = routeGroupsOf(props.routes)
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        value={held.value}
        onChange={(event) => {
          const next = event.target.value
          /* The empty choice is the way off this layer: offered always, spent only when there is
           * something on this layer to take off. */
          if (next === '') {
            if (props.overridden) props.write(props.row.key, null)
            return
          }
          if (next === held.value) return
          props.write(props.row.key, next)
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
 * The number control: writes only on commit (Enter or blur); keystrokes in between live only in the box.
 *
 * `revision` flips on every write, and on each flip the box swaps to the re-read copy — a refused
 * number does not squat in the box. The caller's commit rule hands back whether it was taken at all,
 * and a refused one puts the reading's copy back on the spot.
 *
 * The box takes whole numbers only, at the row's own floor: a limit that is not a whole number is a
 * refusal on this page rather than a word the tool has to reject. A row whose empty box is a real
 * answer (`blankUnlimited`, the review round cap) states the engine's own word for "no bound" when
 * the project's layer is the one being edited; on a line, an empty box stays the way off that line's
 * layer, the same door every other line row has.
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
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = props.entry?.value ?? ''
  const unlimited = held === UNLIMITED_VALUE
  const numeric = held.length > 0 && Number.isFinite(Number(held))
  const floor = props.row.min ?? 1
  /* The limit rows of a line read the chain: an empty box there says whose value it inherits, the
   * same word the prototype puts in it — the plugin limits, and the two review caps, whose empty
   * box on the project's own layer is the engine's "no bound". An ordinary line number row (the
   * width) keeps the dictionary's "unset" — the prototype does the same and it is not this row's
   * fact. */
  const inherits = props.scope === 'line' && (props.row.plug !== undefined || props.row.blankUnlimited === true)
  return (
    <CommitNumberInput
      held={held}
      unset={!numeric}
      min={floor}
      stepper={!PLAIN_NUM_KEYS.includes(props.row.key)}
      placeholder={inherits ? t('config.threshold.inherit') : unlimited ? t('config.unlimited') : undefined}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      onCommit={(typed) => {
        if (typed.length === 0) {
          /* The empty box: a value the engine carries on the project's own layer, or the way off
           * whichever layer this is. Nothing stands on this layer to take off, so nothing is written. */
          if (props.row.blankUnlimited === true && props.scope === 'project') {
            if (unlimited) return true
            props.write(props.row.key, UNLIMITED_VALUE)
            return true
          }
          if (!props.overridden) return false
          props.write(props.row.key, null)
          return true
        }
        if (!/^\d+$/u.test(typed)) return false
        const whole = Number(typed)
        if (!Number.isSafeInteger(whole) || whole < floor) return false
        const value = String(whole)
        if (value === held) return true
        props.write(props.row.key, value)
        return true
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
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = props.entry?.value ?? ''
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
      onCommit={(typed) => {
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
 * The on / off control: two buttons, the pressed one being the current value. A value the record
 * does not carry lights neither side; a line's own layer has a third state, so a value it inherits
 * lights the side it names while the row wears no override ink. Pressing the lit side takes this
 * page's entry off; pressing the other writes it.
 */
function Toggle(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly overridden: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const value = props.entry?.value
  const on = value === 'on' ? true : value === 'off' ? false : null
  return (
    <div className="superworker-seg" role="group" aria-label={rowWords(t, props.row).name}>
      {SIDES.map(([word, flag]) => (
        <button
          key={word}
          type="button"
          className="superworker-segbtn"
          aria-pressed={on === flag}
          aria-describedby={props.noteId}
          onClick={() => {
            if (on === flag) {
              if (props.overridden) props.write(props.row.key, null)
              return
            }
            props.write(props.row.key, flag ? 'on' : 'off')
          }}
        >
          {t(word)}
        </button>
      ))}
    </div>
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
