/**
 * The optional seam on DSH's session-status table, and the celebration judgment over one finished
 * line.
 *
 * DSH's `@deepseek-ai/dsh-client-ui-session-status` names a session's completion reminders: whether
 * the latest completion is still unread, whether it failed, and whether reading marks can be sent
 * yet. This module reads that table through two duck-typed roads and never imports the package:
 * the seat's `useSessionStatus` hook (a standard prop, present only when the composition provides
 * it) and the `uiSession.sessionStatus` service on the plugin context. Either road may be absent —
 * a non-DSH host, or a DSH without that package — and the callers treat absent as absent: the
 * panel mounts the same, and the celebration judgment falls back to what this host knows on its
 * own. Nothing here writes to `.superworker/`; a completion's celebrated memory lives in the
 * browser store, keyed per workspace, with an in-memory set behind a page that offers no store.
 */

import type { LastDoneReading } from '../../model/index.ts'
import { injectAt, type ClientContext } from './context.ts'
import { serviceAt } from './data.ts'
import { safeStorage, type SafeStorage } from '../shared/storage.ts'

/** The two status facts one session's row carries, read defensively off DSH's own spelling. */
export interface SessionStatusRow {
  /** The latest completion is still unread (or the record carries a manual unread mark). */
  readonly completionUnread: boolean
  /** That unread completion ended with an execution error the host observed. */
  readonly completionFailed: boolean
}

/** The status table at one moment: whether marks can be sent yet, and the rows by session identity. */
export interface SessionStatusSnapshot {
  /** The host reading baseline has arrived; until it has, a mark would be refused. */
  readonly readingReady: boolean
  /** Status by session identity. */
  readonly rows: ReadonlyMap<string, SessionStatusRow>
}

/**
 * The face the panel reads, whatever road it came in on. The snapshot's identity is stable while
 * no status fact changes, so an external-store hook can read it; `mark` is absent only on roads
 * that cannot mark, and any refusal to mark stays contained here.
 */
export interface SessionStatusSource {
  getSnapshot(): SessionStatusSnapshot
  subscribe(listener: () => void): () => void
  /** Whether reading marks can be sent: the host baseline has arrived; `false` while this road cannot say so. */
  readingReady(): boolean
  /** Mark one session read or unread; absent on roads that cannot mark. */
  mark?(sessionId: string, unread: boolean): void
}

/** The empty reading: one stable object, so a face without a table never churns a store. */
const EMPTY_SNAPSHOT: SessionStatusSnapshot = Object.freeze({ readingReady: false, rows: new Map() })

/** One row out of the table: the record's words are booleans, and anything else reads as false. */
function rowOf(raw: unknown): SessionStatusRow | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const held = raw as { readonly completionUnread?: unknown; readonly completionFailed?: unknown }
  return {
    completionUnread: held.completionUnread === true,
    completionFailed: held.completionFailed === true,
  }
}

/** The rows a raw table holds, read off either spelling it ships in: a map, or a plain record. */
function readRows(raw: object): ReadonlyMap<string, SessionStatusRow> {
  const rows = new Map<string, SessionStatusRow>()
  const table = raw as { readonly forEach?: unknown; readonly get?: unknown }
  if (typeof table.forEach === 'function' && typeof table.get === 'function') {
    (table.forEach as (visit: (value: unknown, key: unknown) => void) => void).call(raw, (value, key) => {
      const row = rowOf(value)
      if (typeof key === 'string' && key.length > 0 && row !== undefined) rows.set(key, row)
    })
    return rows
  }
  if (Array.isArray(raw)) return rows
  for (const [key, value] of Object.entries(raw)) {
    const row = rowOf(value)
    if (key.length > 0 && row !== undefined) rows.set(key, row)
  }
  return rows
}

/**
 * Normalized snapshots memoized by raw reference, so a store's `getSnapshot` never hands React a
 * fresh object. The baseline bit stands beside the rows in one snapshot, so a changed bit rebuilds
 * it even when the table itself has not moved.
 */
const tableMemo = new WeakMap<object, { readonly ready: boolean; readonly snapshot: SessionStatusSnapshot }>()

function normalizedSnapshot(raw: unknown, ready: boolean): SessionStatusSnapshot {
  if (typeof raw !== 'object' || raw === null) return EMPTY_SNAPSHOT
  const held = tableMemo.get(raw)
  if (held !== undefined && held.ready === ready) return held.snapshot
  const snapshot: SessionStatusSnapshot = { readingReady: ready, rows: readRows(raw) }
  tableMemo.set(raw, { ready, snapshot })
  return snapshot
}

function readTable(face: unknown): unknown {
  const read = (face as { getSnapshot?: unknown } | null | undefined)?.getSnapshot
  if (typeof read !== 'function') return undefined
  try {
    return (read as () => unknown).call(face)
  } catch {
    return undefined
  }
}

/**
 * The seat's session-status hook, read the way the session-list hook is: called with an identity
 * selector, where a hook legally runs (a component's render, or a test's stand-in), then folded
 * into a plain snapshot. Not a function, or a table that cannot be read, is no road at all —
 * `undefined`, never an empty guess.
 *
 * The hook carries the rows alone; the baseline bit lives on the service, so this road reports
 * `readingReady: false` and {@link foldSessionStatus} supplies the real bit when the service road
 * stands beside it.
 */
export function sessionStatusSnapshotOf(useSessionStatus: unknown): SessionStatusSnapshot | undefined {
  if (typeof useSessionStatus !== 'function') return undefined
  let raw: unknown
  try {
    raw = (useSessionStatus as (select: (state: unknown) => unknown) => unknown)((state) => state)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  return normalizedSnapshot(raw, false)
}

/** What this seam needs of DSH's `uiSession.sessionStatus` service, spelled as it actually ships. */
interface ServiceFace {
  readonly getSnapshot?: unknown
  readonly subscribe?: unknown
  readonly mark?: unknown
  readonly readingReady?: unknown
}

/** The service's baseline bit sits behind its own observable; a face that cannot say so says no. */
function readingReadyOf(face: ServiceFace): boolean {
  const held = face.readingReady
  if (typeof held !== 'object' || held === null) return false
  const read = (held as { getSnapshot?: unknown }).getSnapshot
  if (typeof read !== 'function') return false
  try {
    return (read as () => unknown).call(held) === true
  } catch {
    return false
  }
}

/**
 * The service road: the `uiSession.sessionStatus` face off a context, wrapped so a throwing or
 * refusing host never reaches the panel. `mark` sends through when the service offers it and
 * swallows both a synchronous refusal and a rejected promise — a refused mark leaves the
 * reminder as it was, which is the service's own answer and no error of this panel's.
 * @param owner - A context (the plugin's own, or the one given to the inject callback).
 */
export function sessionStatusAt(owner: unknown): SessionStatusSource | undefined {
  const face = serviceAt(owner, 'uiSession.sessionStatus') as ServiceFace | undefined
  if (face === undefined || typeof face.getSnapshot !== 'function' || typeof face.subscribe !== 'function') {
    return undefined
  }
  return {
    getSnapshot: () => normalizedSnapshot(readTable(face), readingReadyOf(face)),
    subscribe(listener) {
      let off: (() => void) | undefined
      try {
        const held = (face.subscribe as (l: () => void) => unknown).call(face, listener)
        off = typeof held === 'function' ? (held as () => void) : undefined
      } catch {
        off = undefined
      }
      return () => {
        try {
          off?.()
        } catch {
          /* An unsubscribe that throws is best-effort: the road simply stops living. */
        }
      }
    },
    readingReady: () => readingReadyOf(face),
    mark(sessionId, unread) {
      if (typeof face.mark !== 'function') return
      try {
        const sent = (face.mark as (id: string, unread: boolean) => unknown).call(face, sessionId, unread)
        Promise.resolve(sent).catch(() => {
          /* A refused mark leaves the reminder standing; the host already said so. */
        })
      } catch {
        /* Contained here, as every failure on this road is. */
      }
    },
  }
}

/** The faces memoized per hook snapshot, so a fold's `getSnapshot` stays one object per fact change. */
const foldMemo = new WeakMap<SessionStatusSnapshot, { readonly ready: boolean; readonly snapshot: SessionStatusSnapshot }>()

function foldedSnapshot(hooked: SessionStatusSnapshot, ready: boolean): SessionStatusSnapshot {
  const held = foldMemo.get(hooked)
  if (held !== undefined && held.ready === ready) return held.snapshot
  const snapshot: SessionStatusSnapshot = { readingReady: ready, rows: hooked.rows }
  foldMemo.set(hooked, { ready, snapshot })
  return snapshot
}

/**
 * The seat's two roads folded into the one face the panel reads. The hook's rows win when it gave
 * some — they arrive subscribed, per render — while the baseline bit and the mark move come from
 * the service road, the only road that carries them. Either road alone answers alone (a hook alone
 * cannot confirm the baseline, so it never reports ready); neither road is `undefined`, and the
 * caller treats that as "this host has no status table", the fallback's own door.
 */
export function foldSessionStatus(
  hooked: SessionStatusSnapshot | undefined,
  store: SessionStatusSource | undefined,
): SessionStatusSource | undefined {
  if (hooked === undefined && store === undefined) return undefined
  if (hooked === undefined) return store
  if (store === undefined) {
    return { getSnapshot: () => hooked, subscribe: () => () => undefined, readingReady: () => false }
  }
  return {
    getSnapshot: () => foldedSnapshot(hooked, store.readingReady()),
    subscribe: store.subscribe,
    readingReady: () => store.readingReady(),
    mark: (sessionId, unread) => store.mark?.(sessionId, unread),
  }
}

/**
 * The context's road, held stable across the service's late arrival: the empty reading until the
 * service lands, then the service's own face behind it — one `subscribe` notification so a reader
 * joined before the arrival re-reads. A context whose service never lands (an older DSH, a
 * composition without the package) keeps the empty reading forever, and nothing on this road ever
 * throws.
 * @param ctx - The browser-half plugin context.
 */
export function createSessionStatus(ctx: unknown): SessionStatusSource {
  const listeners = new Set<() => void>()
  let face: SessionStatusSource | undefined = sessionStatusAt(ctx)
  const sync = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        /* One listener failing stays alone; the others still hear. */
      }
    }
  }
  if (face === undefined) {
    injectAt(ctx as ClientContext, ['uiSession.sessionStatus'], 'the session status table did not attach', (owner) => {
      const found = sessionStatusAt(owner)
      if (found === undefined) return
      face = found
      sync()
    })
  }
  return {
    getSnapshot: () => face?.getSnapshot() ?? EMPTY_SNAPSHOT,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    readingReady: () => face?.readingReady() ?? false,
    mark(sessionId, unread) {
      face?.mark?.(sessionId, unread)
    },
  }
}

/**
 * The facts one finished line's celebration reads, cut loose from any wording: the completion's
 * identity, whose session it landed on, and when it ended. The identity is the line's id and its
 * end moment together — the pair one rerun changes — and nothing short of the pair counts.
 */
export interface CelebrationFacts {
  /** `${cycleId}:${endedAt}`; `null` when the reading carries no id or no moment. */
  readonly key: string | null
  /** The session the last node ran on; absent when the record names none. */
  readonly sessionId: string | undefined
  /** The completion moment, in epoch milliseconds; `null` when the record carries none. */
  readonly endedAtMs: number | null
}

/**
 * The facts, off the model's last-done reading. A line without an id, or whose completion carries
 * no moment, has no identity: `key` is `null`, and no road may celebrate it.
 * @param lastDone - The reading at one moment, from the model layer.
 */
export function factsOfLastDone(lastDone: LastDoneReading): CelebrationFacts {
  const endedAt = lastDone.endedAt
  const endedAtMs = endedAt === null ? null : endedAt.getTime()
  return {
    key: lastDone.cycleId.length === 0 || endedAt === null
      ? null
      : `${lastDone.cycleId}:${endedAt.toISOString()}`,
    sessionId: lastDone.lastNodeSessionId,
    endedAtMs,
  }
}

/** What the judgment reads: the finished line's facts, and whichever road this host stands on. */
export interface CelebrationInput {
  readonly facts: CelebrationFacts
  /**
   * DSH's status table, when this host has one. Its presence alone selects the road: with a table
   * standing, the host's own reminder answers; without one, the known-sessions fallback does.
   */
  readonly status?: SessionStatusSnapshot | undefined
  /** Fallback road: the sessions this host knows. */
  readonly knownSessions?: ReadonlySet<string> | undefined
  /** Fallback road: this host's first-recorded moment, in epoch milliseconds. */
  readonly baselineAt?: number | undefined
}

/** The judgment's answer: celebrate on this session by this key, or stand down. */
export type CelebrationVerdict =
  | { readonly celebrate: true; readonly sessionId: string; readonly key: string }
  | { readonly celebrate: false }

const NOT_YET: CelebrationVerdict = { celebrate: false }

/**
 * Whether this one completion deserves the celebration, judged pure: the record's facts, the
 * host's reminder, and the caller's own memory, and nothing else. The two roads answer by the
 * same gates the user pinned —
 *
 * - with a status table standing and its baseline arrived: the last node's session is known, the
 *   host shows that session's completion unread, the completion did not fail, and the identity
 *   `${cycleId}:${endedAt}` has not been celebrated yet. Re-reading the same completion — the
 *   green dot relit by a follow-up question — answers no again, because the identity has not
 *   changed; a rerun writes a new end moment, a new identity, and may celebrate again.
 * - with no table: the last node's session is one this host knows, the identity is uncelebrated,
 *   and the completion ended after this host's first-recorded moment — so a fresh install, an
 *   upgrade's first open, or a record moved between hosts never replays an old line's finish.
 *
 * A completion with no identity, or whose last node names no session, never celebrates on either
 * road: a missing fact is an empty answer, not a guess.
 * @param input - The finished line's facts and the road's inputs.
 * @param celebrated - The caller's memory of this completion's identity.
 */
export function celebrationOf(input: CelebrationInput, celebrated: (key: string) => boolean): CelebrationVerdict {
  const { facts } = input
  if (facts.key === null || facts.sessionId === undefined || facts.sessionId.length === 0) return NOT_YET
  if (celebrated(facts.key)) return NOT_YET
  const status = input.status
  if (status !== undefined) {
    if (status.readingReady !== true) return NOT_YET
    const row = status.rows.get(facts.sessionId)
    if (row === undefined || row.completionUnread !== true || row.completionFailed === true) return NOT_YET
    return { celebrate: true, sessionId: facts.sessionId, key: facts.key }
  }
  if (input.knownSessions?.has(facts.sessionId) !== true) return NOT_YET
  if (facts.endedAtMs === null) return NOT_YET
  if (input.baselineAt !== undefined && facts.endedAtMs <= input.baselineAt) return NOT_YET
  return { celebrate: true, sessionId: facts.sessionId, key: facts.key }
}

/** The gate's face: the judgment with one ledger's memory behind it, and the ledger's own baseline. */
export interface CelebrationGate {
  /** Judge one finished line against its road and this ledger's memory. */
  judge(input: CelebrationInput): CelebrationVerdict
  /** Record a completion identity as celebrated. */
  mark(key: string): void
  /** This host's first-recorded moment, in epoch milliseconds; the fallback holds every earlier completion back. */
  readonly baselineAt: number
}

/** The persisted ledger, one workspace's own: when this host first looked, and what it celebrated. */
interface LedgerRecord {
  readonly baseline: number
  readonly keys: readonly string[]
}

/** The browser key one workspace's ledger lives under; the workspace key is the caller's own. */
const LEDGER_PREFIX = 'dsh-superworker.celebration.'

function readLedger(store: SafeStorage, storageKey: string): LedgerRecord | null {
  try {
    const raw = store.getItem(storageKey)
    if (raw === null) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const held = parsed as { readonly baseline?: unknown; readonly keys?: unknown }
    const baseline = typeof held.baseline === 'number' && Number.isFinite(held.baseline) ? held.baseline : null
    const keys = Array.isArray(held.keys)
      ? held.keys.filter((one): one is string => typeof one === 'string' && one.length > 0)
      : null
    return baseline === null || keys === null ? null : { baseline, keys }
  } catch {
    return null
  }
}

function writeLedger(store: SafeStorage, storageKey: string, record: LedgerRecord): void {
  try {
    store.setItem(storageKey, JSON.stringify(record))
  } catch {
    /* A full or refused store keeps this page's memory; the next page re-asks. */
  }
}

/**
 * The celebration's own memory, one workspace to a ledger: the keys already celebrated, and the
 * moment this host first recorded — the fallback's baseline. The browser store is preferred and
 * the workspace key is what isolates one workspace's ledger from another's; a page that offers no
 * store falls back to this gate's own set, whose baseline is the moment the gate was made, so in
 * a storeless page history never celebrates either and nothing outlives the page.
 * @param workspaceKey - The workspace's own key (the reading's workspace root serves); ledgers stand isolated per key.
 * @param now - The clock, injectable so a test can pin the baseline.
 */
export function createCelebrationGate(workspaceKey: string, now: () => number = Date.now): CelebrationGate {
  const storageKey = LEDGER_PREFIX + workspaceKey
  const store = safeStorage('localStorage')
  if (store === null) {
    const memory = new Set<string>()
    const baselineAt = now()
    return {
      baselineAt,
      judge: (input) => celebrationOf(input, (key) => memory.has(key)),
      mark: (key) => {
        if (key.length > 0) memory.add(key)
      },
    }
  }
  const held = readLedger(store, storageKey)
  const baselineAt = held?.baseline ?? now()
  if (held === null) writeLedger(store, storageKey, { baseline: baselineAt, keys: [] })
  /* The store is the memory, and every question reads it fresh: a mark written by another gate —
   * another panel, another tab on this workspace — is honored here too. The baseline alone is
   * read once; it never changes once this host has recorded it. */
  const fresh = (): LedgerRecord => readLedger(store, storageKey) ?? { baseline: baselineAt, keys: [] }
  return {
    baselineAt,
    judge: (input) => celebrationOf(input, (key) => fresh().keys.includes(key)),
    mark(key) {
      if (key.length === 0) return
      const record = fresh()
      if (record.keys.includes(key)) return
      writeLedger(store, storageKey, { baseline: record.baseline, keys: [...record.keys, key] })
    },
  }
}
