/**
 * The header's pipeline picker: the pill that names the line the board reads, standing in the
 * nameplate row while the board is the page in front — the same question the map's field corner
 * answers, held where the reader asks it from on every page width.
 *
 * It is a reader over the record, not a state owner: the picked line and the base lens both live
 * with the shell (the shell persists the lens, clears the pick when the workspace changes), and
 * whatever the map's own corner control writes lands in the same two hands. The list reads the
 * lines in the one order the model lays them out — the lines still in play, then the delivered
 * ones, newest first — and says which is which with the group words, so the list and the map
 * never disagree about which line is where.
 */
import * as React from 'react'
import type { LensBase, ProjectReading } from '../../model/index.ts'
import { lensRowsOf } from '../../model/index.ts'
import { useT } from '../seams/locale.ts'
import { MAP_LENS_BASES } from '../seams/prefs.ts'
import { lineHover, lineName } from '../shared/nodes.ts'
import { LensControl, Seg } from '../shared/widgets.tsx'

/** Whether the header has anything to name: the same reading the picker itself stands down on, so
 * the shell's stylesheet can hand the map's corner pill the job only when the header picker is up. */
export function hasPipelineRows(project: ProjectReading | null): boolean {
  return project !== null && lensRowsOf(project).length > 0
}

export function PipelinePicker(props: {
  readonly project: ProjectReading | null
  /** The line the board reads right now; `null` is the base lens. */
  readonly scope: string | null
  readonly onScope: (cycleId: string | null) => void
  /** The base lens with no line picked; the browser tab remembers it. */
  readonly lens: LensBase
  readonly onLens: (lens: LensBase) => void
  readonly id?: string | undefined
}): React.ReactElement | null {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const rows = React.useMemo(() => (props.project === null ? [] : lensRowsOf(props.project)), [props.project])
  const picked = props.scope === null || props.project === null
    ? null
    : props.project.cycleById[props.scope] ?? null
  if (rows.length === 0) return null
  return (
    <div className="superworker-pipeline">
      <LensControl
        id={props.id}
        anchor="fixed"
        label={picked === null ? t(props.lens === 'recent' ? 'map.lens.recent' : 'map.lens.all') : lineName(picked.title, picked.id)}
        hover={picked === null ? undefined : lineHover(picked.title, picked.id)}
        pillAria={t('nav.pipeline.pill.aria')}
        popAria={t('nav.pipeline.pop.aria')}
        open={open}
        onToggle={() => setOpen((held) => !held)}
        clearTitle={props.scope === null ? undefined : t('nav.pipeline.clear')}
        onClear={props.scope === null ? undefined : () => props.onScope(null)}
        markTitle={t('state.running')}
        picked={props.scope}
        rows={rows.map(({ cycle, count }) => ({
          id: cycle.id,
          mark: cycle.state !== 'archived',
          name: lineName(cycle.title, cycle.id),
          hover: lineHover(cycle.title, cycle.id),
          trailing: String(count),
          group: cycle.state !== 'archived' ? t('nav.pipeline.play') : t('nav.pipeline.past'),
        }))}
        onPick={(cycleId) => {
          props.onScope(cycleId)
          setOpen(false)
        }}
        head={
          <Seg
            ariaLabel={t('map.lens.modes.aria')}
            options={MAP_LENS_BASES.map((base) => ({
              id: base,
              word: base === 'recent' ? t('map.lens.recent') : t('map.lens.all'),
            }))}
            /* A line picked, the lens pair is narrowed away: no segment says it is pressed. */
            picked={props.scope === null ? props.lens : null}
            onPick={(base) => {
              /* Setting the base lens takes any picked line off with it — the control said
               * "read the record at this lens", which is a whole-record ask. */
              props.onScope(null)
              props.onLens(base)
              setOpen(false)
            }}
          />
        }
      />
    </div>
  )
}
