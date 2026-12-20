/**
 * The one loopback transport and the one process-liveness check the host half shares: the road the
 * Antigravity adapter reads this machine through, and the road the host discovery probe asks a door
 * with. One implementation, not two — each half once carried its own copy and they drifted (the
 * probe's copy never judged a response that failed mid-body, and carried no body of its own).
 *
 * Plain `node:http`, `agent: false`, one request one socket. This is the line the proxy environment
 * cannot cross — Node's HTTP client reads no proxy variable, so a shell with `NODE_USE_ENV_PROXY=1`
 * and an `https_proxy` pointing somewhere else still reaches the loopback listener directly. `fetch`
 * would not: its global dispatcher honors those variables. A request that outlives its timeout is
 * destroyed with the timeout named as its error, and a response that fails mid-body rejects instead
 * of leaving the caller hanging until the socket's own timeout answers.
 */
import http from 'node:http'

/** One answer of the loopback HTTP seam: the status line's code, and the whole body as text. */
export interface LoopbackResponse {
  readonly status: number
  readonly text: string
}

/** What the loopback HTTP seam is told: the method, headers, a bearer token, a UTF-8 body, and its own timeout. */
export interface LoopbackRequestInit {
  readonly method?: string
  readonly headers?: Record<string, string>
  /** The bearer token, sent as the `authorization` header when `headers` does not name one itself. */
  readonly token?: string
  readonly body?: string
  readonly timeoutMs?: number
}

/** The loopback calls are local answers, not downloads: two seconds is already generous. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 2000

/**
 * The loopback HTTP seam: one request, its whole body as text. The method defaults to `GET`; a body
 * rides with its `content-length`; a token becomes the `authorization` header an explicit header in
 * `init.headers` overrides. The timeout kills the request at its cap, and neither a transport fault
 * nor a response that dies mid-body resolves — both reject, so a caller's catch is the one place a
 * failure can land.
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
          ...(init.token === undefined ? {} : { authorization: `Bearer ${init.token}` }),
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

/**
 * Whether a pid names a live process (`EPERM` counts as live: alive, just not ours to signal) — the
 * one verdict the door scan's pid gate and the adapter's discovery both walk.
 */
export function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}
