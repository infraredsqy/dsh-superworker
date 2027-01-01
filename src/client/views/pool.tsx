/**
 * The issues pane: a triaged ledger paired with one active case reader.
 *
 * The shell's nav-row toolbox carries the Open/All scope switch so the page needs no extra band.
 * Only the single selected issue ever mounts its detail body, historical groups start collapsed,
 * and large expanded groups reveal rows in slices so scans with hundreds of entries stay responsive
 * while search and counts always read the full record.
 *
 * Weight numbers and the policy line arrive from the host declaration (`src/host/pool-weights.ts`);
 * when either is absent the gauge is omitted rather than filled with zeros.
 */
import * as React from 'react'
import type { IssueReading, PoolReading, ProjectReading } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import { issueWord, otherStatesWord } from '../shared/words.ts'
import { Grip, Seg } from '../shared/widgets.tsx'
import { prose } from '../shared/prose.tsx'
import { usePaneTools } from './view-tools.tsx'
import {
  duplicateTitlesOf,
  exemptCountOf,
  filterPoolGroups,
  gaugeOf,
  isGroupExpanded,
  resolveSelectedId,
  tierSummariesOf,
} from './pool-gauge.ts'

/** Default left column share until dragged, and minimum widths for each side. */
const DEFAULT_LEFT_RATIO = 0.42
const POOL_MIN = 300
const CASE_MIN = 360
const BAR_STEP = 16
/** Width at which the pane switches from split view to stacked list/detail navigation. */
const COMPACT_WIDTH = 730
/** Maximum rows mounted per expanded group before showing a progressive expand button. */
const SLICE_STEP = 60
/** Sticky group header height reserved when scrolling a row into view. */
const STICKY_HEAD_HEIGHT = 38

type ModeKey = 'open' | 'all'

interface ModeMemory {
  pickedId: string | null
  scrollTop: number
}

/** Exact row lookup without global `CSS.escape`, which jsdom does not provide. */
function findIssueRow(list: HTMLElement, id: string): HTMLElement | null {
  for (const el of list.querySelectorAll<HTMLElement>('button.superworker-reg-row[data-issue]')) {
    if (el.getAttribute('data-issue') === id) return el
  }
  return null
}

function sevClass(severity: string | undefined): string {
  return severity === undefined ? '' : `is-${severity}`
}

/** Tone class derived from severity (for standing items) or settled status (for closed items). */
function issueToneClass(issue: IssueReading): string {
  if (issue.status === 'resolved') return 'is-resolved'
  if (issue.status === 'acknowledged') return 'is-acknowledged'
  if (issue.status === 'rejected') return 'is-rejected'
  return sevClass(issue.severity)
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

function ChevronIcon(props: { readonly open?: boolean; readonly right?: boolean }): React.ReactElement {
  const path = props.right === true ? 'M6 3.5l4.5 4.5L6 12.5' : props.open === true ? 'M3.5 6l4.5 4.5L12.5 6' : 'M6 3.5l4.5 4.5L6 12.5'
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

function BackIcon(): React.ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3.5L5.5 8 10 12.5" />
    </svg>
  )
}

function FileIcon(): React.ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9.5 2H4.5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5.5L9.5 2z" />
      <path d="M9.5 2v3.5H13" />
    </svg>
  )
}

function ExemptIcon(): React.ReactElement {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3.5 13.5c.6-2.4 2.4-3.5 4.5-3.5s3.9 1.1 4.5 3.5" />
    </svg>
  )
}

function StackIcon(): React.ReactElement {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3l9 4.5-9 4.5-9-4.5L12 3z" />
      <path d="M3 12l9 4.5 9-4.5" />
      <path d="M3 16.5L12 21l9-4.5" />
    </svg>
  )
}

function CheckMark(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" />
      <path d="M5.2 8.2l1.9 1.9 3.7-4.1" />
    </svg>
  )
}

function ClearedEmblem(): React.ReactElement {
  return (
    <div className="superworker-clear-mark" aria-hidden="true">
      <svg width="72" height="72" viewBox="0 0 106 106" fill="none" stroke="currentColor">
        <circle cx="53" cy="53" r="49" opacity="0.16" strokeDasharray="1.5 5" strokeWidth="2.5" />
        <circle cx="53" cy="53" r="41" opacity="0.38" strokeWidth="1.2" />
        <circle cx="53" cy="53" r="35" fill="currentColor" fillOpacity="0.09" stroke="none" />
        <path d="M36 54l11 11 24-25" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.6" />
      </svg>
    </div>
  )
}

/** Severity chip: shows the tier verbatim and attaches weight only when a table was obtained. */
function SevChip(props: { readonly issue: IssueReading }): React.ReactElement | null {
  const t = useT()
  const { issue } = props
  if (issue.severity === undefined) return null
  const tip = issue.weight === null
    ? undefined
    : issue.status === 'resolved' || issue.status === 'rejected'
      ? `${issue.severity} · ${issueWord(t, issue.status)}`
      : issue.payable
        ? t('pool.severity.tip', { severity: issue.severity, weight: issue.weight })
        : `${issue.severity} · ${t('pool.case.decision.exempt')}`
  return (
    <span className={`superworker-sev ${sevClass(issue.severity)}`} title={tip}>
      {issue.severity}
    </span>
  )
}

export function IssuePool(props: {
  readonly project: ProjectReading
  readonly showOtherStates: boolean
  readonly onShowOtherStates: (on: boolean) => void
}): React.ReactElement {
  const t = useT()
  const { pool } = props.project
  const mode: ModeKey = props.showOtherStates ? 'all' : 'open'
  const gauge = gaugeOf(pool)
  const tiers = React.useMemo(() => tierSummariesOf(pool), [pool])
  const exemptCount = React.useMemo(() => exemptCountOf(pool), [pool])
  const dupTitles = React.useMemo(() => duplicateTitlesOf(pool.rows), [pool.rows])

  const [query, setQuery] = React.useState('')
  const [tier, setTier] = React.useState<string | null>(null)
  const [pickedByMode, setPickedByMode] = React.useState<Record<ModeKey, string | null>>({ open: null, all: null })
  const [folds, setFolds] = React.useState<Readonly<Record<string, boolean>>>({})
  const [limits, setLimits] = React.useState<Readonly<Record<string, number>>>({})
  const [compact, setCompact] = React.useState(false)
  const [compactDetailId, setCompactDetailId] = React.useState<string | null>(null)
  const [left, setLeft] = React.useState<number | null>(null)
  const [bar, setBar] = React.useState({ min: POOL_MIN, max: POOL_MIN, now: POOL_MIN })
  const [dragging, setDragging] = React.useState(false)

  const deskRef = React.useRef<HTMLDivElement | null>(null)
  const splitRef = React.useRef<HTMLDivElement | null>(null)
  const gutterRef = React.useRef<HTMLDivElement | null>(null)
  const registerRef = React.useRef<HTMLDivElement | null>(null)
  const caseBodyRef = React.useRef<HTMLDivElement | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const wirePathRef = React.useRef<SVGPathElement | null>(null)
  const wireSvgRef = React.useRef<SVGSVGElement | null>(null)
  const memoryRef = React.useRef<Record<ModeKey, ModeMemory>>({
    open: { pickedId: null, scrollTop: 0 },
    all: { pickedId: null, scrollTop: 0 },
  })
  const prevModeRef = React.useRef<ModeKey>(mode)
  const pendingFocusIdRef = React.useRef<string | null>(null)
  const pendingScrollTopRef = React.useRef<number | null>(null)

  /* Mount the Open/All scope switch in the shell's nav-row toolbox when there are records. */
  const renderTools = React.useCallback(() => {
    if (pool.rows.length === 0) return null
    return (
      <Seg<ModeKey>
        key="issue-scope-seg"
        ariaLabel={t('pool.detail-level.aria')}
        options={[
          {
            id: 'open',
            word: issueWord(t, 'open'),
            title: t('common.count.tip', { state: issueWord(t, 'open'), count: pool.census.open }),
          },
          {
            id: 'all',
            word: t('pool.scope.all'),
            title: otherStatesWord(t, pool),
          },
        ]}
        picked={mode}
        onPick={(side) => {
          if (side === mode) return
          if (registerRef.current !== null) {
            memoryRef.current[mode] = {
              pickedId: pickedByMode[mode],
              scrollTop: registerRef.current.scrollTop,
            }
          }
          setCompactDetailId(null)
          props.onShowOtherStates(side === 'all')
        }}
      />
    )
  }, [pool, mode, t, pickedByMode, props.onShowOtherStates])

  usePaneTools('issue', renderTools)

  const isFiltering = query.trim().length > 0 || tier !== null
  const groups = React.useMemo(
    () => filterPoolGroups(pool, { query, tier, showOtherStates: props.showOtherStates }),
    [pool, query, tier, props.showOtherStates],
  )
  const activePickedId = pickedByMode[mode]
  const selectedId = React.useMemo(
    () => resolveSelectedId(groups, activePickedId),
    [groups, activePickedId],
  )
  const selected = React.useMemo(() => {
    if (selectedId === null) return null
    for (const group of groups) {
      const found = group.entries.find((entry) => entry.id === selectedId)
      if (found !== undefined) return found
    }
    return null
  }, [groups, selectedId])

  /* Restore remembered list scroll when toggling between Open and All. */
  React.useLayoutEffect(() => {
    if (prevModeRef.current === mode) return
    prevModeRef.current = mode
    const saved = memoryRef.current[mode].scrollTop
    if (registerRef.current !== null) registerRef.current.scrollTop = saved
  }, [mode])

  /* Reset detail scroll when the active case changes. */
  React.useEffect(() => {
    if (caseBodyRef.current !== null) caseBodyRef.current.scrollTop = 0
  }, [selected?.id])

  /* Track container width for embedded side-panels as well as narrow viewports. */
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

  /* Measure the draggable split bounds. */
  const barAt = React.useCallback(() => {
    const split = splitRef.current
    const gutter = gutterRef.current
    if (split === null || gutter === null) return { now: POOL_MIN, max: POOL_MIN, width: 0 }
    const box = split.getBoundingClientRect()
    const handle = gutter.getBoundingClientRect()
    const max = Math.max(POOL_MIN, Math.round(box.width - handle.width - CASE_MIN))
    const defaultNow = Math.round(box.width * DEFAULT_LEFT_RATIO)
    return {
      now: left === null ? Math.max(POOL_MIN, Math.min(defaultNow, max)) : left,
      max,
      width: box.width,
    }
  }, [left])

  const paintBar = React.useCallback(() => {
    const at = barAt()
    setBar({ min: POOL_MIN, max: at.max, now: left === null ? at.now : Math.min(left, at.max) })
  }, [barAt, left])

  React.useEffect(() => {
    const onResize = (): void => {
      const at = barAt()
      if (left !== null && at.width > 0 && left > at.max) setLeft(at.max)
      else paintBar()
    }
    paintBar()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [paintBar, barAt, left, compact])

  const clampBar = (to: number): number => {
    const at = barAt()
    return Math.max(POOL_MIN, Math.min(Math.round(to), at.max))
  }

  /* Draw the subtle wide-screen connector from the selected row to the case nameplate. */
  const updateWire = React.useCallback(() => {
    const svg = wireSvgRef.current
    const pathEl = wirePathRef.current
    const list = registerRef.current
    if (svg === null || pathEl === null || list === null || compact || selected === null) {
      if (pathEl !== null) pathEl.setAttribute('d', '')
      return
    }
    const row = findIssueRow(list, selected.id)
    const plate = splitRef.current?.querySelector('.superworker-case-head') as HTMLElement | null
    if (row === null || plate === null) {
      pathEl.setAttribute('d', '')
      return
    }
    const origin = svg.getBoundingClientRect()
    const a = row.getBoundingClientRect()
    const b = plate.getBoundingClientRect()
    const l = list.getBoundingClientRect()
    const mid = a.top + a.height / 2
    if (origin.width === 0 || mid < l.top + STICKY_HEAD_HEIGHT || mid > l.bottom) {
      pathEl.setAttribute('d', '')
      return
    }
    const x = a.right - origin.left
    const y = mid - origin.top
    const tx = b.left - origin.left
    const ty = b.top + b.height / 2 - origin.top
    if (tx <= x + 8) {
      pathEl.setAttribute('d', '')
      return
    }
    const bend = (tx + x) / 2
    const r = Math.min(16, Math.abs(ty - y) / 2, (tx - x) * 0.45)
    const dir = ty >= y ? 1 : -1
    const d = Math.abs(ty - y) < 8
      ? `M${x} ${y} H${tx}`
      : `M${x} ${y} H${bend - r} q${r} 0 ${r} ${dir * r} V${ty - dir * r} q0 ${dir * r} ${r} ${dir * r} H${tx}`
    pathEl.setAttribute('d', d)
  }, [compact, selected])

  React.useLayoutEffect(() => {
    const frame = requestAnimationFrame(updateWire)
    return () => cancelAnimationFrame(frame)
  }, [updateWire, left, folds, limits, groups, compact, selected?.id])

  React.useEffect(() => {
    const list = registerRef.current
    if (list === null) return undefined
    let frame = 0
    const onScroll = (): void => {
      memoryRef.current[mode].scrollTop = list.scrollTop
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(updateWire)
    }
    list.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(frame)
      list.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [mode, updateWire])

  /* Restore scroll position and row focus after closing compact detail view. */
  React.useLayoutEffect(() => {
    if (compactDetailId !== null) return
    const list = registerRef.current
    if (list !== null && pendingScrollTopRef.current !== null) {
      list.scrollTop = pendingScrollTopRef.current
      pendingScrollTopRef.current = null
    }
    const focusId = pendingFocusIdRef.current
    if (focusId !== null && list !== null) {
      pendingFocusIdRef.current = null
      const btn = findIssueRow(list, focusId)
      btn?.focus({ preventScroll: true })
    }
  }, [compactDetailId, compact])

  const selectIssue = (id: string, openCompactDetail: boolean): void => {
    setPickedByMode((prev) => ({ ...prev, [mode]: id }))
    memoryRef.current[mode].pickedId = id
    if (compact && openCompactDetail) {
      pendingScrollTopRef.current = registerRef.current?.scrollTop ?? 0
      memoryRef.current[mode].scrollTop = pendingScrollTopRef.current
      setCompactDetailId(id)
    }
  }

  const closeCompactDetail = React.useCallback((): void => {
    const backId = compactDetailId ?? selected?.id ?? null
    pendingFocusIdRef.current = backId
    pendingScrollTopRef.current = memoryRef.current[mode].scrollTop
    setCompactDetailId(null)
  }, [compactDetailId, selected?.id, mode])

  const ensureRowVisible = (targetId: string, focus: boolean): void => {
    const group = groups.find((g) => g.entries.some((e) => e.id === targetId))
    if (group === undefined) return
    const idx = group.entries.findIndex((e) => e.id === targetId)
    setFolds((prev) => ({ ...prev, [group.key]: true }))
    const needed = Math.ceil((idx + 1) / SLICE_STEP) * SLICE_STEP
    setLimits((prev) => ((prev[group.key] ?? SLICE_STEP) >= needed ? prev : { ...prev, [group.key]: needed }))
    requestAnimationFrame(() => {
      const list = registerRef.current
      if (list === null) return
      const row = findIssueRow(list, targetId)
      if (row === null) return
      const bounds = list.getBoundingClientRect()
      const rect = row.getBoundingClientRect()
      const topDelta = rect.top - bounds.top - STICKY_HEAD_HEIGHT
      if (topDelta < 0) list.scrollTop += topDelta
      else if (rect.bottom > bounds.bottom - 4) list.scrollTop += rect.bottom - bounds.bottom + 4
      if (focus) row.focus({ preventScroll: true })
      updateWire()
    })
  }

  const locateSelected = (): void => {
    if (selected === null) return
    if (compactDetailId !== null) setCompactDetailId(null)
    ensureRowVisible(selected.id, true)
  }

  const clearFilters = (): void => {
    setQuery('')
    setTier(null)
    if (registerRef.current !== null) registerRef.current.scrollTop = 0
    searchRef.current?.focus()
  }

  const toggleTier = (sev: string): void => {
    setTier((prev) => (prev === sev ? null : sev))
    if (registerRef.current !== null) registerRef.current.scrollTop = 0
  }

  const jumpToStatus = (status: 'acknowledged' | 'resolved' | 'rejected'): void => {
    const target = pool.groups.find((g) => g.key === status)?.entries[0]
    setQuery('')
    setTier(null)
    setCompactDetailId(null)
    setFolds((prev) => ({ ...prev, [status]: true }))
    if (target !== undefined) {
      setPickedByMode((prev) => ({ ...prev, all: target.id }))
      memoryRef.current.all.pickedId = target.id
    }
    if (!props.showOtherStates) props.onShowOtherStates(true)
    if (target !== undefined) {
      requestAnimationFrame(() => ensureRowVisible(target.id, false))
    }
  }

  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      if (query.length > 0 || tier !== null) {
        event.preventDefault()
        clearFilters()
      }
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'Enter') return
    if (event.nativeEvent.isComposing) return
    const first = registerRef.current?.querySelector('button.superworker-reg-row[data-issue]') as HTMLElement | null
    if (first === null) return
    event.preventDefault()
    const id = first.getAttribute('data-issue')
    if (id !== null) selectIssue(id, false)
    first.focus()
  }

  const onRegisterKey = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const rows = [...(event.currentTarget.querySelectorAll('button.superworker-reg-row[data-issue]'))] as HTMLElement[]
    if (rows.length === 0) return
    const at = rows.indexOf(event.target as HTMLElement)
    let next: HTMLElement | undefined
    if (event.key === 'ArrowDown') next = rows[at + 1] ?? rows[0]
    else if (event.key === 'ArrowUp') next = rows[at - 1] ?? rows[rows.length - 1]
    else if (event.key === 'Home') next = rows[0]
    else if (event.key === 'End') next = rows[rows.length - 1]
    if (next === undefined) return
    event.preventDefault()
    next.focus()
    const id = next.getAttribute('data-issue')
    if (id !== null) selectIssue(id, false)
  }

  const onDetailKey = (event: React.KeyboardEvent<HTMLElement>): void => {
    if (compact && compactDetailId !== null && event.key === 'Escape') {
      event.preventDefault()
      closeCompactDetail()
    }
  }

  /* Zero records at all. */
  if (pool.rows.length === 0) {
    return (
      <div className="superworker-page superworker-issue-zero" ref={deskRef}>
        <div className="superworker-zero-card">
          <span className="superworker-zero-icon"><StackIcon /></span>
          <p className="superworker-zero-title">{t('pool.empty')}</p>
        </div>
      </div>
    )
  }

  /* Open mode when no open issues remain: distinguish acknowledged-only from fully cleared. */
  if (!props.showOtherStates && pool.census.open === 0) {
    if (pool.census.acknowledged > 0) {
      return (
        <div className="superworker-page superworker-issue-zero" ref={deskRef}>
          <div className="superworker-zero-card">
            <span className="superworker-zero-icon"><StackIcon /></span>
            <p className="superworker-zero-title">{t('pool.empty.open')}</p>
            <button
              type="button"
              className="superworker-btn"
              onClick={() => jumpToStatus('acknowledged')}
            >
              {t('pool.empty.acknowledged', { count: pool.census.acknowledged })}
            </button>
          </div>
        </div>
      )
    }
    const closedOrder: ('resolved' | 'rejected')[] = ['resolved', 'rejected']
    const nonEmptyClosed = closedOrder.filter((key) => pool.census[key] > 0)
    return (
      <div className="superworker-page superworker-issue-zero is-cleared" ref={deskRef}>
        <div className="superworker-zero-card">
          <ClearedEmblem />
          <h2 className="superworker-cleared-title">{t('pool.empty.cleared')}</h2>
          {nonEmptyClosed.length === 0 ? null : (
            <div className="superworker-cleared-stats">
              {nonEmptyClosed.map((key, idx) => (
                <React.Fragment key={key}>
                  {idx > 0 ? <span className="superworker-vsep" aria-hidden="true" /> : null}
                  <button
                    type="button"
                    className="superworker-cleared-stat"
                    onClick={() => jumpToStatus(key)}
                  >
                    <span>{issueWord(t, key)}</span>
                    <b className="superworker-num">{t('pool.count.rows', { count: pool.census[key] })}</b>
                  </button>
                </React.Fragment>
              ))}
            </div>
          )}
          <button
            type="button"
            className="superworker-btn superworker-cleared-cta"
            onClick={() => jumpToStatus(nonEmptyClosed[0] ?? 'resolved')}
          >
            {t('pool.empty.archive')}
          </button>
        </div>
      </div>
    )
  }

  const splitStyle = left === null || compact
    ? undefined
    : ({ ['--superworker-left' as string]: `${String(left)}px` } as React.CSSProperties)
  const showCompactDetail = compact && compactDetailId !== null && selected !== null

  return (
    <div
      className={`superworker-page superworker-issue-desk${dragging ? ' is-dragging' : ''}`}
      data-compact={compact ? '' : undefined}
      ref={deskRef}
    >
      <IssueMeter
        pool={pool}
        gauge={gauge}
        tiers={tiers}
        exemptCount={exemptCount}
        activeTier={tier}
        onToggleTier={toggleTier}
        onJumpStatus={jumpToStatus}
      />

      <div className="superworker-split" id="split" style={splitStyle} ref={splitRef}>
        {!compact && selected !== null ? (
          <svg
            className={`superworker-issue-wire ${issueToneClass(selected)}`}
            aria-hidden="true"
            ref={wireSvgRef}
          >
            <path ref={wirePathRef} />
          </svg>
        ) : null}

        {showCompactDetail ? null : (
          <div className="superworker-list-pane">
            <div className="superworker-search-tools">
              <label className="superworker-query">
                <SearchIcon />
                <input
                  ref={searchRef}
                  id="pool-search"
                  type="search"
                  value={query}
                  autoComplete="off"
                  placeholder={t('pool.search.placeholder')}
                  aria-label={t('pool.search.placeholder')}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    if (registerRef.current !== null) registerRef.current.scrollTop = 0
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
                  {tier === null ? null : <span>{tier}</span>}
                  <CloseIcon />
                </button>
              ) : null}
              <button
                type="button"
                className="superworker-locate-btn"
                aria-label={t('pool.locate')}
                title={t('pool.locate')}
                disabled={selected === null}
                onClick={locateSelected}
              >
                <CrosshairIcon />
              </button>
            </div>

            <div
              className="superworker-register"
              id="register"
              role="region"
              aria-label={t('pool.scroll.aria')}
              tabIndex={0}
              ref={registerRef}
              onKeyDown={onRegisterKey}
            >
              {groups.length === 0 ? (
                <div className="superworker-none-found">
                  <SearchIcon />
                  <span>{t('pool.empty.match')}</span>
                  <button type="button" className="superworker-link-btn" onClick={clearFilters}>
                    {t('pool.search.clear')}
                  </button>
                </div>
              ) : (
                groups.map((group) => {
                  const open = isGroupExpanded(group.key, folds[group.key], {
                    isFiltering,
                    selectedStatus: selected?.status ?? null,
                  })
                  const limit = limits[group.key] ?? SLICE_STEP
                  const shownEntries = open ? group.entries.slice(0, limit) : []
                  const remaining = group.entries.length - shownEntries.length
                  return (
                    <section className="superworker-bucket" data-bucket={group.key} key={group.key}>
                      <button
                        type="button"
                        className="superworker-bucket-head"
                        aria-expanded={open}
                        onClick={(event) => {
                          const list = registerRef.current
                          const topBefore = event.currentTarget.getBoundingClientRect().top
                          const target = event.currentTarget
                          setFolds((prev) => ({ ...prev, [group.key]: !open }))
                          requestAnimationFrame(() => {
                            if (list === null) return
                            list.scrollTop += target.getBoundingClientRect().top - topBefore
                            updateWire()
                          })
                        }}
                      >
                        <ChevronIcon open={open} />
                        <span className="superworker-reg-head-label">{issueWord(t, group.key)}</span>
                        <span className="superworker-bucket-count superworker-num">
                          {t('pool.count.rows', { count: group.count })}
                        </span>
                      </button>

                      {open ? (
                        <div className="superworker-bucket-body">
                          {shownEntries.map((entry) => (
                            <RegisterRow
                              key={entry.id}
                              issue={entry}
                              current={!compact && entry.id === selected?.id}
                              duplicateTitle={entry.title !== undefined && dupTitles.has(entry.title.trim())}
                              onPick={(id) => selectIssue(id, true)}
                            />
                          ))}
                          {remaining > 0 ? (
                            <button
                              type="button"
                              className="superworker-fold"
                              onClick={() => setLimits((prev) => ({ ...prev, [group.key]: limit + SLICE_STEP }))}
                            >
                              {t('common.expand-more', { count: remaining })}
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </section>
                  )
                })
              )}
            </div>
          </div>
        )}

        {compact ? null : (
          <Grip
            id="gutter"
            className="superworker-gutter"
            label={t('pool.grip.aria')}
            value={bar.now}
            min={bar.min}
            max={bar.max}
            clamp={clampBar}
            step={BAR_STEP}
            {...(barAt().width > 0 ? { resetTo: clampBar(barAt().width * DEFAULT_LEFT_RATIO) } : {})}
            gripRef={gutterRef}
            onChange={setLeft}
            onDragging={setDragging}
          />
        )}

        {!compact || showCompactDetail ? (
          <aside
            className={`superworker-case${showCompactDetail ? ' is-detail-open' : ''}`}
            id="case"
            role="region"
            aria-label={t('pool.case.aria')}
            onKeyDown={onDetailKey}
          >
            {selected === null ? null : (
              <CaseFile
                issue={selected}
                compact={showCompactDetail}
                bodyRef={caseBodyRef}
                onBack={showCompactDetail ? closeCompactDetail : undefined}
              />
            )}
          </aside>
        ) : null}
      </div>
    </div>
  )
}

function IssueMeter(props: {
  readonly pool: PoolReading
  readonly gauge: { readonly line: number; readonly total: number } | null
  readonly tiers: readonly { readonly severity: string; readonly count: number; readonly weight: number | null }[]
  readonly exemptCount: number
  readonly activeTier: string | null
  readonly onToggleTier: (severity: string) => void
  readonly onJumpStatus: (status: 'acknowledged' | 'resolved' | 'rejected') => void
}): React.ReactElement {
  const t = useT()
  const { pool, gauge, tiers, exemptCount } = props

  if (pool.standing.length === 0) {
    const closedKeys: ('resolved' | 'rejected')[] = ['resolved', 'rejected']
    const activeClosed = closedKeys.filter((key) => pool.census[key] > 0)
    return (
      <section className="superworker-issue-settled">
        <span className="superworker-settled-lead">
          <span className="superworker-settled-check"><CheckMark /></span>
          <strong>{t('pool.meter.settled')}</strong>
          <span className="superworker-settled-total superworker-num">{t('pool.meter.total', { count: pool.census.total })}</span>
        </span>
        <div className="superworker-settled-jumps">
          {activeClosed.map((key) => (
            <button
              key={key}
              type="button"
              className="superworker-link-btn"
              onClick={() => props.onJumpStatus(key)}
            >
              <span>{issueWord(t, key)}</span>
              <span className="superworker-num">{t('pool.count.rows', { count: pool.census[key] })}</span>
            </button>
          ))}
        </div>
      </section>
    )
  }

  return (
    <section className="superworker-issue-meter">
      <div className="superworker-meter-row">
        <div className="superworker-meter-read">
          {pool.weight !== null ? (
            <span className="superworker-weight-main">
              <strong className="superworker-num">{String(pool.weight)}</strong>
              <span className="superworker-weight-unit">{t('pool.meter.weight')}</span>
            </span>
          ) : (
            <span className="superworker-weight-main">
              <strong className="superworker-num">{String(pool.census.standing)}</strong>
              <span className="superworker-weight-unit">{t('pool.meter.standing-unit')}</span>
            </span>
          )}
          {gauge === null ? null : (
            <React.Fragment>
              <span className="superworker-vsep" aria-hidden="true" />
              <span
                className="superworker-policy-tag"
                title={t('pool.policy-line.tip', { value: gauge.line })}
              >
                <span>{t('pool.meter.policy')}</span>
                <b className="superworker-num">{String(gauge.line)}</b>
              </span>
            </React.Fragment>
          )}
          {exemptCount > 0 ? (
            <span className="superworker-exempt-note">
              {t('pool.meter.exempt', { count: exemptCount })}
            </span>
          ) : null}
        </div>

        {tiers.length === 0 ? null : (
          <div className="superworker-tier-keys" role="group" aria-label={t('pool.meter.tiers.aria')}>
            {tiers.map((item) => {
              const pressed = props.activeTier === item.severity
              const tip = item.weight === null
                ? t('pool.meter.tier.tip.bare', { severity: item.severity, count: item.count })
                : t('pool.meter.tier.tip', { severity: item.severity, count: item.count, weight: item.weight })
              return (
                <button
                  key={item.severity}
                  type="button"
                  className={`superworker-tier-key ${sevClass(item.severity)}`}
                  aria-pressed={pressed}
                  title={tip}
                  onClick={() => props.onToggleTier(item.severity)}
                >
                  <i className="superworker-tier-dot" aria-hidden="true" />
                  <span>{item.severity}</span>
                  <b className="superworker-num">{t('pool.meter.tier.count', { count: item.count })}</b>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {gauge === null ? null : <Gauge pool={pool} line={gauge.line} total={gauge.total} />}
    </section>
  )
}

/**
 * The weight gauge: one `.superworker-block` slot per weight unit, scaled to fill the meter width
 * without horizontal overflow, with the policy pin anchored at `line / max(line, total)`.
 */
function Gauge(props: { readonly pool: PoolReading; readonly line: number; readonly total: number }): React.ReactElement {
  const t = useT()
  const { pool, line, total } = props
  const units = Math.max(line, total)
  const blocks: { readonly severity: string | undefined; readonly carried: boolean; readonly title: string }[] = []
  for (const issue of pool.standing) {
    if (!issue.payable || issue.weight === null) continue
    const weight = issue.weight
    for (let at = 0; at < weight && blocks.length < units; at += 1) {
      blocks.push({
        severity: issue.severity,
        carried: issue.status === 'acknowledged',
        title: t('pool.weight.tip', {
          severity: issue.severity ?? '',
          weight: issue.weight,
          title: issue.title ?? '',
        }),
      })
    }
  }
  const [filled, setFilled] = React.useState(false)
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setFilled(true))
    return () => cancelAnimationFrame(frame)
  }, [])
  const pinPct = units > 0 ? Math.min(100, Math.max(0, (line / units) * 100)) : 0
  return (
    <div
      className="superworker-gauge"
      id="gauge"
      role="group"
      aria-label={t('pool.meter.aria', { total, line })}
    >
      <div className="superworker-scale" id="scale">
        {blocks.map((block, at) => (
          <i
            className={`superworker-block ${sevClass(block.severity)}${block.carried ? ' is-carried' : ''}${filled && !block.carried ? ' is-fill' : ''}`}
            key={`b${String(at)}`}
            title={block.title}
          />
        ))}
        {Array.from({ length: Math.max(0, units - blocks.length) }, (_, at) => (
          <i className="superworker-block" key={`e${String(at)}`} />
        ))}
      </div>
      <i
        className="superworker-line"
        style={{ left: `${pinPct}%` }}
        title={t('pool.policy-line.tip', { value: line })}
      />
    </div>
  )
}

function RegisterRow(props: {
  readonly issue: IssueReading
  readonly current: boolean
  readonly duplicateTitle: boolean
  readonly onPick: (id: string) => void
}): React.ReactElement {
  const t = useT()
  const { issue } = props
  const primaryLoc = issue.files[0] ?? issue.module ?? issue.source ?? issue.id
  const extraFiles = issue.files.length > 1 ? issue.files.length - 1 : 0
  const showDisambiguator = props.duplicateTitle && primaryLoc !== issue.id
  return (
    <button
      type="button"
      className={`superworker-reg-row is-${issue.status} ${issueToneClass(issue)}`}
      data-issue={issue.id}
      aria-current={props.current}
      onClick={() => props.onPick(issue.id)}
    >
      <SevChip issue={issue} />
      <span className="superworker-reg-main">
        <span className="superworker-title" title={issue.title ?? issue.id}>
          {issue.title ?? issue.id}
        </span>
        <span className="superworker-reg-sub">
          <span className="superworker-reg-path" title={primaryLoc}>{primaryLoc}</span>
          {extraFiles > 0 ? (
            <span className="superworker-reg-more superworker-num">{t('pool.row.extra-files', { count: extraFiles })}</span>
          ) : null}
          {showDisambiguator ? (
            <span className="superworker-reg-dup superworker-num" title={issue.id}>{issue.id}</span>
          ) : null}
        </span>
      </span>
      <span className="superworker-reg-end">
        {!issue.payable && (issue.status === 'open' || issue.status === 'acknowledged') ? (
          <span className="superworker-reg-exempt" title={t('pool.case.decision.exempt')}>
            <ExemptIcon />
          </span>
        ) : null}
        <span className="superworker-reg-arrow" aria-hidden="true">
          <ChevronIcon right />
        </span>
      </span>
    </button>
  )
}

function CaseFile(props: {
  readonly issue: IssueReading
  readonly compact: boolean
  readonly bodyRef: React.RefObject<HTMLDivElement | null>
  readonly onBack?: (() => void) | undefined
}): React.ReactElement {
  const t = useT()
  const { issue } = props
  const standing = issue.status === 'open' || issue.status === 'acknowledged'
  const weightFact = !standing
    ? null
    : !issue.payable
      ? t('pool.case.decision.exempt')
      : issue.weight !== null
        ? t('pool.case.weight', { weight: issue.weight })
        : null
  const statusTone = issue.status === 'resolved'
    ? 'is-resolved'
    : issue.status === 'rejected' || issue.status === 'acknowledged'
      ? 'is-quiet'
      : sevClass(issue.severity)

  return (
    <article className={`superworker-case-card ${issueToneClass(issue)}`}>
      {props.compact && props.onBack !== undefined ? (
        <div className="superworker-case-backbar">
          <button type="button" className="superworker-case-back" onClick={props.onBack}>
            <BackIcon />
            <span>{t('pool.case.back')}</span>
          </button>
          <span className={`superworker-case-status ${statusTone}`}>
            {issueWord(t, issue.status)}
          </span>
        </div>
      ) : null}

      <div className="superworker-case-head">
        <SevChip issue={issue} />
        <h2 className="superworker-case-title">{issue.title ?? issue.id}</h2>
        {props.compact ? null : (
          <span className={`superworker-case-status ${statusTone}`}>
            {issueWord(t, issue.status)}
          </span>
        )}
      </div>

      <div className="superworker-case-scroll" tabIndex={0} ref={props.bodyRef}>
        <div className="superworker-case-facts">
          {issue.module === undefined ? null : <span className="superworker-case-fact">{issue.module}</span>}
          {issue.source === undefined ? null : <span className="superworker-case-fact">{issue.source}</span>}
          {weightFact === null ? null : <span className="superworker-case-fact superworker-num">{weightFact}</span>}
          {issue.decision === undefined || issue.decision === 'unknown' || issue.decision === 'external' ? null : (
            <span className="superworker-case-fact">{issue.decision}</span>
          )}
          {issue.checkCount === null ? null : (
            <span className="superworker-case-fact superworker-num">
              {t('pool.case.checks', { count: issue.checkCount })}
            </span>
          )}
          <span className="superworker-case-id" title={issue.id}>{issue.id}</span>
        </div>

        {issue.description === undefined ? null : (
          <CaseSection label={t('pool.case.description')} body={prose(issue.description)} />
        )}
        {issue.reason === undefined ? null : (
          <CaseSection label={t('pool.case.reason')} body={prose(issue.reason)} />
        )}
        {issue.suggestion === undefined ? null : (
          <CaseSection label={t('pool.case.suggestion')} body={prose(issue.suggestion)} />
        )}
        {issue.files.length === 0 ? null : (
          <section className="superworker-case-sec">
            <h3 className="superworker-case-label">{t('pool.case.locations')}</h3>
            <ul className="superworker-places">
              {issue.files.map((file) => (
                <li key={file} title={file}>
                  <FileIcon />
                  <code className="superworker-code">{file}</code>
                </li>
              ))}
            </ul>
          </section>
        )}
        {issue.planPath === undefined ? null : (
          <section className="superworker-case-sec">
            <h3 className="superworker-case-label">{t('pool.case.plan')}</h3>
            <p className="superworker-case-plan superworker-code" title={issue.planPath}>{issue.planPath}</p>
          </section>
        )}
      </div>
    </article>
  )
}

function CaseSection(props: { readonly label: string; readonly body: React.ReactNode }): React.ReactElement {
  return (
    <section className="superworker-case-sec">
      <h3 className="superworker-case-label">{props.label}</h3>
      <p className="superworker-case-body">{props.body}</p>
    </section>
  )
}
