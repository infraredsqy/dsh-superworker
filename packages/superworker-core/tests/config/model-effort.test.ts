/**
 * The bound model selection: model and thinking effort are one entry per host, and the binding is
 * the rule the chain enforces. These cases pin the invariants the engine owns — the four-layer chain
 * with the global layer and its per-host merge, the legacy pure-string shapes still reading as "the
 * model at its default effort", the effort resetting when a model is restated without one (never
 * carried across a model change), the refusal of an effort without a model, and the plugin-specific
 * `*_model` knobs following the same rules. No case locks a snapshot: every reading is judged as a
 * value against the invariant it exists to keep.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_KNOBS, parseKnobValue, routeForHostOf, selectionForHostOf } from '../../src/config';
import type { KnobSpec } from '../../src/config';
import { open } from '../../src/open';
import { answer } from '../../src/words/router';
import { cleanupProjects, makeProject, seedCycle, seedHoldingCycles } from './helpers';
cleanupProjects();

const MODEL = BUILTIN_KNOBS['model']! as KnobSpec;

describe('the routes gate judges the bound entry shape', () => {
  it('takes the bound entry beside the bare route string, in one map or the other', () => {
    expect(parseKnobValue(MODEL, { dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' } })).toEqual({
      dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' },
    });
    // An entry without an effort is the model at its default — the shape every older reader takes.
    expect(parseKnobValue(MODEL, { dsh: { model: 'zhipu/glm-5.3-flash' } })).toEqual({
      dsh: { model: 'zhipu/glm-5.3-flash' },
    });
    // The two spellings live side by side in one map: each host's entry is its own statement.
    expect(parseKnobValue(MODEL, { dsh: 'zhipu/glm-5.3-flash', antigravity: { model: 'hydrogen', effort: 'low' } })).toEqual({
      dsh: 'zhipu/glm-5.3-flash',
      antigravity: { model: 'hydrogen', effort: 'low' },
    });
    // The effort is the host's own word: opaque here, any non-empty word taken.
    expect(parseKnobValue(MODEL, { dsh: { model: 'a/b', effort: 'thinking budget 32k' } })).toEqual({
      dsh: { model: 'a/b', effort: 'thinking budget 32k' },
    });
  });

  it('refuses an effort without its model, whole-cell, at the same gate the write side runs', () => {
    // The binding is the shape rule: an orphan effort has nothing to be bound to.
    expect(parseKnobValue(MODEL, { dsh: { effort: 'high' } })).toBeNull();
    expect(parseKnobValue(MODEL, { dsh: {} })).toBeNull();
    expect(parseKnobValue(MODEL, { dsh: { model: '' } })).toBeNull();
    expect(parseKnobValue(MODEL, { dsh: { model: 42 } })).toBeNull();
    expect(parseKnobValue(MODEL, { dsh: { model: 'a/b', effort: 42 } })).toBeNull();
    expect(parseKnobValue(MODEL, { dsh: { model: 'a/b', effort: '' } })).toBeNull();
    // One broken entry refuses the whole cell — the value that counts is then the next layer's.
    expect(parseKnobValue(MODEL, { dsh: 'a/b', antigravity: { effort: 'high' } })).toBeNull();
  });

  it('resolves the bound selection for the owning host, and the route alone for route-speaking callers', () => {
    const map = { dsh: { model: 'a/b', effort: 'high' }, antigravity: 'hydrogen' };
    expect(selectionForHostOf(map, 'dsh', 'dsh')).toEqual({ model: 'a/b', effort: 'high' });
    expect(selectionForHostOf(map, 'antigravity', 'dsh')).toEqual({ model: 'hydrogen' });
    // A host the map never names opens on its own default: no selection at all.
    expect(selectionForHostOf(map, 'zcode', 'dsh')).toBeUndefined();
    // The legacy bare word resolves for the driving host alone, as the model without an effort.
    expect(selectionForHostOf('legacy/one-word', 'dsh', 'dsh')).toEqual({ model: 'legacy/one-word' });
    expect(selectionForHostOf('legacy/one-word', 'antigravity', 'dsh')).toBeUndefined();
    // A hand-edited orphan effort reads as nothing stated — the lenient read side, never a crash.
    expect(selectionForHostOf({ dsh: { effort: 'high' } } as never, 'dsh', 'dsh')).toBeUndefined();
    // The route reading is the model half of the same answer.
    expect(routeForHostOf(map, 'dsh', 'dsh')).toBe('a/b');
  });
});

describe('the four-layer chain answers the bound selection host by host', () => {
  it('a global fallback holds until a narrower layer states the host, and per-host merge keeps the other host on the global entry', async () => {
    const { root, home, config } = await makeProject();
    seedCycle(root, 'c1');
    // The machine layer states one host's fallback; nothing else speaks yet.
    await config.set('model', { dsh: 'global/dsh-model' }, { global: true });
    expect(await config.get('model', { global: true })).toEqual({
      value: { dsh: 'global/dsh-model' },
      source: 'global',
      sources: { dsh: 'global' },
    });
    // The project layer states the *other* host with a bound effort: dsh stays on the global entry
    // — one host naming a selection is not a statement about the rest.
    await config.set('model', { antigravity: { model: 'hydrogen', effort: 'low' } }, { project: true });
    expect((await config.get('model')).value).toEqual({
      dsh: 'global/dsh-model',
      antigravity: { model: 'hydrogen', effort: 'low' },
    });
    expect((await config.get('model')).sources).toEqual({ dsh: 'global', antigravity: 'project' });
    // Narrower still, on the line: the same merge reaches four layers deep.
    await config.set('model', { dsh: 'zai/glm-5.4' }, { cycle: 'c1' });
    expect((await config.get('model', { cycle: 'c1' })).value).toEqual({
      dsh: 'zai/glm-5.4',
      antigravity: { model: 'hydrogen', effort: 'low' },
    });
    // Unset on the line puts the project (then the machine) back in charge.
    await config.unset('model', { cycle: 'c1' });
    expect((await config.get('model', { cycle: 'c1' })).value).toEqual({
      dsh: 'global/dsh-model',
      antigravity: { model: 'hydrogen', effort: 'low' },
    });
    // And taking everything off reads as the host's own default: nobody said anything.
    await config.unset('model', { project: true });
    await config.unset('model', { global: true });
    expect((await config.get('model')).value).toBeNull();
  });

  it('restating a model without an effort resets that host to the model default — no effort crosses a model change', async () => {
    const { root, config } = await makeProject();
    seedCycle(root, 'c1');
    // The project routes dsh to a cheap model with a strong effort.
    await config.set('model', { dsh: { model: 'cheap/model', effort: 'high' } }, { project: true });
    expect((await config.get('model')).value).toEqual({ dsh: { model: 'cheap/model', effort: 'high' } });
    // The line switches dsh to an expensive model and names no effort: the strong effort MUST NOT
    // follow — that silent carry is the unexpected bill the binding exists to prevent.
    await config.set('model', { dsh: 'expensive/model' }, { cycle: 'c1' });
    expect((await config.get('model', { cycle: 'c1' })).value).toEqual({ dsh: 'expensive/model' });
    expect(selectionForHostOf((await config.get('model', { cycle: 'c1' })).value, 'dsh', 'dsh')).toEqual({
      model: 'expensive/model',
    });
    // The project layer beneath still reads with its own effort: the reset lives on the narrow layer.
    expect((await config.get('model', { project: true })).value).toEqual({
      dsh: { model: 'cheap/model', effort: 'high' },
    });
  });

  it('an effort bound on a narrower layer travels only while the model stays the one it was bound to', async () => {
    const { root, config } = await makeProject();
    seedCycle(root, 'c1');
    await config.set('model', { dsh: { model: 'same/model', effort: 'high' } }, { project: true });
    // The line restates the same model with a different effort: the same model, so the binding holds
    // and the narrower statement wins whole.
    await config.set('model', { dsh: { model: 'same/model', effort: 'low' } }, { cycle: 'c1' });
    expect((await config.get('model', { cycle: 'c1' })).value).toEqual({
      dsh: { model: 'same/model', effort: 'low' },
    });
  });

  it('reads a legacy pure-string layer file as the driving host\'s model, with no effort attached', async () => {
    const { root, home } = await makeProject();
    seedCycle(root, 'c1');
    // Both hand-written shapes of an older build: the whole-cell bare word and the bare-string entry.
    mkdirSync(join(home, '.superworker'), { recursive: true });
    writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify({ model: 'legacy/whole-cell' }), 'utf8');
    expect((await open(root, { homeDir: home }).config.get('model')).value).toBe('legacy/whole-cell');
    // The dispatch reading resolves the legacy whole cell for the driving host alone.
    const sw = open(root, { homeDir: home, drivingHost: 'dsh' });
    const node = (await sw.ledger.dag.add({ title: 'n' })).id;
    seedHoldingCycles(root, [{ id: 'c1', holding: [node] }]);
    const preview = await sw.conductor.dispatchPreview({ cycle: 'c1', node });
    expect(preview.model).toBe('legacy/whole-cell');
    expect(preview.effort).toBeUndefined();
    // The bare-string entry shape reads as the same map the modern writes land.
    writeFileSync(
      join(root, '.superworker', 'config.json'),
      JSON.stringify({ model: { dsh: 'legacy/bare-entry' } }),
      'utf8',
    );
    expect((await open(root, { homeDir: home }).config.get('model')).value).toEqual({ dsh: 'legacy/bare-entry' });
  });
});

describe('the write door refuses an effort that names no model', () => {
  it('refuses the orphan entry on a whole-cell set and on a one-host route write', async () => {
    const { root, config } = await makeProject();
    await expect(config.set('model', { dsh: { effort: 'high' } } as never, { project: true })).rejects.toThrow(
      /an effort never lands without its model/,
    );
    await expect(config.setRoute('model', 'dsh', { effort: 'high' } as never, { project: true })).rejects.toThrow(
      /an effort never lands without its model/,
    );
    // Nothing landed: the layer file stays empty.
    expect((await config.get('model', { project: true })).value).toBeNull();
    expect(root.length).toBeGreaterThan(0);
  });

  it('the words layer states one host\'s bound selection, and refuses --effort where it cannot travel', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    const put = await answer(['config', 'set', 'model', 'zhipu/glm-5.3-flash', '--host', 'dsh', '--effort', 'high', '--cycle', 'c1'], {
      root,
      drivingHost: 'dsh',
    });
    expect(put.code).toBe(0);
    // The landed policy carries the bound entry; the effective reading resolves it for the host.
    const policies = (await open(root).ledger.cycles.show('c1')).policies as { model?: unknown };
    expect(policies.model).toEqual({ dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' } });
    const got = await answer(['config', 'get', 'model', '--host', 'dsh', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect(JSON.parse(got.stdout.trim())).toEqual({ model: 'zhipu/glm-5.3-flash', effort: 'high' });
    // An entry without an effort prints as the bare route — the reading every older caller parses.
    await answer(['config', 'set', 'model', 'hydrogen', '--host', 'antigravity', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    const gotAg = await answer(['config', 'get', 'model', '--host', 'antigravity', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect(gotAg.stdout.trim()).toBe('hydrogen');

    // A whole map refuses --host and --effort alike: the map already names both.
    const bothHost = await answer(
      ['config', 'set', 'model', JSON.stringify({ dsh: { model: 'a/b', effort: 'high' } }), '--host', 'dsh', '--cycle', 'c1'],
      { root, drivingHost: 'dsh' },
    );
    expect(bothHost.code).not.toBe(0);
    expect(bothHost.stderr).toContain('--host');
    const bothEffort = await answer(
      ['config', 'set', 'model', JSON.stringify({ dsh: 'a/b' }), '--effort', 'high', '--cycle', 'c1'],
      { root, drivingHost: 'dsh' },
    );
    expect(bothEffort.code).not.toBe(0);
    expect(bothEffort.stderr).toContain('--effort');

    // An object-shaped value that is not a well-formed map is refused, never stored as a route.
    const broken = await answer(
      ['config', 'set', 'model', JSON.stringify({ dsh: { effort: 'high' } }), '--cycle', 'c1'],
      { root, drivingHost: 'dsh' },
    );
    expect(broken.code).not.toBe(0);
    expect((await open(root).ledger.cycles.show('c1')).policies?.model).toEqual({
      dsh: { model: 'zhipu/glm-5.3-flash', effort: 'high' },
      antigravity: 'hydrogen',
    });

    // --effort is refused on a read, on an unset, and on a scalar knob: the effort travels only in a
    // bound write, beside the model it belongs to.
    const onGet = await answer(['config', 'get', 'model', '--host', 'dsh', '--effort', 'high', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect(onGet.code).not.toBe(0);
    expect(onGet.stderr).toContain('--effort');
    const onUnset = await answer(['config', 'unset', 'model', '--effort', 'high', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect(onUnset.code).not.toBe(0);
    expect(onUnset.stderr).toContain('--effort');
    const onScalar = await answer(['config', 'set', 'max_agents', '2', '--effort', 'high'], { root, drivingHost: 'dsh' });
    expect(onScalar.code).not.toBe(0);
    expect(onScalar.stderr).toContain('--effort');
    expect((await open(root).config.get('max_agents')).value).toBe(3);

    // One take-off drops the bound entry whole: model and effort leave together.
    const drop = await answer(['config', 'unset', 'model', '--host', 'dsh', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect(drop.code).toBe(0);
    expect((await open(root).ledger.cycles.show('c1')).policies?.model).toEqual({ antigravity: 'hydrogen' });
  });

  it('writes the global layer through the same one-host door', async () => {
    const { root, home } = await makeProject();
    const put = await answer(['config', 'set', 'model', 'global/model', '--host', 'dsh', '--effort', 'minimal', '--global'], {
      root,
      homeDir: home,
      drivingHost: 'dsh',
    });
    expect(put.code).toBe(0);
    const sw = open(root, { homeDir: home });
    expect((await sw.config.get('model', { global: true })).value).toEqual({
      dsh: { model: 'global/model', effort: 'minimal' },
    });
  });

  it('describe prints a bound entry as JSON, host by host — never `[object Object]`', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    await answer(['config', 'set', 'model', 'a/b', '--host', 'dsh', '--effort', 'high', '--cycle', 'c1'], {
      root,
      drivingHost: 'dsh',
    });
    const described = await answer(['config', 'describe', 'model', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect(described.code).toBe(0);
    expect(described.stdout).toContain('"model": "a/b"');
    expect(described.stdout).toContain('"effort": "high"');
    expect(described.stdout).not.toContain('[object Object]');
  });
});

describe('a plugin-specific model knob follows the same bound-selection rules', () => {
  /** One shipped-shaped trio declaration, declared the way `issue` declares its own. */
  const DECLARED_TRIO = {
    probe_model: { kind: 'routes' as const, default: null, layers: ['cycle', 'project', 'global'] as const },
    probe_host: { kind: 'word' as const, default: null, layers: ['cycle', 'project', 'global'] as const },
  };

  it('merges host by host, resets the effort on a model change, and refuses the orphan effort', async () => {
    const { root, config } = await makeProject(DECLARED_TRIO);
    seedCycle(root, 'c1');
    await config.set('probe_model', { dsh: { model: 'cheap/model', effort: 'high' } }, { project: true });
    // The line's bare model wins, and the effort is gone: the plugin knob's chain is the generic
    // knob's chain, reset and all.
    await config.set('probe_model', { dsh: 'expensive/model' }, { cycle: 'c1' });
    expect((await config.get('probe_model', { cycle: 'c1' })).value).toEqual({ dsh: 'expensive/model' });
    await expect(config.set('probe_model', { dsh: { effort: 'high' } } as never, { project: true })).rejects.toThrow(
      /an effort never lands without its model/,
    );
    // The one-host door lays the bound entry the same way it does for the generic knob.
    await config.setRoute('probe_model', 'dsh', { model: 'zai/glm-5.4', effort: 'low' }, { cycle: 'c1' });
    expect((await config.get('probe_model', { cycle: 'c1' })).value).toEqual({
      dsh: { model: 'zai/glm-5.4', effort: 'low' },
    });
    expect(root.length).toBeGreaterThan(0);
  });
});
