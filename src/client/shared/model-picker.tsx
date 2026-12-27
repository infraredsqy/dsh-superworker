/**
 * The model + thinking-effort picker: one restrained trigger, and the floating layer it opens,
 * which always stands on two rows — the model, and the thinking effort beside it. A model with no
 * levels, and no model at all, keep their row: the row stays put, grayed, and says which of the
 * two it is, so the layer's shape never depends on what the current model happens to serve.
 *
 * The trigger is the reading: the model in force with its level beside it, the record's own route
 * spelled out when the catalogue dropped it, or the scope's follow/inherit word when the chain
 * states nothing. The floating layer holds two drills in place — the model row opens the
 * catalogue's search list, the effort row opens the held model's level list — with a back header
 * over each, never a sideways submenu or a third drill. The catalogue keeps the host's own order
 * grouped by provider, folds split level ids (`hydrogen-high` and siblings) into one entry whose
 * selection writes that model's default route and closes, keeps the follow/inherit choice on top
 * and a dropped route as its own row, and a pick lands this host's entry alone.
 *
 * The menu portals into `.superworker-page` or `.superworker-settings-page` (or `document.body`)
 * so card and inspector `overflow` rules never clip it while theme tokens and scoped styles still
 * apply. It positions with `position: fixed` against the visible intersection of its holding
 * scroll box and the viewport, flipping above the trigger when bottom space is tight. Closing
 * returns focus to the trigger unless the reader already moved elsewhere. Escape belongs to the
 * layer first unless an IME composition is active.
 */
import * as React from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../seams/locale.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import type { ConfigEntry } from '../../host/project-config.ts'
import type { WordKey } from '../locales/index.ts'
import {
  defaultRouteOfFolded,
  emptyWordOf,
  effortReadingOf,
  findPickerModel,
  localizedEffortWord,
  pickerGroupsOf,
  routeMatches,
  selectionOfHost,
  withRouteOfHost,
  type ConfigScope,
  type EffortOption,
  type PickerGroup,
  type PickerModel,
  type PickerHit,
  type RouteSelection,
} from './config-rows.ts'
import type { Write } from './config-form.tsx'

/** The ids of one instance's own elements; the base comes in per row, so two pickers never share an id.
 * The menu id is not the row sentence's (`describedBy` names that one): two elements, two ids. */
const menuIdOf = (base: string): string => `${base}-mdl-menu`
const listIdOf = (base: string): string => `${base}-mdl-list`
const optionIdOf = (base: string, at: number): string => `${base}-mdl-opt-${String(at)}`
const effortOptionIdOf = (base: string, at: number): string => `${base}-mdl-eopt-${String(at)}`

/** The menu's own shape, restated for the measure: the same numbers the sheet draws. */
const MENU_FALLBACK_WIDTH = 264
const PAGE_INSET = 12
const TRIGGER_GAP = 6
/** The layer never opens shorter than about one standing row: a trigger close to the measuring
 * box's edge still opens onto a row the reader sees and can press. */
const MIN_MENU_ROOM = 38
const MAX_MENU_ROOM = 465

/** Which box the open menu measures against: the closest scroll container holding the picker,
 * falling back to the settings page or panel page root. */
function measureBoxOf(root: HTMLElement): Element | null {
  return root.closest('.superworker-inspector-body')
    ?? root.closest('.superworker-cfgpage')
    ?? root.closest('.superworker-settings-page')
    ?? root.closest('.superworker-page')
}

function portalHostOf(root: HTMLElement | null): Element | null {
  return root?.closest('.superworker-page, .superworker-settings-page') ?? null
}

/** The word a scope's empty state reads for one host — the words live in `config-rows`; this face keeps them reachable from here. */
export { emptyWordOf }

/** One walkable row of the model list: the follow/inherit choice, a dropped route, or one catalogue entry. */
interface ModelRow {
  readonly value: string | null
  readonly name: string
  readonly group: string | null
  /** A folded model whose selection writes its default variant route and closes immediately. */
  readonly folded: PickerModel | null
}

export function ModelPicker(props: {
  /** The row's own name, as the trigger's accessible name. */
  readonly label: string
  /** The row sentence's id, named back by the trigger. */
  readonly describedBy?: string | undefined
  /** The config key the picks write. */
  readonly rowKey: string
  /** The DOM-id base of this instance's list elements. */
  readonly idBase: string
  readonly entry: ConfigEntry | undefined
  readonly routes: readonly ModelRoute[]
  /** The host whose entry this row writes, and the host this panel itself runs on. */
  readonly host: string
  readonly localHost: string
  readonly scope: ConfigScope
  readonly pending: boolean
  /** This host's entry is stated on the layer being edited: the follow/inherit press can take it off. */
  readonly overridden: boolean
  readonly write: Write
  /** The empty state's word, when the surface says it differently from the scope's own. */
  readonly emptyWord?: WordKey | undefined
}): React.ReactElement {
  const t = useT()
  const { rowKey, host, localHost, scope, pending, overridden, write, entry, routes } = props
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const queryRef = React.useRef<HTMLInputElement | null>(null)
  const effortListRef = React.useRef<HTMLDivElement | null>(null)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  /** An IME's candidate confirm arrives as Enter/Escape keydowns of its own: while the composition
   * stands, the menu's keys stand down, so confirming a candidate never picks or dismisses. */
  const composingRef = React.useRef(false)
  const [portalHost, setPortalHost] = React.useState<Element | null>(null)
  const [open, setOpen] = React.useState(false)
  /** Where the layer stands: the two standing rows, or one of the two lists under them. */
  const [view, setView] = React.useState<'rows' | 'models' | 'efforts'>('rows')
  const [term, setTerm] = React.useState('')
  const [hot, setHot] = React.useState(-1)
  /** The level list's own walk: where the arrows stand, so Enter and Space pick what the reader reached. */
  const [effortHot, setEffortHot] = React.useState(-1)

  const emptyWord = props.emptyWord ?? emptyWordOf(scope, localHost)
  const groups: readonly PickerGroup[] = React.useMemo(() => pickerGroupsOf(routes), [routes])
  const selection: RouteSelection | null = React.useMemo(() => selectionOfHost(entry, host, localHost), [entry, host, localHost])
  const heldHit: PickerHit | null = React.useMemo(
    () => (selection === null ? null : findPickerModel(groups, selection.model)),
    [groups, selection],
  )
  const effort = React.useMemo(() => effortReadingOf(selection, heldHit, host), [selection, heldHit, host])

  /** The trigger's reading: the model in force with its level beside it, the record's own route when the catalogue dropped it, or the scope's follow/inherit word. */
  const said = React.useMemo(() => {
    if (selection === null) return t(emptyWord)
    const base = heldHit !== null ? heldHit.model.name : selection.model
    const level = heldHit !== null && heldHit.level !== null
      ? heldHit.level.effort
      : heldHit !== null && heldHit.model.levels !== undefined && heldHit.model.defaultValue === selection.model
        ? undefined
        : selection.effort
    return level === undefined ? base : `${base} · ${localizedEffortWord(t, level)}`
  }, [selection, heldHit, t, emptyWord])

  const modelStateSaid = selection === null ? t(emptyWord) : heldHit !== null ? heldHit.model.name : selection.model
  /* The effort row's own word. A level the record holds but the catalogue never listed (a
   * hand-written effort, or one the registry dropped) reads as itself here — the same word the
   * trigger spells — and the registry's default never stands in for a word the reader bound. */
  const effortStateSaid = effort.kind === 'open'
    ? effort.current?.effort !== undefined
      ? localizedEffortWord(t, effort.current.effort)
      : selection?.effort !== undefined
        ? localizedEffortWord(t, selection.effort)
        : effort.defaultSaid !== undefined
          ? localizedEffortWord(t, effort.defaultSaid)
          : t('config.effort.model-default')
    : effort.kind === 'unsupported'
      ? t('config.effort.unsupported')
      : t('config.effort.follow-default')

  /** The model list's rows, in drawn order: the follow/inherit choice, a dropped route of its own, then the catalogue grouped by provider. */
  const rows: readonly ModelRow[] = React.useMemo(() => {
    const list: ModelRow[] = [{ value: null, name: t(emptyWord), group: null, folded: null }]
    if (selection !== null && heldHit === null) list.push({ value: selection.model, name: selection.model, group: null, folded: null })
    for (const group of groups) {
      for (const model of group.models) {
        list.push({ value: model.value, name: model.name, group: group.name, folded: model.levels !== undefined ? model : null })
      }
    }
    return list
  }, [groups, selection, heldHit, t, emptyWord])
  const matches = React.useMemo(() => routeMatches(rows, term), [rows, term])

  /* Keep the portal target attached to the closest theme/page root so selectors and tokens stay active after mount or reparenting. */
  React.useLayoutEffect(() => {
    const next = portalHostOf(rootRef.current)
    setPortalHost((prev) => (prev === next ? prev : next))
  }, [open])

  /** Place the fixed menu inside the visible intersection of its holding box and the viewport, flipping upward when bottom space is tight. */
  const position = React.useCallback((): void => {
    const root = rootRef.current
    const menu = menuRef.current
    if (root === null || menu === null) return
    const page = measureBoxOf(root)
    if (page === null || typeof page.getBoundingClientRect !== 'function') return
    const box = page.getBoundingClientRect()
    const spot = root.getBoundingClientRect()
    const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 0
    const visibleTop = vh > 0 ? Math.max(box.top, 0) : box.top
    const visibleBottom = vh > 0 ? Math.min(box.bottom, vh) : box.bottom
    const width = menu.offsetWidth > 0 ? menu.offsetWidth : MENU_FALLBACK_WIDTH
    const leftInViewport = Math.min(
      Math.max(spot.left, box.left + PAGE_INSET),
      Math.max(box.left + PAGE_INSET, box.right - width - PAGE_INSET),
    )
    const roomBelow = Math.max(0, visibleBottom - spot.bottom - TRIGGER_GAP - PAGE_INSET)
    const roomAbove = Math.max(0, spot.top - visibleTop - TRIGGER_GAP - PAGE_INSET)
    /* Clear any prior view's clamp so switching from the compact rows screen to a tall list measures full content height before deciding whether to flip. */
    menu.style.maxHeight = ''
    const list = menu.querySelector<HTMLElement>('.superworker-mdlg-list')
    const listOverflow = list !== null ? Math.max(0, list.scrollHeight - list.clientHeight) : 0
    const naturalHeight = menu.scrollHeight + listOverflow
    const desiredHeight = Math.min(MAX_MENU_ROOM, Math.max(naturalHeight, view === 'rows' ? 104 : 240))
    const openUp = roomBelow < desiredHeight && roomAbove > roomBelow
    const chosenMaxHeight = Math.min(MAX_MENU_ROOM, Math.max(MIN_MENU_ROOM, openUp ? roomAbove : roomBelow))
    menu.style.maxHeight = `${String(Math.round(chosenMaxHeight))}px`
    const measuredHeight = menu.offsetHeight > 0 ? menu.offsetHeight : (naturalHeight > 0 ? naturalHeight : desiredHeight)
    const renderedHeight = Math.min(measuredHeight, chosenMaxHeight)
    const topInViewport = openUp
      ? Math.max(visibleTop, spot.top - TRIGGER_GAP - renderedHeight)
      : spot.bottom + TRIGGER_GAP
    /* Use viewport coordinates directly when `position: fixed` has no offsetParent; otherwise adjust for the containing block. */
    const holder = menu.offsetParent
    const origin = holder !== null && typeof holder.getBoundingClientRect === 'function'
      ? holder.getBoundingClientRect()
      : { left: 0, top: 0 }
    menu.style.left = `${String(Math.round(leftInViewport - origin.left))}px`
    menu.style.top = `${String(Math.round(topInViewport - origin.top))}px`
    menu.style.maxWidth = `${String(Math.max(PAGE_INSET * 8, box.width - 2 * PAGE_INSET))}px`
  }, [view])

  /** Where the walk stands after one move: the held model on an unfiltered list — by its own value, or,
   * for a held folded variant, by the folded entry it names — and the first match once a term is in. */
  const standOn = React.useCallback((nextTerm: string): number => {
    const hits = routeMatches(rows, nextTerm)
    const first = hits[0] ?? -1
    if (selection === null || nextTerm.trim().length !== 0) return first
    const exact = rows.findIndex((row) => row.value !== null && row.value === selection.model)
    if (exact !== -1) return exact
    const folded = heldHit !== null ? rows.findIndex((row) => row.value === heldHit.model.value) : -1
    return folded !== -1 ? folded : first
  }, [rows, selection, heldHit])

  const scrollRowIntoView = React.useCallback((id: string): void => {
    const row = document.getElementById(id)
    if (row !== null && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' })
  }, [])

  const openMenu = React.useCallback((): void => {
    const nextHost = portalHostOf(rootRef.current)
    setPortalHost((prev) => (prev === nextHost ? prev : nextHost))
    setView('rows')
    setTerm('')
    setHot(-1)
    setEffortHot(-1)
    setOpen(true)
  }, [])

  /** Fold the layer; `handBack` says whether the reader should be carried to the trigger — a press
   * on it or inside the layer says yes, a close from having gone elsewhere says no. */
  const closeMenu = React.useCallback((handBack: boolean): void => {
    setOpen(false)
    setView('rows')
    setHot(-1)
    setEffortHot(-1)
    if (handBack) triggerRef.current?.focus({ preventScroll: true })
  }, [])

  const goBack = React.useCallback((): void => {
    setView('rows')
  }, [])

  const pickModelRow = React.useCallback((at: number): void => {
    const row = rows[at]
    if (row === undefined || pending) return
    closeMenu(true)
    if (row.value === null) {
      /* The follow/inherit choice is this host's road off the layer — the entry alone, never the cell. */
      if (overridden) write(rowKey, null, host)
      return
    }
    if (row.folded !== null) {
      /* Preserve the reader's chosen effort when re-selecting the already-active folded model. */
      if (heldHit !== null && heldHit.model === row.folded) return
      write(rowKey, withRouteOfHost(host, defaultRouteOfFolded(row.folded)))
      return
    }
    if (selection !== null && selection.model === row.value) return
    write(rowKey, withRouteOfHost(host, row.value))
  }, [rows, pending, closeMenu, overridden, write, rowKey, host, heldHit, selection])

  const pickEffortOption = React.useCallback((option: EffortOption): void => {
    if (pending) return
    closeMenu(true)
    const current = effort.kind === 'open' ? effort.current : null
    if (current !== null && current.kind === option.kind && current.effort === option.effort) return
    write(rowKey, option.write)
  }, [pending, closeMenu, effort, write, rowKey])

  /* A fresh entry into the level list stands on the option in force — the row that wears the check —
   * and keeps the reader's own step while it moves. */
  React.useLayoutEffect(() => {
    if (!open || view !== 'efforts') return
    if (effort.kind !== 'open') { setEffortHot(-1); return }
    const current = effort.current
    setEffortHot((held) => {
      if (held >= 0 && held < effort.options.length) return held
      const at = current === null ? 0
        : effort.options.findIndex((option) => option.kind === current.kind && option.effort === current.effort)
      return at === -1 ? 0 : at
    })
  }, [open, view, effort])

  /* While open, the layer's exits live here: outside press or focus leaving folds it without
   * stealing focus back, scroll keeps the fixed menu anchored, and resize re-measures. */
  React.useEffect(() => {
    if (!open) return undefined
    const inside = (target: unknown): boolean => {
      if (!(target instanceof window.Node)) return false
      const root = rootRef.current
      const menu = menuRef.current
      return (root !== null && root.contains(target)) || (menu !== null && menu.contains(target))
    }
    const onAway = (event: Event): void => { if (!inside(event.target)) closeMenu(false) }
    const onScroll = (event: Event): void => {
      if (event.target instanceof window.Node && menuRef.current?.contains(event.target)) return
      position()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Tab') {
        const menu = menuRef.current
        if (menu === null) return
        const focusables = [...menu.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([aria-disabled="true"]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )]
        if (focusables.length === 0) return
        event.preventDefault()
        const active = document.activeElement
        const at = active instanceof window.HTMLElement ? focusables.indexOf(active) : -1
        const next = event.shiftKey
          ? (at <= 0 ? focusables.length - 1 : at - 1)
          : (at === -1 || at === focusables.length - 1 ? 0 : at + 1)
        focusables[next]?.focus({ preventScroll: true })
        return
      }
      /* Escape belongs to the layer first: a drill steps back, the top row folds, and the key is
       * kept from the node panel under this layer. */
      if (event.key !== 'Escape' || composingRef.current || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      if (view === 'rows') closeMenu(true)
      else goBack()
    }
    document.addEventListener('pointerdown', onAway, true)
    document.addEventListener('focusin', onAway)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', position)
    window.visualViewport?.addEventListener('resize', position)
    return () => {
      document.removeEventListener('pointerdown', onAway, true)
      document.removeEventListener('focusin', onAway)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('resize', position)
    }
  }, [open, closeMenu, goBack, position, view])

  /* Re-measure whenever the open layer changes screen or filtered height. */
  React.useLayoutEffect(() => {
    if (!open) return
    position()
  }, [open, portalHost, view, matches.length, position])

  /* Hand focus to the active screen's entry control without stealing it back while filtering. */
  React.useLayoutEffect(() => {
    if (!open) return
    if (view === 'models') queryRef.current?.focus({ preventScroll: true })
    else if (view === 'efforts') effortListRef.current?.focus({ preventScroll: true })
    else menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [open, view])

  const onTriggerKeyDown = React.useCallback((event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      openMenu()
    }
  }, [openMenu])

  const onEntriesKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button.superworker-mdlg-entry')]
      .filter((button) => button.getAttribute('aria-disabled') !== 'true')
    if (buttons.length === 0) return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = at === -1
      ? (step === 1 ? 0 : buttons.length - 1)
      : (at + step + buttons.length) % buttons.length
    buttons[next]?.focus({ preventScroll: true })
  }, [])

  const onQueryKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (matches.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      const current = matches.indexOf(hot)
      const nextIndex = current === -1
        ? (step === 1 ? 0 : matches.length - 1)
        : (current + step + matches.length) % matches.length
      const at = matches[nextIndex]
      if (at === undefined) return
      setHot(at)
      scrollRowIntoView(optionIdOf(props.idBase, at))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pickModelRow(hot)
    }
  }, [matches, hot, pickModelRow, scrollRowIntoView, props.idBase])

  const onQueryChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setTerm(event.target.value)
    setHot(standOn(event.target.value))
  }, [standOn])

  /** The level list's own keys: the arrows move the walk (the scroll follows it), Enter and Space
   * pick where it stands — the same pick a press on the row lands. */
  const onEffortListKeyDown = React.useCallback((event: React.KeyboardEvent): void => {
    if (composingRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (effort.kind !== 'open' || effort.options.length === 0) return
    const options = effort.options
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const at = effortHot === -1
        ? (step === 1 ? 0 : options.length - 1)
        : (effortHot + step + options.length) % options.length
      setEffortHot(at)
      scrollRowIntoView(effortOptionIdOf(props.idBase, at))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const option = options[effortHot]
      if (option !== undefined) pickEffortOption(option)
    }
  }, [effort, effortHot, pickEffortOption, scrollRowIntoView, props.idBase])

  const where = view === 'models' ? t('config.model.menu.model') : t('config.model.menu.effort')

  const menuNode = (
    <div
      className="superworker-mdlg-menu"
      id={menuIdOf(props.idBase)}
      ref={menuRef}
      hidden={!open}
      role="dialog"
      aria-label={t('config.model.menu.aria')}
    >
      {view === 'rows' ? (
        <div className="superworker-mdlg-entries" onKeyDown={onEntriesKeyDown}>
          <button type="button" className="superworker-mdlg-entry" data-kind="model" onClick={() => { setView('models'); setTerm(''); setHot(standOn('')) }}>
            <span className="superworker-mdlg-entryname">{t('config.model.menu.model')}</span>
            <span className="superworker-mdlg-state" title={modelStateSaid}>{modelStateSaid}</span>
            <ChevronMark />
          </button>
          <button
            type="button"
            className="superworker-mdlg-entry"
            data-kind="effort"
            aria-disabled={effort.kind !== 'open' ? true : undefined}
            title={effort.kind !== 'open' ? effortStateSaid : undefined}
            onClick={() => { if (effort.kind !== 'open' || pending) return; setView('efforts'); setEffortHot(-1) }}
          >
            <span className="superworker-mdlg-entryname">{t('config.model.menu.effort')}</span>
            <span className="superworker-mdlg-state" title={effortStateSaid}>{effortStateSaid}</span>
            {effort.kind === 'open' ? <ChevronMark /> : null}
          </button>
        </div>
      ) : (
        <React.Fragment>
          <div className="superworker-mdlg-backhead">
            <button
              type="button"
              className="superworker-mdlg-back"
              aria-label={t('config.model.menu.back')}
              title={t('config.model.menu.back')}
              onClick={goBack}
            >
              <BackMark />
            </button>
            <span className="superworker-mdlg-where">{where}</span>
          </div>
          {view === 'models' ? (
            <React.Fragment>
              <div className="superworker-mdlg-find">
                <SearchMark />
                <input
                  ref={queryRef}
                  className="superworker-mdlg-query"
                  role="combobox"
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t('config.model.menu.search')}
                  aria-label={t('config.model.menu.search')}
                  aria-expanded={open}
                  aria-autocomplete="list"
                  aria-controls={listIdOf(props.idBase)}
                  aria-activedescendant={matches.includes(hot) ? optionIdOf(props.idBase, hot) : undefined}
                  value={term}
                  onChange={onQueryChange}
                  onKeyDown={onQueryKeyDown}
                  onCompositionStart={() => { composingRef.current = true }}
                  onCompositionEnd={() => { composingRef.current = false }}
                />
                {term.length === 0 ? null : (
                  <button
                    type="button"
                    className="superworker-mdlg-clear"
                    aria-label={t('config.model.menu.search.clear')}
                    onClick={() => { setTerm(''); setHot(standOn('')); queryRef.current?.focus() }}
                  >
                    <CrossMark />
                  </button>
                )}
              </div>
              <div className="superworker-mdlg-list" id={listIdOf(props.idBase)} role="listbox" aria-label={t('config.model.menu.aria')}>
                {matches.map((at, positionAt) => {
                  const row = rows[at]
                  if (row === undefined) return null
                  const picked = row.value !== null && selection !== null && (
                    row.folded !== null
                      ? heldHit !== null && heldHit.model === row.folded
                      : row.value === selection.model
                  )
                  let lead: string | null = null
                  const before = positionAt > 0 ? rows[matches[positionAt - 1] ?? -1] : undefined
                  if (row.group !== null && before?.group !== row.group) lead = row.group
                  return (
                    <React.Fragment key={`${row.value ?? 'follow'}`}>
                      {lead === null ? null : <div className="superworker-mdlg-group">{lead}</div>}
                      <div
                        role="option"
                        id={optionIdOf(props.idBase, at)}
                        aria-selected={picked}
                        className={`superworker-mdlg-row${at === hot ? ' is-hot' : ''}`}
                        title={row.folded !== null ? row.folded.name : row.value === null ? row.name : row.value}
                        // Keep focus in the search field until the click commits the option.
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => pickModelRow(at)}
                        onMouseMove={() => { if (at !== hot) setHot(at) }}
                      >
                        <span className="superworker-mdlg-name">{row.name}</span>
                        {picked ? <TickMark /> : null}
                      </div>
                    </React.Fragment>
                  )
                })}
              </div>
              {matches.length === 0 ? <p className="superworker-mdlg-empty" role="status">{t('config.model.menu.empty')}</p> : null}
            </React.Fragment>
          ) : (
            <div
              className="superworker-mdlg-list"
              ref={effortListRef}
              role="listbox"
              tabIndex={0}
              aria-label={t('config.model.menu.effort')}
              aria-activedescendant={effortHot >= 0 ? effortOptionIdOf(props.idBase, effortHot) : undefined}
              onKeyDown={onEffortListKeyDown}
            >
              {effort.kind === 'open' ? effort.options.map((option, at) => {
                const checked = effort.current !== null
                  && effort.current.kind === option.kind
                  && effort.current.effort === option.effort
                const optionWord = option.kind === 'level' && option.effort !== undefined
                  ? localizedEffortWord(t, option.effort)
                  : t('config.effort.model-default')
                return (
                  <div
                    key={`${option.kind}:${option.effort ?? 'default'}`}
                    role="option"
                    id={effortOptionIdOf(props.idBase, at)}
                    aria-selected={checked}
                    className={`superworker-mdlg-row${option.kind === 'default' ? ' is-quiet' : ''}${at === effortHot ? ' is-hot' : ''}`}
                    data-effort={option.effort ?? ''}
                    title={optionWord}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickEffortOption(option)}
                    onMouseMove={() => { if (at !== effortHot) setEffortHot(at) }}
                  >
                    <span className="superworker-mdlg-name">{optionWord}</span>
                    {checked ? <TickMark /> : null}
                  </div>
                )
              }) : null}
            </div>
          )}
        </React.Fragment>
      )}
    </div>
  )

  return (
    <div className="superworker-mdlg" ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="superworker-mdlg-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={menuIdOf(props.idBase)}
        aria-label={props.label}
        aria-describedby={props.describedBy}
        aria-disabled={pending ? true : undefined}
        aria-busy={pending ? true : undefined}
        title={said}
        onClick={() => { if (pending) return; if (open) closeMenu(true); else openMenu() }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="superworker-mdlg-said">{said}</span>
        <CaretMark open={open} />
      </button>
      {portalHost !== null ? createPortal(menuNode, portalHost) : menuNode}
    </div>
  )
}

/** The trigger's opening mark: a chevron that turns over while the layer stands open. */
function CaretMark(props: { readonly open: boolean }): React.ReactElement {
  return (
    <svg
      className="superworker-mdlg-caret"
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

/** The entry row's own mark: the chevron that says the row opens a drill. */
function ChevronMark(): React.ReactElement {
  return (
    <svg
      className="superworker-mdlg-chev"
      viewBox="0 0 14 14"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5.5 3.5 3.5 3.5-3.5 3.5" />
    </svg>
  )
}

/** The back header's own mark: the chevron that says the drill returns. */
function BackMark(): React.ReactElement {
  return (
    <svg
      viewBox="0 0 14 14"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8.5 3.5 5 7l3.5 3.5" />
    </svg>
  )
}

/** The search field's own mark. */
function SearchMark(): React.ReactElement {
  return (
    <svg
      className="superworker-mdlg-mark"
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
      className="superworker-mdlg-tick"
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
