/**
 * The file-split plugin's own implementation: the deterministic close-time patrol (which files the
 * just-closed node actually changed, which of them cross the line-count line), the veto memory, and
 * the split node's own body.
 *
 * The core loads this file **by path**, so it imports nothing from this repository: everything it
 * can touch is in the `ctx` handed to it (`PluginContext`).
 *
 * **The judgement is a script, never a model.** No token is spent deciding whether a file is too
 * big: the changed-file list comes from `git diff --name-only` answers, the line count from the
 * bytes, every threshold is a number. Whether a big file is *worth* splitting is the sw-split
 * node's own judgement, made with the veto exit in hand.
 *
 * **The named exports are this plugin's public face — an export is a contract.** The suite
 * (`tests/plugin-file-split.test.ts`) pins the pure decisions and the memory's record IO through
 * them (`pickCandidates`, `regrown`, `readVetos` / `writeVetos`, `fineValues`, `touchedSince`,
 * `worktreeOf`, `targetOf`, `excluded`, `countLines`, `binaryFile`, and the factory defaults),
 * so reshaping or removing one is a red test, not a silent drift; the gate itself (`offer`)
 * composes exactly these pieces and is pinned through the close it serves.
 *
 * The knobs `file_split` / `split_line_threshold` are declared in `plugin.json`; the fine-grained
 * values are deliberately not declared — see `fineValues`. This file spawns `git` (never a shell,
 * `windowsHide`) because the changed-file facts live in the working tree, not in the records, and
 * every call is fail-soft: a close without readable facts inserts nothing.
 */

import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { join } from 'node:path';

/** The dedupe identity: the method name this plugin's nodes carry (their `inserted_by` cell). */
export const IDENTITY = 'sw-split';

/** How many bytes of the head decide binary or not — the same idea git uses. */
const SNIFF_BYTES = 8000;

// ── The factory defaults of the fine-grained values ──────────────────────────
// Exclusions follow the shipped sw-split skill's own scan list.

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

/**
 * How much a vetoed file must grow past its snapshot before it may trigger again. Two doors, and
 * either one opens: `regrowLines` gained (the absolute door answers small files) or `regrowRatio`
 * of the snapshot gained. Both configurable in the project's `.superworker/config.json`.
 */
export const DEFAULT_REGROW_LINES = 300;
export const DEFAULT_REGROW_RATIO = 0.3;

// ── Small pure pieces ────────────────────────────────────────────────────────

/** The line count in this plugin's own slicing reading: a last line without a trailing newline still counts, an empty file has none — deliberately not `wc -l`, which counts newline characters. */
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
 * The fine-grained values (the exclusion lists, the two regrow doors), read only
 * from the project settings document (`ctx.base.projectSettings`, i.e. `.superworker/config.json`):
 * they are deliberately not declared knobs — they must not appear in the settings pane, only in the
 * file — so there is no chain, and an ill-shaped value reads as the factory default, never as an
 * error (a typo in a hand-edited list must not stop a close).
 */
export function fineValues(settings) {
  const out = {
    dirs: [...DEFAULT_EXCLUDE_DIRS],
    exts: [...DEFAULT_EXCLUDE_EXTS],
    regrowLines: DEFAULT_REGROW_LINES,
    regrowRatio: DEFAULT_REGROW_RATIO,
  };
  const data = settings !== null && typeof settings === 'object' && !Array.isArray(settings) ? settings : null;
  if (data === null) return out;
  const dirs = listOf(data.split_exclude_dirs);
  if (dirs !== null) out.dirs = dirs;
  const exts = listOf(data.split_exclude_ext);
  if (exts !== null) out.exts = exts;
  const regrowLines = intOf(data.split_regrow_lines, 0);
  if (regrowLines !== null) out.regrowLines = regrowLines;
  const ratio = typeof data.split_regrow_ratio === 'number' && Number.isFinite(data.split_regrow_ratio) && data.split_regrow_ratio >= 0
    ? data.split_regrow_ratio
    : null;
  if (ratio !== null) out.regrowRatio = ratio;
  return out;
}

/** Where this close reads its facts: this node's own worktree when one stands, the project root otherwise. The worktree area is the record layout's, so it comes from the base (`base.worktreeDir`). */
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

/** The files written at or after the claim moment, by mtime: a project with no repository has no history to ask, and the root is the one tree its nodes write. Directories are pruned by the same exclusion cells the filter uses; an unreadable claim moment answers no facts. */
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
 * The files this close's node actually changed, from the one tree that is its own — never from a
 * tree that belongs to everybody:
 *
 * - **its worktree still stands**: the uncommitted changes, the new unstaged files
 *   (`ls-files --others`), and the branch's commits since its merge-base with the root's branch (a
 *   worker that committed before the close is not invisible);
 * - **no worktree over a repository**: nothing. The main tree's commits and bytes belong to
 *   whichever node landed them — reading them is how a parallel line's work gets blamed on the
 *   wrong node, and a missed patrol is cheaper than that;
 * - **no repository under the root**: the files written at or after the node's claim moment
 *   (`touchedSince`).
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
// One record, one owner: `<record>/file-split/veto.json` under its own lock
// (`<record>/meta/file-split-veto.lock`, deliberately not the ledger's or the issue pool's), every
// byte through the engine's record base. The table maps a project-relative path to the line
// snapshot taken when its sw-split node closed not delivered.

export function vetoPath(root, base) {
  return join(base.recordDir(root), 'file-split', 'veto.json');
}

export function vetoLockPath(root, base) {
  return join(base.recordDir(root), 'meta', 'file-split-veto.lock');
}

/** The memory as it stands: absent or unreadable bytes are an empty memory — a corrupt record forgets, it never blocks; only a well-formed table is kept. Entries carry their origin cells (`at`, `node`) when well-formed, and the write path re-lands what it read, so a neighbour's write never strips them. */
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
    // No mkdir here: `base.writeJson` sets the file's directory up itself.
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

/** The candidates one close offers: through the filter, at the line, past their veto, heaviest first. A pure function over the caller's facts, so a rehearsal and a real close pick the same files; a `null` count means unreadable as text, never a candidate. The door contract lands one node per offer, so the caller offers the table's head — there is no per-close knob to widen it with. */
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
  return rows;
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

/** The line-count line in force from the knob chain (the declaration's `default` is its last layer), or `null` when no readable line stands anywhere on it: no line, no judgement, the close inserts nothing. */
async function effectiveThreshold(ctx) {
  const knobThreshold = await ctx.knob('split_line_threshold');
  return typeof knobThreshold === 'number' && Number.isFinite(knobThreshold) && knobThreshold >= 1
    ? knobThreshold
    : null;
}

/** The moment this close's node began: the walked path's `started_at` step (at gate time the claim is already laid down), else the claim's `since`, else the node's creation moment. It is the mtime floor for `touchedSince`: bytes written before the node began are not this node's work. */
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

/** The cycle's holding roster in the shape this file reads: the canonical `{ id, since }` and the bare id string still found on disk (the two shapes the instruction account's `holdingIds` reads too). A bare id reads as `since: null` — the claim is recognised, no moment is invented. */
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
 * The close of one of this plugin's own split nodes never inserts — it only tends the memory (and a
 * rehearsal tends nothing: the memory's bytes belong to the real timing). A `completed` evaluation
 * that left the file at or over the line writes the snapshot (the veto exit keeps it quiet until
 * regrowth); below the line, it consumes the entry. A `failed` ticket writes the snapshot too, so
 * the same file is not picked again on the very next close — a failing evaluation must not become
 * a loop. `stopped` (interrupted, no verdict) and a ticket without a readable verdict touch
 * nothing: a file nobody judged must not go quiet.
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
  // One offer per close, the heaviest candidate: the door contract lands one node per offer, so the
  // head of the picked table is the whole offer.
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

/** The rehearsal of `offer`: the same questions answer the same way, and no bytes move — the veto exit's memory tending is skipped when `ctx.preview` is true. */
export const offer_preview = offer;

function readFileSyncSafe(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// ── The node's own body ──────────────────────────────────────────────────────

/** The generated spec: why the node exists, the one file in scope, how done is counted. The `- target: <file>` line is the node's machine face — the settling close reads it back to tend the veto memory, so it must survive any edit. */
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
