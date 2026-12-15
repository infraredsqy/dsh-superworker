/**
 * The `routes` kind and the per-host model setting: a route is a word only the host that serves it
 * can read, so a value naming one is keyed by the host that owns it, and a host a map does not name
 * opens on its own default. These cases pin the kind's own gate, the two sides of a write, and the
 * reading that keeps an older one-word file loadable without handing one harness another's word.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_KNOBS,
  acceptedLayers,
  parseKnobValue,
  routeForHostOf,
} from '../../src/config';
import { open } from '../../src/open';
import { modelChecks } from '../../src/doctor';
import { answer } from '../../src/words/router';
import { cleanup, makeProject, seedCycle } from './helpers';

describe('the routes kind', () => {
  it('takes a map of host name to that host\'s own route, and refuses every other shape', () => {
    const spec = BUILTIN_KNOBS['model']!;
    expect(spec.kind).toBe('routes');
    // A map whose every key is a host and every value a route.
    expect(parseKnobValue(spec, { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' })).toEqual({
      dsh: 'zhipu/glm-5.3-flash',
      antigravity: 'hydrogen',
    });
    // Nothing here judges what a route looks like: `provider/model` and a bare alias are both words
    // only their own host can resolve, which is the fact the kind exists to keep.
    expect(parseKnobValue(spec, { antigravity: 'flash_lite' })).toEqual({ antigravity: 'flash_lite' });
    expect(parseKnobValue(spec, { zcode: 'deepseek flash' })).toEqual({ zcode: 'deepseek flash' });
    // No shape at all.
    expect(parseKnobValue(spec, {})).toBeNull();
    expect(parseKnobValue(spec, [])).toBeNull();
    expect(parseKnobValue(spec, 7)).toBeNull();
    expect(parseKnobValue(spec, true)).toBeNull();
    expect(parseKnobValue(spec, { dsh: '' })).toBeNull();
    expect(parseKnobValue(spec, { dsh: 42 })).toBeNull();
    expect(parseKnobValue(spec, { '': 'route' })).toBeNull();
  });

  it('keeps a legacy one-word route readable, so an older file never stops loading', () => {
    const spec = BUILTIN_KNOBS['model']!;
    expect(parseKnobValue(spec, 'legacy/one-word')).toBe('legacy/one-word');
    expect(parseKnobValue(spec, '   ')).toBeNull();
  });

  it('resolves a route only for the host that owns it', () => {
    const map = { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' };
    expect(routeForHostOf(map, 'dsh', 'dsh')).toBe('zhipu/glm-5.3-flash');
    expect(routeForHostOf(map, 'antigravity', 'dsh')).toBe('hydrogen');
    // A host the map never names opens on its own default: the designed answer, not a gap.
    expect(routeForHostOf(map, 'zcode', 'dsh')).toBeUndefined();
    // No host named at all: nobody's route.
    expect(routeForHostOf(map, undefined, 'dsh')).toBeUndefined();
    expect(routeForHostOf(null, 'dsh', 'dsh')).toBeUndefined();
    // The legacy word belongs to the host reading the record, and to no other.
    expect(routeForHostOf('legacy/one-word', 'dsh', 'dsh')).toBe('legacy/one-word');
    expect(routeForHostOf('legacy/one-word', 'antigravity', 'dsh')).toBeUndefined();
    // And with no reading host stated, a legacy word resolves for nobody rather than for everybody.
    expect(routeForHostOf('legacy/one-word', 'dsh', undefined)).toBeUndefined();
  });
});

describe('the model setting takes the layers its two jobs need', () => {
  it('model keeps node / cycle / project; host takes node / cycle and never the project file', () => {
    // A route map is the one setting that must be able to answer for several hosts at once, so it
    // takes the wide layer a project file is — that is where "this project's own routes" live.
    expect(acceptedLayers(BUILTIN_KNOBS['model']!)).toEqual(['node', 'cycle', 'project']);
    // A host choice is this machine's and this person's: the project file travels into machines that
    // may not run that harness, so a project-layer host would be a decision made for somebody else.
    expect(acceptedLayers(BUILTIN_KNOBS['host']!)).toEqual(['node', 'cycle']);
  });

  it('refuses a project-layer host at the settings door, naming the layers it does take', async () => {
    const { root, config } = await makeProject();
    try {
      await expect(config.set('host', 'antigravity', { project: true })).rejects.toThrow('does not take the project layer');
      // The two narrow layers are the ones that do take it.
      seedCycle(root, 'c1');
      await config.set('host', 'antigravity', { cycle: 'c1' });
      expect(await config.get('host', { cycle: 'c1' })).toEqual({ value: 'antigravity', source: 'cycle' });
    } finally {
      cleanup(root);
    }
  });
});

describe('`config set model` speaks one host at a time', () => {
  it('states one host\'s entry, keeps the others, and defaults to the harness running the command', async () => {
    const { root } = await makeProject();
    try {
      seedCycle(root, 'c1');
      // The named host wins, and the second write keeps what the first one stated.
      const first = await answer(['config', 'set', 'model', 'zhipu/glm-5.3-flash', '--host', 'dsh', '--cycle', 'c1'], {
        root,
        drivingHost: 'dsh',
      });
      expect(first.code).toBe(0);
      expect(first.stdout).toContain('model[dsh] =');
      const second = await answer(['config', 'set', 'model', 'hydrogen', '--host', 'antigravity', '--cycle', 'c1'], {
        root,
        drivingHost: 'dsh',
      });
      expect(second.code).toBe(0);
      const held = (await open(root).config.get('model', { cycle: 'c1' })).value;
      expect(held).toEqual({ dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' });

      // No `--host`: the harness running the command is the host being spoken for.
      await answer(['config', 'set', 'model', 'zai/glm-5.4', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
      expect((await open(root).config.get('model', { cycle: 'c1' })).value).toEqual({
        dsh: 'zai/glm-5.4',
        antigravity: 'hydrogen',
      });
    } finally {
      cleanup(root);
    }
  });

  it('refuses a route with no host to belong to', async () => {
    const { root } = await makeProject();
    try {
      seedCycle(root, 'c1');
      const res = await answer(['config', 'set', 'model', 'zhipu/glm-5.3-flash', '--cycle', 'c1'], { root });
      expect(res.code).not.toBe(0);
      expect(res.stderr).toContain('--host');
    } finally {
      cleanup(root);
    }
  });

  it('answers `config get model --host` with that host\'s route alone', async () => {
    const { root } = await makeProject();
    try {
      seedCycle(root, 'c1');
      await open(root).config.set('model', { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' }, { cycle: 'c1' });
      const dsh = await answer(['config', 'get', 'model', '--host', 'dsh', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
      expect(dsh.stdout.trim()).toBe('zhipu/glm-5.3-flash');
      const ag = await answer(['config', 'get', 'model', '--host', 'antigravity', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
      expect(ag.stdout.trim()).toBe('hydrogen');
      // A host the map never names: the dash the tool prints for "nobody said anything".
      const other = await answer(['config', 'get', 'model', '--host', 'zcode', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
      expect(other.stdout.trim()).toBe('-');
      // Without `--host` the map is printed whole, because a route in the abstract names no owner. It
      // prints as JSON so a reader (and this panel) gets the structure back rather than a flattened line.
      const whole = await answer(['config', 'get', 'model', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
      expect(JSON.parse(whole.stdout.trim())).toEqual({
        dsh: 'zhipu/glm-5.3-flash',
        antigravity: 'hydrogen',
      });
    } finally {
      cleanup(root);
    }
  });
});

describe('the doctor names the two model shapes', () => {
  /** Lay a project with one held node and a line, so `modelChecks` has cells to judge. */
  async function seeded(): Promise<{ root: string; node: string }> {
    const project = await makeProject();
    const superworker = open(project.root);
    const node = (await superworker.ledger.dag.add({ title: 'one node' })).id;
    await superworker.ledger.cycles.create({ id: 'c1', nodes: [node] });
    await superworker.ledger.cycles.hold('c1', node);
    return { root: project.root, node };
  }

  it('reports a legacy one-word route as a green hint, and a mismatched map as red', async () => {
    const { root, node } = await seeded();
    try {
      // A file from before the map shape: loadable, and green with the hint that moves it forward.
      writeFileSync(join(root, '.superworker', 'config.json'), JSON.stringify({ model: 'legacy/one-word' }, null, 2));
      const legacy = await modelChecks(root, { homeDir: join(root, '_home') });
      expect(legacy.filter((cell) => cell.name === 'model-legacy-string')).toHaveLength(1);
      expect(legacy.find((cell) => cell.name === 'model-legacy-string')!.ok).toBe(true);
      expect(legacy.find((cell) => cell.name === 'model-legacy-string')!.detail).toContain('--host');

      // A node routed to one harness, with the project's map naming a different one and nothing else:
      // the entry does no work, and that is the red cell.
      await open(root).config.set('host', 'antigravity', { node });
      await open(root).config.set('model', { dsh: 'zhipu/glm-5.3-flash' }, { project: true });
      const mismatch = await modelChecks(root, { homeDir: join(root, '_home') });
      const red = mismatch.find((cell) => cell.name === 'model-host-mismatch');
      expect(red).toBeDefined();
      expect(red!.ok).toBe(false);
      expect(red!.detail).toContain('antigravity');

      // The same map naming the host the cell really opens on: no red cell.
      await open(root).config.set('model', { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' }, { project: true });
      const matched = await modelChecks(root, { homeDir: join(root, '_home') });
      expect(matched.some((cell) => cell.name === 'model-host-mismatch')).toBe(false);
    } finally {
      cleanup(root);
    }
  });

  it('stays silent on a project that states no route at all', async () => {
    const { root } = await seeded();
    try {
      const cells = await modelChecks(root, { homeDir: join(root, '_home') });
      expect(cells).toEqual([]);
    } finally {
      cleanup(root);
    }
  });
});
