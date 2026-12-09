import { describe, expect, it } from 'vitest';
import { collectGates, collectOffers } from '../src/plugins/host';
import { CORE_COMMAND_WORDS } from '../src/words/core-words';
import { createContext } from '../src/plugins/context';
import type { PluginContext } from '../src/plugins/types';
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
 *
 * The gate is also **transitive** — an ancestor the parent itself depends on holds the same door —
 * and it is asked **before** the child's own switch, so a closed dependency never triggers the child
 * switch's warning on top of the silence.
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
  return doorsWithCtx(folders, ask, ctx, warnings);
}

/** The same round over a caller-supplied context: the seam a judgment question is asked through, so the switch-reading behavior can be staged exactly. */
async function doorsWithCtx(
  folders: Awaited<ReturnType<typeof loadPlugins>>['folders'],
  ask: typeof collectOffers,
  ctx: PluginContext,
  warnings: string[],
): Promise<{ names: string[]; warnings: string[] }> {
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

  it('the dependency is transitive: an ancestor whose switch reads off keeps the grandchild silent too', async () => {
    const lab = makeLab('superworker-requires-multi-off-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      // leaf → mid → kit: the kit's switch off is the grandparent's doing, and both descendants stay silent.
      kitPlugin(lab);
      closeInsertPlugin(lab, 'mid', ['kit']);
      closeInsertPlugin(lab, 'leaf', ['mid']);
      await lab.superworker.config.set('kit_on', 'off', { project: true });
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual([]);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the transitive gate follows the chain back on: unset the ancestor and the whole line fires', async () => {
    const lab = makeLab('superworker-requires-multi-on-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      kitPlugin(lab);
      closeInsertPlugin(lab, 'mid', ['kit']);
      closeInsertPlugin(lab, 'leaf', ['mid']);
      await lab.superworker.config.set('kit_on', 'off', { project: true });
      expect((await doorsOnRound(lab, collectOffers)).names).toEqual([]);
      await lab.superworker.config.unset('kit_on', { project: true });
      const on = await doorsOnRound(lab, collectOffers);
      // The set is the answer — the order is the folder scan's own, not the dependency's.
      expect([...on.names].sort()).toEqual(['leaf', 'mid']);
      expect(on.warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a grandparent that is not installed keeps the grandchild silent the same way', async () => {
    const lab = makeLab('superworker-requires-multi-absent-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      // mid names a parent no folder carries: mid is silent, and leaf — whose own parent is fine —
      // stands behind mid's missing ancestor.
      closeInsertPlugin(lab, 'mid', ['ghost']);
      closeInsertPlugin(lab, 'leaf', ['mid']);
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect(names).toEqual([]);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a mutual requires pair ends the walk after one pass: the round answers, it does not hang', async () => {
    const lab = makeLab('superworker-requires-cycle-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      // Two declarations naming each other: the closed set refuses a self-reference, not a pair, so
      // the walk is what has to keep the round finite — and with both switches on, both fire.
      closeInsertPlugin(lab, 'ally', ['mate']);
      closeInsertPlugin(lab, 'mate', ['ally']);
      const { names, warnings } = await doorsOnRound(lab, collectOffers);
      expect([...names].sort()).toEqual(['ally', 'mate']);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('the parent question is asked first: a closed dependency keeps the child switch from warning', async () => {
    const lab = makeLab('superworker-requires-order-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      kitPlugin(lab);
      closeInsertPlugin(lab, 'child', ['kit']);
      // The staged context: the parent's switch reads off, and the child's own switch cannot be read
      // at all. The dependency closes the door first, so the child's switch is never asked — one
      // silence, no warning; asking the own switch first would leave one blaming the child.
      const ctx = {
        knob: async (name: string) => {
          if (name === 'child_on') throw new Error('the switch cannot be read');
          if (name === 'kit_on') return 'off';
          return 'on';
        },
      } as unknown as PluginContext;
      const { folders } = await loadPlugins(join(lab.root, 'plugins'));
      const { names, warnings } = await doorsWithCtx(folders, collectOffers, ctx, []);
      expect(names).toEqual([]);
      expect(warnings).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('with the parent holding, an unreadable own switch is the one line, and it names the child', async () => {
    const lab = makeLab('superworker-requires-order-warn-');
    try {
      await lab.superworker.ledger.init();
      lab.cycle('c1', []);
      kitPlugin(lab);
      closeInsertPlugin(lab, 'child', ['kit']);
      const ctx = {
        knob: async (name: string) => {
          if (name === 'child_on') throw new Error('the switch cannot be read');
          return 'on';
        },
      } as unknown as PluginContext;
      const warnings: string[] = [];
      const { folders } = await loadPlugins(join(lab.root, 'plugins'));
      const { names } = await doorsWithCtx(folders, collectOffers, ctx, warnings);
      expect(names).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('child');
    } finally {
      lab.cleanup();
    }
  });
});
