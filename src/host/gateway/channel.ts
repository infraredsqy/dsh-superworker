/**
 * The gateway's channel: the whole reading of a workspace, pushed whenever it
 * changes — the panel's one stream, never polled.
 *
 * The first frame goes out at once (a panel that just opened has nothing), then one per change,
 * coalesced by the pump (`pump.ts`): the record directory watched on this host, the session
 * notices, and this half's own writes. A read that fails rides its refusal on a frame, and the
 * stream stays open — a channel that dies on one bad read is a panel that stops updating. The
 * stream ends when the browser stops reading it: the cancellation is the carrier's own, handed to
 * the one parameter the gateway appends.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SuperworkerFrame } from '../contract.ts'
import { stampOf } from '../pump.ts'
import { readPoolWeights } from '../pool-weights.ts'
import { readReading } from '../records.ts'
import { aliveAgentIds, recordRootOf, workspaceFilesPortOf } from '../seams.ts'
import { readInstructionScopes } from '../instruction-scopes.ts'
import { readSessionSide } from '../sessions.ts'
import { rootAt, resolvedRootOf } from './roots.ts'
import type { GatewayCore } from './core.ts'

/**
 * The channel doors of one gateway instance: the shell class delegates the
 * stream endpoint here, so the pump's stirring shapes live beside the frames
 * they assemble.
 */
export function channelDoors(core: GatewayCore): {
  watch(sessionId: SessionId, workspaceRoot: string, signal: AbortSignal): AsyncIterable<SuperworkerFrame>
} {
  return {
    /**
     * The panel's one channel: the whole reading of this workspace, pushed whenever it changes.
     * This is what every pane draws from — the five records and the session side read at one moment
     * and sent as one frame ({@link SuperworkerFrame}).
     *
     * The root is narrowed once at the boundary ({@link rootArgumentOf}: a non-string, non-absent
     * argument is refused before the channel exists). One stream, two trees when they differ: the
     * frame's records half (the instruction column among them) reads the record-bearing tree
     * ({@link recordRootOf}) — the same record the context injection reads — while the session side
     * reads the root the caller resolved, where the dispatch writes its claims and notes; the pump
     * follows each tree under its own key, so a words write at the record tree and a dispatch's stir
     * at the session root both wake this channel.
     * @param sessionId - Session identity; the workspace file gateway resolves paths by it.
     * @param workspaceRoot - The workspace root to read, absolute; an empty string means this session's own root.
     * @param signal - The stream's cancellation; ending the iteration releases the workspace.
     */
    async *watch(sessionId, workspaceRoot, signal) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf)
      const records = recordRootOf(root)
      /* One tree, one key — the shape every plain session takes. The split below is only for the
         worktree case, where the two halves really live apart. */
      if (records === root) {
        yield* core.pump.follow(root, (mine) => frameOf(core, sessionId, root, mine), signal)
        return
      }
      yield* followSplitKeys(core, sessionId, root, records, signal)
    },
  }
}

/**
 * The split-key follow: the two halves of the frame live on two trees, and each tree carries its
 * own wake — the dispatch's stir and its claims at the caller's root, a words write and the
 * records at the record-bearing tree. Two followers, one stream: whichever key wakes first hands
 * over its frame, a frame the other key just carried is not sent twice (the pump's own stamp
 * judges), and ending the iteration or the cancellation releases both roots.
 */
async function* followSplitKeys(core: GatewayCore, sessionId: SessionId, root: string, records: string, signal: AbortSignal): AsyncIterable<SuperworkerFrame> {
  type Step = { readonly iterator: AsyncIterator<SuperworkerFrame>; readonly step: IteratorResult<SuperworkerFrame> }
  /* One pending read per follower; a step that lands arms its follower again. A rejection is
     folded into an ended step, so the race below can never sit on a promise nobody handles. */
  const arm = (iterator: AsyncIterator<SuperworkerFrame>): Promise<Step> => iterator.next().then(
    (step): Step => ({ iterator, step }),
    (): Step => ({ iterator, step: { done: true, value: undefined } }),
  )
  const read = (mine: AbortSignal): Promise<SuperworkerFrame> => frameOf(core, sessionId, root, mine)
  const followers = [root, records].map((key) => core.pump.follow(key, read, signal))
  const iterators = followers.map((stream) => stream[Symbol.asyncIterator]())
  const armed = new Map(iterators.map((iterator) => [iterator, arm(iterator)]))
  try {
    let previous: string | undefined
    while (!signal.aborted && armed.size > 0) {
      const { iterator, step } = await Promise.race([...armed.values()])
      armed.delete(iterator)
      if (step.done) continue
      const stamp = stampOf(step.value)
      if (stamp !== previous) {
        previous = stamp
        yield step.value
      }
      armed.set(iterator, arm(iterator))
    }
  } finally {
    /* Every follower is taken back, not just the ones still armed: the one whose frame the race
       consumed is suspended at its own yield, holding its root, and nobody will ask it again —
       an ending stream or a cancellation must reach it too, or the pump's watcher outlives the
       channel and keeps the host alive after it. */
    for (const iterator of iterators) {
      void iterator.return?.()?.then(() => undefined, () => undefined)
    }
  }
}

/**
 * One frame: the two halves read together, at one moment, each off its own root.
 * @param workspaceRoot - The root the stream resolved from the caller's argument, and the one the
 * frame names: the session side (notes, claims, tickets) reads here — where the dispatch writes
 * them — while the records half reads the record-bearing tree ({@link recordRootOf}), the same
 * record the context injection reads. On a plain workspace the two roots are one string.
 * @param signal - The read's cancellation.
 */
async function frameOf(core: GatewayCore, sessionId: SessionId, workspaceRoot: string, signal: AbortSignal): Promise<SuperworkerFrame> {
  const scope = { sessionId, workspaceRoot }
  const recordScope = { sessionId, workspaceRoot: recordRootOf(workspaceRoot) }
  /* The weight table first, then the records weighed by it: it is not one of the five records, but
   * the frame that carries the issues has to carry the table they are weighed by. The read is a
   * module load off the shipped plugin folder — after the first frame it costs a cached lookup — and
   * it never touches the workspace's own files. The scope vocabulary rides the same folder and the
   * same terms: the reading it filters is the one this frame carries. */
  const poolWeights = await readPoolWeights(core.weightsFolder)
  const instructionScopes = await readInstructionScopes(core.weightsFolder)
  const port = workspaceFilesPortOf(core.ctx)
  const [reading, sessions] = await Promise.all([
    readReading(port, recordScope, signal, poolWeights, instructionScopes),
    readSessionSide(port, scope, signal, () => aliveAgentIds(core.ctx)),
  ])
  /* The frame's roster is sampled here — after the whole reading, records and session side alike,
   * has landed. The assembly asks after its own three reads, which can land while `readReading` is
   * still out; that moment is `readSessions`' own, and its endpoint carries it. A frame that
   * carried the assembly's sample would let agents starting or stopping inside that window reach
   * the panel under a sampling moment the frame never stood for, so this path overwrites the slot
   * with one taken now. */
  return { workspaceRoot, at: Date.now(), reading, sessions: { ...sessions, alive: aliveAgentIds(core.ctx) } }
}
