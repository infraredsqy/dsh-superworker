/**
 * The per-instance state the gateway's endpoint families share, spelled once.
 *
 * The gateway class assembles this object in its constructor and hands it to every
 * family module (`gateway/records.ts`, `gateway/channel.ts`, `gateway/settings.ts`,
 * `gateway/roster.ts`, `gateway/consult.ts`) through `gateway/landing.ts`; the
 * families carry no state of their own, so the shell class stays the one place a
 * field is declared and a family stays a pure function of what it was handed.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { PoolWeightsFolder } from '../pool-weights.ts'
import type { RecordsPump } from '../pump.ts'

/** The state one gateway instance's endpoint families read. */
export interface GatewayCore {
  /** How this half reaches the host context — the one channel every seam and port read walks. */
  readonly ctx: Context
  /** The one channel the panel watches: the reading pushed when the records change, never polled. */
  readonly pump: RecordsPump
  /**
   * Where this package's shipped plugin declarations are read from — the pool's weight table and the
   * instruction account's scope vocabulary both live in that folder; `undefined` is the folder this
   * package ships.
   */
  readonly weightsFolder: PoolWeightsFolder
  /** The line's resolved settings, read at call time for disabled plugins. */
  readonly config: unknown
  /**
   * The one entry the skills provider hands this boundary: a landed settings write that names
   * `code` goes through it, and the catalog follows the flip without a restart. `undefined` keeps
   * the boundary silent — a gateway built without the hook (a test, a host whose skills step is
   * absent) stays silent.
   */
  readonly afterConfigWrite: ((argv: readonly string[]) => void) | undefined
}
