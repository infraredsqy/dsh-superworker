import { isJsonObject } from '../fs-helpers.ts';
import { assertLedgerInitialized } from '../initledger.ts';
import { withLedgerLock } from '../ledgerlock.ts';
import { pluginAssemblyOf } from '../plugins/assembly.ts';
import { ticketReadings } from '../prepare.ts';
import { writeHandoffTicket } from '../signals.ts';
import type { ConductorNamespace } from '../conductor.ts';
import { cycleHoldingIds, notHoldingError, VALID_NODE_RESULTS } from '../cycles.ts';
import type { ConductorContext } from './context.ts';

type HandoffVerbs = Pick<ConductorNamespace, 'handoff' | 'handoffForm'>;

/** The ticket verbs: writing one handoff ticket and reading the ticket shape this line asks for. */
export function conductorHandoffVerbs(ctx: ConductorContext): HandoffVerbs {
  const { root, paths, options } = ctx;

  return {
    handoff: async (input) => {
      assertLedgerInitialized(paths);
      const cycleId = input?.cycle;
      const nodeId = input?.node;
      if (typeof cycleId !== 'string' || cycleId === '' || typeof nodeId !== 'string' || nodeId === '') {
        throw new TypeError('conductor.handoff needs { cycle, node, status, summary } (outputs optional)');
      }
      const status = input.status;
      if (!VALID_NODE_RESULTS.includes(status)) {
        throw new Error(
          `a ticket's status must be one of ${JSON.stringify([...VALID_NODE_RESULTS].sort())}; ` +
            'a `pending` ticket is the mark a retry leaves behind (ledger.cycles.retry), ' +
            'not one a session files',
        );
      }
      const summary = input.summary;
      if (typeof summary !== 'string') {
        throw new TypeError('conductor.handoff needs a one-line summary (a string)');
      }
      const outputs = input.outputs ?? {};
      if (!isJsonObject(outputs)) {
        throw new TypeError('conductor.handoff outputs must be a JSON object');
      }
      // Two gates first, and the refusal writes nothing: the line must exist and the node must be on its
      // claim list — a ticket vouching for work nobody ran is worse than no ticket. The refusal is the one
      // not_holding error (`notHoldingError`).
      const cycle = await ctx.resolveCycle(cycleId);
      // The caller's spelling becomes the graph's own id before any gate or write reads it — the same
      // unique-prefix reading a dispatch or a settle takes (`heldNodeId`, `resolveNodeKey`), so an
      // eight-character citation hands in and the ticket lands under the full id. A spelling that
      // names nothing falls through as it came, and the holding gate refuses it by its own word.
      const resolvedNodeId = await ctx.heldNodeId(cycle, nodeId);
      if (!cycleHoldingIds(cycle).includes(resolvedNodeId)) {
        throw notHoldingError(
          paths,
          cycle,
          resolvedNodeId,
          '; nothing was written. A node this line already closed out is the usual reason: ' +
            'put it back in play and pin the line on it again.',
        );
      }
      // The claim check and the ticket write stand together under the record tree's lock, and the
      // holding is read again on the disk as it stands now — the same inside-the-lock re-read a
      // settle judges its gates by. A settle that concurrently takes the claim down can no longer
      // have a ticket written over the gap: whichever call holds the lock sees the one disk.
      return withLedgerLock(paths, async () => {
        const line = await ctx.resolveCycle(cycleId);
        if (!cycleHoldingIds(line).includes(resolvedNodeId)) {
          throw notHoldingError(
            paths,
            line,
            resolvedNodeId,
            '; nothing was written. A node this line already closed out is the usual reason: ' +
              'put it back in play and pin the line on it again.',
          );
        }
        // The ticket's six keys land in the fixed shape and key order (`writeHandoffTicket` — the one
        // construction and landing a ticket has, shared with the re-run's pending mark); the write is
        // atomic, and a second ticket for the same node is legitimate (a session changing its own
        // answer overwrites it just the same).
        return writeHandoffTicket(paths, cycleId, resolvedNodeId, {
          status,
          summary,
          outputs: outputs as Record<string, unknown>,
        });
      });
    },

    handoffForm: async (input) => {
      const cycle = await ctx.resolveCycle(input?.cycle);
      const cycleId = String(cycle.id ?? '');
      const rawNode = input?.node === undefined || input.node === '' ? undefined : String(input.node);
      const nodeId = rawNode === undefined ? undefined : await ctx.heldNodeId(cycle, rawNode);
      const folders = await pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins).folders();
      // The reading slots are the ones this line asks for, resolved on the same chain the close judges with:
      // with a node named (full id or unique short prefix), that node's own layer counts too.
      const readings = await ticketReadings(root, folders, {
        homeDir: options.homeDir,
        cycle: cycleId,
        ...(nodeId === undefined ? {} : { node: nodeId }),
      });
      return { cycle: cycleId, readings: readings.map((slot) => ({ key: slot.key, ask: slot.ask })) };
    },
  };
}
