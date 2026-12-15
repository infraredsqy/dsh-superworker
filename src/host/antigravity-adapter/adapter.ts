/**
 * The Antigravity implementation of the harness adapter contract (`harness-adapter.ts`): how the
 * Antigravity desktop app on this machine opens the sessions the pipeline drives — fire-and-forget.
 */
import type { DispatchRequest, OpenedSession } from 'superworker-core'
import type { HarnessAdapter } from '../harness-adapter.ts'
import type { AntigravityApprovalHandling } from '../settings-fields.ts'
import { conversationCall, conversationIdOf, ensureHub } from './hub.ts'
import { defaultAntigravityDeps, type AntigravityDeps, type LoopbackResponse } from './machine.ts'
import { dispatchApprovalPreflight } from './preflight.ts'
import { projectIdForRoot } from './project.ts'
import { bound, messageOf } from './reading.ts'
import { discoverSidecar, openThroughSidecar } from './sidecar.ts'

export interface AntigravityAdapterOptions {
  /** The workspace the dispatch works: the root whose project the session is bound to. */
  readonly workspaceRoot: string
  /** Stand-in machine seams; absent reads the real machine through {@link defaultAntigravityDeps}. */
  readonly deps?: AntigravityDeps
  /**
   * The command that may pull the desktop app back up when a call finds no alive hub, exactly as
   * the settings spell it. Absent or blank is "never launch": the offline refusal stays the whole
   * answer.
   */
  readonly launchCommand?: string
  /**
   * The sidecar discovery file to read, when the default location (the installed plugin's data
   * directory under the home) does not hold it.
   */
  readonly sidecarDiscoveryFile?: string
  /**
   * What a dispatch does when the preflight reads a policy word that is clearly an
   * approval-requiring value: `warn` (the factory) says so in the log and dispatches anyway,
   * `refuse` says so and refuses.
   */
  readonly approvalHandling?: AntigravityApprovalHandling
  /**
   * Where the preflight's warning lines go — the host's logger, as the caller wires it.
   */
  readonly logWarn?: (line: string) => void
}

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
  }
}
