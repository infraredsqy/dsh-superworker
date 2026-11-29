/**
 * The milestones pane: the page that answers what the past delivered, one card per archived line,
 * the latest delivery first (`byDelivery`, the model's own order for the past).
 *
 * The page stands on the board's own reading rows: a card is the shared foldable section, its rows
 * are the shared row, so the delivered past is read with the same eyes as the work in play — the
 * same marks, the same names, the same right-end figures. What a row press does is the map's and
 * the list's answer too: the cell's conversation on this machine, or silence — a delivered line
 * whose sessions this machine no longer holds is still worth reading, and never pretends otherwise.
 *
 * Nothing here computes a reading: which lines are over is `readMilestones`, the order of the past
 * is `byDelivery`, and the words are the lookup tables'. A record with no archived line says so in
 * one sentence and draws no furniture.
 */
import * as React from 'react'
import type { MilestoneReading, NodeReading, ProjectReading } from '../model/index.ts'
import { byDelivery, readMilestones } from '../model/index.ts'
import { useT } from './locale.ts'
import { lineKindWord, sourceWord, timeOf, unit } from './words.ts'
import { nodeName, nodeHover } from './nodes.ts'
import { StateMark } from './marks.tsx'
import { FoldSection } from './widgets.tsx'
import type { NodeGo } from './map.tsx'

/**
 * The milestones page's own body, without the frame it stands in: the pane shell is the panel's
 * (`panel.tsx`), the same as every other view's.
 * @param props - The reading, and where a row's press goes. A record with no archived line under it
 *   is one sentence; there is no second thing to draw and no empty shelf to stand it on.
 */
export function MilestonesBody(props: {
  readonly project: ProjectReading
  readonly go: NodeGo | null
}): React.ReactElement {
  const t = useT()
  /* Which lines are over is the model's reading of the record; the order the past is read in is the
   * model's too. One step, before anything is drawn, so no card ever renders out of order. */
  const milestones = React.useMemo(() => byDelivery(readMilestones(props.project)), [props.project])
  if (milestones.length === 0) return <p className="superworker-innone">{t('milestones.empty')}</p>
  return (
    <div className="superworker-scroll" role="region" aria-label={t('milestones.list.aria')} tabIndex={0}>
      {milestones.map((milestone) => (
        <MilestoneCard key={milestone.cycleId} milestone={milestone} project={props.project} go={props.go} />
      ))}
    </div>
  )
}

/**
 * One delivered line, folded: the card's head says what the line was and what handing it in came to
 * — how many cells it stands for (with its unit), and when the last of them was delivered. A line
 * the record gave no delivery moment draws no moment, and a `code` line — the default — draws no
 * kind word: the absence is the reading, not a word held back. The page opens the cards folded, so
 * it answers "what has been delivered" in one glance and opens a phase only on the reader's ask.
 */
function MilestoneCard(props: {
  readonly milestone: MilestoneReading
  readonly project: ProjectReading
  readonly go: NodeGo | null
}): React.ReactElement {
  const t = useT()
  const { milestone, project } = props
  const [folded, setFolded] = React.useState(true)
  return (
    <FoldSection
      folded={folded}
      onToggle={() => setFolded((value) => !value)}
      title={milestone.title ?? milestone.cycleId}
      figs={(
        <React.Fragment>
          {milestone.kind === 'code' ? null : <span className="superworker-mtag">{lineKindWord(t, milestone.kind)}</span>}
          <span>
            <b className="superworker-num">{String(milestone.count)}</b>
            {unit(t, 'milestones.nodes.one', 'milestones.nodes.other', milestone.count)}
          </span>
          {milestone.completedAt === null
            ? null
            : <span className="superworker-rowtime superworker-num">{timeOf(t, milestone.completedAt, project.at)}</span>}
        </React.Fragment>
      )}
    >
      {milestone.nodeIds.map((id) => {
        const node = project.nodeById[id]
        if (node === undefined) return null
        return <MilestoneRow key={id} node={node} at={project.at} go={props.go} />
      })}
    </FoldSection>
  )
}

/**
 * One delivered cell: the mark the list's rows wear, its name, the moment it was handed in, and its
 * source beside them when a plugin laid it down. The row is also the way into the cell's own
 * conversation — the same target the map's cards and the list's rows go to — and a row whose cell
 * has no session this machine holds is not pressable and does not pretend to be: it takes no
 * pointer, no focus and no role.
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
  const goTo = (): void => {
    if (target !== null) props.go?.open(target)
  }
  return (
    <div
      className="superworker-row"
      data-id={node.id}
      role={target === null ? undefined : 'button'}
      tabIndex={target === null ? undefined : 0}
      title={target === null ? undefined : t('board.row.go')}
      onClick={target === null ? undefined : goTo}
      onKeyDown={target === null ? undefined : (event) => {
        /* Only the row's own keys: a press on an action inside it is the action's. */
        if (event.target !== event.currentTarget) return
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        goTo()
      }}
    >
      <StateMark node={node} at={props.at} />
      <span className="superworker-rowtitle" title={nodeHover(node)}>{nodeName(node)}</span>
      <span className="superworker-rowfigs">
        {/* The moment a delivered cell speaks of is its delivery; one the record never wrote stays
            blank rather than wearing a placeholder. */}
        {node.completedAt === null
          ? null
          : <span className="superworker-rowtime superworker-num">{timeOf(t, node.completedAt, props.at)}</span>}
        {/* The cell's source, when a plugin laid it down: the same quiet word the map's card and the
            list's row wear — one reading, one face, wherever the cell is met. */}
        {node.insertedBy === undefined ? null : <span className="superworker-mtag">{sourceWord(t, node.insertedBy)}</span>}
      </span>
    </div>
  )
}
