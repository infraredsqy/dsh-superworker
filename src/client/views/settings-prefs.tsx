/**
 * The settings page's preference editing: the layer between the page's controls and the settings
 * document. A change leads on the screen, writes through the page's source, and confirms by its
 * read-back — the document's next value is the whole answer, so the write's wait is the shared
 * readback's question form (`write-locks.ts`): the lock owns the timeout skeleton, and the timeout's
 * word is the page's existing failure line. The field matchers are declared in one table below, so
 * a field the page starts writing without a matcher fails to compile instead of sitting locked
 * until its timeout because no reading could ever confirm it.
 */
import * as React from 'react'
import { MAP_STYLE_MODES } from '../seams/prefs.ts'
import type { PanelPrefs, PrefsSnapshot, PrefsSource } from '../seams/prefs.ts'
import { sameList } from '../shared/store.ts'
import { useWriteLocks, useWriteReadback } from '../shared/write-locks.ts'

/** The preference fields this page writes, in the shape the controls hand over. */
export type SettingsPrefField =
  | 'mapStyle'
  | 'disabledPlugins'
  | 'inboundDoor'
  | 'requireExplicitModel'
  | 'checkUpdates'
  | 'updateChannel'

/**
 * Whether the document now states the value a pending write asked for — one matcher per field, the
 * one list. A list-valued field confirms on the same list in the same order; a mode field confirms
 * only on a word the mode control can actually state; the rest confirm on equality.
 */
const PREF_MATCHES: Readonly<{ [K in SettingsPrefField]: (prefs: PanelPrefs, value: PanelPrefs[K]) => boolean }> = {
  mapStyle: (prefs, value) => MAP_STYLE_MODES.includes(value) && prefs.mapStyle === value,
  disabledPlugins: (prefs, value) => sameList(prefs.disabledPlugins, value),
  inboundDoor: (prefs, value) => prefs.inboundDoor === value,
  requireExplicitModel: (prefs, value) => prefs.requireExplicitModel === value,
  checkUpdates: (prefs, value) => prefs.checkUpdates === value,
  updateChannel: (prefs, value) => prefs.updateChannel === value,
}

/** Ask the table what a pending write waits for, against the reading now in force. */
function prefMatches(field: SettingsPrefField, prefs: PanelPrefs, value: unknown): boolean {
  const matches = PREF_MATCHES[field] as ((prefs: PanelPrefs, value: PanelPrefs[typeof field]) => boolean) | undefined
  if (matches === undefined) return false
  return matches(prefs, value as PanelPrefs[typeof field])
}

/** What the preference layer hands the page. */
export interface PanelPrefsEdit {
  /** The document's reading this render stood on: the values every control shows. */
  readonly snapshot: PrefsSnapshot
  /** Whether a write on this field is still waiting for its confirming read. */
  pending(field: SettingsPrefField): boolean
  /** A write whose confirming read never came: its timeout fired, and the page says so. */
  readonly timeout: boolean
  /**
   * The change made to a preference: leads on screen, writes through, confirms by its read-back.
   * `false` means another write on the same field is already in flight, so this one never started.
   */
  write(field: SettingsPrefField, value: unknown): boolean
}

export function usePanelPrefs(source: PrefsSource): PanelPrefsEdit {
  const snapshot = React.useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  const locks = useWriteLocks()
  const readback = useWriteReadback(locks)
  const [prefTimeout, setPrefTimeout] = React.useState(false)
  /* Re-run the match pass once a write arms its wait, so a document value that landed between the
   * arm and this render still confirms the write on the spot. */
  const [armed, setArmed] = React.useState(0)
  /* The reading the armed questions ask: this render's snapshot, kept fresh for the closures the
   * readback holds. */
  const snapshotRef = React.useRef(snapshot)
  snapshotRef.current = snapshot

  const write = React.useCallback((field: SettingsPrefField, value: unknown): boolean => {
    let token: number | null = null
    token = locks.start([`pref:${field}`], () => {
      if (token !== null) readback.forget(token)
      setPrefTimeout(true)
    })
    if (token === null) return false
    setPrefTimeout(false)
    void source.write(field, value).then(
      (accepted) => {
        if (!accepted) {
          locks.release(token)
          return
        }
        if (!locks.active(token)) return
        readback.arm(token, () => prefMatches(field, snapshotRef.current.prefs, value))
        setArmed((round) => round + 1)
      },
      () => { locks.release(token) },
    )
    return true
  }, [locks.active, locks.release, locks.start, readback, source])

  React.useEffect(() => {
    readback.settle()
  }, [snapshot.prefs, armed, readback])

  const pending = React.useCallback((field: SettingsPrefField): boolean => locks.has(`pref:${field}`), [locks.has])

  return React.useMemo(() => ({ snapshot, pending, timeout: prefTimeout, write }), [snapshot, pending, prefTimeout, write])
}
