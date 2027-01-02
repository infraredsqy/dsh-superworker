/**
 * The node page: one reading, two drawings, and the scope both read through.
 *
 * The scope is a filter over the record's cells — "the whole workspace" is that filter with nothing
 * taken out — and both drawings read that one answer, so switching between the map and the list
 * stays on the same pipeline context and selection. Which drawing stands in front is the reader's
 * pick and is remembered in the browser tab (`nodeMode`); the scope is the shell's own state, held
 * above both drawings and cleared when the workspace changes. The switch between the drawings and
 * the count of what is in hand live in the nav row's toolbox (the shell's), so the page itself
 * keeps no third row.
 *
 * When a reader jumps in to replay an archived line, a quiet inline return bar stands only for
 * that replay state — offering a way back to the current pipeline (when work is still in play) and,
 * when the shell wires it, back to the achievements archive.
 *
 * Over the drawings stands the page's one gate: the cells no line colors in. It exists only while
 * there are such cells, and hands the classification decision to an agent consult session rather
 * than asking the reader to invent cycle ids or fill in a form.
 *
 * Both drawings stay mounted while the page stands: the map's camera, the list's folds and its
 * scroll are the reader's place on the page, and a switch to another drawing is a look at the same
 * cells from another side, not a fresh arrival.
 */
import * as React from 'react'
import type { DispatchTargetReading, LensBase, ProjectReading, RelayFaultReading } from '../../model/index.ts'
import { lensNodesOf, readMilestones } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import { lineName } from '../shared/nodes.ts'
import type { MapStyle, NodeMode } from '../seams/prefs.ts'
import type { JumpTarget } from './spark-jump.ts'
import { PaneFrame } from '../shared/widgets.tsx'
import { MapBody, type NodeGo } from './map.tsx'
import { DetailBody } from './detail.tsx'
import type { InspectorBundle } from './node-inspector.tsx'

/** The page's shell: the unassigned gate, optional archive replay bar, and the two drawings. */
export function BoardPane(props: {
  readonly active: boolean
  readonly noNodes: boolean
  readonly project: ProjectReading | null
  /** Which drawing stands in front. */
  readonly mode: NodeMode
  readonly onMode: (mode: NodeMode) => void
  /**
   * The line the board reads right now — the shell's own state, shared by both drawings and named
   * by the header's pipeline picker; `null` is the base lens.
   */
  readonly scope: string | null
  /** Set the shared scope; the shell clears it when the workspace changes. */
  readonly onScope: (cycleId: string | null) => void
  /** Which look the map's drawing wears: the settings document's own answer, read by the shell. */
  readonly mapStyle: MapStyle
  /** The map's base lens with no line picked; the browser tab remembers it, the lens control moves it. */
  readonly lens: LensBase
  /** Set the base lens: the shell persists it, this page takes any picked line off with it. */
  readonly onLens: (lens: LensBase) => void
  readonly go: NodeGo | null
  /** The stranded dispatches, by node id: the line each cell's claim belongs to. */
  readonly stranded: Readonly<Record<string, string>>
  readonly interruptedNodes: ReadonlySet<string>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  /** The platform each cell's latest round ran on, by node id. */
  readonly runHosts: Readonly<Record<string, string>>
  /** The planned dispatch target per cell, by node id; `null` is not judgeable. */
  readonly dispatchTargets: Readonly<Record<string, DispatchTargetReading | null>>
  /** The node-layer host overrides the shell has read, by node id. */
  readonly nodeHosts?: Readonly<Record<string, string>> | undefined
  /** The cells whose own config read is not answered (pending, refused, or unlistable). */
  readonly nodeHostUnknown?: ReadonlySet<string> | undefined
  /** The cells stating a non-host local policy, by node id: the map entry's configured state. */
  readonly nodeCustoms?: ReadonlySet<string> | undefined
  /** The host this panel is viewed from. */
  readonly viewer: string
  readonly onRefresh: () => void
  /** The cell whose open-session write is in flight; its own action stands disabled meanwhile. */
  readonly openingNode: string | null
  /** Open a session for a ready cell under the line the row resolved. Absent on a seat that dispatches nothing. */
  readonly onOpenNode?: ((nodeId: string, cycle: string) => void) | undefined
  /** Whether a consult session open is currently in flight. */
  readonly consulting: boolean
  /** Open a consult session to classify the unassigned cells. Absent on a seat that dispatches nothing. */
  readonly onConsultUnassigned?: (() => void) | undefined
  /** Read one delivered line's own topology on the map: its own id. */
  readonly onTopology: (cycleId: string) => void
  /** Return to the achievements chronicle when the shell wires that handoff. */
  readonly onOpenWins?: (() => void) | undefined
  /**
   * A jump from another pane (a promoted spark's association, an achievement's topology): read the
   * line, or the cell, on this page. It is a request, not a state of this page — applied once, by
   * identity, and never read back over the reader's own picks.
   */
  readonly jump: JumpTarget | null
  readonly nodeConfigs?: ReadonlySet<string> | undefined
  readonly onInspectNode?: ((nodeId: string) => void) | undefined
  /**
   * The inspector slot, declared once by the shell and carried to the map whole
   * ({@link InspectorBundle}): what the map's focused-card inspector needs to read and write this
   * workspace's node overrides. Absent, the map's drawing has no inspector.
   */
  readonly inspector?: InspectorBundle | undefined
}): React.ReactElement {
  const t = useT()
  /* The pointing hand over the page: which line a transient spotlight is on. It is never stored:
   * gone the moment the pointer or the focus leaves, and a spotlight the record no longer answers
   * lights nothing, so no stale id can squat here. */
  const [spotlight, setSpotlight] = React.useState<string | null>(null)
  /* Local jump raised by Detail's "locate on map" control, distinct from shell jumps so locating
   * selects and focuses the card without forcing the right-hand inspector open. */
  const [localJump, setLocalJump] = React.useState<JumpTarget | null>(null)
  const [jumpSource, setJumpSource] = React.useState<'prop' | 'local'>('prop')
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null)
  const lastMode = React.useRef<NodeMode>(props.mode)
  const lastPropJump = React.useRef<JumpTarget | null>(props.jump)

  React.useEffect(() => {
    if (props.jump === lastPropJump.current) return
    lastPropJump.current = props.jump
    setJumpSource('prop')
    if (props.jump?.kind === 'node') setSelectedNodeId(props.jump.id)
  }, [props.jump])

  /* When switching from map to detail, mirror the card currently focused on the map so both views
   * stay anchored on the same node without adding a prop dependency on map-body internals. */
  React.useEffect(() => {
    const prev = lastMode.current
    lastMode.current = props.mode
    if (prev === 'map' && props.mode === 'detail') {
      const focused = typeof document === 'undefined'
        ? null
        : document.querySelector('#pane-nodes .superworker-mnode.is-focused')?.getAttribute('data-id') ?? null
      setSelectedNodeId(focused)
    }
  }, [props.mode])

  /* Clear stale selection or locate requests whenever the active reading drops them (for instance
   * after switching workspaces). */
  React.useEffect(() => {
    if (props.project === null) {
      setSelectedNodeId(null)
      setLocalJump(null)
      return
    }
    if (selectedNodeId !== null && props.project.nodeById[selectedNodeId] === undefined) {
      setSelectedNodeId(null)
    }
    if (localJump !== null && localJump.kind === 'node' && props.project.nodeById[localJump.id] === undefined) {
      setLocalJump(null)
    }
  }, [props.project, selectedNodeId, localJump])

  const effectiveJump = jumpSource === 'local' ? localJump : props.jump

  /* The lens's two hands, answered by the map's own control and the header's picker alike. Setting
   * the base lens takes any picked line off with it — the control said "read the record at this
   * lens", which is a whole-workspace ask — and picking a line leaves the base lens alone: it is
   * where the page falls back to. */
  const pickLens = React.useCallback((lens: LensBase) => {
    props.onScope(null)
    props.onLens(lens)
  }, [props.onLens, props.onScope])
  const pickCycle = React.useCallback((cycleId: string | null) => props.onScope(cycleId), [props.onScope])
  const locateNode = React.useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId)
    setJumpSource('local')
    setLocalJump({ kind: 'node', id: nodeId })
    props.onMode('map')
  }, [props.onMode])
  const inspectNode = React.useMemo(() => {
    if (props.onInspectNode === undefined) return undefined
    const hand = props.onInspectNode
    return (nodeId: string) => {
      setSelectedNodeId(nodeId)
      hand(nodeId)
    }
  }, [props.onInspectNode])

  const project = props.project
  const scope = props.scope
  /* A scope the record no longer holds (deleted elsewhere or left over from another workspace)
   * falls back to the whole workspace rather than drawing an empty screen. */
  const live = scope === null || project === null
    ? null
    : (project.cycles.some((cycle) => cycle.id === scope) ? scope : null)
  const liveCycle = live === null || project === null ? null : (project.cycleById[live] ?? null)
  const hasOpenCycle = project !== null && project.cycles.some((cycle) => cycle.state !== 'archived')

  /* Both drawings read the same filtered cells (`lensNodesOf`). When a single line is scoped, pass
   * that line and its delivery reading explicitly so legacy path-only archived cycles stay grouped
   * under their own header rather than falling into the unassigned bucket. */
  const detailView = React.useMemo(() => {
    if (project === null) return { project: null, scopedCycle: null, deliveredAt: null }
    const kept = new Set(lensNodesOf(project, props.lens, live).map((node) => node.id))
    const nodes = project.nodes.filter((node) => kept.has(node.id))
    if (live === null || liveCycle === null) {
      return { project: { ...project, nodes }, scopedCycle: null, deliveredAt: null }
    }
    const deliveredAt = readMilestones(project).find((one) => one.cycleId === live)?.completedAt ?? null
    return {
      project: { ...project, cycles: [liveCycle], nodes },
      scopedCycle: liveCycle,
      deliveredAt,
    }
  }, [project, live, liveCycle, props.lens])

  /* The cells no line colors in: the page's own gate, empty in the ordinary case and then not drawn
   * at all. */
  const unassigned = project?.unassigned ?? []
  const replayingArchive = liveCycle !== null && liveCycle.state === 'archived'
  const showArchiveBar = replayingArchive && (hasOpenCycle || props.onOpenWins !== undefined)

  return (
    <PaneFrame id="nodes" active={props.active} noNodes={props.noNodes} className="superworker-board">
      {showArchiveBar && liveCycle !== null ? (
        <section className="superworker-board-archive" aria-label={t('nav.pipeline.past')}>
          <span className="superworker-board-archive-badge">{t('nav.pipeline.past')}</span>
          <span className="superworker-board-archive-name">{lineName(liveCycle.title, liveCycle.id)}</span>
          <span className="superworker-board-archive-acts">
            {props.onOpenWins === undefined ? null : (
              <button
                type="button"
                className="superworker-mini"
                onClick={props.onOpenWins}
              >
                {t('board.archive.return-wins')}
              </button>
            )}
            {hasOpenCycle ? (
              <button
                type="button"
                className="superworker-mini"
                onClick={() => {
                  props.onScope(null)
                  props.onLens('recent')
                }}
              >
                {t('board.archive.return-current')}
              </button>
            ) : null}
          </span>
        </section>
      ) : null}
      {unassigned.length === 0 ? null : (
        <section className="superworker-unassigned" aria-label={t('board.unassigned.aria')}>
          <span className="superworker-unassigned-figs">
            <b className="superworker-num">{String(unassigned.length)}</b>
            {t('board.unassigned.word')}
          </span>
          {props.onConsultUnassigned === undefined ? null : (
            <button
              type="button"
              className="superworker-mini"
              disabled={props.consulting}
              onClick={props.onConsultUnassigned}
            >
              {t('board.unassigned.hand')}
            </button>
          )}
        </section>
      )}
      <MapBody
        active={props.active && props.mode === 'map'}
        hidden={props.mode !== 'map'}
        mapStyle={props.mapStyle}
        project={project}
        go={props.go}
        stranded={props.stranded}
        interruptedNodes={props.interruptedNodes}
        relayFaults={props.relayFaults}
        runHosts={props.runHosts}
        dispatchTargets={props.dispatchTargets}
        nodeHosts={props.nodeHosts}
        nodeHostUnknown={props.nodeHostUnknown}
        nodeCustoms={props.nodeCustoms}
        viewer={props.viewer}
        onRefresh={props.onRefresh}
        lens={props.lens}
        scope={live}
        onLens={pickLens}
        onFocusCycle={pickCycle}
        spotlight={spotlight}
        onSpotlight={setSpotlight}
        focusJump={effectiveJump}
        inspector={props.inspector}
      />
      <DetailBody
        project={detailView.project}
        scopedCycle={detailView.scopedCycle}
        scopedDeliveredAt={detailView.deliveredAt}
        selectedId={selectedNodeId}
        hidden={props.mode !== 'detail'}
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
        onLocateNode={locateNode}
        nodeConfigs={props.nodeConfigs}
        onInspectNode={inspectNode}
      />
    </PaneFrame>
  )
}
