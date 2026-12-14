// Build entry for the standalone browser artifact: the panel, its bundled word tables and a React
// runtime as one IIFE under `lib/standalone-ui/`, with the panel's sheets laid beside it as one
// stylesheet.
//
//   node tools/build-standalone-ui.mjs
//
// Where `build-client.mjs` packs the browser half for the DSH shell — React left to the module
// table, the joined sheets injected as one string, the loader wrapped around the result — this
// entry packs the same panel for a host that is not DSH: no loader shell is written, the runtime
// travels inside, and the styles ship as a file the host's own page carries, because a foreign
// page links stylesheets rather than being injected into. The sheets are the same files in the
// same cascade order, so the two products can never disagree about what the panel looks like.
//
// Two checks stay at build time, on the same roads the DSH artifact's are. Every sheet that ships
// passes the layer ruler (a selector that escapes its layer would land on a foreign page exactly
// the way it would land on DSH's, and the settings-section sheet is excepted from the join here
// for the same reason it is excepted there: it dresses the settings page DSH renders, which is
// not part of this artifact). And the bundle is read back for what this artifact must never
// carry: a reference outside the browser half's own modules, and the loader shell it was built to
// do without.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { assertScopedProduct } from './lib/cssrules.mjs'
import { LAYER_CLASSES, SHEETS } from './lib/sheets.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const STYLES = join(root, 'src', 'client', 'styles')
const OUT = join(root, 'lib', 'standalone-ui')
const JS_NAME = 'superworker-ui.js'
const CSS_NAME = 'superworker-ui.css'

const bodyOf = (sheet) => readFileSync(join(STYLES, sheet), 'utf8')
const css = SHEETS.filter(({ standalone: alone }) => alone !== true)
  .map(({ sheet }) => bodyOf(sheet))
  .filter((part) => part.trim().length > 0)
  .join('\n')
/* The layer ruler reads **every** sheet that ships, the settings-section one included — it ships,
 * just not inside a product, and a selector of its that escaped its layer is the same leak. */
const leaked = assertScopedProduct(SHEETS.map(({ sheet }) => bodyOf(sheet)).join('\n'), LAYER_CLASSES)
if (leaked.length > 0) {
  throw new Error(`build-standalone-ui: a selector in the product is not on the panel's layer (it escaped into the host page):\n  ${leaked.join('\n  ')}`)
}

rmSync(OUT, { recursive: true, force: true })
mkdirSync(OUT, { recursive: true })

const standalone = SHEETS.filter(({ standalone: alone }) => alone === true)
const standaloneBodies = new Map(standalone.map(({ sheet }) => [`virtual:superworker-${sheet.replace(/\.css$/u, '')}`, bodyOf(sheet)]))

const bundle = await rolldown({
  input: join(root, 'src/client/standalone.ts'),
  platform: 'browser',
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json'],
  },
  plugins: [
    {
      name: 'superworker-standalone-styles',
      resolveId(source) {
        return standaloneBodies.has(source) ? source : null
      },
      load(id) {
        const body = standaloneBodies.get(id)
        return body === undefined ? null : `export default ${JSON.stringify(body)}`
      },
    },
  ],
  /* Nothing is external: the runtime rides inside, that is what makes the artifact standalone.
   * NODE_ENV is pinned so the React copy the bundle carries is the one built for a page, not a
   * development bench — the branch it guards is decided here, not on the host page. Rolldown takes
   * the defines under `transform`, not at the input's top level, where a stray one is dropped with
   * only a warning. */
  transform: { define: { 'process.env.NODE_ENV': "'production'" } },
})
await bundle.write({
  format: 'iife',
  name: 'SuperworkerUI',
  exports: 'named',
  sourcemap: false,
  /* Comments are the source's prose, not the artifact's payload — the same rule the DSH
   * artifact's build keeps, for the same reason. */
  comments: false,
  file: join(OUT, JS_NAME),
})
await bundle.close()

const js = readFileSync(join(OUT, JS_NAME), 'utf8')
/* The artifact travels without the rest of this repo: neither half's package references nor the
 * engine may appear in it, and the loader shell it was built to do without must not either. */
const FOREIGN = ['@deepseek-ai', 'superworker-core', '__ModuleLoader__']
for (const ref of FOREIGN) {
  if (js.includes(ref)) {
    throw new Error(`build-standalone-ui: the artifact carries "${ref}" — the standalone product must travel without it`)
  }
}
/* The face the artifact exists to hand over: the mount hand, and the word tables beside it. A
 * bundle that lost either is a product that mounts nothing or says nothing. */
for (const face of ['mountSuperworkerPanel', 'WORD_TABLES']) {
  if (!js.includes(face)) {
    throw new Error(`build-standalone-ui: the export face is missing "${face}" — the artifact would not mount or would not speak`)
  }
}

writeFileSync(join(OUT, CSS_NAME), css, 'utf8')
console.log(`build-standalone-ui: lib/standalone-ui/${JS_NAME} written (${String(js.length)} chars) beside lib/standalone-ui/${CSS_NAME} (${String(css.length)} chars of css)`)
