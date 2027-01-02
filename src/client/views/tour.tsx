/**
 * The first-run Quick Start tour: eight screens over the panel, one card.
 *
 * A reader meets the panel before the record means anything to them, so the tour opens with the
 * one choice the card asks for — which starter preset new workspaces begin with — before welcoming
 * them and walking through the panel. The answer goes straight to the machine layer through the
 * hand the panel passes in. Any click that is not one of the card's own controls steps forward on
 * the middle screens — the rails and the pager are the explicit way in, not the only one.
 *
 * Closing the card is the caller's business: skipping and starting are two answers to one question,
 * and only the panel knows whether a session can be opened right now (`canStart` / `busy`) or a
 * preset write could land at all (`canPreset`).
 */
import * as React from 'react'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import { ROUTE_SKILL } from '../shared/constants.ts'
import { useT } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import { presetSwitchHasCost } from './preset-picker.tsx'
import { UsageNoticeStage, type PanelHost } from './notice.tsx'
import type { GuideGlobalStatus } from './panel-guide.tsx'
import { useDismiss } from '../shared/widgets.tsx'
import {
  TourSceneCurrent,
  TourSceneGo,
  TourSceneOverview,
  TourScenePlus,
  TourScenePreset,
  TourSceneQuota,
  TourSceneWelcome,
  type SceneState,
} from './tour-scenes.tsx'

/** How many screens the card has: the pager, the rails and the last-screen rules all read it. */
const SCREENS = 8

export function TourDialog(props: {
  readonly host?: PanelHost | undefined
  readonly canStart: boolean
  readonly busy: boolean
  /** Whether a preset choice can land at all: a machine layer the panel can write through. */
  readonly canPreset?: boolean | undefined
  /** Landed machine-layer config reading, used to reflect current presetMode and overwrite cost. */
  readonly globalReading?: SuperworkerConfigReading | null | undefined
  readonly globalStatus?: GuideGlobalStatus | undefined
  readonly presetError?: WordKey | null | undefined
  readonly onRetryGlobal?: (() => void) | undefined
  /** The one write the choice makes: the picked starter preset's name, onto the machine layer. */
  readonly onPreset?: ((name: 'code' | 'general') => void) | undefined
  readonly onStart: () => void
  readonly onSkip: () => void
}): React.ReactElement {
  const t = useT()
  const { canStart, busy, onStart, onSkip } = props
  const host: PanelHost = props.host ?? 'dsh'
  /* `from` is the screen being left, which is the only one that gets an exit shift: without it
   * every screen behind the front one would slide out in the entering screen's own direction. */
  const [nav, setNav] = React.useState({ step: 0, from: 0, dir: 1 })
  const next = React.useRef<HTMLButtonElement | null>(null)
  const start = React.useRef<HTMLButtonElement | null>(null)
  const skipRef = React.useRef<HTMLButtonElement | null>(null)
  const openerRef = React.useRef<HTMLElement | null>(null)

  const go = React.useCallback((to: number): void => {
    setNav((now) => {
      const step = Math.min(Math.max(to, 0), SCREENS - 1)
      if (step === now.step) return now
      return { step, from: now.step, dir: step > now.step ? 1 : -1 }
    })
  }, [])

  const first = nav.step === 0
  const last = nav.step === SCREENS - 1

  React.useEffect(() => {
    const active = document.activeElement
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    next.current?.focus()
    return () => {
      const opener = openerRef.current
      if (opener !== null && opener.isConnected) opener.focus()
    }
  }, [])

  // Keep keyboard focus off a disabled Next button when arriving at the final screen by any path.
  React.useEffect(() => {
    if (!last) return
    if (document.activeElement === next.current) {
      const fallback = canStart && !busy ? start.current : skipRef.current
      fallback?.focus()
    }
  }, [last, canStart, busy])

  const onArrow = React.useCallback((event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing) return
    const target = event.target as { tagName?: string; isContentEditable?: boolean } | null
    const tag = target?.tagName?.toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      go(nav.step + 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      go(nav.step - 1)
    }
  }, [go, nav.step])
  useDismiss(true, null, onSkip, { onKey: onArrow })

  const sceneState = (index: number): SceneState => {
    if (index === nav.step) return 'on'
    if (index === nav.from) return 'past'
    return 'off'
  }
  const words = (index: number): string => `superworker-tour-words${index === nav.step ? ' is-on' : ''}`
  const presetStatus: GuideGlobalStatus | undefined = props.globalStatus
    ?? (props.globalReading === null || props.globalReading === undefined
      ? undefined
      : props.globalReading.ok ? 'ready' : 'error')

  return (
    <div
      className="superworker-tour-mask"
      onClick={(event) => {
        /* A click on the card's own controls is theirs; anything else steps forward. The target is
         * asked for `closest` rather than tested against `Element`, because a page can be rendered
         * into a document whose constructors are not this realm's own. */
        const target = event.target as { closest?: (selector: string) => unknown } | null
        if (target !== null && typeof target.closest === 'function' && target.closest('button') !== null) return
        if (!first && !last) go(nav.step + 1)
      }}
    >
      <div
        className={`superworker-tour${first ? ' is-first' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`superworker-tour-title-${nav.step}`}
      >
        <div className="superworker-tour-body">
          <div
            className="superworker-tour-stage"
            style={{ '--dir': nav.dir } as React.CSSProperties}
          >
            <TourScenePreset
              state={sceneState(0)}
              canPreset={Boolean(props.canPreset && !busy && props.globalReading?.ok)}
              workspacePicked={Boolean(props.canPreset)}
              globalStatus={presetStatus}
              presetError={props.presetError}
              onRetryGlobal={props.onRetryGlobal}
              presetMode={props.globalReading?.ok ? props.globalReading.presetMode ?? null : undefined}
              hasCost={presetSwitchHasCost(props.globalReading ?? null)}
              onPick={(name) => {
                props.onPreset?.(name)
              }}
            />
            <TourSceneWelcome state={sceneState(1)} />
            <UsageNoticeStage host={host} state={sceneState(2)} />
            <TourSceneQuota state={sceneState(3)} />
            <TourScenePlus state={sceneState(4)} />
            <TourSceneCurrent state={sceneState(5)} />
            <TourSceneOverview state={sceneState(6)} />
            <TourSceneGo state={sceneState(7)} host={host} />
          </div>
        </div>

        <div className="superworker-tour-copy" aria-live="polite">
          <div className={words(0)}>
            <h2 id="superworker-tour-title-0">{t('tour.preset.title')}</h2>
            <p>{t('tour.preset.body')}</p>
            <span className="superworker-tour-hint">{t('tour.preset.hint')}</span>
          </div>
          <div className={words(1)}>
            <h2 id="superworker-tour-title-1">{t('tour.s1.title')}</h2>
            <p>
              {t('tour.s1.body1')}
              <br />
              {t('tour.s1.body2')}
            </p>
          </div>
          <div className={words(2)}>
            <h2 id="superworker-tour-title-2">{t('tour.notice.title')}</h2>
            <p>{t('notice.body')}</p>
            <span className="superworker-tour-hint">
              {t('tour.notice.hint.lead')}
              {' '}
              <b>i</b>
              {' '}
              {t('tour.notice.hint.tail')}
            </span>
          </div>
          <div className={words(3)}>
            <h2 id="superworker-tour-title-3">{t('tour.quota.title')}</h2>
            <ul className="superworker-tour-list superworker-tour-quota-list">
              <li>{t('tour.quota.b1')}</li>
              <li>{t('tour.quota.b2')}</li>
              <li>{t('tour.quota.b3')}</li>
            </ul>
          </div>
          <div className={words(4)}>
            <h2 id="superworker-tour-title-4">{t('tour.s2.title')}</h2>
            <p>{t('tour.s2.lead')}</p>
            <ul className="superworker-tour-list">
              <li>
                <span className="superworker-tour-cmd">{ROUTE_SKILL}</span>
                {' '}
                {t('tour.s2.route')}
              </li>
              <li>
                <span className="superworker-tour-cmd is-conduct">{t('overview.launch.start')}</span>
                {' '}
                {t('tour.s2.conduct')}
              </li>
            </ul>
          </div>
          <div className={words(5)}>
            <h2 id="superworker-tour-title-5">{t('tour.s3.title')}</h2>
            <p>{t('tour.s3.body')}</p>
          </div>
          <div className={words(6)}>
            <h2 id="superworker-tour-title-6">{t('tour.s4.title')}</h2>
            <p>
              {t('tour.s4.body')}
              <span className="superworker-tour-nw">{t('tour.s4.name')}</span>
              {t('tour.s4.tail')}
            </p>
          </div>
          <div className={`${words(7)} superworker-tour-words--end`}>
            <div className="superworker-tour-words-main">
              <h2 id="superworker-tour-title-7">{t('tour.s5.title')}</h2>
              <p>
                {t('tour.s5.body1')}
                <br />
                {t('tour.s5.body2')}
              </p>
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
                <code>{ROUTE_SKILL}</code>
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
            {!canStart ? (
              <span className="superworker-tour-start-hint" role="status">
                {t('tour.start.need-workspace')}
              </span>
            ) : null}
            {/* The "?" is the panel's own help button, so the note about it is drawn beside one. */}
            <span className="superworker-tour-hint">
              {t('tour.s5.hint.lead')}
              {' '}
              <b>?</b>
              {' '}
              {t('tour.s5.hint.tail')}
            </span>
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
          <div className="superworker-tour-foot-arrows">
            <button
              type="button"
              className="superworker-tour-foot-step"
              aria-label={t('tour.prev')}
              disabled={first}
              onClick={() => go(nav.step - 1)}
            >
              <svg viewBox="0 0 12 12" width="13" height="13" aria-hidden="true">
                <path d="M7.5 2.5 4 6l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <button
              type="button"
              className="superworker-tour-foot-step"
              aria-label={t('tour.next')}
              disabled={last}
              onClick={() => go(nav.step + 1)}
            >
              <svg viewBox="0 0 12 12" width="13" height="13" aria-hidden="true">
                <path d="M4.5 2.5 8 6 4.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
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
          <button
            ref={skipRef}
            type="button"
            className="superworker-tour-btn superworker-tour-skip"
            onClick={onSkip}
          >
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
