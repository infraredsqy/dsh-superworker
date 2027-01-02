/**
 * The overview's drawing pieces: the windows, their feeds, the row marks, the rail, the ties and
 * the spill count. Everything here is a pure rendering of values handed in — the motion state
 * machines live in the hooks beside this file, and the pane only assembles the pieces.
 */
import * as React from 'react'
import type { BriefRow, OverviewReading, OverviewRowKind, OverviewWindow } from '../../model/index.ts'
import { secondsBetween } from '../../model/index.ts'
import {
  BOX_BORDER,
  CHILD_FOOT,
  CHILD_HEAD,
  FAULT_MARK,
  HEAD_RIGHT,
  LINK_DOT_R,
  MAIN_FOOT,
  MAIN_HEAD,
  MARK_CHECK,
  MARK_CHECK_STROKE,
  MARK_SCRIM,
  RAIL_LEFT,
  ROW_H,
  SPILL_DOTS,
  layoutFault,
  layoutMark,
  layoutRing,
  railBarWidth,
  type OverviewBox,
  type PagerBox,
  type OverviewSpill,
} from './overview-geom.ts'
import { useT } from '../seams/locale.ts'
import { CheckGlyph, FaultGlyph, PauseGlyph } from '../shared/marks.tsx'
import { HostGlyph } from '../shared/hosts.tsx'
import { useRowPress } from '../shared/widgets.tsx'
import { elapsedOf, faultWordOf, readingsOf } from '../shared/words.ts'
import type { WordKey } from '../locales/index.ts'
import { briefLineOf } from '../shared/brief.ts'
import { rowKeyOf, type OverviewTie, type WindowGo } from './overview-motion.ts'
import { nameplateMetaOf } from './overview-nameplate.ts'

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

/**
 * The verdict a window's cell carries, read off the record's own facts: a person's gate first, then
 * the delivered check, then the break. The stage reads the same three facts when it decides where a
 * floating retry belongs, so the two never drift apart — one reading, stated here once, wearing
 * `reads` the way the drawing does (a page handed on from states no verdict).
 */
export function verdictOf(input: {
  readonly window: OverviewWindow
  /** Whether this window states the record's verdict at all. */
  readonly reads: boolean
  /** Whether this window is the stage's main one: the check is the main window's alone. */
  readonly main: boolean
}): { readonly atGate: boolean; readonly handed: boolean; readonly broken: boolean } {
  const atGate = input.reads && input.window.waiting === true
  const handed = input.reads && input.main && !atGate && input.window.delivered === true
  const broken = input.reads && !atGate && !handed && input.window.alert === true
  return { atGate, handed, broken }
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
  /** Whether this window is still waiting for its initial rows: draw placeholder shapes instead of collapsing flat. */
  readonly provisional: boolean
  /** Whether this window's newest row arrived on this beat. */
  readonly fresh: boolean
  /** Whether the conversation is over and its frame says nothing: the rows stay where they stand, said dimmer. */
  readonly veiled: boolean
  /** Whether this window is the main one: the head and foot the feed stands between are the main
   *  pair's, read off the CSS variables the stage hands down from the geometry. */
  readonly main: boolean
  /** Whether the decision band has taken the newest row's seat at the foot: the feed's own floor
   *  lifts one row, so the band replaces that row instead of drawing over one the feed still
   *  claims. The lift is the band's own height, the row height the box was measured with. */
  readonly lift: boolean
}): React.ReactElement {
  const brief = props.brief
  const count = brief === null ? props.window.rows.length : brief.length
  const placeholder = props.provisional && count === 0 && props.room > 0
  return (
    <div
      className={`superworker-ofeed${count > props.room ? ' is-fade' : ''}${props.veiled ? ' is-veiled' : ''}`}
      style={props.lift ? { bottom: 'calc(var(--superworker-main-foot) + var(--superworker-orow-h))' } : undefined}
    >
      {placeholder
        ? <PlaceholderRows count={props.room} />
        : brief === null
          ? <FullRows window={props.window} fresh={props.fresh} />
          : <BriefRows rows={brief} fresh={props.fresh} />}
    </div>
  )
}

const PLACEHOLDER_WIDTHS = [68, 52, 84, 60, 76, 46, 80, 64, 56, 72] as const

function PlaceholderRows(props: { readonly count: number }): React.ReactElement {
  return (
    <>
      {Array.from({ length: props.count }, (_, index) => (
        <div key={index} className="superworker-orow is-placeholder" aria-hidden="true">
          <span className="superworker-orow-skel-mark" />
          <span
            className="superworker-orow-skel-bar"
            style={{ width: `${PLACEHOLDER_WIDTHS[index % PLACEHOLDER_WIDTHS.length]}%` }}
          />
        </div>
      ))}
    </>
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

/** The decision band's one line: the newest row of whichever drawing stands in front, drawn again
 *  at the foot where the veil cannot dim it — the reading a stopped window acts on, kept readable
 *  below the mark. The line is the feed's own row, same mark, same ink; nothing new is said. */
function decisionRowOf(t: (key: WordKey) => string, window: OverviewWindow, brief: readonly BriefRow[] | null): React.ReactElement | null {
  if (brief !== null) {
    const last = brief.at(-1)
    if (last === undefined) return null
    return (
      <div className={`superworker-orow is-${last.kind}`}>
        {last.kind === 'step' ? <StepMark /> : null}
        <span className="superworker-orow-t">{briefLineOf(t, last)}</span>
      </div>
    )
  }
  const last = window.rows.at(-1)
  if (last === undefined) return null
  return (
    <div className={`superworker-orow is-${last.kind}`}>
      <KindMark kind={last.kind} />
      <span className="superworker-orow-t">{`${t(ROW_WORDS[last.kind])} · ${last.text}`}</span>
    </div>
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
export function WindowPane(props: {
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
  /** Whether this window is still reaching its real box: its opening box stands open with placeholders
   *  and shrinks or settles once the real rows arrive. */
  readonly grow: boolean
  /** Whether this window is still waiting for its first rows inside the opening window. */
  readonly provisional?: boolean
  /** The lines the concise drawing draws this window with, or null when it is drawn whole. */
  readonly brief: readonly BriefRow[] | null
  /** Whether this window states the record's verdict (the check, the break, the gate). A page the
   *  line handed on from is drawn plainly: its last reading is one beat old, and the verdict that
   *  ended it belongs to the page the stage now stands on. */
  readonly verdict?: boolean
  /** Where a press on this window goes; null when nothing on this machine may be pressed. */
  readonly go: WindowGo | null
  /** The host word the record names for this window's conversation, when the shell handed one in.
   *  Absent when the record names none — no mark is drawn, never a guessed one. */
  readonly host?: string | undefined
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
  /* The states a window wears, one drawing per fact and the person's gate first — read through the
   * shared verdict, the one the stage reads too when it decides where a floating retry belongs. A
   * gate — a checkpoint
   * or a manual node, the reading does not say which and this drawing never asks — is why its
   * conversation stopped, so the window breathes amber and carries no check. The rest reach both
   * windows: a leg that stopped with its work still owed is a ghost, and it is drawn broken exactly
   * like the conversation this panel lives in — the debt is the same debt whoever left it. */
  const { atGate, handed, broken } = verdictOf({ window: pane, reads, main: props.main })
  /* The check is the record's delivery and nothing else. A conversation that merely went quiet has
   * not handed anything in, and earns no mark at all. */
  /* The broken leg: work is owed, nobody is doing it, and the conversation did not just yield to a
   * leg of its own. It is drawn by its frame, not by a mark inside it — the whole window is the one
   * drawing, and a red border is read sooner than any glyph. */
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
  /* A stopped window's newest row stands again in the decision band at the foot, so the band — not
   * the veil — is where the reading acts. The mark and the fault line centre on the band above it:
   * the band is one row of the window's own measure, taken out of the band they centre on. */
  const bandFoot = props.main && veiled ? foot + ROW_H : foot
  /* The mark a window's cell carries: the check for work handed in, the pause for a word owed to a
   * person. Both take the band's middle, the same 44 square and the same pen, because they are one
   * verdict at two shapes — the reader who learned where the check stands finds the gate there too,
   * and the shape alone tells the two apart. A break states none: its frame is the whole drawing. */
  const mark = handed || atGate
    ? layoutMark({
      width: box.width,
      height: box.height,
      head,
      foot: bandFoot,
      size: MARK_CHECK,
      stroke: MARK_CHECK_STROKE,
    })
    : undefined
  /* The one line a broken window says: the fault's glyph and its short word, centred on the band's
   * middle — the same middle the check takes, so the eye that learned where a verdict lives finds
   * this one there too. The word says only how the turn ended; the conversation behind the press
   * carries the detail, which is why the line keeps it to a few syllables in every language. */
  const fault = broken
    ? layoutFault({ width: box.width, height: box.height, head, foot: bandFoot })
    : undefined
  /* The ring says "still moving" on both windows — the conversation this panel lives in is as much a
   * thing that runs as a leg it dispatched, and a reader who has to look for the spinner only on some
   * windows learns to stop looking. Only two windows wear none: one whose conversation stopped, and
   * one at a person's gate, where the gate's own breath is already the mark. */
  const moving = !atGate && pane.settled !== true
  const ring = !props.main && moving ? layoutRing({ width: box.width }) : undefined
  /* The state's own word beside the host: the person's gate first, then the record's delivery, then
   * the conversation still being worked. A break says its word in the fault line, and a window that
   * merely went quiet has no word to claim. */
  const stateWord = atGate
    ? t('state.shelved')
    : handed
      ? t('state.done')
      : broken
        ? null
        : moving
          ? t('state.running')
          : null
  /* The nameplate's meta line, in the one order a reader learns it: the host the record names for
   * this conversation, then the state word, the reading and the fault word — each only when it has
   * something to say. The list is a value, assembled by a pure helper, so the order and the
   * no-guessing rule can be held on their own. */
  const faultWord = broken ? t(pane.childInterrupted ? 'overview.fault.child' : faultWordOf(pane.ending)) : null
  const meta = nameplateMetaOf({
    host: props.host,
    stateWord,
    readings,
    faultWord,
  })
  /* A window that just joined grows out of the point it came from: how far it must travel to stand
   * where the geometry puts it, and how small it starts on the way. A child grows from the dispatch
   * row that opened it; the main window and any unanchored child have no source and only fade. The
   * three numbers are read once, by the stage, on the beat the window joined — a flight already in
   * the air is not re-aimed by a re-measure under it, and the render only reads what is already
   * flying. */
  const born = props.born
  /* The decision band's line, read once: a stopped main window shows its newest row again at the
   * foot, where the veil cannot dim it. The feed lifts exactly one row when — and only when — the
   * band really has a line to stand there, so a verdict that arrived before the first row never
   * leaves a band-shaped blank. */
  const decisionRow = props.main && veiled ? decisionRowOf(t, pane, props.brief) : null
  /* The nameplate's status badge: the state's own icon at the plate's left end. A moving window
   * wears the running waveform; a verdict wears its glyph — the pause at a gate, the check for work
   * handed in, the fault for a break — and a window that stopped without a verdict wears the quiet
   * dot. The child's title line keeps its own ring and gains none of this: one moving mark per
   * window, and the child's is the ring. */
  const badgeState = atGate ? ' is-wait' : broken ? ' is-broken' : handed ? ' is-done' : moving ? ' is-run' : ''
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
        /* The nameplate is this window's name line: the state's badge at its left end, the title and
         * the readings beside it, and how long the conversation has run at its right end. The number
         * lives at the plate's own right end and not on the readings line, where it would stand in
         * the left-aligned flow and be read as part of the caption. */
        <div className="superworker-oplate">
          <span className={`superworker-obadge${badgeState}`} aria-hidden="true">
            {moving && !atGate ? (
              <span className="superworker-obadge-wave">
                <i /><i /><i />
              </span>
            ) : atGate ? (
              <PauseGlyph stroke={1.7} />
            ) : handed ? (
              <CheckGlyph stroke={1.7} />
            ) : broken ? (
              <FaultGlyph stroke={1.2} />
            ) : (
              <i className="superworker-obadge-dot" />
            )}
          </span>
          <div className="superworker-oplate-id">
            <p className="superworker-oplate-t">
              <span className="superworker-oplate-n">{pane.title ?? ''}</span>
            </p>
            {meta.length === 0 ? null : (
              <p className="superworker-oplate-m">
                {meta.map((item) => (
                  item.kind === 'host' ? (
                    <span key={item.kind} className="superworker-oplate-host">
                      <HostGlyph host={props.host} size={14} />
                      <span>{item.text}</span>
                    </span>
                  ) : (
                    <span
                      key={item.kind}
                      className={item.kind === 'state' ? 'superworker-ostate' : item.kind === 'fault' ? 'superworker-ofault-word' : undefined}
                    >
                      {item.text}
                    </span>
                  )
                ))}
              </p>
            )}
          </div>
          <span className="superworker-ocorner">
            <span className="superworker-num">{elapsedOf(t, spanOf(pane, props.now, props.verdict === false))}</span>
          </span>
        </div>
      ) : (
        <div className="superworker-ohead" style={{ right: HEAD_RIGHT }}>
          <BranchGlyph />
          <span className="superworker-ohead-t">{pane.title ?? ''}</span>
          {readings === null ? null : <span className="superworker-ohead-r">{readings}</span>}
          <span className="superworker-num">{elapsedOf(t, spanOf(pane, props.now, props.verdict === false))}</span>
        </div>
      )}
      <Feed
        window={pane}
        brief={props.brief}
        room={box.rowsRoom}
        provisional={props.provisional === true}
        fresh={props.fresh}
        veiled={veiled}
        main={props.main}
        lift={decisionRow !== null}
      />
      {decisionRow === null ? null : <div className="superworker-odecision">{decisionRow}</div>}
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
            <span>{faultWord}</span>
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
 * The rail: one bar per step still on the table, the one the stage is drawing lit. A bar carries no
 * word — the nameplate on the stage is what names the step being read — so the node's title rides the
 * bar's own name, for a hover and for a screen reader. A press hands the leg back; the panel is what
 * decides the stage follows it.
 */
export function OverviewRail(props: {
  readonly visible: boolean
  readonly legs: OverviewReading['legs']
  readonly litId: string | undefined
  readonly pick: ((session: string) => void) | null
  /** Whether the rail stands as a horizontal row above the windows (the narrowest stage). */
  readonly top?: boolean
}): React.ReactElement | null {
  if (!props.visible) return null
  /* The items waiting on a person sort first, the rest keeping the line's own order: a gate is the
   * one step a reader has to act on, so it must not have to be found among the running ones. */
  const ordered = props.legs
    .map((one, index) => ({ one, index }))
    .sort((a, b) => Number(b.one.waiting === true) - Number(a.one.waiting === true) || a.index - b.index)
    .map(({ one }) => one)
  return (
    <div className={`superworker-orail${props.top === true ? ' is-top' : ''}`} style={props.top === true ? undefined : { left: RAIL_LEFT }}>
      {ordered.map((one) => {
        const on = one.id === props.litId
        const pick = props.pick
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
            title={one.title ?? undefined}
            aria-label={one.title ?? undefined}
            aria-current={on ? 'true' : undefined}
            disabled={press === undefined}
            onClick={press}
          >
            <b aria-hidden="true" style={{ width: railBarWidth(one.rows, on) }} />
          </button>
        )
      })}
    </div>
  )
}

/** The ties from dispatch rows to the windows they opened: drawn first, so the windows stand over them. */
export function OverviewLinks(props: {
  readonly links: readonly OverviewTie[]
  /** Whether the flow skin stands: the light that walks the tie is the flow skin's own drawing,
   *  and the plain skin neither draws it nor renders it. */
  readonly flow?: boolean
}): React.ReactElement | null {
  if (props.links.length === 0) return null
  return (
    <svg className="superworker-olinks" aria-hidden="true">
      {props.links.map(({ id, link }) => (
        <g key={id}>
          <path className="superworker-olink is-live" d={link.d} />
          {props.flow === true ? (
            <circle
              className="superworker-olink-spark"
              r={LINK_DOT_R}
              style={{ offsetPath: `path('${link.d}')` } as React.CSSProperties}
            />
          ) : null}
          <circle className="superworker-olink-dot" cx={link.fromX} cy={link.fromY} r={LINK_DOT_R} />
        </g>
      ))}
    </svg>
  )
}

/**
 * The count of windows the cap folded away: three dots and the number, on the column's own top edge.
 * It says a fact the five windows cannot say about themselves, and it is a count, never a window.
 */
export function SpillMark(props: {
  readonly spill: OverviewSpill | undefined
  readonly hiddenChildren: number
}): React.ReactElement | null {
  if (props.spill === undefined) return null
  return (
    <div
      className="superworker-ospill"
      aria-hidden="true"
      style={{ left: props.spill.left, top: props.spill.top, width: props.spill.width, height: props.spill.height }}
    >
      {Array.from({ length: SPILL_DOTS }, (_, dot) => <i key={dot} />)}
      <span className="superworker-num">{`+${props.hiddenChildren}`}</span>
    </div>
  )
}

/** The dispatch's own fork: the mark a child window's title line carries, the same drawing the
 *  dispatch row wears in the feed's own mark set. */
function BranchGlyph(): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="M3.2 2.4v7.2M3.2 6h3a2 2 0 0 0 2-2V2.8M3.2 6h3a2 2 0 0 1 2 2v1.2" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
      <circle cx="8.2" cy="2.6" r="1.2" fill="currentColor" />
      <circle cx="8.2" cy="9.4" r="1.2" fill="currentColor" />
    </svg>
  )
}

/** One chevron for the pager's two steps. */
function PageGlyph(props: { readonly back: boolean }): React.ReactElement {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path
        d={props.back ? 'M7.4 2.6 3.8 6l3.6 3.4' : 'M4.6 2.6 8.2 6 4.6 9.4'}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/**
 * The child pager: which slice of the children the column draws, and how many there are in all. The
 * box is the geometry's; a page's long list is reached by these two steps, never by widening the
 * column or leaving a child unreadable.
 */
export function OverviewPager(props: {
  readonly box: PagerBox
  readonly page: number
  readonly perPage: number
  readonly total: number
  readonly onPage: (page: number) => void
}): React.ReactElement {
  const t = useT()
  const from = props.page * props.perPage + 1
  const to = Math.min(props.total, props.page * props.perPage + props.perPage)
  const canBack = props.page > 0
  const canNext = to < props.total
  return (
    <div
      className="superworker-ochildnav"
      style={{ left: props.box.left, top: props.box.top, width: props.box.width, height: props.box.height }}
    >
      <button
        type="button"
        className="superworker-ochildnav-step"
        disabled={!canBack}
        aria-label={t('overview.child.prev')}
        onClick={() => { if (canBack) props.onPage(props.page - 1) }}
      >
        <PageGlyph back />
      </button>
      <span className="superworker-ochildnav-label" role="status">
        {t('overview.child.range', { from, to, total: props.total })}
      </span>
      <button
        type="button"
        className="superworker-ochildnav-step"
        disabled={!canNext}
        aria-label={t('overview.child.next')}
        onClick={() => { if (canNext) props.onPage(props.page + 1) }}
      >
        <PageGlyph back={false} />
      </button>
    </div>
  )
}
