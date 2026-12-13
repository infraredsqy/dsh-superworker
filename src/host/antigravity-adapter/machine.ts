/**
 * The machine seams the Antigravity adapter reads this machine through: the loopback HTTP road,
 * the listening-port table, the hidden-child and detached-launch roads, the wait, and the
 * {@link AntigravityDeps} interface that lets a caller stand in for every one of them.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { readdir as nodeReaddir, readFile as nodeReadFile, stat as nodeStat } from 'node:fs/promises'
import http from 'node:http'
import { homedir as nodeHomedir } from 'node:os'
/** One answer of the loopback HTTP seam: the status line's code, and the whole body as text. */
export interface LoopbackResponse {
  readonly status: number
  readonly text: string
}

/** What the loopback HTTP seam is told: the method, headers, a UTF-8 body, and its own timeout. */
export interface LoopbackRequestInit {
  readonly method?: string
  readonly headers?: Record<string, string>
  readonly body?: string
  readonly timeoutMs?: number
}

/** What one hidden child run answers: its exit code (`null` when it was killed or never spawned), and both channels as text. */
export interface ChildRunAnswer {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

/** What one hidden child run is told: extra environment entries layered over the process's own. */
export interface ChildRunOptions {
  readonly env?: Record<string, string>
}

/**
 * The seams an adapter call reads the machine through. The defaults touch the real machine (home
 * directory, files, process liveness, the listening-port table, loopback HTTP); a caller — the
 * unit suite, a future embedding — hands its own stand-ins instead, so no test ever reads this
 * machine's home or speaks through a real proxy chain.
 */
export interface AntigravityDeps {
  readonly homedir: () => string
  readonly readdir: (dir: string) => Promise<string[]>
  readonly readText: (path: string) => Promise<string>
  readonly mtimeMs: (path: string) => Promise<number>
  /** Whether the pid names a live process (`EPERM` counts as live: alive, just not ours to signal). */
  readonly pidIsAlive: (pid: number) => boolean
  /** One snapshot of this machine's listening TCP ports, mapped to the pids that hold them. */
  readonly listeningPorts: () => Promise<Map<number, readonly number[]>>
  readonly request: (url: string, init?: LoopbackRequestInit) => Promise<LoopbackResponse>
  /**
   * Run one command as a hidden child and wait for it to finish — the road the wake's `agentapi`
   * send rides. A child that cannot start at all throws; one that runs and exits non-zero answers
   * its code, and the verb turns that into a refusal with the channels as evidence.
   */
  readonly runHidden: (command: string, args: readonly string[], options?: ChildRunOptions) => Promise<ChildRunAnswer>
  /**
   * Launch one command detached and answer as soon as the process exists — the road the configured
   * app pull-up rides. Hidden the same way: no console window pops on any platform.
   */
  readonly launchDetached: (command: string) => Promise<void>
  /** The launch poll's wait between rounds; the real seam sleeps, a stand-in answers at once. */
  readonly delay: (ms: number) => Promise<void>
}

export interface AntigravityDepsOptions {
  /** Per-call timeout of the default loopback HTTP seam; the module's own default is 2s. */
  readonly timeoutMs?: number
}

/** The loopback calls are local answers, not downloads: two seconds is already generous. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 2000

/** One send-message's cap on the CLI child: the call is a loopback answer, but the CLI is a real
 * process startup (a `.bat` launcher into Node) — an order above the loopback seam's two seconds. */
const SEND_TIMEOUT_MS = 10_000

/**
 * The default loopback HTTP seam: plain `node:http`, `agent: false`, one request one socket. This
 * is the line the proxy environment cannot cross — Node's HTTP client reads no proxy variable, so
 * a shell with `NODE_USE_ENV_PROXY=1` and an `https_proxy` pointing somewhere else still reaches
 * the loopback listener directly. `fetch` would not: its global dispatcher honors those variables.
 */
export function loopbackRequest(url: string, init: LoopbackRequestInit = {}): Promise<LoopbackResponse> {
  const timeoutMs = init.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  const payload = init.body === undefined ? undefined : Buffer.from(init.body, 'utf8')
  return new Promise<LoopbackResponse>((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: init.method ?? 'GET',
        agent: false,
        timeout: timeoutMs,
        headers: {
          ...(payload === undefined ? {} : { 'content-length': String(payload.length) }),
          ...init.headers,
        },
      },
      (response) => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', (chunk: string) => {
          text += chunk
        })
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text }))
        response.on('error', reject)
      },
    )
    request.on('timeout', () => {
      request.destroy(new Error(`loopback request timed out after ${timeoutMs}ms: ${url}`))
    })
    request.on('error', reject)
    if (payload !== undefined) request.write(payload)
    request.end()
  })
}

/** One child answer of the listening-port readers: stdout as text, or nothing when the reader failed. */
function childStdout(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let settled = false
    const finish = (text: string) => {
      if (settled) return
      settled = true
      resolve(text)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(stdout)
    }, DEFAULT_REQUEST_TIMEOUT_MS)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      stdout += text
    })
    child.on('error', () => {
      clearTimeout(timer)
      finish('')
    })
    child.on('close', () => {
      clearTimeout(timer)
      finish(stdout)
    })
  })
}

/** One port with every pid the snapshot saw holding it in LISTENING state. */
function noteListener(ports: Map<number, number[]>, port: number, pid: number): void {
  if (!Number.isFinite(port) || !Number.isFinite(pid)) return
  const held = ports.get(port)
  if (held === undefined) ports.set(port, [pid])
  else if (!held.includes(pid)) held.push(pid)
}

/** Windows' `netstat -ano`: one line per socket, the LISTENING ones carry the owning pid in column five. */
async function listeningPortsByNetstat(): Promise<Map<number, number[]>> {
  const ports = new Map<number, number[]>()
  for (const line of (await childStdout('netstat', ['-ano'])).split(/\r?\n/)) {
    const cells = line.trim().split(/\s+/)
    if (cells.length < 5 || cells[3] !== 'LISTENING') continue
    const local = cells[1]
    if (local === undefined) continue
    noteListener(ports, Number(local.slice(local.lastIndexOf(':') + 1)), Number(cells[4]))
  }
  return ports
}

/** Everything else speaks lsof: `-Fpn` prints one `p<pid>` line per process and one `n<address>` per socket. */
async function listeningPortsByLsof(): Promise<Map<number, number[]>> {
  const ports = new Map<number, number[]>()
  let holder: number | undefined
  for (const line of (await childStdout('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])).split('\n')) {
    if (line.startsWith('p')) {
      const pid = Number(line.slice(1))
      holder = Number.isFinite(pid) ? pid : undefined
    } else if (line.startsWith('n') && holder !== undefined) {
      const address = line.slice(1)
      noteListener(ports, Number(address.slice(address.lastIndexOf(':') + 1)), holder)
    }
  }
  return ports
}

/**
 * The default seams: the real home, the real files, the real process table — and the real loopback
 * seam, so the no-proxy invariant above holds for every call made through the defaults.
 */
export function defaultAntigravityDeps(options: AntigravityDepsOptions = {}): AntigravityDeps {
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  return {
    homedir: () => nodeHomedir(),
    readdir: (dir) => nodeReaddir(dir),
    readText: (path) => nodeReadFile(path, 'utf8'),
    mtimeMs: async (path) => (await nodeStat(path)).mtimeMs,
    pidIsAlive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'EPERM'
      }
    },
    listeningPorts: () => (process.platform === 'win32' ? listeningPortsByNetstat() : listeningPortsByLsof()),
    request: (url, init) => loopbackRequest(url, { ...init, timeoutMs: init?.timeoutMs ?? timeoutMs }),
    runHidden: (command, args, childOptions) => runHiddenChild(command, args, childOptions),
    launchDetached: (command) => launchDetachedProcess(command),
    delay: (ms) => delayMs(ms),
  }
}

/**
 * The default hidden-child seam: `windowsHide: true` on every platform, the caller's environment
 * layered over the process's own, both channels collected, and one timeout that kills the child
 * and answers what it had said — a hung send is a refusal, not a wedged dispatch.
 *
 * On Windows the app's CLI is a `.bat` wrapper, and Node refuses to spawn a batch file directly
 * (EINVAL), while `shell: true` would push the arguments through `cmd.exe`'s expansion — a rework
 * message naming `%PATH%` would arrive expanded and a multiline instruction would not survive the
 * line. The wrapper the app ships is one quoted executable line carrying fixed words and `%*`, so
 * the seam reads the wrapper once and spawns the executable it names directly, fixed words in
 * front: argv escaping stays Node's own. A wrapper of any other shape falls back to the
 * `cmd.exe /d /s /c` road, quoted — slow and expansion-prone, but a road.
 */
function runHiddenChild(command: string, args: readonly string[], options?: ChildRunOptions): Promise<ChildRunAnswer> {
  return new Promise<ChildRunAnswer>((resolve, reject) => {
    const { file, argv } = childRoadOf(command, args)
    const child = spawn(file, argv, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...options?.env },
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (answer: ChildRunAnswer) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(answer)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({ code: null, stdout, stderr: `${stderr}${args[0] ?? command} timed out after ${SEND_TIMEOUT_MS}ms`.trim() })
    }, SEND_TIMEOUT_MS)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      stdout += text
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (text: string) => {
      stderr += text
    })
    child.on('error', (error: Error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      finish({ code, stdout, stderr })
    })
  })
}

/**
 * One CLI invocation's real road: the command itself, except a Windows batch wrapper, which is
 * resolved once to the executable its text names ({@link batchTargetOfText}), falling back to the
 * quoted `cmd.exe` road when the wrapper says something else.
 */
function childRoadOf(command: string, args: readonly string[]): { readonly file: string; readonly argv: readonly string[] } {
  if (process.platform !== 'win32' || !/\.(bat|cmd)$/i.test(command)) return { file: command, argv: [...args] }
  let target: ReturnType<typeof batchTargetOfText>
  try {
    target = batchTargetOfText(readFileSync(command, 'utf8'))
  } catch {
    target = undefined
  }
  if (target !== undefined) return { file: target.file, argv: [...target.fixedArgs, ...args] }
  return {
    file: process.env.comspec ?? 'cmd.exe',
    argv: ['/d', '/s', '/c', [command, ...args].map((arg) => `"${arg.replaceAll('"', '""')}"`).join(' ')],
  }
}

/**
 * One batch wrapper's target, read off its own text: the first live line's quoted executable, with
 * the fixed words it carries in front of `%*` — `undefined` when the text is not that shape (no
 * quoted executable to spawn directly).
 */
export function batchTargetOfText(text: string): { readonly file: string; readonly fixedArgs: readonly string[] } | undefined {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('@') || line.toLowerCase().startsWith('rem ')) continue
    const quoted = /^"([^"]+)"/.exec(line)
    if (quoted === null) continue
    const exe = quoted[1]
    if (exe === undefined) continue
    const fixed = line.slice(quoted[0].length).trim().replace(/%\*$/, '').trim()
    return { file: exe, fixedArgs: fixed.length > 0 ? fixed.split(/\s+/) : [] }
  }
  return undefined
}

/**
 * The default detached-launch seam: through the shell (the command is the person's own line, args
 * and quoting included), hidden, detached and unref'd — the app outlives this call, and the answer
 * is the moment the process exists, not the moment the app is ready (that is the poll's answer).
 */
function launchDetachedProcess(command: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    try {
      const child = spawn(command, { shell: true, windowsHide: true, detached: true, stdio: 'ignore' })
      child.once('error', reject)
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/** The default wait: a real sleep that never holds the host's exit open past its own tick. */
function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}
