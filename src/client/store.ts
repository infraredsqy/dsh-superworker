/**
 * The one external-store skeleton the panel's ports stand on: a subscriber set, a snapshot that only
 * changes identity when it truly changed, a notification that carries one subscriber's throw no
 * further, and the count of who is watching right now.
 *
 * Three ports need exactly this (the preferences, the language, and the workspace list's forwarding)
 * and each of them only differs in what it derives from its upstream. Writing the skeleton once is
 * what keeps "subscribe, put, notify" from being three slightly different behaviours: a listener
 * that throws must not silence the next one in any of them, and `useSyncExternalStore` redraws
 * forever if any of them fabricates a fresh snapshot on every read.
 *
 * This is a skeleton, not a policy: when two readings say the same thing is the caller's judgment,
 * handed in as `same`.
 */

/** One store's face: what a component reads and subscribes to, plus the one move its port owns. */
export interface Store<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
  /** Replace the snapshot and tell everyone standing, but only when `same` says it truly changed. */
  put(next: T): void
  /** How many subscribers stand now: an upstream join is only worth taking while someone watches. */
  readonly watching: number
}

/**
 * Build one store.
 * @param initial - The reading before anything attached.
 * @param same - Whether two snapshots say the same thing; `Object.is` when absent.
 */
export function createStore<T>(initial: T, same: (left: T, right: T) => boolean = Object.is): Store<T> {
  const listeners = new Set<() => void>()
  let snapshot = initial
  /** Whether a deferred announce is already queued, so a burst of puts wakes everyone exactly once. */
  let scheduled = false

  const announce = (): void => {
    /* The kick lands on a microtask, never synchronously inside the caller's frame. A listener is
     * React's useSyncExternalStore, and a forced re-render issued while React is already rendering
     * is the road to the replayed-render hook walk (#310/#311): the settings page's blank section
     * with the panel mounted traced back to exactly this. One queued kick per burst; a listener
     * that joins late reads the latest snapshot whenever its re-render lands, so nothing is lost. */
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

/**
 * A map without one key: the one move the panel's transient maps make — a flight that has played, a
 * row count that is no longer held. A map that never held the key comes back as it stands, so nothing
 * redraws for a drop that was already true.
 */
export function withoutKey<K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> {
  if (!map.has(key)) return map
  const next = new Map(map)
  next.delete(key)
  return next
}

/**
 * Whether two lists hold the same entries in the same order: the bail-out that keeps a beat which
 * changed nothing from asking for a redraw, and the one comparison every list the panel remembers or
 * forwards is judged by.
 *
 * @param same - How one pair of entries is compared; `Object.is` by default, so a list of freshly
 *   built objects judges equal only when the caller says which of their fields are the list's own.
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
 * The one rebind skeleton the attachable ports run: a held disposer, a detach that drops the
 * references and swallows a disposer that throws, and a subscribe probe that falls back to no
 * upstream. The preferences port and the language port each attach an upstream they do not own —
 * the settings form, DSH's locale service — and this is the shape both share, written once, so
 * changing it cannot be forgotten in the other place.
 */
export interface UpstreamBinding {
  /** Drop the held disposer — running it once, swallowing a throw — and clear the port's references on the way. */
  detach(clear?: () => void): void
  /** Try the next subscription: the disposer it returns is held; a throw, a `null`, or a non-function means no upstream. */
  bind(attempt: () => (() => void) | null | undefined): void
}

/** Build one binding. Each port keeps its own: the held disposer is theirs alone. */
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
