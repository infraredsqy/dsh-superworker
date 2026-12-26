/** The shared desktop creates one chat. Its first turn waits for a person to confirm visibility. */
import { open, recordRelayFault, type HostPreflightCheck, type HostPreflightInput, type ProbedHost } from 'superworker-core'
import { dispatchFrontMatterOf, DRILL_OPEN, type HarnessAdapter } from './harness-adapter.ts'
import { CODEX_AUTH_FAILURE, codexDoor, fetchHostModels } from './hosts-probe.ts'
import { loopbackRequest, type LoopbackResponse } from './loopback.ts'
import { tryParseObject } from './try-parse.ts'

type Selection = { readonly model?: string; readonly effort?: string }

const VISIBLE = 'Wait for the user to confirm the new chat is visible in Codex Desktop before sending its first turn.'
const SELECTION_REQUIRED = 'codex-selection-required: choose both a Codex model and its reasoning effort'

/** Both the read-only check and the actual handoff validate the bound pair on the same live door. */
async function readyDoor(selections: readonly Selection[]): Promise<ProbedHost> {
  for (const { model, effort } of selections) {
    if (!model?.trim() || !effort?.trim()) {
      throw new Error(SELECTION_REQUIRED)
    }
  }
  const door = await codexDoor()
  const catalog = await fetchHostModels(door)
  if (catalog.detail === CODEX_AUTH_FAILURE) throw new Error(CODEX_AUTH_FAILURE)
  if (!catalog.supported || !catalog.complete || catalog.models.length === 0) {
    throw new Error('codex-catalog-unavailable: Codex did not supply a complete model catalog')
  }
  for (const { model, effort } of selections) {
    const matches = catalog.models.filter((entry) => entry.id === model)
    if (matches.length !== 1 || effort === undefined || !matches[0]!.efforts?.includes(effort)) {
      throw new Error('codex-selection-unavailable: choose a model and effort from the live Codex catalog')
    }
  }
  return door
}

export async function codexPreflight(input: HostPreflightInput): Promise<HostPreflightCheck[]> {
  try {
    // Plugin offline checks have no nodes or effort binding yet. Only test availability for them.
    const selections = input.selections ?? []
    if (input.nodeIds.length > 0) {
      const missing = input.unselected?.length ? input.unselected : selections.length === 0 ? input.nodeIds : []
      if (missing.length) return missing.map(node => ({
        check: 'codex-selection-required', severity: 'block', summary: `${SELECTION_REQUIRED} for node "${node}"`,
      }))
    }
    await readyDoor(selections)
    return [{ check: 'codex-pending-visible', severity: 'warn', summary: VISIBLE }]
  } catch (error) {
    const summary = error instanceof Error ? error.message : 'host-offline: Codex probe failed'
    return [{ check: summary.split(':')[0]!, severity: 'block', summary }]
  }
}

export function codexAdapterOf(workspaceRoot: string, direct: boolean, logWarn: (line: string) => void): HarnessAdapter {
  /** A lost receipt must stop automatic advance before Core releases the in-flight claim. */
  async function uncertain(cycle: string, node: string): Promise<never> {
    let detail = 'codex-outcome-unknown: inspect the Codex delivery and desktop before retrying.'
    try {
      await open(workspaceRoot).ledger.cycles.pause(cycle)
      detail += ' Cycle paused.'
    } catch {
      detail += ' Could not pause the cycle. Stop it manually.'
    }
    // Advance already records each failure. A direct dispatch has no such observer.
    if (direct) {
      try {
        await recordRelayFault(workspaceRoot, {
          cycle, node, code: 'codex-outcome-unknown', detail, source: 'dispatch', host: 'codex',
        })
      } catch {
        detail += ' Could not record the fault.'
      }
    }
    throw new Error(detail)
  }

  return {
    async open(request) {
      const front = dispatchFrontMatterOf(request)
      if (front.drill) return DRILL_OPEN
      const { cycle, node } = front
      const { prompt, model, effort } = request
      if (prompt.replace(/\n$/, '') !== `/sw-conduct ${node} [pipeline]`) {
        throw new Error('codex-prompt-refused: expected the pipeline instruction for this node')
      }
      const door = await readyDoor([request])
      let answer: LoopbackResponse
      try {
        answer = await loopbackRequest(`http://127.0.0.1:${door.capability.port}/open`, {
          method: 'POST',
          token: door.token,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ cwd: workspaceRoot, cycle, node, prompt, model, effort }),
          timeoutMs: 60_000,
        })
      } catch {
        return uncertain(cycle, node)
      }
      // Never forward the remote detail, which may contain credentials or another chat's contents.
      const body = tryParseObject(answer.text)
      if (body?.['protocolVersion'] === '1' && (body['host'] === undefined || body['host'] === 'codex') &&
        body['ok'] === false && typeof body['code'] === 'string' && body['code'].trim()) {
        if (body['code'] === 'outcome_unknown' || typeof body['detail'] !== 'string') return uncertain(cycle, node)
        if (answer.status === 401 || answer.status === 403 || body['code'] === 'unauthorized') {
          throw new Error(CODEX_AUTH_FAILURE)
        }
        if (body['code'] === 'selection_mismatch') {
          throw new Error('codex-selection-mismatch: save the Codex host, model and effort on the pipeline or node before dispatch')
        }
        throw new Error('codex-open-refused: check the workspace, node and existing Codex delivery')
      }
      const sessionId = body?.['sessionId']
      if (answer.status !== 200 || body?.['protocolVersion'] !== '1' || body['host'] !== 'codex' ||
        body['ok'] !== true || body['pendingVisible'] !== true || body['broadcastObserved'] !== true || typeof sessionId !== 'string' ||
        !sessionId.trim() || /\s/.test(sessionId) || sessionId.includes(door.token)) {
        return uncertain(cycle, node)
      }
      logWarn(`Codex ${cycle}/${node} pending visibility. ${VISIBLE} Then use Codex MCP dispatch ${cycle} --visible with authorize ${JSON.stringify({ node })}.`)
      return { host: 'codex', sessionId, pendingVisible: true }
    },
  }
}
