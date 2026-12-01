// The instruction account's scope vocabulary as a **type** face, generated from the one home that
// declares it.
//
//   node tools/gen-instruction-scope-types.mjs        (writes the file when it is out of date)
//   node tools/gen-instruction-scope-types.mjs --check (writes nothing; exits 1 when out of date)
//
// The vocabulary lives in `packages/superworker-core/plugins/instruction/tools/storage.mjs`
// (`VALID_SCOPES`), and the host half reads it at run time through `instruction-scopes.ts`. A typo in
// a scope word is caught there only when a write actually happens; the type face makes it a compile
// error at the call site. That face is generated from the same constant rather than copied: a second
// hand-written word list in `src/` is exactly what the run-time side refuses to keep.
//
// The file is checked in, because `npm run typecheck` has to work before any build has run. When the
// plugin's table moves, this script is what moves the type with it — and
// `tests/host-instruction-scopes.test.mjs` fails while the two disagree, so the drift cannot ship.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

/** The plugin file that declares the vocabulary: the one home, by both sides' agreement. */
export const VOCABULARY_SOURCE = 'packages/superworker-core/plugins/instruction/tools/storage.mjs'

/** Where the generated type face lives, relative to the repo root. */
export const TYPE_FACE = 'src/host/instruction-scopes.generated.ts'

/** One word as a TypeScript string literal: the plugin's own spelling, quoted. */
const literalOf = (word) => `'${String(word).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`

/**
 * The generated file's whole text for one vocabulary, in the shape both readers of it agree on: the
 * order the plugin declares its words in, one quoted word per line.
 * @param words - The issued scope words, in the plugin's own order.
 */
export function scopeTypeFace(words) {
  const union = words.length === 0 ? 'never' : words.map((word) => `  | ${literalOf(word)}`).join('\n')
  return `/**
 * Generated file — do not edit.
 *
 * The instruction account's scope vocabulary as a type face: the union of the words
 * \`npm run types\` found in the plugin's own table
 * (\`${VOCABULARY_SOURCE}\`, \`VALID_SCOPES\`) and wrote down here through
 * \`tools/gen-instruction-scope-types.mjs\`. One home, two readers: the host half reads that constant
 * at run time (\`instruction-scopes.ts\`) and this file states the same words to the compiler, so a
 * misspelt scope is refused where it is written instead of when the panel's write lands.
 *
 * Changing the plugin's table is what moves this file — run \`npm run types\` (or
 * \`node tools/gen-instruction-scope-types.mjs\`) after it, and
 * \`tests/host-instruction-scopes.test.mjs\` says so when this file was left behind.
 */
export type InstructionScope =
${union}
`
}

/** Read the vocabulary out of the plugin's storage layer, the way the host half loads it. */
export async function readVocabulary(source = join(root, VOCABULARY_SOURCE)) {
  const declared = await import(pathToFileURL(source).href)
  const words = declared.VALID_SCOPES
  if (!Array.isArray(words) || words.length === 0 || !words.every((word) => typeof word === 'string')) {
    throw new Error(`${source} declares no VALID_SCOPES list of words: the type face cannot be generated from it`)
  }
  return words
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check')
  const target = join(root, TYPE_FACE)
  const words = await readVocabulary()
  const text = scopeTypeFace(words)
  const held = (() => {
    try {
      return readFileSync(target, 'utf8')
    } catch {
      return null
    }
  })()
  if (held === text) {
    console.log(`gen-instruction-scope-types: ${TYPE_FACE} is in step with ${VOCABULARY_SOURCE}`)
  } else if (check) {
    console.error(`gen-instruction-scope-types: ${TYPE_FACE} is out of date with ${VOCABULARY_SOURCE} — run node tools/gen-instruction-scope-types.mjs`)
    process.exitCode = 1
  } else {
    writeFileSync(target, text, 'utf8')
    console.log(`gen-instruction-scope-types: wrote ${TYPE_FACE} from ${VOCABULARY_SOURCE} (${words.join(', ')})`)
  }
}
