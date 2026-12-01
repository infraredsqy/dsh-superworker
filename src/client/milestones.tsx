/**
 * The achievements drawing: what the past delivered, read as a chronicle — the project's own totals
 * over one centred reading column, then one entry per delivered line down a single axis, the latest
 * delivery first (`readAchievements`, the model's own order for the past).
 *
 * An entry stands folded: the day it was delivered, the line's title, how many cells it stands for
 * and how long their work measured. The cells themselves are one press away and open in place, so
 * the page answers "what have we handed in" in one glance and "what was in that batch" only on the
 * reader's ask. Rows are the board's own reading rows — the shared mark, the shared name, the shared
 * right-end figures — because a delivered cell is read with the same eyes wherever it is met. What a
 * row press does is the map's and the list's answer too: the cell's conversation on this machine, or
 * silence — a delivered line whose sessions this machine no longer holds is still worth reading and
 * never pretends otherwise.
 *
 * Each entry's head carries one second press, and it is about the entry rather than about its cells:
 * the line's own topology on the overview's map. It stands beside the fold control rather than
 * inside it, so the two presses are two targets and an ask to see the topology can never fold the
 * entry as a side effect.
 *
 * Nothing here computes a reading: which lines are over, what each measured and what the project
 * totals are `readAchievements`; the words are the lookup tables'. A record with no delivered line
 * says so in one sentence and draws no furniture.
 */
import * as React from 'react'
import type { AchievementsReading, MilestoneReading, NodeReading, ProjectReading } from '../model/index.ts'
import { readAchievements } from '../model/index.ts'
import { useT } from './locale.ts'
import { elapsedOf, lineKindWord, rowTitle, sourceWord, timeOf, unit } from './words.ts'
import { lineName, nodeName, nodeHover } from './nodes.ts'
import { StateMark } from './marks.tsx'
import { CellRow, useRowPress } from './widgets.tsx'
import type { NodeGo } from './map.tsx'

/**
 * How many cells a single delivery has to stand for before the chronicle marks it as a major batch.
 *
 * A reading of the drawing, not of the record: the model counts cells, and where "big enough to
 * stand apart" sits is this page's own judgment. Ten is the point where a delivery reads as a
 * rewrite next to the day-to-day closings beside it.
 */
const MAJOR_BATCH = 10

/**
 * The achievements drawing's own body, without the frame it stands in: the pane shell, the band and
 * the switch between the overview's three drawings are the pane's (`board.tsx`), the same as every
 * other drawing's.
 * @param props - The reading, where a row's press goes, whether this drawing is the one on screen,
 *   and where an entry's topology ask goes. A record with no delivered line under it is one
 *   sentence; there is no second thing to draw and no empty shelf to stand it on.
 */
export function MilestonesBody(props: {
  readonly project: ProjectReading
  readonly go: NodeGo | null
  /** Whether this drawing is the one on screen; the others are still mounted, and hidden. */
  readonly hidden: boolean
  /** Read one delivered line's own topology on the map: the line's own id. */
  readonly onTopology: (cycleId: string) => void
}): React.ReactElement {
  const t = useT()
  /* Which lines are over, what each measured and what the project totals are: one reading of the
   * record, taken once before anything is drawn, so no entry ever renders out of order. */
  const reading = React.useMemo(() => readAchievements(props.project), [props.project])
  if (reading.milestones.length === 0) {
    return (
      <div className="superworker-scroll" role="region" aria-label={t('milestones.list.aria')} tabIndex={0} hidden={props.hidden}>
        <p className="superworker-innone">{t('milestones.empty')}</p>
      </div>
    )
  }
  return (
    <div className="superworker-scroll" role="region" aria-label={t('milestones.list.aria')} tabIndex={0} hidden={props.hidden}>
      <div className="superworker-ach">
        <AchievementPlate reading={reading} />
        <div className="superworker-chron">
          {reading.milestones.map((milestone) => (
            <MilestoneEntry
              key={milestone.cycleId}
              milestone={milestone}
              project={props.project}
              go={props.go}
              onTopology={props.onTopology}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * The project's own three totals: how many lines it has delivered, how many cells those lines stand
 * for, and how long their work measured.
 *
 * The plate stands only over a record that has something delivered — a record with none gets the
 * page's one sentence instead, never this box standing empty. A total the record cannot measure is
 * not drawn at all: when not one delivered line carries a duration, the time reading leaves with the
 * separator before it rather than printing a `0` that would read as "this project took no time".
 *
 * When only some of the delivered lines carried a duration, the time is those lines' total and not
 * the project's, so its unit says which: "measured over N lines" rather than the whole-record word a
 * complete record wears. The plate must never print a part's sum in the whole's voice.
 *
 * The scope is read at the granularity the time is summed at — the cells — not at the lines': a line
 * can be measured over some of its cells and not others, and such a line is a "measured line" while
 * its total still covers only part of the work it stands for. So the whole-record voice is earned by
 * covering every cell the plate counts, and anything short of that states its coverage.
 */
function AchievementPlate(props: { readonly reading: AchievementsReading }): React.ReactElement {
  const t = useT()
  const { reading } = props
  /* Every cell the plate counts measured means the reading is the project's own time; fewer means it
   * is a subset's total and the unit has to say so. */
  const wholeRecord = reading.measuredCells === reading.nodes
  return (
    <div className="superworker-plate">
      <span className="superworker-plate-cell">
        <b className="superworker-num">{String(reading.achievements)}</b>
        <span className="superworker-plate-unit">
          {unit(t, 'milestones.plate.achievements.one', 'milestones.plate.achievements.other', reading.achievements)}
        </span>
      </span>
      <i className="superworker-plate-sep" aria-hidden="true" />
      <span className="superworker-plate-cell">
        <b className="superworker-num">{String(reading.nodes)}</b>
        <span className="superworker-plate-unit">{unit(t, 'milestones.nodes.one', 'milestones.nodes.other', reading.nodes)}</span>
      </span>
      {reading.seconds === null ? null : (
        <React.Fragment>
          <i className="superworker-plate-sep" aria-hidden="true" />
          <span className="superworker-plate-cell">
            <b className="superworker-num">{elapsedOf(t, reading.seconds)}</b>
            <span className="superworker-plate-unit">
              {wholeRecord
                ? t('milestones.plate.seconds')
                : t('milestones.plate.seconds.measured', { nodes: String(reading.measuredCells) })}
            </span>
          </span>
        </React.Fragment>
      )}
    </div>
  )
}

/**
 * One delivery on the chronicle: a dot on the axis and the entry beside it.
 *
 * The head says what the past handed in — the day it landed, the line's own title, its kind when it
 * is not the default, how many cells it stands for and what their work measured — and holds the
 * entry's two presses: the fold (the head's own control, which opens the cells in place) and the
 * topology ask at its right end (which reads that line on the map). They are two controls, not one
 * with a second meaning: a press on either does exactly its own thing, and an ask to see the
 * topology never folds the entry on its way out.
 *
 * A line the record gave no delivery moment draws no moment, and a `code` line — the default —
 * draws no kind word: the absence is the reading, not a word held back. A batch big enough to stand
 * apart from the day-to-day closings beside it says so on its dot and on its count (see
 * {@link MAJOR_BATCH}).
 */
function MilestoneEntry(props: {
  readonly milestone: MilestoneReading
  readonly project: ProjectReading
  readonly go: NodeGo | null
  readonly onTopology: (cycleId: string) => void
}): React.ReactElement {
  const t = useT()
  const { milestone, project } = props
  const [folded, setFolded] = React.useState(true)
  const major = milestone.count >= MAJOR_BATCH
  const topology = t('milestones.topology')
  return (
    <section
      className={`superworker-chron-entry${major ? ' is-major' : ''}${folded ? ' is-folded' : ''}`}
      data-cycle={milestone.cycleId}
    >
      <i className="superworker-chron-dot" aria-hidden="true" />
      <div className="superworker-chron-head">
        <button
          type="button"
          className="superworker-chron-toggle"
          aria-expanded={!folded}
          onClick={() => setFolded((value) => !value)}
        >
          <span className="superworker-chron-left">
            <span className="superworker-chron-date">
              {milestone.completedAt === null
                ? null
                : <span className="superworker-num">{timeOf(t, milestone.completedAt, project.at)}</span>}
              {milestone.kind === 'code' ? null : <span className="superworker-tag">{lineKindWord(t, milestone.kind)}</span>}
            </span>
            <span className="superworker-chron-title">{lineName(milestone.title, milestone.cycleId)}</span>
          </span>
          <span className="superworker-chron-right">
            <span className="superworker-chron-nodes">
              <b className="superworker-num">{String(milestone.count)}</b>
              <span className="superworker-chron-unit">{unit(t, 'milestones.nodes.one', 'milestones.nodes.other', milestone.count)}</span>
            </span>
            {milestone.seconds === null
              ? null
              : <span className="superworker-chron-dur superworker-num">{elapsedOf(t, milestone.seconds)}</span>}
          </span>
        </button>
        {/* The topology ask: the entry's own line on the map. A glyph and its word, in the panel's
            quiet button — one more press on the head, never a second meaning for the head's own. */}
        <button
          type="button"
          className="superworker-mini superworker-chron-topo"
          aria-label={`${topology} ${lineName(milestone.title, milestone.cycleId)}`}
          title={topology}
          onClick={() => props.onTopology(milestone.cycleId)}
        >
          <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3">
            <rect x="1.8" y="3.2" width="4" height="4" rx="1" />
            <rect x="10.2" y="1.8" width="4" height="4" rx="1" />
            <rect x="10.2" y="10.2" width="4" height="4" rx="1" />
            <path d="M5.8 5.2h4.4M5.8 5.2c2.4 0 2.4 7 4.4 7" />
          </svg>
          {topology}
        </button>
      </div>
      <div className="superworker-chron-body">
        <div className="superworker-chron-cells">
          <div className="superworker-chron-rows">
            {milestone.nodeIds.map((id) => {
              const node = project.nodeById[id]
              if (node === undefined) return null
              return <MilestoneRow key={id} node={node} at={project.at} go={props.go} />
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * One delivered cell: the mark the list's rows wear, its name, the moment it was handed in, and its
 * source beside them when a plugin laid it down. The row is also the way into the cell's own
 * conversation — the same target the map's cards and the list's rows go to — and a row whose cell
 * has no session this machine holds is not pressable and does not pretend to be: it takes no
 * pointer, no focus and no role. What it keeps is the reading: its hover says the delivery's exact
 * hour either way.
 */
function MilestoneRow(props: {
  readonly node: NodeReading
  /** The moment the reading was taken: every stamp on this page is read against it. */
  readonly at: Date
  readonly go: NodeGo | null
}): React.ReactElement {
  const t = useT()
  const { node } = props
  const target = props.go === null ? null : props.go.targetOf(node)
  /* The same whole-row press the list's rows take: the row is the way into the cell's own
   * conversation, and a row nothing admits is not a control. */
  const press = useRowPress({
    admitted: target !== null,
    press: () => {
      if (target !== null) props.go?.open(target)
    },
  })
  return (
    <CellRow
      id={node.id}
      mark={<StateMark node={node} at={props.at} />}
      name={nodeName(node)}
      hover={nodeHover(node)}
      /* The row's hover carries the exact time the delivery landed: the chronicle's own line spells it
       * already, and a cell standing in a folded section is read by this alone. It is the delivery's
       * hour whether or not this machine still holds the conversation. */
      title={rowTitle(t, node, props.at, target !== null)}
      press={press}
    >
      {/* The moment a delivered cell speaks of is its delivery; one the record never wrote stays
          blank rather than wearing a placeholder. */}
      {node.completedAt === null
        ? null
        : <span className="superworker-rowtime superworker-num">{timeOf(t, node.completedAt, props.at)}</span>}
      {/* The cell's source, when a plugin laid it down: the same quiet word the map's card and the
          list's row wear — one reading, one face, wherever the cell is met. */}
      {node.insertedBy === undefined ? null : <span className="superworker-mtag">{sourceWord(t, node.insertedBy)}</span>}
    </CellRow>
  )
}
