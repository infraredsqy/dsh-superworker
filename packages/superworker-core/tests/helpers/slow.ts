/**
 * The slow tier switch: the real-git and cross-process groups read it through
 * `describe.skipIf(!SLOW)` / `it.skipIf(!SLOW)`. The default run leaves those groups skipped;
 * `SW_SLOW=1 pnpm test` is the tier that runs them.
 */
export const SLOW = process.env.SW_SLOW === '1';
