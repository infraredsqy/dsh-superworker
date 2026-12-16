/**
 * The hidden-child collector, spelled once for this half's spawn-and-wait sites
 * (the git runner in `git.ts`, and the Antigravity machine's port readers and
 * hidden sends in `antigravity-adapter/machine.ts`): every one spawns with
 * `windowsHide: true` — no console window pops on any platform — pipes both
 * streams and accumulates them as text, and settles exactly once, on `close`,
 * on a spawn-time `error`, or on its own timeout (the child is killed and what
 * it had said by then is the answer). The verdicts stay at the call sites:
 * which channel matters, what a start error answers, what a timeout answers —
 * the spawn and the stream tailing are written once here.
 */
import { spawn } from 'node:child_process'

/** What one collected child run answers. */
export interface CollectedChild {
  /** The exit code; `null` when the child was killed by the timeout or never ran at all. */
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  /** Set when the child could not start at all (`ENOENT`, `EINVAL`, …): the spawn error itself. */
  readonly startError?: Error
  /** Set when this collector's own timeout killed the child. */
  readonly timedOut?: boolean
}

/**
 * Spawn one hidden child and wait for it to settle, both streams collected as
 * text. `env` is layered over the process's own; `timeoutMs`, when named, kills
 * the child at the cap and settles with what it had said by then; without one,
 * the collection waits the child out. The answer never rejects — a start error
 * rides as `startError` for the caller's own verdict.
 */
export function collectChildRun(init: {
  readonly file: string
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly env?: Record<string, string>
  readonly timeoutMs?: number
}): Promise<CollectedChild> {
  return new Promise((resolve) => {
    const child = spawn(init.file, [...init.argv], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...init.env },
      ...(init.cwd === undefined ? {} : { cwd: init.cwd }),
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let startError: Error | undefined
    let timedOut = false
    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({
        code,
        stdout,
        stderr,
        ...(startError === undefined ? {} : { startError }),
        ...(timedOut ? { timedOut: true } : {}),
      })
    }
    const timer =
      init.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true
            child.kill()
            finish(null)
          }, init.timeoutMs)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      stdout += text
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (text: string) => {
      stderr += text
    })
    child.on('error', (error: Error) => {
      startError = error
      finish(null)
    })
    child.on('close', (code) => {
      finish(code)
    })
  })
}
