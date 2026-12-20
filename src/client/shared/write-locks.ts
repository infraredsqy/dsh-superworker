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

export interface WriteReadback {
  /**
   * Arm one write's read-back after its success: the token — while its lock still holds — waits on
   * the caller's own question, and the first reading whose answer is yes releases the lock. The
   * question is where a surface states what confirms it: the settings document's next value is the
   * whole answer for a preference write, a config surface asks whether the read-back that names its
   * scope has landed. The lock still owns the timeout; the predicate only decides whether the wait
   * is over.
   */
  arm(token: number, matches: () => boolean): void
  /** Ask every armed wait its question now; release the ones whose answer is yes. */
  settle(): void
  /** A write's wait ended without a read (its timeout fired): stop expecting its read-back. */
  forget(token: number): void
}

/**
 * The write → read-back → release half of the lock protocol, written once for every surface that
 * confirms a write by reading back. A successful write arms its token with the one question whose
 * yes releases it, and every landed reading asks the armed questions: the answer is the surface's
 * own predicate, so a config page waits for the read-back that names its scope and a preference
 * write waits for the document's next value, on one road. A write that timed out stops waiting.
 * The callers contribute only their questions — the arming guard, the release pass and the timeout
 * cleanup are this hook's, so the surfaces cannot drift into releasing a lock early or holding it
 * until the timeout.
 */
export function useWriteReadback(locks: WriteLocks): WriteReadback {
  const matching = React.useRef(new Map<number, () => boolean>())

  const arm = React.useCallback((token: number, matches: () => boolean): void => {
    /* A lock the timeout already released registers no wait, and the document's next value lands
     * through the caller's own render either way. */
    if (locks.active(token)) matching.current.set(token, matches)
  }, [locks.active])

  const settle = React.useCallback((): void => {
    for (const [token, matches] of [...matching.current]) {
      if (!locks.active(token) || !matches()) continue
      matching.current.delete(token)
      locks.release(token)
    }
  }, [locks.active, locks.release])

  const forget = React.useCallback((token: number): void => {
    matching.current.delete(token)
  }, [])

  return React.useMemo(() => ({ arm, settle, forget }), [arm, settle, forget])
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
