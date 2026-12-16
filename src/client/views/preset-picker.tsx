/**
 * Shared global starter preset picker (`general` | `code`, plus `custom` when `presetMode === null`),
 * used by both the Quick Start tour's first screen (`variant="tour"`) and DSH's settings section
 * (`variant="settings"`).
 *
 * Switching to `general` or `code` overwrites the machine layer's starter fields. When switching
 * carries no cost (a fresh machine with all preset keys still at factory default), picking a preset
 * applies immediately; when it carries a cost (either `presetMode === null` custom state or any
 * preset key explicitly set in the `global` layer), an inline confirmation bar guards the write.
 */
import * as React from 'react'
import type { SuperworkerConfigReading } from '../../host/project-config.ts'
import { useT } from '../seams/locale.ts'

export const GLOBAL_PRESET_KEYS = [
  'code',
  'node_review_rounds',
  'worktree_mode',
  'starter_preset',
] as const

export type PresetOption = 'general' | 'code' | 'custom'

/**
 * Whether switching the machine's starter preset has an overwrite cost:
 * `true` when the landed reading is custom (`presetMode === null`) or any preset key already lives
 * explicitly in the `global` layer.
 */
export function presetSwitchHasCost(reading: SuperworkerConfigReading | null): boolean {
  if (reading === null || !reading.ok) return false
  if (reading.presetMode === null) return true
  return GLOBAL_PRESET_KEYS.some((key) => reading.entries[key]?.layer === 'global')
}

export interface PresetPickerProps {
  readonly variant: 'tour' | 'settings'
  readonly presetMode: 'code' | 'general' | null | undefined
  readonly hasCost: boolean
  readonly disabled?: boolean | undefined
  /** Applying a preset is settling: keep focus, but take no new pick until it lands. */
  readonly pending?: boolean | undefined
  readonly active?: boolean | undefined
  readonly onApply: (preset: 'code' | 'general') => void
}

const BASE_OPTIONS: readonly PresetOption[] = ['general', 'code']
const CUSTOM_OPTIONS: readonly PresetOption[] = ['general', 'code', 'custom']

function PresetBadgeIcon(props: { readonly option: PresetOption }): React.ReactElement {
  if (props.option === 'general') {
    return (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4.5" y="7" width="15" height="12" rx="2" />
        <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      </svg>
    )
  }
  if (props.option === 'code') {
    return (
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8.5 8 4.5 12l4 4" />
        <path d="M15.5 8l4 4-4 4" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 8h9M18 8h1M5 12h2M11 12h8M5 16h11M19 16h0" />
      <circle cx="16" cy="8" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="17" cy="16" r="1.6" />
    </svg>
  )
}

function TourCardVisual(props: { readonly option: PresetOption }): React.ReactElement {
  if (props.option === 'general') {
    return (
      <div className="superworker-tour-sp-visual" aria-hidden="true">
        <span className="superworker-tour-sp-wire" />
        <span className="superworker-tour-sp-node-wrap">
          <span className="superworker-tour-sp-node">
            <span className="superworker-tour-sp-halo" />
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.8 8.3 6.6 11.1 12.2 5.2" />
            </svg>
          </span>
        </span>
        <span className="superworker-tour-sp-wire" />
      </div>
    )
  }
  if (props.option === 'code') {
    return (
      <div className="superworker-tour-sp-visual" aria-hidden="true">
        <span className="superworker-tour-sp-wire" />
        <span className="superworker-tour-sp-node-wrap">
          <svg className="superworker-tour-sp-orbit" viewBox="0 0 56 56">
            <circle cx="28" cy="28" r="24" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" strokeDasharray="3 4" />
            <path d="M28 4 A24 24 0 0 1 52 28" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="52" cy="28" r="2.6" fill="currentColor" />
          </svg>
          <span className="superworker-tour-sp-node">
            <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6.5 6 3.5 9l3 3" />
              <path d="M11.5 6l3 3-3 3" />
            </svg>
          </span>
        </span>
        <span className="superworker-tour-sp-wire" />
      </div>
    )
  }
  return (
    <div className="superworker-tour-sp-visual" aria-hidden="true">
      <span className="superworker-tour-sp-wire" />
      <span className="superworker-tour-sp-node-wrap">
        <span className="superworker-tour-sp-node">
          <svg viewBox="0 0 18 18" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M3.5 5.5h6M13.5 5.5h1M3.5 9h2M9.5 9h5M3.5 12.5h8M14.5 12.5h0" />
            <circle cx="11.5" cy="5.5" r="1.4" />
            <circle cx="7.5" cy="9" r="1.4" />
            <circle cx="13" cy="12.5" r="1.4" />
          </svg>
        </span>
      </span>
      <span className="superworker-tour-sp-wire" />
    </div>
  )
}

export function PresetPicker(props: PresetPickerProps): React.ReactElement {
  const t = useT()
  const [pendingPreset, setPendingPreset] = React.useState<'code' | 'general' | null>(null)

  React.useEffect(() => {
    if (pendingPreset !== null && props.presetMode === pendingPreset) {
      setPendingPreset(null)
    }
  }, [pendingPreset, props.presetMode])

  const isTour = props.variant === 'tour'
  const active = props.active !== false
  const disabled = Boolean(props.disabled)
  const pending = props.pending === true
  const options = props.presetMode === null ? CUSTOM_OPTIONS : BASE_OPTIONS

  const titleOf = (option: PresetOption): string =>
    option === 'custom' ? t('settings.preset.custom') : t(`common.preset.${option}`)

  const isPicked = (option: PresetOption): boolean => {
    if (props.presetMode === undefined) return false
    if (option === 'custom') return props.presetMode === null
    return props.presetMode === option
  }

  const handleSelect = (option: PresetOption): void => {
    if (disabled || pending) return
    if (option === 'custom') {
      setPendingPreset(null)
      return
    }
    if (props.presetMode === option) {
      setPendingPreset(null)
      return
    }
    if (props.hasCost) {
      setPendingPreset(option)
      return
    }
    setPendingPreset(null)
    props.onApply(option)
  }

  const confirmBar = pendingPreset !== null ? (
    <div
      className={isTour ? 'superworker-tour-sp-confirm' : 'superworker-settings-confirm-bar'}
      role="region"
      aria-live="polite"
    >
      <span className={isTour ? 'superworker-tour-sp-confirm-text' : 'superworker-settings-confirm-text'}>
        {t('settings.preset.confirm.text', { preset: t(`common.preset.${pendingPreset}`) })}
      </span>
      <div className={isTour ? 'superworker-tour-sp-confirm-actions' : 'superworker-settings-confirm-actions'}>
        <button
          type="button"
          className={isTour ? 'superworker-tour-btn' : 'superworker-settings-reset'}
          aria-disabled={pending ? true : undefined}
          aria-busy={pending ? true : undefined}
          onClick={() => { if (!pending) setPendingPreset(null) }}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className={`${isTour ? 'superworker-tour-btn is-primary' : 'superworker-settings-btn-primary'}${pending ? ' is-pending' : ''}`}
          aria-disabled={pending ? true : undefined}
          aria-busy={pending ? true : undefined}
          onClick={() => {
            if (pending) return
            const chosen = pendingPreset
            setPendingPreset(null)
            props.onApply(chosen)
          }}
        >
          {t('settings.preset.confirm.apply')}
        </button>
      </div>
    </div>
  ) : null

  if (isTour) {
    return (
      <>
        <div className="superworker-tour-sp-tracks" role="radiogroup" aria-label={t('tour.preset.group.aria')}>
          {options.map((option) => {
            const picked = isPicked(option)
            return (
              <button
                key={option}
                type="button"
                className={`superworker-tour-sp-track is-${option}${picked ? ' is-picked' : ''}${pending ? ' is-pending' : ''}`}
                data-preset={option}
                role="radio"
                aria-checked={picked}
                aria-disabled={pending ? true : undefined}
                aria-busy={pending ? true : undefined}
                disabled={disabled}
                tabIndex={active ? 0 : -1}
                onClick={() => handleSelect(option)}
              >
                <div className="superworker-tour-sp-head">
                  <div className="superworker-tour-sp-badge" aria-hidden="true">
                    <PresetBadgeIcon option={option} />
                  </div>
                  <b className="superworker-tour-sp-name">{titleOf(option)}</b>
                </div>
                <TourCardVisual option={option} />
                <ul className="superworker-tour-sp-bullets">
                  <li>{t(`tour.preset.${option}.b1`)}</li>
                  <li>{t(`tour.preset.${option}.b2`)}</li>
                  <li>{t(`tour.preset.${option}.b3`)}</li>
                </ul>
              </button>
            )
          })}
        </div>
        {confirmBar}
      </>
    )
  }

  return (
    <div className="superworker-settings-preset-wrap">
      <div className="superworker-settings-preset-cards" role="radiogroup" aria-label={t('tour.preset.group.aria')}>
        {options.map((option) => {
          const picked = isPicked(option)
          return (
            <button
              key={option}
              type="button"
              className={`superworker-settings-preset-card is-${option}${picked ? ' is-picked' : ''}${pending ? ' is-pending' : ''}`}
              data-preset={option}
              role="radio"
              aria-checked={picked}
              aria-disabled={pending ? true : undefined}
              aria-busy={pending ? true : undefined}
              disabled={disabled}
              onClick={() => handleSelect(option)}
            >
              <div className="superworker-settings-preset-head">
                <span className="superworker-settings-preset-badge" aria-hidden="true">
                  <PresetBadgeIcon option={option} />
                </span>
                <span className="superworker-settings-preset-name">{titleOf(option)}</span>
              </div>
              <span className="superworker-settings-preset-desc">{t(`settings.preset.option.${option}.desc`)}</span>
            </button>
          )
        })}
      </div>
      {confirmBar}
    </div>
  )
}
