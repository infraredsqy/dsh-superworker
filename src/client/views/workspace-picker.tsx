/**
 * The workspace selector at the top of the panel: the pill trigger in the header's nameplate row,
 * and the search list it opens. The candidate list is DSH's own (`seams/workspaces.ts`); this view
 * only reads it — nothing here creates, renames or groups a workspace, and the ungrouped bucket
 * stays the panel's own reading of "no workspace holds this session".
 *
 * The trigger is the reading: the picked workspace's name, its full path on the `title`, and the
 * caret that says it opens. The list is the picker's whole point — workspaces are told apart by
 * their paths, the term filters over both name and path, the picked row carries the check, and the
 * keyboard walks the rows without ever leaving the search field (a combobox with
 * `aria-activedescendant`). Closing returns the focus to the trigger, except when the reader has
 * already gone somewhere else on their own.
 *
 * The list is positioned against the page, not the window: the component measures the room between
 * the trigger and the page's own bottom edge, so the panel's height — not the viewport's — decides
 * how far the list may reach, and a soft keyboard squeezing the host re-measures instead of
 * scrolling the list out of reach.
 */
import * as React from 'react'
import { useT } from '../seams/locale.ts'
import type { WorkspaceChoice } from '../seams/workspaces.ts'

/** One row the list can hold: a real workspace, or the ungrouped bucket. */
interface WorkspaceRow {
  readonly workspaceId: string
  readonly title: string
  readonly path: string
}

/** The ids of the list's elements — one selector instance stands per panel, so the ids are fixed. */
const LIST_ID = 'superworker-space-list'
const QUERY_ID = 'superworker-space-query'
const OPTION_ID = 'superworker-space-opt-'

/** The menu's own shape, restated for the measure: the same numbers the sheet draws. */
const MENU_FALLBACK_WIDTH = 332
const PAGE_INSET = 12
const TRIGGER_GAP = 6
const MIN_MENU_ROOM = 112
const MAX_MENU_ROOM = 465

/**
 * Fold one text the way both sides of a search compare: case-insensitive, and a Windows spelling
 * compares equal to its slash spelling, so a path fragment finds its workspace however the reader
 * types the separators.
 */
const foldOf = (text: string): string => text.trim().toLowerCase().replaceAll('\\', '/')

/**
 * Which rows a term keeps, in the list's own order. An empty term keeps everything; otherwise a row
 * survives when its name or its path carries the term. Pure, so the open list and the tests judge
 * the same arithmetic.
 */
export function workspaceMatches(
  rows: ReadonlyArray<{ readonly title: string; readonly path: string }>,
  term: string,
): number[] {
  const folded = foldOf(term)
  const hits: number[] = []
  for (let at = 0; at < rows.length; at += 1) {
    const row = rows[at]
    if (row === undefined) continue
    if (folded.length === 0) hits.push(at)
    else if (foldOf(row.title).includes(folded) || foldOf(row.path).includes(folded)) hits.push(at)
  }
  return hits
}

export function WorkspacePicker(props: {
  /** The workspaces to pick from, in DSH's own order. The caller renders nothing when it is empty. */
  readonly items: readonly WorkspaceChoice[]
  /**
   * This mount carries no session identity: the list is the read's whole address, so the ungrouped
   * bucket (a session-side reading) is not offered, and a missing pick reads "nothing picked"
   * rather than the ungrouped bucket's word.
   */
  readonly sessionless?: boolean | undefined
  /** The picked workspace's id as the header holds it; `''` is the ungrouped bucket. */
  readonly chosenId: string
  /** The pick write: handed the picked row's id, or `''` for the ungrouped bucket. */
  readonly onPick: (workspaceId: string) => void
}): React.ReactElement {
  const t = useT()
  const { items, chosenId, onPick } = props
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const queryRef = React.useRef<HTMLInputElement | null>(null)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  /** An IME's candidate confirm arrives as Enter/Escape keydowns of its own: while the composition
   * stands, the menu's keys stand down, so confirming a candidate never switches a workspace. */
  const composingRef = React.useRef(false)
  const [open, setOpen] = React.useState(false)
  const [term, setTerm] = React.useState('')
  const [hot, setHot] = React.useState(-1)

  const sessionless = props.sessionless === true
  const chosen = items.find((item) => item.workspaceId === chosenId)
  /* The rows the list holds: DSH's workspaces in its own order, and the ungrouped bucket last —
   * the pile of sessions belonging to no workspace, which DSH itself calls "ungrouped". */
  const rows: readonly WorkspaceRow[] = React.useMemo(() => {
    const list: WorkspaceRow[] = items.map((item) => ({ workspaceId: item.workspaceId, title: item.title, path: item.path }))
    if (!sessionless) list.push({ workspaceId: '', title: t('workspace.ungrouped'), path: '' })
    return list
  }, [items, sessionless, t])
  const chosenAt = chosen === undefined ? items.length : items.indexOf(chosen)
  const matches = React.useMemo(() => workspaceMatches(rows, term), [rows, term])

  /** The measure: put the menu inside the page's own room, under the trigger. The page, not the
   * window, is the box the panel lives in — the same reason the sheets never touch `vh`. */
  const position = React.useCallback((): void => {
    const root = rootRef.current
    const menu = menuRef.current
    if (root === null || menu === null) return
    const page = root.closest('.superworker-page')
    if (page === null || typeof page.getBoundingClientRect !== 'function') return
    const box = page.getBoundingClientRect()
    const spot = root.getBoundingClientRect()
    const width = menu.offsetWidth > 0 ? menu.offsetWidth : MENU_FALLBACK_WIDTH
    const left = Math.min(Math.max(spot.left - box.left, PAGE_INSET), Math.max(PAGE_INSET, box.width - width - PAGE_INSET))
    const top = spot.bottom - box.top + TRIGGER_GAP
    const room = Math.max(MIN_MENU_ROOM, Math.min(MAX_MENU_ROOM, box.bottom - spot.bottom - 2 * PAGE_INSET))
    menu.style.left = `${left}px`
    menu.style.top = `${top}px`
    menu.style.maxHeight = `${room}px`
    menu.style.maxWidth = `${Math.max(PAGE_INSET * 8, box.width - 2 * PAGE_INSET)}px`
  }, [])

  /** Where the walk stands after one move: the picked row on an unfiltered list, the first match
   * once a term is in — the same reading every way the term arrives. */
  const standOn = React.useCallback((nextTerm: string): number => {
    const hits = workspaceMatches(rows, nextTerm)
    return nextTerm.trim().length === 0 && hits.includes(chosenAt) ? chosenAt : hits[0] ?? -1
  }, [rows, chosenAt])

  const scrollRowIntoView = React.useCallback((at: number): void => {
    const row = document.getElementById(`${OPTION_ID}${at}`)
    if (row !== null && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
  }, [])

  const openMenu = React.useCallback((): void => {
    setTerm('')
    setHot(standOn(''))
    setOpen(true)
  }, [standOn])

  /** Fold the menu; `handBack` says whether the reader should be carried to the trigger — a press
   * on it or inside the list says yes, a close from having gone elsewhere says no. */
  const closeMenu = React.useCallback((handBack: boolean): void => {
    setOpen(false)
    setHot(-1)
    if (handBack) triggerRef.current?.focus({ preventScroll: true })
  }, [])

  const pickAt = React.useCallback((at: number): void => {
    const row = rows[at]
    if (row === undefined) return
    closeMenu(true)
    /* Picking the row that already stands changes nothing: an implicit follow stays implicit. */
    if (row.workspaceId !== chosenId) onPick(row.workspaceId)
  }, [rows, chosenId, onPick, closeMenu])

  /* While open, the menu's own exits live here: outside press or focus leaving folds it without
   * stealing the focus back, Escape folds it with the hand-back, and a resize — the window's or the
   * soft keyboard's — re-measures. */
  React.useEffect(() => {
    if (!open) return undefined
    const inside = (target: unknown): boolean => {
      const root = rootRef.current
      return root !== null && target instanceof Node && root.contains(target)
    }
    const onAway = (event: Event): void => { if (!inside(event.target)) closeMenu(false) }
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      closeMenu(true)
    }
    document.addEventListener('pointerdown', onAway, true)
    document.addEventListener('focusin', onAway)
    document.addEventListener('keydown', onEscape)
    window.addEventListener('resize', position)
    window.visualViewport?.addEventListener('resize', position)
    return () => {
      document.removeEventListener('pointerdown', onAway, true)
      document.removeEventListener('focusin', onAway)
      document.removeEventListener('keydown', onEscape)
      window.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('resize', position)
    }
  }, [open, closeMenu, position])

  /* The measure needs the menu laid out; run it before the open frame paints, then hand the field
   * the focus so typing starts where the list is. */
  React.useLayoutEffect(() => {
    if (!open) return
    position()
    queryRef.current?.focus({ preventScroll: true })
  }, [open, position])

  const onTriggerKeyDown = React.useCallback((event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openMenu()
    }
  }, [openMenu])

  const onQueryKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (composingRef.current || event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (matches.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      const at = matches[(matches.indexOf(hot) + step + matches.length) % matches.length]
      if (at === undefined) return
      setHot(at)
      scrollRowIntoView(at)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pickAt(hot)
    }
  }, [matches, hot, pickAt, scrollRowIntoView])

  const onQueryChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setTerm(event.target.value)
    setHot(standOn(event.target.value))
  }, [standOn])

  const unpickedWord = sessionless ? t('workspace.unpicked') : t('workspace.ungrouped')
  const said = chosen === undefined || chosen.path.length === 0 ? chosen?.title ?? unpickedWord : chosen.path

  return (
    <div className="superworker-space" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="superworker-space-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={LIST_ID}
        title={said}
        onClick={() => { if (open) closeMenu(true); else openMenu() }}
        onKeyDown={onTriggerKeyDown}
      >
        <SpaceMark kind={chosen === undefined && !sessionless ? 'ungrouped' : 'workspace'} />
        <span className="superworker-space-name">{chosen?.title ?? unpickedWord}</span>
        <CaretMark open={open} />
      </button>
      <div className="superworker-space-menu" ref={menuRef} hidden={!open}>
        <div className="superworker-space-find">
          <SearchMark />
          <input
            ref={queryRef}
            id={QUERY_ID}
            className="superworker-space-query"
            role="combobox"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={t('workspace.search')}
            aria-label={t('workspace.aria')}
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls={LIST_ID}
            aria-activedescendant={matches.includes(hot) ? `${OPTION_ID}${hot}` : undefined}
            value={term}
            onChange={onQueryChange}
            onKeyDown={onQueryKeyDown}
            onCompositionStart={() => { composingRef.current = true }}
            onCompositionEnd={() => { composingRef.current = false }}
          />
          {term.length === 0 ? null : (
            <button
              type="button"
              className="superworker-space-clear"
              aria-label={t('workspace.search.clear')}
              onClick={() => { setTerm(''); setHot(standOn('')); queryRef.current?.focus() }}
            >
              <CrossMark />
            </button>
          )}
        </div>
        <div className="superworker-space-list" id={LIST_ID} role="listbox" aria-label={t('workspace.aria')}>
          {matches.map((at) => {
            const row = rows[at]
            if (row === undefined) return null
            const picked = at === chosenAt
            return (
              <div
                key={row.workspaceId === '' ? 'ungrouped' : row.workspaceId}
                role="option"
                id={`${OPTION_ID}${at}`}
                aria-selected={picked}
                className={`superworker-space-row${row.path.length === 0 ? ' is-ungrouped' : ''}${at === hot ? ' is-hot' : ''}`}
                title={row.path.length === 0 ? row.title : row.path}
                onClick={() => pickAt(at)}
                onMouseMove={() => { if (at !== hot) setHot(at) }}
              >
                <SpaceMark kind={row.path.length === 0 ? 'ungrouped' : 'workspace'} />
                <span className="superworker-space-who">
                  <b className="superworker-space-title">{row.title}</b>
                  {row.path.length === 0 ? null : <small className="superworker-space-path">{row.path}</small>}
                </span>
                {picked ? <TickMark /> : null}
              </div>
            )
          })}
        </div>
        {matches.length === 0 ? <p className="superworker-space-empty" role="status">{t('workspace.empty')}</p> : null}
      </div>
    </div>
  )
}

/** The mark before a row's name: the folder for a workspace, the loose squares for the ungrouped
 * bucket — the same 17-box drawing the caret and the ticks are, so the menu carries one set. */
function SpaceMark(props: { readonly kind: 'workspace' | 'ungrouped' }): React.ReactElement {
  return (
    <svg
      className="superworker-space-mark"
      viewBox="0 0 18 18"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {props.kind === 'workspace' ? (
        <path d="M2.5 5.2c0-.9.7-1.6 1.6-1.6h3.1l1.6 1.8h5.1c.9 0 1.6.7 1.6 1.6v6.4c0 .9-.7 1.6-1.6 1.6H4.1c-.9 0-1.6-.7-1.6-1.6z" />
      ) : (
        <path d="M3 3.5h4.6v4.6H3zM10.4 9.9H15v4.6h-4.6zM10.4 5.8H15M5.3 10v.1" />
      )}
    </svg>
  )
}

/** The trigger's opening mark: a chevron that turns over while the list stands open. */
function CaretMark(props: { readonly open: boolean }): React.ReactElement {
  return (
    <svg
      className="superworker-space-caret"
      viewBox="0 0 14 14"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-open={props.open || undefined}
    >
      <path d="M3.5 5.5 7 9l3.5-3.5" />
    </svg>
  )
}

/** The search field's own mark. */
function SearchMark(): React.ReactElement {
  return (
    <svg
      className="superworker-space-mark"
      viewBox="0 0 18 18"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="7.8" cy="7.8" r="4.6" />
      <path d="m11.2 11.2 4 4" />
    </svg>
  )
}

/** The clear-the-term hand's mark. */
function CrossMark(): React.ReactElement {
  return (
    <svg
      viewBox="0 0 15 15"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 4l7 7M11 4l-7 7" />
    </svg>
  )
}

/** The picked row's own mark: the check that says the list stands here. */
function TickMark(): React.ReactElement {
  return (
    <svg
      className="superworker-space-tick"
      viewBox="0 0 18 18"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m3.5 9.5 3.8 3.8 7.2-7.6" />
    </svg>
  )
}
