/**
 * The tab row's own arithmetic: which views the row holds, and the three moves that change it.
 *
 * The row is an ordered list of view ids remembered in the settings document, and membership has
 * three invariants a component cannot hold on its own: the three anchors are always in it, the
 * configuration page never is, nothing appears twice. A document written by hand, or by a version
 * that spelled this field otherwise, is read through {@link pinnedOrder} and comes out obeying all
 * three.
 */
import { ANCHOR_VIEW_IDS, TAB_VIEW_IDS, type ViewId } from './view-rows.ts'

/* The row's three sets are stated once, on the shared field table: the host schema offers the same
 * words as the row's candidates, and the two sides read one list rather than agreeing by hand. */
export { AUX_VIEW_IDS, TAB_VIEW_IDS } from './view-rows.ts'

function isTabView(value: unknown): value is ViewId {
  return typeof value === 'string' && (TAB_VIEW_IDS as readonly string[]).includes(value)
}

/**
 * Read the remembered order, repaired. The document's own order is the reader's — dragging a view
 * to the front must survive the read-back that follows the write — but anything the row cannot
 * stand is dropped: the configuration page, a word no view answers to, a repeat. A list naming no
 * anchor at all is not this field, so it reads as nothing recorded and the row opens on the
 * anchors in their own order. A missing anchor joins at the end rather than being pushed in front:
 * the reader's arrangement stays put, and the page they need stays reachable in one press.
 */
export function pinnedOrder(value: unknown, disabled?: ReadonlySet<ViewId>): readonly ViewId[] {
  const kept: ViewId[] = []
  for (const entry of Array.isArray(value) ? value : []) {
    if (!isTabView(entry) || kept.includes(entry) || disabled?.has(entry) === true) continue
    kept.push(entry)
  }
  /* Nothing recorded (or nothing of it readable): the row opens on every view it can hold, so the
   * second line names the working places and the tools together the way the reader meets them. */
  if (kept.length === 0) return TAB_VIEW_IDS.filter((id) => disabled?.has(id) !== true)
  for (const anchor of ANCHOR_VIEW_IDS) {
    if (!kept.includes(anchor) && disabled?.has(anchor) !== true) kept.push(anchor)
  }
  return kept
}

/** The views waiting under the overflow tab (locale key `tabs.more`), in the row's own order: pinned nowhere, but pinnable. */
export function unpinnedViews(order: readonly ViewId[], disabled?: ReadonlySet<ViewId>): readonly ViewId[] {
  return TAB_VIEW_IDS.filter((id) => !order.includes(id) && disabled?.has(id) !== true)
}

/**
 * Stand one view in the row, at its end: the row's existing stops are where the reader arranged
 * them, and a view they just asked for joins after them rather than displacing one.
 */
export function pinView(order: readonly ViewId[], id: ViewId): readonly ViewId[] {
  if (!isTabView(id) || order.includes(id)) return order
  return [...order, id]
}

/**
 * Fold one view back into the overflow (locale key `tabs.more`). An anchor stays: the row is never
 * left without the three places the panel opens on, so the press that would remove one does
 * nothing.
 */
export function unpinView(order: readonly ViewId[], id: ViewId): readonly ViewId[] {
  if (!isTabView(id) || ANCHOR_VIEW_IDS.includes(id) || !order.includes(id)) return order
  return order.filter((held) => held !== id)
}

/**
 * Move one row view to either side of another: the drag's whole arithmetic. `side` is the half of
 * the target the pointer was over when it let go, so the drop lands where the insertion line was
 * drawn, never merely "at its index".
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

/**
 * How many leading stops stand in the row at one width: the arithmetic behind the row's
 * narrow-window answer. The row is never left empty — one stop stays even when nothing fits —
 * and a folded row reserves the trigger's own press box beside the last standing stop, so the
 * door the folded views wait behind arrives with them, never after them. A width the row has
 * not measured yet folds nothing, and a stop whose width the row has not seen is never folded:
 * a fold computed from a guess would put away a view the reader could have kept, so the
 * arithmetic answers only for what it has seen.
 * @param widths - Each stop's drawn width, in the row's order; an unmeasured stop is `undefined`.
 * @param budget - The width the row may fill.
 * @param gap - The row's own gap between neighbouring stops.
 * @param moreWidth - The trigger's drawn width: the room the folded views' door takes.
 * @param doorAlways - Whether the door stands whatever the fold: the views pinned nowhere still
 * need it, so its room is spent even when every stop in the row fits.
 */
export function fittingCount(
  widths: readonly (number | undefined)[],
  budget: number,
  gap: number,
  moreWidth: number,
  doorAlways = false,
): number {
  const total = widths.length
  if (!(budget > 0) || total === 0) return total
  if (widths.some((width) => width === undefined)) return total
  for (let count = total; count >= 1; count -= 1) {
    const needsDoor = count < total || doorAlways
    let span = 0
    for (let at = 0; at < count; at += 1) {
      span += widths[at] ?? 0
    }
    span += (count - 1) * gap
    if (needsDoor) span += gap + moreWidth
    if (span <= budget) return count
  }
  return 1
}
