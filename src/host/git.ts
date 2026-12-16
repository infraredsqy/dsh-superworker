/**
 * The git seam the words layer is handed.
 *
 * `init`, `register` and `doctor` read and write the repository's own config, its `info/exclude`
 * and its merge-driver entries. That is git's business, so git is the one program this half runs —
 * no shell sits in between (the arguments are handed over exactly as the word asked for them), no
 * window is shown, and every exit code comes back as an answer instead of being thrown. The
 * spawn-and-collect itself is the shared hidden-child base's (`child-run.ts`); this seam's own
 * verdicts are the git-shaped ones: a machine with no git on `PATH` (a start error) answers 127
 * with the reason in the error channel, and any other exit answers its code, `null` read as 1.
 */
import { collectChildRun } from './child-run.ts'

/** One git answer: the exit code, and the two streams as text. */
export interface HostGitResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/** The runner the words layer reads `init` / `register` / `doctor` through. */
export function hostGitRunner(): { run(cwd: string, args: readonly string[]): Promise<HostGitResult> } {
  return {
    run(cwd, args) {
      return collectChildRun({ file: 'git', argv: [...args], cwd }).then((answer) =>
        answer.startError !== undefined
          ? { code: 127, stdout: answer.stdout, stderr: `${answer.stderr}${answer.startError.message}\n` }
          : { code: answer.code ?? 1, stdout: answer.stdout, stderr: answer.stderr },
      )
    },
  }
}
