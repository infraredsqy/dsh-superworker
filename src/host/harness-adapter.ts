/**
 * The harness adapter contract: the platform-agnostic verbs a session-driving harness answers
 * to the pipeline — open, wake, status, stop, usage.
 *
 * The boundary is deliberately narrow: five verbs, and nothing of any one harness in them. A
 * second harness implements this same interface beside the DSH one without this file learning
 * its types — the interface is the extension point, and whatever a harness needs beyond it is
 * that harness's own module's business, never a sixth verb here.
 *
 * `open` is the verb the engine's executor seam calls `dispatch`: same request, same receipt,
 * and the same refusal contract — the promise ends when the session is out, a refusal throws,
 * and nothing later than the open is ever answered. The other four name what a harness may
 * carry for sessions it has already opened: handing one its next instruction, reading its
 * state, stopping it, and summing what it spent. A harness carries the verbs its platform
 * actually has and answers the rest with the contract's own not-carried refusal — an adapter
 * never fabricates a reading to fill a verb in.
 *
 * This file imports nothing of any harness: the only import is the engine's dispatch
 * vocabulary, which is already platform-neutral. The request and receipt shapes are the
 * engine's own — a second spelling here would let the pipeline and the adapters disagree about
 * the same hand-off while both still compile.
 */
import type { DispatchRequest, OpenedSession } from 'superworker-core'

/** One session a harness opened or still holds, named by the id the harness itself minted. */
export interface HarnessSessionRef {
  readonly sessionId: string
}

/** Why a harness refused one of the verbs that open no session. */
export type HarnessVerbRefusalCode =
  /** This harness does not carry the verb at all; `detail` names the verb. */
  | 'verb-not-carried'
  /** The harness carries the verb and refused this one call; `detail` is its own reason, verbatim. */
  | 'verb-refused'

/** What one verb that opens no session answers: the reading it brought back, or why it refused. */
export type HarnessVerbOutcome<Reading> =
  | { readonly ok: true; readonly reading: Reading }
  | { readonly ok: false; readonly code: HarnessVerbRefusalCode; readonly detail?: string }

/** What one status reading found about one session. An unknown is never read as gone. */
export interface HarnessStatusReading {
  /** The session the reading names. */
  readonly session: string
  /** Whether the harness still holds the session, as far as it can say. */
  readonly state: 'alive' | 'gone' | 'unknown'
  /** Whether a live agent driver is currently running (`true`) or idle (`false`), when known. */
  readonly running?: boolean
  /**
   * Which road answered, when a harness carries more than one — the Antigravity adapter reads the
   * sidecar control plane first and names `sidecar`, falling back to the hub and naming `hub`.
   * Diagnostics only: no verb or decision reads it, and a harness with one road names none.
   */
  readonly channel?: 'sidecar' | 'hub'
}

/** What one usage reading sums — for one session when one is named, for the harness when not. */
export interface HarnessUsageReading {
  /** The session the counts cover, when the reading names one. */
  readonly session?: string
  /** Input tokens, when the harness can say. */
  readonly input?: number
  /** Cache-read tokens, when the harness can say. */
  readonly cacheRead?: number
  /** Output tokens, when the harness can say. */
  readonly output?: number
}

/**
 * The harness adapter: the five verbs a session-driving harness answers to the pipeline. The
 * open carries the session-opening road; the other four are the harness's own answer about
 * sessions it has already opened, each refused by name when the platform has no such thing to
 * give.
 */
export interface HarnessAdapter {
  /** Open the session that works one node — the engine's dispatch, seen from the harness side. A refusal throws with the reason as `code: detail`. */
  open(request: DispatchRequest): Promise<OpenedSession>
  /** Hand a session this harness opened its next instruction. */
  wake(ref: HarnessSessionRef, message: string): Promise<HarnessVerbOutcome<undefined>>
  /** Read one session's state off the harness. */
  status(ref: HarnessSessionRef): Promise<HarnessVerbOutcome<HarnessStatusReading>>
  /** Stop one session this harness holds. */
  stop(ref: HarnessSessionRef): Promise<HarnessVerbOutcome<undefined>>
  /** Sum the usage this harness spent, for one session when one is named. */
  usage(ref?: HarnessSessionRef): Promise<HarnessVerbOutcome<HarnessUsageReading>>
}
