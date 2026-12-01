import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nowMicro, nowSeconds } from '../clock.ts';
import { canonicalCycleRecord, readStateLedger } from '../cycles.ts';
import { readGraphSnapshot, short } from '../graph.ts';
import {
  EOL,
  atomicWriteBytes,
  atomicWriteJson,
  jsonBytes,
  readJsonFile,
  type JsonBytesOptions,
  type JsonRead,
} from '../jsonio.ts';
import { withRecordLock, type RecordLockOptions } from '../ledgerlock.ts';
import { hostCapabilityPath, recordPaths, routeSessionPath } from '../paths.ts';
import { readRouteSession as readRouteSessionAnchor } from '../sessions.ts';
import type { CycleRecord, NodeRecord } from '../types.ts';
import { PLUGIN_DECLARATION_NAME } from './scan.ts';
import type { PluginDeclaration } from './types.ts';
import {
  createVerbSurface,
  jsonText,
  numberText,
  type VerbSurface,
  type VerbSurfaceTables,
} from './verb-surface.ts';

/**
 * The record base a plugin's own layer takes its mechanics from, handed in on the host context
 * (`ctx.base`): the byte format of a record on disk, the atomic landing, the reader with its three
 * readings, the cross-process record lock with its in-process queue, the two timestamp spellings,
 * the record directory's location, the project settings file's own reading, the one-copy mechanics of
 * a command surface (its parser, its usage page, its two output pieces), the plugin's own declaration
 * beside its entry, and — for a plugin whose word acts on the graph or on the lines — the node table
 * and the line table as the engine itself reads them, plus the two machine-local files the acceptance
 * review stands on (the host's capability statement, one line's route-session anchor). The engine owns
 * this foundation once — `src/jsonio.ts`, `src/ledgerlock.ts`, `src/clock.ts`, `src/paths.ts`,
 * `src/plugins/verb-surface.ts`, and the one reading of `ideas.json` in `src/graph.ts` together with
 * the one reading of `state.json` in `src/cycles.ts` — and a plugin's storage keeps only what belongs to
 * its own record: its landing path under that directory, its vocabulary, and the read and write of its
 * own fields. Nothing here is reachable by a plugin in any other way: a plugin folder is loaded by
 * path and imports nothing from the engine, so every one of these capabilities travels through the
 * context the host assembles (`src/plugins/context.ts`).
 *
 * The object is stateless — every cell is a plain function over the engine's own modules, and the one
 * memo it keeps (a declaration parsed per file) is a property of a static file, not of a round — so one
 * shared instance serves every context, real or rehearsal, without one round seeing another.
 */

/** The host's statement of what it can do for one dispatch, and where that statement lives (`paths.hostCapabilityPath`). */
export interface HostCapability {
  /** The capability file's location (`<record>/meta/host.json`): what a refusal names. */
  readonly path: string;
  /** Whether the host stated a review session can be forked from the routing conversation (`fork: true`). */
  readonly fork: boolean;
}

/** One line's route-session anchor: its location (`paths.routeSessionPath`) and the session id it carries. */
export interface RouteSessionReading {
  /** The anchor file's location (`<record>/meta/routes/<line>.json`): what a refusal names. */
  readonly path: string;
  /** The session id on record; null when this machine never recorded one, or the file says nothing usable. */
  readonly session: string | null;
}

/** The capabilities the host context hands a plugin's own record layer and command surface. */
export interface PluginBase {
  /** The platform line ending; only text a person reads follows the platform, a record on disk is LF everywhere. */
  readonly EOL: string;
  /**
   * The record directory of one project root (`src/paths.ts`'s one layout): a plugin's own record
   * hangs under it. This cell is the one spelling of that directory — a plugin's own record takes its
   * landing here and names only what comes after, so no plugin folder spells `.superworker` itself.
   */
  recordDir(root: string): string;
  /**
   * One node's own worktree directory (`<record>/worktrees/<short id>`, the parallel mode's area from
   * `src/paths.ts`): the landing the engine's layout owns, with the short spelling cut here
   * (`src/graph.ts`'s `short` is the one width). A caller hands the node id as it has it — a plugin
   * never slices an id to reach a worktree — and `null` when no id is in hand: no id names no area, and
   * the record directory itself must not answer for one. The rest of its own record it names itself:
   * the `worktrees` segment is the layout's, not a plugin's.
   */
  worktreeDir(root: string, nodeId: string | null): string | null;
  /**
   * One project's settings file as it stands (`.superworker/config.json`): the parsed object, or
   * `null` when it is absent, unreadable or not an object. The settings file is hand-edited, so a
   * typo in it must not stop a close — that tolerance is decided here, once, instead of in every
   * plugin that reads its own fine-grained cells out of it.
   */
  projectSettings(root: string): Promise<Record<string, unknown> | null>;
  /** The microsecond-shape timestamp of now (UTC with a literal `Z`), strictly increasing within the process. */
  nowMicro(): string;
  /** The seconds-shape timestamp of now (the shape lines, tickets and session files use). */
  nowSeconds(): string;
  /** The bytes of one record on disk: two-space indent, non-ASCII as it is, LF on every platform, no trailing newline; deep key sort on the option. */
  jsonBytes(value: unknown, options?: JsonBytesOptions): Uint8Array;
  /** Read one record: present or missing; unparsable bytes throw a `RecordError` (`invalid_utf8` / `parse_failure`), never repaired automatically. */
  readJson(path: string, label?: string): Promise<JsonRead>;
  /**
   * One JSON answer as a command hands it back: this platform's line endings, and the one trailing
   * line ending a printed answer ends with. `indent` 2 (the default) is the indented spelling,
   * `indent` 0 the compact fold.
   */
  jsonText(value: unknown, indent?: number): string;
  /** One number as a title or a body writes it: six significant digits, trailing zeros dropped, the fixed spelling wherever it stays readable. */
  numberText(value: number): string;
  /**
   * The node table of the graph at one project root, as the engine reads it: the same reading every
   * graph verb asks (`graph.readNodeTable`), so what a bad document answers and which cells count as
   * nodes are not re-decided here. A plugin whose word acts on the graph takes the table from this
   * cell; it never reads `ideas.json` itself and keeps no tolerance of its own.
   */
  readGraph(root: string): Promise<{ readonly nodes: Readonly<Record<string, NodeRecord>> }>;
  /**
   * The line table of the ledger at one project root, as the engine reads it: `cycles.readStateLedger`
   * (the one reading of `state.json` — a missing or non-list `cycles` table reads empty, entries that
   * are not line records drop) with every line's roster turned into the canonical `[{id, since}]` shape
   * (`cycles.cycleHoldingOf`). A plugin whose word acts on the lines takes the table from this cell; it
   * never reads `state.json` itself and judges neither the table's shape nor a claim's two on-disk
   * shapes a second time.
   */
  readCycles(root: string): Promise<readonly CycleRecord[]>;
  /**
   * The host's own statement of what it can do for one dispatch (`<record>/meta/host.json`, the landing
   * `paths.hostCapabilityPath` owns): where the file is, and whether it states a session fork is
   * reachable. Absent, unreadable, or any statement other than `fork: true` answers `fork: false` — the
   * tolerance is decided here, once, instead of in every plugin that reads the grounds of a fork.
   */
  hostCapability(root: string): Promise<HostCapability>;
  /**
   * One line's route-session anchor (`<record>/meta/routes/<line>.json`, the landing
   * `paths.routeSessionPath` owns): where it lives and the session id it carries, through the sessions
   * layer's one reader (`sessions.readRouteSession`). An absent file, one that says nothing usable, and
   * a line this machine never routed all read as `session: null` — an absence, never a refusal.
   */
  readRouteSession(root: string, cycleId: string): Promise<RouteSessionReading>;
  /**
   * The declaration beside a plugin's own implementation entry (`plugin.json`, the file name
   * `plugins/scan.ts` owns): the parsed object, read once per process, or `null` when it is absent,
   * unreadable or not an object (that answer keeps no entry, so a declaration installed or repaired
   * between two calls is read again). The caller hands its own module URL (`import.meta.url`), never a
   * path it spelled: "where a plugin's declaration is and what shape it must have" is the engine's
   * reading, so the folders that need their own declared names do not each carry a reader.
   */
  declaration(moduleUrl: string): Promise<PluginDeclaration | null>;
  /** Land a block of bytes onto a path as a whole: a temp file in the target's own directory, fsynced, renamed into place. */
  atomicWrite(path: string, bytes: Uint8Array): Promise<void>;
  /** Land one JSON record: the bytes of `jsonBytes` through the atomic landing. */
  writeJson(path: string, value: unknown, options?: JsonBytesOptions): Promise<void>;
  /**
   * Hold one record lock through one "read → change → write", under the path the caller names:
   * the in-process queue serializes same-path callers, the cross-process mutex is the exclusive
   * creation of an empty file (50 ms probe, 10 s limit), and the timeout throws the decidable
   * `lock_timeout` naming the path. One record, one lock — the record's owner names the path.
   */
  withLock<T>(lockPath: string, body: () => Promise<T>, options?: RecordLockOptions): Promise<T>;
  /** Assemble one command surface from a plugin's own tables: parsing, usage, refusals and writing-verb locking are this engine's one copy. */
  verbSurface<C>(tables: VerbSurfaceTables<C>): VerbSurface<C>;
}

/**
 * The declarations already read, one per declaration path: a plugin folder's declaration is a static
 * fact of that folder, so it is parsed at most once per process — the same read-once its implementation
 * module gets from `plugins/scan.ts`. Shared by every base instance; it holds nothing of a round.
 */
const declarations = new Map<string, Promise<PluginDeclaration | null>>();

/**
 * One declaration path's reading: the parsed object, or `null` for every way it is not one (absent,
 * unreadable, unparsable, not an object). The failure is not thrown: a declaration problem is
 * `doctor`'s to report, and a plugin asking for its own names only has to not stop a round.
 *
 * A reading that came back `null` leaves no entry behind — the folder is re-scanned every round, so a
 * declaration installed or repaired between two calls is seen on the next one (the same policy
 * `plugins/scan.ts` keeps for an implementation entry that failed to load). A parsed one is kept: the
 * file is a static fact of its folder, and one parse is what one process needs.
 */
function declarationAt(path: string): Promise<PluginDeclaration | null> {
  const cached = declarations.get(path);
  if (cached !== undefined) return cached;
  const reading = (async () => {
    try {
      const read = await readJsonFile(path, `${basename(dirname(path))}/${PLUGIN_DECLARATION_NAME}`);
      const value = read.kind === 'present' ? read.value : null;
      return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as PluginDeclaration)
        : null;
    } catch {
      return null;
    }
  })();
  declarations.set(path, reading);
  void reading.then((value) => {
    if (value === null) declarations.delete(path);
  });
  return reading;
}

/** The one spelling of the base, shared by every context: stateless cells over the engine's own modules. */
export function pluginBase(): PluginBase {
  const base: PluginBase = {
    EOL,
    recordDir: (root) => recordPaths(root).recordDir,
    worktreeDir: (root, nodeId) => {
      const id = typeof nodeId === 'string' ? nodeId : '';
      return id === '' ? null : join(recordPaths(root).worktreesDir, short(id));
    },
    projectSettings: async (root) => {
      const path = recordPaths(root).configJson;
      let read: JsonRead;
      try {
        read = await readJsonFile(path, 'config.json');
      } catch {
        return null; // an unreadable settings file is "nothing stated here", never a stopped close.
      }
      if (read.kind !== 'present') return null;
      const value = read.value;
      return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    },
    nowMicro: () => nowMicro(),
    nowSeconds: () => nowSeconds(),
    jsonBytes: (value, options) => jsonBytes(value, options),
    readJson: (path, label) => readJsonFile(path, label),
    jsonText: (value, indent) => jsonText(value, indent),
    numberText: (value) => numberText(value),
    readGraph: (root) => readGraphSnapshot(recordPaths(root)),
    readCycles: async (root) => {
      const ledger = await readStateLedger(recordPaths(root));
      return ledger.cycles.map(canonicalCycleRecord);
    },
    hostCapability: async (root) => {
      const path = hostCapabilityPath(recordPaths(root));
      let value: unknown = null;
      try {
        const read = await readJsonFile(path, 'host capability');
        if (read.kind === 'present') value = read.value;
      } catch {
        value = null; // an unreadable statement is "nothing stated here", never a stopped close.
      }
      const stated = value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
      return { path, fork: stated.fork === true };
    },
    readRouteSession: async (root, cycleId) => {
      const path = routeSessionPath(recordPaths(root), cycleId);
      return { path, session: await readRouteSessionAnchor(root, cycleId) };
    },
    declaration: async (moduleUrl) => {
      let path: string;
      try {
        // The declaration is the entry module's sibling: its own URL names the folder, and the file
        // name is the one `plugins/scan.ts` spells.
        path = join(dirname(fileURLToPath(moduleUrl)), PLUGIN_DECLARATION_NAME);
      } catch {
        return null; // not a module URL this machine can turn into a path: no declaration either.
      }
      return declarationAt(path);
    },
    atomicWrite: (path, bytes) => atomicWriteBytes(path, bytes),
    writeJson: (path, value, options) => atomicWriteJson(path, value, options),
    withLock: (lockPath, body, options) => withRecordLock(lockPath, body, options),
    verbSurface: <C,>(tables: VerbSurfaceTables<C>): VerbSurface<C> => createVerbSurface(tables),
  };
  return Object.freeze(base);
}
