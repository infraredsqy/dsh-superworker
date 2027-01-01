/**
 * The view-row vocabulary: which views the panel holds, which of them stand in the tab row, and
 * which a disabled plugin hides.
 *
 * This is the browser half's drawing vocabulary — the row's anchors and candidates, the gear page
 * that never stands in the row, and the plugin-to-view map the panel reads to hide a view whose
 * owning plugin is switched off. The host's settings schema reads the same words (the retained
 * `lastTab` union, the `pinnedTabs` factory), so it imports them from here rather than restating
 * them: one vocabulary, both halves, stated once.
 */

/** Ids of the seven views; a tab element is `tab-<id>` and its pane `pane-<id>`. */
export type ViewId = 'overview' | 'nodes' | 'wins' | 'notes' | 'issue' | 'spark' | 'config'

/** The seven views, ordered as the row of tabs: the places first, the gear last. */
export const VIEW_IDS: readonly ViewId[] = ['overview', 'nodes', 'wins', 'issue', 'notes', 'spark', 'config']

/**
 * Which panel view each toggleable plugin owns, when it owns one. Keyed by plugin id; the ids this
 * build spells are the host schema's `PLUGGABLE_PLUGIN_IDS`, which stays beside the settings
 * fields — this map reads them loosely, the way the reader that hides a view does.
 */
export const PLUGIN_VIEW_MAP: Readonly<Partial<Record<string, ViewId>>> = {
  issue: 'issue',
  instruction: 'notes',
  spark: 'spark',
}

/** Views hidden because their owning plugin is disabled. */
export function disabledViewsOf(disabledPlugins: readonly string[]): ReadonlySet<ViewId> {
  const hidden = new Set<ViewId>()
  for (const id of disabledPlugins) {
    const view = PLUGIN_VIEW_MAP[id]
    if (view !== undefined) hidden.add(view)
  }
  return hidden
}

/**
 * The three views a row is never without: the work in hand, the pipeline that carries it, and the
 * record's delivered past. They stand even when a stored row forgot them, cannot be folded away,
 * and are what a reader comes back to. The delivered past stands here of its own right: it stopped
 * being one of the board's drawings when it became the view a finished line is read in.
 */
export const ANCHOR_VIEW_IDS: readonly ViewId[] = ['overview', 'nodes', 'wins']

/**
 * The view that never stands in the row: it is the gear at the header's right end.
 *
 * A configuration page is not one of the places a reader works in, so it does not compete with them
 * for the row's width — and it is not a tab a reader may pin, collapse, or drag.
 */
export const CONFIG_VIEW_ID: ViewId = 'config'

/**
 * The views the row can hold: every view but the configuration page, whose one
 * doorway is the gear at the header's right end.
 */
export const TAB_VIEW_IDS: readonly ViewId[] = VIEW_IDS.filter((id) => id !== CONFIG_VIEW_ID)

/**
 * The views a reader may pin and fold away: everything the row can hold that is not an anchor.
 * A row with nothing recorded opens on all of them; each is the reader's to pin, reorder, or let
 * fall into the overflow menu.
 */
export const AUX_VIEW_IDS: readonly ViewId[] = TAB_VIEW_IDS.filter((id) => !ANCHOR_VIEW_IDS.includes(id))
