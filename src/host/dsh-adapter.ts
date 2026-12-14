/**
 * The DSH implementation of the harness adapter contract (`harness-adapter.ts`): how this host
 * opens the sessions the pipeline drives, and the verbs it carries today.
 *
 * The open verb is the whole DSH session-open path, collapsed here out of the opener and the
 * relay — the engine seams in `executor.ts` and `relay.ts` hang on this adapter, so the panel's
 * button, the agent-facing tool and the automatic trigger all open through the one
 * implementation. One open, in order:
 *
 * 1. probe the host's session side: the `sessions` store is an inject
 *    requirement, and a missing `agents` registry is an explicit refusal
 *    naming the piece, never silence;
 * 2. read the plan's launch prompt for this cell out of the record store —
 *    the first instruction is exactly that line, so it agrees with the plan
 *    by construction;
 * 3. create the agent and its session under the workspace root, composed
 *    through the standing agent preset when the host carries a roster (the
 *    preset's mount is what gives the session its scoped world — tools and
 *    skills; without a roster the bare open stands), attach the
 *    session to that workspace when the host carries a workspace service
 *    (`cwd` alone joins nothing) — a host that answers no attachable
 *    workspace, or refuses the attach after the session is minted, leaves the
 *    session open cwd-only with one log line instead of failing an open that
 *    already has a live session in it — arm the session's `superworker` tool,
 *    hand the prompt over as the first instruction, and note the session
 *    through the engine's writer — this side only names the entry.
 *
 * That is the whole answer: the session, minted, holding its first instruction,
 * with its note on disk. The round the session then runs is its own business —
 * this file arms nothing to watch it and waits for no part of it. An open
 * answers "the session is out" or the reason no session could be opened (a
 * missing prompt, a refused create, a session that cannot be minted); how the
 * node's work goes is the worker's ticket and the line's close, never this
 * call's answer. The wait cannot be folded in either: a session asked to do a
 * node's work runs its first round for as long as that work takes, and a round
 * that stops to ask a person runs for as long as the person takes. Whoever
 * wants to watch a session watches it — the caller's `onOpened`, the relay's
 * turn-end trigger — and a dispatch that waited would be answering a question
 * the engine never asked it.
 *
 * Step 3 touches the workspace (the session log's directory and the note
 * file) and runs inside a per-workspace queue, so two opens aimed at one
 * workspace create their sessions strictly one after another and their notes
 * never interleave mid-write. The skill placement's session-side diagnostic —
 * one catalog read, which can never fail the open — runs outside that queue: a
 * slow catalog read must not hold the next open of the same workspace hostage.
 *
 * The contract's other four verbs name what a harness may carry for sessions it has already
 * opened: handing one its next instruction, reading its state, stopping it, summing what it
 * spent. This harness carries all four on the host's own in-process seams, spelled once each in
 * this module: a wake is the live agent's own follow-up turn (the same inbox road the open's
 * first instruction rides), a status reads the live registry (a session the registry does not
 * hold is gone; a host that cannot say answers unknown, never a fabricated gone), a stop is the
 * agent's own cancel with the pending inbox kept, and a usage sums the session journal's
 * `assistant/message` token counts — the durable record, read back, not a meter of its own. The
 * pipeline still drives its sessions by the notices they leave; these roads exist for a caller
 * that pushes at a session from outside (the inbound door), and an agent-less host answers each
 * with the contract's own refusal, naming the reason.
 */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
/* The declaration merges for `agents` and the agent events live on the package entries; type-only, nothing enters the runtime. */
import type {} from '@deepseek-ai/dsh-agent'
import type { Agent, AgentOptions, AgentRegistry, AgentSetup } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import type { DispatchRequest, OpenedSession } from 'superworker-core'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { LAUNCH_PROMPT_FILE, RECORD_LAUNCH } from './contract.ts'
import type { RecordFailure, RecordRefusalCode } from './failure.ts'
import { NEVER_ABORT, isAbsent, readWholeFile, type SuperworkerScope } from './records.ts'
import { REVIEW_INSERTED_BY, ensureHostCapability, openReviewSession } from './review.ts'
import {
  agentsOf,
  canonicalRootOf,
  logLineOf,
  messageOf,
  modelSelectionOf,
  presetPortOf,
  skillHostOf,
  workspaceRegistryOf,
  workspaceRootOf,
  type WorkspaceRegistryPort,
} from './seams.ts'
import { noteOpenedSession } from './session-note.ts'
import { confirmSkillsForWorkspace, reportSkillView } from './skills/view.ts'
import type {
  HarnessAdapter,
  HarnessSessionRef,
  HarnessStatusReading,
  HarnessUsageReading,
  HarnessVerbOutcome,
} from './harness-adapter.ts'

/** What one open brought back: the session now working this node. The id is an address for the panel's navigation, not a word a reader is shown. */
export type SessionOpenOutcome =
  | { readonly ok: true; readonly session: string }
  | { readonly ok: false; readonly code: RecordRefusalCode; readonly detail?: string }

/** Options an in-process caller may hand an open; over the wire the open runs to its own end. */
export interface SessionOpenOptions {
  /**
   * The model route this session opens with (`provider/model`, as the engine carries it): the
   * dispatch's own name comes down here, and the engine has already resolved the call > line policy >
   * machine-switch order. Absent leaves the deployment's own default in force.
   */
  readonly model?: string
  /**
   * Runs once the session is minted and alive, before its first instruction
   * goes in — the earliest point a caller can start watching it, ahead of
   * every event the round will emit. Best effort: a throwing hook does not
   * fail the open.
   */
  readonly onOpened?: (session: string) => void
}

/**
 * One record-directory segment, guarded at the one place it becomes a path:
 * an empty id, a self or parent segment, or anything outside the record
 * tree's own character set would address a file outside that cell's own
 * place. The refusal is this record-path guard's own code (`arg-not-allowed`);
 * the offending value rides as the detail.
 */
function segmentFailure(value: string): RecordFailure | undefined {
  const SAFE_SEGMENT = /^[A-Za-z0-9_.:+-]{1,200}$/
  if (value.length === 0 || value === '.' || value === '..' || !SAFE_SEGMENT.test(value)) {
    return { ok: false, code: 'arg-not-allowed', detail: value }
  }
  return undefined
}

/**
 * Probe the host's session side before anything else: the `sessions` store is
 * an inject requirement of this line, and an open needs the `agents` registry
 * itself — a deployment without it gets a refusal naming the piece. An open
 * that never happened must not read as one that failed halfway.
 */
export function sessionSideOf(ctx: Context): AgentRegistry | RecordFailure {
  const agents = agentsOf(ctx)
  if (agents === undefined) return { ok: false, code: 'no-session-service', detail: 'agents' }
  return agents
}

/** Say that the session is open and stays un-attached, naming what was opened and the workspace it missed. */
function reportUnattached(ctx: Context, subject: string, root: string, reason: string): void {
  logLineOf(ctx, 'warn', `could not attach ${subject} to the workspace at ${root}: ${reason}; the session stays cwd-only`)
}

/** Why no attach happened when the host answered none at all: no service to ask, or no workspace answered. */
function attachMissReason(registry: WorkspaceRegistryPort | undefined): string {
  return registry === undefined
    ? 'this host exposes no workspace service'
    : 'this host\'s workspace service answered no attachable workspace'
}

/**
 * The per-workspace queue: opens aimed at one workspace hold its line one at
 * a time, whatever the previous open answered — a refusal must not poison
 * the line for the next open. One process, one queue: two gateway instances
 * in the same host would still be writing the same directories. The table
 * itself stays bounded ({@link BoundedMap}): a fork-mode host keeps meeting
 * new worktree roots, and a root nobody opened for a long time gives its seat
 * up for a newer one. A seat whose line is still in flight, though, is pinned,
 * and eviction skips pinned seats ({@link BoundedMap} may sit past its cap
 * while pins hold it there — that stretch is bounded by the lines actually
 * running, and it is what keeps the serialization below real under the
 * bound): a line being worked is never the one that gives way, whatever the
 * other roots open meanwhile. Once a line lands, its hold is released and the
 * seat is evictable again — what it then holds is only the settled promise
 * the next open chains behind, so losing it costs nothing: the next open
 * starts from a resolved promise either way.
 */
const queues = new BoundedMap<string, Promise<unknown>>(PER_ROOT_STATE_CAP)

export function inLine<T>(root: string, step: () => Promise<T>): Promise<T> {
  const ahead = queues.get(root) ?? Promise.resolve()
  const mine = ahead.then(step, step)
  queues.set(root, mine.then(() => undefined, () => undefined))
  queues.pin(root)
  mine.then(() => queues.unpin(root), () => queues.unpin(root))
  return mine
}

/** Why an open stopped after (or without) a session: the reason rides verbatim as the refusal's detail. */
export function openFailure(reason: string): { ok: false; code: RecordRefusalCode; detail: string } {
  return { ok: false, code: 'open-failed', detail: reason }
}

/**
 * The standing preset one open composes through: the roster's default, and the mount that gives the
 * session its scoped world.
 */
export interface PresetSide {
  readonly standing?: { readonly id: string }
  readonly mount?: AgentSetup
}

/**
 * The standing preset this open composes through, the same resolution every open here runs: the
 * mount is what gives the session its scoped world (tools, skills). A roster that cannot resolve
 * its own default is an open refusal naming the reason, not a bare session that can do nothing.
 */
export async function presetSideOf(ctx: Context): Promise<PresetSide | RecordFailure> {
  const presets = presetPortOf(ctx)
  if (presets === undefined) return {}
  try {
    const standing = await presets.resolve(undefined)
    const id = standing.id
    return { standing, mount: (agentCtx) => presets.mount(agentCtx, id) }
  } catch (error) {
    return openFailure(messageOf(error))
  }
}

/**
 * The session-minting stretch both opens queue on, spelled once: create the session under the root,
 * join it to the workspace that root names, hand the first instruction over — with the caller's two
 * differences hung around the instruction, and nothing else. A host with a workspace layer owns the
 * grouping: the session is attached to the entity of the root, which is the call that puts it in
 * that workspace. A composition without the layer keeps the cwd-only open, and a host that refuses
 * the attach after the session is minted leaves the session open cwd-only with one log line instead
 * of failing an open that already has a live session in it — the first instruction and the note
 * still land, so the session has its record and the panel keeps its cell.
 *
 * @param subject - Who this session was opened for, as the un-attached log line names it.
 * @param hooks.onOpened - The caller's earliest watch point, run after the mint and before the
 *   first instruction goes in; a throwing hook does not fail the open.
 * @param hooks.noted - The caller's note, written after the instruction (the node open's; a consult
 *   has no node to hang one on).
 */
export async function openSessionSides(
  ctx: Context,
  side: AgentRegistry,
  root: string,
  subject: string,
  opened: SessionId,
  prompt: string,
  preset: PresetSide,
  selection: AgentOptions | undefined,
  hooks: { readonly onOpened?: (session: SessionId) => void; readonly noted?: () => Promise<void> } = {},
): Promise<Agent> {
  const handle = await side.create({
    sessionId: opened,
    meta: { cwd: root, ...(preset.standing === undefined ? {} : { agentPreset: preset.standing.id }) },
    ...(selection === undefined ? {} : { agentOptions: selection }),
    ...(preset.mount === undefined ? {} : { setup: preset.mount }),
  })
  const registry = workspaceRegistryOf(ctx)
  try {
    const workspace = registry === undefined ? undefined : await registry.create(root)
    if (workspace === undefined) {
      reportUnattached(ctx, subject, root, attachMissReason(registry))
    } else {
      await workspace.attachSession(opened)
    }
  } catch (error) {
    /* The session is already minted: the host refused the grouping after the fact. The open goes on
     * cwd-only — the first instruction and the note below still land — and one log line says which
     * subject and which workspace missed the grouping, with the host's own reason. Failing here
     * would leave a live session nobody wrote down. */
    reportUnattached(ctx, subject, root, messageOf(error))
  }
  /* The caller's earliest watch point: the session exists and its first instruction has not gone in.
   * The session's tool is not this open's business — the wake registers it once, for every agent,
   * and the condition reads this session's workspace from the step. */
  try {
    hooks.onOpened?.(opened)
  } catch {
    /* A caller's registration problem is not this open's failure. */
  }
  handle.agent.followup(createUserMessage({
    content: [{ type: 'text', text: prompt }],
    source: { kind: 'user' },
  }))
  await hooks.noted?.()
  return handle.agent
}

/**
 * Open the session that works one node: the session exists, its first
 * instruction is in, and its note names it — nothing after that.
 *
 * The plan's launch prompt (`<launch>/<line>/<node>/<file>`) is the first
 * instruction, read verbatim out of the record store; the note naming the
 * session is written by this side once the session exists. See the module
 * comment for the whole order and why the queue holds only the
 * workspace-touching stretch.
 */
export async function openNodeSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
  node: string,
  options?: SessionOpenOptions,
): Promise<SessionOpenOutcome> {
  const side = sessionSideOf(ctx)
  if ('code' in side) return side
  const named = segmentFailure(cycle) ?? segmentFailure(node)
  if (named !== undefined) return named

  /* The one canonical spelling this open runs under, asked of the one root seam: the record reads
   * and writes below, the queue this open joins, the `create()` call and the workspace it is
   * attached to all name the same directory — whatever letters the caller used. The caller's root
   * rides as the seam's `named` field, read there as the root it is rather than as "not named"
   * (`emptyNamed: 'root'`): an empty string is the empty root, and the prompt read below refuses
   * it. The spelling is the seam's `canonicalRoot`, taken here once and then reused, so nothing
   * below this line spells the root again. */
  const root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, emptyNamed: 'root' })).canonicalRoot()

  /* The prompt read takes a signal, and nothing here is cancellable: an open is a handful of local
   * steps, and the answer is the session, so this is the half's one never-cancelled signal
   * (`NEVER_ABORT` in `records.ts`). */
  const scope: SuperworkerScope = { sessionId, workspaceRoot: root }
  let prompt: string
  try {
    prompt = await readWholeFile(ctx.workspaceFiles, scope, `${RECORD_LAUNCH}/${cycle}/${node}/${LAUNCH_PROMPT_FILE}`, NEVER_ABORT)
  } catch (error) {
    if (isAbsent(error)) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }
    return openFailure(messageOf(error))
  }
  if (prompt.trim().length === 0) return { ok: false, code: 'prompt-missing', detail: `${cycle}/${node}` }

  const preset = await presetSideOf(ctx)
  if ('code' in preset) return preset

  /* The session identity is this host's own mint, spelled the way the host spells its own: `session-` + a fresh uuid. The brand is a compile-time fact; the string is what crosses. */
  const opened = `session-${randomUUID()}` as SessionId
  const selection = modelSelectionOf(ctx, options?.model)

  /* The workspace-touching stretch, queued: create the session under the root, join it to that one
   * workspace, arm the watch point, hand the prompt over, then note the session. */
  let agent: Agent
  try {
    agent = await inLine(root, () => openSessionSides(ctx, side, root, `the session opened for ${cycle}/${node}`, opened, prompt, preset, selection, {
      onOpened: (session) => options?.onOpened?.(session),
      noted: () => noteOpenedSession(root, node, opened),
    }))
  } catch (error) {
    /* The session may be out already and the note missing: say so plainly instead of letting the next open run a second session on this cell. */
    return openFailure(messageOf(error))
  }

  /* The provider's session-side diagnostic, taken once outside the queue. This is the one stretch
   * that knows both the workspace and the live session's own scope, so a name the provider serves
   * losing its catalog spot (an old hand-copied copy, a project root's same-name override — both
   * outside this node's judgement) gets a name and both places in one log line rather than passing
   * silently. One catalog read is real IO: held inside the queue it would block the next open of
   * this workspace for as long as the catalog takes, and it cannot fail the open (the check hands
   * back a code, the report writes a line). This diagnostic is not an acceptance reading anyone can
   * point at — the session's own catalog is. */
  const skills = skillHostOf(ctx)
  reportSkillView(skills, await confirmSkillsForWorkspace(ctx, root, agent))

  return { ok: true, session: opened }
}

/** The one answer a verb that refuses this one call returns: the contract's own refusal, with the reason. */
function verbRefused<Reading>(detail: string): HarnessVerbOutcome<Reading> {
  return { ok: false, code: 'verb-refused', detail }
}

/**
 * Open a session from a caller that names everything itself — the inbound door's open: the
 * workspace root, the first instruction and an optional model route arrive in the call, not in a
 * plan. The road is the same one a node's open walks — the canonical spelling taken once, the
 * standing preset composed through, the session minted under the root and joined to its
 * workspace, the prompt handed over as the first instruction, all inside the per-workspace queue —
 * minus the record's own parts: no launch prompt is read and no session note is written, because
 * no cell of the record is being claimed. The root is validated before anything is minted, so a
 * workspace that names no record tree is a refusal naming the tree, never a session opened at
 * nothing.
 *
 * @param cwd - The workspace root the caller named, verbatim; the canonical spelling is taken here.
 * @param prompt - The first instruction, verbatim; a blank one refuses.
 * @param model - The route this session opens with, when the caller named one.
 */
export async function openDispatchSession(
  ctx: Context,
  cwd: string,
  prompt: string,
  model?: string,
): Promise<SessionOpenOutcome> {
  const side = sessionSideOf(ctx)
  if ('code' in side) return side
  if (prompt.trim().length === 0) return { ok: false, code: 'prompt-missing', detail: cwd }
  const root = await canonicalRootOf(cwd)
  const preset = await presetSideOf(ctx)
  if ('code' in preset) return preset
  const opened = `session-${randomUUID()}` as SessionId
  const selection = modelSelectionOf(ctx, model)
  try {
    const agent = await inLine(root, () =>
      openSessionSides(ctx, side, root, 'the session a foreign harness opened through the inbound door', opened, prompt, preset, selection),
    )
    const skills = skillHostOf(ctx)
    reportSkillView(skills, await confirmSkillsForWorkspace(ctx, root, agent))
  } catch (error) {
    return openFailure(messageOf(error))
  }
  return { ok: true, session: opened }
}

/** The refusal one verb that reached for a session it cannot reach returns, as a type of its own. */
type SessionVerbRefusal = { readonly ok: false; readonly code: 'verb-refused'; readonly detail: string }

/** The live agent one session id names, or the refusal that says why it cannot be reached. */
function liveAgentOf(ctx: Context, sessionId: string): Agent | SessionVerbRefusal {
  const agents = agentsOf(ctx)
  if (agents === undefined) return { ok: false, code: 'verb-refused', detail: 'this host exposes no agent registry' }
  const agent = agents.get(sessionId as SessionId)
  if (agent === undefined) return { ok: false, code: 'verb-refused', detail: `the session ${sessionId} is not live in this host` }
  return agent
}

/**
 * Wake one session in this host: the live agent's own follow-up turn — the same inbox road the
 * open's first instruction rides. A running session takes the message as its next turn, the way
 * the host's own prompt surface queues it; a session the host does not hold is refused, never
 * queued into nothing.
 */
export async function dshSessionWake(ctx: Context, sessionId: string, message: string): Promise<HarnessVerbOutcome<undefined>> {
  const reached = liveAgentOf(ctx, sessionId)
  if ('code' in reached) return reached
  if (message.trim().length === 0) return verbRefused<undefined>('wake carries no message')
  try {
    reached.followup(createUserMessage({
      content: [{ type: 'text', text: message }],
      source: { kind: 'user' },
    }))
    return { ok: true, reading: undefined }
  } catch (error) {
    return verbRefused<undefined>(messageOf(error))
  }
}

/**
 * Read one session's state off this host: the live registry's own answer. A held session names
 * whether its driver is running; a session the registry does not hold is gone — the registry is
 * the one authority on what is live here, so no answer is guessed past it. A host that exposes no
 * registry cannot say, and says unknown rather than a fabricated gone.
 */
export async function dshSessionStatus(ctx: Context, sessionId: string): Promise<HarnessVerbOutcome<HarnessStatusReading>> {
  const agents = agentsOf(ctx)
  if (agents === undefined) return { ok: true, reading: { session: sessionId, state: 'unknown' } }
  const agent = agents.get(sessionId as SessionId)
  if (agent === undefined) return { ok: true, reading: { session: sessionId, state: 'gone' } }
  return {
    ok: true,
    reading: {
      session: sessionId,
      state: 'alive',
      ...(typeof agent.status === 'string' ? { running: agent.status === 'running' } : {}),
    },
  }
}

/**
 * Stop one session this host holds: the live agent's own cancel. The pending inbox is kept, so a
 * cancelled round's queued instructions survive for whoever decides to wake the session again —
 * the stop is the active turn's, not the session record's. A session the host does not hold is
 * refused: stopping nothing must not read as a stop that happened.
 */
export async function dshSessionStop(ctx: Context, sessionId: string): Promise<HarnessVerbOutcome<undefined>> {
  const reached = liveAgentOf(ctx, sessionId)
  if ('code' in reached) return reached
  try {
    reached.cancel({ kind: 'user' }, { keepInbox: true })
    return { ok: true, reading: undefined }
  } catch (error) {
    return verbRefused<undefined>(messageOf(error))
  }
}

/**
 * Sum what one session spent, off its own durable journal: the `assistant/message` events' token
 * counts, read back through the live agent's session. Counts the adapters reported travel in the
 * journal; a count that was never reported is absent here too — nothing is estimated. Only the
 * per-session reading is carried (the journal is one session's), and a session the host does not
 * hold is refused rather than summed to zero.
 */
export async function dshSessionUsage(ctx: Context, sessionId?: string): Promise<HarnessVerbOutcome<HarnessUsageReading>> {
  if (sessionId === undefined || sessionId.length === 0) {
    return verbRefused<HarnessUsageReading>("usage without a session is not carried here — the journal is one session's, so name the session")
  }
  const reached = liveAgentOf(ctx, sessionId)
  if ('code' in reached) return reached
  try {
    const events = await reached.session.readEvents()
    let input = 0
    let cacheRead = 0
    let output = 0
    let counted = false
    for (const event of events) {
      if (event.type !== 'assistant/message') continue
      const usage = event.data.usage
      if (usage === undefined) continue
      counted = true
      if (typeof usage.inputTokens === 'number') input += usage.inputTokens
      if (typeof usage.cacheReadTokens === 'number') cacheRead += usage.cacheReadTokens
      if (typeof usage.outputTokens === 'number') output += usage.outputTokens
    }
    return { ok: true, reading: { session: sessionId, ...(counted ? { input, cacheRead, output } : {}) } }
  } catch (error) {
    return verbRefused<HarnessUsageReading>(messageOf(error))
  }
}

/**
 * The DSH harness adapter for one caller's scope: the open verb carries the whole session-open
 * path above, and the other four ride the in-process seams this module spells once each. The
 * engine seams hang on it — the opener's `executorOf` hands this adapter to the engine as its
 * executor, and the relay's tracked seam hands the tracked one, so every entry this half has
 * opens through this one road.
 *
 * A request that carries `dryRun` is a drill: the call is answered with a receipt that says so and
 * nothing is opened here — no agent, no note. The receipt carries no session id, which is also what
 * keeps a watcher's table from treating a rehearsal as one of its own live sessions.
 *
 * @param onOpened - The caller's earliest watch point, carried into every open the adapter makes
 *   (the review fork included); the adapter itself arms nothing.
 */
export function dshAdapterOf(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  onOpened?: (session: string, cycle: string) => void,
): HarnessAdapter {
  return {
    async open(request: DispatchRequest): Promise<OpenedSession> {
      const cycle = request.cycle ?? ''
      const node = request.node ?? ''
      if (cycle.length === 0 || node.length === 0) {
        throw new Error('the dispatch request named no cell (cycle and node are both required here)')
      }
      if (request.dryRun === true) return { host: 'drill' }
      /* Keep the capability file true wherever this host drives the pipeline: the review plugin
       * reads it at the drain, before any round it would insert exists. One read-and-compare per
       * dispatch, a write only when the answer changed. */
      await ensureHostCapability(ctx, workspaceRoot)
      /* A review round walks its own opener: forked from the round's anchor (the routing
       * conversation, or the previous round's session), compacted from the second round on. When
       * that open refuses — an anchor this host cannot reach, a host with no fork — one warning
       * line says so and the ordinary open takes the cell: a review round is never the cell the
       * line wedges on. */
      if (request.inserted_by === REVIEW_INSERTED_BY) {
        const review = await openReviewSession(ctx, sessionId, workspaceRoot, cycle, node, {
          ...(request.model === undefined ? {} : { model: request.model }),
          ...(onOpened === undefined ? {} : { onOpened: (session) => onOpened(session, cycle) }),
        })
        if (!review.ok) {
          logLineOf(
            ctx,
            'warn',
            `review fork refused for ${cycle}/${node}: ${review.code}${review.detail === undefined ? '' : ` — ${review.detail}`}; opening a fresh session instead`,
          )
        } else {
          return { sessionId: review.session, host: 'dsh' }
        }
      }
      const outcome = await openNodeSession(ctx, sessionId, workspaceRoot, cycle, node, {
        ...(onOpened === undefined ? {} : { onOpened: (session) => onOpened(session, cycle) }),
        ...(request.model === undefined ? {} : { model: request.model }),
      })
      /* The refusal travels with its code, not only its detail: `prompt-missing` carries the cell
       * (`cycle/node`) as its detail, and that sentence alone cannot be told apart from the other
       * reasons an open refuses. One line, code first. */
      if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.detail ?? '(no detail)'}`)
      return { sessionId: outcome.session, host: 'dsh' }
    },
    wake: async (ref: HarnessSessionRef, message: string) => dshSessionWake(ctx, ref.sessionId, message),
    status: async (ref: HarnessSessionRef) => dshSessionStatus(ctx, ref.sessionId),
    stop: async (ref: HarnessSessionRef) => dshSessionStop(ctx, ref.sessionId),
    usage: async (ref?: HarnessSessionRef) => dshSessionUsage(ctx, ref?.sessionId),
  }
}
