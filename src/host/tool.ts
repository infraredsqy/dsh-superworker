/**
 * The agent-facing `superworker` tool: its face (name, description, parameters, output) and the one
 * call path behind it.
 *
 * The words themselves live in the engine (`answer` / `describe`); this file is the registration
 * half. Nothing here decides whether the tool is in front of an agent — that is the wake's business
 * (`wake.ts`), and neither side reads the other's memory. The one seam this face needs from outside
 * is the opener: a word that really opens a session (`dag open`) travels through it, and the caller
 * that builds the host hands the same seam the dispatch relay uses. Keeping it on the host face is
 * what lets this module stay out of the opener/relay/wake triangle entirely.
 *
 * Three names are pinned in one place ({@link TOOL_NAME},
 * {@link SKILL_TOOL_NAME}, {@link SKILL_NAME_PREFIX}); the registration, the skill-body
 * scan and the README all read them, and the lock test goes red when they disagree.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { answer, describe, longResultPointerOf, type Executor, type HostPreflightProbe } from 'superworker-core'
import type { DispatchFeedback } from './harness-adapter.ts'
import { markSuperworkerVerbRun } from './instruction-context.ts'
import { workspaceRootOf } from './seams.ts'
import { answerHandleOf, configWriteTouchesCode } from './write.ts'

/** The agent-facing tool's own name: the same spelling the skills and the README name. */
export const TOOL_NAME = 'superworker'
/** The tool whose call result means "a skill was loaded": DSH's own skill loader. */
export const SKILL_TOOL_NAME = 'skill'
/** The prefix the pipeline's skills are named with, in the catalog and as `/sw-*`. */
export const SKILL_NAME_PREFIX = 'sw-'

/** The tool's parameters, as the model spells them (the words are never enumerated here). */
export interface SuperworkerToolArgs {
  readonly word?: unknown
  readonly args?: unknown
  readonly help?: unknown
  readonly cwd?: unknown
}

/** The caller identity one execution carries, as far as this layer reads it. */
export interface SuperworkerToolExecution {
  readonly agent?: { readonly id?: unknown } | undefined
}

/** The definition as the registry accepts it; schemas stay structural here. */
export interface SuperworkerToolDefinition {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: Record<string, unknown>
    render(args: SuperworkerToolArgs, value: unknown): ReadonlyArray<{ readonly type: 'text'; readonly text: string }>
  }
  execute(args: SuperworkerToolArgs, exec: SuperworkerToolExecution): Promise<unknown>
}

/**
 * The description the tool registers with, generated from the engine's own index data.
 *
 * This is layer 0: the one text an agent has in context on every turn, so it has to teach the
 * recursion in the order the caller needs it — the index, a word's own page, the page of an
 * exact call (a word plus its args), and running that call. One word is named, as the example;
 * the index itself is not repeated here. The 400-byte lock (`tests/host-tool-answer.test.mjs`)
 * is the ceiling on how much teaching fits.
 */
export function toolDescriptionOf(): string {
  const index = describe()
  const what = index.shape.split('\n')[0] ?? 'superworker — the pipeline words'
  return (
    `${what}. The words answer from this session's workspace, or from cwd when given. ` +
    'help:true gives the word index; help:true plus a word gives that word\'s own page; ' +
    'help:true plus a word and its args gives that exact call\'s page (word:"dag", args:["list"] ' +
    'asks dag list --help). A word with args and no help runs it.'
  )
}

/** One refused call: the tool's answer shape, with the reason on stderr. */
function refusedCwd(detail: string): SuperworkerToolValue {
  return { code: 2, stdout: '', stderr: detail }
}

/** How two canonical roots are compared: case-insensitively on Windows, where one directory has two letter spellings. */
function rootCompareKey(root: string): string {
  return process.platform === 'win32' ? root.toLowerCase() : root
}

/**
 * Settle the optional `cwd` argument into the root this call answers at, and whether that root is
 * another workspace than the calling session's own.
 *
 * An absent `cwd` keeps the session root and is never cross-workspace — the existing behaviour,
 * filesystem calls included. An explicit one is held to the tool's own rule instead of falling
 * back: it must be a non-empty absolute path naming a real directory, or the call refuses with
 * code 2 before any word runs. The gate does not require `.superworker/` there, so a cross-workspace
 * `init` can lay the record down.
 */
async function targetOf(
  host: SuperworkerToolHost,
  sessionId: SessionId,
  cwd: unknown,
): Promise<
  | { readonly ok: true; readonly targetRoot: string; readonly isCrossWorkspace: boolean }
  | { readonly ok: false; readonly value: SuperworkerToolValue }
> {
  if (cwd === undefined) {
    const root = (await workspaceRootOf(host.ctx, { sessionId })).root
    return { ok: true, targetRoot: root, isCrossWorkspace: false }
  }
  if (typeof cwd !== 'string') {
    return { ok: false, value: refusedCwd(`cwd must be a non-empty absolute path, not ${typeof cwd}`) }
  }
  const trimmed = cwd.trim()
  if (trimmed.length === 0) {
    return { ok: false, value: refusedCwd('cwd must be a non-empty absolute path, not blank') }
  }
  if (!isAbsolute(trimmed)) {
    return { ok: false, value: refusedCwd(`cwd must be an absolute path, got ${JSON.stringify(cwd)}`) }
  }
  const target = await workspaceRootOf(host.ctx, { sessionId, named: trimmed, emptyNamed: 'root' })
  try {
    const info = await stat(target.root)
    if (!info.isDirectory()) {
      return { ok: false, value: refusedCwd(`cwd is not a directory: ${target.root}`) }
    }
  } catch {
    return { ok: false, value: refusedCwd(`cwd does not exist or is not reachable: ${target.root}`) }
  }
  const session = await workspaceRootOf(host.ctx, { sessionId })
  const [targetCanonical, sessionCanonical] = await Promise.all([target.canonicalRoot(), session.canonicalRoot()])
  return {
    ok: true,
    targetRoot: target.root,
    isCrossWorkspace: rootCompareKey(targetCanonical) !== rootCompareKey(sessionCanonical),
  }
}

/**
 * The argv one tool call spells, in the words layer's own vocabulary.
 *
 * `help: true` composes with `args` instead of throwing them away: it asks the page of the exact
 * call the caller spelled, so `word: "issue", args: ["status"]` asks `issue status --help`, not
 * the group page. That flag rides in the line's last cell, which is how a table row and a plugin
 * word alike are asked for a call's page, so the composed call is a page; a caller who already
 * ended the line with `--help` keeps their own spelling rather than getting a second one.
 */
export function argvOf(args: SuperworkerToolArgs): string[] {
  const word = typeof args.word === 'string' && args.word !== '' ? args.word : undefined
  const rest = Array.isArray(args.args) ? args.args.filter((item): item is string => typeof item === 'string') : []
  if (args.help === true) {
    if (word === undefined) return ['help']
    return rest[rest.length - 1] === '--help' ? [word, ...rest] : [word, ...rest, '--help']
  }
  if (word === undefined) return ['help']
  return [word, ...rest]
}

/**
 * Whether one call runs a verb, as opposed to asking for a page: the index (`help`, or no word at
 * all), a word's own page (`help: true`), and a line closed by a help flag are all reading — the
 * account's standing constraints reach a session with no line of its own from its first *run* verb
 * on, so only a run counts. A mid-line help flag is left to the verb's parser like any other
 * token: such a line is a run attempt, and it counts as one.
 */
function runsAVerb(args: SuperworkerToolArgs, argv: readonly string[]): boolean {
  if (args.help === true) return false
  const word = argv[0]
  if (word === undefined || word === 'help') return false
  const last = argv[argv.length - 1]
  return last !== '--help' && last !== '-h'
}

/** One call's canonical value: the words layer's two streams and the exit code. */
export interface SuperworkerToolValue {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * The facts one execution reads off the host: the context the seams are read through, and the opener
 * seam a word that opens a session travels through.
 *
 * The opener arrives here rather than being imported from `executor.ts` on purpose: the opener
 * imports the wake, the wake imports this face, and a direct import would close that triangle. The
 * one caller that registers the tool (the plugin entry) hands in the seam it already holds.
 */
export interface SuperworkerToolHost {
  readonly ctx: Context
  executorOf(sessionId: SessionId, workspaceRoot: string, feedback: DispatchFeedback): Executor
  readonly disabledPluginsOf?: () => readonly string[]
  /**
   * The skills provider's config-write entry (`apply` wires it): a landed word line goes through
   * it, and the one that wrote `code` refreshes DSH's skill catalog without a restart. Absent on a
   * host whose skills step is not served; the tool answers as without it.
   */
  readonly onConfigWrite?: (argv: readonly string[]) => void
  /** Explicit read-only host preflight probe for `cycle preflight`. */
  readonly preflightHost?: HostPreflightProbe
}

/** The tool itself: every call goes through the words layer's one `answer()`. */
export function defineSuperworkerTool(host: SuperworkerToolHost): SuperworkerToolDefinition {
  return {
    name: TOOL_NAME,
    description: toolDescriptionOf(),
    parameters: {
      type: 'object',
      properties: {
        word: { type: 'string', description: 'the word to answer or run ("help" answers the index)' },
        args: { type: 'array', items: { type: 'string' }, description: "the rest of the line for a word that takes one" },
        help: { type: 'boolean', description: 'true: answer the index (no word), that word\'s own page (word only), or that exact call\'s page (word plus args), instead of running it' },
        cwd: {
          type: 'string',
          description: "optional absolute path to target workspace root; defaults to this session's workspace",
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          code: { type: 'integer', description: 'the exit code the word answered with' },
          stdout: { type: 'string' },
          stderr: { type: 'string' },
        },
        required: ['code', 'stdout', 'stderr'],
        additionalProperties: false,
      },
      render(_args, value) {
        // The streams pass verbatim (the CLI's bytes are the contract); the one thing this
        // projection adds is the exit code spelled out when it is not zero.
        const answer = value as SuperworkerToolValue
        const text = `${answer.stdout}${answer.stderr}${answer.code === 0 ? '' : `\n(exit code ${answer.code})`}`
        return [{ type: 'text', text }]
      },
    },
    async execute(args, exec) {
      const raw = typeof exec.agent?.id === 'string' ? exec.agent.id : ''
      /* An empty identity is not "no workspace named": the one root seam answers the sandbox policy's
       * root for a session it cannot place, and every word would then run against whatever directory
       * this process was started in -- a record the caller never asked about, written to as if it had.
       * Refusing here keeps that from being silent. */
      if (raw.length === 0) {
        return { code: 2, stdout: '', stderr: 'this tool call carries no session identity, so it has no workspace to answer from' }
      }
      const sessionId = raw as SessionId
      const target = await targetOf(host, sessionId, args.cwd)
      if (!target.ok) return target.value
      const { targetRoot: root, isCrossWorkspace } = target
      const argv = argvOf(args)
      // A real verb run is the session walking into the pipeline: from here on, the account's
      // globals reach this session's context (see `instruction-context.ts`). The word may still
      // refuse the line — an attempt is arriving all the same.
      if (!isCrossWorkspace && runsAVerb(args, argv)) markSuperworkerVerbRun(sessionId)
      // Keep machine-readable stdout intact when the target needs human confirmation.
      const notices: string[] = []
      const executor = host.executorOf(sessionId, root, { word: argv[0]!, warn: (line) => notices.push(line) })
      const outcome = await answer(argv, {
        ...answerHandleOf(root, { executor }, host.disabledPluginsOf?.(), host.preflightHost),
        // The caller's session identity: the words that create or first bind a line note it as the
        // line's route-session anchor, which the acceptance-review rounds fork from. A CLI caller
        // hands none in and records nothing.
        ...(!isCrossWorkspace && sessionId.length > 0 ? { callerSession: sessionId } : {}),
        // The tool call carries its cells as argv and owns no stream: `-o -` has no source here, so
        // it is answered with a named refusal instead of waiting on this process's stdin, which
        // has no end coming inside the host.
        readInput: () => Promise.reject(new Error('an agent tool call has no input stream')),
      })
      // A landed settings write that named `code` reaches the skills provider's one entry, so a
      // flip the model makes lands on the `/` menu without a restart; every other word is the
      // shared check's to leave alone.
      if (!isCrossWorkspace && outcome.code === 0 && configWriteTouchesCode(argv)) host.onConfigWrite?.(argv)
      // The long-answer contract comes from the words layer, never restated here: an
      // oversized answer travels whole, with the pointer as its own last line. The word
      // a pointer is asked about is the line's first two cells (`dag list`), the way the
      // table spells a group's verb.
      const word = argv.length >= 2 ? `${argv[0]} ${argv[1]}` : (argv[0] ?? '')
      const pointer = longResultPointerOf(outcome.stdout, word)
      const stdout = pointer === null ? outcome.stdout : `${outcome.stdout}\n(${pointer})\n`
      const stderr = notices.length === 0 ? outcome.stderr : `${outcome.stderr}\n${notices.join('\n')}\n`
      return { code: outcome.code, stdout, stderr }
    },
  }
}
