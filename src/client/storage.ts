/**
 * The browser's storage, reached once behind one guard.
 *
 * Several callers each need one store — `localStorage` or `sessionStorage` — and none may assume
 * it is there: a restricted frame throws on the very touch of the property, and a page offered no
 * store holds it as `undefined`. This is the one probe. It hands back the store or `null`, so a
 * caller's own fallback (defaults, in-memory silence, no memory at all) stays the caller's; the
 * key names and the read/write semantics are not gathered here.
 */

/** What the panel needs of a store — the three calls every caller makes, and no more. */
export interface SafeStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** The named store, or `null` when this page offers none or refuses to be asked. */
export function safeStorage(kind: 'localStorage' | 'sessionStorage'): SafeStorage | null {
  try {
    const held = (globalThis as { readonly localStorage?: SafeStorage | null; readonly sessionStorage?: SafeStorage | null })[kind]
    return held ?? null
  } catch {
    return null
  }
}
