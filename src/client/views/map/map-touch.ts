import * as React from 'react'
import type { NodeReading } from '../../../model/index.ts'
import { panView, zoomAt, type Placement, type Size, type View } from '../map-layout.ts'
import { onOwnLayer, type Mode } from './map-shared.ts'

/** Where a pan began and where the camera stood then: one press on the field in flight. */
export interface PanState {
  x: number
  y: number
  tx: number
  ty: number
  moved: boolean
  captured: boolean
}

/** The two fingers a pinch belongs to, and where the camera and the fingers stood when it began. */
export interface Pinch {
  a: number
  b: number
  dist: number
  mid: { x: number; y: number }
  s: number
  tx: number
  ty: number
  moved: boolean
}

/** What the touch road needs from the drawing: its field, its gesture refs, and its camera hands. */
export interface MapTouch {
  readonly field: { readonly current: HTMLDivElement | null }
  readonly view: { readonly current: View }
  readonly touchId: { current: number | null }
  readonly pinch: { current: Pinch | null }
  readonly panning: { current: PanState | null }
  readonly dragged: { current: boolean }
  readonly answered: { current: boolean }
  readonly setGrabbing: (grabbing: boolean) => void
  readonly setMode: (mode: Mode) => void
  readonly size: Size
  readonly placement: Placement
  readonly stopSettle: () => void
  readonly commit: (next: View) => void
  readonly beginPan: (x: number, y: number) => void
  readonly dragPan: (x: number, y: number) => void
  readonly endPan: () => void
  readonly cardUnder: (target: EventTarget | null) => NodeReading | null
  readonly beginHold: (node: NodeReading, x: number, y: number) => void
  readonly moveHold: (x: number, y: number) => void
  readonly endHold: () => void
}

/** The finger's own road over the field: the touch pan and pinch listeners, on the drawing's refs. */
export function useMapTouch(input: MapTouch): void {
  const {
    field,
    view,
    touchId,
    pinch,
    panning,
    dragged,
    answered,
    setGrabbing,
    setMode,
    size,
    placement,
    stopSettle,
    commit,
    beginPan,
    dragPan,
    endPan,
    cardUnder,
    beginHold,
    moveHold,
    endHold,
  } = input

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
}
