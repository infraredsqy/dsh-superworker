import { expect } from 'vitest';
import { isRecordError, type RecordError, type RecordErrorCode } from '../../src/errors.ts';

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

/**
 * A call refused as a coded `RecordError` with this code — `rejection()` plus the two assertions
 * every such refusal reads: the code, and (when a fragment is handed in) the message. The error
 * comes back for the checks beyond the two.
 */
export async function expectRefused(
  attempt: Promise<unknown> | (() => unknown),
  code: RecordErrorCode,
  message?: string | RegExp,
): Promise<RecordError> {
  const caught = await rejection(attempt);
  expect(isRecordError(caught, code), `expected the ${code} refusal, got ${String(caught)}`).toBe(true);
  if (message !== undefined) expect(caught.message).toMatch(message);
  return caught;
}
