/**
 * Three readings off what the host half moves back verbatim — file names
 * as-is, contents as-is: the session each node should send the reader to, the
 * line a stranded dispatch's claim belongs to (`strandedCycleOf`), and the
 * relay faults projected per node (`readRelayFaultsMap`).
 *
 * The first is the session notes' reading. Which files count as notes, which
 * node they belong to (the file name itself is the node id), and which one to
 * show when a node has several sessions are all judged here; a file that
 * cannot be parsed skips its node and the rest are read as usual — that node
 * simply has no session to go to on this machine, and the panel draws "none".
 *
 * A note carries two lists answering two different questions, and they are
 * never interchangeable: `run` names the session that **works** the node,
 * `discussion` names the conversation it was **born in**. Only the first is a
 * session this node owns; the second is somebody else's conversation.
 */

import { asRecord, momentTextOrder, toMoment } from './fields.ts'

/** The file-name suffix of a note: the file name itself is the node id. */
const NOTE_SUFFIX = '.json'

/** The two lists a note carries, which are two different questions: `run` works the node, `discussion` was where it was born. */
type NoteKind = 'discussion' | 'run'

function refsOf(note: Record<string, unknown>, kind: NoteKind): readonly unknown[] {
  const list = note[kind]
  return Array.isArray(list) ? list : []
}

/** The entry one kind's walk settles on: the session id, and the host word beside it when the record wrote one. */
interface WinningEntry {
  readonly session: string
  readonly host?: string | undefined
}

/**
 * The most recently opened entry of **one** kind, whole.
 *
 * The moment is the record's own moment text, and one record writes the same
 * moment in two shapes of it, so the two sides are compared as moments
 * ({@link momentTextOrder} in `fields.ts`: timestamps when both parse, valid
 * timestamps above unparseable text, and the texts' own order when neither does). The kinds are never ranked against
 * one another here: each answers its own question, and a caller asking for one
 * kind must not be handed the other simply because it came later.
 *
 * The host rides the entry so a session and the platform it ran on can never
 * come from two different rows: the retry that opened a later round wrote its
 * own entry, and its host is the one that answers for the work now.
 */
function latestEntryOf(note: unknown, kind: NoteKind): WinningEntry | undefined {
  const held = asRecord(note)
  if (held === undefined) return undefined
  let best: { readonly entry: WinningEntry; readonly at: string } | undefined
  for (const entry of refsOf(held, kind)) {
    const ref = asRecord(entry)
    if (ref === undefined) continue
    const session = ref.session
    if (typeof session !== 'string' || session.length === 0) continue
    const at = typeof ref.at === 'string' ? ref.at : ''
    const host = typeof ref.host === 'string' && ref.host.trim().length > 0 ? ref.host : undefined
    if (best === undefined || momentTextOrder(at, best.at) >= 0) best = { entry: { session, host }, at }
  }
  return best?.entry
}

/**
 * The session that **works** this node: its latest `run` entry, or nothing.
 *
 * A node with no `run` entry has no working session — it was prepared, maybe,
 * but nobody was ever dispatched to it, and that node is still `todo`. This is
 * the only session the overview may draw a window for.
 *
 * `discussion` is deliberately not a fallback. It names the conversation this
 * node was *created in*, which is somebody else's work: borrowing it would put
 * an unrelated conversation's rows and ending on a cell that never started, and
 * a cell that was never started must not wear another conversation's verdict.
 */
export function runSessionOf(note: unknown): string | undefined {
  return latestEntryOf(note, 'run')?.session
}

/**
 * The platform the winning `run` entry names as its host, verbatim; `undefined`
 * when the record wrote no host word for it.
 *
 * This is the fact the reading keeps unknown on purpose: an entry the record
 * wrote before hosts were recorded names no platform, and inventing the driving
 * host here would dress an unknown as a known answer — the reader would take a
 * guess for history. The routing side may default an absent host for its own
 * bookkeeping; this reading reports what the record says and nothing more.
 *
 * The word travels as the record wrote it: which spellings name the same
 * platform is a display judgment, made once in the client's identity layer and
 * never here.
 */
export function runHostOf(note: unknown): string | undefined {
  return latestEntryOf(note, 'run')?.host
}

/**
 * The conversation this node was **born in**: its latest `discussion` entry, or
 * nothing. It answers where a node came from — the press that takes a reader
 * back to the conversation that created it — and nothing about the work.
 */
export function bornInSessionOf(note: unknown): string | undefined {
  return latestEntryOf(note, 'discussion')?.session
}

/** One reading of a layer of notes: keys are node ids, values the one session the kind asked for. */
function readKind(
  notes: Readonly<Record<string, string>>,
  pick: (note: unknown) => string | undefined,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [name, raw] of Object.entries(notes)) {
    if (!name.endsWith(NOTE_SUFFIX)) continue
    const nodeId = name.slice(0, -NOTE_SUFFIX.length)
    if (nodeId.length === 0) continue
    let held: unknown
    try {
      held = JSON.parse(raw)
    } catch {
      continue
    }
    const session = pick(held)
    if (session !== undefined) out[nodeId] = session
  }
  return out
}

/**
 * Read a layer of notes into a reading: keys are node ids, values the session
 * that works each node. A node with no working session is simply absent — the
 * caller reads that absence as "no window", never as "use the other list".
 */
export function readSessions(notes: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return readKind(notes, runSessionOf)
}

/**
 * Read the same layer for the platform each node's latest round ran on: keys
 * are node ids, values the host word the winning `run` entry carries. A node
 * whose entry names no host is simply absent — the caller reads that absence as
 * "this machine cannot say", never as "the driving host then".
 */
export function readRunHosts(notes: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return readKind(notes, runHostOf)
}

/**
 * Read the same layer for the other question: keys are node ids, values the
 * conversation each node was created in. Kept apart from {@link readSessions}
 * so a birthplace can never stand in for a working session.
 */
export function readBirthplaces(notes: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  return readKind(notes, bornInSessionOf)
}

/**
 * The stranded dispatch: which line this cell's claim belongs to when the
 * claim is on disk and the session it opened is gone, `null` when it is not.
 *
 * The dispatch writes a claim when a session is really out; the session's
 * identity is this machine's own note. Both on disk and the session absent
 * from the host's live agents — a worker that died mid-round, or a host
 * restarted under the cell — the cell can never settle by itself: nothing is
 * left to end a turn, and the plan holds it in `wait`. That is the reading
 * here; the line id comes back so the reader's sentence can name the two
 * record words the remedy names.
 *
 * Four guards, in order: the cell must still be held by a line (a settled
 * cell keeps its claim and its note forever, and is not stranded); the host
 * must be able to say which sessions are alive (an unknown is never read as
 * gone); the note must name the session at all (no note, no identity to
 * miss); and that session must be one **this machine holds a row for** (the
 * `known` half below). What the reader is told to do about it is the client's
 * sentence.
 *
 * @param known - The conversations this machine's own session list holds, ever
 *   — the roster alone cannot answer this: it lists live agents, so every
 *   conversation that ever ran here leaves it when it ends. A claim whose
 *   conversation is in neither is not the host's to judge: the record is one
 *   file tree that several machines can read (a shared workspace), the claim is
 *   a stamp on that shared tree, and the roster is this process's. Reading
 *   "absent from my roster" as "gone" therefore calls another machine's live
 *   worker a broken one, and the sentence that follows tells the reader to drop
 *   its claim and dispatch the cell again. A warning this machine cannot prove
 *   is the cheaper mistake.
 */
export function strandedCycleOf(
  node: { readonly id: string; readonly running: boolean },
  claims: Readonly<Record<string, string>>,
  sessions: Readonly<Record<string, string>>,
  alive: ReadonlySet<string> | null,
  known: ReadonlySet<string>,
): string | null {
  if (!node.running) return null
  if (alive === null) return null
  const claim = claims[node.id]
  if (claim === undefined || claim.length === 0) return null
  const session = sessions[node.id]
  if (session === undefined || session.length === 0) return null
  if (!known.has(session)) return null
  return alive.has(session) ? null : claim
}

/** Latest background relay/recovery fault projected for one node. */
export interface RelayFaultReading {
  readonly node: string
  readonly cycle: string
  readonly code: string
  readonly detail?: string
  readonly source: string
  readonly host?: string
  readonly count: number
  readonly at: Date | null
}

/**
 * Parse raw `meta/relay-faults/*.json` files into per-node readings, dropping stale faults
 * for nodes that are already completed or actively running (not stranded).
 */
export function readRelayFaultsMap(
  raw: Readonly<Record<string, string>> | undefined,
  nodes: readonly { readonly id: string; readonly state: string; readonly running: boolean }[],
  stranded: Readonly<Record<string, string>> = {},
): Readonly<Record<string, RelayFaultReading>> {
  if (raw === undefined) return {}
  const nodeMap = new Map(nodes.map((node) => [node.id, node]))
  const out: Record<string, RelayFaultReading> = {}
  for (const [name, text] of Object.entries(raw)) {
    if (!name.endsWith(NOTE_SUFFIX)) continue
    const nodeId = name.slice(0, -NOTE_SUFFIX.length)
    if (nodeId.length === 0) continue
    const node = nodeMap.get(nodeId)
    if (node !== undefined) {
      if (node.state === 'completed') continue
      if (node.running && stranded[nodeId] === undefined) continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      continue
    }
    const held = asRecord(parsed)
    if (held === undefined || held.v !== 1) continue
    if (typeof held.code !== 'string' || held.code.length === 0) continue
    if (typeof held.cycle !== 'string' || held.cycle.length === 0) continue
    const count = typeof held.count === 'number' && Number.isInteger(held.count) && held.count > 0 ? held.count : 1
    out[nodeId] = {
      node: nodeId,
      cycle: held.cycle,
      code: held.code,
      ...(typeof held.detail === 'string' && held.detail.length > 0 ? { detail: held.detail } : {}),
      source: typeof held.source === 'string' && held.source.length > 0 ? held.source : 'relay',
      ...(typeof held.host === 'string' && held.host.length > 0 ? { host: held.host } : {}),
      count,
      at: toMoment(held.at) ?? null,
    }
  }
  return out
}
