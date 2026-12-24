/**
 * The model + thinking-effort picker: one restrained trigger, and the floating layer it opens,
 * which always stands on two rows — the model, and the thinking effort beside it. A model with no
 * levels, and no model at all, keep their row: the row stays put, grayed, and says which of the
 * two it is, so the layer's shape never depends on what the current model happens to serve.
 *
 * The trigger is the reading: the model in force with its level beside it, the record's own route
 * spelled out when the catalogue dropped it, or the scope's follow/inherit word when the chain
 * states nothing. The floating layer drills in place — the model row opens the catalogue's search
 * list, the effort row opens the level list — with a back header over each, never a sideways
 * submenu. The catalogue keeps the host's own order grouped by provider, folds a host's split
 * level ids (`hydrogen-high` and its siblings) into one entry whose press opens the level list,
 * keeps the follow/inherit choice on top and a dropped route as its own row, and a pick lands
 * this host's entry alone.
 *
 * The list is positioned against the box that visibly holds it — the node panel's own form body
 * when the picker stands in that panel (the panel clips at its rounded edge, and its height is
 * its content's, not the page's), else the page that holds the picker (the panel's page, or the
 * settings page this component also stands in): the component measures the room between the
 * trigger and that box's bottom edge, so the holder's height — not the viewport's — decides how
 * far the list may reach. Closing returns the focus to the trigger, except when the reader has
 * already gone somewhere else on their own. Escape belongs to the layer first — a drill steps
 * back, an open top row folds, and the node panel under it never hears the key. While an IME
 * composition stands, the list's keys stand down with it.
 */
import * as React from 'react'
import { useT } from '../seams/locale.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import type { ConfigEntry } from '../../host/project-config.ts'
import type { WordKey } from '../locales/index.ts'
import {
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
 * box's own bottom edge still opens onto a row the reader sees and can press, and the box's own
 * scroll — never the window's — carries the small spill that costs. */
const MIN_MENU_ROOM = 38
const MAX_MENU_ROOM = 465

/** Which box the open menu measures against: the node panel's own form body when the picker stands
 * in it — the panel clips at its own edge and its height is its content's — else the page that
 * holds the picker (the panel's page, or the settings page this component also stands in). */
function measureBoxOf(root: HTMLElement): Element | null {
  return root.closest('.superworker-inspector-body') ?? root.closest('.superworker-page') ?? root.closest('.superworker-settings-page')
}

/** The word a scope's empty state reads for one host — the words live in `config-rows`; this face keeps them reachable from here. */
export { emptyWordOf }

/** One walkable row of the model list: the follow/inherit choice, a dropped route, or one catalogue entry. */
interface ModelRow {
  readonly value: string | null
  readonly name: string
  readonly group: string | null
  /** A folded model: the press opens its level list instead of writing. */
  readonly drill: PickerModel | null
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
   * stands, the menu's keys stand down, so confirming a candidate never picks a model. */
  const composingRef = React.useRef(false)
  const [open, setOpen] = React.useState(false)
  /** Where the layer stands: the two rows, or one of the two drills under them; `back` names where a drill returns to. */
  const [view, setView] = React.useState<'rows' | 'models' | 'efforts'>('rows')
  const [back, setBack] = React.useState<'rows' | 'models'>('rows')
  const [drill, setDrill] = React.useState<PickerModel | null>(null)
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
  /** The level list the layer is standing on: the held model's own, or the folded one the model list drilled into. */
  const effortView = React.useMemo(() => {
    if (drill === null) return effort
    const onDrill = heldHit !== null && heldHit.model === drill
    const synthetic: RouteSelection = { model: drill.defaultValue ?? drill.levels?.[0]?.value ?? '' }
    return effortReadingOf(onDrill ? selection : synthetic, { model: drill, level: onDrill && heldHit !== null ? heldHit.level : null }, host)
  }, [drill, effort, heldHit, selection, host])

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
    const list: ModelRow[] = [{ value: null, name: t(emptyWord), group: null, drill: null }]
    if (selection !== null && heldHit === null) list.push({ value: selection.model, name: selection.model, group: null, drill: null })
    for (const group of groups) {
      for (const model of group.models) {
        list.push({ value: model.value, name: model.name, group: group.name, drill: model.levels !== undefined ? model : null })
      }
    }
    return list
  }, [groups, selection, heldHit, t, emptyWord])
  const matches = React.useMemo(() => routeMatches(rows, term), [rows, term])

  /** The measure: put the menu inside the measuring box's own room, under the trigger. The box, not
   * the window, is the frame the picker lives in — the same reason the sheets never touch `vh`. */
  const position = React.useCallback((): void => {
    const root = rootRef.current
    const menu = menuRef.current
    if (root === null || menu === null) return
    const page = measureBoxOf(root)
    if (page === null || typeof page.getBoundingClientRect !== 'function') return
    const box = page.getBoundingClientRect()
    const spot = root.getBoundingClientRect()
    const width = menu.offsetWidth > 0 ? menu.offsetWidth : MENU_FALLBACK_WIDTH
    const leftInBox = Math.min(Math.max(spot.left - box.left, PAGE_INSET), Math.max(PAGE_INSET, box.width - width - PAGE_INSET))
    const topInBox = spot.bottom - box.top + TRIGGER_GAP
    /* The room is the box's own remainder under the trigger, capped at the menu's reach and
     * floored at about one row: a trigger within one inset of the box's bottom edge still opens a
     * layer the reader can see and reach, instead of a zero-height shell that took the focus. */
    const room = Math.min(MAX_MENU_ROOM, Math.max(MIN_MENU_ROOM, box.bottom - spot.bottom - 2 * PAGE_INSET))
    /* The style coordinates are the offset parent's, the measure the box's: correct by the distance
     * between the two, so the menu lands inside the box whatever element between them is positioned. */
    const holder = menu.offsetParent
    const origin = holder !== null && typeof holder.getBoundingClientRect === 'function'
      ? holder.getBoundingClientRect()
      : { left: 0, top: 0 }
    menu.style.left = `${String(Math.round(leftInBox + box.left - origin.left))}px`
    menu.style.top = `${String(Math.round(topInBox + box.top - origin.top))}px`
    menu.style.maxHeight = `${String(room)}px`
    menu.style.maxWidth = `${String(Math.max(PAGE_INSET * 8, box.width - 2 * PAGE_INSET))}px`
  }, [])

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
    setView('rows')
    setBack('rows')
    setDrill(null)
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
    setDrill(null)
    setHot(-1)
    setEffortHot(-1)
    if (handBack) triggerRef.current?.focus({ preventScroll: true })
  }, [])

  const goBack = React.useCallback((): void => {
    setDrill(null)
    setView(back)
    if (back === 'models') {
      setTerm('')
      setHot(standOn(''))
    }
  }, [back, standOn])

  const pickModelRow = React.useCallback((at: number): void => {
    const row = rows[at]
    if (row === undefined || pending) return
    /* A folded model has no level-free answer of its own: the press drills to its level list. */
    if (row.drill !== null) {
      setDrill(row.drill)
      setBack('models')
      setView('efforts')
      setEffortHot(-1)
      return
    }
    closeMenu(true)
    if (row.value === null) {
      /* The follow/inherit choice is this host's road off the layer — the entry alone, never the cell. */
      if (overridden) write(rowKey, null, host)
      return
    }
    if (selection !== null && selection.model === row.value) return
    write(rowKey, withRouteOfHost(host, row.value))
  }, [rows, pending, closeMenu, overridden, write, rowKey, host, selection])

  const pickEffortOption = React.useCallback((option: EffortOption): void => {
    if (pending) return
    closeMenu(true)
    /* The same-value skip reads the held state alone: on a drill the model list just opened, the
     * row's reading is synthetic (the folded model's own default), so "the check is already there"
     * says nothing about what the layer holds — a new drill's pick always writes. */
    const held = drill === null || (heldHit !== null && heldHit.model === drill)
    const current = held && effortView.kind === 'open' ? effortView.current : null
    if (current !== null && current.kind === option.kind && current.effort === option.effort) return
    write(rowKey, option.write)
  }, [pending, closeMenu, drill, heldHit, effortView, write, rowKey])

  /* A fresh entry into the level list stands on the option in force — the row that wears the check —
   * and keeps the reader's own step while it moves. */
  React.useLayoutEffect(() => {
    if (!open || view !== 'efforts') return
    if (effortView.kind !== 'open') { setEffortHot(-1); return }
    const current = effortView.current
    setEffortHot((held) => {
      if (held >= 0 && held < effortView.options.length) return held
      const at = current === null ? 0
        : effortView.options.findIndex((option) => option.kind === current.kind && option.effort === current.effort)
      return at === -1 ? 0 : at
    })
  }, [open, view, effortView])

  /* While open, the layer's own exits live here: outside press or focus leaving folds it without
   * stealing the focus back, and a resize — the window's or the soft keyboard's — re-measures. */
  React.useEffect(() => {
    if (!open) return undefined
    const inside = (target: unknown): boolean => {
      const root = rootRef.current
      return root !== null && target instanceof window.Node && root.contains(target)
    }
    const onAway = (event: Event): void => { if (!inside(event.target)) closeMenu(false) }
    const onEscape = (event: KeyboardEvent): void => {
      /* Escape belongs to the layer first: a drill steps back, the top row folds, and the key is
       * kept from the node panel under this layer — the panel's own way out waits for a press the
       * layer did not take. */
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      if (view === 'rows') closeMenu(true)
      else goBack()
    }
    document.addEventListener('pointerdown', onAway, true)
    document.addEventListener('focusin', onAway)
    document.addEventListener('keydown', onEscape, true)
    window.addEventListener('resize', position)
    window.visualViewport?.addEventListener('resize', position)
    return () => {
      document.removeEventListener('pointerdown', onAway, true)
      document.removeEventListener('focusin', onAway)
      document.removeEventListener('keydown', onEscape, true)
      window.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('resize', position)
    }
  }, [open, closeMenu, goBack, position, view])

  /* The measure needs the menu laid out; run it before the open frame paints, then hand the first
   * stop the focus: the search field on the model list, the level list itself on the efforts view,
   * the layer's own first control otherwise. */
  React.useLayoutEffect(() => {
    if (!open) return
    position()
    if (view === 'models') queryRef.current?.focus({ preventScroll: true })
    else if (view === 'efforts') effortListRef.current?.focus({ preventScroll: true })
    else menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  }, [open, view, position])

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
      scrollRowIntoView(optionIdOf(props.idBase, at))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pickModelRow(hot)
    }
  }, [matches, hot, pickModelRow, scrollRowIntoView])

  const onQueryChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>): void => {
    setTerm(event.target.value)
    setHot(standOn(event.target.value))
  }, [standOn])

  /** The level list's own keys: the arrows move the walk (the scroll follows it), Enter and Space
   * pick where it stands — the same pick a press on the row lands. */
  const onEffortListKeyDown = React.useCallback((event: React.KeyboardEvent): void => {
    if (composingRef.current || event.nativeEvent.isComposing) return
    if (effortView.kind !== 'open' || effortView.options.length === 0) return
    const options = effortView.options
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const at = (effortHot + step + options.length) % options.length
      setEffortHot(at)
      scrollRowIntoView(effortOptionIdOf(props.idBase, at))
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const option = options[effortHot]
      if (option !== undefined) pickEffortOption(option)
    }
  }, [effortView, effortHot, pickEffortOption, scrollRowIntoView, props.idBase])

  const where = view === 'models' ? t('config.model.menu.model') : drill !== null ? drill.name : t('config.model.menu.effort')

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
      <div
        className="superworker-mdlg-menu"
        id={menuIdOf(props.idBase)}
        ref={menuRef}
        hidden={!open}
        role="dialog"
        aria-label={t('config.model.menu.aria')}
      >
        {view === 'rows' ? (
          <div className="superworker-mdlg-entries">
            <button type="button" className="superworker-mdlg-entry" data-kind="model" onClick={() => { setBack('rows'); setView('models'); setTerm(''); setHot(standOn('')) }}>
              <span className="superworker-mdlg-entryname">{t('config.model.menu.model')}</span>
              <span className="superworker-mdlg-state">{modelStateSaid}</span>
              <ChevronMark />
            </button>
            <button
              type="button"
              className="superworker-mdlg-entry"
              data-kind="effort"
              aria-disabled={effort.kind !== 'open' ? true : undefined}
              title={effort.kind !== 'open' ? effortStateSaid : undefined}
              onClick={() => { if (effort.kind !== 'open' || pending) return; setDrill(null); setBack('rows'); setView('efforts'); setEffortHot(-1) }}
            >
              <span className="superworker-mdlg-entryname">{t('config.model.menu.effort')}</span>
              <span className="superworker-mdlg-state">{effortStateSaid}</span>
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
                  {matches.map((at, position) => {
                    const row = rows[at]
                    if (row === undefined) return null
                    const picked = row.value !== null && selection !== null && row.drill === null && row.value === selection.model
                    let lead: string | null = null
                    const before = position > 0 ? rows[matches[position - 1] ?? -1] : undefined
                    if (row.group !== null && before?.group !== row.group) lead = row.group
                    return (
                      <React.Fragment key={`${row.value ?? 'follow'}`}>
                        {lead === null ? null : <div className="superworker-mdlg-group">{lead}</div>}
                        <div
                          role="option"
                          id={optionIdOf(props.idBase, at)}
                          aria-selected={picked}
                          className={`superworker-mdlg-row${row.drill !== null ? ' is-drill' : ''}${at === hot ? ' is-hot' : ''}`}
                          title={row.drill !== null ? row.drill.name : row.value === null ? row.name : row.value}
                          onClick={() => pickModelRow(at)}
                          onMouseMove={() => { if (at !== hot) setHot(at) }}
                        >
                          <span className="superworker-mdlg-name">{row.name}</span>
                          {row.drill !== null ? <ChevronMark /> : picked ? <TickMark /> : null}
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
                {effortView.kind === 'open' ? effortView.options.map((option, at) => {
                  const checked = effortView.current !== null
                    && effortView.current.kind === option.kind
                    && effortView.current.effort === option.effort
                  const optionWord = option.kind === 'level' && option.effort !== undefined
                    ? localizedEffortWord(t, option.effort)
                    : t('config.effort.model-default')
                  return (
                    <div
                      key={`${option.kind}:${option.effort ?? 'default'}`}
                      role="option"
                      id={effortOptionIdOf(props.idBase, at)}
                      aria-selected={checked}
                      className={`superworker-mdlg-row${at === 0 ? ' is-quiet' : ''}${at === effortHot ? ' is-hot' : ''}`}
                      data-effort={option.effort ?? ''}
                      title={optionWord}
                      onClick={() => pickEffortOption(option)}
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
