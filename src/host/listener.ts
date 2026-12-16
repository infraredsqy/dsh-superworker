/**
 * The listener book, spelled once for this half's install-and-take-back sites: the records pump
 * (`pump.ts`), the dispatch relay (`relay.ts`), the tool wake (`wake.ts`) and the instruction
 * injection (`instruction-context.ts`). Every `on()` answer is kept only when it is a function — a
 * bus that hands back anything else armed nothing — and the take-back empties the book one listener
 * at a time, so one listener refusing its own removal never keeps the others from theirs. The book
 * is the install's own scope: one per install, emptied once at the site's disposer.
 */

/** One listener book: keep what the bus hands back, take everything back on demand. */
export function listenerBook(): {
  /** Keep one take-back, when what the bus handed back is one. */
  keep(off: unknown): void
  /** Take every kept listener back, once, leaving the book empty. */
  disposeAll(): void
} {
  const offs: (() => void)[] = []
  return {
    keep: (off: unknown): void => {
      if (typeof off === 'function') offs.push(off as () => void)
    },
    disposeAll: (): void => {
      for (const off of offs.splice(0)) {
        try {
          off()
        } catch {
          /* One listener refusing its own removal is not this layer's to fix. */
        }
      }
    },
  }
}
