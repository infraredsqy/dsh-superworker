/**
 * The nav row's toolbox registry: what a page hangs in the row's right end while its view is in
 * front. Pure books — no React — so the handoff between the shell and a view's own switch is the
 * same arithmetic under Node tests and in the browser.
 */
import type { ReactNode } from 'react'
import type { ViewId } from './view-rows.ts'

/** The one contract between the shell's slot and a page's switch: register, read, go away. */
export interface PaneToolsRegistry {
  subscribe(listener: () => void): () => void
  /** The registry's own revision; the slot re-reads it so a mount or an unmount is seen at once. */
  snapshot(): number
  /** Stand one render in the view's slot; the returned hand takes it back out. */
  register(view: ViewId, render: () => ReactNode): () => void
  /** Everything the view in front mounts, in the order it was mounted. */
  render(view: ViewId): readonly ReactNode[]
}

/** One provider's registry. Plain books: no React state, so re-registering a switch is a note, not a redraw of the shell. */
export function createPaneToolsRegistry(): PaneToolsRegistry {
  const mounts = new Map<ViewId, Map<number, () => ReactNode>>()
  const listeners = new Set<() => void>()
  let version = 0
  let nextKey = 1
  const note = (): void => {
    version += 1
    for (const listener of listeners) listener()
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    snapshot: () => version,
    register(view, render) {
      const key = nextKey
      nextKey += 1
      let bucket = mounts.get(view)
      if (bucket === undefined) {
        bucket = new Map()
        mounts.set(view, bucket)
      }
      bucket.set(key, render)
      note()
      return () => {
        const held = mounts.get(view)
        if (held === undefined || !held.delete(key)) return
        if (held.size === 0) mounts.delete(view)
        note()
      }
    },
    render(view) {
      const bucket = mounts.get(view)
      return bucket === undefined ? [] : [...bucket.values()].map((render) => render())
    },
  }
}
