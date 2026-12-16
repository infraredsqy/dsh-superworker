/**
 * The spark pool's verbs: each verb is one entry of the command surface.
 *
 * **The surface's mechanics are the engine's one copy**, reached through the record base the host
 * hands in (`ctx.base.verbSurface`, see the engine's `src/plugins/verb-surface.ts`): splitting a line
 * into flags and positional arguments, the closed-set and positional-count refusals, the usage page,
 * the help spellings, and the lock the writing verbs run under. What is left here is the pool's own
 * words: which flags and verbs exist, what each verb does to the pool, and the text a person reads.
 * The tables below (FLAGS, SPECS, RUNNERS, WRITING_VERBS) are this plugin's data; the surface is
 * assembled from them on first use.
 *
 * One piece here is a copy that is named as one: the guard below — `baseOf` (the base the host hands
 * in, named as absent when it is not), `usageError` (the refusal class bound to the assembled
 * surface), and `surfaceOf`'s build-once cache — is written out again in the sibling command words
 * `issue` and `instruction` (`plugins/issue/tools/commands.mjs`, `plugins/instruction/tools/
 * commands.mjs`), differing only in the plugin's name. The convergence point is an engine-side seam
 * (the record base handing each word its own shell), which does not exist yet; until it does the
 * three stay worded alike and review holds them to it — the convergence is never one plugin
 * importing the other's file.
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

// ═══ The command surface, assembled from the engine's one copy ════════════════

/**
 * The surface of this command word, built once per process from the tables below. The base arrives
 * on the context the host hands in — a build of this plugin run by an engine that hands none in is
 * named as it is, instead of failing obscurely.
 */
let surface = null;

function baseOf(ctx) {
  const base = ctx === null || typeof ctx !== 'object' ? undefined : ctx.base;
  if (base === undefined || base === null || typeof base.verbSurface !== 'function') {
    throw new Error(
      'the spark tool reads its command surface and record base from the context the host hands in '
        + '(ctx.base), and this engine hands none in: update the engine, or install the build of this '
        + 'plugin that still carries its own record base',
    );
  }
  return base;
}

function surfaceOf(ctx) {
  if (surface === null) {
    // The record directory's name in the usage page is the base's own layout (this folder spells no
    // `.superworker` of its own anywhere): <root>/<that last segment>/sparks.json.
    const recordName = basename(baseOf(ctx).recordDir(ctx.root));
    surface = baseOf(ctx).verbSurface({
      name: 'spark',
      head: USAGE_HEAD,
      blurb: [
        `the spark pool: ideas parked outside the graph, at \`<root>/${recordName}/sparks.json\`.`,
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
        add: (parsed) => {
          const title = parsed.positional[0];
          if (typeof title !== 'string' || title.trim() === '') {
            throw usageError('a spark needs a title: write the idea as the positional argument');
          }
        },
        promote: (parsed) => {
          const node = parsed.options.node;
          const cycle = parsed.options.cycle;
          if (node === undefined && cycle === undefined) {
            throw usageError('--node <node-id> or --cycle <cycle-name>: a promoted spark records what it became');
          }
          if (node !== undefined && cycle !== undefined) {
            throw usageError('--node and --cycle name one target each: give one of the two');
          }
          const target = node ?? cycle;
          if (typeof target !== 'string' || target.trim() === '') {
            throw usageError('the target must be a node id or a cycle name');
          }
        },
      },
    });
  }
  return surface;
}

/** The refusal about how the line was written: `code: 2`, the same the core's own parser answers a usage error with. */
function usageError(sentence) {
  if (surface === null) {
    throw new Error('the spark command surface is not assembled yet: run the tool through main');
  }
  return new surface.UsageError(sentence);
}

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

/**
 * The command's entry point: the first entry of argv is the verb (the declaration says
 * `keep_name: false`, so the host takes the command word off). The line is parsed, its refusals
 * decided, and a writing verb locked by the command surface assembled above — the engine's one copy
 * of the mechanics; this function only binds that surface to the context that carries the record
 * base, and hands the line over.
 */
export async function main(argv, ctx) {
  return surfaceOf(ctx).main(argv, ctx);
}
