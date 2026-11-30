/**
 * The map: one drawing that answers "who owes whom" and "which card to look at now", on one drawing.
 *
 * The reading comes in from the shell; this file holds only what a reader does with it — which card
 * is in focus, and where the camera stands. Which cells are in scope is the pane's question and
 * arrives as a prop: the scope is a filter, and the same answer is handed to the list, so the
 * drawings are projections of one set of cells and never two readings. The placement and the
 * camera arithmetic live in `map-layout.ts`, so what stands here is the interaction: a wheel — or two
 * fingers pinched — zooms, a drag pans, a press on a card moves the focus, and a press on the card
 * already in focus goes to that card's session.
 *
 * Nothing here computes a reading: a rank, a lit set and a gate word are all read from the model and
 * from `map-layout.ts`. Which lines are over is the model's too (`readMilestones`), and taking the
 * folded cells off this page is `map-layout.ts`'s (`foldMilestones`); this file holds the one thing
 * left — which card the reader opened.
 */
import * as React from 'react'
import type { NodeReading, ProjectReading } from '../model/index.ts'
import { belongsTo, bucketOf, ownersOf, readMilestones } from '../model/index.ts'
import { useT } from './locale.ts'
import type { Translate } from './locale.ts'
import {
  CAP,
  CARD_W,
  CARD_H,
  emphasisOf,
  fitView,
  foldMilestones,
  focusView,
  HISTORY_GAP,
  historyBox,
  historyLeft,
  lodOf,
  panView,
  place,
  rankedOf,
  rubberView,
  wirePath,
  zoomAt,
  type MilestoneCard,
  type Size,
  type View,
} from './map-layout.ts'
import { runningTitle, StrandedMark } from './marks.tsx'
import { nodeHover, nodeName } from './nodes.ts'
import type { JumpTarget } from './spark-jump.ts'
import { gateWord, sourceWord, timeOf, unit } from './words.ts'

/** The ruler used when the viewport cannot be measured: a hidden pane measures 0, and a reading never comes out as 0. */
const FALLBACK: Size = { w: 1280, h: 720 }

/** How long the page takes to come back from the rubber: quick enough to read as a snap. */
const SETTLE_MS = 240

/** How far a press may wander before it reads as a drag: under this it is still a press. */
const PAN_SLOP = 4

/**
 * The layers the drawing hosts for the reader's own use: the tool rail, and an open history whose
 * rows are a list to scroll. A wheel, a press or a finger landing on one of them belongs to that
 * layer, not to the page under it — the panel scrolls its rows and the camera stays where it was.
 */
const OWN_LAYER = '.superworker-tools, .superworker-mhistory'

function onOwnLayer(target: EventTarget | null): boolean {
  const element = target as Element | null
  return element !== null && typeof element.closest === 'function' && element.closest(OWN_LAYER) !== null
}

/**
 * The curve the page comes back on: an ease-out that runs a few percent past its rest and settles.
 * A cut straight back to the edge reads as the pointer having been let go of; a little overshoot
 * reads as the page having been pulled.
 */
function settleAt(t: number): number {
  const left = t - 1
  return 1 + left * left * (2 * left + 1)
}

/** What one press on a cell may do: `targetOf` says where it goes, `open` takes it there. */
export interface NodeGo {
  targetOf(node: NodeReading): string | null
  open(target: string): void
}

type Mode = 'fit' | 'focus' | 'free'

/** The box the open history stands in, and which milestone's history it was measured for. */
interface HistoryAt {
  /** The milestone whose rows this box was measured against; another card's open starts unmeasured. */
  readonly card: string | null
  readonly top: number
  readonly maxHeight: number
  /** The panel's measured width, which is what the horizontal clamp is asked with. */
  readonly width: number
}

/**
 * The drawing itself, without the frame it stands in: the pane shell, the band and the switch
 * between the drawings are the pane's (`board.tsx`).
 * @param props - Whether this drawing is the one on screen (a hidden pane measures nothing, and a
 *   drawing measured at zero puts its whole canvas at the origin), whether it is mounted but behind
 *   another drawing, the reading, where a card's press goes, the stranded claims, the refresh, the
 *   scope the drawing is filtered to, and the jump another pane asked for.
 */
export function MapBody(props: {
  readonly active: boolean
  /** Mounted but not the drawing in front: it keeps its camera, and draws nothing. */
  readonly hidden: boolean
  readonly project: ProjectReading | null
  readonly go: NodeGo | null
  /** The stranded dispatches, by node id: the line each cell's claim belongs to. */
  readonly stranded: Readonly<Record<string, string>>
  /** Read the record again: the page's own reading is fixed until this lands. */
  readonly onRefresh: () => void
  /** The cells in scope: a line's id, or `null` for the whole workspace. */
  readonly scope: string | null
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
   * by in view. The magnifier gives the overview from there, and another press brings the camera
   * back — so the reader starts where someone is wanted and steps back to the shape on purpose. */
  const [mode, setMode] = React.useState<Mode>('focus')
  /* Whether a drag is in flight: only the cursor changes, so the reader knows the page is moving
   * under the pointer rather than the drawing having jumped. */
  const [grabbing, setGrabbing] = React.useState(false)
  const [focusId, setFocusId] = React.useState<string | null>(null)
  /* The milestone whose history stands open. One at a time: the drawing answers one question about
   * the past, and two open histories would be two answers side by side. */
  const [openCard, setOpenCard] = React.useState<string | null>(null)
  /* The open history's panel, and the box it was measured into: the panel is an overlay, and where
   * it stands is read off the field's own room once it is in the page, never assumed from a fixed
   * height. `card` is which milestone's box this is, so a fresh open is measured before it is drawn. */
  const historyPanel = React.useRef<HTMLDivElement | null>(null)
  const [historyAt, setHistoryAt] = React.useState<HistoryAt>({ card: null, top: 0, maxHeight: 0, width: 0 })

  const scope = props.scope
  /* The drawn cells: the scope is a filter, so a scoped drawing is this one with the other lines'
   * cards taken out — the same set the list is given, off the same reading. */
  const nodes = React.useMemo(() => {
    const all = props.project?.nodes ?? []
    return scope === null ? all : all.filter((node) => belongsTo(node, scope))
  }, [props.project, scope])
  const edges = props.project?.graph.edges ?? []
  /* Which lines are over is the model's reading of the record. The fold answers one question — which
   * delivered cells leave this page — and the scope answers it first: a scope is the reader asking
   * to read that line, so the line the drawing is filtered to keeps its own cells on the page (a
   * read that answered with an empty drawing would be no read). The rest of the past leaves the
   * page; the achievements drawing beside this one is where it is read. */
  const past = React.useMemo(
    () => (props.project === null
      ? []
      : readMilestones(props.project).filter((one) => one.cycleId !== scope)),
    [props.project, scope],
  )
  const fold = React.useMemo(
    () => foldMilestones({ nodes, edges, milestones: past, show: false }),
    [nodes, edges, past],
  )
  const head = React.useMemo(() => rankedOf(fold.nodes)[0]?.id ?? null, [fold.nodes])

  /* The focus follows the drawing and the record: a card that is no longer drawn hands the focus to
   * the first card of what is left, and a scope the reader picked in the band moves it there and
   * stands the camera on it — the same answer a press on the old rail's row gave. A refresh that
   * still holds the focused card leaves the camera exactly where the reader put it. */
  const drawnScope = React.useRef<string | null>(scope)
  React.useLayoutEffect(() => {
    const moved = drawnScope.current !== scope
    drawnScope.current = scope
    if (moved) {
      setFocusId(head)
      setMode('focus')
      setOpenCard(null)
      return
    }
    if (focusId !== null && fold.nodes.some((node) => node.id === focusId)) return
    setFocusId(head)
  }, [scope, fold.nodes, focusId, head])

  /* The jump's cell ask: the same hand a press on a card is — the camera stands on that cell and
   * its ring is owed. Declared after the scope hand above, so when one press moves both (a cell
   * with its line's scope), the cell's ask is the one that stands. Keyed on the press alone: the
   * reader's own moves afterwards — a new scope, a drag — are never read back over. A cell the
   * drawing does not hold is left to the scope hand's own keep: it resets to the head, the same
   * road any focus that left the page takes. */
  React.useLayoutEffect(() => {
    const asked = props.focusJump
    if (asked === null || asked.kind !== 'node') return
    setFocusId(asked.id)
    setMode('focus')
    setOpenCard(null)
  }, [props.focusJump])

  const placement = React.useMemo(
    () => place({ nodes: fold.nodes, edges: fold.edges, cap: CAP, focus: focusId, milestones: fold.cards }),
    [fold, focusId],
  )
  const emphasis = React.useMemo(
    () => emphasisOf(placement, focusId, scope, props.spotlight),
    [placement, focusId, scope, props.spotlight],
  )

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

  const measure = React.useCallback((): void => {
    const held = field.current
    if (held === null) return
    const rect = held.getBoundingClientRect()
    setSize({ w: rect.width > 0 ? rect.width : FALLBACK.w, h: rect.height > 0 ? rect.height : FALLBACK.h })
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
    if (!held.moved && Math.abs(dx) + Math.abs(dy) < PAN_SLOP) return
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
     * fingers in the field's coordinates the camera is held in. */
    const pinchFrom = (a: Touch, b: Touch): void => {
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
      if (onOwnLayer(event.target)) return
      const first = event.changedTouches[0]
      if (first === undefined) return
      touchId.current = first.identifier
      beginPan(first.clientX, first.clientY)
      /* Two fingers landing on one beat start a pinch straight away rather than a pan. */
      let second: Touch | null = null
      for (const touch of event.changedTouches) {
        if (touch.identifier !== first.identifier) { second = touch; break }
      }
      if (second !== null) pinchFrom(first, second)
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
  }, [beginPan, dragPan, endPan, commit, size, placement, stopSettle])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    /* A touch presses by the touch listeners' road as well: its pointer twin must not re-anchor the
     * pan (a second finger landing would move the anchor out from under the first). */
    if (event.pointerType === 'touch') return
    if (onOwnLayer(event.target)) return
    beginPan(event.clientX, event.clientY)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'touch') return
    const held = panning.current
    if (held === null) return
    const dx = event.clientX - held.x
    const dy = event.clientY - held.y
    if (!held.moved && Math.abs(dx) + Math.abs(dy) < PAN_SLOP) return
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
    if (panning.current !== null && panning.current.captured) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId)
      } catch {
        /* The pointer was already gone: nothing was captured, nothing to give back. */
      }
    }
    endPan()
  }

  /** One press on a card: the first comes close to it, and the press after that goes to its session. */
  const press = (node: NodeReading): void => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    /* A card already in focus while the page stands on the overview: the press is still "come look
     * at this one", so it takes the camera there rather than doing nothing. */
    if (focusId !== node.id || mode !== 'focus') {
      setFocusId(node.id)
      setMode('focus')
      return
    }
    const target = props.go?.targetOf(node) ?? null
    if (target !== null) props.go?.open(target)
  }

  /** One press on a milestone: open what it stands for, or put it away. It never moves the drawing. */
  const pressMilestone = (id: string): void => {
    if (dragged.current) {
      dragged.current = false
      return
    }
    setOpenCard((held) => (held === id ? null : id))
  }

  /* The open history, and where its card stands on screen: the panel hangs off the card's own foot
   * edge rather than off a corner of the page, so the reader sees which fold it belongs to. It takes
   * the camera but not the canvas's scale — a history read at a zoomed-out scale would be unreadable,
   * and one scaled up would put three rows off the viewport.
   *
   * It is an overlay, so it is measured against the field's own room the moment it is in the page:
   * the rows hang below the card where they fit, fold above it where they do not, and never reach
   * past the field. One commit of no height, then the box the room really grants — a panel drawn
   * from a geometry that was never measured is what put four fifths of it past the edge. */
  const openHistory = openCard === null
    ? null
    : (placement.cards.find((card) => card.id === openCard) ?? null)
  const openAt = openHistory === null ? undefined : placement.pos[openHistory.id]
  const cardFoot = openAt === undefined ? 0 : (openAt.y + CARD_H / 2) * camera.s + camera.ty
  React.useLayoutEffect(() => {
    const panel = historyPanel.current
    if (openCard === null || openAt === undefined || panel === null) return
    /* `scrollHeight` is the rows' own height, which the committed box (no height at all, on a first
       open) does not clip: the panel is measured, not estimated. */
    const box = historyBox(size, cardFoot - CARD_H * camera.s, cardFoot, panel.scrollHeight)
    /* The width the sheet gives the panel, measured rather than assumed: the horizontal clamp is
     * asked with it, and the number belongs to the page, not to this file. */
    const width = panel.offsetWidth
    setHistoryAt((held) => (
      held.card === openCard && held.top === box.top && held.maxHeight === box.maxHeight && held.width === width
        ? held
        : { card: openCard, top: box.top, maxHeight: box.maxHeight, width }
    ))
  }, [openCard, openAt, cardFoot, camera.s, size])
  const standing = openAt !== undefined && historyAt.card === openCard
  /* The panel's own left is the sheet's `translateX(-50%)` centre, so what this writes is the centre
   * the field allows: a card near an edge hands the panel a few pixels of margin rather than half
   * its rows outside. Opening a history still moves the drawing not at all. */
  const historyStyle: React.CSSProperties | null = openAt === undefined ? null : {
    left: `${String(historyLeft(size, openAt.x * camera.s + camera.tx, standing ? historyAt.width : 0))}px`,
    top: `${String(standing ? historyAt.top : cardFoot + HISTORY_GAP)}px`,
    maxHeight: `${String(standing ? historyAt.maxHeight : 0)}px`,
  }

  const lod = lodOf(camera.s)
  const canvasStyle: React.CSSProperties = {
    width: `${String(placement.width)}px`,
    height: `${String(placement.height)}px`,
    transform: `translate(${String(camera.tx)}px, ${String(camera.ty)}px) scale(${String(camera.s)})`,
    ['--s' as string]: String(camera.s),
  }

  return (
    <div
      className="superworker-map"
      hidden={props.hidden}
      style={{ ['--card-w' as string]: `${String(CARD_W)}px`, ['--card-h' as string]: `${String(CARD_H)}px` }}
    >
      <div
        className={`superworker-field is-lod-${lod}${grabbing ? ' is-panning' : ''}${scope === null ? '' : ' is-scoped'}`}
        ref={field}
        role="region"
        aria-label={t('map.region.aria')}
        onPointerDown={(event) => {
          pointerDown.current = true
          onPointerDown(event)
        }}
        onKeyDown={(event) => { if (event.key === 'Tab') pointerDown.current = false }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={onPointerEnd}
      >
        <div className="superworker-canvas" style={canvasStyle}>
          <svg className="superworker-wires" width={placement.width} height={placement.height} aria-hidden="true">
            <g>
              {fold.edges
                .filter((edge) => placement.pos[edge.from] !== undefined && placement.pos[edge.to] !== undefined)
                .map((edge) => (
                  <path
                    key={`${edge.from}:${edge.to}`}
                    className={`superworker-mwire${emphasis.lit.has(edge.from) && emphasis.lit.has(edge.to) ? ' is-lit' : ''}`}
                    data-from={edge.from}
                    data-to={edge.to}
                    d={wirePath(placement.pos[edge.from] as { x: number; y: number }, placement.pos[edge.to] as { x: number; y: number })}
                  />
                ))}
            </g>
          </svg>
          <div className="superworker-mnodes">
            {placement.drawn.map((node) => {
              const at = placement.pos[node.id]
              /* A placed card is a card the record placed: `drawn` is empty when no record is
               * under the pane, so the reading's own moment is always in hand here — the render's
               * own clock is never a stand-in for it. */
              const project = props.project
              if (at === undefined || project === null) return null
              return (
                <Card
                  key={node.id}
                  node={node}
                  point={at}
                  lit={emphasis.lit.has(node.id)}
                  ahead={emphasis.ahead.has(node.id)}
                  focused={node.id === focusId}
                  go={props.go}
                  at={project.at}
                  t={t}
                  /* The line each card belongs to is printed only when the drawing holds every line:
                   * under one scope it is the same word on every card — which the scope control has
                   * already said. */
                  tag={scope !== null}
                  onSpotCycle={props.onSpotlight}
                  pointerDown={pointerDown}
                  dead={props.stranded[node.id] ?? null}
                  onPress={() => press(node)}
                />
              )
            })}
            {/* The folded phases: one card where a whole delivered line used to stand. They share the
                cells' box and the cells' marks, because they are cards of the same drawing — what
                makes them a milestone is the count they carry and the word beside it. */}
            {placement.cards.map((card) => {
              const at = placement.pos[card.id]
              const project = props.project
              if (at === undefined || project === null) return null
              return (
                <Milestone
                  key={card.id}
                  card={card}
                  point={at}
                  lit={emphasis.lit.has(card.id)}
                  open={card.id === openCard}
                  at={project.at}
                  t={t}
                  onPress={() => pressMilestone(card.id)}
                />
              )
            })}
          </div>
        </div>

        {openHistory === null || historyStyle === null || props.project === null ? null : (
          <MilestoneHistory
            card={openHistory}
            project={props.project}
            go={props.go}
            style={historyStyle}
            panel={historyPanel}
            t={t}
          />
        )}

        <div className="superworker-tools">
          <button
            type="button"
            className="superworker-tool"
            id="map-fit"
            aria-pressed={mode === 'fit'}
            aria-label={t('map.overview.aria')}
            title={t('map.overview.aria')}
            onClick={() => setMode(mode === 'fit' ? 'focus' : 'fit')}
          >
            <svg viewBox="0 0 15 15" aria-hidden="true">
              <circle cx="6.6" cy="6.6" r="4.1" />
              <path d="M9.7 9.7 L13.2 13.2" />
            </svg>
          </button>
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
 * One card: its title, then the row that says which lines it belongs to and when, with the running
 * ring leading that row on the one card that is in hand.
 *
 * A card carries two readings at once and they must not borrow each other's paint: the frame says
 * what state the cell is in, the ground and the title's ink say whether this is the card the reader
 * is looking at. Under one scope the frame leaves every card outside that line — which is a card
 * the drawing no longer holds, the scope being a filter — so the rank between "in focus" and the
 * rest is carried by ground and ink alone.
 */
function Card(props: {
  readonly node: NodeReading
  readonly point: { readonly x: number; readonly y: number }
  readonly lit: boolean
  /** A card in the picked line's future: one step below lit, and never framed. */
  readonly ahead: boolean
  readonly focused: boolean
  readonly go: NodeGo | null
  /** The moment the reading was taken: every stamp on this page is read against it. */
  readonly at: Date
  readonly t: Translate
  /** Whether this drawing holds every line: only then does a card say which lines it belongs to. */
  readonly tag: boolean
  /** Point the spotlight at a line — the line tag's hand; `null` takes it off. */
  readonly onSpotCycle: (cycleId: string | null) => void
  /** Whether the field's last gesture was a pointer press: the fallback mark where the engine
   * cannot say `:focus-visible`, and the press's own claim when it takes the pointing back. */
  readonly pointerDown: React.MutableRefObject<boolean>
  /** The line this card's stranded claim belongs to, when the round is out with nothing moving it. */
  readonly dead: string | null
  readonly onPress: () => void
}): React.ReactElement {
  const { node, t } = props
  const target = props.go === null ? null : props.go.targetOf(node)
  const hover = nodeHover(node)
  const canGo = target !== null
  const moment = node.stampAt
  const dead = props.dead !== null && props.dead.length > 0
  /* The lines this cell belongs to, in the model's own order: every line whose subgraph colors it in
   * first, then any line holding it now. A cell no line colors in and none holds, not yet delivered,
   * is adrift — the same reading the board's own gate counts, said here by the frame's line. */
  const owners = ownersOf(node)
  const unassigned = node.state !== 'completed' && owners.length === 0
  const hand = !props.tag && owners.length > 0
  return (
    <button
      type="button"
      className={`superworker-mnode ${edgeOf(node)}${dead ? ' is-dead' : ''}${props.lit ? ' is-lit' : ''}${!props.lit && props.ahead ? ' is-ahead' : ''}${unassigned ? ' is-unassigned' : ''}`}
      data-id={node.id}
      style={{ left: `${String(props.point.x)}px`, top: `${String(props.point.y)}px` }}
      title={props.focused && canGo ? `${hover} · ${t('map.card.go')}` : hover}
      aria-label={t('map.card.aria', { node: hover })}
      onClick={(event) => {
        /* A press answers with the focus reading, never with a pointing hand left out: the
         * pointer's press takes the spotlight off. The keyboard's own press keeps it — the card's
         * line is the ink the reader is traveling by. */
        if (!keyboardFocused(event.currentTarget) && props.pointerDown.current) {
          props.onSpotCycle(null)
          props.pointerDown.current = false
        }
        props.onPress()
      }}
      onMouseDown={() => { props.pointerDown.current = true }}
      onFocus={hand ? (event) => {
        /* The engine's own mark decides where it can speak; where it cannot (`:focus-visible`
         * unknown, or an engine that never says yes), the field's last-gesture mark answers. */
        if (keyboardFocused(event.currentTarget) || !props.pointerDown.current) props.onSpotCycle(owners[0] ?? null)
      } : undefined}
      onBlur={hand ? () => props.onSpotCycle(null) : undefined}
    >
      <span className="superworker-mtitle">{nodeName(node)}</span>
      <span className="superworker-mmeta">
        {/* The mark leads the row: a round in hand wears the ring, and one whose session is gone
            wears the stranded × in its place — the same slot, because it is the same reading (what
            is happening to this cell right now). The lines' ids follow, in the order the model gives
            them (`ownersOf`: every line that colors this cell in, then any line holding it), and a
            card no line owns renders no id at all rather than an empty one — nothing is drawn for
            what the record does not have. The tag is also the pointer's hand: resting on it holds
            the spotlight on the line it names first, and leaving it takes the spotlight off. The
            keyboard's hand is the card itself — a button may hold no focusable descendant, and the
            tag has no act of its own to answer for — but only its travel holds the spotlight: a
            pointer's press lands a focus on the card just the same, and reading that as the
            keyboard's would lock the drawing into a line's spotlight on every click. The travel is
            told by the engine where the engine can say it (`:focus-visible`); where it cannot, by
            the field's own mark — a press anywhere claims the next focus for the pointer, and a
            travel key passing the map gives the claim back. A press still hands the pointing back,
            so the pressed card answers with its own reading rather than a line's. The source word
            beside it
            answers to no such hand — it is a reading, not a control. Under one scope the control
            beside the drawing has already said which line every card on it belongs to, so the tag
            would be the same word on every card and is left off. */}
        {node.running
          ? (dead
            ? <StrandedMark cycleId={props.dead} nodeId={node.id} />
            : <span className="superworker-state is-run" title={runningTitle(t, node)} />)
          : null}
        {hand ? (
          <span
            className="superworker-mtag"
            onMouseEnter={() => props.onSpotCycle(owners[0] ?? null)}
            onMouseLeave={() => props.onSpotCycle(null)}
          >
            {owners.join('·')}
          </span>
        ) : null}
        {/* The cell's source, when a plugin laid it down: the same quiet word the list's row wears,
            in the same slot's family. The meta row is the full tier's reading — the dot and mid
            tiers hide the whole row, so the tag rides their existing rules and no card grows. */}
        {node.insertedBy === undefined ? null : <span className="superworker-mtag">{sourceWord(t, node.insertedBy)}</span>}
        {node.gate === null ? null : <span className="superworker-gate">{gateWord(t, node.gate)}</span>}
        <span className="superworker-mtime superworker-num">{moment === null ? '' : timeOf(t, moment, props.at)}</span>
      </span>
    </button>
  )
}

/**
 * One milestone: a whole delivered line standing where its cells used to, wearing the delivered
 * frame they wore. Its title is the line's own, and its foot row says the two things a summary owes
 * — how many cells it stands for, and when the last of them was delivered.
 *
 * A line whose record wrote no title is headed by its id, which is the record's own word for it; a
 * line whose cells carry no delivery moment prints no moment rather than a placeholder. Pressing it
 * opens that history in place, which is why the card is the button and the drawing never moves.
 */
function Milestone(props: {
  readonly card: MilestoneCard
  readonly point: { readonly x: number; readonly y: number }
  readonly lit: boolean
  readonly open: boolean
  /** The moment the reading was taken: every stamp on this page is read against it. */
  readonly at: Date
  readonly t: Translate
  readonly onPress: () => void
}): React.ReactElement {
  const { card, t } = props
  return (
    <button
      type="button"
      className={`superworker-mnode is-milestone${props.lit ? ' is-lit' : ''}`}
      data-cycle={card.cycleId}
      style={{ left: `${String(props.point.x)}px`, top: `${String(props.point.y)}px` }}
      aria-expanded={props.open}
      onClick={props.onPress}
    >
      <span className="superworker-mtitle">{card.title ?? card.cycleId}</span>
      <span className="superworker-mmeta">
        <span className="superworker-mtag">{t('map.milestone.word')}</span>
        <b className="superworker-num">{String(card.count)}</b>
        {unit(t, 'map.milestone.cells.one', 'map.milestone.cells.other', card.count)}
        {card.completedAt === null
          ? null
          : <span className="superworker-mtime superworker-num">{timeOf(t, card.completedAt, props.at)}</span>}
      </span>
    </button>
  )
}

/**
 * The cells one milestone stands for: the history a reader opened it to see, hanging off the card's
 * own foot edge on the screen rather than on the canvas. It takes the camera but not its scale, so a
 * reader zoomed out to the whole drawing can still read the rows; the drawing's own geometry is
 * untouched, which is what keeps opening a fold from costing the reader their place.
 *
 * Where it stands and how tall it may be are measured by the drawing (`historyBox`), because the room
 * a panel has is the field's, not this component's: the box hangs off the card's head edge instead of
 * its foot when the rows could not fit below, and `top` is the panel's own top edge either way.
 *
 * A row is also the way into its cell's own conversation — the same hand the cards and the list's
 * rows answer to, so a phase's past opens the same way wherever it is met. The same two questions
 * admit it as everywhere else: the navigation gateway has to be here, and the conversation has to be
 * one this machine holds. Either fails and the row stays a reading, with no pointer and no press.
 */
function MilestoneHistory(props: {
  readonly card: MilestoneCard
  readonly project: ProjectReading
  /** Where a row's press goes: the same session hand the drawing's cards are given. */
  readonly go: NodeGo | null
  readonly style: React.CSSProperties
  /** The measured box itself, read back once it is in the page. */
  readonly panel: React.MutableRefObject<HTMLDivElement | null>
  readonly t: Translate
}): React.ReactElement {
  return (
    <div
      className="superworker-mhistory"
      role="region"
      aria-label={props.t('map.milestone.history.aria')}
      ref={props.panel}
      style={props.style}
    >
      {props.card.nodeIds.map((id) => {
        const node = props.project.nodeById[id]
        if (node === undefined) return null
        const target = props.go === null ? null : props.go.targetOf(node)
        const goTo = (): void => {
          if (target !== null) props.go?.open(target)
        }
        return (
          <div
            key={id}
            className="superworker-mhistory-row"
            data-id={id}
            role={target === null ? undefined : 'button'}
            tabIndex={target === null ? undefined : 0}
            title={target === null ? undefined : props.t('board.row.go')}
            onClick={target === null ? undefined : goTo}
            onKeyDown={target === null ? undefined : (event) => {
              /* Only the row's own keys: a press on an action inside it is the action's. */
              if (event.target !== event.currentTarget) return
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              goTo()
            }}
          >
            <span className="superworker-mhistory-name">{nodeName(node)}</span>
            {/* The moment a delivered cell speaks of is its delivery; one the record never wrote
                stays blank rather than wearing a placeholder. */}
            {node.completedAt === null
              ? null
              : <span className="superworker-mhistory-time superworker-num">{timeOf(props.t, node.completedAt, props.project.at)}</span>}
          </div>
        )
      })}
    </div>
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