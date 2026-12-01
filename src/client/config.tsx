/**
 * The sixth pane of the main panel: this workspace's own project settings.
 *
 * Two objects, side by side: an index down the left edge naming one category per line (with how many
 * rows each holds), and the page the rows stand on. A row is the key's name over its one sentence,
 * the value at the right, and a small tag saying which layer the value lives on. The page is read in
 * two columns while it can hold them and one full-width column when it cannot — the width decides
 * that, not the window, so a narrow panel is not left with a stranded column.
 *
 * Both reading and writing go through the tool: which keys exist, the valid values, and "which
 * layer a value comes from" all come off the reading (the values are the engine's own declaration,
 * handed along by the host); row order and category follow this side's
 * table, and writes land on this project's layer. This layer makes no second set of judgments — the
 * tool says whether keys and values are valid. No optimistic
 * updates on the page: controls always
 * show the most recently read-back reading; a change is written, then read again, and when the tool
 * refuses, the control returns to its place on its own.
 *
 * One category is the pane's own: 管线. The project pane's rows live on the wide layers, which no
 * line can state; a line's own settings live behind a line id, so this category stands a picker at
 * its head — one line at a time, its rows read off `config list --cycle` and written back to that
 * one line's layer, never a page that grows with every line the record holds.
 */
import * as React from 'react'
import type { ConfigEntry, SuperworkerConfigReading } from '../host/project-config.ts'
import type { ModelRoute } from '../host/seams.ts'
import type { CycleState } from '../model/contract.ts'
import {
  configSectionsOf,
  GROUP_WORDS,
  LAYER_WORDS,
  lineRowsOf,
  pickState,
  routeGroupsOf,
  routeState,
  rowWords,
  type ConfigGroup,
  type ConfigRow,
  type ConfigSection,
} from './config-rows.ts'
import type { PanelPort } from './data.ts'
import { failureOf } from './failure.ts'
import { useT } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { lineHover, lineName } from './nodes.ts'
import type { Load as LoadOf, Note } from './outcome.ts'
import { writeToNote } from './outcome.ts'
import { CommitNumberInput, LensControl, PaneFrame } from './widgets.tsx'

/** The two words of the on / off control, as keys; the pressed one states the value the tool holds. */
const SIDES: readonly (readonly [WordKey, boolean])[] = [['config.toggle.on', true], ['config.toggle.off', false]]

/**
 * What one row's control hands back on a commit: the word to write, or `null` — "take the entry off
 * this layer", the door only a line's own layer has. Which of the two an empty commit means is the
 * row's layer's business, carried to the control as `clears`; the control never decides it.
 */
type Commit = (value: string | null) => void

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
 * How tall the page's own content stands, the tail left out: the last section's bottom measured in
 * the page's own coordinates, plus the page's bottom padding. The tail's own child is skipped, so
 * the answer stays the same however much room a jump has already asked for.
 *
 * `scrollHeight` cannot answer this while the rows are shorter than the scrollport — it stops at the
 * scrollport's own height, which is the very case the tail exists for.
 */
function contentHeight(box: HTMLDivElement): number {
  const standing = Array.from(box.children).filter((node) => !node.classList.contains('superworker-cfgtail'))
  const last = standing[standing.length - 1]
  if (last === undefined) return 0
  const bottom = last.getBoundingClientRect().bottom - box.getBoundingClientRect().top + box.scrollTop
  const padding = Number.parseFloat(getComputedStyle(box).paddingBottom)
  return bottom + (Number.isNaN(padding) ? 0 : padding)
}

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
  /**
   * The note line at the bottom of the panel: what this pane has to say. Taking a word back is
   * written in the updater form, and the update clears only when the line still holds exactly the
   * note this pane left — a word another pane left in between is not this pane's to take back.
   */
  readonly onNote: React.Dispatch<React.SetStateAction<Note | null>>
}

export function ConfigPane(props: ConfigPaneProps): React.ReactElement {
  const { port, sessionId, workspaceRoot, noNodes, active, cycles } = props
  /* Every word this pane prints comes from here; the translator reads the active language at call
   * time, so a redraw after a language switch says the new one. */
  const t = useT()
  const [load, setLoad] = React.useState<Load>({ phase: 'loading' })
  const [tick, setTick] = React.useState(0)
  /* The line the line category's picker is on: the reader's own pick. Derived beside the reading, not
   * stored as truth: the in-service line wins until the reader picks, and a line the record no longer
   * has falls back to the reading's own order instead of a stale id squatting in the state. */
  const [picked, setPicked] = React.useState<string | null>(null)
  const line = picked !== null && cycles.some((one) => one.id === picked)
    ? picked
    : (
      cycles.find((one) => one.state === 'running')
      ?? cycles.find((one) => one.state === 'waiting')
      ?? cycles[cycles.length - 1]
    )?.id ?? null
  /* Which category the index is pointing at. `null` until the reader picks one or scrolls: the
     first category is the answer then, so a reading arriving later does not have to be written to
     this state from an effect. */
  const [at, setAt] = React.useState<ConfigGroup | null>(null)
  const page = React.useRef<HTMLDivElement>(null)
  /* The page's own tail, in pixels: the room a jump needs past the range the rows already leave.
     Rows that leave no range at all are the ordinary case here (three short categories all on
     screen), and the browser would clamp the jump back to nothing; the page grows this much tail
     on demand. It draws nothing and reads as nothing — the scroll range is all it carries. */
  const [tail, setTail] = React.useState(0)
  /* The scroll a jump owes: filled by the click, spent once the room above has landed in the layout. */
  const owed = React.useRef<number | null>(null)
  /* Jumps are counted, so two clicks that need the very same room still move the page: writing an
     equal number into the state is passed over, and the owed scroll would never leave. */
  const [jumps, setJumps] = React.useState(0)
  /* A jump moves the page itself, and the browser reports that move as a scroll like any other. This
     flag swallows that one report so the index does not wander back to the category the reader just
     left; the line they clicked keeps the light. */
  const jumped = React.useRef(false)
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
   * for different targets and a refusal of one is not a refusal of the other. */
  const [lineLoad, setLineLoad] = React.useState<Load>({ phase: 'loading' })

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

  /* The picked line's page, on the same visibility discipline and one road per picked line — the
   * reading exists for the line in hand, and a record with no line is not read at all. Kept a second
   * effect rather than folded into the first so picking another line reads that line alone. */
  React.useEffect(() => {
    if (noNodes || !active || sessionId.length === 0 || line === null) return undefined
    return readInto(() => port.readLineConfig(sessionId, workspaceRoot, line), setLineLoad)
  }, [noNodes, active, sessionId, workspaceRoot, port, line, tick, readInto])

  /* One write: the tool's word is final, then read again — what controls show always follows the
     re-read copy. No key filtering: unregistered keys are passed through as well, and when the
     tool does not recognize one, its refusal lands on the note line. The loop is the shell's own
     (`writeToNote`); what is this pane's is who owns the note and that a re-read follows either
     way. The two doors share the one note loop: the wide rows write the project layer, the line
     category's rows write the picked line's layer — a `null` value meaning "take the entry off",
     which only the line door can do. */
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

  const send = React.useCallback((key: string, next: string | null): void => {
    /* The project layer's two roads: a value lands on it, and `null` takes the entry off it so the wider
     * layer (or the host's own default) shows through. Only a row whose absence is a real reading asks
     * for the second — the model route — and the engine judges both the same way. */
    void writeToNote(
      () => next === null
        ? port.unsetConfig(sessionId, workspaceRoot, key)
        : port.setConfig(sessionId, workspaceRoot, key, next),
      {
        note: afterWrite,
        after: () => { setTick((round) => round + 1) },
      },
    )
  }, [port, sessionId, workspaceRoot, afterWrite])

  const sendLine = React.useCallback((key: string, value: string | null): void => {
    if (line === null) return
    void writeToNote(
      () => value === null
        ? port.unsetLineConfig(sessionId, workspaceRoot, line, key)
        : port.setLineConfig(sessionId, workspaceRoot, line, key, value),
      {
        note: afterWrite,
        after: () => { setTick((round) => round + 1) },
      },
    )
  }, [port, sessionId, workspaceRoot, line, afterWrite])

  const reading = load.phase === 'ok' ? load.reading : null
  const sections = reading === null ? [] : configSectionsOf(reading.entries)
  const lineReading = lineLoad.phase === 'ok' ? lineLoad.reading : null
  const lineEntries: Readonly<Record<string, ConfigEntry>> = lineReading !== null && lineReading.ok ? lineReading.entries : {}
  const lineRows = lineRowsOf(lineEntries)
  /* The index: the wide categories off the wide reading, then the line category when the record
   * holds a line at all — a category with nothing in it is no line in the index. */
  const navItems: readonly { readonly group: ConfigGroup; readonly count: number }[] = [
    ...sections.map((section) => ({ group: section.group, count: section.rows.length })),
    ...(cycles.length > 0 ? [{ group: 'line' as ConfigGroup, count: lineRows.length }] : []),
  ]
  /* The index points at the picked category while it still has rows; otherwise at the first one. */
  const pointed = at === null ? navItems[0]?.group : navItems.find((item) => item.group === at)?.group

  /* A line in the index: bring that category's head to the page's own top — the height the first
     head rests on with the page unscrolled — so the first category asks for nothing and the reader
     who has come back up can always come home. Measured off the two rectangles rather than
     `offsetTop`, so the pane's own padding cannot put the head under the page's edge, and measured
     afresh on every click: a resize between two clicks changes nothing but the numbers.
     Rows shorter than the scrollport are the ordinary case here (three short categories all on
     screen), and a page with nothing to scroll has no range for the write at all. A jump needs a
     whole scrollport standing below its head, so the tail is what that misses from the content the
     page already has; the scroll itself leaves from the effect below, on the layout that carries it. */
  const jump = React.useCallback((group: ConfigGroup): void => {
    const box = page.current
    const head = box?.querySelector<HTMLElement>(`.superworker-cfgsec[data-cat="${group}"]`) ?? null
    const first = box?.querySelector<HTMLElement>('.superworker-cfgsec') ?? null
    if (box === null || head === null || first === null) return
    const to = Math.max(0, head.getBoundingClientRect().top - first.getBoundingClientRect().top)
    owed.current = to
    setTail(to === 0 ? 0 : Math.max(0, to + box.clientHeight - contentHeight(box)))
    setJumps((count) => count + 1)
  }, [])

  /* The room rides in with the render that carries it, so the scroll is written here, once the page
     has it — written in the click itself it would be clamped back to the range the page had then. */
  React.useLayoutEffect(() => {
    const box = page.current
    const to = owed.current
    if (box === null || to === null) return
    owed.current = null
    const from = box.scrollTop
    box.scrollTop = to
    if (box.scrollTop !== from) jumped.current = true
  }, [tail, jumps])

  /* Scrolling the page by hand moves the index to the category whose head is the last one above the
     page's top edge. At the very top of the page no head has crossed that edge yet — the first
     section is the answer then, not "the category before this one". */
  const track = React.useCallback((): void => {
    if (jumped.current) {
      jumped.current = false
      return
    }
    const box = page.current
    if (box === null) return
    const edge = box.getBoundingClientRect().top + 4
    let seen: ConfigGroup | null = null
    for (const head of box.querySelectorAll<HTMLElement>('.superworker-cfgsec')) {
      const group = head.getAttribute('data-cat') as ConfigGroup | null
      if (group === null) continue
      if (seen === null || head.getBoundingClientRect().top <= edge) seen = group
    }
    if (seen !== null) setAt(seen)
  }, [])

  return (
    <PaneFrame id="config" active={active} noNodes={noNodes} fill ariaLabel={t('common.settings')}>
      {reading === null || sections.length === 0 ? null : (
      <div className="superworker-cfg">
        <nav className="superworker-cfgnav" aria-label={t('config.categories.aria')}>
          <div className="superworker-cfglist">
            {navItems.map((item) => (
              <button
                key={item.group}
                type="button"
                className="superworker-cfgitem"
                data-cat={item.group}
                aria-current={pointed === item.group}
                onClick={() => { jump(item.group); setAt(item.group) }}
              >
                <span className="superworker-cfgitem-name">{t(GROUP_WORDS[item.group])}</span>
                <span className="superworker-cfgitem-count">{item.count}</span>
              </button>
            ))}
          </div>
          <div className="superworker-cfgnavfoot">
            <span className="superworker-cfgnavfoot-term">{t('config.file.project.term')}</span>
            <code className="superworker-cfgnavfoot-path">.superworker/config.json</code>
            {cycles.length > 0 ? (
              <React.Fragment>
                <span className="superworker-cfgnavfoot-term">{t('config.file.line.term')}</span>
                <code className="superworker-cfgnavfoot-path">state.json · policies</code>
              </React.Fragment>
            ) : null}
          </div>
        </nav>
        <div
          className="superworker-cfgpage"
          ref={page}
          role="region"
          aria-label={t('common.settings')}
          tabIndex={0}
          onScroll={track}
        >
          {sections.map((section) => (
            <Section
              key={section.group}
              section={section}
              entries={reading.entries}
              routes={reading.routes ?? []}
              revision={tick}
              onWrite={send}
            />
          ))}
          {cycles.length > 0 ? (
            <LineSection
              cycles={cycles}
              line={line}
              onPick={setPicked}
              rows={lineRows}
              entries={lineEntries}
              routes={lineReading !== null && lineReading.ok ? (lineReading.routes ?? []) : []}
              revision={tick}
              onWrite={sendLine}
            />
          ) : null}
          {tail > 0 ? (
            <div className="superworker-cfgtail" aria-hidden="true" style={{ ['--superworker-cfgtail' as string]: `${String(tail)}px` }} />
          ) : null}
        </div>
      </div>
      )}
    </PaneFrame>
  )
}

function Section(props: {
  readonly section: ConfigSection
  readonly entries: Readonly<Record<string, ConfigEntry>>
  /** The routes this host can open a session on, for the one row whose value names one. */
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  readonly onWrite: (key: string, value: string | null) => void
}): React.ReactElement {
  const t = useT()
  const { section } = props
  return (
    <section className="superworker-cfgsec" data-cat={section.group}>
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">{t(GROUP_WORDS[section.group])}</h2>
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgrows">
        {section.rows.map((row) => (
          <Row
            key={row.key}
            row={row}
            entry={props.entries[row.key]}
            routes={props.routes}
            revision={props.revision}
            idPrefix="cfg-note"
            scope="project"
            /* An empty commit is no change on a row that always has a factory value to fall back to;
             * the model route is the one row here whose absence IS a reading (the host's own default),
             * so it is the one row this page can take off. */
            clears={row.kind === 'model'}
            commit={(value) => props.onWrite(row.key, value)}
          />
        ))}
      </div>
    </section>
  )
}

/**
 * One settings row: the key's name over its one sentence, its control at the right, and the layer tag
 * at the end. The project's page and a line's draw through this one shell — what differs between them
 * is the entry's own layer and what an empty commit means, and both arrive as props rather than as a
 * second copy of the row.
 */
function Row(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  /** The host's live route list; empty on a host with no model registry, which types the route instead. */
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  /** The prefix the control's description id wears: the two pages name their rows separately. */
  readonly idPrefix: string
  /** Which page this row stands on: it decides what the route control's empty choice says. */
  readonly scope: 'project' | 'line'
  /**
   * What an empty commit means on this row's layer: `false` for a row that always has a factory value
   * beneath it (nothing to fall back to, so nothing to announce), `true` for a line's own layer (the
   * entry goes and the layer below shows through).
   */
  readonly clears: boolean
  readonly commit: Commit
}): React.ReactElement {
  const t = useT()
  const { row, entry } = props
  const noteId = `${props.idPrefix}-${row.key}`
  const words = rowWords(t, row)
  return (
    <div className="superworker-cfgrow" data-key={row.key}>
      <div className="superworker-cfgrowname">
        {/* The key itself rides along as the hint: the name is the reader's word, the record's word is what the tool takes. */}
        <span className="superworker-setlabel" title={row.name === null ? undefined : row.key}>{words.name}</span>
        <span className="superworker-setcaption" id={noteId}>{words.caption}</span>
      </div>
      {row.kind === 'pick'
        ? <Pick row={row} entry={entry} noteId={noteId} onWrite={(value) => props.commit(value)} />
        : row.kind === 'num'
          ? <NumberBox row={row} entry={entry} noteId={noteId} revision={props.revision} clears={props.clears} commit={props.commit} />
          : row.kind === 'toggle'
            ? <Toggle row={row} entry={entry} noteId={noteId} clears={props.clears} commit={props.commit} />
            : row.kind === 'model' && props.routes.length > 0
              /* A host that can name routes offers them; one that cannot keeps the text box below, so
               * the route is never unreachable — a control with nothing in it is not drawn. */
              ? <ModelPick row={row} entry={entry} routes={props.routes} noteId={noteId} scope={props.scope} clears={props.clears} commit={props.commit} />
              : <TextBox row={row} entry={entry} noteId={noteId} revision={props.revision} clears={props.clears} commit={props.commit} />}
      {entry === undefined || entry.layer === null
        ? null
        : <span className="superworker-tag superworker-vlayer" data-layer={entry.layer}>{t(LAYER_WORDS[entry.layer])}</span>}
    </div>
  )
}

function Pick(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly onWrite: (value: string) => void
}): React.ReactElement {
  const t = useT()
  const pick = pickState(props.entry, props.row.options ?? [])
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        value={pick.value}
        onChange={(event) => props.onWrite(event.target.value)}
      >
        {/* No value: leave an empty slot for it to land on, so the browser does not pick the first option; this option is not offered for picking. */}
        {pick.value === '' ? <option value="" hidden /> : null}
        {(props.row.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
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
  readonly scope: 'project' | 'line'
  /** Whether an empty commit takes the entry off this layer. A layer that cannot clear offers no such choice. */
  readonly clears: boolean
  readonly commit: Commit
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
          /* The empty choice is the only one that takes an entry off; a layer that cannot clear has no
           * business offering it, and `clears` is what says what this row's layer can do. */
          if (next === '') {
            if (props.clears && !held.unset) props.commit(null)
            return
          }
          if (next === held.value) return
          props.commit(next)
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
 * number does not squat in the box.
 *
 * The tool marks a limit nobody has filled in with its own word (a dash); a number box cannot hold
 * that, and showing an empty box without saying so would read as "the value is zero". Such a row
 * draws as unset instead — the reading says no number stands there, and the box says the same.
 *
 * An empty commit is the row's layer's answer: a line's own layer takes the entry off (`clears`), the
 * project's has no such door and writes nothing.
 */
function NumberBox(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly revision: number
  readonly clears: boolean
  readonly commit: Commit
}): React.ReactElement {
  const t = useT()
  const held = props.entry?.value ?? ''
  const numeric = held.length > 0 && Number.isFinite(Number(held))
  return (
    <CommitNumberInput
      held={held}
      unset={!numeric}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      onCommit={(typed) => {
        if (typed.length === 0) {
          if (props.clears && numeric) props.commit(null)
          return
        }
        if (typed === held) return
        props.commit(typed)
      }}
    />
  )
}

/**
 * The text control: the number control's commit rules on the shared input — writes only on commit
 * (Enter or blur), keystrokes in between live only in the box, and it yields only when a reading
 * arrives, so a refused word does not squat in the box.
 *
 * The tool marks an empty entry with its own word (a dash). A line's row can take the entry off, so
 * such a row reads as blank and an empty commit is the unset; the project's page has no door there, so
 * it shows the reading as it stands and an empty commit is no change.
 */
function TextBox(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly revision: number
  readonly clears: boolean
  readonly commit: Commit
}): React.ReactElement {
  const t = useT()
  const held = props.entry?.value ?? ''
  const unset = props.clears && (held.length === 0 || held === '-')
  return (
    <CommitNumberInput
      type="text"
      spellCheck={false}
      held={unset ? '' : held}
      unset={unset}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      onCommit={(typed) => {
        if (typed.length === 0) {
          if (unset) return
          if (props.clears) props.commit(null)
          return
        }
        if (typed === held) return
        props.commit(typed)
      }}
    />
  )
}

/**
 * The on / off control: two buttons, the pressed one being the current value. The project's layer has
 * a value or none (neither side lit when the record does not carry the key); a line's own layer has a
 * third state, so a value it states neither way lights nothing and the tag at the row's end says which
 * layer the value in force came from. Pressing the lit side of a line's row takes that line's entry
 * off; pressing the other writes it.
 */
function Toggle(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly clears: boolean
  readonly commit: Commit
}): React.ReactElement {
  const t = useT()
  const value = props.entry?.value
  const on = props.clears
    ? value === 'on'
      ? true
      : value === 'off'
        ? false
        : null
    : props.entry === undefined
      ? null
      : value === 'on'
  return (
    <div className="superworker-seg" role="group" aria-label={rowWords(t, props.row).name}>
      {SIDES.map(([word, flag]) => (
        <button
          key={word}
          type="button"
          className="superworker-segbtn"
          aria-pressed={on === flag}
          aria-describedby={props.noteId}
          onClick={() => props.commit(props.clears && on === flag ? null : flag ? 'on' : 'off')}
        >
          {t(word)}
        </button>
      ))}
    </div>
  )
}

/**
 * The line category's section: one line picked at the head, and only that line's rows under it —
 * the page's length is the picked line's, never the record's. The picker is the lens control every
 * view answers "which line am I reading" through: the pill names the picked line the record's way
 * (its title, or its id when none was written), and the list stands the record's lines in two
 * labelled groups — the work still in play, then the delivered ones — every line a row, whether or
 * not it holds a cell yet (a line just opened is exactly the one that needs its knobs set). The
 * list is pinned to the pill's viewport box, since the page scrolls under it. The state word beside
 * the pill says which line is in hand and whether it is in service.
 */
function LineSection(props: {
  readonly cycles: readonly { readonly id: string; readonly title?: string; readonly state: CycleState }[]
  readonly line: string | null
  readonly onPick: (id: string) => void
  readonly rows: readonly ConfigRow[]
  readonly entries: Readonly<Record<string, ConfigEntry>>
  /** The host's live route list, for the one row whose value names a route. */
  readonly routes: readonly ModelRoute[]
  readonly revision: number
  readonly onWrite: (key: string, value: string | null) => void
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
    <section className="superworker-cfgsec" data-cat="line">
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">{t(GROUP_WORDS.line)}</h2>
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
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgrows">
        {props.rows.map((row) => (
          <Row
            key={row.key}
            row={row}
            entry={props.entries[row.key]}
            routes={props.routes}
            revision={props.revision}
            idPrefix="cfg-line"
            scope="line"
            /* The line's own layer is the one layer whose empty commit takes the entry off: the next
             * layer of the chain then shows through instead of the row pretending nothing happened. */
            clears
            commit={(value) => props.onWrite(row.key, value)}
          />
        ))}
      </div>
    </section>
  )
}
