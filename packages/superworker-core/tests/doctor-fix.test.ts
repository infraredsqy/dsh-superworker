import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GitResult, GitRunner } from '../src/git';
import { answer } from '../src/words/router';

/**
 * `doctor --fix` in the one state `init` refuses: a record directory the project's git tracks.
 *
 * The check-up is what says which cell is red, so it prints whole and the refusal of `init` is one
 * line under it. The repair of a history problem stays the person's own commands — the flag is not
 * allowed to take records out of a repository for them — and a `--fix` that answered with the bare
 * refusal instead of the report would be the least useful answer of all.
 */

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'superworker-doctor-fix-'));
  mkdirSync(join(root, '.superworker'), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  root = undefined!;
});

/** A git that says the records are in the index, and nothing else (the refusal is reached before any other call). */
function trackedRunner(): GitRunner {
  return {
    run(_cwd: string, args: readonly string[]): Promise<GitResult> {
      if (args[0] === 'ls-files') {
        return Promise.resolve({ code: 0, stdout: '.superworker/state.json\n', stderr: '' });
      }
      return Promise.resolve({ code: 1, stdout: '', stderr: '' });
    },
  };
}

describe('doctor --fix while the project git tracks the records', () => {
  it('prints the whole check-up, and the refusal is one line under it', async () => {
    const result = await answer(['doctor', '--fix'], { root, git: trackedRunner() });
    expect(result.stdout).toContain('project root:');
    expect(result.stdout).toContain('record-tracked');
    expect(result.stdout).toContain('`init` did not run:');
    expect(result.stdout).toContain("tracked by this project's git");
    expect(result.stdout).toContain('check(s) still red.');
    expect(result.stderr).toBe('');
    expect(result.code).toBe(1);
  });

  it('a checkout with nothing tracked runs init and says so', async () => {
    const clean: GitRunner = {
      run(): Promise<GitResult> {
        return Promise.resolve({ code: 0, stdout: '', stderr: '' });
      },
    };
    const result = await answer(['doctor', '--fix'], { root, git: clean });
    expect(result.stdout).toContain('`init` ran once to fill the layout files in');
    expect(result.stdout).not.toContain('`init` did not run');
  });
});
