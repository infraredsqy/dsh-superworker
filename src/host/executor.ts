/**
 * The host half's native executor: the session that works a node is opened
 * here, by the host's own services — no external script and no
 * platform-specific shell.
 *
 * One open, in order:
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
 *    skills; without a roster the bare open stands, as before), attach the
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
 * The engine's own executor seam ({@link executorOf}) lives here too, beside the
 * open it drives: a dispatch's opener is this file and nothing else, and the
 * caller that wants to watch its sessions passes `onOpened` instead of wrapping
 * the open.
 *
 * The consult sessions the panel opens are sibling opens in this file as well ({@link
 * openConsultSession}, {@link openRouteSession}, {@link openConductSession}): the sides they share
 * with the node open are spelled once here — the session-side probe, the standing preset
 * ({@link presetSideOf}), and the queued mint+attach+instruction stretch ({@link openSessionSides},
 * with the caller's differences hung on two hooks) — and they drop the record-facing halves (no
 * launch prompt to read, no note to write), because a workspace
 * with only the old record directory and one with nothing on its stage have neither to offer. The
 * migration consult's sentence is the engine's ({@link CONSULT_PROMPT}); the standing corner's two
 * doors open on bare skill invocations, spelled beside their openers.
 */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
/* The declaration merges for `agents` and the agent events live on the package entries; type-only, nothing enters the runtime. */
import type {} from '@deepseek-ai/dsh-agent'
import type { Agent, AgentOptions, AgentRegistry, AgentSetup } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import { CONSULT_PROMPT, type Executor } from 'superworker-core'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { LAUNCH_PROMPT_FILE, RECORD_LAUNCH } from './contract.ts'
import type { RecordFailure, RecordRefusalCode } from './failure.ts'
import { NEVER_ABORT, isAbsent, readWholeFile, type SuperworkerScope } from './records.ts'
import { REVIEW_INSERTED_BY, ensureHostCapability, openReviewSession } from './review.ts'
import {
  agentsOf,
  logLineOf,
  messageOf,
  modelSelectionOf,
  presetPortOf,
  rootArgumentOf,
  skillHostOf,
  workspaceRegistryOf,
  workspaceRootOf,
  type WorkspaceRegistryPort,
} from './seams.ts'
import { noteOpenedSession } from './session-note.ts'
import { confirmSkillsForWorkspace, reportSkillView } from './skills/view.ts'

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
function sessionSideOf(ctx: Context): AgentRegistry | RecordFailure {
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

function inLine<T>(root: string, step: () => Promise<T>): Promise<T> {
  const ahead = queues.get(root) ?? Promise.resolve()
  const mine = ahead.then(step, step)
  queues.set(root, mine.then(() => undefined, () => undefined))
  queues.pin(root)
  mine.then(() => queues.unpin(root), () => queues.unpin(root))
  return mine
}

/** Why an open stopped after (or without) a session: the reason rides verbatim as the refusal's detail. */
function openFailure(reason: string): { ok: false; code: RecordRefusalCode; detail: string } {
  return { ok: false, code: 'open-failed', detail: reason }
}

/**
 * The engine's executor seam for one dispatch: the native opener hung on the engine.
 *
 * The engine hands the request over after its own gates and preparation; the opener reads the
 * prompt it landed and creates the session. A refusal throws — the engine then writes no claim and
 * hands the reason back as the dispatch's own refusal detail. A caller that wants to watch the
 * sessions this seam opens hands `onOpened` in; the open calls it the moment a session is minted.
 *
 * The promise ends when the session is out — minted, holding its first instruction, noted — and
 * not one step further: the round's course is the worker's ticket and the line's close, so this
 * seam has no answer about it to give.
 *
 * A request that carries `dryRun` is a drill: the call is answered with a receipt that says so and
 * nothing is opened here — no agent, no note. The receipt carries no session id, which is also what
 * keeps a watcher's table from treating a rehearsal as one of its own live sessions.
 */
export function executorOf(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  onOpened?: (session: string, cycle: string) => void,
): Executor {
  return {
    async dispatch(request) {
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
  }
}

/**
 * The standing preset one open composes through: the roster's default, and the mount that gives the
 * session its scoped world.
 */
interface PresetSide {
  readonly standing?: { readonly id: string }
  readonly mount?: AgentSetup
}

/**
 * The standing preset this open composes through, the same resolution every open here runs: the
 * mount is what gives the session its scoped world (tools, skills). A roster that cannot resolve
 * its own default is an open refusal naming the reason, not a bare session that can do nothing.
 */
async function presetSideOf(ctx: Context): Promise<PresetSide | RecordFailure> {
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
async function openSessionSides(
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
   * (`emptyNamed: 'root'`): an empty string is the empty root, and the prompt read below refuses it
   * exactly as it did before this seam existed. The spelling is the seam's `canonicalRoot`, taken
   * here once and then reused, so nothing below this line spells the root again. */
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

/**
 * Open one consult session: a session of this host's own, at the workspace the reader was looking
 * at, whose first instruction is the fixed sentence handed in — spelled in the engine and only
 * there, so the panel carries no copy of it.
 *
 * It is a sibling of {@link openNodeSession}, sharing its sides and dropping its record-facing
 * halves. Shared: the session-side probe (a host without the agent registry is refused before
 * anything is minted), the standing preset the session composes through, the workspace attach,
 * the queue around the create/attach stretch, and the tool arm — the last one being the point of
 * the whole open, because the wake's event paths cannot see a session this host minted, and
 * without the tool the consult session would have no way to reach `migrate`, `doctor` or the
 * routing words. Dropped: a workspace with nothing to draw has no launch cell to read a prompt
 * from and no node to hang a note on, so neither happens, and the open answers as soon as the
 * sentence has gone in — the person follows the session in DSH's own session view, the way they
 * would one they opened by hand.
 *
 * An empty `workspaceRoot` follows the boundary's own convention — the calling session's own
 * workspace — so an in-process caller needs no root of its own.
 */
async function openConsult(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  prompt: string,
): Promise<SessionOpenOutcome> {
  /* The boundary's own narrowing, asked here too (`rootArgumentOf`, `seams.ts`): a root that is not a
   * string is refused before the seam is entered, so an **in-process** caller meets exactly the answer
   * the panel's call meets — a refusal naming the value — instead of the order falling through to the
   * calling session's workspace and opening a session on a tree nobody named. Reading it off the
   * value's own type is what that fall-through was: `.length` on an object is a length, not a name. */
  const argument = rootArgumentOf(workspaceRoot)
  if (argument.verdict === 'refused') {
    return openFailure(`the workspace root handed to this open is ${argument.detail}: not a string, so no directory can be read from it`)
  }

  const side = sessionSideOf(ctx)
  if ('code' in side) return side

  /* The one canonical spelling this open runs under, asked of the one root seam: the queue this
   * open joins, the `create()` call and the workspace it is attached to all name the same directory
   * — whatever letters the caller used, or none. An empty name is not named at all, so the seam
   * settles the calling session's own root — that is this door's own reading of `''`, and it is the
   * convention the paragraph above states.
   *
   * A value that is not there at all — `undefined` or `null` — is the other case, and it is this
   * door's own too: the open refuses (`absentNamed: 'refuse'`) rather than falling back to the
   * calling session's workspace, because that fallback is a session opened on a tree nobody named.
   *
   * Everything else is the seam's one criterion — a name is a non-empty string. A value that is not
   * a string at all was refused above, by the boundary's own narrowing: the panel's call is refused
   * one layer earlier (`gateway.ts`), and an in-process caller gets the same answer here rather than
   * a session opened at the calling session's workspace. */
  let root: string
  try {
    root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, absentNamed: 'refuse' })).canonicalRoot()
  } catch (error) {
    return openFailure(messageOf(error))
  }

  const preset = await presetSideOf(ctx)
  if ('code' in preset) return preset

  /* The session identity is this host's own mint, spelled the way the host spells its own: `session-` + a fresh uuid. The brand is a compile-time fact; the string is what crosses. */
  const opened = `session-${randomUUID()}` as SessionId
  const selection = modelSelectionOf(ctx)

  /* The workspace-touching stretch, queued — the same sides the node open runs, with neither hook:
   * no watch point (nobody is driving this session) and no note (there is no node to name). This
   * session has to reach the words its sentence names — `migrate` and `doctor` for an old record
   * directory, `sw-route` for a workspace with no node — and that reach is the whole reason it
   * exists; the wake's condition reads it out of the workspace the session is opened in. Nothing
   * waits for the round: it is the person's to watch. */
  try {
    await inLine(root, () => openSessionSides(ctx, side, root, 'the consult session', opened, prompt, preset, selection))
  } catch (error) {
    /* The session may be minted already with the sentence undelivered: say so plainly instead of
     * answering an ok a reader would trust. */
    return openFailure(messageOf(error))
  }
  return { ok: true, session: opened }
}

/**
 * Open the consult session the panel's legacy notice hands a person: the engine's fixed migration
 * sentence ({@link CONSULT_PROMPT}) goes in as the session's first instruction.
 */
export function openConsultSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
): Promise<SessionOpenOutcome> {
  return openConsult(ctx, sessionId, workspaceRoot, CONSULT_PROMPT)
}

/**
 * The overview's standing corner opens two doors, each on a bare skill invocation: the session that
 * opens carries the skill, and every question a setup or a start could ask — whether the graph
 * needs drawing at all, which line to drive — is that skill's own opening conversation, never this
 * half's. A sentence composed here would be a second place that spells what the pipeline is for;
 * the bare invocation is the reader's own command, and the skill that answers it spells the rest.
 */
const ROUTE_PROMPT = '/sw-route'
const CONDUCT_PROMPT = '/sw-conduct'

/**
 * Open the standing corner's route door: one session of this host's own, at the named workspace,
 * whose first instruction is the bare `/sw-route` invocation — the graph's own door, drawn nodes,
 * edges, lines and starts alike.
 */
export function openRouteSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
): Promise<SessionOpenOutcome> {
  return openConsult(ctx, sessionId, workspaceRoot, ROUTE_PROMPT)
}

/**
 * Open the standing corner's conduct door, the line's own door: same road as the route door, the
 * bare `/sw-conduct` as the first instruction. The skill's own boot table asks what a bare start
 * must ask — an empty graph brakes toward the route door, several lines stand as candidates for
 * the reader to name one — so this open carries no reading of the record and judges nothing.
 */
export function openConductSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
): Promise<SessionOpenOutcome> {
  return openConsult(ctx, sessionId, workspaceRoot, CONDUCT_PROMPT)
}

/**
 * Light-weight prompt for classifying unassigned nodes in the current workspace without pulling in
 * the full `/sw-route` planning skill. The workspace already injects the `superworker` tool entry.
 */
const UNASSIGNED_PROMPT =
  'Inspect the unassigned nodes in this workspace using the `superworker` tool (run `dag --help` / ' +
  '`cycle --help` if needed, then `dag list` and `cycle list`). Review their titles, dependencies, ' +
  'and existing cycles, and propose to the user how to handle each unassigned node — assign into an ' +
  'existing cycle, open a new cycle, or shelve/remove it — and wait for user confirmation before ' +
  'mutating the record.'

/**
 * Open a consult session to classify unassigned nodes in the named workspace.
 */
export function openUnassignedSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
): Promise<SessionOpenOutcome> {
  return openConsult(ctx, sessionId, workspaceRoot, UNASSIGNED_PROMPT)
}
