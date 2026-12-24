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
  selectionForHostOf,
} from '../../src/config';
import { open } from '../../src/open';
import { modelChecks } from '../../src/doctor';
import { answer } from '../../src/words/router';
import { cleanupProjects, makeProject, seedCycle } from './helpers';
cleanupProjects();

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
    // Bound route objects allow only `model` and `effort`, trimming `effort` when present.
    expect(parseKnobValue(spec, { dsh: { model: 'a/b', effort: '  high  ' } })).toEqual({
      dsh: { model: 'a/b', effort: 'high' },
    });
    expect(parseKnobValue(spec, { dsh: { model: 'a/b', effrot: 'high' } })).toBeNull();
    expect(parseKnobValue(spec, { dsh: { model: 'a/b', effort: '   ' } })).toBeNull();
    expect(parseKnobValue(spec, { dsh: { effort: 'high' } })).toBeNull();
  });

  it('validates and trims `effort` consistently in `selectionForHostOf`', () => {
    expect(selectionForHostOf({ dsh: { model: 'a/b', effort: '  high  ' } }, 'dsh', 'dsh')).toEqual({
      model: 'a/b',
      effort: 'high',
    });
    expect(selectionForHostOf({ dsh: { model: 'a/b', effort: '   ' } }, 'dsh', 'dsh')).toBeUndefined();
    expect(selectionForHostOf({ dsh: { model: 'a/b', effort: 42 as unknown as string } }, 'dsh', 'dsh')).toBeUndefined();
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
    // Unparsed route objects with unknown keys return undefined rather than dropping typos silently.
    expect(selectionForHostOf({ dsh: { model: 'a/b', effrot: 'high' } as never }, 'dsh', 'dsh')).toBeUndefined();
  });
});

describe('the model setting takes the layers its two jobs need', () => {
  it('model takes the whole chain, global included; host takes node / cycle and never a wide layer', () => {
    // A route map is the one setting that must be able to answer for several hosts at once, so it
    // takes the wide layer a project file is — that is where "this project's own routes" live — and
    // the machine layer under it: a person's own fallback that no project overrides into silence
    // (`node > cycle > project > global`, and unset everywhere follows the host's own default).
    expect(acceptedLayers(BUILTIN_KNOBS['model']!)).toEqual(['node', 'cycle', 'project', 'global']);
    // A host choice is this machine's and this person's: the project file travels into machines that
    // may not run that harness, so a project-layer host would be a decision made for somebody else.
    expect(acceptedLayers(BUILTIN_KNOBS['host']!)).toEqual(['node', 'cycle']);
  });

  it('refuses a project-layer host at the settings door, naming the layers it does take', async () => {
    const { root, config } = await makeProject();
    await expect(config.set('host', 'antigravity', { project: true })).rejects.toThrow('does not take the project layer');
    // The two narrow layers are the ones that do take it.
    seedCycle(root, 'c1');
    await config.set('host', 'antigravity', { cycle: 'c1' });
    expect(await config.get('host', { cycle: 'c1' })).toEqual({ value: 'antigravity', source: 'cycle' });
  });
});

describe('`config set model` speaks one host at a time', () => {
  it('states one host\'s entry, keeps the others, and defaults to the harness running the command', async () => {
    const { root } = await makeProject();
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
  });

  it('refuses a route with no host to belong to', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    const res = await answer(['config', 'set', 'model', 'zhipu/glm-5.3-flash', '--cycle', 'c1'], { root });
    expect(res.code).not.toBe(0);
    expect(res.stderr).toContain('--host');
  });

  it('refuses `--host` on a knob that is not keyed by host, at `get` as at the two write verbs', async () => {
    const { root } = await makeProject();
    // A scalar answering "no value" (`-`) to a question about a host, a write going through as if
    // the flag had not been typed, an unset dropping the whole entry: three ways the same --host
    // would say something the record does not. All three refuse instead.
    const got = await answer(['config', 'get', 'max_agents', '--host', 'dsh'], { root, drivingHost: 'dsh' });
    expect(got.code).not.toBe(0);
    expect(got.stderr).toContain('--host');
    expect(got.stdout.trim()).toBe('');
    const put = await answer(['config', 'set', 'max_agents', '4', '--host', 'dsh'], { root, drivingHost: 'dsh' });
    expect(put.code).not.toBe(0);
    expect(put.stderr).toContain('--host');
    expect((await open(root).config.get('max_agents')).value).not.toBe(4);
    const dropped = await answer(['config', 'unset', 'max_agents', '--host', 'dsh'], { root, drivingHost: 'dsh' });
    expect(dropped.code).not.toBe(0);
    expect(dropped.stderr).toContain('--host');
    expect((await open(root).config.get('max_agents')).value).toBe(3);
  });

  it('answers `config get model --host` with that host\'s route alone', async () => {
    const { root } = await makeProject();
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
  });
});

describe('a route map is laid on host by host, never as one whole cell', () => {
  it('a narrower layer naming one host leaves every other host on the wider layer\'s answer', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    const sw = open(root, { drivingHost: 'dsh' });
    await sw.config.set('model', { dsh: 'ollama/qwen3-4b' }, { project: true });
    // The line states the other harness and says nothing about dsh.
    await answer(['config', 'set', 'model', 'hydrogen', '--host', 'antigravity', '--cycle', 'c1'], {
      root,
      drivingHost: 'dsh',
    });
    /* The reading at the line is the merge, host by host: the line's antigravity entry wins where it
     * speaks, and dsh keeps the project's route. Stating one harness's model is not a statement about
     * the others — the failure this rules out is a line silently dropping the project's default for
     * the harness it did not mention. */
    expect((await sw.config.get('model', { cycle: 'c1' })).value).toEqual({
      dsh: 'ollama/qwen3-4b',
      antigravity: 'hydrogen',
    });
    // And the cell that lands on the line is the line's own statement alone: the write did not copy
    // the project's map onto the line, so a project edited later still reaches this line.
    expect((await sw.ledger.cycles.show('c1')).policies).toEqual({ model: { antigravity: 'hydrogen' } });
  });

  it('switching a line\'s host back keeps what the wider layer said for that host', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    const sw = open(root, { drivingHost: 'dsh' });
    await sw.config.set('model', { dsh: 'ollama/qwen3-4b' }, { project: true });
    const node = (await sw.ledger.dag.add({ title: 'one node' })).id;
    await sw.ledger.cycles.hold('c1', node);
    // A line that runs on the other harness, with only that host's entry stated.
    await sw.config.set('host', 'antigravity', { cycle: 'c1' });
    await sw.config.set('model', { antigravity: 'hydrogen' }, { cycle: 'c1' });
    // Routed at antigravity: its own entry.
    expect((await sw.conductor.dispatchPreview({ cycle: 'c1', node })).model).toBe('hydrogen');
    // The cell is switched back to dsh — the line still states nothing for it, so the project answers.
    await sw.config.unset('host', { cycle: 'c1' });
    expect((await sw.conductor.dispatchPreview({ cycle: 'c1', node })).model).toBe('ollama/qwen3-4b');
  });
});

describe('the two ways one write reaches a host-keyed cell', () => {
  it('takes a whole map as JSON, which is the road a reader editing one entry uses', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    // Exactly what the settings page sends: the cell it read back, with one entry changed. A map is
    // not one host's route and must not be wrapped as one — that would store the JSON as a route.
    const res = await answer(
      ['config', 'set', 'model', JSON.stringify({ dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' }), '--cycle', 'c1'],
      { root, drivingHost: 'dsh' },
    );
    expect(res.code).toBe(0);
    expect((await open(root).config.get('model', { cycle: 'c1' })).value).toEqual({
      dsh: 'zhipu/glm-5.3-flash',
      antigravity: 'hydrogen',
    });
    // A whole map already names its hosts, so an explicit `--host` beside it is refused rather than
    // silently ignored: one of the two spellings has to go.
    const both = await answer(
      ['config', 'set', 'model', JSON.stringify({ dsh: 'a/b' }), '--host', 'dsh', '--cycle', 'c1'],
      { root, drivingHost: 'dsh' },
    );
    expect(both.code).not.toBe(0);
    expect(both.stderr).toContain('--host');

    // Unknown keys inside a bound route object are refused rather than silently stripped.
    const typo = await answer(
      ['config', 'set', 'model', JSON.stringify({ dsh: { model: 'a/b', effrot: 'high' } }), '--cycle', 'c1'],
      { root, drivingHost: 'dsh' },
    );
    expect(typo.code).not.toBe(0);
  });

  it('a write never absorbs the wider layers it inherited, so a later project edit still reaches the line', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    const sw = open(root, { drivingHost: 'dsh' });
    await sw.config.set('model', { dsh: 'project/first' }, { project: true });
    // The line states one host. Reading the chain here rather than the layer's own cell would have
    // copied `project/first` onto the line — and the project's later edit would never arrive.
    await answer(['config', 'set', 'model', 'hydrogen', '--host', 'antigravity', '--cycle', 'c1'], {
      root,
      drivingHost: 'dsh',
    });
    expect((await sw.ledger.cycles.show('c1')).policies).toEqual({ model: { antigravity: 'hydrogen' } });
    // The project changes its dsh route; the line, which never stated one, follows it.
    await sw.config.set('model', { dsh: 'project/second' }, { project: true });
    expect((await sw.config.get('model', { cycle: 'c1' })).value).toEqual({
      dsh: 'project/second',
      antigravity: 'hydrogen',
    });
  });

  it('`config unset model --host` drops one host and leaves the others stated', async () => {
    const { root } = await makeProject();
    seedCycle(root, 'c1');
    const sw = open(root, { drivingHost: 'dsh' });
    await sw.config.set('model', { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' }, { cycle: 'c1' });
    const res = await answer(['config', 'unset', 'model', '--host', 'antigravity', '--cycle', 'c1'], {
      root,
      drivingHost: 'dsh',
    });
    expect(res.code).toBe(0);
    // The other host's route is still stated on this layer: clearing one harness's model is not a
    // statement about the rest.
    expect((await sw.ledger.cycles.show('c1')).policies).toEqual({ model: { dsh: 'zhipu/glm-5.3-flash' } });
    // Dropping the last entry takes the cell itself off the layer, so the wider one shows through.
    await answer(['config', 'unset', 'model', '--host', 'dsh', '--cycle', 'c1'], { root, drivingHost: 'dsh' });
    expect((await sw.ledger.cycles.show('c1')).policies).toEqual({});
  });
});

describe('the engine lays one host on under its write lock', () => {
  it('`setRoute` keeps the other hosts\' entries, and two concurrent one-host writes both land', async () => {
    const { root, config } = await makeProject();
    await config.setRoute('model', 'dsh', 'zhipu/glm-5.3-flash', { project: true });
    expect((await config.get('model', { project: true })).value).toEqual({ dsh: 'zhipu/glm-5.3-flash' });
    // Two writes fired together queue behind the same lock — the cell is read inside it — so both
    // entries land. This merge used to live in the words layer, where the read stood outside the
    // lock and two racing calls could each rewrite the whole map from its own stale reading.
    await Promise.all([
      config.setRoute('model', 'antigravity', 'hydrogen', { project: true }),
      config.setRoute('model', 'zcode', 'deepseek/chat', { project: true }),
    ]);
    expect((await config.get('model', { project: true })).value).toEqual({
      dsh: 'zhipu/glm-5.3-flash',
      antigravity: 'hydrogen',
      zcode: 'deepseek/chat',
    });
  });

  it('`unsetRoute` drops one host, takes the cell off with the last entry, and refuses a knob that takes no map', async () => {
    const { root, config } = await makeProject();
    await config.set('model', { dsh: 'zhipu/glm-5.3-flash', antigravity: 'hydrogen' }, { project: true });
    await config.unsetRoute('model', 'antigravity', { project: true });
    expect((await config.get('model', { project: true })).value).toEqual({ dsh: 'zhipu/glm-5.3-flash' });
    // The last entry going takes the cell itself off the layer (an empty map on disk has no
    // meaning to honour), so the reading falls back to the factory answer: nobody said anything.
    await config.unsetRoute('model', 'dsh', { project: true });
    expect((await config.get('model', { project: true })).value).toBeNull();
    // A scalar knob has no host-keyed entries to lay on or take off: refused at the door.
    await expect(config.setRoute('max_agents', 'dsh', 'x', { project: true })).rejects.toThrow('wants a positive integer');
    await expect(config.unsetRoute('max_agents', 'dsh', { project: true })).rejects.toThrow('wants a positive integer');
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
  });

  it('exempts the global layer from model-host-mismatch while keeping its legacy-string hint', async () => {
    const { root, node } = await seeded();
    const home = join(root, '_home');
    mkdirSync(join(home, '.superworker'), { recursive: true });
    await open(root, { homeDir: home }).config.set('host', 'antigravity', { node });

    // Global map keyed for another host is valid across projects and must not turn doctor red.
    writeFileSync(
      join(home, '.superworker', 'config.json'),
      JSON.stringify({ model: { dsh: 'zhipu/glm-5.3-flash' } }, null, 2),
    );
    const globalMap = await modelChecks(root, { homeDir: home });
    expect(globalMap.some((cell) => cell.name === 'model-host-mismatch')).toBe(false);

    // Legacy bare string in global config still earns the green migration hint.
    writeFileSync(
      join(home, '.superworker', 'config.json'),
      JSON.stringify({ model: 'legacy/one-word' }, null, 2),
    );
    const globalLegacy = await modelChecks(root, { homeDir: home });
    expect(globalLegacy.filter((cell) => cell.name === 'model-legacy-string')).toHaveLength(1);
    expect(globalLegacy[0]!.ok).toBe(true);
    expect(globalLegacy[0]!.detail).toContain('~/.superworker/config.json');
  });

  it('stays silent on a project that states no route at all', async () => {
    const { root } = await seeded();
    const cells = await modelChecks(root, { homeDir: join(root, '_home') });
    expect(cells).toEqual([]);
  });
});
