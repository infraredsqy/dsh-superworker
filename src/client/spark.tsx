/**
 * The sparks pane: the ideas parked outside the graph, drawn as a pool of index cards rather than
 * as work.
 *
 * One page answers one question: what is still parked and waiting on a decision. So it opens on the
 * `open` sparks and leaves the cards that were turned into work or set aside to the band's own
 * `full` segment (`showClosedSparks`) — the same road the issues pane takes with its own history.
 * The band counts what the page holds, and it stands only while there is closed history to switch
 * in: with nothing promoted and nothing set aside, a lean/full pair and a census would be drawing a
 * choice the pool does not offer.
 *
 * The cards flow as a two-column grid once a second idea joins, and a lone idea — or none — stands
 * as one centred card: a sparse pool reads as a pool waiting to fill, not as a stretched row.
 *
 * The write side lives in the shell: parking one (from the pane's own corner — the round `+` on the
 * bottom-right edge, where the "Now" page hangs its standing doors), marking one done, and setting
 * one aside go up through the callbacks here, and whether the write landed is said by the
 * callback's return value. This pane never touches the gateway itself.
 *
 * A card opens with the idea's own words, its note underneath; the pool's state word and the day
 * fold into the foot. A parked card carries the actions an open idea has — mark it done or set it
 * aside — and a promoted card carries the record's statement of what it became (a node id or a cycle name,
 * verbatim, in the code face). While the record still holds what it became, that statement is the
 * way over to it: pressing it opens the board scoped to that line, or focused on that cell; a word
 * the record no longer knows stays the static text it is. A dropped card carries no association:
 * the association belongs to a promotion and to nothing else. A pooled idea finished outside the
 * pipeline is marked done without an association. A pool with nothing in it says so in one
 * sentence — no heading, no empty table.
 */
import * as React from 'react'
import type { ProjectReading, SparkReading } from '../model/index.ts'
import { dayParts } from '../model/index.ts'
import { LaunchCorner } from './launch-corner.tsx'
import { useT } from './locale.ts'
import { closedSparksWord, dayLabel, sparkWord } from './words.ts'
import { hasClosedSparks, hiddenSparkCount, visibleSparkRows } from './spark-rows.ts'
import { sparkTargetOf, type JumpTarget } from './spark-jump.ts'
import { Pill, useCornerForm } from './widgets.tsx'

/**
 * The park-one form, unfolded out of the corner's own disc: the idea's sentence, the optional note
 * beneath it, and the two presses.
 *
 * The words are cleared and the corner folds back only once the write lands: if the pool refuses,
 * the reader's own words stay in place, ready to be revised. While the write is in flight the form
 * is held — a second submit inside that window would park the same idea twice.
 */
function SparkForm(props: {
  readonly onAdd: (title: string, note: string) => Promise<boolean>
  /** The corner's own fold: a landed write closes its corner with it. */
  readonly close: () => void
  /** Whether the fold stands: the title field is waiting for the reader the moment it does. */
  readonly open: boolean
}): React.ReactElement {
  const t = useT()
  const [title, setTitle] = React.useState('')
  const [note, setNote] = React.useState('')
  const box = React.useRef<HTMLInputElement | null>(null)
  React.useEffect(() => {
    if (props.open) box.current?.focus()
  }, [props.open])
  const { busy, submit } = useCornerForm({
    filled: title.trim().length > 0,
    focus: () => box.current?.focus(),
    send: () => props.onAdd(title.trim(), note.trim()),
    clear: () => {
      setTitle('')
      setNote('')
    },
    close: props.close,
  })

  return (
    <form className="superworker-ofab-form superworker-unfold" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <input
        ref={box}
        type="text"
        className="superworker-textin"
        placeholder={t('spark.title.placeholder')}
        aria-label={t('spark.title.aria')}
        autoComplete="off"
        value={title}
        disabled={busy}
        onChange={(event) => setTitle(event.target.value)}
      />
      <textarea
        className="superworker-textin superworker-ofab-words"
        placeholder={t('spark.note.placeholder')}
        aria-label={t('spark.note.aria')}
        autoComplete="off"
        value={note}
        disabled={busy}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="superworker-ofab-foot">
        <button type="button" className="superworker-mini" onClick={props.close} disabled={busy}>{t('common.cancel')}</button>
        <button type="submit" className="superworker-btn" disabled={busy}>{t('spark.add')}</button>
      </div>
    </form>
  )
}

/**
 * One spark card: the idea's own words first, the note underneath, and the foot — the pool's state
 * word and the day at the left; the set-aside hand, or what a promotion turned the idea into, at
 * the right, out of the ink until the pointer or the keyboard reaches the card.
 */
function SparkCard(props: {
  readonly row: SparkReading
  readonly project: ProjectReading
  readonly at: Date
  readonly onDrop: (id: string) => void
  readonly onDone: (id: string) => void
  readonly onOpen: (target: JumpTarget) => void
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
          <button type="button" className="superworker-mini" title={t('spark.done.tip')} onClick={() => props.onDone(row.id)}>
            {t('spark.done')}
          </button>
          <button type="button" className="superworker-mini" title={t('spark.drop.tip')} onClick={() => props.onDrop(row.id)}>
            {t('spark.drop')}
          </button>
        </span>
      )
      : null
  const day = dayLabel(t, dayParts(row.createdAt, props.at))
  return (
    <article className={`superworker-spark-card is-${row.state}`}>
      <div className="superworker-spark-title">{row.title ?? ''}</div>
      {row.note === undefined ? null : <div className="superworker-spark-note">{row.note}</div>}
      <div className="superworker-spark-foot">
        <span className="superworker-spark-meta">
          <span className="superworker-spark-state">{sparkWord(t, row.state)}</span>
          {day.length === 0 ? null : <span className="superworker-num">{day}</span>}
        </span>
        {tail}
      </div>
    </article>
  )
}

export function SparkPool(props: {
  readonly project: ProjectReading
  /** Whether the band's `full` segment puts the promoted and dropped sparks back on the page. */
  readonly showClosed: boolean
  /** Flip that filter from this pane, the way the issues pane flips its own. */
  readonly onShowClosed: (on: boolean) => void
  /** Park one idea: resolved to whether it landed (only a landed one clears the form). */
  readonly onAdd: (title: string, note: string) => Promise<boolean>
  /** Set one parked idea aside. */
  readonly onDrop: (id: string) => void
  /** Mark one parked idea finished outside the pipeline. */
  readonly onDone: (id: string) => void
  /** Open what a promotion turned an idea into: the board, scoped or focused. */
  readonly onOpen: (target: JumpTarget) => void
}): React.ReactElement {
  const t = useT()
  const pool = props.project.sparks
  const rows = visibleSparkRows(pool, props.showClosed)
  const hidden = hiddenSparkCount(pool, props.showClosed)
  /* The park-one form is the corner's own disc (a control, not a drawing of the pool), so it stands
   * on an empty pool too — the first idea has to have somewhere to land. */
  const corner = (
    <LaunchCorner pinLabel={t('spark.launch.pin')}>
      {(close, open) => <SparkForm onAdd={props.onAdd} close={close} open={open} />}
    </LaunchCorner>
  )
  /* Nothing parked at all: the corner, and the one sentence — outside the page root, so the
   * sentence is never mistaken for the shell's own note line. */
  if (pool.rows.length === 0) {
    return (
      <React.Fragment>
        <div className="superworker-spark">{corner}</div>
        <p className="superworker-innone">{t('spark.empty')}</p>
      </React.Fragment>
    )
  }
  return (
    <div className="superworker-spark">
      {hasClosedSparks(pool) ? (
        <section className="superworker-band is-spark">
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
                  {pool.census.done > 0
                    ? <Pill cls="is-done" n={pool.census.done} label={sparkWord(t, 'done')} />
                    : null}
                  {pool.census.dropped > 0
                    ? <Pill cls="is-dropped" n={pool.census.dropped} label={sparkWord(t, 'dropped')} />
                    : null}
                </React.Fragment>
              )
              : (hidden > 0 ? <Pill cls="" n={hidden} label={closedSparksWord(t, pool.census)} /> : null)}
          </div>
        </section>
      ) : null}
      <div className="superworker-scroll">
        <div
          className={`superworker-spark-grid${rows.length <= 1 ? ' is-single' : ''}`}
          aria-label={t('spark.list.aria')}
        >
          {rows.map((row) => (
            <SparkCard key={row.id} row={row} project={props.project} at={props.project.at} onDrop={props.onDrop} onDone={props.onDone} onOpen={props.onOpen} />
          ))}
        </div>
      </div>
      {corner}
    </div>
  )
}
