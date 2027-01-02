/**
 * The update indicator in the panel header's right corner: renders only when DSH reports a newer
 * registry version of this plugin, and delegates actual installation to DSH's Plugins page.
 */
import * as React from 'react'
import { useT } from '../seams/locale.ts'
import {
  formatRequirementSummary,
  type PluginUpdateNotice,
} from '../seams/plugin-update.ts'
import { useDismiss } from '../shared/widgets.tsx'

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
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  const { notice, open, onClose } = props
  const inside = React.useCallback(
    (target: EventTarget | null): boolean => target !== null && typeof (target as { nodeType?: unknown }).nodeType === 'number' && rootRef.current?.contains(target as Node) === true,
    [],
  )
  const onEscape = React.useCallback(
    (event: KeyboardEvent): void => {
      const root = rootRef.current
      if (root === null) return
      const target = event.target as Node | null
      if ((target !== null && root.contains(target)) || root.contains(document.activeElement)) {
        buttonRef.current?.focus()
      }
    },
    [],
  )
  useDismiss(open, inside, onClose, { onEscape })

  if (notice.kind === 'none') return null

  const isWarn = notice.kind === 'incompatible'
  const reqSummary = isWarn ? formatRequirementSummary(notice.requirements) : ''
  const incompatDesc = isWarn && reqSummary.length > 0 && typeof notice.runtimeVersion === 'string'
    ? t('update.incompatible.desc', { req: reqSummary, runtime: notice.runtimeVersion })
    : t('update.incompatible.descSimple')

  return (
    <div ref={rootRef} className="superworker-update-anchor">
      <button
        ref={buttonRef}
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
                buttonRef.current?.focus()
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
