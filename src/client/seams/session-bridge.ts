/**
 * The session snapshot the main seat hands the panel, bridged for the settings page.
 *
 * The settings page is drawn in DSH's own settings tree, where no slot hands a `useSessions` hook
 * over; the panel's own mount is the one place DSH gives it, and that render bridges the snapshot —
 * fetched unconditionally there, where the hook legally runs — instead of the hook itself. `Entry`
 * re-bridges on every panel render, so the page reads a snapshot no older than the panel's last
 * draw. A page load that has never opened the panel reads no snapshot, and the row says so rather
 * than guessing.
 *
 * The bridge carries the snapshot, never the hook: a hook run inside the page's own render threads
 * foreign hook slots into the middle of the component's chain; a snapshot is plain data, and
 * reading it calls nothing. It is a subscribed store so a settings page mounted before the panel
 * re-renders when the seat's first snapshot lands, rather than depending on the mount order of the
 * two independent roots.
 */
import { createStore } from '../shared/store.ts'

const bridge = createStore<unknown>(undefined)

/** Keep the latest session snapshot the seat handed the panel. */
export function bridgeSessions(snapshot: unknown): void {
  bridge.put(snapshot)
}

/** The latest bridged snapshot, or nothing while the panel has not rendered on this page load. */
export function bridgedSessions(): unknown {
  return bridge.getSnapshot()
}

/** Listen for the snapshot arriving or changing; the settings page reads through this subscription. */
export function subscribeBridgedSessions(listener: () => void): () => void {
  return bridge.subscribe(listener)
}
