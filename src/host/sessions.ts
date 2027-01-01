/**
 * The host half's session-note fetch: which sessions each node in this
 * workspace has opened, in the record store's own directory layer, as small
 * per-node note files. Fetching goes through the same gateway as the five
 * records, read-only; this only moves each file back verbatim — which files
 * count as notes and which to show are the model layer's reading judgments.
 * When the directory layer cannot be fetched, an empty reading is returned.
 */
import { RECORD_LAUNCH, RECORD_NODES, RECORD_RELAY_FAULTS, RECORD_SESSIONS, RECORD_SIGNALS } from './contract.ts'
import { isAbsent, readWholeFile, type SuperworkerScope, type WorkspaceDirectoryEntry, type WorkspaceFilesPort } from './records.ts'
import { isJsonObject, tryParseJson } from './try-parse.ts'

/** What the panel gets when it fetches session notes. */
export interface SuperworkerSessionsReading {
  /** The absolute workspace root read this time, same name as the five-records reading. */
  readonly workspaceRoot: string
  /** The directory layer where the notes live, workspace-relative. */
  readonly recordPath: string
  /**
   * The outcome for this layer of notes: `read` means fetched, `missing`
   * means this workspace never had the layer at all; both draw as "no
   * sessions".
   */
  readonly state: 'read' | 'missing'
  /** Each file in the layer, verbatim: keyed by file name, valued by the file's text; which count as notes is decided by the reading. */
  readonly notes: Readonly<Record<string, string>>
  /**
   * The dispatch claims on disk: which node's launch cell carries a `started`
   * marker, valued by the line the cell sits on. A claim is written by the
   * dispatch itself, so its presence answers "this round is out" — what is
   * stranded (claim present, session gone) is the model layer's call.
   */
  readonly claims: Readonly<Record<string, string>>
  /**
   * The sessions that have a live agent in this host right now, ids only;
   * `null` when this host cannot say (no agent registry, or reading it
   * failed) — an unknown is never read as "gone".
   */
  readonly alive: readonly string[] | null
  /**
   * The handoff tickets on disk: which node handed a verdict in, valued by the
   * verdict word the ticket states. A cell absent here has not handed anything
   * in (missing, still `pending`, or unreadable) — the absence is how the
   * overview tells a turn that stopped **before** handing its work in, which
   * the log alone cannot say (its last `turn/end` is `completed` either way).
   */
  readonly tickets: Readonly<Record<string, string>>
  /**
   * Latest background relay/recovery fault per node, verbatim JSON keyed by file name (`<node>.json`).
   * Absent when no background relay fault is recorded.
   */
  readonly relayFaults?: Readonly<Record<string, string>>
  /**
   * Node ids that currently carry a non-empty `.superworker/nodes/<id>/config.json` override file.
   * Absent or empty when no node declares its own override layer.
   */
  readonly nodeConfigs?: readonly string[]
  /**
   * Which node directories could not be confirmed to hold no `config.json`: `present` when the
   * directory lists the file (its contents may still be unreadable), `unknown` when the directory
   * itself could not be listed. A node absent from this table has no own config file — the only
   * reading from which "no node-layer override" may be concluded; the two listed states leave that
   * open until the config reader answers.
   */
  readonly nodeConfigPresence?: Readonly<Record<string, 'present' | 'unknown'>>
}

/**
 * Bring back one workspace's layer of session notes, verbatim.
 *
 * When one file cannot be fetched (page refused, listed but unreadable), skip
 * that file: whether a node has sessions is judged by the reading against the
 * fetched portion, and the rest are moved as usual.
 */
export async function readSessionNotes(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
): Promise<Omit<SuperworkerSessionsReading, 'claims' | 'alive' | 'tickets'>> {
  const reading = { workspaceRoot: scope.workspaceRoot, recordPath: RECORD_SESSIONS }
  let entries: readonly WorkspaceDirectoryEntry[]
  try {
    entries = (await port.list(scope, RECORD_SESSIONS, signal)).entries
  } catch (error) {
    if (!isAbsent(error)) throw error
    return { ...reading, state: 'missing', notes: {} }
  }
  const notes: Record<string, string> = {}
  for (const entry of entries) {
    if (entry.type !== 'file') continue
    try {
      notes[entry.name] = await readWholeFile(port, scope, `${RECORD_SESSIONS}/${entry.name}`, signal)
    } catch {
      /* This file could not be fetched: it is skipped, and the reading side treats it as absent. */
    }
  }
  return { ...reading, state: 'read', notes }
}

/**
 * One walk down a line→cell directory, the shape both session-side readers share: list the lines,
 * list each line's cells, and carry what the cell's own reader hands back. The refusal discipline
 * lives here, once: an absent layer answers empty (the ordinary "never dispatched here"), a
 * refusing layer rethrows (an endpoint-level failure is not "no claims"), an unlistable subtree is
 * skipped quietly, and a cell whose own read fails answers `undefined` and moves nothing — that
 * skip is the cell reader's judgment, not the walk's.
 */
async function collectLineCells(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
  layer: string,
  cellOf: (line: string, cell: WorkspaceDirectoryEntry) => Promise<readonly [string, string] | undefined>,
): Promise<Record<string, string>> {
  const collected: Record<string, string> = {}
  let lines: readonly WorkspaceDirectoryEntry[]
  try {
    lines = (await port.list(scope, layer, signal)).entries
  } catch (error) {
    if (!isAbsent(error)) throw error
    return collected
  }
  for (const line of lines) {
    if (line.type !== 'directory') continue
    let cells: readonly WorkspaceDirectoryEntry[]
    try {
      cells = (await port.list(scope, `${layer}/${line.name}`, signal)).entries
    } catch {
      continue
    }
    for (const cell of cells) {
      const carried = await cellOf(line.name, cell)
      if (carried !== undefined) collected[carried[0]] = carried[1]
    }
  }
  return collected
}

/**
 * Bring back the dispatch claims on disk: which node's launch cell carries a
 * `started` marker, valued by the line the cell sits under. Presence is the
 * whole fact — the marker's content is not read.
 */
export async function readClaims(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  return collectLineCells(port, scope, signal, RECORD_LAUNCH, async (line, cell) => {
    if (cell.type !== 'directory') return undefined
    let entries: readonly WorkspaceDirectoryEntry[]
    try {
      entries = (await port.list(scope, `${RECORD_LAUNCH}/${line}/${cell.name}`, signal)).entries
    } catch {
      return undefined
    }
    return entries.some((entry) => entry.type === 'file' && entry.name === 'started') ? [cell.name, line] : undefined
  })
}

/**
 * Bring back the handoff tickets on disk: which node handed a verdict in, and
 * which word it stated — the ticket's `status`, the field every other reader
 * goes through (`settleGate` in the engine, the planner before it). A ticket
 * still stating `pending` is the mark a re-run leaves, not a handed-in verdict
 * (the engine's gate refuses to settle one), so it is dropped: a cell present
 * in this map has actually handed its work in. An unreadable or ill-shaped
 * file is dropped the same way.
 */
export async function readTickets(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  return collectLineCells(port, scope, signal, RECORD_SIGNALS, async (line, cell) => {
    if (cell.type !== 'file' || !cell.name.endsWith('.json')) return undefined
    let raw: string
    try {
      raw = await readWholeFile(port, scope, `${RECORD_SIGNALS}/${line}/${cell.name}`, signal)
    } catch {
      return undefined
    }
    const status = verdictOf(raw)
    return status === undefined ? undefined : [cell.name.slice(0, -'.json'.length), status]
  })
}

/**
 * The session side of one root, assembled once: the notes, the dispatch claims
 * and the handoff tickets fetched together, then the live-agents half spread
 * on — one {@link SuperworkerSessionsReading}. Both doors that carry the
 * session side (the watch frame and the session-notes endpoint) assemble
 * through here.
 * @param alive - Asked after the three reads land: the roster as of the moment
 *   the reading goes out, not the moment it started. A reader because it is
 *   the host registry's answer, not a files-port read this module could make.
 */
/**
 * Bring back per-node background relay-fault files, verbatim JSON keyed by file name.
 * Absent directory returns an empty map; unreadable individual files are skipped.
 */
export async function readRelayFaultsRaw(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  let entries: readonly WorkspaceDirectoryEntry[]
  try {
    entries = (await port.list(scope, RECORD_RELAY_FAULTS, signal)).entries
  } catch (error) {
    if (!isAbsent(error)) throw error
    return out
  }
  for (const entry of entries) {
    if (entry.type !== 'file' || !entry.name.endsWith('.json')) continue
    try {
      out[entry.name] = await readWholeFile(port, scope, `${RECORD_RELAY_FAULTS}/${entry.name}`, signal)
    } catch {
      /* One unreadable fault file never breaks the rest of the session reading. */
    }
  }
  return out
}

/**
 * One walk of the node directories, answering two separate facts: which own override files were
 * read as a non-empty JSON object (for the badges that mark real overrides), and which node
 * directories could not be confirmed to hold no `config.json` at all. An unreadable file still
 * counts as present — the reader that judges its values has not answered yet — and an unlistable
 * directory counts as unknown. An absent `.superworker/nodes` layer confirms every node has no own
 * config; a refusing one rides up rather than reading as absence.
 */
export interface NodeConfigScan {
  readonly overrides: readonly string[]
  readonly presence: Readonly<Record<string, 'present' | 'unknown'>>
}

export async function readNodeConfigScan(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
): Promise<NodeConfigScan> {
  let entries: readonly WorkspaceDirectoryEntry[]
  try {
    entries = (await port.list(scope, RECORD_NODES, signal)).entries
  } catch (error) {
    if (!isAbsent(error)) throw error
    return { overrides: [], presence: {} }
  }
  const overrides: string[] = []
  const presence: Record<string, 'present' | 'unknown'> = {}
  await Promise.all(entries.map(async (entry) => {
    if (entry.type !== 'directory') return
    let children: readonly WorkspaceDirectoryEntry[]
    try {
      children = (await port.list(scope, `${RECORD_NODES}/${entry.name}`, signal)).entries
    } catch (error) {
      if (!isAbsent(error)) presence[entry.name] = 'unknown'
      return
    }
    if (!children.some((child) => child.name === 'config.json')) return
    presence[entry.name] = 'present'
    let raw: string
    try {
      raw = await readWholeFile(port, scope, `${RECORD_NODES}/${entry.name}/config.json`, signal)
    } catch {
      return
    }
    if (hasJsonOverride(raw)) overrides.push(entry.name)
  }))
  overrides.sort()
  return { overrides, presence }
}

/**
 * Discover which node directories hold a non-empty `config.json` override file.
 * Absent `.superworker/nodes` directory returns an empty list; unreadable or empty/non-object
 * `config.json` files are ignored so badges only mark real overrides.
 */
export async function readNodeConfigs(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
): Promise<string[]> {
  return [...(await readNodeConfigScan(port, scope, signal)).overrides]
}

function hasJsonOverride(raw: string): boolean {
  const parsed = tryParseJson(raw)
  return isJsonObject(parsed) && Object.keys(parsed).length > 0
}

export async function readSessionSide(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
  alive: () => readonly string[] | null,
): Promise<SuperworkerSessionsReading> {
  const [notes, claims, tickets, relayFaults, nodeConfigScan] = await Promise.all([
    readSessionNotes(port, scope, signal),
    readClaims(port, scope, signal),
    readTickets(port, scope, signal),
    readRelayFaultsRaw(port, scope, signal),
    readNodeConfigScan(port, scope, signal),
  ])
  return {
    ...notes, claims, tickets, relayFaults,
    nodeConfigs: nodeConfigScan.overrides,
    nodeConfigPresence: nodeConfigScan.presence,
    alive: alive(),
  }
}

/**
 * The verdict word one ticket states: its `status`, when it actually hands
 * work in. `pending` (the re-run's mark) and any shape without a string
 * `status` answer `undefined`, which the caller reads as "no verdict here".
 */
function verdictOf(raw: string): string | undefined {
  const parsed = tryParseJson(raw)
  if (!isJsonObject(parsed)) return undefined
  const status = parsed['status']
  if (typeof status !== 'string' || status.length === 0 || status === 'pending') return undefined
  return status
}
