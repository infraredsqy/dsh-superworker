import { isRecordError, type RecordError } from '../../src/errors.ts';

/**
 * Catch a call that is supposed to be rejected and hand the rejection to the assertion that
 * reads the code and the message.
 *
 * Two reasons to use it: Vitest's `rejects` cannot easily look at `code` and the message at the
 * same time, and a rejection point that passes but stays silent (a gate that should reject but
 * lets the call through, say) always turns red here instead of being hidden by the assertions
 * further down.
 *
 * The call comes in either already started (a promise) or as a thunk that starts it — both
 * spellings are caught here alike.
 */
export async function rejection(run: Promise<unknown> | (() => unknown)): Promise<RecordError> {
  try {
    await (typeof run === 'function' ? run() : run);
  } catch (error) {
    if (isRecordError(error)) return error;
    throw error;
  }
  throw new Error('this call should have been rejected, but it went through');
}

/** The same for one synchronous call: a throw comes back, a silent pass fails here. */
export function thrownBy(run: () => unknown): RecordError {
  try {
    run();
  } catch (error) {
    if (isRecordError(error)) return error;
    throw error;
  }
  throw new Error('a call expected to be refused went through');
}
