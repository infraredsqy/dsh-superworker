import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createConfigNamespace } from '../src/config';
import { envSpawnDryRun } from '../src/env';
import { SimulatedExecutor } from '../src/executor';
import { open } from '../src/open';
import { globalConfigPath } from '../src/paths';
import { pluginAssemblyOf } from '../src/plugins/assembly';
import { pluginsDirOf } from '../src/plugins/registry';
import { makePristineRig, type PristineRig } from './helpers/pristine';

/**
 * The five runtime switches: each one is read on the call that needs it, and an explicit option on
 * that call always wins over the environment. One case per switch pins the reading; together they
 * also pin the unset behaviour — no word on the dispatch request, the default home and plugin
 * folder, no session note.
 *
 * Every case clears all five names first and puts the machine's own values back afterwards, so the
 * suite never depends on what the machine happened to export.
 */

const NAMES = [
  'SUPERWORKER_HOME_DIR',
  'SUPERWORKER_PLUGINS_DIR',
  'DSH_CONDUCT_SPAWN_DRY_RUN',
  'DSH_CONDUCT_MODEL',
  'DSH_SESSION_ID',
] as const;

let saved: Record<string, string | undefined> = {};
const extraRoots: string[] = [];
let rawRig: PristineRig;
let stationRig: PristineRig;
let stationNodeId: string;

beforeAll(async () => {
  const prevSession = process.env.DSH_SESSION_ID;
  delete process.env.DSH_SESSION_ID;
  try {
    rawRig = await makePristineRig('superworker-env-raw-pristine-');
    stationRig = await makePristineRig('superworker-env-station-pristine-', {
      build: async (_root, superworker) => {
        stationNodeId = (await superworker.ledger.dag.add({ title: 'one node' })).id;
        await superworker.ledger.cycles.create({ id: 'main' });
        await superworker.ledger.cycles.hold('main', stationNodeId);
      },
    });
  } finally {
    if (prevSession === undefined) delete process.env.DSH_SESSION_ID;
    else process.env.DSH_SESSION_ID = prevSession;
  }
});

afterAll(() => {
  stationRig.cleanup();
  rawRig.cleanup();
});

beforeEach(() => {
  saved = {};
  for (const name of NAMES) {
    saved[name] = process.env[name];
    delete process.env[name];
  }
});

afterEach(() => {
  for (const name of NAMES) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  // A child `git` the case just started may still hold a handle: retry the standoff rather than
  // reporting it as `EPERM` (the same convention `migrate` and the global teardown use).
  for (const dir of extraRoots.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

/** One fresh initialized project root (tracked for cleanup). */
function rawRoot(): string {
  const dir = rawRig.fresh('superworker-env-');
  extraRoots.push(dir);
  return dir;
}

/** One fresh project with a single todo node held by the only active line: the cell a dispatch acts on. */
function station(): { root: string; node: string } {
  const dir = stationRig.fresh('superworker-env-dispatch-');
  extraRoots.push(dir);
  return { root: dir, node: stationNodeId };
}

/** Write one settings layer file (`<home>/.superworker/config.json`). */
function writeHome(home: string, values: Record<string, unknown>): void {
  mkdirSync(join(home, '.superworker'), { recursive: true });
  writeFileSync(join(home, '.superworker', 'config.json'), JSON.stringify(values, null, 2));
}

/** Write one plugin folder holding a valid close-time insert declaration (the knob it declares is what the settings list gains). */
function writePlugin(pluginsDir: string, name: string, knob: string): void {
  const folder = join(pluginsDir, name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
    summary: 'a probe plugin',
    enable_knob: knob,
    timing: 'close',
    action: 'insert',
    knobs: { [knob]: { kind: 'switch', default: 'on', summary: 'the probe switch' } },
  }, null, 2));
  writeFileSync(join(folder, 'impl.mjs'), 'export function register() {}\n');
}

describe('SUPERWORKER_HOME_DIR: the machine layer home', () => {
  it('moves the global layer; read on every call, and an explicit homeDir still wins', async () => {
    const root = rawRoot();
    const homeA = join(root, '_home-a');
    const homeB = join(root, '_home-b');
    const homeC = join(root, '_home-c');
    writeHome(homeA, { max_agents: 7 });
    writeHome(homeB, { max_agents: 9 });
    writeHome(homeC, { max_agents: 11 });

    process.env.SUPERWORKER_HOME_DIR = homeA;
    expect(await open(root).config.get('max_agents')).toEqual(
      expect.objectContaining({ value: 7, source: 'global' }),
    );
    // The same project is asked again after the switch moved: nothing was cached at the first read.
    process.env.SUPERWORKER_HOME_DIR = homeB;
    expect(await open(root).config.get('max_agents')).toEqual(
      expect.objectContaining({ value: 9, source: 'global' }),
    );
    expect(await createConfigNamespace(root, { homeDir: homeC }).get('max_agents')).toEqual(
      expect.objectContaining({ value: 11, source: 'global' }),
    );
    // Nothing named and nothing exported: the machine's own home directory.
    delete process.env.SUPERWORKER_HOME_DIR;
    expect(globalConfigPath()).toBe(join(homedir(), '.superworker', 'config.json'));
  });
});

describe('SUPERWORKER_PLUGINS_DIR: the plugin folder', () => {
  it('moves the folder; blank reads the default, and an explicit pluginsDir still wins', async () => {
    const root = rawRoot();
    const moved = join(root, '_plugins-env');
    const named = join(root, '_plugins-option');
    writePlugin(moved, 'probe', 'probe_on');
    mkdirSync(named, { recursive: true });

    process.env.SUPERWORKER_PLUGINS_DIR = moved;
    // The declaration is read from the folder the switch names: its knob is on the settings list.
    expect((await open(root).config.get('probe_on')).value).toBe('on');
    // The folder the call names wins over the switch: it holds no plugin, so no declaration is read.
    expect(await (await pluginAssemblyOf(root, named).folders())).toEqual([]);

    // A blank value reads the default `<root>/plugins`, which this project does not have.
    process.env.SUPERWORKER_PLUGINS_DIR = '   ';
    expect(pluginsDirOf(root)).toBe(join(root, 'plugins'));
    expect(await (await pluginAssemblyOf(root).folders())).toEqual([]);
  });

  it('a value opening with ~ is expanded to the machine home, after its edges are trimmed', async () => {
    const root = rawRoot();
    const machineHome = join(root, '_machine-home');
    writePlugin(join(machineHome, '_plugins'), 'probe', 'probe_on');
    const savedUser = process.env.USERPROFILE;
    const savedHome = process.env.HOME;
    process.env.USERPROFILE = machineHome;
    process.env.HOME = machineHome;
    try {
      // The edges go first, so the tilde still opens the value that is left.
      process.env.SUPERWORKER_PLUGINS_DIR = '  ~/_plugins  ';
      expect(pluginsDirOf(root)).toBe(join(machineHome, '_plugins'));
      // The scan follows the same expanded path: the declaration in that folder is on the list.
      expect((await open(root).config.get('probe_on')).value).toBe('on');

      // A bare tilde is the machine home itself.
      process.env.SUPERWORKER_PLUGINS_DIR = '~';
      expect(pluginsDirOf(root)).toBe(machineHome);
    } finally {
      if (savedUser === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = savedUser;
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
    }
  });
});

describe('DSH_CONDUCT_MODEL: the model route the next session opens with', () => {
  it('rides on the dispatch request as one word; the call and the line policy both beat it', async () => {
    process.env.DSH_CONDUCT_MODEL = 'deepseek/deepseek-v4.1-flash';

    // The switch alone: the whole route is carried to the opener as one word. It fills the *driving*
    // host's entry and no other — one env value cannot name a route for a harness it was not written for.
    const first = station();
    const sim = new SimulatedExecutor();
    await open(first.root, { executor: sim, drivingHost: 'dsh' }).conductor.dispatch({ cycle: 'main' });
    expect(sim.dispatched[0]).toEqual(expect.objectContaining({ model: 'deepseek/deepseek-v4.1-flash' }));

    // A cell routed to another harness gets no route from this machine's switch: that harness's own
    // default is in charge, which is the only thing one host may say about another.
    const elsewhere = station();
    const simOther = new SimulatedExecutor();
    await open(elsewhere.root, { executor: simOther, drivingHost: 'dsh' })
      .conductor.dispatch({ cycle: 'main', host: 'antigravity' });
    expect('model' in simOther.dispatched[0]!).toBe(false);

    // The call's own route is the most specific answer for this one dispatch.
    const second = station();
    const simCall = new SimulatedExecutor();
    await open(second.root, { executor: simCall, drivingHost: 'dsh' })
      .conductor.dispatch({ cycle: 'main', model: 'qianfan/ernie' });
    expect(simCall.dispatched[0]!.model).toBe('qianfan/ernie');

    // The line's own policy beats the machine's switch.
    const third = station();
    await open(third.root).ledger.cycles.setPolicy('main', 'model', { dsh: 'deepseek/deepseek-v4.1' });
    const simLine = new SimulatedExecutor();
    await open(third.root, { executor: simLine, drivingHost: 'dsh' }).conductor.dispatch({ cycle: 'main' });
    expect(simLine.dispatched[0]!.model).toBe('deepseek/deepseek-v4.1');
  });

  it('a route is carried as typed, and `off` clears it', async () => {
    const { root: dir } = station();
    // The chain's kind gate is the one gate: a route travels to the opener as the line states it,
    // blanks included — an opener that cannot read it refuses on its own side.
    await open(dir).ledger.cycles.setPolicy('main', 'model', { dsh: 'deepseek flash' });
    expect((await open(dir).ledger.cycles.policies('main')).model).toEqual({ dsh: 'deepseek flash' });
    await open(dir).ledger.cycles.setPolicy('main', 'model', 'off');
    expect((await open(dir).ledger.cycles.policies('main')).model).toBeUndefined();
  });

  it('with nothing said the request carries no model word at all', async () => {
    const { root: dir } = station();
    const sim = new SimulatedExecutor();
    await open(dir, { executor: sim }).conductor.dispatch({ cycle: 'main' });
    expect('model' in sim.dispatched[0]!).toBe(false);
  });
});

describe('DSH_CONDUCT_SPAWN_DRY_RUN: the drill switch', () => {
  it('is on for anything but the four off words, and the request carries dryRun only when it is on', async () => {
    for (const off of ['', '0', 'false', 'False']) {
      process.env.DSH_CONDUCT_SPAWN_DRY_RUN = off;
      expect(envSpawnDryRun(), JSON.stringify(off)).toBe(false);
    }
    process.env.DSH_CONDUCT_SPAWN_DRY_RUN = '1';
    expect(envSpawnDryRun()).toBe(true);

    // End-to-end dispatch checks for both states (off and on).
    process.env.DSH_CONDUCT_SPAWN_DRY_RUN = '0';
    const offStation = station();
    const simOff = new SimulatedExecutor();
    await open(offStation.root, { executor: simOff }).conductor.dispatch({ cycle: 'main' });
    expect('dryRun' in simOff.dispatched[0]!).toBe(false);

    process.env.DSH_CONDUCT_SPAWN_DRY_RUN = '1';
    const onStation = station();
    const simOn = new SimulatedExecutor();
    await open(onStation.root, { executor: simOn }).conductor.dispatch({ cycle: 'main' });
    expect(simOn.dispatched[0]).toEqual(expect.objectContaining({ dryRun: true }));
  });

  it('a rehearsal never strands the cell: no `started` claim lands, and the plan still says dispatch', async () => {
    process.env.DSH_CONDUCT_SPAWN_DRY_RUN = '1';
    const { root: dir, node } = station();
    const superworker = open(dir, { executor: new SimulatedExecutor() });
    const receipt = await superworker.conductor.dispatch({ cycle: 'main' });
    expect(receipt.action).toBe('opened');
    const claim = join(dir, '.superworker', 'meta', 'launch', 'main', node, 'started');
    expect(existsSync(claim)).toBe(false);
    expect((await superworker.conductor.next({ cycle: 'main' })).action).toBe('dispatch');
  });

  it('reads like every other switch: surrounding whitespace is cut first, so a padded injection is no drill and a padded on-word stays on', async () => {
    // A padded off-word (or a blank value) is the switch saying nothing — the reading every other
    // switch takes; before the shared trim this read as a drill.
    for (const off of ['   ', ' false ', '\t0\n']) {
      process.env.DSH_CONDUCT_SPAWN_DRY_RUN = off;
      expect(envSpawnDryRun(), JSON.stringify(off)).toBe(false);
    }
    // An on-word with whitespace around it is still that word.
    for (const on of ['  1  ', '\ttrue']) {
      process.env.DSH_CONDUCT_SPAWN_DRY_RUN = on;
      expect(envSpawnDryRun(), JSON.stringify(on)).toBe(true);
    }

    // End-to-end dispatch check for a padded off-word and a padded on-word.
    process.env.DSH_CONDUCT_SPAWN_DRY_RUN = ' false ';
    const offStation = station();
    const simOff = new SimulatedExecutor();
    await open(offStation.root, { executor: simOff }).conductor.dispatch({ cycle: 'main' });
    expect('dryRun' in simOff.dispatched[0]!).toBe(false);

    process.env.DSH_CONDUCT_SPAWN_DRY_RUN = '\ttrue';
    const onStation = station();
    const simOn = new SimulatedExecutor();
    await open(onStation.root, { executor: simOn }).conductor.dispatch({ cycle: 'main' });
    expect(simOn.dispatched[0]).toEqual(expect.objectContaining({ dryRun: true }));
  });
});

describe('DSH_SESSION_ID: the session this process runs in', () => {
  it('registers the node with its discussion note; with nothing exported no note is written', async () => {
    const root = rawRoot();
    const superworker = open(root);

    process.env.DSH_SESSION_ID = 'session-of-this-process';
    const noted = (await superworker.ledger.dag.add({ title: 'the one with a session' })).id;
    const page = await superworker.sessions.show(noted);
    expect(page.discussion).toEqual([
      expect.objectContaining({ session: 'session-of-this-process', host: 'dsh' }),
    ]);
    expect(page.discussion[0]!.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    delete process.env.DSH_SESSION_ID;
    const bare = (await superworker.ledger.dag.add({ title: 'the one without a session' })).id;
    expect((await superworker.sessions.show(bare)).discussion).toEqual([]);
  });
});
