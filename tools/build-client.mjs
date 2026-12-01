// Build entry for the browser half's artifact: join the panel's stylesheets and bundle them with
// its React half into `lib/client.js` for the shell.
//
//   node tools/build-client.mjs
//
// The sheets in `src/client/styles/` are written in the shape they ship in: every selector already
// leads with its cell's layer class (`.superworker-page` on the main panel, `.superworker-issue` on the embedded issue
// pane). A sheet written for a document of its own carries `body { overflow: hidden }`, `:root`
// tokens and a `*` reset, none of which belong on DSH's document — the `overflow` alone would hide
// the shell. The source is the artifact, so all this entry does with styles is read the sheets in
// order and join them — the sheet a slot of its own mounts (`standalone` in the manifest) excepted:
// that one ships under its own module, so the same rules can never stand on one document twice.
//
// Two checks stay at build time. A selector that escapes its layer lands on the host page, fails
// silently inside the panel, and can break DSH's own shell — a leak stops the build. And the
// artifact's own shape: the source's comments are stripped at codegen (they are prose, not payload),
// so a sentence that only ever lived in a comment must not turn up in `lib/client.js`.
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { cssBlocks } from './lib/cssrules.mjs'
import { LAYER_CLASSES, SHEETS } from './lib/sheets.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const STYLES = join(root, 'src', 'client', 'styles')

/**
 * Whether this selector segment carries the layer's class — compared per token, not by substring:
 * split on combinators first, then split each segment on `.` / `#` / `:` / `[` into tokens; only a
 * whole token equal to `superworker-page` counts.
 *
 * A substring version (`part.includes('.superworker-page')`) would treat names like `.superworker-pagewrap` and
 * `.superworker-pagefoot` as "already inside the panel layer", letting the whole rule escape onto the page
 * root; their tokens are `superworker-pagewrap` and the like, unequal to `superworker-page`, so the leak is caught.
 */
function hasScopeClass(part, className) {
  return part
    .split(/[\s>+~]+/u)
    .flatMap((segment) => segment.split(/[.#:[\]]/u))
    .some((token) => token === className)
}

/**
 * The layer ruler: every selector that ships must lead with one of the layer classes — the first
 * segment of a selector must genuinely carry it.
 *
 * A wrong prefix, or a segment the split fails to recognize (classes like `.superworker-pagewrap` that embed
 * the panel root's name), escapes it. Rules that miss their layer fail silently on the page while
 * styling DSH's shell, so this step stops the build instead.
 *
 * @param css - The joined sheet body.
 * @param roots - Every layer class that ships, one per sheet — taken from the sheet table's own
 *   `root` column (tools/lib/sheets.mjs), not written out again here.
 * @returns Selectors leading with no layer; empty list if none.
 */
function assertScopedProduct(css, roots) {
  const classes = roots.map((root) => root.replace(/^\./u, ''))
  const leaked = []
  /* The walk is the shared one (tools/lib/cssrules.mjs), containers descended into and
   * @keyframes carried whole — the same rules the artifact carries are the rules checked. */
  for (const block of cssBlocks(css)) {
    if (block.kind !== 'rule') continue
    for (const part of block.prelude.split(',').map((one) => one.trim()).filter((one) => one.length > 0)) {
      const head = part.split(/[\s>+~]+/u)[0]
      if (!classes.some((className) => hasScopeClass(head, className))) leaked.push(part)
    }
  }
  return [...new Set(leaked)]
}

/* A sheet the manifest marks `standalone` is one a slot of its own mounts (the panel's settings
 * section, drawn outside the panel's page root). It is **not** joined into the product: the slot
 * injects it from the module below, and a sheet in both places would put the same rules in the
 * document twice whenever the panel and that slot are mounted together (about 4.3 KB parsed twice,
 * and two sources for one page root's look). Its body is handed out under a module of its own, so the
 * slot injects the one source instead of a copy kept level with it by hand. The module's id comes from
 * the sheet's name. */
const joined = SHEETS.filter(({ standalone: alone }) => alone !== true)
const standalone = SHEETS.filter(({ standalone: alone }) => alone === true)
const sheetBody = (sheet) => readFileSync(join(STYLES, sheet), 'utf8')
const standaloneIdOf = (sheet) => `virtual:superworker-${sheet.replace(/\.css$/u, '')}`
const standaloneBodies = new Map(standalone.map(({ sheet }) => [standaloneIdOf(sheet), sheetBody(sheet)]))

const css = joined
  .map(({ sheet }) => sheetBody(sheet))
  .filter((part) => part.trim().length > 0)
  .join('\n')
/* The layer ruler reads **every** sheet that ships, the standalone one included: it ships, it just
 * does not ship inside this product, and a selector of its that escaped its layer is the same leak. */
const leaked = assertScopedProduct([...joined, ...standalone].map(({ sheet }) => sheetBody(sheet)).join('\n'), LAYER_CLASSES)
if (leaked.length > 0) {
  throw new Error(`build-client: a selector in the product is not on the panel's layer (it escaped into the host page):\n  ${leaked.join('\n  ')}`)
}

const bundle = await rolldown({
  input: join(root, 'src/client/index.ts'),
  platform: 'browser',
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json'],
  },
  external: ['react'],
  plugins: [
    {
      name: 'superworker-styles',
      resolveId(source) {
        return source === 'virtual:superworker-styles' || standaloneBodies.has(source) ? source : null
      },
      load(id) {
        if (id === 'virtual:superworker-styles') return `export default ${JSON.stringify(css)}`
        const body = standaloneBodies.get(id)
        return body === undefined ? null : `export default ${JSON.stringify(body)}`
      },
    },
  ],
})

await bundle.write({
  format: 'cjs',
  exports: 'named',
  sourcemap: false,
  /* Comments are the source's prose, not the artifact's payload: the model layer alone carries a
   * header and a rationale above nearly every declaration, and every module it was split into pays
   * for its share of that text. Stripping them at codegen keeps the four-line block a developer
   * reads in `src/` out of the file the browser downloads — the artifact's own behaviour is
   * unchanged (a comment has never executed), and this build ships no source map, so no debugging
   * channel loses a line it could point at. The check below is what keeps this true. */
  comments: false,
  file: join(root, 'lib/client-body.js'),
})
await bundle.close()

const body = readFileSync(join(root, 'lib/client-body.js'), 'utf8')
if (body.includes('__ModuleLoader__')) throw new Error('build-client: the bundle already carries the loader shell')
/* The prose really left (the codegen option above is the only thing that does it): a header sentence
 * from the model layer's entry, which is a comment and nothing else, must not be in the artifact. */
const SRC_PROSE = readFileSync(join(root, 'src', 'model', 'overview.ts'), 'utf8')
  .split('\n')
  .find((line) => line.includes(' * This file is the entry and the assembly alone'))
const proseInBundle = SRC_PROSE?.replace(/^\s*\*?\s*/u, '').trim()
if (proseInBundle === undefined || proseInBundle.length === 0) {
  throw new Error('build-client: the comment probe is gone from src/model/overview.ts — point the probe at another header sentence')
}
if (body.includes(proseInBundle)) {
  throw new Error('build-client: the artifact still carries the source\'s comments (comments: false did not reach codegen)')
}

const head = `window.__ModuleLoader__.load({ id: ${JSON.stringify(manifest.name)}, factory: (require) => {\n`
  + 'var module = { exports: {} }; var exports = module.exports;\n'
const tail = '\nreturn module.exports; } });\n'
const artifact = head + body + tail
writeFileSync(join(root, 'lib/client.js'), artifact, 'utf8')
/* One copy of each standalone sheet, end to end. Both roads into the artifact write the body as one
 * escaped string, so what is counted is the escaped text: found once, the sheet reaches the document
 * through its own module alone. Found twice, it was joined into the panel's product as well — the
 * same rules parsed twice whenever the panel and that slot stand together, and one page root's look
 * with two sources. The build stops here instead of shipping it. */
for (const [id, sheetCss] of standaloneBodies) {
  const escaped = JSON.stringify(sheetCss).slice(1, -1)
  const copies = artifact.split(escaped).length - 1
  if (copies !== 1) {
    throw new Error(`build-client: ${id} appears ${String(copies)} time(s) in lib/client.js — a standalone sheet is mounted by its own slot, so it must not be joined into the panel's product (product css: ${String(css.length)} chars)`)
  }
}
// The intermediate artifact is deleted on the spot: it is this step's input only — the plain bundle
// before the loader shell goes around it, which nothing reads once lib/client.js is written. Kept, it
// would just be a leftover under lib/ that no one removes; the shell-wrapped copy is the one that
// lives there.
rmSync(join(root, 'lib/client-body.js'))
console.log(`build-client: lib/client.js written (${String(artifact.length)} chars, ${String(css.length)} chars of css, ${String(standaloneBodies.size)} standalone sheet(s) beside it)`)