/** Hand one claimed node to the shared Codex desktop door. */
import type { HostPreflightCheck, HostPreflightInput, ProbedHost } from 'superworker-core'
import { dispatchFrontMatterOf, DRILL_OPEN, type HarnessAdapter } from './harness-adapter.ts'
import { CODEX_AUTH_FAILURE, codexDoor, fetchHostModels, loopbackUrlOf } from './hosts-probe.ts'
import { loopbackRequest, type LoopbackResponse } from './loopback.ts'
import { noteOpenedSession } from './session-note.ts'
import { tryParseObject } from './try-parse.ts'

type Selection = { readonly model?: string | undefined; readonly effort?: string | undefined }

function isReceiptId(value: unknown, token: string): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 256 &&
    !/[^!-~]/.test(value) && !value.includes(token)
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : undefined
}

async function readyDoor(selections: readonly Selection[], existingDoor?: ProbedHost): Promise<ProbedHost> {
  for (const { model, effort } of selections) {
    if (nonEmpty(effort) !== undefined && nonEmpty(model) === undefined) {
      throw new Error('codex-selection-invalid: an effort requires an explicit model')
    }
  }
  const door = existingDoor ?? await codexDoor()
  const needsModel = door.capability.requireExplicitModel === true
  const named = selections
    .map((s) => ({ model: nonEmpty(s.model), effort: nonEmpty(s.effort) }))
    .filter((s): s is { model: string; effort: string | undefined } => s.model !== undefined)

  if (needsModel && selections.some((s) => nonEmpty(s.model) === undefined)) {
    throw new Error('model-required: this Codex door requires an explicit model')
  }

  if (named.length > 0) {
    const catalog = await fetchHostModels(door)
    if (catalog.detail === CODEX_AUTH_FAILURE) throw new Error(CODEX_AUTH_FAILURE)
    if (catalog.supported && catalog.complete) {
      for (const { model, effort } of named) {
        const matches = catalog.models.filter((entry) => entry.id === model)
        if (matches.length !== 1) {
          throw new Error('codex-selection-unavailable: choose a model from the live Codex catalog')
        }
        if (effort !== undefined && Array.isArray(matches[0]!.efforts) && !matches[0]!.efforts.includes(effort)) {
          throw new Error('codex-selection-unavailable: choose a supported effort from the live Codex catalog')
        }
      }
    }
  }
  return door
}

export async function codexPreflight(input: HostPreflightInput): Promise<HostPreflightCheck[]> {
  try {
    const door = await codexDoor()
    const selections = input.selections ?? []
    if (input.nodeIds.length > 0 && door.capability.requireExplicitModel === true) {
      const missing = input.unselected?.length ? input.unselected : selections.length === 0 ? input.nodeIds : []
      if (missing.length > 0) {
        return missing.map((node) => ({
          check: 'model-unselected',
          severity: 'block',
          summary:
            `host "codex" requires an explicit model, and node "${node}" resolves none: ` +
            'no layer of the settings chain states a model for this host',
          remediation:
            `Set one for this node or its line (config set model <route> --host codex --node ${node}), ` +
            'or name the model in the dispatch call itself.',
        }))
      }
    }
    await readyDoor(selections, door)
    return [{ check: 'codex-ready', severity: 'ok', summary: 'Codex can start a turn with the configured selection.' }]
  } catch (error) {
    const summary = error instanceof Error ? error.message : 'host-offline: Codex probe failed'
    return [{ check: summary.split(':')[0]!, severity: 'block', summary }]
  }
}

export function codexAdapterOf(workspaceRoot: string): HarnessAdapter {
  return {
    async open(request) {
      const front = dispatchFrontMatterOf(request)
      if (front.drill) return DRILL_OPEN
      const { cycle, node } = front
      if (request.prompt.trim().length === 0) throw new Error(`prompt-missing: ${cycle}/${node}`)
      const model = nonEmpty(request.model)
      const effort = nonEmpty(request.effort)
      const door = await readyDoor([{ model, effort }])
      let answer: LoopbackResponse
      try {
        answer = await loopbackRequest(loopbackUrlOf(door.address, door.capability.port, '/open'), {
          method: 'POST',
          token: door.token,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            cwd: workspaceRoot,
            cycle,
            node,
            prompt: request.prompt,
            ...(model === undefined ? {} : { model }),
            ...(effort === undefined ? {} : { effort }),
            startTurn: true,
          }),
          timeoutMs: 60_000,
        })
      } catch {
        throw new Error(`open-failed: Codex /open could not complete for ${cycle}/${node}`)
      }
      // Never forward the remote detail, which may contain credentials or another chat's contents.
      const body = tryParseObject(answer.text)
      if (answer.status === 401 || answer.status === 403 || body?.['code'] === 'unauthorized') {
        throw new Error(CODEX_AUTH_FAILURE)
      }
      if (body?.['ok'] === false && typeof body['code'] === 'string' && body['code'].trim()) {
        throw new Error(`codex-open-refused: ${body['code']}`)
      }
      const sessionId = body?.['sessionId']
      if (answer.status !== 200 || body?.['protocolVersion'] !== '1' || body['host'] !== 'codex' ||
        body['ok'] !== true || !isReceiptId(sessionId, door.token)) {
        throw new Error(`open-failed: Codex /open returned an invalid receipt for ${cycle}/${node}`)
      }
      await noteOpenedSession(workspaceRoot, node, sessionId, 'codex').catch(() => undefined)
      return { host: 'codex', sessionId }
    },
  }
}
