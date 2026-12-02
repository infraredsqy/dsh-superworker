/**
 * The session snapshot the main seat hands the panel, bridged for the settings page.
 *
 * The settings page is drawn in DSH's own settings tree, where no slot hands a `useSessions` hook
 * over; the panel's own mount is the one place DSH gives it, and that render bridges the snapshot —
 * fetched unconditionally there, where the hook legally runs — instead of the hook itself.
 * `Entry` re-bridges on every panel render, so the page reads a snapshot no older than the panel's
 * last draw. A page load that has never opened the panel reads no snapshot, and the row says so
 * rather than guessing.
 *
 * Bridging the hook itself was the road to the settings section's blank face (#311): the hook ran
 * inside the page's own render, threading foreign hook slots into the middle of the component's
 * chain, and the first update render walked them as its own. A snapshot is plain data; reading it
 * calls nothing.
 */
let bridged: unknown = undefined

/** Keep the latest session snapshot the seat handed the panel. */
export function bridgeSessions(snapshot: unknown): void {
  bridged = snapshot
}

/** The latest bridged snapshot, or nothing: absent until the panel's first render on this page load. */
export function bridgedSessions(): unknown {
  return bridged
}
