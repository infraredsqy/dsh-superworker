import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { offer } from '../plugins/issue/impl.mjs';
import { pluginBase } from '../src/plugins/base';
import type { PluginContext, PluginDeclaration } from '../src/plugins/types';
import { fakeContext } from './helpers/plugin-lab';

/**
 * The issue plugin's own judgement (`offer`), asked directly through a stand-in context with the
 * shipped `plugin.json` cloned in memory and `source` taken out of the reading's declaration cell.
 * What is pinned here is the rule the command surface cannot see: a metric whose declared reading
 * names no source is not judged — the plugin does not invent a source to pick the ticket's number
 * up through, so a crossed line with a stating ticket still stays silent.
 *
 * (Such a declaration is also a declaration problem, so the runtime gate never asks this plugin on
 * a real close; the question is put here directly, the way doctor's stand-in does.)
 */

const ISSUE_DECL_PATH = fileURLToPath(new URL('../plugins/issue/plugin.json', import.meta.url));

function declWithoutSource(): PluginDeclaration {
  const decl = JSON.parse(readFileSync(ISSUE_DECL_PATH, 'utf8')) as Record<string, unknown>;
  delete (decl.readings as Record<string, { source?: string }>).issue_pool_weight!.source;
  return decl as PluginDeclaration;
}

describe('the issue plugin at the close: a metric with no declared source is not judged', () => {
  it('a declaration whose reading names no source stays silent even with the line crossed and the ticket stating a number: no invented source picks the ticket number up', async () => {
    const decl = declWithoutSource();
    const readingCalls: string[] = [];
    const ctx = fakeContext({
      cycle: { id: 'c1', tags: ['coding'] },
      // The round's handoff ticket, stating the pool's number (the cell a `ticket` source reads).
      sig: { outputs: { reading: { issue_pool_weight: 900 } } },
      async knob(name: string) {
        return name === 'issue_pool_weight_limit' ? 5 : null;
      },
      async reading(key: string) {
        readingCalls.push(key);
        return 900;
      },
      base: {
        ...pluginBase(),
        declaration: async () => decl,
      },
    });
    const result = await (offer as (ctx: PluginContext) => Promise<unknown>)(ctx);
    expect(result).toBeNull();
    expect(readingCalls).toEqual([]);
  });
});
