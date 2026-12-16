/**
 * The sheet source reader: assembles each shipped sheet's text by expanding the shared control
 * fragments a sheet claims.
 *
 * A sheet that wears a shared control face carries a directive comment of the form
 * `/* @controls <fragment> key=value ... *\/` at the place the face is drawn. The fragment lives in
 * `src/client/styles/shared/controls.css` and uses `{{key}}` placeholders so one declaration can
 * stand under the page roots and class names of several sheets. Every reader of the sheets —
 * `build-client.mjs`, `build-standalone-ui.mjs`, `css-check.mjs` and the unit suite — reads through
 * this function, so the style check and the artifacts always judge the same CSS.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const STYLES = ['src', 'client', 'styles']
const FRAGMENT_SOURCE = join(...STYLES, 'shared', 'controls.css')
const DIRECTIVE = /^[ \t]*\/\* @controls ([a-z][\w-]*)((?:[ \t]+[\w-]+=[^\s*]+)*) \*\/[ \t]*$/gmu
const FRAGMENT_HEADER = /^[ \t]*\/\* @fragment ([a-z][\w-]*) \*\/[ \t]*$/gmu
const PLACEHOLDER = /\{\{([\w-]+)\}\}/gu

const fragmentCache = new Map()

/** Every `@fragment` block in the shared control source, keyed by name. */
function fragmentsOf(root) {
  const cached = fragmentCache.get(root)
  if (cached !== undefined) return cached
  const source = readFileSync(join(root, FRAGMENT_SOURCE), 'utf8')
  const headers = [...source.matchAll(FRAGMENT_HEADER)]
  const fragments = new Map()
  for (let i = 0; i < headers.length; i += 1) {
    const name = headers[i][1]
    if (fragments.has(name)) {
      throw new Error(`sheet-source: ${FRAGMENT_SOURCE} declares the "${name}" fragment more than once`)
    }
    const start = headers[i].index + headers[i][0].length
    const end = i + 1 < headers.length ? headers[i + 1].index : source.length
    fragments.set(name, source.slice(start, end).trim())
  }
  fragmentCache.set(root, fragments)
  return fragments
}

/**
 * One sheet's assembled text: its source with every `@controls` directive replaced by the shared
 * fragment it names, each `{{key}}` filled from the directive's `key=value` arguments.
 *
 * An unknown fragment, a missing or unused argument, or a directive that did not parse refuses the
 * read instead of shipping an incomplete sheet — a control face silently missing is the drift this
 * assembly exists to prevent.
 * @param root - Repository root that holds `src/client/styles/`.
 * @param sheet - Manifest sheet filename, e.g. `tokens.css`.
 */
export function sheetSource(root, sheet) {
  const fragments = fragmentsOf(root)
  const source = readFileSync(join(root, ...STYLES, sheet), 'utf8')
  const assembled = source.replace(DIRECTIVE, (whole, name, args) => {
    const fragment = fragments.get(name)
    if (fragment === undefined) {
      throw new Error(`sheet-source: ${sheet} includes the unknown control fragment "${name}"`)
    }
    const params = new Map()
    for (const token of args.trim().split(/\s+/u).filter((one) => one.length > 0)) {
      const at = token.indexOf('=')
      params.set(token.slice(0, at), token.slice(at + 1))
    }
    const used = new Set()
    const expanded = fragment.replace(PLACEHOLDER, (_, key) => {
      if (!params.has(key)) {
        throw new Error(`sheet-source: ${sheet} gives no value for {{${key}}} in the "${name}" fragment`)
      }
      used.add(key)
      return params.get(key)
    })
    const unused = [...params.keys()].filter((key) => !used.has(key))
    if (unused.length > 0) {
      throw new Error(`sheet-source: ${sheet} passes unused value(s) ${unused.join(', ')} to the "${name}" fragment`)
    }
    return expanded
  })
  if (/\/\* @controls\b/u.test(assembled)) {
    throw new Error(`sheet-source: ${sheet} still carries an unexpanded or malformed @controls directive`)
  }
  return assembled
}
