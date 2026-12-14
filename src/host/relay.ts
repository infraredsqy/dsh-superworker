/**
 * The dispatch relay: the one path every dispatch of this host half walks,
 * whatever pressed it — the panel's button or the relay itself.
 *
 * One dispatch, in order: the engine's `conductor.dispatch` lands the cell's
 * material (the launch prompt when it is not already on disk), hands the cell
 * to the executor seam, and — only after a session is really out — writes the
 * `started` claim that keeps the plan from counting the cell as dispatchable
 * again. The executor seam is the DSH harness adapter (`dsh-adapter.ts`)
 * hung on the engine: the session, its first instruction and its note are
 * all the adapter's own work, and the claim lands as part of the same
 * dispatch, not beside it.
 *
 * Three guarantees live here, and nowhere else:
 *
 * - **One path.** Both callers walk `dispatchCell`, so a dispatch made by
 *   hand and one made by the relay leave the same marks on disk.
 * - **Serial.** One dispatch at a time, process-wide, whatever triggered it:
 *   every call joins the same chain. The engine's own claim check is still
 *   the guard against a second session (two calls for one cell resolve to
 *   `already_open`), and the chain keeps the calls from even interleaving.
 * - **The trigger.** The relay listens to the two ways one of its own sessions
 *   stops running: `turn/end` of a session **this host opened** (tracked here
 *   when a dispatch returns), and the host's `session/disposed` — a session
 *   that crashed, was stopped, or ran out of context never reaches the first
 *   one, and a line parked on that cell would wait for a person forever.
 *   Either notice re-reads the plan read-only and carries the line on when the
 *   plan asks for it — claim the free slots, land each cell's material, open
 *   one session per cell (`conductor.advance`), or park a line with nothing
 *   left. The judgement is the same one for both, so a plan that says `wait`
 *   is never overridden and a second notice for a session already judged
 *   cannot open a second time: the claim the first pass wrote is what the
 *   re-read sees.
 *   A third trigger arrives from outside this host: when the routing knob
 *   names the external harness, the dispatches this seam opens there are
 *   registered with the stop bridge (`stop-bridge.ts`), whose callback door and
 *   low poll knock with the same judge — the bus never hears of those sessions
 *   at all, so the bridge is the only road their completion can arrive on.
 *   That road is error-aware: the notice a knock carries may name why the
 *   upstream round ended (`terminationReason`), and an `ERROR` — the one word
 *   the cross-harness probes read as transient (roadmap B5) — walks a bounded
 *   same-host recovery chain before the cell gives up on that host: re-dispatch
 *   the same cell after a backoff wait, a bounded number of times; then switch
 *   through the configured fallback models on that same host, one each; then
 *   stop cleanly in place with no cross-host fallback. Every other word — the
 *   budget gate `TERMINAL_CUSTOM_HOOK`, `MAX_INVOCATIONS`, an unknown word — is
 *   observed in the log and judged plainly, never retried: a cell whose round
 *   was cut by a gate must not be driven into that gate again and again.
 *
 * The relay never throws into the event bus: a refused trigger logs one line
 * and the panel's button reports its own refusal to the reader.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { open, type Executor } from 'superworker-core'
import { antigravityAdapterOf } from './antigravity-adapter/adapter.ts'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { dshAdapterOf, type SessionOpenOutcome } from './dsh-adapter.ts'
import type { RecordRefusalCode } from './failure.ts'
import type { ExternalStopHandle } from './stop-bridge.ts'
import {
  antigravityApprovalHandlingOf,
  antigravityLaunchCommandOf,
  antigravityErrorBackoffMsOf,
  antigravityErrorRetryLimitOf,
  antigravityFallbackModelsOf,
  busOf,
  boundedErrorTextOf,
  dispatchHostOf,
  disabledPluginsOf,
  logLineOf,
  messageOf,
  workspaceRootOf,
} from './seams.ts'
import { shippedPluginsDir } from './skill-paths.ts'

/** The engine handle one dispatch-side call reads: `open`'s own answer, read off the open itself so this file carries no second name for it. */
type EngineHandle = ReturnType<typeof open>

/** The one refusal this layer adds: the engine (or the opener inside it) said no. */
export type DispatchRefusalCode = RecordRefusalCode | 'dispatch-refused'

/** Map adapter/engine error prefixes to structured refusal codes while keeping detail verbatim. */
export function classifyDispatchFailure(detail: string): {
  readonly ok: false
  readonly code: DispatchRefusalCode
  readonly detail: string
} {
  if (/^project-not-mapped\b/i.test(detail)) {
    return { ok: false, code: 'host-workspace-unregistered', detail }
  }
  if (/^(?:no-hub|sidecar-unreachable|host-offline)\b/i.test(detail)) {
    return { ok: false, code: 'host-offline', detail }
  }
  if (/^(?:sidecar-auth|sidecar-unauthorized)\b/i.test(detail)) {
    return { ok: false, code: 'host-auth-failed', detail }
  }
  if (/^approval-required\b/i.test(detail)) {
    return { ok: false, code: 'host-approval-required', detail }
  }
  return { ok: false, code: 'dispatch-refused', detail }
}

/** What one dispatch answers: the session it opened, or why it refused. */
export type DispatchOutcome = SessionOpenOutcome

/**
 * The sessions this host dispatched, by id, with the workspace root and cycle the
 * dispatch named. Remembering the cycle alongside the root lets the relay judge and
 * carry each line independently when several lines run side by side, without any
 * persisted default-cycle pointer.
 *
 * The table is bounded on the same terms as this half's other per-root tables ({@link BoundedMap}):
 * a long-lived host keeps meeting new sessions, and until the bound arrived this table only ever
 * grew — `session/disposed` is the one notice that removes an entry, and a session that never sends
 * one kept its seat for the whole process. Past the cap the least recently used entry gives way, so
 * the growth has an end; the cap is generous enough (128 sessions) that no real deployment reaches
 * it, and a seat it did take is a session whose turn-end notice the relay can no longer judge.
 */
interface TrackedSession {
  readonly root: string
  readonly cycle: string
}

const tracked = new BoundedMap<string, TrackedSession>(PER_ROOT_STATE_CAP)

/**
 * The stop bridge armed for this context, when the entry installed one: the seat the routed seam
 * registers an externally opened session with (and reads that bridge's adapter seams from).
 * Type-only import above — the bridge module imports this file's judge at runtime, and this file
 * carries no runtime import of the bridge, so the two modules load in either order.
 */
const stopBridges = new WeakMap<Context, ExternalStopHandle>()

/**
 * The wait one backoff step takes, per context: the factory is a real timer,
 * and a test's rig swaps this so the recovery chain's timing is counted, never
 * slept. Set by {@link installRelay}'s recovery seat.
 */
const recoveryDelays = new WeakMap<Context, (ms: number) => Promise<void>>()

/**
 * One cell's recovery ledger, per context: how many of its same-model retries
 * and fallback-model switches the chain has spent. Keyed by `cycle/node` and
 * bounded like every per-root table here — the counts are what make the chain
 * bounded *across* notices, not only within one: each stop notice spends one
 * stage at most, and a persistently broken upstream walks the stages once per
 * cell, then lives on this host.
 */
interface CellRecovery {
  readonly attempts: number
  readonly modelIndex: number
}

const recoveryBudgets = new WeakMap<Context, BoundedMap<string, CellRecovery>>()

/**
 * The one writer of that table: a session this relay opened, and the root + cycle it
 * opened it for.
 */
function remember(session: string | undefined, workspaceRoot: string, cycle: string): void {
  if (session === undefined || session.length === 0 || cycle.length === 0) return
  tracked.set(session, { root: workspaceRoot, cycle })
}

/**
 * The in-flight dispatch, process-wide: each call is appended to the tail of
 * the previous one, so two triggers never interleave their engine calls. A
 * refusal in front does not poison the line — the next call runs anyway.
 */
let inFlight: Promise<unknown> = Promise.resolve()

/**
 * The executor seam one dispatch runs through: the adapter the routing knob names — the DSH
 * adapter by factory, the external harness's own adapter when the knob says so — with every
 * session the DSH adapter mints remembered in this relay's table the moment it exists —
 * at the mint, not at the dispatch's return: the first instruction goes in
 * after the mint, so a turn that ends early can reach this host's event bus
 * before any caller has read the dispatch's answer, and a registration made
 * on the answer would lose it. An external host's session is registered at its
 * answer instead, with the stop bridge: no bus event will ever carry its id.
 *
 * The words layer's tool opens sessions through this same seam, which is why it
 * is exported: a cell opened from a tool call is as real to the plan — and to
 * the trigger — as one the panel's button opened.
 */
export function trackedExecutorOf(ctx: Context, sessionId: SessionId, workspaceRoot: string): Executor {
  const bridge = stopBridges.get(ctx)
  const config = relayConfigs.get(ctx)
  const launchCommand = antigravityLaunchCommandOf(config)
  const approvalHandling = antigravityApprovalHandlingOf(config)
  let agAdapter: ReturnType<typeof antigravityAdapterOf> | undefined
  let dshAdapter: ReturnType<typeof dshAdapterOf> | undefined
  const agOf = () => (agAdapter ??= antigravityAdapterOf({
    workspaceRoot,
    ...(bridge?.adapterDeps === undefined ? {} : { deps: bridge.adapterDeps }),
    ...(launchCommand === undefined ? {} : { launchCommand }),
    approvalHandling,
    /* The preflight's warning lines are the host's log: structured, one line each, warn level. */
    logWarn: (line) => logLineOf(ctx, 'warn', line),
  }))
  const dshOf = () => (dshAdapter ??= dshAdapterOf(ctx, sessionId, workspaceRoot, (session, cycle) => remember(session, workspaceRoot, cycle)))
  return {
    dispatch: async (request) => {
      const targetHost = request.host !== undefined && request.host.length > 0 ? request.host : dispatchHostOf(config)
      if (targetHost === 'antigravity') {
        const opened = await agOf().open(request)
        if (opened.host === 'antigravity') {
          bridge?.register(opened.sessionId ?? '', workspaceRoot, request.cycle ?? '', request.node ?? '')
        }
        return opened
      }
      if (targetHost === 'dsh') {
        return dshOf().open(request)
      }
      throw new Error(`unsupported dispatch host "${targetHost}" (this host supports "dsh" and "antigravity")`)
    },
  }
}

/**
 * The engine handle one dispatch-side call reads: the opener seam above, the
 * plugin folder this package ships (so the shipped plugin set — the `issue`
 * command surface and the two closing guards — answers here too, the same set
 * the skills placement reads; a project's own `plugins/` folder is not
 * consulted through this path), and the one table that remembers what it
 * opened. Every dispatch-side call — `dispatch`, `advance`, the read-only
 * `next` — builds its handle here, so the option set has one spelling.
 */
const relayConfigs = new WeakMap<Context, unknown>()

function dispatchHandleOf(ctx: Context, sessionId: SessionId, workspaceRoot: string, executor?: Executor): EngineHandle {
  const disabledPlugins = disabledPluginsOf(relayConfigs.get(ctx))
  return open(workspaceRoot, {
    executor: executor ?? trackedExecutorOf(ctx, sessionId, workspaceRoot),
    pluginsDir: shippedPluginsDir(),
    ...(disabledPlugins.length > 0 ? { disabledPlugins } : {}),
  })
}

/** What a dispatch receipt carries once a session is really out. */
interface OpenedReceipt {
  readonly action?: string
  readonly session?: { readonly sessionId?: string; readonly host?: string }
}

/** Remember whatever a receipt says was opened, the same way the opener's own callback does. */
function rememberReceipt(receipt: OpenedReceipt, workspaceRoot: string, cycle: string): void {
  if (receipt.action !== 'opened') return
  /* A session an external host minted is the stop bridge's table, not this bus's: no event this
   * bus carries will ever name its id, and a seat here would only spend the cap. */
  const host = receipt.session?.host
  if (host !== undefined && host !== 'dsh') return
  remember(receipt.session?.sessionId, workspaceRoot, cycle)
}

/** The dispatch itself, at the one canonical spelling the entry took off the seam. */
async function runDispatch(
  ctx: Context,
  sessionId: SessionId,
  root: string,
  cycle: string,
  node: string,
): Promise<DispatchOutcome> {
  try {
    const receipt = await dispatchHandleOf(ctx, sessionId, root).conductor.dispatch({ cycle, node })
    rememberReceipt(receipt, root, cycle)
    return { ok: true, session: receipt.session?.sessionId ?? '' }
  } catch (error) {
    return classifyDispatchFailure(messageOf(error))
  }
}

/**
 * Dispatch one cell of one line: the one path the panel's button and the
 * relay both walk. Calls join the process-wide chain, so a dispatch that is
 * already in flight finishes (session opened, claim written) before this one
 * reaches the engine — and for the same cell, the engine's own claim check
 * answers `already_open` instead of opening a second session.
 *
 * Each door takes the canonical spelling once, at its own entry, off the one seam function
 * (`canonicalRootOf`), and it is the string the engine's handle, the opener's queue key and `cwd`,
 * and the relay's own memory all carry. Over one dispatch trigger chain it is taken exactly twice,
 * each time at its own door and both times off that same function: the trigger's entry (`judge`)
 * and the opener's (`openNodeSession`). Below the entries this layer spells nothing — `runDispatch`
 * and `carryLine` carry the root they were handed — and the relay suite pins the count: a realpath
 * spy in `tests/host-relay.test.mjs` holds it at two, with the two caller frames named.
 *
 * The root this door was handed is the root it uses, empty included: `emptyNamed: 'root'` is what
 * says so at the seam, and an empty root stays empty here — the engine refuses it on the spot.
 * Spelling the check at this call site instead would be one door carrying a fallback order of its own.
 */
export function dispatchCell(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
  node: string,
): Promise<DispatchOutcome> {
  return chained(async () => {
    const root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, emptyNamed: 'root' })).canonicalRoot()
    return runDispatch(ctx, sessionId, root, cycle, node)
  })
}

/**
 * Carry one line a step, on the host's own executor: the applier's work (`plan` → claim the free
 * slots → land the material → open a session per cell → park a stopped line) is the engine's
 * `advance`, and this is the host's one caller of it. Calls join the process-wide chain for the same
 * reason `dispatchCell` does: two triggers never interleave their engine calls.
 *
 * The root handed in is the spelling the engine handle, the opener and the relay's memory all carry;
 * the seam's canonical spelling is taken once on the way in, and `judge` — which already holds a
 * canonical root off the dispatch that tracked it — enters below that step instead of re-spelling it.
 *
 * Like `dispatchCell`, this door uses the root it was handed, empty included (`emptyNamed: 'root'`):
 * an empty root is refused by the engine, not widened into the calling session's own workspace here.
 */
export function advanceLine(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
): Promise<DispatchOutcome> {
  return chained(async () => {
    const root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, emptyNamed: 'root' })).canonicalRoot()
    return carryLine(ctx, sessionId, root, cycle)
  })
}

/**
 * One engine-touching step, appended to the process-wide chain: a refusal in front does not poison
 * the line, and two entries never interleave their engine calls.
 */
function chained<T>(step: () => Promise<T>): Promise<T> {
  const mine = inFlight.then(step, step)
  inFlight = mine.then(() => undefined, () => undefined)
  return mine
}

/**
 * One advance at an already-canonical root: no spelling is taken here, and none is taken below —
 * this is the shape both the entered advance and the trigger's own judgement call.
 */
async function carryLine(
  ctx: Context,
  sessionId: SessionId,
  root: string,
  cycle: string,
): Promise<DispatchOutcome> {
  try {
    const receipt = await dispatchHandleOf(ctx, sessionId, root).conductor.advance({ cycle })
    for (const cell of receipt.dispatches) rememberReceipt(cell.receipt, root, cycle)
    if (receipt.failures !== undefined && receipt.failures.length > 0) {
      if (receipt.dispatches.length === 0) {
        return classifyDispatchFailure(receipt.failures[0]!.error)
      }
      for (const failure of receipt.failures) {
        logLineOf(ctx, 'warn', `advance partial failure in ${cycle} (${failure.node_id}): ${failure.error}`)
      }
    }
    const first = receipt.dispatches[0]?.receipt
    return { ok: true, session: first?.session?.sessionId ?? '' }
  } catch (error) {
    return classifyDispatchFailure(messageOf(error))
  }
}

/** What one judge did with the plan it read: carried the line on, or found the plan saying wait, or could not. */
type JudgeAnswer = 'advanced' | 'wait' | 'refused'

/**
 * The plan read both judges share: the root settled to its one canonical spelling, and whether the
 * plan asks for a step (`dispatch` / `open_node` to open or claim the next cell). Every other
 * action — `wait`, `stop_pipeline`, `ask_user`, no line yet — reads as "nothing to carry".
 */
async function judgePlanOf(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
): Promise<{ readonly root: string; readonly dispatchable: boolean }> {
  const root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, emptyNamed: 'root' })).canonicalRoot()
  const plan = await dispatchHandleOf(ctx, sessionId, root).conductor.next({ cycle })
  return { root, dispatchable: plan.action === 'dispatch' || plan.action === 'open_node' }
}

/**
 * The advance both judges carry a dispatchable line with: one `conductor.advance` on the process
 * chain, and a refusal as a log line, never a throw — the plan's own note (or the panel's button)
 * is where a person acts.
 */
async function carryOrRefuse(ctx: Context, sessionId: SessionId, root: string, cycle: string): Promise<JudgeAnswer> {
  const outcome = await chained(() => carryLine(ctx, sessionId, root, cycle))
  if (!outcome.ok) {
    logLineOf(ctx, 'warn', `dispatch relay could not advance ${cycle}: ${outcome.detail ?? outcome.code}`)
    return 'refused'
  }
  return 'advanced'
}

/**
 * The relay's answer to either bus notice: read the plan read-only, and carry the line on when the
 * plan asks for it. A plan that says `wait` is never overridden — the ticket owed, or the session
 * already out, is the caller's business — so a dead cell cannot be driven through, and the two
 * notices cannot double-dispatch: the first pass writes the claim the second one reads.
 *
 * The root arrives from the relay's own table, whose spelling depends on whoever opened the session:
 * a dispatch wrote the canonical spelling in, while a session the agent-facing tool opened was
 * remembered under the spelling its caller used. So the trigger settles it once, off the one seam,
 * before the plan read — and the advance below enters at that same spelling, with nothing
 * re-deriving it.
 *
 * The table never holds an empty root (`remember` drops those), so `emptyNamed: 'root'` changes no
 * answer here; it states the same door as the two entries above, and keeps this trigger from being
 * the one place in this file where an empty name would be read as "not named".
 */
async function judge(ctx: Context, sessionId: SessionId, workspaceRoot: string, cycle: string): Promise<JudgeAnswer> {
  const { root, dispatchable } = await judgePlanOf(ctx, sessionId, workspaceRoot, cycle)
  if (!dispatchable) return 'wait'
  return carryOrRefuse(ctx, sessionId, root, cycle)
}

/**
 * One external completion notice, judged: the answer the stop bridge maps its decisions onto.
 * `settled` — the judge carried the line on (or parked it), `wait` — the plan says wait,
 * `refused` — the advance could not run. The caller decides what each answer means for its own
 * watch; the judge itself is the same one the bus triggers run, canonical root included.
 */
export type ExternalJudgeOutcome = 'settled' | 'wait' | 'refused'

/**
 * The upstream words one knock may carry besides the fact of the stop: why the round ended, and
 * the error text the app's `Stop` hook passes through. Both optional — an older hook names
 * neither — and the text is already bounded by the door that parsed it.
 */
export interface ExternalStopNotice {
  readonly terminationReason?: string
  readonly error?: string
}

/**
 * The one upstream reason the recovery treats as transient: the cross-harness probes' own reading
 * (roadmap B5) — a round that died on the environment (region, proxy, quota) may succeed on the
 * next attempt, so the chain re-dispatches it. Every other word is terminal on this road: the
 * budget gate `TERMINAL_CUSTOM_HOOK`, `MAX_INVOCATIONS`, `NO_TOOL_CALL`'s normal end, and any
 * word a newer app coins — observed, judged, never retried.
 */
export const RETRYABLE_TERMINATION_REASON = 'ERROR'

/**
 * One external completion notice, judged: the answer the stop bridge maps its decisions onto.
 * `settled` — the judge carried the line on (or parked it), `wait` — the plan says wait,
 * `refused` — the advance could not run. The caller decides what each answer means for its own
 * watch; the judge itself is the same one the bus triggers run, canonical root included.
 *
 * The notice is what makes this judge error-aware. The plan decides first, exactly as the bus
 * judges do: a plan that says dispatch means the cell closed and the next leg is due, and no
 * upstream word re-opens a closed cell. A plan that says wait means the round ended without
 * closing it — and there, and only there, an `ERROR` notice walks the bounded recovery chain
 * below, while any other reason (or no notice at all) is the plain `wait` it always was.
 */
export async function judgeExternalStop(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
  notice?: ExternalStopNotice,
  node?: string,
): Promise<ExternalJudgeOutcome> {
  const { root, dispatchable } = await judgePlanOf(ctx, sessionId, workspaceRoot, cycle)
  const reason = notice?.terminationReason
  const summary = notice?.error === undefined ? '' : ` error="${boundedErrorTextOf(notice.error)}"`
  const retriable = reason === RETRYABLE_TERMINATION_REASON
  if (reason !== undefined) {
    /* The one observable line every reasoned notice leaves, retriable or not, carried or spent:
     * the upstream word and its bounded error summary are the facts a person reads the line's
     * state through. */
    logLineOf(ctx, 'info', `external stop ${sessionId} on ${cycle}: terminationReason=${reason} retriable=${retriable ? 'yes' : 'no'}${summary}`)
  }
  if (dispatchable) {
    const answer = await carryOrRefuse(ctx, sessionId, root, cycle)
    return answer === 'advanced' ? 'settled' : answer
  }
  if (reason === undefined) return 'wait'
  if (!retriable || node === undefined || node.length === 0) return 'wait'
  let configuredHost: string | undefined
  try {
    const reading = await dispatchHandleOf(ctx, sessionId, root).config.get('host', { node })
    if (typeof reading.value === 'string' && reading.value.length > 0) configuredHost = reading.value
  } catch {
    /* A missing node/cycle reading falls back to the driving host setting below. */
  }
  const effectiveHost = configuredHost ?? dispatchHostOf(relayConfigs.get(ctx))
  if (effectiveHost !== 'antigravity') return 'wait'
  return recoverCell(ctx, sessionId, root, cycle, node, summary)
}

/** The factory wait: one real timer, unref'd, so a backoff in flight never holds the process up. */
function realDelay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref()
  })
}

/**
 * The bounded same-host recovery chain one errored cell walks, one stage per notice:
 *
 * 1. `antigravityErrorRetryLimit` re-dispatches on the model the cell already had, each preceded
 *    by an `antigravityErrorBackoffMs` wait — the transient environment's chance to heal;
 * 2. then each route of `antigravityFallbackModels`, in order, one attempt each, same wait ahead;
 * 3. once that chain is spent, the cell stops in place (`'wait'`) with no cross-host fallback —
 *    preserving the node's assigned host contract for human intervention.
 *
 * The per-cell ledger is what bounds the chain *across* notices: each stage spends one counter,
 * and a spent counter never comes back, so a persistently broken upstream is re-dispatched at
 * most `limit + models.length` times per cell, ever. Every stage goes through the engine's
 * `conductor.dispatch` (the same marks a routed dispatch leaves), and the dead session's claim
 * comes down first through the engine's own retry verb — the one that exists for exactly this:
 * a session that died with the cell still in its hand.
 */
async function recoverCell(
  ctx: Context,
  sessionId: SessionId,
  root: string,
  cycle: string,
  node: string,
  summary: string,
): Promise<ExternalJudgeOutcome> {
  const config = relayConfigs.get(ctx)
  const limit = antigravityErrorRetryLimitOf(config)
  const models = antigravityFallbackModelsOf(config)
  const backoffMs = antigravityErrorBackoffMsOf(config)
  const delay = recoveryDelays.get(ctx) ?? realDelay
  let budgets = recoveryBudgets.get(ctx)
  if (budgets === undefined) {
    budgets = new BoundedMap<string, CellRecovery>(PER_ROOT_STATE_CAP)
    recoveryBudgets.set(ctx, budgets)
  }
  const cellLabel = `${cycle}/${node}`
  const key = `${root}\0${cellLabel}`
  const spent = budgets.get(key) ?? { attempts: 0, modelIndex: 0 }
  const redispatchOnAntigravity = (stage: string, model: string | undefined): Promise<ExternalJudgeOutcome> =>
    chained(async () => {
      try {
        const handle = dispatchHandleOf(ctx, sessionId, root)
        await handle.ledger.cycles.retry(cycle, node, { drop: true })
        const receipt = await handle.conductor.dispatch({ cycle, node, ...(model === undefined ? {} : { model }) })
        logLineOf(ctx, 'info', `dispatch relay recovery ${cellLabel}: ${stage} — the cell re-dispatched (${receipt.action})`)
        return 'settled'
      } catch (error) {
        logLineOf(ctx, 'warn', `dispatch relay recovery ${cellLabel}: ${stage} refused — ${messageOf(error)}`)
        return 'refused'
      }
    })
  if (spent.attempts < limit) {
    budgets.set(key, { ...spent, attempts: spent.attempts + 1 })
    if (backoffMs > 0) await delay(backoffMs)
    return redispatchOnAntigravity(`retry ${spent.attempts + 1}/${limit} after ${backoffMs}ms backoff`, undefined)
  }
  if (spent.modelIndex < models.length) {
    const model = models[spent.modelIndex] ?? ''
    budgets.set(key, { ...spent, modelIndex: spent.modelIndex + 1 })
    if (backoffMs > 0) await delay(backoffMs)
    return redispatchOnAntigravity(`fallback model ${model} (${spent.modelIndex + 1}/${models.length}) after ${backoffMs}ms backoff`, model)
  }
  logLineOf(
    ctx,
    'warn',
    `dispatch relay recovery ${cellLabel}: antigravity recovery spent (${limit} same-model retries, ${spent.modelIndex}/${models.length} fallback models; terminationReason=${RETRYABLE_TERMINATION_REASON}${summary}) — stopping on this host with no cross-host fallback`,
  )
  return 'wait'
}

/**
 * Arm the triggers: the two notices one of this host's own sessions can leave
 * behind, each judged the same way.
 *
 * - `turn/end` says the session finished a round; the line carries on after it.
 * - `session/disposed` says the session left the host's store — it crashed, was
 *   stopped, or ran out of context, so no `turn/end` is ever coming. The entry
 *   leaves the tracked table (that session can never answer again) and the same
 *   judge runs: the plan decides, and a cell a `turn/end` already carried on is
 *   now blocked by its own claim.
 *
 * A host without an event surface (`ctx.on`) takes nothing — the button still
 * works, only the automatic relay is absent. When a stop bridge is handed in,
 * its seat is armed alongside (the routed seam registers external sessions
 * with it); the returned disposer still takes only the bus listeners back —
 * the bridge's own dispose is the entry's to call. The recovery seat is the
 * judge's timing seam: a rig that hands one in swaps the backoff wait, so the
 * chain's timing is counted rather than slept.
 */
export interface RelayRecoveryDeps {
  /** The wait one backoff step takes. Absent is the real timer. */
  readonly delay?: (ms: number) => Promise<void>
}

export function installRelay(
  ctx: Context,
  config?: unknown,
  stopBridge?: ExternalStopHandle,
  recovery?: RelayRecoveryDeps,
): () => void {
  relayConfigs.set(ctx, config)
  if (stopBridge !== undefined) stopBridges.set(ctx, stopBridge)
  if (recovery?.delay !== undefined) recoveryDelays.set(ctx, recovery.delay)
  const bus = busOf(ctx)
  if (bus === undefined) return () => undefined
  const offs: (() => void)[] = []
  const keep = (off: unknown): void => {
    if (typeof off === 'function') offs.push(off as () => void)
  }
  const judgeSoon = (id: string, entry: TrackedSession): void => {
    void judge(ctx, id as SessionId, entry.root, entry.cycle).catch((error: unknown) => {
      /* A refused trigger is a log line, never a throw into the event bus:
       * the plan's own note (or the panel's button) is where a person acts. */
      logLineOf(ctx, 'warn', `dispatch relay judged and refused: ${messageOf(error)}`)
    })
  }
  keep(bus.on('session/event', (...args: never[]) => {
    const session = args[0] as { id?: unknown } | undefined
    const event = args[1] as { type?: unknown } | undefined
    if (event?.type !== 'turn/end') return
    const id = typeof session?.id === 'string' ? session.id : ''
    const entry = tracked.get(id)
    if (entry === undefined) return
    judgeSoon(id, entry)
  }))
  keep(bus.on('session/disposed', (...args: never[]) => {
    const session = args[0] as { id?: unknown } | undefined
    const id = typeof session?.id === 'string' ? session.id : ''
    const entry = tracked.get(id)
    if (entry === undefined) return
    tracked.delete(id)
    judgeSoon(id, entry)
  }))
  return () => {
    for (const off of offs) off()
  }
}
