/**
 * The rename double the in-process lock suites run behind: `rename` is the one landing the atomic
 * write backs off from, so refusing it a controlled number of times opens the read → write window
 * the pool's lock has to close. Everything but `rename` of `node:fs/promises` stays real. The
 * state is the suite's to set: `failRemaining` counts the refusals left (each test file gets its
 * own instance of this module, so two suites never share a counter), reset per case in
 * `beforeEach` and asserted spent where the double's hit is the premise of the case.
 */

export const renameProbe = { failRemaining: 0 };

/** The module factory the lock suites hand to `vi.mock('node:fs/promises', ...)`. */
export async function renameDoubleModule(
  importOriginal: () => Promise<typeof import('node:fs/promises')>,
): Promise<typeof import('node:fs/promises')> {
  const actual = await importOriginal();
  return {
    ...actual,
    rename: (from: unknown, to: unknown) => {
      if (renameProbe.failRemaining > 0) {
        renameProbe.failRemaining -= 1;
        const error = new Error('rename blocked (test double)') as { code?: string };
        error.code = 'EPERM';
        return Promise.reject(error);
      }
      return actual.rename(from as string, to as string);
    },
  };
}
