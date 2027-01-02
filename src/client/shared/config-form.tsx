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
import type { NodeBucket } from '../../model/index.ts'
import {
  CONFIG_GROUP_NAMES,
  configText,
  emptyWordOf,
  localizedConfigOption,
  modelHostOf,
  type ConfigGroupId,
  overriddenOn,
  pairRowsOf,
  pickState,
  PLAIN_NUM_KEYS,
  pluginEventsFor,
  rowMatchesSearch,
  rowSearchText,
  routeOfHost,
  rowStatedOn,
  routesOfferableFor,
  sourceOfHost,
  rowCapabilityNote,
  rowWords,
  withRouteOfHost,
  type ConfigPage,
  type ConfigPluginPair,
  type ConfigRow,
  type ConfigScope,
} from './config-rows.ts'
import { effectiveProjectPresetValue } from './config-rows/preset.ts'
import { PRESET_CONTROLLED_KEYS, PRESET_TARGETS, type PresetName } from './preset-state.ts'
import type { WordKey } from '../locales/index.ts'
import { useT } from '../seams/locale.ts'
import type { PanelHost } from '../views/notice.tsx'
import { FaultGlyph } from './marks.tsx'
import { ModelPicker } from './model-picker.tsx'
import { ChevronMark, CollapseCard, CommitNumberInput, CountModeInput, wholeCountCommit } from './widgets.tsx'

/**
 * One write's road: a value onto the scope's layer, or `null` to take the entry off it.
 * The optional third argument names the host for a host-keyed `model` / `*_model` unset.
 */
export type Write = (key: string, value: string | null, host?: string) => void

/** A field write that did not land: the typed value stays in the row with discard / retry beside it. */
export interface RowFailure {
  readonly value: string | null
  readonly retry: () => void
  readonly discard: () => void
}

export function configLockPrefix(scope: ConfigScope, target: string | null): string {
  if (scope === 'line') return `line:${target ?? ''}:`
  if (scope === 'node') return `node:${target ?? ''}:`
  return 'project:'
}

export function configLockKey(scope: ConfigScope, target: string | null, key: string): string {
  return `${configLockPrefix(scope, target)}${key}`
}

/**
 * The node panel's per-field help: the one row whose sentence stands open, and the two moves on
 * it. The provider rides the inspector alone — the settings pages draw their sentences standing
 * in the flow, so those rows never learn this shape existed.
 */
export interface FieldHelp {
  /** The one row whose sentence is open, or `null` while none is. */
  readonly openKey: string | null
  /** The row's own press: open this row's sentence, or take it down when it is the open one. */
  readonly toggle: (key: string) => void
  /** Take the named row's sentence down only while it is the open one — another row's unmount leaves it alone. */
  readonly closeIf: (key: string) => void
}

export const FieldHelpContext: React.Context<FieldHelp | null> = React.createContext<FieldHelp | null>(null)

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
  /** Failed field writes for this target, keyed by the row's setting key. */
  readonly failures?: ReadonlyMap<string, RowFailure> | undefined
  /** Settings pages show each row's source (own override, inherited layer, default); the node panel does not. */
  readonly showSource?: boolean | undefined
  /** The project page's comparison preset: a project-stated controlled value that matches it reads as a preset value. */
  readonly basis?: PresetName | null | undefined
  /** The node panel's state bucket, so the dispatch row names when its host takes effect. */
  readonly nodeBucket?: NodeBucket | undefined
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
          nodeBucket={props.wiring.nodeBucket}
          pending={props.wiring.pendingKeys.has(row.key)}
          failure={props.wiring.failures?.get(row.key)}
          showSource={props.wiring.showSource === true}
          basis={props.wiring.basis ?? null}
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
  readonly rightControl?: React.ReactNode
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
      canExpand={props.canExpand}
      hasBody={props.children !== undefined}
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

/** The kit card's and the kit section's own head control: the restore press while the kit's own
 * value lives on the page's layer, then the switch — behind its disabled fieldset on a read-only
 * page, live otherwise. One body, so the card shape and the flat section shape cannot drift. */
function KitHeadControl(props: {
  readonly kitSwitch: ConfigRow | null
  readonly wiring: RowWiring
}): React.ReactElement | null {
  const { entries, scope, globalEntries, pendingKeys, write } = props.wiring
  const readOnly = props.wiring.readOnly === true
  const kitSwitch = props.kitSwitch
  if (kitSwitch === null) return null
  const kitEntry = entries[kitSwitch.key]
  const kitOverridden = overriddenOn(kitEntry, scope, globalEntries?.[kitSwitch.key])
  const noteId = `${props.wiring.idPrefix ?? 'cfg-note'}-${kitSwitch.key}`
  return (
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
          <Toggle row={kitSwitch} entry={kitEntry} noteId={noteId} pending={false} write={write} />
        </fieldset>
      ) : (
        <Toggle row={kitSwitch} entry={kitEntry} noteId={noteId} pending={pendingKeys.has(kitSwitch.key)} write={write} />
      )}
    </div>
  )
}

/**
 * The node panel's flat fold group: a head that folds its rows in place, the group's own control
 * riding at its right when it has one, and the head's pip speaking for the custom values the fold
 * hides. Only the node inspector draws this shape; the settings pages keep their cards.
 */
export function FoldSection(props: {
  readonly block: string
  readonly name: string
  readonly bodyId: string
  /** Whether the head folds at all: the kit reading off stands the group closed with no fold. */
  readonly foldable?: boolean | undefined
  readonly open: boolean
  readonly onToggle: () => void
  /** What the press does when its meaning the `aria-expanded` cannot tell apart. */
  readonly description?: string | undefined
  readonly pip?: boolean | undefined
  readonly headEnd?: React.ReactNode
  readonly children?: React.ReactNode
}): React.ReactElement {
  const t = useT()
  const foldable = props.foldable !== false
  const customWord = t('config.node.custom.mark')
  return (
    <section className="superworker-cfgsec" data-block={props.block}>
      <div className="superworker-inspector-fold">
        <button
          type="button"
          className="superworker-inspector-foldhead"
          aria-expanded={foldable ? props.open : undefined}
          aria-controls={foldable ? props.bodyId : undefined}
          aria-description={props.description}
          disabled={!foldable}
          onClick={props.onToggle}
        >
          <ChevronMark className="superworker-inspector-foldchev" />
          <span className="superworker-cfgsecname">{props.name}</span>
          {props.pip ? <span className="superworker-cfgpip" role="img" aria-label={customWord} title={customWord} /> : null}
        </button>
        <span className="superworker-cfgserule" aria-hidden="true" />
        {props.headEnd === undefined ? null : props.headEnd}
      </div>
      {foldable && props.open ? (
        <div className="superworker-cfgrows" id={props.bodyId}>{props.children}</div>
      ) : null}
    </section>
  )
}

/**
 * The node filter's hold on the inspector's flat groups: which groups the reader peeked open
 * while 「只看自定义」 stands, and the flip that opens or re-closes one. Only the node inspector
 * hands this in; the settings pages keep their cards' own folds.
 */
export interface ModulesFocus {
  readonly peeks: ReadonlySet<string>
  readonly onPeek: (block: string) => void
}

/** The rows one flat group folds: the kit's knobs and plugin pairs, the review rows with the
 * drained-line acceptance pair, and the general rows a reading printed that no other group took. */
export function moduleBodyRowsOf(page: ConfigPage): {
  readonly kit: readonly ConfigRow[]
  readonly review: readonly ConfigRow[]
  readonly general: readonly ConfigRow[]
} {
  const { modules } = page
  return {
    kit: [
      ...modules.kitKnobs,
      ...modules.kitPlugins.flatMap((pair) => [
        pair.switchRow,
        ...(pair.limitRow ? [pair.limitRow] : []),
        ...(pair.extraRows ?? []),
      ]),
    ],
    review: [
      ...modules.reviewRows,
      ...(modules.acceptance
        ? [
          modules.acceptance.switchRow,
          ...(modules.acceptance.limitRow ? [modules.acceptance.limitRow] : []),
          ...(modules.acceptance.extraRows ?? []),
        ]
        : []),
    ],
    general: modules.generalRows,
  }
}

/** The filter's one verdict per drawn row: a value on the wiring's own layer. A row a closed gate
 * holds out (the kit's knobs while the kit reads off) draws nowhere, so it counts nowhere. */
export function rowIsCustomOf(wiring: RowWiring): (row: ConfigRow) => boolean {
  return (row) => row.gate === undefined && rowStatedOn(row, wiring.entries, wiring.scope, wiring.host)
}

/**
 * The node panel's module groups, as flat fold sections instead of the settings pages' cards: the
 * kit leads its switch in the head and folds its knobs and plugin pairs below it, the review group
 * folds its own rows and the acceptance pair, and the general group stands only while a reading
 * printed a key no other group took. No section header over them, no cards, and no counts — the
 * groups are the form.
 */
export function ModuleSections(props: {
  readonly page: ConfigPage
  readonly wiring: RowWiring
  readonly focus?: ModulesFocus | undefined
  /** The panel DOM id the group bodies name back (`aria-controls`). */
  readonly idPrefix: string
}): React.ReactElement | null {
  const t = useT()
  const { modules } = props.page
  const { entries } = props.wiring
  const focus = props.focus
  const filtering = focus !== undefined
  const isCustom = rowIsCustomOf(props.wiring)
  /* The reader's own folds, apart from the filter: every group starts open — the panel opens onto
   * the whole form, and the fold is a reader's move. Switching subjects remounts the form, so no
   * per-node bookkeeping grows here. */
  const [folds, setFolds] = React.useState<ReadonlySet<string>>(() => new Set<string>())
  const flipFold = (block: string): void => {
    setFolds((held) => {
      const next = new Set(held)
      if (next.has(block)) next.delete(block)
      else next.add(block)
      return next
    })
  }
  const bodies = moduleBodyRowsOf(props.page)
  /* A group the filter opens on its own (it holds a custom row) shows the custom rows; a peeked
   * group shows every row, so the inherited fields stay reachable. The group's own head control
   * flips the peek; the fold the reader left underneath is untouched until the filter exits. */
  const groupOpen = (block: string, bodyRows: readonly ConfigRow[], enabled: boolean): boolean => {
    if (!enabled) return false
    if (filtering && focus !== undefined) return focus.peeks.has(block) || bodyRows.some(isCustom)
    return !folds.has(block)
  }
  /* Under the filter a group holding custom rows is open while showing only those rows — its
   * press expands to the whole group; once peeked, the same press folds the inherited rows back.
   * The words ride the peek, the one fact `aria-expanded` cannot tell apart. */
  const groupDescription = (block: string, bodyRows: readonly ConfigRow[]): string | undefined =>
    filtering && focus !== undefined && bodyRows.some(isCustom)
      ? t(focus.peeks.has(block) ? 'config.node.focus.group.close' : 'config.node.focus.group.open')
      : undefined
  const hiddenInGroup = (block: string) =>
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
  const kitFoldable = kitOn && bodies.kit.length > 0
  const kitOpen = groupOpen('kit', bodies.kit, kitOn)
  const kitCustom = kitOn && bodies.kit.some(isCustom)
  const reviewOpen = groupOpen('review', bodies.review, true)
  const reviewCustom = bodies.review.some(isCustom)
  const generalOpen = groupOpen('general', bodies.general, true)
  const generalCustom = bodies.general.some(isCustom)
  const roundsZero = entries['node_review_rounds']?.value === '0'

  return (
    <React.Fragment>
      {hasKit ? (
        <FoldSection
          block="kit"
          name={t('config.section.kit')}
          bodyId={`${props.idPrefix}-kit`}
          foldable={kitFoldable}
          open={kitOpen}
          onToggle={() => (filtering && focus !== undefined ? focus.onPeek('kit') : flipFold('kit'))}
          description={groupDescription('kit', bodies.kit)}
          pip={!kitOpen && kitCustom}
          headEnd={<KitHeadControl kitSwitch={kitSwitch} wiring={props.wiring} />}
        >
          {modules.kitKnobs.length > 0 ? (
            <Rows rows={modules.kitKnobs} wiring={props.wiring} hiddenOf={hiddenInGroup('kit')} />
          ) : null}
          {modules.kitPlugins.map((pair) => (
            <PluginPairRows
              key={pair.switchRow.key}
              pair={pair}
              wiring={props.wiring}
              focusPair={pairFocus('kit')}
            />
          ))}
        </FoldSection>
      ) : null}

      {hasReview ? (
        <FoldSection
          block="review"
          name={t('config.section.node-review')}
          bodyId={`${props.idPrefix}-review`}
          open={reviewOpen}
          onToggle={() => (filtering && focus !== undefined ? focus.onPeek('review') : flipFold('review'))}
          description={groupDescription('review', bodies.review)}
          pip={!reviewOpen && reviewCustom}
        >
          {modules.reviewRows.length > 0 ? (
            <Rows
              rows={modules.reviewRows}
              wiring={props.wiring}
              hiddenOf={hiddenInGroup('review')}
              dimmedOf={(row) => row.key === 'on_review_limit' && roundsZero}
            />
          ) : null}
          {modules.acceptance === null ? null : (
            <PluginPairRows pair={modules.acceptance} wiring={props.wiring} focusPair={pairFocus('review')} />
          )}
        </FoldSection>
      ) : null}

      {hasGeneral ? (
        <FoldSection
          block="general"
          name={t('config.section.general')}
          bodyId={`${props.idPrefix}-general`}
          open={generalOpen}
          onToggle={() => (filtering && focus !== undefined ? focus.onPeek('general') : flipFold('general'))}
          description={groupDescription('general', bodies.general)}
          pip={!generalOpen && generalCustom}
        >
          <Rows rows={modules.generalRows} wiring={props.wiring} hiddenOf={hiddenInGroup('general')} />
        </FoldSection>
      ) : null}
    </React.Fragment>
  )
}

/**
 * The settings pages' module groups, as folded cards under their own section header: the kit card
 * carries its switch in the head, and a card's override pill counts the keys it folds that live on
 * a narrow page's layer. The node panel draws the flat `ModuleSections` shape instead.
 */
export function ModulesSection(props: {
  readonly page: ConfigPage
  readonly wiring: RowWiring
}): React.ReactElement | null {
  const t = useT()
  const { modules } = props.page
  const { entries, scope, globalEntries } = props.wiring
  const hasKit = modules.kitSwitch !== null || modules.kitKnobs.length > 0 || modules.kitPlugins.length > 0
  const hasReview = modules.reviewRows.length > 0 || modules.acceptance !== null
  const hasGeneral = modules.generalRows.length > 0
  if (!hasKit && !hasReview && !hasGeneral) return null

  const kitSwitch = modules.kitSwitch
  const kitEntry = kitSwitch === null ? undefined : entries[kitSwitch.key]
  const kitOn = kitEntry === undefined || kitEntry.value === 'on'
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
            rightControl={<KitHeadControl kitSwitch={kitSwitch} wiring={props.wiring} />}
          >
            {modules.kitKnobs.length > 0 ? (
              <div className="superworker-cfgrows">
                <Rows rows={modules.kitKnobs} wiring={props.wiring} />
              </div>
            ) : null}
            {modules.kitPlugins.map((pair) => (
              <PluginPairRows key={pair.switchRow.key} pair={pair} wiring={props.wiring} />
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
          >
            {modules.reviewRows.length > 0 ? (
              <div className="superworker-cfgrows">
                <Rows
                  rows={modules.reviewRows}
                  wiring={props.wiring}
                  dimmedOf={(row) => row.key === 'on_review_limit' && roundsZero}
                />
              </div>
            ) : null}
            {modules.acceptance === null ? null : (
              <PluginPairRows pair={modules.acceptance} wiring={props.wiring} />
            )}
          </ModuleCard>
        ) : null}

        {hasGeneral ? (
          <ModuleCard
            block="general"
            title={t('config.section.general')}
            desc={t('config.section.general.desc')}
            canExpand
          >
            <div className="superworker-cfgrows">
              <Rows rows={modules.generalRows} wiring={props.wiring} />
            </div>
          </ModuleCard>
        ) : null}
      </div>
    </section>
  )
}

function filterPairFor(pair: ConfigPluginPair, keep: (row: ConfigRow) => boolean): ConfigPluginPair | null {
  const keptSubs = [
    ...(pair.limitRow === null ? [] : [pair.limitRow]),
    ...(pair.extraRows ?? []),
  ].filter(keep)
  if (!keep(pair.switchRow) && keptSubs.length === 0) return null
  const limitRow = pair.limitRow !== null && keptSubs.includes(pair.limitRow) ? pair.limitRow : null
  const extraRows = (pair.extraRows ?? []).filter((row) => keptSubs.includes(row))
  return {
    ...(pair.pluginId === undefined ? {} : { pluginId: pair.pluginId }),
    switchRow: pair.switchRow,
    limitRow,
    ...(extraRows.length > 0 ? { extraRows } : {}),
  }
}

/**
 * The project and line pages' grouped settings: each group a collapsible card, its plugin pairs
 * rendered whole, and the search / custom-only tools filtering rows rather than merely dimming
 * them. Groups open on their own state, forced open while a term, the custom filter or a failed
 * field needs its row seen; the node inspector keeps its flat module shape instead.
 */
export function ConfigGroups(props: {
  readonly page: ConfigPage
  readonly wiring: RowWiring
  readonly query: string
  readonly onlyCustom: boolean
  readonly folds: Readonly<Record<string, boolean>>
  readonly onToggle: (id: ConfigGroupId) => void
  readonly onReset: () => void
}): React.ReactElement | null {
  const t = useT()
  const groups = props.page.groups
  if (groups.length === 0) return null
  const { entries, host, scope } = props.wiring
  const term = props.query.trim()
  const searching = term.length > 0
  const filtering = searching || props.onlyCustom
  const isCustom = rowIsCustomOf(props.wiring)
  const keep = (row: ConfigRow): boolean =>
    (!props.onlyCustom || isCustom(row)) && rowMatchesSearch(
      rowSearchText(t, row, host, row.kind === 'model' ? modelHostOf(entries, scope, host, row.key) : host),
      term,
    )
  const visible = groups.map((group) => ({
    group,
    rows: filtering ? group.rows.filter(keep) : group.rows,
    pairs: filtering
      ? group.pairs.map((pair) => filterPairFor(pair, keep)).filter((pair): pair is ConfigPluginPair => pair !== null)
      : group.pairs,
  })).filter((item) => item.rows.length > 0 || item.pairs.length > 0)

  if (visible.length === 0) {
    return (
      <div className="superworker-cfgempty" role="status">
        <span>{t(props.onlyCustom && !searching ? 'config.filter.none-custom' : 'config.filter.none-match')}</span>
        <button type="button" className="superworker-cfgpreset" onClick={props.onReset}>{t('config.tools.all')}</button>
      </div>
    )
  }

  return (
    <div className="superworker-cfggroups">
      {visible.map(({ group, rows, pairs }) => {
        const allRows = [...rows, ...pairs.flatMap((pair) => pairRowsOf(pair))]
        const custom = allRows.filter(isCustom).length
        const forced = filtering || allRows.some((row) => props.wiring.failures?.has(row.key) === true)
        const open = forced
          || props.folds[group.id] === true
          || (scope === 'line' && group.id === 'work' && props.folds[group.id] === undefined)
        const bodyId = `${props.wiring.idPrefix ?? 'cfg'}-group-${group.id}`
        return (
          <section
            key={group.id}
            className={`superworker-cfggroup${open ? ' is-open' : ''}`}
            data-group={group.id}
          >
            <button
              type="button"
              className="superworker-cfggroup-head"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => props.onToggle(group.id)}
            >
              <span className="superworker-cfggroup-name">{t(CONFIG_GROUP_NAMES[group.id])}</span>
              <span className="superworker-cfggroup-count">{t('config.group.count', { count: String(allRows.length) })}</span>
              <span className="superworker-cfggroup-end" />
              {custom > 0 && !props.onlyCustom ? (
                <span className="superworker-cfggroup-custom">{t('config.section.line.overridden', { count: String(custom) })}</span>
              ) : null}
              <ChevronMark className="superworker-cfggroup-chev" />
            </button>
            {open ? (
              <div className="superworker-cfggroup-body" id={bodyId}>
                {rows.length > 0 ? (
                  <div className="superworker-cfglist">
                    <Rows rows={rows} wiring={props.wiring} />
                  </div>
                ) : null}
                {pairs.map((pair) => (
                  <PluginPairRows key={pair.switchRow.key} pair={pair} wiring={props.wiring} />
                ))}
              </div>
            ) : null}
          </section>
        )
      })}
    </div>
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

/** The entry a failed row's control shows: the typed value that did not land, on the row's own reading. */
function failedEntryOf(
  entry: ConfigEntry | undefined,
  row: ConfigRow,
  failure: RowFailure | undefined,
): ConfigEntry | undefined {
  if (failure === undefined) return entry
  let value: unknown = failure.value
  if (row.kind === 'model' && typeof failure.value === 'string') {
    try { value = JSON.parse(failure.value) } catch { /* keep the typed word */ }
  }
  return { ...(entry ?? { value: null, layer: null }), value: value as ConfigEntry['value'] }
}

/** The value a failure sentence names: what is still in force after the refused write. */
export function rowValueText(
  t: ReturnType<typeof useT>,
  row: ConfigRow,
  entry: ConfigEntry | undefined,
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  host: PanelHost,
): string {
  if (row.kind === 'toggle') return t(configText(entry) === 'on' ? 'config.value.on' : 'config.value.off')
  if (row.kind === 'model') {
    const modelHost = modelHostOf(entries, scope, host, row.key)
    const route = routeOfHost(entry, modelHost, host)
    return route.length === 0 ? t(emptyWordOf(scope, modelHost)) : route
  }
  const held = configText(entry)
  if (held.length === 0 || held === '-') return t('common.unset')
  if (held === 'unlimited') return t('config.unlimited')
  if (row.kind === 'pick') return localizedConfigOption(t, row.key, held)
  return held
}

/** Where one row's value comes from, for the settings pages' source word. */
function sourceKeyOf(
  row: ConfigRow,
  entries: Readonly<Record<string, ConfigEntry>>,
  scope: ConfigScope,
  host: PanelHost,
  overridden: boolean,
  basis: PresetName | null,
): WordKey {
  if (overridden) {
    if (scope === 'project' && basis !== null && (PRESET_CONTROLLED_KEYS as readonly string[]).includes(row.key)) {
      const key = row.key as (typeof PRESET_CONTROLLED_KEYS)[number]
      if (effectiveProjectPresetValue(entries, key) === PRESET_TARGETS[basis][key]) return 'config.source.mode'
    }
    return 'config.source.custom'
  }
  const layer = row.kind === 'model'
    ? sourceOfHost(entries[row.key], modelHostOf(entries, scope, host, row.key), host)
    : entries[row.key]?.layer ?? null
  if (scope === 'project') {
    if (layer === 'global') return 'config.source.global'
    if (layer === 'project') return 'config.source.global'
    return 'config.source.default'
  }
  if (layer === 'project') return 'config.source.project'
  if (layer === 'global') return 'config.source.global'
  return 'config.source.default'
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
  readonly nodeBucket?: NodeBucket | undefined
  readonly pending: boolean
  readonly failure?: RowFailure | undefined
  readonly showSource?: boolean | undefined
  readonly basis?: PresetName | null | undefined
  readonly write: Write
}): React.ReactElement {
  const t = useT()
  const { row, entry, scope, readOnly } = props
  const localHost = props.host
  const noteId = `${props.idPrefix}-${row.key}`
  const help = React.useContext(FieldHelpContext)
  const helpOpen = help !== null && help.openKey === row.key
  /* The open sentence dies with its row: a row the filter holds out, a group the reader folds
   * shut, or the subject the panel switches away from takes it down on the way out — nothing
   * stays open behind the reader's back. */
  React.useEffect(() => {
    if (help === null) return undefined
    return () => help.closeIf(row.key)
  }, [help, row.key])
  const modelHost = row.kind === 'model' ? modelHostOf(props.entries, scope, localHost, row.key) : localHost
  const words = rowWords(t, row, localHost, modelHost)
  /* The dispatch alias on the node panel says when its host takes effect: a planned cell names
   * the dispatch plan, a delivered one what was dispatched with, and a live cell its next run. */
  const hostAlias = scope === 'node' && row.key === 'host' && props.nodeBucket !== undefined
    ? t(props.nodeBucket === 'todo'
      ? 'config.node.row.host.todo'
      : props.nodeBucket === 'done' ? 'config.node.row.host.done' : 'config.node.row.host.next')
    : undefined
  const nameText = hostAlias ?? words.name
  const capabilityNote = rowCapabilityNote(row.key, localHost)
  const overridden = rowStatedOn(row, props.entries, scope, localHost, props.globalEntry)
  const gate = row.gate
  const disabled = readOnly || gate !== undefined || props.dimmed === true
  /* The node panel's row says "custom" with the field's own dot (the settings pages' link ink is
   * the wide pages' one signal), and its sentence steps out of the flow entirely: the name itself
   * is the press that shows it, and until then the control's own description carries it. */
  const nodeScope = scope === 'node'
  const nameClass = overridden && !nodeScope ? ' is-override' : ''
  const pending = readOnly ? false : props.pending
  const offerRoutes = row.kind === 'model' && routesOfferableFor(modelHost, localHost) && props.routes.length > 0
  const write: Write = readOnly ? () => undefined : props.write
  const failure = props.failure
  const shownEntry = failedEntryOf(entry, row, failure)
  const control = (
    <React.Fragment>
      {row.kind === 'pick'
        ? <Pick row={row} entry={shownEntry} noteId={noteId} pending={pending} write={write} />
        : row.kind === 'num'
          ? <NumberBox row={row} entry={shownEntry} noteId={noteId} revision={props.revision} scope={scope} overridden={overridden} pending={pending} write={write} />
          : row.kind === 'toggle'
            ? <Toggle row={row} entry={shownEntry} noteId={noteId} pending={pending} write={write} />
            : offerRoutes
              ? (
                <ModelPicker
                  label={nameText}
                  describedBy={noteId}
                  rowKey={row.key}
                  idBase={noteId}
                  entry={shownEntry}
                  routes={props.routes}
                  host={modelHost}
                  localHost={localHost}
                  scope={scope}
                  pending={pending}
                  overridden={overridden}
                  write={write}
                />
              )
              : row.kind === 'model'
                ? <ModelText row={row} label={nameText} entry={shownEntry} host={modelHost} localHost={localHost} noteId={noteId} overridden={overridden} pending={pending} write={write} />
                : <TextBox row={row} entry={shownEntry} noteId={noteId} revision={props.revision} overridden={overridden} pending={pending} write={write} label={hostAlias} />}
    </React.Fragment>
  )
  return (
    <div
      className={`superworker-cfgrow${disabled ? ' is-gated' : ''}${pending ? ' is-pending' : ''}`}
      data-key={row.key}
      data-override={overridden ? '' : undefined}
      data-help-open={helpOpen ? '' : undefined}
      /* A row whose control is a field of its own (a route, a host name, a counted mode) — the
       * map's narrow inspector stacks this row's name over a full-width control; the settings
       * page reads the attribute not at all and keeps its two-column row. */
      data-wide={row.kind === 'model' || row.kind === 'text' || row.modeCount === true ? '' : undefined}
      aria-busy={pending ? true : undefined}
    >
      <div className="superworker-cfgrowname">
        <span className="superworker-cfgrowlabel">
          {help === null ? (
            <span
              className={`superworker-setlabel${nameClass}`}
              title={nodeScope ? words.caption : row.name === null ? undefined : row.key}
            >{nameText}</span>
          ) : (
            <button
              type="button"
              className={`superworker-setlabel superworker-cfghelp${nameClass}`}
              aria-expanded={helpOpen}
              aria-describedby={noteId}
              onClick={() => help.toggle(row.key)}
            >{nameText}</button>
          )}
          {nodeScope && overridden ? (
            <span className="superworker-cfgpip" role="img" aria-label={t('config.node.custom.mark')} title={t('config.node.custom.mark')} />
          ) : null}
          {gate === undefined ? null : <span className="superworker-cfgrownote">{t('config.dep.hint', { knob: gate.knob })}</span>}
        </span>
        <span className={`superworker-setcaption${helpOpen ? ' is-open' : ''}`} id={noteId}>{words.caption}</span>
        {capabilityNote === undefined ? null : (
          <span className="superworker-cfgrowhint" data-capability-note={row.key}>
            <FaultGlyph stroke={1.3} size={12} />
            <span>{t(capabilityNote)}</span>
          </span>
        )}
      </div>
      <div className="superworker-cfgrowvalue">
        {nodeScope || props.showSource !== true ? null : (
          <span
            className={`superworker-cfgsource${overridden ? ' is-changed' : ''}${failure === undefined ? '' : ' is-unsaved'}`}
            data-source={failure === undefined ? undefined : 'unsaved'}
          >
            {failure === undefined
              ? t(sourceKeyOf(row, props.entries, scope, localHost, overridden, props.basis ?? null))
              : t('config.save.unsaved')}
          </span>
        )}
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
      {failure === undefined ? null : (
        <div className="superworker-cfgfail" role="alert" data-failure={row.key}>
          <span className="superworker-cfgfail-text">
            {t('config.save.error', { value: rowValueText(t, row, entry, props.entries, scope, localHost) })}
          </span>
          <button type="button" className="superworker-cfgreset" onClick={() => failure.discard()}>
            {t('config.save.discard')}
          </button>
          <button
            type="button"
            className="superworker-cfgpreset"
            aria-disabled={pending ? true : undefined}
            aria-busy={pending ? true : undefined}
            onClick={() => { if (!pending) failure.retry() }}
          >
            {t('config.save.retry')}
          </button>
        </div>
      )}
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

function ModelText(props: {
  readonly row: ConfigRow
  /** The row's visible name, so the field is announced with the same target-aware word. */
  readonly label?: string | undefined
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
        aria-label={props.label ?? rowWords(t, props.row).name}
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
  /** The visible field name when the surface names it differently from the row's default. */
  readonly label?: string | undefined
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
      label={props.label ?? rowWords(t, props.row).name}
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
