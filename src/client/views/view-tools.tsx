/**
 * The nav row's toolbox, and the seam a page mounts its own switch through.
 *
 * The shell stands the slot in the row's right end; a pane fills it while its view is the one in
 * front, so a page's drawing switch or filter answers from the row the reader is already holding
 * rather than from a band of its own. The registry is the whole contract: a pane registers a
 * render, the slot calls the renders of the view standing in front, and a view that mounts
 * nothing leaves the slot with nothing to draw. The slot is deliberately not a second state
 * owner — every fact these controls read stays with the pane that mounted them.
 */
import * as React from 'react'
import type { ViewId } from '../seams/prefs.ts'
import { createPaneToolsRegistry, type PaneToolsRegistry } from '../shared/pane-tools.ts'

export { createPaneToolsRegistry, type PaneToolsRegistry } from '../shared/pane-tools.ts'

const subscribeNone = (): (() => void) => () => undefined
const PaneToolsContext = React.createContext<PaneToolsRegistry | null>(null)

/** The shell's half: one registry over the whole page, so a pane and the row's slot meet through it. */
export function PaneToolsProvider(props: { readonly children?: React.ReactNode }): React.ReactElement {
  const registry = React.useMemo(createPaneToolsRegistry, [])
  return <PaneToolsContext.Provider value={registry}>{props.children}</PaneToolsContext.Provider>
}

/**
 * A pane's own half: what this pane hangs in the nav row's toolbox while its view stands in
 * front. The render runs in the slot's render pass, so the switch's pressed state is the same
 * commit the pane's own drawing lands in, never one effect behind.
 */
export function usePaneTools(view: ViewId, render: () => React.ReactNode): void {
  const registry = React.useContext(PaneToolsContext)
  React.useEffect(() => {
    if (registry === null) return undefined
    return registry.register(view, render)
  }, [registry, view, render])
}

/** The slot itself: everything the view in front mounts — and nothing, drawn as nothing, when it mounts nothing. */
export function PaneToolsSlot(props: { readonly view: ViewId }): React.ReactElement | null {
  const registry = React.useContext(PaneToolsContext)
  React.useSyncExternalStore(
    registry?.subscribe ?? subscribeNone,
    registry?.snapshot ?? (() => 0),
    registry?.snapshot ?? (() => 0),
  )
  if (registry === null) return null
  const mounted = registry.render(props.view)
  if (mounted.length === 0) return null
  return <React.Fragment>{mounted}</React.Fragment>
}
