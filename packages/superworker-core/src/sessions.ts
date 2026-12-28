import { readdirSync } from 'node:fs';
import { nowSeconds } from './clock.ts';
import { isSafeCycleSegment } from './cycles/record.ts';
import { readNodeTable, resolveNodeId } from './graph.ts';
import { isJsonObject, isMissingPath } from './fs-helpers.ts';
import { atomicWriteJson, jsonOptionsForRecord, readJsonFile } from './jsonio.ts';
import { withLedgerLock } from './ledgerlock.ts';
import { recordPaths, routeSessionPath, sessionNotePath, type RecordPaths } from './paths.ts';
import type {
  NodeRecord,
  SessionHost,
  SessionNoteEntry,
  SessionNoteRecord,
  SecondsTimestamp,
} from './types.ts';

/** One row of the session file listing: the node, its title on the graph, and the note this machine holds. */
export interface SessionNoteSummary {
  node: string;
  /** The node's title as the graph has it; an empty string when the node is no longer on the graph. */
  title: string;
  note: SessionNoteRecord;
}

/** One node's note as `show` hands it back: which node, its title, and the two lists of the note itself. */
export interface SessionShow extends SessionNoteRecord {
  node: string;
  /** The node's title as the graph has it; an empty string when the node is no longer on the graph. */
  title: string;
}

export interface RouteSessionAnchor {
  readonly session: string;
  readonly host?: SessionHost;
}

export interface SessionsNamespace {
  /**
   * Every session file that can say something, by node, sorted by node id. A page that cannot be read
   * is left out on its own: one bad file never takes the other pages of the book with it.
   */
  list(): Promise<SessionNoteSummary[]>;
  /** Read one node's session file; when nothing was ever written, both lists are empty. */
  show(node: string): Promise<SessionShow>;
  /** Read the local planning session that first bound the line. */
  route(cycle: string): Promise<RouteSessionAnchor | null>;
  /**
   * Note one session under one role: `true` when the file changed, `false` when that same session was
   * already in that list. The read and the write are one act under the project's ledger lock, so the
   * two writers a node can have — the host that opens its session and an engine path noting a
   * discussion entry — never lose one another's entries.
   */
  note(node: string, role: SessionNoteRole, session: string, host?: SessionHost): Promise<boolean>;
}

/** The version of the session file: a version other than this makes the record count as never written. */
const NOTE_VERSION = 1;

/** Fallback host when a caller or legacy record omits a valid non-empty host. */
const DEFAULT_HOST: SessionHost = 'dsh';

/** The names of the two lists, which are also how `reading` reads them. */
const ROLES = ['discussion', 'run'] as const;

/** The role a note is written under; a caller naming a third one is a bug and is refused loudly. */
export type SessionNoteRole = (typeof ROLES)[number];

function emptyNote(): SessionNoteRecord {
  return { v: 1, discussion: [], run: [] };
}

/** Normalize a host value: preserve any valid non-empty string, otherwise fall back to `'dsh'`. */
function normalizeHost(host: unknown): SessionHost {
  if (typeof host !== 'string') return DEFAULT_HOST;
  const trimmed = host.trim();
  return trimmed === '' ? DEFAULT_HOST : trimmed;
}

/**
 * The shape an entry is recognised by under any reading: entries without an object shape or a session
 * id are dropped, an unrecognisable timestamp is null (none is made up), and a valid non-empty host
 * is preserved (missing, empty, or non-string hosts fall back to `'dsh'`).
 */
function cleanEntry(raw: unknown): SessionNoteEntry | null {
  if (!isJsonObject(raw)) return null;
  const entry = raw as Record<string, unknown>;
  const session = entry.session;
  if (typeof session !== 'string' || session === '') return null;
  const clean: SessionNoteEntry = {
    session,
    host: normalizeHost(entry.host),
    at: typeof entry.at === 'string' ? (entry.at as SecondsTimestamp) : null,
  };
  if (typeof entry.source === 'string') clean.source = entry.source;
  return clean;
}

/**
 * One raw session file in the reading shape: two lists, entries outside the closed set dropped, and
 * every entry's valid non-empty host preserved. Nothing in the file can stop the read — one loop, so
 * the fields an entry carries are decided in one place for the reader and the writer that carries a
 * note forward.
 */
export function cleanEntries(record: Record<string, unknown>): SessionNoteRecord {
  const note = emptyNote();
  for (const role of ROLES) {
    const entries = record[role];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const clean = cleanEntry(entry);
      if (clean !== null) note[role].push(clean);
    }
  }
  return note;
}

/**
 * One node's session file, raw: `null` when it can say nothing at all.
 *
 * A missing file, an unreadable one (bad JSON / bad bytes) and an unrecognised version all read as
 * `null` — a session file is local corroboration that any reader can rebuild from the session itself,
 * and it must not be a reason for the engine to die.
 */
async function readRawNote(paths: RecordPaths, nodeId: string): Promise<Record<string, unknown> | null> {
  let raw: unknown;
  try {
    const read = await readJsonFile(sessionNotePath(paths, nodeId), 'session note');
    if (read.kind !== 'present') return null;
    raw = read.value;
  } catch {
    return null;
  }
  if (!isJsonObject(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.v !== NOTE_VERSION) return null;
  return record;
}

/**
 * One node's session file, always in the reading shape: two lists, empty when nothing was written.
 *
 * This is the one reading `show` and the node detail both use: the file first, and nothing else to
 * read (an unreadable file is a page that says nothing, never a refusal). Each entry's recorded
 * non-empty host is preserved, with missing or invalid hosts defaulting to `'dsh'`.
 */
export async function readSessionNote(root: string, nodeId: string): Promise<SessionNoteRecord> {
  const paths = recordPaths(root);
  const record = await readRawNote(paths, nodeId);
  if (record === null) return emptyNote();
  return cleanEntries(record);
}

/**
 * Note one session under one role: `true` when the file changed, `false` when the id was already there
 * (a retry after a partial failure must not leave the same run in the note twice).
 *
 * The read and the write are one act and the project's ledger lock is held for it, so two writers
 * noting two sessions on one node cannot lose one another. A caller already holding the lock (the
 * node registration writes its discussion note inside its own read-change-write) may call this: the
 * lock is re-entrant for the process. The file is rewritten in the canonical shape — two lists,
 * `{v, discussion, run}` — and everything the old file carried forward comes back through
 * `cleanEntries`; nothing else is touched.
 */
export async function appendSessionNote(
  root: string,
  nodeId: string,
  role: SessionNoteRole,
  session: string,
  host?: SessionHost,
): Promise<boolean> {
  if (role !== 'discussion' && role !== 'run') {
    throw new Error(`session note role must be one of ${JSON.stringify([...ROLES])}, got ${JSON.stringify(role)}`);
  }
  if (typeof session !== 'string' || session === '') {
    throw new Error('a session note entry needs a session id');
  }
  const normalizedHost = normalizeHost(host);
  const paths = recordPaths(root);
  return withLedgerLock(paths, async () => {
    const raw = await readRawNote(paths, nodeId);
    const note = raw === null ? emptyNote() : cleanEntries(raw);
    if (note[role].some((entry) => entry.session === session)) return false;
    note[role].push({ session, host: normalizedHost, at: nowSeconds() });
    await atomicWriteJson(sessionNotePath(paths, nodeId), note, jsonOptionsForRecord('session-note'));
    return true;
  });
}

// ── the route-session anchor ─────────────────────────────────────────────────

/**
 * The route-session anchor of one line: which session on this machine routed it — created it, or
 * first bound work into it (`cycle create` / `cycle start` / `cycle add` / `hold --cycle`). The
 * caller the words layer answers for hands its own session identity in as `callerSession`; the
 * creating verbs note it here, and the acceptance-review rounds chain their fork sources from it.
 *
 * Machine-local like the session files: the anchor does not travel with the records. **First write
 * wins**: the one routing moment of a line's life is its first binding, and every later claimant
 * (a review or fix round driving the same line) answers `false` without touching the file. The
 * check and the write are one act under the project's ledger lock, so two sessions first-binding
 * the same line cannot both read an empty anchor and one overwrite the other — the same hold
 * `appendSessionNote` takes for the session files (the lock is re-entrant for the process).
 */
export async function recordRouteSession(root: string, cycleId: string, session: string, host?: SessionHost): Promise<boolean> {
  if (typeof session !== 'string' || session === '') {
    throw new Error('a route-session anchor needs a session id');
  }
  const paths = recordPaths(root);
  const path = routeSessionPath(paths, cycleId);
  return withLedgerLock(paths, async () => {
    if (await anchorSessionOf(path) !== null) return false;
    // The landing builds the directory it writes into (`jsonio`'s one landing): a second mkdir here
    // would be a second reading of "what a write sets up", one of them synchronous.
    await atomicWriteJson(
      path,
      { v: 1, session, ...(host === undefined ? {} : { host: normalizeHost(host) }), at: nowSeconds() },
      jsonOptionsForRecord('session-note'),
    );
    return true;
  });
}

/** The anchor a usable file carries, including its host when recorded. */
async function anchorSessionOf(path: string): Promise<RouteSessionAnchor | null> {
  let read: Awaited<ReturnType<typeof readJsonFile>>;
  try {
    read = await readJsonFile(path, 'route-session anchor');
  } catch {
    return null;
  }
  if (read.kind !== 'present') return null;
  const record = read.value;
  if (!isJsonObject(record)) return null;
  const { session, host } = record;
  if (typeof session !== 'string' || session === '') return null;
  return { session, ...(typeof host === 'string' && host.trim() !== '' ? { host: host.trim() } : {}) };
}

/**
 * One line's route-session anchor id, `null` when this machine never recorded one (or the file
 * says nothing usable). The anchor is corroboration, not a record: an unreadable file is an
 * absence, never a refusal.
 */
export async function readRouteSession(root: string, cycleId: string): Promise<string | null> {
  return (await readRouteSessionAnchor(root, cycleId))?.session ?? null;
}

export async function readRouteSessionAnchor(root: string, cycleId: string): Promise<RouteSessionAnchor | null> {
  if (!isSafeCycleSegment(cycleId)) return null;
  return anchorSessionOf(routeSessionPath(recordPaths(root), cycleId));
}

/**
 * The node table on the graph, through the graph's one reading of ideas.json (`readNodeTable`): only
 * ids and titles are borrowed here, so the records are not judged — and an absent graph reads as an
 * empty one. What a *bad* table reads as is not this reader's business either: the one reader has
 * already refused it (or normalized it), and this one forwards that same answer rather than keeping a
 * second opinion behind a `try`.
 */
async function graphNodes(paths: RecordPaths): Promise<Record<string, NodeRecord>> {
  return (await readNodeTable(paths)).nodes;
}

/** One node's title off the table `graphNodes` read; a node that is gone (or says nothing) gives an empty string. */
function titleOn(nodes: Readonly<Record<string, NodeRecord>>, nodeId: string): string {
  const node = nodes[nodeId];
  if (node === undefined) return '';
  const title = node.title;
  return typeof title === 'string' ? title : '';
}

/** Assemble the sessions namespace: one per project root. */
export function createSessionsNamespace(root: string, defaultHost?: SessionHost): SessionsNamespace {
  const paths = recordPaths(root);

  return {
    async list(): Promise<SessionNoteSummary[]> {
      let names: string[];
      try {
        names = readdirSync(paths.sessionsDir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
          .map((entry) => entry.name)
          .sort();
      } catch (error) {
        // The one reading of an absent directory (the same one `tempclean`'s listing takes): nothing
        // written yet reads as an empty list, and every other failure — a permission, a handle — is
        // thrown rather than dressed up as "there are no sessions".
        if (isMissingPath(error)) return [];
        throw error;
      }
      const nodes = await graphNodes(paths);
      const out: SessionNoteSummary[] = [];
      for (const name of names) {
        const node = name.slice(0, -'.json'.length);
        const record = await readRawNote(paths, node);
        if (record === null) continue;
        const note = cleanEntries(record);
        // A session file that can say nothing does not enter the listing: an empty file is not a session.
        if (note.discussion.length === 0 && note.run.length === 0) continue;
        out.push({ node, title: titleOn(nodes, node), note });
      }
      return out;
    },

    async show(node: string): Promise<SessionShow> {
      const nodes = await graphNodes(paths);
      const uid = resolveNodeId(node, nodes);
      const note = await readSessionNote(root, uid);
      // The title is read off the same table the id was resolved against: a node that is gone gives
      // an empty title, and the note it left behind is still worth reading.
      return { node: uid, title: titleOn(nodes, uid), ...note };
    },

    route: (cycle) => readRouteSessionAnchor(root, cycle),

    /*
     * The one writer on the namespace. It takes the full node id as given: a prefix is an id a
     * reader can say, but a note names the directory a node already has. The lock, the
     * carry-forward cleaning and the de-duplication by session id belong to `appendSessionNote`.
     */
    async note(node: string, role: SessionNoteRole, session: string, host?: SessionHost): Promise<boolean> {
      return appendSessionNote(root, node, role, session, host ?? defaultHost);
    },
  };
}
