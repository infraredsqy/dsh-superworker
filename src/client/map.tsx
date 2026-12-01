/**
 * The map: one drawing that answers "who owes whom" and "which card to look at now", on one drawing.
 *
 * The reading comes in from the shell; this file holds only what a reader does with it — which lens
 * the page stands on, which card is in focus, and where the camera stands. Which cells are in scope
 * is decided once, by the lens (`lensNodesOf` in `map-layout.ts`): a picked line's own cells, the
 * record whole, or the recent work — the same answer the lens control prints. The placement and the
 * camera arithmetic live in `map-layout.ts` too, so what stands here is the interaction: a wheel —
 * or two fingers pinched — zooms, a drag pans, a press on a card moves the focus, and a press on the
 * card already in focus goes to that card's session. The lens control at the field's top-left corner
 * switches the base lens and picks one line to read whole, and a card's line tag picks its line.
 *
 * Nothing here computes a reading: a rank, a lit set and a gate word are all read from the model and
 * from `map-layout.ts`. This file holds the one thing left — which card the reader opened, and what
 * the lens control has open.
 */
import * as React from 'react'
import type { NodeReading, ProjectReading } from '../model/index.ts'
import { bucketOf, ownersOf } from '../model/index.ts'
import { useT } from './locale.ts'
import type { Translate } from './locale.ts'
import {
  CAP,
  CARD_W,
  CARD_H,
  LENS_BASES,
  emphasisOf,
  fitView,
  focusView,
  lensNodesOf,
  lensRowsOf,
  lodOf,
  panView,
  place,
  rankedOf,
  rubberView,
  wirePath,
  zoomAt,
  type LensBase,
  type Size,
  type View,
} from './map-layout.ts'
import { BucketMark, runningTitle, StrandedMark } from './marks.tsx'
import { nodeHover, nodeName } from './nodes.ts'
import type { JumpTarget } from './spark-jump.ts'
import { gateWord, momentTitle, sourceWord, stampOf } from './words.ts'

/** The ruler used when the viewport cannot be measured: a hidden pane measures 0, and a reading never comes out as 0. */
const FALLBACK: Size = { w: 1280, h: 720 }

/** How long the page takes to come back from the rubber: quick enough to read as a snap. */
const SETTLE_MS = 240

/** How far a press may wander before it reads as a drag: under this it is still a press. */
const PAN_SLOP = 4

/**
 * The layers the drawing hosts for the reader's own use: the tool rail, the lens control, and an
 * open lens list whose rows are a list to scroll. A wheel, a press or a finger landing on one of
 * them belongs to that layer, not to the page under it — the list scrolls its rows and the camera
 * stays where it was.
 */
const OWN_LAYER = '.superworker-tools, .superworker-lens'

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

/**
 * The drawing itself, without the frame it stands in: the pane shell, the band and the switch
 * between the drawings are the pane's (`board.tsx`).
 * @param props - Whether this drawing is the one on screen (a hidden pane measures nothing, and a
 *   drawing measured at zero puts its whole canvas at the origin), whether it is mounted but behind
 *   another drawing, the reading, where a card's press goes, the stranded claims, the refresh, the
 *   base lens the page stands on with no line picked, the picked line the drawing is filtered to,
 *   the two hands the lens control answers through — setting the base lens, picking or dropping a
 *   line — the line a transient spotlight is on, the spotlight's own hand, and the jump another pane
 *   asked for.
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
  /* Whether the lens control's list stands open. One at a time and never remembered: it is a pick,
   * not a place — the reader opens it, answers, and it is gone. */
  const [lensOpen, setLensOpen] = React.useState(false)

  const scope = props.scope
  /* The drawn cells: the lens answers once, in `map-layout.ts` — a picked line's own cells, the
   * record whole, or the recent work — so the drawing and the lens control's rows are projections of
   * one answer and never two readings. */
  const drawn = React.useMemo(
    () => (props.project === null ? [] : lensNodesOf(props.project, props.lens, scope)),
    [props.project, props.lens, scope],
  )
  const edges = props.project?.graph.edges ?? []
  const head = React.useMemo(() => rankedOf(drawn)[0]?.id ?? null, [drawn])
  /* The lens list's rows: the work's lines first, in the record's own order, then the delivered ones,
   * newest delivery first — the same order the page's own reading puts them in. */
  const lensRows = React.useMemo(() => (props.project === null ? [] : lensRowsOf(props.project)), [props.project])
  /* What the pill says: the picked line's own name, or the base lens' word. */
  const focusLine = scope === null || props.project === null
    ? null
    : (props.project.cycles.find((cycle) => cycle.id === scope) ?? null)
  const lensWord = props.lens === 'recent' ? t('map.lens.recent') : t('map.lens.all')
  const lensLabel = focusLine === null ? lensWord : (focusLine.title ?? focusLine.id)

  /* The lens list closes when the reader answers it from the keyboard anywhere else: the open state
   * is a pointing hand's, and a travel key is not that hand. */
  React.useEffect(() => {
    if (!lensOpen) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setLensOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lensOpen])

  /* And it closes on a press anywhere outside itself — the canvas, the tool rail, the top bar,
   * another pane — the same outside press the top bar's own popup answers to. A press inside the
   * lens is the list's own (a row's pick, the pill's toggle) and stands: closing the list under a
   * row's pointerdown would unmount the row before its click could land, so a real mouse could
   * pick no line at all. */
  React.useEffect(() => {
    if (!lensOpen) return undefined
    const away = (event: Event): void => {
      const element = event.target as Element | null
      if (element !== null && typeof element.closest === 'function' && element.closest('.superworker-lens') !== null) return
      setLensOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [lensOpen])

  /* The focus follows the drawing and the record: a card that is no longer drawn hands the focus to
   * the first card of what is left, and a line the reader picked — in the lens, on a card's tag, or
   * by a jump — moves it there and stands the camera on it. A refresh that still holds the focused
   * card leaves the camera exactly where the reader put it. */
  const drawnScope = React.useRef<string | null>(scope)
  React.useLayoutEffect(() => {
    const moved = drawnScope.current !== scope
    drawnScope.current = scope
    if (moved) {
      setFocusId(head)
      setMode('focus')
      return
    }
    if (focusId !== null && drawn.some((node) => node.id === focusId)) return
    setFocusId(head)
  }, [scope, drawn, focusId, head])

  /* The jump's cell ask: the same hand a press on a card is — the camera stands on that cell and
   * its ring is owed. Declared after the scope hand above, so when one press moves both (a cell
   * with its line's scope), the cell's ask is the one that stands. Keyed on the press alone: the
   * reader's own moves afterwards — a new scope, a drag — are never read back over. A cell the
   * drawing does not hold is read where it stands: 「近期」 spends the page on the work that
   * delivered, so a delivered cell no line owns stands only on 「全部」, and the ask takes the
   * page there rather than pointing at a card that is not drawn (the pane's own jump fold already
   * seats such a cell on the whole workspace). */
  React.useLayoutEffect(() => {
    const asked = props.focusJump
    if (asked === null || asked.kind !== 'node') return
    setFocusId(asked.id)
    setMode('focus')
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
              {edges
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
                  onPickCycle={props.onFocusCycle}
                  pointerDown={pointerDown}
                  dead={props.stranded[node.id] ?? null}
                  onPress={() => press(node)}
                />
              )
            })}
          </div>
        </div>

        <LensControl
          label={lensLabel}
          open={lensOpen}
          onToggle={() => setLensOpen((open) => !open)}
          lens={props.lens}
          scope={scope}
          rows={lensRows}
          onLens={(base) => {
            props.onLens(base)
            setLensOpen(false)
          }}
          onPickCycle={(cycleId) => {
            props.onFocusCycle(cycleId)
            setLensOpen(false)
          }}
          onClear={() => {
            props.onFocusCycle(null)
          }}
        />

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
  /** Pick a line to read whole — the line tag's second hand, the lens list's own answer. */
  readonly onPickCycle: (cycleId: string | null) => void
  /** Whether the field's last gesture was a pointer press: the fallback mark where the engine
   * cannot say `:focus-visible`, and the press's own claim when it takes the pointing back. */
  readonly pointerDown: React.MutableRefObject<boolean>
  /** The line this card's stranded claim belongs to, when the round is out with nothing moving it. */
  readonly dead: string | null
  readonly onPress: () => void
}): React.ReactElement {
  const { node, t } = props
  const target = props.go === null ? null : props.go.targetOf(node)
  /* The card's hover: the cell's name whole (the card may print a shortened one), then the exact time
   * the cell speaks of — the precise clock the face's relative age leaves out. The accessible name
   * stays the name alone: the clock is a reading the hover carries, not part of what this card is. */
  const name = nodeHover(node)
  const hover = [name, momentTitle(t, node, props.at)].filter((one) => one.length > 0).join(' · ')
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
      aria-label={t('map.card.aria', { node: name })}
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
            the spotlight on the line it names first, and leaving it takes the spotlight off, and a
            press on it picks that line — the same answer the lens list's row gives, so both roads
            land the page in one place. The keyboard's hand is the card itself — a button may hold no
            focusable descendant, and the tag has no act of its own to answer for — but only its
            travel holds the spotlight: a pointer's press lands a focus on the card just the same,
            and reading that as the keyboard's would lock the drawing into a line's spotlight on
            every click. The travel is told by the engine where the engine can say it
            (`:focus-visible`); where it cannot, by the field's own mark — a press anywhere claims
            the next focus for the pointer, and a travel key passing the map gives the claim back.
            A press still hands the pointing back, so the pressed card answers with its own reading
            rather than a line's. The source word beside it answers to no such hand — it is a
            reading, not a control. Under one scope the control beside the drawing has already said
            which line every card on it belongs to, so the tag would be the same word on every card
            and is left off. */}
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
            onClick={(event) => {
              /* The press is taken whole — the tag picks the line, and the card's own press (come
               * look at this cell, then go to its session) does not fire under it. */
              event.stopPropagation()
              props.onPickCycle(owners[0] ?? null)
            }}
          >
            {owners.join('·')}
          </span>
        ) : null}
        {/* The cell's source, when a plugin laid it down: the same quiet word the list's row wears,
            in the same slot's family. The meta row is the full tier's reading — the dot and mid
            tiers hide the whole row, so the tag rides their existing rules and no card grows. */}
        {node.insertedBy === undefined ? null : <span className="superworker-mtag">{sourceWord(t, node.insertedBy)}</span>}
        {/* The gate's word sits loud where the gate stands. A checkpoint the line has not reached
            yet (`checkpointAhead`: the model's judgment, not re-made here) says its one word in the
            same slot, quiet — a promise, not a wait. The time reading is how long ago the moment
            this card speaks of happened, and which transition it was: the model's own pair, said by
            `stampOf` — the same answer the list's rows print, verbatim. */}
        {node.gate !== null
          ? <span className="superworker-gate">{gateWord(t, node.gate)}</span>
          : node.checkpointAhead ? <span className="superworker-gate is-quiet">{t('gate.checkpoint')}</span> : null}
        <span className="superworker-mtime superworker-num">{moment === null ? '' : stampOf(t, node, props.at)}</span>
      </span>
    </button>
  )
}

/**
 * The lens control, at the field's own top-left corner: the pill that names where the page stands,
 * and the list it opens — the two base lenses, then the lines. The pill's word answers to a press;
 * the × beside a picked line's name hands the page back to the base lens. It is a control of the
 * field's, so a wheel, a press or a finger on it never pans or zooms the page under it.
 */
function LensControl(props: {
  /** What the pill says: the base lens' word, or the picked line's own name. */
  readonly label: string
  readonly open: boolean
  readonly onToggle: () => void
  readonly lens: LensBase
  /** The line the drawing is filtered to, or `null` under the base lens. */
  readonly scope: string | null
  /** The lines to pick from: the work's first, the delivered newest-first, each with its cell count. */
  readonly rows: readonly {
    readonly cycle: { readonly id: string; readonly title?: string; readonly state: string }
    readonly count: number
  }[]
  /** Set the base lens; the pane persists it and takes any picked line off. */
  readonly onLens: (lens: LensBase) => void
  /** Pick a line to read whole; the list closes with the pick. */
  readonly onPickCycle: (cycleId: string) => void
  /** Drop the picked line and stand the page back on the base lens. */
  readonly onClear: () => void
}): React.ReactElement {
  const t = useT()
  return (
    <div className="superworker-lens">
      <button
        type="button"
        className="superworker-lens-pill"
        id="map-lens"
        aria-expanded={props.open}
        aria-label={t('map.lens.pill.aria')}
        onClick={props.onToggle}
      >
        {/* The caret is the menu trigger's own mark everywhere on this panel: the pill opens a list
            under itself, so it wears the same one rather than a second drawing for the same act. */}
        <svg className="superworker-lens-caret" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2.2 3.6 5 6.4l2.8-2.8" />
        </svg>
        <span className="superworker-lens-label">{props.label}</span>
        {/* The clear is a pointer's control on the pill's own face — a span, not a button: a button
            may hold no focusable descendant, and the keyboard's way back is the list's lens words.
            The press is taken whole: a clear must not also open the list. */}
        {props.scope === null ? null : (
          <span
            className="superworker-lens-clear"
            title={t('map.lens.clear.title')}
            onClick={(event) => {
              event.stopPropagation()
              props.onClear()
            }}
          >
            <svg viewBox="0 0 10 10" aria-hidden="true">
              <path d="M2.6 2.6l4.8 4.8M7.4 2.6 2.6 7.4" />
            </svg>
          </span>
        )}
      </button>
      {props.open ? (
        <div className="superworker-lens-pop" role="region" aria-label={t('map.lens.pop.aria')}>
          <div className="superworker-seg" role="group" aria-label={t('map.lens.modes.aria')}>
            {LENS_BASES.map((base) => (
              <button
                key={base}
                type="button"
                className="superworker-segbtn"
                aria-pressed={props.scope === null && props.lens === base}
                onClick={() => props.onLens(base)}
              >
                {base === 'recent' ? t('map.lens.recent') : t('map.lens.all')}
              </button>
            ))}
          </div>
          {props.rows.length === 0 ? null : (
            <React.Fragment>
              <div className="superworker-lens-sep" />
              <div className="superworker-lens-list">
                {props.rows.map((row) => {
                  const live = row.cycle.state !== 'archived'
                  return (
                    <button
                      key={row.cycle.id}
                      type="button"
                      className="superworker-lens-item"
                      data-cycle={row.cycle.id}
                      aria-pressed={props.scope === row.cycle.id}
                      onClick={() => props.onPickCycle(row.cycle.id)}
                    >
                      <span className="superworker-lens-name">
                        {live ? <BucketMark bucket="run" title={t('state.running')} /> : null}
                        <span className="superworker-lens-title">{row.cycle.title ?? row.cycle.id}</span>
                      </span>
                      <b className="superworker-num">{String(row.count)}</b>
                    </button>
                  )
                })}
              </div>
            </React.Fragment>
          )}
        </div>
      ) : null}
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