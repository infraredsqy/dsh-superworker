import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createConductorNamespace, warningsOf } from '../src/conductor';
import { pluginBase } from '../src/plugins/base';
import { git, makeRepo, makeWorktreeRig } from './helpers/git-runner';
import { makeLab, putSignal, stageCycle, type PluginLab } from './helpers/plugin-lab';
import { SLOW } from './helpers/slow';
import {
  DEFAULT_EXCLUDE_DIRS,
  DEFAULT_EXCLUDE_EXTS,
  IDENTITY,
  binaryFile,
  countLines,
  excluded,
  fineValues,
  pickCandidates,
  readVetos,
  regrown,
  targetOf,
  touchedSince,
  worktreeOf,
  writeVetos,
} from '../plugins/file-split/impl.mjs';

/**
 * The file-split plugin: the deterministic close-time patrol (only the files this close's node
 * changed, only text source, only over the line), the per-close cap, and the veto memory that
 * keeps a "do not split" verdict from repeating itself.
 *
 * Two tiers, the same one the repo's law draws: the pure decisions and the memory's record IO run
 * here in the fast tier, and every scene whose answer needs a real tree — a fork worktree, a
 * repository's main tree, a project with no repository at all — runs in the slow tier
 * (`SW_SLOW=1`), because those reads and spawns are what the gate exists for. The veto exit walks
 * the real conductor close in the fast tier — it never reaches the changed-file question.
 *
 * Engine operations all land in a temp project root; home is walled into `_home` inside that root.
 */

const SHIPPED = fileURLToPath(new URL('../plugins/file-split', import.meta.url));
/** The kit the shipped child hangs off: `requires: ["code"]`, so the parent folder has to be installed beside it. */
const SHIPPED_CODE = fileURLToPath(new URL('../plugins/code', import.meta.url));

/** Install this repo's copy into the temp project root, its `code` parent beside it: one plugin folder is its whole identity. */
function installShipped(lab: PluginLab): string {
  const folder = join(lab.root, 'plugins', 'file-split');
  cpSync(SHIPPED, folder, { recursive: true });
  cpSync(SHIPPED_CODE, join(lab.root, 'plugins', 'code'), { recursive: true });
  return folder;
}

/** A handle for closing out: home walled into the temp project root, the plugin dir at the default `<root>/plugins`. */
function closer(lab: PluginLab) {
  return createConductorNamespace(lab.root, undefined, { homeDir: lab.home });
}

/** The claim moment the staged line carries: the one clock the no-repository scenes measure files by. */
const SINCE = '2020-01-01T00:00:02Z';

/** The split nodes this plugin inserted (titles open with `Split:`). */
async function insertedRows(lab: PluginLab) {
  return (await lab.superworker.ledger.dag.list()).filter((row) => row.title.startsWith('Split:'));
}

/** `n` lines of filler text, newline-terminated: a file whose line count is exactly `n`. */
function bigLines(n: number): string {
  return Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
}

function writeProjectFile(root: string, rel: string, text: string): void {
  const path = join(root, ...rel.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, 'utf8');
}

/** The veto memory as it stands on disk, or an empty table when it is not there. */
function memoryOnDisk(root: string): Record<string, { lines: number }> {
  const path = join(root, '.superworker', 'file-split', 'veto.json');
  if (!existsSync(path)) return {};
  const data = JSON.parse(readFileSync(path, 'utf8')) as { vetoed?: Record<string, { lines: number }> };
  const out: Record<string, { lines: number }> = {};
  for (const [file, cell] of Object.entries(data.vetoed ?? {})) out[file] = { lines: cell.lines };
  return out;
}

/** The veto memory's raw cells as they stand on disk — the snapshot plus its origin cells — or an empty table. */
function memoryRaw(root: string): Record<string, { lines: number; at?: string; node?: string }> {
  const path = join(root, '.superworker', 'file-split', 'veto.json');
  if (!existsSync(path)) return {};
  const data = JSON.parse(readFileSync(path, 'utf8')) as {
    vetoed?: Record<string, { lines: number; at?: string; node?: string }>;
  };
  return { ...(data.vetoed ?? {}) };
}

// ── The pure decisions ───────────────────────────────────────────────────────

describe('the filter: binary files, excluded directories and data suffixes never become candidates', () => {
  it('a directory cell matches any path segment, a suffix any extension, case-insensitively', () => {
    const rules = { dirs: ['dist', 'node_modules'], exts: ['.md', '.json'] };
    expect(excluded('src/dist/helper.ts', rules)).toBe(true);
    expect(excluded('node_modules/pkg/index.js', rules)).toBe(true);
    expect(excluded('src/README.MD', rules)).toBe(true);
    expect(excluded('src/Big.JSON', rules)).toBe(true);
    expect(excluded('src/dist.ts', rules)).toBe(false); // a file named like a directory is not a directory
    expect(excluded('src/real.ts', rules)).toBe(false);
  });

  it('a NUL byte in the head marks a file binary; a text file reads as text and a missing one as binary', () => {
    const root = makeLab('sw-file-split-bin-').root;
    try {
      writeProjectFile(root, 'blob.bin', 'text\x00with a nul\n');
      writeProjectFile(root, 'text.ts', 'plain text\n');
      expect(binaryFile(join(root, 'blob.bin'))).toBe(true);
      expect(binaryFile(join(root, 'text.ts'))).toBe(false);
      expect(binaryFile(join(root, 'absent.ts'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('line counting answers what wc -l would: a trailing newline closes the last line', () => {
    expect(countLines('a\nb\n')).toBe(2);
    expect(countLines('a\nb')).toBe(2);
    expect(countLines('a\r\nb\r\n')).toBe(2);
    expect(countLines('')).toBe(0);
  });
});

describe('the pick: at the line, past the veto, heaviest first, capped per close', () => {
  const fine = { dirs: [] as string[], exts: [] as string[], maxPerClose: 1, regrowLines: 300, regrowRatio: 0.3 };
  const counts = (table: Record<string, number>) => (file: string) => table[file] ?? null;

  it('the factory line is 1500 and the cap is one: a file at 1499 lines waits, at 1500 it counts', () => {
    const changed = ['src/short.ts', 'src/exact.ts', 'src/long.ts'];
    expect(pickCandidates(changed, {
      threshold: 1500, fine, memory: {},
      countOf: counts({ 'src/short.ts': 1499, 'src/exact.ts': 1500, 'src/long.ts': 1501 }),
    })).toEqual([{ file: 'src/long.ts', lines: 1501 }]);
  });

  it('many files over the line at once: one node, the heaviest file, with the per-close cap as a ceiling only', () => {
    const changed = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'];
    const table = counts({ 'src/a.ts': 1500, 'src/b.ts': 2100, 'src/c.ts': 1800, 'src/d.ts': 2050 });
    expect(pickCandidates(changed, { threshold: 1500, fine, memory: {}, countOf: table }))
      .toEqual([{ file: 'src/b.ts', lines: 2100 }]);
    const wider = { ...fine, maxPerClose: 3 };
    expect(pickCandidates(changed, { threshold: 1500, fine: wider, memory: {}, countOf: table }))
      .toEqual([{ file: 'src/b.ts', lines: 2100 }, { file: 'src/d.ts', lines: 2050 }, { file: 'src/c.ts', lines: 1800 }]);
  });

  it('a vetoed file stays quiet until it passes the snapshot by either regrow door; an unknown file is free', () => {
    const memory = { 'src/vetoed.ts': { lines: 1600 } };
    expect(regrown({}, 'src/free.ts', 1500, fine)).toBe(true);
    expect(regrown(memory, 'src/vetoed.ts', 1600, fine)).toBe(false);
    expect(regrown(memory, 'src/vetoed.ts', 1899, fine)).toBe(false); // +299 lines, +18.7%: both doors shut
    expect(regrown(memory, 'src/vetoed.ts', 1900, fine)).toBe(true); // the lines door opens: +300
    // On a small snapshot the ratio door opens before the lines one: 500 lines gains 150 at +30%,
    // and its lines door would not open until 800.
    const small = { 'src/small.ts': { lines: 500 } };
    expect(regrown(small, 'src/small.ts', 649, fine)).toBe(false); // +149 lines, +29.8%: both doors shut
    expect(regrown(small, 'src/small.ts', 650, fine)).toBe(true); // the ratio door opens: exactly +30%
    const doorsOff = { ...fine, regrowLines: 0, regrowRatio: 0 };
    expect(regrown(memory, 'src/vetoed.ts', 1601, doorsOff)).toBe(true); // doors at zero: any growth clears it
  });

  it('a vetoed file that grew past the snapshot is picked again, and the winner is still the heaviest', () => {
    const table = counts({ 'src/vetoed.ts': 1900, 'src/other.ts': 1700 });
    const memory = { 'src/vetoed.ts': { lines: 1600 } };
    expect(pickCandidates(['src/vetoed.ts', 'src/other.ts'], { threshold: 1500, fine, memory, countOf: table }))
      .toEqual([{ file: 'src/vetoed.ts', lines: 1900 }]);
    const quiet = counts({ 'src/vetoed.ts': 1650, 'src/other.ts': 1700 });
    expect(pickCandidates(['src/vetoed.ts', 'src/other.ts'], { threshold: 1500, fine, memory, countOf: quiet }))
      .toEqual([{ file: 'src/other.ts', lines: 1700 }]);
  });
});

describe('the fine-grained values: the project settings document only, a wrong shape reads as the factory default', () => {
  it('a project with no config.json answers every factory default', async () => {
    const root = makeLab('sw-file-split-fine-').root;
    const base = pluginBase();
    try {
      expect(fineValues(await base.projectSettings(root))).toEqual({
        dirs: [...DEFAULT_EXCLUDE_DIRS],
        exts: [...DEFAULT_EXCLUDE_EXTS],
        maxPerClose: 1,
        regrowLines: 300,
        regrowRatio: 0.3,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('well-formed cells are taken as they stand, in either list shape; broken cells fall back', async () => {
    const root = makeLab('sw-file-split-fine-').root;
    const base = pluginBase();
    try {
      const dir = join(root, '.superworker');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'config.json'), JSON.stringify({
        split_exclude_dirs: ['vendor', 'generated'],
        split_exclude_ext: '.proto,.sql',
        split_max_per_close: 2,
        split_regrow_lines: 250,
        split_regrow_ratio: 0.25,
      }), 'utf8');
      expect(fineValues(await base.projectSettings(root))).toEqual({
        dirs: ['vendor', 'generated'],
        exts: ['.proto', '.sql'],
        maxPerClose: 2,
        regrowLines: 250,
        regrowRatio: 0.25,
      });
      writeFileSync(join(dir, 'config.json'), JSON.stringify({
        split_exclude_dirs: 'not,a,table,but,a,word',
        split_exclude_ext: ['ok'],
        split_max_per_close: 0, // below the floor: factory
        split_regrow_lines: -1, // below the floor: factory
        split_regrow_ratio: 'half', // not a number: factory
      }), 'utf8');
      const mixed = fineValues(await base.projectSettings(root));
      expect(mixed.dirs).toEqual(['not', 'a', 'table', 'but', 'a', 'word']); // a comma word is one shape the cell takes
      expect(mixed.exts).toEqual(['ok']);
      expect(mixed.maxPerClose).toBe(1);
      expect(mixed.regrowLines).toBe(300);
      expect(mixed.regrowRatio).toBe(0.3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ── The veto memory's own record ─────────────────────────────────────────────

describe('the veto memory: its own record, its own lock, bad bytes mean forgetting', () => {
  it('an absent record reads as an empty memory, an upsert lands, a remove clears', async () => {
    const lab = makeLab('sw-file-split-mem-');
    try {
      const base = pluginBase();
      expect(await readVetos(lab.root, base)).toEqual({});
      await writeVetos(lab.root, base, { file: 'src/a.ts', lines: 1520, node: 'n1' }, null);
      await writeVetos(lab.root, base, { file: 'src/b.ts', lines: 1610, node: 'n2' }, null);
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/a.ts': { lines: 1520 }, 'src/b.ts': { lines: 1610 } });
      await writeVetos(lab.root, base, null, 'src/a.ts');
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/b.ts': { lines: 1610 } });
    } finally {
      lab.cleanup();
    }
  });

  it("a write beside one entry keeps that entry's origin cells: the snapshot and where it came from both stay", async () => {
    const lab = makeLab('sw-file-split-mem-');
    try {
      const base = pluginBase();
      const dir = join(lab.root, '.superworker', 'file-split');
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'veto.json'),
        JSON.stringify({ version: 1, vetoed: { 'src/a.ts': { lines: 1520, at: '2020-01-01T00:00:00Z', node: 'n0' } } }),
        'utf8',
      );
      await writeVetos(lab.root, base, { file: 'src/b.ts', lines: 1610, node: 'n2' }, null);
      const after = memoryRaw(lab.root);
      expect(after['src/a.ts']).toEqual({ lines: 1520, at: '2020-01-01T00:00:00Z', node: 'n0' });
      expect(after['src/b.ts']!.lines).toBe(1610);
      expect(after['src/b.ts']!.node).toBe('n2');
      expect(typeof after['src/b.ts']!.at).toBe('string');
      await writeVetos(lab.root, base, null, 'src/b.ts');
      expect(memoryRaw(lab.root)['src/a.ts']).toEqual({ lines: 1520, at: '2020-01-01T00:00:00Z', node: 'n0' });
    } finally {
      lab.cleanup();
    }
  });

  it('bytes that do not parse, or a table of the wrong shape, read as an empty memory — forget, never block', async () => {
    const lab = makeLab('sw-file-split-mem-');
    try {
      const base = pluginBase();
      const dir = join(lab.root, '.superworker', 'file-split');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'veto.json'), '{not json', 'utf8');
      expect(await readVetos(lab.root, base)).toEqual({});
      writeFileSync(join(dir, 'veto.json'), JSON.stringify({ vetoed: 'not a table' }), 'utf8');
      expect(await readVetos(lab.root, base)).toEqual({});
      writeFileSync(join(dir, 'veto.json'), JSON.stringify({ vetoed: { 'src/x.ts': { lines: 'words' } } }), 'utf8');
      expect(await readVetos(lab.root, base)).toEqual({});
    } finally {
      lab.cleanup();
    }
  });
});

// ── The pure facts readers ───────────────────────────────────────────────────

describe('the scene readers: the node worktree when one stands, the root otherwise; the spec names the target', () => {
  it('the worktree question takes the node id whole and lets the engine cut the short spelling', () => {
    const root = makeLab('sw-file-split-wt-').root;
    try {
      const id = '0123456789abcdef';
      const base = pluginBase();
      expect(worktreeOf(root, id, base)).toBe(root);
      mkdirSync(join(root, '.superworker', 'worktrees', id.slice(0, 8)), { recursive: true });
      expect(worktreeOf(root, id, base)).toBe(join(root, '.superworker', 'worktrees', id.slice(0, 8)));
      // No worktree under this id, and no id at all: the root is the tree in both cases (the base
      // answers null for "no id in hand", so the worktrees directory itself is never taken for one).
      expect(worktreeOf(root, 'short', base)).toBe(root);
      expect(worktreeOf(root, null, base)).toBe(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('the target line survives the shapes it is read back in: one file per spec, forward slashes', () => {
    expect(targetOf('# File split node\n\n- target: src/a.ts\n- lines: 1500\n')).toBe('src/a.ts');
    expect(targetOf('- target:  src\\win\\path.ts \n')).toBe('src/win/path.ts');
    expect(targetOf('no target line here')).toBeNull();
    expect(targetOf('- target: \n')).toBeNull();
    expect(targetOf(null)).toBeNull();
  });
});

// ── The clock reader: a project with no repository ───────────────────────────

describe('the clock reader: a project with no repository answers by mtime', () => {
  it('only files written at or after the claim come back; excluded directories are pruned; no moment means no facts', () => {
    const root = makeLab('sw-file-split-clock-').root;
    try {
      writeProjectFile(root, 'src/old.ts', 'old\n');
      const old = new Date('2019-01-01T00:00:00Z');
      utimesSync(join(root, 'src', 'old.ts'), old, old);
      writeProjectFile(root, 'src/fresh.ts', 'fresh\n');
      writeProjectFile(root, 'node_modules/pkg/big.js', 'never\n');
      expect(touchedSince(root, '2020-01-01T00:00:02Z', DEFAULT_EXCLUDE_DIRS)).toEqual(['src/fresh.ts']);
      expect(touchedSince(root, 'not a moment', DEFAULT_EXCLUDE_DIRS)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ── The veto exit through the real close (no git facts needed) ───────────────

/** The scene for a close of one of the plugin's own nodes: the node on the graph, its spec naming a target, a ticket in hand. */
async function seededVetoScene(
  prefix: string,
  options: {
    readonly result: 'completed' | 'failed' | 'stopped';
    readonly memory?: Record<string, { lines: number }>;
    /** The line count the target file stands at after the node's work (a delivered split shrinks it). */
    readonly targetLines?: number;
  },
) {
  const lab = makeLab(prefix);
  await lab.superworker.ledger.init({ preset: 'code' });
  const nodeId = (await lab.superworker.ledger.dag.add({ title: 'split node', inserted_by: IDENTITY })).id;
  writeProjectFile(lab.root, 'src/big.ts', bigLines(options.targetLines ?? 1620));
  const specPath = join(lab.root, '.superworker', 'nodes', nodeId, 'spec.md');
  mkdirSync(dirname(specPath), { recursive: true });
  writeFileSync(specPath, '# File split node\n\n- target: src/big.ts\n', 'utf8');
  stageCycle(lab.root, 'c1', [nodeId], { since: SINCE });
  putSignal(lab.root, 'c1', nodeId, { status: options.result });
  if (options.memory !== undefined) {
    mkdirSync(dirname(join(lab.root, '.superworker', 'file-split', 'veto.json')), { recursive: true });
    const vetoed: Record<string, unknown> = {};
    for (const [file, cell] of Object.entries(options.memory)) vetoed[file] = { ...cell, at: '2020-01-01T00:00:00Z', node: 'seed' };
    writeFileSync(join(lab.root, '.superworker', 'file-split', 'veto.json'), JSON.stringify({ version: 1, vetoed }), 'utf8');
  }
  installShipped(lab);
  return { lab, nodeId };
}

describe('the veto exit at the close: the memory grows and shrinks, nothing is inserted', () => {
  it('a split node closed delivered with the target still at the line wrote a veto: the snapshot lands; nothing inserted, no warning', async () => {
    // The veto exit closes delivered ("evaluated, cohesive, left whole"): the target still
    // stands over the line, and that is what the memory reads — the snapshot keeps the same file
    // from being picked again on the next close.
    const { lab, nodeId } = await seededVetoScene('sw-file-split-veto-', { result: 'completed' });
    try {
      const returned = await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(warningsOf(returned as object)).toEqual([]);
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/big.ts': { lines: 1620 } });
    } finally {
      lab.cleanup();
    }
  });

  it('a split node closed delivered with the target shrunk below the line consumed the memory: the split used it up', async () => {
    const { lab, nodeId } = await seededVetoScene('sw-file-split-veto-', {
      result: 'completed',
      targetLines: 200,
      memory: { 'src/big.ts': { lines: 1400 }, 'src/other.ts': { lines: 1550 } },
    });
    try {
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/other.ts': { lines: 1550 } });
    } finally {
      lab.cleanup();
    }
  });

  it('a split node whose ticket reports failure writes the snapshot too: the next close does not pick the same file again', async () => {
    const { lab, nodeId } = await seededVetoScene('sw-file-split-veto-', {
      result: 'failed',
      memory: { 'src/other.ts': { lines: 1550 } },
    });
    try {
      const returned = await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(warningsOf(returned as object)).toEqual([]);
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/big.ts': { lines: 1620 }, 'src/other.ts': { lines: 1550 } });
    } finally {
      lab.cleanup();
    }
  });

  it('a split node closed stopped (the evaluation never concluded) touches nothing: no snapshot, no consume', async () => {
    const { lab, nodeId } = await seededVetoScene('sw-file-split-veto-', {
      result: 'stopped',
      memory: { 'src/big.ts': { lines: 1400 }, 'src/other.ts': { lines: 1550 } },
    });
    try {
      const returned = await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(warningsOf(returned as object)).toEqual([]);
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/big.ts': { lines: 1400 }, 'src/other.ts': { lines: 1550 } });
    } finally {
      lab.cleanup();
    }
  });

  it('a split node whose spec names no target leaves the memory alone (a hand-made node, or an edited body)', async () => {
    const lab = makeLab('sw-file-split-veto-');
    await lab.superworker.ledger.init({ preset: 'code' });
    const nodeId = (await lab.superworker.ledger.dag.add({ title: 'hand-made split', inserted_by: IDENTITY })).id;
    stageCycle(lab.root, 'c1', [nodeId], { since: SINCE });
    putSignal(lab.root, 'c1', nodeId, { status: 'failed' });
    installShipped(lab);
    try {
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      expect(memoryOnDisk(lab.root)).toEqual({});
    } finally {
      lab.cleanup();
    }
  });
});

// ── The trigger path: real trees, the slow tier ──────────────────────────────

describe.skipIf(!SLOW)('the trigger at a real close: only its own tree, only source, one node', () => {
  /** A temp root with no repository: the shape a non-git project presents, where the root is the node's own tree. */
  async function plainScene(prefix: string, options: { readonly config?: Record<string, unknown> } = {}) {
    const lab = makeLab(prefix);
    await lab.superworker.ledger.init({ preset: 'code' });
    const nodeId = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
    stageCycle(lab.root, 'c1', [nodeId], { since: SINCE });
    putSignal(lab.root, 'c1', nodeId);
    installShipped(lab);
    if (options.config !== undefined) {
      writeFileSync(join(lab.root, '.superworker', 'config.json'), JSON.stringify(options.config), 'utf8');
    }
    return { lab, nodeId };
  }

  /** A temp root that is a real git repo: plugin installed, a held node with a ticket, no worktree yet. */
  async function gitScene(prefix: string, options: { readonly config?: Record<string, unknown> } = {}) {
    const lab = makeLab(prefix);
    await lab.superworker.ledger.init({ preset: 'code' });
    await makeRepo(lab.root);
    const nodeId = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
    stageCycle(lab.root, 'c1', [nodeId], { since: SINCE });
    putSignal(lab.root, 'c1', nodeId);
    installShipped(lab);
    if (options.config !== undefined) {
      writeFileSync(join(lab.root, '.superworker', 'config.json'), JSON.stringify(options.config), 'utf8');
    }
    return { lab, nodeId };
  }

  /** Fork one node's own worktree from the root's current tip: the tree a fork-mode close measures. */
  async function forkWorktree(lab: PluginLab, nodeId: string): Promise<string> {
    const short = nodeId.slice(0, 8);
    // The lab root is a repository that already stands (`standing`): the rig forks the node's own
    // checkout off its tip, at the path and branch the fork-mode close really measures, and owns
    // nothing of the lab's tree.
    const rig = await makeWorktreeRig('sw-file-split-fork-', {
      mainRoot: lab.root,
      checkout: join(lab.root, '.superworker', 'worktrees', short),
      branch: `sw/${short}`,
      standing: true,
    });
    return rig.worktree;
  }

  /** One more held node on the same line, for a second close in one lab. */
  async function holdAnother(lab: PluginLab): Promise<string> {
    const nodeId = (await lab.superworker.ledger.dag.add({ title: 'held node' })).id;
    await lab.superworker.ledger.cycles.hold('c1', nodeId);
    putSignal(lab.root, 'c1', nodeId);
    return nodeId;
  }

  /** Lay a baseline file down as a tracked commit in one tree, then grow it there and leave the growth uncommitted. */
  async function growUncommitted(tree: string, rel: string, baseline: number, grown: number): Promise<void> {
    writeProjectFile(tree, rel, bigLines(baseline));
    await git(tree, 'add', rel);
    await git(tree, 'commit', '-m', `baseline ${rel}`, '--no-gpg-sign');
    writeProjectFile(tree, rel, bigLines(grown));
  }

  /** Track and commit already-written files by their exact paths: the record tree never enters a fixture commit. */
  async function commitFiles(tree: string, rels: readonly string[], message: string): Promise<void> {
    for (const rel of rels) await git(tree, 'add', rel);
    await git(tree, 'commit', '-m', message, '--no-gpg-sign');
  }

  /** Pin a file's mtime: the only "this file changed" fact a project with no repository has. */
  function setMtime(tree: string, rel: string, iso: string): void {
    const when = new Date(iso);
    utimesSync(join(tree, ...rel.split('/')), when, when);
  }

  // The real-git scenes spawn git processes and walk big trees: wall time is a function of
  // machine load, not behavior, and under a fully loaded slow run it brushes the default 5s
  // budget. Each real-git scene below carries its own 20s budget.
  it('only what this close changed is scanned: a big file the node never touched never triggers', { timeout: 20_000 }, async () => {
    const { lab, nodeId } = await gitScene('sw-file-split-slow-');
    try {
      writeProjectFile(lab.root, 'src/untouched.ts', bigLines(1600));
      writeProjectFile(lab.root, 'src/grown.ts', bigLines(1000));
      await commitFiles(lab.root, ['src/untouched.ts', 'src/grown.ts'], 'baseline');
      const worktree = await forkWorktree(lab, nodeId);
      writeProjectFile(worktree, 'src/grown.ts', bigLines(1650)); // the node's uncommitted growth
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/grown.ts (1650 lines)');
      const record = await lab.superworker.ledger.dag.get(rows[0]!.id);
      expect(record!.inserted_by).toBe(IDENTITY);
    } finally {
      lab.cleanup();
    }
  });

  it('excluded directories and data suffixes are out even when changed and over the line', { timeout: 20_000 }, async () => {
    const { lab, nodeId } = await gitScene('sw-file-split-slow-');
    try {
      const rels = ['node_modules/pkg/big.js', 'docs/big.md', 'data/big.json', 'dist/big.ts'];
      for (const rel of rels) writeProjectFile(lab.root, rel, bigLines(1600));
      await commitFiles(lab.root, rels, 'baseline');
      const worktree = await forkWorktree(lab, nodeId);
      for (const rel of rels) writeProjectFile(worktree, rel, bigLines(1800)); // changed, big, none of them source
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the factory line is 1500 at a real close: one line short waits, exactly the line triggers', async () => {
    // One lab, two closes: the boundary's two sides are each proven alone — nothing else is in the
    // diff to outrank or hide the file under judgement.
    const scene = await plainScene('sw-file-split-slow-');
    try {
      writeProjectFile(scene.lab.root, 'src/edge.ts', bigLines(1499));
      await closer(scene.lab).close({ cycle: 'c1', node: scene.nodeId });
      expect(await insertedRows(scene.lab)).toHaveLength(0);
      const second = await holdAnother(scene.lab);
      writeProjectFile(scene.lab.root, 'src/edge.ts', bigLines(1500));
      await closer(scene.lab).close({ cycle: 'c1', node: second });
      const rows = await insertedRows(scene.lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/edge.ts (1500 lines)');
    } finally {
      scene.lab.cleanup();
    }
  });

  it('the line the chain states wins over the factory: 1500 configured up, a 1600-line file waits', async () => {
    const { lab, nodeId } = await plainScene('sw-file-split-slow-', { config: { split_line_threshold: 2000 } });
    try {
      writeProjectFile(lab.root, 'src/big.ts', bigLines(1600));
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('many files over the line at once: exactly one node, for the heaviest', async () => {
    const { lab, nodeId } = await plainScene('sw-file-split-slow-');
    try {
      writeProjectFile(lab.root, 'src/heavy.ts', bigLines(2100));
      writeProjectFile(lab.root, 'src/mid.ts', bigLines(1800));
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/heavy.ts (2100 lines)');
    } finally {
      lab.cleanup();
    }
  });

  it('one live split evaluation per cycle: an open sw-split node colored in this line means this close waits', { timeout: 20_000 }, async () => {
    const { lab, nodeId } = await gitScene('sw-file-split-slow-');
    try {
      const open = (await lab.superworker.ledger.dag.add({ title: 'open split', inserted_by: IDENTITY })).id;
      stageCycle(lab.root, 'c1', [nodeId], { since: SINCE, nodes: [nodeId, open] });
      const worktree = await forkWorktree(lab, nodeId);
      await growUncommitted(worktree, 'src/big.ts', 1500, 1650);
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
      const stillOpen = (await lab.superworker.ledger.dag.list()).find((row) => row.title === 'open split');
      expect(stillOpen!.status).toBe('todo');
    } finally {
      lab.cleanup();
    }
  });

  it('the veto memory at the real close: short of the ratio it stays quiet, past it the file re-triggers', async () => {
    // Both files carry a 1600 snapshot (it takes 1840 to clear); one lab, two closes, each side
    // proven alone — a blocked file is never judged in the same close as a cleared one, so the
    // per-close cap cannot hide one behind the other.
    const scene = await plainScene('sw-file-split-slow-');
    try {
      writeProjectFile(scene.lab.root, 'src/quiet.ts', bigLines(1550));
      writeProjectFile(scene.lab.root, 'src/regrown.ts', bigLines(1550));
      setMtime(scene.lab.root, 'src/quiet.ts', '2019-01-01T00:00:00Z');
      setMtime(scene.lab.root, 'src/regrown.ts', '2019-01-01T00:00:00Z');
      const memoryDir = dirname(join(scene.lab.root, '.superworker', 'file-split', 'veto.json'));
      mkdirSync(memoryDir, { recursive: true });
      writeFileSync(
        join(memoryDir, 'veto.json'),
        JSON.stringify({
          version: 1,
          vetoed: {
            'src/quiet.ts': { lines: 1600, at: '2020-01-01T00:00:00Z', node: 'seed' },
            'src/regrown.ts': { lines: 1600, at: '2020-01-01T00:00:00Z', node: 'seed' },
          },
        }),
        'utf8',
      );
      // First close: only the quiet file was written, to 1650 — well short of the mark, nothing inserts.
      writeProjectFile(scene.lab.root, 'src/quiet.ts', bigLines(1650));
      await closer(scene.lab).close({ cycle: 'c1', node: scene.nodeId });
      expect(await insertedRows(scene.lab)).toEqual([]);
      // Second close: the other file grew past the mark and re-triggers; the quiet one stays quiet.
      const second = await holdAnother(scene.lab);
      writeProjectFile(scene.lab.root, 'src/regrown.ts', bigLines(1900));
      await closer(scene.lab).close({ cycle: 'c1', node: second });
      const rows = await insertedRows(scene.lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/regrown.ts (1900 lines)');
    } finally {
      scene.lab.cleanup();
    }
  });

  it('the whole loop closes: the inserted node names its target, and its own veto exit writes the snapshot', async () => {
    const { lab, nodeId } = await plainScene('sw-file-split-slow-');
    try {
      writeProjectFile(lab.root, 'src/big.ts', bigLines(1650));
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      const splitId = rows[0]!.id;
      const specText = readFileSync(join(lab.root, '.superworker', 'nodes', splitId, 'spec.md'), 'utf8');
      expect(specText).toContain('- target: src/big.ts');
      expect(specText).toContain('`method: sw-split`');
      // The veto exit closes delivered: the spec teaches the completed verdict and names both
      // regrow doors, with no shelved-stop ceremony around it.
      expect(specText).toContain('Report `completed`');
      expect(specText).toContain('300 lines or by 30%');
      expect(specText).not.toContain('`dag revive');
      // The split node's own close, verdict "cohesive, do not split": the memory takes the snapshot.
      putSignal(lab.root, 'c1', splitId);
      await closer(lab).close({ cycle: 'c1', node: splitId });
      expect(memoryOnDisk(lab.root)).toEqual({ 'src/big.ts': { lines: 1650 } });
    } finally {
      lab.cleanup();
    }
  });

  it('a freshly created file the worker never staged counts too: an untracked text source triggers', { timeout: 20_000 }, async () => {
    const { lab, nodeId } = await gitScene('sw-file-split-slow-');
    try {
      const worktree = await forkWorktree(lab, nodeId);
      // Created in the node's own worktree and never `git add`-ed: only the untracked listing sees it.
      writeProjectFile(worktree, 'src/fresh.ts', bigLines(1700));
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/fresh.ts (1700 lines)');
    } finally {
      lab.cleanup();
    }
  });

  it("a close with no worktree over a repository hands back nothing: the main tree is nobody's tree", { timeout: 20_000 }, async () => {
    // A fork-mode session that lost its worktree before the close, or one that never forked: the
    // root carries another cycle's commits and bytes, so whose work they are cannot be answered.
    // The patrol measures nothing rather than blame this close for them.
    const { lab, nodeId } = await gitScene('sw-file-split-slow-');
    try {
      writeProjectFile(lab.root, 'src/old.ts', bigLines(1600));
      await commitFiles(lab.root, ['src/old.ts'], 'baseline');
      writeProjectFile(lab.root, 'src/old.ts', bigLines(1700));
      await commitFiles(lab.root, ['src/old.ts'], 'node work, committed before the close');
      writeProjectFile(lab.root, 'src/dirty.ts', bigLines(1750)); // uncommitted bytes in the root are nobody's either
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      expect(await insertedRows(lab)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a worker that committed inside its own worktree before the close is still seen: the merge-base answers', { timeout: 20_000 }, async () => {
    const { lab, nodeId } = await gitScene('sw-file-split-slow-');
    try {
      writeProjectFile(lab.root, 'src/big.ts', bigLines(50));
      await commitFiles(lab.root, ['src/big.ts'], 'baseline');
      const worktree = await forkWorktree(lab, nodeId);
      writeProjectFile(worktree, 'src/big.ts', bigLines(1700));
      await commitFiles(worktree, ['src/big.ts'], 'node work, committed');
      // The root stays clean: the only evidence is the worktree branch's commit over the merge-base.
      await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/big.ts (1700 lines)');
    } finally {
      lab.cleanup();
    }
  });

  it("a project with no repository answers the working tree's clock: files written after the claim are the changes", async () => {
    // Without a repository there is no history and no second tree: the file's own mtime is the fact
    // that stays this node's. A file left untouched since before the claim is somebody else's work.
    const { lab, nodeId } = await plainScene('sw-file-split-slow-');
    try {
      writeProjectFile(lab.root, 'src/old.ts', bigLines(1700));
      setMtime(lab.root, 'src/old.ts', '2019-01-01T00:00:00Z'); // written before the claim
      writeProjectFile(lab.root, 'src/fresh.ts', bigLines(1700));
      const returned = await closer(lab).close({ cycle: 'c1', node: nodeId });
      const rows = await insertedRows(lab);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.title).toBe('Split: src/fresh.ts (1700 lines)');
      expect(warningsOf(returned as object)).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });
});

/**
 * The two language packs' slice tools: one logic in two self-contained files. The packs' design
 * keeps them unable to import each other, so nothing in the code pins the two together — this
 * pairing does. Every line must match once the message words are stripped (the contents of `'…'` /
 * `"…"` literals, and every plain-text segment of a template literal, leaving only its `${…}`
 * expressions): a change to the logic, the structure or an interpolation of either pack turns the
 * pairing red, while the words a reader of one language sees stay each pack's own.
 */

const SLICE_EN = fileURLToPath(new URL('../plugins/file-split/skills/en/sw-split/tools/slice.mjs', import.meta.url));
const SLICE_ZH = fileURLToPath(new URL('../plugins/file-split/skills/zh/sw-split/tools/slice.mjs', import.meta.url));

/** One line with the message words stripped: quoted literals empty, a template keeping only its `${…}` expressions — the words a reader of that language sees go, the code and the values it spells stay. */
function strippedOfMessageWords(line: string): string {
  return line
    .replace(/`(?:[^`\\]|\\[\s\S])*`/g, (literal) => (literal.match(/\$\{[^}]*\}/g) ?? []).join(''))
    .replace(/'(?:[^'\\]|\\[\s\S])*'/g, "''")
    .replace(/"(?:[^"\\]|\\[\s\S])*"/g, '""');
}

describe('the two language packs slice tool: one logic in two self-contained files', () => {
  it('en and zh match line for line once the message words are stripped', () => {
    const en = readFileSync(SLICE_EN, 'utf8').split(/\r?\n/);
    const zh = readFileSync(SLICE_ZH, 'utf8').split(/\r?\n/);
    expect(zh).toHaveLength(en.length);
    for (const [index, enLine] of en.entries()) {
      expect(strippedOfMessageWords(zh[index]!), `line ${index + 1} of zh/sw-split/tools/slice.mjs`)
        .toBe(strippedOfMessageWords(enLine));
    }
  });

  it('the pairing is not vacuous: both files carry lines that survive the strip', () => {
    // The pin above is only as good as the shape it compares: if a strip regex ate whole lines, two
    // drifted files could pass by both reducing to nothing. The files' code must survive it.
    const en = readFileSync(SLICE_EN, 'utf8').split(/\r?\n/).map(strippedOfMessageWords);
    const zh = readFileSync(SLICE_ZH, 'utf8').split(/\r?\n/).map(strippedOfMessageWords);
    expect(en.filter((line) => line.trim() !== '').length).toBeGreaterThan(50);
    expect(zh.filter((line) => line.trim() !== '').length).toBeGreaterThan(50);
  });
});
