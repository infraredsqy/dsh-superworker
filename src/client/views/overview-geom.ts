/**
 * The overview's layout, as pure arithmetic: no DOM, no React, no clock of its own.
 *
 * The reading says which windows there are and how many rows each one holds; this module says where
 * each window stands and how tall it is, for a stage of a given size. The sheet draws boxes from
 * these numbers and states none of them itself — like the map's card box, they are stated once,
 * here. Same reading, same size, same picture: a reader comparing two moments is not comparing two
 * layouts.
 *
 * The ground rules this arithmetic holds by, whatever the stage does:
 *
 * - One stage, three widths. A wide stage (the panel's own width above the stacked break) is the
 *   three-column scene: the main window on the left, the ground between, the children in a column on
 *   the right. A narrower stage stacks the children under the main window, indented; the narrowest
 *   lifts the node rail from the left edge to a row above the windows. The breakpoints are the
 *   sheet's own container readings, stated here once so the geometry and the drawing agree.
 * - The node rail is the line's switch over its steps, never an index of the children column: it
 *   stands with the first leg on the table, wherever that column does, and a child's arrival,
 *   departure or paging never changes one bar's place. Bars keep a fixed length (the chosen one a
 *   step longer). A single leg still shows its bar: the rail is where the stage's own step says
 *   its tone, and V15 draws it for a lone gate.
 * - The main window hugs its content. With no child it stands alone at the scene's own solo width;
 *   with children it takes the rest of the scene after the ground and the children's share.
 * - The children stand in one column beside the main window, at most a page of them at once; a
 *   child never grows past the rows it actually has. On a wide stage the tallest windows are the
 *   ones capped so the page fits the field's height, the shorter ones keeping their natural height.
 * - A child's window is tied to the dispatch row that opened it by one line: out of the main
 *   window's right edge on that row's middle, across the ground between the two windows, into the
 *   child's left edge on its own middle. The tie is an identity — the row's own call id — never a
 *   neighbouring row: when every drawn child finds its visible dispatch row each line leaves from
 *   that row, and when any drawn child cannot (missing anchor or scrolled off the top) the whole
 *   group falls back to evenly spaced anchors centred on the main window's right edge.
 * - The children the page does not draw are reached by its pager, not by widening the column: the
 *   pager sits under the column on a wide stage and above the children on a stacked one.
 * - The windows the five-window cap folded away are counted, not drawn: three dots and the number
 *   stand on the children column's own top edge. A count, never an eighth window.
 */

/** One feed row's height; the feed's room is counted in these. The v10 window's rows stand a
 *  breath taller (26 against the 24 the first sheet drew), so the line rides the design's own
 *  rhythm; the capacity below keeps its meaning, and the tallest window still stands ten rows. */
export const ROW_H = 26

/** Where the rail's own marks start on the wide stage, inside its floating lane. */
export const RAIL_LEFT = 8

/** The stage width at or under which the children stack under the main window. V15 reads 875 on
 *  the panel; this stage is that panel less the page's own horizontal inset (24 a side on a stage
 *  this wide), so the same viewport breaks here. */
export const STACK_AT = 827

/** The stage width at or under which the rail lifts to a row above the windows. V15 reads 530 on
 *  the panel; the page's inset at this width is 14 a side, so 502 is the same viewport break. */
export const NARROW_AT = 502

/** The scene's own ceiling on a wide stage, and the inset it keeps inside the stage's padding. */
export const SCENE_MAX_W = 866
export const SCENE_INSET = 30
export const WIDE_PAD_X = 42

/** The stacked scene's ceiling, its own inset and the stage's padding at that width. */
export const STACK_MAX_W = 480
export const STACK_SCENE_INSET = 21
export const STACK_PAD_X = 47

/** The narrowest stage's scene inset and padding. */
export const NARROW_SCENE_INSET = 7
export const NARROW_PAD_X = 20

/** The vertical breathing a stage keeps around its content, per width. */
export const WIDE_PAD_Y = 42
export const STACK_PAD_Y = 35
export const NARROW_PAD_TOP = 10
export const NARROW_PAD_BOTTOM = 30

/** The horizontal row the rail stands in on the narrowest stage: top margin plus its buttons. */
export const RAIL_TOP_GAP = 6
export const RAIL_TOP_H = 30
export const RAIL_TOP_BAND = RAIL_TOP_GAP + RAIL_TOP_H

/** The three-column scene's own proportions: the ground breathes 11% of the scene (68–98), the
 *  children's column takes 32% of it (never under 226), and the main window keeps at least 340. */
export const GAP_X_MIN = 68
export const GAP_X_MAX = 98
export const GAP_X_SHARE = 0.11
export const CHILD_SHARE = 0.32
export const CHILD_MIN_W = 226
export const MAIN_MIN_W = 340

/** A solo main window's own ceiling (no children column). */
export const SOLO_MAX_W = 476

/** The ground between two children of the children column, wide and stacked. */
export const GAP_Y = 24
export const STACK_CHILD_GAP = 13
export const STACK_CHILD_TOP = 34
export const STACK_CHILD_INDENT = 14

/** How many children one page draws, and the pager's own box. */
export const CHILD_PAGE = 2
export const PAGER_H = 20
export const PAGER_GAP = 11

/** Main window: top to the first feed row (the probing nameplate and a breath), and under the last one. */
export const MAIN_HEAD = 96
export const MAIN_FOOT = 20

/** Child window: its one title line at the top, and under the feed. */
export const CHILD_HEAD = 32
export const CHILD_FOOT = 12

/** The tallest a window column's content stands on the wide stage: the reading capacity's bound. */
export const FIELD_MAX_H = 380

/** The ground between a broken window's own bottom edge and the floating retry button hanging
 *  under it. The button is absolutely placed from its window's box, so the gap is geometry like
 *  every other distance on this stage — stated once, here. */
export const RETRY_GAP = 14

/** The window frame's hairline on both ends; without it the last row would be counted as fitting when it does not. */
export const BOX_BORDER = 2

/** The hairline on one end, as the sheet draws it (`0.5px`): a pane's padding box — what its absolutely
 * placed feed hangs off — ends this far above the pane's own bottom edge. */
const FRAME_SIDE = 0.5

/** How far the nameplate probes out of the main window's left edge at most, wide and narrow. */
export const PLATE_OUT = 32
export const NARROW_PLATE_OUT = 12

/** The rail stands from its first leg: one step on the table already has a bar, as V15 draws it. */
export const RAIL_FROM = 1

/** The rail bar's width: one fixed short rule, the lit one a step longer; a child's rows never
 *  lengthen it, so a subagent coming or going moves no bar. */
export function railBarWidth(_rows: number, lit: boolean): number {
  return lit ? 24 : 14
}

/** One window's box, in stage pixels, with the rows its feed has room for. */
export interface OverviewBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly rowsRoom: number
}

/** The stage the pane measures itself against, in pixels. */
export interface StageSize {
  readonly width: number
  readonly height: number
}

/** Where everything stands for one stage and one reading's row counts. */
export interface OverviewPlacement {
  /** The stage's own frame height: at least the stage, taller when a stacked layout scrolls. */
  readonly fieldLeft: number
  readonly fieldTop: number
  readonly fieldWidth: number
  readonly fieldHeight: number
  readonly main: OverviewBox
  /** This page's children, top first; empty when none is drawn. */
  readonly children: readonly OverviewBox[]
  /** How far the nameplate probes left of the main window's edge, clamped to the stage. */
  readonly plateOut: number
  /** Whether the node rail stands: it takes two legs of the line, one other step to switch to. */
  readonly railVisible: boolean
  /** Whether the rail stands as a horizontal row above the windows (the narrowest stage). */
  readonly railTop: boolean
  /** Whether the children stand under the main window rather than beside it. */
  readonly stack: boolean
  /** Where the pager stands when the page has more children than one group holds; absent otherwise. */
  readonly pager: PagerBox | undefined
}

/** One box in stage pixels: the pager's own seat. */
export interface PagerBox {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** The room one window's feed has: the pane's height less its head, its foot and its frame, in rows. A
 * box too short for even one row has no room rather than a negative count — a stage that small still
 * draws, it just has nothing to stand rows in. */
function roomOf(height: number, head: number, foot: number): number {
  return Math.max(0, Math.floor((height - BOX_BORDER - head - foot) / ROW_H))
}

/** The tallest a feed could ever stand, in rows: the bound the caller gives the reading's cut. The
 * capacity is the rows the tallest window can stand, and the main window is that window — its head
 * and foot are the deeper pair, so at the field's own height it holds the fewest rows of the two
 * frames and its count is the bound both keep: 96 + n*26 + 20 + 2 <= 380 stands ten rows. */
export const READING_CAPACITY = roomOf(FIELD_MAX_H, MAIN_HEAD, MAIN_FOOT)

/**
 * The layout for one stage and one reading: the main window's box, the children column's boxes in
 * the reading's order, and where the field stands. Every number is arithmetic over the inputs —
 * the same stage and the same row counts give the same boxes.
 */
function mainHeightOf(rows: number): number {
  return MAIN_HEAD + Math.max(0, rows) * ROW_H + MAIN_FOOT + BOX_BORDER
}

function childHeightOf(rows: number): number {
  return CHILD_HEAD + Math.max(0, rows) * ROW_H + CHILD_FOOT + BOX_BORDER
}

/**
 * The tallest heights a column of children can stand at inside `room`, the short ones keeping their
 * natural height and the tallest sharing what is left equally — a child never grows past its rows,
 * and none is left unread while another crowds it out. Under the one-row floor a child can still
 * keep its title line: the feed's fade is the cut, not the window's absence.
 */
function fitChildHeights(naturals: readonly number[], room: number): number[] {
  const n = naturals.length
  if (n === 0) return []
  const least = CHILD_HEAD + CHILD_FOOT + BOX_BORDER + ROW_H
  const out = new Array<number>(n).fill(0)
  const order = naturals.map((h, i) => ({ h, i })).sort((a, b) => a.h - b.h || a.i - b.i)
  let remaining = room
  for (let k = 0; k < n; k += 1) {
    const here = order[k]!
    const share = Math.floor(remaining / (n - k))
    const h = Math.max(Math.min(least, room), Math.min(here.h, share))
    out[here.i] = h
    remaining -= h
  }
  return out
}

export function layoutOverview(input: {
  readonly stage: StageSize
  /** The main window's row count at this moment. */
  readonly mainRows: number
  /** This page's each child's row count, in the reading's order. */
  readonly childRows: readonly number[]
  /** How many legs the rail offers; the rail stands from its first leg (see RAIL_FROM). */
  readonly legCount: number
  /** How many children the reading holds in all — the pager counts these, not only this page's. */
  readonly childTotal?: number
}): OverviewPlacement {
  const { stage, mainRows, childRows } = input
  const width = Math.max(0, stage.width)
  const height = Math.max(0, stage.height)
  const n = childRows.length
  const childTotal = Math.max(n, input.childTotal ?? n)
  const showPager = childTotal > CHILD_PAGE && n > 0
  const wantRail = input.legCount >= RAIL_FROM
  const stack = width <= STACK_AT
  const narrow = width <= NARROW_AT
  const railTop = wantRail && narrow
  const railVisible = wantRail

  const mainH = mainHeightOf(mainRows)
  const naturals = childRows.map(childHeightOf)
  let children: OverviewBox[] = []
  let pager: PagerBox | undefined
  let main: OverviewBox
  let fieldHeight: number
  let plateOut: number

  if (!stack) {
    /* ---- Wide: the three-column scene ------------------------------------------------ */
    const innerW = Math.max(0, width - WIDE_PAD_X * 2)
    const sceneW = Math.min(Math.max(0, innerW - SCENE_INSET * 2), SCENE_MAX_W)
    let gapX = 0
    let childW = 0
    let mainW: number
    if (n > 0) {
      gapX = Math.max(GAP_X_MIN, Math.min(GAP_X_MAX, Math.round(sceneW * GAP_X_SHARE)))
      childW = Math.max(CHILD_MIN_W, Math.round(sceneW * CHILD_SHARE))
      if (sceneW - gapX - childW < MAIN_MIN_W) {
        /* The pair's floors come first; the ground gives way to the children's floor, then the
           children's floor itself yields so the main window never goes under its own. */
        childW = Math.max(CHILD_MIN_W, sceneW - gapX - MAIN_MIN_W)
        if (sceneW - gapX - childW < MAIN_MIN_W) {
          gapX = Math.max(0, sceneW - childW - MAIN_MIN_W)
          if (sceneW - gapX - childW < MAIN_MIN_W) childW = Math.max(0, sceneW - gapX - MAIN_MIN_W)
        }
      }
      mainW = Math.max(0, sceneW - gapX - childW)
    } else {
      mainW = Math.min(sceneW, SOLO_MAX_W)
    }
    const left = Math.max(0, Math.round((width - (mainW + gapX + childW)) / 2))
    /* The tallest children are capped so the whole column, pager included, fits the field's height;
       the shorter ones keep the height their own rows ask for. */
    const pagerTail = showPager ? PAGER_GAP + PAGER_H : 0
    const heights = fitChildHeights(naturals, FIELD_MAX_H - GAP_Y * Math.max(0, n - 1) - pagerTail)
    const colH = n === 0
      ? 0
      : heights.reduce((a, b) => a + b, 0) + GAP_Y * (n - 1) + pagerTail
    const contentH = Math.max(mainH, colH)
    const padY = WIDE_PAD_Y
    const top = contentH + padY * 2 <= height
      ? Math.round((height - contentH) / 2)
      : padY
    main = {
      left,
      top: top + Math.round((contentH - mainH) / 2),
      width: mainW,
      height: mainH,
      rowsRoom: roomOf(mainH, MAIN_HEAD, MAIN_FOOT),
    }
    let y = top + Math.round((contentH - colH) / 2)
    const childLeft = left + mainW + gapX
    for (let i = 0; i < n; i += 1) {
      const h = heights[i]!
      children.push({ left: childLeft, top: y, width: childW, height: h, rowsRoom: roomOf(h, CHILD_HEAD, CHILD_FOOT) })
      y += h + GAP_Y
    }
    if (showPager) {
      pager = { left: childLeft, top: y - GAP_Y + PAGER_GAP, width: childW, height: PAGER_H }
    }
    fieldHeight = Math.max(height, top + contentH + padY)
    plateOut = Math.max(0, Math.min(PLATE_OUT, left))
  } else {
    /* ---- Stacked: the children under the main window, scrolling when the stage is short --- */
    const inset = narrow ? NARROW_SCENE_INSET : STACK_SCENE_INSET
    const padX = narrow ? NARROW_PAD_X : STACK_PAD_X
    const maxScene = narrow ? Number.POSITIVE_INFINITY : STACK_MAX_W
    const mainW = Math.max(0, Math.min(width - padX * 2 - inset * 2, maxScene))
    const left = Math.round((width - mainW) / 2)
    const railBand = railTop ? RAIL_TOP_BAND : 0
    const padTop = narrow ? NARROW_PAD_TOP : STACK_PAD_Y
    const padBottom = narrow ? NARROW_PAD_BOTTOM : STACK_PAD_Y
    const childW = Math.max(0, mainW - STACK_CHILD_INDENT)
    const childLeft = left + STACK_CHILD_INDENT
    const pagerH = showPager ? PAGER_H + (STACK_CHILD_GAP - 2) : 0
    const kidsH = n === 0
      ? 0
      : STACK_CHILD_TOP + pagerH + naturals.reduce((a, b) => a + b, 0) + STACK_CHILD_GAP * (n - 1)
    const bodyH = mainH + kidsH
    const availH = height - railBand - padTop - padBottom
    const startY = railBand + padTop + (availH > bodyH ? Math.round((availH - bodyH) / 2) : 0)
    main = { left, top: startY, width: mainW, height: mainH, rowsRoom: roomOf(mainH, MAIN_HEAD, MAIN_FOOT) }
    let y = startY + mainH
    if (n > 0) {
      const top0 = y + STACK_CHILD_TOP
      if (showPager) {
        pager = { left: childLeft, top: top0, width: childW, height: PAGER_H }
      }
      y = top0 + pagerH
      for (let i = 0; i < n; i += 1) {
        const h = naturals[i]!
        children.push({ left: childLeft, top: y, width: childW, height: h, rowsRoom: roomOf(h, CHILD_HEAD, CHILD_FOOT) })
        y += h + STACK_CHILD_GAP
      }
      y -= STACK_CHILD_GAP
    } else {
      y = startY + mainH
    }
    /* With the rail lifted into a row above the windows, the scroll frame starts below that band,
       so the stage's usable height for flow is the stage less the band. */
    fieldHeight = Math.max(height - railBand, y + padBottom)
    plateOut = Math.max(0, Math.min(narrow ? NARROW_PLATE_OUT : PLATE_OUT, left))
  }

  return {
    fieldLeft: 0,
    fieldTop: 0,
    fieldWidth: width,
    fieldHeight,
    main,
    children,
    plateOut,
    railVisible,
    railTop,
    stack,
    pager,
  }
}

/* ---- The marks a window can carry ---------------------------------------- */
/* Two fillings: the delivered window's check over its body, the pause a window held at a person's
 * gate wears in the same square, and the small ring that says the window is still moving, in its
 * head. A break is not a mark — the window's own frame wears it, so the stage states no box for it.
 * Sizes and positions are the design's own table, stated here so the drawing reads them and neither
 * the component nor the sheet keeps a copy. */

/** The feed's own insets: the band its rows stand in, and the box a window's mark centres on. */
export const FEED_LEFT = 24
export const FEED_RIGHT = 20

/** The check: the design's 44 square, and the pen that draws it — 4px on screen, stated in the glyph's 12-unit viewBox. */
export const MARK_CHECK = 44
export const MARK_CHECK_STROKE = 1.09

/** The disc of the window's own ground the check stands on, so it never melts into the rows behind it. */
export const MARK_SCRIM = 108

/** The fault line a broken window says: the glyph's size and the line's height. The word is short in
 * every language on purpose — the conversation behind the press carries the detail. */
export const FAULT_MARK = 16
export const FAULT_LINE_H = 20

/** The running ring: 10 across, standing in the child's title-line cell — a 20 cell, right 16, top 7. */
export const RING_SIZE = 10
export const RING_CELL = 20
export const RING_RIGHT = 16
export const RING_TOP = 7

/**
 * Where a child's title line stops on the right: at the ring's cell's own edge. The cell is the
 * ring's and no one else's, so the line's last word — the elapsed number — can never be put under
 * the turning ink; the ring keeps the cell's own ground on every side of it.
 */
export const HEAD_RIGHT = RING_RIGHT + RING_CELL

/** One mark's box in its pane's own coordinates, and the pen its glyph is stroked with. */
export interface OverviewMark {
  readonly left: number
  readonly top: number
  readonly size: number
  readonly stroke: number
}

/**
 * Where a window's check stands: on the middle of the process band, the band running from the head to
 * the window's own foot. The main window is the only one that is ever marked, and it reads its head
 * and foot here the same way any box did. A box too short or too narrow to hold the mark still states
 * a box inside the pane rather than a negative one.
 */
export function layoutMark(input: {
  readonly width: number
  readonly height: number
  readonly head: number
  readonly foot: number
  readonly size: number
  readonly stroke: number
}): OverviewMark {
  const { width, height, head, foot, size, stroke } = input
  const bandTop = Math.min(head, height)
  const bandBottom = Math.max(bandTop, height - foot)
  const bandWidth = Math.max(0, width - FEED_LEFT - FEED_RIGHT)
  const left = FEED_LEFT + Math.round((bandWidth - size) / 2)
  const top = bandTop + Math.round((bandBottom - bandTop - size) / 2)
  return {
    left: Math.max(0, Math.min(left, width - size)),
    top: Math.max(0, Math.min(top, height - size)),
    size,
    stroke,
  }
}

/** The fault line's own box, in its pane's own coordinates: the whole width of the band, one line tall. */
export interface OverviewFault {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Where a broken window's one line stands: centred on the process band's middle — the same middle
 * the check takes, so the eye that learned where a verdict lives finds this one there too. The line
 * takes the band's whole width and centres what it holds in it; a pane too short for the line keeps
 * it inside the pane rather than stating a box that falls off.
 */
export function layoutFault(input: {
  readonly width: number
  readonly height: number
  readonly head: number
  readonly foot: number
}): OverviewFault {
  const { width, height, head, foot } = input
  const bandTop = Math.min(head, height)
  const bandBottom = Math.max(bandTop, height - foot)
  const top = bandTop + Math.round((bandBottom - bandTop - FAULT_LINE_H) / 2)
  return {
    left: FEED_LEFT,
    top: Math.max(0, Math.min(top, height - FAULT_LINE_H)),
    width: Math.max(0, width - FEED_LEFT - FEED_RIGHT),
    height: FAULT_LINE_H,
  }
}

/** The running ring's own box: the child's title-line cell, on the same centre the check would take. */
export interface OverviewRing {
  readonly left: number
  readonly top: number
  readonly size: number
}

/**
 * Where the running ring turns: centred in the child window's title-line cell. A pane narrower
 * than that cell still states a box inside itself rather than a negative one.
 */
export function layoutRing(input: { readonly width: number }): OverviewRing {
  const cellLeft = input.width - RING_RIGHT - RING_CELL
  const left = Math.max(0, cellLeft) + Math.round((RING_CELL - RING_SIZE) / 2)
  return {
    left: Math.max(0, Math.min(left, input.width - RING_SIZE)),
    top: RING_TOP + Math.round((RING_CELL - RING_SIZE) / 2),
    size: RING_SIZE,
  }
}

/** The dot where a line leaves the main window, as the demo draws it. */
export const LINK_DOT_R = 2.5

/** How far a line turns with a corner instead of a right angle; a short run shortens it further. */
export const LINK_BEND = 12

/** Vertical spacing between centred fallback anchors on the main window's right edge. */
export const LINK_FALLBACK_GAP = ROW_H

/** Minimum inset kept from the main window's top and bottom edges for centred fallback anchors. */
export const LINK_EDGE_PAD = 20

/** One line from a dispatch row to the window that row started, in stage pixels. */
export interface OverviewLink {
  /** The path's own `d`, drawn inside the stage's frame. */
  readonly d: string
  /** Where the line leaves the main window: its right edge, on the anchored row's centre. */
  readonly fromX: number
  readonly fromY: number
  /** Where the line enters the child window: its left edge, on its own centre. */
  readonly toX: number
  readonly toY: number
}

/** Build one routed path between an anchor on the main edge and a child's left middle. */
function buildLink(fromX: number, fromY: number, toX: number, toY: number, gap: number): OverviewLink {
  const midX = fromX + gap / 2
  const dy = toY - fromY
  if (dy === 0) {
    /* Two middles on one line: across the ground and straight in, no corner to turn. */
    return { d: `M${fromX} ${fromY} H${toX}`, fromX, fromY, toX, toY }
  }
  const bend = Math.max(0, Math.min(LINK_BEND, Math.abs(dy), gap / 2))
  const dir = dy > 0 ? 1 : -1
  const d = bend === 0
    ? `M${fromX} ${fromY} H${midX} V${toY} H${toX}`
    : `M${fromX} ${fromY} H${midX - bend} Q${midX} ${fromY} ${midX} ${fromY + dir * bend} V${toY} H${toX}`
  return { d, fromX, fromY, toX, toY }
}

/** Evenly spaced anchor heights centred on the main window's right edge, clamped inside its frame. */
function centeredAnchorYs(main: OverviewBox, count: number): number[] {
  const midY = main.top + main.height / 2
  if (count <= 1) return count === 1 ? [midY] : []
  const edgePad = Math.min(LINK_EDGE_PAD, main.height / 2)
  const span = Math.max(0, main.height - edgePad * 2)
  const step = Math.min(LINK_FALLBACK_GAP, span / (count - 1))
  const start = midY - ((count - 1) * step) / 2
  return Array.from({ length: count }, (_, index) => start + index * step)
}

/** One child seat considered for a link from the main window. */
export interface OverviewLinkItem {
  readonly id: string
  readonly child: OverviewBox
  /** The anchored row's place among the rows the main window draws, top first; absent when unanchored. */
  readonly rowIndex: number | undefined
}

/**
 * The line from one dispatch row to the window it dispatched, or nothing when there is no line to
 * draw.
 *
 * The anchor is an identity and never a guess: the caller hands the row's own place among the rows
 * the main window draws, and a row that is not on the screen — past the rows drawn, or off the top
 * of the room the box has — yields no line at all. A child that stands outside the drawing (a box
 * with no width, the column's own not-drawn state) yields none either. Nothing here borrows the
 * nearest row or the nearest window.
 *
 * The line leaves the main window's right edge on the row's middle, runs across the ground between
 * the two windows, turns with one corner into the child's height, and enters the child's left edge
 * on its middle.
 */
export function layoutLink(input: {
  readonly main: OverviewBox
  /** The child window the line reaches. */
  readonly child: OverviewBox
  /** The anchored row's place among the rows the main window draws, top first; absent when the reading has no such row. */
  readonly rowIndex: number | undefined
  /** How many rows the main window draws in its feed. */
  readonly rowCount: number
  /** The ground between the two windows, in pixels. */
  readonly gap: number
}): OverviewLink | undefined {
  const { main, child, rowIndex, rowCount, gap } = input
  /* The window has to be drawn to be reached: a column that left the stage, or a box standing over
     the main window rather than beside it, has no line. */
  if (child.width <= 0) return undefined
  const fromX = main.left + main.width
  if (child.left < fromX) return undefined
  if (gap < 0) return undefined
  if (rowIndex === undefined || !Number.isInteger(rowIndex) || rowIndex < 0) return undefined
  if (!Number.isInteger(rowCount) || rowIndex >= rowCount) return undefined
  /* The feed stands bottom-justified: when more rows are drawn than the box has room for, the top
     ones are the cut, and an anchor among them has no place on the screen. */
  const visible = Math.min(rowCount, main.rowsRoom)
  const slot = rowIndex - (rowCount - visible)
  if (slot < 0 || slot >= visible) return undefined
  /* A row's place is counted up from the pane's own bottom edge — its hairline, its foot, then the
     rows under it — because the feed stands bottom-justified: whatever blank the stage's cut left
     sits at the top of the stack, and counting down from the head would drift by exactly that blank.
     At the capacity the drift is most of a row, so the dot would stand on the row above. */
  const feedBottom = main.top + main.height - FRAME_SIDE - MAIN_FOOT
  const fromY = feedBottom - (rowCount - 1 - rowIndex) * ROW_H - ROW_H / 2
  if (fromY < main.top + MAIN_HEAD || fromY > feedBottom) return undefined
  return buildLink(fromX, fromY, child.left, child.top + child.height / 2, gap)
}

/**
 * Lay out links for all drawn child seats as one group:
 * - When every drawable child can anchor to its visible dispatch row via {@link layoutLink}, keep
 *   each child's exact per-row anchor.
 * - When any drawable child lacks a visible anchor (missing id, missing row, or scrolled off the
 *   visible feed), place all drawable children on evenly spaced anchors centred on the main
 *   window's right edge, ordered top-to-bottom by child centre so links do not cross.
 */
export function layoutLinks(input: {
  readonly main: OverviewBox
  readonly items: readonly OverviewLinkItem[]
  readonly rowCount: number
}): readonly { readonly id: string; readonly link: OverviewLink }[] {
  const { main, items, rowCount } = input
  const fromX = main.left + main.width
  const drawable = items.filter((item) => item.child.width > 0 && item.child.left >= fromX)
  if (drawable.length === 0) return []

  const exact: { readonly id: string; readonly link: OverviewLink }[] = []
  for (const item of drawable) {
    const link = layoutLink({
      main,
      child: item.child,
      rowIndex: item.rowIndex,
      rowCount,
      gap: item.child.left - fromX,
    })
    if (link === undefined) {
      const sorted = drawable
        .map((one, order) => ({ one, order, toY: one.child.top + one.child.height / 2 }))
        .sort((a, b) => a.toY - b.toY || a.order - b.order)
      const ys = centeredAnchorYs(main, sorted.length)
      return sorted.map(({ one, toY }, index) => ({
        id: one.id,
        link: buildLink(fromX, ys[index]!, one.child.left, toY, one.child.left - fromX),
      }))
    }
    exact.push({ id: item.id, link })
  }
  return exact
}

/** The badge above the children column: its three dots, then the count. Its width holds the dots and
 * the widest count the cap can produce. */
export const SPILL_W = 40

/** The entrance flight's two numbers: a joining window starts `BORN_BASE_W` wide — its scale is
 *  that width over the box it lands on — and never starts under the `BORN_SCALE` floor. Stated here
 *  so the numbers the flight flies with live in the geometry, like every other table. */
export const BORN_SCALE = 0.28
export const BORN_BASE_W = 44

/**
 * Where a window that joined this beat came from, in stage pixels: the point it grows out of.
 *
 * The main window has no such point, and that is the whole asymmetry this states. It is the
 * conversation this pane is about — the pipeline's own subject, already the frame the drawing stands
 * in — so it was always there and has nowhere to arrive from; a source handed back for it would be an
 * invented place, which is exactly the sliver in the stage's corner the reader saw. A child does have
 * one: the dispatch row that opened it, which is a real row of the main conversation's own feed, so
 * the window grows along the line that already ties it there.
 *
 * The source is the line's own leaving point ({@link layoutLinks}), so the tie and the growth agree by
 * construction: where a reader sees the line start is where the window came from. A child with no line
 * has no source either, and is simply drawn.
 */
export function layoutBirth(input: {
  /** Whether this is the pane's main window: it never has a source. */
  readonly main: boolean
  /** The line to the window that is being drawn, when there is one. */
  readonly link: OverviewLink | undefined
}): { readonly x: number; readonly y: number } | undefined {
  if (input.main || input.link === undefined) return undefined
  return { x: input.link.fromX, y: input.link.fromY }
}

/** The badge's own height, and the ground it keeps between itself and the column's top. */
export const SPILL_H = 12
export const SPILL_GAP = 10

/** How many dots stand before the count, as the demo draws them. */
export const SPILL_DOTS = 3

/** The badge that counts the windows the cap folded away, in stage pixels. */
export interface OverviewSpill {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/**
 * Where the count of folded-away windows stands, or nothing when it has nothing to say.
 *
 * The badge stands on the children column's own top edge, its right edge on the column's right edge,
 * in the ground above the column. With no window folded away, no column drawn, or no ground above the
 * column — a stage so short that the badge would lie across the first window — it is not drawn at all.
 */
export function layoutSpill(input: {
  /** The drawn children column, top first; empty when the column did not stand. */
  readonly children: readonly OverviewBox[]
  /** How many running children the cap folded away. */
  readonly hiddenChildren: number
}): OverviewSpill | undefined {
  const { children, hiddenChildren } = input
  const first = children[0]
  if (hiddenChildren <= 0 || first === undefined) return undefined
  const top = first.top - SPILL_GAP - SPILL_H
  if (top < 0) return undefined
  const right = first.left + first.width
  return { left: right - SPILL_W, top, width: SPILL_W, height: SPILL_H }
}
