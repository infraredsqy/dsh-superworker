/**
 * The seats and the rail: which sessions keep a window on the stage, and which
 * stand as bars a reader can switch to.
 *
 * A seat is a subagent conversation of the step being drawn — running, or a ghost
 * kept where the line stands — and the rail is the line's steps, never a seat.
 * Both read the same snapshot index, the same window builder and the same one
 * judgment (`state.ts`), so a conversation can never occupy the stage and the rail
 * at once, or wear two words on one page.
 */
import type { OverviewJudgement } from './judgement.ts'
import { cellOf, nodeIdOf } from './judgement.ts'
import type { ChildLinks, SessionDerived } from './per-session.ts'
import { derivedIn } from './per-session.ts'
import { cutShortOf, isLegOf, owesOf, supersededByOf, verdictOf, yieldingOf } from './state.ts'
import type { OverviewLeg, OverviewSessionRow, OverviewWindow } from './types.ts'
import type { WindowContext } from './window.ts'
import { windowFor } from './window.ts'

/**
 * The seats the column can take, in two kinds. A **child**: a session the main
 * conversation dispatched itself and the list still calls running — this one step's
 * subagents, which is also the whole admission when the caller says nothing about the
 * pipeline. A **ghost child**: one of those the main's own dispatch cut short while the
 * main still owes that work, which keeps its seat so the cut is somewhere to be read.
 * A **leg**: a record-named session still on the table. A running leg is a rail entry
 * and not a seat at all, and so is a leg the record still owes (the packet's `owed`)
 * whose conversation is not running — resting between rounds,
 * dead, or gone from the list altogether. Nothing will settle such a leg next unless
 * something prompts it, and the bar it keeps is the only place that debt can be read;
 * letting it go with the conversation is how a broken leg becomes invisible. A stopped
 * session whose node is delivered is no leg either: it left its work behind.
 */
export function seatKindsOf(
  mainId: string | undefined,
  rowIds: readonly string[],
  rows: Readonly<Record<string, OverviewSessionRow>>,
  links: ChildLinks,
  named: ReadonlySet<string> | undefined,
  undelivered: ReadonlySet<string>,
  mainWindowDebt: boolean,
  judgement: OverviewJudgement | undefined,
  derived: Readonly<Record<string, SessionDerived>>,
): { readonly kids: string[]; readonly movingLegs: string[]; readonly ghosts: string[] } {
  const kids: string[] = []
  const movingLegs: string[] = []
  const ghosts: string[] = []
  if (mainId !== undefined) {
    const mine = links.of.get(mainId)
    for (const id of rowIds) {
      if (id === mainId) continue
      const row: OverviewSessionRow | undefined = rows[id]
      if (row === undefined) continue
      const parentedByMain = mine?.has(id) === true
      /* A ghost needs no parent link and no running bit — that is exactly what the dead leg lost — only
         the record's own word that the node is still on the table. */
      if (row.running !== true) {
        if (undelivered.has(id)) ghosts.push(id)
        else if (parentedByMain && mainWindowDebt && cutShortOf(derivedIn(derived, id).ending)) ghosts.push(id)
        continue
      }
      if (isLegOf(id, named)) {
        movingLegs.push(id)
        continue
      }
      if (parentedByMain) kids.push(id)
    }
  }
  /* A leg the record has not delivered whose conversation the list no longer holds at all — deleted,
      or disposed without ever reaching the roster. Its node's own title is enough to stand the seat, and
      the window has no rows because there are none to draw: the debt is the whole of what is known. A
      leg that went quiet while its conversation stayed on the list is the case above, not this one. */
  for (const id of undelivered) {
    if (id === mainId || rows[id] !== undefined) continue
    if (nodeIdOf(judgement, id) === undefined) continue
    ghosts.push(id)
  }
  return { kids, movingLegs, ghosts }
}

/**
 * The ghosts that keep their seat: the ones no later conversation of the line has
 * taken the place of, and — a child, not a leg — only while the line stands still.
 */
export function standingOf(
  ghosts: readonly string[],
  mainId: string | undefined,
  order: readonly string[],
  named: ReadonlySet<string> | undefined,
  links: ChildLinks,
  derived: Readonly<Record<string, SessionDerived>>,
  moving: boolean,
): readonly string[] {
  return ghosts.filter((id) =>
    !supersededByOf(id, mainId, order, named, links, derived) && (isLegOf(id, named) || !moving)
  )
}

/**
 * A **step** of the line is what the rail switches between, and nothing else is. A **seat** — a subagent
 * conversation of the step being drawn, ghost or running — is already on the stage beside that step, and
 * a bar for it would stand one conversation twice on one page, offering a switch to where the reader
 * already is. The stage's seat keeps its window; the rail keeps the steps.
 *
 * A step is on the table while **the record still owes its work** — the sessions the
 * judgement packet names as owed, which the record reads off each cell's own state. A step
 * whose node is delivered has left the line and owes nobody a look: it drops off the
 * rail with its check, and the map is where its history stays. A gate is no exception
 * in the end: a finished checkpoint still owes a person a word, so `atGate` keeps its
 * bar. The list's own running bit keeps it too — a step being worked this moment is on
 * the table by definition, whatever the record has round to saying about its state yet.
 *
 * The stage's own page keeps its bar whatever the record owes, and so does the page this panel
 * itself stands in: a bar that vanished from under the page being drawn would be a switch with no
 * way back to it, and the reader who picked a finished step needs the door they came in by.
 */
function aStepOf(
  id: string,
  named: ReadonlySet<string> | undefined,
  judgement: OverviewJudgement | undefined,
  undelivered: ReadonlySet<string>,
  rows: Readonly<Record<string, OverviewSessionRow>>,
  waiting: ReadonlySet<string>,
  mainId: string | undefined,
  self: string | undefined,
): boolean {
  return isLegOf(id, named)
    && (owesOf(id, judgement, undelivered, rows, waiting) || id === mainId || id === self)
}

/**
 * The legs the rail offers: the steps still on the table, in the reading's own order. The rail is
 * the line's own list and **nothing else feeds it** — not which page the stage happens to draw, not
 * the reader's pick, not one step's progress. That independence is the whole of what a switch is: a
 * reader who presses a bar asks to look at that step, and a list that dropped the step it was asked
 * about would be an answer to a question nobody asked. Reading `supersededBy` here — a judgment
 * whose reference point is the stage's own page — put the display in a loop with itself and cost
 * the rail its bars, one press at a time.
 */
export function legIdsOf(
  rowIds: readonly string[],
  undelivered: ReadonlySet<string>,
  named: ReadonlySet<string> | undefined,
  judgement: OverviewJudgement | undefined,
  rows: Readonly<Record<string, OverviewSessionRow>>,
  waiting: ReadonlySet<string>,
  mainId: string | undefined,
  self: string | undefined,
): readonly string[] {
  const legIds: string[] = []
  for (const id of rowIds) {
    if (!aStepOf(id, named, judgement, undelivered, rows, waiting, mainId, self) || legIds.includes(id)) continue
    legIds.push(id)
  }
  /* A step the list has let go of altogether keeps its bar while the record owes the work: the debt is
      the whole of what is known about it, and the bar is the only place that debt can be read. */
  for (const id of undelivered) {
    if (legIds.includes(id) || !isLegOf(id, named)) continue
    legIds.push(id)
  }
  return legIds
}

/* A window with nothing readable — no nameplate word and no row its own events fold into — is a
   box, not a window, and the running bit alone never stands one up. Dropped here, it is also no
   seat the cap could fold away, so the count keeps counting windows alone. */
export function childSeatsOf(
  kids: readonly string[],
  standing: readonly string[],
  named: ReadonlySet<string> | undefined,
  rowIds: readonly string[],
  stock: WindowContext,
): OverviewWindow[] {
  const seats: OverviewWindow[] = []
  for (const id of kids) {
    const window = windowFor(id, stock)
    if (window.title === null && window.rows.length === 0) continue
    /* A seat that is still moving carries no state of its own: the gate, the delivery and the debt are
       verdicts about work at rest, and the main window is where those are read. The ending rides along
       all the same — it is a fact about the conversation, not about the work. */
    const ending = derivedIn(stock.derived, id).ending
    seats.push(ending === undefined ? window : { ...window, ending })
  }
  /* The dead children stand after the moving seats. What one says is the thing the reader has to act
      on: the line stands here. Its standing is the one judgment the frame and the rail bar read too
      ({@link verdictOf}) — a person's gate as the breath, a debt nobody is working as the break — and a
      seat exists only because the record owes the work, so it is owed by admission. The gate is worn
      here exactly as the main window wears it: the same word for the same fact, which is why the
      window's `waiting` names both while the delivery stays the main's alone. A step resting between
      rounds keeps its window quietly, which is the truth about it; a **subagent** that closed its own
      turn is a hand-back, never a break (see the judgment's own words). */
  for (const id of standing) {
    if (isLegOf(id, named)) continue
    const window = windowFor(id, stock)
    if (window.title === null && window.rows.length === 0) continue
    const ending = derivedIn(stock.derived, id).ending
    const verdict = verdictOf({
      cell: cellOf(stock.judgement, id),
      settled: true,
      delivered: false,
      owed: true,
      moving: false,
      yielding: yieldingOf(id, rowIds, stock.rows, stock.links, named, stock.derived),
      ending,
    })
    seats.push({
      ...window,
      settled: true,
      ...(verdict === 'waiting' ? { waiting: true } : verdict === 'alert' ? { alert: true } : {}),
      ...(ending === undefined ? {} : { ending }),
    })
  }
  return seats
}

export function legsOf(
  legIds: readonly string[],
  named: ReadonlySet<string> | undefined,
  rowIds: readonly string[],
  delivered: ReadonlySet<string>,
  undelivered: ReadonlySet<string>,
  stock: WindowContext,
): OverviewLeg[] {
  return legIds.map((id): OverviewLeg => {
    const window = windowFor(id, stock)
    /* The reading's own row for this session decides whether it can be seated at all: a leg the
       list does not hold has no window to draw, and its bar is a mark rather than a switch
       (`OverviewLeg.readable`). */
    const leg: OverviewLeg = {
      id,
      title: window.title,
      rows: window.rows.length,
      readable: stock.rows[id] !== undefined,
    }
    /* A bar says the two words a step can stand in and nothing else: a person's gate in the warn ink,
        a debt nobody is working in the break's. Both are the one judgment the window's own frame reads
        ({@link verdictOf}) — the ruler and the page cannot give one step two words — and the inputs are
        this bar's own: the list's running bit (a step being worked is at rest in nobody's sense), the
        delivery the record names, the work the record still owes the step, and what **its own**
        children are doing. That last input is read off the link index for this leg, the way the main
        window's is read off its own: a subagent another step dispatched is that step's business, and
        reading the main's children here silenced a parallel leg's bar for the main's motion (what a
        debt's motion means is `ownMovingOf`'s). */
    const mine = stock.links.of.get(id)
    const moving = mine !== undefined
      && [...mine].some((child) => !isLegOf(child, named) && stock.rows[child]?.running === true)
    const verdict = verdictOf({
      cell: cellOf(stock.judgement, id),
      settled: stock.rows[id]?.running !== true,
      delivered: delivered.has(id),
      owed: undelivered.has(id),
      moving,
      yielding: yieldingOf(id, rowIds, stock.rows, stock.links, named, stock.derived),
      ending: derivedIn(stock.derived, id).ending,
    })
    if (verdict === 'waiting') return { ...leg, waiting: true }
    return verdict === 'alert' ? { ...leg, alert: true } : leg
  })
}
