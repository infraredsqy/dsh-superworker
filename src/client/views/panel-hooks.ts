/**
 * The panel's small state seams, written once: a preference that the settings document leads and
 * the reader's press leads back from, the tab row's arrangement on the same one-way road, and the
 * six remembered view facts with their pick hand.
 */
import * as React from 'react'
import type { ViewId } from '../seams/prefs.ts'
import { rememberView, type ViewMemory } from '../seams/view-memory.ts'

/**
 * The level the panel reads at this moment, for a preference that also has a row on the settings
 * page (the two switches and the dragged width): the document leads — the page can flip it while
 * this screen stands — and the reader's change on this screen leads from the spot until the
 * document's next value arrives.
 * @param stored - The value the settings document states at this moment.
 */
export function usePreference<T>(stored: T): [T, (next: T) => void] {
  const [local, setLocal] = React.useState<T>(stored)
  React.useEffect(() => {
    setLocal(stored)
  }, [stored])
  return [local, setLocal]
}

/**
 * The tab row's arrangement: the reader's pins, collapses and drags, on the same one-way road as
 * the view and for exactly the same reason.
 *
 * A settings write is a round trip, and a pin or a drag is the kind of change a reader makes several
 * of in a row — pin one view, drag it to the front, fold another away. Every one of those writes is
 * answered by a document read-back a moment later, still carrying the arrangement before it. Adopting
 * those (as a two-way mirror does) would snap the row back under the reader's hand mid-gesture. So the
 * document seeds the list until the first change this screen makes, and is a sink from then on.
 * @param seeded - The remembered arrangement the settings document states at this moment.
 */
export function useRowOrder(seeded: readonly ViewId[]): [readonly ViewId[], (next: readonly ViewId[]) => void] {
  const [held, setHeld] = React.useState<readonly ViewId[]>(seeded)
  const moved = React.useRef(false)
  React.useEffect(() => {
    if (!moved.current) setHeld(seeded)
  }, [seeded])
  const put = React.useCallback((next: readonly ViewId[]) => {
    moved.current = true
    setHeld(next)
  }, [])
  return [held, put]
}

/**
 * One "where the reader was" fact the browser tab remembers, with its pick hand: the screen's own
 * state leads, and the same stroke writes the tab, so no settings round trip can move the value
 * back under the reader's hand. The pane picks this shell hands out were the same two lines six
 * times over; the hook says them once, so the next remembered field cannot spell them differently.
 */
export function useRememberedView<K extends keyof ViewMemory>(
  field: K,
  seeded: ViewMemory[K],
): [ViewMemory[K], (next: ViewMemory[K]) => void] {
  const [held, setHeld] = React.useState<ViewMemory[K]>(seeded)
  const pick = React.useCallback((next: ViewMemory[K]) => {
    setHeld(next)
    rememberView(field, next)
  }, [field])
  return [held, pick]
}
