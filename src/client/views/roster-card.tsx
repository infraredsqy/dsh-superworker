/**
 * Global model routing roster editor inside Settings (`interop` group).
 * Reads/writes `~/.superworker/roster.json` via `PanelPort`, enforces CJK-fair display width
 * and single-line notes, and fetches `/models` only for the one host the user selects.
 */
import * as React from 'react'
import type { PanelPort } from '../seams/data.ts'
import { useT } from '../seams/locale.ts'
import {
  ROSTER_MAX_ENTRIES,
  ROSTER_MAX_WIDTH,
  rosterDisplayWidth,
  type RosterEntryView,
  type RosterHostModel,
  type RosterReading,
} from '../shared/roster.ts'

const CUSTOM_VALUE = '__custom__'

export interface ModelRosterCardProps {
  readonly port?: PanelPort | undefined
  readonly sessionId: string
  readonly connected: boolean
}

function WidthCounter(props: { readonly text: string; readonly maxWidth: number }): React.ReactElement {
  const width = rosterDisplayWidth(props.text)
  const over = width > props.maxWidth
  return (
    <span className={`superworker-roster-counter${over ? ' is-over' : ''}`}>
      {`${width}/${props.maxWidth}`}
    </span>
  )
}

/**
 * One draft the server seeds, written once for every field of this card that edits a server-held
 * sentence: a re-read that lands mid-edit adopts its value only while the draft still stands at
 * the previous server value — untouched, so it follows the record; mid-sentence, so it keeps the
 * reader's words. `land` is the write-done beat: the server now holds this value, and the draft
 * stands down to it together, so the read-back that follows cannot undo the write it confirms.
 */
function useSeededDraft(serverValue: string): {
  readonly draft: string
  readonly setDraft: React.Dispatch<React.SetStateAction<string>>
  readonly land: (written: string) => void
} {
  const [draft, setDraft] = React.useState(serverValue)
  const serverRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    const previous = serverRef.current
    serverRef.current = serverValue
    setDraft((current) => (previous === null || current.trim() === previous ? serverValue : current))
  }, [serverValue])
  const land = React.useCallback((written: string) => {
    serverRef.current = written
    setDraft(written)
  }, [])
  return { draft, setDraft, land }
}

function RosterEntryRow(props: {
  readonly entry: RosterEntryView
  readonly maxWidth: number
  readonly onlineHosts: ReadonlySet<string>
  readonly busy: boolean
  readonly onSave: (host: string, model: string, note: string) => void
  readonly onRemove: (host: string, model: string) => void
}): React.ReactElement {
  const t = useT()
  const { draft, setDraft } = useSeededDraft(props.entry.note)

  const trimmed = draft.trim()
  const width = rosterDisplayWidth(trimmed)
  const dirty = trimmed !== props.entry.note
  const invalid = trimmed.length === 0 || width > props.maxWidth || /[\r\n]/.test(draft)
  const offline = props.onlineHosts.size > 0 && !props.onlineHosts.has(props.entry.host)

  return (
    <div className="superworker-roster-item">
      <div className="superworker-roster-item-head">
        <span className="superworker-roster-id">{`${props.entry.host} / ${props.entry.model}`}</span>
        {offline ? <span className="superworker-settings-tag">{t('settings.roster.offline')}</span> : null}
        <WidthCounter text={trimmed} maxWidth={props.maxWidth} />
      </div>
      <div className="superworker-roster-item-controls">
        <input
          type="text"
          className="superworker-roster-input"
          aria-label={`${props.entry.host} / ${props.entry.model}`}
          value={draft}
          disabled={props.busy}
          placeholder={t('settings.roster.notePlaceholder')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && dirty && !invalid && !props.busy) {
              props.onSave(props.entry.host, props.entry.model, trimmed)
            }
          }}
        />
        {dirty ? (
          <button
            type="button"
            className="superworker-settings-btn-primary"
            disabled={props.busy || invalid}
            onClick={() => props.onSave(props.entry.host, props.entry.model, trimmed)}
          >
            {t('settings.roster.save')}
          </button>
        ) : null}
        <button
          type="button"
          className="superworker-settings-reset"
          disabled={props.busy}
          onClick={() => props.onRemove(props.entry.host, props.entry.model)}
        >
          {t('settings.roster.remove')}
        </button>
      </div>
    </div>
  )
}

export function ModelRosterCard(props: ModelRosterCardProps): React.ReactElement | null {
  const t = useT()
  const { port, sessionId, connected } = props
  const canUse =
    connected &&
    port !== undefined &&
    typeof port.readRoster === 'function' &&
    typeof port.setRosterEntry === 'function' &&
    typeof port.removeRosterEntry === 'function' &&
    typeof port.setRosterPolicy === 'function'

  const [reading, setReading] = React.useState<RosterReading | null>(null)
  const { draft: policyDraft, setDraft: setPolicyDraft, land: landPolicy } = useSeededDraft(reading?.policy ?? '')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [tick, setTick] = React.useState(0)

  const [hostChoice, setHostChoice] = React.useState('')
  const [customHost, setCustomHost] = React.useState('')
  const [models, setModels] = React.useState<readonly RosterHostModel[]>([])
  const [modelsLoading, setModelsLoading] = React.useState(false)
  const [modelChoice, setModelChoice] = React.useState('')
  const [customModel, setCustomModel] = React.useState('')
  const [noteDraft, setNoteDraft] = React.useState('')

  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  React.useEffect(() => {
    if (!canUse || port?.readRoster === undefined) return undefined
    let live = true
    port.readRoster(sessionId, '').then(
      (next) => {
        if (!live) return
        setError(null)
        setReading(next)
        setHostChoice((prev) => {
          if (prev === CUSTOM_VALUE) return prev
          if (prev !== '' && next.hosts.includes(prev)) return prev
          return next.hosts[0] ?? CUSTOM_VALUE
        })
      },
      (err: unknown) => {
        if (!live) return
        setHostChoice((prev) => (prev === '' ? CUSTOM_VALUE : prev))
        setError(err instanceof Error ? err.message : String(err))
      },
    )
    return () => { live = false }
  }, [canUse, port, sessionId, tick])

  const resolvedHost = hostChoice === CUSTOM_VALUE ? customHost.trim() : hostChoice.trim()
  const hostsKey = reading?.hosts.join('\0') ?? ''

  React.useEffect(() => {
    if (!canUse || port?.readRosterModels === undefined) return undefined
    if (resolvedHost === '' || reading === null || !reading.hosts.includes(resolvedHost)) {
      setModels([])
      setModelsLoading(false)
      return undefined
    }
    let live = true
    setModels([])
    setModelsLoading(true)
    port.readRosterModels(sessionId, '', resolvedHost).then(
      (res) => {
        if (!live) return
        setModelsLoading(false)
        const list = res.supported ? res.models : []
        setModels(list)
        setModelChoice((prev) => {
          if (prev === CUSTOM_VALUE) return prev
          if (list.some((m) => m.id === prev)) return prev
          return list[0]?.id ?? CUSTOM_VALUE
        })
      },
      () => {
        if (!live) return
        setModelsLoading(false)
        setModels([])
        setModelChoice(CUSTOM_VALUE)
      },
    )
    return () => { live = false }
  }, [canUse, port, sessionId, resolvedHost, hostsKey])

  if (!canUse) return null

  const maxEntries = reading?.maxEntries ?? ROSTER_MAX_ENTRIES
  const maxWidth = reading?.maxWidth ?? ROSTER_MAX_WIDTH
  const entries = reading?.entries ?? []
  const hosts = reading?.hosts ?? []
  const onlineHosts = new Set(hosts)
  const resolvedModel = modelChoice === CUSTOM_VALUE || models.length === 0 ? customModel.trim() : modelChoice.trim()

  const runAction = (work: () => Promise<{ ok: boolean; detail?: string }>, onDone?: () => void): void => {
    setBusy(true)
    setError(null)
    work().then(
      (outcome) => {
        if (!mountedRef.current) return
        setBusy(false)
        if (!outcome.ok) {
          setError(outcome.detail ?? t('settings.roster.saveFailed'))
          return
        }
        onDone?.()
        setTick((n) => n + 1)
      },
      (err: unknown) => {
        if (!mountedRef.current) return
        setBusy(false)
        setError(err instanceof Error ? err.message : String(err))
      },
    )
  }

  const trimmedPolicy = policyDraft.trim()
  const policyWidth = rosterDisplayWidth(trimmedPolicy)
  const policyDirty = reading !== null && trimmedPolicy !== reading.policy
  const policyInvalid = policyWidth > maxWidth || /[\r\n]/.test(policyDraft)

  const trimmedNote = noteDraft.trim()
  const noteWidth = rosterDisplayWidth(trimmedNote)
  const existingMatch = entries.some((entry) => entry.host === resolvedHost && entry.model === resolvedModel)
  const atLimit = !existingMatch && entries.length >= maxEntries
  const addInvalid =
    resolvedHost.length === 0 ||
    resolvedModel.length === 0 ||
    trimmedNote.length === 0 ||
    noteWidth > maxWidth ||
    /[\r\n]/.test(noteDraft) ||
    atLimit

  const submitAdd = (): void => {
    if (busy || addInvalid || port?.setRosterEntry === undefined) return
    runAction(
      () => port.setRosterEntry!(sessionId, '', resolvedHost, resolvedModel, trimmedNote),
      () => setNoteDraft(''),
    )
  }

  return (
    <div className="superworker-roster-body">
      <div className="superworker-roster-block">
        <div className="superworker-roster-item-head">
          <span className="superworker-settings-sub-label">{t('settings.roster.policy.label')}</span>
          <WidthCounter text={trimmedPolicy} maxWidth={maxWidth} />
        </div>
        <div className="superworker-roster-item-controls">
          <input
            type="text"
            className="superworker-roster-input"
            aria-label={t('settings.roster.policy.label')}
            value={policyDraft}
            disabled={busy}
            placeholder={t('settings.roster.policy.placeholder')}
            onChange={(event) => setPolicyDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && policyDirty && !policyInvalid && !busy && port?.setRosterPolicy !== undefined) {
                runAction(() => port.setRosterPolicy!(sessionId, '', trimmedPolicy), () => {
                  landPolicy(trimmedPolicy)
                })
              }
            }}
          />
          {policyDirty ? (
            <button
              type="button"
              className="superworker-settings-btn-primary"
              disabled={busy || policyInvalid}
              onClick={() => runAction(() => port!.setRosterPolicy!(sessionId, '', trimmedPolicy), () => {
                landPolicy(trimmedPolicy)
              })}
            >
              {t('settings.roster.save')}
            </button>
          ) : null}
          {reading !== null && reading.policy.length > 0 ? (
            <button
              type="button"
              className="superworker-settings-reset"
              disabled={busy}
              onClick={() => runAction(() => port!.setRosterPolicy!(sessionId, '', ''), () => {
                landPolicy('')
              })}
            >
              {t('settings.roster.clear')}
            </button>
          ) : null}
        </div>
      </div>

      <div className="superworker-roster-block">
        <div className="superworker-roster-item-head">
          <span className="superworker-settings-sub-label">
            {t('settings.roster.entries.label', { count: entries.length, max: maxEntries })}
          </span>
        </div>
        {entries.length === 0 ? (
          <p className="superworker-settings-msg">{t('settings.roster.empty')}</p>
        ) : (
          entries.map((entry) => (
            <RosterEntryRow
              key={`${entry.host}\0${entry.model}`}
              entry={entry}
              maxWidth={maxWidth}
              onlineHosts={onlineHosts}
              busy={busy}
              onSave={(host, model, note) => runAction(() => port!.setRosterEntry!(sessionId, '', host, model, note))}
              onRemove={(host, model) => runAction(() => port!.removeRosterEntry!(sessionId, '', host, model))}
            />
          ))
        )}
      </div>

      <div className="superworker-roster-block">
        <div className="superworker-roster-item-head">
          <span className="superworker-settings-sub-label">{t('settings.roster.add.label')}</span>
          <WidthCounter text={trimmedNote} maxWidth={maxWidth} />
        </div>
        <div className="superworker-roster-add-grid">
          <span className="superworker-settings-pick">
            <select
              aria-label={t('settings.roster.hostLabel')}
              value={hostChoice}
              disabled={busy}
              onChange={(event) => {
                setHostChoice(event.target.value)
                setModels([])
                setModelChoice('')
                setCustomModel('')
              }}
            >
              {hosts.map((h) => (
                <option key={h} value={h}>{h}</option>
              ))}
              <option value={CUSTOM_VALUE}>{t('settings.roster.customOption')}</option>
            </select>
          </span>
          {hostChoice === CUSTOM_VALUE ? (
            <input
              type="text"
              className="superworker-roster-input"
              aria-label={t('settings.roster.hostPlaceholder')}
              value={customHost}
              disabled={busy}
              placeholder={t('settings.roster.hostPlaceholder')}
              onChange={(event) => setCustomHost(event.target.value)}
            />
          ) : null}

          {models.length > 0 ? (
            <span className="superworker-settings-pick">
              <select
                aria-label={t('settings.roster.modelLabel')}
                value={modelChoice}
                disabled={busy || modelsLoading}
                onChange={(event) => setModelChoice(event.target.value)}
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.label === m.id ? m.id : `${m.label} (${m.id})`}</option>
                ))}
                <option value={CUSTOM_VALUE}>{t('settings.roster.customOption')}</option>
              </select>
            </span>
          ) : null}
          {models.length === 0 || modelChoice === CUSTOM_VALUE ? (
            <input
              type="text"
              className="superworker-roster-input"
              aria-label={t('settings.roster.modelPlaceholder')}
              value={customModel}
              disabled={busy}
              placeholder={modelsLoading ? t('settings.roster.loadingModels') : t('settings.roster.modelPlaceholder')}
              onChange={(event) => setCustomModel(event.target.value)}
            />
          ) : null}
        </div>
        <div className="superworker-roster-item-controls">
          <input
            type="text"
            className="superworker-roster-input"
            aria-label={t('settings.roster.noteLabel')}
            value={noteDraft}
            disabled={busy}
            placeholder={t('settings.roster.notePlaceholder')}
            onChange={(event) => setNoteDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !addInvalid && !busy) submitAdd()
            }}
          />
          <button
            type="button"
            className="superworker-settings-btn-primary"
            disabled={busy || addInvalid}
            onClick={submitAdd}
          >
            {existingMatch ? t('settings.roster.replace') : t('settings.roster.add')}
          </button>
        </div>
        {atLimit ? <p className="superworker-settings-msg">{t('settings.roster.limitReached', { max: maxEntries })}</p> : null}
      </div>

      {error !== null ? <p className="superworker-settings-msg superworker-roster-error" role="alert">{error}</p> : null}
    </div>
  )
}
