/**
 * The config surfaces' one read → write → read-back loop: the road every settings-backed page
 * walks — a reading lands, a locked write goes out, the write's read-back releases the lock, and
 * the surface's own words on the note line come and go with what landed. It was written once per
 * surface (the config page, the node inspector, the machine layer) and the copies had begun to
 * drift in how they attributed their notes and what confirmed a write; this hook is the one road,
 * and a surface declares only what is its own: the scope key its confirming read answers to, where
 * its words go, and what follows a landing.
 *
 * The read-back question is a predicate on the shared lock (`write-locks.ts`): each write arms the
 * one question whose yes releases it, and every landed reading asks the armed questions. The
 * question this loop arms is "a read of my scope, begun no earlier than my write, has landed good"
 * — the loop keeps the marks both halves of that sentence need, so a surface never spells the
 * generation rules itself.
 */
import * as React from 'react'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import type { Outcome } from './failure.ts'
import { failureOf } from './failure.ts'
import type { Load, Note } from './outcome.ts'
import { writeToNote } from './outcome.ts'
import { useWriteLocks, useWriteReadback } from './write-locks.ts'

type ConfigLoad = Load<SuperworkerConfigReading>

/**
 * Where one surface's words go. A page with a note line keeps the who-said-it bookkeeping (a
 * successful read takes back only a read's word, a successful write takes back whatever word it
 * left) through {@link useNoteLineNotes}; a surface whose words are a failure line of its own maps
 * these three hands onto that state instead.
 */
export interface LoopNotes {
  /** A write's answer landed, as the note it leaves — `null` for a silent success. */
  write(left: Note | null): void
  /** A read landed refused: the surface's word for a scope it cannot read. */
  readRefused(note: Note): void
  /** A read landed good: take the surface's own read word back. */
  readLanded(): void
}

/**
 * The note-line half of {@link LoopNotes}: this surface's last word, kept as the exact note object
 * it handed over, so a take-back clears only while the line still holds that object — a note
 * another pane left in between stays where it is. A successful read retracts only a failed-read
 * note; a successful write retracts whatever word this surface held — the failed-write note is the
 * write's own business, and otherwise every refused write would be wiped away on the spot by the
 * re-read that follows.
 */
export function useNoteLineNotes(onNote: React.Dispatch<React.SetStateAction<Note | null>>): LoopNotes {
  const speak = React.useRef(onNote)
  React.useEffect(() => { speak.current = onNote }, [onNote])
  const said = React.useRef<{ readonly who: 'read' | 'write'; readonly note: Note } | null>(null)
  return React.useMemo<LoopNotes>(() => ({
    write(left) {
      if (left === null) {
        const held = said.current
        said.current = null
        if (held !== null) speak.current((onLine) => (onLine === held.note ? null : onLine))
        return
      }
      said.current = left.kind === 'failure' ? { who: 'write', note: left } : null
      speak.current(left)
    },
    readRefused(note) {
      said.current = { who: 'read', note }
      speak.current(note)
    },
    readLanded() {
      const held = said.current
      if (held === null || held.who !== 'read') return
      said.current = null
      speak.current((onLine) => (onLine === held.note ? null : onLine))
    },
  }), [])
}

/**
 * What one write declares about itself: the scope key its confirming read answers to, what follows
 * its landing (the re-read, success or refusal alike — a refusal is also the tool's opinion, and
 * the controls must show it), and what runs only when the write truly landed.
 */
export interface ConfigWritePlan {
  readonly prefix: string
  readonly after?: (landed: boolean) => void
  readonly landed?: () => void
}

export interface ConfigWriteLoop {
  /** Keys with a write in flight or waiting for their read-back; callers slice their own scope off. */
  readonly pending: ReadonlySet<string>
  /**
   * One read: lands the reading, asks the armed write-waits what this landing answers, and keeps
   * the surface's note word (a refused reading is spoken, a good one retracts the read's own word).
   * Returns the read's cancel, so an effect can drop a landing its render no longer wants.
   */
  read(
    read: () => Promise<SuperworkerConfigReading>,
    land: (next: ConfigLoad) => void,
    prefix: string,
  ): () => void
  /**
   * One locked write: the lock is taken before the call goes out; a successful answer waits for the
   * plan's read-back, a failure releases at once, and a timeout reports the same word on the
   * surface's note hands without cancelling the write. A late success still lands through
   * {@link ConfigWritePlan.after}.
   */
  send(write: () => Promise<Outcome>, keys: readonly string[], plan: ConfigWritePlan): void
}

/**
 * The loop itself. One monotonic "succeeded" mark per write, and per scope key the highest mark of
 * any read that confirmed: a read begun before a write succeeded cannot answer for it, and a read
 * begun at or after it does — the same rule as a read generation, stated as the question the write
 * arms.
 */
export function useConfigWriteLoop(notes: LoopNotes): ConfigWriteLoop {
  const locks = useWriteLocks()
  const readback = useWriteReadback(locks)
  const clock = React.useRef(0)
  const landed = React.useRef(new Map<string, number>())

  const read = React.useCallback((
    read: () => Promise<SuperworkerConfigReading>,
    land: (next: ConfigLoad) => void,
    prefix: string,
  ): (() => void) => {
    let live = true
    const startedAt = clock.current
    read().then(
      (reading) => {
        if (!live) return
        land({ phase: 'ok', reading })
        if (reading.ok) {
          landed.current.set(prefix, Math.max(landed.current.get(prefix) ?? -1, startedAt))
          readback.settle()
          notes.readLanded()
        } else {
          /* The tool's run failed: why is a code, spelled by the surface when the word is drawn. A
           * refusal carrying nothing at all still reads as "the settings could not be read". */
          notes.readRefused({ kind: 'failure', failure: reading.refusal ?? { code: 'config-unreadable' } })
        }
      },
      (error: unknown) => {
        if (!live) return
        land({ phase: 'failed', failure: failureOf(error) })
      },
    )
    return () => { live = false }
  }, [notes, readback])

  const send = React.useCallback((write: () => Promise<Outcome>, keys: readonly string[], plan: ConfigWritePlan): void => {
    let token: number | null = null
    token = locks.start(keys, () => {
      if (token !== null) readback.forget(token)
      notes.write({ kind: 'failure', failure: { code: 'config-write-failed' } })
    })
    if (token === null) return
    void writeToNote(write, {
      note: notes.write,
      after: (landedOk) => {
        if (landedOk) {
          /* Advance on success, not dispatch: a faster write's read-back landing before this write
           * commits must not satisfy this wait. */
          const at = clock.current + 1
          clock.current = at
          readback.arm(token, () => (landed.current.get(plan.prefix) ?? -1) >= at)
          plan.landed?.()
        } else {
          locks.release(token)
        }
        plan.after?.(landedOk)
      },
    })
  }, [locks.release, locks.start, notes, readback])

  return { pending: locks.pending, read, send }
}
