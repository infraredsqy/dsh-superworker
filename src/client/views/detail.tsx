/**
 * The list: the record's ledger, one section per line.
 *
 * The sections are the work's own split — the lines still in play on top and open, the delivered
 * lines after and folded, the cells no line owns in one trailing section — and the ledger is read
 * whole: which line the map's lens seats is the map's own business, and the walk back here from a
 * scoped map must still find every line and leave no scope to clear. Which sections there are, what
 * each holds and how each stands by default is the model's list reading (`detailGroupsOf`); this file
 * only draws it. A row
 * carries the cell's readings (its mark, its title, the moment it speaks of, the lines it belongs
 * to, its gate, what it still owes) and the two presses it can answer: the session the cell was
 * born in, and a fresh session for a cell that may start.
 *
 * A section's head carries one second press, and it is about the line rather than about its cells:
 * that line's own drawing on the map. It stands beside the fold control rather than inside it, so
 * the two presses are two targets and an ask to see the line can never fold the section as a side
 * effect — the same two-controls-one-row shape the chronicle's entries draw.
 *
 * Nothing here computes a reading, and nothing here decides which line a session opens under: the
 * pane hands the row the line, and the row hands it back with the cell.
 */
import * as React from 'react'
import type { DetailGroupKey, NodeBucket, NodeReading, ProjectReading, RelayFaultReading } from '../../model/index.ts'
import { bucketOf, dispatchCycleOf, ownersOf } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import { gateWord, NODE_WORDS, rowTitle, stampOf, timeOf, unit } from '../shared/words.ts'
import { lineName, nodeName, nodeHover } from '../shared/nodes.ts'
import { detailGroupsOf, type DetailGroup } from '../../model/index.ts'
import { CellRow, FoldSection, useRowPress } from '../shared/widgets.tsx'
import { DepsChip, FaultChip, GateChip, OwnerTag, SourceChip, StateMark } from '../shared/marks.tsx'
import type { NodeGo } from './map.tsx'

/**
 * The band's own three sections, in the order the band says them: the cells in hand — waiting for a
 * person, on a line, or ready to start — and so the three the board's band counts.
 *
 * The count is a reading of the whole workspace (`nodesOf`), not of the list's sections: the list's
 * regrouping does not move it.
 */
export interface HeldSection {
  readonly key: DetailGroupKey
  /** Which word the count wears, looked up when the pill is drawn so the table knows no language. */
  readonly word: WordKey
  /** The bucket this section collects, which is the mark its count wears in the band. */
  readonly bucket: NodeBucket
}

export const HELD_GROUPS: readonly HeldSection[] = [
  { key: 'shelved', word: NODE_WORDS.shelved, bucket: 'shelved' },
  { key: 'run', word: 'state.running', bucket: 'run' },
  { key: 'ready', word: 'state.ready', bucket: 'todo' },
]

/** The list itself, without the frame it stands in: the pane shell, the band and the switch between
 * the two drawings are the pane's (`board.tsx`). */
export function DetailBody(props: {
  readonly project: ProjectReading | null
  /** Whether this drawing is the one on screen; the other one is still mounted, and hidden. */
  readonly hidden: boolean
  readonly go: NodeGo | null
  /** The stranded dispatches, by node id: the line each cell's claim belongs to. */
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  /** The cell whose open-session write is in flight; its own action stands disabled meanwhile. */
  readonly openingNode: string | null
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  /** Read one line's own topology on the map: the line's own id. */
  readonly onTopology: (cycleId: string) => void
  /** Nodes carrying a non-empty `.superworker/nodes/<id>/config.json` override file. */
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  /** Jump to the map, select this node, and open its right-side Inspector. */
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { project } = props
  /* The ledger is read whole: the sections are the record's, not the map's lens'. */
  const groups = React.useMemo(
    () => (project === null ? [] : detailGroupsOf(project)),
    [project],
  )
  return (
    <div className="superworker-scroll" role="region" aria-label={t('view.nodes')} tabIndex={0} hidden={props.hidden}>
      {/* A pane with no reading is drawing nothing, and a reading with no section owes no row: the
          moment every row stands on is the frame's own (`project.at`), never a clock read here. */}
      {project === null ? null : groups.map((group) => (
        <DetailSection
          key={group.cycle === null ? 'unassigned' : group.cycle.id}
          group={group}
          at={project.at}
          go={props.go}
          stranded={props.stranded}
          relayFaults={props.relayFaults}
          openingNode={props.openingNode}
          onOpenNode={props.onOpenNode}
          onTopology={props.onTopology}
          nodeConfigs={props.nodeConfigs}
          onInspectNode={props.onInspectNode}
        />
      ))}
    </div>
  )
}

/**
 * One section: the line's head — its fold, its figures and its map ask — and the rows under it.
 *
 * The fold's default is the section's own reading, judged once where the section is first drawn;
 * from there the reader's toggle leads, so a later reading that re-draws the same line keeps the
 * place the reader made.
 */
function DetailSection(props: {
  readonly group: DetailGroup
  readonly at: Date
  readonly go: NodeGo | null
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  readonly openingNode: string | null
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  readonly onTopology: (cycleId: string) => void
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { group } = props
  const [folded, setFolded] = React.useState(group.folded)
  /* The head names the line the record names: its own title, or its id when the record wrote none.
   * The trailing section is the gate's own pile, and says the gate's own word — one fact, one word,
   * wherever it is met. */
  const cycle = group.cycle
  const name = cycle === null ? t('board.unassigned.aria') : lineName(cycle.title, cycle.id)
  /* The head's right end: the folded count (the one thing the section can still say while folded —
   * unfolded, the rows are in front of the reader and counting again would say the same thing
   * twice) and the line's last delivery beside it. A section with neither draws no figures at all. */
  const count = folded ? (
    <span className="superworker-rowcount">
      <b className="superworker-num">{group.nodes.length}</b>
      {unit(t, 'detail.folded.cells.one', 'detail.folded.cells.other', group.nodes.length)}
    </span>
  ) : null
  const delivered = group.deliveredAt === null ? null : (
    <span className="superworker-num">{timeOf(t, group.deliveredAt, props.at)}</span>
  )
  return (
    <FoldSection
      folded={folded}
      onToggle={() => setFolded((value) => !value)}
      title={name}
      figs={count === null && delivered === null ? null : (
        <React.Fragment>{count}{delivered}</React.Fragment>
      )}
      aside={cycle === null ? null : (
        /* The section's map ask: the line's own drawing. Its own control beside the fold's — one
         * more press on the head row, never a second meaning for the head's own. */
        <button
          type="button"
          className="superworker-mini superworker-detail-map"
          aria-label={`${t('detail.map')} ${name}`}
          title={t('detail.map')}
          onClick={() => props.onTopology(cycle.id)}
        >
          {t('detail.map')}
        </button>
      )}
    >
      {group.nodes.map((node) => (
        <Row
          key={node.id}
          node={node}
          at={props.at}
          go={props.go}
          stranded={props.stranded}
          relayFaults={props.relayFaults}
          openingNode={props.openingNode}
          onOpenNode={props.onOpenNode}
          hasOverride={props.nodeConfigs?.has(node.id) ?? false}
          onInspectNode={props.onInspectNode}
        />
      ))}
    </FoldSection>
  )
}

/**
 * One row: what the cell is doing, what it is called, and — at the row's right end — the moment and
 * every reading that qualifies it.
 *
 * The row is also the way into the cell's own conversation. A row whose cell has no session this
 * machine holds is not pressable and does not pretend to be: it takes no pointer cursor, no focus
 * and no role. The road itself is the shared row press (`widgets.tsx`), the same one the chronicle's
 * rows and the overview's windows take; the row's hover is the cell's own time reading and stands
 * with or without that road.
 */
function Row(props: {
  readonly node: NodeReading
  readonly at: Date
  readonly go: NodeGo | null
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  readonly openingNode: string | null
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  readonly hasOverride: boolean
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { node, at } = props
  const target = props.go === null ? null : props.go.targetOf(node)
  /* The line a fresh round opens under: the last line that owns the cell, and a cell no line owns
   * has none, so its row offers no action. */
  const cycle = dispatchCycleOf(node)
  const owners = ownersOf(node)
  const moment = node.stampAt
  /* A gate the row's own mark already says (the pause is the wait's own word) adds no second one;
   * the row reads its gate's kind off the mark's own bucket, and a manual or checkpoint gate — a
   * word the mark does not carry — stands here. A checkpoint the line has not reached yet stands
   * in the same slot, quiet: the model says one is coming (`checkpointAhead`), and a promise is
   * not a wait. */
  const gate = node.gate !== null && node.gate.kind !== 'shelved'
    ? { word: gateWord(t, node.gate), quiet: node.state === 'todo' }
    : node.gate === null && node.checkpointAhead
      ? { word: t('gate.checkpoint'), quiet: true }
      : null
  const fault = props.relayFaults?.[node.id]
  const openNode = props.onOpenNode
  const press = useRowPress({
    admitted: target !== null,
    press: () => {
      if (target !== null) props.go?.open(target)
    },
  })
  return (
    <CellRow
      /* The row's face is its bucket's, the same mapping the band's counts read: not-started work
       * wears the quieter title, and every other bucket's face is its mark. */
      id={node.id}
      extra={bucketOf(node) === 'todo' ? ' is-todo' : ''}
      mark={<StateMark node={node} at={at} dead={props.stranded[node.id] ?? null} />}
      name={nodeName(node)}
      hover={nodeHover(node)}
      /* The row's own hover is the cell's time reading, and it stands whether or not this machine can
       * open the cell's conversation: a cell with no gate keeps the exact hour it would otherwise
       * lose, and a gated one keeps the gate's own word beside its moment. */
      title={rowTitle(t, node, at, target !== null)}
      press={press}
    >
      {/* The time reading is the one the card's foot prints: how long ago, and which transition
          (`stampOf` in `words.ts`), from the model's own pair — never a second judgment here. */}
      {moment === null ? null : <span className="superworker-rowtime superworker-num">{stampOf(t, node, at)}</span>}
      {/* The cell's source chip, its owners, its gate word and its relay fault are the shared marks
          (`marks.tsx`) — one face for the row, the map's card and the delivered row. */}
      <SourceChip node={node} />
      {/* The lines the cell belongs to: every row of the ledger wears its own, no scope narrowing
          this list. */}
      <OwnerTag owners={owners} />
      {gate === null ? null : <GateChip word={gate.word} quiet={gate.quiet} />}
      <FaultChip fault={fault} at={at} />
      {/* The dependency answer is the reading's own (`readDeps`): ready rows say the ready word,
          rows that still owe a prerequisite say how many, and finished, held and parked rows owe no
          answer at all and draw nothing. One section holds rows in several states, so the answer
          lives on the row rather than on a section head. */}
      <DepsChip node={node} />
      {props.hasOverride ? (
        <button
          type="button"
          className="superworker-detail-override"
          title={t('config.node.override.badge')}
          aria-label={t('config.node.override.badge')}
          onClick={(event) => {
            event.stopPropagation()
            props.onInspectNode?.(node.id)
          }}
        />
      ) : props.onInspectNode !== undefined ? (
        <button
          type="button"
          className="superworker-mini superworker-detail-inspect"
          aria-label={`${t('config.node.inspector.open')} ${nodeName(node)}`}
          title={t('config.node.inspector.open')}
          onClick={(event) => {
            event.stopPropagation()
            props.onInspectNode?.(node.id)
          }}
        >
          {t('config.node.inspector.title')}
        </button>
      ) : null}
      {/* The one cell a session can be opened for is a ready one: the other rows say their own
          states and carry no action. While this cell's own open is in flight the action stands
          disabled until the write settles (settling takes the model minutes, and a second click
          would open a second session on the same cell). */}
      {node.ready && cycle !== null && openNode !== undefined ? (
        <button
          type="button"
          className="superworker-mini"
          disabled={props.openingNode === node.id}
          onClick={(event) => {
            event.stopPropagation()
            openNode(node.id, cycle)
          }}
        >
          {t('node.open')}
        </button>
      ) : null}
    </CellRow>
  )
}
