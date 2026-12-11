/**
 * The file-split plugin's own implementation: the deterministic close-time patrol (which files the
 * just-closed node actually changed, which of them cross the line-count line), the veto memory, and
 * the split node's own body.
 *
 * The core loads this file **by path**, so it is a module of its own: it and the `plugin.json`
 * beside it (this plugin's declaration) are the two things in one folder, and beyond that it
 * imports nothing from this repository — everything it can touch is in the `ctx` handed to it
 * (`PluginContext`):
 *
 *     await ctx.knob(name)      the effective value of one knob down the whole chain
 *     ctx.nodesInsertedBy(id)   the ids of nodes still open (todo) that one identity inserted
 *     ctx.base.readJson / writeJson / withLock / nowMicro   the engine's one record foundation
 *     ctx.root / ctx.cycle / ctx.nodeId / ctx.dag / ctx.specPath / ctx.preview
 *
 * **The judgement is a script, never a model.** No token is spent deciding whether a file is too
 * big: the changed-file list comes from `git diff --name-only` answers, the line count comes from
 * reading the bytes, and every threshold is a number. Whether a big file is *worth* splitting is
 * the sw-split node's own judgement, made with the veto exit in hand.
 *
 * The order of the questions, cheapest first:
 *
 * 1. the closed node was one of this plugin's own split nodes → the memory, never an insertion.
 *    Both exits of a finished evaluation close delivered (`completed`): the split exit shrank the
 *    target below the line and consumes its memory entry; the veto exit ("evaluated, cohesive,
 *    left whole") left it whole, and the close writes the file's line snapshot, which keeps it
 *    quiet until it has grown past that snapshot by either regrow door. A `failed` ticket (a split
 *    attempt that ran into trouble) writes the snapshot too, so the same file is not picked again
 *    on the very next close — a failing evaluation must not become a loop. A `stopped` ticket (the
 *    evaluation was interrupted, no verdict reached) and a ticket without a readable verdict touch
 *    nothing: a file nobody judged must not go quiet;
 * 2. a split node this cycle colored in is still open → wait (one live split evaluation per cycle);
 * 3. the changed files, from the one tree that is this node's own: its worktree when one stands —
 *    the uncommitted changes, the freshly created unstaged files (`ls-files --others`), and the
 *    committed ones (the branch's commits since the merge-base with the root's branch, so a worker
 *    that committed inside the worktree before the close is not invisible); with no worktree over a
 *    repository, nothing at all — a repository's main tree is nobody's tree, and the commits and
 *    bytes on it belong to whichever node landed them, so reading them is how a parallel line's
 *    work gets the blame; with no repository under the root (a project that works straight in it),
 *    the files whose mtime falls at or after the node's claim moment (`touchedSince`). Every answer
 *    that cannot be read contributes nothing: a close without readable facts inserts nothing;
 * 4. the filter: binary files, build/dependency directories, lockfiles and pure data / document
 *    suffixes are out; the survivors are counted, and only those at the line cross;
 * 5. the pick: at most `max_per_close` files (one by default), the heaviest first.
 *
 * The knobs `file_split` / `split_line_threshold` are declared in `plugin.json` and ride the whole
 * settings chain; the fine-grained values (the exclusion lists, the per-close cap, and the two
 * regrow doors a vetoed file must pass to trigger again — new lines and rise) are read out of this
 * project's settings document, which the base hands over (`ctx.base.projectSettings`) and are
 * deliberately not declared — they must not appear in the settings pane, only in the file. An
 * unreadable value reads as its factory default, never as an error: a typo in a hand-edited list
 * must not stop a close.
 *
 * The record directory the memory lives under is the layout's own (`ctx.base.recordDir`), and so is
 * each node's worktree area (`ctx.base.worktreeDir`): this folder spells no `.superworker` of its own
 * and no record-internal directory of the engine's, so a record tree that moves is one answer rather
 * than four.
 *
 * This file spawns `git` (never a shell, `windowsHide`, a fixed identity like the repo's own git
 * runner) because the changed-file facts live in the working tree, not in the records. Every call
 * is fail-soft: a non-zero exit is an answer, and a close without readable facts is the same bytes
 * as a close without this plugin.
 */

import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';

/** The dedupe identity: the method name this plugin's nodes carry (their `inserted_by` cell). */
export const IDENTITY = 'sw-split';

/** How many bytes of the head decide binary or not — the same idea git uses. */
const SNIFF_BYTES = 8000;

// ── The factory defaults of the fine-grained values ──────────────────────────
// Exclusions follow the shipped sw-split skill's own scan list: build and dependency directories,
// plus the suffixes that carry data or prose rather than source. A directory cell matches any path
// segment; a suffix cell matches the extension case-insensitively. Binary is a NUL byte in the
// file's head.

/** Directories whose contents are never candidates, by any path segment. */
export const DEFAULT_EXCLUDE_DIRS = Object.freeze([
  '.git', '.superworker', '.idea', '.vscode', '.cache', '.next', '.nuxt', '.turbo',
  'node_modules', 'vendor', 'venv', '.venv', '__pycache__', '.pytest_cache',
  'dist', 'build', 'out', 'bin', 'obj', 'target', 'coverage',
]);

/** Suffixes that are pure data or prose, never split candidates. */
export const DEFAULT_EXCLUDE_EXTS = Object.freeze([
  '.md', '.mdx', '.txt', '.rst', '.adoc',
  '.json', '.jsonc', '.json5', '.lock', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf',
  '.csv', '.tsv', '.xml', '.svg', '.html', '.htm',
]);

/** How many split nodes one close may insert at most. */
export const DEFAULT_MAX_PER_CLOSE = 1;

/**
 * How much a vetoed file must grow past its snapshot before it may trigger again. Two doors, and
 * either one opens: the file has gained `regrowLines` lines over the vetoed count (300 at the
 * factory), or it has gained `regrowRatio` of it (30% at the factory) — the absolute door answers
 * small files the ratio door answers slowly, and both are configurable in this project's
 * `.superworker/config.json`.
 */
export const DEFAULT_REGROW_LINES = 300;
export const DEFAULT_REGROW_RATIO = 0.3;

// ── Small pure pieces ────────────────────────────────────────────────────────

/**
 * The line count of one text buffer, in the plugin's own slicing reading: the lines a splitter would
 * hand out, so a last line without a trailing newline still counts as a line and an empty file has
 * none. This is deliberately not `wc -l` (that counts newline characters, so it answers one less for
 * a file whose last line carries no newline).
 */
export function countLines(text) {
  if (text === '') return 0;
  const lines = text.split(/\r?\n/);
  return text.endsWith('\n') ? lines.length - 1 : lines.length;
}

/** Whether a path carries a directory cell on any of its segments (forward or back slashes alike). */
export function matchesDir(path, dirs) {
  const segments = path.split(/[\\/]/);
  return dirs.some((dir) => segments.includes(dir));
}

/** Whether a path carries one of the suffixes (compared case-insensitively). */
export function matchesExt(path, exts) {
  const lower = path.toLowerCase();
  return exts.some((ext) => lower.endsWith(ext.toLowerCase()));
}

/** One path through the whole filter, against one rules table: true = not a candidate. */
export function excluded(path, rules) {
  return matchesDir(path, rules.dirs) || matchesExt(path, rules.exts);
}

/** Whether a file's head marks it binary: a NUL byte in the first bytes, an unreadable file included. */
export function binaryFile(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const head = Buffer.alloc(SNIFF_BYTES);
    const read = readSync(fd, head, 0, SNIFF_BYTES, 0);
    return head.subarray(0, read).includes(0);
  } catch {
    return true;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** A list cell that may be an array or a comma-separated word: the words, or `null` when the shape is wrong. */
function listOf(value) {
  if (Array.isArray(value)) {
    const words = value.filter((word) => typeof word === 'string' && word.trim() !== '').map((word) => word.trim());
    return words.length > 0 ? words : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    return value.split(',').map((word) => word.trim()).filter((word) => word !== '');
  }
  return null;
}

/** One integer cell the file layer states: a whole number at least `min`, or `null`. */
function intOf(value, min) {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= min
    ? value
    : null;
}

/**
 * The fine-grained values of one project, from the project settings document the record base hands
 * over (`ctx.base.projectSettings`, which reads `.superworker/config.json` in the engine's one
 * spelling and answers `null` for a file that is absent, unreadable or not an object): the exclusion
 * lists, the per-close cap, the regrowth ratio. Only the project layer is read — these cells are not
 * declared knobs, they have no chain, and a value that does not fit its shape reads as the factory
 * default.
 */
export function fineValues(settings) {
  const out = {
    dirs: [...DEFAULT_EXCLUDE_DIRS],
    exts: [...DEFAULT_EXCLUDE_EXTS],
    maxPerClose: DEFAULT_MAX_PER_CLOSE,
    regrowLines: DEFAULT_REGROW_LINES,
    regrowRatio: DEFAULT_REGROW_RATIO,
  };
  const data = settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? settings : null;
  if (data === null) return out;
  const dirs = listOf(data.split_exclude_dirs);
  if (dirs !== null) out.dirs = dirs;
  const exts = listOf(data.split_exclude_ext);
  if (exts !== null) out.exts = exts;
  const max = intOf(data.split_max_per_close, 1);
  if (max !== null) out.maxPerClose = max;
  const regrowLines = intOf(data.split_regrow_lines, 0);
  if (regrowLines !== null) out.regrowLines = regrowLines;
  const ratio = typeof data.split_regrow_ratio === 'number' && Number.isFinite(data.split_regrow_ratio) && data.split_regrow_ratio >= 0
    ? data.split_regrow_ratio
    : null;
  if (ratio !== null) out.regrowRatio = ratio;
  return out;
}

/**
 * Where this close reads its facts: this node's own worktree when one stands, the project root
 * otherwise. The worktree area — and the short spelling a node's area is named by — is the record
 * layout's, so its landing comes from the base (`base.worktreeDir(root, nodeId)`, which cuts the id
 * itself and answers `null` when no id is in hand): this folder slices no id and spells no
 * record-internal directory of the engine's.
 */
export function worktreeOf(root, nodeId, base) {
  const worktree = base.worktreeDir(root, nodeId);
  if (worktree !== null) {
    try {
      if (statSync(worktree).isDirectory()) return worktree;
    } catch {
      /* no worktree for this node: the root is the tree */
    }
  }
  return root;
}

// ── The changed-file facts, fail-soft ────────────────────────────────────────

/** One `git` answer: the lines of stdout, or an empty table when the call answered nothing usable (a non-zero exit is an answer: "no facts here"). */
function gitLines(cwd, args) {
  return new Promise((done) => {
    execFile(
      'git',
      // `core.quotepath=false`: a non-ASCII path comes back as itself, not as a C-style escape —
      // the path is the memory's key, so it must read back byte for byte.
      ['-c', 'core.quotepath=false', ...args],
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout) => {
        if (error !== null) {
          done([]);
          return;
        }
        done(
          String(stdout ?? '')
            .split(/\r?\n/)
            .map((line) => line.trim().replaceAll('\\', '/'))
            .filter((line) => line !== ''),
        );
      },
    );
  });
}

/** Whether git answers for this tree at all: true for a repository's work tree, false for a project with no repository under the root. */
async function isRepository(root) {
  const answer = await gitLines(root, ['rev-parse', '--is-inside-work-tree']);
  return answer[0] === 'true';
}

/**
 * The files written at or after the claim moment, by the working tree's own clock: a project with no
 * repository has no history to ask and no second tree to compare against, and the root is the one
 * tree its nodes write, so a file's mtime is the fact that stays the node's own. Directories are
 * pruned by the same exclusion cells the filter uses; the suffixes, the binary sniff, the line count
 * and the veto door are the same chain as ever. A claim moment that cannot be read answers no facts.
 */
export function touchedSince(root, since, dirs) {
  const floor = Date.parse(since);
  if (!Number.isFinite(floor)) return [];
  const out = [];
  const walk = (dir, rel) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      /* a directory that cannot be listed contributes nothing */
      return;
    }
    for (const entry of entries) {
      if (dirs.includes(entry.name)) continue;
      const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, path);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        if (statSync(full).mtimeMs >= floor) out.push(path);
      } catch {
        /* a file that vanished between the listing and the stat is not a candidate */
      }
    }
  };
  walk(root, '');
  return out;
}

/**
 * The files this close's node actually changed, from the one tree that is its own — never from a tree
 * that belongs to everybody:
 *
 * - **its worktree still stands**: the uncommitted changes, the new files the worker created without
 *   staging them (`ls-files --others` answers those — a fresh text source nobody `git add`ed is
 *   still a file the node grew), and the commits the branch carries since its merge-base with the
 *   root's branch (a worker that committed before the close is not invisible);
 * - **no worktree over a repository**: nothing. A repository's main tree is nobody's tree — its
 *   commits and its bytes belong to whichever node landed them, so reading them is how a parallel
 *   line's work gets attributed to the wrong node. An empty answer inserts nothing, and a missed
 *   patrol is cheaper than a split node blaming the wrong close;
 * - **no repository under the root** (a project that works straight in it): the files written at or
 *   after the node's claim moment (`touchedSince` — see there for why the clock is the fact).
 *
 * Any question that cannot be answered contributes nothing; a tree with no readable facts at all
 * answers an empty table.
 */
export async function changedFiles(root, nodeId, since, dirs, base) {
  const worktree = worktreeOf(root, nodeId, base);
  if (worktree === root) {
    if (await isRepository(root)) return [];
    return typeof since === 'string' ? touchedSince(root, since, dirs) : [];
  }
  const out = new Set(await gitLines(worktree, ['diff', '--name-only', 'HEAD']));
  for (const file of await gitLines(worktree, ['ls-files', '--others', '--exclude-standard'])) {
    out.add(file);
  }
  const mainBranch = await gitLines(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = mainBranch[0];
  if (typeof branch === 'string' && branch !== '' && branch !== 'HEAD') {
    const mergeBase = await gitLines(worktree, ['merge-base', 'HEAD', branch]);
    if (mergeBase[0] !== undefined && mergeBase[0] !== '') {
      for (const file of await gitLines(worktree, ['diff', '--name-only', mergeBase[0], 'HEAD'])) {
        out.add(file);
      }
    }
  }
  return [...out];
}

// ── The veto memory: this plugin's own record ────────────────────────────────
// One record, one owner: the memory lives at `<record>/file-split/veto.json` under its own lock
// (`<record>/meta/file-split-veto.lock`, deliberately not the record tree's ledger lock and not
// the issue pool's), every byte through the engine's one record base. The record directory itself
// is the layout's (`base.recordDir`), so this folder spells no `.superworker` of its own. The table
// maps a project relative path to the line snapshot taken when its sw-split node closed not
// delivered.

export function vetoPath(root, base) {
  return join(base.recordDir(root), 'file-split', 'veto.json');
}

export function vetoLockPath(root, base) {
  return join(base.recordDir(root), 'meta', 'file-split-veto.lock');
}

/**
 * The memory, as it stands: absent file or unreadable bytes mean an empty memory — a typo'd or
 * corrupt record forgets, it never blocks. A record that parses but carries no table is empty too;
 * only a well-formed table is taken as it stands. Each entry answers its numeric `lines` snapshot
 * plus its origin cells (`at`, `node`) when those are well-formed — and since the write path
 * re-lands exactly what it read, a neighbour's upsert or remove never strips an entry's origin.
 */
export async function readVetos(root, base) {
  try {
    const reading = await base.readJson(vetoPath(root, base), 'file-split veto memory');
    if (reading.kind !== 'present') return {};
    const data = reading.value;
    const table = data !== null && typeof data === 'object' && !Array.isArray(data) ? data.vetoed : null;
    if (table === null || typeof table !== 'object' || Array.isArray(table)) return {};
    const out = {};
    for (const [file, cell] of Object.entries(table)) {
      if (cell === null || typeof cell !== 'object' || Array.isArray(cell)) continue;
      const lines = typeof cell.lines === 'number' && Number.isFinite(cell.lines) ? cell.lines : null;
      if (lines === null) continue;
      // The origin cells ride along when they are well-formed: the memory keeps a snapshot **and**
      // where it came from, and a write beside this entry must not wipe them.
      const at = typeof cell.at === 'string' ? cell.at : undefined;
      const node = typeof cell.node === 'string' ? cell.node : undefined;
      out[file] = at === undefined && node === undefined ? { lines } : { lines, at, node };
    }
    return out;
  } catch {
    return {};
  }
}

/** Upsert one file's snapshot and drop another's (the two things a close does to the memory), under the memory's own lock. */
export async function writeVetos(root, base, upsert, remove) {
  await base.withLock(vetoLockPath(root, base), async () => {
    const held = await readVetos(root, base);
    if (upsert !== null) held[upsert.file] = { lines: upsert.lines, at: base.nowMicro(), node: upsert.node };
    if (remove !== null) delete held[remove];
    const clean = {};
    for (const [file, cell] of Object.entries(held).sort()) clean[file] = { lines: cell.lines, at: cell.at, node: cell.node };
    // The directory this file lives in is set up by the write itself (`base.writeJson` lands through
    // the engine's `landTemp`, whose first step is the mkdir): a second mkdir here would be a second
    // reading of "what a write sets up", and the one that survives is the foundation's.
    await base.writeJson(vetoPath(root, base), { version: 1, vetoed: clean }, { sortKeys: true });
  });
}

/** Whether a file's current line count clears its veto: nobody remembers it, or it has grown past the snapshot by either regrow door — enough new lines, or enough of a rise. */
export function regrown(memory, file, lines, fine) {
  const snapshot = memory[file];
  if (snapshot === undefined) return true;
  const grown = lines - snapshot.lines;
  return grown >= fine.regrowLines || lines >= snapshot.lines * (1 + fine.regrowRatio);
}

// ── The pick: which files cross, and which of them this close may name ───────

/**
 * The candidates one close offers, from the changed files: through the filter, counted, at the
 * line, past their veto — heaviest first, at most `maxPerClose` of them. The pick is a pure
 * function over facts the caller read, so a rehearsal and a real close pick the same files.
 * `countOf` hands in the line count (the caller knows which tree a path is relative to); `null`
 * counts as "not readable as text", and such a file is never a candidate.
 */
export function pickCandidates(changed, options) {
  const { threshold, fine, memory, countOf } = options;
  const rows = [];
  for (const file of changed) {
    if (excluded(file, { dirs: fine.dirs, exts: fine.exts })) continue;
    const lines = countOf(file);
    if (lines === null || lines < threshold) continue;
    if (!regrown(memory, file, lines, fine)) continue;
    rows.push({ file, lines });
  }
  rows.sort((a, b) => b.lines - a.lines || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return rows.slice(0, Math.max(1, fine.maxPerClose));
}

/** The line count of one project file, or `null` when it cannot be read as text (binary counts as unreadable). */
function countProjectFile(root, file) {
  const path = join(root, ...file.split('/'));
  try {
    if (binaryFile(path)) return null;
    return countLines(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// ── The veto exit: what one of this plugin's own closes does ─────────────────

/** The target file a split node's spec named, or `null` when the spec carries no readable line (a hand-made node, or an edited body). */
export function targetOf(specText) {
  if (typeof specText !== 'string') return null;
  const matched = /^- target: (.+)$/m.exec(specText);
  const file = matched === null ? '' : matched[1].trim();
  return file !== '' ? file.replaceAll('\\', '/') : null;
}

/** The verdict word of this close's ticket (`completed` / `failed` / `stopped`), or `null` when the ticket names none. */
function verdictOf(sig) {
  const word = sig !== null && typeof sig === 'object' && !Array.isArray(sig) ? sig.status : null;
  return typeof word === 'string' && word !== '' ? word : null;
}

/** The line count the target file stands at in this node's own tree, or `null` when it cannot be read. */
function targetLines(root, nodeId, file, base) {
  return countProjectFile(worktreeOf(root, nodeId, base), file);
}

/**
 * The line-count line in force, as the knob chain states it, or `null` when no readable line stands
 * anywhere on the chain.
 *
 * The declaration's own `default` is the last layer of that chain, so a project that states nothing
 * still reads the factory line here -- this file spells no line of its own. A chain that states
 * something unreadable (a word where a count belongs) is the same answer as a chain that states
 * nothing: no line, no judgement, the close reads as it did before this plugin was installed.
 */
async function effectiveThreshold(ctx) {
  const knobThreshold = await ctx.knob('split_line_threshold');
  return typeof knobThreshold === 'number' && Number.isFinite(knobThreshold) && knobThreshold >= 1
    ? knobThreshold
    : null;
}

/**
 * The moment this close's node began, as the records carry it: the walked path's own step carries
 * the claim moment forward (`started_at` is the claim's `since`) — at gate time the claim itself is
 * already laid down, so the path is where the moment lives. A node the line has not walked yet (a
 * rehearsal, a gate asked before the settle) reads the claim, then the node's creation moment. It is
 * the floor the working tree's own clock is read against when the project has no repository to ask
 * (see `changedFiles`): bytes written before the node began are not this node's work.
 */
function claimAnchorOf(cycle, nodeId, node) {
  const record = cycle !== null && typeof cycle === 'object' ? cycle : {};
  const path = Array.isArray(record.path) ? record.path : [];
  for (let at = path.length - 1; at >= 0; at -= 1) {
    const step = path[at];
    if (step === null || typeof step !== 'object' || step.node !== nodeId) continue;
    if (typeof step.started_at === 'string' && step.started_at !== '') return step.started_at;
    break;
  }
  const held = holdingOf(record).find((item) => item.id === nodeId);
  if (held !== undefined && held.since !== null) return held.since;
  const created = node !== null && typeof node === 'object' ? node.created_at : null;
  return typeof created === 'string' && created !== '' ? created : undefined;
}

/**
 * The roster one line holds, in the one shape this file reads it in: the canonical `{ id, since }`
 * and the old on-disk bare id string — the same two shapes the instruction account's `holdingIds`
 * reads for the same record. A bare id carries no moment, so it reads as `since: null` instead of
 * being missed: the claim is recognised either way, and no moment is invented for the shape that
 * holds none (the anchor then falls back to the node's own creation moment).
 */
function holdingOf(record) {
  const holding = Array.isArray(record.holding) ? record.holding : [];
  const out = [];
  for (const item of holding) {
    if (item !== null && typeof item === 'object') {
      if (typeof item.id === 'string' && item.id !== '') {
        out.push({ id: item.id, since: typeof item.since === 'string' && item.since !== '' ? item.since : null });
      }
    } else if (typeof item === 'string' && item !== '') {
      out.push({ id: item, since: null });
    }
  }
  return out;
}

// ── The gate ─────────────────────────────────────────────────────────────────

/**
 * The insertion wanted right now, or `null`.
 *
 * The close of one of this plugin's own split nodes never inserts: it only tends the memory, and
 * a rehearsal tends nothing — the memory's bytes belong to the real timing. Both exits of a
 * finished evaluation close delivered now: the split exit shrank the file below the line (the
 * memory is consumed — used up), the veto exit left it whole (the snapshot keeps it quiet until it
 * has grown past today's count by either regrow door). The bytes tell the two apart; a file that
 * cannot be read counts as gone. A ticket that reports failure, or one that names a verdict
 * without reaching the line, writes the snapshot too — the evaluation ran into trouble and left
 * the file whole, and the same file must not be picked again on the very next close (a failing
 * evaluation must not become a loop). `stopped` (interrupted before any verdict) and a ticket that
 * names no readable verdict touch nothing: a file nobody judged must not go quiet.
 */
export async function offer(ctx) {
  const closed = ctx.nodeId === null ? null : ctx.dag.nodes[ctx.nodeId];
  if (closed !== null && closed !== undefined && typeof closed === 'object' && closed.inserted_by === IDENTITY) {
    if (ctx.preview === true) return null;
    const specText = readFileSyncSafe(ctx.specPath(ctx.nodeId));
    const file = targetOf(specText);
    if (file === null) return null;
    if (closed.status === 'completed') {
      const threshold = await effectiveThreshold(ctx);
      if (threshold === null) return null;
      const lines = targetLines(ctx.root, ctx.nodeId, file, ctx.base);
      if (lines !== null && lines >= threshold) {
        await writeVetos(ctx.root, ctx.base, { file, lines, node: ctx.nodeId }, null);
      } else {
        await writeVetos(ctx.root, ctx.base, null, file);
      }
      return null;
    }
    const verdict = verdictOf(ctx.sig);
    if (verdict === null || verdict === 'stopped') return null;
    const lines = targetLines(ctx.root, ctx.nodeId, file, ctx.base);
    if (lines === null) return null;
    await writeVetos(ctx.root, ctx.base, { file, lines, node: ctx.nodeId }, null);
    return null;
  }

  // One live split evaluation per cycle: while this cycle colors in an open sw-split node, the
  // next crossing waits.
  const subgraph = Array.isArray(ctx.cycle.nodes) ? ctx.cycle.nodes : [];
  const liveInCycle = ctx.nodesInsertedBy(IDENTITY).filter((id) => subgraph.includes(id));
  if (liveInCycle.length > 0) return null;

  const threshold = await effectiveThreshold(ctx);
  if (threshold === null) return null;
  const fine = fineValues(await ctx.base.projectSettings(ctx.root));
  const memory = await readVetos(ctx.root, ctx.base);

  const tree = worktreeOf(ctx.root, ctx.nodeId, ctx.base);
  const changed = await changedFiles(
    ctx.root,
    ctx.nodeId,
    claimAnchorOf(ctx.cycle, ctx.nodeId, closed),
    fine.dirs,
    ctx.base,
  );
  if (changed.length === 0) return null;
  const picked = pickCandidates(changed, {
    threshold,
    fine,
    memory,
    // The bytes are counted where the diff answered them: in fork mode the file's present length
    // lives in the node's worktree, not in the root.
    countOf: (file) => countProjectFile(tree, file),
  });

  const row = picked[0];
  if (row === undefined) return null;
  // One offer per close, the heaviest candidate: the door contract lands one node per offer, so
  // the per-close cap is a ceiling to pick inside, never an amplifier — the spec's "one split node
  // at most, even when many files crossed at once" is also the shape the door itself answers.
  return {
    title: `Split: ${row.file} (${row.lines} lines)`,
    identity: IDENTITY,
    spec_of: (nodeId) => spec(row, threshold, ctx.specPath(nodeId), fine),
    why: `${row.file} = ${row.lines} lines (line ${threshold})`,
    note:
      `The just-closed node changed \`${row.file}\`, which now stands at ${row.lines} lines ` +
      `(the \`split_line_threshold\` line: ${threshold}). A node is inserted to evaluate it with ` +
      'the sw-split skill — the evaluation itself decides whether to split, and a cohesive file ' +
      'goes through the veto exit. No session was opened, and the inserted node is not pinned: ' +
      'which node the next dispatch picks is the usual ranking\'s call.',
  };
}

/**
 * The rehearsal of `offer`: every question this gate asks is a read (the knob chain, the git
 * facts, the bytes on disk) except the veto memory's write, which the veto exit skips on a
 * rehearsal — the same question answers the same way, and no bytes move.
 */
export const offer_preview = offer;

/** One file read as text, or `null` when it cannot be read. */
function readFileSyncSafe(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// ── The node's own body ──────────────────────────────────────────────────────

/**
 * The generated spec: why this node exists, the one file in scope, which skill owns it, and how
 * done is counted — including the veto exit, spelled as the mechanically judgeable rule it is.
 *
 * The line `- target: <file>` is this node's machine face: the close that settles this node reads
 * it back to tend the veto memory, so it must survive any edit.
 */
function spec(row, threshold, specPath, fine) {
  const regrowPercent = Number((fine.regrowRatio * 100).toFixed(2));
  return (
    '# File split node (generated by the tool)\n' +
    "This node's spec is generated by a conduct plugin and copied verbatim; it says **why this " +
    'node was inserted**, **the scope of this one pass**, **how to do it**, and **the completion ' +
    'rule fixed from the start**.\n' +
    '\n' +
    '## Why this node was inserted\n' +
    '\n' +
    `- target: ${row.file}\n` +
    `- the just-closed node changed this file, and it now stands at **${row.lines} lines** — at or ` +
    `over the line-count line **${threshold}** in force for that close (the ` +
    '`split_line_threshold` knob). The line count alone is not the verdict: it is only the reason ' +
    'this evaluation exists.\n' +
    '- this plugin is deterministic on purpose: no session scanned the whole repository, and the ' +
    'decision whether to actually split is yours alone, with the veto exit below.\n' +
    '\n' +
    '## Scope\n' +
    '\n' +
    `- **this pass does one thing only**: evaluate \`${row.file}\` and, when the verdict is to ` +
    'split, split it. No other file, no refactoring on the side, no cleanup this evaluation did ' +
    'not ask for.\n' +
    '\n' +
    '## How to do it\n' +
    '\n' +
    `- \`method: sw-split\` (how to run it: \`<dshHome>/skills/sw-split/SKILL.md\`, the skill root ` +
    'this tree places into, `~/.dsh/skills` unless the deployment pins `DSH_HOME`). The spec names ' +
    'the file, so the skill\'s scan step is already answered; start at its analysis step.\n' +
    '\n' +
    '## Completion rule (mechanically judgeable)\n' +
    '\n' +
    '- **the veto exit**: when the project\'s constraints forbid restructuring, or the file is big ' +
    'but cohesive with no split motive (independent reuse / independent tests / fewer conflicts / ' +
    'faster builds all out of reach), do **not** split. Report `completed` with `-s` saying the ' +
    'file was evaluated and why it stays whole — the veto carries its conclusion on the ticket, ' +
    'and that close writes the veto memory, so the file stays quiet until it has grown past ' +
    "today's line count (by " + fine.regrowLines + ' lines or by ' + regrowPercent +
    '%, the `split_regrow_lines` / `split_regrow_ratio` keys in `.superworker/config.json`). Reporting `completed` here is the designed ' +
    'outcome of a "do not split" verdict: the node closes delivered either way, and the line ' +
    'stops for no one.\n' +
    '- **the split exit**: when the verdict is to split, follow the skill to the end — plan, slice, ' +
    'hand-finish, then syntax check and the full test suite green, with the test count no lower ' +
    'than before the split. Report `completed` only then. If the attempt runs into trouble and ' +
    'cannot be finished, report `failed` with `-s` saying where it stopped — that close also ' +
    'writes the veto memory, so the next close does not pick the same file again immediately.\n' +
    '- the criterion is the skill\'s own: a split is done when the pieces stand alone and the ' +
    'suite passes whole; a veto is done when the reason is written down.\n' +
    '\n' +
    '## Closing out\n' +
    '\n' +
    'Follow the "closing out" section of sw-conduct: get a freshly printed note form, then ' +
    'hand the ticket in -> `settle` the node -> commit and push -> `dispatch` the next cell.\n' +
    `\n(this spec lands at: ${specPath})\n`
  );
}
