import { envSpawnDryRun } from '../env.ts';
import { RecordError } from '../errors.ts';
import type { DispatchRequest, OpenedSession } from '../executor.ts';
import { isFileThere } from '../fs-helpers.ts';
import { assertLedgerInitialized } from '../initledger.ts';
import { launchPromptPath, startedMarkerPath } from '../paths.ts';
import type { NextPlan } from '../plan-types.ts';
import { planNext, promptTextOf, short } from '../planner.ts';
import { dispatchReadinessOf, prepareDispatch } from '../prepare.ts';
import { collectGates } from '../plugins/host.ts';
import { readRelayFaults } from '../relay-faults.ts';
import type { ConductorDispatchInput, ConductorNamespace, DispatchReceipt } from '../conductor.ts';
import { cycleHoldingIds } from '../cycles.ts';
import type { ConductorContext } from './context.ts';
import { setWarnings } from './warnings.ts';

export interface DispatchFaultHook {
  readonly source: string;
  readonly handled: () => void;
}

type DispatchVerbs = Pick<
  ConductorNamespace,
  'next' | 'prepare' | 'dispatch' | 'dispatchPreview' | 'startedHolding'
> & {
  /** Internal dispatch entry allowing `advance` to keep its `source` word without double-recording. */
  dispatchWithFault(input?: ConductorDispatchInput, fault?: DispatchFaultHook): Promise<DispatchReceipt>;
};

/** The planning and dispatch-side verbs: the next plan, material preparation, dispatch and its rehearsal, and started-claim reads. */
export function conductorDispatchVerbs(ctx: ConductorContext): DispatchVerbs {
  const { root, paths, options, executor } = ctx;
  const reviewBlock = async (identity: string | undefined, cycle: string, host: string | undefined) =>
    identity === 'review' && await ctx.reviewFork(cycle, host) === false
      ? 'the acceptance review requires a fork of this line’s planning session on the driving host'
      : undefined;

  async function dispatchWithFault(
    input?: ConductorDispatchInput,
    fault?: DispatchFaultHook,
  ): Promise<DispatchReceipt> {
      // The cell's disk facts come off the one scene reading; the prompt material this call hands over stays `material`.
      const { cycle, cycleId, nodeId, known, material: cell } = await ctx.dispatchScene(input);
      const nodeTitle = String(known.title ?? '');
      // The claim of an earlier dispatch, read first: this cell's session is out already, so there is
      // nothing to open and nothing to write — one executor call here would be a second session.
      if (cell.started) {
        return {
          action: 'already_open',
          cycle: cycleId,
          node_id: nodeId,
          node_title: nodeTitle,
          prompt: launchPromptPath(paths, cycleId, nodeId),
          prompt_text: promptTextOf(nodeId),
        };
      }
      await ctx.refuseBlockedSchedule(cycle);
      const host = await ctx.hostOf(cycle, nodeId, input?.host);
      const reviewReason = await reviewBlock(known.inserted_by, cycleId, host);
      if (reviewReason !== undefined) throw new RecordError('dispatch_blocked', paths.stateJson, reviewReason);
      const {
        assembly,
        folders,
        ctx: pluginContextValue,
        warnings,
      } = await ctx.pluginContext({ cycle, nodeId });
      const reasons = await collectGates('dispatch', pluginContextValue, folders, warnings, false, assembly);
      if (reasons.length > 0) {
        throw new RecordError(
          'dispatch_blocked',
          paths.stateJson,
          `dispatch of node "${nodeId}" is blocked by plugin gate(s):\n` +
            reasons.map((reason) => `  - ${reason}`).join('\n'),
        );
      }
      if (executor === undefined) {
        throw new Error('conductor.dispatch needs an injected executor (RecordOpenOptions.executor)');
      }
      const promptPath = launchPromptPath(paths, cycleId, nodeId);
      let material: { readonly prompt: string; readonly prompt_text: string };
      if (cell.prompt_on_disk) {
        material = { prompt: promptPath, prompt_text: promptTextOf(nodeId) };
      } else {
        const prepared = await prepareDispatch(
          root,
          { cycle: cycleId, node: nodeId },
          ctx.prepareOptions(assembly),
        );
        const slot = prepared.nodes[0];
        if (slot === undefined || slot.node_id !== nodeId) {
          throw new Error(
            `node ${nodeId} is not on this dispatch's list (not in hand, its session is ` +
              'already out, or it already filed a ticket); nothing was prepared',
          );
        }
        material = slot;
      }
      const selection = await ctx.selectionOf(cycle, nodeId, input?.model, input?.effort, host);
      // The final route (a call-time override folded in already) is judged where a catalog is
      // wired: an unlisted route or a contradicted effort rides the receipt as a WARNING line, so
      // the person paying for the session reads the fact before the session runs — never as a
      // refusal invented on this side.
      warnings.push(...(await ctx.selectionWarnings(host, selection)));
      const dryRun = envSpawnDryRun();
      const request: DispatchRequest = {
        cycle: cycleId,
        node: nodeId,
        role: 'execute',
        // The node's own plugin identity, as the record states it: an executor side that needs to
        // tell a plugin-inserted step from a person's reads it here, not off the records again.
        ...(known.inserted_by === undefined ? {} : { inserted_by: known.inserted_by }),
        prompt: material.prompt_text,
        ...(selection.model === undefined ? {} : { model: selection.model }),
        // The effort travels only bound to its model: nothing stated here leaves the model's own
        // default effort in charge, and an executor that only reads `model` never sees a change.
        ...(selection.effort === undefined ? {} : { effort: selection.effort }),
        ...(host === undefined ? {} : { host }),
        ...(dryRun ? { dryRun: true } : {}),
      };
      // The mutual exclusion, judged under the record tree's lock after every gate and every
      // preparation has passed: the claim and the in-flight placeholder are re-read on the disk as
      // it stands now, and the caller that finds neither takes the placeholder by exclusive
      // creation — the winner of that lock is the one call allowed to ask the executor. Two calls
      // (or two processes) that raced on one unstarted cell cannot both come out of here with a
      // session: the loser answers `already_open` instead. A drill opens no session, so it claims
      // nothing: the cell stays dispatchable and a rehearsal never has to be unwound.
      const claim = dryRun ? undefined : await ctx.claimDispatch(cycle, nodeId);
      if (!dryRun && !claim) {
        return {
          action: 'already_open',
          cycle: cycleId,
          node_id: nodeId,
          node_title: nodeTitle,
          prompt: launchPromptPath(paths, cycleId, nodeId),
          prompt_text: promptTextOf(nodeId),
        };
      }
      let session: OpenedSession;
      try {
        session = await executor.dispatch(request);
      } catch (error) {
        // The session did not open: the placeholder goes back so the cell reads dispatchable
        // again (the same disk this call found), and the executor's own error is handed out.
        if (claim) {
          const owned = await ctx.finishDispatch(claim, null).catch(() => false);
          if (owned) {
            await ctx.noteDispatchFault(cycleId, nodeId, error, fault?.source ?? 'dispatch');
          }
          fault?.handled();
        } else if (dryRun) {
          fault?.handled();
        }
        throw error;
      }
      // A receiver can settle before its opener replies. Only the same live hold still needs a
      // started marker. A write failure on that hold must name the session that is already out.
      if (claim) {
        try {
          await ctx.finishDispatch(claim, { warnings });
        } catch (error) {
          throw ctx.claimMissingError(nodeId, session, error);
        }
      }
      const receipt: DispatchReceipt = {
        action: 'opened',
        cycle: cycleId,
        node_id: nodeId,
        node_title: nodeTitle,
        prompt: material.prompt,
        prompt_text: material.prompt_text,
        session,
      };
      setWarnings(receipt, warnings);
      return receipt;
  }

  return {
    next: async (input) => {
      const query = input ?? {};
      const plan = await planNext(root, query, { homeDir: options.homeDir });
      const faults = await readRelayFaults(root);
      const directId = 'node_id' in plan && typeof plan.node_id === 'string' ? plan.node_id : undefined;
      const listIds = 'nodes' in plan && Array.isArray(plan.nodes)
        ? plan.nodes
            .map((item) => (typeof item === 'object' && item !== null && 'node_id' in item && typeof item.node_id === 'string' ? item.node_id : undefined))
            .filter((id): id is string => id !== undefined)
        : [];
      const faultNodeId = [directId, ...listIds].find((id) => id !== undefined && faults[id] !== undefined);
      if (faultNodeId !== undefined) {
        return { ...plan, last_relay_fault: faults[faultNodeId] } as NextPlan;
      }
      return plan;
    },

    prepare: async (input) => {
      const cycle = await ctx.resolveCycle(input?.cycle);
      const cycleId = String(cycle.id ?? '');
      return prepareDispatch(
        root,
        { cycle: cycleId, ...(input?.node === undefined || input.node === '' ? {} : { node: input.node }) },
        ctx.prepareOptions(),
      );
    },

    dispatch: (input) => dispatchWithFault(input),
    dispatchWithFault,

    /**
     * The rehearsal of one dispatch: the same gates (a dispatch-time block is reported, not thrown) and the same
     * eligibility reads (a dispatch-time block and the plan's own refusal are reported in `blocked`,
     * not thrown; a cell whose session is already out reads like the `already_open` the real call
     * answers) and the same resolution chains, with the material only *named*. Nothing is claimed,
     * nothing is landed, and the executor is not asked for a session — a rehearsal is a reading of
     * what the real call would hand over, and `ready` says whether it would hand anything at all.
     */
    dispatchPreview: async (input) => {
      const { cycle, cycleId, nodeId, known, material: cell } = await ctx.dispatchScene(input);
      // The schedule gate is part of what the rehearsal rehearses: it refuses the same way the real call
      // would — the exception itself, not a row in `blocked` (the block is the line's own gate, not a
      // plugin's reason).
      await ctx.refuseBlockedSchedule(cycle);
      const { assembly, folders, ctx: pluginContextValue, warnings } = await ctx.pluginContext({ cycle, nodeId, preview: true });
      const blocked = await collectGates('dispatch', pluginContextValue, folders, warnings, true, assembly);
      const prompt = launchPromptPath(paths, cycleId, nodeId);
      const host = await ctx.hostOf(cycle, nodeId, input?.host);
      const reviewReason = await reviewBlock(known.inserted_by, cycleId, host);
      if (reviewReason !== undefined && !cell.started) blocked.push(reviewReason);
      const selection = await ctx.selectionOf(cycle, nodeId, input?.model, input?.effort, host);
      // The claim of an earlier dispatch is the first gate of the real call (`already_open` — no
      // gates, no preparation after it): the rehearsal names it in `blocked` instead of reading the
      // cell as one a session could still open. The route display stays — it is what the cell
      // carries — but `ready` says the dispatch would open nothing.
      if (cell.started) {
        blocked.push(
          `${short(nodeId)} already has its session out (the started claim is on disk): ` +
            'the real dispatch answers already_open and opens nothing',
        );
      } else if (cell.prompt_on_disk && !cycleHoldingIds(cycle).includes(nodeId)) {
        blocked.push(`cycle "${cycleId}" is no longer holding ${nodeId}; the prompt cannot be dispatched again`);
      } else if (!cell.prompt_on_disk) {
        // The eligibility read the real dispatch runs through its preparation when the material
        // still has to land — the very same read, asked here and reported in `blocked` instead of
        // thrown: a cell whose ticket is already in (or that the plan refuses for any other reason)
        // is never rehearsed as one about to start. A prompt already on disk is the material gate's
        // own answer — that cell dispatches as it stands, and the rehearsal reads it the same way.
        const readiness = await dispatchReadinessOf(root, { cycle: cycleId, node: nodeId }, ctx.prepareOptions(assembly));
        if (!readiness.ready && readiness.reason !== undefined) blocked.push(readiness.reason);
      }
      // The route warnings, from the same judgement the real call rides on its receipt.
      const routeWarnings = await ctx.selectionWarnings(host, selection);
      return {
        action: 'dispatch' as const,
        dry_run: true as const,
        cycle: cycleId,
        node_id: nodeId,
        node_title: String(known.title ?? ''),
        prompt,
        prompt_text: promptTextOf(nodeId),
        material: (cell.prompt_on_disk ? 'on_disk' : 'to_land') as 'on_disk' | 'to_land',
        ready: blocked.length === 0,
        ...(selection.model === undefined ? {} : { model: selection.model }),
        ...(selection.effort === undefined ? {} : { effort: selection.effort }),
        ...(host === undefined ? {} : { host }),
        blocked,
        warnings: [...warnings, ...routeWarnings],
      };
    },

    startedHolding: async (input) => {
      assertLedgerInitialized(paths);
      const cycle = await ctx.resolveCycle(input?.cycle);
      const cycleId = String(cycle.id ?? '');
      return cycleHoldingIds(cycle).filter((nodeId) => isFileThere(startedMarkerPath(paths, cycleId, nodeId)));
    },
  };
}
