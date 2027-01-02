/**
 * The list: the board's second drawing, reading the same filtered pipeline context as the map.
 *
 * Sections follow the work's own split (`detailGroupsOf`): lines still in play on top and open,
 * delivered lines after and folded newest-first, and cells no line owns in one trailing section.
 * When a single line is scoped (`scopedCycle`), every cell resolved for that line — including
 * legacy path-only archived cycles — stands together under its own expanded header.
 *
 * Each row carries the shared state mark, title, optional platform mark, moment, source/owner/gate/
 * fault/dependency readings, the row's own session revisit press (only when this machine holds the
 * session), and targeted right-end actions: locate on the map (without forcing the inspector open),
 * node settings (with override indication), and open-session for ready cells.
 */
import * as React from 'react'
import type {
  CycleReading,
  DetailGroup,
  DetailGroupKey,
  DispatchTargetReading,
  NodeBucket,
  NodeReading,
  ProjectReading,
  RelayFaultReading,
} from '../../model/index.ts'
import { bucketOf, detailGroupsOf, dispatchCycleOf, ownersOf, rankOf } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import { gateWord, NODE_WORDS, rowTitle, stampOf, timeOf, unit } from '../shared/words.ts'
import { lineName, nodeHover, nodeName } from '../shared/nodes.ts'
import { HostGlyph } from '../shared/hosts.tsx'
import { CellRow, FoldSection, useRowPress } from '../shared/widgets.tsx'
import { DepsChip, FaultChip, GateChip, OwnerTag, SourceChip, StateMark } from '../shared/marks.tsx'
import { platformOf } from './map-platform.ts'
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

/** The list itself, without the frame it stands in: the pane shell and mode switch are `board.tsx`'s. */
export function DetailBody(props: {
  readonly project: ProjectReading | null
  /** Set when the board is scoped to a single line so legacy path-only cycles stay grouped. */
  readonly scopedCycle?: CycleReading | null | undefined
  readonly scopedDeliveredAt?: Date | null | undefined
  /** Node currently selected on the board, highlighted and unfolded into view when switching modes. */
  readonly selectedId?: string | null | undefined
  /** Whether this drawing is the one on screen; the other one is still mounted, and hidden. */
  readonly hidden: boolean
  readonly go: NodeGo | null
  /** The stranded dispatches, by node id: the line each cell's claim belongs to. */
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  readonly runHosts?: Readonly<Record<string, string>> | undefined
  readonly dispatchTargets?: Readonly<Record<string, DispatchTargetReading | null>> | undefined
  readonly nodeHosts?: Readonly<Record<string, string>> | undefined
  readonly nodeHostUnknown?: ReadonlySet<string> | undefined
  readonly viewer?: string | undefined
  /** The cell whose open-session write is in flight; its own action stands disabled meanwhile. */
  readonly openingNode: string | null
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  /** Read one line's own topology on the map: the line's own id. */
  readonly onTopology: (cycleId: string) => void
  /** Jump to the map and select this node without forcing the inspector open. */
  readonly onLocateNode?: ((nodeId: string) => void) | undefined
  /** Nodes carrying a non-empty `.superworker/nodes/<id>/config.json` override file. */
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  /** Jump to the map, select this node, and open its right-side Inspector. */
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { project, scopedCycle, scopedDeliveredAt } = props
  const groups = React.useMemo((): readonly DetailGroup[] => {
    if (project === null) return []
    if (scopedCycle !== undefined && scopedCycle !== null) {
      if (project.nodes.length === 0) return []
      return [{
        cycle: scopedCycle,
        nodes: [...project.nodes].sort((left, right) => rankOf(left) - rankOf(right)),
        folded: false,
        deliveredAt: scopedDeliveredAt ?? null,
      }]
    }
    return detailGroupsOf(project)
  }, [project, scopedCycle, scopedDeliveredAt])
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const selectedId = props.selectedId ?? null

  /* Scroll the selected row into view when entering Detail with an active map selection. */
  React.useEffect(() => {
    if (props.hidden || selectedId === null || scrollRef.current === null) return
    const row = scrollRef.current.querySelector<HTMLElement>(`.superworker-row[data-id="${selectedId}"]`)
    if (row !== null && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
  }, [props.hidden, selectedId, groups])

  return (
    <div
      ref={scrollRef}
      className="superworker-scroll superworker-detail-scroll"
      role="region"
      aria-label={t('view.nodes')}
      tabIndex={0}
      hidden={props.hidden}
    >
      <div className="superworker-detail-col">
        {project === null ? null : groups.map((group) => (
          <DetailSection
            key={group.cycle === null ? 'unassigned' : `${group.cycle.id}:${scopedCycle === group.cycle ? 'scoped' : 'list'}`}
            group={group}
            at={project.at}
            selectedId={selectedId}
            go={props.go}
            stranded={props.stranded}
            relayFaults={props.relayFaults}
            runHosts={props.runHosts}
            dispatchTargets={props.dispatchTargets}
            nodeHosts={props.nodeHosts}
            nodeHostUnknown={props.nodeHostUnknown}
            viewer={props.viewer}
            openingNode={props.openingNode}
            onOpenNode={props.onOpenNode}
            onTopology={props.onTopology}
            onLocateNode={props.onLocateNode}
            nodeConfigs={props.nodeConfigs}
            onInspectNode={props.onInspectNode}
          />
        ))}
      </div>
    </div>
  )
}

/** Determine a section's quiet card tone from the highest-priority state among its cells. */
function sectionToneOf(group: DetailGroup): string {
  if (group.cycle === null) return ' is-unassigned'
  if (group.nodes.some((node) => {
    const b = bucketOf(node)
    return b === 'gate' || b === 'shelved'
  })) return ' has-gate'
  if (group.nodes.some((node) => bucketOf(node) === 'run')) return ' has-run'
  if (group.cycle.state === 'archived' || group.nodes.every((node) => bucketOf(node) === 'done')) return ' is-done'
  return ''
}

/** One section: the line's head — fold, figures, map ask — and the grouped card of rows under it. */
function DetailSection(props: {
  readonly group: DetailGroup
  readonly at: Date
  readonly selectedId: string | null
  readonly go: NodeGo | null
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  readonly runHosts?: Readonly<Record<string, string>> | undefined
  readonly dispatchTargets?: Readonly<Record<string, DispatchTargetReading | null>> | undefined
  readonly nodeHosts?: Readonly<Record<string, string>> | undefined
  readonly nodeHostUnknown?: ReadonlySet<string> | undefined
  readonly viewer?: string | undefined
  readonly openingNode: string | null
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  readonly onTopology: (cycleId: string) => void
  readonly onLocateNode?: ((nodeId: string) => void) | undefined
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { group, selectedId } = props
  const hasSelected = selectedId !== null && group.nodes.some((node) => node.id === selectedId)
  const [folded, setFolded] = React.useState(hasSelected ? false : group.folded)

  /* Reveal a folded section when the active selection lands inside it, while still letting the
   * reader fold it back afterward. */
  React.useEffect(() => {
    if (hasSelected) setFolded(false)
  }, [selectedId, hasSelected])

  const cycle = group.cycle
  const name = cycle === null ? t('board.unassigned.aria') : lineName(cycle.title, cycle.id)
  const count = folded ? (
    <span className="superworker-rowcount">
      <b className="superworker-num">{group.nodes.length}</b>
      {unit(t, 'detail.folded.cells.one', 'detail.folded.cells.other', group.nodes.length)}
    </span>
  ) : null
  const delivered = group.deliveredAt === null ? null : (
    <span className="superworker-num">{timeOf(t, group.deliveredAt, props.at)}</span>
  )
  const tone = sectionToneOf(group)
  const hasBeam = tone === ' has-run'
  return (
    <div className={`superworker-detail-group${tone}`}>
      <FoldSection
        folded={folded}
        onToggle={() => setFolded((value) => !value)}
        title={name}
        figs={count === null && delivered === null ? null : (
          <React.Fragment>{count}{delivered}</React.Fragment>
        )}
        aside={cycle === null ? null : (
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
        <div className="superworker-detail-card">
          {hasBeam ? <div className="superworker-detail-beam" aria-hidden="true" /> : null}
          {group.nodes.map((node) => (
            <Row
              key={node.id}
              node={node}
              at={props.at}
              selected={node.id === selectedId}
              go={props.go}
              stranded={props.stranded}
              relayFaults={props.relayFaults}
              runHosts={props.runHosts}
              dispatchTargets={props.dispatchTargets}
              nodeHosts={props.nodeHosts}
              nodeHostUnknown={props.nodeHostUnknown}
              viewer={props.viewer}
              openingNode={props.openingNode}
              onOpenNode={props.onOpenNode}
              onLocateNode={props.onLocateNode}
              hasOverride={props.nodeConfigs?.has(node.id) ?? false}
              onInspectNode={props.onInspectNode}
            />
          ))}
        </div>
      </FoldSection>
    </div>
  )
}

/**
 * One row: state mark, title, platform/meta readings, and row actions.
 *
 * Whole-row click revisits the node's session only when this machine holds it (never pretending a
 * missing or read-only session is pressable). Secondary buttons stop propagation so locating or
 * inspecting a node never opens a session by accident.
 */
function Row(props: {
  readonly node: NodeReading
  readonly at: Date
  readonly selected: boolean
  readonly go: NodeGo | null
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  readonly runHosts?: Readonly<Record<string, string>> | undefined
  readonly dispatchTargets?: Readonly<Record<string, DispatchTargetReading | null>> | undefined
  readonly nodeHosts?: Readonly<Record<string, string>> | undefined
  readonly nodeHostUnknown?: ReadonlySet<string> | undefined
  readonly viewer?: string | undefined
  readonly openingNode: string | null
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  readonly onLocateNode?: ((nodeId: string) => void) | undefined
  readonly hasOverride: boolean
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { node, at } = props
  const target = props.go === null ? null : props.go.targetOf(node)
  const cycle = dispatchCycleOf(node)
  const owners = ownersOf(node)
  const moment = node.stampAt
  const gate = node.gate !== null && node.gate.kind !== 'shelved'
    ? { word: gateWord(t, node.gate), quiet: node.state === 'todo' }
    : node.gate === null && node.checkpointAhead
      ? { word: t('gate.checkpoint'), quiet: true }
      : null
  const fault = props.relayFaults?.[node.id]
  const openNode = props.onOpenNode
  const platform = props.runHosts === undefined || props.dispatchTargets === undefined || props.viewer === undefined
    ? null
    : platformOf(node, {
      runHosts: props.runHosts,
      dispatchTargets: props.dispatchTargets,
      nodeHosts: props.nodeHosts,
      nodeHostUnknown: props.nodeHostUnknown,
      viewer: props.viewer,
    })
  const press = useRowPress({
    admitted: target !== null,
    press: () => {
      if (target !== null) props.go?.open(target)
    },
  })
  const extra = `${bucketOf(node) === 'todo' ? ' is-todo' : ''}${props.selected ? ' is-selected' : ''}`
  const hasActions = props.onLocateNode !== undefined || props.onInspectNode !== undefined || (node.ready && cycle !== null && openNode !== undefined)
  return (
    <CellRow
      id={node.id}
      extra={extra}
      mark={<StateMark node={node} at={at} dead={props.stranded[node.id] ?? null} />}
      name={nodeName(node)}
      hover={nodeHover(node)}
      title={rowTitle(t, node, at, target !== null)}
      press={press}
    >
      {platform === null ? null : (
        <span className={`superworker-detail-platform${platform.away ? ' is-away' : ''}`}>
          <HostGlyph host={platform.host} size={13} />
          <span className="superworker-detail-platform-name">{platform.label}</span>
        </span>
      )}
      {moment === null ? null : <span className="superworker-rowtime superworker-num">{stampOf(t, node, at)}</span>}
      <SourceChip node={node} />
      <OwnerTag owners={owners} />
      {gate === null ? null : <GateChip word={gate.word} quiet={gate.quiet} />}
      <FaultChip fault={fault} at={at} />
      <DepsChip node={node} />
      {!hasActions ? null : (
        <span className="superworker-detail-acts">
          {props.onLocateNode === undefined ? null : (
            <button
              type="button"
              className="superworker-detail-icon superworker-detail-locate"
              aria-label={`${t('detail.locate')} ${nodeName(node)}`}
              title={t('detail.locate')}
              onClick={(event) => {
                event.stopPropagation()
                props.onLocateNode?.(node.id)
              }}
            >
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <circle cx="8" cy="8" r="4.2" />
                <path d="M8 1.6v2.1M8 12.3v2.1M1.6 8h2.1M12.3 8h2.1" />
              </svg>
            </button>
          )}
          {props.onInspectNode === undefined ? null : (
            <button
              type="button"
              className={`superworker-detail-icon${props.hasOverride ? ' superworker-detail-override is-override' : ' superworker-detail-inspect'}`}
              aria-label={props.hasOverride ? t('config.node.override.badge') : `${t('config.node.inspector.open')} ${nodeName(node)}`}
              title={props.hasOverride ? t('config.node.override.badge') : t('config.node.inspector.open')}
              onClick={(event) => {
                event.stopPropagation()
                props.onInspectNode?.(node.id)
              }}
            >
              <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                <path d="M2.5 5h11M2.5 11h11" />
                <circle cx="6" cy="5" r="1.8" fill="var(--dsw-alias-bg-layer-1)" />
                <circle cx="10.2" cy="11" r="1.8" fill="var(--dsw-alias-bg-layer-1)" />
              </svg>
            </button>
          )}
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
        </span>
      )}
    </CellRow>
  )
}
