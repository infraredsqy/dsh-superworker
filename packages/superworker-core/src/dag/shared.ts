import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { envSessionId } from '../env.ts';
import { RecordError } from '../errors.ts';
import { isJsonObject, rmDirWithRetry, unlinkWithRetry } from '../fs-helpers.ts';
import { adjacency, canReach, ownsKey, resolveNodeKey, type NodeMap } from '../graph.ts';
import { utf8Text } from '../jsonio.ts';
import type { DagAddManyRow } from '../ledger.ts';
import { nodeDir, nodeSpecPath, sessionNotePath, type RecordPaths } from '../paths.ts';
import { appendSessionNote } from '../sessions.ts';
import type { MicroTimestamp, NodeMode, NodeRecord, NodeStatus, NodeWeight } from '../types.ts';

/** The three statuses a graph write may land (`setStatus`'s one gate). */
export const VALID_STATUSES: readonly NodeStatus[] = ['todo', 'shelved', 'completed'];
/** A missing mode always reads as automatic. */
export const DEFAULT_MODE: NodeMode = 'auto';
/** A missing key (or an unrecognised word) always reads as standard: better to send one person too many than to let a node skip the standard path. */
const DEFAULT_WEIGHT: NodeWeight = 'standard';
/** The modes a record may carry (a batch row's gate and the read side's default share it). */
export const VALID_MODES: readonly NodeMode[] = ['auto', 'checkpoint', 'manual'];
/** The weights a record may carry. */
export const VALID_WEIGHTS: readonly NodeWeight[] = ['light', 'standard'];
/** The cells one batch row may carry; any other key is a typo the batch is refused for. */
const BATCH_ROW_KEYS: readonly string[] = ['ref', 'title', 'mode', 'weight', 'depends_on', 'config'];

/** One row's string-array cell: anything but an array of strings is a bad row. */
function stringArrayCell(value: unknown, field: string, row: number): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`row ${row}: ${field} must be an array of strings`);
  }
  return value as string[];
}

/** The weight reading of a node: only light ever landed on disk; everything else is standard. */
export function weightOf(node: NodeRecord): NodeWeight {
  return node.weight === 'light' ? 'light' : DEFAULT_WEIGHT;
}

/**
 * The initial shape of a node record, one construction for the two write points that mint nodes —
 * `add` one at a time, `shapeBatchRows` one row at a time — so the on-disk bytes cannot drift
 * between the single and the batch: six keys in the record writer's order, both timestamps the one
 * `now` the write carries, and the weight rule in its one place (only light lands as a key; a
 * missing key is the one reading of standard, `weightOf`).
 */
export function newNodeRecord(
  title: string,
  status: NodeStatus,
  mode: NodeMode,
  weight: NodeWeight | undefined,
  now: MicroTimestamp,
): NodeRecord {
  const node: NodeRecord = {
    title,
    status,
    mode,
    dependencies: [],
    created_at: now,
    updated_at: now,
  };
  if (weight === 'light') node.weight = 'light';
  return node;
}

/** Add dep to uid's dependencies and look for a cycle; a self-edge is refused, a duplicate edge comes back as false as it was (no-op), and a cycle is rolled back and refused. */
export function tryAddDependency(nodes: NodeMap, uid: string, dep: string): boolean {
  if (dep === uid) throw new Error('self-dependency is not allowed');
  const deps = nodes[uid]!.dependencies;
  if (deps.includes(dep)) return false;
  deps.push(dep);
  const [found, path] = canReach(adjacency(nodes), dep, uid);
  if (found) {
    deps.pop();
    throw new Error(`cycle detected: ${[uid, ...path].join(' → ')}`);
  }
  return true;
}

/**
 * Push one edge in memory if it is not there yet, and refuse a self-edge. This is the seam-wiring
 * spelling of a batch: `split` decides the whole seam before anything lands, and the edge-level cycle
 * check of `tryAddDependency` cannot judge a graph that is only half rewired — the whole-graph check
 * (`detectCycle`) does that once, after the seam is complete.
 */
export function linkOnce(nodes: NodeMap, uid: string, dep: string): void {
  if (dep === uid) throw new Error('self-dependency is not allowed');
  const node = nodes[uid]!;
  const deps = node.dependencies ?? (node.dependencies = []);
  if (!deps.includes(dep)) deps.push(dep);
}

/** One row of a batch, shaped into the record that will land and the raw dependency spellings its edges are wired from. */
export interface ShapedRow {
  /** The row's 1-based number in the file, so every refusal can name it. */
  at: number;
  uid: string;
  ref?: string;
  node: NodeRecord;
  dependsOn: string[];
  config?: Record<string, unknown>;
}

/**
 * Shape and validate a whole batch in memory — the one reading of a batch row: `addMany`
 * (`dag add --from-file`) and `split` (`dag split --from-file`) both come through here, so the two
 * words take the same cells, refuse the same rows with the same sentences and write the same node
 * shape. The only difference is the `status` every row lands as (a split hands the old node's status
 * down) and the one `now` covering the batch. Nothing is inserted into the table here: the caller
 * decides when the batch becomes part of the graph, and every row is judged before any of it lands.
 */
export function shapeBatchRows(
  nodes: NodeMap,
  rows: readonly DagAddManyRow[],
  now: MicroTimestamp,
  status: NodeStatus,
): { prepared: ShapedRow[]; byRef: Map<string, string> } {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('a batch needs a non-empty array of rows (one object per node)');
  }
  const prepared: ShapedRow[] = [];
  const byRef = new Map<string, string>();

  for (const [index, raw] of rows.entries()) {
    const at = index + 1;
    if (!isJsonObject(raw)) {
      throw new Error(`row ${at}: expected an object with a title`);
    }
    const cells = raw as unknown as Record<string, unknown>;
    for (const key of Object.keys(cells)) {
      if (!BATCH_ROW_KEYS.includes(key)) {
        throw new Error(`row ${at}: unknown field "${key}" (allowed: ${BATCH_ROW_KEYS.join(', ')})`);
      }
    }
    if (typeof cells.title !== 'string' || cells.title === '') {
      throw new Error(`row ${at}: title cannot be empty`);
    }
    if (cells.mode !== undefined && !VALID_MODES.includes(cells.mode as NodeMode)) {
      throw new Error(`row ${at}: mode must be one of ${VALID_MODES.join(', ')}`);
    }
    if (cells.weight !== undefined && !VALID_WEIGHTS.includes(cells.weight as NodeWeight)) {
      throw new Error(`row ${at}: weight must be one of ${VALID_WEIGHTS.join(', ')}`);
    }
    const dependsOn = cells.depends_on === undefined
      ? []
      : stringArrayCell(cells.depends_on, 'depends_on', at);
    let config: Record<string, unknown> | undefined;
    if (cells.config !== undefined) {
      if (!isJsonObject(cells.config)) {
        throw new Error(`row ${at}: config must be a plain object (key -> value)`);
      }
      config = cells.config;
    }
    const ref = cells.ref;
    if (ref !== undefined) {
      if (typeof ref !== 'string' || ref === '') {
        throw new Error(`row ${at}: ref must be a non-empty string`);
      }
      if (byRef.has(ref)) throw new Error(`row ${at}: ref "${ref}" is carried by an earlier row`);
      if (ownsKey(nodes, ref)) throw new Error(`row ${at}: ref "${ref}" is already a node id on the graph`);
    }

    const uid = randomUUID();
    // The same shape a single add writes (`newNodeRecord` — the weight rule lives there).
    const node = newNodeRecord(
      cells.title,
      status,
      (cells.mode as NodeMode | undefined) ?? DEFAULT_MODE,
      cells.weight as NodeWeight | undefined,
      now,
    );
    if (ref !== undefined) byRef.set(ref, uid);
    prepared.push({
      at,
      uid,
      ...(ref === undefined ? {} : { ref }),
      node,
      dependsOn,
      ...(config === undefined ? {} : { config }),
    });
  }
  return { prepared, byRef };
}

/** The spec.md location: `<root>/.superworker/nodes/<id>/spec.md` — the one source of the spelling is paths (`nodeSpecPath`). */
export function specPathOf(paths: RecordPaths, uid: string): string {
  return nodeSpecPath(paths, uid);
}

/**
 * The spec.md body of one node, or `null` when the file cannot be read — the file's absence is how
 * "the requirements are not written yet" is expressed, and a deep search skips such a candidate
 * instead of failing. The decoding is the record-IO foundation's one (`jsonio.utf8Text`), so bytes
 * that are not UTF-8 are unreadable the same way. The location always comes from paths; nothing
 * here spells a second one.
 */
export async function readSpecText(specPath: string): Promise<string | null> {
  try {
    return utf8Text(await readFile(specPath));
  } catch {
    return null;
  }
}

/**
 * The one `node_started` refusal of `split`: the code and the sentence frame are one, and each gate
 * hands in only its own fact (`why` — delivered, held, or walked), so a started node reads the same
 * way whichever gate met it first.
 */
export function nodeStartedError(path: string, uid: string, title: string, why: string): RecordError {
  return new RecordError(
    'node_started',
    path,
    `node ${uid}${title ? ` (${title})` : ''} ${why}` +
      'dag split replaces a node that has not started yet. Nothing was changed.',
  );
}

/**
 * The discard one transaction hands back: the node directory and the session note file of one node
 * id, both through the record IO foundation's one removal protocol (`rmDirWithRetry` /
 * `unlinkWithRetry`): an already-gone target counts as gone, and a brief standoff (a Windows
 * process holding the directory for a moment) backs off and retries instead of throwing on the
 * first busy reading — a throw here would interrupt a rollback round and mask the error that
 * caused it. The one construction is shared by every write point that can leave an orphan behind
 * — `add`'s rollback, the `recordTransaction` discard of `addMany` and `split`, and the settle's —
 * so an artifact a node carries is taken away in one place instead of one per caller.
 */
export async function discardNodeArtifacts(paths: RecordPaths, id: string): Promise<void> {
  await rmDirWithRetry(nodeDir(paths, id));
  await unlinkWithRetry(sessionNotePath(paths, id));
}

/**
 * The session these nodes were born in, noted per node, best effort: the id is read at this call,
 * never cached, and failing to write a note must not undo nodes that already landed — the error is
 * swallowed, the note being local corroboration that can be rebuilt from the session at hand. The
 * one construction behind `add`, `addMany` and `split`, so a note's spelling cannot drift apart
 * between the three write points.
 */
export async function noteSessionBestEffort(root: string, ids: readonly string[]): Promise<void> {
  const session = envSessionId();
  if (session === undefined) return;
  for (const uid of ids) {
    try {
      await appendSessionNote(root, uid, 'discussion', session);
    } catch {
      // The note is local corroboration that can be rebuilt from the session at hand.
    }
  }
}

/**
 * One node's record read off an already-read table: the same reading `get` answers (an absence
 * folds to `null`, a spelling naming several refuses), without re-reading ideas.json — a caller
 * holding the table (`prepareDispatch`'s one read for all its slots) asks here per id instead of
 * reopening the file once per slot.
 */
export function nodeFromTable(nodes: NodeMap, id: string): NodeRecord | null {
  const key = resolveNodeKey(id, nodes);
  return key === null ? null : nodes[key]!;
}

/**
 * The excerpt a deep search hands back for a body hit: a short window around the first match,
 * whitespace flattened onto one line, `...` where the window was cut — never the whole spec
 * (reading it in full is `dag open`'s business, after the node is found).
 */
const SNIPPET_PAD = 40;
export function specSnippetOf(pattern: RegExp, text: string): string {
  const found = pattern.exec(text);
  if (found === null) return '';
  const start = Math.max(0, found.index - SNIPPET_PAD);
  const end = Math.min(text.length, found.index + found[0].length + SNIPPET_PAD);
  let excerpt = text.slice(start, end).split(/\s+/).filter(Boolean).join(' ').trim();
  if (start > 0) excerpt = `...${excerpt}`;
  if (end < text.length) excerpt = `${excerpt}...`;
  return excerpt;
}
