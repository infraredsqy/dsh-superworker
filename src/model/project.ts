/**
 * The project reading at that moment: nodes, cycles, and each of the reading
 * columns.
 *
 * What each entry looks like at that moment is stated by its own fields:
 * moments are cut by that moment, the record's own word counts only if it was
 * written before the record's own last-modified moment, and a moment absent
 * from the records stays empty — never filled with 0. Running is judged by the
 * cycle records' holdings read with the card's own state: a line holds a cell,
 * but the cell is running only while it reads not started — a parked verdict
 * wins over the hold, and the card's own fields answer "completed or not".
 *
 * Which line a cell belongs to is the record's explicit coloring (`nodes` of
 * the cycle) plus the claims it holds right now; the steps a cell walked are a
 * fact of their own (`cycleIds`) and never stand in for ownership.
 */
import type { SuperworkerCycle, SuperworkerNode, SuperworkerStep } from './records.ts'
import type {
  ColumnReadings,
  CycleKind,
  CycleReading,
  CycleState,
  GateReading,
  HoldingReading,
  NodeReading,
  NodeState,
  ProjectReading,
  RecordsAtMoment,
  StampKind,
  StepReading,
} from './contract.ts'
import { CYCLE_KINDS } from './contract.ts'
import { cutAt, field, happenedAt, secondsBetween, text, toMoment, writtenBy } from './fields.ts'
import { readGraph } from './graph.ts'
import { readInstructions } from './instructions.ts'
import { readPool } from './pool.ts'
import { readSparks } from './spark.ts'
import { belongsTo, classify, ownersOf } from './reading.ts'

/** The two verdicts that mean not completed: on a card, the node is shelved. */
const PARKED_RESULTS = new Set(['failed', 'stopped'])

/** A step on a cycle, together with which node it walked (the step's own fields carry it too; a ready copy is kept here for piling nodes). */
interface CutStep {
  readonly nodeId: string | null
  readonly reading: StepReading
}

/** A hold on a cycle: which cycle holds, and whom. */
interface CutHolding {
  readonly cycleId: string
  readonly holding: HoldingReading
}

/** A cycle at that moment, with its derived state and parked nodes filled in once the node readings exist. */
interface CutCycle {
  readonly id: string
  readonly title: string | undefined
  readonly whenShelved: string | undefined
  /** The work kind the line declared, read the engine's way: absent or unknown is the default `code`. */
  readonly kind: CycleKind
  /** The subgraph it colors in, in record order; empty when it colored nothing in. */
  readonly nodes: readonly string[]
  /** The explicit pause bit: `cycle pause` put it on. */
  readonly paused: boolean
  readonly holding: readonly CutHolding[]
  readonly path: readonly StepReading[]
  readonly lastStep: StepReading | null
  readonly steps: readonly CutStep[]
}

/** One node's own facts, in one batch: the two dependency columns wait until the whole batch's states are out, then come down with the facts. */
interface NodeFacts {
  readonly id: string
  readonly node: SuperworkerNode
  readonly state: NodeState
  readonly steps: readonly StepReading[]
  readonly walkedBy: readonly string[]
  readonly ownedBy: readonly string[]
  readonly held: readonly CutHolding[]
  readonly firstStep: StepReading | undefined
  /** The last step that came to rest, with its own verdict; absent when no step has come to rest. */
  readonly lastVerdict: StepReading | undefined
  /** The earliest moment one of its dependents was picked up, from the whole batch's steps and holds; `null` when none has been. */
  readonly dependentPickedUpAt: Date | null
  /** This node's dependencies that nobody in the batch has completed: the batch's one completed set decided them. */
  readonly openDependencies: readonly string[]
}

/** One node's facts before the batch-wide ones are out: the completed set, and who waits on whom. */
type NodeSeed = Omit<NodeFacts, 'openDependencies' | 'dependentPickedUpAt'>

/**
 * @throws A TypeError when the input is not a moment: with an unspeakable moment, no word of the reading counts.
 */
export function readProject(input: RecordsAtMoment): ProjectReading {
  const at = input.at
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
    throw new TypeError('read at: the input is not a moment')
  }

  const cut = input.cycles.map((cycle) => cutCycle(cycle, at))
  const facts = readFacts(input.nodes, cut, at)
  const nodes = facts.map((item) => readNode(item, at))
  const nodeById = Object.fromEntries(nodes.map((node) => [node.id, node]))
  const cycles = cut.map((item) => finishCycle(item, nodes, nodeById))
  const cycleById = Object.fromEntries(cycles.map((cycle) => [cycle.id, cycle]))
  /* The cells nobody owns: unfinished, and outside every cycle's explicit subgraph and every claim.
     One criterion, asked once here — the same `ownersOf` the boards and the sections read. */
  const unassigned = nodes.filter((node) => node.state !== 'completed' && ownersOf(node).length === 0)

  return {
    at,
    nodes,
    nodeById,
    columns: columnsOf(nodes),
    unassigned,
    cycles,
    cycleById,
    instructions: readInstructions(input.instructions, cycleById, at),
    graph: readGraph(nodes),
    pool: readPool(input.cycles, input.issues, input.poolWeights ?? null, at),
    sparks: readSparks(input.sparks, at),
  }
}

function cutCycle(cycle: SuperworkerCycle, at: Date): CutCycle {
  const id = text(cycle.id) ?? ''
  const steps: CutStep[] = []
  const path: StepReading[] = []
  for (const step of cycle.path ?? []) {
    const cut = cutStep(step, id, at)
    if (cut === null) continue
    steps.push(cut)
    /* A step counts as walked only once it has come to rest. The step not yet at rest at that moment is "being walked" and stays out of the walked list. */
    if (cut.reading.endedAt !== null) path.push(cut.reading)
  }
  const holding = readHolding(cycle, at)
  const whenShelved = text(cycle.policies?.when_shelved)
  return {
    id,
    title: text(cycle.title),
    whenShelved,
    kind: kindOf(cycle),
    nodes: subgraphOf(cycle),
    paused: cycle.paused === true,
    holding,
    path,
    lastStep: path.length > 0 ? (path[path.length - 1] ?? null) : null,
    steps,
  }
}

/**
 * The work kind one line declared: the word on the record; absent (the default) or an unknown word
 * reads `code` — the same tolerant read the engine's own gives (`cycleKindOf` there), because the
 * write side refuses an unknown word and the read side stays tolerant.
 */
function kindOf(cycle: SuperworkerCycle): CycleKind {
  const word = text(cycle.kind)
  return word !== undefined && (CYCLE_KINDS as readonly string[]).includes(word) ? (word as CycleKind) : 'code'
}

/**
 * The subgraph one cycle colors in: the ids of its `nodes` set, deduped, in record order. A record
 * without the key (an older line, or one nothing was colored into) reads as an empty subgraph — the
 * same reading the engine's own `cycleNodesOf` gives it.
 */
function subgraphOf(cycle: SuperworkerCycle): readonly string[] {
  const nodes = cycle.nodes
  if (!Array.isArray(nodes)) return []
  const out: string[] = []
  for (const id of nodes) {
    if (typeof id === 'string' && id !== '' && !out.includes(id)) out.push(id)
  }
  return out
}

/** Whom a cycle holds at that moment: both the list and the single-value spellings are read. */
function readHolding(cycle: SuperworkerCycle, at: Date): readonly CutHolding[] {
  const id = text(cycle.id) ?? ''
  const out: CutHolding[] = []
  for (const entry of cycle.holding ?? []) {
    const holding = holdingOf(entry, at)
    if (holding !== null) out.push({ cycleId: id, holding })
  }
  if (out.length > 0) return out
  const current = text(cycle.current_node)
  if (current === undefined) return out
  const startedAt = toMoment(cycle.current_started_at)
  /* A hold not yet picked up at that moment: at that time it was not held. */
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
  /* The record says this hold was picked up only at a moment still ahead: at that time it was not held. */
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

/** A node's state at that moment: the record's own word speaks first; before that word is written down, the steps it has walked decide. */
function stateOf(node: SuperworkerNode, lastVerdict: StepReading | undefined, at: Date): NodeState {
  const word = text(node.status)
  const wordAtCut = writtenBy(toMoment(node.updated_at), at)
  const deliveredAt = cutAt(toMoment(node.completed_at), at)
  /* The completion moment having arrived means completed; only when the record never wrote this moment does its own word count. */
  if (deliveredAt !== null) return 'completed'
  if (toMoment(node.completed_at) === null && word === 'completed' && wordAtCut) return 'completed'
  if (wordAtCut && word === 'shelved') return 'shelved'
  if (wordAtCut && word === 'todo') return 'todo'
  /* The word not yet written down (or not one of these three): read by the verdict of its last step at rest — the node is parked only if that step came back with one of the two not-completed words; having come to rest with completed, it is back in play. */
  return lastVerdict !== undefined && PARKED_RESULTS.has(lastVerdict.result ?? '') ? 'shelved' : 'todo'
}

/** Each node's own facts, in record order; the completed set is taken once here, not once per node. */
function readFacts(
  source: Readonly<Record<string, SuperworkerNode>>,
  cut: readonly CutCycle[],
  at: Date,
): readonly NodeFacts[] {
  const stepsOf = new Map<string, StepReading[]>()
  const walkedBy = new Map<string, string[]>()
  const ownedBy = new Map<string, string[]>()
  const heldOf = new Map<string, CutHolding[]>()
  for (const cycle of cut) {
    /* The record's explicit coloring is the ownership reading: a cell belongs to the lines whose
       `nodes` set names it, in record order. */
    for (const nodeId of cycle.nodes) collect(ownedBy, nodeId, cycle.id)
    for (const step of cycle.steps) {
      if (step.nodeId === null) continue
      collect(stepsOf, step.nodeId, step.reading)
      const walkers = walkedBy.get(step.nodeId)
      if (walkers === undefined) walkedBy.set(step.nodeId, [cycle.id])
      else if (!walkers.includes(cycle.id)) walkers.push(cycle.id)
    }
    for (const holding of cycle.holding) collect(heldOf, holding.holding.nodeId, holding)
  }

  const seeds: readonly NodeSeed[] = Object.entries(source).map(([id, node]) => {
    const steps = stepsOf.get(id) ?? []
    /* Its own step: the first step walked in the records. A re-run node has two steps; the first one is its own. */
    const firstStep = steps[0]
    /* The last step at rest: for a re-run node, the re-run's verdict overrides the earlier pass's. A step not yet at rest at that moment carries no verdict and can stop nothing. */
    let lastVerdict: StepReading | undefined
    for (const step of steps) {
      if (step.endedAt !== null) lastVerdict = step
    }
    return {
      id,
      node,
      state: stateOf(node, lastVerdict, at),
      steps,
      walkedBy: walkedBy.get(id) ?? [],
      ownedBy: ownedBy.get(id) ?? [],
      held: heldOf.get(id) ?? [],
      firstStep,
      lastVerdict,
    }
  })

  /* The batch's one completed set: every node reads its open dependencies off this, so the answer is the same for all of them and costs one walk. */
  const completed = new Set(seeds.filter((seed) => seed.state === 'completed').map((seed) => seed.id))
  /* Who waits on whom, read off the nodes' own dependency lists: a dependency no node carries simply names nobody. */
  const dependents = new Map<string, string[]>()
  for (const [id, node] of Object.entries(source)) {
    for (const dependency of node.dependencies ?? []) collect(dependents, dependency, id)
  }
  const seedById = new Map(seeds.map((seed) => [seed.id, seed]))
  return seeds.map((seed) => ({
    ...seed,
    dependentPickedUpAt: pickedUpAtOf(seed.id, dependents, seedById),
    openDependencies: (seed.node.dependencies ?? []).filter((dependency) => !completed.has(dependency)),
  }))
}

/**
 * When one of this node's dependents was first picked up: the earliest step started on any of
 * them, or the earliest hold taken on any of them; `null` when none has been picked up.
 *
 * The moments arrive already cut by the moment of reading, so they are compared as given. A
 * pickup moment is the record's own proof that the dependent's wait ended — see
 * {@link gateOf}'s checkpoint branch.
 */
function pickedUpAtOf(
  id: string,
  dependents: ReadonlyMap<string, readonly string[]>,
  seedById: ReadonlyMap<string, NodeSeed>,
): Date | null {
  let earliest: Date | null = null
  for (const dependent of dependents.get(id) ?? []) {
    const seed = seedById.get(dependent)
    if (seed === undefined) continue
    const moments: Date[] = []
    if (seed.firstStep?.startedAt != null) moments.push(seed.firstStep.startedAt)
    for (const item of seed.held) {
      if (item.holding.since !== null) moments.push(item.holding.since)
    }
    for (const moment of moments) {
      if (earliest === null || moment.getTime() < earliest.getTime()) earliest = moment
    }
  }
  return earliest
}

function readNode(facts: NodeFacts, at: Date): NodeReading {
  const { id, node, state, steps, held, ownedBy, firstStep, lastVerdict, dependentPickedUpAt, openDependencies } = facts
  const completedAt = cutAt(toMoment(node.completed_at), at)
  const approvedAt = cutAt(toMoment(node.approved_at), at)
  const startedAt = firstStep?.startedAt ?? null
  const endedAt = firstStep?.endedAt ?? null
  const heldByIDs: string[] = []
  const holdMoments: Date[] = []
  for (const item of held) {
    if (!heldByIDs.includes(item.cycleId)) heldByIDs.push(item.cycleId)
    if (item.holding.since !== null) holdMoments.push(item.holding.since)
  }
  const running = state === 'todo' && heldByIDs.length > 0
  const recordStatus = text(node.status)
  const mode = text(node.mode)
  const title = text(node.title)
  const session = text(node.dsh_session)
  const insertedBy = text(node.inserted_by)
  const parkedSince = state === 'shelved' && lastVerdict !== undefined ? lastVerdict.endedAt : null
  const gate = gateOf({
    state,
    mode,
    parkedSince,
    startedAt,
    completedAt,
    approvedAt,
    dependentPickedUpAt,
  })
  /* The one moment this card speaks of: the gate's, else the pick-up, else the step's end, else the
   * delivery, else the creation. Which arm of the chain won is carried beside the moment, so a
   * drawing can say what the time is *of* without picking among the moments again. */
  const heldSince = holdMoments.length > 0 ? new Date(Math.min(...holdMoments.map((d) => d.getTime()))) : null
  const createdAt = cutAt(toMoment(node.created_at), at)
  let stampAt: Date | null
  let stampKind: StampKind
  if (gate !== null && gate.since !== null) {
    /* The gate's moment: parked waiting on a person, the delivery a checkpoint waits on, or the
     * round a manual cell is in someone's hands for. */
    stampAt = gate.since
    stampKind = gate.kind === 'shelved' ? 'shelved' : gate.kind === 'checkpoint' ? 'delivered' : 'started'
  } else if (heldSince !== null) {
    stampAt = heldSince
    stampKind = 'started'
  } else if (endedAt !== null) {
    /* The round came to rest: that close is the delivery's moment — the delivery a step's own
     * verdict already spoke of, even where the record wrote no delivery moment beside it. */
    stampAt = endedAt
    stampKind = 'delivered'
  } else if (completedAt !== null) {
    stampAt = completedAt
    stampKind = 'delivered'
  } else {
    stampAt = createdAt
    stampKind = 'added'
  }
  /* A checkpoint the line has not reached yet: the mode promises one, no gate stands here now, and
   * the cell is not delivered. Delivered-to-a-person and delivered-and-released both wear their own
   * answer, so neither counts as ahead. */
  const checkpointAhead = mode === 'checkpoint' && gate === null && state !== 'completed'
  return {
    id,
    state,
    running,
    ready: state === 'todo' && openDependencies.length === 0 && !running,
    dependencies: [...(node.dependencies ?? [])],
    openDependencies,
    heldBy: heldByIDs,
    ownedBy: [...ownedBy],
    /* The moment it was picked up: the earliest hold; empty when the record has none. */
    heldSince,
    createdAt,
    completedAt,
    approvedAt,
    startedAt,
    endedAt,
    seconds: firstStep?.seconds ?? null,
    elapsedSeconds: running && startedAt !== null ? secondsBetween(startedAt, at) : null,
    parkedSince,
    steps,
    cycleIds: [...facts.walkedBy],
    gate,
    stampAt,
    stampKind,
    checkpointAhead,
    ...field('title', title),
    ...field('recordStatus', recordStatus),
    ...field('mode', mode),
    ...field('session', session),
    ...field('insertedBy', insertedBy),
  }
}

/**
 * Whether this node needs a person: which kind of gate plus a moment. All
 * criteria in the records; a node needing nobody has no gate at all.
 *
 * The kind is the whole answer — what a reader calls it is the client's word.
 */
function gateOf(facts: {
  readonly state: NodeState
  readonly mode: string | undefined
  readonly parkedSince: Date | null
  readonly startedAt: Date | null
  readonly completedAt: Date | null
  readonly approvedAt: Date | null
  readonly dependentPickedUpAt: Date | null
}): GateReading | null {
  if (facts.state === 'shelved') {
    return { kind: 'shelved', since: facts.parkedSince }
  }
  if (facts.mode === 'manual' && facts.state !== 'completed') {
    return { kind: 'manual', since: facts.startedAt }
  }
  /* A checkpoint's gate closes once the line has walked past it: delivered, this delivery not
   * approved, and no dependent picked up at or after the delivery. A dependent cannot start before
   * its dependency was delivered, so its pickup is the record's own proof that the block was
   * released. The engine writes `approved_at` only when a cycle goes out of service and back into
   * service, so a checkpoint approved in conversation and carried out by `advance` leaves no
   * approval on disk; the line's walk is what proves that delivery is through. */
  const walkedPast =
    facts.completedAt !== null &&
    facts.dependentPickedUpAt !== null &&
    facts.dependentPickedUpAt.getTime() >= facts.completedAt.getTime()
  if (
    facts.mode === 'checkpoint' &&
    facts.state === 'completed' &&
    !approvedDelivery(facts.completedAt, facts.approvedAt) &&
    !walkedPast
  ) {
    return { kind: 'checkpoint', since: facts.completedAt }
  }
  return null
}

/**
 * Whether that delivery has been approved: both moments written down, and the
 * approval not earlier than the delivery — compared as moments, since one
 * record writes two shapes of timestamp text. Without a delivery moment there
 * is no delivery for an approval to be about.
 */
function approvedDelivery(completedAt: Date | null, approvedAt: Date | null): boolean {
  if (completedAt === null || approvedAt === null) return false
  return approvedAt.getTime() >= completedAt.getTime()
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
 * The checkpoint is asked of the node's own gate and nowhere else ({@link gateOf}): the delivery, the
 * approval and whether a dependent's pickup has already released the line are one judgment, and a line
 * that re-spelled them could stand at a gate its cell says is not there.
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

function finishCycle(
  cycle: CutCycle,
  nodes: readonly NodeReading[],
  nodeById: Readonly<Record<string, NodeReading>>,
): CycleReading {
  const parked = nodes.filter((node) => node.state === 'shelved' && belongsTo(node, cycle.id)).map((node) => node.id)
  return {
    id: cycle.id,
    state: cycleStateOf(cycle, nodeById),
    kind: cycle.kind,
    holding: cycle.holding.map((item) => item.holding),
    path: cycle.path,
    lastStep: cycle.lastStep,
    parked,
    ...field('title', cycle.title),
  }
}

/**
 * Each of the reading columns: mutually exclusive, a node appears in exactly one. The judgment is
 * {@link classify}'s and only listed out here — the boards' buckets and ranks are that same word.
 */
function columnsOf(nodes: readonly NodeReading[]): ColumnReadings {
  const completed: NodeReading[] = []
  const running: NodeReading[] = []
  const shelved: NodeReading[] = []
  const todo: NodeReading[] = []
  const ready: NodeReading[] = []
  const blocked: NodeReading[] = []
  for (const node of nodes) {
    switch (classify(node)) {
      case 'completed':
        completed.push(node)
        break
      case 'shelved':
        shelved.push(node)
        break
      case 'running':
        running.push(node)
        break
      case 'ready':
        todo.push(node)
        ready.push(node)
        break
      case 'blocked':
        todo.push(node)
        blocked.push(node)
        break
    }
  }
  return { completed, running, shelved, todo, ready, blocked }
}

function collect<T>(into: Map<string, T[]>, key: string, value: T): void {
  const known = into.get(key)
  if (known === undefined) into.set(key, [value])
  else known.push(value)
}