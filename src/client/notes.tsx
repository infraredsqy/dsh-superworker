/**
 * The third pane of the main panel: the instruction book. One card per sentence, in a centred
 * reading column — the card opens with its own words, and its scope, its state and its day fold
 * into the foot beside the actions. The record-one form has moved into the pane's own corner: the
 * round `+` on the bottom-right edge, the same object the `当前` page hangs its standing doors on.
 *
 * The band over the column is this page's detail switch: what still counts opens the page, and the
 * archived sentences join only when the reader asks — the same lean/full pair the issues and spark
 * pages carry, on the same band.
 *
 * The write side lives in the shell: adding, archiving, and reviving all go up through the
 * callbacks here, and whether the write landed is said by the callback's return value; delete only
 * hands the entry back to the shell — the confirm modal belongs to the shell. This pane never
 * touches the gateway itself.
 */
import * as React from 'react'
import type { InstructionScope } from '../host/gateway.ts'
import type { CycleReading, InstructionReading, ProjectReading } from '../model/index.ts'
import { dayParts, groupInstructions } from '../model/index.ts'
import { LaunchCorner } from './launch-corner.tsx'
import type { Translate } from './locale.ts'
import { useT } from './locale.ts'
import { lineName } from './nodes.ts'
import { dayLabel, instructionScopeWord, timeOf } from './words.ts'
import { PaneFrame, Pill, useCornerForm } from './widgets.tsx'

/** The global entry's own scope value: first on the scope table, and where the picker starts. */
const GLOBAL_VALUE = 'global'

/** The three things the scope picker needs per entry: the scope word, which line, which cell. */
interface ScopeChoice {
  readonly value: string
  readonly label: string
  readonly scope: InstructionScope
  readonly cycle: string
}

/**
 * Which entries the scope picker lists, and in which order: global, then the record's lines.
 *
 * The sentence has two levels to pick between — the whole project, or one line — and nothing
 * narrower: what one cell needs is said in that cell's own spec, so the picker offers no entry for
 * it.
 *
 * The global entry stands first, which is also what the picker falls back to when the previously
 * picked line is gone. A line's own id is a record's word and is carried through as it stands.
 */
function scopeChoices(t: Translate, cycles: readonly CycleReading[]): readonly ScopeChoice[] {
  const out: ScopeChoice[] = [{ value: GLOBAL_VALUE, label: t('common.global'), scope: 'global', cycle: '' }]
  for (const cycle of cycles) {
    out.push({ value: `cycle:${cycle.id}`, label: lineName(cycle.title, cycle.id), scope: 'cycle', cycle: cycle.id })
  }
  return out
}

/**
 * The full layout of the notes pane: the reading column plus the record-one corner.
 * @param props - Visibility, whether to collapse to one sentence, the reading at this moment with
 *   the record's lines, whether the archived history joins the column, and where the add, archive,
 *   revive, and delete actions go.
 */
export function NotesPane(props: {
  readonly active: boolean
  readonly noNodes: boolean
  readonly project: ProjectReading | null
  /** Whether the archived entries join the column, and the press that flips it — the pane's own control, the way the issues and spark pages carry theirs. */
  readonly showArchived: boolean
  readonly onShowArchived: (on: boolean) => void
  readonly onAdd: (text: string, scope: InstructionScope, cycle: string) => Promise<boolean>
  readonly onArchive: (id: string) => void
  readonly onRevive: (id: string) => void
  readonly onDelete: (instruction: InstructionReading) => void
}): React.ReactElement {
  const t = useT()
  /* The record's lines come from the reading itself, not from a second prop carrying the same
   * state: the scope picker cannot list a line the ledger beside it was not read with. */
  const cycles = props.project?.cycles ?? []
  const instructions = props.project?.instructions ?? []
  const live = instructions.filter((entry) => entry.standing).length
  const archived = instructions.length - live
  return (
    <PaneFrame id="notes" active={props.active} noNodes={props.noNodes} fill className="superworker-notes superworker-corner-host">
      {props.project === null ? null : (
        <React.Fragment>
          {/* The band stands only while there is archived history to switch in: over a record whose
           * sentences are all in force, the lean/full pair would draw a choice the page does not
           * offer — the same rule the spark page's band follows. */}
          {archived === 0 ? null : (
            <section className="superworker-band">
              <div className="superworker-seg" role="group" aria-label={t('notes.detail-level.aria')}>
                <button
                  type="button"
                  className="superworker-segbtn"
                  aria-pressed={!props.showArchived}
                  title={t('notes.count.tip', { state: t('notes.state.live'), count: live })}
                  onClick={() => props.onShowArchived(false)}
                >
                  {t('pool.lean')}
                </button>
                <button
                  type="button"
                  className="superworker-segbtn"
                  aria-pressed={props.showArchived}
                  title={t('notes.count.tip', { state: t('notes.archived-mark'), count: archived })}
                  onClick={() => props.onShowArchived(true)}
                >
                  {t('pool.full')}
                </button>
              </div>
              {/* The two readings the band counts are the two buckets the filter separates, so they
               * read the same whether the history is on the page or held back — what the pressed
               * segment says is which of them the column is holding. */}
              <div className="superworker-count">
                {live === 0 ? null : <Pill cls="is-open" n={live} label={t('notes.state.live')} />}
                <Pill cls="" n={archived} label={t('notes.archived-mark')} />
              </div>
            </section>
          )}
          <div className="superworker-scroll" id="notes-scroll" role="region" aria-label={t('notes.scroll.aria')} tabIndex={0}>
            <InstructionBook
              project={props.project}
              showArchived={props.showArchived}
              onArchive={props.onArchive}
              onRevive={props.onRevive}
              onDelete={props.onDelete}
            />
          </div>
        </React.Fragment>
      )}
      {props.project === null ? null : (
        <LaunchCorner pinLabel={t('notes.launch.pin')}>
          {(close, open) => <InstructionForm cycles={cycles} onAdd={props.onAdd} close={close} open={open} />}
        </LaunchCorner>
      )}
    </PaneFrame>
  )
}

/**
 * The record-one form, unfolded out of the corner's own disc: scope, the sentence, and the two
 * presses.
 *
 * Enter sends the sentence, Shift+Enter breaks a line; the words are cleared and the corner folds
 * back only once the write lands — if the tool refuses, the user's own words stay in place, ready
 * to be revised.
 */
function InstructionForm(props: {
  readonly cycles: readonly CycleReading[]
  readonly onAdd: (text: string, scope: InstructionScope, cycle: string) => Promise<boolean>
  /** The corner's own fold: a landed write closes its corner with it. */
  readonly close: () => void
  /** Whether the fold stands: the first field is waiting for the reader the moment it does. */
  readonly open: boolean
}): React.ReactElement {
  const t = useT()
  const [text, setText] = React.useState('')
  const [picked, setPicked] = React.useState(GLOBAL_VALUE)
  const box = React.useRef<HTMLTextAreaElement | null>(null)
  const choices = scopeChoices(t, props.cycles)
  /* The previously picked entry may be gone from the record; the global entry always stands first. */
  const chosen = choices.find((one) => one.value === picked) ?? choices[0] as ScopeChoice
  React.useEffect(() => {
    if (props.open) box.current?.focus()
  }, [props.open])

  const { busy, submit } = useCornerForm({
    filled: text.trim().length > 0,
    focus: () => box.current?.focus(),
    send: () => props.onAdd(text.trim(), chosen.scope, chosen.cycle),
    clear: () => setText(''),
    close: props.close,
  })

  return (
    <form className="superworker-ofab-form superworker-unfold" onSubmit={(event) => { event.preventDefault(); submit() }}>
      <span className="superworker-pick">
        <select
          aria-label={t('notes.scope.aria')}
          value={chosen.value}
          disabled={busy}
          onChange={(event) => setPicked(event.target.value)}
        >
          {choices.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
        </select>
      </span>
      <textarea
        ref={box}
        className="superworker-textin superworker-ofab-words"
        placeholder={t('notes.text.placeholder')}
        aria-label={t('notes.text.aria')}
        autoComplete="off"
        value={text}
        disabled={busy}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            submit()
          }
        }}
      />
      <div className="superworker-ofab-foot">
        <button type="button" className="superworker-mini" onClick={props.close} disabled={busy}>{t('common.cancel')}</button>
        <button type="submit" className="superworker-btn" disabled={busy}>{t('notes.add')}</button>
      </div>
    </form>
  )
}

/** The instructions cell: one card per sentence, in the ledger's own order. */
function InstructionBook(props: {
  readonly project: ProjectReading
  readonly showArchived: boolean
  readonly onArchive: (id: string) => void
  readonly onRevive: (id: string) => void
  readonly onDelete: (instruction: InstructionReading) => void
}): React.ReactElement {
  const t = useT()
  const { project } = props

  /* Archived entries are held back by default: what still counts now is what a screen shows first.
   * The band's own segment puts them back into the column, their actions still usable. */
  const visible = props.showArchived
    ? project.instructions
    : project.instructions.filter((entry) => entry.standing)
  if (project.instructions.length === 0) {
    return <p className="superworker-innone">{t('notes.empty')}</p>
  }
  if (visible.length === 0) {
    return <p className="superworker-innone">{t('notes.empty-live')}</p>
  }
  /* The ledger's own order, kept whole: the model sorts every scope bucket (counting sentences
   * first, newly spoken ones first) and the buckets stand in the record's own order, globals
   * first — flattening the buckets is a reading, not a re-sort. */
  const ordered = groupInstructions(project.cycles, visible).flatMap((group) => group.entries)
  /* A cycle-scoped card names its line the record's way — the same word the scope picker offers —
   * falling back to the id for a line the reading no longer carries. */
  const nameOf = (cycleId: string): string => {
    const cycle = project.cycles.find((one) => one.id === cycleId)
    return cycle === undefined ? cycleId : lineName(cycle.title, cycle.id)
  }
  return (
    <div className="superworker-ins-stack">
      {ordered.map((entry) => (
        <InstructionCard
          key={entry.id}
          entry={entry}
          at={project.at}
          nameOf={nameOf}
          onArchive={props.onArchive}
          onRevive={props.onRevive}
          onDelete={props.onDelete}
        />
      ))}
    </div>
  )
}

/**
 * One instruction card: the sentence itself, then the record's own annotation when it wrote one,
 * and the foot — scope, state, and day at the left, the archive and delete hands at the right,
 * out of the ink until the pointer or the keyboard reaches the card.
 */
function InstructionCard(props: {
  readonly entry: InstructionReading
  readonly at: Date
  /** A cycle scope's name, resolved the record's way; the id for a line the reading no longer carries. */
  readonly nameOf: (cycleId: string) => string
  readonly onArchive: (id: string) => void
  readonly onRevive: (id: string) => void
  readonly onDelete: (instruction: InstructionReading) => void
}): React.ReactElement {
  const t = useT()
  const { entry, at } = props
  const moment = entry.inForce ? entry.saidAt : (entry.closedAt ?? entry.saidAt)
  const mark = entry.inForce ? t('notes.state.live') : entry.standing ? t('notes.out-of-scope') : t('notes.archived-mark')
  const said = entry.inForce ? t('notes.said-at') : t('notes.said-mark', { mark })
  const day = dayLabel(t, dayParts(moment, at))
  return (
    <article className={`superworker-ins${entry.inForce ? '' : ' is-out'}`}>
      <div className="superworker-ins-text">{entry.text ?? ''}</div>
      {entry.note === undefined ? null : <div className="superworker-ins-note">{entry.note}</div>}
      <div className="superworker-ins-foot">
        <span className="superworker-ins-meta" title={`${said} ${timeOf(t, moment, at)}`}>
          <span className="superworker-tag">{instructionScopeWord(t, entry, props.nameOf)}</span>
          <span className="superworker-ins-mark">{mark}</span>
          {day.length === 0 ? null : <span className="superworker-num">{day}</span>}
        </span>
        <span className="superworker-ins-acts">
          {entry.standing
            ? <button type="button" className="superworker-mini" title={t('notes.archive.tip')} onClick={() => props.onArchive(entry.id)}>{t('common.archive')}</button>
            : <button type="button" className="superworker-mini" title={t('notes.revive.tip')} onClick={() => props.onRevive(entry.id)}>{t('common.revive')}</button>}
          <button
            type="button"
            className="superworker-mini"
            title={t('notes.delete.tip')}
            onClick={() => props.onDelete(entry)}
          >
            {t('common.delete')}
          </button>
        </span>
      </div>
    </article>
  )
}
