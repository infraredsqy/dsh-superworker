/**
 * The milestones: the delivered lines, folded — one reading per line, made of the facts a card
 * standing in for a whole phase is made of.
 *
 * A line is archived when its subgraph is fully delivered and nothing is held; that verdict is the
 * reading's own (`CycleReading.state`), and it is asked once here rather than again wherever a card
 * is drawn. What is left to state is which cells the line owns, how many of them, when the last of
 * them was delivered, and which outside cells the line as a whole waits on and is waited on by.
 *
 * The edges are aggregated per outside cell: a phase that consumed a dozen prerequisite edges reads
 * as one relation to the neighbour, which is the whole reason a milestone is worth drawing.
 *
 * Two lines may both color the same cell in, and a cell may be colored in by a line that is still
 * in play. It then belongs to no milestone: a milestone stands for the cells whose every line is
 * over, so a phase's card can never swallow a cell the current work still needs. A cell two
 * delivered lines both colored in lands on the earlier one, so it is counted once.
 *
 * A line the record wrote no coloring for — an older line, whose cells are stated by the `path[]`
 * it walked instead of by a `nodes` set — stands for the cells it walked, read under the same rule:
 * no cell another line still colors in or still walks is folded into it. A record without the
 * coloring is not a record without the work, and a delivered line left off this page because it
 * predates the schema would be the page losing most of the past rather than folding it.
 *
 * What a line measured is measured, never estimated: its time is the cells' own duration reading
 * (`NodeReading.seconds`, each cell's first walk over its whole life) summed over the cells it
 * stands for, and a cell the record wrote no duration for contributes nothing. A line whose cells
 * carry no duration at all says `null` rather than `0`.
 *
 * Nothing here formats a word, judges a position, or fills a gap: a milestone whose cells carry no
 * delivery moment has `completedAt: null`, and one that owns no cell at all is not a milestone.
 */
import type { AchievementsReading, CycleReading, MilestoneReading, ProjectReading } from './contract.ts'
import { appendOnce } from './buckets.ts'
import { field } from './fields.ts'

/** One delivered line's own work: the cells it stands for, and what their durations measured. */
interface LineWork {
  readonly cycleId: string
  /** The cells this line stands for, in reading order; never empty (a line with none is not work). */
  readonly nodeIds: readonly string[]
  /**
   * What those cells measured: their own duration readings summed (`NodeReading.seconds`, each
   * one's first walk over its whole life). `null` when not one of them carries a duration.
   */
  readonly seconds: number | null
  /**
   * How many of those cells carried a duration: the granularity {@link LineWork.seconds} was summed
   * at, taken by the same walk that summed it — so "how long" and "over how many cells" cannot part
   * ways.
   */
  readonly measuredCells: number
}

/** Which line each cell landed on, and the work every line that landed a cell stands for. */
interface Ownership {
  readonly work: readonly LineWork[]
  readonly ofCell: ReadonlyMap<string, string>
}

/**
 * Which cells each delivered line stands for, and how much their work measured.
 *
 * This is the one place the record's ownership is read: the cards below and the plate's totals are
 * both built on this list, so "which cells are this line's" and "how long they took" cannot part
 * ways between an entry and the total standing over it.
 *
 * A cell lands on one line: the first delivered line that colored it in — from the record's own
 * `nodes` set — once every line that colored it in is over. A line the record wrote no coloring for
 * (an older line, whose cells are stated by the `path[]` it walked) stands for the cells it walked,
 * read under the same rule: a cell another line colored in is that line's, and a cell some line
 * still walks is not folded into the past at all. Those cells' own duration readings are the ones
 * summed, so a milestone and the cells it stands for state one figure for the same work.
 * @param project - The reading at one moment; its cycles and cells are the whole input.
 * @param archived - The delivered lines, in record order.
 */
function ownershipOf(project: ProjectReading, archived: readonly CycleReading[]): Ownership {
  const over = new Set(archived.map((cycle) => cycle.id))

  /* The record's explicit coloring: a cell every one of whose colorers is over, on the first
   * delivered line that colored it in. */
  const ofCell = new Map<string, string>()
  for (const cycle of archived) {
    for (const node of project.nodes) {
      if (ofCell.has(node.id) || !node.ownedBy.includes(cycle.id)) continue
      if (!node.ownedBy.every((id) => over.has(id))) continue
      ofCell.set(node.id, cycle.id)
    }
  }

  /* The lines the record's own coloring puts a cell in, taken once: one walk over the cells'
   * owners answers "does this line color anything in" for every delivered line, where a scan per
   * line would re-walk the whole reading's cells for each of them. A line the record wrote none
   * for is read off its walked path instead — the cells it walked that no line colored in and
   * that no line still walks.
   * Its cells are all delivered by construction, since that is what an archived line without a
   * coloring is (`cycleArchived`), so nothing here re-asks whether they came out. */
  const colorsIn = new Set<string>()
  for (const node of project.nodes) {
    for (const cycleId of node.ownedBy) colorsIn.add(cycleId)
  }
  for (const cycle of archived) {
    if (colorsIn.has(cycle.id)) continue
    for (const step of cycle.path) {
      const id = step.node
      if (id === undefined || ofCell.has(id)) continue
      const node = project.nodeById[id]
      if (node === undefined || node.ownedBy.length > 0) continue
      if (!node.cycleIds.every((walker) => over.has(walker))) continue
      ofCell.set(id, cycle.id)
    }
  }

  const work: LineWork[] = []
  for (const cycle of archived) {
    const nodeIds = project.nodes
      .filter((node) => ofCell.get(node.id) === cycle.id)
      .map((node) => node.id)
    /* A line that owns nothing has nothing to fold: drawing its card would put an empty box on the
     * page, and its name is not a reading of any cell. */
    if (nodeIds.length === 0) continue
    work.push({ cycleId: cycle.id, nodeIds, ...measuredOf(nodeIds, project) })
  }
  return { work, ofCell }
}

/**
 * What these cells measured: their own duration readings summed, and how many of them carried one.
 *
 * Each cell contributes the reading `NodeReading.seconds` states for it — its first walk over the
 * record's whole life, whoever walked it — so a milestone never states a second figure for work the
 * board already put a number on. A cell the record wrote no duration for is skipped rather than
 * counted as no time, and a set of cells none of which carries a duration has no measurement at all
 * (`null`, never `0`). The count comes out of the same walk as the sum, because it is the same
 * question asked of the same cells: how far the sum reaches.
 * @param nodeIds - The cells the sum is over, in reading order.
 * @param project - The reading at one moment; its cells are the whole input.
 */
function measuredOf(nodeIds: readonly string[], project: ProjectReading): { seconds: number | null; measuredCells: number } {
  let total = 0
  let measuredCells = 0
  for (const id of nodeIds) {
    const seconds = project.nodeById[id]?.seconds ?? null
    if (seconds === null) continue
    total += seconds
    measuredCells += 1
  }
  return { seconds: measuredCells === 0 ? null : total, measuredCells }
}

/** What one fold of one reading comes to: the milestones in record order, and the per-line work the totals sum. */
interface Fold {
  readonly milestones: readonly MilestoneReading[]
  readonly work: readonly LineWork[]
}

/**
 * The one fold per reading, keyed by the reading object itself: the lens, the ledger and the
 * achievements card all ask for the same reading's fold, and one answer serves them all instead
 * of each re-walking the ownership over the same cells and lines. A reading is derived and
 * immutable — the same object always folds to the same answer — and when nothing holds the
 * reading any more, the memo holds nothing either.
 */
const foldMemo = new WeakMap<ProjectReading, Fold>()

/**
 * Every archived line that still owns a cell, in record order, together with the per-line work the
 * totals are summed from — one fold per reading, so a card and the plate over it read the same
 * measurement.
 * @param project - The reading at one moment; its cycles, cells and edges are the whole input.
 */
function foldOf(project: ProjectReading): Fold {
  const held = foldMemo.get(project)
  if (held !== undefined) return held
  const archived = project.cycles.filter((cycle) => cycle.state === 'archived')
  const folded: Fold = archived.length === 0 ? { milestones: [], work: [] } : foldArchived(project, archived)
  foldMemo.set(project, folded)
  return folded
}

/** The fold itself, over the delivered lines already picked out of the reading. */
function foldArchived(project: ProjectReading, archived: readonly CycleReading[]): Fold {
  const { work, ofCell } = ownershipOf(project, archived)
  const byId = new Map(archived.map((cycle) => [cycle.id, cycle]))

  /* The line's relations to the cells outside it, one entry per outside cell. An edge inside one
   * line is that line's own business: it is folded into the card, not drawn out of it. */
  const up = new Map<string, string[]>()
  const down = new Map<string, string[]>()
  for (const edge of project.graph.edges) {
    const waiting = ofCell.get(edge.to)
    const owed = ofCell.get(edge.from)
    if (waiting !== undefined && waiting !== owed) appendOnce(up, waiting, edge.from)
    if (owed !== undefined && owed !== waiting) appendOnce(down, owed, edge.to)
  }

  const milestones: MilestoneReading[] = []
  for (const line of work) {
    const cycle = byId.get(line.cycleId)
    if (cycle === undefined) continue
    milestones.push({
      cycleId: cycle.id,
      nodeIds: line.nodeIds,
      count: line.nodeIds.length,
      completedAt: lastDeliveryOf(line.nodeIds, project),
      seconds: line.seconds,
      up: up.get(cycle.id) ?? [],
      down: down.get(cycle.id) ?? [],
      ...field('title', cycle.title),
    })
  }
  return { milestones, work }
}

/**
 * Every archived line that still owns a cell, in record order.
 * @param project - The reading at one moment; its cycles, cells and edges are the whole input.
 */
export function readMilestones(project: ProjectReading): readonly MilestoneReading[] {
  return foldOf(project).milestones
}

/** The latest delivery among these cells; `null` when not one of them was delivered at a known moment. */
function lastDeliveryOf(nodeIds: readonly string[], project: ProjectReading): Date | null {
  let last: Date | null = null
  for (const id of nodeIds) {
    const at = project.nodeById[id]?.completedAt ?? null
    if (at !== null && (last === null || at.getTime() > last.getTime())) last = at
  }
  return last
}

/**
 * The milestones in the order the past is read: latest delivery first, and a line whose cells carry
 * no delivery moment stands last — the list never invents a moment to place one. Equals keep the
 * record's own order: the sort is stable, so two lines delivered at the same moment read in record
 * order, exactly as {@link readMilestones} handed them over.
 * @param milestones - The reading at one moment, in record order.
 */
export function byDelivery(milestones: readonly MilestoneReading[]): readonly MilestoneReading[] {
  return [...milestones].sort((left, right) => {
    if (left.completedAt === null || right.completedAt === null) {
      return left.completedAt === right.completedAt ? 0 : left.completedAt === null ? 1 : -1
    }
    return right.completedAt.getTime() - left.completedAt.getTime()
  })
}

/**
 * What the record's delivered lines come to, project-wide: the lines in the order the past is read,
 * and the totals a nameplate stands on.
 *
 * The totals are sums of the milestones' own readings and nothing else: the line count, the cells
 * those lines stand for (each counted once — a cell two delivered lines colored in landed on the
 * earlier one already), and the measured time. Time is summed only over the lines that really carry
 * a measurement; when none does, the total is `null` rather than a `0` that would read as "this
 * project has taken no time".
 *
 * How far that sum reaches is stated too, at the granularity the time is actually summed at — the
 * cells ({@link AchievementsReading.measuredCells}) — because a line can be measured over some of its
 * cells and not others: a record whose lines were partly unmeasured has a time that is the measured
 * cells' total and not the project's, and the plate has to be able to say which it is printing. The
 * line-level count ({@link AchievementsReading.measuredLines}) is stated beside it for the same
 * reason. Both are summed off the per-line measurement the fold already took, never off a second
 * walk of the same cells.
 * @param project - The reading at one moment; its cycles, cells and their steps are the whole input.
 */
export function readAchievements(project: ProjectReading): AchievementsReading {
  const { milestones, work } = foldOf(project)
  const ordered = byDelivery(milestones)
  let nodes = 0
  let measured = 0
  let measuredLines = 0
  let measuredCells = 0
  for (const line of work) {
    nodes += line.nodeIds.length
    measuredCells += line.measuredCells
    if (line.seconds === null) continue
    measured += line.seconds
    measuredLines += 1
  }
  return {
    milestones: ordered,
    achievements: ordered.length,
    nodes,
    seconds: measuredCells === 0 ? null : measured,
    measuredLines,
    measuredCells,
  }
}
