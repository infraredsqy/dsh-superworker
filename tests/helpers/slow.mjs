/* The slow tier switch of the root `node:test` suite — the same convention the engine package already
 * keeps in `packages/superworker-core/tests/helpers/slow.ts`.
 *
 * Two shapes read it:
 *
 * - a whole file that is slow by nature carries the `.slow.test.mjs` suffix instead, and
 *   `tools/test-all.mjs` holds those files out of the fast lane and runs them as their own child;
 * - a single case inside an otherwise fast file writes the options form — `test('…', { skip: !SLOW }, …)`
 *   — for the stretch of it that waits on the real clock or spawns a real `git`.
 *
 * The fast lane (`npm test`) is everything above; `SW_SLOW=1 npm test` is the one tier that runs the
 * held-out files and the gated cases too.
 */
export const SLOW = process.env.SW_SLOW === '1'
