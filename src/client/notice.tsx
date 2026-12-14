/**
 * Host-specific usage notice: a shared stage used both inside the Quick Start tour and in a
 * standalone modal opened from the panel header's `i` door.
 */
import * as React from 'react'
import { useT } from './locale.ts'
import type { WordKey } from './locales/index.ts'
import type { SceneState } from './tour-scenes.tsx'

export type PanelHost = 'dsh' | 'antigravity'

interface NoticeItem {
  readonly title: WordKey
  readonly desc: WordKey
}

const HOST_SPECS: Record<PanelHost, { readonly name: WordKey; readonly items: readonly NoticeItem[] }> = {
  dsh: {
    name: 'notice.host.dsh',
    items: [
      { title: 'notice.dsh.i1.title', desc: 'notice.dsh.i1.desc' },
      { title: 'notice.dsh.i2.title', desc: 'notice.dsh.i2.desc' },
    ],
  },
  antigravity: {
    name: 'notice.host.antigravity',
    items: [
      { title: 'notice.ag.i1.title', desc: 'notice.ag.i1.desc' },
      { title: 'notice.ag.i2.title', desc: 'notice.ag.i2.desc' },
      { title: 'notice.ag.i3.title', desc: 'notice.ag.i3.desc' },
    ],
  },
}

function HostIcon(props: { readonly host: PanelHost }): React.ReactElement {
  if (props.host === 'antigravity') {
    return (
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35">
        <path d="M8 2.2 13.2 13H9.9L8 9l-1.9 4H2.8L8 2.2Z" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35">
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="2" />
      <path d="M5 6.4l2 1.6-2 1.6M8.3 9.6h2.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function NoticeDoor(props: {
  readonly active: boolean
  readonly onPress: () => void
}): React.ReactElement {
  const t = useT()
  const word = t('notice.door')
  return (
    <button
      type="button"
      className="superworker-gear"
      id="superworker-notice-door"
      aria-label={word}
      title={word}
      aria-pressed={props.active}
      onClick={props.onPress}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" strokeWidth="1.3">
        <circle cx="8" cy="8" r="6.1" stroke="currentColor" />
        <path d="M8 7.4v4.1" stroke="currentColor" strokeLinecap="round" />
        <circle cx="8" cy="4.9" r="0.7" fill="currentColor" />
      </svg>
    </button>
  )
}

export function UsageNoticeStage(props: {
  readonly host: PanelHost
  readonly state?: SceneState | undefined
}): React.ReactElement {
  const t = useT()
  const state = props.state ?? 'on'
  const spec = HOST_SPECS[props.host]
  const sceneClass = `superworker-tour-scene${state === 'on' ? ' is-on' : state === 'past' ? ' is-past' : ''}`

  return (
    <div className={sceneClass}>
      <div className="superworker-notice-stage" data-host={props.host}>
        <div className="superworker-notice-glow" aria-hidden="true" />
        <header className="superworker-notice-bar">
          <span className="superworker-notice-icon" aria-hidden="true">
            <HostIcon host={props.host} />
          </span>
          <span className="superworker-notice-name">{t(spec.name)}</span>
        </header>
        <div className="superworker-notice-grid" data-count={spec.items.length}>
          {spec.items.map((item, index) => (
            <div className="superworker-notice-item" key={item.title}>
              <div className="superworker-notice-item-head">
                <span className="superworker-notice-num">{String(index + 1).padStart(2, '0')}</span>
                <span className="superworker-notice-item-title">{t(item.title)}</span>
              </div>
              <p className="superworker-notice-item-desc">{t(item.desc)}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function UsageNoticeDialog(props: {
  readonly host: PanelHost
  readonly onClose: () => void
}): React.ReactElement {
  const t = useT()
  const { host, onClose } = props
  const closeRef = React.useRef<HTMLButtonElement | null>(null)

  React.useEffect(() => {
    closeRef.current?.focus()
  }, [])

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="superworker-tour-mask"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="superworker-tour is-notice"
        role="dialog"
        aria-modal="true"
        aria-labelledby="superworker-notice-title"
      >
        <div className="superworker-tour-body">
          <div className="superworker-tour-stage">
            <UsageNoticeStage host={host} />
          </div>
        </div>

        <div className="superworker-tour-copy">
          <div className="superworker-tour-words is-on">
            <h2 id="superworker-notice-title">{t('notice.title')}</h2>
            <p>{t('notice.body')}</p>
          </div>
        </div>

        <div className="superworker-tour-foot">
          <button
            type="button"
            ref={closeRef}
            className="superworker-tour-btn is-primary superworker-tour-skip"
            onClick={onClose}
          >
            {t('notice.ok')}
          </button>
        </div>
      </div>
    </div>
  )
}
