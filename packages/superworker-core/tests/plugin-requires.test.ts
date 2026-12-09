import { describe, expect, it } from 'vitest';
import { collectGates, collectOffers } from '../src/plugins/host';
import { CORE_COMMAND_WORDS } from '../src/words/core-words';
import { createContext } from '../src/plugins/context';
import { loadPlugins } from '../src/plugins/registry';
import { readGraphSnapshot } from '../src/graph';
import { join } from 'node:path';
import { makeLab, type PluginLab } from './helpers/plugin-lab';

/**
 * The dependency: a declaration's `requires` names parent plugins, and the host gate holds the door
 * while any parent is not there. One gate, asked at every timing and its rehearsal: a parent that is
 * not installed (a disabled parent is not loaded either, so it reads the same), one whose declaration
 * is broken, or one whose own `enable_knob` resolves to off at the level in force — the child stays
 * silent this round, with no error and no warning, because "the workspace does not carry that suite"
 * is a shape of the workspace. The gate is silent by design; the tests below lock that silence.
 */

function closeInsertPlugin(lab: PluginLab, name: string, requires: unknown, enableKnob = `${name}_on`): void {
  const decl: Record<string, unknown> = {
    name,
    summary: 'a close-time insert',
    enable_knob: enableKnob,
    timing: 'close',
    action: 'insert',
    knobs: { [enableKnob]: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' } },
    ...(requires === undefined ? {} : { requires }),
  };
  lab.plugin(name, decl, {
    'impl.mjs': [
      `export function offer() { return { title: "from ${name}", spec_of: () => "s" }; }`,
      'export function offer_preview() { return null; }',
    ].join('\n'),
  });
}

function dispatchBlockPlugin(lab: PluginLab, name: string, requires: unknown): void {
  const decl: Record<string, unknown> = {
    name,
    summary: 'a dispatch block',
    enable_knob: `${name}_armed`,
    timing: 'dispatch',
    action: 'block',
    knobs: { [`${name}_armed`]: { kind: 'switch', default: 'on', summary: 'whether the gate is armed' } },
    ...(requires === undefined ? {} : { requires }),
  };
  lab.plugin(name, decl, {
    'impl.mjs': [
      `export function check() { return "${name} says no"; }`,
      'export function check_preview() { return null; }',
    ].join('\n'),
  });
}

/** The kit plugin, the `code` plugin's shape: knobs only, no timing, no commands. */
function kitPlugin(lab: PluginLab, name = 'kit', knob = 'kit_on', value = 'on'): void {
  lab.plugin(name, {
    name,
    summary: 'a kit of knobs',
    enable_knob: knob,
    knobs: { [knob]: { kind: 'switch', default: value, summary: 'whether the kit is on' } },
  }, { 'impl.mjs': '' });
}

async function doorsOnRound(
  lab: PluginLab,
  ask: typeof collectOffers,
): Promise<{ names: string[]; warnings: string[] }> {
  const warnings: string[] = [];
  const { folders } = await loadPlugins(join(lab.root, 'plugins'));
  const ctx = createContext({
    coreWords: CORE_COMMAND_WORDS,
    root: lab.root,
    folders,
    homeDir: lab.home,
    warnings,
    cycle: { id: 'c1' },
    dag: await readGraphSnapshot((await import('../src/paths')).recordPaths(lab.root)),
  });
  const answers = ask === collectOffers
    ? await collectOffers('close', ctx, folders, warnings, false)
    : await collectGates('dispatch', ctx, folders, warnings, false);
  return {
    names: ask === collectOffers
      ? (answers as Awaited<ReturnType<typeof collectOffers>>).map((offer) => offer.plugin)
      : (answers as string[]),
    warnings,
  };
}

describe('requires: the dependency holds the door', () => {
  it('a child with the parent installed and on fires; with no requires at all it fires on its own merits', async () => {
    const lab = makeLab('superworker-requires-on-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      kitPlugin(lab);
      closeInsertPlugin(lab, 'child', ['kit']);
      closeInsertPlugin(lab, 'lone', undefined);
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual(['child', 'lone']);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a parent that is not installed keeps the child silent — no offer, no warning', async () => {
    const lab = makeLab('superworker-requires-absent-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      closeInsertPlugin(lab, 'child', ['kit']);
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual([]);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a parent whose declaration is broken keeps the child silent the same way', async () => {
    const lab = makeLab('superworker-requires-broken-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      // A switch cell whose default is not of its kind is a broken cell: the plugin is not usable,
      // and an unusable parent is no parent.
      lab.plugin('kit', { name: 'kit', summary: 'broken kit', knobs: { kit_on: { kind: 'switch', default: true, summary: 's' } } }, { 'impl.mjs': '' });
      closeInsertPlugin(lab, 'child', ['kit']);
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual([]);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a parent whose enable_knob reads off at the level in force keeps the child silent', async () => {
    const lab = makeLab('superworker-requires-off-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      kitPlugin(lab);
      closeInsertPlugin(lab, 'child', ['kit']);
      // The project layer states the parent's switch off: the chain answers off at every level below it.
      await lab.superworker.config.set('kit_on', 'off', { project: true });
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual([]);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the parent switch is read through the chain: off at the project layer, on again when it is unset', async () => {
    const lab = makeLab('superworker-requires-narrow-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      kitPlugin(lab);
      closeInsertPlugin(lab, 'child', ['kit']);
      await lab.superworker.config.set('kit_on', 'off', { project: true });
      const off = await doorsOnRound(lab, collectOffers);
      expect(off.names).toEqual([]);
      await lab.superworker.config.unset('kit_on', { project: true });
      const on = await doorsOnRound(lab, collectOffers);
      expect(on.names).toEqual(['child']);
    } finally {
      lab.cleanup();
    }
  });

  it('a parent with no enable_knob of its own is always on (its mere presence satisfies the dependency)', async () => {
    const lab = makeLab('superworker-requires-noswitch-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      lab.plugin('kit', { name: 'kit', summary: 'no switch here' }, { 'impl.mjs': '' });
      closeInsertPlugin(lab, 'child', ['kit']);
      const { names } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual(['child']);
    } finally {
      lab.cleanup();
    }
  });

  it('the block gate is held by the same dependency: no parent, no reason sentence', async () => {
    const lab = makeLab('superworker-requires-block-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      dispatchBlockPlugin(lab, 'warden', ['kit']);
      const blocked = await doorsOnRound(lab, collectGates);
      expect(blocked.names).toEqual([]);
      kitPlugin(lab);
      const allowed = await doorsOnRound(lab, collectGates);
      expect(allowed.names).toEqual(['warden says no']);
    } finally {
      lab.cleanup();
    }
  });
});
