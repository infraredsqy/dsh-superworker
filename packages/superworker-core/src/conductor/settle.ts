import { planNext } from '../planner.ts';
import { settleClose } from '../planner.ts';
import { collectOffers } from '../plugins/host.ts';
import { clearRelayFault } from '../relay-faults.ts';
import { messageOf } from '../fs-helpers.ts';
import { short } from '../graph.ts';
import type { ConductorNamespace } from '../conductor.ts';
import type { ConductorContext } from './context.ts';
import { setWarnings, warningsOf } from './warnings.ts';

type SettleVerbs = Pick<ConductorNamespace, 'settle' | 'settlePreview' | 'close'>;

/**
 * The relay-fault wash a settled node rides, never throwing over a settle that already landed: the
 * slot is machine-local observability beside the returned record, so a wash the disk refuses (a
 * brief Windows standoff past the retry cadence) stays put — one WARNING line on the record the
 * caller reads, and the next clean trigger of the same node washes it.
 */
async function washRelayFault(root: string, nodeId: string, warnings: string[]): Promise<void> {
  try {
    await clearRelayFault(root, nodeId);
  } catch (error) {
    warnings.push(`WARNING: relay fault clear for ${short(nodeId)} failed: ${messageOf(error)}`);
  }
}

/** The settlement verbs: `settle` (one node's end), `settlePreview` (its rehearsal) and `close` (settle then the applier's steps with no session). */
export function conductorSettleVerbs(ctx: ConductorContext): SettleVerbs {
  const { root, options, cycles } = ctx;

  return {
    settle: async (input) => {
      let settledNodeId: string | undefined;
      const settled = await ctx.settleNode(input, (nodeId) => {
        settledNodeId = nodeId;
      });
      // The wash names the node the settle actually closed — the caller's spelling resolved, or the
      // scene's default pick when none was named — so an unnamed settle washes its node's fault too,
      // exactly what the named path has always done.
      if (settledNodeId !== undefined) {
        const warnings = [...warningsOf(settled)];
        await washRelayFault(root, settledNodeId, warnings);
        setWarnings(settled, warnings);
      }
      return settled;
    },

    settlePreview: async (input) => {
      const { cycle, cycleId, nodeId, sig } = await ctx.settleScene(input);
      const { assembly, folders, ctx: pluginContextValue, warnings } = await ctx.pluginContext({ cycle, nodeId, sig, preview: true });
      const settle = await settleClose(root, cycle, nodeId, sig, { homeDir: options.homeDir });
      const target = settle.filled[0]?.id ?? null;
      const offers = await collectOffers('close', pluginContextValue, folders, warnings, true, assembly);
      const plan = await planNext(root, { cycle: cycleId, after: nodeId }, { homeDir: options.homeDir });
      return {
        action: 'settle' as const,
        dry_run: true as const,
        cycle: cycleId,
        node_id: nodeId,
        result: settle.outcome,
        delivered: settle.delivered,
        graph: (settle.delivered ? 'completed' : 'shelved') as 'completed' | 'shelved',
        target,
        filled: settle.filled.map((row) => row.id),
        seam: offers.map((offer) => ({
          plugin: offer.plugin,
          title: offer.title,
          identity: offer.identity,
          note: offer.note,
          why: offer.why,
        })),
        warnings,
        plan,
      };
    },

    close: async (input) => {
      let settledNodeId: string | undefined;
      const settled = await ctx.settleNode(input, (nodeId) => {
        settledNodeId = nodeId;
      });
      const warnings = [...warningsOf(settled)];
      if (settledNodeId !== undefined) await washRelayFault(root, settledNodeId, warnings);
      const cycleId = String(settled.id ?? '');
      await ctx.applySteps(cycleId, { openSessions: false });
      const after = await cycles.show(cycleId);
      // The WARNING lines belong to the record this call hands back: the settle's own reading is carried over.
      setWarnings(after, warnings);
      return after;
    },
  };
}
