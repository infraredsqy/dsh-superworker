/**
 * Read the workspace's records into a reading: locate, page through, parse,
 * and collect verbatim into the boundary shapes.
 *
 * Reads only go through the host's existing workspace file gateway (paged
 * reads by line, directory listings), always read-only. The gateway caps a
 * page by bytes and rejects pages over the cap, so the strategy here is
 * "fetch page by page until `eof`", halving the line count and retrying
 * whenever a page is refused.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { isRecognizableLegacyRecord } from 'superworker-core'
import { LAUNCH_PROMPT_FILE, RECORD_DIR, RECORD_LAUNCH, RECORD_SOURCES } from './contract.ts'
import { isRetiredScope, type InstructionScopes } from './instruction-scopes.ts'
import { messageOf } from './seams.ts'
import type { PoolWeights } from '../model/records.ts'
import type {
  SuperworkerCycle,
  SuperworkerInstruction,
  SuperworkerIssue,
  SuperworkerNode,
  SuperworkerReading,
  SuperworkerReadingState,
  SuperworkerSourceState,
  SuperworkerSpark,
} from './contract.ts'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

export interface SuperworkerScope {
  /** Session identity; the workspace file gateway resolves paths by it. */
  readonly sessionId: SessionId
  /** The workspace root to read, absolute; records are looked up below it. */
  readonly workspaceRoot: string
}

export interface WorkspaceDirectoryEntry {
  readonly name: string
  readonly type: 'file' | 'directory' | 'other'
  readonly size?: number
}

export interface WorkspaceDirectoryListing {
  readonly path: string
  readonly entries: readonly WorkspaceDirectoryEntry[]
  readonly truncated: boolean
}

export interface WorkspaceFilePage {
  /** This page's lines, joined with `\n`. */
  readonly text: string
  /** How many lines this page holds; `0` means the offset is past the end of the file. */
  readonly lines: number
  /** Whether this page includes the last line. */
  readonly eof: boolean
}

/**
 * The two actions this step needs from the host's workspace file gateway.
 * Both are declared as methods: the real gateway resolves paths from the
 * session identity, and small differences in the parameters are absorbed by
 * the lenient matching at the method position.
 */
export interface WorkspaceFilesPort {
  list(scope: SuperworkerScope, path: string, signal: AbortSignal): Promise<WorkspaceDirectoryListing>
  read(
    scope: SuperworkerScope,
    path: string,
    range: { readonly offset?: number; readonly limit?: number },
    signal: AbortSignal,
  ): Promise<WorkspaceFilePage>
}

/** The top-level key holding the collection in each source, matching the records' own spelling. */
const COLLECTION_KEY = {
  nodes: 'nodes',
  cycles: 'cycles',
  instructions: 'instructions',
  issues: 'issues',
  sparks: 'sparks',
} as const

/**
 * The code the gateway gives when the target does not exist; only it counts
 * as "this piece is absent from the workspace".
 *
 * This is the workspace file gateway's error contract, written in exactly one
 * place in the repo: sessions.ts uses it too, when judging whether that
 * directory layer exists.
 */
export const NOT_FOUND = 'workspace-file/not-found'

/** The gateway also caps a page by bytes: it refuses an over-cap page rather than truncating it for us. */
const PAGE_TOO_LARGE = 'workspace-file/too-large'

/** The code it gives when the requested page line count exceeds its own tier. */
const PAGE_LIMIT_REFUSED = 'gateway/bad-request'

/** The halving start point when the default tier is refused and the gateway's tier has not been learned from any page yet. */
const SHRINK_FROM_LINES = 256

/** Whether this error counts as "this piece is absent from the workspace"; the criterion is exactly the {@link NOT_FOUND} code. */
export function isAbsent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === NOT_FOUND
}

/**
 * Whether one resolved project root carries a pipeline record: today's record directory, and — when
 * the caller says the older layer counts — a legacy record the engine recognizes as one the pipeline
 * laid down. An unreadable root holds nothing.
 *
 * This is the one spelling of "is there a record here" in this half; the wake's tool condition and
 * the injection's record gate both ask it. Whether the legacy layer counts is the caller's call, and
 * the callers genuinely differ: the wake must reach an unmigrated workspace (`migrate` and `doctor`
 * travel through the tool, and the tool is how), while the injection's word has nothing to read
 * there, so its gate stays on today's layout alone.
 *
 * @param accountRoot - The root the record would sit in, already resolved (a worktree checkout led
 *   back to its main tree before this is asked).
 */
export function recordPresentAt(accountRoot: string, withLegacy: boolean): boolean {
  try {
    if (existsSync(join(accountRoot, RECORD_DIR))) return true
    return withLegacy && isRecognizableLegacyRecord(accountRoot)
  } catch {
    return false
  }
}

/**
 * The signal a read uses when the caller passes none: never cancelled.
 *
 * "Never cancelled" is this half's standing trade-off — every read here is a handful of local file
 * pages, worth waiting for — and the idiom is declared exactly once, here beside the reader that
 * takes it: the gateway's reads, the opener's prompt read and the review round's reads all take this
 * one constant, so "nothing here is cancellable" is stated in one place.
 */
export const NEVER_ABORT = new AbortController().signal

/**
 * The two ways the gateway refuses a page: the page's byte size is over the
 * cap, or the requested line count exceeds its tier. Both only mean "this
 * page size does not pass here" — shrink a tier and retry.
 */
function isPageRefused(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false
  return error.code === PAGE_TOO_LARGE || error.code === PAGE_LIMIT_REFUSED
}

/** The records store nodes, the issue pool and the spark pool as id-keyed maps; cycles and instructions as lists. */
function isMapLike(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * One collected piece, ready to land in its slot: the slot name travels with
 * the value, so the fill site in {@link readReading} is judged against the
 * matching accumulator's own field types instead of a bare `unknown`.
 */
type Collected =
  | { readonly slot: 'nodes'; readonly value: Record<string, SuperworkerNode> }
  | { readonly slot: 'cycles'; readonly value: readonly SuperworkerCycle[] }
  | { readonly slot: 'instructions'; readonly value: readonly SuperworkerInstruction[] }
  | { readonly slot: 'issues'; readonly value: Record<string, SuperworkerIssue> }
  | { readonly slot: 'sparks'; readonly value: Record<string, SuperworkerSpark> }

/**
 * Collect one collection: key names as in the records, entries copied
 * field-for-field; fields present in the records but not listed here come
 * along too — no trimming, no default-filling.
 * @returns The piece with the slot it belongs to when the shape matches,
 * `undefined` otherwise (the piece counts as unreadable).
 */
function collect(key: keyof typeof COLLECTION_KEY, parsed: unknown): Collected | undefined {
  if (!isMapLike(parsed)) return undefined
  const value = parsed[COLLECTION_KEY[key]]
  if (key === 'cycles' || key === 'instructions') {
    if (!Array.isArray(value)) return undefined
    // One pass: validate and copy per item; an ill-shaped item marks the whole piece unreadable on the spot.
    const items: Record<string, unknown>[] = []
    for (const item of value) {
      if (!isMapLike(item)) return undefined
      items.push({ ...item })
    }
    return key === 'cycles' ? { slot: 'cycles', value: items } : { slot: 'instructions', value: items }
  }
  if (!isMapLike(value)) return undefined
  // The map slots walk separately so each builds its own entry type: the item copy lands through a judged write, not a claim.
  if (key === 'nodes') {
    // No borrowed prototype: a JSON-parsed own key `__proto__` is a real key and must land as a data property, the way the engine builds its node table (`readNodeTable`).
    const entries: Record<string, SuperworkerNode> = Object.create(null)
    for (const [id, item] of Object.entries(value)) {
      // The engine's one reading drops a cell that is not a node record and keeps the table; this layer judges the same way — one bad cell does not sink the whole source.
      if (!isMapLike(item)) continue
      entries[id] = { ...item }
    }
    return { slot: 'nodes', value: entries }
  }
  // The two plugin-owned pools walk the same way (an ill-shaped entry sinks its own source, not the
  // reading): each builds its own entry type, so the copy lands through a judged write.
  if (key === 'sparks') {
    const entries: Record<string, SuperworkerSpark> = Object.create(null)
    for (const [id, item] of Object.entries(value)) {
      if (!isMapLike(item)) return undefined
      entries[id] = { ...item }
    }
    return { slot: 'sparks', value: entries }
  }
  const entries: Record<string, SuperworkerIssue> = Object.create(null)
  for (const [id, item] of Object.entries(value)) {
    if (!isMapLike(item)) return undefined
    entries[id] = { ...item }
  }
  return { slot: 'issues', value: entries }
}

/**
 * Fetch a whole file page by page, joining the pieces back with `\n`.
 *
 * The page size starts at the gateway's own tier: omitting `limit` from the
 * request gets its default tier. When it refuses a page (bytes over its
 * per-page cap, or requested lines over its tier), halve the page's line
 * count and retry until the whole file is read; only a single line exceeding
 * the cap (unpassable even at one line) is a genuinely unreadable file, and
 * that is rethrown for the caller to judge.
 */
export async function readWholeFile(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  path: string,
  signal: AbortSignal,
): Promise<string> {
  const pages: string[] = []
  let offset = 1
  // Lines per page for this page: `undefined` = the gateway's default tier; after a refusal it settles on a smaller tier, only ever shrinking.
  let limit: number | undefined
  // Lines per page the gateway's default tier gives: learned when a `limit`-less page succeeds, then halved after refusals — closer to its tier than picking one out of thin air.
  let defaultLines: number | undefined
  for (;;) {
    try {
      let page: WorkspaceFilePage
      if (limit === undefined) {
        page = await port.read(scope, path, { offset }, signal)
      } else {
        const range = { offset, limit }
        page = await port.read(scope, path, range, signal)
      }
      pages.push(page.text)
      if (limit === undefined && defaultLines === undefined) defaultLines = page.lines
      // Empty page but not at the end: the gateway answered with something it does not intend to advance past; stop here so the loop cannot spin.
      if (page.eof || page.lines === 0) return pages.join('\n')
      offset += page.lines
    } catch (error) {
      if (!isPageRefused(error)) throw error
      const shrunk = Math.floor((limit ?? defaultLines ?? SHRINK_FROM_LINES) / 2)
      // Not even one line passes: this piece is truly unreadable (e.g. the whole record compressed onto one line that alone exceeds the cap) — rethrow.
      if (shrunk < 1) throw error
      limit = shrunk
    }
  }
}

/** The one prompt-missing answer both opens give for a cell with no launch prompt: the code, and the cell as the detail. */
function promptMissingOf(cycle: string, node: string): { ok: false; code: 'prompt-missing'; detail: string } {
  return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }
}

/**
 * The plan's launch prompt for one cell, read once for both opens that hand it
 * over (the ordinary node open in `dsh-adapter.ts` and the review fork in
 * `review.ts`): the answer is the prompt verbatim, or the refusal — a prompt
 * absent from the record store and a blank one are the same `prompt-missing`
 * answer naming the cell, and any other read trouble is the open's own
 * `open-failed` carrying what went wrong. The read takes a signal, and nothing
 * in an open is cancellable: the callers pass this half's one never-cancelled
 * signal (`NEVER_ABORT`), which is the default here.
 */
export async function launchPromptOf(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  cycle: string,
  node: string,
  signal: AbortSignal = NEVER_ABORT,
): Promise<string | { readonly ok: false; readonly code: 'prompt-missing' | 'open-failed'; readonly detail: string }> {
  try {
    const prompt = await readWholeFile(port, scope, `${RECORD_LAUNCH}/${cycle}/${node}/${LAUNCH_PROMPT_FILE}`, signal)
    if (prompt.trim().length === 0) return promptMissingOf(cycle, node)
    return prompt
  } catch (error) {
    if (isAbsent(error)) return promptMissingOf(cycle, node)
    return { ok: false, code: 'open-failed', detail: messageOf(error) }
  }
}

/**
 * Read one workspace's records.
 *
 * The sources that cannot be fetched yield empty collections and the
 * reading still returns: a workspace without records is a normal reading,
 * and the panel draws "nothing happened" from it. A workspace whose records
 * sit only in the older layer gets the `legacy` reading instead — every source
 * `legacy`, every collection empty, and not one old file opened, because what
 * that workspace needs is a migration, not a read. Real errors (refused
 * directory listing, caller cancellation) are rethrown, not swallowed here.
 *
 * @param poolWeights - The issue pool's weight table, read by the caller off the issue plugin's own
 * declaration (`pool-weights.ts`). Required on purpose: a default would let a caller that forgot the
 * table quietly read as "no table was obtained". `null` is how a caller says that itself.
 * @param instructionScopes - The instruction account's scope vocabulary, read by the caller off the
 * instruction plugin's own storage layer (`instruction-scopes.ts`), required on the same terms as the
 * weight table. A row whose scope word the vocabulary retires stops here — the one door records
 * enter the reading — so the model layer never learns a scope word; `null` filters nothing.
 */
export async function readReading(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  signal: AbortSignal,
  poolWeights: PoolWeights | null,
  instructionScopes: InstructionScopes | null,
): Promise<SuperworkerReading> {
  const recording = new Map<string, readonly WorkspaceDirectoryEntry[] | undefined>()
  const listDir = async (dir: string): Promise<readonly WorkspaceDirectoryEntry[] | undefined> => {
    const known = recording.get(dir)
    if (known !== undefined || recording.has(dir)) return known
    let entries: readonly WorkspaceDirectoryEntry[] | undefined
    try {
      entries = (await port.list(scope, dir, signal)).entries
    } catch (error) {
      if (!isAbsent(error)) throw error
      entries = undefined
    }
    recording.set(dir, entries)
    return entries
  }

  const sources: Record<keyof typeof RECORD_SOURCES, SuperworkerSourceState> = {
    nodes: 'missing',
    cycles: 'missing',
    instructions: 'missing',
    issues: 'missing',
    sparks: 'missing',
  }
  /* The accumulators wear the reading's own field types: every fill below is judged against them. The reading itself is assembled only by the contextually typed literal in `finish`, at the legacy exit, at the no-records exit and at the end alike. The map containers carry no borrowed prototype (`Object.create(null)`): a JSON-parsed own key `__proto__` is a real key and lands as a data property, and the merges below cannot set a node's or an issue's record as the container's prototype by accident. */
  const nodes: Record<string, SuperworkerNode> = Object.create(null)
  const cycles: SuperworkerCycle[] = []
  const instructions: SuperworkerInstruction[] = []
  const issues: Record<string, SuperworkerIssue> = Object.create(null)
  const sparks: Record<string, SuperworkerSpark> = Object.create(null)
  const finish = (state: SuperworkerReadingState): SuperworkerReading => ({
    workspaceRoot: scope.workspaceRoot,
    recordPath: RECORD_DIR,
    state,
    sources,
    poolWeights,
    nodes,
    cycles,
    instructions,
    issues,
    sparks,
  })

  // List the records' directory layer once first: a listing means the workspace is initialized;
  // no listing means either "no record directory at all" or a workspace whose records sit in the
  // older layer this reader does not open. The last fact is recognised, never read — the panel's
  // whole job in such a workspace is saying so, and it can only say it if the reading names the
  // state. An initialized directory with no source files yet stays `records`: the workspace can
  // still carry project settings even before its first node exists.
  if ((await listDir(RECORD_DIR)) === undefined) {
    if (isRecognizableLegacyRecord(scope.workspaceRoot)) {
      for (const key of Object.keys(sources) as (keyof typeof RECORD_SOURCES)[]) sources[key] = 'legacy'
      return finish('legacy')
    }
    return finish('uninitialized')
  }

  for (const key of Object.keys(RECORD_SOURCES) as (keyof typeof RECORD_SOURCES)[]) {
    const segments = RECORD_SOURCES[key].split('/')
    let found = true
    for (let depth = 0; depth < segments.length - 1 && found; depth++) {
      const dir = segments.slice(0, depth + 1).join('/')
      const entries = await listDir(dir)
      const child = segments[depth + 1]
      const last = depth + 1 === segments.length - 1
      found = entries?.some((entry) => entry.name === child && entry.type === (last ? 'file' : 'directory')) ?? false
    }
    if (!found) continue
    try {
      const text = await readWholeFile(port, scope, RECORD_SOURCES[key], signal)
      const collection = collect(key, JSON.parse(text))
      if (collection === undefined) {
        sources[key] = 'unusable'
        continue
      }
      /* Fill the accumulator the piece names: the map slots merge by key, the array slots append in order — the slot's own field types judge every write, so a mistyped or misplaced fill fails to compile. */
      if (collection.slot === 'nodes') for (const [id, node] of Object.entries(collection.value)) nodes[id] = node
      else if (collection.slot === 'issues') for (const [id, issue] of Object.entries(collection.value)) issues[id] = issue
      else if (collection.slot === 'sparks') for (const [id, spark] of Object.entries(collection.value)) sparks[id] = spark
      else if (collection.slot === 'cycles') for (const cycle of collection.value) cycles.push(cycle)
      /* The instruction rows pass the one door where a retired scope word is judged: the row stays on
       * the workspace's disk byte for byte, but the reading the panel draws carries no trace of it. */
      else for (const instruction of collection.value) {
        if (!isRetiredScope(instructionScopes, instruction.scope)) instructions.push(instruction)
      }
      sources[key] = 'read'
    } catch (error) {
      // Cancellation is rethrown: the caller did not ask for a half-read reading.
      if (signal.aborted) throw error
      sources[key] = 'unusable'
    }
  }
  return finish('records')
}

/**
 * The sources the one-table shortcut reads: every collection but the instruction table. Those rows
 * pass one door only — {@link readReading} — because the retired-scope word is judged there, and a
 * caller that could ask for the table here would receive exactly the rows that door drops.
 */
export type ShortcutKey = Exclude<keyof typeof COLLECTION_KEY, 'instructions'>

/**
 * The collection each record source's key holds, as the reading carries it: the same shapes the five
 * slots of {@link SuperworkerReading} have, keyed by the source's own name instead of the slot's.
 */
export type CollectionOf<K extends ShortcutKey> = K extends 'nodes'
  ? Record<string, SuperworkerNode>
  : K extends 'cycles'
    ? readonly SuperworkerCycle[]
    : K extends 'issues'
      ? Record<string, SuperworkerIssue>
      : Record<string, SuperworkerSpark>

/**
 * One record source's collection, read whole and judged by the same shape judge {@link readReading}
 * applies: a record's shape has one judge in this half, so a record whose shape changes cannot leave
 * one reader behind.
 *
 * The instruction table is not among the keys this can be asked for, by design: its rows carry the
 * scope word a retired vocabulary takes out, and that judgement lives at the one place records enter
 * the reading ({@link readReading}), not in a second shortcut around it.
 *
 * The callers outside `readReading` are the ones that need one table alone — the review opener's plan
 * reads the cycles table and the node table and nothing else — and they come through here rather than
 * parsing the file themselves.
 *
 * A source that is absent from the workspace throws the gateway's own not-found; a source whose shape
 * does not hold answers `undefined`, the same "unusable" word the reading gives that slot.
 *
 * @param key - Which source to read, by the reading's own source name.
 */
export async function readCollection<K extends ShortcutKey>(
  port: WorkspaceFilesPort,
  scope: SuperworkerScope,
  key: K,
  signal: AbortSignal,
): Promise<CollectionOf<K> | undefined> {
  const text = await readWholeFile(port, scope, RECORD_SOURCES[key], signal)
  const collection = collect(key, JSON.parse(text))
  /* `collect` answers the slot its key names, so the cast is the one place the two spellings of the
   * same fact (source key, slot name) meet — and the guard makes that a checked claim, not a hope. */
  return collection === undefined || collection.slot !== key ? undefined : (collection.value as CollectionOf<K>)
}
