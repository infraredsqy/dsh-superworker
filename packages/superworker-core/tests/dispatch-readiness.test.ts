import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SimulatedExecutor } from '../src/executor';
import { messageOf } from '../src/fs-helpers';
import { warningsOf } from '../src/conductor';
import { open, type Superworker } from '../src/open';
import { launchPromptPath, recordPaths } from '../src/paths';
import { promptTextOf } from '../src/planner';
import { answer } from '../src/words/router';
import type { HostModelsReading } from '../src/hosts/types';
import { putSignal, stageTicketedLine } from './helpers/plugin-lab';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * The rehearsal (`dispatchPreview`) judges a cell exactly the way the real dispatch does: the same
 * started-claim read (`already_open`), the same read-only eligibility the preparation enforces (the
 * plan must hand the node back as a dispatch), the same route resolution. A cell whose handoff
 * ticket is already in — or whose session is already out — is never rehearsed as one about to
 * start: `ready` says whether the dispatch would run at all, and `material` only says whether the
 * prompt would have to land. The final route (a call-time override folded in) is judged where a
 * catalog is wired: an unlisted route or a contradicted effort is a WARNING line, never a silent
 * pass and never a refusal this side invents.
 */

interface Scene {
  readonly root: string;
  readonly home: string;
  readonly sw: Superworker;
  readonly sim: SimulatedExecutor;
  readonly node: string;
  readonly cleanup: () => void;
}

const scenes: Scene[] = [];
let pristine: PristineRig;
let stagedNodeId: string;

beforeAll(async () => {
  pristine = await makePristineRig('sw-readiness-pristine-', {
    build: async (_root, sw) => {
      const { ids } = await stageTicketedLine({ superworker: sw }, { cycle: 'c1', claim: 'held' });
      stagedNodeId = ids[0]!;
    },
  });
});

afterEach(() => {
  for (const scene of scenes.splice(0)) scene.cleanup();
});

afterAll(() => {
  pristine.cleanup();
});

function makeScene(prefix: string): Scene {
  const root = pristine.fresh(prefix);
  const home = join(root, '_home');
  mkdirSync(home, { recursive: true });
  const sw = open(root);
  const sim = new SimulatedExecutor();
  const scene: Scene = {
    root,
    home,
    sw,
    sim,
    node: stagedNodeId,
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
  };
  scenes.push(scene);
  return scene;
}

/** The driving handle the scene's conductor answers through (executor + walled home). */
function driving(scene: Scene, catalog?: (host: string) => Promise<HostModelsReading | null>): Superworker {
  return open(scene.root, {
    homeDir: scene.home,
    executor: scene.sim,
    drivingHost: 'dsh',
    ...(catalog === undefined ? {} : { modelsCatalog: catalog }),
  });
}

describe('the rehearsal and the real dispatch read one eligibility', () => {
  it('a handed-in cell answers the same refusal to the plan, the rehearsal, and the real dispatch', async () => {
    const scene = makeScene('sw-readiness-ticket-');
    putSignal(scene.root, 'c1', scene.node); // completed verdict on disk, close not run yet
    const sw = driving(scene);
    // The plan waits for the settle — the same reading the preparation enforces.
    const plan = await sw.conductor.next({ cycle: 'c1' });
    expect(plan.action).toBe('wait');

    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node });
    expect(preview.ready).toBe(false);
    expect(preview.material).toBe('to_land'); // preparable is not dispatchable
    expect(preview.blocked).toHaveLength(1);
    expect(preview.blocked[0]).toContain('only accepts a dispatch plan');

    const refusal = await sw.conductor
      .dispatch({ cycle: 'c1', node: scene.node })
      .then(() => '', messageOf);
    expect(preview.blocked[0]).toBe(refusal);
    await expect(sw.conductor.prepare({ cycle: 'c1' })).rejects.toThrow(/only accepts a dispatch plan/);

    // Not one byte of material landed for the refused cell.
    expect(existsSync(launchPromptPath(recordPaths(scene.root), 'c1', scene.node))).toBe(false);
  });

  it('a landed prompt reads as the dispatchable cell it is: the rehearsal agrees with the real dispatch', async () => {
    const scene = makeScene('sw-readiness-landed-prompt-');
    putSignal(scene.root, 'c1', scene.node); // a stale ticket an earlier run left behind
    const promptPath = launchPromptPath(recordPaths(scene.root), 'c1', scene.node);
    mkdirSync(dirname(promptPath), { recursive: true });
    writeFileSync(promptPath, promptTextOf(scene.node), 'utf8');
    const sw = driving(scene);

    // The material gate is the pair of disk facts: prompt on disk, no started claim. The rehearsal
    // reads the same pair — no plan refusal is invented for a cell the real dispatch would open.
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node });
    expect(preview.ready).toBe(true);
    expect(preview.blocked).toEqual([]);
    expect(preview.material).toBe('on_disk');
    const opened = await sw.conductor.dispatch({ cycle: 'c1', node: scene.node });
    expect(opened.action).toBe('opened');
  });

  it('a started cell rehearses to the already-open the real call answers', async () => {
    const scene = makeScene('sw-readiness-started-');
    const sw = driving(scene);
    const receipt = await sw.conductor.dispatch({ cycle: 'c1', node: scene.node });
    expect(receipt.action).toBe('opened');

    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node });
    expect(preview.ready).toBe(false);
    expect(preview.blocked[0]).toContain('already_open');
    const again = await sw.conductor.dispatch({ cycle: 'c1', node: scene.node });
    expect(again.action).toBe('already_open');
  });

  it('a fresh cell reads ready, and the words layer keeps saying it would open', async () => {
    const scene = makeScene('sw-readiness-fresh-');
    const sw = driving(scene);
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node });
    expect(preview.ready).toBe(true);
    expect(preview.blocked).toEqual([]);
    expect(preview.material).toBe('to_land');

    const dry = await answer(['dispatch', 'c1', '--dry-run'], {
      root: scene.root,
      homeDir: scene.home,
      drivingHost: 'dsh',
    });
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain('would open');
    expect(dry.stdout).not.toContain('would NOT open');
  });

  it('the dry-run word refuses a cell the plan refuses, naming the block', async () => {
    const scene = makeScene('sw-readiness-dry-word-');
    putSignal(scene.root, 'c1', scene.node);
    const dry = await answer(['dispatch', 'c1', '--dry-run'], {
      root: scene.root,
      homeDir: scene.home,
      drivingHost: 'dsh',
    });
    expect(dry.code).toBe(2);
    expect(dry.stdout).toContain('would NOT open');
    expect(dry.stdout).toContain('blocked');
    expect(dry.stdout).toContain('only accepts a dispatch plan');
    expect(existsSync(launchPromptPath(recordPaths(scene.root), 'c1', scene.node))).toBe(false);
  });
});

describe('the final route is judged where a catalog is wired', () => {
  const catalog: HostModelsReading = {
    host: 'dsh',
    supported: true,
    defaultModel: null,
    models: [{ id: 'known/model', label: 'Known', efforts: ['minimal', 'high'] }],
    complete: true,
    modelFormat: null,
    requireExplicitModel: false,
  };

  it('a call-time override naming an unlisted route is warned, not waved through', async () => {
    const scene = makeScene('sw-readiness-override-');
    const sw = driving(scene, async () => catalog);
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'vendor-x/odd-model' });
    expect(preview.ready).toBe(true); // a warning is not a block
    expect(preview.blocked).toEqual([]);
    expect(preview.warnings.join('\n')).toContain('vendor-x/odd-model');
    expect(preview.warnings.join('\n')).toContain('does not list');

    // The real dispatch rides the same warning on its receipt (read with `warningsOf`, the frozen
    // surface's warning channel), and still opens.
    const receipt = await sw.conductor.dispatch({ cycle: 'c1', node: scene.node, model: 'vendor-x/odd-model' });
    expect(receipt.action).toBe('opened');
    expect(warningsOf(receipt).join('\n')).toContain('vendor-x/odd-model');
    expect(scene.sim.dispatched.at(-1)!.model).toBe('vendor-x/odd-model');
  });

  it('a listed route with a listed effort is silent; a contradicted effort is warned', async () => {
    const scene = makeScene('sw-readiness-effort-');
    const sw = driving(scene, async () => catalog);
    const clean = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'known/model', effort: 'minimal' });
    expect(clean.warnings).toEqual([]);
    const warned = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'known/model', effort: 'deep' });
    expect(warned.warnings.join('\n')).toContain('deep');
    expect(warned.warnings.join('\n')).toContain('minimal');
  });

  it('a prefixed route never borrows a same-named entry under another provider', async () => {
    const scene = makeScene('sw-readiness-prefix-');
    const sw = driving(scene, async () => ({
      ...catalog,
      models: [
        { id: 'ag/claude-x', label: 'AG Claude', efforts: ['high'] },
        { id: 'codex/claude-x', label: 'Codex Claude', efforts: ['low'] },
      ],
    }));
    // `codex/claude-x` with `high`: only its own entry (`low`) may judge — the ag entry's `high`
    // must not silence the warning.
    const borrowed = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'codex/claude-x', effort: 'high' });
    expect(borrowed.warnings.join('\n')).toContain('low');
    const own = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'ag/claude-x', effort: 'high' });
    expect(own.warnings).toEqual([]);
  });

  it('a truncated or degraded reading judges no route unknown', async () => {
    const scene = makeScene('sw-readiness-lenient-');
    const truncated = driving(scene, async () => ({ ...catalog, complete: false, models: [] }));
    const page = await truncated.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'vendor-y/unlisted' });
    expect(page.warnings).toEqual([]);
    const degraded = driving(scene, async () => ({ ...catalog, supported: false, models: [] }));
    const health = await degraded.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'vendor-y/unlisted' });
    expect(health.warnings).toEqual([]);
  });

  it('no catalog wired: the route rides unjudged, as before', async () => {
    const scene = makeScene('sw-readiness-no-catalog-');
    const sw = driving(scene);
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node: scene.node, model: 'vendor-x/odd-model' });
    expect(preview.warnings).toEqual([]);
    expect(preview.ready).toBe(true);
  });
});
