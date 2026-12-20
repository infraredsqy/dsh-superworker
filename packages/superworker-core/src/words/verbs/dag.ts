/**
 * The graph words: the `dag` group, from adding nodes to reading, validating and searching the graph.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { holdingIdsOfAll } from '../../cycles';
import type { DagAddManyRow, NodeSummary } from '../../ledger';
import { renderListing } from '../../listing';
import type { ListingGroup } from '../../listing';
import type { Superworker } from '../../open';
import type { NodeStatus } from '../../types';
import { usageError } from '../argparse';
import { EXIT, messageOf, posix, pyCompact, refuse, run, short, splitWords } from '../out';

// ═══ dag: the graph ══════════════════════════════════════════════════════════

/**
 * The one reading of a row file: the file resolved by the caller (against the project root), its bytes
 * parsed as the JSON array of rows a batch takes. The two batch words (`dag add --from-file` and
 * `dag split --from-file`) both come through here, so the three refusals — unreadable, invalid JSON,
 * not an array — are one set of sentences, and a row's own shape is judged once, by the engine.
 */
async function batchRowsFrom(
  file: string,
): Promise<{ rows: DagAddManyRow[] } | { refusal: ReturnType<typeof refuse> }> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    return { refusal: refuse(`--from-file ${file} could not be read (${messageOf(error)})`) };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { refusal: refuse(`--from-file ${file} is not valid JSON (${messageOf(error)})`) };
  }
  if (!Array.isArray(parsed)) {
    return {
      refusal: refuse(`--from-file ${file} must hold a JSON array of rows (one object per node)`),
    };
  }
  return { rows: parsed as DagAddManyRow[] };
}

/**
 * The receipt one freshly created node prints: its id (and the row's `ref`, when it carried one), then
 * the directory its requirements go in. `dag add` and `dag split` both spell their batch this way, so
 * the two lines live here and each word adds only its own.
 */
async function nodeReceiptLines(
  superworker: Superworker,
  node: { readonly id: string; readonly ref?: string },
): Promise<string[]> {
  const specPath = await superworker.ledger.dag.specPath(node.id);
  return [
    node.ref === undefined ? `Node created: ${node.id}` : `Node created: ${node.id}  (ref ${node.ref})`,
    `Node dir: ${posix(dirname(specPath))}`,
  ];
}

/**
 * `dag add`: one node from a title, or a whole batch from a file. The file form is the same graph
 * write for every row: each row prints its id (and its `ref`, when it carried one) and the node
 * directory the requirements go in. `--cycle` colors into a line: a single node at birth (two serial
 * writes, a refused coloring leaving the node on the graph), or the whole batch (one lock, the graph
 * first; a line that is not on the account refuses the batch with not one byte written).
 */
export const dagAddVerb = run("dag add", async (call) => {
  const { values, positionals, superworker, root } = call;
  const titleWords = positionals[0] ?? [];
  const title = titleWords[0] ?? '';
  if (values.from_file === undefined && titleWords.length === 0) {
    // The title cell is optional on the row because the file form carries the titles instead: a call
    // with neither is refused with the sentence a required missing cell would answer with.
    return { code: 2, stderr: usageError(call.spec, 'the following arguments are required: title') };
  }
  if (values.from_file !== undefined) {
    if (titleWords.length > 0) return refuse('give either a title or --from-file', 2);
    // A batch carries the rows' own fields: a per-node option alongside it has nothing to shape. The one
    // exception is `--cycle`, which is not a row cell but the line the whole batch is born into — one
    // batch names one line, exactly as one `add` names one line.
    const alongside = ['mode', 'weight', 'depends_on']
      .filter((cell) => values[cell] !== undefined)
      .map((cell) => `--${cell.replace(/_/gu, '-')}`);
    if (alongside.length > 0) {
      return refuse(
        `--from-file takes the rows' own fields; drop ${alongside.join(', ')} (the rows carry them)`,
        2,
      );
    }
    const file = resolve(root, String(values.from_file));
    const read = await batchRowsFrom(file);
    if ('refusal' in read) return read.refusal;
    const cycle =
      values.cycle === undefined || values.cycle === '' ? undefined : String(values.cycle);
    const added = await superworker.ledger.dag.addMany(
      read.rows,
      cycle === undefined ? {} : { cycle },
    );
    const lines: string[] = [];
    if (cycle !== undefined) lines.push(`Colored into cycle: ${cycle}  (${added.length} node(s))`);
    for (const node of added) lines.push(...(await nodeReceiptLines(superworker, node)));
    return { stdout: lines.join('\n') };
  }
  const node = await superworker.ledger.dag.add({
    title,
    ...(values.mode === undefined ? {} : { mode: values.mode }),
    ...(values.weight === undefined ? {} : { weight: values.weight }),
    ...(values.depends_on === undefined ? {} : { depends_on: splitWords(values.depends_on) }),
  });
  // `--cycle` colors the fresh node into a line's subgraph right at birth: explicit ownership from
  // the first byte. The two writes are the graph's and the line's, in that order — a coloring that
  // is refused (the line does not exist, or the exclusivity gate) leaves the node on the graph,
  // plainly `unassigned`, to be taken in later with `cycle add`.
  let colored: string | undefined;
  if (values.cycle !== undefined && values.cycle !== '') {
    const line = await superworker.ledger.cycles.attach(String(values.cycle), node.id);
    colored = String(line.id);
  }
  const specPath = await superworker.ledger.dag.specPath(node.id);
  return {
    stdout:
      `Node created: ${node.id}${colored !== undefined ? `  (cycle ${colored})` : ''}\n` +
      `Node dir: ${posix(dirname(specPath))}`,
  };
});

/**
 * `dag split`: replace one not-yet-started node with a subgraph read from a row file — the same rows
 * `dag add --from-file` takes. A refused target (delivered, held, or already walked) is the engine's
 * own sentence, and not one byte moves.
 */
export const dagSplitVerb = run("dag split", async (call) => {
  const { values, superworker, root } = call;
  const id = call.at(0)!;
  if (values.from_file === undefined) {
    return refuse(
      'dag split takes the replacement subgraph from a file: ' +
        '`dag split <node-id> --from-file <subgraph.json>` (a JSON array of rows, one object per node)',
      EXIT.refused,
    );
  }
  const read = await batchRowsFrom(resolve(root, String(values.from_file)));
  if ('refusal' in read) return read.refusal;
  const split = await superworker.ledger.dag.split(id, read.rows);
  const lines: string[] = [
    `Replaced: ${split.replaced}  (${split.replaced_title})  →  ${split.nodes.length} node(s)`,
  ];
  for (const node of split.nodes) lines.push(...(await nodeReceiptLines(superworker, node)));
  lines.push(
    split.upstream.length === 0
      ? 'Inherited upstream: none'
      : `Inherited upstream: ${split.upstream.length} node(s) → ${split.entries.length} entry node(s)`,
  );
  lines.push(
    split.downstream.length === 0
      ? 'Took over downstream: none'
      : `Took over downstream: ${split.downstream.length} node(s) → ${split.exits.length} exit node(s)`,
  );
  for (const cycle of split.cycles) lines.push(`Cycle ${cycle} colors the batch in instead`);
  return { stdout: lines.join('\n') };
});

export const dagRmVerb = run("dag rm", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  await superworker.ledger.dag.remove(id, { ...(values.force === true ? { force: true } : {}) });
  return { stdout: `Removed ${id}` };
});

export const dagUpdateVerb = run("dag update", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const patch: Record<string, unknown> = {};
  if (values.title !== undefined) patch.title = values.title;
  if (values.mode !== undefined) patch.mode = values.mode;
  if (values.weight !== undefined) patch.weight = values.weight;
  if (Object.keys(patch).length === 0) {
    return refuse(
      'No changes: provide --title, --mode and/or --weight',
      EXIT.refused,
    );
  }
  await superworker.ledger.dag.update(id, patch);
  return { stdout: `Updated ${short(id)}` };
});

/**
 * `dag depend` / `dag undepend`: the edge edits. `--on` takes a comma-separated list: the whole list
 * is one batch and one graph write, so a missing id refuses every edge of it. A single edge stays
 * silent; a list answers with a receipt, since one write otherwise has nothing to confirm it landed.
 */
export const dagDependVerb = run("dag depend", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const deps = splitWords(values.on);
  if (deps.length === 0) {
    return refuse('dag depend needs --on with at least one dependency id: `--on a,b,c`', EXIT.refused);
  }
  await superworker.ledger.dag.link(id, deps);
  if (deps.length === 1) return {};
  return { stdout: `Linked ${short(id)} → ${deps.length} dependencies: ${deps.map(short).join(', ')}` };
});

export const dagUndependVerb = run("dag undepend", async (call) => {
  const { values, positionals, superworker } = call;
  const id = call.at(0)!;
  const [dep] = (positionals[1] ?? []);
  const dependency = dep ?? values.from;
  if (dependency === undefined) {
    return refuse('specify dependency to remove via positional arg or --from', EXIT.refused);
  }
  await superworker.ledger.dag.unlink(id, dependency);
  return { stdout: `UNLINKED: ${short(id)} → ${short(dependency)}` };
});

export const dagStatusVerb = run("dag status", async (call) => {
  const { positionals, superworker } = call;
  const [id, status] = positionals.map((words) => words[0]);
  await superworker.ledger.dag.setStatus(id, status as NodeStatus);
  return { stdout: `STATUS: ${short(id)} → ${status}` };
});

export const dagApproveVerb = run("dag approve", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const node = await superworker.ledger.dag.approve(id, values.at);
  return { stdout: `APPROVED: ${id} at ${node.approved_at ?? values.at}` };
});

export const dagReviveVerb = run("dag revive", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  const node = await superworker.ledger.dag.revive(id);
  return { stdout: `REVIVED: ${node.title ?? ''} -> todo` };
});

/**
 * `dag list`: one line per node under a status heading, the shape `issue list` answers with too
 * (`src/listing.ts`). The default listing keeps `completed` rows back here rather than by the
 * engine's own status filter — completed nodes are history that would pour into the caller's
 * context, and filtering here lets `--limit` count the rows this line shows; the hidden count is one
 * sentence on stderr, never on stdout.
 *
 * A row is the eight-character id a verb takes, the title, and whatever changes what a reader would
 * do with it: `unassigned` (no line owns this work), `in flight` (a line holds it and its session is
 * out), `light` / `manual` / `checkpoint` (a non-default weight or mode). Those cells are the
 * exception and stay sparse, so the common row is two cells. `--verbose` is the other answer
 * entirely: the full structured rows, dependencies included, for a caller that means to compute.
 */
export const dagListVerb = run("dag list", async (call) => {
  const { values, superworker } = call;
  const statuses: NodeStatus[] | undefined =
    values.status === undefined || values.status.length === 0 ? undefined : values.status;
  const unfinished = statuses === undefined && values.all !== true;
  const limit = values.limit === undefined ? 0 : Number(values.limit);
  const filter: Record<string, unknown> = {};
  if (values.ready === true) filter.ready = true;
  if (statuses !== undefined) filter.status = statuses;
  if (!unfinished) filter.limit = limit;
  const listed = await superworker.ledger.dag.list(filter);
  const shown = unfinished ? listed.filter((row) => row.status !== 'completed') : listed;
  const rows = unfinished && limit > 0 ? shown.slice(0, limit) : shown;
  const stdout = values.verbose === true
    ? pyCompact(await verboseList(superworker, rows))
    : thinListing(rows, await heldNodeIds(superworker), unfinished);
  const hidden = listed.length - shown.length;
  return hidden > 0 ? { stdout, stderr: hiddenNote(hidden) } : { stdout };
});

/**
 * The thin listing, or one sentence when it has no row to show: a caller that asked what is on the
 * graph must not be left with an empty answer it cannot tell from a command that said nothing at
 * all. The sentence names which view came back empty, because `--all` on a graph with nothing on it
 * and the default view on a graph whose work is all delivered are two different facts.
 */
function thinListing(
  rows: readonly NodeSummary[],
  held: ReadonlySet<string>,
  unfinished: boolean,
): string {
  const listing = renderListing(dagGroups(rows, held));
  if (listing !== '') return listing;
  return unfinished ? 'No unfinished nodes.' : 'No nodes.';
}

/**
 * The graph as the thin listing: one block per status the rows carry, `todo` first (the state a
 * reader acts on), then `shelved`, then `completed` when `--all` put the history back. The order
 * inside a block is the one the engine answered with — urgency × importance, or whatever filter the
 * caller named — so the grouping never reorders the ranking, it only puts a heading over the rows
 * that already stood together.
 */
function dagGroups(rows: readonly NodeSummary[], held: ReadonlySet<string>): ListingGroup[] {
  const groups = new Map<string, ListingGroup['rows'][number][]>();
  for (const row of rows) {
    const bucket = groups.get(row.status) ?? [];
    bucket.push([short(row.id), row.title, ...nodeMarks(row, held)]);
    groups.set(row.status, bucket);
  }
  const order = ['todo', 'shelved', 'completed'];
  return order.map((status) => ({
    header: status,
    rows: groups.get(status) ?? [],
  }));
}

/**
 * The cells a thin row carries beside its id and title: the sparse marks, in one fixed order. Each
 * is its own cell — a mark is one word a reader scans for, not a sentence glued onto the row.
 */
function nodeMarks(row: NodeSummary, held: ReadonlySet<string>): string[] {
  const marks: string[] = [];
  if (row.unassigned === true) marks.push('unassigned');
  if (held.has(row.id)) marks.push('in flight');
  if (row.weight === 'light') marks.push('light');
  if (row.mode !== 'auto') marks.push(row.mode);
  return marks;
}

/**
 * The nodes some line holds right now — the claim, read through the line layer's own reader. The
 * listing prints it because a node's persisted status cannot say it: a claimed node is still `todo`
 * on the graph, and "is somebody already on this" is the one thing a reader must not get wrong.
 */
async function heldNodeIds(superworker: Superworker): Promise<ReadonlySet<string>> {
  return holdingIdsOfAll(await superworker.ledger.cycles.list());
}

function hiddenNote(hidden: number): string {
  return `(${hidden} completed node(s) hidden; pass --all or --status completed, or run dag search, to see them)`;
}

async function verboseList(superworker: Superworker, rows: readonly unknown[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const row of rows) {
    const one = row as { id: string };
    const info = await superworker.ledger.dag.info(one.id, { verbose: true });
    out.push({
      ...one,
      deps: info.depends_on.map((edge) => edge.id),
      dependents: info.depended_by.map((edge) => edge.id),
    });
  }
  return out;
}

export const dagInfoVerb = run("dag info", async (call) => {
  const { values, superworker } = call;
  const id = call.at(0)!;
  const info = await superworker.ledger.dag.info(id, { ...(values.verbose === true ? { verbose: true } : {}) });
  return { stdout: pyCompact(info) };
});

export const dagContextVerb = run("dag context", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  return { stdout: pyCompact(await superworker.ledger.dag.context(id)) };
});

export const dagSearchVerb = run("dag search", async (call) => {
  const { values, superworker } = call;
  const query = call.at(0)!;
  const hits = await superworker.ledger.dag.search(query, {
    ...(values.limit === undefined ? {} : { limit: Number(values.limit) }),
    ...(values.active_only === true ? { activeOnly: true } : {}),
    ...(values.verbose === true ? { verbose: true } : {}),
  });
  return { stdout: pyCompact(hits) };
});

export const dagOpenVerb = run("dag open", async (call) => {
  const { superworker } = call;
  const id = call.at(0)!;
  return { stdout: posix(await superworker.ledger.dag.specPath(id)) };
});

export const dagValidateVerb = run("dag validate", async (call) => {
  const { superworker } = call;
  const report = await superworker.ledger.dag.validate();
  const lines: string[] = [];
  // The grouping reads the report's own `kind` field, never the sentence: the wording is display
  // only (`text`), so a reworded problem still lands in the check it failed.
  const cycleLines = report.problems.filter((problem) => problem.kind === 'no_cycles');
  const danglingLines = report.problems.filter((problem) => problem.kind === 'no_dangling');
  const otherLines = report.problems.filter(
    (problem) => problem.kind !== 'no_cycles' && problem.kind !== 'no_dangling',
  );
  if (cycleLines.length === 0) lines.push(`PASS  check=no_cycles  nodes=${report.total}`);
  else lines.push(...cycleLines.map((problem) => problem.text));
  if (danglingLines.length === 0) lines.push('PASS  check=no_dangling');
  else lines.push(...danglingLines.map((problem) => problem.text));
  lines.push(...otherLines.map((problem) => problem.text));
  lines.push(`Total nodes: ${report.total}`);
  for (const [status, count] of Object.entries(report.status_counts).sort(([a], [b]) => (a < b ? -1 : 1))) {
    lines.push(`  ${status}: ${count}`);
  }
  return { stdout: lines.join('\n'), ...(report.ok ? {} : { code: 1 }) };
});

export const dagHelpVerb = run('dag help', async (call) => {
  return { stdout: call.helpText(call.specOf(call.groupFor('dag')!)) };
});
