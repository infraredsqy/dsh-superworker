/**
 * The node page: one reading, three drawings, and the band that says which drawing.
 *
 * The scope is a filter over the record's cells — "the whole workspace" is that filter with nothing
 * taken out — and the drawing in front is handed that one answer, so what a reader sees is one line's
 * cells rather than two readings that could disagree. Which drawing stands in front is the reader's
 * pick and is remembered in the settings document (`nodeMode`), the way the tab is; which scope they
 * are looking at is this page's own state and goes away with it.
 *
 * The band carries exactly two things, and neither of them changes from one drawing to the next: the
 * three-way switch at its left end and the count of what is in hand at its right. It never offers a
 * scope control: a line is read by asking for it — the map's own lens, an achievement's topology, a
 * promoted spark's association — and the ask arrives as the `jump` request rather than as a pick from
 * a list that would have to say which drawings can seat which line. That is also why the switch keeps
 * its geometry: nothing beside it grows or shrinks when the drawing changes.
 *
 * Over the band stands the page's one gate: the cells no line colors in. It exists only while there
 * are such cells, and it carries the two targets the record's own words offer — a line already on the
 * record (`cycle add`), or a new one the reader names (`cycle create` + `cycle add`).
 *
 * All three drawings stay mounted while the page stands: the map's camera, the list's folds and its
 * scroll, the chronicle's folded entries are the reader's place on the page, and a switch to another
 * drawing is a look at the same cells from another side, not a fresh arrival.
 */
import * as React from 'react'
import type { ProjectReading } from '../model/index.ts'
import { nodesOf, ownersOf } from '../model/index.ts'
import { useT } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import { lineName } from './nodes.ts'
import { NODE_MODES, type LensBase, type NodeMode } from './prefs.ts'
import type { JumpTarget } from './spark-jump.ts'
import { PaneFrame } from './widgets.tsx'
import { MapBody, type NodeGo } from './map.tsx'
import { HELD_GROUPS, DetailBody } from './detail.tsx'
import { MilestonesBody } from './milestones.tsx'
import { BucketMark } from './marks.tsx'

/** What each drawing is called, as a key rather than as a word: the control draws it when it draws. */
const MODE_WORDS: Readonly<Record<NodeMode, WordKey>> = {
  map: 'board.mode.map',
  milestones: 'board.mode.milestones',
  detail: 'board.mode.detail',
}

/**
 * The page's shell: the unassigned gate, the band over the three drawings, and the drawings
 * themselves.
 * @param props - Visibility, whether the workspace has any cell at all, the reading, which drawing is
 *   in front (and where a pick is written back), where a cell's press goes, the stranded claims, the
 *   refresh, the open-session action with the cell whose write is in flight, the adoption write
 *   (which resolves to whether it landed), where an achievement's topology ask goes, and the jump
 *   request another pane raised.
 */
export function BoardPane(props: {
  readonly active: boolean
  readonly noNodes: boolean
  readonly project: ProjectReading | null
  /** Which drawing stands in front. */
  readonly mode: NodeMode
  readonly onMode: (mode: NodeMode) => void
  /** The map's base lens with no line picked; the document remembers it, the lens control moves it. */
  readonly lens: LensBase
  /** Set the base lens: the shell persists it, this page takes any picked line off with it. */
  readonly onLens: (lens: LensBase) => void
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
  /** Read one delivered line's own topology on the map: its own id. */
  readonly onTopology: (cycleId: string) => void
  /**
   * A jump from another pane (a promoted spark's association, an achievement's topology): read the
   * line, or the cell, on this page. It is a request, not a state of this page — applied once, by
   * identity, and never read back over the reader's own picks.
   */
  readonly jump: JumpTarget | null
}): React.ReactElement {
  const t = useT()
  const [scope, setScope] = React.useState<string | null>(null)
  /* The pointing hand over the page: which line a transient spotlight is on. It is never stored:
   * gone the moment the pointer or the focus leaves, and a spotlight the record no longer answers
   * lights nothing (the drawing falls back to its own reading), so no stale id can squat here
   * either. */
  const [spotlight, setSpotlight] = React.useState<string | null>(null)
  /* The lens's two hands, answered by the map's own control. Setting the base lens takes any picked
   * line off with it — the control said "read the record at this lens", which is a whole-workspace
   * ask — and picking a line leaves the base lens alone: it is where the page falls back to. */
  const pickLens = React.useCallback((lens: LensBase) => {
    setScope(null)
    props.onLens(lens)
  }, [props.onLens])
  const pickCycle = React.useCallback((cycleId: string | null) => setScope(cycleId), [])
  const project = props.project
  /* The jump applied last, by identity: a new jump object (one per press) is folded into the scope
   * during this render, so the drawing in front receives the asked scope and the asked cell in one
   * commit — the map's own scope-change path and the cell's focus then land together instead of the
   * second overwriting the first. */
  const [appliedJump, setAppliedJump] = React.useState<JumpTarget | null>(null)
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
  /* The scope is looked up once and answered as the map's own seat: a line the record no longer
   * holds (it was deleted elsewhere) reads as the whole workspace rather than as nothing. The list
   * and the band's count take no seat — the ledger is read whole wherever the map stands, so the
   * walk back from a scoped map still finds every line and every count. */
  const live = scope === null || project === null
    ? null
    : (project.cycles.some((cycle) => cycle.id === scope) ? scope : null)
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
  /* What the workspace holds, in the one arithmetic the band says: the sections whose cells are in
   * hand, counted by the same `nodesOf` the list groups by, over the whole record — the count is a
   * reading of the workspace, not of the drawing in front, so a line the map is scoped to cannot
   * hide the rest of it. A section with nothing in it draws nothing: a zero is not a reading the
   * band owes. */
  const held = project === null ? [] : HELD_GROUPS
    .map((group) => ({ group, n: nodesOf(group.key, null, project).length }))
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
                  {cycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{lineName(cycle.title, cycle.id)}</option>)}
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
      <section className="superworker-band is-board">
        {/* The page's three drawings, as the issue page's segmented control says its own two levels:
            one of them in play, all three named. Where it stands never moves — the band's other end
            is a reading, and a reading that comes and goes is why the count holds the right edge. */}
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
            says it again in words. It answers no press: it is a reading, not a filter. Nothing in
            hand is no pill at all, and the box keeps the edge either way. */}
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
          is the drawing in front, and again each time a resize lands. The map takes the lens's own
          answer — it filters by it and reads no line. The list takes neither the lens nor the line:
          the ledger is the whole record, wherever the map stands. The chronicle takes neither either:
          the past is read whole, which is the question it answers. */}
      <MapBody
        active={props.active && props.mode === 'map'}
        hidden={props.mode !== 'map'}
        project={project}
        go={props.go}
        stranded={props.stranded}
        onRefresh={props.onRefresh}
        lens={props.lens}
        scope={live}
        onLens={pickLens}
        onFocusCycle={pickCycle}
        spotlight={spotlight}
        onSpotlight={setSpotlight}
        focusJump={props.jump}
      />
      {project === null ? null : (
        <MilestonesBody
          project={project}
          go={props.go}
          hidden={props.mode !== 'milestones'}
          onTopology={props.onTopology}
        />
      )}
      <DetailBody
        project={project}
        hidden={props.mode !== 'detail'}
        go={props.go}
        stranded={props.stranded}
        openingNode={props.openingNode}
        onOpenNode={props.onOpenNode}
        onTopology={props.onTopology}
      />
    </PaneFrame>
  )
}
