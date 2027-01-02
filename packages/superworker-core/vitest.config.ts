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
 * Nearly every file runs in `threads` for fast worker startup; the few files that call
 * `process.chdir()` or mutate process-wide env vars stay in `forks` for full process isolation.
 *
 * The cap sits at `halfCores + 4` (12 on a 16-core box) rather than `halfCores`: thread workers
 * spend most of their time waiting on temp-dir filesystem IO, so a slightly higher ceiling cuts
 * engine wall time (~2s faster) while keeping the overlapped plugin suite (`node --test`, capped
 * at `halfCores`) under 10s. Vitest 5 requires matching `maxWorkers` across projects that share
 * `sequence.groupOrder`, so both projects use `workers`.
 */
const SLOW = process.env.SW_SLOW === '1';

/** Files that call `process.chdir()` or mutate process-wide env vars; kept in `forks` for isolation. */
const FORK_FILES = [
  'tests/ledger-merge.test.ts',
  'tests/env-switches.test.ts',
  'tests/preflight-unselected.test.ts',
  'tests/handle-plugins-dir.test.ts',
  'tests/handle-home.test.ts',
  'tests/hosts-and-node-model.test.ts',
  'tests/conductor-settle-rollback.test.ts',
];

const halfCores = Math.max(2, Math.floor(availableParallelism() / 2));
const workers = Math.max(4, Math.min(availableParallelism(), halfCores + 4));

export default defineConfig({
  test: {
    globalSetup: ['./tests/global-setup.ts'],
    ...(SLOW ? { testTimeout: 20_000 } : {}),
    projects: [
      {
        extends: true,
        test: {
          name: 'threads',
          include: ['tests/**/*.test.ts'],
          exclude: FORK_FILES,
          pool: 'threads',
          maxWorkers: workers,
        },
      },
      {
        extends: true,
        test: {
          name: 'forks',
          include: FORK_FILES,
          pool: 'forks',
          maxWorkers: workers,
        },
      },
    ],
  },
});
