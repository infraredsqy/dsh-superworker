/* The style checker's palette-layer questions, run end-to-end. The checker is a script, so
 * each case stages a throwaway root — the theme sheet and the client sources copied verbatim,
 * one sheet doctored per question — and runs `node tools/css-check.mjs --root` over it. Real
 * child processes and real disk put this file in the slow tier (`SW_SLOW=1 npm test`).
 *
 * What is locked is the boundary, not the palette's values: the layer may state panel colour
 * literals and speak per theme in its own definitions; the same literal in a feature sheet or
 * in a component rule inside the layer still fails; a colour token missing either palette
 * fails; the panel radius token is spendable and a bare non-scale radius is not; the older
 * rejections (undeclared tokens, raw palette steps, theme selectors outside the layer) keep.
 *
 *   node --test tests/client-style-token-layer.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const TOKENS = ['src', 'client', 'styles', 'tokens.css']
const MAP = ['src', 'client', 'styles', 'map', 'controls.css']

/** A fresh root with the repo's theme sheet and client sources, nothing else. */
function stage() {
  const root = mkdtempSync(join(tmpdir(), 'sw-style-check-'))
  cpSync(join(repoRoot, 'src', 'client'), join(root, 'src', 'client'), { recursive: true })
  mkdirSync(join(root, 'tools'), { recursive: true })
  copyFileSync(join(repoRoot, 'tools', 'theme.css'), join(root, 'tools', 'theme.css'))
  return root
}

const runCheck = (root) => {
  const out = spawnSync(process.execPath, [join(repoRoot, 'tools', 'css-check.mjs'), '--root', root], {
    encoding: 'utf8',
    windowsHide: true,
  })
  return { code: out.status, text: `${out.stdout ?? ''}${out.stderr ?? ''}` }
}

const readSheet = (root, parts) => readFileSync(join(root, ...parts), 'utf8')
const writeSheet = (root, parts, text) => writeFileSync(join(root, ...parts), text)
const append = (root, parts, addition) => writeSheet(root, parts, `${readSheet(root, parts)}\n${addition}`)
/* The palette layer's dark block, whole — the block this node added. */
const DARK_BLOCK = /body\[data-ds-dark-theme\] \.superworker-page \{[^}]*\}\n?/

test('the staged sheets pass the checker untouched', () => {
  const root = stage()
  try {
    const { code, text } = runCheck(root)
    assert.equal(code, 0, `the staged copy must check clean: ${text.slice(-600)}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the layer allows what it exists for: palette literals in both palettes, and the panel radius token spent', () => {
  const root = stage()
  try {
    const tokens = readSheet(root, TOKENS)
    writeSheet(root, TOKENS, `${tokens}
.superworker-page { --superworker-map-probe: #123456; }
body[data-ds-dark-theme] .superworker-page { --superworker-map-probe: #654321; }
`)
    append(root, MAP, `
.superworker-page .superworker-mprobe { border-radius: var(--superworker-map-card-radius); }
`)
    const { code, text } = runCheck(root)
    assert.equal(code, 0, `the layer's own allowances must check clean: ${text.slice(-600)}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the boundary keeps: literals outside the palette definitions, bare radii, undeclared tokens, raw steps, theme selectors', () => {
  const root = stage()
  try {
    /* A colour literal in a feature sheet's component rule. */
    append(root, MAP, `
.superworker-page .superworker-mprobe { color: #123456; }
/* A radius off the theme's scale, and an undeclared radius token beside it. */
.superworker-page .superworker-mprobe { border-radius: 14px; border-radius: var(--superworker-map-nope-radius); }
/* An undeclared panel token, a raw palette step. */
.superworker-page .superworker-mprobe { color: var(--superworker-map-missing-ink); color: var(--dsw-static-neutral-bluish-00); color: var(--dsw-alias-not-in-theme); }
/* A theme selector in a feature sheet. */
body[data-ds-dark-theme] .superworker-page .superworker-mprobe { color: var(--superworker-map-title); }
`)
    /* A component rule with a literal inside the layer itself — the exception is the
     * palette's definitions, never the file. */
    append(root, TOKENS, `
.superworker-page .superworker-brand { color: #123456; }
`)
    /* A negated dark scope: not palette speech, so both bans land. */
    append(root, TOKENS, `
body:not([data-ds-dark-theme]) .superworker-page { --superworker-map-probe-neg: #123456; }
`)
    const { code, text } = runCheck(root)
    assert.equal(code, 1, 'every boundary break must fail the check')
    assert.match(text, /literal colour: src\/client\/styles\/map\/controls\.css/, 'the literal in a feature sheet')
    assert.match(text, /literal colour: src\/client\/styles\/tokens\.css/, 'the literal in a component rule inside the layer')
    assert.match(text, /radius off the shared scale.*14px/, 'the bare non-scale radius')
    assert.match(text, /radius off the shared scale.*--superworker-map-nope-radius/, 'the undeclared radius token')
    assert.match(text, /panel token not declared: --superworker-map-missing-ink/, 'the undeclared panel token')
    assert.match(text, /raw palette step/, 'the raw palette step')
    assert.match(text, /alias not defined by the theme: --dsw-alias-not-in-theme/, 'the missing theme alias')
    const themeStrikes = text.match(/theme selector: .+/g) ?? []
    assert.ok(themeStrikes.length >= 2, `both theme selectors outside the layer fail: ${themeStrikes.join(' | ')}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a colour token missing either palette fails by name', () => {
  const root = stage()
  try {
    /* The light statement of one colour gone, its dark statement kept: the token still
     * states a literal somewhere, so the missing light palette must be named. The cut is anchored
     * on the token's own name, the way the dark block's removal below is anchored, and the case
     * proves the cut landed — a sheet that moved would otherwise turn the replace into a silent
     * no-op and fail the checker on a cause that is not the one stated here. */
    const lightGate = /^  --superworker-map-state-gate: .*;\n/mu
    const tokens = readSheet(root, TOKENS)
    assert.match(tokens, lightGate, 'the staged sheet states the gate token on the light side')
    const lightGone = tokens.replace(lightGate, '')
    assert.ok(lightGone.length < tokens.length, 'the light statement was actually cut')
    assert.match(lightGone, /--superworker-map-state-gate/u, 'the dark statement still stands')
    writeSheet(root, TOKENS, lightGone)
    const lightRun = runCheck(root)
    assert.equal(lightRun.code, 1, 'the light palette gone must fail')
    assert.match(lightRun.text, /panel colour token missing a palette: --superworker-map-state-gate — light missing, dark stated/,
      'the light statement gone, the dark statement kept')

    /* Then the dark palette gone: the tokens still stating a literal on the light side
     * must each be named as missing their dark statement. */
    writeSheet(root, TOKENS, readSheet(root, TOKENS).replace(DARK_BLOCK, ''))
    const darkRun = runCheck(root)
    assert.equal(darkRun.code, 1, 'the dark palette gone must fail')
    assert.match(darkRun.text, /panel colour token missing a palette: --superworker-map-state-run .* dark missing/,
      'the dark palette gone')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
