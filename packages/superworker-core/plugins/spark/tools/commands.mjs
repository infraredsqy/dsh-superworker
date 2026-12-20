/**
 * The spark pool's verbs: each verb is one entry of the command surface.
 *
 * The surface is the engine's per-word shell (`ctx.base.verbSurface`, the shell of this word's own
 * tables in the engine's `src/plugins/verb-surface.ts`): hand it this word's tables and it answers
 * the assembled surface — splitting a line into flags and positional arguments, the closed-set and
 * positional-count refusals, the usage page, the help spellings, and the lock the writing verbs run
 * under. The assembly is the shell's own cache, keyed by this word's tables, and the usage page is
 * rendered at every call — the record directory's name in the blurb is the base's own layout read
 * then, so a long-lived process that switches projects reads the help of the project in hand. What
 * is left here is the pool's own words (which flags and verbs exist, what each verb does to the
 * pool, the text a person reads) and the one guard sentence naming this word's own cell when the
 * host hands no base in.
 *
 * A spark is **not graph work**: it carries no dependencies, buys no scheduling and never enters
 * `ideas.json`. `add` parks one; `promote` records what it turned into (a node id or a cycle name —
 * the target is the caller's word, stored verbatim; creating that node or cycle is the caller's
 * separate move); `done` records that the idea was finished outside the pipeline; `drop` sets it
 * aside; `list` reads the pool, the open sparks by default. Nothing here writes the graph.
 *
 * A command answers text (what a person reads) or a number (the exit code it asks its caller to
 * leave with), and its two ways of ending are not the same ending: a **usage error** — an unknown
 * verb, a flag the verb does not take, the wrong number of positional arguments, a value outside a
 * flag's closed set, a line that names no target — carries `code: 2` and is answered with the usage
 * line; any other failure is thrown, and the host folds it into `main failed` with `code: 1`. A
 * state the record is already in (`already promoted`, `already dropped`, `not found`) is the second
 * kind: the line was well formed, the pool says no.
 *
 * `--json` prints the record it acted on (or, for `list`, the rows in reading order) instead of the
 * sentence, so a caller that has to follow up with an id does not parse prose.
 */
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import {
  VALID_STATUSES,
  missingSpark,
  readSparks,
  withSparksLock,
  writeSparks,
} from './storage.mjs';

/** The head of the usage page, and of every usage error's sentence. */
const USAGE_HEAD = 'usage: spark <verb> [options]';

// ═══ The argument surface ════════════════════════════════════════════════════

/** The flags each verb knows: long spelling, how it takes a value, and the closed set of values. */
const FLAGS = {
  note: { long: '--note', kind: 'value' },
  status: { long: '--status', kind: 'value', choices: VALID_STATUSES },
  all: { long: '--all', kind: 'flag' },
  node: { long: '--node', kind: 'value' },
  cycle: { long: '--cycle', kind: 'value' },
  json: { long: '--json', kind: 'flag' },
};

/** One verb's option table and positional shape; `label` is the placeholder word this plugin's usage row spells. */
const SPECS = {
  add: { options: ['note', 'json'], positional: { min: 1, max: 1, label: '<title>' } },
  list: { options: ['status', 'all', 'json'], positional: { min: 0, max: 0 } },
  promote: { options: ['node', 'cycle', 'json'], positional: { min: 1, max: 1, label: '<id>' } },
  done: { options: ['json'], positional: { min: 1, max: 1, label: '<id>' } },
  drop: { options: ['json'], positional: { min: 1, max: 1, label: '<id>' } },
};

// ═══ The pool's own reading order ════════════════════════════════════════════

/**
 * The order a reader meets the pool in: what still needs a decision first, then what was turned
 * into work, then what was finished outside the pipeline, then what was set aside; newest first
 * inside each.
 *
 * **This rule is one copy, and it is written down as one.** The browser half reads the same pool
 * through `src/model/spark.ts` — its `RANK` and `stateOf` and the identical stable sort — and the
 * two are kept equal on purpose: a plugin folder is loaded by path and imports nothing from the
 * engine, so one implementation cannot serve both sides today. The convergence point is a `ctx`
 * seam (the host handing the pool's reading order in, the way `ctx.base` hands in the rest), never
 * this plugin importing the model layer; until then, changing one of the two changes both.
 *
 * The ranks are the pool's own vocabulary, not a priority: a dropped spark is not unimportant,
 * it is closed. A record whose word is outside the vocabulary reads as `open` — nobody has closed it.
 */
const STATUS_RANK = Object.freeze({ open: 0, promoted: 1, done: 2, dropped: 3 });

function stateOf(spark) {
  const word = typeof spark.status === 'string' ? spark.status : undefined;
  return VALID_STATUSES.includes(word) ? word : 'open';
}

/** When the spark was parked, in epoch milliseconds; an unreadable or absent moment sorts last inside its group. */
function momentOf(spark) {
  const ms = Date.parse(typeof spark.created_at === 'string' ? spark.created_at : '');
  return Number.isNaN(ms) ? 0 : ms;
}

/** The rows in reading order, stable within one rank and one moment (record order kept). */
function inReadingOrder(sparks) {
  return sparks
    .map((spark, index) => ({ spark, index }))
    .sort((left, right) => (
      STATUS_RANK[stateOf(left.spark)] - STATUS_RANK[stateOf(right.spark)]
      || momentOf(right.spark) - momentOf(left.spark)
      || left.index - right.index
    ))
    .map((cell) => cell.spark);
}

// ═══ Small output pieces ═════════════════════════════════════════════════════
// One structured answer and this platform's line ending are the record base's one copy
// (`ctx.base.jsonText` / `ctx.base.EOL`): the pool does not spell either of them a second time.

/** One row of the human listing: the id a caller acts on, the state, the sentence, and — when promoted — what it became. */
function lineOf(spark) {
  const id = typeof spark.id === 'string' ? spark.id : '';
  const state = stateOf(spark);
  const title = typeof spark.title === 'string' ? spark.title : '';
  const became = state === 'promoted' && typeof spark.promoted_to === 'string' && spark.promoted_to !== ''
    ? `  -> ${spark.promoted_to}`
    : '';
  return `${id}  ${state}  ${title}${became}`;
}

// ═══ Verbs ═══════════════════════════════════════════════════════════════════

async function cmdAdd(args, ctx) {
  const title = args.positional[0];
  const note = args.options.note;
  const record = {
    id: randomUUID(),
    title,
    note: typeof note === 'string' ? note : '',
    status: 'open',
    promoted_to: null,
    created_at: ctx.base.nowSeconds(),
  };
  const data = await readSparks(ctx.root, ctx.base);
  data.sparks[record.id] = record;
  await writeSparks(ctx.root, data, ctx.base);
  if (args.options.json) return ctx.base.jsonText(record);
  return `Spark created: ${record.id}${ctx.base.EOL}`;
}

/**
 * The pool's rows as `list` answers them: the default view is the open sparks, because a closed one
 * (`promoted` / `done` / `dropped`) is a decision already made rather than a decision waiting, and a pool
 * holding hundreds of closed ones would pour all of it into a caller that only asked what is live.
 * `--all` puts the whole pool back, and `--status` names its own answer — a caller who spells a
 * state has said which view they want. The default says what it kept back in one parenthesized line
 * after the rows; the `--json` answer carries no prose, because its array is what callers parse.
 */
async function cmdList(args, ctx) {
  const data = await readSparks(ctx.root, ctx.base);
  const all = inReadingOrder(Object.values(data.sparks));
  const status = args.options.status;
  const openOnly = status === undefined && args.options.all !== true;
  const view = openOnly ? all.filter((spark) => stateOf(spark) === 'open') : all;
  const rows = status === undefined ? view : view.filter((spark) => stateOf(spark) === status);
  if (args.options.json) return ctx.base.jsonText(rows);
  const hidden = openOnly ? all.length - rows.length : 0;
  const body = rows.length === 0
    ? `No ${hidden > 0 ? 'open ' : ''}sparks.${ctx.base.EOL}`
    : `${rows.map(lineOf).join(ctx.base.EOL)}${ctx.base.EOL}`;
  return hidden > 0 ? `${body}${hiddenNote(all)}${ctx.base.EOL}` : body;
}

/** The one line a default listing leaves when it kept the closed sparks back: the counts, and the doors back to them. */
function hiddenNote(sparks) {
  let promoted = 0;
  let done = 0;
  let dropped = 0;
  for (const spark of sparks) {
    if (stateOf(spark) === 'promoted') promoted += 1;
    else if (stateOf(spark) === 'done') done += 1;
    else if (stateOf(spark) === 'dropped') dropped += 1;
  }
  const parts = [
    ...(promoted > 0 ? [`${promoted} promoted`] : []),
    ...(done > 0 ? [`${done} done`] : []),
    ...(dropped > 0 ? [`${dropped} dropped`] : []),
  ].join(', ');
  return `(hidden ${promoted + done + dropped} closed spark(s): ${parts}; pass --all or --status promoted / done / dropped to see them)`;
}

/** The one state both closed verbs refuse: the pool is not reopened by a second `promote` / `drop`. */
function refusalOf(spark) {
  const id = typeof spark.id === 'string' ? spark.id : '';
  const state = stateOf(spark);
  if (state !== 'promoted') return null;
  const became = typeof spark.promoted_to === 'string' && spark.promoted_to !== ''
    ? ` (to "${spark.promoted_to}")`
    : '';
  return `spark "${id}" is already promoted${became}`;
}

async function cmdPromote(args, ctx) {
  const id = args.positional[0];
  const data = await readSparks(ctx.root, ctx.base);
  const spark = data.sparks[id];
  if (spark === undefined || spark === null) throw missingSpark(id);
  const already = refusalOf(spark);
  if (already !== null) throw new Error(already);
  if (stateOf(spark) === 'dropped') {
    throw new Error(`spark "${id}" is dropped: a dropped spark is not promoted`);
  }
  if (stateOf(spark) === 'done') {
    throw new Error(`spark "${id}" is done: a done spark is not promoted`);
  }
  const target = args.options.node ?? args.options.cycle;
  spark.status = 'promoted';
  spark.promoted_to = target;
  await writeSparks(ctx.root, data, ctx.base);
  if (args.options.json) return ctx.base.jsonText(spark);
  return `Spark promoted: ${id} -> ${target}${ctx.base.EOL}`;
}

async function cmdDone(args, ctx) {
  const id = args.positional[0];
  const data = await readSparks(ctx.root, ctx.base);
  const spark = data.sparks[id];
  if (spark === undefined || spark === null) throw missingSpark(id);
  const already = refusalOf(spark);
  if (already !== null) throw new Error(already);
  if (stateOf(spark) === 'dropped') {
    throw new Error(`spark "${id}" is dropped: a dropped spark is not done`);
  }
  if (stateOf(spark) === 'done') throw new Error(`spark "${id}" is already done`);
  spark.status = 'done';
  // Finished outside the pipeline: the idea claims no node or cycle association.
  spark.promoted_to = null;
  await writeSparks(ctx.root, data, ctx.base);
  if (args.options.json) return ctx.base.jsonText(spark);
  return `Spark done: ${id}${ctx.base.EOL}`;
}

async function cmdDrop(args, ctx) {
  const id = args.positional[0];
  const data = await readSparks(ctx.root, ctx.base);
  const spark = data.sparks[id];
  if (spark === undefined || spark === null) throw missingSpark(id);
  const already = refusalOf(spark);
  if (already !== null) throw new Error(already);
  if (stateOf(spark) === 'dropped') throw new Error(`spark "${id}" is already dropped`);
  if (stateOf(spark) === 'done') throw new Error(`spark "${id}" is done: a done spark is not dropped`);
  spark.status = 'dropped';
  // Set aside means no association is claimed any more: the field the promoted rows carry is cleared.
  spark.promoted_to = null;
  await writeSparks(ctx.root, data, ctx.base);
  if (args.options.json) return ctx.base.jsonText(spark);
  return `Spark dropped: ${id}${ctx.base.EOL}`;
}

// ═══ The command surface ═════════════════════════════════════════════════════

const RUNNERS = {
  add: cmdAdd,
  list: cmdList,
  promote: cmdPromote,
  done: cmdDone,
  drop: cmdDrop,
};

/**
 * The verbs whose "read → change → write" runs exclusively: parking a spark, recording what one
 * became, marking one done, and setting one aside all change the same file, so each goes through
 * the pool's own record lock (`withWrite`, which is `withSparksLock`). The reading verb stays out:
 * a write lands atomically, so a read never needs the lock and must not wait behind one.
 */
const WRITING_VERBS = new Set(['add', 'promote', 'done', 'drop']);

// ═══ The command surface: the engine's per-word shell ════════════════════════

/**
 * This word's tables. The blurb is a renderer, not frozen lines: the record directory's name comes
 * from the base's own layout (this folder spells no `.superworker` of its own anywhere) and is read
 * at every render — <root>/<that last segment>/sparks.json — so the page follows the project the
 * line in hand acts on.
 */
const TABLES = {
  name: 'spark',
  head: USAGE_HEAD,
  blurb: (ctx) => [
    `the spark pool: ideas parked outside the graph, at \`<root>/${basename(ctx.base.recordDir(ctx.root))}/sparks.json\`.`,
    'A spark carries no dependencies and never schedules. `promote` records what it turned into (a node id or a',
    'cycle name) without touching the graph; `done` marks one finished outside the pipeline; `drop` sets it aside;',
    '`list` reads the open sparks (`--all` puts the closed ones back).',
  ],
  flags: FLAGS,
  specs: SPECS,
  runners: RUNNERS,
  writingVerbs: [...WRITING_VERBS],
  withWrite: (ctxOf, body) => withSparksLock(ctxOf.root, body, ctxOf.base),
  // The two refusals a well-formed line can still carry about its own content are decided before
  // the lock is taken: a refused line reaches no record, so it cannot bring the lock's own
  // directory into being on its way.
  lineChecks: {
    add: (parsed, ctx) => {
      const title = parsed.positional[0];
      if (typeof title !== 'string' || title.trim() === '') {
        throw usageError(ctx, 'a spark needs a title: write the idea as the positional argument');
      }
    },
    promote: (parsed, ctx) => {
      const node = parsed.options.node;
      const cycle = parsed.options.cycle;
      if (node === undefined && cycle === undefined) {
        throw usageError(ctx, '--node <node-id> or --cycle <cycle-name>: a promoted spark records what it became');
      }
      if (node !== undefined && cycle !== undefined) {
        throw usageError(ctx, '--node and --cycle name one target each: give one of the two');
      }
      const target = node ?? cycle;
      if (typeof target !== 'string' || target.trim() === '') {
        throw usageError(ctx, 'the target must be a node id or a cycle name');
      }
    },
  },
};

/**
 * The shell of this word: the base is read on **every** call, and a caller that hands in a context
 * without one is answered with the sentence below, whichever call it is and however many calls ran
 * before it. The surface itself is the shell's own assembly, cached per tables.
 */
function shellOf(ctx) {
  const base = ctx === null || typeof ctx !== 'object' ? undefined : ctx.base;
  if (base === undefined || base === null || typeof base.verbSurface !== 'function') {
    throw new Error(
      'the spark tool reads its command surface and record base from the context the host hands in '
        + '(ctx.base), and this engine hands none in: update the engine, or install the build of this '
        + 'plugin that still carries its own record base',
    );
  }
  return base.verbSurface(TABLES);
}

/** A refusal about how the line was written: the shell's own class, `code: 2`, this word's head already bound. */
function usageError(ctx, sentence) {
  return shellOf(ctx).usageError(sentence);
}

/**
 * The command's entry point: the first entry of argv is the verb (the declaration says
 * `keep_name: false`, so the host takes the command word off). The line is parsed, its refusals
 * decided, and a writing verb locked by the command surface assembled above — the engine's one copy
 * of the mechanics; this function only binds that surface to the context that carries the record
 * base, and hands the line over.
 */
export async function main(argv, ctx) {
  return shellOf(ctx).main(argv, ctx);
}
