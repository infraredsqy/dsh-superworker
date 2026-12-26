import type {
  AdvanceReceipt,
  ConductorAdvanceInput,
  ConductorDispatchInput,
  DispatchReceipt,
} from '../conductor.ts';
import { normalizeNamedSelection, type ConductorContext } from './context.ts';
import type { DispatchFaultHook } from './dispatch.ts';

/**
 * The whole step: fill the line's free slots, hand the cells in hand to the executor, and park a line that
 * stopped with nothing left. This is the one composed word of this namespace, and its name says so — it is
 * `close`'s steps plus the session, called as one thing by a person, the relay and the shell alike.
 *
 * It does not settle anything: a line advances on the state it reads, and the node whose work ended is
 * recorded by `settle` (or by `close`, which settles and then takes these same steps without a session).
 */
export function createAdvanceVerb(
  ctx: ConductorContext,
  dispatchWithFault: (input?: ConductorDispatchInput, fault?: DispatchFaultHook) => Promise<DispatchReceipt>,
): (input?: ConductorAdvanceInput) => Promise<AdvanceReceipt> {
  return async (input) => {
    const explicit = normalizeNamedSelection(ctx.paths.stateJson, input?.model, input?.effort);
    const cycle = await ctx.resolveCycle(input?.cycle);
    const cycleId = String(cycle.id ?? '');
    const shared = {
      ...(explicit?.model === undefined ? {} : { model: explicit.model }),
      ...(explicit?.effort === undefined ? {} : { effort: explicit.effort }),
      ...(input?.host === undefined ? {} : { host: input.host }),
    };
    return ctx.applySteps(cycleId, {
      openSessions: input?.openSessions !== false,
      dispatch: (nodeId, skipFault) =>
        dispatchWithFault({ cycle: cycleId, node: nodeId, ...shared }, { source: 'advance', handled: skipFault }),
    });
  };
}
