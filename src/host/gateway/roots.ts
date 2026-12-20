/**
 * The gateway's root seam: the boundary narrowing every door shares, and the
 * two resolve halves that follow it.
 *
 * The argument arrives raw — `unknown` is what the wire handed over — and is
 * narrowed here, in the channel the door declares: the reads' channel throws
 * the boundary's error, so what that answers is always the root; the writes'
 * and opens' channel returns the refusal, for the door to hand back. What
 * passes rides on unchanged: a string verbatim (empty included), a value that
 * is not there at all as it arrived, so each door keeps its own reading of
 * `''` and of absence.
 *
 * {@link rootAt} is the one spelling of "narrow, then carry on" — the channel
 * and the resolve half in one call, with the resolve half handed in as the
 * resolver — so the panel doors (which resolve the root they were handed) and
 * the consult doors (which narrow only, the open resolving for itself) share
 * one boundary instead of two copies of it.
 */
import { homedir } from 'node:os'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RecordFailure, RecordRefusalCode } from '../failure.ts'
import { rootArgumentOf, workspaceRootOf, workspaceRootOrNoneOf, type RootArgument } from '../seams.ts'

/**
 * The refusal a write or an open answers with: the boundary's one code — settled once by
 * `rootArgumentOf` in `seams.ts`, which both this boundary and the consult open ask — the offending
 * value as the detail, and nothing performed: no record moved, no session minted.
 */
function rootArgumentRefusal(detail: string): RecordFailure {
  return { ok: false, code: 'root-not-string', detail }
}

/**
 * The error a read answers with when its root argument is refused: reads throw on an unusable
 * read (`readReading` rethrows real errors the same way), and the code rides on the error so a
 * caller — and a log reader — can tell this refusal from any other.
 */
function rootArgumentRefusedError(detail: string): Error & { readonly code: RecordRefusalCode } {
  const error = new Error(
    `the workspace root this call was handed is ${detail}: not a string, so the boundary refused it before any record was read`,
  ) as Error & { code: RecordRefusalCode }
  error.code = 'root-not-string'
  return error
}

/**
 * The channel a door declares for a refused root argument: the reads answer by throwing (the
 * channel a real read failure rides), the writes and opens by returning the refusal.
 */
export type RootArgumentChannel = 'throw' | 'code'

/**
 * The boundary narrowing with its channel, spelled once for every door: the argument is narrowed by
 * the seam's one verdict ({@link rootArgumentOf}), and a refused one is answered in the channel the
 * door declared — the reads' thrown error, or the writes' and opens' refusal. What passes rides on
 * unchanged: a string verbatim (empty included), a value that is not there at all as it arrived, so
 * each door keeps its own reading of `''` and of absence.
 */
export function rootArgumentGate(workspaceRoot: unknown, channel: 'throw'): RootArgument
export function rootArgumentGate(workspaceRoot: unknown, channel: 'code'): RootArgument | RecordFailure
export function rootArgumentGate(workspaceRoot: unknown, channel: RootArgumentChannel): RootArgument | RecordFailure {
  const argument = rootArgumentOf(workspaceRoot)
  if (argument.verdict !== 'refused') return argument
  if (channel === 'throw') throw rootArgumentRefusedError(argument.detail)
  return rootArgumentRefusal(argument.detail)
}

/**
 * The root one door resolves from the argument it was handed — the narrowing and the resolve half in
 * one call, with the resolve half handed in as the resolver.
 *
 * The panel's doors read `''` as "not named" (the selector's own word for "this session's own
 * workspace"), which is the seam's default reading of the field; the consult doors hand a resolver
 * that resolves nothing, because their open does that itself. One call per door is the whole boundary
 * guard, and this is the one place a door spells "narrow my root and carry on": a change to the
 * narrowing, to the fallback, or to the order between them is a change here, not in every endpoint.
 */
export async function rootAt<T>(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: unknown,
  channel: 'throw',
  resolve: (ctx: Context, sessionId: SessionId, argument: RootArgument) => Promise<T>,
): Promise<T>
export async function rootAt<T>(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: unknown,
  channel: 'code',
  resolve: (ctx: Context, sessionId: SessionId, argument: RootArgument) => Promise<T>,
): Promise<T | RecordFailure>
export async function rootAt<T>(
  ctx: Context,
  sessionId: SessionId,
  workspaceRoot: unknown,
  channel: RootArgumentChannel,
  resolve: (ctx: Context, sessionId: SessionId, argument: RootArgument) => Promise<T>,
): Promise<T | RecordFailure> {
  const argument = channel === 'throw' ? rootArgumentGate(workspaceRoot, 'throw') : rootArgumentGate(workspaceRoot, 'code')
  if ('ok' in argument) return argument
  return resolve(ctx, sessionId, argument)
}

/**
 * The resolve half the panel's doors share: the root the caller named, read off this session's side
 * of the seam, `''` and absence falling to this session's own workspace.
 */
export async function resolvedRootOf(ctx: Context, sessionId: SessionId, argument: RootArgument): Promise<string> {
  const named = argument.verdict === 'string' ? argument.root : ''
  return (await workspaceRootOf(ctx, { sessionId, named })).root
}

/**
 * The resolve half the machine-layer (`--global`) config doors share: the caller's own resolved
 * workspace when this host can name one — so a write wakes the panel watching it — else the person's
 * home directory, which is where that layer's own file lives and which needs no project at all.
 *
 * The "cannot say" half is the seam's ({@link workspaceRootOrNoneOf}), not a `try` of a door's:
 * a host that cannot resolve a root answers "none" there and the fallback below is the door's own
 * choice, rather than a swallowed refusal nobody can point at.
 */
export async function resolvedGlobalRootOf(ctx: Context, sessionId: SessionId, argument: RootArgument): Promise<string> {
  const named = argument.verdict === 'string' ? argument.root : ''
  return (await workspaceRootOrNoneOf(ctx, { sessionId, named })) ?? homedir()
}
