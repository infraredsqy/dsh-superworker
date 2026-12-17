import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

/**
 * The slow tier is the tier that really runs things — a real `git` child process, a real second
 * process taking a lock, a real close over a worktree. Its cases are correct without their timing
 * being generous, so the budget is set where the reading is honest: a slow case is slow by nature,
 * and 5 seconds is a number that only holds on a fast idle machine.
 *
 * The fast lane keeps the 5 second default: there a case that reaches it is a hang, and a tight
 * budget is the point.
 *
 * The fork cap is half the machine, not the core count. Three lanes run at once (this suite beside
 * the plugin suite's two), and `node --test` already takes `availableParallelism() - 1` per lane, so
 * a cap equal to the core count oversubscribes the box four times over: measured on a 16-core
 * machine, 32 forks was no faster than 8 and was the difference between a green suite and a suite
 * that ran its slow cases past their budget.
 */
const SLOW = process.env.SW_SLOW === '1';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['./tests/global-setup.ts'],
    ...(SLOW ? { testTimeout: 20_000 } : {}),
    poolOptions: { forks: { maxForks: Math.max(2, Math.floor(availableParallelism() / 2)) } },
  },
});
