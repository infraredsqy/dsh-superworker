import * as React from 'react'
import type { DeliveryReading, GraphEdge, NodeReading, RelayFaultReading } from '../../../model/index.ts'
import { wirePathThrough, wireStateOf, type Emphasis, type Placement } from '../map-layout.ts'

/** One drawn wire: its class, its path, and whether its far end is in hand. */
interface WireMark {
  readonly key: string
  readonly className: string
  readonly from: string
  readonly to: string
  readonly live: boolean
  readonly d: string
}

/** The glint on a live wire: the wire's path, the mask that clips to it, and the flow's phase. */
interface Glint {
  readonly key: string
  readonly track: string
  readonly d: string
  readonly radius: number
  readonly phase: number
}

/**
 * The wires and the flowing glints under the cards, read off the placement: each wire says what
 * its far end is doing, and a glint rides only a wire whose far end is already in hand.
 */
export function MapWires(props: {
  readonly edges: readonly GraphEdge[]
  readonly readingById: ReadonlyMap<string, NodeReading>
  readonly placement: Placement
  readonly emphasis: Emphasis
  readonly delivered: boolean
  readonly delivery: DeliveryReading | null
  readonly relayFaults?: Readonly<Record<string, RelayFaultReading>> | undefined
  readonly interruptedNodes: ReadonlySet<string>
  readonly flow: boolean
  readonly nodeOrder: ReadonlyMap<string, number>
}): React.ReactElement {
  const { placement, emphasis, delivered, delivery } = props
  /* The drawn wires, each saying what its far end is doing: a running target in the running ink,
   * an unstarted one in the promised dash, and — by the classifier's own order — never both. */
  const wires: WireMark[] = props.edges
    .filter((edge) => placement.pos[edge.from] !== undefined && placement.pos[edge.to] !== undefined)
    .map((edge) => {
      const target = props.readingById.get(edge.to)
      const state = target === undefined || props.interruptedNodes.has(edge.to)
        ? null : wireStateOf(target, props.relayFaults?.[edge.to] !== undefined)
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
  const glints: Glint[] = props.flow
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
            phase: -((props.nodeOrder.get(wire.to) ?? 0) * 1.3 + 0.7),
          }
        })
    : []

  return (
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
  )
}
