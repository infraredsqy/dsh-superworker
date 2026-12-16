/**
 * The review round's own arithmetic, in one place: which round a review node is, and which earlier
 * round it follows. Both the plugin's drain judgement and the host half's review opener read this
 * module — the plugin counts and names the previous round when it inserts a node, and the host forks
 * the round's session from the same derived answer — so neither side carries a copy that can drift.
 *
 * A round is a node carrying the plugin's identity in the line's own colored subgraph. The round
 * being derived is the count of those rounds before it plus one; a node already colored into the
 * subgraph is passed as `ownId` so it is not counted as its own predecessor. The previous round is
 * the one whose completion moment is the latest (a node that never completed sorts lowest), with
 * the subgraph's own order breaking ties — so the node's generated copy and the host's fork anchor
 * always name the same round.
 */

/**
 * @param {readonly unknown[]} subgraph - the line's colored subgraph, in its recorded order.
 * @param {Readonly<Record<string, unknown>>} nodes - the graph's node table.
 * @param {string} identity - the plugin identity a review node carries (`inserted_by`).
 * @param {string | null} [ownId] - the node in hand when it is already colored into the subgraph.
 * @returns {{ round: number, previous: string | null }}
 */
export function reviewRoundOf(subgraph, nodes, identity, ownId = null) {
  const ids = Array.isArray(subgraph)
    ? subgraph.filter((id) => typeof id === 'string' && id !== '')
    : [];
  const rounds = ids.filter((id) => {
    if (id === ownId) return false;
    const node = nodes[id];
    return node !== null && typeof node === 'object' && node.inserted_by === identity;
  });
  let previous = null;
  let at = '';
  for (const id of rounds) {
    const node = nodes[id];
    const moment = node !== null && typeof node === 'object' ? node.completed_at : undefined;
    const key = typeof moment === 'string' ? moment : '';
    if (previous === null || key >= at) {
      previous = id;
      at = key;
    }
  }
  return { round: rounds.length + 1, previous: rounds.length === 0 ? null : previous };
}
