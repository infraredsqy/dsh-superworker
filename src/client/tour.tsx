/**
 * The first-run Quick Start tour: six screens over the panel, one card.
 *
 * A reader meets the panel before the record means anything to them, so the tour speaks first: a
 * stage that shows the move each screen is about, the words under it, and two edge rails that walk
 * through. The second screen is the one choice the card asks for — which starter preset new
 * workspaces begin with — and the answer goes straight to the machine layer through the hand the
 * panel passes in. Any click that is not one of the card's own controls steps forward — the rails
 * and the pager are the explicit way in, not the only one.
 *
 * Closing the card is the caller's business: skipping and starting are two answers to one question,
 * and only the panel knows whether a session can be opened right now (`canStart` / `busy`) or a
 * preset write could land at all (`canPreset`).
 */
import * as React from 'react'
import { useT } from './locale.ts'
import {
  TourSceneCurrent,
  TourSceneGo,
  TourSceneOverview,
  TourScenePlus,
  TourScenePreset,
  TourSceneWelcome,
  type SceneState,
} from './tour-scenes.tsx'

/** How many screens the card has: the pager, the rails and the last-screen rules all read it. */
const SCREENS = 6

export function TourDialog(props: {
  readonly canStart: boolean
  readonly busy: boolean
  /** Whether a preset choice can land at all: a machine layer the panel can write through. */
  readonly canPreset?: boolean | undefined
  /** The one write the choice makes: the picked starter preset's name, onto the machine layer. */
  readonly onPreset?: ((name: 'code' | 'general') => void) | undefined
  readonly onStart: () => void
  readonly onSkip: () => void
}): React.ReactElement {
  const t = useT()
  const { canStart, busy, onStart, onSkip } = props
  /* `from` is the screen being left, which is the only one that gets an exit shift: without it
   * every screen behind the front one would slide out in the entering screen's own direction. */
  const [nav, setNav] = React.useState({ step: 0, from: 0, dir: 1 })
  const next = React.useRef<HTMLButtonElement | null>(null)
  const start = React.useRef<HTMLButtonElement | null>(null)

  const go = React.useCallback((to: number): void => {
    setNav((now) => {
      const step = Math.min(Math.max(to, 0), SCREENS - 1)
      if (step === now.step) return now
      return { step, from: now.step, dir: step > now.step ? 1 : -1 }
    })
  }, [])

  const last = nav.step === SCREENS - 1

  React.useEffect(() => {
    next.current?.focus()
  }, [])

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onSkip()
        return
      }
      if (event.key === 'ArrowRight') go(nav.step + 1)
      else if (event.key === 'ArrowLeft') go(nav.step - 1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [go, nav.step, onSkip])

  const sceneState = (index: number): SceneState => {
    if (index === nav.step) return 'on'
    if (index === nav.from) return 'past'
    return 'off'
  }
  const words = (index: number): string => `superworker-tour-words${index === nav.step ? ' is-on' : ''}`

  return (
    <div
      className="superworker-tour-mask"
      onClick={(event) => {
        /* A click on the card's own controls is theirs; anything else steps forward. The target is
         * asked for `closest` rather than tested against `Element`, because a page can be rendered
         * into a document whose constructors are not this realm's own. */
        const target = event.target as { closest?: (selector: string) => unknown } | null
        if (target !== null && typeof target.closest === 'function' && target.closest('button') !== null) return
        if (!last) go(nav.step + 1)
      }}
    >
      <div
        className="superworker-tour"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`superworker-tour-title-${nav.step}`}
      >
        <div className="superworker-tour-body">
          <div
            className="superworker-tour-stage"
            aria-hidden="true"
            style={{ '--dir': nav.dir } as React.CSSProperties}
          >
            <TourSceneWelcome state={sceneState(0)} />
            <TourScenePreset state={sceneState(1)} />
            <TourScenePlus state={sceneState(2)} />
            <TourSceneCurrent state={sceneState(3)} />
            <TourSceneOverview state={sceneState(4)} />
            <TourSceneGo state={sceneState(5)} />
          </div>
        </div>

        <div className="superworker-tour-copy" aria-live="polite">
          <div className={words(0)}>
            <h2 id="superworker-tour-title-0">{t('tour.s1.title')}</h2>
            <p>
              {t('tour.s1.body1')}
              <br />
              {t('tour.s1.body2')}
            </p>
          </div>
          <div className={words(1)}>
            <h2 id="superworker-tour-title-1">{t('tour.preset.title')}</h2>
            <p>{t('tour.preset.body')}</p>
            <div className="superworker-tour-choices">
              {([['code', 'common.preset.code', 'tour.preset.code.desc'], ['general', 'common.preset.general', 'tour.preset.general.desc']] as const).map(([name, label, desc]) => (
                <button
                  key={name}
                  type="button"
                  className={`superworker-tour-btn is-choice is-${name}`}
                  data-preset={name}
                  disabled={!props.canPreset || busy}
                  onClick={() => {
                    props.onPreset?.(name)
                    go(nav.step + 1)
                  }}
                >
                  <span className="superworker-tour-choice-head">
                    {name === 'code' ? (
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M8.5 8 4.5 12l4 4" />
                        <path d="M15.5 8l4 4-4 4" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="4.5" y="7" width="15" height="12" rx="2" />
                        <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
                      </svg>
                    )}
                    <b>{t(label)}</b>
                  </span>
                  <span>{t(desc)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className={words(2)}>
            <h2 id="superworker-tour-title-2">{t('tour.s2.title')}</h2>
            <p>{t('tour.s2.lead')}</p>
            <ul className="superworker-tour-list">
              <li>
                <span className="superworker-tour-cmd">{'/sw-route'}</span>
                {' '}
                {t('tour.s2.route')}
              </li>
              <li>
                <span className="superworker-tour-cmd is-conduct">{'/sw-conduct'}</span>
                {' '}
                {t('tour.s2.conduct')}
              </li>
            </ul>
          </div>
          <div className={words(3)}>
            <h2 id="superworker-tour-title-3">{t('tour.s3.title')}</h2>
            <p>{t('tour.s3.body')}</p>
          </div>
          <div className={words(4)}>
            <h2 id="superworker-tour-title-4">{t('tour.s4.title')}</h2>
            <p>
              {t('tour.s4.body')}
              <span className="superworker-tour-nw">{t('tour.s4.name')}</span>
              {t('tour.s4.tail')}
            </p>
          </div>
          <div className={`${words(5)} superworker-tour-words--end`}>
            <div className="superworker-tour-words-main">
              <h2 id="superworker-tour-title-5">{t('tour.s5.title')}</h2>
              <p>
                {t('tour.s5.body1')}
                <br />
                {t('tour.s5.body2')}
              </p>
              {/* The "?" is the panel's own help button, so the note about it is drawn beside one. */}
              <span className="superworker-tour-hint">
                {t('tour.s5.hint.lead')}
                {' '}
                <b>?</b>
                {' '}
                {t('tour.s5.hint.tail')}
              </span>
            </div>
            <button
              type="button"
              className="superworker-tour-btn is-primary"
              ref={start}
              disabled={!canStart || busy}
              onClick={onStart}
            >
              <span>
                {t('tour.start.lead')}
                <code>{'/sw-route'}</code>
                {t('tour.start.after')}
              </span>
              <svg viewBox="0 0 14 14" width="12" height="12" fill="none" strokeWidth="1.5" aria-hidden="true">
                <path
                  d="M3 7h8M7.5 3.5 11 7l-3.5 3.5"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>

        <button
          type="button"
          className="superworker-tour-arrow superworker-tour-arrow--prev"
          aria-label={t('tour.prev')}
          disabled={nav.step === 0}
          onClick={() => go(nav.step - 1)}
        >
          <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true">
            <path
              d="M7.5 2.5 4 6l3.5 3.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <div className="superworker-tour-foot">
          <div className="superworker-tour-pager">
            {Array.from({ length: SCREENS }, (_, index) => (
              <button
                key={index}
                type="button"
                className={`superworker-tour-dot${index === nav.step ? ' is-on' : ''}`}
                aria-label={t('tour.pager', { index: index + 1, total: SCREENS })}
                aria-current={index === nav.step ? 'step' : undefined}
                onClick={() => go(index)}
              />
            ))}
          </div>
          <button type="button" className="superworker-tour-btn superworker-tour-skip" onClick={onSkip}>
            {last ? t('tour.skip.last') : t('tour.skip')}
          </button>
        </div>

        <button
          type="button"
          className="superworker-tour-arrow superworker-tour-arrow--next"
          aria-label={t('tour.next')}
          ref={next}
          disabled={last}
          onClick={() => {
            if (nav.step + 1 === SCREENS - 1) start.current?.focus()
            go(nav.step + 1)
          }}
        >
          <svg viewBox="0 0 12 12" width="14" height="14" aria-hidden="true">
            <path
              d="M4.5 2.5 8 6 4.5 9.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </div>
  )
}
