/**
 * The one external-store skeleton the panel's ports stand on: a subscriber set, a snapshot whose
 * identity only changes when it truly changed, and a notification where one subscriber's throw
 * never silences the next. Three ports need exactly this and differ only in what they derive;
 * `useSyncExternalStore` redraws forever if any of them fabricates a fresh snapshot on every read.
 * Judging when two readings say the same thing stays the caller's judgment, handed in as `same`.
 */

export interface Store<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
  put(next: T): void
  /** An upstream join is only worth taking while someone watches. */
  readonly watching: number
}

export function createStore<T>(initial: T, same: (left: T, right: T) => boolean = Object.is): Store<T> {
  const listeners = new Set<() => void>()
  let snapshot = initial
  /** Whether a deferred announce is already queued, so a burst of puts wakes everyone exactly once. */
  let scheduled = false

  const announce = (): void => {
    /* The kick lands on a microtask, never synchronously in the caller's frame: a forced re-render
     * issued while React is already rendering replays the hook walk (#310/#311). One kick per
     * burst; a listener that joins late reads the latest snapshot whenever its re-render lands. */
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch (error) {
          /* One subscriber failing must not take the others down with it. */
        }
      }
    })
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    put(next) {
      if (same(snapshot, next)) return
      snapshot = next
      announce()
    },
    get watching() {
      return listeners.size
    },
  }
}

/** Drop one key; a map that never held it comes back untouched, so nothing redraws for an already-true drop. */
export function withoutKey<K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> {
  if (!map.has(key)) return map
  const next = new Map(map)
  next.delete(key)
  return next
}

/**
 * The bail-out that keeps a beat which changed nothing from asking for a redraw: the one comparison
 * every list the panel remembers or forwards is judged by. `same` exists for lists of freshly built
 * objects, which judge equal only when the caller says which of their fields are the list's own.
 */
export function sameList<T>(
  left: readonly T[],
  right: readonly T[],
  same: (one: T, other: T) => boolean = Object.is,
): boolean {
  if (left === right) return true
  if (left.length !== right.length) return false
  for (let at = 0; at < left.length; at += 1) {
    const one = left[at] as T
    const other = right[at] as T
    if (!same(one, other)) return false
  }
  return true
}

/**
 * The one rebind skeleton the attachable ports run: a held disposer, a detach that swallows a
 * disposer that throws, and a subscribe probe that falls back to no upstream. The preferences and
 * language ports share it, written once, so changing the shape cannot be forgotten in the other place.
 */
export interface UpstreamBinding {
  detach(clear?: () => void): void
  bind(attempt: () => (() => void) | null | undefined): void
}

/** One binding per port: the held disposer is state each port owns alone. */
export function upstreamBinding(): UpstreamBinding {
  let off: (() => void) | null = null
  return {
    detach(clear) {
      const held = off
      off = null
      clear?.()
      if (held === null) return
      try {
        held()
      } catch {
        /* If it cannot be detached, let it go: the port has already fallen back to its own reading. */
      }
    },
    bind(attempt) {
      try {
        const held = attempt()
        off = typeof held === 'function' ? held : null
      } catch {
        /* A subscribe that throws leaves the port with no upstream: the port's own reading carries it. */
      }
    },
  }
}
