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
