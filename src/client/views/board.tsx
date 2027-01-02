/**
 * The node page: one reading, two drawings, and the scope both read through.
 *
 * The scope is a filter over the record's cells — "the whole workspace" is that filter with nothing
 * taken out — and the drawing in front is handed that one answer, so what a reader sees is one line's
 * cells rather than two readings that could disagree. Which drawing stands in front is the reader's
 * pick and is remembered in the browser tab (`nodeMode`); the scope is the shell's own state, held
 * above both drawings so the map and the list read the one pipeline context, and cleared when the
 * workspace does. The switch between the drawings and the count of what is in hand live in the nav
 * row's toolbox (the shell's), so the page itself keeps no third row.
 *
 * A line is read by asking for it — the header's pipeline picker, an achievement's topology, a
 * promoted spark's association — and the ask arrives as the `jump` request or as the shared scope,
 * never as a pick from a list that would have to say which drawings can seat which line.
 *
 * Over the drawings stands the page's one gate: the cells no line colors in. It exists only while there
 * are such cells, and hands the classification decision to an agent consult session rather than asking
 * the reader to invent cycle ids or fill in a form.
 *
 * Both drawings stay mounted while the page stands: the map's camera, the list's folds and its
 * scroll are the reader's place on the page, and a switch to another drawing is a look at the same
 * cells from another side, not a fresh arrival.
 */
import * as React from 'react'
import type { DispatchTargetReading, LensBase, ProjectReading, RelayFaultReading } from '../../model/index.ts'
import { lensNodesOf } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import type { MapStyle, NodeMode } from '../seams/prefs.ts'
import type { JumpTarget } from './spark-jump.ts'
import { PaneFrame } from '../shared/widgets.tsx'
import { MapBody, type NodeGo } from './map.tsx'
import { DetailBody } from './detail.tsx'
import type { InspectorBundle } from './node-inspector.tsx'

/** The page's shell: the unassigned gate, the two drawings, and the scope they read through. */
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
   * lights nothing (the drawing falls back to its own reading), so no stale id can squat here
   * either. */
  const [spotlight, setSpotlight] = React.useState<string | null>(null)
  /* The lens's two hands, answered by the map's own control and the header's picker alike. Setting
   * the base lens takes any picked line off with it — the control said "read the record at this
   * lens", which is a whole-workspace ask — and picking a line leaves the base lens alone: it is
   * where the page falls back to. */
  const pickLens = React.useCallback((lens: LensBase) => {
    props.onScope(null)
    props.onLens(lens)
  }, [props.onLens, props.onScope])
  const pickCycle = React.useCallback((cycleId: string | null) => props.onScope(cycleId), [props.onScope])
  const project = props.project
  const scope = props.scope
  /* The scope is looked up once and answered as the map's own seat: a line the record no longer
   * holds (it was deleted elsewhere) reads as the whole workspace rather than as nothing. The list
   * and the band's count take no seat — the ledger is read whole wherever the map stands, so the
   * walk back from a scoped map still finds every line and every count. */
  const live = scope === null || project === null
    ? null
    : (project.cycles.some((cycle) => cycle.id === scope) ? scope : null)
  /* The list reads the board's one pipeline context too: the same cells the map draws under the
   * base lens or the picked line, so switching between the map and the list keeps the reader on
   * the same pipeline rather than dropping the context at the drawing's edge. A picked line also
   * narrows the sections to its own line; with the whole record as the lens, every section stays. */
  const detailProject = React.useMemo(() => {
    if (project === null) return project
    const kept = new Set(lensNodesOf(project, props.lens, live).map((node) => node.id))
    const nodes = project.nodes.filter((node) => kept.has(node.id))
    if (live === null) return { ...project, nodes }
    const cycle = project.cycleById[live]
    if (cycle === undefined) return project
    return {
      ...project,
      cycles: [cycle],
      nodes,
    }
  }, [project, live, props.lens])
  /* The cells no line colors in: the page's own gate, empty in the ordinary case and then not drawn
   * at all. */
  const unassigned = project?.unassigned ?? []
  return (
    <PaneFrame id="nodes" active={props.active} noNodes={props.noNodes} className="superworker-board">
      {unassigned.length === 0 ? null : (
        <section className="superworker-unassigned" aria-label={t('board.unassigned.aria')}>
          {/* The figure and the record's own word for those cells: a bare number would carry no unit. */}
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
      {/* The map measures its own viewport, and a hidden pane measures zero: it is measured while it
          is the drawing in front, and again each time a resize lands. The map takes the lens's own
          answer — it filters by it and reads no line. The list takes neither the lens nor the line:
          the ledger is the whole record, wherever the map stands. The chronicle takes neither either:
          the past is read whole, which is the question it answers. */}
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
        focusJump={props.jump}
        inspector={props.inspector}
      />
      <DetailBody
        project={detailProject}
        hidden={props.mode !== 'detail'}
        go={props.go}
        stranded={props.stranded}
        relayFaults={props.relayFaults}
        openingNode={props.openingNode}
        onOpenNode={props.onOpenNode}
        onTopology={props.onTopology}
        nodeConfigs={props.nodeConfigs}
        onInspectNode={props.onInspectNode}
      />
    </PaneFrame>
  )
}
