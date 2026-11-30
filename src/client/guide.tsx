/**
 * First-run Quick Start guide: a standing `?` door in the header and a concise, skippable modal
 * explaining the three-step loop without narrating individual UI controls.
 */
import * as React from 'react'
import { useT } from './locale.ts'
import { ModalShell } from './widgets.tsx'

export const GUIDE_SEEN_KEY = 'dsh-superworker.guide.seen'

/** Whether the user has already dismissed or started from the Quick Start guide on this host. */
export function readGuideSeen(): boolean {
  try {
    const storage = globalThis.localStorage
    if (storage === undefined || storage === null) return true
    return storage.getItem(GUIDE_SEEN_KEY) === '1'
  } catch {
    return true
  }
}

/** Persist that the Quick Start guide has been seen on this DSH instance. */
export function writeGuideSeen(): void {
  try {
    globalThis.localStorage?.setItem(GUIDE_SEEN_KEY, '1')
  } catch {
    /* Ignore storage failures in restricted or headless contexts. */
  }
}

/** Standing `?` button beside the settings gear in the panel header. */
export function GuideDoor(props: {
  readonly active: boolean
  readonly onPress: () => void
}): React.ReactElement {
  const t = useT()
  const word = t('guide.door')
  return (
    <button
      type="button"
      className="superworker-gear"
      id="superworker-guide-door"
      aria-label={word}
      title={word}
      aria-pressed={props.active}
      onClick={props.onPress}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" strokeWidth="1.3">
        <circle cx="8" cy="8" r="6.1" stroke="currentColor" />
        <path
          d="M6.25 6.35a1.8 1.8 0 0 1 3.45.65c0 1.05-1.15 1.4-1.55 1.95-.18.24-.15.52-.15.8"
          stroke="currentColor"
          strokeLinecap="round"
        />
        <circle cx="8" cy="11.7" r="0.65" fill="currentColor" />
      </svg>
    </button>
  )
}

/** Concise three-step Quick Start modal with `/sw-route` launch and Skip dismissal. */
export function GuideModal(props: {
  readonly canStart: boolean
  readonly busy: boolean
  readonly onStart: () => void
  readonly onSkip: () => void
}): React.ReactElement {
  const t = useT()
  return (
    <ModalShell labelId="superworker-guide-name" name={t('guide.title')} hideClose onClose={props.onSkip}>
      <div className="superworker-guide-body">
        <p className="superworker-guide-intro">{t('guide.intro')}</p>
        <ol className="superworker-guide-steps">
          <li className="superworker-guide-step">
            <span className="superworker-guide-num" aria-hidden="true">1</span>
            <div className="superworker-guide-text">
              <div className="superworker-guide-head">
                <code className="superworker-guide-cmd">{'/sw-route'}</code>
                <span>{t('guide.step1.title')}</span>
              </div>
              <p className="superworker-guide-desc">{t('guide.step1.body')}</p>
            </div>
          </li>
          <li className="superworker-guide-step">
            <span className="superworker-guide-num" aria-hidden="true">2</span>
            <div className="superworker-guide-text">
              <div className="superworker-guide-head">
                <code className="superworker-guide-cmd">{'/sw-conduct'}</code>
                <span>{t('guide.step2.title')}</span>
              </div>
              <p className="superworker-guide-desc">{t('guide.step2.body')}</p>
            </div>
          </li>
          <li className="superworker-guide-step">
            <span className="superworker-guide-num" aria-hidden="true">3</span>
            <div className="superworker-guide-text">
              <div className="superworker-guide-head">
                <span>{t('guide.step3.title')}</span>
              </div>
              <p className="superworker-guide-desc">{t('guide.step3.body')}</p>
            </div>
          </li>
        </ol>
      </div>
      <div className="superworker-modal-acts">
        <button
          type="button"
          className="superworker-btn"
          onClick={props.onSkip}
        >
          {t('guide.skip')}
        </button>
        <button
          type="button"
          className="superworker-btn is-primary"
          disabled={!props.canStart || props.busy}
          onClick={props.onStart}
        >
          {t('guide.start')}
        </button>
      </div>
    </ModalShell>
  )
}
