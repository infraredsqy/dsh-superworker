import { isJsonObject } from '../fs-helpers.ts';
import type { CycleHolder, CyclePolicySet, CyclesNamespace, CycleStanding } from '../ledger.ts';
import { readHandoffTicket } from '../signals.ts';
import { cycleHoldingOf, cycleRecordOrRefuse } from '../state.ts';
import type { CycleRecord } from '../types.ts';
import type { CycleContext } from './context.ts';
import {
  cycleViewFromLedger,
  cycleWalkedIn,
  resolveDefaultCycle,
  severalRunningCyclesSentence,
  viewOf,
} from './record.ts';

type LineReadVerbs = Pick<
  CyclesNamespace,
  'list' | 'current' | 'show' | 'holder' | 'policies' | 'standing'
>;

/** The read-only line-account verbs: listing, the default line, one line's show, holder, policies and one node's standing. */
export function cycleReadVerbs(ctx: CycleContext): LineReadVerbs {
  const { paths } = ctx;

  return {
    async list(): Promise<CycleRecord[]> {
      const { cycles } = await ctx.readState();
      return cycles.map((record) => viewOf(record));
    },

    async current(): Promise<CycleRecord | null> {
      const ledger = await ctx.readState();
      const pick = resolveDefaultCycle(ledger);
      if (pick.kind === 'several') {
        throw new Error(severalRunningCyclesSentence(pick.ids));
      }
      if (pick.kind === 'none') return null;
      return viewOf(pick.cycle);
    },

    async show(id: string): Promise<CycleRecord> {
      return cycleViewFromLedger(paths, await ctx.readState(), id);
    },

    /**
     * Which line holds one node now, and which lines have already walked it. One record judgement, in
     * one place: the same reading the closing gate asks (`holding` / `path`), handed back to whoever
     * has to say it in words. A read verb: no lock, no write.
     */
    async holder(node: string): Promise<CycleHolder> {
      const { cycles } = await ctx.readState();
      const lines = cycles.map((record) => viewOf(record));
      const holders = lines.filter((line) => cycleHoldingOf(line).some((item) => item.id === node));
      const closedOn = cycleWalkedIn(lines, node);
      return {
        holders,
        closedOn,
        lines,
      };
    },

    /** One line's effective policy set: the folded defaults, then whatever this line states, with the width and the route the chain answers for. */
    async policies(id: string): Promise<CyclePolicySet> {
      const ledger = await ctx.readState();
      const record = cycleRecordOrRefuse(paths, ledger, id);
      return ctx.policySetOf(record, id);
    },

    /**
     * One node's standing in one line: whether this line holds it now (with the claim's moment), walked
     * it before (the most recent step naming it), or knows nothing about it -- plus the ticket on disk
     * for that (line, node), read as it is. A read verb: no lock, no init gate, not one byte written.
     */
    async standing(id: string, node: string): Promise<CycleStanding> {
      const ledger = await ctx.readState();
      const record = cycleRecordOrRefuse(paths, ledger, id);
      const standing: CycleStanding = { cycle: id, node, standing: 'nothing', signal: null };
      const held = cycleHoldingOf(record).find((item) => item.id === node);
      if (held !== undefined) {
        standing.standing = 'holding';
        standing.since = held.since ?? null;
      } else {
        const steps = record.path ?? [];
        const step = [...steps].reverse().find((item) => item.node === node);
        if (step !== undefined) {
          const raw = step as unknown as Record<string, unknown>;
          standing.standing = 'walked';
          standing.step = {
            result: step.result,
            started_at: (raw.started_at as string | null | undefined) ?? null,
            ended_at: (raw.ended_at as string | null | undefined) ?? null,
          };
        }
      }
      const reading = await readHandoffTicket(paths, id, node);
      if (reading.kind !== 'absent') {
        const ticket = reading.ticket;
        const outputs = ticket.outputs;
        standing.signal = {
          status: String(ticket.status ?? ''),
          summary: String(ticket.summary ?? ''),
          outputs: isJsonObject(outputs) ? outputs : null,
        };
      }
      return standing;
    },
  };
}
