/**
 * Shared global starter preset picker (`general` | `code`), used by both the Quick Start tour's
 * first screen (`variant="tour"`) and the global settings surface (`variant="settings"`).
 *
 * The settings variant follows V15's two-card mode panel: custom is a derived deviation state
 * (badge + comparison basis + expandable adjustment list with per-item revert), never a third
 * selectable mode. Switching with an overwrite cost opens an inline preview showing exact changes
 * and kept independent overrides; Escape or Cancel withdraws the preview without writing.
 * The tour variant preserves its existing three-card contract for the onboarding flow.
 */
import * as React from 'react'
import type { ConfigEntry } from '../../host/project-config.ts'
import { useT } from '../seams/locale.ts'
import type { WordKey } from '../locales/index.ts'
import {
  GLOBAL_PRESET_KEYS,
  presetAdjustmentsOf,
  presetPreviewOf,
  presetSwitchHasCost,
  type PresetName,
  type PresetPreview,
} from '../shared/preset-state.ts'
import { configText, localizedConfigOption } from '../shared/config-rows.ts'

export { GLOBAL_PRESET_KEYS, presetSwitchHasCost }

export type PresetOption = 'general' | 'code' | 'custom'

export interface PresetPickerProps {
  readonly variant: 'tour' | 'settings'
  readonly presetMode: 'code' | 'general' | null | undefined
  readonly hasCost: boolean
  readonly disabled?: boolean | undefined
  /** Applying a preset is settling: keep focus, but take no new pick until it lands. */
  readonly pending?: boolean | undefined
  readonly active?: boolean | undefined
  readonly onApply: (preset: 'code' | 'general') => void
  /** Settings variant: effective global entries for diffing, previewing, and per-item reverts. */
  readonly entries?: Readonly<Record<string, ConfigEntry>> | undefined
  /** Settings variant: comparison basis when `presetMode === null`. */
  readonly basis?: PresetName | undefined
  /** Settings variant: panel host name when reverting a per-host `model` override. */
  readonly host?: string | undefined
  /** Settings variant: whether the preset write failed, surfaced inline beside the mode panel. */
  readonly errorText?: string | undefined
  /** Settings variant: optional expandable relative-usage bar drawn inside the mode panel. */
  readonly renderMeter?: ((preview: PresetPreview | null) => React.ReactNode) | undefined
  /** Settings variant: restore one adjusted key back to its basis value (or unset independent keys). */
  readonly onRevertKey?: ((key: string, target: string | null, controlled: boolean) => void) | undefined
  /** Settings variant: notify parent when a mode switch preview starts or clears. */
  readonly onPreviewChange?: ((preview: PresetPreview | null) => void) | undefined
}

const BASE_OPTIONS: readonly PresetOption[] = ['general', 'code']
const CUSTOM_OPTIONS: readonly PresetOption[] = ['general', 'code', 'custom']

function PresetBadgeIcon(props: { readonly option: PresetOption }): React.ReactElement {
  if (props.option === 'general') {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4.5" y="7" width="15" height="12" rx="2" />
        <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
      </svg>
    )
  }
  if (props.option === 'code') {
    return (
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8.5 8 4.5 12l4 4" />
        <path d="M15.5 8l4 4-4 4" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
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

function CheckMark(): React.ReactElement {
  return (
    <svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m2.8 7.2 2.8 2.8 5.6-5.8" />
    </svg>
  )
}

function ArrowRightMark(): React.ReactElement {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 7h9M8 3.5 11.5 7 8 10.5" />
    </svg>
  )
}

function RevertMark(): React.ReactElement {
  return (
    <svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 3.5 2 6l2.5 2.5" />
      <path d="M2.2 6h6.3a3.5 3.5 0 1 1 0 7H6" />
    </svg>
  )
}

function ChevronDownMark(): React.ReactElement {
  return (
    <svg className="superworker-settings-diff-chev" viewBox="0 0 14 14" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 5.25 7 8.75l3.5-3.5" />
    </svg>
  )
}

function settingLabelOf(t: (key: WordKey, vars?: Record<string, string | number>) => string, key: string): string {
  const known: Readonly<Partial<Record<string, WordKey>>> = {
    code: 'config.row.code.name',
    node_review_rounds: 'config.row.node_review_rounds.name',
    worktree_mode: 'config.row.worktree_mode.name',
    answer: 'settings.answer.label',
    model: 'settings.model.name',
    on_review_limit: 'config.row.on_review_limit.name',
    max_agents: 'config.row.max_agents.name',
    parallel: 'config.row.parallel.name',
    when_shelved: 'config.row.when_shelved.name',
    test_tier: 'config.row.test_tier.name',
    doc_sync: 'config.row.doc_sync.name',
    review_auto: 'config.row.review_auto.name',
    max_review_rounds: 'config.row.max_review_rounds.name',
    issue_pool: 'config.row.issue_pool.name',
    issue_pool_weight_limit: 'config.row.issue_pool_weight_limit.name',
    issue_pool_host: 'config.row.issue_pool_host.name',
    issue_pool_model: 'config.row.issue_pool_model.name',
    issue_pool_on_offline: 'config.row.issue_pool_on_offline.name',
    test_audit: 'config.row.test_audit.name',
    test_seconds_limit: 'config.row.test_seconds_limit.name',
    test_audit_delete: 'config.row.test_audit_delete.name',
    test_audit_split: 'config.row.test_audit_split.name',
    test_audit_host: 'config.row.test_audit_host.name',
    test_audit_model: 'config.row.test_audit_model.name',
    test_audit_on_offline: 'config.row.test_audit_on_offline.name',
    file_split: 'config.row.file_split.name',
    split_line_threshold: 'config.row.split_line_threshold.name',
    split_host: 'config.row.split_host.name',
    split_model: 'config.row.split_model.name',
    split_on_offline: 'config.row.split_on_offline.name',
  }
  const word = known[key]
  return word === undefined ? key : t(word)
}

function formatPresetValue(
  t: (key: WordKey, vars?: Record<string, string | number>) => string,
  key: string,
  value: string | null,
): string {
  if (key === 'worktree_mode' && value === null) return t('settings.preset.preview.auto')
  if (value === null || value.length === 0) return t('common.unset')
  if (key === 'code') return value === 'on' ? t('settings.preset.value.on') : t('settings.preset.value.off')
  if (key === 'node_review_rounds') {
    if (value === '0') return t('config.count.pass')
    if (value === 'unlimited') return t('config.unlimited')
    return value
  }
  return localizedConfigOption(t, key, value)
}

function formatHostModelEntry(picked: unknown): string | null {
  if (typeof picked === 'string' && picked.length > 0) return picked
  if (picked !== null && typeof picked === 'object') {
    const model = (picked as { model?: unknown }).model
    const effort = (picked as { effort?: unknown }).effort
    if (typeof model === 'string' && model.length > 0) {
      return typeof effort === 'string' && effort.length > 0 ? `${model} · ${effort}` : model
    }
  }
  return null
}

function formatEntryValue(
  t: (key: WordKey, vars?: Record<string, string | number>) => string,
  key: string,
  entry: ConfigEntry,
  host?: string,
): string {
  const raw = entry.value
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    const table = raw as Record<string, unknown>
    if (host !== undefined) {
      const local = formatHostModelEntry(table[host])
      if (local !== null) return local
    }
    const pairs = Object.entries(table)
      .map(([h, v]) => {
        const formatted = formatHostModelEntry(v)
        return formatted === null ? null : `${h}: ${formatted}`
      })
      .filter((item): item is string => item !== null)
    return pairs.length > 0 ? pairs.join(', ') : t('common.unset')
  }
  const text = configText(entry)
  if (text.length === 0) return t('common.unset')
  if (text === 'on' || text === 'off') {
    if (key === 'worktree_mode') return localizedConfigOption(t, key, text)
    return text === 'on' ? t('settings.preset.value.on') : t('settings.preset.value.off')
  }
  if (key === 'node_review_rounds' || key === 'max_review_rounds') {
    if (text === '0') return t('config.count.pass')
    if (text === 'unlimited') return t('config.unlimited')
  }
  return localizedConfigOption(t, key, text)
}

export function PresetPicker(props: PresetPickerProps): React.ReactElement {
  const t = useT()
  const [pendingPreset, setPendingPreset] = React.useState<PresetName | null>(null)
  const [showDiff, setShowDiff] = React.useState(false)

  React.useEffect(() => {
    if (pendingPreset !== null && props.presetMode === pendingPreset) {
      setPendingPreset(null)
    }
  }, [pendingPreset, props.presetMode])

  const isTour = props.variant === 'tour'
  const active = props.active !== false
  const disabled = Boolean(props.disabled)
  const pending = props.pending === true
  const entries = props.entries ?? {}
  const basis: PresetName = props.basis ?? (props.presetMode === 'code' ? 'code' : 'general')
  const isCustom = props.presetMode === null

  /* A picker that cannot land a choice (read-only seat, stale record snapshot) keeps no
   * half-confirmed preview standing: the choice is made again once it can. */
  React.useEffect(() => {
    if (disabled) setPendingPreset(null)
  }, [disabled])

  const adjustments = React.useMemo(
    () => (isTour ? null : presetAdjustmentsOf(entries, basis)),
    [isTour, entries, basis],
  )

  const preview = React.useMemo(
    () => (!isTour && pendingPreset !== null ? presetPreviewOf(entries, pendingPreset) : null),
    [isTour, entries, pendingPreset],
  )

  React.useEffect(() => {
    if (isTour || props.onPreviewChange === undefined) return
    props.onPreviewChange(preview)
  }, [isTour, preview, props.onPreviewChange])

  React.useEffect(() => {
    if (!isTour && adjustments !== null && adjustments.total === 0 && showDiff) {
      setShowDiff(false)
    }
  }, [isTour, adjustments, showDiff])

  // Escape withdraws an open confirmation/preview without writing anything or leaking to outer dialogs.
  React.useEffect(() => {
    if (pendingPreset === null || pending) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      setPendingPreset(null)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [pendingPreset, pending])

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

  if (isTour) {
    const options = props.presetMode === null ? CUSTOM_OPTIONS : BASE_OPTIONS
    const confirmBar = pendingPreset !== null ? (
      <div className="superworker-tour-sp-confirm" role="region" aria-live="polite">
        <span className="superworker-tour-sp-confirm-text">
          {t('settings.preset.confirm.text', { preset: t(`common.preset.${pendingPreset}`) })}
        </span>
        <div className="superworker-tour-sp-confirm-actions">
          <button
            type="button"
            className="superworker-tour-btn"
            aria-disabled={pending ? true : undefined}
            aria-busy={pending ? true : undefined}
            onClick={() => { if (!pending) setPendingPreset(null) }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className={`superworker-tour-btn is-primary${pending ? ' is-pending' : ''}`}
            aria-disabled={pending ? true : undefined}
            aria-busy={pending ? true : undefined}
            disabled={disabled}
            onClick={() => {
              if (pending || disabled) return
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

  // Settings variant: V15 2-card mode panel with derived custom badge, comparison basis,
  // expandable relative-usage meter, inline switch preview, and revertable adjustments list.
  const totalAdjustments = adjustments?.total ?? 0
  const basisLabel = t(`common.preset.${basis}`)

  return (
    <div className="superworker-settings-preset-wrap">
      {props.errorText !== undefined ? (
        <p className="superworker-settings-preset-error" role="alert">{props.errorText}</p>
      ) : null}

      <div className={`superworker-settings-mode-panel${preview !== null ? ' is-previewing' : ''}`}>
        <div className="superworker-settings-preset-bar">
          <div className="superworker-settings-preset-headrow">
            <span className="superworker-settings-label">{t('settings.preset.label')}</span>
            {preview !== null ? (
              <span className="superworker-settings-custom-badge" data-preview-badge={preview.target}>
                {t('settings.preset.preview.badge', { preset: t(`common.preset.${preview.target}`) })}
              </span>
            ) : (
              <div className="superworker-settings-mode-state">
                {isCustom ? (
                  <span className="superworker-settings-custom-badge" data-custom-badge="true">
                    {t('settings.preset.custom')}
                  </span>
                ) : null}
                {totalAdjustments > 0 ? (
                  <button
                    type="button"
                    className="superworker-settings-delta-btn"
                    aria-expanded={showDiff}
                    aria-controls="superworker-settings-adjustments"
                    onClick={() => setShowDiff((open) => !open)}
                  >
                    <span>{t('settings.preset.adjustments', { count: totalAdjustments })}</span>
                    <ChevronDownMark />
                  </button>
                ) : null}
              </div>
            )}
          </div>

          <div className="superworker-settings-preset-cards" role="radiogroup" aria-label={t('tour.preset.group.aria')}>
            {BASE_OPTIONS.map((option) => {
              const target = option as PresetName
              const chosen = preview !== null ? preview.target === target : props.presetMode === target
              const isBasis = isCustom && preview === null && basis === target
              return (
                <button
                  key={option}
                  type="button"
                  className={`superworker-settings-preset-card is-${option}${chosen ? ' is-picked' : ''}${isBasis ? ' is-basis' : ''}${pending ? ' is-pending' : ''}`}
                  data-preset={option}
                  role="radio"
                  aria-checked={chosen}
                  aria-disabled={pending ? true : undefined}
                  aria-busy={pending ? true : undefined}
                  disabled={disabled}
                  onClick={() => handleSelect(option)}
                >
                  <span className="superworker-settings-preset-badge" aria-hidden="true">
                    <PresetBadgeIcon option={option} />
                  </span>
                  <span className="superworker-settings-preset-grow">
                    <span className="superworker-settings-preset-name">{titleOf(option)}</span>
                    <span className="superworker-settings-preset-desc">{t(`settings.preset.option.${option}.desc`)}</span>
                  </span>
                  {isBasis ? (
                    <span className="superworker-settings-preset-basis">{t('settings.preset.basis')}</span>
                  ) : (
                    <span className={`superworker-settings-preset-check${chosen ? ' is-on' : ''}`} aria-hidden="true">
                      {chosen ? <CheckMark /> : null}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {props.renderMeter !== undefined ? props.renderMeter(preview) : null}

        {preview !== null ? (
          <div className="superworker-settings-confirm-bar is-preview" role="region" aria-live="polite">
            <div className="superworker-settings-preview-head">
              <strong>{t('settings.preset.preview.title')}</strong>
              <span className="superworker-settings-confirm-text">
                {preview.changes.length > 0
                  ? t('settings.preset.preview.summary', {
                    preset: t(`common.preset.${preview.target}`),
                    changed: preview.changes.length,
                    kept: preview.kept,
                  })
                  : t('settings.preset.preview.unchanged', { preset: t(`common.preset.${preview.target}`) })}
              </span>
            </div>

            {preview.changes.length > 0 ? (
              <div className="superworker-settings-preview-rows">
                {preview.changes.map((change) => (
                  <div key={change.key} className="superworker-settings-preview-row" data-preview-key={change.key}>
                    <span className="superworker-settings-preview-name">{settingLabelOf(t, change.key)}</span>
                    <span className="superworker-settings-preview-from">{formatPresetValue(t, change.key, change.from)}</span>
                    <ArrowRightMark />
                    <strong className="superworker-settings-preview-to">{formatPresetValue(t, change.key, change.to)}</strong>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="superworker-settings-preview-foot">
              {preview.kept > 0 ? (
                <span className="superworker-settings-preview-kept">
                  {t('settings.preset.preview.kept', { count: preview.kept })}
                </span>
              ) : null}
              <div className="superworker-settings-confirm-actions">
                <button
                  type="button"
                  className="superworker-settings-reset"
                  aria-disabled={pending ? true : undefined}
                  aria-busy={pending ? true : undefined}
                  onClick={() => { if (!pending) setPendingPreset(null) }}
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className={`superworker-settings-btn-primary${pending ? ' is-pending' : ''}`}
                  aria-disabled={pending ? true : undefined}
                  aria-busy={pending ? true : undefined}
                  onClick={() => {
                    if (pending) return
                    const chosen = pendingPreset
                    if (chosen === null) return
                    setPendingPreset(null)
                    props.onApply(chosen)
                  }}
                >
                  {t('settings.preset.preview.apply')}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {showDiff && preview === null && adjustments !== null && adjustments.total > 0 ? (
        <section className="superworker-settings-diff-card" id="superworker-settings-adjustments" aria-label={t('settings.preset.adjustments', { count: adjustments.total })}>
          {adjustments.controlled.length > 0 ? (
            <div className="superworker-settings-diff-group">
              <h4 className="superworker-settings-diff-heading">
                {t('settings.preset.diff.title', { preset: basisLabel })}
              </h4>
              {adjustments.controlled.map((item) => {
                const name = settingLabelOf(t, item.key)
                const fromWord = formatPresetValue(t, item.key, item.target)
                const curWord = formatPresetValue(t, item.key, item.current)
                return (
                  <div key={item.key} className="superworker-settings-diff-row" data-diff-key={item.key}>
                    <span className="superworker-settings-diff-name">{name}</span>
                    <span className="superworker-settings-diff-compare">
                      <span>{fromWord}</span>
                      <ArrowRightMark />
                      <strong>{curWord}</strong>
                    </span>
                    <button
                      type="button"
                      className="superworker-settings-revert-btn"
                      aria-label={t('settings.preset.revert.aria', { name, preset: basisLabel })}
                      disabled={disabled || pending}
                      onClick={() => props.onRevertKey?.(item.key, item.target, true)}
                    >
                      <RevertMark />
                      <span>{t('settings.preset.revert')}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          ) : null}

          {adjustments.independent.length > 0 ? (
            <div className="superworker-settings-diff-group">
              <h4 className="superworker-settings-diff-heading">
                {adjustments.controlled.length > 0
                  ? t('settings.preset.other.title')
                  : t('settings.preset.other.only')}
              </h4>
              {adjustments.independent.map((item) => {
                const name = settingLabelOf(t, item.key)
                const curWord = formatEntryValue(t, item.key, item.entry, props.host)
                return (
                  <div key={item.key} className="superworker-settings-diff-row" data-diff-key={item.key}>
                    <span className="superworker-settings-diff-name">{name}</span>
                    <span className="superworker-settings-diff-compare">
                      <span>{t('settings.preset.fixed-value')}</span>
                      <strong>{curWord}</strong>
                    </span>
                    <button
                      type="button"
                      className="superworker-settings-revert-btn"
                      aria-label={t('settings.preset.revert-default.aria', { name })}
                      disabled={disabled || pending}
                      onClick={() => props.onRevertKey?.(item.key, null, false)}
                    >
                      <RevertMark />
                      <span>{t('settings.preset.revert')}</span>
                    </button>
                  </div>
                )
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      <p className="superworker-settings-scope-hint">{t('settings.preset.scope-hint')}</p>
    </div>
  )
}
