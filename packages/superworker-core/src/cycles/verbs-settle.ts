import { nowSeconds } from '../clock.ts';
import { unlinkWithRetry } from '../fs-helpers.ts';
import { normalizeWordList, readNodeTable, resolveNodeId } from '../graph.ts';
import type { CycleCloseInput, CyclesNamespace } from '../ledger.ts';
import { startedMarkerPath } from '../paths.ts';
import { writeHandoffTicket } from '../signals.ts';
import { cycleHoldingOf, cycleRecordOrRefuse, holdingIds } from '../state.ts';
import type { CycleRecord } from '../types.ts';
import type { CycleContext } from './context.ts';
import {
  VALID_NODE_RESULTS,
  cycleNodesOf,
  deliveredNodeRefusal,
  notHoldingError,
  setHolding,
  setNodes,
  viewOf,
} from './record.ts';

type LineSettleVerbs = Pick<CyclesNamespace, 'hold' | 'close' | 'retry'>;

/** The claim and settlement verbs: claiming one node or a batch onto a line, settling a walked step and re-running a step. */
export function cycleSettleVerbs(ctx: CycleContext): LineSettleVerbs {
  const { paths } = ctx;

  return {
    async hold(id: string, nodes: string | readonly string[]): Promise<CycleRecord> {
      // One claim or a batch: the whole batch lands or none of it does — a node another line holds,
      // or one colored into another line's subgraph, stops the call before anything is written.
      // The one normalization of an id list (`normalizeWordList`), as `start` and `attach` use it.
      const wanted = normalizeWordList(typeof nodes === 'string' ? [nodes] : nodes);
      if (wanted.length === 0) {
        throw new Error('hold needs at least one node id; nothing was changed.');
      }
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        const holding = cycleHoldingOf(record);
        const colored = cycleNodesOf(record);
        const now = nowSeconds();
        // The claim is a claim on work: the node has to be on the graph, and not delivered — a
        // delivered node is history, and a claim on it would strand a cell no session may run.
        const { nodes: graph } = await readNodeTable(paths);
        const keys = wanted.map((node) => resolveNodeId(node, graph));
        for (const key of keys) {
          const row = graph[key]!;
          if ((row.status ?? 'todo') === 'completed') {
            throw deliveredNodeRefusal(String(record.id), key);
          }
          ctx.refuseColorConflict(ledger, id, key);
          if (!holding.some((item) => item.id === key)) {
            holding.push({ id: key, since: now });
          }
          // The claim colors the node in: explicit ownership is the one path to scheduling, and a claim
          // is as explicit as it gets. The one dedupe is `setNodes`' normalization below — the key comes
          // from `resolveNodeId`, so it is already the graph's own spelling.
          colored.push(key);
        }
        setHolding(record, holding);
        setNodes(record, colored);
        record.updated_at = now;
        await ctx.writeState(ledger);
        return viewOf(record);
      });
    },

    async close(id: string, input: CycleCloseInput): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        if (!VALID_NODE_RESULTS.includes(input.result)) {
          throw new Error(
            `result must be one of ${JSON.stringify([...VALID_NODE_RESULTS].sort())}`,
          );
        }
        const holding = cycleHoldingOf(record);
        const item = holding.find((entry) => entry.id === input.node);
        if (item === undefined) {
          // The same coded refusal the settle gate and the ticket gate throw (`notHoldingError`): one absence, one error face.
          throw notHoldingError(paths, record, input.node, '; nothing was changed.');
        }
        const now = nowSeconds();
        // One settle lands one entry: who, from when to when, and with what result. The handoff ticket is not written here (a conductor-layer action).
        record.path = [...(record.path ?? []), {
          node: input.node,
          started_at: item.since,
          ended_at: now,
          result: input.result,
        }];
        setHolding(record, holding.filter((entry) => entry.id !== input.node));
        record.updated_at = now;
        await ctx.writeState(ledger);
        return viewOf(record);
      });
    },

    async retry(id: string, node?: string, options?: { drop?: boolean; summary?: string }): Promise<CycleRecord> {
      return ctx.mutate(async (ledger) => {
        const record = cycleRecordOrRefuse(paths, ledger, id);
        // The default step: the single one in hand, otherwise the one walked most recently; with neither there is nothing to re-run.
        let target = node;
        if (target === undefined || target === null) {
          const holding = holdingIds(record);
          if (holding.length === 1) target = holding[0]!;
          else {
            const steps = record.path ?? [];
            const last = steps[steps.length - 1];
            if (last !== undefined && last.node) target = last.node;
          }
        }
        if (target === undefined || target === null || target === '') {
          throw new Error(`cycle "${id}" has no node to retry (nothing in hand, nothing walked)`);
        }
        // A step the caller names is resolved and judged before anything moves: the spelling becomes
        // the graph's own id (`resolveNodeId`), and the step must be this line's — in hand or already
        // walked. A retry of work this line never claimed would clear a ticket and write a pending
        // one under a name no settle of this line can answer, while the call reported success.
        if (node !== undefined && node !== null) {
          const { nodes: graph } = await readNodeTable(paths);
          const key = resolveNodeId(target, graph);
          const walked = (record.path ?? []).some((step) => step?.node === key);
          if (!holdingIds(record).includes(key) && !walked) {
            throw notHoldingError(paths, record, key, '; nothing was changed.');
          }
          target = key;
        }
        // A re-run only clears the ticket: the old one is taken down and rewritten as pending (the marker a
        // re-run leaves, which the read side waits on as a blocker). The line account is not changed by one
        // character — claiming again goes through hold, and the two jobs each keep to one place.
        await ctx.dropSignal(id, target);
        // `drop` is the retry a dead session needs: no ticket left at all, and the claim goes with it. The
        // claim is what makes a dispatch answer `already_open`, so leaving it behind strands the cell — the
        // plan waits on the pending ticket, and dispatching it again refuses on a session that is gone.
        if (options?.drop === true) {
          await unlinkWithRetry(startedMarkerPath(paths, id, target));
          return viewOf(record);
        }
        // The ticket is rewritten through the one construction and landing (`writeHandoffTicket`):
        // the caller's sentence when one was given, the plain note otherwise — a retry's ticket is
        // what the next reader of this line reads as the step's own words.
        await writeHandoffTicket(paths, id, target, {
          status: 'pending',
          summary:
            options?.summary !== undefined && options.summary !== ''
              ? options.summary
              : 'Node restarted (previous signal cleared)',
        });
        return viewOf(record);
      });
    },
  };
}
