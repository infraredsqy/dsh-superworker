/**
 * The serial-chain idiom, spelled once for this half's three queues (the
 * opener's per-workspace line in `dsh-adapter.ts`, the relay's process-wide
 * dispatch chain in `relay.ts`, and the inbound door's start/stop chain in
 * `inbound-door.ts`): each call is appended to the tail of the one before it —
 * `ahead.then(step, step)`, the step runs whatever the call in front answered —
 * and what the chain remembers is the settled promise, so a refusal in front
 * never poisons the line for the next call. The factory answers the chain's
 * one entry verb; the caller owns the chain's scope (one module-level line, or
 * one seat of a keyed table).
 */

/** One serial chain: each call runs after the one before it, whatever it answered. */
export function chainOf(): <T>(step: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(step: () => Promise<T>): Promise<T> => {
    const mine = tail.then(step, step)
    tail = mine.then(() => undefined, () => undefined)
    return mine
  }
}
