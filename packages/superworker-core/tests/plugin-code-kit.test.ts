import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { knobSpecs, type KnobSpec } from '../src/config';
import { open } from '../src/open';
import { guidesOf, loadPlugins, resolveGuidePath, usable } from '../src/plugins/registry';

/**
 * The shipped `code` kit plugin: three knobs (`code` / `test_tier` / `doc_sync`), each taking the
 * whole chain, with the factory values on (on / full / on). `test_tier` moved here from the engine's
 * own table, so the builtin list no longer knows it and only a workspace that carries the kit does.
 * The kit occupies no timing and claims no command: its declaration alone is the product.
 */

const SHIPPED = fileURLToPath(new URL('../plugins', import.meta.url));

let roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A temp project with the shipped set installed by copy (the shape a real workspace carries). Init reads the machine layer from the walled home, so the preset it lands is the factory one. */
async function kitProject(): Promise<ReturnType<typeof open> & { root: string; home: string }> {
  const root = mkdtempSync(join(tmpdir(), 'superworker-code-kit-'));
  roots.push(root);
  const home = join(root, '_home');
  await open(root).ledger.init({ homeDir: home });
  for (const name of ['code']) {
    cpSync(join(SHIPPED, name), join(root, 'plugins', name), { recursive: true });
  }
  const superworker = open(root, { homeDir: home });
  return Object.assign(superworker, { root, home });
}

describe('the shipped code kit plugin', () => {
  it('the declaration is usable, occupies no timing, and hangs its switch on the code knob', async () => {
    const scan = await loadPlugins(SHIPPED);
    const kit = scan.folders.find((folder) => folder.name === 'code')!;
    expect(usable(kit)).toBe(true);
    const decl = kit.decl as Record<string, unknown>;
    expect(decl.timing).toBeUndefined();
    expect(decl.action).toBeUndefined();
    expect(decl.commands).toBeUndefined();
    expect(decl.enable_knob).toBe('code');
    expect(Object.keys(decl.knobs as Record<string, unknown>).sort()).toEqual(['code', 'doc_sync', 'test_tier']);
  });

  it('the three knobs read off the chain with their factory values, from the kit declaration and not the builtin table', async () => {
    const superworker = await kitProject();
    // `code` reads from the project layer: the starter preset init lands states it explicitly (the
    // same value the kit declares as its factory), so the project is decoupled from the default.
    expect(await superworker.config.get('code')).toEqual({ value: 'off', source: 'project' });
    expect(await superworker.config.get('test_tier')).toEqual({ value: 'full', source: 'builtin' });
    expect(await superworker.config.get('doc_sync')).toEqual({ value: 'on', source: 'builtin' });
    // The engine's own table alone no longer carries test_tier: without the kit installed the name
    // is not configurable (that is what "migrated" means — one home, not two).
    const bare = knobSpecs();
    expect(Object.hasOwn(bare, 'test_tier')).toBe(false);
    expect(Object.hasOwn(bare, 'code')).toBe(false);
    expect(Object.hasOwn(bare, 'doc_sync')).toBe(false);
  });

  it('each kit knob takes the whole chain: node → cycle → project → global', async () => {
    const superworker = await kitProject();
    const specs: Record<string, KnobSpec> = knobSpecs(
      Object.fromEntries(
        (await loadPlugins(join(superworker.root, 'plugins'))).folders
          .filter((folder) => folder.name === 'code')
          .flatMap((folder) => Object.entries((folder.decl as { knobs: Record<string, KnobSpec> }).knobs)),
      ),
    );
    for (const name of ['code', 'test_tier', 'doc_sync']) {
      expect(specs[name]!.layers, name).toEqual(['node', 'cycle', 'project', 'global']);
    }
    // The wide vocabulary answers them, and the narrow layers do too: a project write, a line write
    // and a node write all land and read back with their source stamp.
    await superworker.ledger.cycles.create({ id: 'c1' });
    const node = (await superworker.ledger.dag.add({ title: 'a node' })).id;
    await superworker.config.set('test_tier', 'minimal', { project: true });
    await superworker.config.set('test_tier', 'full', { cycle: 'c1' });
    await superworker.config.set('doc_sync', 'off', { node });
    expect(await superworker.config.get('test_tier', { cycle: 'c1' })).toEqual({ value: 'full', source: 'cycle' });
    expect(await superworker.config.get('test_tier')).toEqual({ value: 'minimal', source: 'project' });
    expect(await superworker.config.get('doc_sync', { node })).toEqual({ value: 'off', source: 'node' });
    // The project layer file carries the write, so the answer travels with the project.
    expect(await superworker.config.get('test_tier', { global: true })).toEqual({ value: 'full', source: 'builtin' });
  });

  it('the kit carries its own docs as declared guides, and so does the pipeline plugin', async () => {
    const scan = await loadPlugins(SHIPPED);
    const kit = scan.folders.find((folder) => folder.name === 'code')!;
    const guides = guidesOf(kit);
    expect(guides.map((guide) => guide.key).sort()).toEqual(['code-kit', 'doc-sync']);
    for (const guide of guides) {
      // The shipped tree carries both languages; no wanted language resolves the fallback order.
      const resolved = resolveGuidePath(kit.folder, guide.path);
      expect(resolved, guide.key).toBeDefined();
      expect(resolved!.includes(join('docs', 'zh')), guide.key).toBe(true);
    }
    const pipeline = scan.folders.find((folder) => folder.name === 'pipeline')!;
    const pipelineGuides = guidesOf(pipeline);
    expect(pipelineGuides.map((guide) => guide.key).sort()).toEqual(['review-fix', 'worktree']);
    expect(pipelineGuides.map((guide) => guide.whenKnob).sort()).toEqual(['node_review_rounds', 'worktree_mode']);
    for (const guide of pipelineGuides) {
      expect(resolveGuidePath(pipeline.folder, guide.path), guide.key).toBeDefined();
    }
  });

  it('test_tier keeps its vocabulary and the switches keep on/off: the kinds are the settings chain kinds', async () => {
    const superworker = await kitProject();
    await expect(superworker.config.set('test_tier', 'quick', { project: true })).rejects.toThrow(
      'test_tier wants one of ["full","minimal"]',
    );
    await expect(superworker.config.set('code', 'maybe', { project: true })).rejects.toThrow(
      'code wants on or off',
    );
    await superworker.config.set('code', 'off', { project: true });
    expect(await superworker.config.get('code')).toEqual({ value: 'off', source: 'project' });
  });
});
