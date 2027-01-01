/**
 * What the map's parts agree on: the press thresholds, the field's own layers, the per-press
 * contract, and the engine's own reading of keyboard focus.
 */
import type { NodeReading } from '../../../model/index.ts'
import type { Size } from '../map-layout.ts'

/** The ruler used when the viewport cannot be measured: a hidden pane measures 0, and a reading never comes out as 0. */
export const FALLBACK: Size = { w: 1280, h: 720 }

/** How far a press may wander before it reads as a drag: under this it is still a press. */
export const PAN_SLOP = 4

/**
 * How long a press is held on a card before its session is taken.
 *
 * The hold is the pointer's way in: a finger or a button that stays put has a road of its own. The
 * ring a held card draws is this same span, handed to the sheet as `--map-hold`, so the session
 * answers the ring closing exactly rather than a second clock that could drift away from it.
 */
export const HOLD_MS = 780

/** How far a held finger may wander and still be the same hold: past this it is a drag. */
export const HOLD_SLOP = 8

/**
 * The layers the drawing hosts for the reader's own use: the tool rail, the zoom control at the
 * field's foot, the lens control, an open lens list whose rows are a list to scroll, and the
 * focused card's full-title readout, a plate of text the reader may select and scroll. A wheel, a
 * press or a finger landing on one of them belongs to that layer, not to the page under it — the
 * list scrolls its rows and the camera stays where it was.
 */
export const OWN_LAYER = '.superworker-tools, .superworker-mapzoom, .superworker-mcycles, .superworker-lens, .superworker-inspector'

/**
 * The inspector panel's one DOM id: the drawing stands one map at a time, so the 「节点配置」
 * entry and the panel it opens can name each other without a registry.
 */
export const INSPECTOR_PANEL_ID = 'superworker-node-inspector'

export function onOwnLayer(target: EventTarget | null): boolean {
  const element = target as Element | null
  if (element === null || typeof element.closest !== 'function') return false
  // React bubbles portal events through the inspector even when the menu lives outside the field.
  return element.closest('.superworker-field') === null || element.closest(OWN_LAYER) !== null
}

/** What one press on a cell may do: `targetOf` says where it goes, `open` takes it there. */
export interface NodeGo {
  targetOf(node: NodeReading): string | null
  open(target: string): void
}

export type Mode = 'fit' | 'focus' | 'free'

/**
 * Whether the engine says this element's focus is the keyboard's own. Engines that cannot say —
 * an unknown `:focus-visible`, or one that never answers yes — read as no, and the field's own
 * pointer mark decides instead.
 */
export function keyboardFocused(element: Element): boolean {
  try {
    return element.matches(':focus-visible')
  } catch {
    return false
  }
}
