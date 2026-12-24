import { resolveConfig, selectionForHostOf, type KnobSpec } from './config';
import type { HostModelsReading } from './hosts/types';
import { cycleHost } from './cycles';
import { isJsonObject, messageOf } from './fs-helpers';
import { readGraphSnapshot } from './graph';
import { readJsonFile } from './jsonio';
import { hostCapabilityPath, recordPaths, type RecordPaths } from './paths';
import { pluginAssemblyOf } from './plugins/assembly';
import type { CycleRecord } from './types';

export type PreflightSeverity = 'ok' | 'warn' | 'block';

export interface HostPreflightCheck {
  readonly check: string;
  readonly severity: PreflightSeverity;
  readonly summary: string;
  readonly remediation?: string;
}

export interface HostPreflightInput {
  readonly host: string;
  readonly workspaceRoot: string;
  readonly models: readonly string[];
  /**
   * The bound selections behind `models` — the model with the thinking effort bound to it, when one
   * is — deduped in first-seen order. Absent means no node of this group states a bound effort; a
   * probe that judges efforts against its host's catalog reads them here, and one that only knows
   * models keeps reading `models` and never sees a change.
   */
  readonly selections?: readonly { readonly model: string; readonly effort?: string }[];
  readonly nodeIds: readonly string[];
}

export type HostPreflightProbe = (input: HostPreflightInput) => Promise<readonly HostPreflightCheck[]>;

export interface CyclePreflightHostReport {
  readonly host: string;
  readonly nodes: readonly string[];
  readonly models: readonly string[];
  readonly checks: readonly HostPreflightCheck[];
}

export interface CyclePreflightReport {
  readonly cycle: string;
  readonly ok: boolean;
  readonly status: PreflightSeverity;
  readonly workspaceRoot: string;
  readonly hosts: readonly CyclePreflightHostReport[];
}

export interface CyclePreflightOptions {
  readonly homeDir?: string;
  readonly drivingHost?: string;
  readonly preflightHost?: HostPreflightProbe;
  /**
   * The host model catalog seam, when the caller holds one: asked once per host, it answers the
   * `/models` reading (or `null` when that host has no catalog here). Wired, a configured thinking
   * effort is judged against the catalog — a model that names its `efforts` list and does not
   * include the configured one is a `warn` check naming both. Unwired, or answered without the
   * catalog, the effort list, or the model itself, nothing is judged: the lenient reading that
   * never turns a missing catalog into a false alarm.
   */
  readonly modelsCatalog?: (host: string) => Promise<HostModelsReading | null>;
  readonly pluginsDir?: string;
  readonly disabledPlugins?: readonly string[];
  readonly declaredKnobs?: Readonly<Record<string, KnobSpec>>;
  /** Explicit override for whether the driving host can fork a review session. */
  readonly forkCapable?: boolean;
}

async function canForkReviewSession(
  paths: RecordPaths,
  options: CyclePreflightOptions,
): Promise<boolean> {
  if (options.forkCapable !== undefined) return options.forkCapable;
  let stated: Record<string, unknown> = {};
  let hasStatement = false;
  try {
    const read = await readJsonFile(hostCapabilityPath(paths), 'host capability');
    if (read.kind === 'present' && isJsonObject(read.value)) {
      stated = read.value;
      hasStatement = true;
    }
  } catch {
    // Unreadable capability file is treated as not stated.
  }
  if (hasStatement) {
    if (stated.fork === false) return false;
    if (stated.fork === true) {
      if (
        options.drivingHost !== undefined
        && typeof stated.host === 'string'
        && stated.host !== ''
        && stated.host !== options.drivingHost
      ) {
        return options.drivingHost === 'dsh';
      }
      return true;
    }
  }
  return options.drivingHost === 'dsh';
}

function worstSeverity(severities: readonly PreflightSeverity[]): PreflightSeverity {
  if (severities.includes('block')) return 'block';
  if (severities.includes('warn')) return 'warn';
  return 'ok';
}

/**
 * Read-only preflight over all unfinished nodes in a cycle, grouped by effective host.
 * Never mutates records or starts sessions; external host checks run only through the
 * caller-supplied `preflightHost` probe.
 */
export async function preflightCycle(
  root: string,
  cycle: CycleRecord,
  options: CyclePreflightOptions = {},
): Promise<CyclePreflightReport> {
  const paths = recordPaths(root);
  const cycleId = String(cycle.id ?? '');
  const graph = await readGraphSnapshot(paths);
  const chainOpts = { homeDir: options.homeDir, cycle: cycleId };
  const fallbackHost = options.drivingHost ?? 'default';

  const groups = new Map<
    string,
    { nodeIds: string[]; models: Set<string>; selections: Map<string, { model: string; effort?: string }> }
  >();
  for (const nodeId of cycle.nodes ?? []) {
    const node = graph.nodes[nodeId];
    if (node === undefined) continue;
    if (node.status === 'completed' || node.status === 'shelved') continue;

    const host = (await cycleHost(root, { ...chainOpts, node: nodeId })) ?? fallbackHost;
    // The bound selection the chain answers for this node's own host: the model with the effort
    // bound to it, when one is — the same reading a dispatch resolves its request from.
    const selection = selectionForHostOf(
      (await resolveConfig(root, { ...chainOpts, node: nodeId }))['model']?.value,
      host,
      options.drivingHost,
    );

    let group = groups.get(host);
    if (group === undefined) {
      group = { nodeIds: [], models: new Set<string>(), selections: new Map() };
      groups.set(host, group);
    }
    group.nodeIds.push(nodeId);
    if (selection !== undefined) {
      group.models.add(selection.model);
      const key = `${selection.model}\u0000${selection.effort ?? ''}`;
      if (!group.selections.has(key)) group.selections.set(key, selection);
    }
  }

  const hosts: Array<{
    readonly host: string;
    readonly nodes: readonly string[];
    readonly models: readonly string[];
    readonly checks: HostPreflightCheck[];
  }> = [];
  for (const [host, group] of groups) {
    const models = [...group.models];
    const selections = [...group.selections.values()];
    const checks: HostPreflightCheck[] = [];

    if (options.preflightHost !== undefined) {
      try {
        const probed = await options.preflightHost({
          host,
          workspaceRoot: root,
          models,
          ...(selections.length === 0 ? {} : { selections }),
          nodeIds: group.nodeIds,
        });
        checks.push(...probed);
      } catch (error) {
        checks.push({
          check: 'probe-error',
          severity: 'warn',
          summary: `host preflight probe failed for "${host}": ${messageOf(error)}`,
        });
      }
    } else if (host !== 'default' && host !== options.drivingHost) {
      checks.push({
        check: 'host-probe-unavailable',
        severity: 'warn',
        summary: `no host probe is wired in this process for "${host}"`,
        remediation: `Verify "${host}" is running and accepts this workspace before launching.`,
      });
    } else {
      checks.push({
        check: 'host-static',
        severity: 'ok',
        summary: `static check passed for "${host}" (${group.nodeIds.length} unfinished node(s))`,
      });
    }

    // The catalog judgement, when the caller wired the seam: one fetch per host, and a configured
    // effort is judged only where the catalog itself speaks (the model found, its `efforts` list
    // stated). Every other shape — no seam, no catalog, no list, no effort configured — is silent.
    if (options.modelsCatalog !== undefined && selections.length > 0) {
      let catalog: HostModelsReading | null = null;
      try {
        catalog = await options.modelsCatalog(host);
      } catch {
        catalog = null;
      }
      if (catalog !== null) {
        const effortsOf = (modelId: string): readonly string[] | undefined => {
          const listed = catalog.models.find((entry) => entry.id === modelId);
          if (listed?.efforts !== undefined) return listed.efforts;
          if (catalog.defaultModel?.id === modelId && catalog.defaultModel.efforts !== undefined) {
            return catalog.defaultModel.efforts;
          }
          return undefined;
        };
        for (const selection of selections) {
          if (selection.effort === undefined) continue;
          const efforts = effortsOf(selection.model);
          if (efforts === undefined || efforts.includes(selection.effort)) continue;
          checks.push({
            check: 'model-effort-unknown',
            severity: 'warn',
            summary:
              `host "${host}" serves "${selection.model}" without the configured effort ` +
              `${JSON.stringify(selection.effort)} (its catalog lists: ${efforts.join(', ')})`,
            remediation:
              'Set the model without an effort to open at the model\'s own default, or pick one of ' +
              'the levels the catalog lists (`config set model ... --host ... --effort ...`).',
          });
        }
      }
    }

    hosts.push({
      host,
      nodes: group.nodeIds,
      models,
      checks,
    });
  }

  if (hosts.length > 0) {
    const declaredKnobs = options.declaredKnobs
      ?? await pluginAssemblyOf(root, options.pluginsDir, undefined, options.disabledPlugins).knobs();
    const chain = await resolveConfig(root, {
      homeDir: options.homeDir,
      cycle: cycleId,
      declaredKnobs,
    });
    if (chain['review_auto']?.value === 'on' && !(await canForkReviewSession(paths, options))) {
      const target = hosts.find((entry) => entry.host === fallbackHost) ?? hosts[0]!;
      target.checks.push({
        check: 'review-auto-fork-unavailable',
        severity: 'warn',
        summary:
          `review_auto is "on", but the driving host (${options.drivingHost ?? 'unknown'}) cannot fork a review session; ` +
          'cycle-drain auto acceptance will be skipped with a warning (single-node node_review_rounds is unaffected).',
        remediation:
          `Set review_auto to "off" on this cycle (superworker config set review_auto off --cycle ${cycleId}) ` +
          'to clear this warning, or run from a fork-capable host.',
      });
    }
  }

  const status = worstSeverity(hosts.flatMap((entry) => entry.checks.map((check) => check.severity)));
  return {
    cycle: cycleId,
    ok: status !== 'block',
    status,
    workspaceRoot: root,
    hosts,
  };
}
