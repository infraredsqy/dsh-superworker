import { isRecordError } from '../errors.ts';
import { messageOf } from '../fs-helpers.ts';
import { recordRelayFault } from '../relay-faults.ts';

/**
 * The observability write family: the machine-local slots the pipeline writes beside a returned
 * record — never a throw into the round that merely observed a failure. Split out of the conductor
 * context (`conductor/context.ts`) so the context stays the scene, the gates and the orchestration.
 */

export interface FaultObserver {
  /**
   * The core's own relay-fault write on a dispatch failure: whichever host drives this process,
   * the failure of one cell's opening lands in that node's slot with the caller's source word
   * (`advance` by default, or `dispatch` on a direct call), and the writer flattens and truncates
   * the detail before it lands.
   */
  noteDispatchFault(cycleId: string, nodeId: string, error: unknown, source?: string): Promise<void>;
}

/** Build the observer one conductor context records its dispatch failures through. */
export function createFaultObserver(root: string, drivingHost: string | undefined): FaultObserver {
  async function noteDispatchFault(
    cycleId: string,
    nodeId: string,
    error: unknown,
    source = 'advance',
  ): Promise<void> {
    try {
      await recordRelayFault(root, {
        node: nodeId,
        cycle: cycleId,
        code: isRecordError(error) ? error.code : 'dispatch-failed',
        detail: messageOf(error),
        source,
        ...(drivingHost === undefined ? {} : { host: drivingHost }),
      });
    } catch {
      // Machine-local observability beside the receipt's own failures list; never a throw into the wave.
    }
  }

  return { noteDispatchFault };
}
