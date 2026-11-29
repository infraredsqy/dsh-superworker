/**
 * The node page: one reading, two drawings, and the band that says which cells and which drawing.
 *
 * The scope is a filter over the record's cells — "the whole workspace" is that filter with nothing
 * taken out — and the drawing in front is handed that one answer, so what a reader sees is one line's
 * cells rather than two readings that could disagree. The control's own rows are read per drawing,
 * though: the map offers the lines it draws something for, the list every line it has a cell to list
 * for, because the milestone switch speaks of the map alone. Which drawing stands in front is the
 * reader's pick and is remembered in the settings document (`nodeMode`), the way the tab is; which
 * scope they are looking at is this page's own state and goes away with it.
 *
 * Over the band stands the page's one gate: the cells no line colors in. It exists only while there
 * are such cells, and it carries the two targets the record's own words offer — a line already on the
 * record (`cycle add`), or a new one the reader names (`cycle create` + `cycle add`).
 *
 * Both drawings stay mounted while the page stands: the map's camera, the list's folds and its
 * scroll are the reader's place on the page, and a switch to the other drawing is a look at the same
 * cells from the other side, not a fresh arrival.
 */
import * as React from 'react'
import type { ProjectReading } from '../model/index.ts'
import { nodesOf, ownersOf, readMilestones } from '../model/index.ts'
import { useT } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { lineKindWord } from './words.ts'
import { NODE_MODES, type NodeMode } from './prefs.ts'
import { foldMilestones } from './map-layout.ts'
import type { SparkTarget } from './spark-jump.ts'
import { PaneFrame } from './widgets.tsx'
import { MapBody, type NodeGo } from './map.tsx'
import { HELD_GROUPS, DetailBody } from './detail.tsx'
import { BucketMark } from './marks.tsx'

/** What each drawing is called, as a key rather than as a word: the control draws it when it draws. */
const MODE_WORDS: Readonly<Record<NodeMode, WordKey>> = {
  map: 'board.mode.map',
  detail: 'board.mode.detail',
}

/**
 * The page's shell: the unassigned gate, the band over both drawings, and the two drawings themselves.
 * @param props - Visibility, whether the workspace has any cell at all, the reading, which drawing is
 *   in front (and where a pick is written back), where a cell's press goes, the stranded claims, the
 *   refresh, the open-session action with the cell whose write is in flight, the adoption write
 *   (which resolves to whether it landed), and whether the map stands the delivered phases on its
 *   page.
 */
export function BoardPane(props: {
  readonly active: boolean
  readonly noNodes: boolean
  readonly project: ProjectReading | null
  /** Which drawing stands in front. */
  readonly mode: NodeMode
  readonly onMode: (mode: NodeMode) => void
  readonly go: NodeGo | null
  /** The stranded dispatches, by node id: the line each cell's claim belongs to. */
  readonly stranded: Readonly<Record<string, string>>
  readonly onRefresh: () => void
  /** The cell whose open-session write is in flight; its own action stands disabled meanwhile. */
  readonly openingNode: string | null
  /** Open a session for a ready cell under the line the row resolved. */
  readonly onOpenNode: (nodeId: string, cycle: string) => void
  /**
   * Take the cells no line owns into a line: the one named by id, or a new one opened under these
   * words. An empty `cycle` opens a new one, an empty `title` takes the named one.
   */
  readonly onAdopt: (nodes: readonly string[], cycle: string, title: string) => Promise<boolean>
  /** Whether the map folds a delivered line into its milestone, or takes it off the page. */
  readonly showMilestones: boolean
  /**
   * A jump from another pane (a promoted spark's association): read the line, or the cell, on this
   * page. It is a request, not a state of this page — applied once, by identity, and never read
   * back over the reader's own picks.
   */
  readonly jump: SparkTarget | null
}): React.ReactElement {
  const t = useT()
  const [scope, setScope] = React.useState<string | null>(null)
  /* The pointing hand over the page: which line a transient spotlight is on. It lives here because
   * two roads lead to it — a card's line tag on the drawing and the band's quick items below — and
   * both must answer with one reading. It is never stored: gone the moment the pointer or the focus
   * leaves, and a spotlight the record no longer answers lights nothing (the drawing falls back to
   * its own reading), so no stale id can squat here either. */
  const [spotlight, setSpotlight] = React.useState<string | null>(null)
  const project = props.project
  /* The jump applied last, by identity: a new jump object (one per press on the association) is
   * folded into the scope during this render, so the drawing in front receives the asked scope and
   * the asked cell in one commit — the map's own scope-change path and the cell's focus then land
   * together instead of the second overwriting the first. */
  const [appliedJump, setAppliedJump] = React.useState<SparkTarget | null>(null)
  if (props.jump !== null && props.jump !== appliedJump) {
    setAppliedJump(props.jump)
    if (props.jump.kind === 'cycle') {
      setScope(props.jump.id)
    } else {
      /* A cell leads with the line that owns it, so the ask lands as that line's scope; a cell no
       * line owns (or one the record no longer holds) reads the whole workspace, where it is drawn. */
      const asked = project?.nodeById[props.jump.id]
      setScope(asked === undefined ? null : (ownersOf(asked)[0] ?? null))
    }
  }
  /* The lines a press on the scope control can really show, read from the drawing in front — one
   * reading per drawing, since the two can show different things:
   *
   * - The map offers a line while it draws something for it: a cell its own fold keeps, or the
   *   milestone card standing in for its delivered cells. With the switch off a delivered line has no
   *   card and every cell it holds is taken off the page, so its row would be exactly that empty
   *   drawing.
   * - The list offers every line the record still has a cell to list under it. The switch's words say
   *   it folds milestones on the map; narrowing the list to a delivered line is a reading of that
   *   line, so the switch must not take that row off the list.
   *
   * A row is therefore never a press that clears the drawing in front. */
  const scopeLines = React.useMemo(() => {
    if (project === null) return null
    const lines = new Set<string>()
    if (props.mode === 'detail') {
      /* The list's own grouping, from the cells the record holds: a line no cell belongs to would
       * list nothing under it. */
      for (const node of project.nodes) for (const id of ownersOf(node)) lines.add(id)
      return lines
    }
    const fold = foldMilestones({
      nodes: project.nodes,
      edges: project.graph.edges,
      milestones: readMilestones(project),
      show: props.showMilestones,
    })
    for (const node of fold.nodes) for (const id of ownersOf(node)) lines.add(id)
    for (const card of fold.cards) lines.add(card.cycleId)
    return lines
  }, [project, props.showMilestones, props.mode])
  /* The scope is looked up once, so the drawing in front and the band's count are handed one answer:
   * the line itself. A scope the record no longer has (the line was deleted elsewhere), or one the
   * drawing in front shows nothing under, reads as the whole workspace rather than as nothing: the
   * control does not offer it either. Switching drawings therefore lands on that default scope when
   * the pick the other drawing offered means nothing here — the whole workspace, not a blank pick. */
  const line = scope === null || project === null
    ? null
    : (project.cycles.find((cycle) => cycle.id === scope && scopeLines?.has(cycle.id) === true) ?? null)
  const live = line?.id ?? null
  /* The cells no line colors in: the page's own gate, empty in the ordinary case and then not drawn
   * at all. One list from the model, so the figure and the batch the presses hand over are one set. */
  const unassigned = project?.unassigned ?? []
  /* The adoption targets. The pick starts on this page's own scope (a reader looking at one line is
   * taking the cells there), falls back to the first line on the record, and a line the record no
   * longer holds stops being the target instead of squatting in the state. */
  const [into, setInto] = React.useState<string | null>(null)
  const [title, setTitle] = React.useState('')
  const [adopting, setAdopting] = React.useState(false)
  const cycles = project?.cycles ?? []
  /* The lines actually holding work right now: the band's quick items. The same `running` word the
   * line category reads is the whole judgment — a line between rounds is no shortcut, and a row
   * that exists only while there is something in hand needs no empty state of its own. */
  const running = cycles.filter((one) => one.state === 'running')
  const target = into !== null && cycles.some((one) => one.id === into) ? into : (live ?? cycles[0]?.id ?? '')
  const adopt = React.useCallback((cycleId: string, words: string): void => {
    if (adopting || unassigned.length === 0) return
    setAdopting(true)
    /* The words were taken in: only a landed call clears the box — a refused one keeps the reader's
     * title for further editing, the same courtesy the note line's own box gets. */
    void props
      .onAdopt(unassigned.map((node) => node.id), cycleId, words)
      .then((landed) => {
        if (landed) setTitle('')
      })
      .finally(() => setAdopting(false))
  }, [adopting, unassigned, props.onAdopt])
  /* What the scope holds, in the one arithmetic the band says: the sections whose cells are in hand,
   * counted by the same `nodesOf` the list groups by — so the number and the rows under it can never
   * disagree. A section with nothing in it draws nothing: a zero is not a reading the band owes, and
   * the list already says an empty section by not standing it up. */
  const held = project === null ? [] : HELD_GROUPS
    .map((group) => ({ group, n: nodesOf(group.key, line, project).length }))
    .filter((one) => one.n > 0)
  return (
    <PaneFrame id="nodes" active={props.active} noNodes={props.noNodes} className="superworker-board">
      {unassigned.length === 0 ? null : (
        <section className="superworker-unassigned" aria-label={t('board.unassigned.aria')}>
          {/* The figure and the record's own word for those cells: a bare number would carry no unit. */}
          <span className="superworker-unassigned-figs">
            <b className="superworker-num">{String(unassigned.length)}</b>
            {t('board.unassigned.word')}
          </span>
          {/* Two targets, each press on its own control: a line the record already holds, or the
              reader's words for a new one. A record with no line yet has no first target to draw —
              nothing is drawn for what is not there — so only the words stand then. */}
          {cycles.length === 0 ? null : (
            <React.Fragment>
              <span className="superworker-pick">
                <select
                  aria-label={t('board.unassigned.line.aria')}
                  value={target}
                  disabled={adopting}
                  onChange={(event) => setInto(event.target.value)}
                >
                  {cycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.id}</option>)}
                </select>
              </span>
              <button
                type="button"
                className="superworker-mini"
                disabled={adopting || target === ''}
                onClick={() => adopt(target, '')}
              >
                {t('board.unassigned.adopt')}
              </button>
            </React.Fragment>
          )}
          <span className="superworker-unassigned-new">
            <input
              type="text"
              className="superworker-textin"
              aria-label={t('board.unassigned.title.aria')}
              placeholder={t('board.unassigned.title.placeholder')}
              value={title}
              disabled={adopting}
              onChange={(event) => setTitle(event.target.value)}
            />
          </span>
          <button
            type="button"
            className="superworker-mini"
            disabled={adopting || title.trim() === ''}
            onClick={() => adopt('', title.trim())}
          >
            {t('board.unassigned.create')}
          </button>
        </section>
      )}
      <section className="superworker-band">
        {/* The scope control is the workspace selector's own object: a native list, wearing this
            panel's picker dress. Its rows are the lines by their own names — a line is a line, and the
            control says nothing about what it is doing — but only the ones the drawing in front can
            show, read once above. A line whose drawing would be empty is no row at all: a scope that
            shows an empty drawing is a reading of nothing. */}
        <span className="superworker-pick">
          <select
            id="node-scope"
            aria-label={t('board.scope.aria')}
            value={live ?? ''}
            onChange={(event) => setScope(event.target.value.length === 0 ? null : event.target.value)}
          >
            <option value="">{t('common.global')}</option>
            {(project?.cycles ?? []).filter((cycle) => scopeLines?.has(cycle.id) === true).map((cycle) => (
              /* A row is a line by its own name; only a line that declared a non-default work kind
               * says so, as one light suffix. A `code` line — the default, and most lines — draws
               * its bare id: the absence of the suffix is the reading, not a word held back. */
              <option key={cycle.id} value={cycle.id}>
                {cycle.kind === 'code' ? cycle.id : `${cycle.id} · ${lineKindWord(t, cycle.kind)}`}
              </option>
            ))}
          </select>
        </span>
        {/* The lines in hand, as the scope's own quick items: one per running line, named by the
            record's own id. A press is the scope control's own answer — the page reads that line —
            and pointing at one, or reaching it by keyboard, holds the drawing's spotlight on that
            line while the pointer or the focus stays. The hand points at the map's ink, and at the
            whole workspace's at that: it stands only while the global map is the drawing in front,
            since under one line's scope the page already reads that line, and over the list the
            pointing would light nothing the page shows. */}
        {props.mode === 'map' && live === null && running.length > 0 ? (
          <span className="superworker-running" role="group" aria-label={t('board.running.aria')}>
            {running.map((cycle) => (
              <button
                key={cycle.id}
                type="button"
                className="superworker-mini"
                data-cycle={cycle.id}
                onMouseEnter={() => setSpotlight(cycle.id)}
                onMouseLeave={() => setSpotlight(null)}
                onFocus={() => setSpotlight(cycle.id)}
                onBlur={() => setSpotlight(null)}
                onClick={() => {
                  /* The press takes the pointing with it: the item leaves the page together with
                   * the scope it sets, and a blur that never comes would leave the line held in
                   * ink with neither pointer nor focus on it. */
                  setSpotlight(null)
                  setScope(cycle.id)
                }}
              >
                {cycle.id}
              </button>
            ))}
          </span>
        ) : null}
        {/* The two drawings, as the issue page's segmented control says its own two levels: one of
            them in play, both named. */}
        <div className="superworker-seg" role="group" aria-label={t('board.mode.aria')}>
          {NODE_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              className="superworker-segbtn"
              id={`node-mode-${mode}`}
              aria-pressed={props.mode === mode}
              onClick={() => props.onMode(mode)}
            >
              {t(MODE_WORDS[mode])}
            </button>
          ))}
        </div>
        {/* The band's right end: how much is in hand under this scope. The marks are the ones the
            rows and the cards wear — the same pause, ring and dashed circle — so the count says
            which state it is counting without a second vocabulary, and the word beside the number
            says it again in words. It answers no press: it is a reading, not a filter. */}
        <div className="superworker-count">
          {held.map((one) => (
            <span key={one.group.key} className="superworker-pill">
              <BucketMark bucket={one.group.bucket} />
              <b className="superworker-num">{String(one.n)}</b>
              {t(one.group.word)}
            </span>
          ))}
        </div>
      </section>

      {/* The map measures its own viewport, and a hidden pane measures zero: it is measured while it
          is the drawing in front, and again each time a resize lands. The map takes the scope's own
          id — it filters by it and reads no line; the list takes the line, which is what it groups
          by. */}
      <MapBody
        active={props.active && props.mode === 'map'}
        hidden={props.mode !== 'map'}
        project={project}
        go={props.go}
        stranded={props.stranded}
        onRefresh={props.onRefresh}
        scope={live}
        spotlight={spotlight}
        onSpotlight={setSpotlight}
        showMilestones={props.showMilestones}
        focusJump={props.jump}
      />
      <DetailBody
        project={project}
        hidden={props.mode !== 'detail'}
        cycle={line}
        go={props.go}
        stranded={props.stranded}
        openingNode={props.openingNode}
        onOpenNode={props.onOpenNode}
      />
    </PaneFrame>
  )
}
