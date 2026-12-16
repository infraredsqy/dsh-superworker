/**
 * The update indicator in the panel header's right corner: renders only when DSH reports a newer
 * registry version of this plugin, and delegates actual installation to DSH's Plugins page.
 */
import * as React from 'react'
import { useT } from './locale.ts'
import {
  formatRequirementSummary,
  type PluginUpdateNotice,
} from './plugin-update.ts'

export interface UpdateDoorProps {
  readonly notice: PluginUpdateNotice
  readonly open: boolean
  readonly onToggle: () => void
  readonly onClose: () => void
  readonly onDismiss: (version: string) => void
  readonly onOpenPlugins: () => void
}

export function UpdateDoor(props: UpdateDoorProps): React.ReactElement | null {
  const t = useT()
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const { notice, open, onClose } = props

  React.useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (target !== null && rootRef.current?.contains(target) === true) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, onClose])

  if (notice.kind === 'none') return null

  const isWarn = notice.kind === 'incompatible'
  const reqSummary = isWarn ? formatRequirementSummary(notice.requirements) : ''
  const incompatDesc = isWarn && reqSummary.length > 0 && typeof notice.runtimeVersion === 'string'
    ? t('update.incompatible.desc', { req: reqSummary, runtime: notice.runtimeVersion })
    : t('update.incompatible.descSimple')

  return (
    <div ref={rootRef} className="superworker-update-anchor">
      <button
        type="button"
        id="superworker-update-door"
        className={`superworker-update-pill${isWarn ? ' is-warn' : ''}`}
        aria-label={t('update.pill.aria', { version: notice.target })}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={props.onToggle}
      >
        <span className="superworker-update-dot" aria-hidden="true" />
        <span className="superworker-update-ver">{notice.target}</span>
      </button>

      {open ? (
        <div
          className="superworker-update-popover"
          role="dialog"
          aria-label={isWarn ? t('update.incompatible.title') : t('update.available.title')}
        >
          <div className="superworker-update-pop-head">
            <span className="superworker-update-pop-title">
              {isWarn ? t('update.incompatible.title') : t('update.available.title')}
            </span>
            <span className="superworker-update-pop-ver">
              {`${notice.installed} → ${notice.target}`}
            </span>
          </div>
          <p className="superworker-update-pop-desc">
            {isWarn ? incompatDesc : t('update.available.desc')}
          </p>
          {!isWarn && notice.prerelease ? (
            <p className="superworker-update-pop-hint">{t('update.available.prerelease')}</p>
          ) : null}
          <div className="superworker-update-pop-actions">
            <button
              type="button"
              className="superworker-update-btn"
              onClick={() => {
                props.onDismiss(notice.target)
                onClose()
              }}
            >
              {t('update.dismiss')}
            </button>
            <button
              type="button"
              className={`superworker-update-btn${isWarn ? '' : ' is-primary'}`}
              onClick={() => {
                onClose()
                props.onOpenPlugins()
              }}
            >
              {`${isWarn ? t('update.openDetails') : t('update.openPlugins')} →`}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
