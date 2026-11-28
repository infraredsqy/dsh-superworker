/**
 * The acceptance-review dispatch's pure derivation: from a line's records alone, which round a
 * review node walks, which session it forks from, and whether the host compacts first.
 *
 * Facts belong to the model: this module reads the record shapes as the records carry them (the
 * cycle's subgraph and walked path, the nodes' `inserted_by` and `completed_at`) and answers one
 * plan or `null` — no fetching, no DOM, no host. The opener (`src/host/review.ts`) reads the
 * records once and asks here; the plugin's own round counting at the drain is the same arithmetic
 * seen from one step earlier, and the node the plan names is the node being dispatched.
 *
 * The round reading: at the drain the plugin counts the review nodes already in the line's subgraph
 * and adds one; by dispatch time that count includes the node in hand, so the round is the count
 * itself. The fork source for round 1 is the line's route-session anchor; from round 2 on it is the
 * previous round's review session — the one whose completion moment is the latest, which is the
 * round that just closed.
 */

/** The shape this derivation reads, as the records spell them. */
export interface ReviewForkNode {
  readonly inserted_by?: unknown
  readonly completed_at?: unknown
}

export interface ReviewForkCycle {
  readonly nodes?: unknown
}

/** One review round's dispatch plan: which round, which node it follows, and whether to compact first. */
export interface ReviewForkPlan {
  /** Which round this node walks (1 = forked from the routing conversation's anchor). */
  readonly round: number
  /** The previous round's review node; `null` on round 1. */
  readonly previous: string | null
  /** Whether the host compacts the forked session before the round's task goes in (round 2 and on). */
  readonly compact: boolean
}

/** Whether one cell of a record names the identity: a string that equals it. */
function namesIdentity(node: ReviewForkNode | undefined, identity: string): boolean {
  return node !== undefined && node.inserted_by === identity
}

/**
 * The dispatch plan of one review node, `null` when the node in hand does not carry the identity —
 * the opener's one gate before any record is parsed further.
 * @param cycle - The line's record, as the cycles table carries it.
 * @param nodes - The node table, as ideas.json carries it.
 * @param nodeId - The node being dispatched.
 * @param identity - The plugin identity the node must carry (`inserted_by`).
 */
export function reviewForkPlan(
  cycle: ReviewForkCycle,
  nodes: Readonly<Record<string, ReviewForkNode>>,
  nodeId: string,
  identity: string,
): ReviewForkPlan | null {
  if (!namesIdentity(nodes[nodeId], identity)) return null
  const subgraph = Array.isArray(cycle.nodes)
    ? cycle.nodes.filter((id): id is string => typeof id === 'string' && id !== '')
    : []
  const rounds = subgraph.filter((id) => id !== nodeId && namesIdentity(nodes[id], identity))
  // Round 1 when nothing review-shaped preceded this node on the line (an uncolored or hand-copied
  // review node dispatches as the first round): the anchor decides, not the count.
  const round = rounds.length + 1
  // The previous round: the latest completion moment among the earlier rounds. The microsecond
  // spelling sorts as text; a node that never completed (rewritten, or completed_at cleared) sorts
  // lowest, and the subgraph's own order breaks what ties are left.
  let previous: string | null = null
  let at = ''
  for (const id of rounds) {
    const moment = nodes[id]?.completed_at
    const key = typeof moment === 'string' ? moment : ''
    if (previous === null || key >= at) {
      previous = id
      at = key
    }
  }
  return { round, previous: round === 1 ? null : previous, compact: round >= 2 }
}
