/**
 * The map: one drawing that answers "who owes whom" and "which card to look at now".
 *
 * The reading comes in from the shell; this file holds only what a reader does with it — which lens
 * the page stands on, which card is in focus, and where the camera stands. Which cells are in scope
 * is decided once by the lens (the model layer's lens readings), the same answer the lens control
 * prints, and the placement and camera arithmetic live in `map-layout.ts`. What stands here is the
 * interaction: a wheel — or two fingers pinched — zooms, a drag pans, a press on a card selects it, a
 * press on the ground lets it go, and a press held until the card's ring closes goes to that card's
 * session.
 */
import * as React from 'react'
import type { DispatchTargetReading, NodeReading, ProjectReading, RelayFaultReading } from '../../model/index.ts'
import { bucketOf, deliveryOf, isAdrift, ownersOf } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import type { Translate } from '../seams/locale.ts'
import {
  canZoom,
  CAP,
  CARD_RADIUS,
  CARD_W,
  CARD_H,
  HOLD_RING,
  LENS_BASES,
  SETTLE_MS,
  emphasisOf,
  fitView,
  followView,
  focusView,
  lodOf,
  panView,
  place,
  rankedOf,
  revealView,
  rubberView,
  settleAt,
  wireStateOf,
  wirePathThrough,
  zoomPercentOf,
  zoomAnchorOf,
  zoomStepNext,
  zoomAt,
  type Size,
  type View,
} from './map-layout.ts'
import { behindOf, drawnRowsOf, lensNodesOf, lensRowsOf, type LensBase } from '../../model/index.ts'
import { FaultChip, GateChip, SourceChip, StateMark } from '../shared/marks.tsx'
import { lineHover, lineName, nodeHover, nodeName } from '../shared/nodes.ts'
import { HostGlyph } from '../shared/hosts.tsx'
import type { JumpTarget } from './spark-jump.ts'
import { cardStatusWord, stampOf } from '../shared/words.ts'
import { LensControl, Seg } from '../shared/widgets.tsx'
import type { MapStyle } from '../seams/prefs.ts'
import type { InspectorBundle } from './node-inspector.tsx'
import { NodeInspector } from './node-inspector.tsx'
import { platformOf, type PlatformMark } from './map-platform.ts'

/** The ruler used when the viewport cannot be measured: a hidden pane measures 0, and a reading never comes out as 0. */
const FALLBACK: Size = { w: 1280, h: 720 }

/** How far a press may wander before it reads as a drag: under this it is still a press. */
const PAN_SLOP = 4

/**
 * How long a press is held on a card before its session is taken.
 *
 * The hold is the pointer's way in: a finger or a button that stays put has a road of its own. The
 * ring a held card draws is this same span, handed to the sheet as `--map-hold`, so the session
 * answers the ring closing exactly rather than a second clock that could drift away from it.
 */
const HOLD_MS = 780

/** How far a held finger may wander and still be the same hold: past this it is a drag. */
const HOLD_SLOP = 8

/**
 * The layers the drawing hosts for the reader's own use: the tool rail, the zoom control at the
 * field's foot, the lens control, an open lens list whose rows are a list to scroll, and the
 * focused card's full-title readout, a plate of text the reader may select and scroll. A wheel, a
 * press or a finger landing on one of them belongs to that layer, not to the page under it — the
 * list scrolls its rows and the camera stays where it was.
 */
const OWN_LAYER = '.superworker-tools, .superworker-mapzoom, .superworker-mcycles, .superworker-lens, .superworker-inspector'

/**
 * The inspector panel's one DOM id: the drawing stands one map at a time, so the 「节点配置」
 * entry and the panel it opens can name each other without a registry.
 */
const INSPECTOR_PANEL_ID = 'superworker-node-inspector'

function onOwnLayer(target: EventTarget | null): boolean {
  const element = target as Element | null
  if (element === null || typeof element.closest !== 'function') return false
  // React bubbles portal events through the inspector even when the menu lives outside the field.
  return element.closest('.superworker-field') === null || element.closest(OWN_LAYER) !== null
}

/** What one press on a cell may do: `targetOf` says where it goes, `open` takes it there. */
export interface NodeGo {
  targetOf(node: NodeReading): string | null
  open(target: string): void
}

type Mode = 'fit' | 'focus' | 'free'

/**
 * The drawing itself, without the frame it stands in: the pane shell, the band and the switch
 * between the drawings are the pane's (`board.tsx`).
 */
export function MapBody(props: {
  readonly active: boolean
  /** Mounted but not the drawing in front: it keeps its camera, and draws nothing. */
  readonly hidden: boolean
  readonly project: ProjectReading | null
  /** Which look the drawing wears: the flow skin, or the plain one without it. A change re-dresses
   * the drawing in place — the camera, the focus and the gestures are none of its business. */
  readonly mapStyle: MapStyle
  readonly go: NodeGo | null
  /** The stranded dispatches, by node id: the line each cell's claim belongs to. */
  readonly stranded: Readonly<Record<string, string>>
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  /** The platform each cell's latest round ran on, by node id; absent when the record did not name one. */
  readonly runHosts: Readonly<Record<string, string>>
  /** The planned dispatch target per cell, by node id; `null` is "this side cannot judge it". */
  readonly dispatchTargets: Readonly<Record<string, DispatchTargetReading | null>>
  /** The node-layer host overrides the shell has read, by node id. */
  readonly nodeHosts?: Readonly<Record<string, string>> | undefined
  /** The cells whose own config read is not answered (pending, refused, or unlistable): no borrowed destination. */
  readonly nodeHostUnknown?: ReadonlySet<string> | undefined
  /** The host this panel is viewed from: its own platform marks are hidden on cards. */
  readonly viewer: string
  /** Read the record again: the page's own reading is fixed until this lands. */
  readonly onRefresh: () => void
  /** The base lens: how much of the record the page stands on with no line picked. */
  readonly lens: LensBase
  /** The cells in scope: a line's id, or `null` for the base lens' own answer. */
  readonly scope: string | null
  /** Set the base lens; the pane persists it and takes any picked line off. */
  readonly onLens: (lens: LensBase) => void
  /** Pick a line to read whole, or take the pick off with `null`. */
  readonly onFocusCycle: (cycleId: string | null) => void
  /** The line a transient spotlight is on: a card's line tag is pointing at it. */
  readonly spotlight: string | null
  /** Point the spotlight at a line, or take it off with `null`. */
  readonly onSpotlight: (cycleId: string | null) => void
  /**
   * A jump from another pane (a promoted spark's association, an achievement's topology): the cell
   * to point the focus at. One object per press, applied by identity, and only cell asks — a line
   * ask lands through the scope alone.
   */
  readonly focusJump: JumpTarget | null
  /** The cells stating a non-host local policy: the map entry's configured state. */
  readonly nodeCustoms?: ReadonlySet<string> | undefined
  /**
   * The inspector slot, declared once by the shell and carried here whole ({@link InspectorBundle}):
   * what the focused card's inspector needs to read and write this node's overrides. Absent, the
   * drawing has no inspector — no slot, no control that promises one.
   */
  readonly inspector?: InspectorBundle | undefined
}): React.ReactElement {
  const t = useT()
  const field = React.useRef<HTMLDivElement | null>(null)
  const view = React.useRef<View>({ s: 1, tx: 0, ty: 0 })
  const dragged = React.useRef(false)
  /* Whether the field's last gesture was a pointer press: the fallback half of the keyboard's mark
   * (the engine's own `:focus-visible` is asked first). A press anywhere on the field claims the
   * next focus for the pointer; a travel key passing the map gives the claim back. */
  const pointerDown = React.useRef(false)
  const panning = React.useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean; captured: boolean } | null>(null)
  /* Which finger the touch pan belongs to: a second finger landing mid-pan must not steal it, and
   * the id has to live through the listener effect re-subscribing under a moving hand. */
  const touchId = React.useRef<number | null>(null)
  /* A pinch in flight: the two fingers it belongs to, and where the camera and the fingers stood
   * when it began — every move scales that origin by the spread and carries it by the midpoint. */
  const pinch = React.useRef<{
    a: number
    b: number
    dist: number
    mid: { x: number; y: number }
    s: number
    tx: number
    ty: number
    moved: boolean
  } | null>(null)
  /* The frame of the bounce-back: cancelled by any new gesture, so a wheel or a second drag never
     fights the one in flight. */
  const settling = React.useRef<number | null>(null)
  const [size, setSize] = React.useState<Size>(FALLBACK)
  const [camera, setCamera] = React.useState<View>(view.current)
  /* The page opens at the focus: the card the triage puts first, with the ring it owes and is owed
   * by in view. The zoom control's fit hand gives the overview from there, and another press
   * brings the camera back — so the reader starts where someone is wanted and steps back to the
   * shape on purpose. */
  const [mode, setMode] = React.useState<Mode>('focus')
  /* Whether a drag is in flight: only the cursor changes, so the reader knows the page is moving
   * under the pointer rather than the drawing having jumped. */
  const [grabbing, setGrabbing] = React.useState(false)
  /* The card the reader is on, and whether they put one down on purpose: the page opens on the
   * triage's head, and a card that leaves the drawing hands the reading to the next one — but the
   * ground a reader pressed is a deliberate "nobody", and nothing takes it back on their behalf. */
  const [focusId, setFocusId] = React.useState<string | null>(null)
  const [setDown, setSetDown] = React.useState(false)
  const [inspectorOpen, setInspectorOpen] = React.useState(false)
  /* Whether the lens control's list stands open. One at a time and never remembered: it is a pick,
   * not a place — the reader opens it, answers, and it is gone. */
  const [lensOpen, setLensOpen] = React.useState(false)
  /* The card a press is resting on, and the hold that press runs: a press that stays put for
   * {@link HOLD_MS} takes that card's session. The hold lives here rather than on the card because a
   * finger's press is handed to the field's own pan and pinch road, and one gesture must not be read
   * by two owners. */
  const holding = React.useRef<{ id: string; x: number; y: number; timer: number } | null>(null)
  /* The card whose ring is closing, as the drawing prints it: the sheet runs the ring off `--map-hold`
   * and this is only which card wears it. */
  const [holdId, setHoldId] = React.useState<string | null>(null)
  /* The card whose hold just completed: wears a brief launch pulse as its session opens. */
  const [launchId, setLaunchId] = React.useState<string | null>(null)
  const launchTimer = React.useRef<number | null>(null)
  /* Whether the gesture in flight already answered for its click: a hold that landed. The up still
   * sends one click, and it belongs to that answer rather than to a press of its own. */
  const answered = React.useRef(false)
  const scope = props.scope
  /* The drawn cells: the lens answers once, in the model's lens readings — a picked line's own
   * cells, the record whole, or the recent work — so the drawing and the lens control's rows are
   * projections of one answer and never two readings. */
  const drawn = React.useMemo(
    () => (props.project === null ? [] : lensNodesOf(props.project, props.lens, scope)),
    [props.project, props.lens, scope],
  )
  /* The drawn cells by id, so a wire can ask its far end's reading: whether the work it feeds is
   * in hand or not taken up yet is that cell's own fact. */
  const readingById = React.useMemo(() => new Map(drawn.map((node) => [node.id, node])), [drawn])
  const edges = props.project?.graph.edges ?? []
  const head = React.useMemo(() => rankedOf(drawn)[0]?.id ?? null, [drawn])
  const lensRows = React.useMemo(() => (props.project === null ? [] : lensRowsOf(props.project)), [props.project])
  /* The lines this page actually draws: the legend and the cards' numbers speak about these rows
   * alone, never about a line whose cells the lens left off the page. The full lens list above
   * still names every line the record holds, so another line stays one press away. */
  const pageRows = React.useMemo(
    () => (props.project === null ? [] : drawnRowsOf(props.project, drawn)),
    [props.project, drawn],
  )
  /* Numbers and the legend exist only where more than one line owns the page's cells: one line
   * has nothing to tell apart. A cell no line owns keeps its unassigned word whatever the line
   * count, because that is its own fact and not a comparison between lines. */
  const showLines = pageRows.length > 1
  const focusLine = scope === null || props.project === null
    ? null
    : (props.project.cycles.find((cycle) => cycle.id === scope) ?? null)
  /* The flow skin: the only reader of the map-style preference on this page. Plain draws none of
   * the layer — no glints are even rendered — so the plain answer is not a suppressed animation
   * but an absent one. */
  const flow = props.mapStyle === 'glow'
  const lensWord = props.lens === 'recent' ? t('map.lens.recent') : t('map.lens.all')
  const lensLabel = focusLine === null ? lensWord : lineName(focusLine.title, focusLine.id)

  /* The focus follows the drawing and the record: a card that is no longer drawn hands the focus to
   * the first card of what is left, and a line the reader picked — in the lens, on a card's tag, or
   * by a jump — moves it there and stands the camera on it. A refresh that still holds the focused
   * card leaves the camera exactly where the reader put it. */
  const drawnScope = React.useRef<string | null>(scope)
  React.useLayoutEffect(() => {
    const moved = drawnScope.current !== scope
    drawnScope.current = scope
    if (moved) {
      setSetDown(false)
      setFocusId(head)
      setMode('focus')
      return
    }
    /* The reader put the page down: the drawing keeps their answer, and only a card of their own
     * choosing takes the focus back. */
    if (setDown) return
    if (focusId !== null && drawn.some((node) => node.id === focusId)) return
    setFocusId(head)
  }, [scope, drawn, focusId, head, setDown])

  /* The 「节点配置」 entry's hand-back: closing the panel hands the keyboard to the entry that
   * opened it, so the way back in never needs a hunt. A closing that takes the selection with it
   * (a press on the ground) unmounts the entry too, and the hand-back then lands nowhere. */
  const inspectorOpener = React.useRef<HTMLButtonElement | null>(null)
  const inspectorWasOpen = React.useRef(false)
  React.useEffect(() => {
    const was = inspectorWasOpen.current
    inspectorWasOpen.current = inspectorOpen
    if (was && !inspectorOpen) inspectorOpener.current?.focus({ preventScroll: true })
  }, [inspectorOpen])

  /* The jump's cell ask: the same hand a press on a card is — the camera stands on that cell and
   * its ring is owed. Declared after the scope hand above, so when one press moves both (a cell
   * with its line's scope), the cell's ask is the one that stands. Keyed on the press alone: the
   * reader's own moves afterwards are never read back over. A cell the drawing does not hold is
   * read where it stands: "recent" spends the page on the work that delivered, so a delivered cell
   * no line owns stands only on "all", and the ask takes the page there rather than pointing at a
   * card that is not drawn (the pane's own jump fold already seats such a cell on the whole
   * workspace). */
  React.useLayoutEffect(() => {
    const asked = props.focusJump
    if (asked === null || asked.kind !== 'node') return
    setSetDown(false)
    setFocusId(asked.id)
    setMode('focus')
    if (asked.inspect === true) setInspectorOpen(true)
    if (drawn.some((node) => node.id === asked.id)) return
    /* A cell gone from the record draws nowhere at any lens: the flip is for a real cell the lens
     * filtered away, not for a stale id. */
    if (props.project === null || props.project.nodeById[asked.id] === undefined) return
    props.onLens('all')
  }, [props.focusJump])

  const placement = React.useMemo(
    () => place({ nodes: drawn, edges, cap: CAP, focus: focusId }),
    [drawn, edges, focusId],
  )
  const emphasis = React.useMemo(
    () => emphasisOf(placement, focusId, scope, props.spotlight),
    [placement, focusId, scope, props.spotlight],
  )
  /* What the page holds but does not stand on. Read beside the page's own lens rather than from it,
   * so the day's work keeps the same rank under "all" as under "recent": the wider lens adds cards,
   * it does not repaint the ones the narrow one already showed. */
  const behind = React.useMemo(
    () => (props.project === null ? new Set<string>() : behindOf(props.project, scope)),
    [props.project, scope],
  )
  /* The record's own ending, read once per reading off the record whole — never off the page the
   * lens stands on: a camera that shows a part cannot end the record, so the judgment is the
   * model's and this page only wears it. Dressing the drawing is all it does: no camera, no
   * focus, no lens reading and no session entry is asked anything by it. */
  const delivery = React.useMemo(
    () => (props.project === null ? null : deliveryOf(props.project)),
    [props.project],
  )
  const delivered = delivery?.whole === true
  /* The drawn cells' order, so every flowing delay is read off one stable rank: the same drawing
   * gives the same card and the same wire the same phase, however often it re-renders. */
  const nodeOrder = React.useMemo(() => new Map(drawn.map((node, index) => [node.id, index])), [drawn])

  const commit = React.useCallback((next: View): void => {
    view.current = next
    setCamera(next)
  }, [])

  const stopSettle = React.useCallback((): void => {
    if (settling.current === null) return
    cancelAnimationFrame(settling.current)
    settling.current = null
  }, [])

  /* A pull past the edge is let go of, not cut: the camera runs back to where {@link panView} holds it,
   * overshooting the rest by a few percent. The rest is a hard edge only in the sense that it is where
   * the page stops once the spring has settled. */
  const springBack = React.useCallback((rest: View): void => {
    stopSettle()
    const from = view.current
    const dx = rest.tx - from.tx
    const dy = rest.ty - from.ty
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
      commit(rest)
      return
    }
    const started = performance.now()
    const step = (now: number): void => {
      const t = Math.min(1, (now - started) / SETTLE_MS)
      const k = settleAt(t)
      commit({ s: from.s, tx: from.tx + dx * k, ty: from.ty + dy * k })
      if (t < 1) {
        settling.current = requestAnimationFrame(step)
        return
      }
      settling.current = null
      commit(rest)
    }
    settling.current = requestAnimationFrame(step)
  }, [commit, stopSettle])

  React.useEffect(() => stopSettle, [stopSettle])

  /* One press on a zoom hand: the wheel's own arithmetic, anchored on the selected card while one
    * is selected and its projection is on screen — the card the reader is reading holds its place
    * under the step — and on the viewport's centre otherwise. A hand-press leaves the fit and the
    * focus behind the same way a wheel does: a camera the reader moved is a camera of their own. */
  const zoomBy = React.useCallback((direction: 1 | -1): void => {
    stopSettle()
    commit(panView(zoomAt(view.current, zoomAnchorOf(view.current, size, placement, focusId), zoomStepNext(view.current.s, direction)), size, placement))
    setMode('free')
  }, [commit, size, placement, focusId, stopSettle])

  /** The percent hand's answer: the camera back at one, wherever it drifted from. */
  const zoomTo = React.useCallback((s: number): void => {
    stopSettle()
    const zoomed = zoomAt(view.current, zoomAnchorOf(view.current, size, placement, focusId), s)
    /* A card whose projection stood on screen can still hang its box past an edge once the
     * camera steps back to 100%; the reset brings the selected card whole again. */
    commit(panView(revealView(zoomed, size, placement, focusId), size, placement))
    setMode('free')
  }, [commit, size, placement, focusId, stopSettle])

  /**
   * Keyboard travel has landed on a card or its quick entry: the camera follows so the keyboard's
   * card and the selected card both stand whole inside the field. The camera moving for the
   * keyboard is the one way a focused card out of view becomes visible without the field scrolling
   * its own overlays out of their corners; a pointer's press keeps its own road.
   */
  const revealForFocus = React.useCallback((id: string): void => {
    const next = followView(view.current, size, placement, id, focusId)
    if (next === view.current) return
    stopSettle()
    commit(next)
    setMode('free')
  }, [commit, size, placement, focusId, stopSettle])

  const measure = React.useCallback((): void => {
    const held = field.current
    if (held === null) return
    const rect = held.getBoundingClientRect()
    const w = rect.width > 0 ? rect.width : FALLBACK.w
    const h = rect.height > 0 ? rect.height : FALLBACK.h
    setSize((heldSize) => (heldSize.w === w && heldSize.h === h ? heldSize : { w, h }))
  }, [])

  /* The viewport is measured when this pane becomes visible: behind another tab there is no layout
     to measure, and measuring 0 would put the whole drawing at the origin. */
  React.useLayoutEffect(() => {
    if (props.active) measure()
  }, [props.active, measure])

  React.useEffect(() => {
    const onResize = (): void => {
      if (props.active) measure()
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [props.active, measure])

  /* The host may give the pane a new width with no window resize of its own — a sidebar folding
   * away leaves the field wider on the same viewport. The field's own box is the reading the
   * camera arithmetic needs, so the observer watches it rather than the window. */
  React.useEffect(() => {
    if (!props.active) return undefined
    const held = field.current
    if (held === null) return undefined
    const Observer = held.ownerDocument.defaultView?.ResizeObserver
    if (typeof Observer !== 'function') return undefined
    const observer = new Observer(() => { measure() })
    observer.observe(held)
    return () => { observer.disconnect() }
  }, [props.active, measure])

  /* The camera is derived, not stored per gesture: an overview is re-fitted whenever the drawing or
     the viewport changes, a focus camera is re-aimed whenever the focus moves, and a camera the
     reader moved themselves is only ever held inside {@link panBounds}. A drag in flight and its
     bounce-back are the reader's own doing, so this leaves those two alone. */
  React.useLayoutEffect(() => {
    if (props.project === null) return
    if (mode === 'fit') {
      stopSettle()
      commit(fitView(size, placement))
    } else if (mode === 'focus') {
      /* No card in hand: the reader put the page down, and letting go of a card never moves the
       * camera — the drawing stays exactly where they left it. */
      if (focusId === null) return
      stopSettle()
      commit(focusView(size, placement, focusId))
    } else if (panning.current === null && pinch.current === null && settling.current === null) commit(panView(view.current, size, placement))
  }, [props.project, placement, mode, focusId, size, commit, stopSettle])

  /* The wheel zooms around the pointer: a listener of its own, because the page must not scroll
     under the drawing and React's own wheel handler cannot cancel it. */
  React.useEffect(() => {
    const held = field.current
    if (held === null) return undefined
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) return
      /* A history under the pointer scrolls its own rows: the wheel is the gesture that list has,
       * and taking it for a zoom leaves a panel that says `overflow: auto` and cannot be read. */
      if (onOwnLayer(event.target)) return
      event.preventDefault()
      stopSettle()
      const rect = held.getBoundingClientRect()
      const next = zoomAt(view.current, { x: event.clientX - rect.left, y: event.clientY - rect.top }, view.current.s * Math.exp(-event.deltaY * 0.0015))
      commit(panView(next, size, placement))
      setMode('free')
    }
    held.addEventListener('wheel', onWheel, { passive: false })
    return () => held.removeEventListener('wheel', onWheel)
  }, [commit, size, placement, props.active, stopSettle])

  /* One press, one pan — the same arithmetic whichever hand holds it. The press records where the
   * camera stood; a move that clears the slop carries the page; the release runs it back to its
   * rest. A touch arrives by its own road (see the touch listeners below) and lands here too. */
  const beginPan = React.useCallback((x: number, y: number): void => {
    stopSettle()
    panning.current = { x, y, tx: view.current.tx, ty: view.current.ty, moved: false, captured: false }
    dragged.current = false
  }, [stopSettle])

  const dragPan = React.useCallback((x: number, y: number): void => {
    const held = panning.current
    if (held === null) return
    const dx = x - held.x
    const dy = y - held.y
    /* A finger resting on a card is being counted for its hold, so it gets the hold's own tolerance
     * before the page takes the gesture: a little jitter on a card is not a pan, and a pan that
     * does start has already put the hold down. */
    if (!held.moved && Math.abs(dx) + Math.abs(dy) < (holding.current === null ? PAN_SLOP : HOLD_SLOP)) return
    held.moved = true
    dragged.current = true
    setGrabbing(true)
    /* Past the edge the pointer still moves the page a little — the rubber takes the rest of the pull
       — so the drawing does not stop dead under the hand. */
    commit(rubberView({ s: view.current.s, tx: held.tx + dx, ty: held.ty + dy }, size, placement))
    setMode('free')
  }, [commit, size, placement])

  const endPan = React.useCallback((): void => {
    if (panning.current === null) return
    panning.current = null
    setGrabbing(false)
    const rest = panView(view.current, size, placement)
    if (rest !== view.current) springBack(rest)
  }, [size, placement, springBack])

  /** Take the reader into a card's session, when the record has one to take them to. */
  const enter = React.useCallback((node: NodeReading): void => {
    const target = props.go?.targetOf(node) ?? null
    if (target !== null) props.go?.open(target)
  }, [props.go])

  /** Put the hold down: the ring comes off the card and the press behind it answers nothing. */
  const endHold = React.useCallback((): void => {
    const held = holding.current
    if (held === null) return
    window.clearTimeout(held.timer)
    holding.current = null
    setHoldId(null)
  }, [])

  React.useEffect(() => endHold, [endHold])
  React.useEffect(() => () => {
    if (launchTimer.current !== null) window.clearTimeout(launchTimer.current)
  }, [])

  /**
   * The card a press landed on, or `null` when it landed on the drawing itself.
   *
   * The line tag is the pointer's own hand — a press on it picks that line — so a press there is not
   * a press on the cell, exactly as its own click is taken whole by the tag.
   */
  const cardUnder = React.useCallback((target: EventTarget | null): NodeReading | null => {
    const element = target as Element | null
    if (element === null || typeof element.closest !== 'function') return null
    if (element.closest('.superworker-mowner') !== null) return null
    const card = element.closest('.superworker-mnode')
    if (card === null) return null
    const id = card.getAttribute('data-id')
    return id === null ? null : (props.project?.nodeById[id] ?? null)
  }, [props.project])

  /**
   * A press has come down on a card: the hold it may grow into begins here.
   *
   * The hold is the way into a session that a finger which stays put has. A press that wanders past
   * {@link HOLD_SLOP} with its page, that is let go of early, or that a second finger or a cancel
   * takes away, is only a press: the ring leaves and nothing else happens. A card the record has no
   * session for grows no ring at all, so the drawing never promises a way that is not there.
   */
  const beginHold = React.useCallback((node: NodeReading, x: number, y: number): void => {
    endHold()
    if (props.go?.targetOf(node) == null) return
    const timer = window.setTimeout(() => {
      const held = holding.current
      if (held === null || held.id !== node.id) return
      holding.current = null
      setHoldId(null)
      answered.current = true
      if (launchTimer.current !== null) window.clearTimeout(launchTimer.current)
      setLaunchId(node.id)
      launchTimer.current = window.setTimeout(() => {
        launchTimer.current = null
        setLaunchId((cur) => (cur === node.id ? null : cur))
      }, 280)
      enter(node)
    }, HOLD_MS)
    holding.current = { id: node.id, x, y, timer }
    setHoldId(node.id)
  }, [endHold, enter, props.go])

  /** The press has moved: a hold that has wandered off its card is a drag, and gives the ring up. */
  const moveHold = React.useCallback((x: number, y: number): void => {
    const held = holding.current
    if (held === null) return
    if (Math.abs(x - held.x) + Math.abs(y - held.y) < HOLD_SLOP) return
    endHold()
  }, [endHold])

  /* The touch half of the pan and the whole pinch, on listeners of their own. A finger also drives
   * pointer events, but on iPad Safari that road ends a few moves in: the browser hands the moving
   * finger to its own gesture and cancels the pointer — `touch-action: none` asks it not to, and
   * the asking goes unheard — while the capture a drag past the edge needs is not there to take. So
   * the finger is met where WebKit holds the contract: a non-passive `touchmove` whose default is
   * prevented never becomes a page scroll or a page pinch, and touch events keep arriving at the
   * element the press began on for the whole gesture, no capture involved. A tap still reaches the
   * cards: a tap sends no `touchmove`, and `touchend` is never prevented, so the click is
   * synthesized as usual. */
  React.useEffect(() => {
    const held = field.current
    if (held === null) return undefined
    /* The camera's `tx`/`ty` are measured from the field's own origin — the canvas is an absolutely
     * positioned plane pinned to it — so every point the camera arithmetic is handed has to be local
     * to the field. The wheel reads the rect for exactly this; the fingers must too. A midpoint left
     * in the page's coordinates keeps the field's own `left`/`top` in it, and the zoom then pivots
     * that far away from the fingers: the drawing slides out from under the pinch as it opens. */
    const localAt = (x: number, y: number): { x: number; y: number } => {
      const rect = held.getBoundingClientRect()
      return { x: x - rect.left, y: y - rect.top }
    }
    const fingerOf = (event: TouchEvent, id: number): Touch | null => {
      for (const touch of event.touches) {
        if (touch.identifier === id) return touch
      }
      return null
    }
    const owned = (event: TouchEvent): Touch | null => (touchId.current === null ? null : fingerOf(event, touchId.current))
    const lifted = (event: TouchEvent): Touch | null => {
      if (touchId.current === null) return null
      for (const touch of event.changedTouches) {
        if (touch.identifier === touchId.current) return touch
      }
      return null
    }
    /* The beat a pinch starts from: the two fingers and the camera, read at the same moment, the
     * fingers in the field's coordinates the camera is held in. A pinch is the camera's own
     * two-handed gesture, so a hold one of the fingers was counting is put down here — two fingers
     * on the page are a zoom, never a session. */
    const pinchFrom = (a: Touch, b: Touch): void => {
      endHold()
      stopSettle()
      pinch.current = {
        a: a.identifier,
        b: b.identifier,
        dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
        mid: localAt((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2),
        s: view.current.s,
        tx: view.current.tx,
        ty: view.current.ty,
        moved: false,
      }
      panning.current = null
    }
    const pinchEnd = (): void => {
      pinch.current = null
      touchId.current = null
      setGrabbing(false)
    }
    const onTouchStart = (event: TouchEvent): void => {
      if (pinch.current !== null) return
      const first = event.changedTouches[0]
      if (first === undefined) return
      if (panning.current !== null) {
        /* A second finger joins a pan in flight: the pan hands the camera over to a pinch, wherever
         * the joining finger landed — the field already owns this gesture. */
        const a = owned(event)
        let joined: Touch | null = null
        for (const touch of event.changedTouches) {
          if (touch.identifier !== touchId.current) { joined = touch; break }
        }
        if (a !== null && joined !== null) pinchFrom(a, joined)
        return
      }
      answered.current = false
      if (onOwnLayer(event.target)) return
      touchId.current = first.identifier
      /* A finger that stays put is the touch side's hold: it begins here and the timer decides. */
      const card = cardUnder(event.target)
      if (card !== null) beginHold(card, first.clientX, first.clientY)
      beginPan(first.clientX, first.clientY)
      /* Two fingers landing on one beat start a pinch straight away rather than a pan. */
      let second: Touch | null = null
      for (const touch of event.changedTouches) {
        if (touch.identifier !== first.identifier) { second = touch; break }
      }
      if (second !== null) {
        pinchFrom(first, second)
      }
    }
    const onTouchMove = (event: TouchEvent): void => {
      const origin = pinch.current
      if (origin !== null) {
        const a = fingerOf(event, origin.a)
        const b = fingerOf(event, origin.b)
        if (a === null || b === null) {
          /* A finger of the pinch is gone: the gesture is over, not paused. The finger left down
           * waits for a fresh press rather than turning into a drag mid-air. */
          pinchEnd()
          return
        }
        /* Every move is held from the first one, the same as a pan's: an unprevented move is the
         * browser's own scroll or page pinch begun, and the gesture loses the fingers to it. */
        event.preventDefault()
        const mid = localAt((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
        const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)
        /* The spread scales the camera around the fingers' midpoint, and the midpoint's own travel
         * carries the page: the one gesture a wheel and a drag split in two on the desk. */
        commit(panView(zoomAt({ s: origin.s, tx: origin.tx + mid.x - origin.mid.x, ty: origin.ty + mid.y - origin.mid.y }, mid, origin.s * (dist / origin.dist)), size, placement))
        if (!origin.moved) {
          origin.moved = true
          dragged.current = true
          setMode('free')
        }
        return
      }
      const touch = owned(event)
      if (touch === null) return
      event.preventDefault()
      moveHold(touch.clientX, touch.clientY)
      dragPan(touch.clientX, touch.clientY)
    }
    const onTouchEnd = (event: TouchEvent): void => {
      const origin = pinch.current
      if (origin !== null) {
        for (const touch of event.changedTouches) {
          if (touch.identifier === origin.a || touch.identifier === origin.b) {
            pinchEnd()
            return
          }
        }
        return
      }
      if (lifted(event) === null) return
      touchId.current = null
      endHold()
      endPan()
    }
    /* Safari announces a page pinch as its own gesture before the touches say a word: refusing it
     * here is what keeps two fingers on the drawing from zooming the whole document. The event is
     * Safari's own, so it is taken as the plain kind. */
    const onPagePinch = (event: Event): void => { event.preventDefault() }
    held.addEventListener('touchstart', onTouchStart, { passive: false })
    held.addEventListener('touchmove', onTouchMove, { passive: false })
    held.addEventListener('touchend', onTouchEnd)
    held.addEventListener('touchcancel', onTouchEnd)
    held.addEventListener('gesturestart', onPagePinch)
    return () => {
      held.removeEventListener('touchstart', onTouchStart)
      held.removeEventListener('touchmove', onTouchMove)
      held.removeEventListener('touchend', onTouchEnd)
      held.removeEventListener('touchcancel', onTouchEnd)
      held.removeEventListener('gesturestart', onPagePinch)
    }
  }, [beginPan, dragPan, endPan, commit, size, placement, stopSettle, cardUnder, beginHold, moveHold, endHold])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    /* A touch presses by the touch listeners' road as well: its pointer twin must not re-anchor the
     * pan (a second finger landing would move the anchor out from under the first). */
    if (event.pointerType === 'touch') return
    answered.current = false
    if (onOwnLayer(event.target)) return
    const card = cardUnder(event.target)
    if (card !== null) beginHold(card, event.clientX, event.clientY)
    beginPan(event.clientX, event.clientY)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'touch') return
    moveHold(event.clientX, event.clientY)
    const held = panning.current
    if (held === null) return
    const dx = event.clientX - held.x
    const dy = event.clientY - held.y
    /* The same tolerance {@link dragPan} uses: while a card's hold is being counted, a press on it
     * is not a drag until it has wandered the hold's own distance — and only then is the pointer
     * taken, so a tap that merely jittered still lands its click on the card. */
    if (!held.moved && Math.abs(dx) + Math.abs(dy) < (holding.current === null ? PAN_SLOP : HOLD_SLOP)) return
    if (!held.moved && !held.captured && typeof event.currentTarget.setPointerCapture === 'function') {
      /* The pointer is taken only once this is a drag: a plain press on a card stays a press, and a
       * drag that runs past the field's edge — a quick throw, or a slide over the rail — keeps moving
       * the page instead of stopping halfway. */
      held.captured = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        /* The pointer is no longer there to take: the drag still moves, it just stops at the edge. */
        held.captured = false
      }
    }
    dragPan(event.clientX, event.clientY)
  }

  const onPointerEnd = (event: React.PointerEvent<HTMLDivElement>): void => {
    /* A touch ends by its own road too: its trailing pointer events — the leave as the finger slides
     * out of the field, the up after the touch already ended — must not cut a pan the touch
     * listeners are still carrying, or that the browser has already cancelled. */
    if (event.pointerType === 'touch') return
    endHold()
    if (panning.current !== null && panning.current.captured) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        /* The pointer was already gone: nothing was captured, nothing to give back. */
      }
    }
    endPan()
  }

  /**
   * A press that came down on the ground and was let go of there: the reader is putting the page
   * down, so the card they were on steps off and the drawing goes back to saying nothing about who
   * the reader is reading.
   *
   * The camera stays exactly where it stands: deselecting is letting go of the card, not asking for
   * the overview. A press that moved the page is a drag, and a drag that happens to end on the ground
   * claims its own press — neither puts the card down.
   */
  const pressGround = (target: EventTarget | null): void => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    if (cardUnder(target) !== null || onOwnLayer(target)) return
    setSetDown(true)
    setFocusId(null)
  }

  /**
   * The click that closes a gesture already answered for: the hold that landed. It is taken before
   * any card or the ground sees it, because the pointer's release after a completed hold is the
   * trail of the session ask, not a press of its own — on the ground, another card or one of the
   * field's own layers, it answers nothing.
   *
   * A keyboard's activation carries no presses (`detail` is zero) and never arrives here.
   */
  const captureClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (event.detail === 0) return
    if (answered.current) {
      answered.current = false
      event.stopPropagation()
    }
  }

  /**
   * A press has landed on a card: it selects the card, and that is all a lone press does.
   *
   * The selection is the card the reader is reading: it takes the frame's ink and the readout's
   * title, and pressing it again is the question it already answers. A different card takes the
   * selection and the camera with it; a press held for {@link HOLD_MS} is the ring, the one way
   * into the session a pointer has.
   */
  const press = (node: NodeReading): void => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    if (focusId === node.id) return
    setSetDown(false)
    setFocusId(node.id)
    setMode('focus')
  }

  /**
   * A card asked for by the keyboard: the travel key has already taken the reader to the card, so the
   * press is the second half of a question the keyboard cannot split in two — no hold is given it.
   * One answer, then: a card the page is already reading goes to its session, and any other closes
   * on the card first, exactly as a lone press does.
   */
  const pressByKey = (node: NodeReading): void => {
    if (focusId === node.id) {
      enter(node)
      return
    }
    setSetDown(false)
    setFocusId(node.id)
    setMode('focus')
  }

  const lod = lodOf(camera.s)
  const focusNode = focusId === null || props.project === null ? null : (props.project.nodeById[focusId] ?? null)
  const inspector = props.inspector
  /* The same target as the map's frame: an explicit workspace or the current session. */
  const inspectable = inspector !== undefined && (inspector.workspaceRoot.length > 0 || inspector.sessionId.length > 0)
  const canInspect = focusNode !== null && inspectable
  const inspectorShown = canInspect && inspectorOpen
  /* The drawn wires, each saying what its far end is doing: a running target in the running ink,
   * an unstarted one in the promised dash, and — by the classifier's own order — never both. */
  const wires = edges
    .filter((edge) => placement.pos[edge.from] !== undefined && placement.pos[edge.to] !== undefined)
    .map((edge) => {
      const target = readingById.get(edge.to)
      const state = target === undefined ? null : wireStateOf(target, props.relayFaults?.[edge.to] !== undefined)
      /* A wire into a join: said in the delivered end state alone, where the roads' meeting point
       * is one of the things the ending shows. */
      const join = delivered && (delivery?.joins.has(edge.to) ?? false)
      return {
        key: `${edge.from}:${edge.to}`,
        className: `superworker-mwire${emphasis.lit.has(edge.from) && emphasis.lit.has(edge.to) ? ' is-lit' : ''}${state === 'live' ? ' is-live' : ''}${state === 'pending' ? ' is-pending' : ''}${join ? ' to-join' : ''}`,
        from: edge.from,
        to: edge.to,
        live: state === 'live',
        d: wirePathThrough(placement.pos[edge.from] as { x: number; y: number }, placement.pos[edge.to] as { x: number; y: number }, placement.routes[`${edge.from}>${edge.to}`] ?? []),
      }
    })
  /* The travelling glints: one per wire whose far end is in hand, drawn only under the flow skin.
   * The light rides the wire's own real path (`offset-path` over the layout's curve), clipped to
   * the line by a mask of that same path, so nothing glows off the road. The phase is the target
   * cell's rank, and the reach is the span the two ends hold — the original reference's own two
   * constructions, read off the real placement instead of a prototype's fixed coordinates. */
  const glints = flow
    ? wires
        .filter((wire) => wire.live)
        .map((wire) => {
          const from = placement.pos[wire.from]
          const to = placement.pos[wire.to]
          const span = from === undefined || to === undefined ? 0 : Math.hypot(to.x - from.x, to.y - from.y)
          return {
            key: `glow:${wire.key}`,
            track: `superworker-map-track-${wire.key.replace(/[^a-zA-Z0-9-]/g, '-')}`,
            d: wire.d,
            radius: Math.max(10, Math.min(36, span * 0.23)),
            phase: -((nodeOrder.get(wire.to) ?? 0) * 1.3 + 0.7),
          }
        })
    : []
  const canvasStyle: React.CSSProperties = {
    width: `${String(placement.width)}px`,
    height: `${String(placement.height)}px`,
    transform: `translate(${String(camera.tx)}px, ${String(camera.ty)}px) scale(${String(camera.s)})`,
    ['--s' as string]: String(camera.s),
  }

  return (
    <div
      className={`superworker-map${flow ? ' is-flow' : ' is-plain'}${delivered ? ' is-delivered' : ''}`}
      hidden={props.hidden}
      style={{ ['--card-w' as string]: `${String(CARD_W)}px`, ['--card-h' as string]: `${String(CARD_H)}px` }}
    >
      <div
        className={`superworker-field is-lod-${lod}${grabbing ? ' is-panning' : ''}${scope === null ? '' : ' is-scoped'}`}
        ref={field}
        style={{ ['--map-dot-shift' as string]: `${String(camera.tx)}px ${String(camera.ty)}px` }}
        role="region"
        aria-label={t('map.region.aria')}
        onPointerDown={(event) => {
          /* The press claims the pointing only where it landed on the drawing: a press on one of
           * the field's own layers is that layer's, not the page's. */
          if (!onOwnLayer(event.target)) pointerDown.current = true
          onPointerDown(event)
        }}
        onFocus={(event) => {
          if (!props.active) return
          const landed = event.target as Element | null
          if (landed === null || typeof landed.closest !== 'function') return
          const seat = landed.closest('.superworker-mnode, .superworker-mquick')
          if (seat === null) return
          const id = seat.getAttribute('data-id')
          if (id === null) return
          /* A press's own focus keeps the camera its press asked for; only the keyboard's travel
           * (or a seat the pointer did not just claim) follows the focus. */
          if (!keyboardFocused(seat) && pointerDown.current) return
          revealForFocus(id)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Tab') pointerDown.current = false
          else if (event.key === 'Escape' && inspectorShown && !lensOpen) {
            /* An IME mid-composition holds Escape first: the ask closes the panel only when the
             * key arrived as plain Escape. The panel closed from outside its own walls keeps the
             * selection — letting go of the panel is not letting go of the card. */
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
            event.stopPropagation()
            setInspectorOpen(false)
          }
        }}
        onClickCapture={captureClick}
        onClick={(event) => { pressGround(event.target) }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={onPointerEnd}
      >
        <div className="superworker-field-surface">
          <div className="superworker-canvas" style={canvasStyle}>
            <svg className="superworker-wires" width={placement.width} height={placement.height} aria-hidden="true">
              {glints.length > 0 ? (
                <defs>
                  <radialGradient id="superworker-map-glint-ink">
                    <stop className="superworker-mglint-stop" />
                    <stop offset="1" stopColor="transparent" />
                  </radialGradient>
                  {glints.map((glint) => (
                    <mask
                      key={glint.key}
                      id={glint.track}
                      maskUnits="userSpaceOnUse"
                      x="0"
                      y="0"
                      width={placement.width}
                      height={placement.height}
                    >
                      <path d={glint.d} stroke="white" strokeWidth="1.5" fill="none" />
                    </mask>
                  ))}
                </defs>
              ) : null}
              <g>
                {wires.map((wire) => (
                  <path
                    key={wire.key}
                    className={wire.className}
                    data-from={wire.from}
                    data-to={wire.to}
                    d={wire.d}
                  />
                ))}
              </g>
              {glints.map((glint) => (
                <g key={glint.key} mask={`url(#${glint.track})`}>
                  <circle
                    className="superworker-mflow"
                    r={glint.radius}
                    fill="url(#superworker-map-glint-ink)"
                    style={{
                      offsetPath: `path('${glint.d}')`,
                      ['--map-phase' as string]: `${String(glint.phase)}s`,
                    }}
                  />
                </g>
              ))}
            </svg>
            <div className="superworker-mnodes">
              {placement.drawn.map((node, index) => {
                const at = placement.pos[node.id]
                /* A placed card is a card the record placed: `drawn` is empty when no record is
                 * under the pane, so the reading's own moment is always in hand here — the render's
                 * own clock is never a stand-in for it. */
                const project = props.project
                if (at === undefined || project === null) return null
                const owners = ownersOf(node)
                const cycleRefs = showLines
                  ? pageRows.flatMap((row, number) => (owners.includes(row.cycle.id) ? [number + 1] : []))
                  : []
                const platform = platformOf(node, {
                  runHosts: props.runHosts,
                  dispatchTargets: props.dispatchTargets,
                  nodeHosts: props.nodeHosts,
                  nodeHostUnknown: props.nodeHostUnknown,
                  viewer: props.viewer,
                })
                return (
                  <Card
                    key={node.id}
                    node={node}
                    point={at}
                    phase={`${String(-(index * 1.3))}s`}
                    lit={emphasis.lit.has(node.id)}
                    ahead={emphasis.ahead.has(node.id)}
                    behind={behind.has(node.id)}
                    latest={delivered && delivery?.latestId === node.id}
                    join={delivered && delivery?.latestId !== node.id && (delivery?.joins.has(node.id) ?? false)}
                    focused={node.id === focusId}
                    held={node.id === holdId}
                    launched={node.id === launchId}
                    configured={props.nodeCustoms?.has(node.id) ?? false}
                    at={project.at}
                    t={t}
                    cycleRefs={cycleRefs}
                    unowned={isAdrift(node)}
                    platform={platform}
                    onSpotCycle={props.onSpotlight}
                    pointerDown={pointerDown}
                    dead={props.stranded[node.id] ?? null}
                    fault={props.relayFaults?.[node.id]}
                    onPress={() => press(node)}
                    onPressByKey={() => pressByKey(node)}
                    canInspect={inspectable}
                    onInspect={(opener) => {
                      setSetDown(false)
                      /* The card already in hand keeps its camera, including one the reader moved by
                       * hand: the inspector is a layer on the drawing, not a new focus answer. A
                       * different card still takes the selection and the focus camera in one press. */
                      if (focusId !== node.id) {
                        setFocusId(node.id)
                        setMode('focus')
                      }
                      inspectorOpener.current = opener
                      setInspectorOpen(true)
                    }}
                  />
                )
              })}
            </div>
          </div>
        </div>

        <LensControl
          id="map-lens"
          label={lensLabel}
          hover={focusLine === null ? undefined : lineHover(focusLine.title, focusLine.id)}
          pillAria={t('map.lens.pill.aria')}
          popAria={t('map.lens.pop.aria')}
          open={lensOpen}
          onToggle={() => setLensOpen((open) => !open)}
          clearTitle={scope === null ? undefined : t('map.lens.clear.title')}
          onClear={scope === null ? undefined : () => props.onFocusCycle(null)}
          markTitle={t('state.running')}
          picked={scope}
          rows={lensRows.map(({ cycle, count }) => ({
            id: cycle.id,
            mark: cycle.state !== 'archived',
            name: lineName(cycle.title, cycle.id),
            hover: lineHover(cycle.title, cycle.id),
            trailing: String(count),
          }))}
          onPick={(cycleId) => {
            props.onFocusCycle(cycleId)
            setLensOpen(false)
          }}
          head={
            <Seg
              ariaLabel={t('map.lens.modes.aria')}
              options={LENS_BASES.map((base) => ({
                id: base,
                word: base === 'recent' ? t('map.lens.recent') : t('map.lens.all'),
              }))}
              /* A line picked, the lens pair is narrowed away: no segment says it is pressed. */
              picked={scope === null ? props.lens : null}
              onPick={(base) => {
                props.onLens(base)
                setLensOpen(false)
              }}
            />
          }
        />

        <div className="superworker-tools">
          <button
            type="button"
            className="superworker-tool"
            id="map-refresh"
            aria-label={t('map.refresh.aria')}
            title={t('map.refresh.aria')}
            onClick={props.onRefresh}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <path d="M2.8 7.6a4.8 4.8 0 1 1 1.5 3.4" />
              <path d="M2.8 3.6v4h4" />
            </svg>
          </button>
        </div>

        {/* Several lines on one page are told apart by a light number: each line takes a row in
          * this legend, its number the same one its cards print, and the legend is the pointer's
          * and the keyboard's hand to hold a line in ink or pick it whole. One line has nothing
          * to tell apart and draws no legend. */}
        {showLines ? (
          <nav className="superworker-mcycles" aria-label={t('map.cycles.aria')}>
            {pageRows.map(({ cycle }, number) => (
              <button
                key={cycle.id}
                type="button"
                className={`superworker-mcycle${scope === cycle.id ? ' is-on' : ''}`}
                aria-pressed={scope === cycle.id}
                title={lineHover(cycle.title, cycle.id)}
                onPointerEnter={(event) => {
                  if (event.pointerType !== 'touch') props.onSpotlight(cycle.id)
                }}
                onPointerLeave={() => props.onSpotlight(null)}
                onFocus={(event) => {
                  if (keyboardFocused(event.currentTarget)) props.onSpotlight(cycle.id)
                }}
                onBlur={() => props.onSpotlight(null)}
                onClick={() => props.onFocusCycle(scope === cycle.id ? null : cycle.id)}
              >
                <span className="superworker-mcyc" aria-hidden="true"><b>{String(number + 1)}</b></span>
                <span className="superworker-mcycle-name">{lineName(cycle.title, cycle.id)}</span>
              </button>
            ))}
          </nav>
        ) : null}

        {/* The zoom control, at the field's own foot-right corner: the camera's scale, said and
          * held in one strip — the two hands step it, the reading itself restores it, and the fit
          * hand at the end is the one way back to the overview or to the focus, named for whichever
          * of the two it leads to. The hands and the reading take their turn before the fit hand,
          * so the camera's own numbers and the camera's two named places read as one object with a
          * joint. It is the field's own layer: a press or a wheel on it never reaches the page
          * under it, and a press here is never a pan, a hold or a ground's let-go. */}
        <div className="superworker-mapzoom" role="group" aria-label={t('map.zoom.group.aria')}>
          <button
            type="button"
            id="map-zoom-out"
            aria-label={t('map.zoom.out.aria')}
            title={t('map.zoom.out.aria')}
            disabled={!canZoom(camera.s, -1)}
            onClick={() => zoomBy(-1)}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <path d="M3.1 7.5h8.8" />
            </svg>
          </button>
          <button
            type="button"
            id="map-zoom-scale"
            className="superworker-mapzoom-scale"
            aria-label={t('map.zoom.reset.aria')}
            title={t('map.zoom.reset.aria')}
            onClick={() => zoomTo(1)}
          >
            {`${String(zoomPercentOf(camera.s))}%`}
          </button>
          <button
            type="button"
            id="map-zoom-in"
            aria-label={t('map.zoom.in.aria')}
            title={t('map.zoom.in.aria')}
            disabled={!canZoom(camera.s, 1)}
            onClick={() => zoomBy(1)}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <path d="M3.1 7.5h8.8M7.5 3.1v8.8" />
            </svg>
          </button>
          <span className="superworker-mapzoom-sep" aria-hidden="true" />
          <button
            type="button"
            id="map-zoom-fit"
            className={mode === 'fit' ? 'is-on' : undefined}
            aria-label={mode === 'fit' ? t('map.zoom.refocus.aria') : t('map.zoom.fit.aria')}
            title={mode === 'fit' ? t('map.zoom.refocus.aria') : t('map.zoom.fit.aria')}
            onClick={() => setMode(mode === 'fit' ? 'focus' : 'fit')}
          >
            {mode === 'fit' ? (
              <svg viewBox="0 0 15 15" aria-hidden="true">
                <circle cx="7.5" cy="7.5" r="4.4" />
                <path d="M7.5 1.1v2.2M7.5 11.7v2.2M1.1 7.5h2.2M11.7 7.5h2.2" />
              </svg>
            ) : (
              <svg viewBox="0 0 15 15" aria-hidden="true">
                <path d="M2.5 5.6V2.5h3.1m3.8 0h3.1v3.1m0 3.8v3.1h-3.1m-3.8 0H2.5v-3.1" />
              </svg>
            )}
          </button>
        </div>

        {canInspect && !inspectorShown ? (
          /* The closed panel keeps its seat on the page: the fixed entry above and the cards'
           * quick entries name it (`aria-controls`), and a name must land on a thing that is
           * really there — the same standing, hidden seat every pane keeps for its tab. The
           * class stays off (the panel surface itself is away) and open, the panel takes the
           * id back. */
          <aside id={INSPECTOR_PANEL_ID} hidden />
        ) : null}
        {inspectorShown && focusNode !== null && inspector !== undefined ? (
          <NodeInspector
            {...inspector}
            node={focusNode}
            onToggle={() => setInspectorOpen(false)}
            onRefresh={props.onRefresh}
            panelId={INSPECTOR_PANEL_ID}
          />
        ) : null}

      </div>
    </div>
  )
}

/**
 * Whether the engine says this element's focus is the keyboard's own. Engines that cannot say —
 * an unknown `:focus-visible`, or one that never answers yes — read as no, and the field's own
 * pointer mark decides instead.
 */
function keyboardFocused(element: Element): boolean {
  try {
    return element.matches(':focus-visible')
  } catch {
    return false
  }
}

/**
 * One card, as the three tiers read it: the near card carries the state column, a title of up to
 * two lines and the metadata row; the mid card keeps one title line and the platform mark at the
 * right; the far card is its state-tinted outline and (when the platform is not the viewer's own)
 * the platform mark centred in it.
 *
 * The state column is the only place a card draws a config entry: the small adjust control sits
 * below it, answers a selected card, a resting desk pointer, the keyboard's focus, and any card
 * that carries a real local override. The right-hand inspector remains the one place it opens.
 */
function Card(props: {
  readonly node: NodeReading
  readonly point: { readonly x: number; readonly y: number }
  /** The flowing layer's phase for this card: a stable negative delay read off the card's rank. */
  readonly phase: string
  readonly lit: boolean
  /** A card in the picked line's future: one step below lit, and never framed. */
  readonly ahead: boolean
  /** The record's past rather than its day: drawn, and not the page's subject. */
  readonly behind: boolean
  /** The record's newest delivery, when the record whole is delivered: the one final anchor. */
  readonly latest: boolean
  /** Several prerequisites flow into this cell; said as a class only in the delivered end state, so the ordinary map reads no extra layer. */
  readonly join: boolean
  readonly focused: boolean
  /** The press resting on this card: its ring runs for {@link HOLD_MS} and the session answers it. */
  readonly held: boolean
  /** The hold just closed on this card: a brief completion pulse rides out as the session opens. */
  readonly launched: boolean
  /** True only when `.superworker/nodes/<id>/config.json` holds a real non-empty override. */
  /** A non-host local policy is stated on this cell; the quick entry carries the configured state. */
  readonly configured: boolean
  /** The moment the reading was taken: every stamp on this page is read against it. */
  readonly at: Date
  readonly t: Translate
  /** The 1-based line numbers this card prints, in the legend's order; empty unless several lines share the page. */
  readonly cycleRefs: readonly number[]
  /** A not-started card no line owns while several lines share the page. */
  readonly unowned: boolean
  /** The platform this card speaks for, or `null` when it names none or names the viewer's own. */
  readonly platform: PlatformMark | null
  /** Point the spotlight at a line — the keyboard's hand on the focused card; `null` takes it off. */
  readonly onSpotCycle: (cycleId: string | null) => void
  /** Whether the field's last gesture was a pointer press: the fallback mark where the engine
   * cannot say `:focus-visible`, and the press's own claim when it takes the pointing back. */
  readonly pointerDown: React.MutableRefObject<boolean>
  /** The line this card's stranded claim belongs to, when the round is out with nothing moving it. */
  readonly dead: string | null
  readonly fault?: RelayFaultReading | undefined
  /** The pointer's press: the lone press that selects. */
  readonly onPress: () => void
  /** The keyboard's press: no hold is given it, so the card already in hand answers with its
   * session. */
  readonly onPressByKey: () => void
  /** Whether this seat can open a node's configuration at all: no inspector slot, no quick entry. */
  readonly canInspect: boolean
  /** The quick entry's press: select this card and open its configuration. */
  readonly onInspect: (opener: HTMLButtonElement) => void
}): React.ReactElement {
  const { node, t } = props
  /* The accessible name carries the cell whole even where the card's two lines shorten it; no
   * hover plate repeats the title over the drawing. */
  const name = nodeHover(node)
  const moment = node.stampAt
  const dead = props.dead !== null && props.dead.length > 0
  /* The lines this cell belongs to, in the model's own order: every line whose subgraph colors it in
   * first, then any line holding it now. Whether the cell is adrift is the model's one judgment
   * (`isAdrift`) — the same reading the board's own gate counts, said here by the frame's line. */
  const owners = ownersOf(node)
  const unassigned = isAdrift(node)
  const hand = owners.length > 0
  /* The record's past, said one step down — but never for a stranded claim: a round that is out with
   * nothing moving it is the one thing on this page that wants a person more than the day does. */
  const behind = props.behind && !dead
  /* The foot's one status word, picked once from the readings by the rank the page states: a
   * person's gate, then a relay fault, then the stranded claim, then a checkpoint the line has not
   * reached yet, and only then what an unstarted cell is to the lines around it. The mark's column
   * carries the shapes beside it, so the word the foot says never has to say everything. */
  const status = cardStatusWord(t, node, props.fault, props.dead)
  /* The quick entry's showing: a desk pointer resting on the card, the card selected, the keyboard
   * standing on it, or a real local override asking to be seen. A touch reaches it by selecting the
   * card first; the entry itself never appears for a finger that is only passing over. */
  const [tuneShown, setTuneShown] = React.useState(false)
  const tuneVisible = tuneShown || props.focused || props.configured
  /* The entry itself, so the card's blur can tell "into the entry" from "away from the card":
   * pressing the entry hands focus over mid-press, and that hand-over must not put the entry
   * down between the press's own halves. */
  const quickRef = React.useRef<HTMLButtonElement | null>(null)
  return (
    <>
      <button
        type="button"
        className={`superworker-mnode ${edgeOf(node)}${dead ? ' is-dead' : ''}${props.lit ? ' is-lit' : ''}${!props.lit && props.ahead ? ' is-ahead' : ''}${behind ? ' is-behind' : ''}${unassigned ? ' is-unassigned' : ''}${props.latest ? ' is-latest' : ''}${props.join ? ' is-join' : ''}${props.focused ? ' is-focused' : ''}${props.held ? ' is-held' : ''}${props.launched ? ' is-launched' : ''}${props.platform?.away === true ? ' is-away' : ''}`}
        data-id={node.id}
        style={{
          left: `${String(props.point.x)}px`,
          top: `${String(props.point.y)}px`,
          ['--map-phase' as string]: props.phase,
          ['--map-hold' as string]: `${String(HOLD_MS)}ms`,
        }}
        aria-label={t('map.card.aria', { node: name })}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') setTuneShown(true)
        }}
        onPointerLeave={() => setTuneShown(false)}
        onClick={(event) => {
          /* A press answers with the focus reading, never with a pointing hand left out: the
           * pointer's press takes the spotlight off. The keyboard's own press keeps it — the card's
           * line is the ink the reader is traveling by. */
          if (!keyboardFocused(event.currentTarget) && props.pointerDown.current) {
            props.onSpotCycle(null)
            props.pointerDown.current = false
          }
          /* A click with no pointer behind it is the keyboard's activation: `detail` counts the
           * presses a pointer made, and an Enter or a space on a button is the engine's own click with
           * none. The two hands answer different questions — the pointer's hold is a gesture the
           * keyboard has nothing like — so they are told apart here rather than at the field. */
          if (event.detail === 0) props.onPressByKey()
          else props.onPress()
        }}
        onMouseDown={() => { props.pointerDown.current = true }}
        onFocus={(event) => {
          /* The engine's own mark decides where it can speak; where it cannot (`:focus-visible`
           * unknown, or an engine that never says yes), the field's last-gesture mark answers. The
           * same reading stands the quick entry up: the keyboard resting on the card is the reader
           * asking what the card can do. */
          const byKey = keyboardFocused(event.currentTarget) || !props.pointerDown.current
          if (byKey) setTuneShown(true)
          if (hand && byKey) props.onSpotCycle(owners[0] ?? null)
        }}
        onBlur={(event) => {
          /* Focus stepping into the sibling quick entry — the press on it does exactly this — is
           * not leaving the card: the entry stays up to receive the press it is already taking.
           * The entry's own focus state re-pins the showing, so on that front this guard only
           * covers the window between the two halves — but the line spotlight has no second pin:
           * without this guard, stepping into the entry drops it. */
          if (event.relatedTarget !== quickRef.current) {
            setTuneShown(false)
            if (hand) props.onSpotCycle(null)
          }
        }}
      >
        {/* The state's own column: the real drawing for whatever this cell is — the ring in hand,
            the stranded claim's failed ring, the pause at a gate, the dashed circle not started, the
            delivered check — the same shared mark every view wears. */}
        <span className="superworker-mmark">
          <StateMark node={node} at={props.at} dead={props.dead} />
          {props.platform === null ? null : (
            <span className="superworker-mglyph"><HostGlyph host={props.platform.host} size={16} /></span>
          )}
        </span>
        <span className="superworker-mtitle">{nodeName(node)}</span>
        <span className="superworker-mmeta">
          {/* The lines this card belongs to take their legend numbers first; a card no line owns
            * says so in the same slot. The platform comes next, then the one status word, the
            * source and the moment against the right edge — the shared chips (`marks.tsx`) are the
            * same quiet words the list's rows wear. */}
          {props.cycleRefs.length > 0 ? (
            <span className="superworker-mcyc" aria-hidden="true">
              {props.cycleRefs.map((number) => <b key={number}>{String(number)}</b>)}
            </span>
          ) : props.unowned ? (
            <span className="superworker-munowned">{t('map.cycle.unassigned')}</span>
          ) : null}
          {props.platform === null ? null : (
            <span className="superworker-mplatform">
              <span className="superworker-mglyph"><HostGlyph host={props.platform.host} size={16} /></span>
              <span className="superworker-mplatform-name">{props.platform.label}</span>
            </span>
          )}
          {status === null ? null
            : status.kind === 'gate' ? <GateChip word={status.word} />
              : status.kind === 'checkpoint' ? <GateChip word={status.word} quiet />
                : status.kind === 'stranded' ? <span className="superworker-mtag is-fault">{status.word}</span>
                  : status.kind === 'readiness' ? <span className="superworker-mstateword">{status.word}</span>
                    : props.fault !== undefined ? <FaultChip fault={props.fault} at={props.at} /> : null}
          <SourceChip node={node} />
          <span className="superworker-mtime superworker-num">{moment === null ? '' : stampOf(t, node, props.at)}</span>
        </span>
        {props.held ? (
          <svg
            className="superworker-mhold"
            viewBox={HOLD_RING.viewBox}
            style={{
              left: HOLD_RING.left,
              top: HOLD_RING.top,
              width: HOLD_RING.width,
              height: HOLD_RING.height,
            }}
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="superworker-map-hold-wash-ink" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className="superworker-mhold-wash-top" />
                <stop offset="1" stopColor="transparent" />
              </linearGradient>
              <radialGradient id="superworker-map-hold-head-ink">
                <stop offset="0" className="superworker-mhold-head-core" />
                <stop offset="0.45" className="superworker-mhold-head-mid" />
                <stop offset="1" stopColor="transparent" />
              </radialGradient>
            </defs>
            <rect
              className="superworker-mhold-wash"
              x="0.5"
              y="0.5"
              width={CARD_W - 1}
              height={CARD_H - 1}
              rx={CARD_RADIUS - 0.5}
              fill="url(#superworker-map-hold-wash-ink)"
            />
            <path className="superworker-mhold-track" d={HOLD_RING.track} />
            <path className="superworker-mhold-glow" d={HOLD_RING.track} pathLength={200} />
            <path className="superworker-mhold-beam" d={HOLD_RING.track} pathLength={200} />
            <circle
              className="superworker-mhold-head"
              r={6.5}
              fill="url(#superworker-map-hold-head-ink)"
              style={{ offsetPath: `path('${HOLD_RING.right}')` }}
            />
            <circle
              className="superworker-mhold-head"
              r={6.5}
              fill="url(#superworker-map-hold-head-ink)"
              style={{ offsetPath: `path('${HOLD_RING.leftPath}')` }}
            />
          </svg>
        ) : null}
        {props.launched ? <span className="superworker-mlaunch" aria-hidden="true" /> : null}
      </button>
      {props.canInspect ? (
        /* The quick config entry: a light adjust control below the state column, standing while the
         * desk's pointer rests on the card, the card is selected, the keyboard stands on it, or a
         * local override asks to be seen; it answers with the selection and the panel in one press.
         * It is the card's sibling, never a control nested inside the card's own press, and its
         * press is its own — the field never reads it as a pan, a hold or a ground press. */
        <button
          type="button"
          ref={quickRef}
          className={`superworker-mquick${tuneVisible ? ' is-shown' : ''}${props.configured ? ' is-configured' : ''}`}
          data-id={node.id}
          style={{
            left: `${String(props.point.x)}px`,
            top: `${String(props.point.y)}px`,
          }}
          aria-label={`${t('config.node.inspector.open')} · ${name}`}
          title={t('config.node.inspector.open')}
          aria-controls={INSPECTOR_PANEL_ID}
          onPointerDown={(event) => event.stopPropagation()}
          onPointerEnter={(event) => { if (event.pointerType !== 'touch') setTuneShown(true) }}
          onPointerLeave={() => setTuneShown(false)}
          onFocus={() => setTuneShown(true)}
          onBlur={() => setTuneShown(false)}
          onClick={(event) => {
            event.stopPropagation()
            props.onInspect(event.currentTarget)
          }}
        >
          <svg viewBox="0 0 15 15" aria-hidden="true">
            <path d="M2 4.7h11M2 10.3h11" />
            <circle cx="5.9" cy="4.7" r="1.9" />
            <circle cx="9.6" cy="10.3" r="1.9" />
          </svg>
        </button>
      ) : null}
    </>
  )
}

/**
 * What the frame says: the model's one bucket, worn as a class. The gate outranks everything, and
 * the model says so once; a shelved card keeps the gate frame too, because its verdict is a wait
 * for a person and amber is that wait's colour.
 */
export function edgeOf(node: NodeReading): string {
  const bucket = bucketOf(node)
  return bucket === 'run' ? 'is-run'
    : bucket === 'done' ? 'is-done'
      : bucket === 'todo' ? 'is-todo'
        : 'is-gate'
}
