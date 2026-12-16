/**
 * Local pending state for settings-backed writes.
 *
 * A write is marked pending synchronously, before the round trip starts, so two activations in one
 * frame cannot both issue it. The lock releases when the surface's authoritative read arrives, or
 * on failure, or when the settle timeout fires; the timeout's failure is reported by the surface
 * through its existing failure line, and the write itself is never cancelled.
 */
import * as React from 'react'
import { WRITE_SETTLE_TIMEOUT_MS } from './constants.ts'

/**
 * One write waiting for its confirming read-back, in the one shape both writers share: the scope
 * key the write landed on, and the read generation in force when it succeeded. The settings page's
 * single global surface is the empty prefix; the config page's are its project/line lock prefixes —
 * the protocol reads them the same way.
 */
export interface ReadbackWait {
  /** The scope key a confirming read must name. */
  readonly prefix: string
  /**
   * The read generation in force when the write succeeded: a read that began before a newer write
   * cannot confirm that newer write.
   */
  readonly epoch: number
}

export interface WriteReadback {
  /**
   * Arm one write's read-back after its success: a new generation begins, and the token — while its
   * lock still holds — waits on `prefix`.
   */
  arm(token: number, prefix: string): void
  /**
   * Arm one write whose confirming read has no generation to compare — the settings document's
   * next value is the whole answer, so the wait is a value predicate asked against each new
   * reading until it holds. The lock still owns the timeout; the predicate only decides whether
   * the wait is over.
   */
  armMatch(token: number, matches: () => boolean): void
  /** The generation in force now, captured when a read starts. */
  startedAt(): number
  /**
   * A read of `prefix` that started at `startedAt` landed with good values: release every write on
   * that scope it can confirm.
   */
  settle(prefix: string, startedAt: number): void
  /** Ask every value-matched wait against the reading now in force; release the ones it confirms. */
  settleMatches(): void
  /** A write's wait ended without a read (its timeout fired): stop expecting its read-back. */
  forget(token: number): void
}

/**
 * The write → read-back → release half of the lock protocol, written once for every surface that
 * confirms a write by reading back. A successful write arms its token — on a scope key and a read
 * generation (`arm`), or as a value predicate when the confirming read has no generation to
 * compare (`armMatch`, the settings page's preference writes) — and the confirming read releases
 * the lock: the next successful read of that key that began no later than the write's own
 * generation, or the next reading whose values the predicate holds. A write that timed out stops
 * waiting. The callers contribute only their scope keys or their predicate — the arm, the release
 * rules and the timeout cleanup are this hook's, so the surfaces cannot drift into releasing a
 * lock early or holding it until the timeout.
 */
export function useWriteReadback(locks: WriteLocks): WriteReadback {
  const epoch = React.useRef(0)
  const waiting = React.useRef(new Map<number, ReadbackWait>())
  const matching = React.useRef(new Map<number, () => boolean>())

  const arm = React.useCallback((token: number, prefix: string): void => {
    epoch.current += 1
    /* A write whose lock already timed out registers nothing: the read-back would release a lock
     * nobody holds, and the late value still lands through the caller's own tick. */
    if (locks.active(token)) waiting.current.set(token, { prefix, epoch: epoch.current })
  }, [locks.active])

  const armMatch = React.useCallback((token: number, matches: () => boolean): void => {
    /* The same guard the generation form keeps: a lock the timeout already released registers no
     * wait, and the document's next value lands through the caller's own render either way. */
    if (locks.active(token)) matching.current.set(token, matches)
  }, [locks.active])

  const startedAt = React.useCallback((): number => epoch.current, [])

  const settle = React.useCallback((prefix: string, started: number): void => {
    for (const [token, wait] of [...waiting.current]) {
      if (wait.prefix !== prefix || wait.epoch > started) continue
      waiting.current.delete(token)
      locks.release(token)
    }
  }, [locks.release])

  const settleMatches = React.useCallback((): void => {
    for (const [token, matches] of [...matching.current]) {
      if (!locks.active(token) || !matches()) continue
      matching.current.delete(token)
      locks.release(token)
    }
  }, [locks.active, locks.release])

  const forget = React.useCallback((token: number): void => {
    waiting.current.delete(token)
    matching.current.delete(token)
  }, [])

  return React.useMemo(
    () => ({ arm, armMatch, startedAt, settle, settleMatches, forget }),
    [arm, armMatch, startedAt, settle, settleMatches, forget],
  )
}

export interface WriteLocks {
  /** Keys with a write in flight or waiting for their read-back. */
  readonly pending: ReadonlySet<string>
  /**
   * Mark a set of keys pending. Returns `null` when any key is already pending, which is the guard
   * that ignores a repeated activation made before the render that shows the pending state.
   */
  start(keys: readonly string[], onTimeout: () => void): number | null
  /** Release the one write that owns these keys. */
  release(token: number): void
  /** Whether a started write is still waiting for its confirmation. */
  active(token: number): boolean
  /** Whether any of these keys currently belongs to a pending write. */
  has(key: string): boolean
}

interface PendingRecord {
  readonly keys: ReadonlySet<string>
  readonly timer: ReturnType<typeof setTimeout>
}

export function useWriteLocks(): WriteLocks {
  const records = React.useRef(new Map<number, PendingRecord>())
  const nextToken = React.useRef(0)
  const alive = React.useRef(true)
  const [pending, setPending] = React.useState<ReadonlySet<string>>(() => new Set<string>())

  const publish = React.useCallback((): void => {
    if (!alive.current) return
    const keys = new Set<string>()
    for (const record of records.current.values()) {
      for (const key of record.keys) keys.add(key)
    }
    setPending(keys)
  }, [])

  const release = React.useCallback((token: number): void => {
    const record = records.current.get(token)
    if (record === undefined) return
    records.current.delete(token)
    clearTimeout(record.timer)
    publish()
  }, [publish])

  const start = React.useCallback((keys: readonly string[], onTimeout: () => void): number | null => {
    const wanted = [...new Set(keys)]
    if (wanted.length === 0) return null
    for (const record of records.current.values()) {
      for (const key of wanted) {
        if (record.keys.has(key)) return null
      }
    }
    const token = nextToken.current + 1
    nextToken.current = token
    const timer = setTimeout(() => {
      if (!records.current.has(token)) return
      release(token)
      onTimeout()
    }, WRITE_SETTLE_TIMEOUT_MS)
    records.current.set(token, { keys: new Set(wanted), timer })
    publish()
    return token
  }, [publish, release])

  React.useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      for (const record of records.current.values()) clearTimeout(record.timer)
      records.current.clear()
    }
  }, [])

  const active = React.useCallback((token: number): boolean => records.current.has(token), [])
  const has = React.useCallback((key: string): boolean => {
    for (const record of records.current.values()) {
      if (record.keys.has(key)) return true
    }
    return false
  }, [])

  return {
    pending,
    start,
    release,
    active,
    has,
  }
}
