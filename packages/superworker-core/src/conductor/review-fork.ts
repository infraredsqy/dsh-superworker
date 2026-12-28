import { cycleHost } from '../cycles.ts';
import { readRouteSessionAnchor } from '../sessions.ts';

interface ReviewForkOptions {
  readonly homeDir?: string;
  readonly drivingHost?: string;
  readonly reviewFork?: boolean;
}

/** A host-bound route requires a local opener for its own host. Legacy anchors keep their existing capability check. */
export async function reviewForkAvailability(
  root: string,
  cycle: string,
  options: ReviewForkOptions,
  targetHost?: string,
): Promise<boolean | undefined> {
  const route = await readRouteSessionAnchor(root, cycle);
  if (route?.host === undefined) return options.reviewFork === undefined ? undefined : false;
  if (options.reviewFork !== true || options.drivingHost !== route.host) return false;
  const host = targetHost ?? await cycleHost(root, { cycle, homeDir: options.homeDir }) ?? options.drivingHost;
  return host === route.host;
}
