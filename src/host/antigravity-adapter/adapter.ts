/**
 * The Antigravity implementation of the harness adapter contract (`harness-adapter.ts`): how the
 * Antigravity desktop app on this machine opens the sessions the pipeline drives — with no Python
 * and no CLI wrapper, straight through the app's own language-server door (the hub road).
 *
 * The door is found, not configured: the app drops a `hub_<port>.json` discovery file under
 * `~/.gemini/antigravity/daemon/` carrying `pid / httpPort / httpsPort / lsVersion / csrfToken`,
 * and it never cleans the old ones up — one app restart adds a file, and a dead file's pid number
 * can even be recycled by an unrelated process. Discovery therefore walks the files newest to
 * oldest and validates each candidate along the one chain that leaves no trap open: the pid must
 * be a live process, the `httpPort` must actually be listened by *that* pid, `/healthz` must
 * answer 200 with no credentials at all, and a `ListConversations` call bearing the file's
 * `csrfToken` must answer 200 — the last step is what proves the listener is this file's language
   * server and not a squatter. The first candidate that survives the whole chain is the hub; when
   * none survives, the refusal names the directory and every candidate's own reason, so an offline
   * app says what it means instead of hanging.
   *
   * Since the Phase 3 sidecar this road is the fallback, not the preference. The Antigravity
   * plugin's own sidecar writes a stable machine-local `sidecar-discovery.json` — pid, loopback
   * port, bearer token, protocol version — when its control plane starts listening, and removes
   * it at exit. Discovery reads that one file and validates it along the same no-trap chain: the
   * pid must be a live process, and a `GET /health` bearing the file's token must answer the
   * envelope's `ok` with *this file's* pid — the token proves the listener is the sidecar the
   * file names, and the pid closes the recycled-pid trap. A file that is absent, unreadable,
   * malformed, pid-dead, or probe-failed is a skip whose detail names the reason, and the hub road
   * above proceeds unchanged — a deployment without the sidecar reads exactly as before. When a
   * sidecar survives the chain it takes the roads: `open` registers the workspace and creates the
   * session through the control plane, `wake` and `status` and `stop` ride the session endpoints
   * (the controlled cancel the hub never had), and the brain-transcript `usage` needs no road at
   * all. The one skip that is not a skip is the bearer token: a file without a usable token, or a
   * 401 from the control plane, is answered as an auth error — never by silently re-opening the
   * work on the undocumented hub channel.
   *
   * Every loopback call rides this module's own HTTP seam, which is plain `node:http` with
 * `agent: false` — Node's HTTP client never consults `http_proxy` / `https_proxy` /
 * `NODE_USE_ENV_PROXY`, so a shell that routes the wider internet through a proxy cannot hijack
 * requests aimed at 127.0.0.1. Going through `fetch` here would silently inherit exactly that
 * proxy chain; that is the one environment trap this seam exists to close.
 *
 * The session a dispatch opens is bound to an Antigravity project, and the project is found by
 * mapping the workspace root over `~/.gemini/config/projects/*.json` — each project that was ever
 * opened in the app carries its folder as `projectResources.resources[].gitFolder.folderUri` (a
 * `file://` URI whose drive colon arrives percent-encoded, e.g. `file:///c%3A/Users/...`). A
 * worktree lives inside its main checkout, so the mapping matches containment, not equality: the
 * deepest project folder that holds the root wins. A root no project claims is a refusal with the
 * fix in its sentence — the folder has to be opened in the app once — because dispatching into a
 * guessed project would open work in somebody else's workspace.
 *
 * `open` posts `CreateConversation` with the prompt (and the model when the dispatch names one, in
 * the platform's own id spelling — this adapter does not translate the engine's `provider/model`
 * routes) and answers the receipt the moment the conversation id comes back: the run starts with
 * the prompt, and how the round goes is the conversation's business, never this call's answer.
 * `status` reads `GetConversation`'s `runState` off the live hub. `wake` is the platform's one
 * plain send-message road — the app's own `agentapi` CLI, addressed with the hub's port and token —
   * and it guards the two conversations a message must never be dropped on: one that has not run its
   * first round (no brain transcript yet — the message would only queue there and hang forever) and
 * one that is not idle; the delivered text is marked as a pipeline rework so the system-injected
 * `[Message]` states where it came from. `usage` reads the conversation's `transcript_full.jsonl`
 * straight off the brain directory — no model call, the transcript's own token counts are the
   * reading — and refuses rather than fabricates when the file is missing or broken. `stop` rides
   * the sidecar's `/sessions/stop` when that road is taken, and stays not-carried on the hub road —
   * an outside process holding no cancel of its own.
 *
 * The brain directory is where the app keeps one log tree per conversation ever run on this
 * machine — `brain/<id>/.system_generated/logs/transcript_full.jsonl` under the same
 * `~/.gemini/antigravity/` root the hub files sit in. Both `wake`'s ran-once guard and `usage`'s
 * sums read it through the same file seams discovery reads the hub files with; a root that does
 * not exist is the honest refusal, never a guessed path.
 *
 * When no hub is alive and the settings name a launch command, `open` and `wake` pull the app up
 * through it (hidden child, no console window) and poll discovery on an interval inside a bounded
 * timeout; the poll *is* the `/healthz` road, every round re-walking the same validation chain.
 * With no command configured the offline refusal above stays the whole answer.
 *
 * Every dispatch this adapter lets through first walks one permission preflight (the B4 guard):
 * before a conversation is created — and before a rework message is dropped into one — the adapter
 * reads the `commandExecutionPolicy` in force through the app's own `agentapi
 * get-conversation-metadata` road. A new session inherits the person's preset, and no conversation
 * exists yet to ask, so `open` reads the policy off a conversation the hub's list already names —
 * the validation walk's own `ListConversations` answer, no second call; `wake` asks the target
 * conversation's own metadata, which is the exact fact. A policy the module knows as unattended
 * (`TURBO`) passes in silence; a policy word that is clearly an approval-requiring value is said
 * out loud in a structured `warn` line, and the dispatch then follows the configured handling:
 * the factory `warn` dispatches anyway, `refuse` refuses it by name before any session or message
 * exists. Every reading without an effective value to judge — CLI missing, LS unreachable, the
 * key absent, or the empty word the machine records as "no explicit policy" — warns and degrades
 * to allow in both handlings: the refusal is for policies, not for machines that said nothing,
 * and the one thing the preflight never does is block the host on its own account.
 */

import type { DispatchRequest, OpenedSession } from 'superworker-core'
import type { HarnessAdapter, HarnessSessionRef, HarnessStatusReading, HarnessUsageReading, HarnessVerbOutcome } from '../harness-adapter.ts'
import type { AntigravityApprovalHandling } from '../settings-fields.ts'
import { conversationCall, conversationIdOf, conversationRunState, discoverHub, ensureHub } from './hub.ts'
import { defaultAntigravityDeps, type AntigravityDeps, type ChildRunAnswer, type LoopbackResponse } from './machine.ts'
import { dispatchApprovalPreflight } from './preflight.ts'
import { agentCliPath, brainTranscriptPath } from './paths.ts'
import { projectIdForRoot } from './project.ts'
import { bound, messageOf } from './reading.ts'
import { discoverSidecar, openThroughSidecar, sidecarSessionState, stopThroughSidecar, wakeThroughSidecar } from './sidecar.ts'
import { REWORK_MARKER, verbRefused } from './verbs.ts'
export interface AntigravityAdapterOptions {
  /** The workspace the dispatch works: the root whose project the session is bound to. */
  readonly workspaceRoot: string
  /** Stand-in machine seams; absent reads the real machine through {@link defaultAntigravityDeps}. */
  readonly deps?: AntigravityDeps
  /**
   * The command that may pull the desktop app back up when a call finds no alive hub, exactly as
   * the settings spell it. Absent or blank is "never launch": the offline refusal stays the whole
   * answer. Read off the settings by the seam (`antigravityLaunchCommandOf` in `seams.ts`), never
   * guessed here.
   */
  readonly launchCommand?: string
  /**
   * The sidecar discovery file to read, when the default location (the installed plugin's data
   * directory under the home) does not hold it. Absent reads the default path off the machine
   * seams; the sidecar itself spells that factory layout.
   */
  readonly sidecarDiscoveryFile?: string
  /**
   * What a dispatch does when the preflight reads a policy word that is clearly an
   * approval-requiring value: `warn` (the factory) says so in the log and dispatches anyway,
   * `refuse` says so and refuses. A reading without an effective value (the empty word, the key
   * absent, the query failing) rides the safe-degrade road in both handlings. Read off the
   * settings by the seam (`antigravityApprovalHandlingOf` in `seams.ts`); absent is the factory.
   */
  readonly approvalHandling?: AntigravityApprovalHandling
  /**
   * Where the preflight's warning lines go — the host's logger, as the caller wires it. Absent
   * (a bare adapter, a test rig) the warnings are still decided, only not written anywhere.
   */
  readonly logWarn?: (line: string) => void
}

/** The one answer a verb this harness does not carry returns: the contract's own refusal, naming the verb. */
function notCarried<Reading>(verb: string): HarnessVerbOutcome<Reading> {
  return { ok: false, code: 'verb-not-carried', detail: verb }
}

/**
 * The Antigravity harness adapter for one workspace root, on the road discovery chose: when the
 * sidecar control plane is alive (`open` registers the workspace and creates the session through
 * it, `wake` and `status` and `stop` ride its session endpoints, and the status reading names the
 * `sidecar` channel); otherwise the hub road above — with the optional configured launch command
 * pulling the app back up when no hub is alive, the permission preflight standing between the
 * mapped project and the create, `status` reading the live hub's runState (the reading names the
 * `hub` channel), `wake` the guarded plain send-message road with the same preflight asked of the
 * target's own metadata, and `stop` refusing by name rather than fabricate. `usage` sums the
 * brain transcript off disk either way — that road needs no channel.
 * The engine seams hang on the same
 * {@link HarnessAdapter} the DSH adapter answers, so a line can route to either host without the
 * engine learning which one took the cell.
 */
export function antigravityAdapterOf(options: AntigravityAdapterOptions): HarnessAdapter {
  const deps = options.deps ?? defaultAntigravityDeps()
  const workspaceRoot = options.workspaceRoot
  const launchCommand = options.launchCommand
  const sidecarDiscoveryFile = options.sidecarDiscoveryFile
  const approvalHandling = options.approvalHandling
  const logWarn = options.logWarn
  return {
    async open(request: DispatchRequest): Promise<OpenedSession> {
      /* A drill is answered before anything is probed: no hub walk, no create, no note. */
      if (request.dryRun === true) return { host: 'drill' }
      const cycle = request.cycle ?? ''
      const node = request.node ?? ''
      if (cycle.length === 0 || node.length === 0) {
        throw new Error('the dispatch request named no cell (cycle and node are both required here)')
      }
      if (request.prompt.trim().length === 0) throw new Error(`prompt-missing: ${cycle}/${node}`)
      /* The sidecar road first: a control plane that survives the discovery chain takes the open.
       * An auth refusal is the dispatch's answer; every other skip falls through to the hub road. */
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) {
        return openThroughSidecar(deps, sidecar.sidecar, workspaceRoot, request, `cell=${cycle}/${node}`, logWarn)
      }
      if (sidecar.code === 'sidecar-unauthorized') throw new Error(sidecar.detail)
      const hub = await ensureHub(deps, launchCommand)
      if (!hub.ok) throw new Error(`${hub.code}: ${hub.detail}`)
      const project = await projectIdForRoot(deps, workspaceRoot)
      if (!project.ok) throw new Error(`${project.code}: ${project.detail}`)
      /* The permission preflight runs last before the create, so a refusal it would add never
       * masks the structural refusals above: when it refuses, nothing exists to clean up. */
      const preflight = await dispatchApprovalPreflight(
        deps,
        hub.hub,
        hub.conversationIds[0],
        `cell=${cycle}/${node}`,
        { ...(approvalHandling === undefined ? {} : { approvalHandling }), ...(logWarn === undefined ? {} : { logWarn }) },
      )
      if (!preflight.proceed) throw new Error(preflight.refusal)
      const payload: Record<string, unknown> = {
        title: `superworker ${cycle}/${node}`,
        tags: ['superworker', cycle, node],
        projectId: project.projectId,
        prompt: [{ text: request.prompt }],
      }
      /* The model rides verbatim in the platform's own id spelling; an id the LS does not know is
       * its own refusal to pass through, not something this adapter guesses around. */
      if (request.model !== undefined) payload['model'] = request.model
      let answer: LoopbackResponse
      try {
        answer = await conversationCall(deps, hub.hub, 'CreateConversation', payload)
      } catch (error) {
        throw new Error(`open-failed: CreateConversation could not reach the hub at 127.0.0.1:${hub.hub.httpPort} — ${messageOf(error)}`)
      }
      if (answer.status !== 200) {
        throw new Error(`open-failed: CreateConversation answered ${answer.status}: ${bound(answer.text)}`)
      }
      const conversationId = conversationIdOf(answer.text)
      if (conversationId === undefined) {
        throw new Error(`open-failed: CreateConversation named no conversation id: ${bound(answer.text)}`)
      }
      return { sessionId: conversationId, host: 'antigravity' }
    },

    async status(ref: HarnessSessionRef): Promise<HarnessVerbOutcome<HarnessStatusReading>> {
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) {
        const state = await sidecarSessionState(deps, sidecar.sidecar, ref.sessionId)
        if (state.ok) {
          return {
            ok: true,
            reading: { session: ref.sessionId, state: state.session.state === 'stopped' ? 'gone' : 'alive', channel: 'sidecar' },
          }
        }
        if (state.state === 'gone') return { ok: true, reading: { session: ref.sessionId, state: 'gone', channel: 'sidecar' } }
        return { ok: false, code: 'verb-refused', detail: state.detail }
      }
      if (sidecar.code === 'sidecar-unauthorized') return { ok: false, code: 'verb-refused', detail: sidecar.detail }
      const hub = await discoverHub(deps)
      /* The hub dying between open and status is not the session dying: it is this call having no
       * road to ask on, which is a refusal — never a fabricated "gone". */
      if (!hub.ok) return { ok: false, code: 'verb-refused', detail: hub.detail }
      const state = await conversationRunState(deps, hub.hub, ref.sessionId)
      if (state.ok) return { ok: true, reading: { session: ref.sessionId, state: 'alive', channel: 'hub' } }
      if (state.state === 'gone') return { ok: true, reading: { session: ref.sessionId, state: 'gone', channel: 'hub' } }
      return { ok: false, code: 'verb-refused', detail: state.detail }
    },

    /**
      * Wake one conversation with its next instruction — the rework road. Four guards stand before
      * one byte is sent, each the difference between a round that starts and a message that hangs
      * in a queue forever: the conversation must still be there, it must be idle, and it must have
      * run its first round (the brain transcript is the receipt), and the permission preflight
      * must let the instruction through (a conversation whose policy asks for a manual approval
      * would take the message and then sit on the approval). The delivered text carries the rework
      * marker ahead of the instruction, because the app injects plain outside messages as a system
      * `[Message]` — the model should know the words came from the pipeline, not the person.
     */
    async wake(ref: HarnessSessionRef, message: string): Promise<HarnessVerbOutcome<undefined>> {
      if (ref.sessionId.trim().length === 0) return verbRefused<undefined>('wake names no conversation id')
      if (message.trim().length === 0) return verbRefused<undefined>('wake carries no message')
      /* The sidecar road first, the same choice open makes; an auth refusal is the wake's answer,
       * every other skip falls through to the hub road below. */
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) return wakeThroughSidecar(deps, sidecar.sidecar, ref.sessionId, message)
      if (sidecar.code === 'sidecar-unauthorized') return { ok: false, code: 'verb-refused', detail: sidecar.detail }
      const hub = await ensureHub(deps, launchCommand)
      if (!hub.ok) return { ok: false, code: 'verb-refused', detail: hub.detail }
      const state = await conversationRunState(deps, hub.hub, ref.sessionId)
      if (!state.ok && state.state === 'gone') {
        return verbRefused<undefined>(`the conversation is gone from the hub (${bound(state.detail)}) — nothing to wake`)
      }
      if (!state.ok) return { ok: false, code: 'verb-refused', detail: state.detail }
      if (state.phase !== 'idle') {
        return verbRefused<undefined>(
          `the conversation is ${state.runState}, not idle — waking it now would only queue the message behind the running round`,
        )
      }
      const transcriptPath = brainTranscriptPath(deps.homedir(), ref.sessionId)
      try {
        await deps.mtimeMs(transcriptPath)
      } catch {
        return verbRefused<undefined>(
          `the conversation has never run its first round (no transcript at ${transcriptPath}) — a plain message would only queue there forever`,
        )
      }
      const cli = agentCliPath(deps.homedir())
      try {
        await deps.mtimeMs(cli)
      } catch {
        return verbRefused<undefined>(`the agentapi CLI was not found at ${cli} — the Antigravity app installs it beside its hub`)
      }
      /* The same preflight, asked of this conversation's own metadata — the exact fact, not the
       * standing preset a new session would inherit. It runs after the guards above (a conversation
       * that cannot be woken at all is refused before the policy is read) and before the send. */
      const preflight = await dispatchApprovalPreflight(
        deps,
        hub.hub,
        ref.sessionId,
        'wake',
        { ...(approvalHandling === undefined ? {} : { approvalHandling }), ...(logWarn === undefined ? {} : { logWarn }) },
      )
      if (!preflight.proceed) return verbRefused<undefined>(preflight.refusal ?? 'the preflight refused the wake')
      let answer: ChildRunAnswer
      try {
        answer = await deps.runHidden(cli, ['send-message', ref.sessionId, `${REWORK_MARKER}\n\n${message}`], {
          env: { ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hub.hub.httpPort}`, ANTIGRAVITY_CSRF_TOKEN: hub.hub.csrfToken },
        })
      } catch (error) {
        return verbRefused<undefined>(`send-message could not run (${messageOf(error)})`)
      }
      if (answer.code !== 0) {
        const evidence = answer.stderr.length > 0 ? answer.stderr : answer.stdout
        return verbRefused<undefined>(`send-message answered ${answer.code ?? 'no exit'}: ${bound(evidence)}`)
      }
      return { ok: true, reading: undefined }
    },

    stop: async (ref: HarnessSessionRef) => {
      /* The stop road is the sidecar's: when a control plane is alive the cancel rides it, and on
       * the hub road the verb stays the contract's own not-carried refusal. */
      const sidecar = await discoverSidecar(deps, sidecarDiscoveryFile)
      if (sidecar.ok) return stopThroughSidecar(deps, sidecar.sidecar, ref.sessionId)
      if (sidecar.code === 'sidecar-unauthorized') return { ok: false, code: 'verb-refused', detail: sidecar.detail }
      return notCarried<undefined>('stop')
    },

    /**
     * Sum one conversation's spend straight off its brain transcript — the zero-token road: no
     * model call, no hub call, the file's own per-step counts are the reading. A missing or broken
     * transcript is a refusal that names the file and the line, never a fabricated zero: a run
     * this adapter cannot read is not a run that cost nothing.
     */
    async usage(ref?: HarnessSessionRef): Promise<HarnessVerbOutcome<HarnessUsageReading>> {
      const sessionId = ref?.sessionId.trim() ?? ''
      if (sessionId.length === 0) {
        return verbRefused<HarnessUsageReading>(
          "usage without a session is not carried here — the brain transcript is one conversation's, so name the session",
        )
      }
      const path = brainTranscriptPath(deps.homedir(), sessionId)
      let text: string
      try {
        text = await deps.readText(path)
      } catch (error) {
        return verbRefused<HarnessUsageReading>(
          `the transcript is missing or unreadable at ${path} (${messageOf(error)}) — no reading is fabricated from an absent run`,
        )
      }
      let input = 0
      let cacheRead = 0
      let output = 0
      const lines = text.split(/\r?\n/)
      for (let index = 0; index < lines.length; index += 1) {
        const line = (lines[index] ?? '').trim()
        if (line.length === 0) continue
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          return verbRefused<HarnessUsageReading>(
            `the transcript is unparseable at ${path} line ${index + 1} — refusing rather than summing a partial run`,
          )
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return verbRefused<HarnessUsageReading>(
            `the transcript step at ${path} line ${index + 1} is not an object — refusing rather than guessing`,
          )
        }
        const step = parsed as Record<string, unknown>
        for (const [field, running] of [['input_tokens', () => input], ['cache_read_tokens', () => cacheRead], ['output_tokens', () => output]] as const) {
          const counted = sumTokenCount(running(), step[field], field)
          if (typeof counted === 'string') return verbRefused<HarnessUsageReading>(counted.replaceAll('<line>', String(index + 1)))
          if (field === 'input_tokens') input = counted
          else if (field === 'cache_read_tokens') cacheRead = counted
          else output = counted
        }
      }
      return { ok: true, reading: { session: sessionId, input, cacheRead, output } }
    },
  }
}

/**
 * One token field folded into its running total. A step that names no count (the transcript's
 * non-model lines) adds nothing; a count that names nonsense — negative, or not a finite number —
 * is corruption, and the answer is the refusal sentence with the line number standing in for
 * `<line>`, not a quietly dropped value.
 */
function sumTokenCount(total: number, value: unknown, field: string): number | string {
  if (value === undefined) return total
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return `the transcript step at line <line> names an unreadable ${field} count (${JSON.stringify(value)}) — refusing rather than summing a broken run`
  }
  return total + value
}
