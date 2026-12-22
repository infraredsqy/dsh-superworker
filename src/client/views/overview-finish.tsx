/**
 * The "just finished and unseen" celebration: one full-width victory band in the flow skin, or one
 * small dialog in the plain one, laid over the stage while the completion's reminder still stands.
 *
 * The overlay is a drawing, not a record: it is driven by the celebration judgment upstream
 * (`seams/session-status.ts` — the host's reminder with the dedupe ledger behind it), and the
 * panel mounts it only while that judgment says celebrate. Both of its moves mean "this
 * completion is read": `知道了` (and Escape) files the memory — and clears the host's unread dot
 * when the host can — while `查看结果` files it and opens the finished line's result. What the
 * buttons then do is the panel shell's business; this layer only draws and reports.
 *
 * The flow skin's burst is finite by construction: a bounded set of particles, each with a bounded
 * delay and life, drawn by a loop that ends on its own deadline ({@link BURST_TOTAL}) — a
 * celebration that cannot clean up after itself would hang a rAF over the page forever. Under
 * `prefers-reduced-motion`, or on the plain skin, none of it is drawn: the band stands complete
 * and still, never a frame frozen mid-flight.
 */
import * as React from 'react'
import { BURST_TOTAL, burstAt, burstPlan } from './overview-finish-burst.ts'

/* ---- the drawing ----------------------------------------------------------- */

/** The flow skin's circuit wings: the same traces the tile mark's wings read, at the band's sides. */
function Circuit(props: { readonly side: 'left' | 'right' }): React.ReactElement {
  const routes = [
    'M0 25H90L111 46H188L203 61H229',
    'M0 56H76L100 80H205L225 100H278',
    'M0 100H181',
    'M0 109H89L115 135H204',
    'M0 172H64L87 149H156L179 172H212',
    'M0 87H69L93 111H148L171 88H198',
    'M0 181H79L92 168H124',
  ]
  const sparks: readonly [number, number][] = [[229, 61], [278, 100], [181, 100], [204, 135], [212, 172], [198, 88], [124, 168]]
  return (
    <svg
      className={`superworker-ofin-circuit is-${props.side}`}
      viewBox="0 0 300 200"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      {routes.map((d) => (
        <React.Fragment key={d}>
          <path className="superworker-ofin-trace-base" d={d} />
          <path className="superworker-ofin-trace" d={d} pathLength={1} />
        </React.Fragment>
      ))}
      {sparks.map(([x, y]) => (
        <rect className="superworker-ofin-spark" key={`${x}:${y}`} width="5" height="5" x={x - 2.5} y={y - 2.5} />
      ))}
    </svg>
  )
}

/** The completion emblem: the line's diamond, checked. */
function Emblem(): React.ReactElement {
  return (
    <svg className="superworker-ofin-emblem" viewBox="0 0 108 58" fill="none" aria-hidden="true">
      <path d="M54 1 82 29 54 57 26 29Z" className="superworker-ofin-emblem-edge" />
      <path d="M54 6 77 29 54 52 31 29Z" className="superworker-ofin-emblem-face" />
      <path d="m44.5 29 6.5 6.5 12.5-13" className="superworker-ofin-emblem-tick" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.6" pathLength={1} />
      <path d="M20 7Q20 15 27 15Q20 15 20 23Q20 15 13 15Q20 15 20 7M91 29Q91 39 100 39Q91 39 91 49Q91 39 82 39Q91 39 91 29" className="superworker-ofin-emblem-spark" />
      <path d="M8 34h3v3H8zm17 11h4v4h-4zM83 9h4v4h-4zm15 13h2v2h-2z" className="superworker-ofin-emblem-spark" />
    </svg>
  )
}

/** The plain skin's completion mark: the check, as a bare line glyph. */
function PlainMark(): React.ReactElement {
  return (
    <svg className="superworker-ofin-mark" viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.8 2.8 5.4-5.6" />
    </svg>
  )
}

/** Whether this reader asked for stillness; `false` when the browser cannot say (the overlay then draws, and the sheet's own reduced-motion rule stills it). */
function prefersStill(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/**
 * The celebration itself. The flow skin draws the full-width band — emblem, circuit wings, the one
 * finite burst — and the plain skin a small dialog without a single decoration. Escape, and a press
 * on the backdrop outside the band, are `知道了`.
 */
export function OverviewFinish(props: {
  /** The plain skin: a small dialog instead of the band, and no burst at all. */
  readonly plain: boolean
  readonly title: string
  readonly detail: string
  readonly ackLabel: string
  readonly viewLabel: string
  readonly onAcknowledge: () => void
  readonly onView: () => void
}): React.ReactElement {
  const titleId = React.useId()
  const descId = React.useId()
  const ackRef = React.useRef<HTMLButtonElement | null>(null)
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const plain = props.plain

  /* Escape is 知道了: the same road every masked surface here rides, registered only while the
   * celebration stands. */
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      props.onAcknowledge()
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey) }
  }, [props.onAcknowledge])

  /* The band greets the keyboard on its own primary control, so Escape's meaning is anchored. */
  React.useEffect(() => {
    ackRef.current?.focus({ preventScroll: true })
  }, [])

  /* The burst: planned once from the host's measured stage, drawn by a loop with a deadline. No
   * canvas context, no stillness, or the plain skin — the celebration stands without it. */
  React.useEffect(() => {
    const host = hostRef.current
    if (host === null || plain || prefersStill()) return undefined
    const canvas = host.querySelector<HTMLCanvasElement>('.superworker-ofin-canvas')
    if (canvas === null || typeof canvas.getContext !== 'function') return undefined
    const ctx = canvas.getContext('2d')
    if (ctx === null) return undefined
    const box = host.getBoundingClientRect()
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const width = Math.max(1, box.width)
    const height = Math.max(1, box.height)
    canvas.width = width * ratio
    canvas.height = height * ratio
    ctx.scale(ratio, ratio)
    /* The one tint the burst wears: read off a real property's used value, never off a custom
     * property's token stream — a var() chain that has not been substituted is no colour at all. */
    const probe = host.querySelector('.superworker-ofin-tint')
    const tint = probe !== null ? getComputedStyle(probe).color : ''
    if (tint.length === 0) return undefined
    const parts = burstPlan(width, height)
    const started = performance.now()
    let raf = 0
    const draw = (now: number): void => {
      const age = now - started
      ctx.clearRect(0, 0, width, height)
      for (const spot of burstAt(parts, age, width, height)) {
        const part = spot.part
        ctx.save()
        ctx.translate(spot.x, spot.y)
        ctx.globalAlpha = Math.min(1, Math.max(0, spot.alpha)) * (part.kind === 1 ? 0.6 : 1)
        ctx.fillStyle = tint
        const s = part.size
        if (part.kind === 0) {
          ctx.fillRect(-s * 1.5, -0.7, s * 3, 1.4)
          ctx.fillRect(-0.7, -s * 1.5, 1.4, s * 3)
        } else if (part.kind === 1) {
          ctx.fillRect(0, 0, -part.sign * s * (1 + 6 * (1 - Math.min(1, age / BURST_TOTAL)) ** 5), 1.5)
        } else {
          ctx.rotate(spot.spin)
          ctx.fillRect(-s / 2, -s / 2, s, s)
        }
        ctx.restore()
      }
      if (age < BURST_TOTAL) raf = requestAnimationFrame(draw)
      else ctx.clearRect(0, 0, width, height)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [plain])

  const band = (
    <section
      className={`superworker-ofin-band${plain ? ' is-plain' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
    >
      <span className="superworker-ofin-grid" aria-hidden="true" />
      {!plain ? <Circuit side="left" /> : null}
      {!plain ? <Circuit side="right" /> : null}
      {!plain ? <i className="superworker-ofin-tint" aria-hidden="true" /> : null}
      <div className="superworker-ofin-copy">
        {plain ? <PlainMark /> : <Emblem />}
        <h2 className="superworker-ofin-title" id={titleId}>{props.title}</h2>
        <p className="superworker-ofin-desc" id={descId}>{props.detail}</p>
        <div className="superworker-ofin-acts">
          <button type="button" className="superworker-btn superworker-ofin-ack" ref={ackRef} onClick={props.onAcknowledge}>
            {props.ackLabel}
          </button>
          <button
            type="button"
            className="superworker-btn is-primary superworker-ofin-view"
            onClick={props.onView}
          >
            <span>{props.viewLabel}</span>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M2 8h12m-5-5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>
      {!plain ? <canvas className="superworker-ofin-canvas" aria-hidden="true" /> : null}
    </section>
  )

  return (
    <div
      ref={hostRef}
      className={`superworker-ofinish${plain ? ' is-plain' : ''}`}
      onClick={(event) => {
        /* The backdrop is the dismissal too — a press beside the band is a press on 知道了, the
         * same turn the prototype reads it as. A press inside the band is the band's own. */
        if (event.target === event.currentTarget) props.onAcknowledge()
      }}
    >
      {band}
    </div>
  )
}
