/**
 * The sparks pane: ideas parked outside the graph, drawn as a calm two-column index-card grid
 * (one column on compact widths, one centered card when only a single idea is visible).
 *
 * The layout matches V15 (`?view=ideas`): the Open/All scope toggle mounts in the shell's nav-row
 * toolbox whenever closed history exists, keeping each mode's scroll and focus independent. A
 * promoted card whose target still exists in the record jumps straight to the board; a stale target
 * degrades to static text. On a read-only seat, open cards carry no action buttons and full text
 * renders directly without clamping.
 */
import * as React from 'react'
import type { ProjectReading, SparkReading } from '../../model/index.ts'
import { dayParts } from '../../model/index.ts'
import { LaunchCorner } from './launch-corner.tsx'
import { useT } from '../seams/locale.ts'
import { closedSparksWord, dayLabel, sparkWord, timeOf } from '../shared/words.ts'
import {
  SPARK_SLICE_STEP,
  filterSparkRows,
  hasClosedSparks,
  isLongSpark,
  resolveSparkFocusId,
  sparkActionSnippet,
} from './spark-rows.ts'
import { sparkTargetOf, type JumpTarget } from './spark-jump.ts'
import { CornerForm, ModalShell, Seg } from '../shared/widgets.tsx'
import { usePaneTools } from './view-tools.tsx'

const COMPACT_WIDTH = 730
const DENSE_AUTO_THRESHOLD = 30
const VOID_LOCK_MS = 250

type ModeKey = 'open' | 'all'

interface ModeMemory {
  pickedId: string | null
  scrollTop: number
}

function findSparkCard(root: HTMLElement, id: string): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>('[data-spark]')) {
    if (el.getAttribute('data-spark') === id) return el
  }
  return null
}

function isThenable(value: unknown): value is Promise<unknown> {
  return value !== null && typeof value === 'object' && typeof (value as { then?: unknown }).then === 'function'
}

/** Tracks in-flight row action keys (`action:id`) to prevent duplicate rapid clicks. */
function usePendingActions(project: ProjectReading) {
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

function SparkIcon(): React.ReactElement {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.8l1.6 4.6L14.2 8l-4.6 1.6L8 14.2l-1.6-4.6L1.8 8l4.6-1.6z" />
    </svg>
  )
}

function BranchIcon(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7v1.5a2 2 0 0 1-2 2H4.5" />
    </svg>
  )
}

function CheckIcon(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8.5l3.2 3.2L13 4.8" />
    </svg>
  )
}

function CloseIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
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
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </svg>
  )
}

function OrbitDecoration(props: { readonly index: number }): React.ReactElement {
  const variant = props.index % 3
  const d = variant === 0
    ? 'M10 -4 C46 0 31 31 67 31 H128'
    : variant === 1
      ? 'M8 30 H44 C79 30 55 1 94 1 H127'
      : 'M6 -6 C42 3 23 22 67 22 H122'
  const cx = variant === 1 ? 36 : 72
  const cy = variant === 0 ? 31 : variant === 1 ? 30 : 22
  return (
    <svg viewBox="0 0 128 54" className="superworker-spark-orbit" aria-hidden="true" fill="none">
      <path d={d} className="superworker-spark-orbit-wire" />
      <path d={d} className="superworker-spark-orbit-ray" pathLength={100} />
      <circle cx={cx} cy={cy} r="3" className="superworker-spark-orbit-node" />
      <path d="M36 -5 C84 -4 45 41 131 41" className="superworker-spark-orbit-wire" />
      <circle cx="85" cy="37" r="2" className="superworker-spark-orbit-dot" />
    </svg>
  )
}

function SparkForm(props: {
  readonly onAdd: (title: string, note: string) => Promise<boolean>
  readonly close: () => void
  readonly open: boolean
}): React.ReactElement {
  const t = useT()
  const [title, setTitle] = React.useState('')
  const [note, setNote] = React.useState('')
  const box = React.useRef<HTMLInputElement | null>(null)
  const inFlightRef = React.useRef<Promise<boolean> | null>(null)
  const send = React.useCallback((): Promise<boolean> => {
    if (inFlightRef.current !== null) return inFlightRef.current
    const task = (async (): Promise<boolean> => {
      try {
        return await props.onAdd(title.trim(), note.trim())
      } catch {
        return false
      } finally {
        inFlightRef.current = null
      }
    })()
    inFlightRef.current = task
    return task
  }, [props.onAdd, title, note])
  return (
    <CornerForm
      open={props.open}
      close={props.close}
      fieldRef={box}
      filled={title.trim().length > 0}
      send={send}
      clear={() => {
        setTitle('')
        setNote('')
      }}
      submitWord={t('spark.add')}
    >
      {({ busy }) => (
        <React.Fragment>
          <input
            ref={box}
            type="text"
            className="superworker-textin"
            placeholder={t('spark.title.placeholder')}
            aria-label={t('spark.title.aria')}
            autoComplete="off"
            value={title}
            disabled={busy}
            onChange={(event) => setTitle(event.target.value)}
          />
          <textarea
            className="superworker-textin superworker-ofab-words"
            placeholder={t('spark.note.placeholder')}
            aria-label={t('spark.note.aria')}
            autoComplete="off"
            value={note}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
          />
        </React.Fragment>
      )}
    </CornerForm>
  )
}

function SparkCard(props: {
  readonly row: SparkReading
  readonly index: number
  readonly project: ProjectReading
  readonly at: Date
  readonly readonly: boolean
  readonly focused: boolean
  readonly doneBusy: boolean
  readonly dropBusy: boolean
  readonly onFocus: () => void
  readonly onReadFull: (origin: HTMLElement | null) => void
  readonly onDrop: () => void
  readonly onDone: () => void
  readonly onOpen: (target: JumpTarget) => void
}): React.ReactElement {
  const t = useT()
  const { row } = props
  const target = row.state === 'promoted' && row.promotedTo !== undefined
    ? sparkTargetOf(props.project, row.promotedTo)
    : null
  const tail = row.state === 'promoted' && row.promotedTo !== undefined
    ? (
      <span
        className={`superworker-spark-to${target === null ? ' is-missing' : ''}`}
        title={target === null ? `${row.promotedTo} · ${t('spark.target-missing')}` : undefined}
      >
        {target === null
          ? (
            <React.Fragment>
              <span className="superworker-spark-to-raw">{row.promotedTo}</span>
              <span className="superworker-spark-missing">{t('spark.target-missing')}</span>
            </React.Fragment>
          )
          : (
            <button
              type="button"
              className="superworker-spark-go"
              title={t('spark.to.tip', { target: row.promotedTo })}
              onClick={() => props.onOpen(target)}
            >
              {row.promotedTo}
            </button>
          )}
      </span>
    )
    : null
  const day = dayLabel(t, dayParts(row.createdAt, props.at))
  const clamp = !props.readonly && isLongSpark(row)
  const snippet = sparkActionSnippet(row)
  const busy = props.doneBusy || props.dropBusy
  const stateGlyph = row.state === 'open'
    ? <SparkIcon />
    : row.state === 'promoted'
      ? <BranchIcon />
      : row.state === 'done'
        ? <CheckIcon />
        : <CloseIcon />

  return (
    <article
      className={`superworker-spark-card is-${row.state}${props.focused ? ' is-focused' : ''}`}
      data-spark={row.id}
      tabIndex={-1}
      onFocus={props.onFocus}
      onClick={(event) => {
        if ((event.target as HTMLElement | null)?.closest('button') !== null) return
        props.onFocus()
      }}
    >
      <OrbitDecoration index={props.index} />
      <header className="superworker-spark-head">
        <span className="superworker-spark-glyph" aria-hidden="true">{stateGlyph}</span>
        {row.state === 'open' && !props.readonly ? (
          <span className="superworker-spark-acts">
            <button
              type="button"
              className="superworker-mini"
              disabled={busy}
              aria-busy={props.doneBusy || undefined}
              aria-label={t('spark.action.target-aria', { action: t('spark.done'), target: snippet })}
              title={t('spark.done.tip')}
              onClick={props.onDone}
            >
              {props.doneBusy ? t('spark.action.pending') : t('spark.done')}
            </button>
            <button
              type="button"
              className="superworker-mini is-risk"
              disabled={busy}
              aria-busy={props.dropBusy || undefined}
              aria-label={t('spark.action.target-aria', { action: t('spark.drop'), target: snippet })}
              title={t('spark.drop.tip')}
              onClick={props.onDrop}
            >
              {props.dropBusy ? t('spark.action.pending') : t('spark.drop')}
            </button>
          </span>
        ) : (
          <span className="superworker-spark-badge">{sparkWord(t, row.state)}</span>
        )}
      </header>
      <div className={`superworker-spark-body${clamp ? ' is-clamped' : ''}`}>
        <div className="superworker-spark-title">{row.title ?? ''}</div>
        {row.note === undefined ? null : <div className="superworker-spark-note">{row.note}</div>}
      </div>
      {clamp ? (
        <button
          type="button"
          className="superworker-spark-readmore"
          onClick={(event) => props.onReadFull(event.currentTarget)}
        >
          {t('spark.read-more')}
        </button>
      ) : null}
      <div className="superworker-spark-foot">
        <span className="superworker-spark-meta">
          {day.length === 0 ? null : <span className="superworker-num">{day}</span>}
        </span>
        {tail}
      </div>
    </article>
  )
}

function SparkReader(props: {
  readonly row: SparkReading
  readonly project: ProjectReading
  readonly readonly: boolean
  readonly doneBusy: boolean
  readonly dropBusy: boolean
  readonly onClose: () => void
  readonly onDone: () => void
  readonly onDrop: () => void
  readonly onOpen: (target: JumpTarget) => void
}): React.ReactElement {
  const t = useT()
  const { row } = props
  const target = row.state === 'promoted' && row.promotedTo !== undefined
    ? sparkTargetOf(props.project, row.promotedTo)
    : null
  const busy = props.doneBusy || props.dropBusy
  return (
    <ModalShell labelId="spark-reader-title" name={t('spark.detail.title')} onClose={props.onClose}>
      <div className="superworker-spark-reader-meta">
        <span className={`superworker-spark-badge is-${row.state}`}>{sparkWord(t, row.state)}</span>
        <span className="superworker-num">{timeOf(t, row.createdAt, props.project.at)}</span>
        {row.state === 'promoted' && row.promotedTo !== undefined ? (
          target === null
            ? <span className="superworker-spark-missing">{`${row.promotedTo} · ${t('spark.target-missing')}`}</span>
            : (
              <button
                type="button"
                className="superworker-spark-go"
                onClick={() => {
                  props.onClose()
                  props.onOpen(target)
                }}
              >
                {row.promotedTo}
              </button>
            )
        ) : null}
      </div>
      <div className="superworker-spark-reader-body">{row.title ?? ''}</div>
      {row.note === undefined ? null : <div className="superworker-spark-reader-note">{row.note}</div>}
      <div className="superworker-modal-acts">
        {row.state === 'open' && !props.readonly ? (
          <React.Fragment>
            <button type="button" className="superworker-btn" disabled={busy} onClick={props.onDone}>
              {t('spark.done')}
            </button>
            <button type="button" className="superworker-btn is-risk" disabled={busy} onClick={props.onDrop}>
              {t('spark.drop')}
            </button>
          </React.Fragment>
        ) : null}
        <button type="button" className="superworker-btn" onClick={props.onClose}>{t('common.close')}</button>
      </div>
    </ModalShell>
  )
}

export function SparkPool(props: {
  readonly project: ProjectReading
  readonly readonly?: boolean | undefined
  readonly showClosed: boolean
  readonly onShowClosed: (on: boolean) => void
  readonly onAdd: (title: string, note: string) => Promise<boolean>
  readonly onDrop: (id: string) => void | Promise<unknown>
  readonly onDone: (id: string) => void | Promise<unknown>
  readonly onOpen: (target: JumpTarget) => void
}): React.ReactElement {
  const t = useT()
  const pool = props.project.sparks
  const readonly = props.readonly === true
  const mode: ModeKey = props.showClosed ? 'all' : 'open'
  const hasHistory = hasClosedSparks(pool)

  const [query, setQuery] = React.useState('')
  const [limit, setLimit] = React.useState(SPARK_SLICE_STEP)
  const [denseChoice, setDenseChoice] = React.useState<boolean | null>(null)
  const [compact, setCompact] = React.useState(false)
  const [pickedByMode, setPickedByMode] = React.useState<Record<ModeKey, string | null>>({
    open: null,
    all: null,
  })
  const [viewing, setViewing] = React.useState<SparkReading | null>(null)

  const deskRef = React.useRef<HTMLDivElement | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const readerOriginRef = React.useRef<HTMLElement | null>(null)
  const readerScrollRef = React.useRef<number | null>(null)
  const memoryRef = React.useRef<Record<ModeKey, ModeMemory>>({
    open: { pickedId: null, scrollTop: 0 },
    all: { pickedId: null, scrollTop: 0 },
  })
  const prevModeRef = React.useRef<ModeKey>(mode)
  const pendingFocusIdRef = React.useRef<string | null>(null)
  const { pending, run } = usePendingActions(props.project)

  /* Mount the Open/All scope toggle in the shell's nav-row toolbox when closed history exists. */
  const renderTools = React.useCallback(() => {
    if (!hasHistory) return null
    return (
      <Seg<ModeKey>
        key="spark-scope-seg"
        ariaLabel={t('spark.detail-level.aria')}
        options={[
          {
            id: 'open',
            word: t('spark.scope.open'),
            title: t('common.count.tip', { state: sparkWord(t, 'open'), count: pool.census.open }),
          },
          {
            id: 'all',
            word: t('pool.scope.all'),
            title: closedSparksWord(t, pool.census),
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
          props.onShowClosed(side === 'all')
        }}
      />
    )
  }, [hasHistory, mode, pool.census, pickedByMode, props.onShowClosed, t])

  usePaneTools('spark', renderTools)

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
  }, [pool.rows.length])

  /* Restore remembered scroll when switching between Open and All. */
  React.useLayoutEffect(() => {
    if (prevModeRef.current === mode) return
    prevModeRef.current = mode
    if (scrollRef.current !== null) scrollRef.current.scrollTop = memoryRef.current[mode].scrollTop
  }, [mode])

  const extraOf = React.useCallback((row: SparkReading): string => sparkWord(t, row.state), [t])
  const isFiltering = query.trim().length > 0
  const filtered = React.useMemo(
    () => filterSparkRows(pool, { query, showClosed: props.showClosed }, extraOf),
    [pool, query, props.showClosed, extraOf],
  )
  const focusedId = React.useMemo(
    () => resolveSparkFocusId(filtered, pickedByMode[mode]),
    [filtered, pickedByMode, mode],
  )
  const shown = filtered.slice(0, limit)
  const remaining = filtered.length - shown.length
  const dense = denseChoice ?? (pool.rows.length >= DENSE_AUTO_THRESHOLD)

  React.useEffect(() => {
    const targetId = pendingFocusIdRef.current
    if (targetId === null || scrollRef.current === null) return
    const card = findSparkCard(scrollRef.current, targetId)
    if (card === null) return
    pendingFocusIdRef.current = null
    card.scrollIntoView?.({ block: 'nearest' })
    card.focus({ preventScroll: true })
  }, [shown.length, filtered])

  const clearFilters = React.useCallback((): void => {
    setQuery('')
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0
    searchRef.current?.focus({ preventScroll: true })
  }, [])

  const locateFocused = React.useCallback((): void => {
    if (focusedId === null) return
    const idx = filtered.findIndex((row) => row.id === focusedId)
    if (idx >= limit) {
      setLimit(Math.ceil((idx + 1) / SPARK_SLICE_STEP) * SPARK_SLICE_STEP)
    }
    pendingFocusIdRef.current = focusedId
    requestAnimationFrame(() => {
      if (scrollRef.current === null) return
      const card = findSparkCard(scrollRef.current, focusedId)
      if (card === null) return
      pendingFocusIdRef.current = null
      card.scrollIntoView?.({ block: 'nearest' })
      card.focus({ preventScroll: true })
    })
  }, [focusedId, filtered, limit])

  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      if (query.length === 0) return
      event.preventDefault()
      clearFilters()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'Enter') {
      const first = filtered[0]
      if (first === undefined) return
      event.preventDefault()
      setPickedByMode((prev) => ({ ...prev, [mode]: first.id }))
      pendingFocusIdRef.current = first.id
      requestAnimationFrame(() => {
        if (scrollRef.current === null) return
        const card = findSparkCard(scrollRef.current, first.id)
        if (card === null) return
        pendingFocusIdRef.current = null
        card.scrollIntoView?.({ block: 'nearest' })
        card.focus({ preventScroll: true })
      })
    }
  }

  const openReader = React.useCallback((row: SparkReading, origin: HTMLElement | null): void => {
    readerOriginRef.current = origin
    readerScrollRef.current = scrollRef.current?.scrollTop ?? null
    setPickedByMode((prev) => ({ ...prev, [mode]: row.id }))
    setViewing(row)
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

  const doneOne = React.useCallback((id: string): void => {
    run(`done:${id}`, () => props.onDone(id))
  }, [run, props.onDone])

  const dropOne = React.useCallback((id: string): void => {
    run(`drop:${id}`, () => props.onDrop(id))
  }, [run, props.onDrop])

  const corner = readonly ? null : (
    <LaunchCorner pinLabel={t('spark.launch.pin')}>
      {(close, open) => <SparkForm onAdd={props.onAdd} close={close} open={open} />}
    </LaunchCorner>
  )

  if (pool.rows.length === 0) {
    return (
      <div className="superworker-spark superworker-spark-desk" ref={deskRef}>
        <div className="superworker-spark-zero">
          <div className="superworker-spark-zero-card">
            <span className="superworker-spark-zero-icon"><SparkIcon /></span>
            <p className="superworker-innone">{t('spark.empty')}</p>
          </div>
        </div>
        {corner}
      </div>
    )
  }

  return (
    <div
      className={`superworker-spark superworker-spark-desk${dense ? ' is-dense' : ''}`}
      data-compact={compact ? '' : undefined}
      ref={deskRef}
    >
      {pool.census.open === 0 && !props.showClosed ? (
        <div className="superworker-spark-zero">
          <div className="superworker-spark-zero-card">
            <span className="superworker-spark-zero-icon"><SparkIcon /></span>
            <p className="superworker-innone">{t('spark.empty-open')}</p>
            <button
              type="button"
              className="superworker-spark-link"
              onClick={() => props.onShowClosed(true)}
            >
              {t('spark.empty.show-all')}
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
                id="spark-search"
                type="search"
                value={query}
                autoComplete="off"
                placeholder={t('spark.search.placeholder')}
                aria-label={t('spark.search.placeholder')}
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
              aria-label={t('spark.locate')}
              title={t('spark.locate')}
              disabled={focusedId === null}
              onClick={locateFocused}
            >
              <CrosshairIcon />
            </button>
            <div className="superworker-density" role="group" aria-label={t('spark.detail-level.aria')}>
              <button
                type="button"
                className="superworker-density-btn"
                aria-pressed={dense}
                aria-label={t('spark.density.compact')}
                title={t('spark.density.compact')}
                onClick={() => setDenseChoice(true)}
              >
                <ListDensityIcon />
              </button>
              <button
                type="button"
                className="superworker-density-btn"
                aria-pressed={!dense}
                aria-label={t('spark.density.wide')}
                title={t('spark.density.wide')}
                onClick={() => setDenseChoice(false)}
              >
                <WideDensityIcon />
              </button>
            </div>
          </div>

          <div className="superworker-scroll superworker-spark-scroll" ref={scrollRef}>
            {filtered.length === 0 ? (
              <div className="superworker-spark-none-found">
                <SearchIcon />
                <span>{t('spark.empty.match')}</span>
                <button type="button" className="superworker-spark-link" onClick={clearFilters}>
                  {t('pool.search.clear')}
                </button>
              </div>
            ) : (
              <div className="superworker-spark-wrap">
                <div className="superworker-spark-headbar">
                  <h2 className="superworker-spark-heading">{t('spark.heading')}</h2>
                  <span className="superworker-spark-total superworker-num">
                    {t('spark.count.rows', { count: filtered.length })}
                  </span>
                </div>
                <div
                  className={`superworker-spark-grid${filtered.length <= 1 ? ' is-single' : ''}`}
                  aria-label={t('spark.list.aria')}
                >
                  {shown.map((row, idx) => (
                    <SparkCard
                      key={row.id}
                      row={row}
                      index={idx}
                      project={props.project}
                      at={props.project.at}
                      readonly={readonly}
                      focused={pickedByMode[mode] === row.id}
                      doneBusy={pending.has(`done:${row.id}`)}
                      dropBusy={pending.has(`drop:${row.id}`)}
                      onFocus={() => setPickedByMode((prev) => ({ ...prev, [mode]: row.id }))}
                      onReadFull={(origin) => openReader(row, origin)}
                      onDrop={() => dropOne(row.id)}
                      onDone={() => doneOne(row.id)}
                      onOpen={props.onOpen}
                    />
                  ))}
                </div>
                {remaining > 0 ? (
                  <button
                    type="button"
                    className="superworker-fold"
                    onClick={() => setLimit((prev) => prev + SPARK_SLICE_STEP)}
                  >
                    {t('common.expand-more', { count: remaining })}
                  </button>
                ) : null}
              </div>
            )}
          </div>
        </React.Fragment>
      )}

      {corner}

      {viewing === null ? null : (
        <SparkReader
          row={viewing}
          project={props.project}
          readonly={readonly}
          doneBusy={pending.has(`done:${viewing.id}`)}
          dropBusy={pending.has(`drop:${viewing.id}`)}
          onClose={closeReader}
          onDone={() => {
            doneOne(viewing.id)
            closeReader()
          }}
          onDrop={() => {
            dropOne(viewing.id)
            closeReader()
          }}
          onOpen={props.onOpen}
        />
      )}
    </div>
  )
}
