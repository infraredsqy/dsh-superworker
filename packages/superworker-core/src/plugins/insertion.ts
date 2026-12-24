import type { DagNamespace } from '../ledger';
import { atomicWriteJson, readJsonFile, recordTextBytes } from '../jsonio';
import { isJsonObject } from '../fs-helpers';
import { nodeConfigPath, nodeSpecPath, recordPaths, type RecordPaths } from '../paths';
import { pluginBase } from './base';
import type { InsertRouteOverrides } from './routing';
import type { NormalizedOffer } from './types';

/** The record base every landing in this layer goes through: the same stateless object `ctx.base` is. */
const BASE = pluginBase();

/**
 * The core mechanism that turns an offer into a real node on the graph: set the node up, write its text, wire the
 * edges — "the declaration says what it wants, the mechanism says how it lands":
 *
 * 1. **the uuid**: `ledger.dag.add` mints and returns it in this process (no subprocess printing a uuid back: the
 *    dag namespace here is in the same process, and the return value carries the id directly). The node carries
 *    the offer's dedupe identity as its `inserted_by` cell — the one marker dedupe reads, one live node per
 *    identity;
 * 2. **the spec**: the generated text is written into the new node's `spec.md` — the node's session opens much
 *    later, and the text lands in the same step as the node;
 * 3. **the edges**: `after` (the node being closed) → the new node; and `before` (the node originally picked) is
 *    re-hung onto the new node. The old edge of `before` is taken off first (without tearing it the graph would
 *    cycle and the graph namespace would refuse), and that is exactly how an insertion voids this close's pick.
 *
 * **The spec text travels one way**: it is written into the new node's `spec.md` and nowhere else. The node's
 * record carries no cell for it, so nothing is handed to the graph namespace beside the title and the identity.
 * Coloring the node into its line's subgraph is the caller's step (the cycles namespace owns that record).
 *
 * The spec.md location is not spelled here: `paths.nodeSpecPath` is the one home of that spelling, so the
 * path an offer is told about and the path the text lands on cannot drift apart.
 *
 * An insertion is a graph edit and nothing more: it opens no session, does not move the line's hand and pins no
 * node. Every offer lands on its own and is contained on its own: one exploding offer spends only itself (one
 * WARNING line) and the rest still enter the graph.
 */

/** The placeholder in the spec text before the uuid exists. */
export const NEW_NODE = '%DUID%';

/** One landed insertion: the new node and where it goes. */
export interface AppliedInsertion {
  readonly plugin: string;
  readonly nodeId: string;
  readonly title: string;
  /** The dedupe identity the node carries (its `inserted_by` cell). */
  readonly identity: string;
  /** Where the new node's spec.md lands (the forward-slash spelling a person reads). */
  readonly specPath: string;
  readonly why: string;
  readonly note: string;
  /** The route cells this landing wrote onto the node's own layer; absent when none resolved. */
  readonly route?: InsertRouteOverrides;
}

/** Hooks a caller counts with while one offer lands. */
export interface ApplyInsertionOptions {
  /**
   * Called the moment `dag.add` has landed the node — the point this offer is a real insertion on
   * the graph. A caller counting insertions counts here: a node on the graph is an insertion even
   * when a later step of this landing fails (an edge, the spec write), so the settle's drain gate
   * cannot be walked around by a half-landed insertion. The id is the caller's coloring duty too:
   * when this landing fails after the call, the caller's catch still colors that id into its
   * line's subgraph — a landed node belongs to the line, never to nobody.
   */
  onAdded?(nodeId: string): void;
  /**
   * The route the resolution decided for this node, written onto its own layer once the node is on
   * the graph: dispatch reads that layer first, so the decision made at insertion is the one the
   * opening carries out. Only the cells that actually resolved are written — an absent cell is
   * "the chain decides", never an empty pin.
   */
  route?: InsertRouteOverrides;
}

/**
 * The config.json cells one route spells: the host as the plain word, the model as the one-host map
 * it was resolved for — the bound entry object when the selection states an effort, the bare route
 * string when it does not (the model at its default effort, the shape every older reader takes). A
 * cell that resolved to nothing writes nothing — this is the "only a non-empty override lands" half
 * of the rule, kept beside the writer so the two cannot drift.
 */
function routeCellsOf(route: InsertRouteOverrides | undefined): Record<string, unknown> {
  if (route === undefined) return {};
  const cells: Record<string, unknown> = {};
  if (route.host !== undefined && route.host !== '') cells['host'] = route.host;
  if (
    route.model !== undefined && route.model !== '' &&
    route.modelHost !== undefined && route.modelHost !== ''
  ) {
    cells['model'] = {
      [route.modelHost]:
        route.modelEffort === undefined || route.modelEffort === ''
          ? route.model
          : { model: route.model, effort: route.modelEffort },
    };
  }
  return cells;
}

/**
 * The whole landing of one offer: `add` (the text is evaluated first, so a builder that explodes leaves
 * nothing behind) → writing spec.md → the edges. `closed` names what the insertion hangs behind: the close
 * seam names the one node being closed (with `targetId`, the node this close would have opened next, the
 * insertion splices itself in front of it); the drain seam names every sink of the subgraph it re-opens, so
 * the landed node reads as the line's downstream rather than a stray nothing owes.
 */
export async function applyInsertion(
  root: string,
  dag: DagNamespace,
  offer: NormalizedOffer,
  closed: string | readonly string[] | null,
  targetId: string | null,
  options: ApplyInsertionOptions = {},
): Promise<AppliedInsertion> {
  const paths: RecordPaths = recordPaths(root);

  const described = await offer.specOf(NEW_NODE);
  if (typeof described !== 'string') {
    throw new TypeError(`\`spec_of\` must return the node's text as a string, got ${typeof described}`);
  }
  const added = await dag.add({
    title: offer.title,
    inserted_by: offer.identity,
  });
  // The node is on the graph: the insertion has happened, whatever the rest of this landing does.
  options.onAdded?.(added.id);

  // The edges land separately in a fixed order: depend after add (depend pushes the new node's updated_at one more
  // notch, and that is the shape of the bytes on disk). One `link` call covers the whole behind-list: every edge
  // lands or none does. The other end is wired only when exactly one node is named (without removing the old
  // before→after edge the graph would cycle); the closing seam has no picking step, so targetId is always null.
  const behind = closed === null ? [] : Array.isArray(closed) ? [...closed] : [closed];
  if (behind.length > 0) {
    await dag.link(added.id, behind);
  }
  if (behind.length === 1 && targetId !== null) {
    await dag.unlink(targetId, behind[0]!);
    await dag.link(targetId, added.id);
  }

  // The text: evaluated a second time once the real uuid is in hand, and written into the new node's own spec.md
  // (this write is what creates the file: `dag.add` lays the node directory down and leaves no spec.md behind,
  // its absence being how "the requirements are not written yet" is expressed). The landing is the base's
  // atomic one; the bytes are the record spelling (`recordTextBytes`): any line ending the plugin's text
  // already carries becomes one break written as LF, so a spec.md is the same bytes on every platform and
  // a Windows plugin's CRLF template is not doubled. A spec.md cut in half by an interruption would read as
  // requirements that are half written, and its presence is exactly what says that they are.
  const text = await offer.specOf(added.id);
  if (typeof text !== 'string') {
    throw new TypeError(`\`spec_of\` must return the node's text as a string, got ${typeof text}`);
  }
  const specPath = nodeSpecPath(paths, added.id);
  await BASE.atomicWrite(specPath, recordTextBytes(text));

  // The route: the non-empty overrides land on the node's own layer, in the same atomic spelling the
  // settings chain reads back. A fresh node carries no settings file, so this is the file's birth in
  // the ordinary case; an existing one is honored cell by cell, never rewritten whole.
  const routeCells = routeCellsOf(options.route);
  let landedRoute: InsertRouteOverrides | undefined;
  if (Object.keys(routeCells).length > 0) {
    const configPath = nodeConfigPath(paths, added.id);
    const read = await readJsonFile(configPath);
    const data = read.kind === 'present' && isJsonObject(read.value) ? { ...read.value } : {};
    Object.assign(data, routeCells);
    await atomicWriteJson(configPath, data);
    landedRoute = options.route;
  }

  return {
    plugin: offer.plugin,
    nodeId: added.id,
    title: offer.title,
    identity: offer.identity,
    specPath,
    why: offer.why,
    note: offer.note,
    ...(landedRoute === undefined ? {} : { route: landedRoute }),
  };
}
