/**
 * The one reading of the panel's colour: how a shipped selector folds back to the page shape, how a
 * sheet's rules are walked, how a theme's aliases resolve in each palette, and how far a mark's ink
 * stands from the ground it is drawn on.
 *
 * `tools/css-check.mjs` runs its whole mark table through this. The unit suite reads one pair of
 * marks through it too — the chronicle's two dots, whose order on the page is a judgment about ink
 * strength and nothing else — so the question "which of these two inks is heavier" has exactly one
 * implementation to be wrong in. A second copy of the WCAG arithmetic in a test would answer the same
 * question with its own numbers, and two readers of one sheet are how a rule goes on passing after
 * the sheet stopped saying it.
 *
 * Nothing here knows which marks the panel paints or what floors it answers to: that is the
 * checker's table. This file is the arithmetic and the cascade.
 */
import { LAYER_CLASSES } from './sheets.mjs'
import { cssBlocks, stripComments } from './cssrules.mjs'

/* ------------------------------------------------------------------ cascade */

/* The layer classes the shipped sheets lead their selectors with — one per cell, read off the
 * shipping manifest rather than kept as a second copy here: a sheet added to the table is a layer
 * class here too, and a class no sheet leads with is not one. The names go into a regular expression
 * below, so the leading dot comes off. */
const LAYER_NAMES = LAYER_CLASSES.map((one) => one.replace(/^\./u, ''))

/**
 * Fold a shipped selector back into the page shape every expectation is written in.
 *
 * The sheets are stored in the shape they ship in, so a selector leads with its cell's layer class
 * (`.superworker-page .superworker-cell`, `.is-embed.superworker-issue .superworker-band`, and plain
 * `.superworker-page` for the page root). Only the first class comes off: `.is-embed.superworker-issue .superworker-page`
 * is a rule whose layer prefix is real and whose subject is a `.superworker-page` inside it.
 *
 * A selector that was nothing but the layer class becomes `body` — the page root the panel's own
 * declarations were written on. (`:root` and `body` collapse into one layer class on the way in, so
 * the checker reads them all as `body`, which is where the theme's aliases are declared too.)
 */
export function bareSelector(selector) {
  const one = new RegExp(`\\.(?:${LAYER_NAMES.join('|')})(?![\\w-])`, 'u')
  if (!one.test(selector)) return selector
  const tidy = selector.replace(one, '').trim().replace(/^[>+~]\s*/u, '').replace(/\s+/gu, ' ')
  if (tidy.length === 0) return 'body'
  return tidy.startsWith('::') ? `*${tidy}` : tidy
}

/**
 * Every rule in a sheet, in source order, flattened across at-rules. The walk itself — comment
 * stripping, brace balancing, the descent into every at-rule's body — is the shared one
 * (`cssrules.mjs`); the strategy here is `'all'`, so a rule inside any at-rule, `@keyframes` steps
 * included, is read the same way.
 *
 * A declaration is `[property, value, important]`: `!important` comes off the value and into the
 * third slot, because how loud a statement is decides who wins the cascade (below), not what the
 * statement says — a value carrying the flag would also never compare equal to the same value
 * without it.
 * @returns {{selectors: string[], declarations: [string, string, boolean][], at: string}[]}
 */
export const parseRules = (css) => cssBlocks(stripComments(css), { descend: 'all' })
  .filter((block) => block.kind === 'rule')
  .map((block) => ({
    selectors: block.prelude.split(',').map(s => bareSelector(s.trim())).filter(Boolean),
    declarations: block.body.split(';').map(p => p.trim()).filter(p => p.includes(':')).map((p) => {
      const colon = p.indexOf(':')
      const stated = p.slice(colon + 1).trim()
      const important = /!\s*important\s*$/iu.test(stated)
      return [p.slice(0, colon).trim(), important ? stated.replace(/!\s*important\s*$/iu, '').trim() : stated, important]
    }),
    at: block.at,
  }))

/* ------------------------------------------------------------- cascade */

/** One step of the rank below: no sheet's specificity reaches it, so the sheet order decides. */
const RANK_STEP = 100000

/** A statement the sheet shouts wins over every quieter one, whatever the selectors say. */
const IMPORTANT_WEIGHT = 1e12

/** Selector specificity as CSS counts it: ids, classes/attributes/pseudo-classes, elements. */
export function specificityOf(selector) {
  const body = selector.replace(/::[\w-]+(?:\([^)]*\))?/gu, '').replace(/\[[^\]]*\]/gu, '.x')
  const ids = [...body.matchAll(/#[\w-]+/gu)].length
  const classes = [...body.matchAll(/\.[\w-]+|:(?!:)[\w-]+/gu)].length
  const elements = [...body.matchAll(/(?:^|[\s>+~])([a-z][\w-]*)/giu)].length
  return ids * 100 + classes * 10 + elements
}

/** The last compound of a selector: what the rule's subject is. */
export const subjectOf = (selector) => selector.trim().split(/\s*[\s>+~]\s*/u).pop() ?? ''

/**
 * One compound selector, split into the conditions it puts on an element.
 *
 * `names` are the things a name comparison is about — a class (`.x`), the same class spelled as
 * `[class~="x"]` / `[class*="x"]` (the browser treats the two as the same restriction for these
 * forms), and the element's own name. `quals` are the other qualifications — a `[data-…]` attribute,
 * a pseudo-class — and `negatives` what `:not(…)` keeps out. Descendant and child combinators both
 * read as "an ancestor step", which is all the matching below needs.
 */
function constraintsOf(compound) {
  const names = new Set()
  const quals = new Set()
  const negatives = new Set()
  const text = compound.trim()
  const inners = [...text.matchAll(/:not\(([^)]*)\)/gu)].map(([, inner]) => inner)
  for (const inner of inners) {
    const one = constraintsOf(inner)
    for (const name of one.names) negatives.add(name)
    for (const qual of one.quals) negatives.add(qual)
  }
  const rest = text.replace(/:not\([^)]*\)/gu, '')
  for (const [, name] of rest.matchAll(/\.([\w-]+)/gu)) names.add(name)
  for (const [, body] of rest.matchAll(/\[([^\]]+)\]/gu)) {
    const classOne = body.match(/^\s*class\s*[~*^$|]?=\s*['"]?([^'"\]\s]+)/iu)
    if (classOne !== null) names.add(classOne[1])
    else quals.add(`[${body.replace(/\s+/gu, '')}]`)
  }
  for (const [, pseudo] of rest.matchAll(/(?<!:):([\w-]+)/gu)) {
    if (pseudo === 'not') continue
    if (pseudo === 'root') { names.add('body'); continue }
    quals.add(`:${pseudo}`)
  }
  const element = rest.match(/^([a-z][\w-]*)/iu)
  if (element !== null) names.add(element[1].toLowerCase())
  return { names, quals, negatives }
}

/** A selector's compounds, subject first, the rest reading up the ancestor chain.
 *
 * The split is by combinator, and only by combinator: a `~` inside `[class~="x"]`, an `+` inside an
 * attribute value or a space inside `:not(…)` is part of one compound, not a step between two. So
 * brackets and parentheses are walked by depth and quotes are honoured, instead of a regular
 * expression cutting through them. */
function splitCompounds(selector) {
  const parts = []
  let current = ''
  let depth = 0
  let quote = null
  for (const char of selector.trim()) {
    if (quote !== null) {
      current += char
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") { quote = char; current += char; continue }
    if (char === '[' || char === '(') depth += 1
    if (char === ']' || char === ')') depth = Math.max(0, depth - 1)
    if (depth === 0 && /[\s>+~]/u.test(char)) {
      if (current !== '') parts.push(current)
      current = ''
      continue
    }
    current += char
  }
  if (current !== '') parts.push(current)
  return parts
}

const compoundsOf = (selector) => splitCompounds(selector).map(constraintsOf).reverse()

const sameSet = (a, b) => a.size === b.size && [...a].every((one) => b.has(one))

/**
 * Would `candidate` paint an element that is exactly the one `element` describes?
 *
 * The subject has to say the same thing — the same classes, the same element, the same
 * qualifications, no more and no less, so `.superworker-tag[data-layer='default']` is the settings
 * chip and not this page's pill. The ancestor steps may be *fewer* in the candidate (a plain
 * `.superworker-chron-dot` also paints a dot inside an entry) but never more constrained than the
 * element's own chain, which is what keeps a rule that needs `.is-major` off the routine dot.
 */
export function paintsElement(candidate, element) {
  const c = compoundsOf(candidate)
  const e = compoundsOf(element)
  if (c.length === 0 || e.length === 0) return false
  if (!sameSet(c[0].names, e[0].names) || !sameSet(c[0].quals, e[0].quals)) return false
  if ([...c[0].negatives].some((one) => e[0].names.has(one) || e[0].quals.has(one))) return false
  if (c.length > e.length) return false
  for (let i = 1; i < c.length; i += 1) {
    if ([...c[i].names].some((one) => !e[i].names.has(one))) return false
    if ([...c[i].quals].some((one) => !e[i].quals.has(one))) return false
    if ([...c[i].negatives].some((one) => e[i].names.has(one))) return false
    if ([...e[i].negatives].some((one) => c[i].names.has(one))) return false
  }
  return true
}

/**
 * Would `candidate` paint *something that carries* what `element` describes — the looser question
 * the layout guard asks, where any qualification of the same subject still counts as a way to
 * paint it (an element-qualified restatement, an attribute selector, a more specific descendant).
 */
export function carriesElement(candidate, element) {
  const c = compoundsOf(candidate)
  const e = compoundsOf(element)
  if (c.length === 0 || e.length === 0) return false
  for (const name of e[0].names) if (!c[0].names.has(name)) return false
  for (const qual of e[0].quals) if (!c[0].quals.has(qual)) return false
  for (const negative of e[0].negatives) if (c[0].names.has(negative)) return false
  return true
}

/**
 * Every declaration that lands on the element `selector` describes, in cascade order, each with the
 * rank it wins by: `!important` first, then specificity, then the sheet order the manifest ships.
 *
 * Two readings of "lands on", because two questions are asked of this cascade: `'element'` (the
 * default) asks which statement paints *this* element, which is what a mark's ink is; `'subject'`
 * asks whether anything says this about anything carrying the name, which is the layout guard's
 * question — a title is cut whoever qualifies the selector.
 */
export function cascadeFor(selector, rulesOfFiles, mode = 'element') {
  const matches = mode === 'subject' ? carriesElement : paintsElement
  const hits = []
  let order = 0
  for (const file of rulesOfFiles) {
    for (const rule of file.rules) {
      order += 1
      /* A rule inside `@media (prefers-reduced-motion)` only applies on that query, and the guards
       * here ask what a reader without that preference gets: the reduced-motion block is read as the
       * fallback it is, never as the winning statement. */
      if (rule.at.includes('prefers-reduced-motion')) continue
      for (const one of rule.selectors) {
        /* Both sides in the page's own shape: the sheet's selectors carry their layer prefix, and a
         * table (or a test) states the element the way the page draws it. */
        if (!matches(bareSelector(one), selector)) continue
        const specificity = specificityOf(one) * RANK_STEP + order
        for (const [property, value, important] of rule.declarations) {
          const weight = important === true ? IMPORTANT_WEIGHT : 0
          hits.push({ property, value, important: important === true, rank: weight + specificity, selector: one, file: file.path })
        }
      }
    }
  }
  return hits
}

/** The declaration of one property that wins on the element `selector` describes, or `undefined`. */
export function winningDeclaration(selector, property, rulesOfFiles, mode = 'element') {
  const hits = cascadeFor(selector, rulesOfFiles, mode).filter((one) => one.property === property)
  if (hits.length === 0) return undefined
  hits.sort((a, b) => a.rank - b.rank)
  return hits[hits.length - 1]
}

/**
 * The winning declaration one of `chain`'s elements hands down to the element under it — for a
 * property the element does not state itself and CSS inherits (`white-space`), the value a reader
 * sees is the nearest ancestor's. `chain` is the guarded element's own ancestors, nearest first.
 */
export function inheritedDeclaration(chain, property, rulesOfFiles) {
  for (const ancestor of chain) {
    const won = winningDeclaration(ancestor, property, rulesOfFiles, 'subject')
    if (won !== undefined) return { ...won, handedDownBy: ancestor }
  }
  return undefined
}

/** Every `--name` a value reads through `var()`. */
export const varNames = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name]) => name)

/**
 * Substitute var() references until none are left, looking each name up in the given map (fallback
 * text wins only when the name is absent and the reference carries one). Cycle-safe.
 */
export function resolveVars(value, map, seen = new Set()) {
  let out = value
  for (let pass = 0; pass < 12; pass += 1) {
    if (!out.includes('var(')) break
    let changed = false
    out = out.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g, (whole, name, fallback) => {
      if (seen.has(name)) return whole
      const found = map.get(name)
      if (found === undefined) return fallback !== undefined ? fallback.trim() : whole
      changed = true
      seen.add(name)
      return found
    })
    if (!changed) break
  }
  return out
}

/* ------------------------------------------------------------------- colour */

export function parseColor(text) {
  const value = text.trim()
  const hex = value.match(/^#([0-9a-f]{3,8})$/i)
  if (hex) {
    const d = hex[1]
    const wide = d.length > 4
    const step = wide ? 2 : 1
    const part = (n) => parseInt(d.slice(n * step, n * step + step).padEnd(step, d[0]), 16)
    const alpha = wide && d.length === 8 ? part(3) / 255 : 1
    return { r: part(0), g: part(1), b: part(2), a: alpha }
  }
  const rgb = value.match(/^rgba?\(([^)]+)\)$/i)
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
  }
  return undefined
}

export function colorOf(value) {
  const direct = parseColor(value)
  if (direct) return direct
  const mix = value.match(/color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+([\d.]+)%\s*,\s*(transparent|#[0-9a-f]{3,8}|rgba?\([^)]*\))\s*\)/i)
  if (!mix) return undefined
  const base = colorOf(mix[1])
  const weight = Number(mix[2]) / 100
  if (!base) return undefined
  /* `color-mix` interpolates premultiplied: a 24%-black mask laid 25% over an opaque layer is the
   * mask's *hue* at the average alpha, not 24% of black at full strength. Mixing the channels
   * straight and keeping the alpha overstates how dark the result lands — 203 where the browser
   * paints 240 — so the arithmetic here does what the browser does. When one side is transparent
   * the two readings agree. */
  const parts = mix[3].toLowerCase() === 'transparent' ? { r: 0, g: 0, b: 0, a: 0 } : colorOf(mix[3])
  if (!parts) return undefined
  const share = 1 - weight
  const alpha = base.a * weight + parts.a * share
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 }
  return {
    r: (base.r * base.a * weight + parts.r * parts.a * share) / alpha,
    g: (base.g * base.a * weight + parts.g * parts.a * share) / alpha,
    b: (base.b * base.a * weight + parts.b * parts.a * share) / alpha,
    a: alpha,
  }
}

/** The ink as it lands on the ground, once its own alpha is composited. */
export function over(ink, ground) {
  if (ink.a >= 1) return ink
  return {
    r: ink.r * ink.a + ground.r * (1 - ink.a),
    g: ink.g * ink.a + ground.g * (1 - ink.a),
    b: ink.b * ink.a + ground.b * (1 - ink.a),
    a: 1,
  }
}

const channel = (c) => {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
export const luminance = ({ r, g, b }) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)

/** WCAG contrast ratio. */
export function contrast(ink, ground) {
  const a = luminance(over(ink, ground))
  const b = luminance(ground)
  const [hi, lo] = a > b ? [a, b] : [b, a]
  return (hi + 0.05) / (lo + 0.05)
}

export const hex = (c) => '#' + [c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase()

/* ----------------------------------------------------------------- palettes */

/**
 * One palette's token map: theme `:root` then the palette block, then every panel sheet's own
 * `:root`-ish declarations (last wins, which is how the ramp's per-day ink is read).
 *
 * The order is the cascade's own: the sheets are handed in the order the manifest ships them, so a
 * token two sheets both declare reads as the one that ships last.
 * @param themeRules - The theme sheet's parsed rules.
 * @param panelFiles - `{ path, rules }` for every shipped sheet, in shipping order.
 * @param palette - `'light'` or `'dark'`.
 */
export function paletteMapOf(themeRules, panelFiles, palette) {
  const map = new Map()
  const collect = (rules, test) => {
    for (const rule of rules) {
      if (!rule.selectors.some(test)) continue
      for (const [name, value] of rule.declarations) if (name.startsWith('--')) map.set(name, value)
    }
  }
  collect(themeRules, s => s === ':root')
  collect(themeRules, s => s === 'body')
  if (palette === 'dark') collect(themeRules, s => s.includes('data-ds-dark-theme'))
  // Panel sheets: `body` first (the panel's own ladder lives there, beside the
  // theme's aliases), then `:root` numbers, then the per-state declarations. The
  // sheets are stored layer-prefixed; `bareSelector` folds them back to this shape.
  for (const file of panelFiles) collect(file.rules, s => s === 'body')
  for (const file of panelFiles) collect(file.rules, s => s === ':root')
  for (const file of panelFiles) collect(file.rules, s => /^\.superworker-/.test(s) && s.includes('['))
  /* The palette layer's dark scope: a panel rule scoped with the theme's own dark
   * attribute speaks for the dark palette, the same way the theme's dark block does.
   * A negated scope (`:not([data-ds-dark-theme])`) is a light statement, so it never
   * feeds this map. Collected last, so a dark statement wins the dark palette's
   * last-wins race against the sheet's own light declarations. */
  if (palette === 'dark') {
    for (const file of panelFiles) {
      collect(file.rules, s => s.includes('data-ds-dark-theme') && !/:not\([^)]*data-ds-dark-theme/u.test(s))
    }
  }
  return map
}

/** Both palettes at once, in the order they are reported. */
export function palettesOf(themeRules, panelFiles) {
  return { light: paletteMapOf(themeRules, panelFiles, 'light'), dark: paletteMapOf(themeRules, panelFiles, 'dark') }
}

/**
 * One mark's ink measured against its ground in one palette: the ratio, the ink as it lands, and the
 * ground it lands on. `undefined` when either side does not resolve — a token nobody defines paints
 * nothing, and that is a different failure from being too pale.
 *
 * A ground with alpha of its own (`color-mix` of a mask laid over a layer) is not a colour until it
 * is put on something: it is composited over `under` first, the surface the sheet paints it over. So
 * what is measured is the colour a reader's eye receives, not the colour the rule names.
 * @param ink - The ink as the sheet states it, `var(...)` and all.
 * @param ground - The ground as the sheet states it, `var(...)` and all.
 * @param map - The palette's token map.
 * @param under - What stands under a translucent ground, by default the page's base.
 */
export function inkOnGround(ink, ground, map, under = 'var(--dsw-alias-bg-base)') {
  const resolvedInk = colorOf(resolveVars(ink, map))
  const stated = colorOf(resolveVars(ground, map))
  const beneath = colorOf(resolveVars(under, map))
  if (!resolvedInk || !stated || !beneath) return undefined
  const resolvedGround = over(stated, beneath)
  return { ratio: contrast(resolvedInk, resolvedGround), ink: hex(over(resolvedInk, resolvedGround)), ground: hex(resolvedGround) }
}
