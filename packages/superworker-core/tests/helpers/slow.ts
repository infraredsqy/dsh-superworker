/**
 * The slow tier switch: the real-git and cross-process groups read it through
 * `describe.skipIf(!SLOW)` / `it.skipIf(!SLOW)`. The default run leaves those groups skipped;
 * `SW_SLOW=1 pnpm test` is the tier that runs them.
 */
export const SLOW = process.env.SW_SLOW === '1';

/**
 * The slow tier's per-case budget, in place of a literal per case: wall time down there is a
 * function of machine load (git spawns, fsynced moves, a child process's startup), not behavior,
 * so every `skipIf(!SLOW)` case names this budget instead of the default 5s. The few heavier
 * scenes — the ones that copy shipped plugin folders or drive the whole word surface on top of
 * the spawns — take `SLOW_IT_TIMEOUT_LONG`.
 */
export const SLOW_IT_TIMEOUT = 20_000;
export const SLOW_IT_TIMEOUT_LONG = 30_000;
