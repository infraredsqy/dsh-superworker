/**
 * The instruction account's scope vocabulary, as the host half reads it: the one home is the
 * instruction plugin's own storage layer, and this file is the only place that goes and gets it.
 *
 * The vocabulary decides what a retired scope word is, and a retired word decides which rows the
 * panel never sees: the node level was taken out of the account, so a row an older account carries
 * with that word is skipped at the one place records enter the reading (`readReading` in
 * `records.ts`) — the model layer never learns the word, and the plugin's own reads carry the same
 * judgement because both sides read this one constant. The panel's own write path judges one scope
 * word by the same list (`instructionAddLine` in `instruction-lines.ts`), so a word the plugin adds is
 * legal on the panel the moment it is declared. One table, one home; every reader derives from it.
 *
 * **Which folder to read, when, and how often is `plugin-declarations.ts`'s business**, shared with the
 * issue pool's weight table: the shipped folder is the default, a caller may name another, `null`
 * means do not look, and a `null` answer is cached like any other. What stays here is this
 * vocabulary's own shape judgement — and the pair of constants it is read from, which is why that
 * judgement takes the whole module rather than one export.
 *
 * **A vocabulary that cannot be read is no vocabulary.** A missing folder, an unloadable file, an
 * export of the wrong shape: every one of them answers `null`, and the caller then filters nothing —
 * the reading carries the rows as they sit on disk. That is a degraded installation's answer, chosen
 * over hiding real rows: a `null` hands the old behaviour back (every word reads as its own scope),
 * while an invented table would silently decide visibility nobody declared. The plugin's own word
 * surface keeps working either way; only the panel's filter stands down.
 */
import { declarationOf, type DeclarationsFolder } from './plugin-declarations.ts'

/**
 * Where the vocabulary comes from: the folder this package ships (the default), another folder a
 * caller names, or nothing at all (`null` — nothing is filtered, and no file is opened).
 */
export type InstructionScopesFolder = DeclarationsFolder

/** The vocabulary as the plugin's storage layer declares it: the words the account issues, and the ones it no longer does. */
export interface InstructionScopes {
  readonly valid: readonly string[]
  readonly retired: readonly string[]
}

/** Whether a value is a list of scope words: an array of strings. */
function isScopeList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
}

/**
 * Whether one scope word is retired, per the vocabulary handed in.
 *
 * `null` (the vocabulary could not be obtained) answers `false` for everything: the judgement an
 * installation cannot spell is not made, and the rows flow on as they sit on disk.
 */
export function isRetiredScope(scopes: InstructionScopes | null, scope: unknown): boolean {
  return scopes !== null && typeof scope === 'string' && scopes.retired.includes(scope)
}

/** The vocabulary's reader: the instruction plugin's folder, and this file's own judgement of the two constants it declares. */
const declarations = declarationOf<InstructionScopes>('instruction', (declared) => {
  const valid = declared.VALID_SCOPES
  const retired = declared.RETIRED_SCOPES
  // The issued list has to name at least one word to be a vocabulary; the retired list may be empty
  // (a vocabulary that retired nothing), but it has to be there and be a list.
  if (!isScopeList(valid) || valid.length === 0 || !isScopeList(retired)) return null
  /* The lists are copied out of the module: a caller that sorted or spliced one would otherwise edit
   * the plugin's own exported constants for the rest of the process. */
  return { valid: [...valid], retired: [...retired] }
})

/**
 * Read the scope vocabulary out of the instruction plugin's own storage layer.
 *
 * @param folder - Where to look: absent means the shipped plugin folder, `null` means do not look.
 * @returns The vocabulary, or `null` when none could be obtained.
 */
export async function readInstructionScopes(folder?: InstructionScopesFolder): Promise<InstructionScopes | null> {
  return declarations.read(folder)
}

/** The file the vocabulary is read from, for a caller that has to name it (a diagnostic, a refusal). */
export function instructionScopesPath(folder?: InstructionScopesFolder): string | null {
  return declarations.pathOf(folder)
}
