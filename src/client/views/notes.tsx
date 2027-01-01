/**
 * The instruction book pane: scope-grouped cards connected by quiet branch arms, with the scope
 * switch mounted in the shell's nav-row toolbox whenever archived history exists.
 *
 * The layout matches V15 (`?view=notes`): global rules stand first, followed by each cycle's rules
 * in record order, keeping the model's ordering (`groupInstructions`). Search, progressive slicing,
 * sticky collapsible scope headers, and compact-container adaptation follow the issue pool's
 * conventions. Only the single opened full-text reader modal mounts when requested, and a
 * read-only seat renders every instruction verbatim with no buttons inside the card.
 *
 * All writes flow up through shell callbacks; delete only opens the shell's confirmation modal.
 */
import * as React from 'react'
import type { InstructionScope } from '../../host/gateway.ts'
import type { CycleReading, InstructionReading, ProjectReading } from '../../model/index.ts'
import { dayParts } from '../../model/index.ts'
import { LaunchCorner } from './launch-corner.tsx'
import type { Translate } from '../seams/locale.ts'
import { useT } from '../seams/locale.ts'
import { lineName } from '../shared/nodes.ts'
import { dayLabel, instructionScopeWord, timeOf } from '../shared/words.ts'
import { CornerForm, ModalShell, PaneFrame, Seg } from '../shared/widgets.tsx'
import { usePaneTools } from './view-tools.tsx'
import {
  NOTE_SLICE_STEP,
  filterInstructionGroups,
  isLongNote,
  isNoteGroupExpanded,
  noteActionSnippet,
  noteCountsOf,
  noteGroupKeyOf,
  noteGroupMeta,
  resolveNoteFocusId,
} from './notes-rows.ts'

const GLOBAL_VALUE = 'global'
const COMPACT_WIDTH = 730
const DENSE_AUTO_THRESHOLD = 30
const VOID_LOCK_MS = 250

type ModeKey = 'live' | 'all'

interface ModeMemory {
  pickedId: string | null
  scrollTop: number
}

interface ScopeChoice {
  readonly value: string
  readonly label: string
  readonly scope: InstructionScope
  readonly cycle: string
}

function scopeChoices(t: Translate, cycles: readonly CycleReading[]): readonly ScopeChoice[] {
  const out: ScopeChoice[] = [{ value: GLOBAL_VALUE, label: t('common.global'), scope: 'global', cycle: '' }]
  for (const cycle of cycles) {
    const base = lineName(cycle.title, cycle.id)
    const label = cycle.state === 'archived' ? `${base} (${t('notes.archived-mark')})` : base
    out.push({ value: `cycle:${cycle.id}`, label, scope: 'cycle', cycle: cycle.id })
  }
  return out
}

function findNoteCard(root: HTMLElement, id: string): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>('[data-note]')) {
    if (el.getAttribute('data-note') === id) return el
  }
  return null
}

function isThenable(value: unknown): value is Promise<unknown> {
  return value !== null && typeof value === 'object' && typeof (value as { then?: unknown }).then === 'function'
}

/** Tracks in-flight row action keys (`action:id`) to prevent duplicate rapid clicks. */
function usePendingActions(project: ProjectReading | null) {
  const [pending, setPending] = React.useState<ReadonlySet<string>>(() => new Set())
  const timers = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const mounted = React.useRef(true)

  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      for (const timer of timers.current.values()) clearTimeout(timer)
      timers.current.clear()
    }
  }, [])

  const clearKey = React.useCallback((key: string): void => {
    const timer = timers.current.get(key)
    if (timer !== undefined) {
      clearTimeout(timer)
      timers.current.delete(key)
    }
    if (!mounted.current) return
    setPending((prev) => {
      if (!prev.has(key)) return prev
      const next = new Set(prev)
      next.delete(key)
      return next
    })
  }, [])

  React.useEffect(() => {
    if (timers.current.size === 0) return
    for (const key of [...timers.current.keys()]) clearKey(key)
  }, [project, clearKey])

  const run = React.useCallback((key: string, invoke: () => void | Promise<unknown>): void => {
    if (pending.has(key)) return
    setPending((prev) => {
      const next = new Set(prev)
      next.add(key)
      return next
    })
    let result: void | Promise<unknown>
    try {
      result = invoke()
    } catch {
      clearKey(key)
      return
    }
    if (isThenable(result)) {
      void result.then(() => clearKey(key), () => clearKey(key))
      return
    }
    const timer = setTimeout(() => clearKey(key), VOID_LOCK_MS)
    timers.current.set(key, timer)
  }, [pending, clearKey])

  return { pending, run }
}

function FolderIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 4.5a1 1 0 0 1 1-1h3.2l1.4 1.5H13a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
    </svg>
  )
}

function BranchIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7v1.5a2 2 0 0 1-2 2H4.5" />
    </svg>
  )
}

function BookIcon(): React.ReactElement {
  return (
    <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 2.5h8.5a1 1 0 0 1 1 1v10H4a1 1 0 0 1-1-1z" />
      <path d="M3 11.5a1 1 0 0 1 1-1h8.5M5.5 5.5h4.5" />
    </svg>
  )
}

function SearchIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </svg>
  )
}

function CrosshairIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      <circle cx="8" cy="8" r="4.5" />
      <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2" />
    </svg>
  )
}

function CloseIcon(): React.ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  )
}

function ChevronIcon(props: { readonly open: boolean }): React.ReactElement {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={props.open ? 'M3.5 6l4.5 4.5L12.5 6' : 'M6 3.5l4.5 4.5L6 12.5'} />
    </svg>
  )
}

function ListDensityIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
      <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
    </svg>
  )
}

function WideDensityIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="11" height="4.5" rx="1" />
    </svg>
  )
}

/** The full layout of the notes pane: shell toolbox switch, search, grouped column, reader, and corner form. */
export function NotesPane(props: {
  readonly active: boolean
  readonly noNodes: boolean
  readonly project: ProjectReading | null
  readonly readonly?: boolean | undefined
  readonly showArchived: boolean
  readonly onShowArchived: (on: boolean) => void
  readonly onAdd: (text: string, scope: InstructionScope, cycle: string) => Promise<boolean>
  readonly onArchive: (id: string) => void | Promise<unknown>
  readonly onRevive: (id: string) => void | Promise<unknown>
  readonly onDelete: (instruction: InstructionReading) => void
}): React.ReactElement {
  const t = useT()
  const readonly = props.readonly === true
  const cycles = props.project?.cycles ?? []
  const instructions = props.project?.instructions ?? []
  const counts = React.useMemo(() => noteCountsOf(instructions), [instructions])
  const mode: ModeKey = props.showArchived ? 'all' : 'live'

  const [query, setQuery] = React.useState('')
  const [folds, setFolds] = React.useState<Readonly<Record<string, boolean>>>({})
  const [limits, setLimits] = React.useState<Readonly<Record<string, number>>>({})
  const [pickedByMode, setPickedByMode] = React.useState<Record<ModeKey, string | null>>({
    live: null,
    all: null,
  })
  const [denseChoice, setDenseChoice] = React.useState<boolean | null>(null)
  const [compact, setCompact] = React.useState(false)
  const [viewing, setViewing] = React.useState<InstructionReading | null>(null)

  const deskRef = React.useRef<HTMLDivElement | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const readerOriginRef = React.useRef<HTMLElement | null>(null)
  const readerScrollRef = React.useRef<number | null>(null)
  const memoryRef = React.useRef<Record<ModeKey, ModeMemory>>({
    live: { pickedId: null, scrollTop: 0 },
    all: { pickedId: null, scrollTop: 0 },
  })
  const prevModeRef = React.useRef<ModeKey>(mode)
  const pendingFocusIdRef = React.useRef<string | null>(null)
  const { pending, run } = usePendingActions(props.project)

  const nameOf = React.useCallback((cycleId: string): string => {
    const cycle = cycles.find((one) => one.id === cycleId)
    return cycle === undefined ? cycleId : lineName(cycle.title, cycle.id)
  }, [cycles])

  /* Keep the scope toggle in the shell's nav-row toolbox when archived history exists. */
  const renderTools = React.useCallback(() => {
    if (props.project === null || props.noNodes || counts.archived === 0) return null
    return (
      <Seg<ModeKey>
        key="notes-scope-seg"
        ariaLabel={t('notes.detail-level.aria')}
        options={[
          {
            id: 'live',
            word: t('notes.scope.live'),
            title: t('common.count.tip', { state: t('notes.state.live'), count: counts.standing }),
          },
          {
            id: 'all',
            word: t('pool.scope.all'),
            title: t('common.count.tip', { state: t('notes.archived-mark'), count: counts.archived }),
          },
        ]}
        picked={mode}
        onPick={(side) => {
          if (side === mode) return
          if (scrollRef.current !== null) {
            memoryRef.current[mode] = {
              pickedId: pickedByMode[mode],
              scrollTop: scrollRef.current.scrollTop,
            }
          }
          setViewing(null)
          props.onShowArchived(side === 'all')
        }}
      />
    )
  }, [props.project, props.noNodes, counts.archived, counts.standing, mode, pickedByMode, props.onShowArchived, t])

  usePaneTools('notes', renderTools)

  /* Track container width for narrow embedded side-panels and phones. */
  React.useLayoutEffect(() => {
    const desk = deskRef.current
    if (desk === null) return undefined
    const measure = (): void => {
      const w = desk.clientWidth
      if (w > 0) setCompact(w <= COMPACT_WIDTH)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(desk)
    return () => observer.disconnect()
  }, [counts.total])

  /* Restore remembered scroll when switching between In force and All. */
  React.useLayoutEffect(() => {
    if (prevModeRef.current === mode) return
    prevModeRef.current = mode
    if (scrollRef.current !== null) scrollRef.current.scrollTop = memoryRef.current[mode].scrollTop
  }, [mode])

  const extraOf = React.useCallback((entry: InstructionReading): string => {
    const scopeWord = instructionScopeWord(t, entry, nameOf)
    const stateWord = entry.inForce
      ? t('notes.state.live')
      : entry.standing
        ? t('notes.out-of-scope')
        : t('notes.archived-mark')
    return `${scopeWord} ${stateWord}`
  }, [t, nameOf])

  const isFiltering = query.trim().length > 0
  const groups = React.useMemo(
    () => filterInstructionGroups(cycles, instructions, { query, showArchived: props.showArchived }, extraOf),
    [cycles, instructions, query, props.showArchived, extraOf],
  )
  const focusedId = React.useMemo(
    () => resolveNoteFocusId(groups, pickedByMode[mode]),
    [groups, pickedByMode, mode],
  )
  const focusedGroupKey = React.useMemo(() => noteGroupKeyOf(groups, focusedId), [groups, focusedId])
  const dense = denseChoice ?? (counts.total >= DENSE_AUTO_THRESHOLD)

  /* Reveal and focus a card after group expansion or slice growth. */
  React.useEffect(() => {
    const targetId = pendingFocusIdRef.current
    if (targetId === null || scrollRef.current === null) return
    const card = findNoteCard(scrollRef.current, targetId)
    if (card === null) return
    pendingFocusIdRef.current = null
    card.scrollIntoView?.({ block: 'nearest' })
    card.focus({ preventScroll: true })
  }, [groups, folds, limits])

  const clearFilters = React.useCallback((): void => {
    setQuery('')
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0
    searchRef.current?.focus({ preventScroll: true })
  }, [])

  const locateFocused = React.useCallback((): void => {
    if (focusedId === null || focusedGroupKey === null) return
    const group = groups.find((one) => one.key === focusedGroupKey)
    if (group === undefined) return
    const idx = group.entries.findIndex((entry) => entry.id === focusedId)
    if (idx >= 0) {
      setLimits((prev) => {
        const current = prev[focusedGroupKey] ?? NOTE_SLICE_STEP
        if (idx < current) return prev
        return { ...prev, [focusedGroupKey]: Math.ceil((idx + 1) / NOTE_SLICE_STEP) * NOTE_SLICE_STEP }
      })
    }
    setFolds((prev) => (prev[focusedGroupKey] === false ? { ...prev, [focusedGroupKey]: true } : prev))
    pendingFocusIdRef.current = focusedId
    requestAnimationFrame(() => {
      if (scrollRef.current === null) return
      const card = findNoteCard(scrollRef.current, focusedId)
      if (card === null) return
      pendingFocusIdRef.current = null
      card.scrollIntoView?.({ block: 'nearest' })
      card.focus({ preventScroll: true })
    })
  }, [focusedId, focusedGroupKey, groups])

  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      if (query.length === 0) return
      event.preventDefault()
      clearFilters()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      const first = groups[0]?.entries[0]
      if (first === undefined) return
      event.preventDefault()
      setPickedByMode((prev) => ({ ...prev, [mode]: first.id }))
      pendingFocusIdRef.current = first.id
      requestAnimationFrame(() => {
        if (scrollRef.current === null) return
        const card = findNoteCard(scrollRef.current, first.id)
        if (card === null) return
        pendingFocusIdRef.current = null
        card.scrollIntoView?.({ block: 'nearest' })
        card.focus({ preventScroll: true })
      })
    }
  }

  const openReader = React.useCallback((entry: InstructionReading, origin: HTMLElement | null): void => {
    readerOriginRef.current = origin
    readerScrollRef.current = scrollRef.current?.scrollTop ?? null
    setPickedByMode((prev) => ({ ...prev, [mode]: entry.id }))
    setViewing(entry)
  }, [mode])

  const closeReader = React.useCallback((): void => {
    const origin = readerOriginRef.current
    const savedScroll = readerScrollRef.current
    readerOriginRef.current = null
    readerScrollRef.current = null
    setViewing(null)
    requestAnimationFrame(() => {
      if (savedScroll !== null && scrollRef.current !== null) {
        scrollRef.current.scrollTop = savedScroll
      }
      origin?.focus({ preventScroll: true })
    })
  }, [])

  const archiveOne = React.useCallback((id: string): void => {
    run(`archive:${id}`, () => props.onArchive(id))
  }, [run, props.onArchive])

  const reviveOne = React.useCallback((id: string): void => {
    run(`revive:${id}`, () => props.onRevive(id))
  }, [run, props.onRevive])

  return (
    <PaneFrame id="notes" active={props.active} noNodes={props.noNodes} fill className="superworker-notes superworker-corner-host">
      {props.project === null ? null : (
        <div
          className={`superworker-notes-desk${dense ? ' is-dense' : ''}`}
          data-compact={compact ? '' : undefined}
          ref={deskRef}
        >
          {counts.total === 0 ? (
            <div className="superworker-note-zero">
              <div className="superworker-note-zero-card">
                <span className="superworker-note-zero-icon"><BookIcon /></span>
                <p className="superworker-innone">{t('notes.empty')}</p>
              </div>
            </div>
          ) : counts.standing === 0 && !props.showArchived ? (
            <div className="superworker-note-zero">
              <div className="superworker-note-zero-card">
                <span className="superworker-note-zero-icon"><BookIcon /></span>
                <p className="superworker-innone">{t('notes.empty-live')}</p>
                <button
                  type="button"
                  className="superworker-note-link"
                  onClick={() => props.onShowArchived(true)}
                >
                  {t('notes.empty.show-all')}
                </button>
              </div>
            </div>
          ) : (
            <React.Fragment>
              <div className="superworker-search-tools">
                <label className="superworker-query">
                  <SearchIcon />
                  <input
                    ref={searchRef}
                    id="notes-search"
                    type="search"
                    value={query}
                    autoComplete="off"
                    placeholder={t('notes.search.placeholder')}
                    aria-label={t('notes.search.placeholder')}
                    onChange={(event) => {
                      setQuery(event.target.value)
                      if (scrollRef.current !== null) scrollRef.current.scrollTop = 0
                    }}
                    onKeyDown={onSearchKey}
                  />
                </label>
                {isFiltering ? (
                  <button
                    type="button"
                    className="superworker-tier-reset"
                    aria-label={t('pool.search.clear')}
                    title={t('pool.search.clear')}
                    onClick={clearFilters}
                  >
                    <CloseIcon />
                  </button>
                ) : null}
                <button
                  type="button"
                  className="superworker-locate-btn"
                  aria-label={t('notes.locate')}
                  title={t('notes.locate')}
                  disabled={focusedId === null}
                  onClick={locateFocused}
                >
                  <CrosshairIcon />
                </button>
                <div className="superworker-density" role="group" aria-label={t('notes.detail-level.aria')}>
                  <button
                    type="button"
                    className="superworker-density-btn"
                    aria-pressed={dense}
                    aria-label={t('notes.density.compact')}
                    title={t('notes.density.compact')}
                    onClick={() => setDenseChoice(true)}
                  >
                    <ListDensityIcon />
                  </button>
                  <button
                    type="button"
                    className="superworker-density-btn"
                    aria-pressed={!dense}
                    aria-label={t('notes.density.wide')}
                    title={t('notes.density.wide')}
                    onClick={() => setDenseChoice(false)}
                  >
                    <WideDensityIcon />
                  </button>
                </div>
              </div>

              <div
                className="superworker-scroll superworker-notes-scroll"
                id="notes-scroll"
                role="region"
                aria-label={t('notes.scroll.aria')}
                tabIndex={0}
                ref={scrollRef}
              >
                {groups.length === 0 ? (
                  <div className="superworker-note-none-found">
                    <SearchIcon />
                    <span>{t('notes.empty.match')}</span>
                    <button type="button" className="superworker-note-link" onClick={clearFilters}>
                      {t('pool.search.clear')}
                    </button>
                  </div>
                ) : (
                  <div className="superworker-ins-stack">
                    {groups.map((group) => {
                      const meta = noteGroupMeta(group.key, cycles)
                      const tone = meta.kind === 'global'
                        ? 'is-global'
                        : meta.kind === 'cycle' && meta.cycle !== undefined && meta.cycle.state !== 'archived' && meta.cycle.state !== 'idle'
                          ? 'is-cycle-live'
                          : 'is-quiet'
                      const heading = meta.kind === 'global'
                        ? t('notes.group.global')
                        : meta.kind === 'ungrouped'
                          ? t('workspace.ungrouped')
                          : meta.kind === 'missing'
                            ? t('notes.group.cycle.missing')
                            : meta.cycle?.state === 'archived'
                              ? t('notes.group.cycle.archived')
                              : meta.cycle?.state === 'idle'
                                ? t('notes.group.cycle.other')
                                : t('notes.group.cycle.live')
                      const scopeChip = meta.kind === 'cycle' && meta.cycle !== undefined
                        ? lineName(meta.cycle.title, meta.cycle.id)
                        : meta.kind === 'missing' && meta.cycleId !== null
                          ? meta.cycleId
                          : null
                      const open = isNoteGroupExpanded(folds[group.key], {
                        isFiltering,
                        hasFocus: focusedGroupKey === group.key,
                      })
                      const limit = limits[group.key] ?? NOTE_SLICE_STEP
                      const keepMounted = open || group.entries.length <= NOTE_SLICE_STEP
                      const shown = keepMounted ? group.entries.slice(0, limit) : []
                      const remaining = group.entries.length - shown.length
                      return (
                        <section
                          className={`superworker-note-group ${tone}`}
                          data-scope-group={group.key}
                          key={group.key}
                        >
                          <button
                            type="button"
                            className="superworker-bucket-head superworker-topic-head"
                            aria-expanded={open}
                            onClick={() => setFolds((prev) => ({ ...prev, [group.key]: !open }))}
                          >
                            <ChevronIcon open={open} />
                            <span className="superworker-topic-sigil">
                              {meta.kind === 'global' ? <FolderIcon /> : <BranchIcon />}
                            </span>
                            <span className="superworker-topic-title">{heading}</span>
                            {scopeChip === null ? null : (
                              <span
                                className="superworker-tag superworker-topic-chip"
                                title={meta.cycleId ?? undefined}
                              >
                                {scopeChip}
                              </span>
                            )}
                            <span className="superworker-bucket-count superworker-num">
                              {t('notes.count.rows', { count: group.entries.length })}
                            </span>
                          </button>

                          <div className="superworker-note-list" hidden={!open}>
                            {keepMounted ? (
                              <React.Fragment>
                                {shown.map((entry) => (
                                  <div className="superworker-note-line" key={entry.id}>
                                    <span className={`superworker-note-arm${entry.inForce ? '' : ' is-out'}`} aria-hidden="true">
                                      <i />
                                    </span>
                                    <InstructionCard
                                      entry={entry}
                                      at={props.project!.at}
                                      readonly={readonly}
                                      focused={pickedByMode[mode] === entry.id}
                                      archiveBusy={pending.has(`archive:${entry.id}`)}
                                      reviveBusy={pending.has(`revive:${entry.id}`)}
                                      onFocus={() => setPickedByMode((prev) => ({ ...prev, [mode]: entry.id }))}
                                      onReadFull={(origin) => openReader(entry, origin)}
                                      onArchive={() => archiveOne(entry.id)}
                                      onRevive={() => reviveOne(entry.id)}
                                      onDelete={() => props.onDelete(entry)}
                                    />
                                  </div>
                                ))}
                                {remaining > 0 ? (
                                  <button
                                    type="button"
                                    className="superworker-fold"
                                    onClick={() => setLimits((prev) => ({ ...prev, [group.key]: limit + NOTE_SLICE_STEP }))}
                                  >
                                    {t('common.expand-more', { count: remaining })}
                                  </button>
                                ) : null}
                              </React.Fragment>
                            ) : null}
                          </div>
                        </section>
                      )
                    })}
                  </div>
                )}
              </div>
            </React.Fragment>
          )}
        </div>
      )}

      {props.project === null || readonly ? null : (
        <LaunchCorner pinLabel={t('notes.launch.pin')}>
          {(close, open) => <InstructionForm cycles={cycles} onAdd={props.onAdd} close={close} open={open} />}
        </LaunchCorner>
      )}

      {viewing === null || props.project === null ? null : (
        <InstructionReader
          entry={viewing}
          at={props.project.at}
          scopeLabel={instructionScopeWord(t, viewing, nameOf)}
          readonly={readonly}
          archiveBusy={pending.has(`archive:${viewing.id}`)}
          reviveBusy={pending.has(`revive:${viewing.id}`)}
          onClose={closeReader}
          onArchive={() => {
            archiveOne(viewing.id)
            closeReader()
          }}
          onRevive={() => {
            reviveOne(viewing.id)
            closeReader()
          }}
          onDelete={() => {
            const target = viewing
            closeReader()
            props.onDelete(target)
          }}
        />
      )}
    </PaneFrame>
  )
}

function InstructionForm(props: {
  readonly cycles: readonly CycleReading[]
  readonly onAdd: (text: string, scope: InstructionScope, cycle: string) => Promise<boolean>
  readonly close: () => void
  readonly open: boolean
}): React.ReactElement {
  const t = useT()
  const [text, setText] = React.useState('')
  const [picked, setPicked] = React.useState(GLOBAL_VALUE)
  const box = React.useRef<HTMLTextAreaElement | null>(null)
  const inFlightRef = React.useRef<Promise<boolean> | null>(null)
  const choices = scopeChoices(t, props.cycles)
  const chosen = choices.find((one) => one.value === picked) ?? choices[0] as ScopeChoice
  const send = React.useCallback((): Promise<boolean> => {
    if (inFlightRef.current !== null) return inFlightRef.current
    const task = (async (): Promise<boolean> => {
      try {
        return await props.onAdd(text.trim(), chosen.scope, chosen.cycle)
      } catch {
        return false
      } finally {
        inFlightRef.current = null
      }
    })()
    inFlightRef.current = task
    return task
  }, [props.onAdd, text, chosen.scope, chosen.cycle])
  return (
    <CornerForm
      open={props.open}
      close={props.close}
      fieldRef={box}
      filled={text.trim().length > 0}
      send={send}
      clear={() => setText('')}
      submitWord={t('notes.add')}
    >
      {({ busy, submit }) => (
        <React.Fragment>
          <span className="superworker-pick">
            <select
              aria-label={t('notes.scope.aria')}
              value={chosen.value}
              disabled={busy}
              onChange={(event) => setPicked(event.target.value)}
            >
              {choices.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
            </select>
          </span>
          <textarea
            ref={box}
            className="superworker-textin superworker-ofab-words"
            placeholder={t('notes.text.placeholder')}
            aria-label={t('notes.text.aria')}
            autoComplete="off"
            value={text}
            disabled={busy}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                submit()
              }
            }}
          />
        </React.Fragment>
      )}
    </CornerForm>
  )
}

function InstructionCard(props: {
  readonly entry: InstructionReading
  readonly at: Date
  readonly readonly: boolean
  readonly focused: boolean
  readonly archiveBusy: boolean
  readonly reviveBusy: boolean
  readonly onFocus: () => void
  readonly onReadFull: (origin: HTMLElement | null) => void
  readonly onArchive: () => void
  readonly onRevive: () => void
  readonly onDelete: () => void
}): React.ReactElement {
  const t = useT()
  const { entry, at } = props
  const moment = entry.inForce ? entry.saidAt : (entry.closedAt ?? entry.saidAt)
  const mark = entry.inForce ? t('notes.state.live') : entry.standing ? t('notes.out-of-scope') : t('notes.archived-mark')
  const said = entry.inForce ? t('notes.said-at') : t('notes.said-mark', { mark })
  const day = dayLabel(t, dayParts(moment, at))
  const clamp = !props.readonly && isLongNote(entry)
  const snippet = noteActionSnippet(entry)
  const busy = props.archiveBusy || props.reviveBusy
  return (
    <article
      className={`superworker-ins${entry.inForce ? '' : ' is-out'}${props.focused ? ' is-focused' : ''}`}
      data-note={entry.id}
      tabIndex={-1}
      onFocus={props.onFocus}
      onClick={(event) => {
        if ((event.target as HTMLElement | null)?.closest('button') !== null) return
        props.onFocus()
      }}
    >
      <div className={`superworker-ins-text${clamp ? ' is-clamped' : ''}`}>{entry.text ?? ''}</div>
      {clamp ? (
        <button
          type="button"
          className="superworker-note-readmore"
          onClick={(event) => props.onReadFull(event.currentTarget)}
        >
          {t('notes.read-more')}
        </button>
      ) : null}
      {entry.note === undefined ? null : <div className="superworker-ins-note">{entry.note}</div>}
      <div className="superworker-ins-foot">
        <span className="superworker-ins-meta" title={`${said} ${timeOf(t, moment, at)}`}>
          <span className={`superworker-ins-mark${entry.inForce ? ' is-live' : ''}`}>
            <i className="superworker-note-dot" aria-hidden="true" />
            {mark}
          </span>
          {day.length === 0 ? null : <span className="superworker-num">{day}</span>}
        </span>
        {props.readonly ? null : (
          <span className="superworker-ins-acts">
            {entry.standing ? (
              <button
                type="button"
                className="superworker-mini"
                disabled={busy}
                aria-busy={props.archiveBusy || undefined}
                aria-label={t('notes.action.target-aria', { action: t('common.archive'), target: snippet })}
                title={t('notes.archive.tip')}
                onClick={props.onArchive}
              >
                {props.archiveBusy ? t('notes.action.pending') : t('common.archive')}
              </button>
            ) : (
              <button
                type="button"
                className="superworker-mini"
                disabled={busy}
                aria-busy={props.reviveBusy || undefined}
                aria-label={t('notes.action.target-aria', { action: t('common.revive'), target: snippet })}
                title={t('notes.revive.tip')}
                onClick={props.onRevive}
              >
                {props.reviveBusy ? t('notes.action.pending') : t('common.revive')}
              </button>
            )}
            <button
              type="button"
              className="superworker-mini is-risk"
              disabled={busy}
              aria-label={t('notes.action.target-aria', { action: t('common.delete'), target: snippet })}
              title={t('notes.delete.tip')}
              onClick={props.onDelete}
            >
              {t('common.delete')}
            </button>
          </span>
        )}
      </div>
    </article>
  )
}

function InstructionReader(props: {
  readonly entry: InstructionReading
  readonly at: Date
  readonly scopeLabel: string
  readonly readonly: boolean
  readonly archiveBusy: boolean
  readonly reviveBusy: boolean
  readonly onClose: () => void
  readonly onArchive: () => void
  readonly onRevive: () => void
  readonly onDelete: () => void
}): React.ReactElement {
  const t = useT()
  const { entry, at } = props
  const moment = entry.inForce ? entry.saidAt : (entry.closedAt ?? entry.saidAt)
  const mark = entry.inForce ? t('notes.state.live') : entry.standing ? t('notes.out-of-scope') : t('notes.archived-mark')
  const said = entry.inForce ? t('notes.said-at') : t('notes.said-mark', { mark })
  const busy = props.archiveBusy || props.reviveBusy
  return (
    <ModalShell labelId="note-reader-title" name={t('notes.detail.title')} onClose={props.onClose}>
      <div className="superworker-note-reader-meta">
        <span className="superworker-tag">{props.scopeLabel}</span>
        <span className={`superworker-ins-mark${entry.inForce ? ' is-live' : ''}`}>
          <i className="superworker-note-dot" aria-hidden="true" />
          {mark}
        </span>
        <span className="superworker-num">{`${said} ${timeOf(t, moment, at)}`}</span>
      </div>
      <div className="superworker-note-reader-body">{entry.text ?? ''}</div>
      {entry.note === undefined ? null : <div className="superworker-note-reader-note">{entry.note}</div>}
      <div className="superworker-modal-acts">
        {props.readonly ? null : (
          <React.Fragment>
            {entry.standing ? (
              <button type="button" className="superworker-btn" disabled={busy} onClick={props.onArchive}>
                {t('common.archive')}
              </button>
            ) : (
              <button type="button" className="superworker-btn" disabled={busy} onClick={props.onRevive}>
                {t('common.revive')}
              </button>
            )}
            <button type="button" className="superworker-btn is-risk" disabled={busy} onClick={props.onDelete}>
              {t('common.delete')}
            </button>
          </React.Fragment>
        )}
        <button type="button" className="superworker-btn" onClick={props.onClose}>{t('common.close')}</button>
      </div>
    </ModalShell>
  )
}
