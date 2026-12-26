/**
 * The harness adapter contract: the minimal baton-pass verb a session-driving harness answers
 * to the pipeline — `open` (fire-and-forget).
 *
 * `open` is the verb the engine's executor seam calls `dispatch`: same request, same receipt,
 * and the same refusal contract — the promise ends when the session is out, a refusal throws,
 * and nothing later than the open is ever answered or polled across hosts.
 */
import type { DispatchRequest, OpenedSession } from 'superworker-core'

/** Host-side context for notices that the engine's session-id-only words cannot carry. */
export interface DispatchFeedback {
  readonly word: string
  readonly warn?: (line: string) => void
}

export interface HarnessAdapter {
  /** Open the session that works one node — the engine's dispatch, seen from the harness side. A refusal throws with the reason as `code: detail`. */
  open(request: DispatchRequest): Promise<OpenedSession>
}

/**
 * The drill receipt: what an open answers when the request asks for a rehearsal.
 * No session id rides, so nothing is opened and no watcher's table can count a
 * rehearsal as one of its own live sessions.
 */
export const DRILL_OPEN: OpenedSession = { host: 'drill' }

/**
 * The open's front matter: either the request asks for a drill, or it names the
 * one cell the open works. Spelled once for every harness adapter — the cell
 * guard (and its one sentence) and the drill answer live here, so two hosts
 * answer one request with one verdict, in one order.
 */
export type DispatchFrontMatter =
  | { readonly drill: true }
  | { readonly drill: false; readonly cycle: string; readonly node: string }

/** Read the front matter off one dispatch request; a request that names no cell throws, whatever the target host. */
export function dispatchFrontMatterOf(request: DispatchRequest): DispatchFrontMatter {
  const cycle = request.cycle ?? ''
  const node = request.node ?? ''
  if (cycle.length === 0 || node.length === 0) {
    throw new Error('the dispatch request named no cell (cycle and node are both required here)')
  }
  return request.dryRun === true ? { drill: true } : { drill: false, cycle, node }
}
