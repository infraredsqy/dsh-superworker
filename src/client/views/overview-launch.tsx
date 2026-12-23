/**
 * The 当前页's folded launch drawer on the page's right edge — the launch corner's replacement on
 * page, and the one place every line waiting to be launched stays reachable: every ready line the
 * main stage is not fronting is a row in the panel, each with its explicit `启动` press (the
 * advance goes straight out), and the graph's own door (`/sw-route`) sits at the foot.
 *
 * The drawer is folded, not resident: a slim handle keeps the door on the page's right edge, and
 * one press of it toggles the panel, which stands beside the handle while it is open. The fold
 * closes itself the way the v10 prototype's did — a click on the pane that is none of the
 * drawer's folds it back, and Esc folds it and hands the reader back to the handle. The whole
 * control, handle with panel, stands down in the two states that answer it themselves: the
 * uninitialized stage (there is nothing to launch and the page says so) and the celebration (which
 * owns the stage until it is read, and whose return starts the fold closed again). The list
 * scrolls inside itself under a height cap, so a plan with many lines neither truncates them nor
 * pushes the page around.
 *
 * When the main stage fronts the ready state, a row's title is a switch: pressing it moves that
 * line to the stage as the featured one, and the fold closes with the pick — its work done, the
 * drawer does not stay in the way. Anywhere else the titles are names — the stage has no featured
 * line to hand over, and a name that did nothing would be a lie.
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
  /** The celebration stands: the whole control stands down with the rest of the stage's controls. */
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
    * The ready stage's switch companion, counted in beats: a beat toggles the drawer's fold, and
    * the beat that opens it moves the reader's next stop onto the drawer's first title. Absent or
    * unchanged, a beat moves nothing — the drawer never takes focus by itself.
    */
  readonly switchBeat?: number | undefined
}): React.ReactElement | null {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const handleRef = React.useRef<HTMLButtonElement | null>(null)
  const panelRef = React.useRef<HTMLElement | null>(null)
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const rows = props.featured === null
    ? props.ready
    : props.ready.filter((one) => one.id !== props.featured)

  /* The fold's own listeners (the document's clicks and keys arrive outside React's batches) read
   * one fact through a mirror, so they never re-bind on the fold's every move. */
  const openMirror = React.useRef(false)
  React.useEffect(() => {
    openMirror.current = open
  }, [open])

  /* The celebration owns the stage: the control stands down with it, and the fold resets — the
   * stage that comes back after it starts closed, the way any first meeting would. */
  React.useEffect(() => {
    if (props.hidden) setOpen(false)
  }, [props.hidden])

  /* The ready stage's switch companion, counted in beats: a beat toggles the fold, and the beat
   * that opens it marks the hand — landed by the next effect, once the frame with the title in it
   * has stood up. */
  const lastBeat = React.useRef(props.switchBeat ?? 0)
  const beatOpens = React.useRef(false)
  React.useEffect(() => {
    const beat = props.switchBeat ?? 0
    if (beat === 0 || beat === lastBeat.current) return
    lastBeat.current = beat
    beatOpens.current = !open
    setOpen(!open)
  }, [open, props.switchBeat])
  React.useEffect(() => {
    if (!open || !beatOpens.current) return
    beatOpens.current = false
    listRef.current?.querySelector<HTMLElement>('.superworker-odrawer-name.is-pick')?.focus({ preventScroll: true })
  }, [open])

  /* The fold's own edges: a click anywhere inside the panel chrome that is none of the drawer's —
   * not the handle, not the panel, not the stage's own switch press (whose beat toggles the fold
   * itself) — folds it back; Esc folds it and hands the reader back to the handle. Outside the
   * panel nothing folds it: the host shell around it is not this drawer's business. */
  React.useEffect(() => {
    const onClick = (event: MouseEvent): void => {
      if (!openMirror.current) return
      const target = event.target as Element | null
      if (target === null || typeof target.closest !== 'function') return
      if (!target.closest('.superworker-page')) return
      if (target.closest('[data-odrawer-companion]')) return
      if (handleRef.current?.contains(target) === true) return
      if (panelRef.current?.contains(target) === true) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !openMirror.current) return
      setOpen(false)
      handleRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  if (props.hidden) return null

  /* A pick or a launch closes the fold with its work done: the reader asked the drawer for one
   * thing, and the drawer does not stand in the way after granting it. */
  const feature = (cycle: string): void => {
    setOpen(false)
    props.onFeature(cycle)
  }
  const launch = (cycle: string): void => {
    setOpen(false)
    props.onLaunch(cycle)
  }

  return (
    <>
      <button
        type="button"
        ref={handleRef}
        className="superworker-odrawer-handle"
        aria-expanded={open}
        aria-controls={open ? 'superworker-odrawer-panel' : undefined}
        aria-label={t('overview.launch.handle')}
        onClick={() => setOpen((held) => !held)}
      >
        <span className="superworker-odrawer-handle-arrow" aria-hidden="true">{open ? '»' : '«'}</span>
        {rows.length > 0 ? <span className="superworker-odrawer-dot" aria-hidden="true" /> : null}
      </button>
      {open ? (
        <aside
          ref={panelRef}
          id="superworker-odrawer-panel"
          className="superworker-odrawer"
          aria-label={t('overview.launch.drawer')}
        >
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
                      onClick={() => feature(one.id)}
                    >
                      {name}
                    </button>
                  )}
                  <button
                    type="button"
                    className="superworker-odrawer-go"
                    disabled={props.busy}
                    onClick={() => launch(one.id)}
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
      ) : null}
    </>
  )
}
