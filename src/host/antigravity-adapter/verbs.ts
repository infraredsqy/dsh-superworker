/**
 * The verb vocabulary the adapter's roads share: the one refusal shape a carried verb answers
 * with, and the rework marker every wake delivers ahead of its instruction.
 */
import type { HarnessVerbOutcome } from '../harness-adapter.ts'

/** The one answer a carried verb gives when it refuses this call: the contract's own refusal, with the reason verbatim. */
export function verbRefused<Reading>(detail: string): HarnessVerbOutcome<Reading> {
  return { ok: false, code: 'verb-refused', detail }
}

/** The marker every wake delivers ahead of its instruction, so a message the app injects as a
 * system `[Message]` still says who sent it — the pipeline's rework road, not the person typing. */
export const REWORK_MARKER =
  '[superworker rework] This message arrives from the superworker dispatch relay as a rework ' +
  'instruction for this conversation — it was not typed in the app.'
