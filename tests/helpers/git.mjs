/* The one git runner the fixture cases share: a real git subprocess laid into a temporary
 * directory, so a worktree case reads the `.git` pointer git itself writes instead of a stand-in
 * for it. One copy; a case needing a narrower git face layers its own lines on top of this runner.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * One git line in a directory, the conventions of the engine's own fixture runner: `cwd` always
 * given, a fixed identity through the environment, a non-zero exit throws (an unbuildable fixture
 * would make the case below assert about the wrong thing).
 */
export function gitIn(cwd, ...args) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'superworker test',
          GIT_AUTHOR_EMAIL: 'superworker-test@example.invalid',
          GIT_COMMITTER_NAME: 'superworker test',
          GIT_COMMITTER_EMAIL: 'superworker-test@example.invalid',
          GIT_TERMINAL_PROMPT: '0',
        },
      },
      (error, stdout, stderr) => {
        if (error === null) resolve(stdout)
        else reject(new Error(`git ${args.join(' ')} failed in ${cwd}: ${stderr || error.message}`))
      },
    )
  })
}

/**
 * A linked worktree rig, laid down the way the doors meet it in production: a temporary main repo
 * (`init -b main`, one seed commit, `core.autocrlf=false` pinned so the seed bytes do not drift by
 * machine, `commit.gpgsign=false` so a machine that signs commits cannot stall the seed) plus a
 * linked checkout git itself wrote the `.git` pointer of (`worktree add … -b side`).
 * The checkout carries no record of its own — that is the fact the callers pin.
 *
 * `prefix` names both temp dirs (`<prefix>main-`, `<prefix><holderLabel>-`, the label defaults to
 * `holder`); `main` / `holder` / `worktree` come back — the caller owns removing the two trees.
 */
export async function makeWorktreeRig(prefix, holderLabel = 'holder') {
  const main = mkdtempSync(join(tmpdir(), `${prefix}main-`))
  const holder = mkdtempSync(join(tmpdir(), `${prefix}${holderLabel}-`))
  const worktree = join(holder, 'tree')
  await gitIn(main, 'init', '-b', 'main')
  await gitIn(main, 'config', 'core.autocrlf', 'false')
  await gitIn(main, 'config', 'commit.gpgsign', 'false')
  writeFileSync(join(main, 'seed.md'), '# seed\n', 'utf8')
  await gitIn(main, 'add', '-A')
  await gitIn(main, 'commit', '-m', 'seed', '--no-gpg-sign')
  await gitIn(main, 'worktree', 'add', worktree, '-b', 'side')
  return { main, holder, worktree }
}
