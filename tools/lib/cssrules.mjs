/**
 * The one CSS rule walk both tools share: comment stripping, brace balancing and the at-rule
 * descent each live here once, so the two readers of the panel's sheets cannot grow two
 * grammars. What a caller does with each block stays the caller's business.
 */

/** Comments never enter selectors; they are stripped, keeping the separation they drew. */
export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//gu, ' ')
}

/**
 * The index of the `}` that closes the `{` at `open`, braces inside balanced. Throws when the
 * sheet never balances — a truncated sheet read as one giant rule would say nothing true.
 */
export function closingBrace(css, open) {
  let depth = 1
  let k = open + 1
  while (k < css.length) {
    if (css[k] === '{') depth += 1
    else if (css[k] === '}') {
      depth -= 1
      if (depth === 0) return k
    }
    k += 1
  }
  throw new Error('cssrules: unbalanced braces')
}

/** At-rules that contain style rules: what the `'containers'` strategy descends into. */
export const NESTING_AT_RULES = ['@media', '@supports', '@layer']

/**
 * Every block of one sheet, in source order, flattened across the at-rules the descent
 * strategy walks into.
 *
 * `descend` picks the strategy, per at-rule prelude:
 *   - `'containers'` (default) — only the container at-rules (`@media`, `@supports`,
 *     `@layer`) are descended into; every other at-rule (`@keyframes`, `@font-face`) is
 *     carried through whole. build-client's layer ruler reads here.
 *   - `'all'` — every at-rule's body is walked into, `@keyframes` steps included; a rule
 *     inside any of them reports the nearest container prelude as `at`. css-check reads here.
 *
 * Kinds: `'rule'` is a plain rule — `prelude` stripped of comments and trimmed, `body` the
 * raw text between its braces, `at` the nearest container it sits under (`''` at the top
 * level); `'whole'` is a block carried through verbatim from `start` to `end` (a
 * non-descended at-rule, or a segment holding nothing but a comment); `'text'` is whatever
 * trails the last block; `'open'` / `'close'` bracket a descended container, `raw` carrying
 * the comments around its prelude.
 *
 * @param {{ descend?: 'containers' | 'all' }} [options]
 */
export function cssBlocks(css, { descend = 'containers' } = {}) {
  const blocks = []
  const walk = (text, at) => {
    let i = 0
    while (i < text.length) {
      const open = text.indexOf('{', i)
      if (open < 0) {
        blocks.push({ kind: 'text', text: text.slice(i) })
        break
      }
      const raw = text.slice(i, open)
      const close = closingBrace(text, open)
      const body = text.slice(open + 1, close)
      const prelude = stripComments(raw).trim()
      const container = descend === 'all' || NESTING_AT_RULES.some((rule) => prelude.startsWith(rule))
      if (prelude.startsWith('@') && container) {
        blocks.push({ kind: 'open', prelude, raw, at })
        walk(body, prelude)
        blocks.push({ kind: 'close' })
      } else if (prelude.startsWith('@') || prelude.length === 0) {
        /* @keyframes / @font-face / a comment-only segment: carried through verbatim. */
        blocks.push({ kind: 'whole', prelude, raw, body, start: i, end: close + 1 })
      } else {
        blocks.push({ kind: 'rule', prelude, raw, body, at })
      }
      i = close + 1
    }
  }
  walk(css, '')
  return blocks
}

/**
 * Whether this selector segment carries the layer's class — compared per token, not by substring:
 * split on combinators first, then split each segment on `.` / `#` / `:` / `[` into tokens; only a
 * whole token equal to the layer's class counts.
 *
 * A substring version (`part.includes('.superworker-page')`) would treat names like
 * `.superworker-pagewrap` and `.superworker-pagefoot` as "already inside the panel layer", letting
 * the whole rule escape onto the page root; their tokens are `superworker-pagewrap` and the like,
 * unequal to `superworker-page`, so the leak is caught.
 */
export function hasScopeClass(part, className) {
  return part
    .split(/[\s>+~]+/u)
    .flatMap((segment) => segment.split(/[.#:[\]]/u))
    .some((token) => token === className)
}

/**
 * The layer ruler over one joined sheet body: every selector that ships must lead with one of the
 * layer classes — the first segment of a selector must genuinely carry it. The one ancestor allowed
 * to stand before the layer class is the theme's own dark scope (`body[data-ds-dark-theme]`, the
 * exact spelling the theme switches on): a palette that speaks per theme has to qualify the page
 * root with it, and nothing else may stand there.
 *
 * A wrong prefix, or a segment the split fails to recognize (classes like `.superworker-pagewrap`
 * that embed the panel root's name), escapes it. Rules that miss their layer fail silently on the
 * page while styling the host page, so a builder that finds one stops the build instead. The two
 * artifact builds (`build-client.mjs` and `build-standalone-ui.mjs`) run it over the same sheets,
 * because the same selector escaping its layer lands on either host page the same way.
 *
 * @param css - The joined sheet body.
 * @param roots - Every layer class that ships, one per sheet — taken from the sheet table's own
 *   `root` column (tools/lib/sheets.mjs), not written out again here.
 * @returns Selectors leading with no layer; empty list if none.
 */
export function assertScopedProduct(css, roots) {
  const classes = roots.map((root) => root.replace(/^\./u, ''))
  const DARK_PREFIX = /^body\[data-ds-dark-theme\]\s+/u
  const leaked = []
  /* The walk is the shared one above, containers descended into and @keyframes carried whole —
   * the same rules the artifact carries are the rules checked. */
  for (const block of cssBlocks(css)) {
    if (block.kind !== 'rule') continue
    for (const part of block.prelude.split(',').map((one) => one.trim()).filter((one) => one.length > 0)) {
      const head = part.replace(DARK_PREFIX, '').split(/[\s>+~]+/u)[0]
      if (!classes.some((className) => hasScopeClass(head, className))) leaked.push(part)
    }
  }
  return [...new Set(leaked)]
}
