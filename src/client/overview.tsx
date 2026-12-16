/**
 * The overview's windows: the reading of this moment, drawn.
 *
 * What comes in is the reading (`OverviewReading`) and the fetch beat's moment — nothing is
 * fetched here and no reading is judged again; the pane measures its own stage, lays the windows
 * out with `overview-geom`, and draws. Each motion is bound to exactly one fact, and the facts are
 * diffed between consecutive readings, never invented:
 *
 * - leave — the set lost one; the pane folds as it lingers — the rows up into the title line, then
 *   the sliver away sideways — and when the span has run, the page loses it. A child that ended
 *   leaves this way: the reading stops drawing it the moment its session stops running, so it is
 *   never kept as a finished window;
 * - fresh row — one window's newest row is not the row it was (growth, or the cut that replaced
 *   the top row when the newest arrived);
 * - enter — a child joined the set: it grows out of the dispatch row that opened it, from that row's
 *   own leaving point, so the window is seen coming from where it actually came from. The main
 *   window has no source to come from — it is the conversation this pane is about, so it was
 *   already here — and only fades in;
 * - breathing border — the main window's node stands at a person's gate: it is waiting for the reader
 *   to say yes. It loops by itself; being seen is its whole job.
 *
 * A wholesale replacement is not a set that lost a window: when the main window is a different
 * conversation, the old panes are not held for a fold, they are gone, and the new cast is simply
 * here — nothing of another cast arrives.
 *
 * The one replacement that is a motion is the **hand-over**: a page that left the line and a line
 * that went on without it. The stage is moved by the line itself — the step it was drawing finished
 * and left, and another step is now being worked — so the page folds away in the boxes it last drew
 * in while the page that replaces it grows where it stands, and the rail's lit bar moves with them
 * in the same frame. Nothing travels between the two pages: one cast replacing another has no
 * source point, and the fold is the whole of the leaving. The reading says which switches these
 * are (`OverviewMainFrom`): a person's pick and a changed seat are asks, and they keep their
 * instant swap.
 *
 * A window's state is one drawing per fact, and the person's gate stands first. At a gate
 * (`waiting` — a checkpoint or a manual node; the drawing never asks which, and nothing here keys a
 * state to one of those two modes) it wears the amber breathing border and nothing else: no veil, no
 * mark. Otherwise the frame follows the record's own verdict, never the quiet: the check belongs to
 * `delivered`, and `alert` — work owed, nobody doing it, and the conversation not ended by itself —
 * is the frame itself, in the break's ink. The frame also states the ordinary flow: a window in
 * hand wears the link ink and one whose work was handed in the success ink, at the quieter mix the
 * stage gives what is not an exception — so the map's card and the stage's window say the same word
 * in the same hue. A border is read before any glyph, so the frame is the state's own drawing on a
 * child as much as on the window this panel lives in: the debt is the same debt whoever left it,
 * and the one red frame says it. A conversation that merely went quiet, with no verdict on the
 * record, changes nothing about its frame.
 *
 * What the frame leaves out is *why*, and that is one line's work: a glyph and a short word, centred
 * on the band's middle, saying how the conversation's last turn ended in a few syllables — the same
 * middle the check takes, so a verdict is always found in one place. The word says only that much;
 * the conversation behind the press carries the detail, which is why no hover and no caption repeats
 * it.
 *
 * The veil is what a stopped conversation wears: its rows stay where they stand, said dimmer. It
 * answers one fact and only one — the conversation is no longer the live subject — so a window that
 * stopped owing work is veiled exactly like one that stopped delivered or one waiting at a person's
 * gate, and the frame's own ink is what tells those apart: the check for work handed in, the red
 * frame and its one word for a break, the amber breath for a gate. A running window is the only one
 * whose rows stay sharp, because there they are the reading itself.
 *
 * A notice drawn over a feed — the fault line a break carries — stands on a band of the window's own
 * ground. That is the rule for anything this drawing centres over rows: the rows are context, and a
 * word laid straight over passing text is read against whatever happens to sit under it.
 *
 * The check and the veil are the main window's alone — a child that finished is no longer a window
 * at all.
 *
 * A running child turns the small ring in its cell, half the border's pace — that is the whole of
 * what "still moving" says. Neither the ring nor any other fact reaches for the border: the amber
 * breath belongs to the gate and the red frame to a break, so a window that sent work out and is
 * waiting for it back says nothing but its ring.
 *
 * A window answers a press with the conversation it stands for — the move the map's cards already
 * make — and its whole face is the target, because a finger has nowhere small to land. Whether a
 * window may be pressed at all is the panel's admission (`WindowGo`): a conversation this machine
 * cannot open keeps the drawing and nothing else, so no press can ever go nowhere.
 *
 * One reading, two drawings. The feed above is the conversation as it happened: a line per event,
 * carrying the file it touched and the command it ran. The concise drawing folds those same rows into
 * one line per step and one line per answer — `model/brief.ts` says which line is which, `brief.ts`
 * says it — and the switch between the two stands on the pane's own corner. That is the node page's
 * arrangement, for the same reason: which drawing is in front is where the reader was, so the pane
 * holds it and the browser tab remembers it, and the model is not told at all. Nothing of the
 * concise drawing is new geometry either: its lines are counted in the same rows the boxes are
 * measured over, so a window whose work fits in one line is a window one line tall.
 *
 * A window's id is wiring, not words: it rides a `data-window` attribute and never prints.
 */
import * as React from 'react'
import type {
  BriefRow,
  OverviewEnding,
  OverviewReading,
  OverviewRow,
  OverviewRowKind,
  OverviewWindow,
} from '../model/index.ts'
import { briefRowsOf, secondsBetween } from '../model/index.ts'
import {
  BORN_BASE_W,
  BORN_SCALE,
  CHILD_FOOT,
  CHILD_HEAD,
  BOX_BORDER,
  FAULT_MARK,
  FEED_LEFT,
  FEED_RIGHT,
  HEAD_RIGHT,
  LINK_DOT_R,
  MAIN_FOOT,
  MAIN_HEAD,
  MARK_CHECK,
  MARK_CHECK_STROKE,
  MARK_SCRIM,
  RAIL_LEFT,
  RING_SIZE,
  ROW_H,
  SPILL_DOTS,
  layoutFault,
  layoutBirth,
  layoutLink,
  layoutMark,
  layoutOverview,
  layoutRing,
  layoutSpill,
  railBarWidth,
  type OverviewBox,
  type OverviewLink,
  type StageSize,
} from './overview-geom.ts'
import { useTimedMarks } from './timed-marks.ts'
import { sameList, withoutKey } from './store.ts'
import { useT, type Translate } from './locale.ts'
import { CheckGlyph, FaultGlyph, PauseGlyph } from './marks.tsx'
import { useRowPress } from './widgets.tsx'
import { elapsedOf, sourceWord } from './words.ts'
import type { WordKey } from './locales/index.ts'
import { briefLineOf } from './brief.ts'
import { OverviewModeControl } from './overview-mode.tsx'
import type { OverviewMode } from './prefs.ts'

/**
 * A settled row's identity: the record's moment, the row's kind and the call it folds, one string
 * that both the feed's keys and the fresh judgment read, so the two can never disagree about which
 * row is which. A row without a moment (a live tail is not an event of its own) says nothing.
 */
function rowKeyOf(row: OverviewRow): string {
  return row.at === undefined ? '' : `${row.at}:${row.kind}:${row.callId ?? ''}`
}

/** How long the leave's fold runs, and a breath past it before the page loses the pane. The fold
 * itself lives in the sheet. */
const LEAVE_SPAN_MS = 380

/** How long the survivors take to reach the numbers the folded window freed. A fold says one window
 * left the set; the room closing up is that same fact seen in the rest of the stage, so it is spent
 * rather than snapped — but only here, on a leave's own account, never on a re-measure. */
const SETTLE_SPAN_MS = 200

/** How long the entrance runs. The mark is held for exactly this span: an entrance is a beat, and a
 * window that kept the mark would replay its growth every time anything else redrew the stage. */
const ENTER_SPAN_MS = 260

/** How long a fresh row wears its mark: the entrance's own span, so a beat that lands between two
 * arrivals cannot strip the mark mid-animation. */
const FRESH_SPAN_MS = 240

/** How long the opening's growth is spent for: a breath past the sheet's own expansion, so a second
 *  batch of rows landing right behind the first belongs to the same growth rather than snapping. */
const GROW_SPAN_MS = 360

/** How long a window may stand in its provisional box at the longest. A window that never reads a row
 *  is written off after this: what the opening waits for is the panel's own read of the sessions, and
 *  that is over by now — a re-measure after it must never be spent. */
const OPENING_MAX_MS = 3000

/** How far the opening's shed timer waits past the deadline it was set for: a draw in between sheds
 *  the mark first, so the timer is the backstop that ends the wait, never the thing that cuts the
 *  growth short. */
const OPENING_PAD_MS = 40

/** The single marks' names in the shared registry: the stage's own arrival, the hand-over's, and the
 *  room closing up when a fold has run. */
const STAGE_MARK = 'stage'
const HAND_MARK = 'hand'
const SETTLE_MARK = 'settle'
/** The closing page's fold in its own registry: one page, one span. */
const PAST_MARK = 'past'

/** The stage before it has been measured: no box at all, which is what a pane behind another tab
 *  has. State and guard start on the same object, so the first measurement of a hidden pane is the
 *  no-change the guard is there to recognise. */
const NO_STAGE: StageSize = { width: 0, height: 0 }

/** No concise lines at all: what the pane holds while the full drawing is in front. One frozen map,
 *  so the switch between the two drawings is one comparison and the memos below keep their identity. */
const NO_BRIEF: ReadonlyMap<string, readonly BriefRow[]> = new Map()

/**
 * What one press on a window may do: the map's own two hands (`CardGo`), asked of a session instead
 * of a node — a window *is* a conversation, and whether this machine can open it is the panel's
 * reading (`panel.tsx`), never this drawing's.
 */
export interface WindowGo {
  /** Where the window's conversation goes, or null when this machine cannot open it: a window that stays a drawing. */
  targetOf(session: string): string | null
  open(target: string): void
}

const ROW_WORDS: Readonly<Record<OverviewRowKind, WordKey>> = {
  input: 'overview.row.input',
  think: 'overview.row.think',
  read: 'overview.row.read',
  write: 'overview.row.write',
  run: 'overview.row.run',
  output: 'overview.row.output',
  dispatch: 'overview.row.dispatch',
  fail: 'overview.row.fail',
  tool: 'overview.row.tool',
}

const WEIGHT_WORDS: Readonly<Record<'light' | 'standard', WordKey>> = {
  light: 'overview.weight.light',
  standard: 'overview.weight.standard',
}

/** The two person-waiting modes' gate words, said the same way on every view. */
function modeWordOf(mode: string): WordKey {
  if (mode === 'checkpoint') return 'gate.checkpoint'
  if (mode === 'manual') return 'gate.manual'
  return 'overview.mode.auto'
}

function readingsOf(t: Translate, window: OverviewWindow): string | null {
  if (window.weight === null || window.mode === null) return null
  /* The slot's one suffix says where the cell came from when the record says so: a plugin-laid cell
   * wears its source word in the mode word's place — the same slot, no second line, no badge. A cell
   * the plan itself named keeps the mode word, and a cell with neither is not drawn at all. */
  const said = window.insertedBy !== undefined ? sourceWord(t, window.insertedBy) : t(modeWordOf(window.mode))
  const line = `${t(WEIGHT_WORDS[window.weight])} · ${said}`
  /* A cell put out to wait is a person being owed, and its mode does not say so — a shelved `auto` cell
     still reads `auto`. The gate's word rides this caption line, which is where the other two gates
     already say themselves through their mode; there is one word for it, and it is the state's own. */
  const gated = window.waiting === true && window.mode !== 'manual' && window.mode !== 'checkpoint'
  return gated ? `${line} · ${t('state.shelved')}` : line
}

/**
 * The one short word a broken window's fault line says: why this step stands as a break, in the
 * fewest syllables the reader can still tell apart.
 *
 * Two different questions arrive here and they are answered differently. When the conversation's own
 * turn carries a reason, that reason is the word — DSH states it verbatim (`OverviewEnding`), so this
 * is a reading of exact words and never a guess. When the turn closed **by itself** and the cell still
 * handed nothing in, the log has no word to offer: `completed` there means the model stopped talking,
 * not that the work was delivered, and this is precisely the break the log cannot name. So it says
 * what the reader needs — the step stopped before it was done — rather than repeating a word that
 * would read as success. A turn the conversation closed itself never reaches this table as a break
 * unless that is the fact, and a log carrying no ending at all reads as the one word for an end
 * without account.
 */
function faultWordOf(ending: OverviewEnding | undefined): WordKey {
  if (ending === undefined || ending.kind === 'completed') return 'overview.fault.before'
  if (ending.kind === 'aborted') {
    if (ending.cause === 'user') return 'overview.fault.user'
    if (ending.cause === 'disposed') return 'overview.fault.disposed'
    return 'overview.fault.other'
  }
  if (ending.kind === 'interrupted') return 'overview.fault.interrupted'
  if (ending.kind === 'error') return 'overview.fault.error'
  return 'overview.fault.other'
}

/** The row's own mark, one small drawing per kind, the way the state marks are drawn. */
function KindMark(props: { readonly kind: OverviewRowKind }): React.ReactElement {
  switch (props.kind) {
    case 'input':
      /* The prompt's own glyph: the caret a reader types after, in the panel's 12-unit box like every
       * other mark. It is the one row that is not the conversation's, and it says so in the one place
       * a reader's eye stops first — before the words. */
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M3.2 3.4 5.9 6 3.2 8.6" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M6.8 8.6h2.2" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
        </svg>
      )
    case 'think':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="1" />
          <circle cx="6" cy="6" r="1" fill="currentColor" />
        </svg>
      )
    case 'read':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.4 4.4h7.2M2.4 7.6h4.8" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
        </svg>
      )
    case 'write':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <rect x="2.6" y="2.6" width="6.8" height="6.8" fill="none" stroke="currentColor" strokeWidth="1" />
          <path d="M5.2 6.8 9.8 2.2" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
        </svg>
      )
    case 'run':
      /* A solid play triangle, the only filled mark in the set: a filled shape keeps the command's
       * row apart from `input`'s hollow caret, the near twin both read as at 12px. */
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M3.9 3.1 8.7 6 3.9 8.9Z" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      )
    case 'output':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.6 7v2.4h6.8V7" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M6 2.4v3.8M4.4 4.6 6 6.2l1.6-1.6" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'dispatch':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M4.3 6 8 3.4M4.3 6 8 8.6" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
          <circle cx="3" cy="6" r="1.3" fill="currentColor" />
          <circle cx="9.2" cy="3.4" r="1.3" fill="currentColor" />
          <circle cx="9.2" cy="8.6" r="1.3" fill="currentColor" />
        </svg>
      )
    case 'fail':
      /* The failed circle: the same glyph the fault line on a broken window stands — one drawing, two places, one meaning. */
      return <FaultGlyph stroke={1} size={12} />
    case 'tool':
      return (
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M6 2.2 9.8 6 6 9.8 2.2 6Z" fill="none" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      )
  }
}

/* The verdict marks a window carries are the shared glyphs (`marks.tsx`) — the very ones the detail
 * rows stand up (`StateMark`) and the ones this overview stands itself, on its seal and its fault
 * line; the map's cards wear none of them, a card speaking through its frame's color and its gate
 * word instead. The pen each place takes is its own: the seal's sizes and stroke are this stage's
 * geometry's (`MARK_CHECK`, `MARK_CHECK_STROKE`), the small marks' are their own. */

/** The one mark a concise step wears: a hollow ring, saying "this line is a step" and nothing more.
 *  The full drawing gives every row a mark of its kind, because there are nine kinds and which one a
 *  row is says what happened; this drawing has two, so the mark's whole job is telling them apart,
 *  and a shape that names no tool keeps the line quiet. */
function StepMark(): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <circle cx="6" cy="6" r="3.6" fill="none" stroke="currentColor" strokeWidth="1" />
    </svg>
  )
}

/** One window's feed: the rows it holds, newest at the bottom, the top fading when the room ran out.
 *  Which list it draws is the reader's pick: the window's own rows, or the lines the concise drawing
 *  folds them into. The frame, the fade and the veil are the same either way — one window, two
 *  distances from it. */
function Feed(props: {
  readonly window: OverviewWindow
  /** The concise drawing's lines, or null when this window is drawn whole. */
  readonly brief: readonly BriefRow[] | null
  /** How many rows the box has room for; past it the top row fades out. */
  readonly room: number
  /** Whether this window's newest row arrived on this beat. */
  readonly fresh: boolean
  /** Whether the conversation is over and its frame says nothing: the rows stay where they stand, said dimmer. */
  readonly veiled: boolean
  readonly head: number
  readonly foot: number
}): React.ReactElement {
  const brief = props.brief
  const count = brief === null ? props.window.rows.length : brief.length
  return (
    <div
      className={`superworker-ofeed${count > props.room ? ' is-fade' : ''}${props.veiled ? ' is-veiled' : ''}`}
      style={{ left: FEED_LEFT, right: FEED_RIGHT, top: props.head, bottom: props.foot }}
    >
      {brief === null
        ? <FullRows window={props.window} fresh={props.fresh} />
        : <BriefRows rows={brief} fresh={props.fresh} />}
    </div>
  )
}

/** The feed whole: one line per event, and the streaming step's tail redrawn at the animation frame.
 *  A live row is the step's own tail, and its clip is the sheet's head-crop — the newest words stay on
 *  the line's end, while the row's word stays whole outside that clip: which buffer is speaking is not
 *  a thing the crop is allowed to eat. */
function FullRows(props: {
  readonly window: OverviewWindow
  readonly fresh: boolean
}): React.ReactElement {
  const t = useT()
  const rows = props.window.rows
  /* The row's own identity keys it, so an update of a row's words lands in the same box it already
   * stood in. A key off the list's position remounts the row the moment the list shifts, and the
   * entrance mark it may carry replays from zero — which reads as a blink on every beat the newest
   * row's words move. A live tail is the buffer's own slice, one per kind while it stands, so its
   * kind keys it; a settled row too old to carry its moment falls back to its place; and a
   * collision — two rows of one moment and kind — yields its place a plus. */
  const seen = new Set<string>()
  const keyed = rows.map((row, index) => {
    const base = row.live === true
      ? `live:${row.kind}`
      : row.at === undefined
        ? `row:${index}`
        : rowKeyOf(row)
    let key = base
    while (seen.has(key)) key = `${key}+`
    seen.add(key)
    return { row, key, last: index === rows.length - 1 }
  })
  return (
    <>
      {keyed.map(({ row, key, last }) => (
        /* No hover title on a row: the row is a reading and a press away from the conversation itself,
           and a tooltip full of build paths over a long thought is noise over a page read at a glance
           — the window opens the whole thing for whoever needs it. */
        <div
          key={key}
          className={`superworker-orow is-${row.kind}${row.live === true ? ' is-live' : ''}${last && props.fresh ? ' is-fresh' : ''}`}
        >
          <KindMark kind={row.kind} />
          <span className={`superworker-orow-t${row.live === true ? ' is-live' : ''}`}>
            {row.live === true
              ? (
                <>
                  <span className="superworker-orow-w">{`${t(ROW_WORDS[row.kind])} · `}</span>
                  <span className="superworker-orow-cut">
                    <span className="superworker-orow-live">{row.text}</span>
                  </span>
                </>
              )
              : `${t(ROW_WORDS[row.kind])} · ${row.text}`}
          </span>
        </div>
      ))}
    </>
  )
}

/** The feed at a distance: one line per step, one line per answer, and nothing else.
 *
 *  The step's line carries the one mark and the words `brief.ts` builds; the answer's line carries
 *  neither — it is the conversation's own text, and the reading ink alone says so. There is no
 *  head-crop here and no jumping tail: an answer being written is read from its beginning, so the
 *  line stands still while the words arrive. */
function BriefRows(props: {
  readonly rows: readonly BriefRow[]
  readonly fresh: boolean
}): React.ReactElement {
  const t = useT()
  return (
    <>
      {props.rows.map((row, index) => (
        <div
          key={row.key}
          className={`superworker-orow is-${row.kind}${index === props.rows.length - 1 && props.fresh ? ' is-fresh' : ''}`}
        >
          {row.kind === 'step' ? <StepMark /> : null}
          <span className="superworker-orow-t">{briefLineOf(t, row)}</span>
        </div>
      ))}
    </>
  )
}

/**
 * A window's span as this drawing says it. A window still running is measured to the display's own
 * ticking moment — that number has to keep counting while no frame moves, and the reading's own moment
 * is the fetched frame's, which stays put. A window that stopped is measured to the moment it stopped,
 * and a page drawn only for its own fold keeps the reading it was drawn with.
 */
function spanOf(pane: OverviewWindow, now: number, still: boolean): number | null {
  if (still || pane.settled === true) return pane.elapsedSeconds
  return secondsBetween(pane.startedAt, new Date(now))
}

/** One window pane: the main window wears its nameplate outside the frame, a child keeps its title line inside. */
function WindowPane(props: {
  readonly box: OverviewBox
  readonly window: OverviewWindow
  readonly main: boolean
  readonly leave: boolean
  readonly fresh: boolean
  /** The stopwatch beat the drawing is measured from, in epoch milliseconds: the running span's own moment. */
  readonly now: number
  /** The flight this window is flying — shift, size, and where it is aimed — or nothing when it did
   *  not just join; the start frame is read once, on the joining beat, and never re-read. */
  readonly born: { readonly dx: number; readonly dy: number; readonly s: number } | undefined
  /** Whether this window is still reaching its real box: its first box is measured over no rows, so
   *  the growth out of it is spent on the way rather than snapped. */
  readonly grow: boolean
  /** The lines the concise drawing draws this window with, or null when it is drawn whole. */
  readonly brief: readonly BriefRow[] | null
  /** Whether this window states the record's verdict (the check, the break, the gate). A page the
   *  line handed on from is drawn plainly: its last reading is one beat old, and the verdict that
   *  ended it belongs to the page the stage now stands on. */
  readonly verdict?: boolean
  /** Where a press on this window goes; null when nothing on this machine may be pressed. */
  readonly go: WindowGo | null
}): React.ReactElement {
  const t = useT()
  const { box, window: pane } = props
  const reads = props.verdict !== false
  const readings = readingsOf(t, pane)
  const head = props.main ? MAIN_HEAD : CHILD_HEAD
  const foot = props.main ? MAIN_FOOT : CHILD_FOOT
  /* The conversation this window stands for, admitted by the panel: a window this machine cannot open
   * stays the drawing it was — no role, no tab stop, no press, no cursor. */
  const target = props.go === null ? null : props.go.targetOf(pane.id)
  /* A press travels the browser's own activation road — `click`, which a mouse, a pen, a finger and a
   * keyboard all end at; `mousedown` alone would be the mouse's road only. The pane wears the button
   * role instead of being a `<button>` because it holds block content (a nameplate, a feed of rows, a
   * verdict mark) that a button may not legally contain, and its box, ink and motion are the
   * geometry's. The whole face is the target: the nameplate, the title line, the rows, and the mark
   * standing over them are all children here, so even the mark's own hover title never eats a press.
   * The road itself is the shared row press (`widgets.tsx`), the same one the board's rows take; the
   * window says no hover title of its own — its inner lines carry the words. */
  const pressable = useRowPress({
    admitted: target !== null,
    label: pane.title ?? t('overview.window.aria'),
    press: () => {
      if (target !== null) props.go?.open(target)
    },
  })
  /* The states a window wears, one drawing per fact and the person's gate first. A gate — a checkpoint
   * or a manual node, the reading does not say which and this drawing never asks — is why its
   * conversation stopped, so the window breathes amber and carries no check. The rest reach both
   * windows: a leg that stopped with its work still owed is a ghost, and it is drawn broken exactly
   * like the conversation this panel lives in — the debt is the same debt whoever left it. */
  const atGate = reads && pane.waiting === true
  /* The check is the record's delivery and nothing else. A conversation that merely went quiet has
   * not handed anything in, and earns no mark at all. */
  const handed = reads && props.main && !atGate && pane.delivered === true
  /* The broken leg: work is owed, nobody is doing it, and the conversation did not just yield to a
   * leg of its own. It is drawn by its frame, not by a mark inside it — the whole window is the one
   * drawing, and a red border is read sooner than any glyph. */
  const broken = reads && !atGate && !handed && pane.alert === true
  /* The veil answers one fact: this conversation has a verdict, and the verdict is what the reader
   * acts on — so its rows are context and step back. Three verdicts wear it — work handed in, a
   * break, a person's gate — and the frame's ink is what tells them apart. The veil follows the
   * verdict and never the stop alone: a window whose conversation has finished before the record has
   * spoken about it (the beat between a last turn and the settle that follows it, or a stop nothing
   * was ever written down for) has said nothing yet, and its rows are all it has to say — fading them
   * left a window that looked finished, veiled, with no mark on it at all. The gate is read off its
   * own fact rather than off `settled`, because a gate is a person being owed whether or not the
   * conversation behind it happens to be quiet. */
  const veiled = atGate || handed || broken
  /* The mark a window's cell carries: the check for work handed in, the pause for a word owed to a
   * person. Both take the band's middle, the same 44 square and the same pen, because they are one
   * verdict at two shapes — the reader who learned where the check stands finds the gate there too,
   * and the shape alone tells the two apart. A break states none: its frame is the whole drawing. */
  const mark = handed || atGate
    ? layoutMark({
      width: box.width,
      height: box.height,
      head,
      foot,
      size: MARK_CHECK,
      stroke: MARK_CHECK_STROKE,
    })
    : undefined
  /* The one line a broken window says: the fault's glyph and its short word, centred on the band's
   * middle — the same middle the check takes, so the eye that learned where a verdict lives finds
   * this one there too. The word says only how the turn ended; the conversation behind the press
   * carries the detail, which is why the line keeps it to a few syllables in every language. */
  const fault = broken
    ? layoutFault({ width: box.width, height: box.height, head, foot })
    : undefined
  /* The ring says "still moving" on both windows — the conversation this panel lives in is as much a
   * thing that runs as a leg it dispatched, and a reader who has to look for the spinner only on some
   * windows learns to stop looking. Only two windows wear none: one whose conversation stopped, and
   * one at a person's gate, where the gate's own breath is already the mark. */
  const moving = !atGate && pane.settled !== true
  const ring = !props.main && moving ? layoutRing({ width: box.width }) : undefined
  /* A window that just joined grows out of the point it came from: how far it must travel to stand
   * where the geometry puts it, and how small it starts on the way. A child grows from the dispatch
   * row that opened it; the main window and any unanchored child have no source and only fade. The
   * three numbers are read once, by the stage, on the beat the window joined — a flight already in
   * the air is not re-aimed by a re-measure under it, and the render only reads what is already
   * flying. */
  const born = props.born
  const cls = [
    'superworker-opane',
    props.main ? 'is-main' : 'is-child',
    props.leave ? 'is-leave' : '',
    born === undefined ? '' : 'is-born',
    props.grow ? 'is-grow' : '',
    atGate ? 'is-wait' : '',
    broken ? 'is-broken' : '',
    handed ? 'is-done' : '',
    moving ? 'is-run' : '',
    target === null ? '' : 'is-go',
  ]
    .filter((one) => one.length > 0)
    .join(' ')
  return (
    <section
      className={cls}
      data-window={pane.id}
      style={{
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
        /* The fold's own numbers, read by the sheet's keyframes from wherever the pane stands: the
         * box it holds now, and the title line it folds down to when it goes. The keyframes are the
         * one place a pane's box may be animated — inline styles cannot be keyframed to, so the box
         * hands its own values over as vars. An entering window hands over its own way there in the
         * same place: the shift from its source point, and the size it starts at. */
        '--superworker-pane-w': `${box.width}px`,
        '--superworker-pane-h': `${box.height}px`,
        '--superworker-pane-fold': `${head + foot + BOX_BORDER}px`,
        ...(born === undefined
          ? {}
          : {
            '--superworker-born-x': `${born.dx}px`,
            '--superworker-born-y': `${born.dy}px`,
            '--superworker-born-s': `${born.s}`,
          }),
      } as React.CSSProperties}
      {...pressable}
    >
      {props.main ? (
        /* The nameplate is this window's title line, so its own right end carries the two facts a
         * child's title line carries: how long the conversation has run, and the ring while it still
         * moves. The number lives here and not on the readings line, where it would stand in the
         * left-aligned flow and be read as part of the caption. */
        <div className="superworker-oplate">
          <p className="superworker-oplate-t">
            <span className="superworker-oplate-n">{pane.title ?? ''}</span>
            <span className="superworker-ocorner">
              <span className="superworker-num">{elapsedOf(t, spanOf(pane, props.now, props.verdict === false))}</span>
            </span>
          </p>
          {readings === null ? null : (
            <p className="superworker-oplate-m">
              <span>{readings}</span>
            </p>
          )}
          {moving ? <i className="superworker-oring" aria-hidden="true" style={{ width: RING_SIZE, height: RING_SIZE }} /> : null}
        </div>
      ) : (
        <div className="superworker-ohead" style={{ right: HEAD_RIGHT }}>
          <span className="superworker-ohead-t">{pane.title ?? ''}</span>
          {readings === null ? null : <span className="superworker-ohead-r">{readings}</span>}
          <span className="superworker-num">{elapsedOf(t, spanOf(pane, props.now, props.verdict === false))}</span>
        </div>
      )}
      <Feed
        window={pane}
        brief={props.brief}
        room={box.rowsRoom}
        fresh={props.fresh}
        veiled={veiled}
        head={head}
        foot={foot}
      />
      {mark === undefined ? null : (
        <span
          className={`superworker-omark${handed ? '' : ' is-gate'}`}
          aria-hidden="true"
          style={{
            left: mark.left,
            top: mark.top,
            width: mark.size,
            height: mark.size,
            '--superworker-seal-scrim': `${MARK_SCRIM}px`,
          } as React.CSSProperties}
        >
          {handed ? <CheckGlyph stroke={mark.stroke} /> : <PauseGlyph stroke={mark.stroke} />}
        </span>
      )}
      {fault === undefined ? null : (
        /* The one line a broken window says: the glyph, the short word, nothing else. The outer box
         * is the geometry's — the band's whole width, so the line centres where the check does — and
         * the inner one is the notice itself: it carries the ground, so the word never stands on the
         * rows passing behind it. */
        <span
          className="superworker-ofault"
          style={{ left: fault.left, top: fault.top, width: fault.width, height: fault.height }}
        >
          <span className="superworker-ofault-n">
            <FaultGlyph stroke={1} size={FAULT_MARK} />
            <span>{t(faultWordOf(pane.ending))}</span>
          </span>
        </span>
      )}
      {ring === undefined ? null : (
        <i
          className="superworker-oring"
          aria-hidden="true"
          style={{ left: ring.left, top: ring.top, width: ring.size, height: ring.size }}
        />
      )}
    </section>
  )
}

/**
 * One window of a page the stage is closing: the reading it last drew with and the box it stood in,
 * kept for the fold's span. It is a copy, not a reference to the live maps — those move on with the
 * reading, and a folding page must keep the shape the reader was looking at.
 */
interface PastPane {
  readonly id: string
  readonly window: OverviewWindow
  readonly box: OverviewBox
  readonly main: boolean
}

/** The shift and the size a window's flight starts at, read once on the joining beat and kept for
 * the entrance's span. */
interface Flight {
  readonly dx: number
  readonly dy: number
  readonly s: number
}

/** How one cast's entry is compared with another list's: the id the window stands at and the rows it
 * was drawn with, which is the whole of what a cast entry says. */
function sameCastRow(
  one: { readonly id: string; readonly rows: number },
  other: { readonly id: string; readonly rows: number },
): boolean {
  return one.id === other.id && one.rows === other.rows
}

/**
 * The overview pane over the reading of one moment. The motion facts ride the beat the reading
 * changes: enter on an id the previous beat had not, leave on a vanished id (held until the leave's
 * span has run), fresh on a replaced newest row, breathing on the person gate.
 */
export function OverviewPane(props: {
  readonly reading: OverviewReading
  /**
   * The moment the display is measured from, in epoch milliseconds: the stopwatch's own beat. A window
   * still running is measured to this one, so its number keeps counting while nothing else in the
   * reading moves — the reading's own moment belongs to the fetched frame and stays where it was.
   */
  readonly now: number
  /** Which of the two drawings stands in front: the feed whole, or one line per step. */
  readonly mode: OverviewMode
  /** Where a pick on the corner's switch goes: the panel owns it and remembers it. */
  readonly onMode: (mode: OverviewMode) => void
  /** Where a press on a window goes: the panel's admission and DSH's own navigation gateway. */
  readonly go: WindowGo | null
  /**
   * Where a press on a rail bar goes: the leg whose step the stage should draw. The panel owns that
   * pick and hands it back to the reading, so this drawing decides nothing about it — it only says
   * which bar was pressed. Absent, the rail is a drawing: its bars are marks, and no press lands.
   */
  readonly pick?: ((session: string) => void) | null
}): React.ReactElement {
  const { reading } = props
  const bodyRef = React.useRef<HTMLDivElement | null>(null)
  const [stage, setStage] = React.useState<StageSize>(NO_STAGE)
  /** The box the stage's state was last fed — the same two numbers, held outside it, because they are
   *  what decides whether a measurement may speak at all. */
  const heldStage = React.useRef<StageSize>(NO_STAGE)
  /**
   * The stage's box, read off the pane.
   *
   * The comparison stands here, ahead of `setState`, and may not move back into its updater: an
   * updater that answers with the state it was handed still has to be queued for React to learn
   * that, and a commit ending with an update pending is exactly what React counts against its
   * nested-update limit. Since this runs on every commit, an unguarded measure counts itself up once
   * per commit on a stage that has not moved at all, and the fifty-first is a
   * `Maximum update depth exceeded`, which the slot boundary answers by retiring the whole
   * panel — a blank cell, and no way back but a reload.
   */
  const measure = React.useCallback((): void => {
    const el = bodyRef.current
    if (el === null) return
    const width = el.clientWidth
    const height = el.clientHeight
    if (heldStage.current.width === width && heldStage.current.height === height) return
    heldStage.current = { width, height }
    setStage(heldStage.current)
  }, [])
  /* Measured on every drawing: a pane shown for the first time, or a stage that moved between
   * beats, must not keep the previous beat's boxes. The observer below covers the sizes that move
   * while nothing re-renders. */
  React.useLayoutEffect(measure)
  React.useEffect(() => {
    const el = bodyRef.current
    if (el === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [measure])

  /**
   * Whether this stage has been measured yet — and it is the gate every window waits behind.
   *
   * An unmeasured stage is `{ 0, 0 }`, which is not a small stage but the absence of one: the pane
   * is mounted inside a tab that may still be `hidden`, so its first render has no box to lay out
   * against. The geometry answers that with a zero-width window at the origin, and drawing it spent
   * one painted frame with the whole cast standing in the stage's top-left corner — the sliver every
   * window was read flying out of. Nothing is drawn until the numbers are the stage's own, so the
   * first frame the reader ever sees already has every window in its place.
   */
  const measured = stage.width > 0 && stage.height > 0

  /* The stage's own arrival — the panel opening, or a reader coming back to this tab.
   *
   * It is read during the render that first draws the windows at their real boxes, because that is
   * the only frame the growth may start on. The fact lives in state, not in a note the render
   * writes as it draws: both passes of a double render (StrictMode) read the same answer, so the
   * committed frame is the frame the arrival belongs to. The layout effect below publishes it and
   * arms the mark — running after the commit but before the paint, its update still lands in that
   * frame, so a pushed frame dropping the class for one render cannot restart the growth from its
   * first keyframe.
   *
   * The hold is shed once the span has run: left standing, it would answer for every window that
   * joins the stage later, and a child's own flight from its dispatch row would never play. */
  const [stageArrived, setStageArrived] = React.useState(false)
  const arrivalNow = measured && !stageArrived

  /* The marks that stand alone share one registry: the stage's own arrival, the hand-over's, and
   * the room closing up when a fold has run. Each declares its id and its span below; the registry
   * runs the timers, sheds the marks when their spans have run, and clears them at the unmount. */
  const marks = useTimedMarks()
  const stageEntered = marks.held.has(STAGE_MARK)
  React.useLayoutEffect(() => {
    if (!measured) {
      /* A pane behind another tab measures as nothing: the arrival is un-said, so coming back plays it again. */
      if (stageArrived) setStageArrived(false)
      return undefined
    }
    if (!arrivalNow) return undefined
    setStageArrived(true)
    marks.hold([STAGE_MARK], ENTER_SPAN_MS)
    return undefined
  }, [arrivalNow, measured, stageArrived])

  /* The concise drawing's lines, per window, off the very rows the full drawing draws: folded once
   * per beat, and the switch picks which list is counted. `running` is the window's own liveness — a
   * conversation that stopped has no open step, so its last line says what it did rather than what it
   * is on. The fold is the model's (`briefRowsOf`), so both drawings read one reading and this pane
   * only decides which one it stands in front. */
  const brief = React.useMemo((): ReadonlyMap<string, readonly BriefRow[]> => {
    if (props.mode !== 'brief') return NO_BRIEF
    const out = new Map<string, readonly BriefRow[]>()
    for (const one of [reading.main, ...reading.children]) {
      if (one === null) continue
      out.set(one.id, briefRowsOf({ rows: one.rows, running: one.settled !== true }))
    }
    return out
  }, [reading, props.mode])

  /* How many lines each window the reading holds is drawn with — the number every box is measured
   * over. The geometry reads row counts and nothing else, so the concise drawing needs no new layout:
   * a step that fits in one line is a window one line tall. */
  const drawn = React.useMemo((): ReadonlyMap<string, number> => {
    const out = new Map<string, number>()
    for (const one of [reading.main, ...reading.children]) {
      if (one === null) continue
      out.set(one.id, props.mode === 'brief' ? (brief.get(one.id)?.length ?? one.rows.length) : one.rows.length)
    }
    return out
  }, [reading, brief, props.mode])

  /** The lines one window is drawn with, or null when it is drawn whole. A window the reading has
   *  dropped is folded here: it is still on the stage for its fold's span, and a pane that changed
   *  drawing halfway out is the one thing the leave animation may never show. */
  const linesOf = React.useCallback((window: OverviewWindow): readonly BriefRow[] | null => {
    if (props.mode !== 'brief') return null
    return brief.get(window.id) ?? briefRowsOf({ rows: window.rows, running: window.settled !== true })
  }, [props.mode, brief])

  const mainRows = reading.main === null ? 0 : (drawn.get(reading.main.id) ?? reading.main.rows.length)

  const currentIds = React.useMemo(
    () => new Set([reading.main?.id, ...reading.children.map((one) => one.id)].filter((one): one is string => one !== undefined)),
    [reading],
  )

  /* The conversation this pane is about. A different one on a later beat is not a set that lost a
   * window: the whole cast is another one, every pane stands for something else now. Nothing is held
   * to fold there — a fold says "one window left this set", and no such window left; without this the
   * switch played every old pane's fold at once, which is the contraction a reader saw. */
  const mainId = reading.main?.id

  /* The windows that have already arrived on this stage. An entrance is played for a window's
   * arrival, and a window that is still standing has already arrived: a reading that drops it for a
   * beat — the session list's two projections disagreeing about a child's running bit while its
   * scope is being made, a seat falling out of the five-window cap and back — is no second arrival,
   * and playing one said the window had just come when the reader was still looking at it. The name
   * leaves this set when the window's fold has run, which is the moment the stage really lost it;
   * the beat's own effect records the arrival after the commit, and the render reads the set as the
   * previous beat left it — the answer the entrance's first frame needs. */
  const arrivedOnce = React.useRef<Set<string>>(new Set())
  /* The ids and the subject the previous beat drew with, held in state: the render reads them as
   * they stand and diffs them against this beat's reading, and the effect below advances them after
   * the commit. Both passes of a double render read the same previous beat, so the difference is
   * the difference — not whatever the first pass happened to note. */
  const [heldIds, setHeldIds] = React.useState<ReadonlySet<string>>(() => currentIds)
  const [heldMain, setHeldMain] = React.useState<string | undefined>(() => mainId)
  /* The row counts of the windows that have just left, read off their frozen readings at the beat
   * they left: a held slot the previous cast never named — a window that arrived while an earlier
   * fold was already in flight, and left before the stage drew a foldless beat again — measures the
   * column from these. The layout effect at the cast fills them before the paint, so the fold's
   * first frame never re-measures without the slot. */
  const [heldRows, setHeldRows] = React.useState<ReadonlyMap<string, number>>(() => new Map())

  /* Leave: the ids that vanished keep their last box for the leave's span, then the page loses them.
   * The comparison is the previous beat's ids (state, above) against this one's: the drawing reads
   * state, and the beat's effect advances it — they are never asked to be the same thing.
   *
   * The same diff says which windows arrived, which is what an entrance is played for — and that one
   * is read during the render, not published from here (the note at `arrivedNow` says why). The
   * entrance needs no state of its own: its mark lives in `joined`, and the registry is what takes
   * the mark away when the span has run. */
  const leaving = useTimedMarks((id) => {
    /* The fold has run: the stage has really lost this window, so a later return is a new arrival
     * and may fly again. The room closing up is that same fact seen in the rest of the stage, raised
     * in the same breath as the removal — the render that hands out the freed boxes carries the
     * mark, so the close-up spends on the way rather than snapping after it. */
    arrivedOnce.current.delete(id)
    setHeldRows((stood) => withoutKey(stood, id))
    marks.hold([SETTLE_MARK], SETTLE_SPAN_MS)
  })

  /* The flight each window is already flying, read once on the beat it joins and never re-read while
   * it travels.
   *
   * A flight's start frame is a difference against the box the window stands in, so re-reading it on
   * every beat re-aims a flight already in the air: the stage's own reading moves under it while it
   * plays — the child's first rows land and its box grows, the parent's feed writes the next row and
   * the anchor rises — and each of those is the geometry saying something new about where the window
   * *ends*, never about where it came from. The reader saw exactly that: a window that flew out,
   * jumped back to the row it started from, and flew out again. The source point is the joining
   * beat's reading of the line; the shift and the size are that one beat's, and the mark is dropped
   * with the join mark itself (the enter span below).
   *
   * The mark is taken by the beat's capture effect (below), on the joining beat's own drawing —
   * the only drawing whose box is the one the window arrives at. Taken a beat later, the window
   * already stands where it belongs and the shift reads as nothing: the entrance played with a zero
   * translate, which is a window that simply appears. The map itself lives in state: the render
   * reads what is already flying, and the effects are what record and drop the flights. */
  const [flying, setFlying] = React.useState<ReadonlyMap<string, Flight>>(() => new Map())

  /* The windows inside their entrance's span: the mark is held for exactly that long (the note at
   * `arrivedNow` says why the *arrival* is not read from this). The flight's aim dies with the mark:
   * the aim was read on the joining beat, and a flight outliving its entrance has nothing left to aim. */
  const joined = useTimedMarks((id) => { setFlying((stood) => withoutKey(stood, id)) })

  /* The order the column last drew with no fold in flight: what a held window's slot is read from,
   * and — on a hand-over — the page the stage is closing. Declared here, above the drawing's own
   * beats, because that page has to be readable on the very render the stage moves. It lives in
   * state, and the layout effect at the cast is what writes it after the commit — the render reads
   * the cast the previous beat drew with, and the cast it just drew becomes the next render's
   * previous one. */
  const [castOrder, setCastOrder] = React.useState<readonly { readonly id: string; readonly rows: number }[]>([])
  /* The cast and the subject the stage drew with before this render: the render reads them as the
   * previous page, and the beat's effect below advances them after the commit. */
  const castBefore = castOrder
  const mainBefore = heldMain

  /* The last box and the last reading each id drew from: what a leaving pane has to draw with.
   * Written by the layout effect at the cast, after the commit — the render reads whatever the
   * previous beat left, which is exactly what its diffs and its folding pages are owed. */
  const boxesRef = React.useRef<Map<string, OverviewBox>>(new Map())
  const windowsRef = React.useRef<Map<string, OverviewWindow>>(new Map())

  /* Whether the stage's subject changed under this render: another conversation on the stage is
   * another cast, not a set that lost a window. A person's pick and a changed seat keep the instant
   * swap — those are asks, and a page a reader did not ask for is not closed under their hand. */
  const swappedMain = heldMain !== mainId
  /* The one replacement that is not a wholesale one: **the line handed the stage on**. The page the
   * reader was reading is a step that finished and left the line — its conversation stopped, the
   * record delivered it — and the stage now stands where the line went, on the step still being
   * worked. That is the same line's next page, so it is closed and opened rather than swapped: the
   * page folds away in the boxes it last drew in, and the page arriving grows where it stands.
   * Another record under the pane never reaches this drawing at all: the panel hands the stage a
   * fresh element for it, so the page before it is cut rather than closed, and none of its marks
   * outlive the record they belonged to. */
  const pastWindow = mainBefore === undefined ? undefined : windowsRef.current.get(mainBefore)
  const handedOn = swappedMain && reading.mainFrom === 'line' && pastWindow?.settled === true
  /* The page being closed, at the boxes and readings it last drew with: built by the hand-over's
   * own layout effect, while the refs still name the previous cast, and kept in state for the
   * fold's span — the step now being worked pushes frames constantly, and a redraw must not blink
   * the fold away. The verdict is not repeated on it: that page's reading is one beat old, and what
   * it came to is said by the page the stage now stands on. The build runs after the commit but
   * before the paint, so the fold is on the page in the very frame the stage moves; nothing is
   * written while drawing — the render reads the page from state, the effect is what records it. */
  const [past, setPast] = React.useState<readonly PastPane[]>([])
  /* The page holds for the fold's span, then goes: the expiry is what empties it, and the redraw
   * that reads the emptied page is the registry's own. */
  const pastMarks = useTimedMarks(() => { setPast([]) })
  const handEntered = marks.held.has(HAND_MARK)
  React.useLayoutEffect(() => {
    if (!handedOn) return undefined
    const out: PastPane[] = []
    const remember = (id: string, main: boolean): void => {
      const window = windowsRef.current.get(id)
      const box = boxesRef.current.get(id)
      if (window !== undefined && box !== undefined) out.push({ id, window, box, main })
    }
    if (mainBefore !== undefined) remember(mainBefore, true)
    for (const { id } of castBefore) if (id !== mainBefore) remember(id, false)
    setPast(out)
    pastMarks.hold([PAST_MARK], LEAVE_SPAN_MS)
    /* The page a hand-over opens: every window of it grows where it stands, the way the panel's own
     * opening does. Nothing travels from the page being closed — one cast replacing another has no
     * source point, and the only true motion there is the old page folding under the new one. */
    marks.hold([HAND_MARK], ENTER_SPAN_MS)
    return undefined
  }, [handedOn])
  const appearing = arrivalNow || stageEntered || handEntered || handedOn
  /* The windows that left on THIS beat, read during render rather than from the leave state.
   *
   * `heldIds` is advanced inside the effect below, so at this point it still names the previous beat:
   * the difference is exactly the windows the reading just dropped. Waiting for the effect to publish
   * the same fact would give one painted frame in which the column had already re-measured without
   * the folding window — the pane would blink out, the survivors would jump, and the fold would then
   * play in a room that had already moved. Reading it here means the very first render after the
   * reading changes already holds the slot, so no such frame is ever painted. The memo keeps the
   * answer stable across a beat's redraws: same previous beat, same difference, same array.
   *
   * A **changed main window** is asked first: another conversation on the stage is another cast, not
   * a set that lost a window, so nothing this beat is gone — every pane of the old cast is simply
   * gone. The effect below drops the hold for the same reason, but it lands after this render, so a
   * diff that still named the old windows would paint one folded pane of the step the reader just
   * left — which is exactly the tear a switch shows as a window flying out of the stage. */
  const gone = React.useMemo(
    () => (swappedMain ? [] : [...heldIds].filter((id) => !currentIds.has(id))),
    [swappedMain, heldIds, currentIds],
  )
  const leavingIds = React.useMemo(
    () => {
      const out = [...leaving.held]
      for (const id of gone) if (!out.includes(id)) out.push(id)
      return out
    },
    [leaving.held, gone],
  )

  /* The windows that arrived on THIS beat, read the same way and for the same reason — the other
   * direction of the one difference above, against the same state.
   *
   * An entrance is a motion from a place the window does not stand in yet, so it has to be on the
   * pane in the very frame that first draws the window at the box it lands on. Publishing the
   * arrival from the effect below instead printed that frame without the mark, and the window stood
   * at its final box; the mark then arrived on the next frame, when the box was the one it had
   * already been drawn at, so the flight was aimed from the window's own box and the entrance played
   * nothing. So the beat's arrivals are read here, where `heldIds` still names the previous beat, and
   * the effect below only holds the mark for its span afterwards.
   *
   * A window already named in `arrivedOnce` is no arrival: the reading lost it for a beat and handed
   * it back, and that window has been standing the whole time. A replaced cast arrives whole in
   * nothing — another conversation's windows were here before this pane was. The ref is read, never
   * written, while drawing — the beat's effect records the arrivals after the commit — so both
   * passes of a double render read the same difference. */
  const arrivedNow = React.useMemo(
    () => (swappedMain
      ? []
      : [...currentIds].filter((id) => !heldIds.has(id) && !arrivedOnce.current.has(id))),
    [swappedMain, currentIds, heldIds],
  )

  /* The cast the column is measured over: the reading's children, plus the ones still folding, held
   * in the slot each one stood in. A fold is a window on its way out — it is still on the stage while
   * it plays, so its ground is still taken. Measuring the column without it the instant the reading
   * drops the window re-measured every survivor on the fold's own first frame: the pane shrank in a
   * room that had already moved around it, which is the tear a reader saw. */
  const cast = React.useMemo((): readonly { readonly id: string; readonly rows: number }[] => {
    const live = reading.children.map((one) => ({ id: one.id, rows: drawn.get(one.id) ?? one.rows.length }))
    const held = leavingIds.filter((id) => !live.some((one) => one.id === id))
    if (held.length === 0) return live
    const out: { id: string; rows: number }[] = []
    for (const { id, rows } of castBefore) {
      const now = live.find((one) => one.id === id)
      if (now !== undefined) { out.push(now); continue }
      if (!held.includes(id)) continue
      out.push({ id, rows })
    }
    for (const one of live) if (!out.some((kept) => kept.id === one.id)) out.push(one)
    /* A window still folding that the previous cast never named: one that arrived while an earlier fold was
     * already in flight, so it was never live on a beat with nothing leaving, and every rebuild since
     * has walked a list it is not on. It is drawn, so it has to be measured — the column's count is
     * what decides whether the field seats a children column at all, and a cast that leaves it out
     * tells the geometry this stage has no children while a child is still standing on it. The field
     * then measures the room with the column gone, the main window takes the box it stands in when it
     * is alone, and the folding pane keeps the box it drew its last measured beat in: the two are drawn
     * on top of each other, which is a frame no single layout produced and no reading describes. Its
     * slot goes last on purpose: it was never anywhere in this order, and a window on its way out does
     * not get to push a survivor along. The row count comes from `heldRows`, the state the beat it
     * left captured — this memo reads state alone, never the refs. */
    for (const id of held) {
      if (out.some((kept) => kept.id === id)) continue
      const rows = heldRows.get(id)
      if (rows !== undefined) out.push({ id, rows })
    }
    return out
  }, [reading, leavingIds, castBefore, heldRows, drawn])

  /* The row counts of the windows that have just left, read off their frozen readings while the refs
   * still name the beat they left on: the cast's last loop draws a held slot the previous cast never
   * named from these. The effect lands before the paint, so the fold's first frame measures the
   * column with the slot already standing. */
  React.useLayoutEffect(() => {
    const landed = new Map<string, number>()
    for (const id of heldIds) {
      if (currentIds.has(id)) continue
      const window = windowsRef.current.get(id)
      if (window !== undefined) {
        /* The count the slot is measured in is the one this pane draws with: a window folding out of
         * a concise stage takes a concise slot, or the survivors would re-measure around a window one
         * line taller than the one being drawn. */
        landed.set(id, props.mode === 'brief'
          ? briefRowsOf({ rows: window.rows, running: window.settled !== true }).length
          : window.rows.length)
      }
    }
    if (landed.size === 0) return
    setHeldRows((stood) => {
      let changed = false
      const next = new Map(stood)
      for (const [id, rows] of landed) {
        if (next.get(id) === rows) continue
        next.set(id, rows)
        changed = true
      }
      return changed ? next : stood
    })
  }, [currentIds, heldIds, props.mode])

  /* The order the column last drew with no fold in flight: what a held window's slot is read from.
   * Written after the commit — the render above read the previous cast, and this cast becomes the
   * next render's previous one. Identity is kept when the list says the same thing, so a beat that
   * changed no row re-renders nothing extra. */
  React.useLayoutEffect(() => {
    if (leavingIds.length !== 0) return
    const next = cast.map((one) => ({ id: one.id, rows: one.rows }))
    setCastOrder((stood) => (sameList(stood, next, sameCastRow) ? stood : next))
  }, [leavingIds, cast])

  const childRows = React.useMemo(() => cast.map((one) => one.rows), [cast])
  /* The rail's own count, not the column's: the lane is kept for the line's switch, and a stage that
   * draws no child at all still keeps it while there is a second step to move to. */
  const legCount = reading.legs.length
  const placement = React.useMemo(
    () => layoutOverview({ stage, mainRows, childRows, legCount }),
    [stage, mainRows, childRows, legCount],
  )
  /* Where a window stands, by id: the cast is the column's own order, so a survivor keeps the box it
   * drew with and a folded window keeps the one it is folding in. */
  const boxOf = React.useCallback(
    (id: string): OverviewBox | undefined => {
      const index = cast.findIndex((one) => one.id === id)
      return index < 0 ? undefined : placement.children[index]
    },
    [cast, placement],
  )

  /* The windows the five-window cap folded away: counted above the column, and not drawn at all when
   * there are none, when the column did not stand, or when the stage leaves no ground above it. */
  const spill = React.useMemo(
    () => layoutSpill({ children: placement.children, hiddenChildren: reading.hiddenChildren }),
    [placement, reading.hiddenChildren],
  )

  /* When the last fold has run, the room closes up: the survivors take the numbers the folded window
   * freed, and they spend that on the way rather than snapping to it. This is the leave's own second
   * half, not a re-measure — a stage that changed for another reason still takes its new numbers at
   * once, exactly as the sheet's own note asks.
   *
   * The mark is raised inside the leave's own expiry, in the same batch as the removal, so the render
   * that hands out the new boxes is the render that carries `is-settle`. Setting it from an effect
   * instead would land one paint too late: the boxes would already have snapped by the time the
   * transition arrived, and the transition would have nothing left to spend. */
  const settling = marks.held.has(SETTLE_MARK)

  /* Fresh row: the feed's end carries a settled row this window has never shown. The row's own
   * moment (`at`, the record's) is the identity the judgment reads, so an update of the newest
   * row's words — a tail settling into its row, a correction landing — keeps the identity and
   * redraws in place, where replaying the entrance read as a one-frame blink. The mark is held for
   * its span and shed by a timer, the way `joined` is: a set that mirrored each beat would strip
   * the mark on the quiet beat between two arrivals, and the class coming back would restart the
   * animation from its first frame. The comparison runs in an effect and lands in the registry's
   * marks, never while drawing: a host's double render (StrictMode) would run the comparison twice
   * and the second pass would find the row it recorded itself. The ref is the effect's own memory;
   * the registry commits what the beat saw. */
  const lastRowKeyRef = React.useRef<Map<string, string>>(new Map())
  const freshMarks = useTimedMarks()
  React.useEffect(() => {
    const arrived = new Set<string>()
    for (const one of [reading.main, ...reading.children]) {
      if (one === null) continue
      const settled = one.rows.filter((row) => row.live !== true)
      const newest = settled[settled.length - 1]
      const key = newest === undefined ? '' : rowKeyOf(newest)
      const was = lastRowKeyRef.current.get(one.id)
      if (was !== undefined && key !== '' && key !== was) arrived.add(one.id)
      if (key !== '') lastRowKeyRef.current.set(one.id, key)
    }
    if (arrived.size === 0) return
    freshMarks.hold(arrived, FRESH_SPAN_MS)
  }, [reading])

  /* A window's first box is a provisional one. The rows that fill it are its own conversation's, and
   * the pane cannot read them until the session windows are held open — so every window first stands
   * measured over nothing, a title line, and reaches its real numbers a beat later. That growth is
   * the one box change worth spending on the way: the panel opens with its windows expanding into
   * place instead of snapping from a flat bar to a full one (the sheet's own note says why only this
   * one bit of travel is allowed).
   *
   * So the mark covers a window's **opening**: it is on from the first beat the window stands, and it
   * stays until the rows it was waiting for have landed and their growth has had its span — a breath
   * past that, and the pane is drawn by the geometry alone, exactly like every window after its
   * opening. The arm has to be on the pane *before* the change it is there for: a commit that grows
   * the box with nothing to travel from is the jump this is here to end. A window that never reads a
   * row keeps the arm only as long as the opening could plausibly last, so a re-measure later is
   * never spent. */
  const openings = React.useRef<Map<string, { readonly at: number; rowsAt?: number }>>(new Map())
  /* The windows inside their opening, published as state: the render reads the set, and this
   * layout effect is what re-reads the clock and the deadlines — the drawing never asks
   * `Date.now()` while it draws, so both passes of a double render answer the same beat with the
   * same set. The layout phase keeps the arm on the pane before the paint, exactly where the
   * render wrote it before. */
  const [opening, setOpening] = React.useState<ReadonlySet<string>>(() => new Set<string>())
  /* An opening's shed is its timer's own: the expiry bumps this beat, the effect re-reads the
   * deadlines, and the redraw that drops the expired marks is the one that recomputed them. */
  const [openingBeat, setOpeningBeat] = React.useState(0)
  const openingMarks = useTimedMarks(() => setOpeningBeat((beat) => beat + 1))
  React.useLayoutEffect(() => {
    const rowsIn = new Map<string, number>()
    if (reading.main !== null) rowsIn.set(reading.main.id, reading.main.rows.length)
    for (const one of reading.children) rowsIn.set(one.id, one.rows.length)
    const now = Date.now()
    const open: string[] = []
    const deadlines = new Map<string, number>()
    for (const id of currentIds) {
      let held = openings.current.get(id)
      if (held === undefined) {
        held = { at: now }
        openings.current.set(id, held)
      }
      if (held.rowsAt === undefined && (rowsIn.get(id) ?? 0) > 0) held.rowsAt = now
      if (held.rowsAt === undefined ? now - held.at >= OPENING_MAX_MS : now - held.rowsAt >= GROW_SPAN_MS) continue
      open.push(id)
      /* The rows landing is what shortens this window's deadline, so the wait is re-read from the
       * deadline it was set for rather than only when there is none: a stale 3s wait would hold the
       * mark long past the opening and spend a re-measure the reader did not ask for. The deadline
       * carries the pad on it — a re-arm naming the waited-on moment idles, so a redraw under the
       * opening cannot restart the growth's span. */
      deadlines.set(id, (held.rowsAt === undefined ? held.at + OPENING_MAX_MS : held.rowsAt + GROW_SPAN_MS) + OPENING_PAD_MS)
    }
    /* The span running out is what sheds the mark: a class left standing would spend the next
     * change too, and only the opening's growth is allowed to travel. */
    openingMarks.holdUntil(open, (id) => deadlines.get(id) ?? now)
    setOpening((stood) => (sameList([...stood], open) ? stood : new Set<string>(open)))
  }, [reading, currentIds, openingBeat])

  React.useEffect(() => {
    setHeldIds((stood) => (sameList([...stood], [...currentIds]) ? stood : currentIds))
    /* A replaced set has nothing to leave: drop what was held, say nothing, and draw the new cast. */
    const swappedNow = heldMain !== mainId
    setHeldMain(mainId)
    if (swappedNow) {
      leaving.end()
      joined.end()
      arrivedOnce.current.clear()
      setFlying((stood) => (stood.size === 0 ? stood : new Map<string, Flight>()))
      return
    }
    /* The beat's arrivals — read during the render above, so the drawing that first stands these
     * windows already carries their entrance — hold their mark for the entrance's own span, then
     * shed it. Without the span the mark would be dropped on the next render: the growth would be
     * cancelled mid-frame by whatever redrew the stage, which is every pushed frame. */
    if (arrivedNow.length > 0) {
      for (const id of arrivedNow) arrivedOnce.current.add(id)
      joined.hold(arrivedNow, ENTER_SPAN_MS)
    }
    /* A window back before its span ran keeps standing: its leave is cancelled, not replayed. */
    leaving.shed(currentIds)
    const gone = [...heldIds].filter((id) => !currentIds.has(id))
    if (gone.length === 0) return
    /* A window on its way out keeps no join mark: it is leaving, not arriving, and a return before
     * its fold has run is the same window standing again — the mark's absence is what keeps that
     * return from playing the arrival a second time. Its opening is over too: a window that comes
     * back is read again, and its rows arrive with it. */
    for (const id of gone) {
      openings.current.delete(id)
      lastRowKeyRef.current.delete(id)
    }
    setFlying((stood) => {
      const next = new Map(stood)
      let changed = false
      for (const id of gone) if (next.delete(id)) changed = true
      return changed ? next : stood
    })
    joined.shed(gone)
    openingMarks.shed(gone)
    /* The fold is armed for the leave's own span. Its expiry is what really loses the window — a
     * later return is a new arrival, and the room closing up is raised in the same breath (the
     * leave's own note above) — so the shed there is the mark's one way out. */
    leaving.hold(gone, LEAVE_SPAN_MS)
  }, [currentIds, mainId])

  /* The join's own room: a window arriving re-seats everyone else around it in the same beat, and
   * the survivors spend that move on the way — the same spend a fold's close-up gets (`is-settle`).
   * The mark is read during the very render that first draws the joiner, so the transition stands on
   * the panes in the commit that changes their boxes; `joined` then holds it for the entrance's own
   * span, so a redraw mid-entrance cannot strip the travel mid-flight. A wholesale replacement
   * substitutes one whole cast for another and arrives in nothing — `arrivedNow` is empty there by
   * design — and a hand-over arrives whole instead, by the stage's own appearance (`is-first`):
   * one cast replacing another has no source point, so nothing of it travels. */
  const joining = arrivedNow.length > 0 || joined.held.size > 0

  /* The box and the reading each id drew from on this beat: a leaving pane reads them back below,
   * and the cast reads a held window's row count from the beat it left. Written by the layout
   * effect, after the commit — the render reads whatever the previous beat left, which is exactly
   * what its diffs and its folding pages are owed; the hand-over's own build runs ahead of this
   * effect for that reason. */
  React.useLayoutEffect(() => {
    if (reading.main !== null) {
      boxesRef.current.set(reading.main.id, placement.main)
      windowsRef.current.set(reading.main.id, reading.main)
    }
    reading.children.forEach((one, i) => {
      const box = placement.children[i]
      if (box === undefined) return
      boxesRef.current.set(one.id, box)
      windowsRef.current.set(one.id, one)
    })
  }, [reading, placement])

  /* The ties from a dispatch row to the window it opened: one per child the field draws, paired by
   * the row's own call id — the reading hands the child that id and nothing is guessed from a
   * neighbour. A pane on its way out keeps its tie for the breath it still stands, so the line
   * leaves with the pane rather than a beat early. A child the reading cannot pair — no id, or an
   * id whose row the feed no longer shows — draws nothing. */
  const links = React.useMemo((): readonly { readonly id: string; readonly link: OverviewLink }[] => {
    const main = reading.main
    if (main === null) return []
    const out: { readonly id: string; readonly link: OverviewLink }[] = []
    /* The lines the main window is drawn with: the concise drawing folds the dispatch row into the
     * step it belongs to, so a tie leaves from that step's line. The row's place among the rows is
     * still what finds it — the line is then the one covering that place — and a row no line covers
     * (there is none) leaves the child unlinked rather than pointed at a neighbour. */
    const lines = props.mode === 'brief' ? (brief.get(main.id) ?? []) : null
    const lineOf = (rowIndex: number): number => lines === null
      ? rowIndex
      : lines.findIndex((one) => rowIndex >= one.from && rowIndex <= one.to)
    const tie = (id: string, window: OverviewWindow | undefined, box: OverviewBox | undefined): void => {
      if (window === undefined || box === undefined) return
      const callId = window.dispatchCallId
      if (callId === undefined) return
      const rowIndex = main.rows.findIndex((row) => row.callId === callId)
      if (rowIndex < 0) return
      const line = lineOf(rowIndex)
      if (line < 0) return
      const link = layoutLink({
        main: placement.main,
        child: box,
        rowIndex: line,
        rowCount: lines === null ? main.rows.length : lines.length,
        gap: box.left - (placement.main.left + placement.main.width),
      })
      if (link !== undefined) out.push({ id, link })
    }
    reading.children.forEach((child) => {
      const box = boxOf(child.id)
      if (box !== undefined) tie(child.id, child, box)
    })
    for (const id of leavingIds) {
      if (currentIds.has(id)) continue
      tie(id, windowsRef.current.get(id), boxOf(id) ?? boxesRef.current.get(id))
    }
    return out
  }, [reading, placement, boxOf, leavingIds, currentIds, brief, props.mode])

  /* The rail's lit bar: the leg the stage is drawing, which is the main window's own step. A leg is
   * a step of the line, so the lit bar is a step and never the child column's first seat. */
  const litId = reading.main?.id

  /* Which windows joined on this beat, and the point each grew from — the line's own leaving point,
   * so the tie and the growth agree by construction. The main window is never one of them: it is the
   * conversation this pane is about, so it was already there and has nowhere to arrive from. A child
   * whose row is off the feed has no source either, and is simply drawn. */
  const births = React.useMemo((): ReadonlyMap<string, { readonly x: number; readonly y: number }> => {
    const out = new Map<string, { readonly x: number; readonly y: number }>()
    for (const { id, link } of links) {
      const born = layoutBirth({ main: false, link })
      if (born !== undefined) out.set(id, born)
    }
    return out
  }, [links])

  /* The shift and the size a window's flight starts at, read off the joining beat and kept for the
   * span it plays (`flying` above).
   *
   * The mark is taken the first time a window is drawn while its entrance is still owed — on the
   * arrival's own beat, or on the first beat after it that the reading knows where the window came
   * from. A child is listed the moment its session exists, while the dispatch row that anchors it is
   * written when the tool that started it answers, a few frames later: the source is not always
   * there on the arrival. Once taken, the aim is never re-read, so a re-measure under the flight
   * cannot re-aim it. The capture is this layout effect's own move — the render only reads what is
   * already flying — and it lands before the paint, so the frame the joiner is first drawn in is
   * the frame that carries the flight. */
  React.useLayoutEffect(() => {
    for (const one of reading.children) {
      if (flying.has(one.id)) continue
      if (!arrivedNow.includes(one.id) && !joined.held.has(one.id)) continue
      const box = boxOf(one.id)
      if (box === undefined) continue
      const born = births.get(one.id)
      if (born === undefined) continue
      setFlying((stood) => {
        if (stood.has(one.id)) return stood
        const next = new Map(stood)
        next.set(one.id, {
          dx: Math.round(born.x - box.left),
          dy: Math.round(born.y - box.top),
          s: Math.min(BORN_SCALE, BORN_BASE_W / Math.max(1, box.width)),
        })
        return next
      })
    }
  }, [reading, arrivedNow, flying, joined.held, births, boxOf])

  return (
    <div className={`superworker-overview${props.mode === 'brief' ? ' is-brief' : ''}`} ref={bodyRef}>
      {placement.railVisible ? (
        /* The rail is the line's switch: one bar per step still on the table, the one the stage is
         * drawing lit. A bar carries no word — the nameplate on the stage is what names the step being
         * read — so the node's title rides the bar's own name, for a hover and for a screen reader.
         * A press hands the leg back; the panel is what decides the stage follows it. */
        <div className="superworker-orail" style={{ left: RAIL_LEFT }}>
          {reading.legs.map((one) => {
            const on = one.id === litId
            const pick = props.pick ?? null
            /* A bar the stage can be moved to is the line's switch; a bar whose conversation this
             * machine's list does not hold is a mark — the step is on the table, and the rail is
             * where that is said, so it stands. What it must not be is a switch nothing answers: a
             * press would ask the model for a window this machine cannot read, and the reading,
             * refusing it, would leave the bar exactly as it was. */
            const press = pick === null || !one.readable ? undefined : () => pick(one.id)
            return (
              <button
                key={one.id}
                type="button"
                /* One ink, one fact: the lit bar is the step being read, the warn ink is a person's
                 * gate, the break's ink is work owed with nobody on it. A step this machine cannot
                 * read keeps whichever of those it earns — the verdict is the record's — and wears
                 * the dashed rule only when it earns none of them. */
                className={[
                  on ? 'is-on' : '',
                  one.readable ? '' : 'is-elsewhere',
                  one.waiting === true ? 'is-need' : '',
                  one.alert === true ? 'is-broken' : '',
                ].filter((word) => word.length > 0).join(' ')}
                style={{ width: railBarWidth(one.rows, on) }}
                title={one.title ?? undefined}
                aria-label={one.title ?? undefined}
                aria-current={on ? 'true' : undefined}
                disabled={press === undefined}
                onClick={press}
              >
                <b aria-hidden="true" />
              </button>
            )
          })}
        </div>
      ) : null}
      <div
        className={`superworker-ofield${settling ? ' is-settle' : ''}${joining ? ' is-join' : ''}${appearing ? ' is-first' : ''}`}
        style={{
          /* The field is the stage's own frame — the sheet lays it over the whole stage — and the
           * boxes inside it are already in stage coordinates. Writing the field's own left/top here
           * as well would add that offset a second time. */
          '--superworker-plate-out': `${placement.plateOut}px`,
          '--superworker-orow-h': `${ROW_H}px`,
        } as React.CSSProperties}
      >
        {links.length === 0 ? null : (
          /* Drawn first, so the windows stand over it: a line runs under the panes it ties. */
          <svg className="superworker-olinks" aria-hidden="true">
            {links.map(({ id, link }) => (
              <g key={id}>
                <path className="superworker-olink is-live" d={link.d} />
                <circle className="superworker-olink-dot" cx={link.fromX} cy={link.fromY} r={LINK_DOT_R} />
              </g>
            ))}
          </svg>
        )}
        {measured && reading.main !== null ? (
          <WindowPane
            box={placement.main}
            window={reading.main}
            main
            leave={leavingIds.includes(reading.main.id)}
            fresh={freshMarks.held.has(reading.main.id)}
            /* The main window has no source: it is the conversation this pane is about, so it was
             * already here. Its own appearance scales up where it stands; it never travels. */
            born={undefined}
            grow={opening.has(reading.main.id)}
            brief={linesOf(reading.main)}
            now={props.now}
            go={props.go}
          />
        ) : null}
        {reading.children.map((one) => {
          /* The box comes from the cast by id, never from the child's index: a window still folding
           * holds the slot it stood in, so the survivors keep the boxes they drew with. */
          const box = boxOf(one.id)
          if (box === undefined || !measured) return null
          return (
            <WindowPane
              key={one.id}
              box={box}
              window={one}
              main={false}
              leave={leavingIds.includes(one.id)}
              fresh={freshMarks.held.has(one.id)}
              /* A child grows out of the row that dispatched it, and only while its entrance is
               * owed: the mark is taken on the first drawing that can carry it and kept in `flying`
               * until the entrance's span has run. A child that joins *during* the stage's own
               * arrival keeps its flight — the sheet excludes a flying window from the stage's
               * appearance, so the two never put two transforms on one box. */
              born={flying.get(one.id)}
              grow={opening.has(one.id)}
              brief={linesOf(one)}
              now={props.now}
              go={props.go}
            />
          )
        })}
        {spill === undefined ? null : (
          /* The count of windows the cap folded away: three dots and the number, on the column's own
           * top edge. It says a fact the five windows cannot say about themselves, and it is a count,
           * never a window. */
          <div
            className="superworker-ospill"
            aria-hidden="true"
            style={{ left: spill.left, top: spill.top, width: spill.width, height: spill.height }}
          >
            {Array.from({ length: SPILL_DOTS }, (_, dot) => <i key={dot} />)}
            <span className="superworker-num">{`+${reading.hiddenChildren}`}</span>
          </div>
        )}
        {leavingIds.map((id) => {
          if (currentIds.has(id)) return null
          /* Its slot is still in the cast — that is what keeps the room from closing under it — so the
           * box it folds in is the one the column is measuring right now, not a remembered copy. */
          const box = boxOf(id) ?? boxesRef.current.get(id)
          const window = windowsRef.current.get(id)
          if (box === undefined || window === undefined) return null
          return (
            <WindowPane
              key={id}
              box={box}
              window={window}
              main={false}
              leave
              fresh={false}
              born={undefined}
              grow={false}
              brief={linesOf(window)}
              now={props.now}
              go={props.go}
            />
          )
        })}
        {past.map((pane) => (
          /* The page the line handed on from, drawing its fold over the page that replaced it: the
           * incoming windows are already standing, and a fold is only seen when it closes in front
           * of them. It states no verdict — the reading it was built from is one beat old — and it
           * is no control at all: its conversation is not this stage's subject any more. */
          <WindowPane
            key={`past:${pane.id}`}
            box={pane.box}
            window={pane.window}
            main={pane.main}
            leave
            verdict={false}
            fresh={false}
            born={undefined}
            grow={false}
            brief={linesOf(pane.window)}
            now={props.now}
            go={null}
          />
        ))}
      </div>
      {/* The drawing's own switch, on the pane's corner: it stands over the field and never in it —
          the field is the windows' painting layer and takes no pointer, so a control inside it would
          be a picture of a switch. It is the reader's pick and nothing else; which drawing is in
          front says nothing about the reading, and the reading knows nothing about it. */}
      <OverviewModeControl mode={props.mode} onMode={props.onMode} />
    </div>
  )
}
