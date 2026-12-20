import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The six runtime environment switches, in the one place that reads them.
 *
 * A switch is read **on every call**, never cached at import time: a sandbox that moves the
 * machine layer or the plugin folder between two calls is answered on the second call. The
 * precedence is the same for all of them — an explicit option handed in on the call wins, the
 * environment variable sits underneath it, and the built-in default underneath both — so a test
 * that shuts one of them into a temporary directory never has the environment run over it, and a
 * process that states nothing behaves exactly as it did before these switches were read here.
 *
 * The names and what each one moves:
 *
 * - `SUPERWORKER_HOME_DIR` — the machine layer's home: `<home>/.superworker/config.json`, and nothing else.
 * - `SW_DOORS_DIR` — the unified local host-door directory, overriding every home-derived location.
 * - `SUPERWORKER_PLUGINS_DIR` — the folder one plugin per sub-folder is read from; whitespace is cut off,
 *   a value opening with `~` is expanded to this machine's home (`~` alone is the home itself),
 *   and an empty value means the default `<root>/plugins`.
 * - `DSH_CONDUCT_SPAWN_DRY_RUN` — the drill switch: read like every other switch (trimmed first, a
 *   blank value is no value at all), then anything but `0`, `false`, `False` is on.
 * - `DSH_CONDUCT_MODEL` — the model route this machine hands the sessions it opens (`provider/model`);
 *   a per-call name wins over it, and a line's own `model` policy wins over both.
 * - `DSH_SESSION_ID` — the session id of this process itself: a node registered here notes the
 *   conversation it was born in under that id.
 */

const SUPERWORKER_HOME_DIR = 'SUPERWORKER_HOME_DIR';
const SW_DOORS_DIR = 'SW_DOORS_DIR';
const SUPERWORKER_PLUGINS_DIR = 'SUPERWORKER_PLUGINS_DIR';
const DSH_CONDUCT_SPAWN_DRY_RUN = 'DSH_CONDUCT_SPAWN_DRY_RUN';
const DSH_CONDUCT_MODEL = 'DSH_CONDUCT_MODEL';
const DSH_SESSION_ID = 'DSH_SESSION_ID';

/** One environment table as a reader hands it in: this process's own, or one a caller injected (tests, a host scanner reading another env). */
export type EnvLike = { readonly [name: string]: string | undefined };

/**
 * Every switch named above, as the one table the rest of the tree reads them from: the suite's
 * global setup shuts exactly these before any worker starts, so a name added here is shut there
 * too — a list copied by hand is the kind that quietly misses the newest switch.
 */
export const RUNTIME_SWITCHES: readonly string[] = [
  SUPERWORKER_HOME_DIR,
  SW_DOORS_DIR,
  SUPERWORKER_PLUGINS_DIR,
  DSH_CONDUCT_SPAWN_DRY_RUN,
  DSH_CONDUCT_MODEL,
  DSH_SESSION_ID,
];

/** The words the drill switch reads as off; every other value (including none at all) is its own word. */
const DRY_RUN_OFF = ['', '0', 'false', 'False'];

/** One switch as a trimmed non-empty string; an absent or blank value is `undefined` (the default speaks instead). */
function switchedFrom(name: string, env: EnvLike): string | undefined {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const text = raw.trim();
  return text === '' ? undefined : text;
}

/** One switch as a trimmed non-empty string off this process's own environment; an absent or blank value is `undefined` (the default speaks instead). */
function switched(name: string): string | undefined {
  return switchedFrom(name, process.env);
}

/**
 * A path-shaped value with a leading `~` opened up: a bare `~` is this machine's home, and `~/x` is
 * `x` under it. A `~` opening a longer word (`~user`) is left as written — this engine resolves no
 * other user's home, and a path that only looks like one must not be guessed at.
 */
function expandHome(value: string): string {
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return join(homedir(), value.slice(2));
  return value;
}

/** `SUPERWORKER_HOME_DIR`: the machine layer's home, or `undefined` when the switch names none. */
export function envHomeDir(): string | undefined {
  return envHomeDirFrom(process.env);
}

/** `SUPERWORKER_HOME_DIR` read off the environment table handed in, not this process's own: the one reader a caller with an injected env asks, so the switch's name stays spelled here alone. */
export function envHomeDirFrom(env: EnvLike): string | undefined {
  return switchedFrom(SUPERWORKER_HOME_DIR, env);
}

/** `SW_DOORS_DIR`: the unified host-door directory, or `undefined` when the switch names none; a `~` at its head is expanded. */
export function envDoorsDir(): string | undefined {
  return envDoorsDirFrom(process.env);
}

/** `SW_DOORS_DIR` read off the environment table handed in, not this process's own: the same expansion rule as the process's own reading, one reader either way. */
export function envDoorsDirFrom(env: EnvLike): string | undefined {
  const stated = switchedFrom(SW_DOORS_DIR, env);
  return stated === undefined ? undefined : expandHome(stated);
}

/** `SUPERWORKER_PLUGINS_DIR`: the plugin folder, or `undefined` when the switch names none; a `~` at its head is expanded. */
export function envPluginsDir(): string | undefined {
  const stated = switched(SUPERWORKER_PLUGINS_DIR);
  return stated === undefined ? undefined : expandHome(stated);
}

/** `DSH_CONDUCT_SPAWN_DRY_RUN`: whether this dispatch is a drill (the switch's own truthiness rule). */
export function envSpawnDryRun(): boolean {
  // The same reading every switch takes (`switched` — trimmed, a blank value is no value at all),
  // then the off words: an outer script injecting the switch with surrounding whitespace no longer
  // turns a plain run into a drill.
  const stated = switched(DSH_CONDUCT_SPAWN_DRY_RUN);
  return stated !== undefined && !DRY_RUN_OFF.includes(stated);
}

/**
 * `DSH_CONDUCT_MODEL`: the model route this machine's sessions open with, or `undefined`.
 *
 * The value is carried as one word in the ecosystem's own spelling, `provider/model`; this layer
 * neither splits it nor knows providers — whoever opens the session does.
 */
export function envModel(): string | undefined {
  return switched(DSH_CONDUCT_MODEL);
}

/** `DSH_SESSION_ID`: the session id of this process itself, or `undefined` when nothing names one. */
export function envSessionId(): string | undefined {
  return switched(DSH_SESSION_ID);
}
