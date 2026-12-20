/**
 * The snapshot and the logs, read once: the list's rows, each session's four
 * derived moments, its fold, and the parent links.
 *
 * Every judgment of the reading asks this index instead of walking the same
 * table again — however many seats, bars and yields ask — so the whole reading
 * costs one scan per session and one fold per session, and no two readers can
 * disagree about a moment or a bond.
 */
import { asRecord, text, toEpoch, toEpochStrict } from '../fields.ts'
import type { OverviewEvent, OverviewRow } from '../overview-fold.ts'
import { foldRows } from '../overview-fold.ts'
import type { OverviewEnding, OverviewSessionRow, OverviewSnapshot } from './types.ts'

export function rowsOf(snapshot: OverviewSnapshot): Readonly<Record<string, OverviewSessionRow>> {
  return asRecord(snapshot.byId) as Readonly<Record<string, OverviewSessionRow>> | undefined ?? {}
}

export function listedIds(snapshot: OverviewSnapshot): readonly string[] {
  if (!Array.isArray(snapshot.ids)) return []
  return snapshot.ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
}

/** The moment a reading was taken at, read the same way a row's own moment is; absent says nothing. */
export function atOf(raw: unknown): Date | null {
  const ms = toEpoch(raw)
  return ms === null ? null : new Date(ms)
}

/**
 * One session's four derived moments, off its own events: when the conversation
 * started, when it last moved, when its last turn ended, and how that turn ended
 * ({@link OverviewEnding}).
 */
export interface SessionDerived {
  readonly startedAt: Date | null
  readonly endedAt: Date | null
  readonly turnedAt: number | null
  readonly ending: OverviewEnding | undefined
}

/** What a session with no events at all derives to: no moment, no ending. */
const NOTHING_DERIVED: SessionDerived = { startedAt: null, endedAt: null, turnedAt: null, ending: undefined }

/**
 * The per-session event index, built once as the reading opens (one
 * {@link derivedOf} scan per session): when the conversation started (the
 * earliest moment its events carry), when it last moved (the newest — the end of
 * the span a window that stopped is measured to, the log's own last word, not the
 * moment this reading was taken), when its last turn ended (the log's last
 * `turn/end`), and how that turn ended. Every judgment below reads the index
 * instead of walking the same table again, however many seats, bars and yields
 * ask.
 *
 * The log's stamps are epoch milliseconds and read as numbers alone —
 * `toEpochStrict` in fields.ts is that guard's one copy; the row's and the
 * reading's epoch-or-string convention (`toEpoch`) is not the events', and a
 * stamp that is not a finite number is not a moment here.
 * `turnedAt` is the conversation's own last word — the moment a window that
 * yielded to work of its own is read against — and both ends of that comparison
 * are the log's own, so nothing here is a guess about a clock.
 */
export function derivedAll(
  events: Readonly<Record<string, readonly OverviewEvent[]>> | undefined,
): Readonly<Record<string, SessionDerived>> {
  const derived: Record<string, SessionDerived> = {}
  for (const [id, list] of Object.entries(events ?? {})) derived[id] = derivedOf(list)
  return derived
}

/** One session's index entry: the four derived values, read in one walk of its own events. */
function derivedOf(events: readonly OverviewEvent[] | undefined): SessionDerived {
  let low: number | undefined
  let high: number | undefined
  let turnedAt: number | null = null
  let ending: OverviewEnding | undefined
  for (const event of events ?? []) {
    const time = toEpochStrict(event.time)
    if (time !== undefined) {
      if (low === undefined || time < low) low = time
      if (high === undefined || time > high) high = time
    }
    if (text(event.type) !== 'turn/end') continue
    if (time !== undefined) turnedAt = time
    const reason = asRecord(asRecord(event.data)?.reason)
    const kind = text(reason?.kind)
    if (kind === undefined) continue
    const cause = kind === 'aborted' ? text(asRecord(reason?.reason)?.kind) : undefined
    ending = cause === undefined ? { kind } : { kind, cause }
  }
  return {
    startedAt: low === undefined ? null : new Date(low),
    endedAt: high === undefined ? null : new Date(high),
    turnedAt,
    ending,
  }
}

/** The index's entry for a session; a session with no entry derives to nothing. */
export function derivedIn(derived: Readonly<Record<string, SessionDerived>>, id: string): SessionDerived {
  return derived[id] ?? NOTHING_DERIVED
}

/**
 * The fold, once per session: the reader that folds a session's log into its
 * rows, remembering each id's rows as it goes — a window's rows and its leg's
 * row count read one folding, never two.
 */
export function foldsOnce(
  events: Readonly<Record<string, readonly OverviewEvent[]>> | undefined,
): (id: string) => readonly OverviewRow[] {
  const memo = new Map<string, readonly OverviewRow[]>()
  return (id) => {
    const held = memo.get(id)
    if (held !== undefined) return held
    const rows = foldRows(events?.[id])
    memo.set(id, rows)
    return rows
  }
}

/**
 * The rows' parent links, read once for the whole reading: each session's children, and every row
 * that names a parent at all (the rows the list holds without listing them).
 *
 * The bond — which conversation dispatched which — is one fact of the snapshot, so it is scanned
 * once here and every reader asks this index: the seats, the rail's order, the yield test and the
 * panel's watch list all read the same links, and none of them reads `parentId` again.
 */
export interface ChildLinks {
  /** Each session's children, in the list's own key order. */
  readonly of: ReadonlyMap<string, ReadonlySet<string>>
  /** Every row naming a parent, in the list's own key order. */
  readonly ids: readonly string[]
}

export function childLinksOf(rows: Readonly<Record<string, OverviewSessionRow>>): ChildLinks {
  const of = new Map<string, Set<string>>()
  const ids: string[] = []
  for (const [id, row] of Object.entries(rows)) {
    const parent = row?.parentId
    if (typeof parent !== 'string' || parent.length === 0) continue
    ids.push(id)
    const held = of.get(parent)
    if (held === undefined) of.set(parent, new Set([id]))
    else held.add(id)
  }
  return { of, ids }
}

/* The rows the list knows without listing: DSH keeps a session's dispatched subagents in its own
    `byId` map — each carrying the `parentId` of the session that dispatched it — while the ordered
    list holds top-level sessions only. A row with no parent link is a top-level session and is drawn
    only when the list lists it; the bond to a window is the only reason to look past the list. */
export function rowIdsOf(order: readonly string[], links: ChildLinks): readonly string[] {
  return [...new Set([...order, ...links.ids])]
}
