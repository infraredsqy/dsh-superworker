import { cycleHost } from '../cycles.ts';
import { pluginBase } from '../plugins/base.ts';
import { readRouteSessionAnchor } from '../sessions.ts';

interface ReviewForkOptions {
  readonly homeDir?: string;
  readonly drivingHost?: string;
  readonly reviewFork?: boolean;
}

const records = pluginBase();

/** One decision for preflight, drain, and dispatch of a host-bound review. */
export async function reviewForkBlock(
  root: string,
  cycle: string,
  options: ReviewForkOptions,
  dispatch?: { readonly targetHost?: string },
): Promise<string | null> {
  const route = await readRouteSessionAnchor(root, cycle);
  if (route?.host === undefined &&
      (options.drivingHost === 'dsh' || (options.drivingHost === undefined && options.reviewFork === undefined))) {
    const target = dispatch?.targetHost ?? await cycleHost(root, { cycle, homeDir: options.homeDir });
    if (target === undefined || target === 'dsh') {
      // Previously inserted legacy reviews keep the DSH opener's existing recovery path.
      if (dispatch) return null;
      const legacy = await records.hostCapability(root);
      if (!(options.reviewFork ?? legacy.fork)) {
        return `no host on this machine stated it can fork a review session (${legacy.path} is absent or carries fork:false)`;
      }
      return route ? null : 'no route-session anchor is on record for this line';
    }
  } else if (route?.host !== undefined && options.reviewFork === true && options.drivingHost === route.host) {
    const target = dispatch?.targetHost ?? await cycleHost(root, { cycle, homeDir: options.homeDir }) ?? options.drivingHost;
    if (target === route.host) return null;
  }
  return 'the driving host cannot fork the local planning session for this line on the selected review host';
}
