import type { Executor } from './executor';
import type { HostModelsReading } from './hosts/types';
import type { HostPreflightProbe } from './preflight';
import { createConfigNamespace } from './config';
import type { ConfigNamespace } from './config';
import { createConductorNamespace } from './conductor';
import type { ConductorNamespace } from './conductor';
import { createLedgerNamespace } from './ledger';
import type { LedgerNamespace } from './ledger';
import { createSessionsNamespace } from './sessions';
import type { SessionsNamespace } from './sessions';
import { pluginAssemblyOf } from './plugins/assembly';
import { recordLocations } from './paths';
import type { RecordLocations } from './paths';

/** The options of open; executor is the only injection point for the executor. */
export interface RecordOpenOptions {
  /** The executor is handed in from outside; without one, actions that need an executor stay unavailable. */
  readonly executor?: Executor;
  /**
   * The home of the machine layer (the one `<home>/.superworker/config.json` lives in), handed to every
   * namespace that reads that layer: `config` reads its global layer there, and `conductor` reads the
   * same home in dispatch preparation and in the plugin context. One handle answers from one machine
   * layer. Nothing given here falls back to `SUPERWORKER_HOME_DIR`, then to this user's home.
   */
  readonly homeDir?: string;
  /**
   * The plugin directory this handle scans: the option the call hands in wins over `SUPERWORKER_PLUGINS_DIR`,
   * and both win over the default `<root>/plugins` (one folder per plugin). Left out: the switch, then
   * the project's own folder — a caller that names nothing changes nothing.
   */
  readonly pluginsDir?: string;
  /** Plugin folder names disabled by the caller; omitted from scanning, hooks, commands, and knobs. */
  readonly disabledPlugins?: readonly string[];
  /** Optional read-only host preflight probe for `conductor.preflight` / `cycle preflight`. */
  readonly preflightHost?: HostPreflightProbe;
  /** Optional host model catalog reader used by `conductor.preflight` to flag unknown configured efforts. */
  readonly modelsCatalog?: (host: string) => Promise<HostModelsReading | null>;
  /** Host name of the process opening this handle, used when node/cycle/project do not pin one. */
  readonly drivingHost?: string;
}

/** The superworker handle: the project root plus four namespaces and where the record tree lives. */
export interface Superworker {
  /** The project root, the spelling open received is kept as it is (open itself does not touch disk). */
  readonly root: string;
  readonly ledger: LedgerNamespace;
  readonly conductor: ConductorNamespace;
  readonly config: ConfigNamespace;
  readonly sessions: SessionsNamespace;
  /**
   * The record tree's own locations of this root: the directories, and the four file builders a caller
   * prints. A caller that has to name a path asks here — the `.superworker` layout is not respelled outside
   * `paths.ts`.
   */
  readonly locations: RecordLocations;
}

const executors = new WeakMap<Superworker, Executor | undefined>();

/** Read the executor injected into a handle (an in-package seam, not on the frozen surface). */
export function executorOf(superworker: Superworker): Executor | undefined {
  return executors.get(superworker);
}

/**
 * Open the superworker handle of a project.
 *
 * The settings namespace reads the plugin declarations of the project it is asked about: the knobs a
 * `plugin.json` declares are on the same list as the built-ins, on the same chain. `open` itself still
 * touches no disk — it hands the namespace a reader, and the reader scans the plugin folder on the call
 * that asks, so a plugin installed or removed is in force on the next call rather than at the next open.
 */
export function open(root: string, options: RecordOpenOptions = {}): Superworker {
  if (typeof root !== 'string' || root.length === 0) {
    throw new TypeError('open(root, ...) needs a non-empty project root path');
  }
  const declaredKnobsOf = (dir: string) =>
    pluginAssemblyOf(dir, options.pluginsDir, undefined, options.disabledPlugins).knobs();

  const superworker: Superworker = {
    root,
    ledger: createLedgerNamespace(root, {
      ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
      ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
      declaredKnobsOf,
    }),
    conductor: createConductorNamespace(root, options.executor, {
      homeDir: options.homeDir,
      pluginsDir: options.pluginsDir,
      disabledPlugins: options.disabledPlugins,
      preflightHost: options.preflightHost,
      modelsCatalog: options.modelsCatalog,
      drivingHost: options.drivingHost,
    }),
    // Each call makes its own assembly: the folder on disk is the answer every time.
    config: createConfigNamespace(root, {
      homeDir: options.homeDir,
      declaredKnobsOf,
    }),
    sessions: createSessionsNamespace(root, options.drivingHost),
    locations: recordLocations(root),
  };
  executors.set(superworker, options.executor);
  return superworker;
}
