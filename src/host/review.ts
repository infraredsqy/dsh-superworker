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
 * The two DSH-specific reaches are read structurally, like every seam in this half — by name,
 * through the Cordis-safe `get` (a property read of a name this line does not inject is refused by
 * a real context, so the read itself must never be one):
 * - **the fork** — the host's session controller (`ctx.get('sessionController')`, the service that
 *   backs the client-facing session namespace): it forks a cold-readable prefix into a live child,
 *   composes the standing preset over it, and attaches the child to the source's workspace. A host
 *   that answers no such seam cannot host a review dispatch — the round falls back to the ordinary
 *   open with one warning line, and the capability file this half keeps (`meta/host.json`) says
 *   `fork: false`, so the plugin at the drain lets such a line archive instead of inserting a round
 *   nothing can dispatch.
 * - **the compact** — the compaction seam's `compactNow` (`ctx.get('compaction')`), called directly:
 *   the real entry claims the child agent's own maintenance phase itself, so wrapping it in one more
 *   maintenance task would answer `busy` every round. A host without the seam forks uncompacted:
 *   one warning line, and the round goes on.
 *
 * The order is fixed by the fork's cost: the round's task is confirmed out of the record store
 * **before** the fork runs, so a cell with no launch prompt refuses here and forks nothing — a
 * child session nobody instructed is an orphan room the line did not ask for. The dispatch's model
 * route, when one was named, is selected on the child before the task goes in — the fork composes
 * the standing preset over the inherited route, so the pipeline's own choice rides in as a durable
 * selection, not as a hope.
 *
 * Which round a review node walks, which session it forks from and whether the host compacts first
 * are derived here from the records alone ({@link reviewForkPlan}): they are the opener's own plan
 * and no panel reading, so they live where they are used rather than in the model layer.
 *
 * Every other step is the ordinary open's: the launch prompt read out of the record store, the
 * session noted on the node, the watch point armed before the first instruction — the dispatch
 * answers "the session is out" and nothing further. A refusal here travels as an open refusal; the
 * caller (`executorOf`) logs the warning and falls back to the ordinary open, so a review round is
 * never the cell a line wedges on.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RECORD_LAUNCH, RECORD_ROUTES, RECORD_SESSIONS, RECORD_SOURCES, HOST_CAPABILITY_FILE, LAUNCH_PROMPT_FILE } from './contract.ts'
import { NEVER_ABORT, isAbsent, readCollection, readWholeFile, type SuperworkerScope } from './records.ts'
import { agentsOf, canonicalRootOf, compactionSeamOf, fullRouteOf, logLineOf, messageOf, sessionControllerOf } from './seams.ts'
import { noteOpenedSession } from './session-note.ts'
import type { SuperworkerCycle, SuperworkerNode } from '../model/records.ts'

/** The identity the shipped review plugin dedupes its rounds by: the node record's `inserted_by`. */
export const REVIEW_INSERTED_BY = 'review'

/** One review round's dispatch plan: which round, which node it follows, and whether to compact first. */
export interface ReviewForkPlan {
  /** Which round this node walks (1 = forked from the routing conversation's anchor). */
  readonly round: number
  /** The previous round's review node; `null` on round 1. */
  readonly previous: string | null
  /** Whether the host compacts the forked session before the round's task goes in (round 2 and on). */
  readonly compact: boolean
}

/** The two fields of a node record this plan reads: the identity it was laid down by, and when that round closed. */
type ReviewForkNode = Pick<SuperworkerNode, 'inserted_by' | 'completed_at'>

/** Whether one cell of a record names the identity: a string that equals it. */
function namesIdentity(node: ReviewForkNode | undefined, identity: string): boolean {
  return node !== undefined && node.inserted_by === identity
}

/**
 * The dispatch plan of one review node, `null` when the node in hand does not carry the identity —
 * the opener's one gate before any record is parsed further.
 *
 * The round reading: at the drain the plugin counts the review nodes already in the line's subgraph
 * and adds one; by dispatch time that count includes the node in hand, so the round is the count
 * itself. The fork source for round 1 is the line's route-session anchor; from round 2 on it is the
 * previous round's review session — the one whose completion moment is the latest, which is the
 * round that just closed. The plugin's own round counting at the drain is the same arithmetic seen
 * from one step earlier.
 *
 * @param cycle - The line's record, as the cycles table carries it.
 * @param nodes - The node table, as the ideas record carries it.
 * @param nodeId - The node being dispatched.
 * @param identity - The plugin identity the node must carry (`inserted_by`).
 */
export function reviewForkPlan(
  cycle: SuperworkerCycle,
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

/** What one open brought back — the same shape the ordinary open answers with. */
export type ReviewOpenOutcome =
  | { readonly ok: true; readonly session: string }
  | { readonly ok: false; readonly code: 'open-failed' | 'prompt-missing'; readonly detail?: string }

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
    fork: sessionControllerOf(ctx) !== undefined,
    compact: compactionSeamOf(ctx) !== undefined,
  })
  const path = join(root, HOST_CAPABILITY_FILE)
  try {
    if (existsSync(path) && readFileSync(path, 'utf8') === capability) return
    /* The directory comes off the very file path this writes (`HOST_CAPABILITY_FILE`, whose own name
     * comes from the engine's record directory): the record directory is spelled in one place, so an
     * engine rename moves this file with it instead of leaving the capability behind at the old
     * path — where the plugin's drain would read "no grounds" and archive lines nobody could review. */
    mkdirSync(dirname(path), { recursive: true })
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
  /* The round's reads take a signal, and nothing in this open is cancellable: this is the half's one
   * never-cancelled signal (`NEVER_ABORT` in `records.ts`), the same one every other read takes. */
  const signal = NEVER_ABORT
  /* The one canonical spelling this open runs under, the way the ordinary open takes it: the
   * record reads, the capability file and the note all name the same directory. */
  const root = await canonicalRootOf(workspaceRoot)
  const scope: SuperworkerScope = { sessionId, workspaceRoot: root }
  const port = ctx.workspaceFiles

  // The plan, off the two records: which round, which node it follows. The reads go through the
  // record-reading path (`readCollection` in `records.ts`) — the same shape judge every other reader
  // of these files uses — so a record whose shape changes cannot leave this plan behind. An
  // unreadable record table is a refusal naming the file, and a readable table that does not name
  // this line is one too: a fallback open would silently lose the fork chain either way.
  let cycleRecord: SuperworkerCycle | undefined
  let nodes: Record<string, ReviewForkNode> = {}
  try {
    const cycles = await readCollection(port, scope, 'cycles', signal)
    /* The cycles table is judged whole: one row whose shape does not hold marks the table unreadable.
     * Planning from that blank table would answer round 1 and lose the fork chain silently, so the
     * refusal the comment above promises stands here, naming the record file. */
    if (cycles === undefined) {
      return { ok: false, code: 'open-failed', detail: `${RECORD_SOURCES.cycles} carries no readable cycles table` }
    }
    cycleRecord = cycles.find((row) => row.id === cycle)
    /* The table answered and does not hold this line: a line deleted elsewhere, or a node reached
     * through a record this tree no longer keeps. Planning from that absence would answer round 1
     * (fork from a routing anchor that is gone with the line, no compact) and give the same silent
     * degradation a lost fork chain gives, so the refusal names the cycle instead. */
    if (cycleRecord === undefined) {
      return { ok: false, code: 'open-failed', detail: `${RECORD_SOURCES.cycles} holds no cycle ${cycle}: the round has no line to plan from` }
    }
    nodes = (await readCollection(port, scope, 'nodes', signal)) ?? {}
  } catch (error) {
    if (isAbsent(error)) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node} (no records to plan from)` }
    return { ok: false, code: 'open-failed', detail: messageOf(error) }
  }
  const plan = reviewForkPlan(cycleRecord, nodes, node, REVIEW_INSERTED_BY)
  if (plan === null) {
    return { ok: false, code: 'open-failed', detail: `node ${node} carries no ${REVIEW_INSERTED_BY} identity` }
  }

  // The round's task, confirmed before anything is minted: the plan's launch prompt, the same one
  // line an ordinary open hands over. A cell with no prompt refuses here and forks nothing — the
  // fork is the one step this open cannot take back, and a child nobody instructs is an orphan room.
  let prompt: string
  try {
    prompt = await readWholeFile(port, scope, `${RECORD_LAUNCH}/${cycle}/${node}/${LAUNCH_PROMPT_FILE}`, signal)
  } catch (error) {
    if (isAbsent(error)) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }
    return { ok: false, code: 'open-failed', detail: messageOf(error) }
  }
  if (prompt.trim().length === 0) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }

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

  // The fork: the host's session controller, asked for by name — it mints the child, composes the
  // standing preset over it, and attaches it to the source's workspace. The probe refuses before
  // anything is minted, which is what lets the caller fall back to the ordinary open.
  const controller = sessionControllerOf(ctx)
  if (controller === undefined) {
    return { ok: false, code: 'open-failed', detail: 'this host exposes no session fork, so the review round cannot be dispatched from its anchor' }
  }
  let child: string
  try {
    const forked = await controller.fork({ sessionId: anchor })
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

  // The child's live agent, when either step after the fork needs one (the compact, the model route).
  const agents = agentsOf(ctx)
  const childAgent =
    typeof agents?.get === 'function' ? (agents.get(child as SessionId) as unknown as object | undefined) : undefined

  // The compact, from the second round on: the real entry is called directly — it claims the child
  // agent's own maintenance phase itself, so wrapping it in one more maintenance task would answer
  // `busy` every round. Before the round's task goes in. A host without the seam, or one whose
  // child carries no live agent, forks uncompacted — one line says so; a seam that refuses (an
  // agent not idle, a cancelled ask) says the same and the round goes on.
  if (plan.compact) {
    const compaction = compactionSeamOf(ctx)
    if (compaction === undefined) {
      logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} forks uncompacted: this host exposes no compaction seam`)
    } else if (childAgent === undefined) {
      logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} forks uncompacted: the forked session carries no live agent to ask`)
    } else {
      try {
        await compaction.compactNow(childAgent, signal, 'superworker-review')
      } catch (error) {
        logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} forks uncompacted: ${messageOf(error)}`)
      }
    }
  }

  // The dispatch's model route, selected on the child before the task goes in: the fork composes
  // the standing preset over the inherited route, so the pipeline's own choice rides in as a
  // durable selection. A round that names no route keeps what it inherited; one that names a route
  // it cannot spell completely (a bare model word names no provider) or a child that answers no
  // model face keeps the inherited route too — one line says so, and the round goes on.
  const named = options.model?.trim()
  if (named !== undefined && named !== '') {
    const route = fullRouteOf(named)
    if (route === undefined) {
      logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} keeps the route it inherited: the named route is no complete provider/model selection`)
    } else {
      const model = childAgent !== undefined
        ? (childAgent as { model?: { select?: unknown } }).model
        : undefined
      const select =
        model !== null && typeof model === 'object' && typeof (model as { select?: unknown }).select === 'function'
          ? (model as { select: (selection: { readonly provider: string; readonly model: string }) => void }).select.bind(model)
          : undefined
      if (select === undefined) {
        logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} keeps the route it inherited: the forked session answers no model selection`)
      } else {
        try {
          select(route)
        } catch (error) {
          logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} keeps the route it inherited: ${messageOf(error)}`)
        }
      }
    }
  }

  // The task goes in, with the signal the real contract requires: the controller admits the prompt
  // against the caller's lifetime, and a refusal is this open's failure naming the room.
  try {
    await controller.prompt(
      {
        requestId: `superworker-${randomUUID()}`,
        sessionId: child,
        mode: 'queue',
        content: [{ type: 'text', text: prompt }],
      },
      signal,
    )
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
