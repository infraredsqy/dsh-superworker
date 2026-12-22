/**
 * The line side of the project reading: a cycle cut at the moment of reading —
 * its holds and the steps it has walked — and that cycle's state in the
 * record's own five words.
 *
 * The lines are cut before any cell's state is out; the cell side reads those
 * cuts to pile each node's facts, and once the node readings exist the lines
 * finish: parked cells filled in, the five-word state derived off the cells'
 * own readings. A line's stop points are the cells' own verdicts — the gate is
 * asked of the cell and nowhere else (`gateOf` in `project/cell.ts`), and this
 * side never re-spells it.
 */
import type { CycleReading, CycleState, HoldingReading, NodeReading, ProjectReading, StepReading } from '../contract.ts'
import type { SuperworkerCycle, SuperworkerStep } from '../records.ts'
import { asList, cutAt, field, happenedAt, secondsBetween, text, toMoment } from '../fields.ts'
import { belongsTo } from '../reading.ts'
import type { CutCycle, CutHolding, CutStep } from './types.ts'

export function cutCycle(
  cycle: SuperworkerCycle,
  at: Date,
  defaultWhenShelved?: 'stop' | 'continue',
): CutCycle {
  const id = text(cycle.id) ?? ''
  const steps: CutStep[] = []
  const path: StepReading[] = []
  for (const step of asList<SuperworkerStep>(cycle.path)) {
    const cut = cutStep(step, id, at)
    if (cut === null) continue
    steps.push(cut)
    /* A step counts as walked only once it has come to rest; one still being walked at that moment stays out. */
    if (cut.reading.endedAt !== null) path.push(cut.reading)
  }
  const holding = readHolding(cycle, at)
  const whenShelved = text(cycle.policies?.when_shelved) ?? defaultWhenShelved
  return {
    id,
    title: text(cycle.title),
    whenShelved,
    nodes: subgraphOf(cycle),
    paused: cycle.paused === true,
    holding,
    path,
    lastStep: path.length > 0 ? (path[path.length - 1] ?? null) : null,
    steps,
  }
}

/**
 * The subgraph one cycle colors in: the ids of its `nodes` set, deduped, in record order. A record
 * without the key (an older line, or one nothing was colored into) reads as an empty subgraph — the
 * same reading the engine's own `cycleNodesOf` gives it.
 */
function subgraphOf(cycle: SuperworkerCycle): readonly string[] {
  const out: string[] = []
  for (const id of asList(cycle.nodes)) {
    if (typeof id === 'string' && id !== '' && !out.includes(id)) out.push(id)
  }
  return out
}

/** Whom a cycle holds at that moment: both the list and the single-value spellings are read. */
function readHolding(cycle: SuperworkerCycle, at: Date): readonly CutHolding[] {
  const id = text(cycle.id) ?? ''
  const out: CutHolding[] = []
  for (const entry of asList(cycle.holding)) {
    const holding = holdingOf(entry, at)
    if (holding !== null) out.push({ cycleId: id, holding })
  }
  if (out.length > 0) return out
  const current = text(cycle.current_node)
  if (current === undefined) return out
  const startedAt = toMoment(cycle.current_started_at)
  if (startedAt !== null && !happenedAt(startedAt, at)) return out
  return [{ cycleId: id, holding: { nodeId: current, since: startedAt } }]
}

/** One entry of a hold: written as an object, or as a bare id. */
function holdingOf(entry: unknown, at: Date): HoldingReading | null {
  if (typeof entry === 'string') return entry.length > 0 ? { nodeId: entry, since: null } : null
  if (typeof entry !== 'object' || entry === null) return null
  const fields = entry as { readonly id?: unknown; readonly since?: unknown }
  const nodeId = text(fields.id)
  if (nodeId === undefined) return null
  const since = toMoment(fields.since)
  if (since !== null && !happenedAt(since, at)) return null
  return { nodeId, since }
}

/** A step on a cycle: a step not yet laid out at that moment stays out of the reading. */
function cutStep(step: SuperworkerStep, cycleId: string, at: Date): CutStep | null {
  const rawStart = toMoment(step.started_at)
  const rawEnd = toMoment(step.ended_at)
  /* The record places this step after that moment: at that moment it had not been laid out yet. A step with no start moment is placed by its end moment. */
  const placed = rawStart !== null ? happenedAt(rawStart, at) : rawEnd === null || happenedAt(rawEnd, at)
  if (!placed) return null
  const startedAt = cutAt(rawStart, at)
  const endedAt = cutAt(rawEnd, at)
  const nodeId = text(step.node) ?? null
  const result = text(step.result)
  return {
    nodeId,
    reading: {
      cycleId,
      startedAt,
      endedAt,
      seconds: secondsBetween(startedAt, endedAt),
      ...field('node', nodeId),
      ...field('result', result),
    },
  }
}

/**
 * A cycle's state in the record's own five words, in the record's own order: the explicit pause bit
 * dominates (a paused line claims nothing new, whatever else is true), then the derived archive (its
 * subgraph is fully delivered and nothing is held), then holding (`running`), then a human gate on the
 * last step (`waiting`), then `idle`. Every input is a persisted record fact cut at that moment; none of
 * the five words is ever written down.
 *
 * The order and the criteria are the engine's (`cycleDerivedState`): the panel projects the record's own
 * reading rather than keeping a second opinion about it.
 */
function cycleStateOf(
  cycle: CutCycle,
  nodeById: Readonly<Record<string, NodeReading>>,
): CycleState {
  if (cycle.paused) return 'paused'
  if (cycleArchived(cycle, nodeById)) return 'archived'
  if (cycle.holding.length > 0) return 'running'
  if (cycleWaiting(cycle, nodeById)) return 'waiting'
  return 'idle'
}

/**
 * Whether a cycle is archived — the derived milestone, never stored. A cycle that colored a subgraph in
 * is archived once that subgraph is fully delivered and nothing is held; an older line without a
 * subgraph once nothing is held and every node it walked is delivered. A line that never colored and
 * never walked anything is not archived: there is nothing finished to have archived.
 */
function cycleArchived(
  cycle: CutCycle,
  nodeById: Readonly<Record<string, NodeReading>>,
): boolean {
  if (cycle.holding.length > 0) return false
  if (cycle.nodes.length > 0) return cycleUnfinished(cycle, nodeById).length === 0
  if (cycle.path.length === 0) return false
  return cycle.path.every((step) => {
    const node = step.node === undefined ? undefined : nodeById[step.node]
    /* A node no longer on the record reads as finished: a removed node cannot hold a line open. */
    return node === undefined ? true : node.state === 'completed'
  })
}

/** The subgraph's ids that are still unfinished at that moment; an id no longer on the record reads as finished. */
function cycleUnfinished(
  cycle: CutCycle,
  nodeById: Readonly<Record<string, NodeReading>>,
): readonly string[] {
  return cycle.nodes.filter((id) => {
    const node = nodeById[id]
    return node === undefined ? false : node.state !== 'completed'
  })
}

/**
 * Whether a cycle is stopped at a human gate: the two gates a person has to clear. An unapproved
 * `checkpoint` delivery ends the round until someone approves it, and a node that came back not
 * delivered and is shelved stops a line that does not say `when_shelved=continue`. Those are the only
 * two stop points the engine derives — both are laid down before the line runs, and both are cleared by
 * a person's own verb.
 *
 * The checkpoint is asked of the node's own gate and nowhere else (`gateOf` in `project/cell.ts`): the
 * delivery, the approval and whether a dependent's pickup has already released the line are one
 * judgment, and a line that re-spelled them could stand at a gate its cell says is not there.
 */
function cycleWaiting(
  cycle: CutCycle,
  nodeById: Readonly<Record<string, NodeReading>>,
): boolean {
  const last = cycle.lastStep
  if (last === null || last.node === undefined) return false
  const node = nodeById[last.node]
  if (node === undefined) return false
  if (node.gate?.kind === 'checkpoint') return true
  return last.result !== 'completed' && cycle.whenShelved !== 'continue' && node.state === 'shelved'
}

export function finishCycle(
  cycle: CutCycle,
  nodes: readonly NodeReading[],
  nodeById: Readonly<Record<string, NodeReading>>,
): CycleReading {
  const parked = nodes.filter((node) => node.state === 'shelved' && belongsTo(node, cycle.id)).map((node) => node.id)
  return {
    id: cycle.id,
    state: cycleStateOf(cycle, nodeById),
    holding: cycle.holding.map((item) => item.holding),
    path: cycle.path,
    lastStep: cycle.lastStep,
    parked,
    ...field('title', cycle.title),
  }
}

/**
 * One line waiting to be launched, and what its first move would be: the subgraph facts a launch
 * card is made of, and nothing more.
 *
 * Which lines count is the record's own five words, asked once: a line is waiting to be launched
 * when its derived state is `idle` — not paused, not held (running), not stopped at a person's
 * gate (waiting), not delivered (archived) — and its subgraph still holds an undelivered cell. No
 * second state vocabulary is invented here; the exclusion of running and gate-held lines is the
 * derived state's own reading, projected as it stands.
 *
 * `firstWave` counts the subgraph's undelivered cells that may start this moment — the reading's
 * own `ready`: not started, every prerequisite delivered, nobody holding — since a wave is what
 * could actually go out together, not a wish about the rest. `totalNodes` is the subgraph's own
 * size, verbatim; a line the record gave no coloring for states `0` cells rather than borrowing
 * the ones it happens to have walked, and (owning no undelivered subgraph cell) is not offered as
 * a line to launch at all. `checkpoints` counts the undelivered cells whose mode the record wrote
 * as `checkpoint` — the stops a person will be asked at, as the plan laid them down.
 */
export interface ReadyCycleReading {
  readonly id: string
  readonly title?: string
  /** Subgraph cells that may start this moment: undelivered, unowed, unheld. */
  readonly firstWave: number
  /** The subgraph's own size, as the record colors it in; `0` when it colored nothing in. */
  readonly totalNodes: number
  /** Undelivered subgraph cells running in `checkpoint` mode. */
  readonly checkpoints: number
}

/**
 * Every line waiting to be launched, in record order.
 * @param project - The reading at one moment; its cycles and cells are the whole input.
 */
export function readReadyCycles(project: ProjectReading): readonly ReadyCycleReading[] {
  const out: ReadyCycleReading[] = []
  for (const cycle of project.cycles) {
    if (cycle.state !== 'idle') continue
    const cells = project.nodes.filter((node) => node.ownedBy.includes(cycle.id))
    const pending = cells.filter((node) => node.state !== 'completed')
    if (pending.length === 0) continue
    out.push({
      id: cycle.id,
      firstWave: pending.filter((node) => node.ready).length,
      totalNodes: cells.length,
      checkpoints: pending.filter((node) => node.mode === 'checkpoint').length,
      ...field('title', cycle.title),
    })
  }
  return out
}
