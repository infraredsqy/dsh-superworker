/**
 * Host-specific usage notice: a shared stage used both inside the Quick Start tour and in a
 * standalone modal opened from the panel header's `i` door.
 */
import * as React from 'react'
import { useT } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import type { SceneState } from './tour-scenes.tsx'
import { HostGlyph } from '../shared/hosts.tsx'
import { DoorButton, useDismiss } from '../shared/widgets.tsx'

export type PanelHost = 'dsh' | 'antigravity' | 'codex'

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
  codex: {
    name: 'notice.host.codex',
    items: [
      { title: 'notice.codex.launch.title', desc: 'notice.codex.launch.desc' },
      { title: 'notice.codex.workspace.title', desc: 'notice.codex.workspace.desc' },
      { title: 'notice.codex.permissions.title', desc: 'notice.codex.permissions.desc' },
    ],
  },
}

/* Each host wears its own mark, the shared identity layer's one drawing per platform
 * (`HostGlyph`): the harness's terminal, the desktop hosts' arch and knot — three marks
 * three hosts can be told apart by, in one ink, at one size. */
function HostIcon(props: { readonly host: PanelHost }): React.ReactElement {
  return <HostGlyph host={props.host} />
}

export function NoticeDoor(props: {
  readonly active: boolean
  readonly onPress: () => void
}): React.ReactElement {
  const t = useT()
  return (
    <DoorButton
      id="superworker-notice-door"
      word={t('notice.door')}
      active={props.active}
      onPress={props.onPress}
    >
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" strokeWidth="1.3">
        <circle cx="8" cy="8" r="6.1" stroke="currentColor" />
        <path d="M8 7.4v4.1" stroke="currentColor" strokeLinecap="round" />
        <circle cx="8" cy="4.9" r="0.7" fill="currentColor" />
      </svg>
    </DoorButton>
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
    <div className={sceneClass} aria-hidden={props.state !== undefined && state !== 'on' ? true : undefined}>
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
  const openerRef = React.useRef<HTMLElement | null>(null)

  React.useEffect(() => {
    const active = document.activeElement
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    closeRef.current?.focus()
    return () => {
      const opener = openerRef.current
      if (opener !== null && opener.isConnected) opener.focus()
    }
  }, [])
  /* The masked dialog's overlay click is its own road (a press on the mask, not outside a
   * surface), so there is no `isInside`: Escape is the shared road's whole part here. */
  useDismiss(true, null, onClose)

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
