/**
 * The host-discovery contract: what one online host reads as, and the seam (`HostsProbe`) the
 * words layer answers the `hosts` word through. The engine package holds only these shapes; the
 * scan and loopback probing live in the host half, and the caller injects the seam through `WordsIO`.
 */

/**
 * One online host, read off its own `/health` self-description. Named apart from `plugins/base.ts`'s
 * `HostCapability` (the host half's `meta/host.json` capability statement): this is the discovery
 * reading, not a capability declaration.
 */
export interface DiscoveredHost {
  readonly host: string;
  readonly pid: number;
  readonly port: number;
  readonly modelFormat: string | null;
  readonly defaultModel: string | null;
  /** The capabilities the host advertises in `/health`; an empty list means it named none. */
  readonly capabilities: readonly string[];
  /** Whether the host refuses an open that names no model; `null` when the host states neither way. */
  readonly requireExplicitModel: boolean | null;
}

/** One model route a host lists for its `/models` query, with its optional effort metadata. */
export interface HostModel {
  readonly id: string;
  readonly label: string;
  readonly group?: string;
  /**
   * The reasoning levels (thinking efforts) this model serves, when the host names them; absent
   * means the host states none and a caller that configured an effort is judged by no list — the
   * lenient reading. A model that names the list judges a configured effort against it.
   */
  readonly efforts?: readonly string[];
  /** The level this model opens at when none is named; meaningful beside `efforts`, judged by no one when absent. */
  readonly defaultEffort?: string;
}

/** The answer of one targeted `GET /models` query, or its graceful fallback when the host lacks it. */
export interface HostModelsReading {
  readonly host: string;
  /** Whether the host served `/models`; `false` is the degraded reading built off `/health`. */
  readonly supported: boolean;
  readonly defaultModel: {
    readonly id: string;
    readonly label: string;
    readonly efforts?: readonly string[];
    readonly defaultEffort?: string;
  } | null;
  readonly models: readonly HostModel[];
  readonly complete: boolean;
  readonly modelFormat: string | null;
  readonly requireExplicitModel: boolean | null;
  /** Why the degraded answer was taken, when `/models` itself did not answer. */
  readonly detail?: string;
}

/** One candidate after its own `/health` answered: the capability, and the credential it needs for `/models`. */
export interface ProbedHost {
  readonly capability: DiscoveredHost;
  readonly token: string;
  readonly address: string;
  readonly startedAt: string;
}

/** The seam the `hosts` word discovers and probes through: implemented and injected by the host half. */
export interface HostsProbe {
  /** Every online host this machine holds, read off its own door record and `/health`. */
  readonly discover: (homeDir?: string) => Promise<readonly ProbedHost[]>;
  /** Ask one host for its live model list, only that host. */
  readonly fetchModels: (host: ProbedHost, timeoutMs?: number) => Promise<HostModelsReading>;
}
