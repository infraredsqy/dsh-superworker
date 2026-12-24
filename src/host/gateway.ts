/**
 * The host half's remote surface: every reading the panel wants and every
 * write leaves this layer through here.
 *
 * The surface is **assembled** here and implemented by family: the endpoint
 * registration mechanism (the table, the stream set, and the marker each
 * method carries) lives in `gateway/endpoints.ts`; the boundary's root seam in
 * `gateway/roots.ts`; the write landing pipeline in `gateway/landing.ts`; and
 * the endpoint families beside them — the record doors (`gateway/records.ts`),
 * the panel's channel (`gateway/channel.ts`), the settings doors
 * (`gateway/settings.ts`), the roster doors (`gateway/roster.ts`), and the
 * session-opening doors (`gateway/consult.ts`). This class keeps the assembly —
 * the fields, the families, the marker application, and the missing-entry
 * consistency check that walks the prototype — and the wire-facing signatures,
 * which it spells verbatim and delegates one line each.
 *
 * No default values in an endpoint's parameter list and no trailing comma: the
 * gateway parses parameters from the method source, and either pattern would
 * be judged "unclear signature", disabling the whole endpoint. Omitting a
 * final optional parameter is the same as passing an empty object.
 */
import type { Context } from '@deepseek-ai/cordis'
/* The declaration merges for the three services live on each package entry; importing only the `…/types` subpath misses that part. */
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { bindTypertRemote } from '@deepseek-ai/dsh-typert-protocol'
import type { TypertGatewayBinding } from '@deepseek-ai/dsh-typert-protocol'
import type { HostModel, PluginEventRecord, RosterEntry } from 'superworker-core'
import type { SuperworkerFrame, SuperworkerReadOptions, SuperworkerReading, SuperworkerRecords } from './contract.ts'
import type { SessionOpenOutcome } from './executor.ts'
import type { RecordOutcome } from './failure.ts'
import type { InstructionScope } from './instruction-scopes.generated.ts'
import { RecordsPump } from './pump.ts'
import type { PoolWeightsFolder } from './pool-weights.ts'
import type { SuperworkerConfigReading } from './project-config.ts'
import { weightsFolderOf } from './seams.ts'
import type { SuperworkerSessionsReading } from './sessions.ts'
import { channelDoors } from './gateway/channel.ts'
import type { GatewayCore } from './gateway/core.ts'
import { consultDoors } from './gateway/consult.ts'
import { markRemoteEndpoints } from './gateway/endpoints.ts'
import { recordsDoors } from './gateway/records.ts'
import { rosterDoors } from './gateway/roster.ts'
import { settingsDoors } from './gateway/settings.ts'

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
  /** The record doors: the five records' reads and the record words' writes. */
  readonly #records: ReturnType<typeof recordsDoors>
  /** The channel: the reading pushed whenever the records change. */
  readonly #channel: ReturnType<typeof channelDoors>
  /** The settings doors: project, line, node and machine config, and the three preset gates. */
  readonly #settings: ReturnType<typeof settingsDoors>
  /** The roster doors: the machine-level routing roster and its live probes. */
  readonly #roster: ReturnType<typeof rosterDoors>
  /** The session-opening doors: the node open through the relay, and the four consult doors. */
  readonly #consult: ReturnType<typeof consultDoors>

  /**
   * @param serviceKey - The service key, i.e. the remote namespace; normally omitted.
   * @param config - The line's resolved settings, when mounted by the host.
   * @param afterConfigWrite - The skills provider's config-write entry (`apply` wires it); whether a landed line touched `code` is the shared check's call.
   */
  constructor(ctx: Context, serviceKey = 'superworker', config?: unknown, afterConfigWrite?: (argv: readonly string[]) => void) {
    this.ctx = ctx
    /* Where the shipped plugin declarations are read from: the folder this package ships, unless this
     * host names another one (`weightsFolderOf` makes that call — this half never spells a `ctx as …`
     * itself). A host that names `null` reads no declaration at all, which is the same reading as a
     * folder with no such plugins in it: no weights, and no scope vocabulary to filter by. */
    this.#weightsFolder = weightsFolderOf(ctx)
    this.#pump = new RecordsPump(ctx)
    /* The one per-instance state object every family reads: the families carry no fields of their
     * own, so the shell stays the one place a field is declared and a family stays a pure function
     * of what it was handed. */
    const core: GatewayCore = { ctx, pump: this.#pump, weightsFolder: this.#weightsFolder, config, afterConfigWrite }
    this.#records = recordsDoors(core)
    this.#channel = channelDoors(core)
    this.#settings = settingsDoors(core)
    this.#roster = rosterDoors()
    this.#consult = consultDoors(core)
    /* The endpoint table, applied (`gateway/endpoints.ts`): the markers land on the prototype, the
     * same spot a decorator's initializer would have put them. */
    const registered = markRemoteEndpoints(this)
    /* Unregistered methods must not fail silently: a callable method on the class (subclasses included) without an endpoint marker would be invisible to the browser half, and nothing would error — turn that from silence into noise by failing construction on the spot. True privates like the family fields are not on the prototype, so the scan cannot see them. */
    for (let proto = Object.getPrototypeOf(this); proto !== null && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === 'constructor' || registered.has(name)) continue
        if (typeof Reflect.get(proto, name) !== 'function') continue
        throw new Error(`the endpoint table is missing an entry: method ${name} is on the class but is not in REMOTE_METHODS, so the browser half cannot see it.`)
      }
    }
    this.typertRemote = bindTypertRemote(this, serviceKey)
  }

  /**
   * Read the five records of the named workspace, onto the record-bearing tree
   * (`gateway/records.ts` carries the door).
   * @param sessionId - Session identity; the workspace file gateway resolves paths by it.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async read(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerReading> {
    return this.#records.read(sessionId, workspaceRoot, options)
  }

  /**
   * The panel's one channel: the whole reading of this workspace, pushed whenever it changes
   * (`gateway/channel.ts` carries the stream).
   * @param sessionId - Session identity; the workspace file gateway resolves paths by it.
   * @param workspaceRoot - The workspace root to read, absolute; an empty string means this session's own root.
   * @param signal - The stream's cancellation; ending the iteration releases the workspace.
   */
  async *watch(sessionId: SessionId, workspaceRoot: string, signal: AbortSignal): AsyncIterable<SuperworkerFrame> {
    yield* this.#channel.watch(sessionId, workspaceRoot, signal)
  }

  /**
   * Record an instruction: the user's words are copied verbatim, with the scope named
   * (`gateway/records.ts` carries the door).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which cycle to bind, by cycle id; pass an empty string for other scopes.
   */
  async addInstruction(sessionId: SessionId, workspaceRoot: string, text: string, scope: InstructionScope, cycle: string): Promise<RecordOutcome> {
    return this.#records.addInstruction(sessionId, workspaceRoot, text, scope, cycle)
  }

  /**
   * Archive an instruction: move it from the active pile in the records into
   * the archive, leaving the sentence itself in place (`gateway/records.ts`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async archiveInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#records.archiveInstruction(sessionId, workspaceRoot, id)
  }

  /**
   * Move an archived instruction back into the active pile (`gateway/records.ts`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async reviveInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#records.reviveInstruction(sessionId, workspaceRoot, id)
  }

  /**
   * Remove an instruction together with its sentence from the records; this cannot be undone
   * (`gateway/records.ts`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async removeInstruction(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#records.removeInstruction(sessionId, workspaceRoot, id)
  }

  /**
   * Park one idea in the spark pool: the user's words verbatim, with the optional note
   * (`gateway/records.ts` carries the pool's doors).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param note - The idea's note, verbatim; an empty string means none.
   */
  async addSpark(sessionId: SessionId, workspaceRoot: string, title: string, note: string): Promise<RecordOutcome> {
    return this.#records.addSpark(sessionId, workspaceRoot, title, note)
  }

  /**
   * Set one parked idea aside: the open spark the id names becomes `dropped` (`gateway/records.ts`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async dropSpark(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#records.dropSpark(sessionId, workspaceRoot, id)
  }

  /**
   * Mark one parked idea finished outside the pipeline: it stops waiting to become graph work,
   * recorded as `done` with no association (`gateway/records.ts`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async doneSpark(sessionId: SessionId, workspaceRoot: string, id: string): Promise<RecordOutcome> {
    return this.#records.doneSpark(sessionId, workspaceRoot, id)
  }

  /**
   * Read the project settings of the named workspace (`gateway/settings.ts` carries the settings
   * doors).
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readConfig(sessionId: SessionId, workspaceRoot: string): Promise<SuperworkerConfigReading> {
    return this.#settings.readConfig(sessionId, workspaceRoot)
  }

  /**
   * Write one project setting. Always changes the project layer: no `--global`, since that layer
   * follows the user, while this panel cell edits what belongs to this workspace.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param effort - The thinking effort bound to the model route the value names, when one is
   *   written; the words layer judges the flag, and a bare route writes as the model's own default.
   */
  async setConfig(sessionId: SessionId, workspaceRoot: string, key: string, value: string, effort?: string): Promise<RecordOutcome> {
    return this.#settings.setConfig(sessionId, workspaceRoot, key, value, effort)
  }

  /**
   * Take one setting off this project's layer (`config unset`, no layer named): the entry is
   * dropped, the next layer of the chain shows through.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   */
  async unsetConfig(sessionId: SessionId, workspaceRoot: string, key: string, host: string): Promise<RecordOutcome> {
    return this.#settings.unsetConfig(sessionId, workspaceRoot, key, host)
  }

  /**
   * Read what one line can see: the chain named at that line (`config list --cycle`).
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   * @param cycle - Which line to read, by line id.
   */
  async readLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string): Promise<SuperworkerConfigReading> {
    return this.#settings.readLineConfig(sessionId, workspaceRoot, cycle)
  }

  /**
   * Write one setting onto one line's layer (`config set --cycle`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which line to write, by line id.
   * @param effort - The thinking effort bound to the model route the value names, when one is written.
   */
  async setLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string, key: string, value: string, effort?: string): Promise<RecordOutcome> {
    return this.#settings.setLineConfig(sessionId, workspaceRoot, cycle, key, value, effort)
  }

  /**
   * Take one setting off one line's layer (`config unset --cycle`): the entry is dropped, the next
   * layer of the chain shows through.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which line to clear, by line id.
   */
  async unsetLineConfig(sessionId: SessionId, workspaceRoot: string, cycle: string, key: string, host: string): Promise<RecordOutcome> {
    return this.#settings.unsetLineConfig(sessionId, workspaceRoot, cycle, key, host)
  }

  /**
   * Read what one node can see: the chain named at that node (`config list --node`).
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   * @param node - Which node to read, by node id.
   */
  async readNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string): Promise<SuperworkerConfigReading> {
    return this.#settings.readNodeConfig(sessionId, workspaceRoot, node)
  }

  /**
   * Write one setting onto one node's layer (`config set --node`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param node - Which node to write, by node id.
   * @param effort - The thinking effort bound to the model route the value names, when one is written.
   */
  async setNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string, key: string, value: string, effort?: string): Promise<RecordOutcome> {
    return this.#settings.setNodeConfig(sessionId, workspaceRoot, node, key, value, effort)
  }

  /**
   * Take one setting off one node's layer (`config unset --node`): the entry is dropped, the next
   * layer of the chain shows through.
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param node - Which node to clear, by node id.
   */
  async unsetNodeConfig(sessionId: SessionId, workspaceRoot: string, node: string, key: string, host: string): Promise<RecordOutcome> {
    return this.#settings.unsetNodeConfig(sessionId, workspaceRoot, node, key, host)
  }

  /**
   * Read the machine layer alone (`config list --global`): the person's own defaults, before any
   * project states anything — the settings page that lives outside any workspace draws from this.
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readGlobalConfig(sessionId: SessionId, workspaceRoot: string): Promise<SuperworkerConfigReading> {
    return this.#settings.readGlobalConfig(sessionId, workspaceRoot)
  }

  /**
   * Write one setting onto the machine layer (`config set --global`): the layer that travels with
   * the person and the machine.
   * @param workspaceRoot - The workspace root to resolve against; an empty string falls back to the session's root or home directory.
   * @param effort - The thinking effort bound to the model route the value names, when one is written.
   */
  async setGlobalConfig(sessionId: SessionId, workspaceRoot: string, key: string, value: string, effort?: string): Promise<RecordOutcome> {
    return this.#settings.setGlobalConfig(sessionId, workspaceRoot, key, value, effort)
  }

  /**
   * Take one setting off the machine layer (`config unset --global`).
   * @param workspaceRoot - The workspace root to resolve against; an empty string falls back to the session's root or home directory.
   * @param host - The host whose entry a host-keyed knob (a model route) takes off; absent clears a cell that names no host.
   */
  async unsetGlobalConfig(sessionId: SessionId, workspaceRoot: string, key: string, host?: string): Promise<RecordOutcome> {
    return this.#settings.unsetGlobalConfig(sessionId, workspaceRoot, key, host)
  }

  /**
   * Apply a starter preset (`code` or `general`) onto the machine's global layer, writing all
   * preset fields and unsetting global `worktree_mode` when switching to `code`
   * (`gateway/settings.ts` carries the three preset gates).
   * @param workspaceRoot - The workspace root to resolve against; an empty string falls back to the session's root or home directory.
   */
  async applyGlobalPreset(sessionId: SessionId, workspaceRoot: string, preset: string): Promise<RecordOutcome> {
    return this.#settings.applyGlobalPreset(sessionId, workspaceRoot, preset)
  }

  /**
   * Reset all machine-layer overrides back to factory defaults (`config unset <key> --global`
   * against the full declaration, unfiltered — `gateway/settings.ts` carries the door).
   * @param workspaceRoot - The workspace root to resolve against; an empty string falls back to the session's root or home directory.
   */
  async resetGlobalConfig(sessionId: SessionId, workspaceRoot: string): Promise<RecordOutcome> {
    return this.#settings.resetGlobalConfig(sessionId, workspaceRoot)
  }

  /**
   * Land a starter preset's fields onto the project layer — the one-click backfill for a workspace
   * whose config predates the presets and states no explicit `code` setting
   * (`gateway/settings.ts` carries the door).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param preset - The starter preset whose fields to land (`code`, `general`, or `custom`).
   */
  async backfillProjectPreset(sessionId: SessionId, workspaceRoot: string, preset: string): Promise<RecordOutcome> {
    return this.#settings.backfillProjectPreset(sessionId, workspaceRoot, preset)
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
    return this.#roster.readRoster()
  }

  /** Fetch live models for one named online host on demand (never fans out across all hosts). */
  async readRosterModels(
    _sessionId: SessionId,
    _workspaceRoot: string,
    host: string,
  ): Promise<{ readonly host: string; readonly supported: boolean; readonly models: readonly HostModel[] }> {
    return this.#roster.readRosterModels(host)
  }

  /** Add or replace one `(host, model)` entry in the shared machine-level roster. */
  async setRosterEntry(
    _sessionId: SessionId,
    _workspaceRoot: string,
    host: string,
    model: string,
    note: string,
  ): Promise<RecordOutcome> {
    return this.#roster.setRosterEntry(host, model, note)
  }

  /** Remove one `(host, model)` entry from the shared machine-level roster. */
  async removeRosterEntry(
    _sessionId: SessionId,
    _workspaceRoot: string,
    host: string,
    model: string,
  ): Promise<RecordOutcome> {
    return this.#roster.removeRosterEntry(host, model)
  }

  /** Set, replace, or clear the optional one-line machine-level routing policy. */
  async setRosterPolicy(
    _sessionId: SessionId,
    _workspaceRoot: string,
    policy: string,
  ): Promise<RecordOutcome> {
    return this.#roster.setRosterPolicy(policy)
  }

  /**
   * Read every plugin degradation event this workspace holds, verbatim off the engine's own
   * primitive (`gateway/records.ts` carries the door).
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readPluginEvents(sessionId: SessionId, workspaceRoot: string): Promise<readonly PluginEventRecord[]> {
    return this.#records.readPluginEvents(sessionId, workspaceRoot)
  }

  /**
   * Wash out one (cycle, plugin) degradation slot: the explicit dismiss the engine's own primitive
   * takes, idempotent by its own reading (`gateway/records.ts`).
   * @param workspaceRoot - The workspace root to write; an empty string means this session's own root.
   * @param cycle - Which line's slot, by cycle id.
   * @param plugin - Which plugin's slot, by plugin folder name.
   */
  async dismissPluginEvent(sessionId: SessionId, workspaceRoot: string, cycle: string, plugin: string): Promise<RecordOutcome> {
    return this.#records.dismissPluginEvent(sessionId, workspaceRoot, cycle, plugin)
  }

  /**
   * Bring back the session side of the named workspace's layer, verbatim: the per-node note files,
   * the dispatch claims on disk, and which sessions have a live agent in this host right now
   * (`gateway/records.ts` carries the door).
   * @param workspaceRoot - The workspace root to read; an empty string means this session's own root.
   */
  async readSessions(sessionId: SessionId, workspaceRoot: string, options?: SuperworkerReadOptions): Promise<SuperworkerSessionsReading> {
    return this.#records.readSessions(sessionId, workspaceRoot, options)
  }

  /**
   * Dispatch, natively, the cell of one line: the engine lands the plan's launch prompt, this host
   * opens the session through its own opener, and the `started` claim lands with the dispatch
   * (`gateway/consult.ts` carries the opening doors).
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   * @param cycle - Which line this cell sits on, by line id.
   * @param node - Which node to open the session for, by node id.
   */
  async openNodeSession(sessionId: SessionId, workspaceRoot: string, cycle: string, node: string): Promise<SessionOpenOutcome> {
    return this.#consult.openNodeSession(sessionId, workspaceRoot, cycle, node)
  }

  /**
    * Carry one named line forward: the engine re-plans the line and lands the legs it can, on the
    * dispatch relay's own serial chain (`gateway/consult.ts` carries the relay doors).
    * @param workspaceRoot - The workspace to advance the line in, absolute; an empty string means this session's own root.
    * @param cycle - Which line to carry forward, by line id.
    */
  async advanceCycle(sessionId: SessionId, workspaceRoot: string, cycle: string): Promise<SessionOpenOutcome> {
    return this.#consult.advanceCycle(sessionId, workspaceRoot, cycle)
  }

  /**
    * Retry one faulted cell: the engine's own retry clears the stranded ticket and claim, then the
    * dispatch opens the round again (`gateway/consult.ts` carries the relay doors).
    * @param workspaceRoot - The workspace the cell sits in, absolute; an empty string means this session's own root.
    * @param cycle - Which line the cell sits on, by line id.
    * @param node - Which cell to retry, by node id.
    */
  async retryNode(sessionId: SessionId, workspaceRoot: string, cycle: string, node: string): Promise<SessionOpenOutcome> {
    return this.#consult.retryNode(sessionId, workspaceRoot, cycle, node)
  }

  /**
   * Open the consult session the panel's legacy notice links to: one session of this host's own,
   * at the named workspace, whose first instruction is the engine's fixed consult sentence
   * (`gateway/consult.ts` carries the four consult doors).
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   */
  async consultMigration(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    return this.#consult.consultMigration(sessionId, workspaceRoot)
  }

  /**
   * Open the standing corner's route door: one session whose first instruction is the bare
   * `/sw-route` invocation (`gateway/consult.ts`).
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   */
  async consultRoute(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    return this.#consult.consultRoute(sessionId, workspaceRoot)
  }

  /**
   * Open the standing corner's conduct door, the line's own door: the bare `/sw-conduct` as the
   * first instruction (`gateway/consult.ts`).
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   */
  async consultConduct(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    return this.#consult.consultConduct(sessionId, workspaceRoot)
  }

  /**
   * Open a consult session to classify unassigned nodes in the named workspace: the engine's fixed
   * unassigned sentence goes in as the first instruction (`gateway/consult.ts`).
   * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
   */
  async consultUnassigned(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    return this.#consult.consultUnassigned(sessionId, workspaceRoot)
  }

  /**
    * Open the workshop initialization door, for a workspace with no record directory yet: the
    * route skill's own cold start runs `init` there — no host workspace is created, nothing is
    * written into `.superworker/` by this door (`gateway/consult.ts` carries the consult doors).
    * @param workspaceRoot - The workspace to open the session in, absolute; an empty string means this session's own root.
    */
  async consultInit(sessionId: SessionId, workspaceRoot: string): Promise<SessionOpenOutcome> {
    return this.#consult.consultInit(sessionId, workspaceRoot)
  }
}
