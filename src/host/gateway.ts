/**
 * The host half's remote surface: every reading the panel wants and every
 * write leaves this layer through here.
 *
 * Endpoint markers are applied as function calls in the constructor rather
 * than decorator syntax: this source must load directly under Node
 * (`node --test` reads `.ts` that way) and type stripping does not accept
 * `@Remote(...)`.
 */
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
/* The declaration merges for the three services live on each package entry; importing only the `…/types` subpath misses that part. */
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { bindTypertRemote, Remote } from '@deepseek-ai/dsh-typert-protocol'
import type { TypertGatewayBinding } from '@deepseek-ai/dsh-typert-protocol'
/* The plugin-events primitives arrive aliased: the doors below carry the same names, and an aliased
 * import keeps the module's one spelling from shadowing itself at the call sites. */
import {
  dismissPluginEvent as dismissPluginEventOf,
  effectiveGlobalStarterFields,
  readPluginEvents as readPluginEventsOf,
  readRoster as readRosterOf,
  removeRosterEntry as removeRosterEntryOf,
  ROSTER_MAX_ENTRIES,
  ROSTER_MAX_WIDTH,
  setRosterEntry as setRosterEntryOf,
  setRosterPolicy as setRosterPolicyOf,
  STARTER_PRESETS,
  starterPresetStanding,
} from 'superworker-core'
import type { HostModel, PluginEventRecord, RosterEntry } from 'superworker-core'
import {
  instructionAddLine,
  instructionArchiveLine,
  instructionRemoveLine,
  instructionReviveLine,
} from './instruction-lines.ts'
import { readInstructionScopes } from './instruction-scopes.ts'
import type { SuperworkerFrame, SuperworkerReading, SuperworkerReadOptions, SuperworkerRecords } from './contract.ts'
import { openConsultSession, openConductSession, openRouteSession, openUnassignedSession, type SessionOpenOutcome } from './executor.ts'
import type { RecordFailure, RecordOutcome, RecordRefusalCode } from './failure.ts'
import { RecordsPump, stampOf } from './pump.ts'
import { readPoolWeights, type PoolWeightsFolder } from './pool-weights.ts'
import { declaredKnobs, parseConfigList, withDeclaredKnobs, type SuperworkerConfigReading } from './project-config.ts'
import { dispatchCell } from './relay.ts'
import { NEVER_ABORT, readReading } from './records.ts'
import { aliveAgentIds, recordRootOf, rootArgumentOf, weightsFolderOf, workspaceRootOf, workspaceRootOrNoneOf, type RootArgument } from './seams.ts'
import { modelRoutesOf } from './model-catalog.ts'
import { hostsProbe } from './hosts-probe.ts'
import { disabledPluginsOf } from './settings-readers.ts'
import { readSessionSide, type SuperworkerSessionsReading } from './sessions.ts'
import { sparkAddLine, sparkDoneLine, sparkDropLine } from './spark-lines.ts'
import { backfillProjectFieldsLines, backfillProjectPresetLines, configWriteTouchesCode, runWords, starterPresetNamed } from './write.ts'

/**
 * The word a panel scope is forwarded as: the vocabulary belongs to the instruction plugin
 * (`VALID_SCOPES`, read at the call through `instruction-scopes.ts`), and this side spells no list of
 * its own — a word the plugin adds is legal here the moment the plugin declares it.
 *
 * The **type** face is not hand-written either: it is generated from that same constant
 * (`instruction-scopes.generated.ts`, by `tools/gen-instruction-scope-types.mjs`, regenerated with
 * `npm run types`), so a misspelt scope is a compile error at the call site while the run-time
 * vocabulary still decides what a write may carry. One home, two readers.
 */
export type { InstructionScope } from './instruction-scopes.generated.ts'
import type { InstructionScope } from './instruction-scopes.generated.ts'


/** Endpoint table: each method listed here gets an endpoint of the same name; a method on the class missing from this table fails construction on the spot. */
const REMOTE_METHODS: readonly string[] = [
  'read',
  'addInstruction',
  'archiveInstruction',
  'reviveInstruction',
  'removeInstruction',
  'addSpark',
  'dropSpark',
  'doneSpark',
  'readConfig',
  'setConfig',
  'unsetConfig',
  'readLineConfig',
  'setLineConfig',
  'unsetLineConfig',
  'readNodeConfig',
  'setNodeConfig',
  'unsetNodeConfig',
  'readGlobalConfig',
  'setGlobalConfig',
  'unsetGlobalConfig',
  'applyGlobalPreset',
  'resetGlobalConfig',
  'readRoster',
  'readRosterModels',
  'setRosterEntry',
  'removeRosterEntry',
  'setRosterPolicy',
  'backfillProjectPreset',
  'readPluginEvents',
  'dismissPluginEvent',
  'readSessions',
  'openNodeSession',
  'consultMigration',
  'consultRoute',
  'consultConduct',
  'consultUnassigned',
  'watch',
]

/**
 * The endpoints that answer as one stream of items rather than one value: the
 * panel's own channel. Every other endpoint is a plain call.
 */
const STREAM_METHODS: ReadonlySet<string> = new Set(['watch'])

/**
 * The refusal a write or an open answers with: the boundary's one code — settled once by
 * `rootArgumentOf` in `seams.ts`, which both this boundary and the consult open ask — the offending
 * value as the detail, and nothing performed: no record moved, no session minted.
 */
function rootArgumentRefusal(detail: string): RecordFailure {
  return { ok: false, code: 'root-not-string', detail }
}

/**
 * The error a read answers with when its root argument is refused: reads throw on an unusable
 * read (`readReading` rethrows real errors the same way), and the code rides on the error so a
 * caller — and a log reader — can tell this refusal from any other.
 */
function rootArgumentRefusedError(detail: string): Error & { readonly code: RecordRefusalCode } {
  const error = new Error(
    `the workspace root this call was handed is ${detail}: not a string, so the boundary refused it before any record was read`,
  ) as Error & { code: RecordRefusalCode }
  error.code = 'root-not-string'
  return error
}

/**
 * The channel a door declares for a refused root argument: the reads answer by throwing (the
 * channel a real read failure rides), the writes and opens by returning the refusal.
 */
type RootArgumentChannel = 'throw' | 'code'

/**
 * The boundary narrowing with its channel, spelled once for every door: the argument is narrowed by
 * the seam's one verdict ({@link rootArgumentOf}), and a refused one is answered in the channel the
 * door declared — the reads' thrown error, or the writes' and opens' refusal. What passes rides on
 * unchanged: a string verbatim (empty included), a value that is not there at all as it arrived, so
 * each door keeps its own reading of `''` and of absence.
 */
function rootArgumentGate(workspaceRoot: unknown, channel: 'throw'): RootArgument
function rootArgumentGate(workspaceRoot: unknown, channel: 'code'): RootArgument | RecordFailure
function rootArgumentGate(workspaceRoot: unknown, channel: RootArgumentChannel): RootArgument | RecordFailure {
  const argument = rootArgumentOf(workspaceRoot)
  if (argument.verdict !== 'refused') return argument
  if (channel === 'throw') throw rootArgumentRefusedError(argument.detail)
  return rootArgumentRefusal(argument.detail)
}

/**
 * Attach an endpoint marker to a method on an instance.
 *
 * A standard decorator hands the marker to a construction-phase initializer
 * callback; here that callback is invoked directly with `this` set to the
 * instance, so the marker lands in the same spot on its prototype — the
 * gateway's marker-reading path cannot tell the two apart.
 */
function markRemote(instance: object, method: string, endpoint: string): void {
  const implementation: unknown = Reflect.get(instance, method)
  /**
   * Attach the marker the gateway reads, in the shape the protocol's types allow: a plain name for a
   * call that answers one value, the options form for a stream (the name and `mode: 'stream'` are the
   * two things a stream endpoint adds).
   */
  const decorate = (STREAM_METHODS.has(method)
    ? Remote({ name: endpoint, mode: 'stream' as const })
    : Remote(endpoint)) as unknown as (fn: unknown, context: unknown) => void
  decorate(implementation, {
    kind: 'method',
    name: method,
    private: false,
    static: false,
    addInitializer: (callback: (this: object) => void) => { callback.call(instance) },
  })
}

/**
 * The face the host half shows the browser half.
 *
 * It does not extend cordis's `Service`: all this class needs is to attach its
 * own name and endpoint markers to itself, which `bindTypertRemote` already
 * covers; one less base class, and the minimal test context can still install
 * it.
 */
export class SuperworkerRecordsGateway implements SuperworkerRecords {
  /** The binding the gateway recognizes endpoints by; its name must match the key given to `ctx.provide`. */
  readonly typertRemote: TypertGatewayBinding<this>
  /** How this half reaches the host context — same name as the `Service` base class field, and the gateway reads from here too. */
  readonly ctx: Context
  /** The one channel the panel watches: the reading pushed when the records change, never polled. */
  readonly #pump: RecordsPump
  /**
   * Where this package's shipped plugin declarations are read from — the pool's weight table and the
   * instruction account's scope vocabulary both live in that folder; `undefined` is the folder this
   * package ships.
   */
  readonly #weightsFolder: PoolWeightsFolder
  /** The line's resolved settings, read at call time for disabled plugins. */
  readonly #config: unknown
  /**
   * The one entry the skills provider hands this boundary: a landed settings write that names
   * `code` goes through it, and the catalog follows the flip without a restart. `undefined` keeps
   * the boundary silent — a gateway built without the hook (a test, a host whose skills step is
   * absent) stays silent.
   */
  readonly #afterConfigWrite: ((argv: readonly string[]) => void) | undefined

  /**
   * @param serviceKey - The service key, i.e. the remote namespace; normally omitted.
   * @param config - The line's resolved settings, when mounted by the host.
   * @param afterConfigWrite - The skills provider's config-write entry (`apply` wires it); whether a landed line touched `code` is the shared check's call.
   */
  constructor(ctx: Context, serviceKey = 'superworker', config?: unknown, afterConfigWrite?: (argv: readonly string[]) => void) {
    this.ctx = ctx
    this.#config = config
    this.#afterConfigWrite = afterConfigWrite
    /* Where the shipped plugin declarations are read from: the folder this package ships, unless this
     * host names another one (`weightsFolderOf` makes that call — this half never spells a `ctx as …`
     * itself). A host that names `null` reads no declaration at all, which is the same reading as a
     * folder with no such plugins in it: no weights, and no scope vocabulary to filter by. */
    this.#weightsFolder = weightsFolderOf(ctx)
    const registered = new Set<string>()
    for (const method of REMOTE_METHODS) {
      markRemote(this, method, method)
      registered.add(method)
    }
    /* Unregistered methods must not fail silently: a callable method on the class (subclasses included) without an endpoint marker would be invisible to the browser half, and nothing would error — turn that from silence into noise by failing construction on the spot. True privates like `#superworker` are not on the prototype, so the scan cannot see them. */
    for (let proto = Object.getPrototypeOf(this); proto !== null && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === 'constructor' || registered.has(name)) continue
        if (typeof Reflect.get(proto, name) !== 'function') continue
        throw new Error(`the endpoint table is missing an entry: method ${name} is on the class but is not in REMOTE_METHODS, so the browser half cannot see it.`)
      }
    }
    this.typertRemote = bindTypertRemote(this, serviceKey)
    this.#pump = new RecordsPump(ctx)
  }

  /**
   * Read the five records of the named workspace.
   *
   * No default values in the parameter list and no trailing comma: the
   * gateway parses parameters from the method source, and either pattern
   * would be judged "unclear signature", disabling the whole endpoint.
   * Omitting the final cancel signal is the same as passing an empty object.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}: a non-string,
   * non-absent argument is refused before any read), and the reading lands on the
   * record-bearing tree ({@link recordRootOf}) — the same root the context injection reads, so
   * a worktree session's panel and its injected listing are one record.
   * @param sessionId - Session identity; the workspace file gateway resolves paths by it.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async read(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerReading> {
    const signal = options?.signal ?? NEVER_ABORT
    const root = recordRootOf(await this.#rootOf(sessionId, workspaceRoot, 'throw'))
    /* The two plugin declarations the reading leans on — the pool's weight table and the instruction
     * account's scope vocabulary — are read off the same shipped plugins folder before the records:
     * neither is one of the five records, and both cost a cached lookup after the first frame. */
    const scope = { sessionId, workspaceRoot: root }
    return readReading(
      this.ctx.workspaceFiles,
      scope,
      signal,
      await readPoolWeights(this.#weightsFolder),
      await readInstructionScopes(this.#weightsFolder),
    )
  }

  /**
   * The panel's one channel: the whole reading of this workspace, pushed whenever it changes.
   *
   * This is what every pane draws from — the five records and the session side read at one moment
   * and sent as one frame ({@link SuperworkerFrame}) — so no part of the panel has to decide when to
   * ask again. The first frame goes out at once (a panel that just opened has nothing), then one per
   * change, coalesced by the pump (`pump.ts`): the record directory watched on this host, the
   * session notices, and this half's own writes. A read that fails rides its refusal on a frame, and
   * the stream stays open — a channel that dies on one bad read is a panel that stops updating.
   *
   * The stream ends when the browser stops reading it: the cancellation is the carrier's own, handed
   * to the one parameter the gateway appends.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}: a non-string, non-absent
   * argument is refused before the channel exists). One stream, two trees when they differ: the
   * frame's records half (the instruction column among them) reads the record-bearing tree
   * ({@link recordRootOf}) — the same record the context injection reads — while the session side
   * reads the root the caller resolved, where the dispatch writes its claims and notes; the pump
   * follows each tree under its own key, so a words write at the record tree and a dispatch's stir
   * at the session root both wake this channel.
   *
   * @param sessionId - Session identity; the workspace file gateway resolves paths by it.
   * @param workspaceRoot - The workspace root to read, absolute; an empty string means this session's own root.
   * @param signal - The stream's cancellation; ending the iteration releases the workspace.
   */
  async *watch(sessionId: SessionId, workspaceRoot: string, signal: AbortSignal): AsyncIterable<SuperworkerFrame> {
    const root = await this.#rootOf(sessionId, workspaceRoot, 'throw')
    const records = recordRootOf(root)
    /* One tree, one key — the shape every plain session takes. The split below is only for the
       worktree case, where the two halves really live apart. */
    if (records === root) {
      yield* this.#pump.follow(root, (mine) => this.#frameOf(sessionId, root, mine), signal)
      return
    }
    yield* this.#followSplitKeys(sessionId, root, records, signal)
  }

  /**
   * The split-key follow: the two halves of the frame live on two trees, and each tree carries its
   * own wake — the dispatch's stir and its claims at the caller's root, a words write and the
   * records at the record-bearing tree. Two followers, one stream: whichever key wakes first hands
   * over its frame, a frame the other key just carried is not sent twice (the pump's own stamp
   * judges), and ending the iteration or the cancellation releases both roots.
   *
   * A true private, like the write path's `#superworker`: the endpoint table's missing-registration
   * scan reads the prototype, and this is no endpoint of its own.
   */
  async *#followSplitKeys(sessionId: SessionId, root: string, records: string, signal: AbortSignal): AsyncIterable<SuperworkerFrame> {
    type Step = { readonly iterator: AsyncIterator<SuperworkerFrame>; readonly step: IteratorResult<SuperworkerFrame> }
    /* One pending read per follower; a step that lands arms its follower again. A rejection is
       folded into an ended step, so the race below can never sit on a promise nobody handles. */
    const arm = (iterator: AsyncIterator<SuperworkerFrame>): Promise<Step> => iterator.next().then(
      (step): Step => ({ iterator, step }),
      (): Step => ({ iterator, step: { done: true, value: undefined } }),
    )
    const read = (mine: AbortSignal): Promise<SuperworkerFrame> => this.#frameOf(sessionId, root, mine)
    const followers = [root, records].map((key) => this.#pump.follow(key, read, signal))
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
   *
   * A true private, like the write path's `#superworker`: the endpoint table's missing-registration
   * scan reads the prototype, and this is no endpoint of its own.
   * @param workspaceRoot - The root the stream resolved from the caller's argument, and the one the
   * frame names: the session side (notes, claims, tickets) reads here — where the dispatch writes
   * them — while the records half reads the record-bearing tree ({@link recordRootOf}), the same
   * record the context injection reads. On a plain workspace the two roots are one string.
   * @param signal - The read's cancellation.
   */
  async #frameOf(sessionId: SessionId, workspaceRoot: string, signal: AbortSignal): Promise<SuperworkerFrame> {
    const scope = { sessionId, workspaceRoot }
    const recordScope = { sessionId, workspaceRoot: recordRootOf(workspaceRoot) }
    /* The weight table first, then the records weighed by it: it is not one of the five records, but
     * the frame that carries the issues has to carry the table they are weighed by. The read is a
     * module load off the shipped plugin folder — after the first frame it costs a cached lookup — and
     * it never touches the workspace's own files. The scope vocabulary rides the same folder and the
     * same terms: the reading it filters is the one this frame carries. */
    const poolWeights = await readPoolWeights(this.#weightsFolder)
    const instructionScopes = await readInstructionScopes(this.#weightsFolder)
    const [reading, sessions] = await Promise.all([
      readReading(this.ctx.workspaceFiles, recordScope, signal, poolWeights, instructionScopes),
      readSessionSide(this.ctx.workspaceFiles, scope, signal, () => aliveAgentIds(this.ctx)),
    ])
    /* The frame's roster is sampled here — after the whole reading, records and session side alike,
     * has landed. The assembly asks after its own three reads, which can land while `readReading` is
     * still out; that moment is `readSessions`' own, and its endpoint carries it. A frame that
     * carried the assembly's sample would let agents starting or stopping inside that window reach
     * the panel under a sampling moment the frame never stood for, so this path overwrites the slot
     * with one taken now. */
    return { workspaceRoot, at: Date.now(), reading, sessions: { ...sessions, alive: aliveAgentIds(this.ctx) } }
  }

  /**
   * Record an instruction: the user's words are copied verbatim, with the
   * scope named.
   *
   * The line is this side's to spell (`instructionAddLine`): the plugin that
   * owns the `instruction` surface ships with this package and imports nothing
   * from the engine, so the scope vocabulary and the four panel-to-line
   * translations live in `instruction-lines.ts` next to this path. This side
   * forwards the words and reports the words layer's own code; the plugin's
   * `--scope` choices are still the authority on the vocabulary.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}), and the write lands on the
   * record-bearing tree ({@link recordRootOf}) — the same record the context injection reads — via
   * the shared write path below.
   *
   * The parameter list stays on one line with no trailing comma: the gateway
   * splits method parameters from source, same reason as `read` above.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which cycle to bind, by cycle id; pass an empty string for other scopes.
   */
  async addInstruction(sessionId: SessionId, workspaceRoot: string, text: string, scope: InstructionScope, cycle: string): Promise<RecordOutcome> {
    const line = instructionAddLine({ text, scope, cycle }, await readInstructionScopes(this.#weightsFolder))
    if (!line.ok) {
      return { ok: false, code: line.code, ...(line.detail.length > 0 ? { detail: line.detail } : {}) }
    }
    return this.#superworker(sessionId, workspaceRoot, line.argv, recordRootOf)
  }

  /**
   * Archive an instruction: move it from the active pile in the records into
   * the archive, leaving the sentence itself in place.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async archiveInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#superworker(sessionId, workspaceRoot, instructionArchiveLine(id), recordRootOf)
  }

  /**
   * Move an archived instruction back into the active pile.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async reviveInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#superworker(sessionId, workspaceRoot, instructionReviveLine(id), recordRootOf)
  }

  /**
   * Remove an instruction together with its sentence from the records; this cannot be undone.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async removeInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#superworker(sessionId, workspaceRoot, instructionRemoveLine(id), recordRootOf)
  }

  /**
   * Park one idea in the spark pool: the user's words verbatim, with the
   * optional note.
   *
   * The pool is the spark plugin's own record, and the write path is the
   * plugin's own: this side composes the word line (`sparkAddLine`) and the
   * words layer answers it in this process — the plugin's command surface
   * takes its own pool lock around the read → change → write, refuses an
   * empty title itself, and prints its own line back. Nothing here assembles
   * JSON or touches `.superworker/sparks.json` directly; a pool write that
   * bypassed that lock could overwrite a write another process just landed.
   *
   * The title is settled on the spot: a blank one has nothing to park, and the
   * refusal never reaches the pool. The note rides only when one was written —
   * the plugin stores an empty note for a line that carries no flag, so
   * omitting the flag is the same landing with one less cell.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}), and the
   * write lands on the record-bearing tree ({@link recordRootOf}) via the
   * shared write path below — the same record the panel's reading takes.
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param note - The idea's note, verbatim; an empty string means none.
   */
  async addSpark(sessionId: SessionId, workspaceRoot: string, title: string, note: string): Promise<RecordOutcome> {
    const said = typeof title === 'string' ? title : ''
    if (said.trim().length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'title' }
    return this.#superworker(sessionId, workspaceRoot, sparkAddLine({ title: said, note: typeof note === 'string' ? note : '' }), recordRootOf)
  }

  /**
   * Set one parked idea aside: the open spark the id names becomes `dropped`.
   *
   * The same road as {@link addSpark}: the plugin's own verb, under the pool's
   * own lock, and its own refusals — an unknown id and a spark that was
   * already promoted or dropped are the pool's sentences, carried back
   * verbatim as `tool-refused` details. A second drop is a refusal, never a
   * second write: the pool does not reopen.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}), and the
   * write lands on the record-bearing tree ({@link recordRootOf}).
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async dropSpark(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'id' }
    return this.#superworker(sessionId, workspaceRoot, sparkDropLine(id), recordRootOf)
  }

  /**
   * Mark one parked idea finished outside the pipeline: it stops waiting to become graph work,
   * recorded as `done` with no association. Refusals are the pool's own, the same road as
   * {@link dropSpark}.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async doneSpark(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    if (typeof id !== 'string' || id.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'id' }
    return this.#superworker(sessionId, workspaceRoot, sparkDoneLine(id), recordRootOf)
  }

  /**
   * Read the project settings of the named workspace.
   *
   * What gets read is the four lines the words layer prints: values live on
   * three layers (factory defaults / global / project), the global layer lives
   * in the home directory where the workspace file gateway cannot look, and
   * only the words layer can tell the effective value and which layer it came
   * from — so this asks it instead of reading a file.
   *
   * Each entry also carries the candidate words its key's declaration states,
   * read off the engine here and handed along with the reading: the client
   * spells no vocabulary of its own, so an engine edit moves the panel without
   * a client change.
   *
   * The reading also carries the project's starter-preset standing, read off
   * the engine's own judgment at the record-bearing tree — the same tree the
   * printed lines answer from, so the rows and the facts describe one config.
   * The line door and the machine door carry no such facts: neither names a
   * project.
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}): a non-string, non-absent
   * argument is refused before the words layer is asked — a refusal of the reading side itself,
   * which this reading answers by throwing, the way every read here answers an unusable read.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readConfig(sessionId: SessionId, workspaceRoot: string): Promise<SuperworkerConfigReading> {
    const root = await this.#rootOf(sessionId, workspaceRoot, 'throw')
    /* The two reads are independent: the rows come off the words layer, the facts off the engine's
     * own preset judgment — both at the tree this door answers from. */
    const [reading, globalReading, preset] = await Promise.all([
      this.#configReadingOf(root, ['config', 'list']),
      this.#configReadingOf(root, ['config', 'list', '--global']),
      starterPresetStanding(recordRootOf(root)),
    ])
    return {
      ...reading,
      ...(globalReading.ok ? { globalEntries: globalReading.entries } : {}),
      preset,
    }
  }

  /**
   * Write one project setting. Always changes the project layer: no
   * `--global`, since that layer follows the user, while this panel cell
   * edits what belongs to this workspace.
   *
   * There is no `--project <root>`: the words answer at the workspace root
   * handed in, and `config set`'s `--project` defaults to that root, so the
   * landing spot is exact; besides, this path builds its own argv and takes no
   * raw line from a browser, so a Windows path needs neither a gate nor
   * quoting — it is one cell the engine reads, not a command line.
   *
   * Value validity is the words layer's call: its `parse_value` is the only
   * judge, and a non-zero answer means nothing was written. Keys get the same
   * treatment: only the engine knows which keys it accepts, so no allow-list is
   * kept here — key and value are passed through as-is; for an unknown key it
   * errors, answers non-zero, writes nothing, and its message surfaces verbatim.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}), but this door does not
   * move to the record-bearing tree: the settings column is the one panel door that reads its own
   * boundary, kept as it is by this node's own terms.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async setConfig(sessionId: SessionId, workspaceRoot: string, key: string, value: string): Promise<RecordOutcome> {
    return this.#superworker(sessionId, workspaceRoot, ['config', 'set', key, value], (root) => root)
  }

  /**
   * Take one setting off this project's layer (`config unset`, no layer named): the entry
   * is dropped, the next layer of the chain shows through. The one way off for a number / integer
   * / word, and what a knob whose absence is a real reading needs — the model route is the one
   * such row on this page, and a route that cannot be dropped back to "the host's own default"
   * would be a one-way door.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async unsetConfig(sessionId: SessionId, workspaceRoot: string, key: string, host: string): Promise<RecordOutcome> {
    const args = host === undefined || host === null || host === '' ? [] : ['--host', host]
    return this.#superworker(sessionId, workspaceRoot, ['config', 'unset', key, ...args], (root) => root)
  }

  /**
   * Read what one line can see: the chain named at that line
   * (`config list --cycle`), so the reading carries the line's own policies
   * and every plugin knob that line may override, each with the layer its
   * value in force came from. Which keys those are is the declaration's call
   * and rides on the entries (`layers`); this side spells none of them.
   *
   * The line itself is the engine's to judge: an id that is not on the record
   * comes back as the tool's refusal, on the same reading shape as a failed
   * read here.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}); the
   * read lands where {@link readConfig} lands.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   * @param cycle - Which line to read, by line id.
   */
  async readLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string): Promise<SuperworkerConfigReading> {
    return this.#configReadingOf(await this.#rootOf(sessionId, workspaceRoot, 'throw'), ['config', 'list', '--cycle', cycle])
  }

  /**
   * Write one setting onto one line's layer (`config set --cycle`): the line's
   * own policies and the plugin knobs a line may override share this one door,
   * and the words layer judges key, value and line. The write stays at the
   * root the caller resolved, the way {@link setConfig} does.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which line to write, by line id.
   */
  async setLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string, key: string, value: string): Promise<RecordOutcome> {
    return this.#superworker(sessionId, workspaceRoot, ['config', 'set', key, value, '--cycle', cycle], (root) => root)
  }

  /**
   * Take one setting off one line's layer (`config unset --cycle`): the entry
   * is dropped, the next layer of the chain shows through. The one way off for
   * a number / integer / word, and the way to clear a switch's line statement.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which line to clear, by line id.
   */
  async unsetLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string, key: string, host: string): Promise<RecordOutcome> {
    const args = host === undefined || host === null || host === '' ? [] : ['--host', host]
    return this.#superworker(sessionId, workspaceRoot, ['config', 'unset', key, '--cycle', cycle, ...args], (root) => root)
  }

  /**
   * Read what one node can see: the chain named at that node (`config list --node`), so the
   * reading carries the node's own overrides and every plugin knob a node may set, each with the
   * layer its value in force came from. Which keys those are is the declaration's call and rides on
   * the entries (`layers`); this side spells none of them — the same reading {@link readLineConfig}
   * takes, one layer narrower.
   *
   * The node itself is the engine's to judge: an id that is not on the record's graph comes back as
   * the tool's refusal, on the same reading shape as a failed read here.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}); the read lands where
   * {@link readConfig} lands.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   * @param node - Which node to read, by node id.
   */
  async readNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string): Promise<SuperworkerConfigReading> {
    return this.#configReadingOf(await this.#rootOf(sessionId, workspaceRoot, 'throw'), ['config', 'list', '--node', node])
  }

  /**
   * Write one setting onto one node's layer (`config set --node`): the node's own overrides and the
   * plugin knobs a node may set share this one door, and the words layer judges key, value and node.
   * The write stays at the root the caller resolved, the way {@link setConfig} does.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param node - Which node to write, by node id.
   */
  async setNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string, key: string, value: string): Promise<RecordOutcome> {
    return this.#superworker(sessionId, workspaceRoot, ['config', 'set', key, value, '--node', node], (root) => root)
  }

  /**
   * Take one setting off one node's layer (`config unset --node`): the entry is dropped, the next
   * layer of the chain shows through. The one way off for a number / integer / word, and the way to
   * clear a node's own statement — the same reading {@link unsetLineConfig} takes.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param node - Which node to clear, by node id.
   */
  async unsetNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string, key: string, host: string): Promise<RecordOutcome> {
    const args = host === undefined || host === null || host === '' ? [] : ['--host', host]
    return this.#superworker(sessionId, workspaceRoot, ['config', 'unset', key, '--node', node, ...args], (root) => root)
  }

  /**
   * Read the machine layer alone (`config list --global`): the person's own
   * defaults, before any project states anything. This is what the settings
   * page that lives outside any workspace draws — the row for a knob that
   * travels with the person reads this, and writes with
   * {@link setGlobalConfig}.
   *
   * The reading also carries the machine layer's own preset standing, read off
   * the engine's judgment the way {@link readConfig} carries a project's: the
   * preset the machine's effective starter fields match (`starterPresetStanding`'s
   * global half, `null` when customized), so the pill the panel draws answers
   * from the engine and no client-side field table re-derives it.
   *
   * The read still lands in a workspace: the words layer answers settings
   * verbs only where a record directory holds the plugins and the lock, so the
   * caller's session resolves the root, exactly as {@link readConfig} does.
   *
   * The machine-layer listing is filtered by the panel's `disabledPlugins`
   * switch, the same way a project listing is: a key declared by a plugin
   * switched off for this panel stays out of the rows here. The reset
   * ({@link resetGlobalConfig}) does not filter that way — it clears the whole
   * machine layer from an unfiltered `config list --global`, so a disabled
   * plugin's historical global keys are not shown here but are still cleared
   * by the reset.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readGlobalConfig(sessionId: SessionId, workspaceRoot: string): Promise<SuperworkerConfigReading> {
    const root = await this.#globalRoot(sessionId, workspaceRoot, 'throw')
    /* The two reads are independent: the rows come off the words layer, the machine's own preset
     * answer off the engine's judgment — one cell laid onto the reading, not a second door. */
    const [reading, standing] = await Promise.all([
      this.#configReadingOf(root, ['config', 'list', '--global']),
      starterPresetStanding(root),
    ])
    return { ...reading, presetMode: standing.globalPreset }
  }

  /**
   * Write one setting onto the machine layer (`config set --global`): the
   * layer that travels with the person and the machine. The landing spot is
   * the home directory's own file, judged by the words layer; no project
   * directory is required.
   * @param workspaceRoot - The workspace root to resolve against; an empty string falls back to the session's root or home directory.
   */
  async setGlobalConfig(sessionId: SessionId, workspaceRoot: string, key: string, value: string): Promise<RecordOutcome> {
    const root = await this.#globalRoot(sessionId, workspaceRoot, 'code')
    if (typeof root !== 'string') return root
    const argv = ['config', 'set', key, value, '--global']
    return this.#landOne(root, argv)
  }

  /**
   * Take one setting off the machine layer (`config unset --global`).
   * @param workspaceRoot - The workspace root to resolve against; an empty string falls back to the session's root or home directory.
   */
  async unsetGlobalConfig(sessionId: SessionId, workspaceRoot: string, key: string): Promise<RecordOutcome> {
    const root = await this.#globalRoot(sessionId, workspaceRoot, 'code')
    if (typeof root !== 'string') return root
    const argv = ['config', 'unset', key, '--global']
    return this.#landOne(root, argv)
  }

  /**
   * One landed write — the landing pipeline spelled once for the doors that write one line and wake
   * the panel (the record words' `#superworker`, and the two machine-layer settings doors): the
   * words layer is asked with this line's disabled plugins, a landed write that touches `code`
   * reaches the skills provider's entry, and the pump is stirred so the panel watching this root
   * sees the write now. The words layer's own outcome is the answer.
   *
   * A true private, like the write path's `#superworker`.
   */
  async #landOne(root: string, argv: readonly string[]): Promise<RecordOutcome> {
    const outcome = await runWords(root, argv, disabledPluginsOf(this.#config))
    /* The write landed on disk a moment ago: the panel's channel is told now rather than waiting for
       its own file change to come back around through the directory watch. A landed settings write
       that named `code` also reaches the skills provider, so the catalog follows without a restart. */
    if (outcome.ok && configWriteTouchesCode(argv)) this.#afterConfigWrite?.(argv)
    this.#pump.stir(root)
    return outcome
  }

  /**
   * One stretch of settings lines, landed and read whole: every line is attempted, each landing is
   * kept (and the `code` hook told, as any landed write is), and the read names both halves — the
   * keys that landed and the keys the words layer refused, with its own words — so a refusal never
   * strands a silent half state. The engine validates a line before it writes, so a refused line
   * lands nothing of its own.
   *
   * A true private, like the write path's `#superworker`: the endpoint table's missing-registration
   * scan reads the prototype, and this is no endpoint of its own.
   * @param root - The root the lines answer at.
   * @param lines - The word lines; each an ordinary `config set|unset <key> …`, so the key is the third cell.
   */
  async #landAll(root: string, lines: readonly (readonly string[])[]): Promise<{
    readonly said: string
    readonly landed: readonly string[]
    readonly refused: readonly { readonly key: string; readonly detail: string }[]
  }> {
    const said: string[] = []
    const landed: string[] = []
    const refused: { key: string; detail: string }[] = []
    for (const line of lines) {
      const outcome = await runWords(root, line)
      const key = line[2] ?? ''
      if (outcome.ok) {
        if (outcome.text.length > 0) said.push(outcome.text)
        landed.push(key)
        if (configWriteTouchesCode(line)) this.#afterConfigWrite?.(line)
      } else {
        refused.push({ key, detail: outcome.detail ?? '(the words layer said nothing)' })
      }
    }
    return { said: said.join('\n'), landed, refused }
  }

  /**
   * The refusal a partially landed stretch answers with: which keys landed, and what the words
   * layer said about the keys it refused. The pump is stirred first — some keys did land, and the
   * panel watching this root should see them now, not on its next own wake.
   *
   * A true private, like the write path's `#superworker`.
   */
  #landingRefused(
    root: string,
    landed: readonly string[],
    refused: readonly { readonly key: string; readonly detail: string }[],
  ): RecordOutcome {
    this.#pump.stir(root)
    const said = [
      landed.length === 0 ? 'nothing landed' : `landed: ${landed.join(', ')}`,
      `refused: ${refused.map((one) => `${one.key} — ${one.detail}`).join(', ')}`,
    ]
    return { ok: false, code: 'tool-refused', detail: said.join('; ') }
  }

  /**
   * Apply a starter preset (`code` or `general`) onto the machine's global layer, writing all
   * preset fields (`code`, `node_review_rounds`, and `worktree_mode` for `general`) and unsetting
   * global `worktree_mode` when switching to `code`.
   *
   * The three preset gates share one policy: every field line is attempted, and the preset cell is
   * the stretch's last word, not a step mid-way — it lands only when every field did. A refusal
   * names the keys that already landed next to the ones the words layer refused, so a half state is
   * never silent.
   */
  async applyGlobalPreset(sessionId: SessionId, workspaceRoot: string, preset: string): Promise<RecordOutcome> {
    const root = await this.#globalRoot(sessionId, workspaceRoot, 'code')
    if (typeof root !== 'string') return root
    if (!starterPresetNamed(preset)) return { ok: false, code: 'arg-not-allowed', detail: 'preset' }
    const fields = Object.entries(STARTER_PRESETS[preset]).map(([key, value]) => ['config', 'set', key, String(value), '--global'] as const)
    const fieldsLanding = await this.#landAll(root, fields)
    if (fieldsLanding.refused.length > 0) return this.#landingRefused(root, fieldsLanding.landed, fieldsLanding.refused)
    const tail = [
      ['config', 'set', 'starter_preset', preset, '--global'] as const,
      ...(preset === 'code' ? [['config', 'unset', 'worktree_mode', '--global'] as const] : []),
    ]
    const tailLanding = await this.#landAll(root, tail)
    if (tailLanding.refused.length > 0) {
      return this.#landingRefused(root, [...fieldsLanding.landed, ...tailLanding.landed], tailLanding.refused)
    }
    this.#pump.stir(root)
    const said = [fieldsLanding.said, tailLanding.said].filter((text) => text.length > 0)
    return { ok: true, text: said.join('\n') }
  }

  /**
   * Reset all machine-layer overrides back to factory defaults (`config unset <key> --global`
   * against the full declaration). The three preset gates share one policy: every key is attempted
   * and the per-key results collected, so a refusal names the keys whose unset landed beside the
   * ones the words layer refused — a half reset is never silent.
   *
   * The reset clears the whole machine layer by design: its key set is the unfiltered
   * `config list --global` plus `starter_preset`, and the panel's `disabledPlugins` switch does
   * not filter it — a disabled plugin's historical global configuration is cleared with the rest.
   */
  async resetGlobalConfig(sessionId: SessionId, workspaceRoot: string): Promise<RecordOutcome> {
    const root = await this.#globalRoot(sessionId, workspaceRoot, 'code')
    if (typeof root !== 'string') return root
    const listed = await runWords(root, ['config', 'list', '--global'])
    const keys = new Set<string>(['starter_preset'])
    if (listed.ok) {
      const parsed = parseConfigList(listed.text)
      for (const [key, entry] of Object.entries(parsed)) {
        if (entry.layer === 'global') keys.add(key)
      }
    }
    const lines = [...keys].map((key) => ['config', 'unset', key, '--global'] as const)
    const landing = await this.#landAll(root, lines)
    if (landing.refused.length > 0) return this.#landingRefused(root, landing.landed, landing.refused)
    this.#pump.stir(root)
    return { ok: true, text: landing.said }
  }

  /** Read the shared machine-level model routing roster and online host names (no `/models` fan-out). */
  async readRoster(
    _sessionId: SessionId,
    _workspaceRoot: string,
  ): Promise<{
    readonly maxEntries: number
    readonly maxWidth: number
    readonly policy: string
    readonly entries: readonly RosterEntry[]
    readonly hosts: readonly string[]
  }> {
    const [roster, probed] = await Promise.all([
      readRosterOf(),
      hostsProbe.discover().catch(() => []),
    ])
    const hosts = [...new Set(probed.map((entry) => entry.capability.host))].sort()
    return {
      maxEntries: ROSTER_MAX_ENTRIES,
      maxWidth: ROSTER_MAX_WIDTH,
      policy: roster.policy,
      entries: roster.entries,
      hosts,
    }
  }

  /** Fetch live models for one named online host on demand (never fans out across all hosts). */
  async readRosterModels(
    _sessionId: SessionId,
    _workspaceRoot: string,
    host: string,
  ): Promise<{ readonly host: string; readonly supported: boolean; readonly models: readonly HostModel[] }> {
    const wanted = typeof host === 'string' ? host.trim() : ''
    if (wanted.length === 0) return { host: '', supported: false, models: [] }
    const probed = await hostsProbe.discover().catch(() => [])
    const target = probed.find((entry) => entry.capability.host === wanted)
    if (target === undefined) return { host: wanted, supported: false, models: [] }
    const reading = await hostsProbe.fetchModels(target).catch(() => null)
    if (reading === null || !reading.supported) return { host: wanted, supported: false, models: [] }
    return { host: wanted, supported: true, models: reading.models }
  }

  /** Add or replace one `(host, model)` entry in the shared machine-level roster. */
  async setRosterEntry(
    _sessionId: SessionId,
    _workspaceRoot: string,
    host: string,
    model: string,
    note: string,
  ): Promise<RecordOutcome> {
    try {
      await setRosterEntryOf({ host, model, note })
      return { ok: true, text: '' }
    } catch (error) {
      return { ok: false, code: 'tool-refused', detail: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Remove one `(host, model)` entry from the shared machine-level roster. */
  async removeRosterEntry(
    _sessionId: SessionId,
    _workspaceRoot: string,
    host: string,
    model: string,
  ): Promise<RecordOutcome> {
    try {
      await removeRosterEntryOf({ host, model })
      return { ok: true, text: '' }
    } catch (error) {
      return { ok: false, code: 'tool-refused', detail: error instanceof Error ? error.message : String(error) }
    }
  }

  /** Set, replace, or clear the optional one-line machine-level routing policy. */
  async setRosterPolicy(
    _sessionId: SessionId,
    _workspaceRoot: string,
    policy: string,
  ): Promise<RecordOutcome> {
    if (typeof policy !== 'string') {
      return { ok: false, code: 'tool-refused', detail: 'roster policy must be a string' }
    }
    try {
      await setRosterPolicyOf(policy)
      return { ok: true, text: '' }
    } catch (error) {
      return { ok: false, code: 'tool-refused', detail: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Land a starter preset's fields onto the project layer — the one-click backfill for a workspace
   * whose config predates the presets and states no explicit `code` setting. Each field the preset
   * names is written as an ordinary `config set` on the project layer, through the engine's own
   * words, at the record-bearing tree: the same tree the preset standing of {@link readConfig} reads,
   * so the facts and the write describe one config.
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   *
   * The three preset gates share one policy here too: every field line is attempted, and a refusal
   * names the fields that already landed beside the ones the words layer refused — a half backfill
   * is never silent.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param preset - The starter preset whose fields to land (`code`, `general`, or `custom`).
   */
  async backfillProjectPreset(sessionId: SessionId, workspaceRoot: string, preset: string): Promise<RecordOutcome> {
    /* The preset's own judgment keeps its place between the narrowing and the resolve, so an invalid
       preset still answers before anything is read of the session's side. */
    const gated = rootArgumentGate(workspaceRoot, 'code')
    if ('ok' in gated) return gated
    if (preset !== 'custom' && !starterPresetNamed(preset)) return { ok: false, code: 'arg-not-allowed', detail: 'preset' }
    const root = recordRootOf(await this.#resolvedRootOf(sessionId, gated))
    const lines = preset === 'custom'
      ? backfillProjectFieldsLines(await effectiveGlobalStarterFields())
      : backfillProjectPresetLines(preset)
    const landing = await this.#landAll(root, lines)
    if (landing.refused.length > 0) return this.#landingRefused(root, landing.landed, landing.refused)
    this.#pump.stir(root)
    return { ok: true, text: landing.said }
  }

  /**
   * Read every plugin degradation event this workspace holds: the per-(cycle, plugin) slots the
   * engine lands when an inserted node's routed host answered no preflight, read verbatim off the
   * engine's own primitive — the store's shape, its sorting and its skipping of unreadable slots are
   * that layer's answers, and this door wraps none of them. The read lands on the record-bearing
   * tree, the same tree the five records read.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}); a refused one answers the
   * reads' channel (a thrown error), the way every read here answers an unusable read.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readPluginEvents(sessionId: SessionId, workspaceRoot: string): Promise<readonly PluginEventRecord[]> {
    return readPluginEventsOf(recordRootOf(await this.#rootOf(sessionId, workspaceRoot, 'throw')))
  }

  /**
   * Wash out one (cycle, plugin) degradation slot: the explicit dismiss the engine's own primitive
   * takes, idempotent by its own reading — a slot that is not there is already the answer, and the
   * call lands nothing. The write stays at the record-bearing tree ({@link recordRootOf}), where the
   * slots live, and a landed one stirs the pump so the panel watching sees the wash now.
   *
   * The slot's name is the pair of ids it sits under, so a blank one names nothing and is refused
   * before any root is resolved, the way the spark verbs refuse a blank id.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which line's slot, by cycle id.
   * @param plugin - Which plugin's slot, by plugin folder name.
   */
  async dismissPluginEvent(sessionId: SessionId, workspaceRoot: string, cycle: string, plugin: string): Promise<RecordOutcome> {
    if (typeof cycle !== 'string' || cycle.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'cycle' }
    if (typeof plugin !== 'string' || plugin.length === 0) return { ok: false, code: 'arg-not-allowed', detail: 'plugin' }
    const root = await this.#rootOf(sessionId, workspaceRoot, 'code')
    if (typeof root !== 'string') return root
    const tree = recordRootOf(root)
    await dismissPluginEventOf(tree, cycle, plugin)
    this.#pump.stir(tree)
    return { ok: true, text: '' }
  }

  /**
   * Bring back the session side of the named workspace's layer, verbatim:
   * the per-node note files, the dispatch claims on disk (`started` markers
   * under the launch cells), and which sessions have a live agent in this
   * host right now. Session identity lives on this machine's own notes, and
   * a session exists only on the machine that opened it. Like the five
   * records, this lives in the workspace, so the notes and the claims go
   * through the same read-only gateway; the live-agents half comes from the
   * host's own registry and answers `null` when this host cannot say. This
   * only moves the data — which cell is stranded (claim on disk, session
   * gone) is the model layer's call.
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}): a non-string, non-absent
   * argument is refused before any read. This door is not one of the panel's record doors — the
   * notes are read where the caller names, per this node's own boundary.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readSessions(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerSessionsReading> {
    const root = await this.#rootOf(sessionId, workspaceRoot, 'throw')
    const scope = { sessionId, workspaceRoot: root }
    const signal = options?.signal ?? NEVER_ABORT
    return readSessionSide(this.ctx.workspaceFiles, scope, signal, () => aliveAgentIds(this.ctx))
  }

  /**
   * Dispatch, natively, the cell of one line: the engine lands the plan's
   * launch prompt (when it is not already on disk), this host opens the
   * session through its own opener, and the `started` claim lands with the
   * dispatch — the same marks, in the same order, whatever pressed it. The
   * panel's button and the automatic relay both walk this one path
   * (`relay.ts`), so a cell opened by hand is as real to the plan as one the
   * relay opened, and a second call for the same cell answers instead of
   * opening a second session.
   *
   * The workspace-touching steps (create, note) run one at a time per
   * workspace — two opens on one workspace never race their sessions or
   * their notes — and dispatches process-wide run one at a time. A host
   * without its session side is refused up front, with the missing piece
   * named; a dispatch the engine refuses carries its reason verbatim as the
   * `dispatch-refused` detail. The parameter list stays on one line with no
   * trailing comma, same reason as `read`.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}): a non-string, non-absent
   * argument is refused before the dispatch, so no claim lands and no session is minted on a tree
   * the call never named. This is a session-opening door: the root the caller named is the one it
   * opens at, and the boundary check is the only thing added in front of it.
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   * @param cycle - Which line this cell sits on, by line id.
   * @param node - Which node to open the session for, by node id.
   */
  async openNodeSession(sessionId: SessionId, workspaceRoot: string, cycle: string, node: string): Promise<SessionOpenOutcome> {
    const root = await this.#rootOf(sessionId, workspaceRoot, 'code')
    if (typeof root !== 'string') return root
    const outcome = await dispatchCell(this.ctx, sessionId, root, cycle, node)
    /* A dispatch lands the claim and the session note: the panel that pressed the button sees its own
       dispatch on the next frame instead of on the next page flip. */
    this.#pump.stir(root)
    return outcome
  }

  /**
   * Open the consult session the panel's legacy notice links to: one session of
   * this host's own, at the named workspace, whose first instruction is the
   * engine's fixed consult sentence. The panel only opens the door — what the
   * session is asked to do is the engine's sentence, spelled in one place there
   * so this half never carries a second copy of it. The open shares the node
   * open's sides (agent registry, standing preset, workspace attach, tool arm)
   * and answers its own refusals as codes, the way every open here does.
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   *
   * The root is narrowed once at the boundary ({@link rootArgumentOf}): a non-string, non-absent
   * argument is refused before the open. A value that is not there at all passes on as it arrived
   * and answers with the open's own `open-failed`. These are session-opening doors: the root the
   * caller named is the one the session opens at, and the open itself is where `''` and an absent
   * value are told apart (`executor.ts`).
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   */
  async consultMigration(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    /* These doors narrow only: the open resolves the root itself (`executor.ts`), and a value that
       is not there at all passes on as it arrived to answer there. */
    const argument = rootArgumentGate(workspaceRoot, 'code')
    if ('ok' in argument) return argument
    return openConsultSession(this.ctx, sessionId, workspaceRoot)
  }

  /**
   * Open the overview's standing corner's two doors: one session of this host's own, at the named
   * workspace, whose first instruction is the bare skill invocation the door is named for. The
   * panel only opens the door — what the session is asked to do is the skill's own opening
   * conversation, so this half carries no reading of the record and judges nothing. The open is
   * the migration consult's own road with another sentence: same probes, same refusals, same
   * silence when it lands.
   *
   * The parameter list stays on one line with no trailing comma, same reason as `read`.
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   */
  async consultRoute(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    const argument = rootArgumentGate(workspaceRoot, 'code')
    if ('ok' in argument) return argument
    return openRouteSession(this.ctx, sessionId, workspaceRoot)
  }

  async consultConduct(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    const argument = rootArgumentGate(workspaceRoot, 'code')
    if ('ok' in argument) return argument
    return openConductSession(this.ctx, sessionId, workspaceRoot)
  }

  async consultUnassigned(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    const argument = rootArgumentGate(workspaceRoot, 'code')
    if ('ok' in argument) return argument
    return openUnassignedSession(this.ctx, sessionId, workspaceRoot)
  }

  /**
   * The root one endpoint resolves from the argument it was handed, at the seam and through it only:
   * the panel's doors read `''` as "not named" (the selector's own word for "this session's own
   * workspace"), which is the seam's default reading of the field.
   *
   * The argument arrives raw — `unknown` is what the wire handed over — and is narrowed here, in the
   * channel the door declared ({@link rootArgumentGate}): the reads' channel throws the boundary's
   * error, so what this answers is always the root; the writes' and opens' channel returns the
   * refusal, for the door to hand back. One call per door is the whole boundary guard, and this is
   * the one place the panel's doors spell "resolve my root": a change to the narrowing or to the
   * fallback is a change here, not in every endpoint.
   */
  async #rootOf(sessionId: SessionId, workspaceRoot: unknown, channel: 'throw'): Promise<string>
  async #rootOf(sessionId: SessionId, workspaceRoot: unknown, channel: 'code'): Promise<string | RecordFailure>
  async #rootOf(sessionId: SessionId, workspaceRoot: unknown, channel: RootArgumentChannel): Promise<string | RecordFailure> {
    const gated = channel === 'throw' ? rootArgumentGate(workspaceRoot, 'throw') : rootArgumentGate(workspaceRoot, 'code')
    return 'ok' in gated ? gated : this.#resolvedRootOf(sessionId, gated)
  }

  /** The resolve half, kept apart for the one door that must keep its own judgment between the narrowing and the resolve (`backfillProjectPreset`). */
  async #resolvedRootOf(sessionId: SessionId, argument: RootArgument): Promise<string> {
    const named = argument.verdict === 'string' ? argument.root : ''
    return (await workspaceRootOf(this.ctx, { sessionId, named })).root
  }

  /**
   * The root a machine-layer (`--global`) config door runs at: the caller's own resolved workspace
   * when this host can name one — so a write wakes the panel watching it — else the person's home
   * directory, which is where that layer's own file lives and which needs no project at all.
   *
   * The "cannot say" half is the seam's ({@link workspaceRootOrNoneOf}), not a `try` of this door's:
   * a host that cannot resolve a root answers "none" there and the fallback below is stated here, as
   * this door's own choice, rather than a swallowed refusal nobody can point at.
   */
  async #globalRoot(sessionId: SessionId, workspaceRoot: unknown, channel: 'throw'): Promise<string>
  async #globalRoot(sessionId: SessionId, workspaceRoot: unknown, channel: 'code'): Promise<string | RecordFailure>
  async #globalRoot(sessionId: SessionId, workspaceRoot: unknown, channel: RootArgumentChannel): Promise<string | RecordFailure> {
    const gated = channel === 'throw' ? rootArgumentGate(workspaceRoot, 'throw') : rootArgumentGate(workspaceRoot, 'code')
    return 'ok' in gated ? gated : this.#resolvedGlobalRootOf(sessionId, gated)
  }

  async #resolvedGlobalRootOf(sessionId: SessionId, argument: RootArgument): Promise<string> {
    const named = argument.verdict === 'string' ? argument.root : ''
    return (await workspaceRootOrNoneOf(this.ctx, { sessionId, named })) ?? homedir()
  }

  /**
   * One `config list` reading, off one root and one argv: the words layer is asked, and its answer is
   * either the reading or the refusal — the same two shapes, spelled once, for the three doors that
   * read settings (this workspace's, one line's chain, the machine layer alone).
   *
   * Only the argv differs between them, and each door names its own; a fourth reader adds an argv, not
   * a third copy of this assembly.
   */
  async #configReadingOf(root: string, argv: readonly string[]): Promise<SuperworkerConfigReading> {
    const disabled = disabledPluginsOf(this.#config)
    const outcome = await runWords(root, argv, disabled)
    if (!outcome.ok) {
      return {
        workspaceRoot: root,
        ok: false,
        text: '',
        refusal: { code: outcome.code, ...(outcome.detail !== undefined ? { detail: outcome.detail } : {}) },
        entries: {},
      }
    }
    return {
      workspaceRoot: root,
      ok: true,
      text: outcome.text,
      refusal: null,
      entries: withDeclaredKnobs(parseConfigList(outcome.text), await declaredKnobs(disabled)),
      /* The live registry, not a declaration: the one knob that names a route offers what this host can
       * really open. Read here so all three settings doors carry it, the way they all carry `entries`. */
      routes: await modelRoutesOf(this.ctx),
    }
  }

  /**
   * The single write path shared by the panel's record-word write endpoints; the true private `#superworker` is not on the prototype, so the endpoint table's missing-registration scan cannot see it.
   *
   * The root argument is narrowed and resolved by `#rootOf` in the writes' channel: a non-string,
   * non-absent argument is refused before any word is run, with the boundary's one code. What the
   * resolved root is worth is the caller's stated difference, hung on `atRecords`: the four
   * instruction verbs hand it {@link recordRootOf}, so their write — and the pump stir that wakes
   * the panel — land on the record-bearing tree, the same record the context injection reads;
   * `setConfig` hands the root through as it resolved, per its own node's terms. The landing itself
   * is `#landOne`, the pipeline it shares with the two machine-layer settings doors.
   */
  async #superworker(sessionId: SessionId, workspaceRoot: string, args: readonly string[], atRecords: (root: string) => string): Promise<RecordOutcome> {
    const resolved = await this.#rootOf(sessionId, workspaceRoot, 'code')
    if (typeof resolved !== 'string') return resolved
    return this.#landOne(atRecords(resolved), args)
  }
}
