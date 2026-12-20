/**
 * The gateway's landing pipeline: the shared road every word-line write walks
 * after the boundary has narrowed its root.
 *
 * Three spellings live here, one per shape a write takes: one landed line
 * ({@link landOne}, the two machine-layer settings doors and the record words'
 * {@link writeLine}), a stretch of lines landed and read whole
 * ({@link landAll}, the three preset gates), and the refusal a partially
 * landed stretch answers with ({@link landingRefused}). The words layer is
 * asked with the disabled plugins the door states — spelled at each call site,
 * so a door whose sweep must reach past the panel's switch says so where it
 * calls rather than by dropping an argument.
 */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { disabledPluginsOf } from '../settings-readers.ts'
import { configWriteTouchesCode, runWords } from '../write.ts'
import type { RecordFailure, RecordOutcome } from '../failure.ts'
import { rootAt, resolvedRootOf } from './roots.ts'
import type { GatewayCore } from './core.ts'

/**
 * One landed write — the landing pipeline spelled once for the doors that write one line and wake
 * the panel (the record words' {@link writeLine}, and the two machine-layer settings doors): the
 * words layer is asked with this door's disabled plugins, a landed write that touches `code`
 * reaches the skills provider's entry, and the pump is stirred so the panel watching this root
 * sees the write now. The words layer's own outcome is the answer.
 */
export async function landOne(core: GatewayCore, root: string, argv: readonly string[]): Promise<RecordOutcome> {
  const outcome = await runWords(root, argv, disabledPluginsOf(core.config))
  /* The write landed on disk a moment ago: the panel's channel is told now rather than waiting for
     its own file change to come back around through the directory watch. A landed settings write
     that named `code` also reaches the skills provider, so the catalog follows without a restart. */
  if (outcome.ok && configWriteTouchesCode(argv)) core.afterConfigWrite?.(argv)
  core.pump.stir(root)
  return outcome
}

/**
 * One stretch of settings lines, landed and read whole: every line is attempted, each landing is
 * kept (and the `code` hook told, as any landed write is), and the read names both halves — the
 * keys that landed and the keys the words layer refused, with its own words — so a refusal never
 * strands a silent half state. The engine validates a line before it writes, so a refused line
 * lands nothing of its own.
 *
 * The disabled plugins are an argument, not a default: the preset gates that write the engine's
 * built-in fields hand the panel's set (a disabled plugin's declaration stays out of the words
 * layer's table, which is the same participation a project read gives its rows), while the machine
 * reset hands `undefined` — its sweep must reach a disabled plugin's historical global key, which a
 * filtered words layer would no longer know and would refuse as unknown. The difference is spelled
 * at each caller, not implemented by omission here.
 * @param root - The root the lines answer at.
 * @param lines - The word lines; each an ordinary `config set|unset <key> …`, so the key is the third cell.
 * @param disabledPlugins - The words layer's disable list for every line of the stretch; `undefined` runs the stretch unfiltered.
 */
export async function landAll(
  core: GatewayCore,
  root: string,
  lines: readonly (readonly string[])[],
  disabledPlugins: readonly string[] | undefined,
): Promise<{
  readonly said: string
  readonly landed: readonly string[]
  readonly refused: readonly { readonly key: string; readonly detail: string }[]
}> {
  const said: string[] = []
  const landed: string[] = []
  const refused: { key: string; detail: string }[] = []
  for (const line of lines) {
    const outcome = await runWords(root, line, disabledPlugins)
    const key = line[2] ?? ''
    if (outcome.ok) {
      if (outcome.text.length > 0) said.push(outcome.text)
      landed.push(key)
      if (configWriteTouchesCode(line)) core.afterConfigWrite?.(line)
    } else {
      refused.push({ key, detail: outcome.detail ?? '(the words layer said nothing)' })
    }
  }
  return { said: said.join('\n'), landed, refused }
}

/**
 * The refusal a partially landed stretch answers with: which keys landed, and what the words
 * layer said about the keys it refused. The pump is stirred first — some keys did land, and the
 * panel watching this root should see them now, not on its next own wake.
 */
export function landingRefused(
  core: GatewayCore,
  root: string,
  landed: readonly string[],
  refused: readonly { readonly key: string; readonly detail: string }[],
): RecordOutcome {
  core.pump.stir(root)
  const said = [
    landed.length === 0 ? 'nothing landed' : `landed: ${landed.join(', ')}`,
    `refused: ${refused.map((one) => `${one.key} — ${one.detail}`).join(', ')}`,
  ]
  return { ok: false, code: 'tool-refused', detail: said.join('; ') }
}

/**
 * The single write path shared by the panel's record-word write endpoints (the instruction verbs,
 * the spark verbs, and the six project-layer settings doors): the root argument is narrowed and
 * resolved in the writes' channel, and the line lands on whatever tree the caller's stated
 * difference names, hung on `atRecords` — the instruction verbs hand the record-bearing tree, the
 * settings doors hand the root through as it resolved, per each door's own node terms.
 */
export async function writeLine(
  core: GatewayCore,
  sessionId: SessionId,
  workspaceRoot: string,
  args: readonly string[],
  atRecords: (root: string) => string,
): Promise<RecordOutcome | RecordFailure> {
  const resolved = await rootAt(core.ctx, sessionId, workspaceRoot, 'code', resolvedRootOf)
  if (typeof resolved !== 'string') return resolved
  return landOne(core, atRecords(resolved), args)
}
