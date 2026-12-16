/**
 * The spark pool's reading: how the ideas parked outside the graph are read.
 *
 * A spark is one idea that is not work yet. It carries four words of its own — parked (`open`),
 * turned into graph work (`promoted`), finished outside the pipeline (`done`), or set aside
 * (`dropped`) — and, once promoted, the record's own statement of what it became: a node id or a
 * cycle name, carried verbatim. This layer resolves
 * nothing about the graph: whether that node or cycle exists yet is not its question, and a name the
 * graph does not know is still what the caller wrote down.
 *
 * The order is one axis and the pool's own: what still waits on a decision first, then what was
 * turned into work, then what was finished outside the pipeline, then what was set aside; newest
 * first inside each, so a reader meets the latest idea before the one parked long ago. A record
 * whose word is outside the vocabulary reads as `open` — nobody has closed it — and its word is
 * not repaired: the record keeps its bytes, the reading keeps its words.
 *
 * No moment is invented: a created moment that is unreadable (or had not happened by the moment being
 * read) is `null` and sorts last inside its group, never a `0` for someone to print.
 */
import type { SuperworkerSpark } from './records.ts'
import type { SparkCensus, SparkPoolReading, SparkReading, SparkState } from './contract.ts'
import { cutAt, field, text, toMoment } from './fields.ts'

/** The order a reader meets the pool in — the one copy on this side: the spark tool's `list` draws the same pool in this order (`packages/superworker-core/plugins/spark/tools/commands.mjs` states the rule for the command face, and the two are kept equal on purpose: a plugin folder imports nothing from the engine, so the convergence point is the `ctx` seam the tool reads its record base through, never one side importing the other). */
const RANK: Readonly<Record<SparkState, number>> = { open: 0, promoted: 1, done: 2, dropped: 3 }

/** `open` unless the record names one of the closed states; a word outside the vocabulary has closed nothing. */
function stateOf(raw: string | undefined): SparkState {
  return raw === 'promoted' || raw === 'done' || raw === 'dropped' ? raw : 'open'
}

export function readSparks(sparks: Readonly<Record<string, SuperworkerSpark>>, at: Date): SparkPoolReading {
  const rows: SparkReading[] = []
  for (const entry of Object.values(sparks)) {
    const id = text(entry.id) ?? ''
    const state = stateOf(text(entry.status))
    rows.push({
      id,
      state,
      createdAt: cutAt(toMoment(entry.created_at), at),
      ...field('title', text(entry.title)),
      ...field('note', text(entry.note)),
      /* What it became belongs to a promotion and to nothing else: a spark that was set aside or
       * finished outside the pipeline draws no association, even if the record still carries a stale value. */
      ...field('promotedTo', state === 'promoted' ? text(entry.promoted_to) : undefined),
    })
  }
  const counts = { open: 0, promoted: 0, done: 0, dropped: 0 }
  for (const row of rows) counts[row.state] += 1
  const census: SparkCensus = { total: rows.length, ...counts }
  /* A stable sort over the record order: same state and same moment keeps the order the file wrote. */
  return {
    rows: rows
      .map((row, index) => ({ row, index }))
      .sort((left, right) => (
        RANK[left.row.state] - RANK[right.row.state]
        || (right.row.createdAt?.getTime() ?? 0) - (left.row.createdAt?.getTime() ?? 0)
        || left.index - right.index
      ))
      .map((cell) => cell.row),
    census,
  }
}
