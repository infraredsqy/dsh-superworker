/**
 * The host half's acceptance-review dispatch: the one opener a review node walks, beside the
 * ordinary node open in `executor.ts`.
 *
 * A review round is **not opened fresh**. Each round's session is forked — round 1 from the line's
 * route-session anchor (the conversation that planned the line), a later round from the previous
 * round's review session — so one node always owns one session, and the panel can click any node
 * back to the exact room that round ran in. From the second round on, the forked session is
 * compacted before the round's task goes in, so a long line of rounds inherits the routing intent
 * and the conclusions so far instead of an ever-growing transcript.
 *
 * The two DSH-specific reaches are read structurally, like every seam in this half:
 * - **the fork** — the session controller's `fork` (backing the `ctx.remote.session` namespace): it
 *   forks a cold-readable prefix into a live child, composes the standing preset over it, and
 *   attaches the child to the source's workspace. A host that answers no such seam cannot host a
 *   review dispatch — the round falls back to the ordinary open with one warning line, and the
 *   capability file this half keeps (`meta/host.json`) says `fork: false`, so the plugin at the
 *   drain lets such a line archive instead of inserting a round nothing can dispatch.
 * - **the compact** — the compaction seam's `compactNow`, run as the child agent's own maintenance
 *   task. A host without the seam forks uncompacted: one warning line, and the round goes on.
 *
 * Every other step is the ordinary open's: the launch prompt read out of the record store, the
 * session noted on the node, the watch point armed before the first instruction — the dispatch
 * answers "the session is out" and nothing further. A refusal here travels as an open refusal; the
 * caller (`executorOf`) logs the warning and falls back to the ordinary open, so a review round is
 * never the cell a line wedges on.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RECORD_LAUNCH, RECORD_ROUTES, RECORD_SESSIONS, RECORD_SOURCES, HOST_CAPABILITY_FILE, LAUNCH_PROMPT_FILE } from './contract.ts'
import { isAbsent, readWholeFile, type SuperworkerScope } from './records.ts'
import { agentsOf, canonicalRootOf, logLineOf, messageOf } from './seams.ts'
import { noteOpenedSession } from './session-note.ts'
import { reviewForkPlan } from '../model/review.ts'

/** The identity the shipped review plugin dedupes its rounds by: the node record's `inserted_by`. */
export const REVIEW_INSERTED_BY = 'review'

/** What one open brought back — the same shape the ordinary open answers with. */
export type ReviewOpenOutcome =
  | { readonly ok: true; readonly session: string }
  | { readonly ok: false; readonly code: 'open-failed' | 'prompt-missing'; readonly detail?: string }

/**
 * The session controller's fork, as far as this half uses it: fork one session (cold-readable
 * counts) into a live child, and prompt the child. Read structurally — a host that carries no such
 * namespace answers `undefined`, which is this half's answer for "cannot".
 */
interface SessionForkPort {
  fork(request: { readonly sessionId: string }): Promise<{ readonly sessionId: string }>
  prompt(request: {
    readonly requestId: string
    readonly sessionId: string
    readonly mode: 'queue'
    readonly content: readonly { readonly type: 'text'; readonly text: string }[]
  }): Promise<unknown>
}

/** The session-controller namespace this context carries, when both verbs this open needs are there. */
function remoteSessionOf(ctx: Context): SessionForkPort | undefined {
  const held = (ctx as { remote?: { session?: unknown } }).remote?.session
  if (held === null || typeof held !== 'object') return undefined
  const fork = (held as { fork?: unknown }).fork
  const prompt = (held as { prompt?: unknown }).prompt
  if (typeof fork !== 'function' || typeof prompt !== 'function') return undefined
  return held as SessionForkPort
}

/**
 * The compaction seam this context carries, when it answers the one verb the compact step asks:
 * `compactNow(agent, signal, id)`, run inside the agent's own maintenance phase.
 */
interface CompactionPort {
  compactNow(agent: object, signal: AbortSignal, id: string): Promise<unknown>
}

/** The compaction seam this context carries, when it answers the shape above. */
function compactionOf(ctx: Context): CompactionPort | undefined {
  const held = (ctx as { compaction?: unknown }).compaction
  if (held === null || typeof held !== 'object') return undefined
  const compactNow = (held as { compactNow?: unknown }).compactNow
  if (typeof compactNow !== 'function') return undefined
  return held as CompactionPort
}

/**
 * Keep the capability file true wherever this host drives the pipeline: whether a session fork is
 * reachable and whether the compaction seam is present, as this very context answers. Written only
 * when the file says something else — the plugin reads it at the drain, so the file must be on the
 * tree before the first review round can ever be inserted.
 */
export async function ensureHostCapability(ctx: Context, root: string): Promise<void> {
  const capability = JSON.stringify({
    v: 1,
    host: 'dsh',
    fork: remoteSessionOf(ctx) !== undefined,
    compact: compactionOf(ctx) !== undefined,
  })
  const path = join(root, HOST_CAPABILITY_FILE)
  try {
    if (existsSync(path) && readFileSync(path, 'utf8') === capability) return
    mkdirSync(join(root, '.superworker', 'meta'), { recursive: true })
    writeFileSync(path, capability, 'utf8')
  } catch (error) {
    /* The capability file is the plugin's fork ground, not this open's gate: a tree that cannot
     * take the file reads as "no grounds" at the drain, which is the honest answer anyway. */
    logLineOf(ctx, 'warn', `could not state the host capability at ${root}: ${messageOf(error)}`)
  }
}

/** One line's route-session anchor id, `null` when this machine never recorded one. */
async function routeAnchorOf(ctx: Context, scope: SuperworkerScope, signal: AbortSignal, cycle: string): Promise<string | null> {
  try {
    const raw = await readWholeFile(ctx.workspaceFiles, scope, `${RECORD_ROUTES}/${cycle}.json`, signal)
    const parsed: unknown = JSON.parse(raw)
    const session = (parsed as { session?: unknown } | null)?.session
    return typeof session === 'string' && session !== '' ? session : null
  } catch (error) {
    if (!isAbsent(error)) throw error
    return null
  }
}

/** One node's first noted run session, `null` when the note says nothing usable. */
async function notedSessionOf(ctx: Context, scope: SuperworkerScope, signal: AbortSignal, node: string): Promise<string | null> {
  try {
    const raw = await readWholeFile(ctx.workspaceFiles, scope, `${RECORD_SESSIONS}/${node}.json`, signal)
    const parsed: unknown = JSON.parse(raw)
    const run = (parsed as { run?: unknown } | null)?.run
    if (!Array.isArray(run)) return null
    const session = (run[0] as { session?: unknown } | null)?.session
    return typeof session === 'string' && session !== '' ? session : null
  } catch (error) {
    if (!isAbsent(error)) throw error
    return null
  }
}

/**
 * Open one review round: fork from the round's anchor, compact from the second round on, hand the
 * round's task in, note the session. The records the plan reads come off the same workspace files
 * port every other read here uses; a plan this tree cannot support (no records, an unreadable
 * table) answers as its refusal, and the caller falls back to the ordinary open.
 */
export async function openReviewSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
  node: string,
  options: {
    readonly model?: string
    readonly onOpened?: (session: string) => void
  } = {},
): Promise<ReviewOpenOutcome> {
  const signal = new AbortController().signal
  /* The one canonical spelling this open runs under, the way the ordinary open takes it: the
   * record reads, the capability file and the note all name the same directory. */
  const root = await canonicalRootOf(workspaceRoot)
  const scope: SuperworkerScope = { sessionId, workspaceRoot: root }
  const port = ctx.workspaceFiles

  // The plan, off the two records: which round, which node it follows. An unreadable record table
  // is a refusal naming the file — a fallback open would silently lose the fork chain.
  let cycleRecord: { nodes?: unknown; path?: unknown } | undefined
  let nodes: Record<string, { inserted_by?: unknown; completed_at?: unknown }> = {}
  try {
    const state: unknown = JSON.parse(await readWholeFile(port, scope, RECORD_SOURCES.cycles, signal))
    const table = (state as { cycles?: unknown } | null)?.cycles
    if (Array.isArray(table)) {
      cycleRecord = table.find((row) => row !== null && typeof row === 'object' && (row as { id?: unknown }).id === cycle) as
        | { nodes?: unknown; path?: unknown }
        | undefined
    }
    const ideas: unknown = JSON.parse(await readWholeFile(port, scope, RECORD_SOURCES.nodes, signal))
    const held = (ideas as { nodes?: unknown } | null)?.nodes
    if (held !== null && typeof held === 'object' && !Array.isArray(held)) {
      nodes = held as Record<string, { inserted_by?: unknown; completed_at?: unknown }>
    }
  } catch (error) {
    if (isAbsent(error)) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node} (no records to plan from)` }
    return { ok: false, code: 'open-failed', detail: messageOf(error) }
  }
  const plan = reviewForkPlan(cycleRecord ?? {}, nodes, node, REVIEW_INSERTED_BY)
  if (plan === null) {
    return { ok: false, code: 'open-failed', detail: `node ${node} carries no ${REVIEW_INSERTED_BY} identity` }
  }

  // The anchor: round 1 forks from the routing conversation; a later round from the previous
  // round's session (the one the note on that node names).
  const anchor =
    plan.previous === null
      ? await routeAnchorOf(ctx, scope, signal, cycle)
      : await notedSessionOf(ctx, scope, signal, plan.previous)
  if (anchor === null) {
    return {
      ok: false,
      code: 'open-failed',
      detail:
        plan.previous === null
          ? `cycle ${cycle} carries no route-session anchor to fork round 1 from`
          : `the previous round (${plan.previous}) names no session to fork round ${plan.round} from`,
    }
  }

  // The fork: the session controller's own verb — it mints the child, composes the standing preset
  // over it, and attaches it to the source's workspace. The child's session id comes back here.
  const remote = remoteSessionOf(ctx)
  if (remote === undefined) {
    return { ok: false, code: 'open-failed', detail: 'this host exposes no session fork, so the review round cannot be dispatched from its anchor' }
  }
  let child: string
  try {
    const forked = await remote.fork({ sessionId: anchor })
    const minted = forked?.sessionId
    if (typeof minted !== 'string' || minted === '') throw new Error('the fork answered no child session id')
    child = minted
  } catch (error) {
    return { ok: false, code: 'open-failed', detail: `forking ${anchor} refused: ${messageOf(error)}` }
  }

  /* The caller's earliest watch point: the child exists, the compact and the task have not gone in. */
  try {
    options.onOpened?.(child)
  } catch {
    /* A caller's registration problem is not this open's failure. */
  }

  // The compact, from the second round on: the child agent's own maintenance phase, before the
  // round's task goes in. A host without the seam forks uncompacted — one line says so.
  if (plan.compact) {
    const compaction = compactionOf(ctx)
    const agent = agentsOf(ctx) as { get?: (id: string) => unknown } | undefined
    const childAgent = typeof agent?.get === 'function' ? agent.get(child) : undefined
    if (compaction === undefined) {
      logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} forks uncompacted: this host exposes no compaction seam`)
    } else if (childAgent === null || typeof childAgent !== 'object') {
      logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} forks uncompacted: the forked session carries no live agent to ask`)
    } else {
      try {
        const live = childAgent as { runMaintenance?: unknown }
        if (typeof live.runMaintenance !== 'function') throw new Error('the forked session carries no maintenance phase')
        await (live.runMaintenance as (task: (signal: AbortSignal) => Promise<unknown>) => Promise<unknown>)(
          (maintenanceSignal) => compaction.compactNow(childAgent, maintenanceSignal, 'superworker-review'),
        )
      } catch (error) {
        logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} forks uncompacted: ${messageOf(error)}`)
      }
    }
  }

  // The round's task: the plan's launch prompt, the same one line an ordinary open hands over.
  let prompt: string
  try {
    prompt = await readWholeFile(port, scope, `${RECORD_LAUNCH}/${cycle}/${node}/${LAUNCH_PROMPT_FILE}`, signal)
  } catch (error) {
    if (isAbsent(error)) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }
    return { ok: false, code: 'open-failed', detail: messageOf(error) }
  }
  if (prompt.trim().length === 0) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }
  try {
    await remote.prompt({
      requestId: `superworker-${randomUUID()}`,
      sessionId: child,
      mode: 'queue',
      content: [{ type: 'text', text: prompt }],
    })
  } catch (error) {
    return { ok: false, code: 'open-failed', detail: `the round task was refused by ${child}: ${messageOf(error)}` }
  }

  // The note, the same writer the ordinary open uses: the panel reads which room this round ran in.
  // A note that cannot land (a disk error, a lock that stayed busy) does not unsend the round: the
  // task is already queued, and the note is the panel's breadcrumb, not the dispatch's verdict — the
  // same tolerance the ordinary open reads a missing note with. One warn line says what was lost.
  try {
    await noteOpenedSession(root, node, child)
  } catch (error) {
    logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} was dispatched, but its session note could not be written: ${messageOf(error)}`)
  }
  return { ok: true, session: child }
}
