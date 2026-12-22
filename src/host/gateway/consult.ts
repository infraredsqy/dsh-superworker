/**
 * The gateway's session-opening doors: the node open, the line advance and the
 * node retry — the three dispatch-relay doors — and the five consult doors the
 * panel's notices and corners link to.
 *
 * The panel only opens the door — what the session is asked to do is the
 * engine's sentence or the skill's own opening conversation, spelled elsewhere,
 * so this family carries no reading of the record and judges nothing. The
 * opens share the node open's sides (agent registry, standing preset,
 * workspace attach, tool arm) and answer their own refusals as codes, the way
 * every open here does.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { openConsultSession, openConductSession, openInitSession, openRouteSession, openUnassignedSession, type SessionOpenOutcome } from '../executor.ts'
import { advanceCycle, dispatchCell, retryNode } from '../relay.ts'
import { rootAt, resolvedRootOf } from './roots.ts'
import type { GatewayCore } from './core.ts'

/**
 * The session-opening doors of one gateway instance, as one object of methods:
 * the shell class delegates each endpoint here, so an open's change lands in
 * this file and not in the assembly.
 */
export function consultDoors(core: GatewayCore): {
  openNodeSession(sessionId: SessionId, workspaceRoot: string, cycle: string, node: string): Promise<SessionOpenOutcome>
  advanceCycle(sessionId: SessionId, workspaceRoot: string, cycle: string): Promise<SessionOpenOutcome>
  retryNode(sessionId: SessionId, workspaceRoot: string, cycle: string, node: string): Promise<SessionOpenOutcome>
  consultMigration(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome>
  consultRoute(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome>
  consultConduct(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome>
  consultUnassigned(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome>
  consultInit(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome>
} {
  return {
    /**
     * Dispatch, natively, the cell of one line: the engine lands the plan's launch prompt (when it
     * is not already on disk), this host opens the session through its own opener, and the `started`
     * claim lands with the dispatch — the same marks, in the same order, whatever pressed it. The
     * panel's button and the automatic relay both walk this one path (`relay.ts`), so a cell opened
     * by hand is as real to the plan as one the relay opened, and a second call for the same cell
     * answers instead of opening a second session.
     *
     * The workspace-touching steps (create, note) run one at a time per workspace — two opens on one
     * workspace never race their sessions or their notes — and dispatches process-wide run one at a
     * time. A host without its session side is refused up front, with the missing piece named; a
     * dispatch the engine refuses carries its reason verbatim as the `dispatch-refused` detail.
     *
     * This is a session-opening door: the root the caller named is the one it opens at, and the
     * boundary check is the only thing added in front of it.
     */
    async openNodeSession(sessionId, workspaceRoot, cycle, node) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedRootOf)
      if (typeof root !== 'string') return root
      const outcome = await dispatchCell(core.ctx, sessionId, root, cycle, node)
      /* A dispatch lands the claim and the session note: the panel that pressed the button sees its own
         dispatch on the next frame instead of on the next page flip. */
      core.pump.stir(root)
      return outcome
    },

    /**
     * Carry one named line forward: the engine re-plans and lands the legs it can, on the relay's
     * own serial chain — the same road the automatic trigger walks, so a hand-pressed advance
     * cannot interleave with one a turn-end notice is carrying. A parked line answers with no
     * session named; the refusals are the dispatch's own failure codes.
     *
     * This is a session-opening door too: the root the caller named is the one it advances at, and
     * the boundary check is the only thing added in front of it.
     */
    async advanceCycle(sessionId, workspaceRoot, cycle) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedRootOf)
      if (typeof root !== 'string') return root
      const outcome = await advanceCycle(core.ctx, sessionId, root, cycle)
      /* An advance lands claims and sessions: stir, the way the node open does, so the panel sees
         its own advance on the next frame instead of on the next page flip. */
      core.pump.stir(root)
      return outcome
    },

    /**
     * Retry one faulted cell: the engine's own retry clears the stranded ticket and claim, then the
     * dispatch opens the round again — the node open's own road after that same first step. The
     * marks are the node open's, so the stir is too.
     */
    async retryNode(sessionId, workspaceRoot, cycle, node) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedRootOf)
      if (typeof root !== 'string') return root
      const outcome = await retryNode(core.ctx, sessionId, root, cycle, node)
      core.pump.stir(root)
      return outcome
    },

    /**
     * Open the consult session the panel's legacy notice links to: one session of this host's own,
     * at the named workspace, whose first instruction is the engine's fixed consult sentence. The
     * panel only opens the door — what the session is asked to do is the engine's sentence, spelled
     * in one place there so this half never carries a second copy of it.
     *
     * These doors narrow only: the open resolves the root itself (`executor.ts`), and a value that
     * is not there at all passes on as it arrived to answer there.
     */
    async consultMigration(sessionId, workspaceRoot) {
      return narrowOnly(core, sessionId, workspaceRoot, (ctx, id, root) => openConsultSession(ctx, id, root))
    },

    /**
     * Open the overview's standing corner's route door: one session of this host's own, at the
     * named workspace, whose first instruction is the bare skill invocation the door is named for.
     * The open is the migration consult's own road with another sentence: same probes, same
     * refusals, same silence when it lands.
     */
    async consultRoute(sessionId, workspaceRoot) {
      return narrowOnly(core, sessionId, workspaceRoot, (ctx, id, root) => openRouteSession(ctx, id, root))
    },

    /** The standing corner's conduct door, the line's own door: the bare `/sw-conduct` as the first instruction. */
    async consultConduct(sessionId, workspaceRoot) {
      return narrowOnly(core, sessionId, workspaceRoot, (ctx, id, root) => openConductSession(ctx, id, root))
    },

    /** Open a consult session to classify unassigned nodes in the named workspace: the engine's fixed unassigned sentence goes in first. */
    async consultUnassigned(sessionId, workspaceRoot) {
      return narrowOnly(core, sessionId, workspaceRoot, (ctx, id, root) => openUnassignedSession(ctx, id, root))
    },

    /**
     * Open the workshop initialization door, for a workspace with no record directory yet: the
     * route skill's own cold-start conversation runs `init` there — no host workspace is created
     * and the records are born inside the session. The consult road's own silence when it lands.
     */
    async consultInit(sessionId, workspaceRoot) {
      return narrowOnly(core, sessionId, workspaceRoot, (ctx, id, root) => openInitSession(ctx, id, root))
    },
  }
}

/**
 * The consult doors' one spelling: narrow the root argument at the boundary in the writes' channel,
 * and hand the open the argument as it arrived — the open is the resolve half of these doors. A
 * refused one answers the refusal and no session is minted.
 */
async function narrowOnly(
  core: GatewayCore,
  sessionId: SessionId,
  workspaceRoot: string,
  open: (ctx: Context, sessionId: SessionId, workspaceRoot: string) => Promise<SessionOpenOutcome>,
): Promise<SessionOpenOutcome> {
  return rootAt(core.ctx, sessionId, workspaceRoot, 'code', (ctx, id) => open(ctx, id, workspaceRoot))
}
