/**
 * The issue pool's weight table, as the host half reads it: the one home is the issue plugin's own
 * storage layer, and this file is the only place that goes and gets it.
 *
 * The table was never really in the records. It belongs to whoever owns the pool and its formula —
 * the issue plugin — and it is the same constant its `issue weight` command adds up by. So the host
 * reads that plugin's own file instead of a sentence somebody happened to write in a node's text, and
 * the panel draws from what comes back. One table, one home; every other reader derives from it.
 *
 * **Which folder to read, when, and how often is `plugin-declarations.ts`'s business**, shared with the
 * instruction account's scope vocabulary: the shipped folder is the default, a caller may name
 * another, `null` means do not look, and a `null` answer is cached like any other. What stays here is
 * this table's own shape judgement — what a usable weight table is.
 *
 * **A table that cannot be read is no table.** A missing folder, an unloadable file, an export of the
 * wrong shape: every one of them answers `null`, and the reading then carries no weights rather than
 * a set of zeros. That is what makes the panel's gauge stand down instead of drawing a number nobody
 * wrote.
 */
import type { PoolWeights } from '../model/records.ts'
import { declarationOf, type DeclarationsFolder } from './plugin-declarations.ts'

/**
 * Where the table comes from: the folder this package ships (the default), another folder a caller
 * names, or nothing at all (`null` — the reading carries no weights, and no file is opened).
 */
export type PoolWeightsFolder = DeclarationsFolder

/**
 * Whether a value is a usable weight table: a plain object whose every entry is a finite number, with
 * at least one entry. An empty table is refused on purpose — it would weigh every tier as 0, which is
 * the one reading this whole path exists to avoid.
 */
function isWeights(value: unknown): value is PoolWeights {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const entries = Object.values(value as Record<string, unknown>)
  return entries.length > 0 && entries.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
}

/** The table's reader: the issue plugin's folder, and this file's own judgement of the constant it declares. */
const declarations = declarationOf<PoolWeights>('issue', (declared) => {
  const table = declared.SEVERITY_WEIGHTS
  /* The copy is the reading's: a caller that sorted or spread it would otherwise edit the module's own
   * exported constant for the rest of the process. */
  return isWeights(table) ? { ...table } : null
})

/**
 * Read the weight table out of the issue plugin's own storage layer.
 *
 * @param folder - Where to look: absent means the shipped plugin folder, `null` means do not look.
 * @returns The table, or `null` when no table could be obtained.
 */
export async function readPoolWeights(folder?: PoolWeightsFolder): Promise<PoolWeights | null> {
  return declarations.read(folder)
}

/** The file the table is read from, for a caller that has to name it (a diagnostic, a refusal). */
export function poolWeightsPath(folder?: PoolWeightsFolder): string | null {
  return declarations.pathOf(folder)
}
