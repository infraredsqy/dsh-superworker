#!/usr/bin/env node
/**
 * The types step has no per-file emit switch: `tsc -b tsconfig.host.json` writes a `.js` beside every
 * `.d.ts` it emits, and a module that exports only types emits an empty shell — `export {};` and its
 * source map. `lib/types` is this package's type face (`package.json`'s `types` entry), and the `.js`
 * beside it are only the bundler's input; a shell is a module with no code in it, and one more file
 * with no reading of its own.
 *
 * The type face is generated (`tools/gen-instruction-scope-types.mjs`, run before `tsc`) and emitted
 * like any other module, so the shell is recreated on every build. This is the cleanup step: after
 * the compile, every `.js` in the types directory that holds no code goes, with its map.
 *
 *   node tools/prune-type-only-emits.mjs        (prunes lib/types under this repo)
 *   node tools/prune-type-only-emits.mjs --root <dir>
 *
 * Exit code 0 when the directory is clean afterwards (whether or not anything had to go).
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where the host half's compile lands, relative to the repo root. */
export const TYPES_DIR = 'lib/types'

/**
 * Whether one emitted `.js` holds no code at all: every line is either the empty module statement
 * `tsc` writes for a module with no runtime exports, or the source-map reference comment under it.
 * A file of nothing but whitespace has no code either.
 */
export function isEmptyEmit(text) {
  const lines = text
    .replace(/^\uFEFF/u, '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return lines.every((line) => line === 'export {};' || line === 'export {}' || line.startsWith('//# sourceMappingURL='))
}

/** Every file under a directory, depth first, in name order. */
function filesUnder(dir) {
  const out = []
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...filesUnder(path))
    else out.push(path)
  }
  return out
}

/**
 * Take every empty emit (and its map) out of the types directory.
 * @param typesDir - The directory `tsc` wrote into.
 * @returns The removed files, as posix-spelled paths relative to `typesDir`, sorted.
 */
export function pruneTypeOnlyEmits(typesDir) {
  if (!existsSync(typesDir)) return []
  const removed = []
  for (const path of filesUnder(typesDir)) {
    if (!path.endsWith('.js')) continue
    if (!isEmptyEmit(readFileSync(path, 'utf8'))) continue
    removed.push(relative(typesDir, path).split(sep).join('/'))
    rmSync(path, { force: true })
    rmSync(`${path}.map`, { force: true })
  }
  return removed.sort()
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = dirname(dirname(fileURLToPath(import.meta.url)))
  const at = process.argv.indexOf('--root')
  const typesDir = resolve(at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1] : join(root, TYPES_DIR))
  const removed = pruneTypeOnlyEmits(typesDir)
  console.log(
    removed.length === 0
      ? `prune-type-only-emits: ${relative(root, typesDir).split(sep).join('/')} carries no empty emit`
      : `prune-type-only-emits: took ${removed.length} empty emit(s) out of ${relative(root, typesDir).split(sep).join('/')} (${removed.join(', ')})`,
  )
}
