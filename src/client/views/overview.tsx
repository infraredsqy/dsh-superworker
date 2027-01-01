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
import type { OverviewReading } from '../../model/index.ts'
import {
  CHILD_PAGE,
  CHILD_FOOT,
  CHILD_HEAD,
  FEED_LEFT,
  FEED_RIGHT,
  MAIN_FOOT,
  MAIN_HEAD,
  RAIL_TOP_BAND,
  RETRY_GAP,
  ROW_H,
} from './overview-geom.ts'
import { useOverviewStage } from './overview-stage.ts'
import { useOverviewCast, useOverviewCastCommit } from './overview-cast.ts'
import { useOverviewHandover } from './overview-handover.ts'
import { useOverviewFlights } from './overview-flights.ts'
import { useOverviewOpenings } from './overview-openings.ts'
import { useOverviewFresh } from './overview-fresh.ts'
import { OverviewLinks, OverviewPager, OverviewRail, SpillMark, verdictOf, WindowPane } from './overview-panes.tsx'
import { OverviewModeControl } from './overview-mode.tsx'
import type { MapStyle, OverviewMode } from '../seams/prefs.ts'
import type { WindowGo } from './overview-motion.ts'

export type { WindowGo } from './overview-motion.ts'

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
  /**
   * Which of the two looks the stage wears: the flow skin (the sweep, the wash, the walking light)
   * or the plain one without them. The external geometry is the same drawing under both — the skin
   * is a class on this root and nothing else — so a switch re-dresses the stage in place and no
   * window moves. Absent, the flow skin stands, which is the panel's own default.
   */
  readonly mapStyle?: MapStyle
  /**
   * Where a press on the floating retry button goes, when the main window is broken. The button
   * hangs below the broken window's own box, absolutely placed from the geometry, and is drawn
   * only when the callback is handed in — no callback, no button.
   */
  readonly onRetry?: (() => void) | undefined
  /**
   * The word the retry button carries. The panel's locale tables are not this node's to extend, so
   * the text arrives from the caller; without it the button wears the shared glyph alone.
   */
  readonly retryLabel?: string | undefined
  /** Whether the retry press is currently in flight: disables the button until it settles. */
  readonly retryBusy?: boolean | undefined
  /**
   * The host word the record names for each conversation, by session id, when the shell hands one
   * in. The nameplate draws the mark beside it; a conversation the record names no host for draws
   * none — nothing here guesses a host from the browser it runs in.
   */
  readonly hosts?: Readonly<Record<string, string>> | undefined
}): React.ReactElement {
  const { reading } = props
  /* The pane assembles the motion stations and their drawing: each fact owns its own hook and its
   * own mark, and this function only hands the previous beat's values from one to the next. */
  const stage = useOverviewStage()
  /* Which page of the children the column draws: two at a time, the page clamped to what the
   * reading holds. A different main conversation is a different page's subject, so its page starts
   * at the first again. */
  const childTotal = reading.children.length
  const lastPage = Math.max(0, Math.ceil(childTotal / CHILD_PAGE) - 1)
  const mainId = reading.main?.id
  const [childPage, setChildPage] = React.useState<{ readonly main: string | undefined; readonly page: number }>({ main: undefined, page: 0 })
  const page = childPage.main === mainId ? Math.min(childPage.page, lastPage) : 0
  const goPage = React.useCallback((next: number): void => {
    setChildPage({ main: mainId, page: Math.max(0, Math.min(next, lastPage)) })
  }, [mainId, lastPage])
  const visibleChildren = React.useMemo(
    () => reading.children.slice(page * CHILD_PAGE, page * CHILD_PAGE + CHILD_PAGE),
    [reading.children, page],
  )
  const currentIds = React.useMemo(
    () => new Set([reading.main?.id, ...visibleChildren.map((one) => one.id)].filter((one): one is string => one !== undefined)),
    [reading.main?.id, visibleChildren],
  )
  const openings = useOverviewOpenings({ reading, currentIds })
  const cast = useOverviewCast({
    reading,
    children: visibleChildren,
    childTotal,
    mode: props.mode,
    stage: stage.stage,
    marks: stage.marks,
    currentIds,
    provisional: openings.provisional,
  })
  const handover = useOverviewHandover({
    reading,
    marks: stage.marks,
    mainBefore: cast.mainBefore,
    castBefore: cast.castBefore,
    swappedMain: cast.swappedMain,
    windowsRef: cast.windowsRef,
    boxesRef: cast.boxesRef,
    arrivalNow: stage.arrivalNow,
    stageEntered: stage.stageEntered,
  })
  const flights = useOverviewFlights({
    reading,
    children: visibleChildren,
    mode: props.mode,
    brief: cast.brief,
    placement: cast.placement,
    boxOf: cast.boxOf,
    windowsRef: cast.windowsRef,
    boxesRef: cast.boxesRef,
    leavingIds: cast.leavingIds,
    currentIds: cast.currentIds,
    arrivedNow: cast.arrivedNow,
  })
  const fresh = useOverviewFresh({ reading })
  useOverviewCastCommit({
    reading,
    children: visibleChildren,
    placement: cast.placement,
    boxesRef: cast.boxesRef,
    windowsRef: cast.windowsRef,
    currentIds: cast.currentIds,
    mainId: cast.mainId,
    heldIds: cast.heldIds,
    mainBefore: cast.mainBefore,
    arrivedNow: cast.arrivedNow,
    arrivedOnce: cast.arrivedOnce,
    leaving: cast.leaving,
    joined: flights.joined,
    openings: openings.openings,
    openingMarks: openings.openingMarks,
    lastRowKeyRef: fresh.lastRowKeyRef,
    setHeldIds: cast.setHeldIds,
    setHeldMain: cast.setHeldMain,
    resetFlights: flights.resetFlights,
    forgetFlights: flights.forgetFlights,
  })

  /* The rail's lit bar: the leg the stage is drawing, which is the main window's own step. A leg is
   * a step of the line, so the lit bar is a step and never the child column's first seat. */
  const litId = reading.main?.id
  /* Whether the stage's own window is the broken one: the same verdict the pane reads, so the
   * floating button belongs to exactly the window that wears the break's frame. */
  const mainBroken = reading.main !== null && verdictOf({ window: reading.main, reads: true, main: true }).broken
  const plain = props.mapStyle === 'plain'
  return (
    <div
      className={`superworker-overview${props.mode === 'brief' ? ' is-brief' : ''}${plain ? ' is-plain' : ' is-glow'}`}
      ref={stage.bodyRef}
    >
      <OverviewRail visible={cast.placement.railVisible} top={cast.placement.railTop} legs={reading.legs} litId={litId} pick={props.pick ?? null} />
      {/* On the narrowest stage the rail is a row above the scroll frame, not a layer over it: the
       * scrolling viewport starts below the rail's band and the field is shifted up by the same
       * distance, so scrolled content is clipped by the frame instead of passing under the bars. */}
      <div className="superworker-oscroll" style={cast.placement.railTop ? { top: RAIL_TOP_BAND } : undefined}>
        <div
          className={`superworker-ofield${cast.settling ? ' is-settle' : ''}${flights.joining ? ' is-join' : ''}${handover.appearing ? ' is-first' : ''}`}
          style={{
            height: cast.placement.fieldHeight,
          ...(cast.placement.railTop ? { marginTop: -RAIL_TOP_BAND } : {}),
          /* The field is the stage's own frame — the sheet lays it over the whole stage — and the
           * boxes inside it are already in stage coordinates. Writing the field's own left/top here
           * as well would add that offset a second time. */
          '--superworker-plate-out': `${cast.placement.plateOut}px`,
          '--superworker-orow-h': `${ROW_H}px`,
          '--superworker-main-head': `${MAIN_HEAD}px`,
          '--superworker-main-foot': `${MAIN_FOOT}px`,
          '--superworker-child-head': `${CHILD_HEAD}px`,
          '--superworker-child-foot': `${CHILD_FOOT}px`,
          '--superworker-feed-left': `${FEED_LEFT}px`,
          '--superworker-feed-right': `${FEED_RIGHT}px`,
          } as React.CSSProperties}
        >
        <OverviewLinks links={flights.links} flow={!plain} />
        {stage.measured && reading.main !== null ? (
          <WindowPane
            box={cast.placement.main}
            window={reading.main}
            main
            leave={cast.leavingIds.includes(reading.main.id)}
            fresh={fresh.freshMarks.held.has(reading.main.id)}
            /* The main window has no source: it is the conversation this pane is about, so it was
             * already here. Its own appearance scales up where it stands; it never travels. */
            born={undefined}
            grow={openings.opening.has(reading.main.id)}
            provisional={openings.provisional.has(reading.main.id)}
            brief={cast.linesOf(reading.main)}
            now={props.now}
            go={props.go}
            host={props.hosts?.[reading.main.id]}
          />
        ) : null}
        {stage.measured && reading.main !== null && mainBroken && props.onRetry !== undefined ? (
          <button
            type="button"
            className="superworker-oretry"
            disabled={props.retryBusy === true}
            style={{
              /* The window's own right end, on the ground the geometry keeps below it: the button
                 hangs under the box, absolutely placed, so nothing in the document flow moves —
                 and no window is pushed up to make room for it. */
              left: cast.placement.main.left + cast.placement.main.width,
              top: cast.placement.main.top + cast.placement.main.height + RETRY_GAP,
            }}
            onClick={props.onRetry}
          >
            {props.retryLabel ?? '↻'}
          </button>
        ) : null}
        {visibleChildren.map((one) => {
          /* The box comes from the cast by id, never from the child's index: a window still folding
           * holds the slot it stood in, so the survivors keep the boxes they drew with. */
          const box = cast.boxOf(one.id)
          if (box === undefined || !stage.measured) return null
          return (
            <WindowPane
              key={one.id}
              box={box}
              window={one}
              main={false}
              leave={cast.leavingIds.includes(one.id)}
              fresh={fresh.freshMarks.held.has(one.id)}
              /* A child grows out of the row that dispatched it, and only while its entrance is
               * owed: the mark is taken on the first drawing that can carry it and kept in `flying`
               * until the entrance's span has run. A child that joins *during* the stage's own
               * arrival keeps its flight — the sheet excludes a flying window from the stage's
               * appearance, so the two never put two transforms on one box. */
              born={flights.flying.get(one.id)}
              grow={openings.opening.has(one.id)}
              provisional={openings.provisional.has(one.id)}
              brief={cast.linesOf(one)}
              now={props.now}
              go={props.go}
              host={props.hosts?.[one.id]}
            />
          )
        })}
        <SpillMark spill={cast.spill} hiddenChildren={reading.hiddenChildren} />
        {cast.leavingIds.map((id) => {
          if (cast.currentIds.has(id)) return null
          /* Its slot is still in the cast — that is what keeps the room from closing under it — so the
           * box it folds in is the one the column is measuring right now, not a remembered copy. */
          const box = cast.boxOf(id) ?? cast.boxesRef.current.get(id)
          const window = cast.windowsRef.current.get(id)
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
              brief={cast.linesOf(window)}
              now={props.now}
              go={props.go}
              host={props.hosts?.[id]}
            />
          )
        })}
        {handover.past.map((pane) => (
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
            brief={cast.linesOf(pane.window)}
            now={props.now}
            go={null}
          />
        ))}
        {cast.placement.pager === undefined || childTotal <= CHILD_PAGE ? null : (
          <OverviewPager box={cast.placement.pager} page={page} perPage={CHILD_PAGE} total={childTotal} onPage={goPage} />
        )}
        </div>
      </div>
      {/* The drawing's own switch, on the pane's corner: it stands over the field and never in it —
          the field is the windows' painting layer and takes no pointer, so a control inside it would
          be a picture of a switch. It is the reader's pick and nothing else; which drawing is in
          front says nothing about the reading, and the reading knows nothing about it. */}
      <OverviewModeControl mode={props.mode} onMode={props.onMode} />
    </div>
  )
}
