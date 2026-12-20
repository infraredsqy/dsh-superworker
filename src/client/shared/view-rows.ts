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

/** Ids of the six views; a tab element is `tab-<id>` and its pane `pane-<id>`. */
export type ViewId = 'overview' | 'nodes' | 'notes' | 'issue' | 'spark' | 'config'

/** The six views, ordered as the row of tabs. */
export const VIEW_IDS: readonly ViewId[] = ['overview', 'nodes', 'issue', 'notes', 'spark', 'config']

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
 * The views the tab row stands on before the reader pins anything: the working set.
 *
 * The rest of the row is whatever the reader pinned in, and a row is never without these three —
 * the panel opens on the work in hand, and a page whose anchors had gone missing would leave the
 * reader nothing to come back to.
 */
export const ANCHOR_VIEW_IDS: readonly ViewId[] = ['overview', 'nodes', 'issue']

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
 *
 * The row opens on the three anchors. The rest are places a reader visits between tasks, and each of
 * them stands in the row or waits in the hidden menu — a choice that is the reader's, view by view.
 */
export const AUX_VIEW_IDS: readonly ViewId[] = TAB_VIEW_IDS.filter((id) => !ANCHOR_VIEW_IDS.includes(id))
