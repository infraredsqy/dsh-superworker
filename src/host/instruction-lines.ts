/**
 * The lines the panel spells for the instruction verbs, built on this side of the boundary.
 *
 * The `instruction` verb surface belongs to the plugin folder this package ships
 * (`packages/superworker-core/plugins/instruction/`), and a plugin folder imports nothing from the
 * engine. So the four translations from a panel action to a word line live here, next to the panel's
 * write path, instead of in the engine:
 *
 * - `add` is `instruction add --scope … --text …`, with the scope vocabulary checked before the line
 *   is handed over (an empty sentence and a scope word the plugin's own vocabulary does not issue are
 *   refusals of this call, reported as codes rather than as a line the words layer would have to
 *   refuse);
 * - `archive` is `instruction resolve … --state withdrawn` — the panel's word for a move the account
 *   itself has no verb for (the entry stays on the record and stops being read);
 * - `revive` and `delete` are the account's own two lines.
 *
 * The scope vocabulary has **one home**: the instruction plugin's own storage layer, read by
 * `instruction-scopes.ts` and handed in here. This side spells no list of its own, so a word the
 * plugin adds is accepted the moment the plugin declares it, and a word it retires stops reaching a
 * record from the panel. The panel picks the word and the write path forwards it verbatim — a scope
 * that reaches a record is the word the user chose, never a pre-judged one.
 */
import type { InstructionScopes } from './instruction-scopes.ts'

/** Why one composed line could not be built: the codes the panel reports for this call. */
export type InstructionLineRefusalCode = 'scope-unknown' | 'empty-text'

/** One composed line: the argv to answer with, or why the call cannot be spelled at all. */
export type InstructionLine =
  | { readonly ok: true; readonly argv: readonly string[] }
  | { readonly ok: false; readonly code: InstructionLineRefusalCode; readonly detail: string }

/** What one `instruction add` needs: the sentence, the scope it binds to, and the scope's binding. */
export interface InstructionAddLineInput {
  /** The user's verbatim sentence: any sentence, and exactly one argv cell. */
  readonly text: string
  /** The scope the sentence is visible from. */
  readonly scope: string
  /** Which cycle to bind, when the scope is `cycle`. */
  readonly cycle?: string | undefined
}

/**
 * The scope word this call may be built with, or nothing.
 *
 * The vocabulary is the plugin's (`instruction-scopes.ts`), so the list is asked, never copied. A
 * vocabulary this host cannot read is **no vocabulary**, the same reading every other consumer of it
 * takes: nothing is judged then, and the word rides through as it came — the words layer's own
 * `--scope` choices refuse an unknown one at the record, which is the answer a degraded installation
 * gives. An empty word is no word in either case.
 */
function acceptedScope(word: string, vocabulary: InstructionScopes | null): string | undefined {
  if (typeof word !== 'string' || word.length === 0) return undefined
  return vocabulary === null || vocabulary.valid.includes(word) ? word : undefined
}

/**
 * The `instruction add` line for one sentence.
 *
 * `--text` goes last, with the sentence as the one cell after it — every switch comes before it, so a
 * sentence that starts with a dash is still a sentence (the plugin's parser takes the cell after a
 * value-taking flag as that flag's value, dash and all).
 *
 * @param vocabulary - The instruction account's scope vocabulary, read off the plugin's own storage
 *   layer by the caller (`readInstructionScopes` in `instruction-scopes.ts`). Required on purpose: a
 *   default would let a caller that forgot it quietly judge nothing. `null` is how a caller says the
 *   vocabulary could not be read.
 */
export function instructionAddLine(input: InstructionAddLineInput, vocabulary: InstructionScopes | null): InstructionLine {
  const scope = acceptedScope(input.scope, vocabulary)
  if (scope === undefined) {
    return { ok: false, code: 'scope-unknown', detail: String(input.scope) }
  }
  const text = typeof input.text === 'string' ? input.text : ''
  if (text.trim().length === 0) return { ok: false, code: 'empty-text', detail: '' }
  const argv: string[] = ['instruction', 'add', '--scope', scope]
  if (scope === 'cycle' && typeof input.cycle === 'string' && input.cycle.length > 0) {
    argv.push('--cycle', input.cycle)
  }
  argv.push('--text', text)
  return { ok: true, argv }
}

/** The line one entry is archived with: the record stays, it is merely no longer read. */
export function instructionArchiveLine(id: string): readonly string[] {
  return ['instruction', 'resolve', id, '--state', 'withdrawn']
}

/** The line one archived entry is put back with. */
export function instructionReviveLine(id: string): readonly string[] {
  return ['instruction', 'revive', id]
}

/** The line one entry is removed with — the sentence goes with it, and nothing takes it back. */
export function instructionRemoveLine(id: string): readonly string[] {
  return ['instruction', 'rm', id]
}