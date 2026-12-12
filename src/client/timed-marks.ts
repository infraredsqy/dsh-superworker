/**
 * The one timed-mark registry the overview's motion stations share: "lit, and shed N milliseconds
 * later", written once. A station declares which ids stand marked and for how long; this owns the
 * timers, the shed, and the unmount cleanup no station writes itself, so a new station cannot
 * forget it.
 *
 * Expiry answers `onExpire` — the one consequence that is the station's own (the room closing up
 * as a fold ends, a flight aim dying with its entrance) — after the mark is shed, in the same
 * breath: the render that reads the shed mark is the render that carries the consequence.
 */
import * as React from 'react'

interface Wait {
  readonly until: number
  readonly timer: ReturnType<typeof setTimeout>
}

export interface TimedMarks {
  /** The ids standing marked by `hold`; a `holdUntil` mark lives in the station's own refs. */
  readonly held: ReadonlySet<string>
  /** Mark each id for `span` milliseconds; a mark already standing stands on and its span restarts — a beat landing between two arrivals cannot blink the newest row's mark away. */
  hold(ids: Iterable<string>, span: number): void
  /** Arm each id until the moment `untilOf` names; a re-arm naming the waited-on moment idles, so a redraw under the mark cannot spend the span twice. */
  holdUntil(ids: Iterable<string>, untilOf: (id: string) => number): void
  /** Take marks back before their span has run; nothing that waits on expiry fires. */
  shed(ids: Iterable<string>): void
  end(): void
}

/**
 * One registry per station shape. Stations that read their marks while drawing take the state face
 * (`hold`); stations whose marks live in their own refs take the timer-only face (`holdUntil`,
 * with the expiry redraw this keeps bumping).
 */
export function useTimedMarks(onExpire?: (id: string) => void): TimedMarks {
  const [held, setHeld] = React.useState<ReadonlySet<string>>(() => new Set<string>())
  /* Expiry must reach the draw even when the station reads no state here: the shed itself is what
   * asks for the redraw, since the mark's standing is not always readable off `held`. */
  const [, shedPass] = React.useState(0)
  const waits = React.useRef<Map<string, Wait>>(new Map())
  const expire = React.useRef(onExpire)
  expire.current = onExpire

  /* The one cleanup the stations no longer write: every timer this registry armed dies with the pane. */
  React.useEffect(
    () => () => {
      for (const wait of waits.current.values()) clearTimeout(wait.timer)
      waits.current.clear()
    },
    [],
  )

  const arm = (id: string, until: number): void => {
    const wait = waits.current.get(id)
    if (wait !== undefined && wait.until === until) return
    if (wait !== undefined) clearTimeout(wait.timer)
    const timer = setTimeout(() => {
      waits.current.delete(id)
      setHeld((marked) => {
        if (!marked.has(id)) return marked
        const next = new Set(marked)
        next.delete(id)
        return next
      })
      shedPass((pass) => pass + 1)
      expire.current?.(id)
    }, Math.max(0, until - Date.now()))
    waits.current.set(id, { until, timer })
  }

  const hold = (ids: Iterable<string>, span: number): void => {
    const at = Date.now()
    const marked: string[] = []
    for (const id of ids) marked.push(id)
    for (const id of marked) arm(id, at + span)
    setHeld((standing) => {
      const next = new Set(standing)
      for (const id of marked) if (!standing.has(id)) next.add(id)
      return next.size === standing.size ? standing : next
    })
  }

  const holdUntil = (ids: Iterable<string>, untilOf: (id: string) => number): void => {
    for (const id of ids) arm(id, untilOf(id))
  }

  const shed = (ids: Iterable<string>): void => {
    const taken = new Set(ids)
    for (const id of taken) {
      const wait = waits.current.get(id)
      if (wait === undefined) continue
      clearTimeout(wait.timer)
      waits.current.delete(id)
    }
    setHeld((standing) => {
      const kept = [...standing].filter((id) => !taken.has(id))
      return kept.length === standing.size ? standing : new Set(kept)
    })
  }

  const end = (): void => {
    for (const wait of waits.current.values()) clearTimeout(wait.timer)
    waits.current.clear()
    setHeld((standing) => (standing.size === 0 ? standing : new Set<string>()))
  }

  return { held, hold, holdUntil, shed, end }
}
