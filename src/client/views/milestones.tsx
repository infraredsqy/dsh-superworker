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
 * the line's own topology on the map, previewed with a real miniature graph computed straight from
 * the milestone's own cells and edges. It stands beside the fold control rather than inside it, so
 * the two presses are two targets and an ask to see the topology can never fold the entry as a side
 * effect.
 *
 * Nothing here computes a synthetic reading: which lines are over, what each measured and what the
 * project totals are come from `readAchievements`. A record with no delivered line says so in one
 * sentence and draws no furniture.
 */
import * as React from 'react'
import type { AchievementsReading, MilestoneReading, NodeReading, ProjectReading } from '../../model/index.ts'
import { depthsOf, readAchievements } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import { elapsedOf, rowTitle, timeOf, unit } from '../shared/words.ts'
import { lineName, nodeHover, nodeName } from '../shared/nodes.ts'
import { HostGlyph } from '../shared/hosts.tsx'
import { hostLabel, isOwnHost } from '../shared/hosts.ts'
import { CheckGlyph, SourceChip, StateMark } from '../shared/marks.tsx'
import { CellRow, useRowPress } from '../shared/widgets.tsx'
import type { NodeGo } from './map.tsx'

/**
 * How many cells a single delivery has to stand for before the chronicle marks it as a major batch.
 * Ten is the point where a delivery reads as a rewrite next to the day-to-day closings beside it.
 */
const MAJOR_BATCH = 10

/** The achievements drawing's own body, without the frame it stands in. */
export function MilestonesBody(props: {
  readonly project: ProjectReading
  readonly go: NodeGo | null
  /** Whether this drawing is the one on screen; the others are still mounted, and hidden. */
  readonly hidden: boolean
  /** Read one delivered line's own topology on the map: the line's own id. */
  readonly onTopology: (cycleId: string) => void
  /** Optional platform metadata for delivered cells, matching the board when supplied. */
  readonly runHosts?: Readonly<Record<string, string>> | undefined
  readonly viewer?: string | undefined
  /** Optional handoff to jump straight to an archived node on the map. */
  readonly onLocateNode?: ((cycleId: string, nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const reading = React.useMemo(() => readAchievements(props.project), [props.project])
  if (reading.milestones.length === 0) {
    return (
      <div className="superworker-scroll superworker-wins-scroll" role="region" aria-label={t('milestones.list.aria')} tabIndex={0} hidden={props.hidden}>
        <p className="superworker-innone">{t('milestones.empty')}</p>
      </div>
    )
  }
  const single = reading.milestones.length === 1
  return (
    <div className="superworker-scroll superworker-wins-scroll" role="region" aria-label={t('milestones.list.aria')} tabIndex={0} hidden={props.hidden}>
      <div className={`superworker-ach${single ? ' is-single' : ''}`}>
        <AchievementPlate reading={reading} />
        <div className="superworker-chron">
          {reading.milestones.map((milestone) => (
            <MilestoneEntry
              key={milestone.cycleId}
              milestone={milestone}
              project={props.project}
              go={props.go}
              runHosts={props.runHosts}
              viewer={props.viewer}
              onTopology={props.onTopology}
              onLocateNode={props.onLocateNode}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

/** Quiet flanking circuit traces around the summary totals; decorative only, hidden on narrow views. */
function SummaryTraces(props: { readonly mirror?: boolean }): React.ReactElement {
  const routes = [
    'M0 24H156 C188 24 196 44 236 44 H268',
    'M38 66H286',
    'M16 110H148 C184 110 198 88 246 88 H274',
    'M96 44H172 C202 44 206 24 252 24',
    'M122 88H190 C211 88 207 66 244 66',
  ]
  const dots: readonly (readonly [number, number, string])[] = [
    [254, 24, 'dot'],
    [288, 66, 'lead'],
    [257, 110, 'sub'],
    [274, 44, 'sub'],
    [181, 44, 'dot'],
    [164, 88, 'dot'],
  ]
  return (
    <svg
      className={`superworker-plate-traces${props.mirror === true ? ' is-mirror' : ''}`}
      viewBox="0 0 298 136"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.2"
    >
      {routes.map((d) => <path key={d} d={d} />)}
      <path d={routes[1]} className="superworker-plate-shine" pathLength={100} />
      {dots.map(([x, y, kind]) => (
        <circle
          key={`${x}-${y}`}
          cx={x}
          cy={y}
          r={kind === 'lead' ? 4 : 2.7}
          stroke="none"
          className={`superworker-plate-node is-${kind}`}
        />
      ))}
      <circle cx="288" cy="66" r="8" className="superworker-plate-halo" />
    </svg>
  )
}

/**
 * The project's real totals: delivered lines, delivered cells, and cumulative measured duration.
 * When only part of the delivered cells carried a duration, the unit states that coverage rather
 * than speaking in the whole-record voice; when none did, the time cell and its separator leave.
 */
function AchievementPlate(props: { readonly reading: AchievementsReading }): React.ReactElement {
  const t = useT()
  const { reading } = props
  const wholeRecord = reading.measuredCells === reading.nodes
  return (
    <div className="superworker-plate">
      <SummaryTraces />
      <div className="superworker-plate-metrics">
        <span className="superworker-plate-cell is-lead">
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
      <SummaryTraces mirror />
    </div>
  )
}

/** Real miniature topology computed purely from the milestone's own cells and dependency edges. */
function MilestoneMiniGraph(props: {
  readonly nodeIds: readonly string[]
  readonly edges: readonly { readonly from: string; readonly to: string }[]
}): React.ReactElement {
  const { nodeIds, edges } = props
  const shape = React.useMemo(() => {
    const W = 108
    const H = 36
    const padX = 10
    const padY = 8
    const memberSet = new Set(nodeIds)
    const up = new Map<string, string[]>()
    for (const id of nodeIds) up.set(id, [])
    const wires: { readonly from: string; readonly to: string }[] = []
    for (const edge of edges) {
      if (!memberSet.has(edge.from) || !memberSet.has(edge.to)) continue
      wires.push(edge)
      up.get(edge.to)?.push(edge.from)
    }
    const depths = depthsOf(nodeIds, up)
    const cols = new Map<number, string[]>()
    let maxDepth = 0
    for (const id of nodeIds) {
      const d = depths.get(id) ?? 0
      if (d > maxDepth) maxDepth = d
      const list = cols.get(d)
      if (list === undefined) cols.set(d, [id])
      else list.push(id)
    }
    const pts = new Map<string, { readonly x: number; readonly y: number; readonly join: boolean; readonly end: boolean }>()
    const endId = nodeIds[nodeIds.length - 1]
    const lastCol = cols.get(maxDepth)
    const finalId = lastCol !== undefined && lastCol.length > 0 ? lastCol[lastCol.length - 1] : endId
    for (const [d, list] of cols) {
      const x = maxDepth === 0 ? W / 2 : padX + (d / maxDepth) * (W - padX * 2)
      const count = list.length
      list.forEach((id, idx) => {
        const y = count === 1 ? H / 2 : padY + (idx / (count - 1)) * (H - padY * 2)
        const inCount = new Set(up.get(id) ?? []).size
        pts.set(id, { x, y, join: inCount >= 2, end: id === finalId })
      })
    }
    return { W, H, pts, wires }
  }, [nodeIds, edges])

  return (
    <svg
      className="superworker-chron-mini"
      viewBox={`0 0 ${shape.W} ${shape.H}`}
      aria-hidden="true"
      fill="none"
    >
      {shape.wires.map((edge, idx) => {
        const a = shape.pts.get(edge.from)
        const b = shape.pts.get(edge.to)
        if (a === undefined || b === undefined) return null
        const mx = (a.x + b.x) / 2
        return (
          <path
            key={`${edge.from}>${edge.to}:${idx}`}
            d={`M${a.x.toFixed(1)} ${a.y.toFixed(1)} C${mx.toFixed(1)} ${a.y.toFixed(1)} ${mx.toFixed(1)} ${b.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`}
            stroke="currentColor"
            strokeWidth="1"
          />
        )
      })}
      {[...shape.pts.entries()].map(([id, pt]) => (
        <React.Fragment key={id}>
          {pt.end ? <circle cx={pt.x} cy={pt.y} r="4.5" className="superworker-chron-mini-halo" /> : null}
          <circle
            cx={pt.x}
            cy={pt.y}
            r={pt.end ? 2.4 : pt.join ? 2 : 1.7}
            className={`superworker-chron-mini-dot${pt.end ? ' is-end' : pt.join ? ' is-join' : ''}`}
          />
        </React.Fragment>
      ))}
    </svg>
  )
}

/**
 * One delivery on the chronicle: a dot on the axis and the entry beside it.
 * Fold and topology ask are two independent buttons on the head row so asking for the map never
 * folds the entry.
 */
function MilestoneEntry(props: {
  readonly milestone: MilestoneReading
  readonly project: ProjectReading
  readonly go: NodeGo | null
  readonly runHosts?: Readonly<Record<string, string>> | undefined
  readonly viewer?: string | undefined
  readonly onTopology: (cycleId: string) => void
  readonly onLocateNode?: ((cycleId: string, nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { milestone, project } = props
  const [folded, setFolded] = React.useState(true)
  const major = milestone.count >= MAJOR_BATCH
  const topology = t('milestones.topology')
  const name = lineName(milestone.title, milestone.cycleId)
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
          <span className="superworker-chron-mark" aria-hidden="true">
            <CheckGlyph stroke={1.6} size={13} />
          </span>
          <span className="superworker-chron-left">
            <span className="superworker-chron-date">
              {milestone.completedAt === null
                ? null
                : <span className="superworker-num">{timeOf(t, milestone.completedAt, project.at)}</span>}
            </span>
            <span className="superworker-chron-title">{name}</span>
          </span>
          <span className="superworker-chron-right">
            <span className="superworker-chron-nodes">
              <b className="superworker-num">{String(milestone.count)}</b>
              <span className="superworker-chron-unit">{unit(t, 'milestones.nodes.one', 'milestones.nodes.other', milestone.count)}</span>
            </span>
            {milestone.seconds === null
              ? null
              : <span className="superworker-chron-dur superworker-num">{elapsedOf(t, milestone.seconds)}</span>}
            <svg className="superworker-chron-chev" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 4l4 4-4 4" />
            </svg>
          </span>
        </button>
        <button
          type="button"
          className="superworker-mini superworker-chron-topo"
          aria-label={`${topology} ${name}`}
          title={topology}
          onClick={() => props.onTopology(milestone.cycleId)}
        >
          <MilestoneMiniGraph nodeIds={milestone.nodeIds} edges={project.graph.edges} />
          <span className="superworker-chron-topo-label">
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3">
              <rect x="1.8" y="3.2" width="4" height="4" rx="1" />
              <rect x="10.2" y="1.8" width="4" height="4" rx="1" />
              <rect x="10.2" y="10.2" width="4" height="4" rx="1" />
              <path d="M5.8 5.2h4.4M5.8 5.2c2.4 0 2.4 7 4.4 7" />
            </svg>
            <span className="superworker-chron-topo-word">{topology}</span>
          </span>
        </button>
      </div>
      <div className="superworker-chron-body">
        <div className="superworker-chron-cells">
          <div className="superworker-chron-rows">
            {milestone.nodeIds.map((id) => {
              const node = project.nodeById[id]
              if (node === undefined) return null
              return (
                <MilestoneRow
                  key={id}
                  node={node}
                  cycleId={milestone.cycleId}
                  at={project.at}
                  go={props.go}
                  runHost={props.runHosts?.[id]}
                  viewer={props.viewer}
                  onLocateNode={props.onLocateNode}
                />
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}

/**
 * One delivered cell: the mark the list's rows wear, its name, optional platform mark, its delivery
 * moment, its plugin source, and optional locate-on-map button. Whole-row click revisits the cell's
 * conversation only when this machine holds it.
 */
function MilestoneRow(props: {
  readonly node: NodeReading
  readonly cycleId: string
  readonly at: Date
  readonly go: NodeGo | null
  readonly runHost?: string | undefined
  readonly viewer?: string | undefined
  readonly onLocateNode?: ((cycleId: string, nodeId: string) => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { node } = props
  const target = props.go === null ? null : props.go.targetOf(node)
  const rawHost = props.runHost?.trim() ?? ''
  const showHost = rawHost.length > 0 && (props.viewer === undefined || !isOwnHost(rawHost, props.viewer))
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
      title={rowTitle(t, node, props.at, target !== null)}
      press={press}
    >
      {!showHost ? null : (
        <span className="superworker-chron-platform">
          <HostGlyph host={rawHost} size={13} />
          <span className="superworker-chron-platform-name">{hostLabel(rawHost)}</span>
        </span>
      )}
      {node.completedAt === null
        ? null
        : <span className="superworker-rowtime superworker-num">{timeOf(t, node.completedAt, props.at)}</span>}
      <SourceChip node={node} />
      {props.onLocateNode === undefined ? null : (
        <button
          type="button"
          className="superworker-chron-locate"
          aria-label={`${t('detail.locate')} ${nodeName(node)}`}
          title={t('detail.locate')}
          onClick={(event) => {
            event.stopPropagation()
            props.onLocateNode?.(props.cycleId, node.id)
          }}
        >
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
            <circle cx="8" cy="8" r="4.2" />
            <path d="M8 1.6v2.1M8 12.3v2.1M1.6 8h2.1M12.3 8h2.1" />
          </svg>
        </button>
      )}
    </CellRow>
  )
}
