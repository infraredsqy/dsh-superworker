/**
 * Two judgments the panel needs before it can put words on the screen: whether
 * the five sources all landed on the same outcome, and which nodes a cycle's
 * detail section collects.
 *
 * Judging belongs to this layer; the drawing layer only consumes the results:
 * these two take readings only and touch no DOM, so they can be measured and
 * pinned down here and nowhere else.
 */
import type { SuperworkerReading, SuperworkerSourceState } from './records.ts'
import type { CycleReading, NodeBucket, NodeRank, NodeReading, ProjectReading } from './contract.ts'

/** The keys of the detail's five groups: shelved, running, ready, not started, completed. */
export type DetailGroupKey = 'shelved' | 'run' | 'ready' | 'wait' | 'done'

/**
 * Which column a card stands in, judged once for the whole layer: delivered, put out to wait, in
 * somebody's hands, or not started — and, for the last, whether it may start now or still owes a
 * prerequisite.
 *
 * The one judgment both boards read: the columns are this word listed out, and a card's bucket and
 * rank are the same word seen through what it wears (the gate included).
 */
export type NodeClass = 'completed' | 'shelved' | 'running' | 'ready' | 'blocked'

/**
 * The one classification of a card, in the record's own order of precedence: a delivered cell is
 * delivered, a parked one is parked, a held one is in hand, and the rest is judged by whether it may
 * start ({@link NodeReading.ready}, itself three criteria of the reading's).
 *
 * No gate is read here: a gate is what a card *wears*, not which column it stands in — a manual cell
 * nobody has started is still the line's next work. {@link bucketOf} adds the gate on top.
 */
export function classify(node: NodeReading): NodeClass {
  if (node.state === 'completed') return 'completed'
  if (node.state === 'shelved') return 'shelved'
  if (node.running) return 'running'
  return node.ready ? 'ready' : 'blocked'
}

/**
 * The one bucket a card sits in: the per-node reading the boards' marks are all drawn from.
 *
 * The gate decides first — a cell that wants a person wants one whatever else it is also doing.
 * The shelved verdict is its own bucket (the mark for waiting); a manual or checkpoint gate is the
 * gate bucket. Underneath, the card's {@link classify} answers: a held cell is `run`, a delivered one
 * `done`, and the unstarted half `todo`.
 *
 * The criteria are the vocabulary's, judged here and nowhere else: which class a bucket wears on
 * each board is the drawing layer's own mapping.
 */
export function bucketOf(node: NodeReading): NodeBucket {
  if (node.gate !== null) return node.gate.kind === 'shelved' ? 'shelved' : 'gate'
  const kind = classify(node)
  if (kind === 'shelved') return 'shelved'
  if (kind === 'running') return 'run'
  return kind === 'completed' ? 'done' : 'todo'
}

/**
 * Where a card stands in the triage order: the bucket's own order, with the two halves of `todo`
 * kept apart — what may start outranks what still owes a prerequisite.
 *
 * The order is read off {@link bucketOf} and {@link classify} rather than judged a second time, so
 * the two readings of one card cannot drift apart. It is an order and not a priority: a delivered
 * card is not unimportant, it is finished.
 */
export function rankOf(node: NodeReading): NodeRank {
  const bucket = bucketOf(node)
  if (bucket === 'gate' || bucket === 'shelved') return 0
  if (bucket === 'run') return 1
  if (bucket === 'done') return 4
  return classify(node) === 'ready' ? 2 : 3
}

/**
 * Which lines a cell belongs to: the lines whose explicit `nodes` subgraph colors it in, in record
 * order, plus any line holding it right now.
 *
 * One criterion, judged here and consumed everywhere the question comes up — the detail's sections,
 * the line's own parked count, the map's ink and the board's scope control all read this and not
 * `ownedBy` / `heldBy` on their own. The record states ownership explicitly (coloring is the one path
 * to scheduling), so a cell no line colored in and nobody holds belongs to nobody — the steps it
 * walked (`cycleIds`) say where it has been, not who owns it now. A hold has not landed in `ownedBy`
 * yet when the claim is the newer fact, so a line in whose hand the cell is belongs to it as well.
 */
export function ownersOf(node: Pick<NodeReading, 'ownedBy' | 'heldBy'>): readonly string[] {
  const owners = [...node.ownedBy]
  for (const holder of node.heldBy) {
    if (!owners.includes(holder)) owners.push(holder)
  }
  return owners
}

/**
 * Whether this cell is adrift: not delivered, and no line colors it in nor holds it — the one
 * judgment the board's unassigned gate counts, the map's card frame wears and the map's recent
 * lens draws by, asked here and nowhere else so the readings cannot drift apart.
 */
export function isAdrift(node: NodeReading): boolean {
  return node.state !== 'completed' && ownersOf(node).length === 0
}

/** Whether that line has this cell: see {@link ownersOf}. */
export function belongsTo(node: NodeReading, cycleId: string): boolean {
  return node.ownedBy.includes(cycleId) || node.heldBy.includes(cycleId)
}

/**
 * Which line to name when a session is opened for this cell: the last line that owns it.
 *
 * The port's call carries a line and a cell, and for a cell that may start there is nothing else to
 * read the line off: a ready cell is held by nobody (`heldBy` is empty by definition, which is one of
 * its three conditions), and a dispatch prompt lands at `<launch>/<line>/<cell>/` — the record keeps
 * no index pointing from a cell back to its lines. The line that colored this cell in is the one a
 * fresh round belongs to, and where several did, the newest of them.
 *
 * `null` when no line owns the cell: there is no line to open the session under, and the panel draws
 * no action rather than guessing one.
 */
export function dispatchCycleOf(node: NodeReading): string | null {
  const owners = ownersOf(node)
  return owners[owners.length - 1] ?? null
}

/**
 * Whether all five sources landed on the same outcome.
 *
 * When there is not a single source (this reading has not listed any yet), it
 * does not count: the empty set and "all of them are" are two different
 * things — the former has not been read, the latter is the conclusion drawn
 * from reading.
 */
export function everySourceIs(reading: SuperworkerReading, state: SuperworkerSourceState): boolean {
  const states = Object.values(reading.sources)
  return states.length > 0 && states.every((one) => one === state)
}

/**
 * Which nodes a scope's own detail section collects: those in the lines' explicit subgraphs it belongs
 * to, and those it is holding right now — or, for the whole-workspace scope, every node in that
 * section.
 *
 * The scope is a filter and nothing else, so the unfiltered case is the same
 * expression with nothing taken out rather than a second list of its own: the
 * map and the list answer "which cells are in scope" once, here.
 *
 * The completed section sorts newest completion first — reading top to
 * bottom, the reader goes from just-finished to finished long ago.
 * @param cycle - The line to collect for; `null` for the whole workspace.
 */
export function nodesOf(key: DetailGroupKey, cycle: CycleReading | null, project: ProjectReading): readonly NodeReading[] {
  const mine = (list: readonly NodeReading[]): readonly NodeReading[] =>
    cycle === null ? list : list.filter((node) => belongsTo(node, cycle.id))
  if (key === 'shelved') return mine(project.columns.shelved)
  if (key === 'run') return mine(project.columns.running)
  if (key === 'ready') return mine(project.columns.ready)
  if (key === 'wait') return mine(project.columns.blocked)
  return mine(project.columns.completed)
    .slice()
    .sort((left, right) => (right.completedAt?.getTime() ?? 0) - (left.completedAt?.getTime() ?? 0))
}
