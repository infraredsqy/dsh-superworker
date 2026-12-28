/**
 * The DSH implementation of the harness adapter contract (`harness-adapter.ts`): how this host
 * opens the sessions the pipeline drives.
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
 * The open verb is the whole contract this module implements: the external route keeps only the
 * open/health/models interfaces and has no completion callback.
 */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
/* The declaration merges for `agents` and the agent events live on the package entries; type-only, nothing enters the runtime. */
import type {} from '@deepseek-ai/dsh-agent'
import type { Agent, AgentOptions, AgentRegistry, AgentSetup } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import type { DispatchRequest, OpenedSession } from 'superworker-core'
import { chainOf } from './chain.ts'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import type { RecordFailure, RecordRefusalCode } from './failure.ts'
import { launchPromptOf, type SuperworkerScope } from './records.ts'
import { REVIEW_INSERTED_BY, ensureHostCapability, openReviewSession } from './review.ts'
import {
  agentsOf,
  canonicalRootOf,
  logLineOf,
  messageOf,
  modelSelectionOf,
  presetPortOf,
  skillHostOf,
  workspaceFilesPortOf,
  workspaceRegistryOf,
  workspaceRootOf,
  type WorkspaceRegistryPort,
} from './seams.ts'
import { noteOpenedSession } from './session-note.ts'
import { confirmSkillsForWorkspace, reportSkillView } from './skills/view.ts'
import { DRILL_OPEN, dispatchFrontMatterOf, type HarnessAdapter } from './harness-adapter.ts'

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
   * The thinking effort bound to `model` (a host's own reasoning-level word): it opens only beside
   * the route that named it, and its absence is the model's own default — no old effort is ever
   * carried onto a selection that names none (DSH's atomic selection semantics).
   */
  readonly effort?: string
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
 * seat is evictable again — what it then holds is only the line itself, whose
 * tail has settled, so losing it costs nothing: the next open starts from a
 * resolved promise either way.
 */
const queues = new BoundedMap<string, <T>(step: () => Promise<T>) => Promise<T>>(PER_ROOT_STATE_CAP)

/**
 * One open of this workspace, appended to the root's line: whatever the open in front answered,
 * this one runs after it. The line itself is the shared chain factory's ({@link chainOf}); what
 * this table adds is the per-root keying and the hold: a seat whose line is still in flight is
 * pinned, and eviction skips pinned seats.
 */
export function inLine<T>(root: string, step: () => Promise<T>): Promise<T> {
  const line = queues.get(root) ?? chainOf()
  queues.set(root, line)
  const mine = line(step)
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
 * The session identity is this host's own mint, spelled the way the host spells its own: `session-` +
 * a fresh uuid. The brand is a compile-time fact; the string is what crosses. One mint for every
 * open this half makes — the two opens below and the consult doors in `executor.ts` — so one place
 * answers how a session of this host is named.
 */
export function mintSessionId(): SessionId {
  return `session-${randomUUID()}` as SessionId
}

/**
 * The provider's session-side diagnostic, taken once per open: one catalog read
 * naming a served skill that lost its catalog spot in this workspace (an old
 * hand-copied copy, a project root's same-name override — both outside this
 * open's judgement) with both places in one log line rather than passing
 * silently. The check hands back a code and the report writes a line, so this
 * can never fail the open, and it is not an acceptance reading anyone can point
 * at — the session's own catalog is.
 */
async function reportSkillDiagnosticOf(ctx: Context, root: string, agent: Agent): Promise<void> {
  const skills = skillHostOf(ctx)
  reportSkillView(skills, await confirmSkillsForWorkspace(ctx, root, agent))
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

  /* The plan's launch prompt is the first instruction: the shared read (`records.ts`) answers the
   * prompt or the refusal — one spelling of the prompt-missing answer for both opens. */
  const scope: SuperworkerScope = { sessionId, workspaceRoot: root }
  const prompt = await launchPromptOf(workspaceFilesPortOf(ctx), scope, cycle, node)
  if (typeof prompt !== 'string') return prompt

  const preset = await presetSideOf(ctx)
  if ('code' in preset) return preset

  const opened = mintSessionId()
  const selection = modelSelectionOf(ctx, options?.model, options?.effort)

  /* The workspace-touching stretch, queued: create the session under the root, join it to that one
   * workspace, arm the watch point, hand the prompt over, then note the session. */
  let agent: Agent
  try {
    agent = await inLine(root, () => openSessionSides(ctx, side, root, `the session opened for ${cycle}/${node}`, opened, prompt, preset, selection, {
      onOpened: (session) => options?.onOpened?.(session),
      noted: () => noteOpenedSession(root, node, opened, 'dsh'),
    }))
  } catch (error) {
    /* The session may be out already and the note missing: say so plainly instead of letting the next open run a second session on this cell. */
    return openFailure(messageOf(error))
  }

  /* The provider's session-side diagnostic, taken once outside the queue: one catalog read is real
   * IO, and held inside the queue it would block the next open of this workspace for as long as the
   * catalog takes. */
  await reportSkillDiagnosticOf(ctx, root, agent)

  return { ok: true, session: opened }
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
 * @param effort - The thinking effort bound to that route, when the caller named one; it opens only
 *   beside a named route, and an effort that arrived without one names nothing on its own — the
 *   host default then speaks whole, as it always does.
 */
export async function openDispatchSession(
  ctx: Context,
  cwd: string,
  prompt: string,
  model?: string,
  effort?: string,
): Promise<SessionOpenOutcome> {
  const side = sessionSideOf(ctx)
  if ('code' in side) return side
  /* The prompt-missing refusal is this door's own spelling, not `launchPromptOf`'s: the dispatch
   * open reads no launch cell — the first instruction is the caller's own, and what is missing here
   * is the instruction itself, so the refusal names the workspace the call was aimed at
   * (`detail: cwd`) where the record-facing opens name the cell (`cycle/node`). The code is the
   * family's; the detail's frame is the one difference, and it stays at the door that owns it. */
  if (prompt.trim().length === 0) return { ok: false, code: 'prompt-missing', detail: cwd }
  const root = await canonicalRootOf(cwd)
  const preset = await presetSideOf(ctx)
  if ('code' in preset) return preset
  const opened = mintSessionId()
  const selection = modelSelectionOf(ctx, model, effort)
  try {
    const agent = await inLine(root, () =>
      openSessionSides(ctx, side, root, 'the session a foreign harness opened through the inbound door', opened, prompt, preset, selection),
    )
    await reportSkillDiagnosticOf(ctx, root, agent)
  } catch (error) {
    return openFailure(messageOf(error))
  }
  return { ok: true, session: opened }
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
      /* The shared front matter (`harness-adapter.ts`): the cell guard and the drill receipt, one
       * spelling for every host, so two adapters answer one request with one verdict. */
      const front = dispatchFrontMatterOf(request)
      if (front.drill) return DRILL_OPEN
      const { cycle, node } = front
      /* Keep the capability file true wherever this host drives the pipeline: the review plugin
       * reads it at the drain, before any round it would insert exists. The process remembers what
       * it last stated per root, so the steady state costs this dispatch no disk call at all; the
       * rare first pass (or a changed fact) is one asynchronous read and write. */
      await ensureHostCapability(ctx, workspaceRoot)
      /* A review round walks its own opener: forked from the round's anchor (the routing
       * conversation, or the previous round's session), compacted from the second round on. When
       * that open refuses — an anchor this host cannot reach, a host with no fork — one warning
       * line says so and the ordinary open takes the cell: a review round is never the cell the
       * line wedges on. The one refusal that does not fall back is the one that left the forked
       * child behind (the task refused after the fork): the child stands already, and a second
       * session would be the orphan the fork's one-way step guards against. */
      if (request.inserted_by === REVIEW_INSERTED_BY) {
        const review = await openReviewSession(ctx, sessionId, workspaceRoot, cycle, node, {
          ...(request.model === undefined ? {} : { model: request.model }),
          ...(request.effort === undefined ? {} : { effort: request.effort }),
          ...(onOpened === undefined ? {} : { onOpened: (session) => onOpened(session, cycle) }),
        })
        if (!review.ok) {
          if (review.child !== undefined) {
            /* The refusal left the forked child behind: a fallback open would put a second session
             * on this cell beside a taskless orphan. The child is already tracked (the fork's
             * watch point fired), so the dispatch refuses here, naming it. */
            logLineOf(
              ctx,
              'warn',
              `review fork orphaned for ${cycle}/${node}: the forked child ${review.child} stays, taskless — no second session is opened on this cell`,
            )
            throw new Error(`${review.code}: ${review.detail ?? '(no detail)'}`)
          }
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
        ...(request.effort === undefined ? {} : { effort: request.effort }),
      })
      /* The refusal travels with its code, not only its detail: `prompt-missing` carries the cell
       * (`cycle/node`) as its detail, and that sentence alone cannot be told apart from the other
       * reasons an open refuses. One line, code first. */
      if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.detail ?? '(no detail)'}`)
      return { sessionId: outcome.session, host: 'dsh' }
    },
  }
}
