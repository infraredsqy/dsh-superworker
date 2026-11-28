/**
 * The sparks pane: the ideas parked outside the graph, one row each, drawn as a register of ideas
 * rather than as work.
 *
 * One page answers one question: what is still parked and waiting on a decision. So it opens on the
 * `open` sparks and leaves the rows that were turned into work or set aside to the platform switch
 * (`showClosedSparks`) — the same road the issues pane takes with its own history. The band counts
 * what the page holds; when some sparks are held back, the count says how many without drawing them.
 *
 * A row carries the idea's own words and the pool's three-word state, and a promoted row carries the
 * record's statement of what it became (a node id or a cycle name, verbatim, in the code face). A
 * dropped row carries no association: the association belongs to a promotion and to nothing else.
 * A pool with nothing in it says so in one sentence — no heading, no empty table.
 */
import * as React from 'react'
import type { ProjectReading, SparkReading } from '../model/index.ts'
import { useT } from './locale.ts'
import { closedSparksWord, sparkWord } from './words.ts'
import { hiddenSparkCount, visibleSparkRows } from './spark-rows.ts'
import { Pill } from './widgets.tsx'

/** One spark: its state, its sentence and its note, and — when promoted — what it became. */
function SparkRow(props: { readonly row: SparkReading }): React.ReactElement {
  const t = useT()
  const { row } = props
  return (
    <li className={`superworker-spark-row is-${row.state}`}>
      <span className="superworker-spark-state">{sparkWord(t, row.state)}</span>
      <span className="superworker-spark-body">
        <span className="superworker-spark-title">{row.title ?? ''}</span>
        {row.note === undefined ? null : (
          <span className="superworker-spark-note" title={row.note}>{row.note}</span>
        )}
      </span>
      {row.state !== 'promoted' || row.promotedTo === undefined
        ? null
        : <span className="superworker-spark-to" title={row.promotedTo}>{row.promotedTo}</span>}
    </li>
  )
}

export function SparkPool(props: {
  readonly project: ProjectReading
  /** Whether the platform switch puts the promoted and dropped sparks back on the page. */
  readonly showClosed: boolean
}): React.ReactElement {
  const t = useT()
  const pool = props.project.sparks
  /* Nothing parked at all: one sentence and no furniture at all — an empty table with its head
   * would be drawing the pool the record says is not there. */
  if (pool.rows.length === 0) return <p className="superworker-innone">{t('spark.empty')}</p>
  const rows = visibleSparkRows(pool, props.showClosed)
  const hidden = hiddenSparkCount(pool, props.showClosed)
  return (
    <div className="superworker-page superworker-spark">
      <section className="superworker-band">
        <div className="superworker-count">
          {pool.census.open > 0
            ? <Pill cls="is-open" n={pool.census.open} label={sparkWord(t, 'open')} />
            : null}
          {props.showClosed
            ? (
              <React.Fragment>
                {pool.census.promoted > 0
                  ? <Pill cls="is-promoted" n={pool.census.promoted} label={sparkWord(t, 'promoted')} />
                  : null}
                {pool.census.dropped > 0
                  ? <Pill cls="is-dropped" n={pool.census.dropped} label={sparkWord(t, 'dropped')} />
                  : null}
              </React.Fragment>
            )
            : (hidden > 0 ? <Pill cls="" n={hidden} label={closedSparksWord(t, pool.census)} /> : null)}
        </div>
      </section>
      <ul className="superworker-spark-list" aria-label={t('spark.list.aria')}>
        {rows.map((row) => <SparkRow key={row.id} row={row} />)}
      </ul>
    </div>
  )
}
