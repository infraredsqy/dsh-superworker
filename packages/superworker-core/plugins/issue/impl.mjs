/**
 * The issue plugin's own implementation: the judgement and the node's body, plus the command entry
 * point.
 *
 * **The machinery in this file is accounted for, piece by piece.** Five pieces remain below — two of
 * them still written out again in the sibling plugin that watches test wall clock
 * (`plugins/test-audit/impl.mjs`) on purpose, because each plugin folder is installed and removed on
 * its own and nothing is shared between two of them — not a module, not a template. Each piece has a
 * named destination, so a person can see which of them have moved and which ones are meant to stay
 * copies:
 *
 *   1. reading the declaration — **one spelling, the engine's**: `await ctx.base.declaration(import.meta.url)`
 *      hands this folder its own parsed `plugin.json` (`src/plugins/base.ts` reads it, once per process), so
 *      no folder carries a reader of its own and there is no copy to keep in step. The `objectOf` shape
 *      test below is this file's own reading of the tables it takes out of that declaration;
 *   2. pairing it with the prose (the summary, the unit) — each side carries its own, held by the
 *      pairing test: the prose is the plugin's own words;
 *   3. the dependency reading — gone: the host gate reads the declaration's `requires` against the
 *      installed set and the parents' own switches, so this file carries no judgement of its own any more;
 *   4. the `>=` comparison against the line — **the ctx seam's** (`ctx.crossesLine`): one comparison,
 *      in one place;
 *   5. assembling the offer (title, dedupe identity, body builder, one line of why) — each side carries its own,
 *      held by the pairing test: the shape is shared, the words are not;
 *   6. the six-significant-digit formatter — gone: `ctx.base.numberText` is the one spelling of that
 *      number, so the titles and the spec bodies of both plugins print a reading the same way;
 *   7. the generated spec template — **the ctx seam's** (`ctx.maintenanceSpec`): the landing path and
 *      the sections are the engine's layout, not a plugin's; this file hands the words.
 *
 * 4 and 7 have landed in the context; the convergence was never one plugin importing the other's
 * file. What still is a copy (2 and 5) stays one by design, and 1 is already the engine's one
 * reading.
 *
 * The host loads this file by path (the `plugin.json` beside it is its declaration), so it imports
 * nothing from the engine: everything it touches is brought by the `ctx` handed in —
 *
 *     ctx.knob(name)            the effective value of one knob down the whole chain
 *     ctx.reading(key)          the number behind one declared reading; the source it claims is the
 *                               function that supplies it (the `pool_weight` below), so the pool's
 *                               own number arrives this way
 *     ctx.nodesInsertedBy(identity) the ids of nodes still open (todo or shelved) that this identity inserted
 *     ctx.crossesLine(value, line)  whether one reading crosses the line in force (the one `>=`
 *                               comparison, in the ctx seam)
 *     ctx.maintenanceSpec(id, words) the engine's one maintenance-spec skeleton, rendered from this
 *                               metric's own words (the PROSE pairing below)
 *     ctx.capture(argv)         run one command inside this process and hand back its output (kept for
 *                               a plugin that really has to ask another word; this one does not: the
 *                               pool's number is computed by a function it imports)
 *     ctx.specPath(node_id)     where one node's spec.md lands (this tree's own layout)
 *     ctx.base                  the engine's record base (bytes, atomic landing, record lock,
 *                               moments, command-surface mechanics) — the pool's tools take their
 *                               mechanics from here instead of carrying a second copy
 *     ctx.root / ctx.cycle / ctx.nodeId / ctx.sig / ctx.dag / ctx.target
 *
 * **This file belongs to this plugin alone**: reading the declaration, pairing it with the prose
 * below, comparing the number against the line, assembling the offer, writing the node's title and
 * body — all of it here; on the engine's side there is only merging names, looking for collisions,
 * and the insertion mechanism that turns an offer into a node.
 *
 * `offer(ctx)` is the whole contract between this file and the engine: hand back the insertion this
 * pass wants (title, dedupe identity, body builder, a line of why), or `null` (the usual answer). It does not
 * land a byte, does not open a session, and does not stop for a number it cannot read: a close whose
 * metric has no readable number gets `null` here, which is where "a close without this plugin is the
 * same bytes as before" comes from. The line itself carries a factory default in the declaration
 * (40), so even a zero-config close reads the pool's weight and judges against 40; only a metric
 * whose `default` is `null` closes unasked and unjudged.
 *
 * **The pool's weight is not reported by the session.** This plugin claims the source it takes the
 * number from (`sources` in `plugin.json`) and names the function below that computes it, so the
 * number comes in through `ctx.reading` — the pool's tools are therefore this folder's own business,
 * and the engine does not have to know. A number that cannot be read counts as "not known this pass",
 * never as 0: reading it as 0 would make a real debt look paid off.
 */
import { main as runCommand, poolWeight } from './tools/commands.mjs';
import { repointPlanPaths } from './tools/storage.mjs';

// ── The declaration beside this file ─────────────────────────────────────────
// The names (which reading, which line, which method) live in `plugin.json`; they are not
// written a second time here. It is read through the engine's one seam
// (`ctx.base.declaration(import.meta.url)`, see `src/plugins/base.ts`): the folder asks with its own
// module URL and the engine answers the parsed declaration, so no plugin folder carries a reader of
// its own and the three that need one cannot drift apart. A declaration that cannot be read (`null`)
// leaves this plugin without any judgement for the pass — the same treatment as throwing inside
// `offer`.

/**
 * What this one reading measures, in the words shown to whoever reads it. The declaration carries the
 * mechanical half (which line, which method, the source this reading takes its number
 * from); this table carries only the words, and a metric the declaration names but this table does
 * not know is simply not judged (a declared reading nobody knows is what doctor reports).
 *
 * `where` says how the number is obtained, so the node that receives it knows whether to measure or
 * to look; `subject` / `criterion` / `remedy` are the mechanical completion rule the spec carries:
 * what gets pulled back under the line, how much the next close must read, and what to run to see it.
 */
const PROSE = {
  issue_pool_weight: {
    unit: '',
    subject: "the issue pool's weighted sum",
    where: '`issue weight` (the issue tool computes it itself; it does not go into a note)',
    criterion: "the pool's weighted sum the tool computes at the next close must be **below**",
    remedy: 'run `issue weight -v` to see how this number adds up, '
      + 'and confirm it is back under the line',
  },
};

// ── The reading: one function of the pool's own folder ───────────────────────
// The pool's number is computed by the command surface that owns the pool, so this reading is that
// same function, imported: one folder, one plugin's files, no plugin contract in the way. What a
// command prints is for a person to read; a number this plugin judges against a line is not read back
// out of that text.

/**
 * How heavy the pool is, computed by the pool's own tools; it throws what the pool's reader throws (an
 * unreadable pool is a number this pass does not know, never 0). The pool's own layer reads and writes
 * through the record base the host hands in (`ctx.base`) — the engine's one foundation, no second copy.
 */
export async function pool_weight(ctx) {
  return poolWeight(ctx.root, ctx.base);
}

// ── Metrics: the declaration's names, this file's words ──────────────────────

/** The declared metrics paired with the prose above, in the declaration's own order; a metric with no prose here cannot produce a body and is skipped. */
function metricsOf(decl) {
  const declared = objectOf(decl.metrics);
  const readings = objectOf(decl.readings);
  const out = [];
  for (const [key, spec] of Object.entries(declared)) {
    const prose = PROSE[key];
    if (spec === null || typeof spec !== 'object' || Array.isArray(spec) || prose === undefined) continue;
    // The source cell is checked for its shape only: a reading that names no source is not served
    // (doctor reports it), so this metric is not judged — no fallback source is invented here, and
    // the number never comes from the ticket by accident. Whether the core *serves* the word it does
    // name is the registry's question (`readingsOf` asks `servedSources` as well), and this file sees
    // no registry: the half it can make is this one. The source itself rides on nothing: the metric
    // answers `reading` / `line` / `method`, so this cell is only ever read here.
    if (typeof objectOf(readings[key]).source !== 'string') continue;
    out.push({ ...prose, ...spec, reading: key });
  }
  return out;
}

/** The object shape of one declared entry; an entry that does not fit counts as an empty table (declaration problems are doctor's to report, this file only has to not throw). */
function objectOf(value) {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

// ── Judgement ────────────────────────────────────────────────────────────────

/**
 * One metric's (value, line), `null` when either half is missing.
 *
 * The comparison is the ctx seam's (`ctx.crossesLine`): the line is the last number still
 * acceptable, so reading exactly the line means the debt is right at the ceiling and the insertion
 * fires — and a half that is not a number is no crossing, never a guess.
 */
function wired(ctx, metric, values, lines) {
  const value = values[metric.reading];
  const line = lines[metric.line];
  return ctx.crossesLine(value, line) ? [value, line] : null;
}

/**
 * The insertion this plugin wants right now, or `null` (the usual answer).
 *
 * `null` covers every way this plugin stays silent: the metric has no number, no line is drawn on this
 * line, the number is under the line, and this metric's node is still open — one identity has one live
 * node at a time (the dedupe reads the `inserted_by` cell the landed node carries). Whether this plugin
 * is asked at all is not one of them: the host's gates (`enable_knob`, and the declaration's
 * `requires` against the installed parents) are answered before this door is knocked on.
 *
 * Asking the pool late is deliberate: a line with nothing drawn on it does not read the pool at all.
 */
export async function offer(ctx) {
  const decl = await ctx.base.declaration(import.meta.url);
  if (!decl) return null;
  const cycle = ctx.cycle || {};
  const declared = metricsOf(decl);
  if (declared.length === 0) return null;
  const lines = {};
  for (const metric of declared) {
    const value = await ctx.knob(metric.line);
    if (value !== null && value !== undefined) lines[metric.line] = value;
  }
  if (Object.keys(lines).length === 0) {
    // The declaration states the factory line (40), so even a zero-config close reads a line and
    // judges against it; "never configured, never asked, never judged" is the shape of a metric
    // whose `default` is `null`, not this one. This branch answers only when the knob cannot be
    // read at all — a guard, not a live zero-config path.
    return null;
  }
  // The switch is not read here. `enable_knob` is the host's gate, in one place (`enabled()` in
  // `src/plugins/host.ts`): a plugin whose switch is off is skipped before this door is asked at all,
  // and an unreadable switch counts as off there. Asking again here would be a second implementation
  // of one rule, with its own tolerance.
  const values = {};
  for (const metric of declared) {
    if (!(metric.line in lines)) continue;
    // The number comes in through `ctx.reading`: the source this declaration claims is supplied by
    // `pool_weight` below, and the engine hands its answer back as it is.
    const value = await ctx.reading(metric.reading);
    if (value !== null && value !== undefined) values[metric.reading] = value;
  }
  if (Object.keys(values).length === 0) return null;
  for (const metric of declared) {
    const got = wired(ctx, metric, values, lines);
    if (got === null) continue;
    if (ctx.nodesInsertedBy(metric.method).length > 0) {
      // One identity, one live node: while this metric's node is still open, the next crossing waits.
      continue;
    }
    const [value, line] = got;
    const hit = { ...metric, value, at: line };
    hit.title = titleOf(hit, ctx.base);
    // A function, not that text: the node's uuid decides where the body lands, and the uuid only
    // exists once the node does. The body is the ctx seam's one maintenance-spec skeleton
    // (`ctx.maintenanceSpec`), rendered from this metric's own words.
    const words = specWords(ctx, hit);
    const specOf = (nodeId) => ctx.maintenanceSpec(nodeId, words);
    return offerOf(ctx, cycle, hit, specOf);
  }
  return null;
}

/**
 * The rehearsal of `offer`: this gate reads — the knob chain, and the pool's own `weight` command through
 * `ctx.capture` — and writes nothing, so the same question answers the same way on a rehearsal context. A
 * rehearsal's `ctx.run` refuses (an effect belongs to the timing itself); this file never calls it.
 */
export const offer_preview = offer;

/** One number as the reader sees it: the engine's one spelling (`ctx.base.numberText`), plus the metric's unit. */
function shown(base, value, unit) {
  return `${base.numberText(value)}${unit ?? ''}`;
}

/** That crossing, as the engine reads it: what to insert, and the note around it. */
function offerOf(ctx, cycle, hit, specOf) {
  const target = ctx.target || {};
  const targetId = target.id || '';
  const closed = ctx.nodeId || '';
  const reading = shown(ctx.base, hit.value, hit.unit);
  const line = shown(ctx.base, hit.at, hit.unit);
  const note = `${hit.subject} read ${reading}, over the line ${line} in force for this close `
    + `(the \`${hit.line}\` knob): a node is inserted between the just-closed ${String(closed).slice(0, 8)} `
    + `and the ${target.title || targetId} it had picked. No session was opened, `
    + 'and the inserted node is not pinned: which node the next dispatch picks is the usual '
    + "ranking's call (on a line that fills several slots, this same close may have pinned "
    + 'the rest of its fill). After committing and pushing: '
    + `\`plan --cycle ${cycle.id} --json\`, then \`hold <that node> --cycle ${cycle.id}\` and `
    + `\`dispatch ${cycle.id}\` — or the composed \`advance --cycle ${cycle.id}\`.`;
  return {
    title: hit.title,
    identity: hit.method,
    spec_of: specOf,
    why: `${hit.reading} = ${reading} (line ${line})`,
    note,
  };
}

// ── The node's own body ──────────────────────────────────────────────────────

/** The node's title: which metric, which line, one line for people to read. */
function titleOf(hit, base) {
  return `Maintenance: ${hit.subject} = ${shown(base, hit.value, hit.unit)}, `
    + `over the line ${shown(base, hit.at, hit.unit)}`;
}

/** What the next judgement of this debt reads: the issue tool computes the pool's number itself, so it does not go into the note where nobody would use it. */
function closingReading(hit, base) {
  return '- the issue tool computes this metric itself (`issue weight`); the note does '
    + 'not carry it:\n'
    + '  at the next close, a number the tool computes below'
    + ` ${shown(base, hit.at, hit.unit)} counts as back under the line.\n`;
}

/**
 * The words this metric hands the engine's one maintenance-spec skeleton (`ctx.maintenanceSpec`):
 * the PROSE pairing above, the read and the line in force, and the closing paragraph of this
 * metric's own (what the next close reads). The sections and the landing path are the seam's; no
 * project function name, file path or line number of this project is handed in — which files to
 * touch is the node's own business, and a guessed template is a template that lies.
 */
function specWords(ctx, hit) {
  return {
    subject: hit.subject,
    where: hit.where,
    value: hit.value,
    unit: hit.unit ?? '',
    line: hit.at,
    lineKnob: hit.line,
    method: hit.method,
    criterion: hit.criterion,
    remedy: hit.remedy,
    closingReading: closingReading(hit, ctx.base),
  };
}

// ── The second entry point: commands ─────────────────────────────────────────
// The declaration reports the word `issue`, and the host hands the rest of that line's arguments to
// this folder's own command surface, still reading the project root the engine handed in. One
// implementation serves both entry points: this is what "a plugin is a folder plus one implementation"
// means.

/** `issue …`: this folder's own tool; the command surface's verbs live in `tools/commands.mjs`. */
export async function main(argv, ctx) {
  return runCommand(argv, ctx);
}

// ── The directory move: this plugin's record carried across ──────────────────
// The engine's `migrate` renames the record directory. The pool's `plan_path` values name paths inside
// it, so they have to follow — but the pool belongs to this folder, and the engine reads no byte of it.
// The engine therefore hands the two directory names to this door, and the pool's own writer does the
// rest under the pool's own lock (`tools/storage.mjs`): one read → change → write, no second writer.

/**
 * The migration's hand-over: repoint the pool's `plan_path` values that name the old record directory
 * and answer the two counts the report carries. A door the engine asks of every plugin folder — this
 * one owns the record those paths live in, so it is the one answering.
 */
export async function plan_paths_moved(change, ctx) {
  return repointPlanPaths(ctx.root, change, ctx.base);
}