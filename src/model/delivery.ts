/**
 * The record's own ending, read off the readings and nothing else: whether the record as a whole
 * has been delivered, which cell delivered last, and which cells several prerequisites flow into.
 *
 * Three facts for the map's delivered end state (`src/client/views/map.tsx`), each judged once
 * here so no drawing re-reads the buckets: the judgment covers the record whole — never the page
 * the lens stands on, because a camera that shows a part cannot end the record; the "last
 * delivery" is the newest *completion moment*, never the card's stamp, which may speak of a
 * start, a gate or a pick-up; and a join counts distinct, existing prerequisites, because the raw
 * dependency list can name a cell twice and name cells that are not on the books.
 *
 * Nothing here is stored and nothing is written back: the answer is recomputed from the reading
 * each time, so a cell that reopens withdraws the end state the moment the records say so.
 */
import type { ProjectReading } from './contract.ts'
import { bucketOf } from './reading.ts'

/** The delivered end state's three facts, judged once, here. */
export interface DeliveryReading {
  /**
   * The record holds at least one cell and every one of them is delivered: completed, with no
   * person's gate still standing on it — the one bucket word the model already judged. An empty
   * record is not a delivered one, and neither is a record with a cell still owed, parked, in
   * hand or waiting on a person.
   */
  readonly whole: boolean
  /**
   * The cell whose completion moment is the newest of the record's, the record's own first on a
   * tie; `null` when the record is not delivered as a whole, or when not one cell carries a
   * completion moment — a moment the record never wrote is never invented.
   */
  readonly latestId: string | null
  /** The cells at least two distinct, existing prerequisites point into. */
  readonly joins: ReadonlySet<string>
}

/**
 * The delivered end state of one reading.
 *
 * The join fact stands whatever the end state is — it is a fact of the graph — but only the
 * delivered presentation dresses it; the caller gates the visual on {@link DeliveryReading.whole}.
 */
export function deliveryOf(project: ProjectReading): DeliveryReading {
  const nodes = project.nodes
  /* The whole record's judgment: every cell the record holds, delivered — `done` is completed
   * with no gate standing, the model's own one word for it. */
  const whole = nodes.length > 0 && nodes.every((node) => bucketOf(node) === 'done')

  /* The newest actual completion moment; the record's own order keeps a tie on the first cell, so
   * the answer never moves with a sort or a redraw. A cell the record gave no completion moment
   * stands out of the race rather than borrowing one. */
  let latestId: string | null = null
  let newest: number | null = null
  if (whole) {
    for (const node of nodes) {
      const at = node.completedAt?.getTime() ?? null
      if (at === null) continue
      if (newest !== null && at <= newest) continue
      newest = at
      latestId = node.id
    }
  }

  /* A join is two real roads in: the same name twice is one road, and a name nothing on the books
   * carries is no road at all. */
  const existing = new Set(nodes.map((node) => node.id))
  const joins = new Set<string>()
  for (const node of nodes) {
    const roads = new Set<string>()
    for (const dependency of node.dependencies) {
      if (existing.has(dependency)) roads.add(dependency)
    }
    if (roads.size >= 2) joins.add(node.id)
  }

  return { whole, latestId, joins }
}
