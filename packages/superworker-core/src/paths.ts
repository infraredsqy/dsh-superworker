import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { envDoorsDirFrom, envHomeDirFrom, type EnvLike } from './env.ts';
import { RecordError, type RecordErrorCode } from './errors.ts';
import { isDirectoryThere, isFileThere, toPosixSlashes } from './fs-helpers.ts';

/**
 * The `.superworker` directory layout: the record directory, the records this engine keeps, the signals
 * directory, node directories, metadata and session files.
 *
 * Every write location is given by the constants and functions here; no arbitrarily spelled path
 * string is accepted as a location. Item by item (the record directory, the records this engine owns, and
 * the separate locations of session files and the issue pool):
 *
 *   <root>/.superworker/                        record directory
 *     state.json                         lines (the `cycles` table)
 *     ideas.json                         nodes (the `nodes` table)
 *     issues/issues.json                 issue pool (the `issues` table; kept in the issues/ subdirectory)
 *     config.json                        project-layer settings (init lands the starter preset's fields there; the machine layer is `<home>/.superworker/config.json`)
 *     signals/<line>/<node>.json         handoff tickets
 *     nodes/<node>/                      node directory (spec, run.md run doc, report group, temp/; `config.json` is a settings layer of one node's own)
 *     worktrees/<short id>/              the worktree of one node under the parallel mode (one checkout per node, removed after the merge back at closing)
 *     meta/                              where the pipeline pieces live (cross-process lock, session files, dispatch pieces)
 *       ledger.lock                      cross-process lock (present while held, an empty file)
 *       sessions/<node>.json             session file
 *       launch/<line>/<node>/prompt.txt  the prompt handed to the session at dispatch (written by dispatch later)
 *       launch/<line>/<node>/started     the marker of a successful dispatch: this node's session is already running
 */

export const RECORD_DIR_NAME = '.superworker';

// ── which directory is the project root ──────────────────────────────────────

/**
 * The project root a word acts on: the directory named, else the caller's own — as it is, with one
 * exception. Inside a linked worktree the ledger is not the worktree's own copy: in parallel mode a
 * node's code work goes into the main tree's `.superworker/worktrees/<short id>`, and the worktree
 * holds a copy of `.superworker/` as of the fork, so a recording command that accepted it would
 * settle on a stale snapshot. A worktree root is recognised by its `.git` being a **file** pointing
 * at `<main>/.git/worktrees/<name>`; that pointer leads back to the main tree, and only when the
 * main tree really has a `.superworker/`. Everything else — a subdirectory, a submodule (its `.git`
 * file points at `.git/modules/…`), a directory that is no project at all — is answered as the
 * directory it is. Nothing climbs to a repository root: the engine itself refuses a folder with no
 * `.superworker` of its own rather than trying one above it.
 *
 * It lives here, beside the layout it resolves against: the words layer asks it before every verb
 * and a plugin's command surface reaches it through `ctx.projectRootOf`.
 */
export function projectRootOf(named: string | undefined, start: string): string {
  const base = named === undefined || named === '' ? start : resolve(named);
  return mainTreeOf(base) ?? base;
}

/** The main tree a linked worktree's checkout root points back at, or `null` when this is no worktree root. */
function mainTreeOf(start: string): string | null {
  const dotGit = join(start, '.git');
  // The two presence questions are the foundation's one reading (`fs-helpers`): absent answers no,
  // any other disk error is thrown rather than folded into "not a worktree root".
  if (!isFileThere(dotGit)) return null;
  let firstLine: string;
  try {
    firstLine = readFileSync(dotGit, 'utf8').split('\n')[0]!.trim();
  } catch {
    return null;
  }
  if (!firstLine.startsWith('gitdir:')) return null;
  const target = firstLine.slice('gitdir:'.length).trim();
  if (target === '') return null;
  const gitdir = resolve(start, target);
  // `<main>/.git/worktrees/<name>` and nothing else: a submodule's `gitdir:` does not name a worktree.
  if (basename(dirname(gitdir)) !== 'worktrees') return null;
  const main = resolve(gitdir, '..', '..', '..');
  if (!isDirectoryThere(join(main, RECORD_DIR_NAME))) return null;
  return main;
}

/**
 * The record file names and the handoff tickets' directory name: `recordPaths` builds every location from
 * these, and the merge driver recognises a record by the same names (a second spelling of them is a second
 * landing table, which is exactly what the driver must not have).
 */
export const STATE_FILE_NAME = 'state.json';
export const IDEAS_FILE_NAME = 'ideas.json';
export const SIGNALS_DIR_NAME = 'signals';

/** Every location of one record tree. `root` is the project root open received, kept as it is. */
export interface RecordPaths {
  readonly root: string;
  readonly recordDir: string;
  readonly stateJson: string;
  readonly ideasJson: string;
  readonly issuesJson: string;
  /** Project-layer settings: `<record>/config.json` (init lands the starter preset's fields there). */
  readonly configJson: string;
  readonly signalsDir: string;
  readonly nodesDir: string;
  /**
   * Every worktree of the parallel mode hangs here: `<record>/worktrees/<short id>/`, where the short id
   * is the node uuid's first eight characters and the exit branch is `sw/<short id>`. Creating the
   * checkout and its branch, and removing both, is git's own job, driven by hand.
   */
  readonly worktreesDir: string;
  readonly metaDir: string;
  readonly sessionsDir: string;
  readonly relayFaultsDir: string;
  readonly pluginEventsDir: string;
}

export function recordPaths(projectRoot: string): RecordPaths {
  const recordDir = join(projectRoot, RECORD_DIR_NAME);
  return {
    root: projectRoot,
    recordDir,
    stateJson: join(recordDir, STATE_FILE_NAME),
    ideasJson: join(recordDir, IDEAS_FILE_NAME),
    issuesJson: join(recordDir, 'issues', 'issues.json'),
    configJson: join(recordDir, 'config.json'),
    signalsDir: join(recordDir, SIGNALS_DIR_NAME),
    nodesDir: join(recordDir, 'nodes'),
    worktreesDir: worktreesIn(recordDir),
    metaDir: join(recordDir, 'meta'),
    sessionsDir: join(recordDir, 'meta', 'sessions'),
    relayFaultsDir: join(recordDir, 'meta', 'relay-faults'),
    pluginEventsDir: join(recordDir, 'meta', 'plugin-events'),
  };
}

/**
 * The parallel-mode worktree area of one record directory: `<record>/worktrees/`. It takes the
 * record directory itself rather than a project root, so the readers of a record directory under
 * another name (the legacy `.pf` a migration inspects for a checked-out worktree) ask the same
 * question, and the landing is spelled here once either way.
 */
export function worktreesIn(recordDir: string): string {
  return join(recordDir, 'worktrees');
}

/** The cross-process lock of one record directory: `<record>/meta/ledger.lock` — the project tree's own lock, or the old directory's before a move. */
export function ledgerLockIn(recordDir: string): string {
  return join(recordDir, 'meta', 'ledger.lock');
}

/** The settings file of one machine-layer home: `<home>/<record dir name>/config.json` — the current name, or the old one a migration copies forward. */
export function configIn(home: string, dirName: string): string {
  return join(home, dirName, 'config.json');
}

/**
 * One name that becomes one directory or file name inside a record directory. A name carrying a path
 * separator, a `.` / `..` segment or nothing at all would join to a location outside its own place in
 * the record, so it is refused here, at the one place a name becomes a path; the caller names what the
 * string was and picks the error code and location that say so (a node id refuses as `node_not_found`
 * against `ideas.json`, a plugin-events name as `invalid_value` against the events directory). Every
 * node-id builder below runs through this guard; a raw caller string is never handed to `join`. Line
 * ids are only guarded where an exported primitive takes one straight from a caller (`pluginEventPath`);
 * `signalPath` / `launchDir` take their cycle id out of a record the state reader has already resolved,
 * so a line id that reaches these builders is one the record holds.
 *
 * Through the setting verbs an empty id never gets this far: the layer pointer (`layerPointOf`) drops
 * an empty `node` / `cycle` string, finds no layer named, and refuses the call as a `TypeError`. This
 * guard's empty-id arm answers a caller that reaches a path builder directly.
 */
function assertOneRecordName(
  name: string,
  what: string,
  code: RecordErrorCode,
  location: string,
): void {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw new RecordError(
      code,
      location,
      `the ${what} ${JSON.stringify(name)} is not one name a record directory can hold: an empty id, a ` +
        'self or parent segment, or one carrying a path separator would address a file outside its own ' +
        'place in the record; nothing was read or written.',
    );
  }
}

/** The node-id spelling of the one name guard (`assertOneRecordName`). */
function assertOneNodeId(paths: RecordPaths, nodeId: string): void {
  assertOneRecordName(nodeId, 'node id', 'node_not_found', paths.ideasJson);
}

/** The plugin-events spelling of the one name guard: a bad cycle or plugin name is an invalid value against the events directory. */
function assertOneEventName(paths: RecordPaths, name: string, what: string): void {
  assertOneRecordName(name, what, 'invalid_value', paths.pluginEventsDir);
}

/** The directory of one node: `<record>/nodes/<node>/`. */
export function nodeDir(paths: RecordPaths, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(paths.nodesDir, nodeId);
}

/** The file name of spec.md. add lays down the node directory only; the file appears once the requirements are written. */
export const SPEC_FILE_NAME = 'spec.md';

/**
 * The spec.md location of one node: `<record>/nodes/<node>/spec.md`, with forward slashes as a human
 * reads it. The graph side (`ledger.dag.specPath`) and dispatch preparation (which cites it in the
 * run doc) both take the spelling from here.
 */
export function nodeSpecPath(paths: RecordPaths, nodeId: string): string {
  return toPosixSlashes(join(nodeDir(paths, nodeId), SPEC_FILE_NAME));
}

/**
 * The run doc location of one node: `<record>/nodes/<node>/run.md`. Dispatch preparation sets it up on
 * the first preparation (once written it is not touched again — that round's session keeps writing
 * into it), and a repeated preparation does not produce a second one.
 */
export function nodeRunDocPath(paths: RecordPaths, nodeId: string): string {
  return join(nodeDir(paths, nodeId), 'run.md');
}

/** The settings layer of one node's own: `<record>/nodes/<node>/config.json`. */
export function nodeConfigPath(paths: RecordPaths, nodeId: string): string {
  return join(nodeDir(paths, nodeId), 'config.json');
}

/**
 * The home directory the machine layer lives in: `<home>/.superworker/`. home is resolved in this order: the
 * option the call hands in (tests shut it into a temporary directory), then `SUPERWORKER_HOME_DIR`, then this
 * machine's user home directory. The option wins over the switch on purpose: a sandbox stays closed
 * even when the environment names a home.
 *
 * That directory is a record directory of its own — the machine layer's settings file hangs in it —
 * so its writers hold that directory's ledger lock (`<home>/.superworker/meta/ledger.lock`): the same protocol
 * as a project tree's record lock, its own file, never the project tree's.
 */
export function globalHomeDir(homeDir?: string, env: EnvLike = process.env): string {
  return homeDir ?? envHomeDirFrom(env) ?? homedir();
}

/** The location of the machine-layer settings file: `<home>/.superworker/config.json` — the same spelling as the project layer. */
export function globalConfigPath(homeDir?: string): string {
  return configIn(globalHomeDir(homeDir), RECORD_DIR_NAME);
}

/** The location of the machine-layer model routing roster: `<home>/.superworker/roster.json`. */
export function globalRosterPath(homeDir?: string): string {
  return join(globalHomeDir(homeDir), RECORD_DIR_NAME, 'roster.json');
}

/**
 * The unified local host-door directory: `<home>/.superworker/doors/`. Every host writes its own
 * door file here (`<host>-<pid>.json`), so discovery scans one directory instead of knowing each
 * host's private location. The dedicated `SW_DOORS_DIR` switch wins over everything; otherwise the
 * explicit home option wins over `SUPERWORKER_HOME_DIR`, and this machine's user home is the default.
 * Both switches are read through the one switch reader in `env.ts`; an injected `env` (a caller that
 * scans another environment, tests above all) answers the same two switches off the table handed in —
 * the one spelling of this location, with or without an injected env.
 */
export function globalDoorsDir(homeDir?: string, env: EnvLike = process.env): string {
  return envDoorsDirFrom(env) ?? join(globalHomeDir(homeDir, env), RECORD_DIR_NAME, 'doors');
}

/** One host's own unified door file: `<doors>/<host>-<pid>.json`. */
export function globalDoorPath(host: string, pid: number, homeDir?: string): string {
  return join(globalDoorsDir(homeDir), `${host}-${pid}.json`);
}

/**
 * The legacy DSH door directory under one DSH home: `<dshHome>/superworker/doors/` — the one spelling
 * both directions of the mirror read. The `hosts` word scans it for the per-process door records a
 * DSH host's older half publishes there, and that half's inbound door writes its own `<pid>.json`
 * into the same directory; a drift on either side would strand the other's doors. Only the DSH home
 * itself is resolved per side — the reader takes the DSH_HOME a caller's env names, else the
 * `<home>/.dsh` default, while the writer pins this process's own home — the directory shape under
 * it is the shared part.
 */
export function legacyDshDoorsDir(dshHome: string): string {
  return join(dshHome, 'superworker', 'doors');
}

/**
 * The Antigravity sidecar's discovery files under a home, in probe order: the hosted `plugin_data`
 * location first, then the legacy/standalone plugin `data/` one. The one spelling both readers of
 * the contract share — the `hosts` word scans them for a live sidecar's discovery record, and this
 * repo's own Antigravity dispatcher probes the same two before it falls to the hub road. Only the
 * home is resolved per side (the scan takes the env a caller injected, the dispatcher takes its
 * deps' homedir), and each reader keeps its own explicit-file override: the two files themselves
 * are the shared part.
 */
export function sidecarDiscoveryPaths(home: string): string[] {
  return [
    join(home, '.gemini', 'antigravity', 'plugin_data', 'antigravity-superworker', 'sidecar-discovery.json'),
    join(home, '.gemini', 'config', 'plugins', 'antigravity-superworker', 'data', 'sidecar-discovery.json'),
  ];
}

/** The process-artifact directory of one node: `<record>/nodes/<node>/temp/` (temporary, not in the repository). */
export function nodeTempDir(paths: RecordPaths, nodeId: string): string {
  return join(nodeDir(paths, nodeId), 'temp');
}

/** The location of one handoff ticket: `<record>/signals/<line>/<node>.json`. */
export function signalPath(paths: RecordPaths, cycleId: string, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(paths.signalsDir, cycleId, `${nodeId}.json`);
}

/** The session file of one node: `<record>/meta/sessions/<node>.json`. */
export function sessionNotePath(paths: RecordPaths, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(paths.sessionsDir, `${nodeId}.json`);
}

/** The latest background relay-fault snapshot of one node: `<record>/meta/relay-faults/<node>.json`. */
export function relayFaultPath(paths: RecordPaths, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(paths.relayFaultsDir, `${nodeId}.json`);
}

/**
 * The degradation-event slot of one (cycle, plugin): `<record>/meta/plugin-events/<cycle>/<plugin>.json`.
 * One slot per pair, overwritten in place — never appended to. Both axes are guarded here: the
 * exported record and dismiss primitives take the cycle and the plugin straight from a caller, and a
 * name with a separator or a parent segment on either axis would address a location outside the
 * events directory. (`readPluginEvents` enumerates real directory names, which pass the guard on
 * their own.)
 */
export function pluginEventPath(paths: RecordPaths, cycleId: string, plugin: string): string {
  assertOneEventName(paths, cycleId, 'cycle id');
  assertOneEventName(paths, plugin, 'plugin name');
  return join(paths.pluginEventsDir, cycleId, `${plugin}.json`);
}

/**
 * The dispatch-piece directory of one line: `<record>/meta/launch/<line>/` — one subdirectory per node.
 * One node's prompt and its dispatch marker both hang here, so the path is spelled in this one place.
 */
export function launchDir(paths: RecordPaths, cycleId: string): string {
  return join(paths.metaDir, 'launch', cycleId);
}

/** The prompt location handed to the session when one node is dispatched: `<record>/meta/launch/<line>/<node>/prompt.txt`. */
export function launchPromptPath(paths: RecordPaths, cycleId: string, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(launchDir(paths, cycleId), nodeId, 'prompt.txt');
}

/**
 * The marker of a successful dispatch: `<record>/meta/launch/<line>/<node>/started`.
 * The plan no longer counts this node in the dispatch list (a second session could never be taken
 * back), and the two paths that hand out the next step skip it on the same reading.
 */
export function startedMarkerPath(paths: RecordPaths, cycleId: string, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(launchDir(paths, cycleId), nodeId, 'started');
}

/**
 * The in-flight placeholder of a dispatch being opened right now:
 * `<record>/meta/launch/<line>/<node>/dispatching`. It exists only between the moment a dispatch
 * wins the right to open a session and the moment the claim lands (or the attempt is given up), so
 * a second dispatch of the same cell — another process or another concurrent call, neither of
 * which can read the winner's mind — answers already_open instead of opening a second session.
 * The content carries the holder's pid first: a holder that died before its claim landed leaves
 * the file behind, and the next claim reads that pid, finds no process, and takes the file back
 * (`claimDispatch`'s stale recovery). Machine-local like the claim beside it.
 */
export function dispatchingMarkerPath(paths: RecordPaths, cycleId: string, nodeId: string): string {
  assertOneNodeId(paths, nodeId);
  return join(launchDir(paths, cycleId), nodeId, 'dispatching');
}

export function ledgerLockPath(paths: RecordPaths): string {
  return ledgerLockIn(paths.recordDir);
}

/**
 * The route-anchor directory of one record tree: `<record>/meta/routes/` — one small file per line.
 * The anchor says which session on this machine routed (created or first bound) the line, and is the
 * fork source the acceptance-review rounds chain from. Machine-local like the session files: it does
 * not travel with the records, and a tree that never met a session-carrying host has no directory.
 */
export function routesDir(paths: RecordPaths): string {
  return join(paths.metaDir, 'routes');
}

/** The route-session anchor of one line: `<record>/meta/routes/<line>.json`. */
export function routeSessionPath(paths: RecordPaths, cycleId: string): string {
  return join(routesDir(paths), `${cycleId}.json`);
}

/**
 * The host capability file of one record tree: `<record>/meta/host.json` — the one place this
 * machine's host half states what it can do for the acceptance-review dispatch (a session fork is
 * reachable, the compaction seam is present). The host package spells the name for its own side from
 * one constant (`src/host/contract.ts`), and the layout keeps the landing here, beside the route
 * anchors: it lives inside the record directory the engine owns, so no reader of it spells `meta` or
 * `host.json` itself. Machine-local like the session files: absent on a tree that never met a
 * session-carrying host, and that absence is a reading, never an error.
 */
export function hostCapabilityPath(paths: RecordPaths): string {
  return join(paths.metaDir, 'host.json');
}

/**
 * The record tree's own locations as one read: the directory spellings, plus the two file builders a
 * caller prints (a refusal naming the ticket it expected, a dispatch naming the prompt it wrote). A
 * caller that has to print a location asks here instead of spelling `.superworker` itself — the layout stays in
 * this file.
 */
export interface RecordLocations {
  readonly paths: RecordPaths;
  /** One handoff ticket: `<record>/signals/<line>/<node>.json`. */
  signal(cycleId: string, nodeId: string): string;
  /** One dispatch's prompt: `<record>/meta/launch/<line>/<node>/prompt.txt`. */
  launchPrompt(cycleId: string, nodeId: string): string;
}

export function recordLocations(projectRoot: string): RecordLocations {
  const paths = recordPaths(projectRoot);
  return {
    paths,
    signal: (cycleId, nodeId) => signalPath(paths, cycleId, nodeId),
    launchPrompt: (cycleId, nodeId) => launchPromptPath(paths, cycleId, nodeId),
  };
}
