/* The palette layer's own contract, read in-process off the shipped sheets: every colour the
 * layer states by a literal is stated in both palettes and resolves in both, the dark scope
 * feeds the dark palette (and a negated scope does not), a component ink read from the layer
 * enters the contrast arithmetic on its real ground instead of being skipped, and the one
 * radius the panel states of its own is a token. The values are the design's to move — what
 * is locked here is the shape: two palettes, one source, no skip.
 *
 *   node --test tests/client-style-token-layer.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { colorOf, inkOnGround, palettesOf, parseRules, resolveVars } from '../tools/lib/palette.mjs'
import { sheetSource } from '../tools/lib/sheet-source.mjs'
import { SHEETS } from '../tools/lib/sheets.mjs'
import { TOKEN_LEVEL_CUTOFFS } from '../src/client/shared/token-weights.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const sheetText = (name) => sheetSource(repoRoot, name)
const LITERAL = /(#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\()/i
const DARK_SCOPE = /data-ds-dark-theme/

/* The palette layer's rules, folded the way every reader folds them: the page root (`body`)
 * and the theme's dark scope of it, every declaration a panel token. */
const paletteRules = parseRules(sheetText('tokens.css')).filter((rule) =>
  rule.declarations.length > 0
  && rule.declarations.every(([property]) => property.startsWith('--superworker-'))
  && rule.selectors.every((s) => s === 'body' || DARK_SCOPE.test(s)))

const declaredIn = (rules) => {
  const names = new Set()
  for (const rule of rules) for (const [property] of rule.declarations) names.add(property)
  return names
}
const lightRules = paletteRules.filter((rule) => rule.selectors.every((s) => !DARK_SCOPE.test(s)))
const darkRules = paletteRules.filter((rule) => rule.selectors.some((s) => DARK_SCOPE.test(s)))
const lightDeclared = declaredIn(lightRules)
const darkDeclared = declaredIn(darkRules)
/* The tokens that state their own colour — the ones the two-theme rule is about. */
const literalTokens = new Set(paletteRules
  .flatMap((rule) => rule.declarations)
  .filter(([, value]) => LITERAL.test(value))
  .map(([property]) => property))

const themeRules = parseRules(readFileSync(join(repoRoot, 'tools', 'theme.css'), 'utf8'))
const panelFiles = SHEETS.map(({ sheet }) => ({ path: sheet, rules: parseRules(sheetText(sheet)) }))
const palettes = palettesOf(themeRules, panelFiles)

test('every colour the palette layer states by a literal is stated in both palettes', () => {
  assert.ok(literalTokens.size > 0, 'the layer does state panel colours by literal')
  for (const name of [...literalTokens].sort()) {
    assert.ok(lightDeclared.has(name), `${name} has a light declaration on the page root`)
    assert.ok(darkDeclared.has(name), `${name} has a dark declaration under the theme's dark scope`)
  }
})

test('every literal-stated palette colour resolves to a colour in both palettes', () => {
  for (const name of [...literalTokens].sort()) {
    for (const palette of ['light', 'dark']) {
      const stated = palettes[palette].get(name)
      assert.notEqual(stated, undefined, `${name} is in the ${palette} palette`)
      assert.notEqual(colorOf(resolveVars(stated, palettes[palette])), undefined,
        `${name} resolves to a colour in the ${palette} palette`)
    }
  }
})

test('a dark-scoped palette rule feeds the dark palette only', () => {
  const panels = [{ path: 'probe.css', rules: parseRules(`
    .superworker-page { --superworker-map-probe: #111111; }
    body[data-ds-dark-theme] .superworker-page { --superworker-map-probe: #eeeeee; }
  `) }]
  const both = palettesOf(themeRules, panels)
  assert.equal(both.light.get('--superworker-map-probe'), '#111111')
  assert.equal(both.dark.get('--superworker-map-probe'), '#eeeeee')
})

test('a negated dark scope is a light statement, never a dark one', () => {
  const panels = [{ path: 'probe.css', rules: parseRules(`
    .superworker-page { --superworker-map-probe: #f0f0f0; }
    body:not([data-ds-dark-theme]) .superworker-page { --superworker-map-probe: #101010; }
  `) }]
  const both = palettesOf(themeRules, panels)
  assert.equal(both.light.get('--superworker-map-probe'), '#f0f0f0', 'the negation is not palette speech on the light side either')
  assert.equal(both.dark.get('--superworker-map-probe'), '#f0f0f0', 'the negation must not darken the dark palette')
})

test('a component ink read from the palette layer enters the contrast table on its real ground', () => {
  /* The way a future mark row reads a new token: the ink as the sheet states it, the ground
   * it is drawn on, the panel's own arithmetic. The layer being new is not a reason to skip. */
  for (const palette of ['light', 'dark']) {
    const measured = inkOnGround('var(--superworker-map-state-gate)', 'var(--dsw-alias-bg-layer-1)', palettes[palette])
    assert.notEqual(measured, undefined, `the state ink resolves against the card ground in the ${palette} palette`)
  }
})

test('the shared flow parameters have one source in the layer, and the wash speaks per theme', () => {
  const names = new Set(paletteRules.flatMap((rule) => rule.declarations).map(([property]) => property))
  for (const name of ['--superworker-flow-cycle', '--superworker-flow-halo', '--superworker-flow-wash', '--superworker-flow-gleam']) {
    assert.ok(names.has(name), `${name} is stated in the layer`)
  }
  const stated = (rules) => {
    const found = []
    for (const rule of rules) for (const [property, value] of rule.declarations) if (property === '--superworker-flow-wash') found.push(value)
    return found
  }
  assert.equal(stated(lightRules).length, 1, 'the wash is stated once on the light side')
  assert.equal(stated(darkRules).length, 1, 'the wash is stated once on the dark side')
})

test('the card corner is the one radius the panel states of its own, at the user-set size', () => {
  const stated = paletteRules.flatMap((rule) => rule.declarations).filter(([property]) => property === '--superworker-map-card-radius')
  assert.deepEqual(stated.map(([, value]) => value), ['14px'], 'the radius is stated once, on the light side, at 14px')
})

test('the token bar\'s level ticks sit at the weight table\'s cutoffs, in both sheets', () => {
  /* The cutoffs live in the weight table (`shared/token-weights.ts`); the tick positions the two
   * token bars draw come from the shared control fragment. Either side moving alone is the drift
   * this tie refuses: a changed cut must reach the sheets or the test goes red. */
  const cuts = TOKEN_LEVEL_CUTOFFS.map(({ maxPct }) => `${maxPct}%`)
  for (const name of ['config/shell.css', 'settings-section.css']) {
    const text = sheetText(name)
    cuts.forEach((left, i) => {
      const ticks = [...text.matchAll(new RegExp(`\\.is-t${i + 1}\\s*\\{\\s*left:\\s*${left}\\s*;`, 'gu'))]
      assert.equal(ticks.length, 1, `${name} draws the level-${i + 1} tick exactly once, at ${left}`)
    })
    assert.ok(!/\.is-t5\s*\{/u.test(text), `${name} draws no tick past the table's last cutoff`)
  }
})
