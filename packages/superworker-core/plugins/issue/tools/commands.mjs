/**
 * The issue pool's verbs: each verb is one entry of the command surface.
 *
 * **The surface's mechanics are the engine's one copy**, reached through the record base the host
 * hands in (`ctx.base.verbSurface`, see the engine's `src/plugins/verb-surface.ts`): splitting a
 * line into flags and positional arguments, the closed-set and positional-count refusals, the
 * usage page, the help spellings, the old verb aliases, and the lock the writing verbs run under.
 * What is left here is the pool's own words: which flags and verbs exist, what each verb does to
 * the pool, and the text a person reads. The tables below (FLAGS, SPECS, VERB_ALIASES, RUNNERS,
 * WRITING_VERBS) are this plugin's data; the surface is assembled from them on first use.
 *
 * One piece here is a copy that is named as one: the guard below — `baseOf` (the base the host hands
 * in, named as absent when it is not), `usageError` (the refusal class bound to the assembled
 * surface), and `surfaceOf`'s build-once cache — is written out again in the sibling command words
 * `spark` and `instruction` (`plugins/spark/tools/commands.mjs`, `plugins/instruction/tools/
 * commands.mjs`), differing only in the plugin's name. The convergence point is an engine-side seam
 * (the record base handing each word its own shell), which does not exist yet; until it does the
 * three stay worded alike and review holds them to it — the convergence is never one plugin
 * importing the other's file.
 *
 * A command answers text (what a person reads) or a number (the exit code it asks its caller to
 * leave with), and its two ways of ending are not the same ending: a **usage error** — an unknown
 * verb, a flag the verb does not take, the wrong number of positional arguments, a value outside a
 * flag's closed set, a flag the verb requires and the line left out, a value of the wrong shape (a
 * regex the engine cannot compile) — carries `code: 2` and is answered with the usage line, the
 * way the core's own words answer a refused line; any other failure is thrown, and the host folds
 * it into `main failed` with `code: 1` (at a timing's seam it becomes one WARNING line and "none
 * this round"). The text handed back on success ends with a newline, like a printed line; the two
 * sentences that would have gone to stderr (a skipped batch import, `No changes specified`) are
 * folded into that same text.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  SEVERITY_WEIGHTS,
  VALID_DECISIONS,
  VALID_SEVERITIES,
  VALID_SOURCES,
  VALID_STATUSES,
  ensurePlanDir,
  missingIssue,
  readPool,
  resolveFrom,
  withPoolLock,
  writePool,
} from './storage.mjs';

/** The head of the usage page, and of every usage error's sentence. */
const USAGE_HEAD = 'usage: issue <verb> [options]';

// ═══ The command surface, assembled from the engine's one copy ════════════════

/**
 * The surface of this command word, built once per process from the tables below: the mechanics
 * (parsing, usage, refusals, writing-verb locking) are the engine's record base's; the tables are
 * this plugin's own words. The base arrives on the context the host hands in — a build of this
 * plugin run by an engine that hands none in is named as it is, instead of failing obscurely.
 */
let surface = null;

function baseOf(ctx) {
  const base = ctx === null || typeof ctx !== 'object' ? undefined : ctx.base;
  if (base === undefined || base === null || typeof base.verbSurface !== 'function') {
    throw new Error(
      'the issue tool reads its command surface and record base from the context the host hands in '
        + '(ctx.base), and this engine hands none in: update the engine, or install the build of this '
        + 'plugin that still carries its own record base',
    );
  }
  return base;
}

function surfaceOf(ctx) {
  if (surface === null) {
    // The record directory's name in the usage page is the base's own layout (this folder spells no
    // `.superworker` of its own anywhere): <root>/<that last segment>/issues/issues.json.
    const recordName = basename(baseOf(ctx).recordDir(ctx.root));
    surface = baseOf(ctx).verbSurface({
      name: 'issue',
      head: USAGE_HEAD,
      blurb: [
        `the issue pool: one file per project, \`<root>/${recordName}/issues/issues.json\`.`,
        'A settled row stays in the pool: it is how a later scan knows the debt was already found. So `list` opens on',
        'what is still owed -- `--all` puts every row back, `--status resolved` reads one state of it.',
        'For a count ask `status` (it counts, it prints no rows); for the head of the work ask `top`; for how the owed',
        'rows and their weight fall across modules ask `by-module`.',
      ],
      flags: FLAGS,
      specs: SPECS,
      aliases: VERB_ALIASES,
      runners: RUNNERS,
      writingVerbs: [...WRITING_VERBS],
      withWrite: (ctxOf, body) => withPoolLock(ctxOf.root, body, ctxOf.base),
    });
  }
  return surface;
}

/**
 * The refusal about how the line was written: the class comes with the surface (bound on first
 * use, before any runner can run), and `code: 2` is what such a line answers with — the same 2
 * the core's own parser answers a usage error with. Everything else is a plain `Error`, which the
 * host answers with `code: 1`.
 */
function usageError(sentence) {
  if (surface === null) {
    throw new Error('the issue command surface is not assembled yet: run the tool through main');
  }
  return new surface.UsageError(sentence);
}

// ═══ The shape of a record ═══════════════════════════════════════════════════

/**
 * The one construction of a pool record: both entry points (a single add and a batch file) land here.
 * The keys, the defaults and the four content checks (severity / decision / files / functions) are all
 * written in this one place. `where` names the row inside an error sentence; it is an empty string for
 * a single add.
 */
function buildIssueRecord(source, uid, moment, where = '') {
  const severity = gate(source, 'severity', 'P3');
  if (!VALID_SEVERITIES.includes(severity)) {
    throw new Error(`${where}invalid severity "${severity}", valid: ${[...VALID_SEVERITIES].sort().join(', ')}`);
  }
  const decision = gate(source, 'decision', 'unknown');
  if (!VALID_DECISIONS.includes(decision)) {
    throw new Error(`${where}invalid decision "${decision}", valid: ${[...VALID_DECISIONS].sort().join(', ')}`);
  }
  const files = gate(source, 'files', []);
  const functions = gate(source, 'functions', []);
  for (const [field, value] of [['files', files], ['functions', functions]]) {
    if (!Array.isArray(value)) {
      throw new Error(`${where}"${field}" must be a list, got ${describe(value)}`);
    }
  }
  const title = pick(source, 'title', uid);
  // Where the issue came from: one of the closed set, `scan` when nothing is stated. A single `add`
  // has this flag's closed set checked by the argument surface; a `--from-file` row reaches this
  // construction without passing a parser, so the set is read here, where every record is built.
  const origin = pick(source, 'source', 'scan');
  if (!VALID_SOURCES.includes(origin)) {
    throw new Error(`${where}invalid source "${origin}", valid: ${[...VALID_SOURCES].sort().join(', ')}`);
  }
  return {
    id: uid,
    severity,
    module: pick(source, 'module', ''),
    title: title ? title : uid,
    decision,
    source: origin,
    status: 'open',
    discovered: moment,
    updated_at: moment,
    check_count: 1,
    files,
    functions,
    description: pick(source, 'description', ''),
    suggestion: pick(source, 'suggestion', ''),
    reason: pick(source, 'reason', null),
    plan_path: pick(source, 'plan_path', null),
  };
}

function describe(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** A text key: absent and `null` both count as "not given" and take the default; the arguments and the batch file are read the same way. */
function pick(source, name, fallback) {
  const value = source[name];
  return value === undefined || value === null ? fallback : value;
}

/** Keys of the "given means it must be valid" kind (severity / decision / files / functions): a `null` in a batch row is handed to the checks as it is. */
function gate(source, name, fallback) {
  const value = source[name];
  if (value === undefined) return fallback;
  return value;
}

function valueEqual(left, right) {
  if (left === right) return true;
  if (left === null || left === undefined || right === null || right === undefined) return false;
  if (typeof left !== typeof right) return false;
  if (Array.isArray(left) || typeof left === 'object') return JSON.stringify(left) === JSON.stringify(right);
  return false;
}

/** One pool record: an id that is not in the pool is rejected at once. */
function get(uid, data) {
  const issue = data.issues[uid];
  if (issue === undefined || issue === null) throw missingIssue(uid);
  return issue;
}

/**
 * Build a kebab-case id out of the module and the title (with `--auto-id`). The slug keeps every
 * Unicode letter or digit — a CJK title reads as words instead of washing away into `untitled` —
 * and when a title still washes clean away (punctuation only) the id stamps its severity and day
 * in, so two such findings stay distinguishable rather than sharing one `untitled` name.
 */
function autoId(item, moment) {
  const rawModule = pick(item, 'module', 'unknown');
  const mod = String(rawModule === '' ? 'unknown' : rawModule).split('/').join('-');
  const rawTitle = pick(item, 'title', 'untitled');
  const title = String(rawTitle === '' ? 'untitled' : rawTitle).toLowerCase();
  const slug = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (slug) return `${mod}-${slug}`;
  // The batch's moment is the record shape's UTC spelling (`YYYY-MM-DDT…`): its first ten characters
  // are the day, no clock arithmetic of a second kind.
  const day = String(moment).slice(0, 10).replaceAll('-', '');
  return `${mod}-untitled-${pick(item, 'severity', 'P3')}-${day}`;
}

/** `base`, or `base-2` / `base-3`… when this batch or the pool already holds it (two real findings in one scan, or one this scan is about to re-find). */
function freeId(base, named) {
  let uid = base;
  let n = 2;
  while (named.has(uid)) {
    uid = `${base}-${n}`;
    n += 1;
  }
  return uid;
}

// ═══ The argument surface ════════════════════════════════════════════════════

/** The flags each verb knows: long spelling, short spelling, how it takes a value (flag / value / int / list), and the closed set of values. */
const FLAGS = {
  severity: { long: '--severity', kind: 'value', choices: VALID_SEVERITIES },
  decision: { long: '--decision', kind: 'value', choices: VALID_DECISIONS },
  source: { long: '--source', kind: 'value', choices: VALID_SOURCES },
  status: { long: '--status', kind: 'value', choices: VALID_STATUSES },
  id: { long: '--id', kind: 'value' },
  from_file: { long: '--from-file', kind: 'value' },
  auto_id: { long: '--auto-id', kind: 'flag' },
  module: { long: '--module', kind: 'value' },
  title: { long: '--title', kind: 'value' },
  description: { long: '--description', kind: 'value' },
  suggestion: { long: '--suggestion', kind: 'value' },
  reason: { long: '--reason', kind: 'value' },
  files: { long: '--files', kind: 'list' },
  functions: { long: '--functions', kind: 'list' },
  plan_path: { long: '--plan-path', kind: 'value' },
  limit: { long: '--limit', short: '-n', kind: 'int' },
  threshold: { long: '--threshold', short: '-t', kind: 'int' },
  brief: { long: '--brief', kind: 'flag' },
  all: { long: '--all', kind: 'flag' },
  verbose: { long: '--verbose', short: '-v', kind: 'flag' },
};

/**
 * The pool cells `update` writes: the flags its argument surface takes and, exactly, the fields one
 * `--from-file` row may carry beside its `id`.
 */
const UPDATE_FIELDS = ['severity', 'decision', 'status', 'module', 'title', 'description', 'suggestion', 'reason', 'files', 'functions', 'plan_path'];

/**
 * The `add` flags that state a cell a `--from-file` row carries itself, the row's `id` included: a
 * line spelling one of them beside the file is refused rather than having the flag quietly dropped.
 * `--auto-id` is not on the list — it fills in what a row leaves out, which is the one thing a batch
 * cannot state for itself.
 */
const ADD_ROW_FIELDS = ['id', 'severity', 'decision', 'source', 'module', 'title', 'description', 'suggestion', 'reason', 'files', 'functions', 'plan_path'];

/**
 * One verb's option table: which flags it knows and how many positional arguments it takes.
 * `suppliedBy` names the option whose rows carry the positional arguments themselves (`--from-file`),
 * so a line taking that option needs none. `label` is the placeholder word the verb's usage row
 * spells for its positionals — the pool's own word; the engine's usage page renders it as spelled here.
 */
const SPECS = {
  add: { options: ['id', 'from_file', 'auto_id', 'severity', 'decision', 'source', 'module', 'title', 'description', 'suggestion', 'reason', 'files', 'functions', 'plan_path'], positional: { min: 0, max: 0 } },
  list: { options: ['status', 'severity', 'decision', 'source', 'module', 'all', 'limit', 'brief'], positional: { min: 0, max: 0 } },
  update: { options: ['from_file', ...UPDATE_FIELDS], positional: { min: 1, max: Number.POSITIVE_INFINITY, suppliedBy: 'from_file', label: '<id…>' } },
  resolve: { options: ['reason', 'plan_path'], positional: { min: 1, max: Number.POSITIVE_INFINITY, label: '<id…>' } },
  reject: { options: ['reason'], positional: { min: 1, max: Number.POSITIVE_INFINITY, label: '<id…>' } },
  acknowledge: { options: ['reason'], positional: { min: 1, max: Number.POSITIVE_INFINITY, label: '<id…>' } },
  remove: { options: [], positional: { min: 1, max: Number.POSITIVE_INFINITY, label: '<id…>' } },
  'open-plan': { options: [], positional: { min: 1, max: 1, label: '<id>' } },
  status: { options: ['verbose'], positional: { min: 0, max: 0 } },
  weight: { options: ['verbose'], positional: { min: 0, max: 0 } },
  top: { options: ['limit', 'brief'], positional: { min: 0, max: 0 } },
  'by-module': { options: [], positional: { min: 0, max: 0 } },
  stale: { options: ['threshold'], positional: { min: 0, max: 0 } },
  mark: { options: [], positional: { min: 1, max: Number.POSITIVE_INFINITY, label: '<id…>' } },
  search: { options: ['status', 'severity', 'source', 'limit'], positional: { min: 1, max: 1, label: '<id>' } },
  'export-plan': { options: [], positional: { min: 1, max: Number.POSITIVE_INFINITY, label: '<id…>' } },
};

/**
 * The verbs are spelled with hyphens (`open-plan`, `by-module`, `export-plan`): these are words a person
 * recites. The two underscore spellings the surface shipped with stay routable, on the same runner, so
 * a script already written against `by_module` / `export_plan` does not break; `issue help` prints them
 * beside the canonical spelling.
 */
const VERB_ALIASES = Object.freeze({ by_module: 'by-module', export_plan: 'export-plan' });

// ═══ Small output pieces ═════════════════════════════════════════════════════
// The JSON text and the platform line ending are the record base's one copy
// (`ctx.base.jsonText` / `ctx.base.EOL`): one line of JSON and this machine's line ending are one
// fact, so the pool does not spell either of them a second time.

function sortedCounts(counts) {
  const out = {};
  for (const key of Object.keys(counts).sort()) out[key] = counts[key];
  return out;
}

// ═══ One pool table → filtered / ranked / counted ════════════════════════════
// Every read verb is the same three moves over the same table: narrow it by the filters the caller
// gave, put the rows in one order, then print them (or count them). Each move is written once here and
// the verbs name it, so `list` and `search` cannot filter one record two ways.

/**
 * The vocabulary's default for a cell a hand-written record may leave out. One table, so a count, a
 * filter and a printed row cannot disagree about what an absent `severity` falls back to.
 */
export const CELL_FALLBACK = { severity: '?', status: '?', module: 'unknown', source: 'scan' };

/** One record's cell as every read prints it: the value it carries, or the vocabulary's default. A cell stated as null reads as the default too (`??`, not `=== undefined`), so `source: null` counts as `scan` everywhere the source is read. */
function cellOf(issue, field) {
  return issue[field] ?? CELL_FALLBACK[field];
}

/** The decision a record stands on: one not settled yet is `unknown`. */
function decisionOf(issue) {
  return issue.decision ?? 'unknown';
}

/**
 * The rows still owed: what every default read answers. `list` opens on these, `status` counts them,
 * `weight` sums them and `by-module` splits them. A settled row stays in the pool as memory of a debt
 * already found (a later scan reads it back), not as work — `list --all` is the door to those rows.
 */
const OWED = new Set(['open', 'acknowledged', 'resolving']);
/** Still pickable: `top` / `stale` read only these (`resolving` is already in someone's hands). */
const PICKABLE = new Set(['open', 'acknowledged']);

/** The filter set `list` and `search` share: each filter applies only when the caller spelled it, and every cell is read through `cellOf` — the same reading a count and a printed row take. */
function filterIssues(issues, options) {
  let out = issues;
  if (options.status) out = out.filter((issue) => cellOf(issue, 'status') === options.status);
  if (options.severity) out = out.filter((issue) => cellOf(issue, 'severity') === options.severity);
  if (options.decision) out = out.filter((issue) => decisionOf(issue) === options.decision);
  if (options.source) out = out.filter((issue) => cellOf(issue, 'source') === options.source);
  if (options.module) out = out.filter((issue) => String(cellOf(issue, 'module')).includes(options.module));
  return out;
}

/** The order the reads start from: newest discovery first. */
function newestFirst(issues) {
  return [...issues].sort((a, b) => compareText(b.discovered, a.discovered));
}

/** One read's answer: the rows under the limit, printed in full or brief. */
function printed(issues, options, base) {
  const limit = options.limit ?? 0;
  const rows = limit > 0 ? issues.slice(0, limit) : issues;
  return options.brief ? base.jsonText(rows.map(briefIssue), 0) : base.jsonText(rows);
}

/** How many issues each value of one cell accounts for, keys sorted (the vocabulary's default is a cell of its own). */
function countsBy(issues, field) {
  const counts = {};
  for (const issue of issues) {
    const cell = cellOf(issue, field);
    counts[cell] = (counts[cell] ?? 0) + 1;
  }
  return sortedCounts(counts);
}

/** How often a scan must have seen an issue before it counts as stale: `status`'s ceiling and `stale`'s default, one number. */
const STALE_CHECK_COUNT = 3;

/** The issues at or over that ceiling: still pickable, and checked at least `threshold` times. */
function staleIssues(issues, threshold) {
  return issues.filter((issue) => PICKABLE.has(issue.status) && (issue.check_count ?? 0) >= threshold);
}

function briefIssue(issue) {
  return {
    id: issue.id,
    severity: cellOf(issue, 'severity'),
    status: cellOf(issue, 'status'),
    title: issue.title === undefined ? '' : issue.title,
  };
}

// ═══ Verbs ═══════════════════════════════════════════════════════════════════

async function cmdAdd(args, ctx) {
  if (args.options.from_file) return cmdAddFromFile(args, ctx);
  const uid = args.options.id;
  if (!uid) throw usageError('--id is required (or use --from-file for batch)');
  const data = await readPool(ctx.root, ctx.base);
  if (Object.prototype.hasOwnProperty.call(data.issues, uid)) throw new Error(`issue "${uid}" already exists`);
  const record = buildIssueRecord(args.options, uid, ctx.base.nowMicro());
  if (record.plan_path) ensurePlanDir(ctx.root, record.plan_path);
  data.issues[uid] = record;
  await writePool(ctx.root, data, ctx.base);
  const lines = [`Issue created: ${uid}`];
  if (record.plan_path) lines.push(`Plan path (nonexistent): ${resolveFrom(ctx.root, record.plan_path)}`);
  return `${lines.join(ctx.base.EOL)}${ctx.base.EOL}`;
}

async function cmdAddFromFile(args, ctx) {
  for (const field of ADD_ROW_FIELDS) {
    if (args.options[field] !== undefined) {
      throw new Error(`--from-file carries its own fields; drop ${FLAGS[field].long}`);
    }
  }
  const batch = readRowsFile(ctx.root, args.options.from_file);

  const out = [];
  // First pass: fill in the missing ids and build every record (each one goes through the content
  // checks on the spot). The pool's own ids sit in the same table as the batch's, so an auto id is
  // free across the whole pool: a generated duplicate never comes back as a silent "already exists"
  // skip on the second pass.
  const data = await readPool(ctx.root, ctx.base);
  const moment = ctx.base.nowMicro();
  const records = [];
  const allowed = new Set(ADD_ROW_FIELDS);
  const named = new Set(Object.keys(data.issues));
  for (let index = 0; index < batch.length; index += 1) {
    const item = batch[index];
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error(`row ${index + 1} is not an object`);
    }
    const row = `row ${index + 1}`;
    for (const key of Object.keys(item)) {
      if (!allowed.has(key)) throw new Error(`${row}: unknown field "${key}"`);
    }
    let uid = item.id;
    if (!uid) {
      if (args.options.auto_id) {
        const base = autoId(item, moment);
        uid = freeId(base, named);
        if (uid !== base) out.push(`Auto-id disambiguated: ${row} "${base}" -> "${uid}"`);
      } else {
        throw new Error(`${row} missing "id" field (use --auto-id to generate)`);
      }
    }
    named.add(uid);
    records.push(buildIssueRecord(item, uid, moment, `${row} (id=${uid}) `));
  }

  // Second pass: write them all down (every check has passed).
  let created = 0;
  let skipped = 0;
  for (const record of records) {
    if (Object.prototype.hasOwnProperty.call(data.issues, record.id)) {
      out.push(`Warning: issue "${record.id}" already exists, skipping`);
      skipped += 1;
      continue;
    }
    if (record.plan_path) ensurePlanDir(ctx.root, record.plan_path);
    data.issues[record.id] = record;
    created += 1;
  }
  await writePool(ctx.root, data, ctx.base);
  out.push(`Batch import: ${created} created, ${skipped} skipped`);
  return `${out.join(ctx.base.EOL)}${ctx.base.EOL}`;
}

/**
 * The pool's rows as `list` answers them: the default view is what is still owed, because a settled
 * row is memory rather than work. `--all` puts the whole ledger back; `--status` narrows to one state
 * as it always has, so a caller who names a state has said which view they want.
 */
async function cmdList(args, ctx) {
  const pool = Object.values((await readPool(ctx.root, ctx.base)).issues);
  const view = args.options.all || args.options.status ? pool : pool.filter((issue) => OWED.has(issue.status));
  const issues = filterIssues(view, args.options);
  const sevOrder = severityOrder();
  // A stable sort: newest discovery first, then by severity.
  const rows = stableSort(newestFirst(issues), (issue) => sevOrder[issue.severity] ?? 99);
  return printed(rows, args.options, ctx.base);
}

// ═══ Update: one patch, one record or a batch ════════════════════════════════

/** One update patch: the cells the argument surface or a batch row names; an absent cell stays out of the patch. */
function updatePatch(source) {
  const patch = {};
  for (const field of UPDATE_FIELDS) patch[field] = source[field];
  return patch;
}

/** Apply one patch to one record in memory: an empty `plan_path` clears that cell; the fields that really changed come back as a set. */
function applyUpdatePatch(issue, patch) {
  const changed = new Set();
  for (const field of UPDATE_FIELDS) {
    const value = patch[field];
    if (value === undefined) continue;
    const before = issue[field];
    issue[field] = field === 'plan_path' ? (value ? value : null) : value;
    if (!valueEqual(before, issue[field])) changed.add(field);
  }
  return changed;
}

/** The plan directories a set of patches asks for: each distinct path once. */
function ensurePatchPlanDirs(root, patches) {
  const wanted = new Set();
  for (const patch of patches) {
    if (patch.plan_path) wanted.add(patch.plan_path);
  }
  for (const planPath of wanted) ensurePlanDir(root, planPath);
}

/** Read the JSON array a `--from-file` spelling names; the path resolves from the project root. */
function readRowsFile(root, spelling) {
  const path = resolveFrom(root, spelling);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(path));
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
  let rows;
  try {
    rows = JSON.parse(text);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }
  if (!Array.isArray(rows)) throw new Error('file must contain a JSON array');
  return rows;
}

/** One batch row's value checks, all ahead of any change: a single bad cell refuses the whole file. */
function validateUpdateRow(row, where) {
  const closed = { severity: VALID_SEVERITIES, decision: VALID_DECISIONS, status: VALID_STATUSES };
  for (const [field, valid] of Object.entries(closed)) {
    const value = row[field];
    if (value === undefined) continue;
    if (!valid.includes(value)) {
      throw new Error(`${where}: invalid ${field} "${value}", valid: ${[...valid].sort().join(', ')}`);
    }
  }
  for (const field of ['module', 'title', 'description', 'suggestion']) {
    const value = row[field];
    if (value !== undefined && typeof value !== 'string') {
      throw new Error(`${where}: "${field}" must be a string, got ${describe(value)}`);
    }
  }
  for (const field of ['reason', 'plan_path']) {
    const value = row[field];
    if (value !== undefined && value !== null && typeof value !== 'string') {
      throw new Error(`${where}: "${field}" must be a string or null, got ${describe(value)}`);
    }
  }
  for (const field of ['files', 'functions']) {
    const value = row[field];
    if (value === undefined) continue;
    if (!Array.isArray(value)) throw new Error(`${where}: "${field}" must be a list, got ${describe(value)}`);
    if (value.some((entry) => typeof entry !== 'string')) {
      throw new Error(`${where}: "${field}" must hold strings`);
    }
  }
}

/** The per-id answer of an update batch: a changed record lists its cells, an unchanged one is named once. */
function updateLines(results) {
  const lines = [];
  for (const { id, changed } of results) {
    if (changed.size === 0) {
      lines.push(`No changes: ${id}`);
      continue;
    }
    lines.push(`Issue updated: ${id}`);
    for (const field of [...changed].sort()) lines.push(`  ~ ${field}`);
  }
  return lines;
}

/**
 * The ids one line names, each once and in the order given: `resolve a a` names one record, so it
 * answers one line and takes one write, the way `hold` treats a repeated id.
 */
function uniqueIds(positional) {
  const seen = new Set();
  const ids = [];
  for (const uid of positional) {
    if (seen.has(uid)) continue;
    seen.add(uid);
    ids.push(uid);
  }
  return ids;
}

/**
 * The one "change these rows and land the pool" walk both update entry points take: every id is
 * checked before anything changes, one moment stamps the batch, the plan directories are made once,
 * and one write lands the whole thing. The caller reads the pool and builds its entries first — one
 * shared patch on the ids the line named, or one patch per row of a `--from-file` file, validated
 * whole before this walk begins — and gets the per-row answer back for its own last lines.
 */
async function updatePool(ctx, data, entries) {
  for (const entry of entries) get(entry.id, data);
  const moment = ctx.base.nowMicro();
  ensurePatchPlanDirs(ctx.root, entries.map((entry) => entry.patch));
  const results = [];
  for (const entry of entries) {
    const issue = get(entry.id, data);
    const changed = applyUpdatePatch(issue, entry.patch);
    if (changed.size > 0) issue.updated_at = moment;
    results.push({ id: entry.id, changed });
  }
  const changedCount = results.filter((entry) => entry.changed.size > 0).length;
  if (changedCount > 0) await writePool(ctx.root, data, ctx.base);
  return { results, changedCount };
}

async function cmdUpdate(args, ctx) {
  if (args.options.from_file !== undefined) return cmdUpdateFromFile(args, ctx);
  const data = await readPool(ctx.root, ctx.base);
  const patch = updatePatch(args.options);
  const entries = uniqueIds(args.positional).map((uid) => ({ id: uid, patch }));
  const { results, changedCount } = await updatePool(ctx, data, entries);
  if (changedCount === 0) return `No changes specified${ctx.base.EOL}`;
  return `${updateLines(results).join(ctx.base.EOL)}${ctx.base.EOL}`;
}

async function cmdUpdateFromFile(args, ctx) {
  if (args.positional.length > 0) throw new Error('--from-file carries its own ids; drop the positional arguments');
  for (const field of UPDATE_FIELDS) {
    if (args.options[field] !== undefined) {
      throw new Error(`--from-file carries its own fields; drop ${FLAGS[field].long}`);
    }
  }
  const rows = readRowsFile(ctx.root, args.options.from_file);
  const data = await readPool(ctx.root, ctx.base);
  const allowed = new Set(['id', ...UPDATE_FIELDS]);
  const entries = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const where = `row ${index + 1}`;
    if (row === null || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`${where} is not an object`);
    }
    for (const key of Object.keys(row)) {
      if (!allowed.has(key)) throw new Error(`${where}: unknown field "${key}"`);
    }
    const uid = row.id;
    if (typeof uid !== 'string' || uid.trim() === '') throw new Error(`${where} missing "id" field`);
    get(uid, data);
    validateUpdateRow(row, where);
    entries.push({ id: uid, patch: updatePatch(row) });
  }
  const { results, changedCount } = await updatePool(ctx, data, entries);
  const lines = changedCount === 0 ? ['No changes specified'] : updateLines(results);
  lines.push(`Batch update: ${changedCount} updated, ${results.length - changedCount} unchanged`);
  return `${lines.join(ctx.base.EOL)}${ctx.base.EOL}`;
}

/**
 * The one "mark these ids with a status" walk the three status verbs share: every id must be in the
 * pool before anything changes, one moment stamps the whole batch, a record whose line gave no
 * reason keeps the reason it had (`reject` hands its required reason straight through), one write
 * lands the batch, and each id answers one line. `verb` carries what one verb adds on top of the
 * mark: `beforeWrite` runs once after the ids check out, `each` once per record.
 */
async function markStatus(args, ctx, status, verb = {}) {
  const data = await readPool(ctx.root, ctx.base);
  const ids = uniqueIds(args.positional);
  for (const uid of ids) get(uid, data);
  const moment = ctx.base.nowMicro();
  if (verb.beforeWrite) verb.beforeWrite(args.options, ctx);
  const lines = [];
  for (const uid of ids) {
    const issue = get(uid, data);
    issue.status = status;
    issue.reason = args.options.reason ? args.options.reason : issue.reason;
    issue.updated_at = moment;
    if (verb.each) verb.each(issue, args.options);
    lines.push(`Issue ${status}: ${uid}`);
  }
  await writePool(ctx.root, data, ctx.base);
  return `${lines.join(ctx.base.EOL)}${ctx.base.EOL}`;
}

async function cmdResolve(args, ctx) {
  return markStatus(args, ctx, 'resolved', {
    beforeWrite: (options, ctxOf) => {
      if (options.plan_path) ensurePlanDir(ctxOf.root, options.plan_path);
    },
    each: (issue, options) => {
      if (options.plan_path) issue.plan_path = options.plan_path;
    },
  });
}

async function cmdReject(args, ctx) {
  if (!args.options.reason) throw usageError('--reason is required for reject');
  return markStatus(args, ctx, 'rejected');
}

async function cmdAcknowledge(args, ctx) {
  return markStatus(args, ctx, 'acknowledged');
}

async function cmdRemove(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  const ids = uniqueIds(args.positional);
  for (const uid of ids) get(uid, data);
  const lines = [];
  for (const uid of ids) {
    delete data.issues[uid];
    lines.push(`Issue removed: ${uid}`);
  }
  await writePool(ctx.root, data, ctx.base);
  return `${lines.join(ctx.base.EOL)}${ctx.base.EOL}`;
}

async function cmdStatus(args, ctx) {
  const all = Object.values((await readPool(ctx.root, ctx.base)).issues);
  const issues = args.options.verbose ? all : all.filter((issue) => OWED.has(issue.status));
  const result = {
    by_severity: countsBy(issues, 'severity'),
    by_status: countsBy(issues, 'status'),
    by_module: countsBy(issues, 'module'),
    by_source: countsBy(issues, 'source'),
    stale: staleIssues(all, STALE_CHECK_COUNT).length,
  };
  if (args.options.verbose) result.total = all.length;
  return ctx.base.jsonText(result);
}

/** The pool's own split of the work that is still outstanding: all of it, and the part somebody here can pay. */
function payableOf(data) {
  const actionable = Object.values(data.issues).filter((issue) => OWED.has(issue.status));
  return {
    actionable,
    payable: actionable.filter((issue) => decisionOf(issue) !== 'external'),
  };
}

/** The weight formula: the severity weights of the payable half, summed. */
function weightOf(issues) {
  return issues.reduce((sum, issue) => sum + (SEVERITY_WEIGHTS[issue.severity] ?? 0), 0);
}

/**
 * How heavy this pool is, computed here for whoever asks the reading: the same walk `issue weight`
 * prints its number from, so a caller that computes an offer reads the pool instead of reading a
 * printed line back. It throws exactly what `readPool` throws (an unreadable pool is "not known this
 * pass", never 0).
 */
export async function poolWeight(root, base) {
  const data = await readPool(root, base);
  return weightOf(payableOf(data).payable);
}

async function cmdWeight(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  const { actionable, payable } = payableOf(data);
  const weight = weightOf(payable);
  if (!args.options.verbose) return `${weight}${ctx.base.EOL}`;
  const heldBack = actionable.filter((issue) => decisionOf(issue) === 'external');
  return ctx.base.jsonText({
    weight,
    counted: payable.length,
    by_severity: countsBy(payable, 'severity'),
    not_counted_external: heldBack.length,
    not_counted_external_weight: weightOf(heldBack),
  });
}

async function cmdTop(args, ctx) {
  const pickable = Object.values((await readPool(ctx.root, ctx.base)).issues).filter((issue) => PICKABLE.has(issue.status));
  const sevOrder = severityOrder();
  const rows = stableSort(
    newestFirst(pickable),
    (issue) => [sevOrder[issue.severity] ?? 99, issue.status === 'open' ? 0 : 1],
  );
  return printed(rows, {
    limit: args.options.limit === undefined ? 5 : args.options.limit,
    brief: args.options.brief,
  }, ctx.base);
}

/**
 * How the owed rows and their weight fall across modules: per module, how many rows are still owed
 * and how much of the pool's weighted sum they carry. The counts add up to the rows `status` counts
 * and the weights to the number `weight` prints (a row judged `external` is held back there and is
 * held back here too). Heaviest module first, and a count rather than the rows: a module owing forty
 * rows would otherwise answer with forty records.
 */
async function cmdByModule(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  // The two halves `weight` reads, split by module: the rows still owed (the count) and the ones this
  // side can pay (the weight). Both rules — `OWED`, `decision !== external` — stay in `payableOf`, and
  // the sum stays in `weightOf`, so this split can never disagree with the numbers it splits.
  const { actionable, payable } = payableOf(data);
  const counts = new Map();
  for (const issue of actionable) {
    const module = cellOf(issue, 'module');
    counts.set(module, (counts.get(module) ?? 0) + 1);
  }
  const payableRows = new Map();
  for (const issue of payable) {
    const module = cellOf(issue, 'module');
    const rows = payableRows.get(module);
    if (rows === undefined) payableRows.set(module, [issue]);
    else rows.push(issue);
  }
  const modules = {};
  for (const [module, count] of counts) {
    modules[module] = { count, weight: weightOf(payableRows.get(module) ?? []) };
  }
  const heaviestFirst = Object.entries(modules)
    .sort((a, b) => b[1].weight - a[1].weight || b[1].count - a[1].count || compareText(a[0], b[0]));
  const out = {};
  for (const [module, cell] of heaviestFirst) out[module] = cell;
  return ctx.base.jsonText(out);
}

async function cmdStale(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  const threshold = args.options.threshold === undefined ? STALE_CHECK_COUNT : args.options.threshold;
  const stale = staleIssues(Object.values(data.issues), threshold);
  return ctx.base.jsonText(stableSort(stale, (issue) => -(issue.check_count ?? 0)));
}

async function cmdMark(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  const wanted = new Set(args.positional.filter((id) => id && id.trim() !== ''));
  const moment = ctx.base.nowMicro();
  const marked = [];
  const unknown = [];
  for (const uid of [...wanted].sort()) {
    const issue = data.issues[uid];
    if (issue === undefined) {
      unknown.push(uid);
      continue;
    }
    issue.check_count = (issue.check_count ?? 0) + 1;
    issue.updated_at = moment;
    marked.push(uid);
  }
  const markedSet = new Set(marked);
  const candidates = Object.values(data.issues)
    .filter((issue) => issue.status === 'open' && !markedSet.has(issue.id))
    .sort((a, b) => compareText(a.id ?? '', b.id ?? ''));
  await writePool(ctx.root, data, ctx.base);
  return ctx.base.jsonText({
    marked,
    unknown_ids: unknown,
    candidates: candidates.map((issue) => ({
      id: issue.id,
      severity: issue.severity,
      title: issue.title,
      discovered: issue.discovered,
    })),
    note: ('candidates are advisory only: issues this scan did not '
      + 'confirm. Freshly added ones are unmarked by definition. '
      + 'Resolve individually and only with concrete evidence.'),
  });
}

async function cmdOpenPlan(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  const uid = args.positional[0];
  const issue = get(uid, data);
  if (!issue.plan_path) throw new Error(`Issue "${uid}" has no plan_path set`);
  return `${resolveFrom(ctx.root, issue.plan_path)}${ctx.base.EOL}`;
}

async function cmdSearch(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  const issues = filterIssues(Object.values(data.issues), args.options);

  let pattern;
  try {
    pattern = new RegExp(args.positional[0], 'i');
  } catch (error) {
    throw usageError(`invalid regex: ${error instanceof Error ? error.message : String(error)}`);
  }

  const tier1 = [];
  const tier2 = [];
  const tier3 = [];
  for (const issue of issues) {
    const uid = issue.id ?? '';
    const title = issue.title ?? '';
    const description = issue.description ?? '';
    const suggestion = issue.suggestion ?? '';
    const module = issue.module ?? '';
    const files = Array.isArray(issue.files) ? issue.files : [];
    const functions = Array.isArray(issue.functions) ? issue.functions : [];

    const idHit = pattern.test(uid);
    const titleHit = pattern.test(title);
    const descriptionHit = pattern.test(description);
    const suggestionHit = pattern.test(suggestion);
    const moduleHit = pattern.test(module);
    const filesHit = files.some((entry) => pattern.test(entry));
    const functionsHit = functions.some((entry) => pattern.test(entry));

    const base = {
      id: uid,
      title,
      severity: cellOf(issue, 'severity'),
      status: cellOf(issue, 'status'),
    };
    if (idHit || titleHit) {
      base.match = idHit ? 'id' : 'title';
      if (description) base.description = description;
      tier1.push(base);
    } else if (descriptionHit || suggestionHit) {
      const field = descriptionHit ? 'description' : 'suggestion';
      const text = descriptionHit ? description : suggestion;
      base.match = field;
      const count = text ? countMatches(pattern, text) : 0;
      base.snippet = count >= 2 ? text : snippetOf(pattern, text);
      tier2.push(base);
    } else if (moduleHit || filesHit || functionsHit) {
      if (moduleHit) {
        base.match = 'module';
        base.value = module;
      } else if (filesHit) {
        base.match = 'files';
        base.value = files.find((entry) => pattern.test(entry));
      } else {
        base.match = 'functions';
        base.value = functions.find((entry) => pattern.test(entry));
      }
      tier3.push(base);
    }
  }
  const limit = args.options.limit === undefined ? 10 : args.options.limit;
  return printed([...tier1, ...tier2, ...tier3], { limit }, ctx.base);
}

async function cmdExportPlan(args, ctx) {
  const data = await readPool(ctx.root, ctx.base);
  // The same reading of one line's ids every other multi-id verb takes: a repeat names one record
  // once, so `export-plan a a` lays the plan out once.
  const ids = uniqueIds(args.positional);
  if (ids.length === 0) throw new Error('specify issue IDs to export');
  const sevOrder = severityOrder();
  // One reading of a record's cells: the order and the printed rows both ask `cellOf`, so a cell
  // nobody stated falls back the way every other read of this pool spells it.
  const issues = stableSort(
    ids.map((uid) => get(uid, data)),
    (issue) => [sevOrder[cellOf(issue, 'severity')] ?? 99, issue.discovered ?? ''],
  );
  const lines = ['# Execution Plan\n'];
  for (const issue of issues) {
    const severity = cellOf(issue, 'severity');
    lines.push(`## ${issue.id}  (${severity})`);
    lines.push(`Module: ${cellOf(issue, 'module')}`);
    if (Array.isArray(issue.functions) && issue.functions.length > 0) {
      lines.push(`Functions: ${issue.functions.join(', ')}`);
    }
    if (Array.isArray(issue.files) && issue.files.length > 0) lines.push(`Files: ${issue.files.join(', ')}`);
    if (issue.description) lines.push(`Desc: ${issue.description}`);
    if (issue.suggestion) lines.push(`Suggested: ${issue.suggestion}`);
    if (issue.plan_path) {
      const resolved = resolveFrom(ctx.root, issue.plan_path);
      lines.push(`Plan: ${resolved}`);
      if (existsSync(resolved)) {
        try {
          lines.push('');
          lines.push(readFileSync(resolved, 'utf8'));
        } catch (error) {
          lines.push(`  (error reading plan: ${error instanceof Error ? error.message : String(error)})`);
        }
      }
    }
    lines.push('');
  }
  lines.push('---');
  lines.push(`Total: ${issues.length} issue(s)`);
  return `${lines.join(ctx.base.EOL)}${ctx.base.EOL}`;
}

// ═══ Small helpers ═══════════════════════════════════════════════════════════

/** The severity order: P0 is the heaviest; anything not in the table sorts last. */
function severityOrder() {
  const out = {};
  [...VALID_SEVERITIES].sort().forEach((severity, index) => {
    out[severity] = index;
  });
  return out;
}

function compareText(left, right) {
  const a = String(left ?? '');
  const b = String(right ?? '');
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A stable sort: ordered by key, items with the same key keeping their original order. */
function stableSort(items, keyOf) {
  return items
    .map((item, index) => ({ item, index, key: keyOf(item) }))
    .sort((a, b) => compareKeys(a.key, b.key) || a.index - b.index)
    .map((cell) => cell.item);
}

function compareKeys(left, right) {
  const a = Array.isArray(left) ? left : [left];
  const b = Array.isArray(right) ? right : [right];
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const one = a[index];
    const two = b[index];
    if (typeof one === 'string' || typeof two === 'string') {
      const diff = compareText(one, two);
      if (diff !== 0) return diff;
      continue;
    }
    const diff = (one ?? 0) - (two ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function snippetOf(pattern, text) {
  const found = pattern.exec(text);
  if (found === null) return text;
  const position = found.index;
  const PAD = 20;
  const start = Math.max(0, position - PAD);
  const end = Math.min(text.length, position + PAD);
  let out = text.slice(start, end);
  if (start > 0) out = `...${out}`;
  if (end < text.length) out = `${out}...`;
  return out;
}

function countMatches(pattern, text) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const global = new RegExp(pattern.source, flags);
  let count = 0;
  let found;
  while ((found = global.exec(text)) !== null) {
    count += 1;
    if (found[0] === '') global.lastIndex += 1;
  }
  return count;
}

// ═══ The command surface ═════════════════════════════════════════════════════

const RUNNERS = {
  add: cmdAdd,
  list: cmdList,
  update: cmdUpdate,
  resolve: cmdResolve,
  reject: cmdReject,
  acknowledge: cmdAcknowledge,
  remove: cmdRemove,
  'open-plan': cmdOpenPlan,
  status: cmdStatus,
  weight: cmdWeight,
  top: cmdTop,
  'by-module': cmdByModule,
  stale: cmdStale,
  mark: cmdMark,
  search: cmdSearch,
  'export-plan': cmdExportPlan,
};

/**
 * The verbs whose "read → change → write" runs exclusively (`add` covers the batch file too, and
 * `update` may decide to write nothing — held either way, it is one command's turn). One process
 * can run two commands at once; a body that read the pool before another body's write landed would
 * write that write back out of the pool, so the writers hold the pool's own record lock: the
 * surface hands every writing verb through `withWrite`, which is `withPoolLock`. The reading verbs
 * stay out: a write lands atomically, so a read never needs the lock and must not wait behind one.
 */
const WRITING_VERBS = new Set(['add', 'update', 'resolve', 'reject', 'acknowledge', 'remove', 'mark']);

/**
 * The command's entry point: the first entry of argv is the verb (the declaration says
 * `keep_name: false`, so the host takes the command word off). The line is parsed, its refusals
 * decided, and a writing verb locked by the command surface assembled above — the engine's one
 * copy of the mechanics; this function only binds that surface to the context that carries the
 * record base, and hands the line over.
 *
 * A help flag in the last cell — exactly `--help` or `-h`, with something before it — asks the same
 * page the first-cell spelling asks. A help flag anywhere else is not that request: it reaches the
 * verb's parser like any other token, and a value-taking flag before it takes it as that value. A
 * value that must end the line with the flag's own spelling is attached instead: `--reason=--help`.
 */
export async function main(argv, ctx) {
  return surfaceOf(ctx).main(argv, ctx);
}