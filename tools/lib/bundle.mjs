/**
 * The two artifact builds' shared plumbing: the sheet split the manifest's `standalone` column
 * states, the virtual module ids the standalone sheets ride under, the rolldown plugin that
 * serves the styles as virtual modules, the resolve extension list, and the layer ruler every
 * sheet that ships answers to.
 *
 * `build-client.mjs` and `build-standalone-ui.mjs` each used to restate these apiece, and the
 * restatements had started to fork — a module-id spelling here, a resolve extension there. One
 * copy here is the fence: each entry keeps only its own input file, its artifact shape and its
 * own artifact checks.
 */
import { assertScopedProduct } from './cssrules.mjs'
import { sheetSource } from './sheet-source.mjs'
import { LAYER_CLASSES } from './sheets.mjs'

/** The manifest's own split: a sheet a slot of its own mounts, versus one joined into a product. */
export const isStandaloneSheet = ({ standalone: alone }) => alone === true
export const isJoinedSheet = ({ standalone: alone }) => alone !== true

/** The virtual module id a standalone sheet's body ships under: the sheet's name, namespaced. */
export const standaloneIdOf = (sheet) => `virtual:superworker-${sheet.replace(/\.css$/u, '')}`

/**
 * The standalone sheets' bodies under their virtual ids, each body read through sheet-source the
 * way every reader of the sheets reads them — one map per build, so the bodies are never
 * restated by hand beside the table that names them.
 * @param root - Repository root that holds `src/client/styles/`.
 * @param sheets - The manifest's standalone entries (`SHEETS.filter(isStandaloneSheet)`).
 */
export function standaloneBodiesOf(root, sheets) {
  return new Map(sheets.map(({ sheet }) => [standaloneIdOf(sheet), sheetSource(root, sheet)]))
}

/** The extension order rolldown resolves module paths through — one list, so neither entry
 * resolves a path the other would not. */
export const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json']

/**
 * The rolldown plugin that hands the styles out as virtual modules: every standalone sheet body
 * under its id, and — where a build joins the sheets into one product string — that product
 * under `virtual:superworker-styles`. `productCss` left undefined is the build that ships no
 * joined product: the id resolves nowhere, so nothing can import a sheet that was never joined.
 */
export function rolldownStylePlugin(bodies, productCss) {
  return {
    name: 'superworker-styles',
    resolveId(source) {
      if (source === 'virtual:superworker-styles') return productCss === undefined ? null : source
      return bodies.has(source) ? source : null
    },
    load(id) {
      if (id === 'virtual:superworker-styles') return `export default ${JSON.stringify(productCss)}`
      const body = bodies.get(id)
      return body === undefined ? null : `export default ${JSON.stringify(body)}`
    },
  }
}

/**
 * The layer ruler over **every** sheet the build ships — the joined product's sheets and the
 * standalone ones alike. A standalone sheet ships too, just not inside the joined product, and
 * a selector of its that escaped its layer lands on the host page the same way. A leak refuses
 * the build, named for the entry that found it.
 */
export function assertSheetsScoped(root, sheets, entry) {
  const leaked = assertScopedProduct(sheets.map(({ sheet }) => sheetSource(root, sheet)).join('\n'), LAYER_CLASSES)
  if (leaked.length > 0) {
    throw new Error(`${entry}: a selector in the product is not on the panel's layer (it escaped into the host page):\n  ${leaked.join('\n  ')}`)
  }
}
