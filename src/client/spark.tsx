/**
 * The sparks pane: the ideas parked outside the graph, one row each, drawn as a register of ideas
 * rather than as work.
 *
 * One page answers one question: what is still parked and waiting on a decision. So it opens on the
 * `open` sparks and leaves the rows that were turned into work or set aside to the platform switch
 * (`showClosedSparks`) — the same road the issues pane takes with its own history. The band counts
 * what the page holds; when some sparks are held back, the count says how many without drawing them.
 *
 * The write side lives in the shell: parking one (the row over the band, the notes pane's own
 * object) and setting one aside go up through the callbacks here, and whether the write landed is
 * said by the callback's return value. This pane never touches the gateway itself.
 *
 * A row carries the idea's own words and the pool's three-word state; a parked row carries the one
 * action an open idea has — set it aside — and a promoted row carries the record's statement of what
 * it became (a node id or a cycle name, verbatim, in the code face). While the record still holds
 * what it became, that statement is the way over to it: pressing it opens the board scoped to that
 * line, or focused on that cell; a word the record no longer knows stays the static text it is. A
 * dropped row carries no association: the association belongs to a promotion and to nothing else.
 * A pool with nothing in it says so in one sentence — no heading, no empty table.
 */
import * as React from 'react'
import type { ProjectReading, SparkReading } from '../model/index.ts'
import { useT } from './locale.ts'
import { closedSparksWord, sparkWord } from './words.ts'
import { hiddenSparkCount, visibleSparkRows } from './spark-rows.ts'
import { sparkTargetOf, type SparkTarget } from './spark-jump.ts'
import { Pill } from './widgets.tsx'

/**
 * The "park one" row: title first, the optional note beside it, standing at the top of the pane.
 *
 * The words are cleared only once the write lands: if the pool refuses, the reader's own words stay
 * in place, ready to be revised. While the write is in flight the row is held — a second submit
 * inside that window would park the same idea twice.
 */
function SparkAdd(props: { readonly onAdd: (title: string, note: string) => Promise<boolean> }): React.ReactElement {
  const t = useT()
  const [title, setTitle] = React.useState('')
  const [note, setNote] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const box = React.useRef<HTMLInputElement | null>(null)

  const submit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (busy) return
    const said = title.trim()
    if (said.length === 0) {
      box.current?.focus()
      return
    }
    setBusy(true)
    void props.onAdd(said, note.trim()).then((accepted) => {
      setBusy(false)
      if (accepted) {
        setTitle('')
        setNote('')
      }
    })
  }

  return (
    <form className="superworker-add" onSubmit={submit}>
      <input
        ref={box}
        type="text"
        className="superworker-textin superworker-spark-titlein"
        placeholder={t('spark.title.placeholder')}
        aria-label={t('spark.title.aria')}
        autoComplete="off"
        value={title}
        disabled={busy}
        onChange={(event) => setTitle(event.target.value)}
      />
      <input
        type="text"
        className="superworker-textin superworker-spark-notein"
        placeholder={t('spark.note.placeholder')}
        aria-label={t('spark.note.aria')}
        autoComplete="off"
        value={note}
        disabled={busy}
        onChange={(event) => setNote(event.target.value)}
      />
      <button type="submit" className="superworker-btn" disabled={busy}>{t('spark.add')}</button>
    </form>
  )
}

/** One spark: its state, its sentence and its note, and — when promoted — what it became. */
function SparkRow(props: {
  readonly row: SparkReading
  readonly project: ProjectReading
  readonly onDrop: (id: string) => void
  readonly onOpen: (target: SparkTarget) => void
}): React.ReactElement {
  const t = useT()
  const { row } = props
  /* The association is the way over only while the record can seat it: a word this record no longer
   * holds stays the static text it is, and misleads no press. */
  const target = row.state === 'promoted' && row.promotedTo !== undefined
    ? sparkTargetOf(props.project, row.promotedTo)
    : null
  const tail = row.state === 'promoted' && row.promotedTo !== undefined
    ? (
      <span className="superworker-spark-to" title={target === null ? row.promotedTo : undefined}>
        {target === null
          ? row.promotedTo
          : (
            <button
              type="button"
              className="superworker-spark-go"
              title={t('spark.to.tip', { target: row.promotedTo })}
              onClick={() => props.onOpen(target)}
            >
              {row.promotedTo}
            </button>
          )}
      </span>
    )
    : row.state === 'open'
      ? (
        <span className="superworker-spark-acts">
          <button type="button" className="superworker-mini" title={t('spark.drop.tip')} onClick={() => props.onDrop(row.id)}>
            {t('spark.drop')}
          </button>
        </span>
      )
      : null
  return (
    <li className={`superworker-spark-row is-${row.state}`}>
      <span className="superworker-spark-state">{sparkWord(t, row.state)}</span>
      <span className="superworker-spark-body">
        <span className="superworker-spark-title">{row.title ?? ''}</span>
        {row.note === undefined ? null : (
          <span className="superworker-spark-note" title={row.note}>{row.note}</span>
        )}
      </span>
      {tail}
    </li>
  )
}

export function SparkPool(props: {
  readonly project: ProjectReading
  /** Whether the platform switch puts the promoted and dropped sparks back on the page. */
  readonly showClosed: boolean
  /** Flip the platform switch from this pane, the way the issues pane flips its own. */
  readonly onShowClosed: (on: boolean) => void
  /** Park one idea: resolved to whether it landed (only a landed one clears the row). */
  readonly onAdd: (title: string, note: string) => Promise<boolean>
  /** Set one parked idea aside. */
  readonly onDrop: (id: string) => void
  /** Open what a promotion turned an idea into: the board, scoped or focused. */
  readonly onOpen: (target: SparkTarget) => void
}): React.ReactElement {
  const t = useT()
  const pool = props.project.sparks
  const rows = visibleSparkRows(pool, props.showClosed)
  const hidden = hiddenSparkCount(pool, props.showClosed)
  /* Nothing parked at all: the park-one row stands (a control, not a drawing of the pool) and the
   * one sentence follows it — outside the page root, the way this pane has always said it, so the
   * sentence is never mistaken for the shell's own note line. */
  if (pool.rows.length === 0) {
    return (
      <React.Fragment>
        <div className="superworker-spark">
          <SparkAdd onAdd={props.onAdd} />
        </div>
        <p className="superworker-innone">{t('spark.empty')}</p>
      </React.Fragment>
    )
  }
  return (
    <div className="superworker-page superworker-spark">
      <SparkAdd onAdd={props.onAdd} />
      <section className="superworker-band">
        {/* The same two-level control the issues pane names its own with: parked ideas are what
         * the page opens for, the closed history is what "full" puts back. */}
        <div className="superworker-seg" role="group" aria-label={t('spark.detail-level.aria')}>
          <button
            type="button"
            className="superworker-segbtn"
            aria-pressed={!props.showClosed}
            title={t('spark.lean.tip', { state: sparkWord(t, 'open'), count: pool.census.open })}
            onClick={() => props.onShowClosed(false)}
          >
            {t('pool.lean')}
          </button>
          <button
            type="button"
            className="superworker-segbtn"
            aria-pressed={props.showClosed}
            title={closedSparksWord(t, pool.census)}
            onClick={() => props.onShowClosed(true)}
          >
            {t('pool.full')}
          </button>
        </div>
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
        {rows.map((row) => (
          <SparkRow key={row.id} row={row} project={props.project} onDrop={props.onDrop} onOpen={props.onOpen} />
        ))}
      </ul>
    </div>
  )
}
