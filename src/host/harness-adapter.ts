/**
 * The harness adapter contract: the minimal baton-pass verb a session-driving harness answers
 * to the pipeline — `open` (fire-and-forget).
 *
 * `open` is the verb the engine's executor seam calls `dispatch`: same request, same receipt,
 * and the same refusal contract — the promise ends when the session is out, a refusal throws,
 * and nothing later than the open is ever answered or polled across hosts.
 */
import type { DispatchRequest, OpenedSession } from 'superworker-core'

export interface HarnessAdapter {
  /** Open the session that works one node — the engine's dispatch, seen from the harness side. A refusal throws with the reason as `code: detail`. */
  open(request: DispatchRequest): Promise<OpenedSession>
}
