import { describe, expect, it } from 'vitest';
import { collectOffers } from '../src/plugins/host';
import { CORE_COMMAND_WORDS } from '../src/words/core-words';
import { createContext } from '../src/plugins/context';
import { loadPlugins } from '../src/plugins/registry';
import { readGraphSnapshot } from '../src/graph';
import { join } from 'node:path';
import { makeLab } from './helpers/plugin-lab';

/**
 * The type subscription: a declaration's `applies_to` is matched against the line's `kind` in the
 * host gate, in one place. A plugin naming `code` is asked on a `code` line (the default — a record
 * without the key reads `code`) and never on an `art` or a `none` line; a `none` line is pure
 * execution — no type-subscribed plugin is asked at all; a declaration without the cell is not
 * type-subscribed and is asked everywhere.
 */

function closeInsertPlugin(lab: ReturnType<typeof makeLab>, name: string, appliesTo: unknown): void {
  const decl: Record<string, unknown> = {
    name,
    summary: 'a close-time insert',
    enable_knob: `${name}_on`,
    timing: 'close',
    action: 'insert',
    knobs: { [`${name}_on`]: { kind: 'switch', default: 'on', summary: 'whether the plugin acts' } },
    ...(appliesTo === undefined ? {} : { applies_to: appliesTo }),
  };
  lab.plugin(name, decl, {
    'impl.mjs': [
      `export function offer() { return { title: "from ${name}", spec_of: () => "s" }; }`,
      'export function offer_preview() { return null; }',
    ].join('\n'),
  });
}

async function offersOnLine(lab: ReturnType<typeof makeLab>, cycleKind: Record<string, unknown>): Promise<string[]> {
  const warnings: string[] = [];
  const { folders } = await loadPlugins(join(lab.root, 'plugins'));
  const ctx = createContext({
    coreWords: CORE_COMMAND_WORDS,
    root: lab.root,
    folders,
    homeDir: lab.home,
    warnings,
    cycle: cycleKind,
    dag: await readGraphSnapshot((await import('../src/paths')).recordPaths(lab.root)),
  });
  const offers = await collectOffers('close', ctx, folders, warnings, false);
  return offers.map((offer) => offer.plugin);
}

describe('applies_to: the type subscription is the kind match', () => {
  it('a code-subscribed plugin answers a code line (also the kindless default) and no art or none line', async () => {
    const lab = makeLab('superworker-applies-');
    try {
      await lab.superworker.ledger.init();
      closeInsertPlugin(lab, 'coder', ['code']);
      // kind spelled
      expect(await offersOnLine(lab, { id: 'c1', kind: 'code' })).toEqual(['coder']);
      // kind absent: the default reads code
      expect(await offersOnLine(lab, { id: 'c1' })).toEqual(['coder']);
      // another kind
      expect(await offersOnLine(lab, { id: 'c1', kind: 'art' })).toEqual([]);
      // none: pure execution — no type-subscribed plugin at all
      expect(await offersOnLine(lab, { id: 'c1', kind: 'none' })).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a declaration without applies_to is asked on every line, none included', async () => {
    const lab = makeLab('superworker-applies-any-');
    try {
      await lab.superworker.ledger.init();
      closeInsertPlugin(lab, 'anywhere', undefined);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'code' })).toEqual(['anywhere']);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'art' })).toEqual(['anywhere']);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'none' })).toEqual(['anywhere']);
    } finally {
      lab.cleanup();
    }
  });

  it('a plugin subscribing to several kinds answers each of them', async () => {
    const lab = makeLab('superworker-applies-multi-');
    try {
      await lab.superworker.ledger.init();
      closeInsertPlugin(lab, 'dual', ['art', 'doc']);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'art' })).toEqual(['dual']);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'doc' })).toEqual(['dual']);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'code' })).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });

  it('a declaration naming the pure-execution kind itself is asked on no line', async () => {
    const lab = makeLab('superworker-applies-none-');
    try {
      await lab.superworker.ledger.init();
      closeInsertPlugin(lab, 'purer', ['none']);
      // The word is in the kind vocabulary, but a `none` line asks no type-subscribed plugin — the
      // gate short-circuits on the line's own kind, so the subscription fires nowhere.
      expect(await offersOnLine(lab, { id: 'c1', kind: 'none' })).toEqual([]);
      expect(await offersOnLine(lab, { id: 'c1', kind: 'code' })).toEqual([]);
    } finally {
      lab.cleanup();
    }
  });
});
