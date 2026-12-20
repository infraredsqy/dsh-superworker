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
     * issued while React is already rendering replays the hook walk. One kick per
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

/** The adopt/subscribe-count half every late-service forwarder shares (see {@link forwardLateService}). */
export interface LateService<F> {
  /** The service in hand; `undefined` until one has been adopted. */
  face(): F | undefined
  /** Hand it the service (or a replacement): the previous upstream join comes down, a watched one goes back up, and one sync goes out either way. */
  adopt(found: F | undefined): void
  /** The first subscriber's move: join the upstream and tell the reader what it holds right now. */
  joined(): void
  /** The last detach's move: take the upstream join down, so this layer holds no hanging subscription. */
  left(): void
}

/**
 * The one late-service forwarding skeleton: a service some deployments stand up only after this
 * layer is already running. The forwarder adopts the service once (or whenever it arrives), keeps
 * its unsubscribe hanging, joins the upstream only while somebody watches — the first subscriber
 * attaches it, the last detach takes it down — and until then serves its own stable empty reading,
 * then one sync so the readers re-read. The workspace list's and the session windows' forwards
 * were the same forty lines written twice; each now states only its probe, its wait, and what one
 * sync means.
 */
export function forwardLateService<F>(options: {
  /** Probe the context for the service once, at setup. */
  readonly probe: () => F | undefined
  /** The context's own wait: it calls back with the owner once the service arrives late. */
  readonly wait: (adopt: (found: F | undefined) => void) => void
  /** Whether anyone is watching right now — a store's `watching`, a listener set's size. */
  readonly watching: () => boolean
  /** Subscribe to the service in hand; returns its unsubscribe. */
  readonly attach: (face: F) => () => void
  /** One sync, handed the service just adopted or joined: tell the readers what it holds. */
  readonly sync: (face: F) => void
}): LateService<F> {
  let face: F | undefined
  let stopFace: (() => void) | undefined
  const adopt = (found: F | undefined): void => {
    if (found === undefined || found === face) return
    stopFace?.()
    stopFace = undefined
    face = found
    if (options.watching()) stopFace = options.attach(found)
    options.sync(found)
  }
  const probed = options.probe()
  if (probed !== undefined) adopt(probed)
  if (face === undefined) options.wait(adopt)
  return {
    face: () => face,
    adopt,
    joined() {
      const held = face
      if (held === undefined) return
      /* The same road `adopt` takes: an upstream join still held comes down before the new one
       * hangs, so a join that lands while one stands cannot leak the old unsubscribe. */
      stopFace?.()
      stopFace = options.attach(held)
      options.sync(held)
    },
    left() {
      stopFace?.()
      stopFace = undefined
    },
  }
}
