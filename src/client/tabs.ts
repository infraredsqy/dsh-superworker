/**
 * The tab row's own arithmetic: which views the row holds, and the three moves that change it.
 *
 * The row is an ordered list of view ids, remembered in the settings document. Everything that
 * decides membership is a pure function here, because the list has three invariants that a component
 * cannot hold on its own: the three anchors are always in it, the configuration page never is, and
 * nothing appears twice. A document written by hand, or by a version that spelled this field
 * otherwise, is read through {@link pinnedOrder} and comes out obeying all three.
 */
import { ANCHOR_VIEW_IDS, TAB_VIEW_IDS } from '../host/settings-fields.ts'
import type { ViewId } from '../host/settings-fields.ts'

/* The row's three sets are stated once, on the shared field table: the host schema offers the same
 * words as the row's candidates, and the two sides read one list rather than agreeing by hand. */
export { AUX_VIEW_IDS, TAB_VIEW_IDS } from '../host/settings-fields.ts'

/** Whether a value from the settings document is a view the row can hold. */
function isTabView(value: unknown): value is ViewId {
  return typeof value === 'string' && (TAB_VIEW_IDS as readonly string[]).includes(value)
}

/**
 * Read the remembered order, repaired.
 *
 * The document's own order is the reader's, so it is kept — dragging a view to the front of the row
 * has to survive the read-back that follows the write. What cannot be kept is anything the row
 * cannot stand: the configuration page, a word no view answers to, a repeat. And a list that names
 * no anchor at all is not this field (an older document, a hand edit), so it reads as nothing
 * recorded and the row opens on the anchors in their own order.
 *
 * A missing anchor joins at the end rather than being pushed in front: the reader's arrangement stays
 * where they put it, and the page they need is still reachable in one press.
 * @param value - The field as the document holds it; its shape is not guaranteed.
 */
export function pinnedOrder(value: unknown, disabled?: ReadonlySet<ViewId>): readonly ViewId[] {
  const kept: ViewId[] = []
  for (const entry of Array.isArray(value) ? value : []) {
    if (!isTabView(entry) || kept.includes(entry) || disabled?.has(entry) === true) continue
    kept.push(entry)
  }
  for (const anchor of ANCHOR_VIEW_IDS) {
    if (!kept.includes(anchor) && disabled?.has(anchor) !== true) kept.push(anchor)
  }
  return kept
}

/** The views waiting under 更多, in the row's own order: what is pinned nowhere, and can be. */
export function unpinnedViews(order: readonly ViewId[], disabled?: ReadonlySet<ViewId>): readonly ViewId[] {
  return TAB_VIEW_IDS.filter((id) => !order.includes(id) && disabled?.has(id) !== true)
}

/**
 * Stand one view in the row, at its end.
 *
 * Pinning appends: the row's existing stops are where the reader arranged them, and a view they just
 * asked for joins after them rather than displacing one.
 * @returns The next order; the same list when the view already stands there or cannot stand at all.
 */
export function pinView(order: readonly ViewId[], id: ViewId): readonly ViewId[] {
  if (!isTabView(id) || order.includes(id)) return order
  return [...order, id]
}

/**
 * Fold one view back into 更多.
 *
 * An anchor stays: the row is never left without the three places the panel opens on, so the press
 * that would remove one does nothing.
 * @returns The next order; the same list when the view is not one the row may lose.
 */
export function unpinView(order: readonly ViewId[], id: ViewId): readonly ViewId[] {
  if (!isTabView(id) || ANCHOR_VIEW_IDS.includes(id) || !order.includes(id)) return order
  return order.filter((held) => held !== id)
}

/**
 * Move one row view to either side of another: the drag's whole arithmetic.
 *
 * `side` is the half of the target the pointer was over when it let go, so the drop lands where the
 * insertion line was drawn — before or after the target, never merely "at its index".
 * @returns The next order; the same list when either end of the move is not in the row.
 */
export function moveView(
  order: readonly ViewId[],
  from: ViewId,
  target: ViewId,
  side: 'before' | 'after',
): readonly ViewId[] {
  if (from === target || !order.includes(from) || !order.includes(target)) return order
  const rest = order.filter((held) => held !== from)
  const at = rest.indexOf(target)
  const next = [...rest]
  next.splice(side === 'before' ? at : at + 1, 0, from)
  return next
}
