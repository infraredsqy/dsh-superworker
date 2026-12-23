/* The overview's two looks share one geometry, and the floating retry stays floating.
 *
 * The stage wears `is-glow` or `is-plain` on its root; the windows' boxes are written inline from
 * `overview-geom.ts` and are skin-blind. What is locked here is the shape of that fact, from three
 * directions at once: the component lets the style choice reach only the root class and the tie's
 * walking light — never a box; neither look's sheet states a geometry-owned coordinate, so a switch
 * re-dresses the stage in place and no window moves; and the sheet consumes the geometry's numbers
 * only through the variables the stage hands down, never a second copy. The retry button's rule is
 * absolute positioning, so it costs the document flow nothing, and it renders only when the pane is
 * handed a callback. The values are the design's to move; the skin-blindness is the invariant.
 *
 *   node --test tests/client-overview-skin.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseRules, winningDeclaration } from '../tools/lib/palette.mjs'
import { sheetSource } from '../tools/lib/sheet-source.mjs'
import { layoutOverview } from '../src/client/views/overview-geom.ts'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
/* The overview's styles are a family of sheets under `styles/overview/`; every invariant below
 * ranges over the family joined in cascade order, the way the build joins them. */
const OVERVIEW_SHEETS = ['overview/stage.css', 'overview/windows.css', 'overview/cockpit.css', 'overview/drawer.css', 'overview/celebration.css']
const overviewRules = OVERVIEW_SHEETS.flatMap((name) => parseRules(sheetSource(repoRoot, name)))
const componentText = readFileSync(join(repoRoot, 'src', 'client', 'views', 'overview.tsx'), 'utf8')
const paneText = readFileSync(join(repoRoot, 'src', 'client', 'views', 'overview-panes.tsx'), 'utf8')

/* The classes whose boxes the geometry owns — the window itself and the boxes it places from the
 * geometry's numbers. A look re-dresses these; it may never place them. */
const GEOMETRY_PLACED = [
  'superworker-opane',
  'superworker-ofeed',
  'superworker-omark',
  'superworker-ofault',
  'superworker-odecision',
  'superworker-olinks',
]
/* The nameplate's one geometry-owned coordinate is the probe (`left`); its right inset is interior. */
const PROBE_RULE_PROPERTIES = ['left']

const subjectOf = (selector) => selector.split(/[\s>+~]+/u).pop() ?? ''
const namesClass = (selector, className) =>
  subjectOf(selector).split(/[.#:[\]]/u).includes(className)
const skinScopes = (rule) => rule.selectors.filter((s) => s.includes('is-glow') || s.includes('is-plain'))
const skinsMention = (rule, className) => skinScopes(rule).some((s) => namesClass(s, className))

test('the component lets the style choice reach only the skin class and the tie’s walking light', () => {
  /* Every line that reads the choice, with the one use each is allowed: the prop's own declaration
   * and its docs, the `const plain` line, the root's class, and the links' flow flag. A line that
   * also reads a box or the placement would be a look reaching the geometry. */
  const lines = componentText.split('\n')
  for (const [index, line] of lines.entries()) {
    if (!/mapStyle|\bplain\b/.test(line)) continue
    const use = line.trim()
    const allowed =
      /^\*|^\/\*/.test(use)
      || use.includes('readonly mapStyle')
      || use.includes('const plain =')
      || use.includes('is-plain')
      || use.includes('is-glow')
      || use.includes('flow={!plain}')
    assert.ok(allowed, `overview.tsx line ${index + 1} reads the style choice somewhere it may not: ${use}`)
    if (!/^\*|^\/\*/.test(use)) {
      assert.ok(!/placement|\.main\.|boxOf|left:|top:|width:|height:/.test(use),
        `overview.tsx line ${index + 1} mixes the style choice with a box: ${use}`)
    }
  }
})

test('neither look’s sheet states a coordinate the geometry owns', () => {
  const checked = { panes: 0, placed: 0, probe: 0 }
  for (const rule of overviewRules) {
    if (skinScopes(rule).length === 0) continue
    for (const [property, value] of rule.declarations) {
      if (!/^(?:left|top|right|bottom|width|height)$/.test(property)) continue
      for (const selector of skinScopes(rule)) {
        if (namesClass(selector, 'superworker-opane')) {
          assert.fail(`a look places the window itself: ${selector} { ${property}: ${value} }`)
        }
        for (const placed of GEOMETRY_PLACED) {
          if (placed === 'superworker-opane') continue
          if (placed === 'superworker-oplate') continue
          if (namesClass(selector, placed)) {
            assert.fail(`a look places a geometry-owned box: ${selector} { ${property}: ${value} }`)
          }
        }
        if (namesClass(selector, 'superworker-oplate')) {
          assert.ok(!PROBE_RULE_PROPERTIES.includes(property),
            `a look moves the nameplate’s probe: ${selector} { ${property}: ${value} }`)
          checked.probe += 1
        }
      }
    }
  }
  /* The guard must actually see the looks' rules, or it proves nothing: both looks dress the pane,
   * and at least one rule per look carries a plate-adjacent statement for the probe guard to read. */
  const paneRules = overviewRules.filter((rule) => skinsMention(rule, 'superworker-opane'))
  assert.ok(paneRules.length >= 4, `the looks dress the pane ${paneRules.length} times — the guard saw too little`)
  assert.ok(checked.probe >= 1, 'the guard never read a plate rule; it would miss a moved probe')
})

test('the pane’s box is written once, from the geometry, skin-blind — and both looks share it', () => {
  /* The runtime coordinates come from one place: `layoutOverview`, written onto each pane inline.
   * The component reads the choice for the class alone (the case above), the sheet cannot place a
   * window (the case above), so both looks stand on these same numbers. What is pinned here is the
   * arithmetic itself: the same stage and rows give the same boxes, and the pane's box is the
   * geometry's, not a rule's. */
  const stage = { width: 1024, height: 720 }
  const one = layoutOverview({ stage, mainRows: 6, childRows: [4, 2], legCount: 2 })
  const two = layoutOverview({ stage, mainRows: 6, childRows: [4, 2], legCount: 2 })
  assert.deepEqual(one, two, 'the same stage and rows produced two placements')
  assert.equal(one.main.width > 0 && one.children.length === 2, true, 'the pair did not stand')

  /* The base pane rule is the one box statement the sheet makes, and no look repeats it: exactly
   * one un-scoped rule states the pane's positioning, and no scoped rule states width or height on
   * the pane at all (the case above pins the scoped side; this pins the base side). The sheet's
   * readers fold selectors back to the page's own shape, so the base rule reads without its layer
   * prefix here. */
  const base = overviewRules.filter((rule) =>
    rule.selectors.some((s) => s === '.superworker-opane')
    && rule.declarations.some(([property]) => property === 'position'))
  assert.equal(base.length, 1, `the pane's positioning is stated ${base.length} times instead of once`)
})

test('the geometry’s numbers reach the sheet only through the variables the stage writes', () => {
  /* The stage writes each constant as a variable, straight from the geometry's export; the sheet
   * consumes them and states no copy of its own — the row height's old fallback values were exactly
   * such copies and are gone. */
  const field = componentText.split("as React.CSSProperties")[0]
  for (const [name, constant] of [
    ['--superworker-main-head', 'MAIN_HEAD'],
    ['--superworker-main-foot', 'MAIN_FOOT'],
    ['--superworker-child-head', 'CHILD_HEAD'],
    ['--superworker-child-foot', 'CHILD_FOOT'],
    ['--superworker-feed-left', 'FEED_LEFT'],
    ['--superworker-feed-right', 'FEED_RIGHT'],
    ['--superworker-orow-h', 'ROW_H'],
  ]) {
    assert.ok(field.includes(`'${name}': \`\${${constant}}px\``),
      `the stage does not write ${name} from ${constant}`)
    assert.ok(overviewRules.some((rule) => rule.declarations.some(([, value]) => value.includes(`var(${name})`))),
      `the overview sheets never consume ${name}`)
  }
  const overviewText = OVERVIEW_SHEETS.map((name) => sheetSource(repoRoot, name)).join('\n')
  assert.ok(!/var\(--superworker-orow-h,/.test(overviewText),
    'the overview sheets keep a fallback copy of the row height — a second source')
  /* The drawing half stands its boxes on the same source: the feed's floor lift is the row height's
   * own variable, and the verdict bands read the geometry's foot. */
  assert.ok(paneText.includes('calc(var(--superworker-main-foot) + var(--superworker-orow-h))'),
    'the feed lift does not read the two geometry variables')
})

test('the floating retry button floats: absolute, geometry-placed, drawn only on a callback', () => {
  const won = winningDeclaration('.superworker-page .superworker-oretry', 'position', [
    { path: 'overview/*.css', rules: overviewRules },
  ])
  assert.notEqual(won, undefined, 'the retry button states no positioning')
  assert.equal(won.value, 'absolute', `the retry button stands in the flow (${won.value})`)
  /* The button's box arrives inline from the broken window's own box: the pane's placement plus the
   * geometry's one gap, right-aligned under the window's right end — and the render is guarded by
   * the callback's presence, the pane's measured stage and the broken verdict alike. */
  const at = componentText.indexOf('superworker-oretry')
  const block = componentText.slice(at, at + 800)
  assert.ok(block.includes('cast.placement.main.left + cast.placement.main.width'), 'the retry button is not placed from the window’s own right end')
  assert.ok(block.includes('cast.placement.main.top + cast.placement.main.height + RETRY_GAP'), 'the retry button does not hang on the geometry’s under-window gap')
  assert.ok(componentText.includes('mainBroken && props.onRetry !== undefined'), 'the retry button renders without a callback to answer')
})

test('both looks dress the five windows, and reduced motion draws no frozen mid-flight frame', () => {
  const sheet = OVERVIEW_SHEETS.map((name) => sheetSource(repoRoot, name)).join('\n')
  /* Each look names the pane for its own states, and the flow-only drawings are scoped to glow:
   * the sweep and the spark exist under the flow class alone. Plain's solid verdict border names
   * each of the four verdict states on the pane. */
  assert.ok(/\.superworker-overview\.is-glow \.superworker-opane\.is-run::after/.test(sheet), 'glow states no running sweep')
  for (const state of ['is-run', 'is-wait', 'is-broken', 'is-done']) {
    assert.ok(sheet.includes(`.superworker-overview.is-plain .superworker-opane.${state}`),
      `plain states no solid verdict border for ${state}`)
  }
  assert.ok(/\.superworker-overview\.is-plain \.superworker-ofault/.test(sheet), 'plain does not retire the centred fault pill')
  assert.ok(/\.superworker-overview\.is-plain \.superworker-ofault-word/.test(sheet), 'plain does not show the break’s word beside the readings')
  /* Reduced motion: the sweep is not drawn (a static arc would be a frozen frame), the travelling
   * light is not drawn (it would sit at its path's start), and both statements live under the
   * reduced-motion query. */
  const reduceRules = overviewRules.filter((rule) => rule.at.includes('prefers-reduced-motion'))
  const hidden = (selector, property, value) => reduceRules.some((rule) =>
    rule.selectors.includes(selector) && rule.declarations.some(([p, v]) => p === property && v === value))
  assert.ok(hidden('.superworker-overview.is-glow .superworker-opane.is-run::after', 'content', 'none'),
    'reduced motion leaves the sweep drawn')
  assert.ok(hidden('.superworker-olink-spark', 'display', 'none'),
    'reduced motion leaves the travelling light drawn')
})
