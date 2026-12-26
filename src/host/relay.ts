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
 *   re-read sees. A session an external host minted is not tracked here: no
 *   bus event ever carries its id, and the external route carries no completion
 *   feedback into this relay.
 *
 * The relay never throws into the event bus: a refused trigger logs one line
 * and the panel's button reports its own refusal to the reader.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { flattenRelayFaultDetail, open, recordRelayFault, type Executor } from 'superworker-core'
import type { AntigravityDeps } from './antigravity-adapter/machine.ts'
import { antigravityAdapterOf } from './antigravity-adapter/adapter.ts'
import { chainOf } from './chain.ts'
import { codexAdapterOf } from './codex-adapter.ts'
import { BoundedMap, PER_ROOT_STATE_CAP } from './bounded-map.ts'
import { dshAdapterOf, type SessionOpenOutcome } from './dsh-adapter.ts'
import { HOST_REFUSAL_PREFIXES, type HostRefusalCode, type RecordRefusalCode } from './failure.ts'
import type { DispatchFeedback } from './harness-adapter.ts'
import { listenerBook } from './listener.ts'
import {
  busOf,
  logLineOf,
  messageOf,
  nonEmpty,
  workspaceRootOf,
} from './seams.ts'
import {
  antigravityApprovalHandlingOf,
  antigravityLaunchCommandOf,
  dispatchHostOf,
  dispatchTargetHostOf,
  disabledPluginsOf,
} from './settings-readers.ts'
import { shippedPluginsDir } from './skill-paths.ts'

/** The engine handle one dispatch-side call reads: `open`'s own answer, read off the open itself so this file carries no second name for it. */
type EngineHandle = ReturnType<typeof open>

/** The one refusal this layer adds: the engine (or the opener inside it) said no. */
export type DispatchRefusalCode = RecordRefusalCode | 'dispatch-refused'

/**
 * Map adapter/engine error prefixes to structured refusal codes. The prefixes are the shared
 * table's (`failure.ts`), so the words and the prefixes that classify to them have one home; the
 * table's order is the judgement order.
 *
 * The detail that rides out is not verbatim, though: it lands in the core writer's one shape first
 * (`flattenRelayFaultDetail`), so what a panel cell shows and what a relay-fault slot holds are one
 * account — single-line, and never longer than the writer's own ceiling. The classification reads
 * the detail's *leading* word, which flattening cannot move.
 */
export function classifyDispatchFailure(detail: string): {
  readonly ok: false
  readonly code: DispatchRefusalCode
  readonly detail: string
} {
  const named = (Object.keys(HOST_REFUSAL_PREFIXES) as HostRefusalCode[]).find((word) =>
    HOST_REFUSAL_PREFIXES[word].test(detail),
  )
  const cleaned = flattenRelayFaultDetail(detail)
  if (named !== undefined) return { ok: false, code: named, detail: cleaned }
  return { ok: false, code: 'dispatch-refused', detail: cleaned }
}

/** What one dispatch answers: the session it opened, or why it refused. */
export type DispatchOutcome = SessionOpenOutcome & { readonly pendingVisible?: true }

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
 * The one writer of that table: a session this relay opened, and the root + cycle it
 * opened it for.
 */
function remember(session: string | undefined, workspaceRoot: string, cycle: string): void {
  if (session === undefined || session.length === 0 || cycle.length === 0) return
  tracked.set(session, { root: workspaceRoot, cycle })
}

/**
 * The executor seam one dispatch runs through: the adapter the routing knob names — the DSH
 * adapter by factory, the external harness's own adapter when the knob says so — with every
 * session the DSH adapter mints remembered in this relay's table the moment it exists —
 * at the mint, not at the dispatch's return: the first instruction goes in
 * after the mint, so a turn that ends early can reach this host's event bus
 * before any caller has read the dispatch's answer, and a registration made
 * on the answer would lose it. An external host's session is not remembered
 * here: no bus event will ever carry its id.
 *
 * The words layer's tool opens sessions through this same seam, which is why it
 * is exported: a cell opened from a tool call is as real to the plan — and to
 * the trigger — as one the panel's button opened.
 */
export function trackedExecutorOf(ctx: Context, sessionId: SessionId, workspaceRoot: string, feedback?: DispatchFeedback): Executor {
  const config = relayConfigs.get(ctx)
  const launchCommand = antigravityLaunchCommandOf(config)
  const approvalHandling = antigravityApprovalHandlingOf(config)
  let agAdapter: ReturnType<typeof antigravityAdapterOf> | undefined
  let dshAdapter: ReturnType<typeof dshAdapterOf> | undefined
  const agDeps = relayAgDeps.get(ctx)
  const agOf = () => (agAdapter ??= antigravityAdapterOf({
    workspaceRoot,
    ...(agDeps === undefined ? {} : { deps: agDeps }),
    ...(launchCommand === undefined ? {} : { launchCommand }),
    approvalHandling,
    /* The preflight's warning lines are the host's log: structured, one line each, warn level. */
    logWarn: (line) => logLineOf(ctx, 'warn', line),
  }))
  const dshOf = () => (dshAdapter ??= dshAdapterOf(ctx, sessionId, workspaceRoot, (session, cycle) => remember(session, workspaceRoot, cycle)))
  return {
    dispatch: async (request) => {
      const targetHost = dispatchTargetHostOf(request.host, config)
      if (targetHost === 'codex') {
        return codexAdapterOf(workspaceRoot, feedback?.word === 'dispatch', (line) => {
          logLineOf(ctx, 'warn', line)
          feedback?.warn?.(line)
        }).open(request)
      }
      if (targetHost === 'antigravity') {
        return agOf().open(request)
      }
      if (targetHost === 'dsh') {
        return dshOf().open(request)
      }
      throw new Error(`unsupported dispatch host "${targetHost}" (choose "dsh", "antigravity" or "codex")`)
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
const relayAgDeps = new WeakMap<Context, AntigravityDeps>()

function dispatchHandleOf(ctx: Context, sessionId: SessionId, workspaceRoot: string, feedback?: DispatchFeedback): EngineHandle {
  const disabledPlugins = disabledPluginsOf(relayConfigs.get(ctx))
  return open(workspaceRoot, {
    executor: trackedExecutorOf(ctx, sessionId, workspaceRoot, feedback),
    pluginsDir: shippedPluginsDir(),
    /* The harness this process is: the engine reads a cell's route for the host that will open it, so
     * the driving host is what a cell that names none falls through to. */
    drivingHost: 'dsh',
    ...(disabledPlugins.length > 0 ? { disabledPlugins } : {}),
  })
}

/** What a dispatch receipt carries once a session is really out. */
interface OpenedReceipt {
  readonly action?: string
  readonly session?: { readonly sessionId?: string; readonly host?: string; readonly pendingVisible?: boolean }
}

function dispatchOutcomeOf(receipt?: OpenedReceipt): DispatchOutcome {
  return {
    ok: true,
    session: receipt?.session?.sessionId ?? '',
    ...(receipt?.session?.pendingVisible === true ? { pendingVisible: true } : {}),
  }
}

/** Remember whatever a receipt says was opened, the same way the opener's own callback does. */
function rememberReceipt(receipt: OpenedReceipt, workspaceRoot: string, cycle: string): void {
  if (receipt.action !== 'opened') return
  /* A session an external host minted is not this bus's: no event this bus carries will ever name
   * its id, and a seat here would only spend the cap. */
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
    const receipt = await dispatchHandleOf(ctx, sessionId, root, { word: 'dispatch' }).conductor.dispatch({ cycle, node })
    rememberReceipt(receipt, root, cycle)
    return dispatchOutcomeOf(receipt)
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
 * Carry one named line forward: the panel's advance door, on the same process-wide chain as the
 * dispatch door above it. The engine re-plans the line and lands the legs it can — one
 * `conductor.advance`, the same road the relay's own trigger walks — so an advance pressed by hand
 * leaves the same marks as one a turn-end notice carried. A line the plan parks is not a refusal:
 * the answer comes back with no session named, and a rejection the engine did raise rides the
 * shared failure table like any dispatch refusal.
 */
export function advanceCycle(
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
 * Retry one faulted cell: the engine's own retry verb takes the old handoff ticket down and — with
 * `drop: true` — the `started` claim with it, which is what a dead session needs: the claim is what
 * a second dispatch answers `already_open` on, so the cell stays stranded until it goes. The
 * dispatch door then opens the round again, and the new leg's receipt is remembered like any
 * dispatch's. Either step refusing rides the shared failure table; a refused retry opens nothing.
 */
export function retryNode(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: string,
  cycle: string,
  node: string,
): Promise<DispatchOutcome> {
  return chained(async () => {
    const root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, emptyNamed: 'root' })).canonicalRoot()
    try {
      await dispatchHandleOf(ctx, sessionId, root).ledger.cycles.retry(cycle, node, { drop: true })
    } catch (error) {
      return classifyDispatchFailure(messageOf(error))
    }
    return runDispatch(ctx, sessionId, root, cycle, node)
  })
}

/**
 * One engine-touching step, appended to the process-wide chain: a refusal in front does not poison
 * the line, and two entries never interleave their engine calls. The chain idiom is the shared
 * factory's ({@link chainOf}); what this file owns is the process-wide scope of it.
 */
const chained = chainOf()

/**
 * Persist one relay fault on the record: the detail classified through the shared failure table,
 * with the routed host when the config names one. A record that cannot be written is a warn line,
 * never a throw into the trigger.
 *
 * The one write left here is the relay's own: an advance **call** that threw — the plan read, the
 * line resolution, a hold — happens before the engine's writer ran, so no slot exists yet and this
 * is the only account the failure gets. The per-cell failures of a wave that returned are the
 * engine's (`conductor` `noteDispatchFault`, source `advance`, written inside `advance` itself);
 * this layer used to re-write those as source `relay`, which double-counted the slot's counter and
 * overwrote the source word — the one duplicated write path, removed.
 */
async function persistRelayFault(
  ctx: Context,
  root: string,
  cycle: string,
  nodeId: string,
  detail: string,
  source: string,
): Promise<void> {
  const classified = classifyDispatchFailure(detail)
  const host = dispatchHostOf(relayConfigs.get(ctx))
  try {
    await recordRelayFault(root, {
      node: nodeId,
      cycle,
      code: classified.code,
      detail: classified.detail,
      source,
      ...(host.length > 0 ? { host } : {}),
    })
  } catch (error) {
    logLineOf(ctx, 'warn', `could not persist relay fault for ${cycle}/${nodeId}: ${messageOf(error)}`)
  }
}

async function carryLine(
  ctx: Context,
  sessionId: SessionId,
  root: string,
  cycle: string,
  targetNode?: string,
  persistFault = false,
): Promise<DispatchOutcome> {
  try {
    const receipt = await dispatchHandleOf(ctx, sessionId, root).conductor.advance({ cycle })
    for (const cell of receipt.dispatches) rememberReceipt(cell.receipt, root, cycle)
    if (receipt.failures !== undefined && receipt.failures.length > 0) {
      /* No fault is written here: a failure in the receipt rode a wave that returned, and the
         engine's own writer already landed each one in its node's slot (source `advance`). The
         panel reads that slot; a re-write from this side would only double the count. */
      if (receipt.dispatches.length === 0) {
        return classifyDispatchFailure(receipt.failures[0]!.error)
      }
      for (const failure of receipt.failures) {
        logLineOf(ctx, 'warn', `advance partial failure in ${cycle} (${failure.node_id}): ${failure.error}`)
      }
    }
    const first = receipt.dispatches[0]?.receipt
    return dispatchOutcomeOf(first)
  } catch (error) {
    const detail = messageOf(error)
    if (persistFault && targetNode !== undefined) {
      await persistRelayFault(ctx, root, cycle, targetNode, detail, 'relay')
    }
    return classifyDispatchFailure(detail)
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
): Promise<{ readonly root: string; readonly dispatchable: boolean; readonly nodeId?: string }> {
  const root = await (await workspaceRootOf(ctx, { sessionId, named: workspaceRoot, emptyNamed: 'root' })).canonicalRoot()
  const plan = await dispatchHandleOf(ctx, sessionId, root).conductor.next({ cycle })
  const nodeId = 'node_id' in plan ? nonEmpty(plan.node_id) : undefined
  return { root, dispatchable: plan.action === 'dispatch' || plan.action === 'open_node', ...(nodeId === undefined ? {} : { nodeId }) }
}

/**
 * The advance both judges carry a dispatchable line with: one `conductor.advance` on the process
 * chain, and a refusal as a log line, never a throw — the plan's own note (or the panel's button)
 * is where a person acts.
 */
async function carryOrRefuse(
  ctx: Context,
  sessionId: SessionId,
  root: string,
  cycle: string,
  targetNode?: string,
): Promise<JudgeAnswer> {
  const outcome = await chained(() => carryLine(ctx, sessionId, root, cycle, targetNode, true))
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
  const { root, dispatchable, nodeId } = await judgePlanOf(ctx, sessionId, workspaceRoot, cycle)
  if (!dispatchable) return 'wait'
  return carryOrRefuse(ctx, sessionId, root, cycle, nodeId)
}

export function installRelay(
  ctx: Context,
  config?: unknown,
  deps?: { readonly antigravityDeps?: AntigravityDeps },
): () => void {
  relayConfigs.set(ctx, config)
  if (deps?.antigravityDeps !== undefined) relayAgDeps.set(ctx, deps.antigravityDeps)
  const bus = busOf(ctx)
  if (bus === undefined) return () => undefined
  const book = listenerBook()
  const judgeSoon = (id: string, entry: TrackedSession): void => {
    void judge(ctx, id as SessionId, entry.root, entry.cycle).catch((error: unknown) => {
      /* A refused trigger is a log line, never a throw into the event bus:
       * the plan's own note (or the panel's button) is where a person acts. */
      logLineOf(ctx, 'warn', `dispatch relay judged and refused: ${messageOf(error)}`)
    })
  }
  book.keep(bus.on('session/event', (...args: never[]) => {
    const session = args[0] as { id?: unknown } | undefined
    const event = args[1] as { type?: unknown } | undefined
    if (event?.type !== 'turn/end') return
    const id = typeof session?.id === 'string' ? session.id : ''
    const entry = tracked.get(id)
    if (entry === undefined) return
    judgeSoon(id, entry)
  }))
  book.keep(bus.on('session/disposed', (...args: never[]) => {
    const session = args[0] as { id?: unknown } | undefined
    const id = typeof session?.id === 'string' ? session.id : ''
    const entry = tracked.get(id)
    if (entry === undefined) return
    tracked.delete(id)
    judgeSoon(id, entry)
  }))
  return () => {
    book.disposeAll()
  }
}
