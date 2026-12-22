/**
 * The host half's session-opening doors: the engine's executor seam ({@link executorOf}) and the
 * consult doors the panel opens. The DSH open they drive — the session that works a node,
 * minted, holding its first instruction, noted — is owned by the harness adapter's DSH
 * implementation (`dsh-adapter.ts`), the platform-agnostic open contract's implementation
 * (`harness-adapter.ts`); this seam and the relay's tracked seam both hang on it, so
 * every entry this half has opens through the one road. This file spells the seams and the
 * consult doors; the node open's own order — the session-side probe, the launch prompt read, the
 * queued mint+attach+instruction stretch and the note — lives beside the adapter's open.
 *
 * The consult sessions the panel opens are sibling opens in this file ({@link
 * openConsultSession}, {@link openRouteSession}, {@link openConductSession}, {@link
 * openUnassignedSession}, {@link openInitSession}): the sides they share with the node open are
 * spelled once in the adapter module — the session-side probe ({@link sessionSideOf}), the standing preset
 * ({@link presetSideOf}), and the queued mint+attach+instruction stretch ({@link
 * openSessionSides}, with the caller's differences hung on two hooks) — and they drop the
 * record-facing halves (no launch prompt to read, no note to write), because a workspace
 * with only the old record directory and one with nothing on its stage have neither to offer. The
 * migration consult's sentence is the engine's ({@link CONSULT_PROMPT}), and so is the unassigned
 * corner's ({@link UNASSIGNED_PROMPT}); the standing corner's two
 * doors open on bare skill invocations, spelled beside their openers.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { CONSULT_PROMPT, UNASSIGNED_PROMPT, type Executor } from 'superworker-core'
import { dshAdapterOf, inLine, mintSessionId, openFailure, openSessionSides, presetSideOf, sessionSideOf } from './dsh-adapter.ts'
import type { SessionOpenOutcome } from './dsh-adapter.ts'
import { messageOf, modelSelectionOf, rootArgumentOf, workspaceRootOf } from './seams.ts'

/** The node open and its options are the DSH adapter's own; re-exported here for the callers that read them off this module. */
export { openNodeSession } from './dsh-adapter.ts'
export type { SessionOpenOptions, SessionOpenOutcome } from './dsh-adapter.ts'

/**
 * The engine's executor seam for one dispatch: the DSH adapter hung on the engine.
 *
 * The engine hands the request over after its own gates and preparation; the adapter's open
 * reads the prompt it landed and creates the session. A refusal throws — the engine then writes no
 * claim and hands the reason back as the dispatch's own refusal detail. A caller that wants to
 * watch the sessions this seam opens hands `onOpened` in; the open calls it the moment a session
 * is minted.
 *
 * The promise ends when the session is out — minted, holding its first instruction, noted — and
 * not one step further: the round's course is the worker's ticket and the line's close, so this
 * seam has no answer about it to give.
 */
export function executorOf(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  onOpened?: (session: string, cycle: string) => void,
): Executor {
  const adapter = dshAdapterOf(ctx, sessionId, workspaceRoot, onOpened)
  return { dispatch: (request) => adapter.open(request) }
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
   * calling session's workspace and opening a session on a tree nobody named. */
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

  /* The session identity is the adapter module's one mint ({@link mintSessionId}), shared with the two opens there. */
  const opened = mintSessionId()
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
 * The workshop initialization door's word: the same bare invocation, named for the scene it serves
 * — a workspace with no record directory yet. The route skill's own cold start is the
 * initialization: it runs `init` on the workspace first and asks its planning questions after, so
 * this door carries no sentence of its own — one composed here would be a second place that spells
 * what initialization is for.
 */
const INIT_PROMPT = '/sw-route'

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
 * Open a consult session to classify unassigned nodes in the named workspace: the engine's fixed
 * unassigned sentence ({@link UNASSIGNED_PROMPT}) goes in as the session's first instruction, the
 * same road as the migration consult — the sentence is the engine's, and this half carries no copy
 * of it.
 */
export function openUnassignedSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
): Promise<SessionOpenOutcome> {
  return openConsult(ctx, sessionId, workspaceRoot, UNASSIGNED_PROMPT)
}

/**
 * Open the workshop initialization door: one session of this host's own, at the named workspace,
 * whose first instruction sends the route skill in — the skill's own cold-start conversation runs
 * `init` on a workspace with no record, which is the whole initialization. No host workspace is
 * created and nothing is written into `.superworker/` here: the records are born inside the
 * session, the way every other door leaves them.
 */
export function openInitSession(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
): Promise<SessionOpenOutcome> {
  return openConsult(ctx, sessionId, workspaceRoot, INIT_PROMPT)
}
