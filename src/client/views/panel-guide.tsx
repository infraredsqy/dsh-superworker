/**
 * The quick start: its remembered version, the automatic open and its hand-over from the legacy
 * flag, the machine-layer reading it shows, and the one dialog that stands for it. The panel shell
 * only hands the door's state in and renders the dialog where it stands.
 */
import * as React from 'react'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import { CORE_GUIDE_ID, CORE_GUIDE_VERSION, PANEL_PREF_FIELDS, guideVersionOf, type PanelPrefs, type PrefField } from '../seams/prefs.ts'
import type { PrefsSnapshot } from '../seams/prefs.ts'
import type { PanelPort } from '../seams/data.ts'
import type { Outcome } from '../shared/failure.ts'
import type { WordKey } from '../locales/index.ts'
import { usePreference } from './panel-hooks.ts'
import { clearLegacyGuideSeen, readLegacyGuideSeen } from './guide.tsx'
import type { PanelHost } from './notice.tsx'
import { TourDialog } from './tour.tsx'

export type GuideGlobalStatus = 'idle' | 'loading' | 'ready' | 'error' | 'unavailable'

export interface QuickStart {
  /** Whether the quick start stands open — the door or the automatic first-run open. */
  readonly guideOpen: boolean
  readonly guideGlobalReading: SuperworkerConfigReading | null
  readonly guideGlobalStatus: GuideGlobalStatus
  readonly presetError: WordKey | null
  readonly retryGuideGlobal: () => void
  readonly closeGuide: () => void
  readonly startFromGuide: () => void
  readonly onPreset: (name: 'code' | 'general') => void
}

export function useQuickStart(options: {
  readonly preferences: PrefsSnapshot
  readonly stored: PanelPrefs
  /** Whether the seat handed a settings source at all: without one the answer is the factory default, never "not read yet". */
  readonly prefsGiven: boolean
  /**
   * The seat reads only. The tour walks a reader through starting work — a preset write and a
   * consult door — and neither road exists here, so the tour never opens: not automatically, and
   * not from a door (the shell hides the door beside this).
   */
  readonly readonly?: boolean
  /** The record on screen is a stale snapshot: the tour still reads and browses, the preset write stands down. */
  readonly locked?: boolean
  readonly keep: (field: PrefField, value: unknown) => void
  readonly port: PanelPort
  readonly sessionId: string | undefined
  readonly workspaceRoot: string
  readonly guideDoor: boolean
  readonly closeDoor: () => void
  readonly onWrite: (run: () => Promise<Outcome>) => Promise<boolean>
  readonly consultRoute: () => void
}): QuickStart {
  const { preferences, stored, prefsGiven, keep, port, sessionId, workspaceRoot, guideDoor, closeDoor, onWrite, consultRoute } = options
  /* Read at press time: the snapshot may arrive after this handler was made. */
  const lockedRef = React.useRef(options.locked === true)
  lockedRef.current = options.locked === true
  /* The quick start's memory and its door. `coreGuideVersion` is a panel preference like the
   * switches, so it is read and written through the settings document — the panel keeps one memory,
   * the settings page can see it, and it travels with the document. The door is this screen's own
   * state: the reader asking to look at the guide again is not a fact to remember after the look. */
  const [coreGuideVersion, setCoreGuideVersion] = usePreference<number>(guideVersionOf(stored, CORE_GUIDE_ID))
  const [guideGlobalReading, setGuideGlobalReading] = React.useState<SuperworkerConfigReading | null>(null)
  const [guideGlobalStatus, setGuideGlobalStatus] = React.useState<GuideGlobalStatus>('idle')
  const [presetError, setPresetError] = React.useState<WordKey | null>(null)
  const [guideGlobalTick, setGuideGlobalTick] = React.useState(0)
  /* What the settings document is to the automatic open, in one of three states. `pending`: no answer
   * may be read yet — either a form is attached and still loading, or the settings assembly has not
   * settled (a document may still be arriving). `answer`: a readable document states the answer, and
   * `stored.guideSeen` is it. `default`: nothing readable will arrive on this seat — no prefs source
   * was handed at all, or the settings assembly settled without a form — so the factory default is the
   * whole answer: a first run, the way the quick start opened before its memory moved into the
   * settings document.
   *
   * "Can this panel remember the answer" and "has the reader answered" are two questions, and even a
   * document that states an answer cannot take a new one when it is read-only (`guideRemembers`, used
   * by the two writes below). What cannot stand is silence: a seat with no document to read has heard
   * nothing from the reader, so it reads as a first run rather than as "already seen" — the mistake
   * that silenced the quick start on hosts without a settings service. An unsettled assembly is
   * `pending` rather than `default` for the same reason `loading` is: a document that may still arrive
   * is not the same fact as no document at all, and reading it as one would open the modal for a frame
   * and take it back when the form attaches. */
  const guideMemory: 'pending' | 'answer' | 'default' = preferences.status === 'loading'
    ? 'pending'
    : preferences.status === 'ready'
      ? 'answer'
      : preferences.settled || !prefsGiven ? 'default' : 'pending'
  /* Whether an answer given on this screen can be written down: only a readable, writable document can
   * take one. On any other seat the answer lives in memory alone, so the next mount has nowhere to
   * read it and shows the quick start again — the accepted degradation of a host with no writable
   * settings document. */
  const guideRemembers = guideMemory === 'answer' && preferences.writable
  /* Whether the automatic open may happen at all. It also waits for the one-time hand-over of the old
   * memory (see the effect beside {@link guideOpen}), so neither the loading→ready commit nor the
   * migration draws the modal for a frame and takes it back. */
  const [guideReady, setGuideReady] = React.useState(false)
  const storedCoreVersion = guideVersionOf(stored, CORE_GUIDE_ID)
  const guideOpen = options.readonly !== true && (guideDoor
    || (guideReady && guideMemory !== 'pending' && (guideMemory === 'default' || storedCoreVersion < CORE_GUIDE_VERSION) && coreGuideVersion < CORE_GUIDE_VERSION)
  )
  /* The one-time hand-over from the key an earlier build kept in `localStorage`: it is read once the
   * document has answered — or once there is no document that could answer — and the automatic open
   * waits for it. A legacy `localStorage` flag migrates to `guideVersions.core = 1` (not 2), so
   * readers upgrading from pre-preset builds still see the v2 tour once. */
  React.useEffect(() => {
    if (storedCoreVersion >= 1) clearLegacyGuideSeen()
    if (guideReady || guideMemory === 'pending') return
    if (storedCoreVersion === 0 && readLegacyGuideSeen()) {
      setCoreGuideVersion(1)
      if (guideRemembers) {
        keep(PANEL_PREF_FIELDS.guideVersions, { ...stored.guideVersions, [CORE_GUIDE_ID]: 1 })
      }
    }
    setGuideReady(true)
  }, [guideReady, guideMemory, guideRemembers, storedCoreVersion, stored.guideVersions, keep, setCoreGuideVersion])

  React.useEffect(() => {
    if (!guideOpen) {
      setGuideGlobalReading(null)
      setGuideGlobalStatus('idle')
      setPresetError(null)
      return undefined
    }
    if (port.source === 'none') {
      setGuideGlobalReading(null)
      setGuideGlobalStatus('unavailable')
      return undefined
    }
    let live = true
    setGuideGlobalStatus('loading')
    port.readGlobalConfig(sessionId ?? '', workspaceRoot).then(
      (reading) => {
        if (!live) return
        setGuideGlobalReading(reading)
        setGuideGlobalStatus(reading.ok ? 'ready' : 'error')
      },
      () => {
        if (!live) return
        setGuideGlobalReading(null)
        setGuideGlobalStatus('error')
      },
    )
    return () => { live = false }
  }, [guideOpen, port, sessionId, workspaceRoot, guideGlobalTick])

  const retryGuideGlobal = React.useCallback(() => {
    setPresetError(null)
    setGuideGlobalTick((round) => round + 1)
  }, [])

  const closeGuide = React.useCallback(() => {
    closeDoor()
    setPresetError(null)
    setCoreGuideVersion(CORE_GUIDE_VERSION)
    clearLegacyGuideSeen()
    /* Only a writable document remembers the answer; on any other seat it lives on this screen alone. */
    if (guideRemembers) {
      keep(PANEL_PREF_FIELDS.guideVersions, { ...stored.guideVersions, [CORE_GUIDE_ID]: CORE_GUIDE_VERSION })
    }
  }, [closeDoor, keep, setCoreGuideVersion, guideRemembers, stored.guideVersions])

  const startFromGuide = React.useCallback(() => {
    closeGuide()
    consultRoute()
  }, [closeGuide, consultRoute])

  /* The quick start's one write: the starter preset the reader picked, onto the machine layer — the
   * same road the settings page's machine rows take, so a refusal says itself on the note line and
   * inside the tour card while the read-again shows what landed. */
  const onGuidePreset = React.useCallback((name: 'code' | 'general') => {
    if (lockedRef.current) return
    setPresetError(null)
    void onWrite(() => port.applyGlobalPreset(sessionId ?? '', workspaceRoot, name)).then((ok) => {
      if (!ok) setPresetError('settings.preset.error')
      setGuideGlobalTick((round) => round + 1)
    })
  }, [onWrite, port, sessionId, workspaceRoot])

  return {
    guideOpen,
    guideGlobalReading,
    guideGlobalStatus,
    presetError,
    retryGuideGlobal,
    closeGuide,
    startFromGuide,
    onPreset: onGuidePreset,
  }
}

export function QuickStartDialog(props: {
  readonly open: boolean
  readonly host: PanelHost
  readonly canStart: boolean
  readonly busy: boolean
  readonly canPreset: boolean
  readonly globalReading: SuperworkerConfigReading | null
  readonly globalStatus?: GuideGlobalStatus | undefined
  readonly presetError?: WordKey | null | undefined
  readonly onRetryGlobal?: (() => void) | undefined
  readonly onPreset: (name: 'code' | 'general') => void
  readonly onStart: () => void
  readonly onSkip: () => void
}): React.ReactElement | null {
  if (!props.open) return null
  return (
    <TourDialog
      host={props.host}
      canStart={props.canStart}
      busy={props.busy}
      canPreset={props.canPreset}
      globalReading={props.globalReading}
      globalStatus={props.globalStatus}
      presetError={props.presetError}
      onRetryGlobal={props.onRetryGlobal}
      onPreset={props.onPreset}
      onStart={props.onStart}
      onSkip={props.onSkip}
    />
  )
}
