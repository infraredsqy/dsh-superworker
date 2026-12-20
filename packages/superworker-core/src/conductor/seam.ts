import { messageOf } from '../fs-helpers.ts';
import { short } from '../graph.ts';
import type { ConductorNamespaceOptions } from '../conductor.ts';
import type { DagNamespace, CyclesNamespace } from '../ledger.ts';
import { warnLine } from '../plugins/context.ts';
import { applyInsertion } from '../plugins/insertion.ts';
import {
  offlineFallbackLine,
  offlineSkipLine,
  resolveInsertRoute,
  type InsertRouteOverrides,
} from '../plugins/routing.ts';
import { declaredKnobSpecs } from '../plugins/tables.ts';
import { dismissPluginEvent, recordPluginEvent } from '../plugin-events.ts';
import type { PluginEventInput } from '../plugin-events.ts';
import type { NormalizedOffer, PluginContext, PluginFolder } from '../plugins/types.ts';

/**
 * The seam landing family: the one place an offer a close seam or a drain seam collected becomes
 * work on the graph — the route question asked first (a skip answers before anything touches the
 * graph, a fallback rewrites the route), the insertion applied with the seam's own anchors, a
 * landed node colored into its line even when the rest of its landing fails, and the degradation
 * event slots written and washed beside it. Split out of the conductor context (`conductor/context.ts`)
 * so the context stays the scene, the gates and the orchestration, and the landing lives on its own.
 */

/** What the landing needs of the context that builds it: the root, the two namespaces and the options bag. */
export interface SeamLandingDeps {
  readonly root: string;
  readonly dag: DagNamespace;
  readonly cycles: CyclesNamespace;
  readonly options: ConductorNamespaceOptions;
}

export interface SeamLanding {
  /**
   * Land every offer one seam collected, inside the settle's transaction: each insertion is applied with
   * the seam's own anchors (the close seam's closed node and the node this close would have opened next,
   * the drain seam's sinks), its node colors into this line's subgraph, and a landing that fails after the
   * node was added is contained here — a landed node is this line's work, never left reading `unassigned`,
   * and the failure folds to one WARNING line.
   *
   * `onInserted` is the caller's count: it is called the moment `dag.add` lands the node, because a node on
   * the graph is an insertion even when the rest of that landing fails, so the drain gate must see it.
   */
  landOffers(
    cycleId: string,
    offers: readonly NormalizedOffer[],
    anchors: { readonly closed: string | readonly string[] | null; readonly target: string | null },
    ctx: PluginContext,
    folders: readonly PluginFolder[],
    warnings: string[],
    onInserted: () => void,
  ): Promise<void>;
}

/** Build the seam landing one conductor context lands its offers through. */
export function createSeamLanding(deps: SeamLandingDeps): SeamLanding {
  const { root, dag, cycles, options } = deps;

  async function landOffers(
    cycleId: string,
    offers: readonly NormalizedOffer[],
    anchors: { readonly closed: string | readonly string[] | null; readonly target: string | null },
    ctx: PluginContext,
    folders: readonly PluginFolder[],
    warnings: string[],
    onInserted: () => void,
  ): Promise<void> {
    // One merged knob table and one folder map for the whole landing: each offer's route question is
    // answered off the same picture, and a plugin that states no routing trio lands as it always has.
    const declaredKnobs = declaredKnobSpecs(folders);
    const byName = new Map(folders.map((folder) => [folder.name, folder] as const));
    for (const offer of offers) {
      const landed: string[] = [];
      try {
        // The route question first, the landing second: a skip answers before anything touches the
        // graph, a fallback rewrites the route, and both leave one recognizable line on the round's
        // warnings — the observation is data on the returned record, never a fault of the plugin.
        const folder = byName.get(offer.plugin);
        let route: InsertRouteOverrides | undefined;
        // Whether this round degraded (a skip answered, or a fallback rewrote the route): a
        // degraded round wrote its event slot and must not wash it; a clean trigger washes the
        // slot instead, so a slot says "the last trigger degraded" and lives until the same
        // plugin lands cleanly in this cycle again.
        let degraded = false;
        if (folder !== undefined) {
          const verdict = await resolveInsertRoute({
            root,
            cycleId,
            folder,
            ctx,
            declaredKnobs,
            homeDir: options.homeDir,
            ...(options.drivingHost === undefined ? {} : { drivingHost: options.drivingHost }),
            ...(options.preflightHost === undefined ? {} : { probe: options.preflightHost }),
            warnings,
          });
          if (verdict.kind === 'skip') {
            warnings.push(offlineSkipLine(offer.plugin, verdict));
            await notePluginEvent({
              kind: 'skipped',
              cycle: cycleId,
              plugin: offer.plugin,
              targetHost: verdict.target,
              node: eventNodeOf(anchors),
            });
            continue;
          }
          if (verdict.kind === 'fallback') {
            warnings.push(offlineFallbackLine(offer.plugin, verdict));
            degraded = true;
            await notePluginEvent({
              kind: 'fallback',
              cycle: cycleId,
              plugin: offer.plugin,
              targetHost: verdict.target,
              ...(verdict.route.host === undefined ? {} : { actualHost: verdict.route.host }),
              node: eventNodeOf(anchors),
            });
          }
          if (verdict.kind === 'apply' || verdict.kind === 'fallback') route = verdict.route;
        }
        const applied = await applyInsertion(root, dag, offer, anchors.closed, anchors.target, {
          onAdded: (id) => {
            onInserted();
            landed.push(id);
          },
          ...(route === undefined ? {} : { route }),
        });
        await cycles.attach(cycleId, applied.nodeId);
        if (!degraded) await washPluginEvent(cycleId, offer.plugin);
      } catch (error) {
        // The aftermath of a half-landed insertion: the node is on the graph but uncolored, so the catch
        // colors it in anyway — a landed node belongs to the line, never to nobody (uncolored, the
        // subgraph would read finished and the same round would read the milestone over work nobody owns).
        // The plugin's failure itself still folds to a WARNING line. The recovery coloring is
        // tolerance too: each attach fails into its own WARNING line and never replaces the plugin
        // error this round is already reporting — a recovery that threw over it would abort the
        // whole settle round the plugin's failure was folded into.
        for (const id of landed) {
          try {
            await cycles.attach(cycleId, id);
          } catch (attachError) {
            warnings.push(
              `WARNING: coloring landed node ${short(id)} into cycle "${cycleId}" failed: ${messageOf(attachError)}`,
            );
          }
        }
        warnings.push(warnLine(offer.plugin, 'failed', error));
      }
    }
  }

  /**
   * The degradation-event write as the landing rides it: a refusal of the machine-local slot is
   * never the settle's own error — the recognizable WARNING line is the round's account, and the
   * slot is bounded observability beside it.
   */
  async function notePluginEvent(input: PluginEventInput): Promise<void> {
    try {
      await recordPluginEvent(root, input);
    } catch {
      // The slot is bounded, machine-local observability; a write refusal here must not abort
      // the settle round it merely observes.
    }
  }

  /** The slot wash a clean trigger rides, under the same never-throwing reading. */
  async function washPluginEvent(cycleId: string, plugin: string): Promise<void> {
    try {
      await dismissPluginEvent(root, cycleId, plugin);
    } catch {
      // A slot that cannot be washed now is washed by the next clean trigger or a consumer's dismiss.
    }
  }

  /**
   * The node whose close asked one offer, as the event's `node` cell names it: the close seam's
   * single closed node, or — the drain seam hangs its insertions behind every sink — the first
   * sink in the reading's order.
   */
  function eventNodeOf(anchors: { readonly closed: string | readonly string[] | null }): string {
    if (typeof anchors.closed === 'string') return anchors.closed;
    return anchors.closed?.[0] ?? '';
  }

  return { landOffers };
}
