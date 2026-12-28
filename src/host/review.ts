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
 * Which round a review node walks and which earlier round it follows are the review plugin's own
 * arithmetic (`plugins/review/tools/round.mjs`): the plugin names that same previous round when it
 * writes the node's copy, so the host reads the derivation rather than re-deriving it and the two
 * cannot name different rounds. The host adds only what is its own dispatch choice — whether to
 * compact the forked child first ({@link reviewForkPlan}) — and this is no panel reading, so it
 * lives where it is used rather than in the model layer.
 *
 * Every other step is the ordinary open's: the launch prompt read out of the record store, the
 * session noted on the node, the watch point armed before the first instruction — the dispatch
 * answers "the session is out" and nothing further. A refusal here travels as an open refusal; the
 * caller (`executorOf`) logs the warning and falls back to the ordinary open, so a review round is
 * never the cell a line wedges on — except when the refusal itself left the forked child behind
 * (the task refused after the fork): there the child rides with the refusal and no second session
 * is opened, because the fallback would mint exactly the orphan room the fork's one-way step
 * guards against.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RECORD_ROUTES, RECORD_SESSIONS, RECORD_SOURCES, HOST_CAPABILITY_FILE } from './contract.ts'
import { NEVER_ABORT, isAbsent, launchPromptOf, readCollection, readWholeFile, type SuperworkerScope, type WorkspaceFilesPort } from './records.ts'
import { agentsOf, canonicalRootOf, compactionSeamOf, fullRouteOf, logLineOf, messageOf, sessionControllerOf, workspaceFilesPortOf } from './seams.ts'
import { declarationOf } from './plugin-declarations.ts'
import { noteOpenedSession } from './session-note.ts'
import type { SuperworkerCycle, SuperworkerNode } from '../model/records.ts'

/** The identity the shipped review plugin dedupes its rounds by: the node record's `inserted_by`. */
export const REVIEW_INSERTED_BY = 'review'

/**
 * The durable selection the forked child's model face takes, read structurally: the complete
 * provider/model route, with the thinking effort beside it when the selection states one — its
 * absence is DSH's own "the model's default speaks", and the child resets to it rather than
 * carrying any inherited effort across.
 */
interface ModelSelectionFace {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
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

/** The node record field this plan gates on: the identity it was laid down by. */
type ReviewForkNode = Pick<SuperworkerNode, 'inserted_by'>

/** The review plugin's own round derivation: which round, and which earlier review round it follows. */
interface DerivedReviewRound {
  readonly round: number
  readonly previous: string | null
}

/** The signature of the derivation module's export, as the host calls it. */
type ReviewRoundDeriver = (
  subgraph: readonly unknown[],
  nodes: Readonly<Record<string, unknown>>,
  identity: string,
  ownId?: string | null,
) => unknown

/** The review plugin's own module — the one home of round counting and previous-round selection. */
const reviewRoundOf = declarationOf<ReviewRoundDeriver>(
  'review',
  (declared) => (typeof declared.reviewRoundOf === 'function' ? (declared.reviewRoundOf as ReviewRoundDeriver) : null),
  join('tools', 'round.mjs'),
)

function isDerivedReviewRound(value: unknown): value is DerivedReviewRound {
  if (value === null || typeof value !== 'object') return false
  const { round, previous } = value as { round?: unknown; previous?: unknown }
  return typeof round === 'number' && Number.isInteger(round) && round >= 1 &&
    (previous === null || typeof previous === 'string')
}

function namesIdentity(node: ReviewForkNode | undefined, identity: string): boolean {
  return node !== undefined && node.inserted_by === identity
}

/**
 * The dispatch plan of one review node, `null` when the node in hand does not carry the identity —
 * the opener's one gate before any record is parsed further.
 *
 * The round reading: the plugin derives both the round and the previous round in its own module
 * (`tools/round.mjs`) — the same derivation its drain judgement inserts from, so the plugin's node
 * copy and this fork anchor name the same round. The node in hand is already colored into the line
 * at dispatch time and is passed as `ownId` so its own round is not counted twice. The fork source
 * for round 1 is the line's route-session anchor; from round 2 on it is the previous round's review
 * session. The host's own addition is `compact`: the second round on is compacted before the task.
 *
 * @param cycle - The line's record, as the cycles table carries it.
 * @param nodes - The node table, as the ideas record carries it.
 * @param nodeId - The node being dispatched.
 * @param identity - The plugin identity the node must carry (`inserted_by`).
 */
export async function reviewForkPlan(
  cycle: SuperworkerCycle,
  nodes: Readonly<Record<string, ReviewForkNode>>,
  nodeId: string,
  identity: string,
): Promise<ReviewForkPlan | null> {
  if (!namesIdentity(nodes[nodeId], identity)) return null
  const derive = await reviewRoundOf.read()
  if (derive === null) {
    throw new Error(
      `the review plugin's round derivation is not readable (${reviewRoundOf.pathOf() ?? 'review/tools/round.mjs'})`,
    )
  }
  const derived = derive(Array.isArray(cycle.nodes) ? cycle.nodes : [], nodes, identity, nodeId)
  if (!isDerivedReviewRound(derived)) {
    throw new Error('the review plugin\'s round derivation answered no usable round and previous pair')
  }
  return {
    round: derived.round,
    previous: derived.round === 1 ? null : derived.previous,
    compact: derived.round >= 2,
  }
}

/** What one open brought back — the same shape the ordinary open answers with. */
export type ReviewOpenOutcome =
  | { readonly ok: true; readonly session: string }
  | {
      readonly ok: false
      readonly code: 'open-failed' | 'prompt-missing'
      readonly detail?: string
      /** The forked child session this open minted and could not take back: present only when a refusal left one behind (the fork cannot be undone — this host's controller answers no dispose for a session). */
      readonly child?: string
    }

/** The capability strings this process has already stated, by file path: the dispatch's open road
 * asks this once per open, and the answer only changes when this host's own seams change — which,
 * in one process, is never after the first pass per root. The cache is what keeps that road off
 * the disk in the steady state, and the write itself is asynchronous, so no dispatch blocks the
 * event loop on the capability file. */
const statedCapabilities = new Map<string, string>()

/**
 * Keep the capability file true wherever this host drives the pipeline: whether a session fork is
 * reachable and whether the compaction seam is present, as this very context answers. The process
 * remembers what it last stated per root — a dispatch whose answer is already the stated one costs
 * no disk call at all, and a first pass (or a changed fact) is one asynchronous read and write.
 * The plugin reads the file at the drain, so it must be on the tree before the first review round
 * can ever be inserted.
 */
export async function ensureHostCapability(ctx: Context, root: string): Promise<void> {
  const capability = JSON.stringify({
    v: 1,
    host: 'dsh',
    fork: sessionControllerOf(ctx) !== undefined,
    compact: compactionSeamOf(ctx) !== undefined,
  })
  const path = join(root, HOST_CAPABILITY_FILE)
  /* This process already stated exactly this: nothing to read, nothing to write. */
  if (statedCapabilities.get(path) === capability) return
  try {
    /* A file that already says this — one an earlier process life wrote, or a sibling instance —
     * is left as it stands; only a different answer is rewritten. */
    const stated = await readFile(path, 'utf8').catch(() => undefined)
    if (stated !== capability) {
      /* The directory comes off the very file path this writes (`HOST_CAPABILITY_FILE`, whose own name
       * comes from the engine's record directory): the record directory is spelled in one place, so an
       * engine rename moves this file with it instead of leaving the capability behind at the old
       * path — where the plugin's drain would read "no grounds" and archive lines nobody could review. */
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, capability, 'utf8')
    }
    statedCapabilities.set(path, capability)
  } catch (error) {
    /* The capability file is the plugin's fork ground, not this open's gate: a tree that cannot
     * take the file reads as "no grounds" at the drain, which is the honest answer anyway. A
     * failed pass states nothing, so the next dispatch tries again. */
    logLineOf(ctx, 'warn', `could not state the host capability at ${root}: ${messageOf(error)}`)
  }
}

/** One line's route-session anchor id, `null` when this machine never recorded one. */
async function routeAnchorOf(port: WorkspaceFilesPort, scope: SuperworkerScope, signal: AbortSignal, cycle: string): Promise<string | null> {
  try {
    const raw = await readWholeFile(port, scope, `${RECORD_ROUTES}/${cycle}.json`, signal)
    const parsed: unknown = JSON.parse(raw)
    const session = (parsed as { session?: unknown } | null)?.session
    return typeof session === 'string' && session !== '' ? session : null
  } catch (error) {
    if (!isAbsent(error)) throw error
    return null
  }
}

/**
 * One node's newest noted run session, `null` when the note says nothing usable.
 *
 * The **newest**, not the first: the note's `run` list is appended in dispatch order (the engine's
 * `sessions.note` pushes under the project's ledger lock and carries older entries forward), so the
 * array's last entry names the session this node's work runs in now. A node reopened for another
 * round carries the earlier rounds' sessions ahead of the current one — taking the first entry would
 * anchor the fork on a session that has already stopped, and every round after that would inherit
 * from the wrong chain.
 */
async function notedSessionOf(port: WorkspaceFilesPort, scope: SuperworkerScope, signal: AbortSignal, node: string): Promise<string | null> {
  try {
    const raw = await readWholeFile(port, scope, `${RECORD_SESSIONS}/${node}.json`, signal)
    const parsed: unknown = JSON.parse(raw)
    const run = (parsed as { run?: unknown } | null)?.run
    if (!Array.isArray(run) || run.length === 0) return null
    const session = (run[run.length - 1] as { session?: unknown } | null)?.session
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
    /** The thinking effort bound to `model`, when the selection states one; its absence is the model's own default, never an inherited effort. */
    readonly effort?: string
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
  const port = workspaceFilesPortOf(ctx)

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
  let plan: ReviewForkPlan | null
  try {
    plan = await reviewForkPlan(cycleRecord, nodes, node, REVIEW_INSERTED_BY)
  } catch (error) {
    return { ok: false, code: 'open-failed', detail: messageOf(error) }
  }
  if (plan === null) {
    return { ok: false, code: 'open-failed', detail: `node ${node} carries no ${REVIEW_INSERTED_BY} identity` }
  }

  // The round's task, confirmed before anything is minted: the plan's launch prompt, the same one
  // line an ordinary open hands over. A cell with no prompt refuses here and forks nothing — the
  // fork is the one step this open cannot take back, and a child nobody instructs is an orphan room.
  const prompt = await launchPromptOf(port, scope, cycle, node, signal)
  if (typeof prompt !== 'string') return prompt

  // The anchor: round 1 forks from the routing conversation; a later round from the previous
  // round's session (the one the note on that node names).
  const anchor =
    plan.previous === null
      ? await routeAnchorOf(port, scope, signal, cycle)
      : await notedSessionOf(port, scope, signal, plan.previous)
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
  // model face keeps the inherited route too — one line says so, and the round goes on. The
  // selection is atomic either way: the effort rides only when the selection states one, and a
  // route named without one resets to the new model's own default — no old effort is carried
  // across, DSH's own semantics for a replaced selection.
  const named = options.model?.trim()
  if (named !== undefined && named !== '') {
    const route = fullRouteOf(named)
    if (route === undefined) {
      logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} keeps the route it inherited: the named route is no complete provider/model selection`)
    } else {
      const effort = options.effort?.trim()
      const selection = { ...route, ...(effort === undefined || effort === '' ? {} : { reasoningEffort: effort }) }
      const model = childAgent !== undefined
        ? (childAgent as { model?: { select?: unknown } }).model
        : undefined
      const select =
        model !== null && typeof model === 'object' && typeof (model as { select?: unknown }).select === 'function'
          ? (model as { select: (selection: ModelSelectionFace) => void }).select.bind(model)
          : undefined
      if (select === undefined) {
        logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} keeps the route it inherited: the forked session answers no model selection`)
      } else {
        try {
          select(selection)
        } catch (error) {
          logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} keeps the route it inherited: ${messageOf(error)}`)
        }
      }
    }
  }

  // The task goes in, with the signal the real contract requires: the controller admits the prompt
  // against the caller's lifetime, and a refusal is this open's failure naming the room — with the
  // child in it, because the fork above is the one step this open cannot take back.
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
    /* The fork is the one irreversible step: the child exists and cannot be un-minted (the real
     * session controller answers no dispose/stop for a session, and a live Agent's disposer is a
     * capability only its creator holds). The child rides with the refusal, so the caller knows a
     * fork is already on the cell — a fallback open would only put a second session beside it. */
    return {
      ok: false,
      code: 'open-failed',
      child,
      detail: `the round task was refused by ${child}: ${messageOf(error)}; the forked child stays — this host answers no way to un-fork a session`,
    }
  }

  // The note, the same writer the ordinary open uses: the panel reads which room this round ran in.
  // A note that cannot land (a disk error, a lock that stayed busy) does not unsend the round: the
  // task is already queued, and the note is the panel's breadcrumb, not the dispatch's verdict — the
  // same tolerance the ordinary open reads a missing note with. One warn line says what was lost.
  try {
    await noteOpenedSession(root, node, child, 'dsh')
  } catch (error) {
    logLineOf(ctx, 'warn', `review round ${plan.round} of ${cycle}/${node} was dispatched, but its session note could not be written: ${messageOf(error)}`)
  }
  return { ok: true, session: child }
}
