/**
 * First-run Quick Start guide: a standing `?` door in the header and a concise, skippable modal
 * explaining the three-step loop without narrating individual UI controls.
 *
 * Whether the reader has been shown it is not remembered here: that fact is a panel preference like
 * any other, held in the settings document (`guideSeen`), so the panel keeps one memory — a second
 * store beside it would be invisible to the settings page and would not travel with the document.
 * What does stand here is the one-time hand-over of the key an earlier build left behind
 * ({@link readLegacyGuideSeen} / {@link clearLegacyGuideSeen}): it is read, written into the
 * document, and — only once the document says "seen" — removed, so no second channel stays behind
 * after the upgrade while a refused write cannot lose the memory on both sides at once.
 *
 * A seat the panel cannot write a settings document for — handed no preferences source at all, or a
 * host whose settings service never attached a form — has no memory to consult. Such a seat reads as
 * a first run (the factory default), so the quick start opens by itself, and an answer given there
 * lives on that screen alone: the next mount shows it again. That is the accepted degradation, and
 * it is why this file keeps no second memory of its own to paper over it.
 */
import * as React from 'react'
import { useT } from './locale.ts'
import { ModalShell } from './widgets.tsx'

/** The key an older version kept the quick start's "seen" flag under, before the settings document held it. */
const LEGACY_SEEN_KEY = 'dsh-superworker.guide.seen'

/**
 * What the old key says, **without touching it**: `true` when that build had recorded the guide as
 * seen, and the key stays where it is until the settings document states the answer
 * ({@link clearLegacyGuideSeen}).
 *
 * An earlier build remembered the reader's answer in `localStorage` alone (a value of `'1'`), and the
 * document has no such field to read it from. A reader who dismissed the guide under that build would
 * be shown it again on their next visit, so the old flag is read here, once, and written into the
 * document by the panel. Removing it on the read was wrong: when the write is refused (a settings
 * service that says no, or none at all), the document holds nothing and the old key would be gone
 * too — the memory lost on both sides, and the first-run modal back on the next visit with nothing
 * left to recover it from. The key therefore leaves only when the document itself says the guide was
 * seen. Storage that cannot be read (a restricted page, no store at all) simply reports "not seen" —
 * the document still answers.
 */
export function readLegacyGuideSeen(): boolean {
  try {
    const storage = globalThis.localStorage
    if (storage === undefined || storage === null) return false
    return storage.getItem(LEGACY_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Drop the old key: the settings document holds the answer now, and no second channel stands beside
 * it afterwards. Called only once that document says `guideSeen` — so a failed hand-over leaves the
 * old memory where the next mount can still read it.
 */
export function clearLegacyGuideSeen(): void {
  try {
    const storage = globalThis.localStorage
    if (storage === undefined || storage === null) return
    storage.removeItem(LEGACY_SEEN_KEY)
  } catch {
    /* A store that cannot be written is no memory either: the document is the one that answers. */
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
    <ModalShell
      labelId="superworker-guide-name"
      name={t('guide.title')}
      panelClassName="is-guide"
      hideHead
      onClose={props.onSkip}
    >
      <div className="superworker-guide-hero">
        <div className="superworker-guide-eyebrow">
          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
            <path d="M6 1L7.2 4.8L11 6L7.2 7.2L6 11L4.8 7.2L1 6L4.8 4.8Z" fill="currentColor" />
          </svg>
          <span>{t('brand.mark')}</span>
        </div>
        <h2 className="superworker-guide-title" id="superworker-guide-name">{t('guide.title')}</h2>
        <p className="superworker-guide-intro">{t('guide.intro')}</p>
      </div>
      <ol className="superworker-guide-steps">
        <li className="superworker-guide-step is-route">
          <div className="superworker-guide-step-top">
            <span className="superworker-guide-num" aria-hidden="true">1</span>
            <code className="superworker-guide-cmd">{'/sw-route'}</code>
          </div>
          <div className="superworker-guide-head">{t('guide.step1.title')}</div>
          <p className="superworker-guide-desc">{t('guide.step1.body')}</p>
        </li>
        <li className="superworker-guide-step is-conduct">
          <div className="superworker-guide-step-top">
            <span className="superworker-guide-num" aria-hidden="true">2</span>
            <code className="superworker-guide-cmd">{'/sw-conduct'}</code>
          </div>
          <div className="superworker-guide-head">{t('guide.step2.title')}</div>
          <p className="superworker-guide-desc">{t('guide.step2.body')}</p>
        </li>
        <li className="superworker-guide-step is-track">
          <div className="superworker-guide-step-top">
            <span className="superworker-guide-num" aria-hidden="true">3</span>
          </div>
          <div className="superworker-guide-head">{t('guide.step3.title')}</div>
          <p className="superworker-guide-desc">{t('guide.step3.body')}</p>
        </li>
      </ol>
      <div className="superworker-modal-acts superworker-guide-acts">
        <button
          type="button"
          className="superworker-btn is-guide-skip"
          onClick={props.onSkip}
        >
          {t('guide.skip')}
        </button>
        <button
          type="button"
          className="superworker-btn is-primary is-guide-start"
          disabled={!props.canStart || props.busy}
          onClick={props.onStart}
        >
          <span>{t('guide.start')}</span>
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" fill="none" strokeWidth="1.5">
            <path d="M3 7h8M7.5 3.5 11 7l-3.5 3.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
    </ModalShell>
  )
}
