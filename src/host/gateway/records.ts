/**
 * The gateway's record doors: the reads and writes that answer from the five
 * records — the instruction account, the spark pool, the plugin-event slots,
 * the session side, and the whole reading the panel's panes draw from.
 *
 * The reads land on the record-bearing tree (the same record the context
 * injection reads); the writes are the engine's own words, forwarded verbatim
 * through the shared landing pipeline, with the pool lock and the refusal
 * vocabulary the words layer owns. The root is narrowed once at the boundary
 * for every door here.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
/* The plugin-events primitives arrive aliased: the doors below carry the same names, and an aliased
 * import keeps the module's one spelling from shadowing itself at the call sites. */
import {
  dismissPluginEvent as dismissPluginEventOf,
  readPluginEvents as readPluginEventsOf,
} from 'superworker-core'
import type { PluginEventRecord } from 'superworker-core'
import {
  instructionAddLine,
  instructionArchiveLine,
  instructionRemoveLine,
  instructionReviveLine,
} from '../instruction-lines.ts'
import { readInstructionScopes } from '../instruction-scopes.ts'
import type { SuperworkerReadOptions, SuperworkerReading } from '../contract.ts'
import type { SuperworkerSessionsReading } from '../sessions.ts'
import { readPoolWeights } from '../pool-weights.ts'
import { NEVER_ABORT, readReading } from '../records.ts'
import { aliveAgentIds, recordRootOf, workspaceFilesPortOf } from '../seams.ts'
import { readSessionSide } from '../sessions.ts'
import { sparkAddLine, sparkDoneLine, sparkDropLine } from '../spark-lines.ts'
import { writeLine } from './landing.ts'
import { rootAt, resolvedRootOf } from './roots.ts'
import type { GatewayCore } from './core.ts'
import type { RecordOutcome } from '../failure.ts'
import type { InstructionScope } from '../instruction-scopes.generated.ts'

/**
 * The record doors of one gateway instance, as one object of methods: the shell
 * class delegates each endpoint here, so an endpoint change lands in this file
 * and not in the assembly.
 */
export function recordsDoors(core: GatewayCore): {
  read(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerReading>
  addInstruction(sessionId: SessionId, workspaceRoot: string, text: string, scope: InstructionScope, cycle: string): Promise<RecordOutcome>
  archiveInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome>
  reviveInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome>
  removeInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome>
  addSpark(sessionId: SessionId, workspaceRoot: string, title: string, note: string): Promise<RecordOutcome>
  dropSpark(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome>
  doneSpark(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome>
  readPluginEvents(sessionId: SessionId, workspaceRoot: string): Promise<readonly PluginEventRecord[]>
  dismissPluginEvent(sessionId: SessionId, workspaceRoot: string, cycle: string, plugin: string): Promise<RecordOutcome>
  readSessions(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerSessionsReading>
} {
  return {
    /**
     * Read the five records of the named workspace.
     *
     * The root is narrowed once at the boundary ({@link rootArgumentOf}: a non-string,
     * non-absent argument is refused before any read), and the reading lands on the
     * record-bearing tree ({@link recordRootOf}) — the same root the context injection reads, so
     * a worktree session's panel and its injected listing are one record.
     * @param sessionId - Session identity; the workspace file gateway resolves paths by it.
     * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
     */
    async read(sessionId, workspaceRoot, options) {
      const signal = options?.signal ?? NEVER_ABORT
      const root = recordRootOf(await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf))
      /* The two plugin declarations the reading leans on — the pool's weight table and the instruction
       * account's scope vocabulary — are read off the same shipped plugins folder before the records:
       * neither is one of the five records, and both cost a cached lookup after the first frame. */
      const scope = { sessionId, workspaceRoot: root }
      return readReading(
        workspaceFilesPortOf(core.ctx),
        scope,
        signal,
        await readPoolWeights(core.weightsFolder),
        await readInstructionScopes(core.weightsFolder),
      )
    },

    /**
     * Record an instruction: the user's words are copied verbatim, with the scope named.
     *
     * The line is this side's to spell (`instructionAddLine`): the plugin that owns the
     * `instruction` surface ships with this package and imports nothing from the engine, so the
     * scope vocabulary and the four panel-to-line translations live in `instruction-lines.ts` next
     * to this path. This side forwards the words and reports the words layer's own code; the
     * plugin's `--scope` choices are still the authority on the vocabulary. The write lands on the
     * record-bearing tree ({@link recordRootOf}) via the shared landing pipeline.
     */
    async addInstruction(sessionId, workspaceRoot, text, scope, cycle) {
      const line = instructionAddLine({ text, scope, cycle }, await readInstructionScopes(core.weightsFolder))
      if (!line.ok) {
        return { ok: false, code: line.code, ...(line.detail.length > 0 ? { detail: line.detail } : {}) }
      }
      return writeLine(core, sessionId, workspaceRoot, line.argv, recordRootOf)
    },

    /** Archive an instruction: move it from the active pile in the records into the archive, leaving the sentence itself in place. */
    async archiveInstruction(sessionId, workspaceRoot, id) {
      return writeLine(core, sessionId, workspaceRoot, instructionArchiveLine(id), recordRootOf)
    },

    /** Move an archived instruction back into the active pile. */
    async reviveInstruction(sessionId, workspaceRoot, id) {
      return writeLine(core, sessionId, workspaceRoot, instructionReviveLine(id), recordRootOf)
    },

    /** Remove an instruction together with its sentence from the records; this cannot be undone. */
    async removeInstruction(sessionId, workspaceRoot, id) {
      return writeLine(core, sessionId, workspaceRoot, instructionRemoveLine(id), recordRootOf)
    },

    /**
     * Park one idea in the spark pool: the user's words verbatim, with the optional note.
     *
     * The pool is the spark plugin's own record, and the write path is the plugin's own: this side
     * composes the word line (`sparkAddLine`) and the words layer answers it in this process — the
     * plugin's command surface takes its own pool lock around the read → change → write, refuses an
     * empty title itself, and prints its own line back. Nothing here assembles JSON or touches
     * `.superworker/sparks.json` directly; a pool write that bypassed that lock could overwrite a
     * write another process just landed. The title is settled on the spot: a blank one has nothing
     * to park, and the refusal never reaches the pool. The note rides only when one was written —
     * the plugin stores an empty note for a line that carries no flag, so omitting the flag is the
     * same landing with one less cell.
     */
    async addSpark(sessionId, workspaceRoot, title, note) {
      const said = typeof title === 'string' ? title : ''
      if (said.trim().length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'title' }
      return writeLine(core, sessionId, workspaceRoot, sparkAddLine({ title: said, note: typeof note === 'string' ? note : '' }), recordRootOf)
    },

    /**
     * Set one parked idea aside: the open spark the id names becomes `dropped`.
     *
     * The same road as `addSpark`: the plugin's own verb, under the pool's own lock, and its own
     * refusals — an unknown id and a spark that was already promoted or dropped are the pool's
     * sentences, carried back verbatim as `tool-refused` details. A second drop is a refusal, never
     * a second write: the pool does not reopen.
     */
    async dropSpark(sessionId, workspaceRoot, id) {
      if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'id' }
      return writeLine(core, sessionId, workspaceRoot, sparkDropLine(id), recordRootOf)
    },

    /**
     * Mark one parked idea finished outside the pipeline: it stops waiting to become graph work,
     * recorded as `done` with no association. Refusals are the pool's own, the same road as
     * `dropSpark`.
     */
    async doneSpark(sessionId, workspaceRoot, id) {
      if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'id' }
      return writeLine(core, sessionId, workspaceRoot, sparkDoneLine(id), recordRootOf)
    },

    /**
     * Read every plugin degradation event this workspace holds: the per-(cycle, plugin) slots the
     * engine lands when an inserted node's routed host answered no preflight, read verbatim off the
     * engine's own primitive — the store's shape, its sorting and its skipping of unreadable slots
     * are that layer's answers, and this door wraps none of them. The read lands on the
     * record-bearing tree, the same tree the five records read.
     */
    async readPluginEvents(sessionId, workspaceRoot) {
      return readPluginEventsOf(recordRootOf(await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf)))
    },

    /**
     * Wash out one (cycle, plugin) degradation slot: the explicit dismiss the engine's own primitive
     * takes, idempotent by its own reading — a slot that is not there is already the answer, and the
     * call lands nothing. The write stays at the record-bearing tree ({@link recordRootOf}), where
     * the slots live, and a landed one stirs the pump so the panel watching sees the wash now.
     *
     * The slot's name is the pair of ids it sits under, so a blank one names nothing and is refused
     * before any root is resolved, the way the spark verbs refuse a blank id.
     */
    async dismissPluginEvent(sessionId, workspaceRoot, cycle, plugin) {
      if (typeof cycle !== 'string' || cycle.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'cycle' }
      if (typeof plugin !== 'string' || plugin.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'plugin' }
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedRootOf)
      if (typeof root !== 'string') return root
      const tree = recordRootOf(root)
      await dismissPluginEventOf(tree, cycle, plugin)
      core.pump.stir(tree)
      return { ok: true, text: '' }
    },

    /**
     * Bring back the session side of the named workspace's layer, verbatim: the per-node note
     * files, the dispatch claims on disk (`started` markers under the launch cells), and which
     * sessions have a live agent in this host right now. Session identity lives on this machine's
     * own notes, and a session exists only on the machine that opened it. This only moves the
     * data — which cell is stranded (claim on disk, session gone) is the model layer's call.
     *
     * This door is not one of the panel's record doors — the notes are read where the caller
     * names, per this node's own boundary.
     */
    async readSessions(sessionId, workspaceRoot, options) {
      const root = await rootAt(core.ctx, sessionId, workspaceRoot, 'throw', resolvedRootOf)
      const scope = { sessionId, workspaceRoot: root }
      const signal = options?.signal ?? NEVER_ABORT
      return readSessionSide(workspaceFilesPortOf(core.ctx), scope, signal, () => aliveAgentIds(core.ctx))
    },
  }
}
