import { resolveConfig, selectionForHostOf } from '../config';
import type { ConfigValue, ConfigSelection, KnobSpec } from '../config';
import type { HostPreflightProbe } from '../preflight';
import { cellOf, declOf, group, wordsCell } from './cells';
import { warnLine } from './doors';
import type { PluginContext, PluginFolder } from './types';

/**
 * The route one plugin-inserted node opens on, and what its plugin does when that host is offline.
 *
 * A plugin opts in by declaring the knobs: a `*_host` word, a `*_model` route map, and a
 * `*_on_offline` policy word. The core never names a plugin here — the suffix trio is the whole
 * contract, and the declarations' own kind gates pin what each cell may carry. A plugin that states
 * none of the three (the anchor-bound `review`, for one) routes exactly as it always has.
 *
 * The resolution follows one priority, widest last: the node's own layer (a person's later
 * `config set --node` overwrites this landing on the same file) > the plugin's own `*_host` /
 * `*_model` chain values > the line and project's generic `host` / `model` > the driving host's own
 * default. The generic pair is read **without any node layer**, because the node being closed has no
 * say about the node being inserted; the plugin knobs take no node layer at all, so the context's
 * chain answers them cleanly.
 *
 * When the resolved target is a host other than the driving one, the caller's probe (`preflightHost`,
 * the same seam `conductor.preflight` walks) is asked whether that host is reachable; any `block`
 * check is the offline answer. Offline, the plugin's `*_on_offline` decides:
 *
 * - `skip` (the factory word): this offer is dropped, the main line moves on, and one recognizable
 *   line rides back on the round's warnings — the observation is the caller's to record, never this
 *   layer's;
 * - `fallback`: the node still lands, but on the driving host, and the model is re-resolved for that
 *   host alone (`*_model[drivingHost]` → `model[drivingHost]` → the driving host's own default) — the
 *   offline host's model id is never handed across;
 * - `wait`: the node lands on the original route as if the host were up, and waits there for it.
 *
 * With no probe wired in the process the offline question cannot be asked, and the insertion goes out
 * unchanged (the `wait` shape): detection is the host half's seam, not something this layer guesses.
 */

/** What a plugin's inserted node does when its routed host answers no preflight. */
export type OfflinePolicy = 'skip' | 'fallback' | 'wait';

/** The three policy words, in the order the declaration's vocabulary states them. */
export const OFFLINE_POLICIES: readonly OfflinePolicy[] = ['skip', 'fallback', 'wait'];

/** The suffix trio a declaration carries to opt in: one word per cell, discovered off the knob names. */
export interface PluginRouteKnobs {
  /** The `*_host` knob: the host this plugin's inserted node opens on. */
  readonly host: string;
  /** The `*_model` knob: the host-keyed route map for that node. */
  readonly model: string;
  /** The `*_on_offline` knob: the policy word for an offline target. */
  readonly offline: string;
}

const HOST_SUFFIX = '_host';
const MODEL_SUFFIX = '_model';
const OFFLINE_SUFFIX = '_on_offline';

/** One knob cell's raw shape out of a declaration, or null when the name is not a knob of the folder. */
function knobCellOf(folder: PluginFolder, key: string): Record<string, unknown> | null {
  const knobs = group(declOf(folder) ?? ({} as Record<string, unknown>), 'knobs');
  return cellOf(knobs[key]);
}

/**
 * The routing trio one declaration carries, or null when it states none: the `*_host` cell has to be
 * a word, the `*_model` cell a route map, and the `*_on_offline` cell a word whose vocabulary holds
 * all three policies (a knob that cannot spell the policy is not the policy knob). A trio missing a
 * cell is honored cell by cell — the absent cell simply contributes nothing. The first knob of each
 * suffix wins, in declaration order.
 */
export function routeKnobsOf(folder: PluginFolder): PluginRouteKnobs | null {
  const knobs = group(declOf(folder) ?? ({} as Record<string, unknown>), 'knobs');
  const ending = (suffix: string): string | undefined =>
    Object.keys(knobs).find((key) => key.endsWith(suffix));
  const host = ending(HOST_SUFFIX);
  const model = ending(MODEL_SUFFIX);
  const offline = ending(OFFLINE_SUFFIX);
  if (host === undefined && model === undefined && offline === undefined) return null;
  const shape = (key: string | undefined, want: 'word' | 'routes', every?: readonly string[]): boolean => {
    if (key === undefined) return false;
    const cell = knobCellOf(folder, key);
    if (cell === null || cell.kind !== want) return false;
    if (every === undefined) return true;
    const values = wordsCell(cell.values);
    return values !== undefined && every.every((word) => values.includes(word));
  };
  return {
    host: shape(host, 'word') ? host! : '',
    model: shape(model, 'routes') ? model! : '',
    offline: shape(offline, 'word', OFFLINE_POLICIES) ? offline! : '',
  };
}

/** The route cells this landing writes onto the inserted node's own layer, spelled once. */
export interface InsertRouteOverrides {
  /** The host the node opens on; absent leaves the chain to answer. */
  readonly host?: string;
  /** The host the model selection was resolved for (the key it lands under). */
  readonly modelHost?: string;
  /** The model route itself; absent leaves that host's own default. */
  readonly model?: string;
  /** The thinking effort bound to that model, when the winning selection states one; absent is the model's own default, and it never lands without the model. */
  readonly modelEffort?: string;
}

/** What one offer's routing decided: land as ever, land on written overrides, land on the driving host, or not at all. */
export type InsertRouteVerdict =
  | { readonly kind: 'none' }
  | { readonly kind: 'apply'; readonly route: InsertRouteOverrides }
  | { readonly kind: 'skip'; readonly target: string; readonly key: string }
  | {
      readonly kind: 'fallback';
      readonly target: string;
      readonly key: string;
      readonly route: InsertRouteOverrides;
    };

/** The inputs of one offer's route resolution: the scene the caller already holds, plus the probe seam. */
export interface InsertRouteInput {
  readonly root: string;
  /** The line the insertion lands into (the generic host / model read takes its layer). */
  readonly cycleId: string;
  /** The offering plugin's folder (the trio is read off its declaration). */
  readonly folder: PluginFolder;
  /** The round's context: its `knob` answers the plugin knobs' whole chain. */
  readonly ctx: PluginContext;
  /** The merged knob table of the round (the generic pair is read through it). */
  readonly declaredKnobs: Readonly<Record<string, KnobSpec>>;
  /** The machine layer's home, as every chain read takes it. */
  readonly homeDir?: string;
  /** The harness this process is; absent, no target can be judged foreign. */
  readonly drivingHost?: string;
  /** The reachability seam (`preflightHost`); absent, the offline question is never asked. */
  readonly probe?: HostPreflightProbe;
  /** Where a probe that raised leaves its line (a seam fault, never a silent one). */
  readonly warnings: string[];
}

/** A word value that is really a word, or undefined. */
function wordOf(value: ConfigValue | null | undefined): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** The policy word in force, read tolerantly: anything but the two named answers is the factory `skip`. */
function policyOf(value: ConfigValue | null | undefined, key: string): { policy: OfflinePolicy; key: string } {
  const policy: OfflinePolicy = value === 'fallback' ? 'fallback' : value === 'wait' ? 'wait' : 'skip';
  return { policy, key };
}

/** The bound selection one map states for one host — the model, and the effort bound to it — or undefined when it states none for it. */
function selectionFor(
  map: ConfigValue | null | undefined,
  host: string | undefined,
  drivingHost: string | undefined,
): ConfigSelection | undefined {
  return selectionForHostOf(map, host, drivingHost);
}

/**
 * One offer's route verdict. `apply` carries only the cells that actually resolved — a landing with
 * nothing to write is spelled `none` here, so the caller never passes an empty override down. The
 * offline question runs only for a target that is neither absent nor the driving host itself.
 */
export async function resolveInsertRoute(input: InsertRouteInput): Promise<InsertRouteVerdict> {
  const { root, cycleId, folder, ctx, declaredKnobs, homeDir, drivingHost, probe, warnings } = input;
  const knobs = routeKnobsOf(folder);
  if (knobs === null) return { kind: 'none' };

  // The plugin's own cells off the round's chain. These knobs take no node layer, so the node being
  // closed cannot color them; the trio's keys are read by name, absent cells answering null.
  const pluginHost = knobs.host === '' ? undefined : wordOf(await ctx.knob(knobs.host));
  const pluginModel = knobs.model === '' ? null : await ctx.knob(knobs.model);
  const offline = knobs.offline === ''
    ? { policy: 'skip' as OfflinePolicy, key: '' }
    : policyOf(await ctx.knob(knobs.offline), knobs.offline);

  // The generic pair, read without a node layer: the node being closed routes itself, and has no
  // word about the node being inserted. The line layer is the narrowest one asked here.
  const chain = await resolveConfig(root, { homeDir, declaredKnobs, cycle: cycleId });
  const genericHost = wordOf(chain['host']?.value);
  const genericModel = chain['model']?.value ?? null;

  const target = pluginHost ?? genericHost;
  const modelHost = target ?? drivingHost;
  // The bound selection for the host this node really opens on: the plugin's own map first, then the
  // generic one. Model and effort come back together — an effort travels only while bound to its
  // model, and a model restated without one lands at the new model's own default.
  const selection =
    modelHost === undefined
      ? undefined
      : (selectionFor(pluginModel, modelHost, drivingHost) ?? selectionFor(genericModel, modelHost, drivingHost));
  const model = selection?.model;

  const foreign = target !== undefined && target !== drivingHost;
  if (foreign && probe !== undefined) {
    const asked = await hostOfflineOf(probe, target, root, model, warnings, folder.name);
    if (asked.offline) {
      if (offline.policy === 'skip') {
        return { kind: 'skip', target, key: offline.key };
      }
      if (offline.policy === 'fallback') {
        // Re-resolve for the driving host alone: the plugin's map first, then the generic one, then
        // nothing — the driving host's own default. The offline host's selection never crosses over.
        const fallbackSelection =
          drivingHost === undefined
            ? undefined
            : (selectionFor(pluginModel, drivingHost, drivingHost) ?? selectionFor(genericModel, drivingHost, drivingHost));
        return {
          kind: 'fallback',
          target,
          key: offline.key,
          route: {
            ...(drivingHost === undefined ? {} : { host: drivingHost }),
            ...(fallbackSelection === undefined || drivingHost === undefined
              ? {}
              : {
                  modelHost: drivingHost,
                  model: fallbackSelection.model,
                  ...(fallbackSelection.effort === undefined ? {} : { modelEffort: fallbackSelection.effort }),
                }),
          },
        };
      }
      // `wait`: land on the original route and let the node wait for its host.
    }
  }

  const route: InsertRouteOverrides = {
    ...(target === undefined ? {} : { host: target }),
    ...(selection === undefined || modelHost === undefined
      ? {}
      : {
          modelHost,
          model: selection.model,
          ...(selection.effort === undefined ? {} : { modelEffort: selection.effort }),
        }),
  };
  if (route.host === undefined && route.model === undefined) return { kind: 'none' };
  return { kind: 'apply', route };
}

/** Whether the target host answers: any `block` check is offline; a probe that raised is a seam fault, judged usable, and named on the warnings. */
async function hostOfflineOf(
  probe: HostPreflightProbe,
  host: string,
  root: string,
  model: string | undefined,
  warnings: string[],
  plugin: string,
): Promise<{ readonly offline: boolean }> {
  try {
    const checks = await probe({
      host,
      workspaceRoot: root,
      ...(model === undefined ? { models: [] as readonly string[] } : { models: [model] }),
      nodeIds: [],
      unselected: [],
    });
    return { offline: checks.some((check) => check.severity === 'block') };
  } catch (error) {
    warnings.push(warnLine(plugin, 'could not probe its target host', error));
    return { offline: false };
  }
}

/** The policy cell a line names: the knob that stated it, or the factory word when none did. */
function policyCellOf(key: string, policy: OfflinePolicy): string {
  return key === '' ? `policy ${policy} (factory default)` : `${key}=${policy}`;
}

/** The recognizable line a skipped round leaves: the plugin, the offline host, the policy word. */
export function offlineSkipLine(plugin: string, verdict: { readonly target: string; readonly key: string }): string {
  return warnLine(
    plugin,
    "skipped this round's insert",
    `target host ${JSON.stringify(verdict.target)} is offline (${policyCellOf(verdict.key, 'skip')})`,
  );
}

/** The recognizable line a fallback leaves: the offline host, the policy word, and where the node really opens. */
export function offlineFallbackLine(
  plugin: string,
  verdict: { readonly target: string; readonly key: string; readonly route: InsertRouteOverrides },
): string {
  const route = verdict.route;
  const model = route.model === undefined ? '' : ` with model ${JSON.stringify(route.model)}`;
  return warnLine(
    plugin,
    'fell back to the driving host',
    `target host ${JSON.stringify(verdict.target)} is offline (${policyCellOf(verdict.key, 'fallback')}); ` +
      `the node opens on ${JSON.stringify(route.host ?? '')}${model}`,
  );
}
