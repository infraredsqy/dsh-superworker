#!/usr/bin/env node
/**
 * The panel's stylesheet self-check.
 *
 * DSH's own stylesheet contracts (`ui-theme`'s specs, and the scan helper they
 * share) range over the harness's `packages/` tree. A plugin lives outside it,
 * so it cannot be held to those specs by running them — this script runs the
 * same set of questions against this repo's own sheets, and adds the two things
 * those specs leave to a human: which alias each mark inks itself with, and
 * whether that ink clears this panel's contrast floors in both palettes.
 *
 * Usage: node tools/css-check.mjs [--root <dir>] [--quiet]
 * Exit code 0 when every question passes.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sheetSource } from './lib/sheet-source.mjs'
import { SHEETS } from './lib/sheets.mjs'
import { palettesOf, inkOnGround, parseRules, resolveVars, varNames, winningDeclaration, inheritedDeclaration, colorOf } from './lib/palette.mjs'

const argv = process.argv.slice(2)
const argOf = (flag) => {
  const at = argv.indexOf(flag)
  return at >= 0 ? argv[at + 1] : undefined
}
const QUIET = argv.includes('--quiet')
const ROOT = resolve(argOf('--root') ?? fileURLToPath(new URL('..', import.meta.url)))
/* The design blueprint: a local, gitignored snapshot — the four hand-drawn pages and their own
 * page-shaped sheets. Nothing here is required; with it absent the page-link section has nothing
 * to check and the rest of this file runs unchanged. */
const PREVIEW = join(ROOT, 'design')
/* The sheets that ship, in the shape they ship in — the panel's own source. */
const STYLES = join(ROOT, 'src', 'client', 'styles')
/* DSH's own theme values, copied down so the two palettes and the contrast floors resolve offline.
 * An input of this check, not a preview asset: it lives here, with the checker. */
const THEME_SHEET = join(ROOT, 'tools', 'theme.css')

/* ------------------------------------------------- parsing and colour */

/* The selector folding, the sheet walk, the two palettes and the WCAG arithmetic all come from
 * `tools/lib/palette.mjs`: the unit suite reads the chronicle's two dots through the same
 * functions, so the answer to "which of these two inks is heavier" is computed once. What stays
 * this file's is which marks the panel paints, what floors they answer to, and every other
 * question below. */

/* -------------------------------------------------------------------- input */

const failures = []
const fail = (section, detail) => failures.push(`${section}: ${detail}`)

const read = (path) => readFileSync(path, 'utf8')
/* The sheet set and its cascade order are the artifact's, not this checker's invention: both
 * come from the shared manifest (tools/lib/sheets.mjs), the same list build-client joins into
 * the bundle, and each sheet's text is assembled the same way through sheet-source (the shared
 * control fragments expanded as the build expands them). Last-wins readings therefore fall to
 * whichever sheet ships last — the cascade's own winner. The directory itself is scanned only to
 * catch the opposite mistake out loud: a .css sitting in styles/ but not on the manifest ships
 * nowhere, and a manifest sheet missing from disk means the artifact would be built short a sheet.
 * Either one refuses the check. */
const stylesDir = STYLES
const manifestSheets = SHEETS.map(({ sheet }) => join(stylesDir, sheet))
const absent = manifestSheets.filter((p) => !existsSync(p))
if (absent.length > 0) throw new Error(`sheets the manifest ships are missing under ${STYLES}: ${absent.join(', ')}`)
const strays = existsSync(stylesDir)
  ? readdirSync(stylesDir).filter(n => n.endsWith('.css') && !SHEETS.some(({ sheet }) => sheet === n)).sort()
  : []
if (strays.length > 0) throw new Error(`sheets not on the shipping manifest (tools/lib/sheets.mjs) — they ship nowhere: ${strays.join(', ')}`)
const panelSheets = manifestSheets
const pages = existsSync(PREVIEW)
  ? readdirSync(PREVIEW).filter(n => n.endsWith('.html')).sort().map(n => join(PREVIEW, n))
  : []

if (!existsSync(THEME_SHEET)) throw new Error(`no theme sheet at ${THEME_SHEET}`)

const rel = (p) => relative(ROOT, p).split(sep).join('/')
const themeRules = parseRules(read(THEME_SHEET))
const panelFiles = SHEETS.map(({ sheet }) => ({
  path: join(stylesDir, sheet),
  rules: parseRules(sheetSource(ROOT, sheet)),
}))

/* Both palettes, built by the shared walker in the cascade's own order: the theme's `:root` and
 * `body`, the dark block, then every shipped sheet's own declarations, last wins. */
const PALETTES = palettesOf(themeRules, panelFiles)
/* The theme's own two palettes, the shipped sheets' declarations left out: the alias checks ask
 * what the THEME defines. A sheet declaring an alias-shaped name of its own must not answer that
 * question for itself — read against the cascade's maps, an invented `--dsw-*`/`--ds-*` name the
 * panel declares and reads would sit in both palettes and pass as "defined by the theme". */
const THEME_PALETTES = palettesOf(themeRules, [])

/* Section banners carry names, not numbers: the source's blocks are laid out by subject, not
 * in report order, and a number here would drift against the report's own index. The report
 * below is where the rows are numbered. */

/* ------------------------------------------------------ colours, aliases */

const LITERAL = /(#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\()/i
/** Aliases a feature sheet may spend. Anything else is either the theme's own
 * business or a raw palette step. */
const ALIAS_FAMILIES = /^--(?:dsw-alias-|dsw-elevation|dsw-menu-|dsw-mask-|dsw-radius-|dsw-font-|dsw-focus-|dsw-corner-shape|dsw-specific-|ds-font-|ds-ease-|ds-transition-|superworker-)/

/* The panel token declaration layer: the one sheet allowed to state panel colour
 * literals, and the one place a theme selector may stand — and only in declarations
 * that define panel tokens on the page root (as the palette folds it, `body`) or the
 * theme's own dark scope of it. A component rule inside the same sheet, and every
 * declaration in every other sheet, are still checked the usual way: the exception is
 * the palette's own definitions, never the file they live in. */
const TOKEN_LAYER = rel(join(STYLES, 'tokens.css'))
const DARK_SCOPE = /data-ds-dark-theme/
const isTokenLayer = (file) => rel(file.path) === TOKEN_LAYER
/* A palette rule: every selector it speaks through is the page root or the dark scope,
 * and every declaration it makes defines a panel token. The dark side is the theme's
 * positive dark scope and nothing else — a negated scope would be exempt from the theme
 * ban below while feeding no palette, so it is not palette speech. Anything else in the
 * layer is component CSS and keeps the component rules. */
const isPaletteRule = (rule) =>
  rule.declarations.length > 0
  && rule.declarations.every(([property]) => property.startsWith('--superworker-'))
  && rule.selectors.every((s) => s === 'body' || /^body\[data-ds-dark-theme\]$/.test(s))

let literalCount = 0
let paletteLiteralCount = 0
let rawStepCount = 0
/* Every custom property the sheets declare themselves: a component may own one for
 * its own layout contract, and reading it back is what makes that a contract. */
const declared = new Set()
/* Declarations the panel sheets make themselves. `--superworker-*` is this panel's own
 * vocabulary (ink steps, marks, the two floors), so where it is declared is the
 * thing to ask about: the theme sheet carries none of it. */
const panelDeclared = new Set()
for (const file of panelFiles) {
  for (const rule of file.rules) for (const [property] of rule.declarations) if (property.startsWith('--')) panelDeclared.add(property)
}
for (const file of [...panelFiles, { path: THEME_SHEET, rules: themeRules }]) {
  for (const rule of file.rules) for (const [property] of rule.declarations) if (property.startsWith('--')) declared.add(property)
}
/** Properties a page's script passes in, each with a fallback where it is read. The names are
 * collected from the client's own sources (style-object keys and `setProperty` calls), not from
 * these sheets' fallbacks: a fallback written in a sheet vouches for itself, so a misspelled name
 * would slip past both the family check and the declaration check below. */
const CLIENT_SRC = join(ROOT, 'src', 'client')
const optional = new Set()
const styleKeyInSource = /['"](--[\w-]+)['"](?:\s+as\s+string)?\]?\s*:|setProperty\(\s*['"](--[\w-]+)['"]/g
/* A comment is not a write: whole comment lines are dropped before the key regex runs, so a
 * `'--x':`-shaped string inside one cannot vouch a token no client code writes. Comment lines
 * only — a `//` line, a block comment's own lines, every line a block comment crosses — because
 * a line that is code with a trailing comment still carries real keys, and a `//` inside a
 * string literal (`'http://…'`) makes a character-level strip unsafe for them. */
const withoutCommentLines = (text) => {
  const kept = []
  let inBlock = false
  for (const line of text.split(/\r?\n/)) {
    let rest = line
    if (inBlock) {
      const end = rest.indexOf('*/')
      if (end < 0) continue
      inBlock = false
      rest = rest.slice(end + 2)
    }
    const trimmed = rest.trim()
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) { inBlock = true; continue }
      const tail = rest.slice(rest.indexOf('*/') + 2)
      if (tail.trim() !== '' && !tail.trim().startsWith('//')) kept.push(tail)
      continue
    }
    kept.push(rest)
  }
  return kept.join('\n')
}
const visitClient = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) visitClient(path)
    else if (/\.[jt]sx?$/.test(entry.name)) {
      for (const match of withoutCommentLines(read(path)).matchAll(styleKeyInSource)) optional.add(match[1] ?? match[2])
    }
  }
}
if (existsSync(CLIENT_SRC)) visitClient(CLIENT_SRC)
/* Custom properties the client's TSX writes inline, so no sheet may declare a value for them:
 * the map's card box (`map.tsx`, from `map-layout.ts`'s `CARD_W` / `CARD_H`), and the overview
 * pane's own box (`overview.tsx`, from `overview-geom.ts` — the fold and the entrance are the one
 * reader, and a pane that has not been given a box has no business folding or growing). The sheet
 * reads them fallback-less on purpose — the inline style is the only writer, and a CSS-declared copy
 * could only drift. */
const scriptWritten = new Set([
  '--card-w',
  '--card-h',
  '--superworker-pane-w',
  '--superworker-pane-h',
  '--superworker-pane-fold',
  '--superworker-born-x',
  '--superworker-born-y',
  '--superworker-born-s',
])
for (const file of panelFiles) {
  for (const rule of file.rules) {
    const paletteDefined = isTokenLayer(file) && isPaletteRule(rule)
    for (const [property, value] of rule.declarations) {
      if (LITERAL.test(value) && !paletteDefined) {
        literalCount += 1
        fail('literal colour', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
      } else if (LITERAL.test(value)) {
        paletteLiteralCount += 1
      }
      for (const name of varNames(value)) {
        if (name.startsWith('--dsw-static-')) {
          rawStepCount += 1
          fail('raw palette step', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
        } else if (!ALIAS_FAMILIES.test(name) && !declared.has(name) && !optional.has(name) && !scriptWritten.has(name)) {
          fail('unknown token family', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${name} }`)
        }
      }
    }
  }
}

/* Theme selectors stay out of a feature sheet: light/dark is the theme owner's. */
const THEME_SELECTOR = /(data-ds-dark-theme|data-theme|prefers-color-scheme|\.dark\b|\bdark-mode\b)/
let themeSelectorCount = 0
for (const file of panelFiles) {
  for (const rule of file.rules) {
    /* The palette layer may speak per theme through the theme's own dark scope on its
     * selector — the only shape allowed. An at-rule theme selector (`@media`
     * `prefers-color-scheme`) stays banned everywhere: DSH's theme switches on the body
     * attribute, and a second mechanism beside it would be a second theme. */
    const paletteDefined = isTokenLayer(file) && isPaletteRule(rule)
    if (rule.at && THEME_SELECTOR.test(rule.at) && !/prefers-reduced-motion/.test(rule.at)) {
      themeSelectorCount += 1
      fail('theme selector', `${rel(file.path)} ${rule.at}`)
    }
    for (const selector of rule.selectors) {
      if (THEME_SELECTOR.test(selector) && !paletteDefined) {
        themeSelectorCount += 1
        fail('theme selector', `${rel(file.path)} ${selector}`)
      }
    }
  }
}

/* --------------------------------------------------------- theme aliases */

/* Both theme palettes have to define every alias-shaped name the panel reads — the theme's own
 * maps, not the cascade's: a sheet declaring a `--dsw-*`/`--ds-*` name of its own is inventing a
 * theme alias, and it fails here rather than vouching for itself through PALETTES. */
const panelTokens = new Set()
for (const file of panelFiles) {
  for (const rule of file.rules) for (const [, value] of rule.declarations) for (const name of varNames(value)) panelTokens.add(name)
}
let undefinedTokens = 0
for (const name of [...panelTokens].sort()) {
  if (!name.startsWith('--dsw-') && !name.startsWith('--ds-')) continue
  for (const palette of ['light', 'dark']) {
    if (!THEME_PALETTES[palette].has(name)) {
      undefinedTokens += 1
      fail('alias not defined by the theme', `${name} (${palette})`)
    }
  }
}

/* ---------------------------------------------------------- panel tokens */

/* The same question on the panel's own side: a `--superworker-*` name with a letter off
 * (`--superworker-ink44`) paints nothing in either palette, raises nothing, and every mark it
 * inks just goes missing. A name a page's script hands in is written with a fallback — or is one
 * of the script's own boxes, which no sheet may declare and whose only reader is a keyframe. */
let undeclaredPanelTokens = 0
for (const name of [...panelTokens].sort()) {
  if (!name.startsWith('--superworker-')) continue
  if (!panelDeclared.has(name) && !optional.has(name) && !scriptWritten.has(name)) {
    undeclaredPanelTokens += 1
    fail('panel token not declared', name)
  }
}

/* ------------------------------------- panel palette, both themes */

/* The palette layer's own two-theme rule, on top of the resolution the palettes above
 * already give it. A token that states a colour literal is theme-blind — left alone it
 * would paint its light value into the dark palette too — so a token that states one
 * must be stated twice: light on the page root, dark under the theme's dark scope —
 * the dark statement may read an alias, but it has to be there. A token that only
 * reads the theme's aliases inherits the theme's own two-theme resolution and is not
 * asked again. What this watches is the shape of the layer, not the values; the
 * values are the design's to move. */
let paletteThemeMisses = 0
let paletteUnresolved = 0
const paletteRules = panelFiles.filter(isTokenLayer).flatMap(({ rules }) => rules).filter(isPaletteRule)
const lightDeclared = new Set()
const darkDeclared = new Set()
const literalTokens = new Set()
for (const rule of paletteRules) {
  const dark = rule.selectors.some((s) => DARK_SCOPE.test(s))
  for (const [property, value] of rule.declarations) {
    ;(dark ? darkDeclared : lightDeclared).add(property)
    if (LITERAL.test(value)) literalTokens.add(property)
  }
}
for (const name of [...literalTokens].sort()) {
  if (lightDeclared.has(name) && darkDeclared.has(name)) continue
  paletteThemeMisses += 1
  fail('panel colour token missing a palette', `${name} — light ${lightDeclared.has(name) ? 'stated' : 'missing'}, dark ${darkDeclared.has(name) ? 'stated' : 'missing'}`)
}
/* And each of them has to resolve to a colour in both palettes: a dark value reading a
 * token the dark palette lacks paints nothing, which is a different failure from being
 * too pale. The dark map reads the dark-scoped declarations last, so what resolves here
 * is what the page would paint. */
for (const name of [...literalTokens].sort()) {
  for (const palette of ['light', 'dark']) {
    const stated = PALETTES[palette].get(name)
    if (stated !== undefined && colorOf(resolveVars(stated, PALETTES[palette])) !== undefined) continue
    paletteUnresolved += 1
    fail('panel colour token unresolvable', `${name} (${palette})`)
  }
}

/* --------------------------------------------- radius scale, full-round pair */

/* The scale is the theme's, and so is the token vocabulary a radius may spend. The tokens are read
 * off the theme's own maps, not the cascade's — the same question the alias check above asks — so a
 * radius token a sheet invents cannot vouch for itself through PALETTES; and the question covers
 * every var() a radius value reads, the panel's own `--superworker-*` naming included, which the
 * alias families never see: a `6px` hidden inside an invented token's own declaration would
 * otherwise ride a radius property past the px bounds below unseen. */
const themeTokens = new Set([...THEME_PALETTES.light.keys()])
/* The panel's own radius tier: the token layer may state a radius of its own — the map
 * card's user-set 14px — as a `*-radius` token holding a bare px length, and a radius
 * property may spend it through var(). The exemption is the declared token, not the
 * scale: a bare px radius and an undeclared token in any sheet still fail below, and a
 * panel token that is not a stated radius buys nothing here. */
const panelRadiusTokens = new Set()
for (const file of panelFiles) {
  if (!isTokenLayer(file)) continue
  for (const rule of file.rules) {
    if (!isPaletteRule(rule)) continue
    for (const [property, value] of rule.declarations) {
      if (/-radius$/.test(property) && /^-?\d+(?:\.\d+)?px$/.test(value.trim())) panelRadiusTokens.add(property)
    }
  }
}
let radiusOffScale = 0
let fullRoundUnpaired = 0
const RADIUS_PROPERTY = /^(?:border(?:-[a-z]+)*?-radius|--dsl-[\w-]*radius)$/
for (const file of [...panelFiles, { path: THEME_SHEET, rules: themeRules }]) {
  for (const rule of file.rules) {
    const declarations = rule.declarations
    for (const [property, value] of declarations) {
      if (!RADIUS_PROPERTY.test(property)) continue
      const offScale = [...value.matchAll(/\b(\d+(?:\.\d+)?)px\b/g)].some(([, n]) => Number(n) > 4 && Number(n) < 99)
      const missingToken = varNames(value).some(n => !themeTokens.has(n) && !panelRadiusTokens.has(n))
      if (offScale || missingToken) {
        radiusOffScale += 1
        fail('radius off the shared scale', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
      }
    }
    const fullRound = declarations.some(([property, value]) => property === 'border-radius'
      && value.split(/\s+/).some(part => part === '50%' || part === '100%' || (part.endsWith('px') && Number.parseFloat(part) >= 99)))
    if (fullRound && !declarations.some(([property, value]) => property === 'corner-shape' && value === 'round')) {
      fullRoundUnpaired += 1
      fail('full-round radius without corner-shape: round', `${rel(file.path)} ${rule.selectors.join(', ')}`)
    }
  }
}

/* ------------------------------------------------ borders and elevation */

const ELEVATED_SHADOW = /--dsw-(?:elevation-|shadow-lv)/
const NEUTRAL_BORDER = /--dsw-alias-border-/
const STATE_COLOR = /--dsw-alias-state-|--dsw-alias-link/
const BORDER_EDGE = /^border(?:-top|-bottom|-left|-right)?(-width)?$/
/* Ring tracks: the border is the drawn graphic (a rotating ring), not an outline,
 * so it keeps its width — the same exemption the theme's elevation spec spells out.
 * The panel draws the state mark's ring once, in the tokens.css shared block, and
 * the overview draws its own smaller one in its sheet; each is the rule it lives in. */
const RING_TRACKS = new Set(['tokens.css .superworker-state.is-run', 'overview.css .superworker-oring', 'overview.css .superworker-overview.is-plain .superworker-obadge.is-run'])
/* The exemption is anchored, not trusted blind. The table spells the rule as
 * `file selector`, and that spelling can rot — the rule moves file, or its selector
 * changes shape — at which point the exemption exempts nothing while the border it
 * was written for starts failing from some other corner, and nothing points at the
 * table. So the walk holds every entry to two questions: it still matches a rule,
 * and the rule it matches is still what made it exempt — a rotating ring, read off
 * the panel's shared `superworker-spin` animation rather than off the table's own
 * word. Either question failing is a failure, named as such. */
const ringHits = new Map()
let ringRotten = 0
for (const file of panelFiles) {
  const name = rel(file.path).split('/').pop()
  for (const rule of file.rules) {
    for (const selector of rule.selectors) {
      const key = `${name} ${selector}`
      if (!RING_TRACKS.has(key)) continue
      if (!ringHits.has(key)) ringHits.set(key, [])
      ringHits.get(key).push(rule)
    }
  }
}
for (const key of [...RING_TRACKS].sort()) {
  const rules = ringHits.get(key) ?? []
  if (rules.length === 0) {
    ringRotten += 1
    fail('ring-track exemption no longer matches any rule', `${key} — the rule moved file or changed its selector; update RING_TRACKS`)
  } else if (!rules.some((rule) => rule.declarations.some(([property, value]) => property === 'animation' && value.includes('superworker-spin')))) {
    ringRotten += 1
    fail('ring-track exemption names no spinning ring', `${key} — no matched rule carries the superworker-spin animation; update RING_TRACKS or give the ring its spin back`)
  }
}
let elevationPairedWithBorder = 0
let neutralBorderWide = 0
let stateBorderNarrow = 0
let filledDividerWide = 0
for (const file of panelFiles) {
  for (const rule of file.rules) {
    const elevated = rule.declarations.some(([property, value]) => property === 'box-shadow' && ELEVATED_SHADOW.test(value))
    if (elevated) {
      const bordered = rule.declarations.some(([property, value]) => property.startsWith('border') && !property.startsWith('border-radius') && NEUTRAL_BORDER.test(value))
      if (bordered) {
        elevationPairedWithBorder += 1
        fail('elevation shadow beside a neutral border', `${rel(file.path)} ${rule.selectors.join(', ')}`)
      }
      const paintsMenu = rule.declarations.some(([property, value]) => (property === 'background' || property === 'background-color')
        && /--dsw-(?:specific-menu|menu-surface-fill)/.test(value))
      if (paintsMenu && !rule.declarations.some(([property, value]) => property === 'backdrop-filter' && value === 'var(--dsw-menu-backdrop-filter)')) {
        fail('menu fill without the shared backdrop filter', `${rel(file.path)} ${rule.selectors.join(', ')}`)
      }
    }
    for (const [property, value] of rule.declarations) {
      if (BORDER_EDGE.test(property) && value.includes('solid')) {
        const width = resolveVars(value, PALETTES.light).trim().split(/\s+/)[0]
        const exempt = rule.selectors.some(s => RING_TRACKS.has(`${rel(file.path).split('/').pop()} ${s}`))
        if (NEUTRAL_BORDER.test(value) && width !== '0.5px' && !exempt) {
          neutralBorderWide += 1
          fail('neutral border off the hairline', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
        }
        if (STATE_COLOR.test(value) && width !== '1px') {
          stateBorderNarrow += 1
          fail('state-coloured border not 1px', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
        }
      }
      if ((property === 'background' || property === 'background-color') && NEUTRAL_BORDER.test(value)) {
        const box = rule.declarations.find(([p]) => p === 'height' || p === 'width')
        if (box && box[1].trim() === '1px') {
          filledDividerWide += 1
          fail('filled divider off the hairline', `${rel(file.path)} ${rule.selectors.join(', ')} { ${box[0]}: 1px }`)
        }
      }
    }
  }
}

/* ------------------------------------------------------ menus, links */

let menuRoleContainers = 0
let nativeSelects = 0
let anchors = 0
for (const page of pages) {
  const text = read(page)
  const roles = [...text.matchAll(/role="(menu|listbox)"/g)]
  menuRoleContainers += roles.length
  for (const role of roles) {
    // A static page has no MenuSurface component to wrap anything in, so a
    // menu role here means a second menu material was invented.
    fail('menu role without MenuSurface', `${rel(page)} role="${role[1]}"`)
  }
  nativeSelects += [...text.matchAll(/<select\b/g)].length
  anchors += [...text.matchAll(/<a\s/g)].length
}

let menuMaterialOverrides = 0
for (const file of panelFiles) {
  for (const rule of file.rules) {
    for (const [property, value] of rule.declarations) {
      if (property === '--dsw-menu-surface-fill' || property === '--dsw-menu-backdrop-filter' || property === '--dsw-specific-menu') {
        menuMaterialOverrides += 1
        fail('menu material redefined outside the theme', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property} }`)
      }
      if (property === 'backdrop-filter' && value !== 'var(--dsw-menu-backdrop-filter)') {
        fail('backdrop filter not the theme material', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
      }
    }
  }
  for (const rule of file.rules) {
    for (const selector of rule.selectors) {
      if (!/(^|[\s,>+~])a(?::|\[|[\s,>+~.]|$)/.test(selector)) continue
      const colored = rule.declarations.some(([property, value]) => (property === 'color' || property.startsWith('border')) && value.includes('--dsw-alias-link'))
      if (!colored) fail('link selector without the link alias', `${rel(file.path)} ${selector}`)
    }
  }
}

/* -------------------------------------------- hover and the card face */

/* A card carries a reading on its own surface: the amber ring that says a person
 * has to move is an inset shadow on `.superworker-card`, and the card's raised look is its
 * fill. A hover that paints either does two things at once — it covers the ring
 * (the reading is gone while the pointer is on it) and, because both paint through
 * the same transition, it sweeps a solid block through the interpolation. So a hover
 * on a card moves the stroke and leaves the face alone; a row keeps its fill. */
const CARD = /\.(?:superworker-card|superworker-zcard|superworker-case)(?![\w-])/
const HOVER = /:(?:hover|active)\b/
const FACE_INK = new Set(['background', 'background-color', 'box-shadow', 'filter', 'backdrop-filter', 'opacity'])
let hoverPaintsFace = 0
for (const file of panelFiles) {
  for (const rule of file.rules) {
    if (!rule.selectors.some(s => CARD.test(s) && HOVER.test(s))) continue
    for (const [property, value] of rule.declarations) {
      if (!FACE_INK.has(property)) continue
      hoverPaintsFace += 1
      fail('card hover paints the face', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} }`)
    }
  }
}

/* -------------------------- panel tokens that would resolve to nothing */

/* The theme declares its aliases on `body`, and a custom property's var() is
 * substituted where the declaration sits. A panel token declared on `:root` or
 * `html` therefore resolves against an element that has no alias yet, computes
 * to the guaranteed-invalid value, and paints nothing — in both palettes. */
const ALIAS_READ = /var\(\s*--(?:dsw|ds)-/
let rootTokensWithAlias = 0
for (const file of panelFiles) {
  for (const rule of file.rules) {
    if (!rule.selectors.some(s => s === ':root' || s === 'html' || s === 'html, body' || s === 'body, html')) continue
    for (const [property, value] of rule.declarations) {
      if (!property.startsWith('--')) continue
      if (ALIAS_READ.test(value) || panelTokensFeed(value)) {
        rootTokensWithAlias += 1
        fail('panel token on html with a theme alias in it', `${rel(file.path)} ${rule.selectors.join(', ')} { ${property}: ${value} } — declare it on body`)
      }
    }
  }
}
function panelTokensFeed(value, depth = 0) {
  if (depth > 6) return false
  for (const name of varNames(value)) {
    if (!name.startsWith('--superworker-')) continue
    for (const file of panelFiles) {
      for (const rule of file.rules) {
        for (const [property, declared] of rule.declarations) {
          if (property !== name) continue
          if (ALIAS_READ.test(declared) || panelTokensFeed(declared, depth + 1)) return true
        }
      }
    }
  }
  return false
}

/* -------------------------------------------- the mark inks and floors */

const floorOf = (name, fallback) => {
  const found = PALETTES.light.get(name)
  const value = found === undefined ? undefined : Number(resolveVars(found, PALETTES.light))
  return Number.isFinite(value) ? value : fallback
}
const FLOOR = { A: floorOf('--superworker-mark-floor', 3), B: floorOf('--superworker-mark-floor-dense', 1.5) }

/**
 * The marks this panel paints, each tied to the rule that paints it: the check
 * fails when a sheet stops saying what the table says it says. `tier` is the floor
 * the mark answers to ('A' a mark the reader resolves on its own, 'B' one read as
 * part of a dense row), or null for a reading that is the theme's own value rather
 * than a choice made here.
 *
 * `where` is the instance the reading belongs to, `decl` the rule whose declaration
 * carries the ink (defaulting to `where`). The two differ where one rule paints the
 * same mark in two places that stand on different grounds — a board card
 * (`.superworker-card`, `--dsw-alias-bg-layer-1`) and a detail row (`.superworker-row`,
 * `--dsw-alias-bg-base`) — so one row per place.
 */
/* The chronicle's two dots are the one pair of marks on this page that are told apart by an ancestor
 * class (`is-major` on the entry), so each row describes the instance it is about in full: a routine
 * dot is a dot inside an entry that is NOT major, and the emphasis is one inside an entry that is.
 * One class, two inks — and `element` is what keeps the cascade from reading the wrong one. */
const ROUTINE_DOT = '.superworker-chron-entry:not(.is-major) .superworker-chron-dot'

/* The ground the opened entry's cells land on is the rule that paints it, read through the same
 * cascade as the ink: a table that keeps its own copy of the patch would pass while the sheet painted
 * something else, which is exactly the drift this whole reading exists to catch. */
const PATCH_ROW = '.superworker-chron-rows'

const MARKS = [
  { what: 'register mark · resolved', where: '.superworker-cell', property: 'background', ink: 'var(--superworker-ink-2)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'card state mark · entering next', where: '.superworker-card .superworker-state.is-next', decl: '.superworker-state.is-next', property: 'border', ink: 'var(--superworker-ink-3)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  { what: 'detail row mark · entering next', where: '.superworker-row .superworker-state.is-next', decl: '.superworker-state.is-next', property: 'border', ink: 'var(--superworker-ink-3)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'issue pool mark · acknowledged', where: '.superworker-cell.is-acknowledged', property: 'box-shadow', ink: 'var(--superworker-ink-2)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'issue pool mark · rejected', where: '.superworker-cell.is-rejected', property: 'box-shadow', ink: 'var(--superworker-ink-3)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'severity tier · heaviest (P0)', where: '.is-P0', property: '--sev', ink: 'var(--superworker-ink-1)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'severity tier · second (P1)', where: '.is-P1', property: '--sev', ink: 'var(--superworker-ink-2)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'severity tier · third (P2)', where: '.is-P2', property: '--sev', ink: 'var(--superworker-ink-3)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'severity tier · lightest (P3, the dense row)', where: '.is-P3', property: '--sev', ink: 'var(--superworker-ink-4)', ground: '--dsw-alias-bg-base', tier: 'B' },
  { what: 'weight bar cell · empty slot', where: '.superworker-block', property: 'box-shadow', ink: 'var(--superworker-ink-4)', ground: '--dsw-alias-bg-base', tier: 'B' },
  /* The amber ring is an inset shadow on the card's own face, so the card's fill is
   * its ground — not the layer the card itself sits on. */
  { what: 'card gate · amber ring', where: '.superworker-card.is-gate', property: 'box-shadow', ink: 'var(--superworker-state-gate)', ground: '--dsw-alias-bg-layer-1', tier: null },
  { what: 'card state mark · delivered', where: '.superworker-card .superworker-state.is-done', decl: '.superworker-state.is-done', property: 'color', ink: 'var(--superworker-ink-1)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  { what: 'detail row mark · delivered', where: '.superworker-row .superworker-state.is-done', decl: '.superworker-state.is-done', property: 'color', ink: 'var(--superworker-ink-1)', ground: '--dsw-alias-bg-base', tier: 'A' },
  /* The same rule paints this ring on three grounds: a board card, a detail row, and the map's own
   * face, where it leads the foot row of the card in hand. The first of the three has no instance on
   * the page right now, so its row is read where it would stand. */
  { what: 'card state mark · running', where: '.superworker-card .superworker-state.is-run', decl: '.superworker-state.is-run', property: 'color', ink: 'var(--superworker-state-run)', ground: '--dsw-alias-bg-layer-1', tier: null },
  { what: 'detail row mark · running', where: '.superworker-row .superworker-state.is-run', decl: '.superworker-state.is-run', property: 'color', ink: 'var(--superworker-state-run)', ground: '--dsw-alias-bg-base', tier: null },
  { what: 'map card · running', where: '.superworker-mnode .superworker-state.is-run', decl: '.superworker-state.is-run', property: 'color', ink: 'var(--superworker-state-run)', ground: '--dsw-alias-bg-layer-2', tier: null },
  /* The map card's two words. The title is the page's reading ink for the day's work, and the one
   * step down belongs to the record's past — a card the "all" lens draws and the "recent" lens
   * leaves out — so the two are recorded apart: a table with one row would not notice the day's
   * work sliding into the quiet tier. The moment is the card's own clock, read at the quietest
   * step that still reads. */
  { what: 'map card · the title of the day\'s work', where: '.superworker-mtitle', property: 'color', ink: 'var(--dsw-alias-label-primary)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  { what: 'map card · the title of a card behind the day', where: '.superworker-mnode.is-behind .superworker-mtitle', property: 'color', ink: 'var(--dsw-alias-label-secondary)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'map card · the moment it speaks of', where: '.superworker-mtime', property: 'color', ink: 'var(--dsw-alias-label-tertiary)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  { what: 'issue pool mark · open', where: '.superworker-cell.is-open', property: 'box-shadow', ink: 'var(--superworker-state-gate)', ground: '--dsw-alias-bg-base', tier: null },
  /* The tour's two command chips: the screen exists to name these two skills, so each is a mark a
   * reader resolves on its own — the words are ink on the same hue's own tint over the card's fill.
   * The conduct chip reads the hue toward the reading ink (`tokens.css`), because the theme's success
   * green falls under this floor on the light palette while still being the loudest voice in the mix. */
  { what: 'tour · the route command', where: '.superworker-tour-cmd', property: 'color', ink: 'var(--superworker-state-business)', ground: 'color-mix(in srgb, var(--superworker-state-business) 11%, transparent)', under: 'var(--dsw-alias-bg-layer-2)', tier: 'A' },
  { what: 'tour · the conduct command', where: '.superworker-tour-cmd.is-conduct', property: 'color', ink: 'var(--superworker-state-done-ink)', ground: 'color-mix(in srgb, var(--superworker-state-done) 12%, transparent)', under: 'var(--dsw-alias-bg-layer-2)', tier: 'A' },
  /* Where the reader is, in the panel's own hue: the tab the screen is on, and the menu row naming
   * the page already standing. Both are readings the reader resolves one at a time — the row's own
   * selection mark — so both answer the A floor rather than riding the theme's alias unread. The tab
   * row paints no ground of its own (the page's base shows through); the menu row stands on the
   * menu's own surface. */
  { what: 'view tab · the view the reader is on', where: '.superworker-tab[aria-selected=\'true\']', property: 'color', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'view menu row · the view the reader is on', where: '.superworker-more-pick[aria-current=\'page\']', property: 'color', ink: 'var(--superworker-state-business)', ground: '--dsw-specific-menu', tier: 'A' },
  { what: 'map lens row · the lens the page is reading', where: '.superworker-lens-item[aria-pressed=\'true\']', property: 'color', ink: 'var(--superworker-state-business)', ground: '--dsw-specific-menu', tier: 'A' },
  /* The chrome the business hue reached when the panel took that hue over from the theme's state alias.
   * A control that reads a panel token is as much a reading as a card's state ring: the settings door
   * lit on the page it opened, the rail under the view the reader is on, the insertion line a drag
   * draws, the primary action's plate. Each is a mark the reader resolves one at a time, so each
   * answers the A floor — and each is *watched* here rather than spending a token the table cannot see,
   * because "the sheet moved its ink and no line moved" is the drift this table exists for.
   *
   * The rail is drawn twice from one declaration (the row's own stop, and the menu door's when the view
   * the reader is on waits behind it) and the insertion line is drawn on either side of the stop the
   * pointer is over: one row per place, the way the two state rings above are read on their own grounds.
   * None of them owes an `above` relation: four of the five spend the same ink on the same ground as
   * the row above that already states where the reader is (the door alone sits on another surface), so
   * there is no pair to order — and the surfaces that do differ (the door's pressed fill, a dialog's
   * wash) are not marks read against each other. */
  { what: 'settings door · the page it opened', where: '.superworker-gear[aria-pressed=\'true\']', property: 'color', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-interactive-bg-active', tier: 'A' },
  { what: 'view tab · the rail under the view the reader is on', where: '.superworker-tab[aria-selected=\'true\']::after', property: 'background', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'view menu door · the rail when the view waits behind it', where: '.superworker-more-trigger[data-current]::after', property: 'background', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'view row · where a dragged view lands, its left edge', where: '.superworker-tabwrap.is-drop-before::before', property: 'background', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-base', tier: 'A' },
  { what: 'view row · where a dragged view lands, its right edge', where: '.superworker-tabwrap.is-drop-after::after', property: 'background', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-base', tier: 'A' },
  /* The primary action: a plate of the panel's own hue, its edge stated in the same ink, a shade darker
   * under the pointer, and the word the reader presses on it. Every one of the five is read against the
   * layer the control stands on, and each answers the A floor — a plate is a control's own surface, not
   * composition, so "a fill has no ratio to clear" does not apply here (the same table already floors
   * the register mark, the chronicle dot and the rail bar). The word can answer it because the panel
   * states that pair itself (`tokens.css`): the plate is the theme's hue, whose brightness flips from
   * one palette to the other, so the word flips with it instead of being white on both.
   *
   * Two rows state the word, one per place, because the pointer changes the plate under it — and the
   * second owes the relation as well as its floor: an action under the pointer may not read worse than
   * the same action at rest, so the one is stated `notBelow` the other. */
  { what: 'primary action · the plate the reader presses', where: '.superworker-btn.is-primary', property: 'background', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-layer-2', tier: 'A' },
  { what: 'primary action · the plate\'s edge', where: '.superworker-btn.is-primary', property: 'border', ink: 'var(--superworker-state-business)', ground: '--dsw-alias-bg-layer-2', tier: 'A' },
  { what: 'primary action · the word on the plate', where: '.superworker-btn.is-primary', property: 'color', ink: 'var(--superworker-state-business-ink)', ground: { patchOf: '.superworker-btn.is-primary' }, groundLabel: 'the primary action\'s plate', tier: 'A' },
  { what: 'primary action · the plate under the pointer', where: '.superworker-btn.is-primary:hover', property: 'background', ink: 'color-mix(in srgb, var(--superworker-state-business) 88%, var(--dsw-alias-label-primary))', ground: '--dsw-alias-bg-layer-2', tier: 'A' },
  { what: 'primary action · the word on the plate under the pointer', where: '.superworker-btn.is-primary:hover', property: 'color', ink: 'var(--superworker-state-business-ink)', ground: { patchOf: '.superworker-btn.is-primary:hover' }, groundLabel: 'the primary action\'s plate under the pointer', tier: 'A', notBelow: 'primary action · the word on the plate' },
  /* The tour's closing action, the panel's one filled plate again: the word cut out of the plate, in
   * both states, the second measured against the first so the pointer cannot make the word read
   * worse than it already does. */
  { what: 'tour start · the word on the plate', where: '.superworker-tour-btn.is-primary', property: 'color', ink: 'var(--superworker-state-business-ink)', ground: { patchOf: '.superworker-tour-btn.is-primary' }, groundLabel: 'the tour action\'s plate', tier: 'A' },
  { what: 'tour start · the plate under the pointer', where: '.superworker-tour-btn.is-primary:hover', property: 'background', ink: 'color-mix(in srgb, var(--superworker-state-business) 88%, var(--dsw-alias-label-primary))', ground: '--dsw-alias-bg-layer-2', tier: 'A' },
  { what: 'tour start · the word on the plate under the pointer', where: '.superworker-tour-btn.is-primary:hover', property: 'color', ink: 'var(--superworker-state-business-ink)', ground: { patchOf: '.superworker-tour-btn.is-primary:hover' }, groundLabel: 'the tour action\'s plate under the pointer', tier: 'A', notBelow: 'tour start · the word on the plate' },
  /* The tour card's top: three washes laid over the card's own fill, one per hue the stages below
   * spend. They are composition, not ink a reader resolves on its own — a wash has no ratio to
   * clear — so each is recorded with no floor, and what the table watches is the hue *and* the
   * weight it is laid at (`12%` moved to `20%` is a different surface). Read the three as one
   * surface treatment stated three times, which is why they carry no `above`/`notBelow` relation. */
  { what: 'tour card · the business wash over its fill', where: '.superworker-tour', property: 'background-image', ink: 'color-mix(in srgb, var(--superworker-state-business) 12%, transparent)', ground: '--dsw-alias-bg-layer-2', tier: null },
  { what: 'tour card · the delivered wash over its fill', where: '.superworker-tour', property: 'background-image', ink: 'color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent)', ground: '--dsw-alias-bg-layer-2', tier: null },
  { what: 'tour card · the gate wash over its fill', where: '.superworker-tour', property: 'background-image', ink: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent)', ground: '--dsw-alias-bg-layer-2', tier: null },
  /* The delete dialog's alert zone: the bar is the mark, and the ground it is drawn on is the zone
   * itself — the panel's shared gate ground, the 8% warm wash `tokens.css` states. Reading the ground
   * off the token (rather than naming the layer the dialog stands on) is what keeps this row honest if
   * the panel separates its gate hue from the theme's warn alias. */
  { what: 'delete-this row · alert zone left edge', where: '.superworker-del-warn', property: 'box-shadow', ink: 'var(--superworker-state-gate)', ground: '--superworker-gate-ground', tier: null },
  /* The overview's own marks. The node rail's bars stand in a dense column read as mass — the
   * lane's ground is the page's base, which nothing in the panel paints over — so the rail
   * answers the dense floor, and the bar's ink is read as painted (the colour-mix's alpha
   * composited over that ground). Each bar is the inside of its button: the button is the hit
   * area and paints nothing, the rule inside it is the mark. The warn and error families keep
   * the convention above: the theme's own hue, read for the record. */
  { what: 'overview rail bar · an idle step', where: '.superworker-orail b', property: 'background', ink: 'var(--superworker-ink-rail)', ground: '--dsw-alias-bg-base', tier: 'B' },
  { what: 'overview rail bar · the step the stage draws', where: '.superworker-orail button.is-on b', property: 'background', ink: 'var(--superworker-ink-1)', ground: '--dsw-alias-bg-base', tier: 'B' },
  { what: 'overview rail bar · a step at a person\'s gate', where: '.superworker-orail button.is-need b', property: 'background', ink: 'color-mix(in srgb, var(--superworker-state-gate) 70%, transparent)', ground: '--dsw-alias-bg-base', tier: null },
  { what: 'overview rail bar · a step with nobody on it', where: '.superworker-orail button.is-broken b', property: 'background', ink: 'var(--superworker-state-fail)', ground: '--dsw-alias-bg-base', tier: null },
  { what: 'overview feed row · failed', where: '.superworker-orow.is-fail', property: 'color', ink: 'var(--superworker-state-fail)', ground: '--dsw-alias-bg-layer-1', tier: null },
  /* The completed window's check is a mark the reader resolves on its own, and it is reading ink
   * on purpose: the success hue does not clear the A floor on the light palette. The pause a window
   * at a person's gate wears stands in that same square and takes the theme's warn hue — the colour
   * this panel keeps for "a person has to move" — read for the record like the rest of that family.
   * A break is the window's own frame, in the theme's error hue — the one ink this page keeps for a
   * break — and the running ring's head is the link ink, the same colour the panel's other ring
   * leads with. */
  { what: 'overview completed window · the check', where: '.superworker-omark', property: 'color', ink: 'var(--superworker-ink-1)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  { what: 'overview gated window · the pause', where: '.superworker-omark.is-gate', property: 'color', ink: 'var(--superworker-state-gate)', ground: '--dsw-alias-bg-layer-1', tier: null },
  { what: 'overview broken window · the frame', where: '.superworker-opane.is-broken', property: 'border-color', ink: 'var(--superworker-state-fail)', ground: '--dsw-alias-bg-base', tier: null },
  { what: 'overview broken window · the fault line', where: '.superworker-ofault-n', property: 'color', ink: 'var(--superworker-state-fail)', ground: '--dsw-alias-bg-layer-1', tier: null },
  { what: 'overview running window · the ring head', where: '.superworker-oring', property: 'border-top-color', ink: 'var(--superworker-state-run)', ground: '--dsw-alias-bg-layer-1', tier: null },
  /* The chronicle's one emphasis: a batch big enough to stand apart takes the delivered hue on its
   * dot and on its count. The hue is read toward the reading ink (`--superworker-state-done-ink`,
   * `tokens.css`) because the theme's success green does not clear the light palette — so the two
   * marks answer the A floor on both palettes, and the next palette or surface to move this
   * emphasis meets a failure here rather than a page nobody can read.
   *
   * `above` is the other half of that judgment, and the half a per-mark floor cannot make: the
   * emphasis is the page's one mark that must stand ahead of the routine deliveries beside it, so
   * its ink is compared with the routine dot's on the same ground. Two marks each clearing 3:1 can
   * still be ordered backwards. */
  { what: 'chronicle dot · a batch that stands apart', where: '.superworker-chron-entry.is-major .superworker-chron-dot', element: '.superworker-chron-entry.is-major .superworker-chron-dot', property: 'background', ink: 'var(--superworker-state-done-ink)', ground: '--dsw-alias-bg-base', tier: 'A', above: 'chronicle dot · a routine delivery' },
  { what: 'chronicle count · a batch that stands apart', where: '.superworker-chron-entry.is-major .superworker-chron-nodes', property: 'color', ink: 'var(--superworker-state-done-ink)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  /* The routine delivery's dot is the ladder's quiet step: an ordinary closing is the page's common
   * case, and the emphasis above is the one thing on this page that has to be found first. So this
   * dot takes the dimmest alias step that still clears the mark floor (`--superworker-ink-3`) — a
   * mark the reader resolves one at a time, standing on the page's own ground (the dot hangs outside
   * its entry's box) — and the heaviest ink on the page stays the batch that stands apart. It is
   * listed above the emphasis in the comparison, so the pair is read as the order it draws.
   *
   * Its `where` is the selector the sheet states and its `element` the instance the reading is about
   * — a dot in an entry that is not a batch. The two differ because the emphasis is drawn by a
   * higher-specificity rule of the same element: read without the instance, the cascade would hand
   * every dot the batch's ink and the order below would never see the two ranks it is comparing. */
  { what: 'chronicle dot · a routine delivery', where: ROUTINE_DOT, property: 'background', ink: 'var(--superworker-ink-3)', ground: '--dsw-alias-bg-base', tier: 'A' },
  /* The kind pill on a delivered line: the shared `.superworker-tag` capsule (`tokens.css`), the same
   * object the settings page's layer chip wears — so a line's work kind is a small solid thing beside
   * the moment, and its ink has to clear the mark floor on both palettes like every other mark here. */
  { what: 'chronicle kind pill · the line\'s work kind', where: '.superworker-tag', property: 'color', ink: 'var(--dsw-alias-label-tertiary)', ground: '--dsw-alias-bg-layer-1', tier: 'A' },
  /* The opened entry lays a second ground under the rows it was folded over, and the caption every
   * reading row carries (`.superworker-rowtime`) stands on it. That ground is one step darker than
   * the page's, so this ink lost contrast simply by being moved here — and nothing in the table said
   * so, because the table had no row for the patch. Two rows state the relation, not a number: the
   * reference is the caption as it stands on the page's own base, and the patch row has to keep at
   * least that much contrast (`notBelow`). The sheet answers it by giving the caption on the patch the
   * row's own secondary ink — one step heavier, the ink the rest of the row's figures already wear —
   * so a surface that keeps darkening meets this row instead of a caption nobody can read. */
  { what: 'chronicle row caption · on the page\'s own base', where: '.superworker-rowtime', property: 'color', ink: 'var(--dsw-alias-label-caption)', ground: '--dsw-alias-bg-base', tier: null },
  { what: 'chronicle opened row · the moment caption', where: '.superworker-chron-rows .superworker-rowtime', property: 'color', ink: 'var(--dsw-alias-label-secondary)', ground: { patchOf: PATCH_ROW }, groundLabel: 'the opened entry\'s patch', under: 'var(--dsw-alias-bg-layer-1)', tier: null, notBelow: 'chronicle row caption · on the page\'s own base' },
]

/* One accurate reading is enough for a mark: a declaration whose whole value is a colour (a
 * `background`, a `color`) is measured as it stands, so a mark whose winning statement changed its
 * token is read as the colour the page paints; a composite one (`box-shadow`, `border`) measures the
 * ink the table names inside it, which is what the ratio has always been taken of. */
const isColour = (value) => colorOf(resolveVars(value, PALETTES.light)) !== undefined

/* The mark's ink is read off the cascade, not off a selector's text: what the table states is the
 * value the page's winning declaration must carry, and the winning declaration is the one the
 * browser would paint (`cascadeFor` ranks `!important`, then specificity, then the manifest's sheet
 * order). A rule that restates the same selector later, or a more specific rule above it, is exactly
 * how an ink moves without the table's own line changing — that is the shape this reading exists to
 * catch, and reading the first matching declaration instead would miss it. The single reading is the
 * one `tests/client-milestones.slow.test.mjs` takes through the same library — which runs in the slow
 * tier (`SW_SLOW=1`), so the guard and the suite cannot disagree about which statement is in force. */
const readings = []
let markFailures = 0
for (const mark of MARKS) {
  const element = mark.element ?? mark.decl ?? mark.where
  let ink = mark.ink
  if (element !== null) {
    const won = winningDeclaration(element, mark.property, panelFiles)
    if (won === undefined) {
      markFailures += 1
      fail('mark rule missing', `${element} { ${mark.property} } (${mark.what})`)
      continue
    }
    if (!won.value.includes(mark.ink)) {
      markFailures += 1
      fail('mark ink moved', `${element} { ${mark.property}: ${won.value} } from ${rel(won.file)} — the table reads ${mark.ink} (${mark.what})`)
      continue
    }
    ink = isColour(won.value) ? won.value : mark.ink
  }
  /* A row's ground is either a theme alias the table names (read as `var(…)`) or the rule that
   * paints it — for a ground the sheet composes itself, its value has to come from the sheet, or the
   * table would keep a separate copy of the patch and pass while the page painted a deeper one. */
  const ground = typeof mark.ground === 'object' && mark.ground.patchOf !== undefined
    ? (() => {
        const won = winningDeclaration(mark.ground.patchOf, 'background', panelFiles)
        return won === undefined ? undefined : won.value
      })()
    : (mark.ground.startsWith('--') ? `var(${mark.ground})` : mark.ground)
  if (ground === undefined) {
    markFailures += 1
    fail('mark ground missing', `${mark.ground.patchOf ?? mark.ground} paints no ground (${mark.what})`)
    continue
  }
  const under = mark.under ?? 'var(--dsw-alias-bg-base)'
  const row = { what: mark.what, where: element ?? '(theme)', ink, expected: mark.ink, ground, groundLabel: mark.groundLabel ?? (typeof mark.ground === 'string' ? mark.ground : mark.ground.patchOf), notBelow: mark.notBelow, tier: mark.tier, floor: mark.tier === null ? null : FLOOR[mark.tier], reading: {}, base: {} }
  for (const palette of ['light', 'dark']) {
    const measured = inkOnGround(ink, ground, PALETTES[palette], under)
    if (measured === undefined) {
      markFailures += 1
      fail('mark ink unresolvable', `${mark.what} (${palette}): ${ink} / ${ground}`)
      continue
    }
    row.reading[palette] = measured
    if (row.floor !== null && measured.ratio < row.floor) {
      markFailures += 1
      fail('mark under its floor', `${mark.what} (${palette}): ${measured.ratio.toFixed(2)}:1 < ${row.floor}:1`)
    }
    /* A mark that has to hold on a new ground gets the relation to the mark it stands beside — read
     * in the second pass below, where every row's reading exists. */
  }
  readings.push(row)
}

/* The other half of the mark judgment: a mark that has to stand ahead of another mark on the page.
 * A floor only says "this can be resolved"; it cannot say which of two resolvable inks is the
 * heavier one, and two marks can each clear 3:1 while the pair is drawn in the wrong order — a
 * routine delivery ending up the darkest thing on a page whose one emphasis is a batch. So a mark
 * naming an `above` is compared with that mark's ink, on that mark's own ground, in both
 * palettes: the emphasis has to be the weaker-or-equal never, always strictly the stronger.
 *
 * The comparison is on the ratio against the ground both are drawn on, which is what "heavier"
 * means to a reader: how far the ink stands off the page. Stated as a relation, not a number, so
 * the palette may move without this check pinning a value.
 */
let rankFailures = 0
const rankOf = new Map(readings.map((row) => [row.what, row]))
for (const mark of MARKS) {
  if (mark.above === undefined) continue
  const emphatic = rankOf.get(mark.what)
  const routine = rankOf.get(mark.above)
  if (emphatic === undefined || routine === undefined) {
    rankFailures += 1
    fail('mark rank unreadable', `${mark.what} above ${mark.above}: one of the two has no reading`)
    continue
  }
  if (emphatic.ground !== routine.ground) {
    rankFailures += 1
    fail('mark rank across two grounds', `${mark.what} (${emphatic.ground}) above ${mark.above} (${routine.ground}): the two are drawn on one surface or not comparable`)
    continue
  }
  for (const palette of ['light', 'dark']) {
    const hi = emphatic.reading[palette]
    const lo = routine.reading[palette]
    if (hi === undefined || lo === undefined) {
      rankFailures += 1
      fail('mark rank unreadable', `${mark.what} above ${mark.above} (${palette}): a mark did not resolve`)
      continue
    }
    if (!(hi.ratio > lo.ratio)) {
      rankFailures += 1
      fail('mark drawn under the mark it must lead', `${mark.what} (${palette}): ${hi.ratio.toFixed(2)}:1 must stand strictly above ${mark.above} at ${lo.ratio.toFixed(2)}:1`)
    }
  }
}

/* The third relation a mark can owe: "this ground is new, so do not read worse than where this ink
 * stood before". A patch laid under a row costs its caption contrast, and "still clears its floor" is
 * not the promise — the promise is that the new surface does not quietly undo the reading the old one
 * already earned. So a row naming a `notBelow` is compared with that row's reading in both palettes:
 * the new ground has to hold the ink at least as far off as the reference does. */
let groundFailures = 0
for (const mark of MARKS) {
  if (mark.notBelow === undefined) continue
  const row = rankOf.get(mark.what)
  const reference = rankOf.get(mark.notBelow)
  if (row === undefined || reference === undefined) {
    groundFailures += 1
    fail('mark ground unreadable', `${mark.what} not below ${mark.notBelow}: one of the two has no reading`)
    continue
  }
  for (const palette of ['light', 'dark']) {
    const here = row.reading[palette]
    const there = reference.reading[palette]
    if (here === undefined || there === undefined) {
      groundFailures += 1
      fail('mark ground unreadable', `${mark.what} not below ${mark.notBelow} (${palette}): a reading did not resolve`)
      continue
    }
    if (!(here.ratio >= there.ratio)) {
      groundFailures += 1
      fail('mark drawn worse on its new ground', `${mark.what} (${palette}): ${here.ratio.toFixed(2)}:1 on ${row.groundLabel ?? row.ground} is below the ${there.ratio.toFixed(2)}:1 ${mark.notBelow} keeps on its own ground`)
    }
  }
}

/* -------------------------------------------- names meaning two things */

/* A name's own declarations in one file: the rules whose selector is a compound that
 * starts with it (`.superworker-mark`, `.superworker-mark:hover`). Rules that merely mention it further
 * along (`.superworker-line:hover .superworker-chev`) style something else, not that object's own shape. */
const NAME_RULE = (name) => new RegExp(`^\\.${name}(?![\\w-])`)
/** (selector, file) -> property -> value. */
const bySelector = new Map()
const namesOf = new Map()
for (const file of panelFiles) {
  for (const rule of file.rules) {
    for (const selector of rule.selectors) {
      const names = [...selector.matchAll(/\.(superworker-[\w-]+)/g)].map(([, n]) => n).filter(n => NAME_RULE(n).test(selector))
      if (!names.length) continue
      const key = selector
      if (!bySelector.has(key)) bySelector.set(key, new Map())
      const perFile = bySelector.get(key)
      if (!perFile.has(file.path)) perFile.set(file.path, new Map())
      for (const [property, value] of rule.declarations) perFile.get(file.path).set(property, value)
      for (const name of names) {
        if (!namesOf.has(name)) namesOf.set(name, new Set())
        namesOf.get(name).add(key)
      }
    }
  }
}
/** Selectors two files declare with a different value for one property: one class, two
 * objects — latent until two views share one document. */
const collisions = new Map()
for (const [selector, perFile] of [...bySelector].sort()) {
  if (perFile.size < 2) continue
  const files = [...perFile.keys()]
  const disagreed = new Set()
  for (let i = 0; i < files.length; i += 1) {
    for (let j = i + 1; j < files.length; j += 1) {
      for (const [property, value] of perFile.get(files[i])) {
        const other = perFile.get(files[j]).get(property)
        if (other === undefined || other === value) continue
        disagreed.add(`${property}: ${value} / ${other}`)
      }
    }
  }
  if (!disagreed.size) continue
  for (const [name, selectors] of namesOf) {
    if (!selectors.has(selector)) continue
    if (!collisions.has(name)) collisions.set(name, { name, files: new Set(), why: new Set() })
    const entry = collisions.get(name)
    for (const f of files) entry.files.add(rel(f))
    entry.why.add(`${selector} :: ${[...disagreed].join('; ')}`)
  }
}

/* --------------------------------------------- sheets and their pages */

/* Every link a preview page writes must resolve; a shipped sheet missing from the pages' links
 * says nothing — the pages link their own page-shaped sheets. */
const linked = new Set()
let brokenHref = 0
for (const page of pages) {
  for (const [, href] of read(page).matchAll(/<link[^>]+href="([^"]+)"/g)) {
    const target = resolve(PREVIEW, href)
    if (!existsSync(target) || !statSync(target).isFile()) {
      brokenHref += 1
      fail('link target missing', `${rel(page)} -> ${href}`)
    }
    linked.add(target)
  }
}

/* --------------------------------------- layout: a printed name is not cut */

/* A name on this panel says its whole self. The temptation is `white-space: nowrap` with an
 * ellipsis, which keeps the words in the DOM and shows the reader only their beginning — and a unit
 * test cannot catch it, because jsdom applies no cascade to a sheet that was never linked. So the
 * question is asked here, where the cascade is parsed (`tools/lib/palette.mjs`): for a guarded
 * element, every rule that lands on it is ranked, and the winning declaration of each truncating
 * property is read. The three shapes a name gets cut through, all of them read:
 *
 *   - a declaration on the element itself, by any selector spelling — same class, element-qualified,
 *     `[class~="…"]`, a descendant qualified by an ancestor, `!important` on a quiet rule (the
 *     cascade ranks all of them, and the winner is the one the page paints);
 *   - `white-space` handed down from an ancestor, because it is the one truncating property that
 *     inherits: a title with no `white-space` of its own takes its parent's `nowrap` and is cut by
 *     it just the same;
 *   - `overflow: clip` beside `hidden`, the newer spelling of the same closure.
 *
 * `subject` is the element's own selector as it would stand on the page, after the layer class comes
 * off. `ancestors` are its chain in the page's own shape, nearest first. */
const TRUNCATING = [
  ['white-space', (value) => /(?:^|\s)(?:nowrap|pre)(?:\s|$)/.test(value)],
  ['text-overflow', (value) => /ellipsis/.test(value)],
  ['overflow', (value) => /(?:^|\s)(?:hidden|clip)(?:\s|$)/.test(value)],
]

/* `white-space` is inherited by CSS, and the other two are not: they act on the box they are stated
 * on, so only the guarded element's own chain of ancestors can hand `white-space` down to it. */
const INHERITED = new Set(['white-space'])

const UNCUT = [
  {
    what: 'chronicle title · a line\'s own name',
    where: '.superworker-chron-title',
    /* The chain up from the title, as the page draws it: a row's moments beside it, the fold control
     * that holds them, the entry's head, the entry, the chronicle column, and the board the drawing
     * stands on. */
    ancestors: [
      '.superworker-chron-left',
      '.superworker-chron-toggle',
      '.superworker-chron-head',
      '.superworker-chron-entry',
      '.superworker-chron',
      '.superworker-ach',
      '.superworker-board',
    ],
  },
]
let truncatedNames = 0
const layoutReadings = []
for (const guard of UNCUT) {
  const row = { what: guard.what, where: guard.where, cuts: [] }
  for (const [property, truncates] of TRUNCATING) {
    const won = INHERITED.has(property)
      ? inheritedDeclaration(guard.ancestors ?? [], property, panelFiles) ?? winningDeclaration(guard.where, property, panelFiles, 'subject')
      : winningDeclaration(guard.where, property, panelFiles, 'subject')
    if (won === undefined || !truncates(won.value)) continue
    /* Own or handed down: an inherited `nowrap` on the title is still the title cut. */
    const own = winningDeclaration(guard.where, property, panelFiles, 'subject')
    const source = won.handedDownBy !== undefined && (own === undefined || won.rank > own.rank || own.value !== won.value)
      ? `${won.handedDownBy} (inherited)`
      : won.selector
    truncatedNames += 1
    row.cuts.push(`${property}: ${won.value} from ${source}`)
    fail('name cut to fit its column', `${guard.where} { ${property}: ${won.value} } from ${rel(won.file)} via ${source} (${guard.what})`)
  }
  layoutReadings.push(row)
}

/* ------------------------------------------------------------------- report */

const line = (text = '') => { if (!QUIET) console.log(text) }
const pad = (text, width) => String(text).padEnd(width)

line(`css-check · root ${ROOT}`)
line(`sheets: theme 1, panel ${panelSheets.length} (${panelSheets.map(p => rel(p).replace('src/client/styles/', '')).join(', ')})`)
line('')
line(`1  colours         literals ${literalCount}, raw palette steps ${rawStepCount}, theme selectors ${themeSelectorCount}`)
line(`2  radii           off scale ${radiusOffScale}, unpaired full-round ${fullRoundUnpaired}`)
line(`3  elevation       shadow beside a neutral border ${elevationPairedWithBorder}`)
line(`4  borders         neutral not 0.5px ${neutralBorderWide}, state not 1px ${stateBorderNarrow}, filled dividers not 0.5px ${filledDividerWide}, ring-track exemptions ${RING_TRACKS.size}, rotten ${ringRotten}`)
line(`5  menus           menu-role containers ${menuRoleContainers}, native selects ${nativeSelects}, material overrides ${menuMaterialOverrides}`)
line(`6  links           anchors ${anchors}`)
line(`7  theme aliases   read ${panelTokens.size}, undefined ${undefinedTokens}`)
line(`7b panel tokens    read ${panelTokens.size}, undeclared ${undeclaredPanelTokens}`)
line(`7c palette layer   literals ${paletteLiteralCount}, missing a palette ${paletteThemeMisses}, unresolvable ${paletteUnresolved}`)
line(`8  marks           rows ${readings.length}, under floor ${markFailures}, out of rank ${rankFailures}, worse on a new ground ${groundFailures}`)
line(`9  class names     one selector two meanings ${collisions.size}`)
line(`10 page links      hrefs checked ${linked.size}, broken ${brokenHref}`)
line(`11 card hover      face-ink declarations ${hoverPaintsFace}`)
line(`12 panel tokens on html that read an alias (would paint nothing): ${rootTokensWithAlias}`)
line(`13 printed names   guarded ${layoutReadings.length}, cut to fit ${truncatedNames}`)
line('')
line('floors, read from --superworker-mark-floor / --superworker-mark-floor-dense in src/client/styles/tokens.css:')
line(`  a mark the reader resolves on its own >= ${FLOOR.A}:1 · one read as density >= ${FLOOR.B}:1`)
line('')
line('mark inks with a floor — all of these pass:')
line(`${pad('mark', 40)}${pad('ink', 10)}${pad('ground', 10)}${pad('light', 22)}${pad('dark', 22)}floor`)
const cellOf = (row, palette) => {
  const r = row.reading[palette]
  return r ? `${r.ratio.toFixed(2)}:1 ${r.ink}` : '—'
}
const rowLine = (row) => `${pad(row.what, 40)}${pad(row.ink.replace('var(', '').replace(')', ''), 10)}${pad(String(row.ground).replace('--dsw-alias-', ''), 10)}${pad(cellOf(row, 'light'), 22)}${pad(cellOf(row, 'dark'), 22)}${row.floor === null ? 'theme' : row.floor + ':1'}`
for (const row of readings.filter(r => r.floor !== null)) line(rowLine(row))
line('')
line('the theme\'s own state hues and structure, read for the record (the panel paints')
line('what the theme defines and these are not this panel\'s numbers to move):')
for (const row of readings.filter(r => r.floor === null)) line(rowLine(row))
line('')
line('marks that must stand ahead of another mark on the page — the relation is checked, not')
line('just each mark\'s own floor:')
for (const mark of MARKS.filter((one) => one.above !== undefined)) {
  const hi = rankOf.get(mark.what)
  const lo = rankOf.get(mark.above)
  const say = (palette) => {
    const a = hi?.reading[palette]
    const b = lo?.reading[palette]
    return a && b ? `${a.ratio.toFixed(2)}:1 > ${b.ratio.toFixed(2)}:1` : '—'
  }
  line(`  ${pad(mark.what, 40)}above ${pad(mark.above, 34)}light ${pad(say('light'), 20)}dark ${say('dark')}`)
}
line('')
line('marks that stand on a second ground — the new surface may not read worse than the old one:')
for (const mark of MARKS.filter((one) => one.notBelow !== undefined)) {
  const row = rankOf.get(mark.what)
  const reference = rankOf.get(mark.notBelow)
  const say = (palette) => {
    const a = row?.reading[palette]
    const b = reference?.reading[palette]
    return a && b ? `${a.ratio.toFixed(2)}:1 >= ${b.ratio.toFixed(2)}:1` : '—'
  }
  line(`  ${pad(mark.what, 40)}not below ${pad(mark.notBelow, 40)}light ${pad(say('light'), 20)}dark ${say('dark')}`)
}
line('')
line('names two modules declare with different values — one class, two objects. No single')
line('document loads both of these today, so each is latent until two views share one page;')
line('the day they do, each of these names needs one meaning:')
for (const entry of [...collisions.values()].sort((a, b) => a.name.localeCompare(b.name))) {
  line(`  ${entry.name} — ${[...entry.files].join(', ')}`)
  for (const why of entry.why) line(`      ${why}`)
}
line('')
if (failures.length) {
  line(`FAIL ${failures.length}`)
  for (const f of failures) line(`  ${f}`)
  process.exit(1)
}
line(`PASS — ${panelSheets.length} panel sheets, ${readings.length} marks in 2 palettes, 0 failures`)
