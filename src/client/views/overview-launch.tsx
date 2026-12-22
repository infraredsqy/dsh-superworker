/**
 * The 当前页's standing drawer on its right edge — the launch corner's replacement on this page,
 * and the one place every line waiting to be launched stays reachable: every ready line the main
 * stage is not fronting is a row here, each with its explicit `启动` press (the advance goes
 * straight out), and the graph's own door (`/sw-route`) sits at the foot.
 *
 * The drawer is resident, not folded: it hangs on the pane's edge in every state the 当前页 can be
 * in except the two that answer it themselves — the uninitialized stage (there is nothing to
 * launch and the page says so) and the celebration (which owns the stage until it is read). There
 * is no handle to open it and no corner disc behind it: a resident control needs no door of its
 * own. The list scrolls inside itself under a height cap, so a plan with many lines neither
 * truncates them nor pushes the page around.
 *
 * When the main stage fronts the ready state, a row's title is a switch: pressing it moves that
 * line to the stage as the featured one. Anywhere else the titles are names — the stage has no
 * featured line to hand over, and a name that did nothing would be a lie.
 *
 * There is deliberately no line door here: conducting the line already on the stage is the stage's
 * own subject, and a second road to it would say the same thing twice.
 */
import * as React from 'react'
import type { ReadyCycleReading } from '../../model/index.ts'
import { ROUTE_SKILL } from '../shared/constants.ts'
import { useT } from '../seams/locale.ts'

export function OverviewLaunch(props: {
  /** Every line waiting to be launched, in record order — the drawer's own reading. */
  readonly ready: readonly ReadyCycleReading[]
  /** The line the ready stage fronts, when it does; its row stays out of the list. */
  readonly featured: string | null
  /** The celebration stands: the drawer stands down with the rest of the stage's controls. */
  readonly hidden: boolean
  /** A launch or a door is out: the presses stand down until it settles. */
  readonly busy: boolean
  /** The line a title pick hands to the stage. */
  readonly onFeature: (cycle: string) => void
  /** The advance one `启动` press asks for. */
  readonly onLaunch: (cycle: string) => void
  /** The graph door: one session whose first word is the bare `/sw-route`. */
  readonly onRoute: () => void
  /**
    * The ready stage's switch companion, counted in beats: the drawer has nowhere to send focus on
    * its own, so the stage hands its press over — a new beat moves the reader's next stop onto the
    * drawer's first title. Absent or unchanged, the drawer never takes focus by itself.
    */
  readonly switchBeat?: number | undefined
}): React.ReactElement | null {
  const t = useT()
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const rows = props.featured === null
    ? props.ready
    : props.ready.filter((one) => one.id !== props.featured)
  /* The switch beat lands here: the first title that can take the pick takes the focus. */
  React.useEffect(() => {
    if (props.switchBeat === undefined || props.switchBeat === 0) return
    listRef.current?.querySelector<HTMLElement>('.superworker-odrawer-name.is-pick')?.focus({ preventScroll: true })
  }, [props.switchBeat])

  if (props.hidden) return null
  return (
    <aside className="superworker-odrawer" aria-label={t('overview.launch.drawer')}>
      <div className="superworker-odrawer-list" ref={listRef} data-empty={rows.length === 0 ? '' : undefined}>
        {rows.map((one) => {
          const name = one.title ?? one.id
          return (
            <div className="superworker-odrawer-row" key={one.id} data-id={one.id}>
              {props.featured === null ? (
                <span className="superworker-odrawer-name" title={name}>{name}</span>
              ) : (
                <button
                  type="button"
                  className="superworker-odrawer-name is-pick"
                  title={t('overview.launch.pick')}
                  onClick={() => props.onFeature(one.id)}
                >
                  {name}
                </button>
              )}
              <button
                type="button"
                className="superworker-odrawer-go"
                disabled={props.busy}
                onClick={() => props.onLaunch(one.id)}
              >
                <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                  <path d="M3.2 2.4 9.6 6 3.2 9.6Z" fill="currentColor" />
                </svg>
                <span>{t('overview.launch.start')}</span>
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        className="superworker-odrawer-route"
        aria-label={t('overview.launch.route')}
        disabled={props.busy}
        onClick={props.onRoute}
      >
        <svg viewBox="0 0 12 12" width="13" height="13" aria-hidden="true">
          <path d="M6 3.6 3.4 8.7M6 3.6l2.6 5.1" fill="none" stroke="currentColor" strokeWidth="1.1" />
          <circle cx="6" cy="2.7" r="1.3" fill="currentColor" />
          <circle cx="2.9" cy="9.2" r="1.3" fill="currentColor" />
          <circle cx="9.1" cy="9.2" r="1.3" fill="currentColor" />
        </svg>
        <span className="superworker-odrawer-route-word">{ROUTE_SKILL}</span>
      </button>
    </aside>
  )
}
