/**
 * Shared configuration form primitives used by both the settings pane (`config.tsx`) and the
 * map's right-side node inspector (`node-inspector.tsx`).
 *
 * Keeping row rendering, plugin routing controls, event chips, and read-only gating in one place
 * prevents the two surfaces from drifting visually or behaviorally.
 */
import * as React from 'react'
import type { ConfigEntry } from '../../host/project-config.ts'
import type { PluginEventRecord } from '../../host/contract.ts'
import type { ModelRoute } from '../../host/model-catalog.ts'
import {
  configText,
  localizedConfigOption,
  modelHostOf,
  overriddenOn,
  pickState,
  PLAIN_NUM_KEYS,
  pluginEventsFor,
  routeGroupsOf,
  routeOfHost,
  rowStatedOn,
  routeState,
  routesOfferableFor,
  rowCapabilityNote,
  rowWords,
  withRouteOfHost,
  type ConfigPage,
  type ConfigPluginPair,
  type ConfigRow,
  type ConfigScope,
} from './config-rows.ts'
import { useT } from '../seams/locale.ts'
import type { PanelHost } from '../views/notice.tsx'
import { FaultGlyph } from './marks.tsx'
import { ChevronMark, CollapseCard, CommitNumberInput, CountModeInput, wholeCountCommit } from './widgets.tsx'

/**
 * One write's road: a value onto the scope's layer, or `null` to take the entry off it.
 * The optional third argument names the host for a host-keyed `model` / `*_model` unset.
 */
export type Write = (key: string, value: string | null, host?: string) => void

export function configLockPrefix(scope: ConfigScope, target: string | null): string {
  if (scope === 'line') return `line:${target ?? ''}:`
  if (scope === 'node') return `node:${target ?? ''}:`
  return 'project:'
}

export function configLockKey(scope: ConfigScope, target: string | null, key: string): string {
  return `${configLockPrefix(scope, target)}${key}`
}

/**
 * What every row of one page's run shares: the reading, its marker, and the write road.
 */
export interface RowWiring {
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined
  readonly routes: readonly ModelRoute[]
  readonly host: PanelHost
  readonly revision: number
  readonly scope: ConfigScope
  readonly line: string | null
  readonly pendingKeys: ReadonlySet<string>
  readonly write: Write
  readonly pluginEvents: readonly PluginEventRecord[]
  readonly dismissingEvents: ReadonlySet<string>
  readonly onDismissPluginEvent: (cycle: string, plugin: string) => void
  readonly idPrefix?: string | undefined
  readonly readOnly?: boolean | undefined
}

export function Rows(props: {
  readonly rows: readonly ConfigRow[]
  readonly wiring: RowWiring
  readonly dimmedOf?: (row: ConfigRow) => boolean
  readonly hiddenOf?: ((row: ConfigRow) => boolean) | undefined
}): React.ReactElement {
  const idPrefix = props.wiring.idPrefix ?? 'cfg-note'
  return (
    <React.Fragment>
      {props.rows.map((row) => props.hiddenOf?.(row) === true ? null : (
        <Row
          key={row.key}
          row={row}
          entry={props.wiring.entries[row.key]}
          entries={props.wiring.entries}
          globalEntry={props.wiring.globalEntries?.[row.key]}
          routes={props.wiring.routes}
          host={props.wiring.host}
          revision={props.wiring.revision}
          idPrefix={idPrefix}
          scope={props.wiring.scope}
          dimmed={props.dimmedOf?.(row)}
          readOnly={props.wiring.readOnly === true}
          pending={props.wiring.pendingKeys.has(row.key)}
          write={props.wiring.write}
        />
      ))}
    </React.Fragment>
  )
}

export function Section(props: {
  readonly block: string
  readonly title: string
  readonly rows: readonly ConfigRow[]
  readonly wiring: RowWiring
}): React.ReactElement {
  return (
    <section className="superworker-cfgsec" data-block={props.block}>
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">{props.title}</h2>
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgrows">
        <Rows rows={props.rows} wiring={props.wiring} />
      </div>
    </section>
  )
}

export function countOverriddenKeys(
  keys: readonly string[],
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  globalEntries?: Readonly<Record<string, ConfigEntry>> | undefined,
): number {
  let count = 0
  for (const key of keys) {
    if (overriddenOn(entries[key], scope, globalEntries?.[key])) count += 1
  }
  return count
}

export function ModuleCard(props: {
  readonly block: string
  readonly title: string
  readonly desc: string
  readonly canExpand: boolean
  readonly overrideCount?: number | undefined
  /** What the fold press does when its meaning the `aria-expanded` cannot tell apart. */
  readonly chevronDescription?: string | undefined
  readonly rightControl?: React.ReactNode
  readonly openControl?: { readonly open: boolean; readonly onToggle: () => void } | undefined
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  return (
    <CollapseCard
      cardClass="superworker-cfgmod"
      headClass="superworker-cfgmod-head"
      chevronClass="superworker-cfgmod-chevbtn"
      bodyClass="superworker-cfgmod-body"
      chevronFace={() => <ChevronMark className="superworker-cfgmod-chevron" />}
      chevronLabel={props.title}
      chevronDescription={props.chevronDescription}
      canExpand={props.canExpand}
      hasBody={props.children !== undefined}
      openControl={props.openControl}
      lockedClass=" is-collapsed-locked"
      cardData={{ 'data-block': props.block }}
      title={(
        <div className="superworker-cfgmod-title">
          <span className="superworker-cfgadvname">{props.title}</span>
          <span className="superworker-cfgadvcaption">{props.desc}</span>
        </div>
      )}
      right={(
        <div className="superworker-cfgmod-end">
          {props.overrideCount !== undefined && props.overrideCount > 0 ? (
            <span className="superworker-cfgmod-override-pill">
              {t('config.section.line.overridden', { count: String(props.overrideCount) })}
            </span>
          ) : null}
          {props.rightControl}
        </div>
      )}
    >
      {props.children}
    </CollapseCard>
  )
}

function PluginEventChip(props: {
  readonly event: PluginEventRecord
  readonly showCycle: boolean
  readonly dismissing: boolean
  readonly onDismiss: (cycle: string, plugin: string) => void
}): React.ReactElement {
  const t = useT()
  const { event } = props
  const action = t(event.kind === 'fallback' ? 'config.plugin-event.fallback' : 'config.plugin-event.skipped')
  const route = event.kind === 'fallback' && event.actualHost !== undefined
    ? `${event.targetHost} → ${event.actualHost}`
    : event.targetHost
  return (
    <span className="superworker-cfgmod-event" data-kind={event.kind} data-plugin={event.plugin} data-cycle={event.cycle}>
      <span className="superworker-cfgmod-event-action">{action}</span>
      <span className="superworker-cfgmod-event-host">{route}</span>
      {event.count > 1 ? <span className="superworker-cfgmod-event-count">{`×${String(event.count)}`}</span> : null}
      {props.showCycle ? <span className="superworker-cfgmod-event-cycle">{event.cycle}</span> : null}
      <button
        type="button"
        className="superworker-cfgmod-event-dismiss"
        aria-label={t('config.plugin-event.dismiss')}
        title={t('config.plugin-event.dismiss')}
        aria-disabled={props.dismissing ? true : undefined}
        aria-busy={props.dismissing ? true : undefined}
        onClick={() => {
          if (props.dismissing) return
          props.onDismiss(event.cycle, event.plugin)
        }}
      >
        ×
      </button>
    </span>
  )
}

function PluginPairRows(props: {
  readonly pair: ConfigPluginPair
  readonly wiring: RowWiring
  /**
   * The 「只看自定义」 verdict for one pair: `peeked` shows the pair whole, the filter shows the
   * custom rows plus the switch whenever a custom child would otherwise hang without its parent.
   */
  readonly focusPair?: {
    readonly peeked: boolean
    readonly isCustom: (row: ConfigRow) => boolean
  } | undefined
}): React.ReactElement | null {
  const { pluginId, switchRow, limitRow, extraRows } = props.pair
  const switchEntry = props.wiring.entries[switchRow.key]
  const subRows: ConfigRow[] = switchEntry?.value === 'on'
    ? [
      ...(limitRow === null ? [] : [limitRow]),
      ...(extraRows ?? []),
    ]
    : []
  const events = pluginId === undefined || props.wiring.scope === 'node'
    ? []
    : pluginEventsFor(props.wiring.pluginEvents, pluginId, props.wiring.scope, props.wiring.line)
  const focusPair = props.focusPair
  const filtering = focusPair !== undefined && !focusPair.peeked
  const visibleSub = filtering ? subRows.filter((row) => focusPair.isCustom(row)) : subRows
  const switchVisible = !filtering || focusPair.isCustom(switchRow) || visibleSub.length > 0
  if (!switchVisible && visibleSub.length === 0) return null
  return (
    <div className="superworker-cfgmod-pair">
      {switchVisible ? <Rows rows={[switchRow]} wiring={props.wiring} /> : null}
      {events.length > 0 ? (
        <div className="superworker-cfgmod-events">
          {events.map((event) => (
            <PluginEventChip
              key={`${event.cycle}:${event.plugin}`}
              event={event}
              showCycle={props.wiring.scope === 'project'}
              dismissing={props.wiring.dismissingEvents.has(`${event.cycle}\0${event.plugin}`)}
              onDismiss={props.wiring.onDismissPluginEvent}
            />
          ))}
        </div>
      ) : null}
      {visibleSub.length > 0 ? (
        <div className="superworker-cfgmod-inline-sub">
          <Rows rows={visibleSub} wiring={props.wiring} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * The node filter's hold on the module cards: which cards the reader peeked open while
 * 「只看自定义」 stands, and the flip that opens or re-closes one. Only the node inspector hands
 * this in; the settings page leaves it absent and keeps the cards' own folds.
 */
export interface ModulesFocus {
  readonly peeks: ReadonlySet<string>
  readonly onPeek: (block: string) => void
}

export function ModulesSection(props: {
  readonly page: ConfigPage
  readonly wiring: RowWiring
  readonly focus?: ModulesFocus | undefined
}): React.ReactElement | null {
  const t = useT()
  const { modules } = props.page
  const { entries, scope, globalEntries, pendingKeys, write, host } = props.wiring
  const readOnly = props.wiring.readOnly === true
  const focus = props.focus
  const filtering = focus !== undefined
  /* The filter's one verdict per drawn row: a value on the page's own layer. A row a closed gate
   * holds out (the kit's knobs while the kit reads off) draws nowhere, so it counts nowhere. */
  const isCustom = (row: ConfigRow): boolean => row.gate === undefined && rowStatedOn(row, entries, scope, host)
  const kitBodyRows = [
    ...modules.kitKnobs,
    ...modules.kitPlugins.flatMap((pair) => [
      pair.switchRow,
      ...(pair.limitRow ? [pair.limitRow] : []),
      ...(pair.extraRows ?? []),
    ]),
  ]
  const reviewBodyRows = [
    ...modules.reviewRows,
    ...(modules.acceptance
      ? [
        modules.acceptance.switchRow,
        ...(modules.acceptance.limitRow ? [modules.acceptance.limitRow] : []),
        ...(modules.acceptance.extraRows ?? []),
      ]
      : []),
  ]
  /* A card the filter opens on its own (it holds a custom row) shows the custom rows; a peeked
   * card shows every row, so the inherited fields stay reachable. The card's own head control
   * flips the peek; the fold the reader left underneath is untouched until the filter exits. */
  const cardControl = (block: string, bodyRows: readonly ConfigRow[]): { open: boolean; onToggle: () => void } | undefined =>
    filtering && focus !== undefined
      ? { open: focus.peeks.has(block) || bodyRows.some(isCustom), onToggle: () => focus.onPeek(block) }
      : undefined
  /* Under the filter a card holding custom rows is open while showing only those rows — its press
   * expands to the whole card; once peeked, the same press folds the inherited rows back. The
   * words ride the peek, the one fact `aria-expanded` cannot tell apart. */
  const cardDescription = (block: string, bodyRows: readonly ConfigRow[]): string | undefined =>
    filtering && focus !== undefined && bodyRows.some(isCustom)
      ? t(focus.peeks.has(block) ? 'config.node.focus.group.close' : 'config.node.focus.group.open')
      : undefined
  const hiddenInCard = (block: string) =>
    filtering && focus !== undefined && !focus.peeks.has(block) ? (row: ConfigRow): boolean => !isCustom(row) : undefined
  const pairFocus = (block: string) =>
    filtering && focus !== undefined ? { peeked: focus.peeks.has(block), isCustom } : undefined
  const hasKit = modules.kitSwitch !== null || modules.kitKnobs.length > 0 || modules.kitPlugins.length > 0
  const hasReview = modules.reviewRows.length > 0 || modules.acceptance !== null
  const hasGeneral = modules.generalRows.length > 0
  if (!hasKit && !hasReview && !hasGeneral) return null

  const kitSwitch = modules.kitSwitch
  const kitEntry = kitSwitch === null ? undefined : entries[kitSwitch.key]
  const kitOn = kitEntry === undefined || kitEntry.value === 'on'
  const kitOverridden = kitSwitch !== null && overriddenOn(kitEntry, scope, globalEntries?.[kitSwitch.key])
  const kitBodyCount = modules.kitKnobs.length + modules.kitPlugins.length

  const kitKeys = [
    ...(kitSwitch ? [kitSwitch.key] : []),
    ...modules.kitKnobs.map((row) => row.key),
    ...modules.kitPlugins.flatMap((pair) => [
      pair.switchRow.key,
      ...(pair.limitRow ? [pair.limitRow.key] : []),
      ...(pair.extraRows ?? []).map((row) => row.key),
    ]),
  ]
  const kitOverrideCount = scope !== 'project'
    ? countOverriddenKeys(kitKeys, entries, scope, globalEntries)
    : 0

  const reviewKeys = [
    ...modules.reviewRows.map((row) => row.key),
    ...(modules.acceptance
      ? (modules.acceptance.limitRow ? [modules.acceptance.switchRow.key, modules.acceptance.limitRow.key] : [modules.acceptance.switchRow.key])
      : []),
  ]
  const reviewOverrideCount = scope !== 'project'
    ? countOverriddenKeys(reviewKeys, entries, scope, globalEntries)
    : 0
  const roundsZero = entries['node_review_rounds']?.value === '0'
  const noteIdPrefix = props.wiring.idPrefix ?? 'cfg-note'

  return (
    <section className="superworker-cfgsec" data-block="modules">
      <header className="superworker-cfgsechead">
        <h2 className="superworker-cfgsecname">
          {t(scope === 'line' ? 'config.section.line.modules' : 'config.section.modules')}
        </h2>
        <span className="superworker-cfgserule" aria-hidden="true" />
      </header>
      <div className="superworker-cfgmods">
        {hasKit ? (
          <ModuleCard
            block="kit"
            title={t('config.section.kit')}
            desc={t('config.section.kit.desc')}
            canExpand={kitOn && kitBodyCount > 0}
            overrideCount={kitOverrideCount}
            openControl={cardControl('kit', kitBodyRows)}
            chevronDescription={cardDescription('kit', kitBodyRows)}
            rightControl={kitSwitch === null ? undefined : (
              <div className="superworker-cfgmod-kitctrl">
                {kitOverridden && !readOnly ? (
                  <OverrideReset
                    rowKey={kitSwitch.key}
                    pending={pendingKeys.has(kitSwitch.key)}
                    write={write}
                    scope={scope}
                  />
                ) : null}
                {readOnly ? (
                  <fieldset className="superworker-cfggate" disabled>
                    <Toggle
                      row={kitSwitch}
                      entry={kitEntry}
                      noteId={`${noteIdPrefix}-${kitSwitch.key}`}
                      pending={false}
                      write={write}
                    />
                  </fieldset>
                ) : (
                  <Toggle
                    row={kitSwitch}
                    entry={kitEntry}
                    noteId={`${noteIdPrefix}-${kitSwitch.key}`}
                    pending={pendingKeys.has(kitSwitch.key)}
                    write={write}
                  />
                )}
              </div>
            )}
          >
            {modules.kitKnobs.length > 0 ? (
              <div className="superworker-cfgrows">
                <Rows rows={modules.kitKnobs} wiring={props.wiring} hiddenOf={hiddenInCard('kit')} />
              </div>
            ) : null}
            {modules.kitPlugins.map((pair) => (
              <PluginPairRows
                key={pair.switchRow.key}
                pair={pair}
                wiring={props.wiring}
                focusPair={pairFocus('kit')}
              />
            ))}
          </ModuleCard>
        ) : null}

        {hasReview ? (
          <ModuleCard
            block="review"
            title={t('config.section.node-review')}
            desc={t('config.section.node-review.desc')}
            canExpand
            overrideCount={reviewOverrideCount}
            openControl={cardControl('review', reviewBodyRows)}
            chevronDescription={cardDescription('review', reviewBodyRows)}
          >
            {modules.reviewRows.length > 0 ? (
              <div className="superworker-cfgrows">
                <Rows
                  rows={modules.reviewRows}
                  wiring={props.wiring}
                  hiddenOf={hiddenInCard('review')}
                  dimmedOf={(row) => row.key === 'on_review_limit' && roundsZero}
                />
              </div>
            ) : null}
            {modules.acceptance === null ? null : (
              <PluginPairRows pair={modules.acceptance} wiring={props.wiring} focusPair={pairFocus('review')} />
            )}
          </ModuleCard>
        ) : null}

        {hasGeneral ? (
          <ModuleCard
            block="general"
            title={t('config.section.general')}
            desc={t('config.section.general.desc')}
            canExpand
            openControl={cardControl('general', modules.generalRows)}
            chevronDescription={cardDescription('general', modules.generalRows)}
          >
            <div className="superworker-cfgrows">
              <Rows rows={modules.generalRows} wiring={props.wiring} hiddenOf={hiddenInCard('general')} />
            </div>
          </ModuleCard>
        ) : null}
      </div>
    </section>
  )
}

/**
 * The one override-reset press, shared by every drawing that offers it: it stands only while the
 * row's value lives on the page's own layer, stays busy while that row's write settles, and takes
 * the entry off that layer — for a host-keyed `model` row, that host's entry alone.
 */
function OverrideReset(props: {
  readonly rowKey: string
  readonly modelHost?: string | undefined
  readonly pending: boolean
  readonly write: Write
  readonly scope: ConfigScope
}): React.ReactElement {
  const t = useT()
  return (
    <button
      type="button"
      className="superworker-cfgreset"
      aria-disabled={props.pending ? true : undefined}
      aria-busy={props.pending ? true : undefined}
      onClick={() => props.write(props.rowKey, null, props.modelHost)}
    >
      {t(props.scope === 'project' ? 'config.action.reset' : 'config.action.inherit')}
    </button>
  )
}

function Row(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly entries: Readonly<Record<string, ConfigEntry>>
  readonly globalEntry?: ConfigEntry | undefined
  readonly routes: readonly ModelRoute[]
  readonly host: PanelHost
  readonly revision: number
  readonly idPrefix: string
  readonly scope: ConfigScope
  readonly dimmed?: boolean | undefined
  readonly readOnly: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const { row, entry, scope, readOnly } = props
  const localHost = props.host
  const noteId = `${props.idPrefix}-${row.key}`
  const words = rowWords(t, row, localHost)
  const capabilityNote = rowCapabilityNote(row.key, localHost)
  const modelHost = row.kind === 'model' ? modelHostOf(props.entries, scope, localHost, row.key) : localHost
  const overridden = rowStatedOn(row, props.entries, scope, localHost, props.globalEntry)
  const gate = row.gate
  const disabled = readOnly || gate !== undefined || props.dimmed === true
  const nameClass = overridden ? ' is-override' : ''
  const pending = readOnly ? false : props.pending
  const offerRoutes = row.kind === 'model' && routesOfferableFor(modelHost, localHost) && props.routes.length > 0
  const write: Write = readOnly ? () => undefined : props.write
  const control = (
    <React.Fragment>
      {row.kind === 'pick'
        ? <Pick row={row} entry={entry} noteId={noteId} pending={pending} write={write} />
        : row.kind === 'num'
          ? <NumberBox row={row} entry={entry} noteId={noteId} revision={props.revision} scope={scope} overridden={overridden} pending={pending} write={write} />
          : row.kind === 'toggle'
            ? <Toggle row={row} entry={entry} noteId={noteId} pending={pending} write={write} />
            : offerRoutes
              ? <ModelPick row={row} entry={entry} host={modelHost} localHost={localHost} routes={props.routes} noteId={noteId} scope={scope} overridden={overridden} pending={pending} write={write} />
              : row.kind === 'model'
                ? <ModelText row={row} entry={entry} host={modelHost} localHost={localHost} noteId={noteId} overridden={overridden} pending={pending} write={write} />
                : <TextBox row={row} entry={entry} noteId={noteId} revision={props.revision} overridden={overridden} pending={pending} write={write} />}
    </React.Fragment>
  )
  return (
    <div
      className={`superworker-cfgrow${disabled ? ' is-gated' : ''}${pending ? ' is-pending' : ''}`}
      data-key={row.key}
      data-override={overridden ? '' : undefined}
      /* A row whose control is a field of its own (a route, a host name, a counted mode) — the
       * map's narrow inspector stacks this row's name over a full-width control; the settings
       * page reads the attribute not at all and keeps its two-column row. */
      data-wide={row.kind === 'model' || row.kind === 'text' || row.modeCount === true ? '' : undefined}
      aria-busy={pending ? true : undefined}
    >
      <div className="superworker-cfgrowname">
        <span className="superworker-cfgrowlabel">
          <span className={`superworker-setlabel${nameClass}`} title={row.name === null ? undefined : row.key}>{words.name}</span>
          {gate === undefined ? null : <span className="superworker-cfgrownote">{t('config.dep.hint', { knob: gate.knob })}</span>}
        </span>
        <span className="superworker-setcaption" id={noteId}>{words.caption}</span>
        {capabilityNote === undefined ? null : (
          <span className="superworker-cfgrowhint" data-capability-note={row.key}>
            <FaultGlyph stroke={1.3} size={12} />
            <span>{t(capabilityNote)}</span>
          </span>
        )}
      </div>
      <div className="superworker-cfgrowvalue">
        {overridden && !readOnly ? (
          <OverrideReset
            rowKey={row.key}
            modelHost={row.kind === 'model' ? modelHost : undefined}
            pending={pending}
            write={write}
            scope={scope}
          />
        ) : null}
        {!disabled ? control : <fieldset className="superworker-cfggate" disabled>{control}</fieldset>}
      </div>
    </div>
  )
}

function Pick(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const pick = pickState(props.entry, props.row.options ?? [])
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        aria-disabled={props.pending ? true : undefined}
        aria-busy={props.pending ? true : undefined}
        value={pick.value}
        onChange={(event) => {
          if (props.pending) return
          if (event.target.value === pick.value) return
          props.write(props.row.key, event.target.value)
        }}
      >
        {pick.value === '' ? <option value="" hidden /> : null}
        {(props.row.options ?? []).map((option) => (
          <option key={option} value={option}>{localizedConfigOption(t, props.row.key, option)}</option>
        ))}
        {pick.extra === null ? null : <option value={pick.extra}>{pick.extra}</option>}
      </select>
    </span>
  )
}

function ModelPick(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly host: string
  readonly localHost: PanelHost
  readonly routes: readonly ModelRoute[]
  readonly noteId: string
  readonly scope: ConfigScope
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = routeState(props.entry, props.routes, props.host, props.localHost)
  const groups = routeGroupsOf(props.routes)
  const emptyWord = props.scope === 'node'
    ? 'config.node.model.inherit'
    : props.scope === 'line'
      ? 'config.model.inherit'
      : 'config.model.host-default'
  return (
    <span className="superworker-pick">
      <select
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        aria-disabled={props.pending ? true : undefined}
        aria-busy={props.pending ? true : undefined}
        value={held.value}
        onChange={(event) => {
          if (props.pending) return
          const next = event.target.value
          if (next === '') {
            if (props.overridden) props.write(props.row.key, null, props.host)
            return
          }
          if (next === held.value) return
          props.write(props.row.key, withRouteOfHost(props.host, next))
        }}
      >
        <option value="">{t(emptyWord)}</option>
        {held.extra === null ? null : <option value={held.extra}>{held.extra}</option>}
        {groups.map((group) => (
          <optgroup key={group.provider} label={group.name}>
            {group.models.map((model) => (
              <option key={model.value} value={model.value}>{model.name}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </span>
  )
}

function ModelText(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly host: string
  readonly localHost: PanelHost
  readonly noteId: string
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = routeOfHost(props.entry, props.host, props.localHost)
  const [draft, setDraft] = React.useState<string | null>(null)
  React.useEffect(() => setDraft(null), [held])
  const value = draft ?? held
  const commit = (): void => {
    if (props.pending) return
    if (draft === null) return
    setDraft(null)
    if (draft === held) return
    props.write(
      props.row.key,
      draft.length === 0 ? null : withRouteOfHost(props.host, draft),
      draft.length === 0 ? props.host : undefined,
    )
  }
  return (
    <span className="superworker-pick">
      <input
        type="text"
        className="superworker-textbox"
        aria-label={rowWords(t, props.row).name}
        aria-describedby={props.noteId}
        aria-disabled={props.pending ? true : undefined}
        aria-busy={props.pending ? true : undefined}
        value={value}
        placeholder={props.host}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </span>
  )
}

function NumberBox(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly revision: number
  readonly scope: ConfigScope
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = configText(props.entry)
  const numeric = held.length > 0 && Number.isFinite(Number(held))
  const floor = props.row.min ?? 1
  if (props.row.modeCount === true) {
    return (
      <CountModeInput
        held={held}
        floor={floor}
        fixedWord={t(props.row.fixedWord ?? 'config.count.fixed')}
        lineInherit={props.scope !== 'project'}
        label={rowWords(t, props.row).name}
        describedBy={props.noteId}
        revision={props.revision}
        pending={props.pending}
        write={(value) => {
          if (value === null) {
            if (props.overridden) props.write(props.row.key, null)
            return
          }
          props.write(props.row.key, value)
        }}
      />
    )
  }
  const inherits = props.scope !== 'project' && props.row.plug !== undefined
  return (
    <CommitNumberInput
      held={held}
      unset={!numeric}
      min={floor}
      stepper={!PLAIN_NUM_KEYS.includes(props.row.key)}
      placeholder={inherits ? t('config.threshold.inherit') : undefined}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      pending={props.pending}
      onCommit={(typed) => {
        if (props.pending) return true
        return wholeCountCommit({
          typed,
          held,
          floor,
          empty: () => {
            if (!props.overridden) return false
            props.write(props.row.key, null)
            return true
          },
          write: (value) => props.write(props.row.key, value),
        })
      }}
    />
  )
}

function TextBox(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly revision: number
  readonly overridden: boolean
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const held = configText(props.entry)
  const unset = held.length === 0 || held === '-'
  return (
    <CommitNumberInput
      type="text"
      spellCheck={false}
      className="superworker-cfgtext"
      held={unset ? '' : held}
      unset={unset}
      label={rowWords(t, props.row).name}
      describedBy={props.noteId}
      revision={props.revision}
      pending={props.pending}
      onCommit={(typed) => {
        if (props.pending) return true
        if (typed.length === 0) {
          if (unset || !props.overridden) return false
          props.write(props.row.key, null)
          return true
        }
        if (typed === held) return true
        props.write(props.row.key, typed)
        return true
      }}
    />
  )
}

export function Toggle(props: {
  readonly row: ConfigRow
  readonly entry: ConfigEntry | undefined
  readonly noteId: string
  readonly pending: boolean
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const on = configText(props.entry) === 'on'
  return (
    <button
      type="button"
      className="superworker-cfgswitch"
      role="switch"
      aria-checked={on}
      aria-label={rowWords(t, props.row).name}
      aria-describedby={props.noteId}
      aria-disabled={props.pending ? true : undefined}
      aria-busy={props.pending ? true : undefined}
      onClick={() => {
        if (props.pending) return
        props.write(props.row.key, on ? 'off' : 'on')
      }}
    >
      <span className="superworker-cfgswthumb" />
    </button>
  )
}
