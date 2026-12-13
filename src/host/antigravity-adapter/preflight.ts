/**
 * The dispatch preflight (the B4 guard): the command-execution policy vocabulary read tolerantly
 * off the app's own `agentapi` metadata answer, and the proceed-or-refuse verdict the dispatch
 * follows — unattended passes in silence, approval-requiring follows the configured handling, and
 * every unreadable reading degrades to allow, said out loud.
 */
import type { AntigravityApprovalHandling } from '../settings-fields.ts'
import type { AntigravityHub } from './hub.ts'
import type { AntigravityDeps, ChildRunAnswer } from './machine.ts'
import { agentCliPath } from './paths.ts'
import { bound, messageOf } from './reading.ts'
/** Whether a `commandExecutionPolicy` word names an unattended policy (see {@link UNATTENDED_COMMAND_POLICIES}). */
export function isUnattendedCommandPolicy(policy: string): boolean {
  return UNATTENDED_COMMAND_POLICIES.includes(policy.trim().toUpperCase())
}

/**
 * The command execution policy a metadata answer carries, read tolerantly up to
 * {@link POLICY_SEARCH_DEPTH_CAP}:
 * 1. `autoExecutionPolicy` (non-empty string or wrapped `{ policy | value | mode }`): the
 *    authoritative terminal auto-execution policy in live Antigravity `staticConfig` (at depth 9).
 * 2. `activeTags` containing a `jetski_mode_*` tag (e.g. `jetski_mode_turbo`) when
 *    `autoExecutionPolicy` is absent.
 * 3. `commandExecutionPolicy` (including `""` when present as empty string — the machine records
 *    "no explicit policy" as `""`, and the preflight decides what an empty word is worth).
 * An answer without any of these keys, an unparseable body, or `staticConfig: null` returns
 * `undefined`: the preflight says so and degrades, never inventing a policy word.
 */
export function commandPolicyOf(metadataText: string): string | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(metadataText)
  } catch {
    return undefined
  }
  const autoPolicy = nonEmptyPolicyByKey(parsed, AUTO_EXECUTION_POLICY_KEY, 0)
  if (autoPolicy !== undefined) return autoPolicy
  const jetskiTag = jetskiModeTagIn(parsed, 0)
  if (jetskiTag !== undefined) return jetskiTag
  return policyValueIn(parsed, POLICY_KEY, 0)
}

/** Extract a string policy word from a direct string or `{ policy | value | mode }` wrapper. */
function readPolicyField(direct: unknown): string | undefined {
  if (typeof direct === 'string') return direct.trim()
  if (direct !== null && typeof direct === 'object') {
    for (const field of ['policy', 'value', 'mode'] as const) {
      const held = (direct as Record<string, unknown>)[field]
      if (typeof held === 'string') return held.trim()
    }
  }
  return undefined
}

/** Search `node` up to {@link POLICY_SEARCH_DEPTH_CAP} for a non-empty policy under `key`. */
function nonEmptyPolicyByKey(node: unknown, key: string, depth: number): string | undefined {
  if (depth > POLICY_SEARCH_DEPTH_CAP || node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = nonEmptyPolicyByKey(item, key, depth + 1)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const record = node as Record<string, unknown>
  if (key in record) {
    const val = readPolicyField(record[key])
    if (val !== undefined && val.length > 0) return val
  }
  for (const child of Object.values(record)) {
    const hit = nonEmptyPolicyByKey(child, key, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** Search `node` up to {@link POLICY_SEARCH_DEPTH_CAP} for an `activeTags` entry starting with `jetski_mode_`. */
function jetskiModeTagIn(node: unknown, depth: number): string | undefined {
  if (depth > POLICY_SEARCH_DEPTH_CAP || node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = jetskiModeTagIn(item, depth + 1)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const record = node as Record<string, unknown>
  const tags = record['activeTags']
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      if (typeof tag === 'string' && tag.trim().toLowerCase().startsWith('jetski_mode_')) {
        return tag.trim()
      }
    }
  }
  for (const child of Object.values(record)) {
    const hit = jetskiModeTagIn(child, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** One level of the policy search (see {@link commandPolicyOf}). */
function policyValueIn(node: unknown, key: string, depth: number): string | undefined {
  if (depth > POLICY_SEARCH_DEPTH_CAP || node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = policyValueIn(item, key, depth + 1)
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const record = node as Record<string, unknown>
  if (key in record) {
    const val = readPolicyField(record[key])
    if (val !== undefined) return val
  }
  for (const child of Object.values(record)) {
    const hit = policyValueIn(child, key, depth + 1)
    if (hit !== undefined) return hit
  }
  return undefined
}

/** What one conversation's metadata reading came to: the policy word, or why none could be read. */
export type CommandPolicyReading =
  | { readonly ok: true; readonly policy: string; readonly unattended: boolean }
  | { readonly ok: false; readonly detail: string }

/**
 * Read one conversation's effective `commandExecutionPolicy` off the hub, through the app's own
 * `agentapi` CLI — the road a plain outside process is measured to use, addressed with the hub's
 * port and token exactly as the wake's send is. Every way the reading can fail (CLI absent, child
 * unrunnable, non-zero exit, body without the key) is a refusal that names what happened; the
 * caller warns and degrades on it, and nothing here throws.
 */
export async function conversationCommandPolicy(
  deps: AntigravityDeps,
  hub: Pick<AntigravityHub, 'httpPort' | 'csrfToken'>,
  conversationId: string,
): Promise<CommandPolicyReading> {
  const cli = agentCliPath(deps.homedir())
  try {
    await deps.mtimeMs(cli)
  } catch {
    return {
      ok: false,
      detail: `the agentapi CLI was not found at ${cli} — the Antigravity app installs it beside its hub`,
    }
  }
  let answer: ChildRunAnswer
  try {
    answer = await deps.runHidden(cli, [METADATA_COMMAND, conversationId], {
      env: { ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hub.httpPort}`, ANTIGRAVITY_CSRF_TOKEN: hub.csrfToken },
    })
  } catch (error) {
    return { ok: false, detail: `${METADATA_COMMAND} could not run (${messageOf(error)})` }
  }
  if (answer.code !== 0) {
    const evidence = answer.stderr.length > 0 ? answer.stderr : answer.stdout
    return { ok: false, detail: `${METADATA_COMMAND} answered ${answer.code ?? 'no exit'}: ${bound(evidence)}` }
  }
  const policy = commandPolicyOf(answer.stdout)
  if (policy === undefined) {
    return { ok: false, detail: `the metadata answer named no ${POLICY_KEY}: ${bound(answer.stdout)}` }
  }
  return { ok: true, policy, unattended: isUnattendedCommandPolicy(policy) }
}

/** What one preflight settled: whether the dispatch may proceed, and the refusal sentence when it may not. */
interface ApprovalPreflight {
  readonly proceed: boolean
  readonly refusal?: string
}

/** The settings words the preflight reads: how to act on an approval-requiring policy, and where its warning lines go. */
interface ApprovalPreflightOptions {
  readonly approvalHandling?: AntigravityApprovalHandling
  readonly logWarn?: (line: string) => void
}

/**
 * The dispatch preflight: read the policy in force, and let the dispatch through or refuse it by
 * the configured handling. `asked` is the conversation whose metadata stands in for the fact —
 * the target itself for a wake, a conversation the hub's list names for an open (a new session
 * inherits the person's preset, and no conversation of its own exists yet). An unattended policy
 * passes in silence; a policy word that is clearly an approval-requiring value warns through the
 * host log and then follows the handling — the factory `warn` dispatches anyway, `refuse` refuses
 * with the fix in the sentence. Every reading without an effective value to judge — the query
 * failing, the key absent, or the empty word the machine records as "no explicit policy" — warns
 * and degrades to allow in **both** handlings: the refusal is for policies, not for machines that
 * said nothing. The preflight is a guard, never a second way for a dispatch to die on a hiccup.
 */
export async function dispatchApprovalPreflight(
  deps: AntigravityDeps,
  hub: Pick<AntigravityHub, 'httpPort' | 'csrfToken'>,
  asked: string | undefined,
  subject: string,
  options: ApprovalPreflightOptions,
): Promise<ApprovalPreflight> {
  const warn = (line: string) => options.logWarn?.(line)
  if (asked === undefined || asked.trim().length === 0) {
    warn(
      `antigravity dispatch preflight: ${subject} asked=none ${POLICY_KEY} unreadable ` +
        `(the hub's list names no conversation to read the standing preset off) — continuing dispatch (safe degrade)`,
    )
    return { proceed: true }
  }
  const reading = await conversationCommandPolicy(deps, hub, asked)
  if (!reading.ok) {
    warn(
      `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY} unreadable ` +
        `(${reading.detail}) — continuing dispatch (safe degrade)`,
    )
    return { proceed: true }
  }
  /* The empty word: the query succeeded but names no effective policy this module could judge —
   * the machine records "no explicit policy" exactly so. It rides the same safe-degrade road the
   * unreadable readings ride, in both handlings: `refuse` acts only on a policy value that is
   * clearly an approval-requiring word, never on a machine that said nothing. */
  if (reading.policy.trim().length === 0) {
    warn(
      `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY}=${JSON.stringify(reading.policy)} ` +
        `(the conversation records no explicit policy) — continuing dispatch (safe degrade)`,
    )
    return { proceed: true }
  }
  if (reading.unattended) return { proceed: true }
  if ((options.approvalHandling ?? 'warn') === 'refuse') {
    warn(
      `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY}=${JSON.stringify(reading.policy)} ` +
        `requires-manual-approval handling=refuse — dispatch refused`,
    )
    return {
      proceed: false,
      refusal:
        `approval-required: the conversation's ${POLICY_KEY} is ${JSON.stringify(reading.policy)}, which is not a policy ` +
        `this module knows as unattended (${UNATTENDED_COMMAND_POLICIES.join(', ')}) — ` +
        `a session on it sits on a manual command approval the pipeline cannot answer. ` +
        `Set antigravityApprovalHandling to "warn" in the panel settings to dispatch anyway.`,
    }
  }
  warn(
    `antigravity dispatch preflight: ${subject} asked=${asked} ${POLICY_KEY}=${JSON.stringify(reading.policy)} ` +
      `requires-manual-approval handling=warn — dispatching anyway`,
  )
  return { proceed: true }
}

/** The one CLI command the preflight reads a conversation's effective configuration through — the
 * road the cross-harness probes measured answering the session-effective keys, the policy among
 * them, to an outside process carrying the hub's address and token. */
const METADATA_COMMAND = 'get-conversation-metadata'

/** The key the preflight searches the metadata answer for, at any depth. */
export const POLICY_KEY = 'commandExecutionPolicy'

/** The live LS terminal auto-execution key (authoritative in Antigravity `staticConfig`). */
const AUTO_EXECUTION_POLICY_KEY = 'autoExecutionPolicy'

/** How deep the policy search descends into the metadata answer before it gives up looking. */
const POLICY_SEARCH_DEPTH_CAP = 12

/**
 * The policies this module knows as unattended — a session on one runs its commands without ever
 * asking a person, so an unattended pipeline on it cannot stall on an approval. The words are the
 * measured vocabulary, not a guess; a spelling that is not listed here is treated as needing
 * approval (said out loud, never silently), so an unknown future word fails loud rather than
 * letting a node hang. This list is the one place to extend.
 */
export const UNATTENDED_COMMAND_POLICIES: readonly string[] = [
  'TURBO',
  'CASCADE_COMMANDS_AUTO_EXECUTION_EAGER',
  'JETSKI_MODE_TURBO',
]
