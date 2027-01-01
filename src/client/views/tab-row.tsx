/**
 * The header's tab row: the views the reader keeps at hand, the menu the rest wait in, and the two
 * moves that change who waits where.
 *
 * The row is drawn from a list the settings document remembers (`./tabs.ts` holds that arithmetic and
 * its three invariants), so this file only says how each surface looks and which move a press makes.
 * A view is either standing in the row or waiting under More, never both — and the view the reader is
 * on may be one that waits there, which is why the trigger wears that view's own word and the row's
 * active underline rather than saying "More" over a page nobody can see the name of.
 *
 * Width is the other reason a view waits under the trigger: a row narrower than its stops folds the
 * tail of the reader's own arrangement into the menu (`fittingCount` holds that arithmetic), and
 * unfolds it as the row grows back. The fold is measured, not guessed — each stop's drawn width is
 * read off the page after it renders, and a stop whose width the row has not seen is never folded,
 * so a headless or un-laid-out reading draws the row whole.
 * The trigger's own room is part of that arithmetic whenever anything waits — a view pinned nowhere
 * keeps it on the row even when every pinned stop fits — so the door can never spill over the tools
 * beside the row.
 *
 * Dragging is the browser's own reorder gesture over the row: the pressed element is the source, the
 * element under the pointer is the target, and which half of the target the pointer was over decides
 * the side the view lands on — the same side the insertion line was drawn on. That line is the only
 * feedback, so what the reader saw before letting go is what they get.
 */
import * as React from 'react'
import { useT } from '../seams/locale.ts'
import type { ViewId } from '../seams/prefs.ts'
import { AUX_VIEW_IDS, VIEW_WORDS } from '../seams/prefs.ts'
import { fittingCount, unpinnedViews } from '../shared/tabs.ts'
import { DoorButton, useDismiss } from '../shared/widgets.tsx'

/** The gap between neighbouring stops, as the sheet draws it — the fold arithmetic's own copy, kept equal by this comment. */
const ROW_GAP = 36
/** The trigger's width before the row has measured it: generous, so the first fold keeps the door's room. */
const MORE_WIDTH_FALLBACK = 72

/** Which half of the target a drop landed on. */
export type DropSide = 'before' | 'after'

export interface TabRowProps {
  /** The views standing in the row, in the reader's order. */
  readonly order: readonly ViewId[]
  /** Views hidden because their owning plugin is disabled. */
  readonly disabled?: ReadonlySet<ViewId> | undefined
  /** The view the panel is showing; the trigger speaks for it when it waits in the menu. */
  readonly active: ViewId
  readonly onPick: (id: ViewId) => void
  /** Stand one view in the row. */
  readonly onPin: (id: ViewId) => void
  /** Fold one view back into the menu. */
  readonly onUnpin: (id: ViewId) => void
  readonly onMove: (from: ViewId, target: ViewId, side: DropSide) => void
}

/**
 * The configuration door: one glyph standing at the header's right end.
 *
 * It is a gear because the word would take a place in the row a working view could have. It keeps
 * the settings page's own gear drawing: the geometry of DSH's own settings glyph, so the header's
 * gear and the settings page's gear read as one drawing rather than two lookalikes.
 */
export function SettingsDoor(props: {
  readonly active: boolean
  readonly onPress: () => void
}): React.ReactElement {
  const t = useT()
  return (
    <DoorButton
      id="superworker-settings-door"
      word={t('common.settings')}
      active={props.active}
      onPress={props.onPress}
      controls="pane-config"
    >
      {/* A ring with the cog's own toothed profile, drawn in the current ink. */}
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" strokeWidth="1.3">
        <path
          d="M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z"
          stroke="currentColor"
        />
        <path
          d="M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z"
          stroke="currentColor"
          strokeMiterlimit="10"
        />
      </svg>
    </DoorButton>
  )
}

/** The pin glyph the menu's rows carry: a head over its point. */
function PinGlyph(): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path
        d="M4.5 1.7h3l-.45 2.9 1.45 1.25v.95h-5v-.95L4.95 4.6z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path d="M6 6.9v3.4" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

/**
 * The row and its menu.
 *
 * The menu folds itself back on a press anywhere outside it and on Escape: a popup that could only be
 * closed by pressing its own trigger again would trap a keyboard reader inside it. Folding it takes
 * the items that held focus with it, so the two closes a keyboard reader can reach — Escape, and a
 * press on one of the items — hand focus back to the trigger they opened it with. A pointer press
 * somewhere else does not: there the reader has already chosen where to be next, and pulling focus
 * back to this trigger would take it away from the control they just pressed.
 */
export function TabRow(props: TabRowProps): React.ReactElement {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const [dragId, setDragId] = React.useState<ViewId | null>(null)
  /** Which side of which view the pointer is over right now: the insertion line's own state. */
  const [dropAt, setDropAt] = React.useState<{ readonly id: ViewId; readonly side: DropSide } | null>(null)
  const moreRef = React.useRef<HTMLDivElement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  /** Where focus lands once the commit that took the focused control off the page is drawn: the view
   * just picked or pinned, or the trigger a close came from. The trigger may itself be gone by then —
   * picking a view the row now has room for unmounts it — so the view's own tab is the first answer. */
  const handBack = React.useRef<{ readonly kind: 'trigger' } | { readonly kind: 'view'; readonly id: ViewId } | null>(null)
  /** Whether the More control is where the reader's focus rests. The row can grow wider one beat
   * after the pick (the chosen view's own tools leave, the trigger then retires) — the door is
   * removed after it was focused, so its removal needs a place to hand that focus to. A press or a
   * focus that lands outside the control clears the claim: those are the reader choosing elsewhere. */
  const doorHeld = React.useRef(false)

  /* The row's own room, fed by the observer; a box not yet measured folds nothing. */
  const [budget, setBudget] = React.useState(0)
  const [measured, setMeasured] = React.useState(0)
  const rowRef = React.useRef<HTMLDivElement | null>(null)
  const wrapRefs = React.useRef(new Map<ViewId, HTMLElement>())
  const wrapWidths = React.useRef(new Map<ViewId, number>())
  const triggerWidth = React.useRef<number | null>(null)

  React.useEffect(() => {
    const row = rowRef.current
    if (row === null || typeof ResizeObserver === 'undefined') return undefined
    const watcher = new ResizeObserver((entries) => {
      const width = entries[entries.length - 1]?.contentRect.width ?? 0
      setBudget((held) => (Math.abs(held - width) < 0.5 ? held : width))
    })
    watcher.observe(row)
    return () => watcher.disconnect()
  }, [])

  /* The drawn widths, read after every commit: a stop measures once and its answer stands, the
   * trigger's door included. A change bumps one beat, so the fold recomputes on what is really
   * drawn — and then holds, because the widths stop moving. */
  React.useLayoutEffect(() => {
    let changed = false
    for (const [id, el] of wrapRefs.current) {
      const width = el.getBoundingClientRect().width
      if (width > 0 && wrapWidths.current.get(id) !== width) {
        wrapWidths.current.set(id, width)
        changed = true
      }
    }
    const trigger = triggerRef.current
    const doorWidth = trigger?.getBoundingClientRect().width ?? 0
    if (doorWidth > 0 && triggerWidth.current !== doorWidth) {
      triggerWidth.current = doorWidth
      changed = true
    }
    if (changed) setMeasured((beat) => beat + 1)
  })

  /* Who stands and who waits: the reader's order, folded at the width the row has, with the tail
   * — and the views pinned nowhere — waiting under the trigger. Unmeasured stops never fold. */
  const unpinned = unpinnedViews(props.order, props.disabled)
  /* Something pinned nowhere keeps the trigger on the row whatever the pinned stops need, so the
   * door's room is spent even while no stop folds. */
  const doorAlways = unpinned.length > 0
  const foldAt = fittingCount(
    props.order.map((id) => wrapWidths.current.get(id)),
    budget,
    ROW_GAP,
    triggerWidth.current ?? MORE_WIDTH_FALLBACK,
    doorAlways,
  )
  /* The beat is in the cache key: a width that just moved is a different row, so the standing
   * slice recomputes on what is really drawn rather than holding the last fold. */
  const [standing, folded] = React.useMemo(
    () => [props.order.slice(0, foldAt), props.order.slice(foldAt)] as const,
    [props.order, foldAt, measured],
  )
  const waiting = [...folded, ...unpinned.filter((id) => !folded.includes(id))]
  /** The view the reader is on, when it waits under the trigger rather than standing in the row. */
  const waitingHere = waiting.includes(props.active) ? props.active : null

  /* The trigger is drawn only while something waits under it, so its own `open` state outlives the
   * control it belongs to when the last view is pinned. Left alone, that state would greet the
   * reader with a menu nobody opened the moment a view is folded back — a popup that arrives without
   * a press, and an `aria-expanded` that reports one. Closing it as soon as nothing waits keeps the
   * state honest: a trigger that is not on the page has nothing expanded. */
  React.useEffect(() => {
    if (waiting.length === 0) setOpen(false)
  }, [waiting.length])

  const closeMenu = React.useCallback((): void => setOpen(false), [])
  const menuInside = React.useCallback(
    (target: EventTarget | null): boolean => target instanceof Node && moreRef.current?.contains(target) === true,
    [],
  )
  useDismiss(open, menuInside, closeMenu, {
    /* Escape is the keyboard reader's own way out of the menu: the item they were standing on is
     * about to be removed by the fold, so the press hands them back the trigger it opened with. */
    onEscape: (event) => {
      if (moreRef.current?.contains(event.target as Node | null) === true) handBack.current = { kind: 'trigger' }
    },
  })

  /* The hand-back itself, run after the commit that removed the focused control: focus on a node that
   * no longer exists is focus on nothing, and the reader is left with no place in the row. The picked
   * view's own tab is preferred when the row now has room for it — the trigger that used to stand for
   * it has folded away — and the trigger remains the answer whenever it still stands, or the view
   * still waits under it. */
  React.useEffect(() => {
    const pending = handBack.current
    if (pending === null) return
    /* A view that just joined the row is measured one commit after it is drawn, so the fold this
     * commit was rendered with may still be the unmeasured one that keeps every stop. Focusing on
     * that provisional row would land on a tab the measuring commit is about to fold away: wait
     * until the fold recomputed from the drawn widths is the fold on the page. A row with no
     * measured width at all — a headless read, or a box not laid out yet — folds nothing, so it
     * has no provisional fold to wait out and the answer is taken at once. */
    const drawn = props.order.map((id) => wrapWidths.current.get(id))
    if (budget > 0 && (drawn.some((width) => width === undefined) || (waiting.length > 0 && triggerWidth.current === null))) return
    if (budget > 0 && fittingCount(drawn, budget, ROW_GAP, triggerWidth.current ?? MORE_WIDTH_FALLBACK, doorAlways) !== foldAt) return
    const trigger = triggerRef.current
    let target: HTMLElement | null = null
    if (pending.kind === 'view') {
      const tab = document.getElementById(`tab-${pending.id}`)
      const pick = moreRef.current?.querySelector<HTMLElement>(`.superworker-more-item[data-view="${pending.id}"] .superworker-more-pick`) ?? null
      target = tab ?? pick ?? trigger
    } else {
      target = trigger
    }
    /* No door to come back to and no tab for the view yet: the next commit has to place one, so the
     * request waits for it rather than being dropped on the floor. */
    if (target === null) target = document.querySelector<HTMLElement>('.superworker-tab[aria-selected="true"]')
    if (target === null) return
    handBack.current = null
    target.focus()
  })

  React.useEffect(() => {
    const release = (event: Event): void => {
      if (moreRef.current?.contains(event.target as Node | null) === true) return
      doorHeld.current = false
    }
    document.addEventListener('pointerdown', release, true)
    document.addEventListener('focusin', release, true)
    return () => {
      document.removeEventListener('pointerdown', release, true)
      document.removeEventListener('focusin', release, true)
    }
  }, [])

  /* The trigger retires when the row has room for every view, or the last waiting view is pinned.
   * A reader standing on it — or on a menu item the close just took away — would otherwise be
   * dropped on the page body one commit later, when the row's measured budget catches up with the
   * pick. Focus the view now shown instead: that is the surface their press asked for. */
  React.useEffect(() => {
    if (!doorHeld.current) return
    const trigger = triggerRef.current
    if (document.activeElement !== document.body) {
      if (trigger !== null && document.activeElement === trigger) return
      doorHeld.current = false
      return
    }
    if (trigger !== null) {
      trigger.focus()
      return
    }
    const drawn = props.order.map((id) => wrapWidths.current.get(id))
    if (budget > 0 && (drawn.some((width) => width === undefined) || fittingCount(drawn, budget, ROW_GAP, triggerWidth.current ?? MORE_WIDTH_FALLBACK, doorAlways) !== foldAt)) return
    const tab = document.getElementById(`tab-${props.active}`)
    if (tab === null) return
    doorHeld.current = false
    tab.focus()
  })

  return (
    <div className="superworker-tabs" ref={rowRef}>
      {/* The strip the tab role belongs to, holding the views standing in the row and nothing else.
       * The 更多 trigger is the menu's door rather than one of the stops, so it stands beside this
       * element: a plain button inside a tablist is a child the role has no meaning for. */}
      <div className="superworker-tablist" role="tablist" aria-label={t('tabs.row.aria')}>
        {props.order.map((id) => {
          if (!standing.includes(id)) return null
          const side = dragId === null || dragId === id || dropAt?.id !== id ? null : dropAt.side
          return (
            <div
              key={id}
              /* The wrapper carries the drag and the insertion line, not a place in the reading
               * order: presentational, so the tab inside it is the tablist's own child rather than
               * a grandchild the role cannot reach. */
              role="presentation"
              className={`superworker-tabwrap${dragId === id ? ' is-dragging' : ''}${side === null ? '' : ` is-drop-${side}`}`}
              data-view={id}
              ref={(el) => {
                if (el === null) wrapRefs.current.delete(id)
                else wrapRefs.current.set(id, el)
              }}
              draggable
              onDragStart={(event) => {
                setDragId(id)
                const carrier = event.dataTransfer
                if (carrier === null) return
                /* A drag carrying no data at all is refused by some browsers; the payload is the view.
                 * Its absence is not a reason to abandon the gesture — the row's own state already
                 * knows what is being dragged. */
                carrier.setData('text/plain', id)
                carrier.effectAllowed = 'move'
              }}
              onDragEnd={() => {
                setDragId(null)
                setDropAt(null)
              }}
              onDragOver={(event) => {
                if (dragId === null || dragId === id) return
                event.preventDefault()
                const carrier = event.dataTransfer
                if (carrier !== null) carrier.dropEffect = 'move'
                const box = event.currentTarget.getBoundingClientRect()
                setDropAt({ id, side: event.clientX < box.left + box.width / 2 ? 'before' : 'after' })
              }}
              onDragLeave={() => {
                setDropAt((held) => (held?.id === id ? null : held))
              }}
              onDrop={(event) => {
                event.preventDefault()
                const from = dragId
                const landed = dropAt?.id === id ? dropAt.side : 'before'
                setDragId(null)
                setDropAt(null)
                if (from !== null && from !== id) props.onMove(from, id, landed)
              }}
            >
              <button
                type="button"
                className="superworker-tab"
                id={`tab-${id}`}
                role="tab"
                aria-selected={id === props.active}
                aria-controls={`pane-${id}`}
                onClick={() => props.onPick(id)}
              >
                {t(VIEW_WORDS[id])}
              </button>
              {AUX_VIEW_IDS.includes(id) ? (
                <button
                  type="button"
                  className="superworker-tab-unpin"
                  aria-label={t('tabs.unpin.aria', { view: t(VIEW_WORDS[id]) })}
                  title={t('tabs.unpin')}
                  onClick={() => {
                    /* The stop leaves the row with this press; hand focus to the door the view now
                     * waits behind rather than dropping it on the removed button. */
                    handBack.current = { kind: 'view', id }
                    props.onUnpin(id)
                  }}
                >
                  {/* The fold mark: a hairline cross, the same stroke the row's other quiet icons use. */}
                  <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                    <path
                      d="M2.7 2.7l6.6 6.6M9.3 2.7l-6.6 6.6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.2"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              ) : null}
            </div>
          )
        })}
      </div>

      {waiting.length === 0 ? null : (
        <div className="superworker-more" ref={moreRef}>
          <button
            type="button"
            className="superworker-more-trigger"
            ref={triggerRef}
            /* A disclosure, not a menu button: `aria-expanded` plus `aria-controls` is the whole
             * contract, and there is deliberately no `aria-haspopup`. That property names the role of
             * whatever pops up, and promising `menu` here would be a lie the reading pays for — the
             * panel is a `group` of view buttons, and a screen reader told "has popup menu" then
             * handed something that is not one is worse off than one told nothing. */
            aria-expanded={open}
            aria-controls={open ? 'superworker-more-menu' : undefined}
            /* The row's active mark reaches the trigger when what the reader is on waits under it. */
            data-current={waitingHere === null ? undefined : ''}
            onFocus={() => {
              doorHeld.current = true
            }}
            onClick={() => setOpen((held) => !held)}
          >
            <span className="superworker-more-word">
              {waitingHere === null ? t('tabs.more') : t(VIEW_WORDS[waitingHere])}
            </span>
            <span className="superworker-more-caret" aria-hidden="true">
              {/* The same 16-unit box the gear above is drawn in, and the same one ink: a closed
               * triangle drawn here rather than a `▾` character, whose shape and weight would be
               * whatever font the reader's machine resolved it through. */}
              <svg viewBox="0 0 16 16" width="9" height="9" aria-hidden="true">
                <path d="M2.6 6 13.4 6 8 13Z" fill="currentColor" />
              </svg>
            </span>
          </button>
          {open ? (
            /* A group rather than a menu: these are view buttons, not commands, and a `menu` role
             * would promise arrow-key roaming this row does not implement. */
            <div
              className="superworker-more-menu"
              id="superworker-more-menu"
              role="group"
              aria-label={t('tabs.more.aria')}
            >
              {waiting.map((id) => (
                <div key={id} className="superworker-more-item" data-view={id}>
                  <button
                    type="button"
                    className="superworker-more-pick"
                    aria-controls={`pane-${id}`}
                    aria-current={id === props.active ? 'page' : undefined}
                    onClick={() => {
                      /* The press removes the very control it was made on, so leaving focus where it
                       * was would leave it on nothing: the reader's next stop is where the view now
                       * stands — its tab in the row, or the door it waits behind. */
                      handBack.current = { kind: 'view', id }
                      setOpen(false)
                      props.onPick(id)
                    }}
                  >
                    {t(VIEW_WORDS[id])}
                  </button>
                  {/* A view the reader already pinned wears no pin action, whether it stands in the row
                   * or the row folded it here for want of width. Only views pinned nowhere — never the
                   * three anchors — carry the press that puts them back in the row. */}
                  {props.order.includes(id) ? null : (
                    <button
                      type="button"
                      className="superworker-more-pin"
                      aria-label={t('tabs.pin.aria', { view: t(VIEW_WORDS[id]) })}
                      title={t('tabs.pin')}
                      onClick={() => {
                        /* The row takes the view where it waits and this row leaves the menu: focus
                         * follows the view to its new seat, or to the view's tab if no room is left. */
                        handBack.current = { kind: 'view', id }
                        props.onPin(id)
                      }}
                    >
                      <PinGlyph />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
