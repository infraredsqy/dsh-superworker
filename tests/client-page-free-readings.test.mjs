/* The readings the two panes' slow files pin without mounting a page: the spark write seam, what a
 * promotion's association points at, the delivery order the chronicle is drawn from, and the two ink
 * relations its sheet owes — all taken from the model, the panel port and the sheets themselves.
 *
 * Nothing here boots the built panel, so nothing here pays for jsdom or the 693 KB `lib/client.js`:
 * these cases are millisecond-level and run in the fast lane (`npm test`). The pane cases they were
 * split away from stay in `tests/client-spark-actions.slow.test.mjs` and
 * `tests/client-milestones.slow.test.mjs`, which `SW_SLOW=1 npm test` runs.
 *
 *   node --test tests/client-page-free-readings.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createPanelPort } from '../src/client/seams/data.ts'
import { fakeNamespace as namespaceStandin } from './helpers/dsh-standins.mjs'
import { byDelivery, readProject } from '../src/model/index.ts'
import { sparkTargetOf } from '../src/client/views/spark-jump.ts'
import { palettesOf, inkOnGround, parseRules, winningDeclaration } from '../tools/lib/palette.mjs'
import { sheetSource } from '../tools/lib/sheet-source.mjs'
import { SHEETS } from '../tools/lib/sheets.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cycle, node, record } from './helpers/record-fixtures.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const sheetText = (name) => sheetSource(repoRoot, name)

/* The sheets and the palettes, read and parsed once: every ink case below judges the same parse,
 * and no case re-reads a sheet to ask its question. */
const themeRules = parseRules(readFileSync(join(repoRoot, 'tools', 'theme.css'), 'utf8'))
const panelFiles = SHEETS.map(({ sheet }) => ({ path: sheet, rules: parseRules(sheetText(sheet)) }))
const palettes = palettesOf(themeRules, panelFiles)

/* ---- the data seam: which endpoint each write reaches, arguments as laid out ----------------- */

/* The spark seams ride the mounted namespace too: the shared stand-in answers each named method
 * with the write-shaped reading unless the case hands its own. */
const SPARK_METHODS = ['watch', 'read', 'readSessions', 'addSpark', 'doneSpark', 'dropSpark']
const fakeNamespace = (answer = { ok: true, value: { ok: true, text: '' } }) =>
  namespaceStandin({ methods: SPARK_METHODS, answer })

test('the spark seams: park lands on addSpark, done on doneSpark, set-aside on dropSpark, arguments passed positionally', async () => {
  const { calls, namespace } = fakeNamespace()
  const port = createPanelPort({ get: (name) => (name === 'remote.superworker' ? namespace : undefined) })

  await port.addSpark('s1', 'C:\\picked', 'an idea worth parking', 'why it was parked')
  await port.doneSpark('s1', 'C:\\picked', 'sp-2')
  await port.dropSpark('s1', 'C:\\picked', 'sp-1')

  assert.deepEqual(calls, [
    { method: 'addSpark', values: ['s1', 'C:\\picked', 'an idea worth parking', 'why it was parked'] },
    { method: 'doneSpark', values: ['s1', 'C:\\picked', 'sp-2'] },
    { method: 'dropSpark', values: ['s1', 'C:\\picked', 'sp-1'] },
  ])
})

test('the carrier road names the same endpoints outright, with the named arguments', async () => {
  const calls = []
  const port = createPanelPort({
    get: (name) => (name === 'connection'
      ? { rpc: { call: async (path, endpoint, payload) => { calls.push({ path, endpoint, payload }); return { ok: true, value: { ok: true, text: '' } } } } }
      : undefined),
  })

  await port.addSpark('s1', 'C:\\picked', 'an idea', '')
  await port.doneSpark('s1', 'C:\\picked', 'sp-2')
  await port.dropSpark('s1', 'C:\\picked', 'sp-1')

  assert.deepEqual(calls.map((one) => one.endpoint), ['superworker/addSpark', 'superworker/doneSpark', 'superworker/dropSpark'])
  assert.deepEqual(calls[0].payload, { args: { sessionId: 's1', workspaceRoot: 'C:\\picked', title: 'an idea', note: '' } })
  assert.deepEqual(calls[1].payload, { args: { sessionId: 's1', workspaceRoot: 'C:\\picked', id: 'sp-2' } })
  assert.deepEqual(calls[2].payload, { args: { sessionId: 's1', workspaceRoot: 'C:\\picked', id: 'sp-1' } })
})

test('neither road connected: both spark writes refuse with the write face\'s own code', async () => {
  const port = createPanelPort({ get: () => undefined })
  assert.deepEqual(await port.addSpark('s1', '', 'an idea', ''), { ok: false, code: 'no-write-channel' })
  assert.deepEqual(await port.doneSpark('s1', '', 'sp-2'), { ok: false, code: 'no-write-channel' })
  assert.deepEqual(await port.dropSpark('s1', '', 'sp-1'), { ok: false, code: 'no-write-channel' })
})

/* ---- what a promotion's association points at: a reading, not a guess ----------------------- */

const seating = readProject(record({
  nodes: { 'n-1': node({ id: 'n-1', title: 'one cell' }) },
  cycles: [cycle({ id: 'line-1' })],
}))

test('an association that names a cell reads as that cell', () => {
  assert.deepEqual(sparkTargetOf(seating, 'n-1'), { kind: 'node', id: 'n-1' })
})

test('one that names a line reads as that line', () => {
  assert.deepEqual(sparkTargetOf(seating, 'line-1'), { kind: 'cycle', id: 'line-1' })
})

test('a word that names both is the cell: the minted address outranks the reader\'s line name', () => {
  const both = readProject(record({
    nodes: { x: node({ id: 'x', title: 'a cell called x' }) },
    cycles: [cycle({ id: 'x' })],
  }))
  assert.deepEqual(sparkTargetOf(both, 'x'), { kind: 'node', id: 'x' })
})

test('an association the record cannot seat reads as nothing: no press that lands nowhere', () => {
  assert.equal(sparkTargetOf(seating, 'gone-elsewhere'), null)
})

/* ---- the delivery order, at the model layer --------------------------------
 * The page never sorts on its own: what it draws is the model's reading, so the invariant is locked
 * once here. */
test('byDelivery: the past reads latest first, equals keep record order, and a line with no delivery moment stands last', () => {
  const milestones = [
    { cycleId: 'a', completedAt: new Date('2026-03-01T10:00:00.000Z') },
    { cycleId: 'b', completedAt: null },
    { cycleId: 'c', completedAt: new Date('2026-03-03T10:00:00.000Z') },
    { cycleId: 'd', completedAt: new Date('2026-03-01T10:00:00.000Z') },
    { cycleId: 'e', completedAt: null },
  ]
  assert.deepEqual(byDelivery(milestones).map((one) => one.cycleId), ['c', 'a', 'd', 'b', 'e'],
    'latest delivery first; ties and the moment-less keep the record order among themselves')
  /* The reading is not reordered in place: the caller's list is the caller's. */
  assert.deepEqual(milestones.map((one) => one.cycleId), ['a', 'b', 'c', 'd', 'e'], 'the input list is not reordered in place')
})

/* ---- The emphasis is the heavier mark, in that order ------------------------ */

/**
 * The ink a sheet spends on one element's property, resolved in both palettes and measured against
 * the ground it is drawn on.
 *
 * The question here is a relation — which of two marks stands heavier — and it is answered by the
 * same library `tools/css-check.mjs` runs its whole mark table through, so the suite and the check
 * cannot disagree about which ink is the heavier one. "Which declaration is in force" is part of that
 * same library: the winner is the one the browser would paint (a shout beats specificity, specificity
 * beats sheet order), not the last line that happens to match — a later restatement or a more
 * specific rule above it is exactly how an ink moves while the rule's own text stays put. What is
 * locked is the ordering, never a ratio or a token: the palette may move, and moving it must not move
 * this test.
 * @param selector - The element as the page draws it, layer class already off.
 * @param property - Which declaration carries the ink.
 * @param ground - The theme alias the element is drawn on.
 * @param sheets - The parsed sheets, from the module's one read.
 * @param inks - The palettes resolved from those sheets.
 */
function inkOf(selector, property, ground, sheets = panelFiles, inks = palettes) {
  const won = winningDeclaration(selector, property, sheets)
  assert.notEqual(won, undefined, `${selector} states its own ${property} in the sheets`)
  const value = won.value
  const measured = Object.fromEntries(['light', 'dark'].map((palette) => [
    palette,
    inkOnGround(value, `var(${ground})`, inks[palette]),
  ]))
  return { value, measured, from: won.file }
}

test('the chronicle\'s emphasis out-inks the routine delivery on the axis, in both palettes', () => {
  /* The one invariant the chronicle's ink ladder has to keep: the batch the page asks the reader to
   * find is the heavier mark, and the ordinary closing beside it is the lighter one — two marks can
   * each clear the 3:1 floor and still be drawn backwards.
   *
   * So the relation is what is locked, not the tokens or the ratios: whatever the ladder is called
   * today, the emphasised dot must stand strictly above the routine one, on the ground both are drawn
   * on (the page's own base — the dots hang outside their entries' boxes). */
  const routine = inkOf('.superworker-chron-entry:not(.is-major) .superworker-chron-dot', 'background', '--dsw-alias-bg-base')
  const emphatic = inkOf('.superworker-chron-entry.is-major .superworker-chron-dot', 'background', '--dsw-alias-bg-base')
  for (const palette of ['light', 'dark']) {
    const heavier = emphatic.measured[palette]
    const lighter = routine.measured[palette]
    assert.notEqual(heavier, undefined, `the emphasised dot resolves in the ${palette} palette`)
    assert.notEqual(lighter, undefined, `the routine dot resolves in the ${palette} palette`)
    assert.ok(heavier.ratio > lighter.ratio,
      `the ${palette} palette draws the emphasis above the routine closing: ${heavier.ratio.toFixed(2)}:1 > ${lighter.ratio.toFixed(2)}:1`)
  }
  /* The floor is not enough on its own, so it is asserted beside the order rather than instead of it:
   * a mark a reader cannot resolve is not an emphasis either, however heavy it is. */
  const floor = Number(panelFiles.find(({ path }) => path === 'tokens.css').rules.flatMap((rule) => rule.declarations)
    .filter(([name]) => name === '--superworker-mark-floor').map(([, value]) => value)[0])
  for (const palette of ['light', 'dark']) {
    assert.ok(routine.measured[palette].ratio >= floor,
      `the routine dot still clears the mark floor in the ${palette} palette`)
  }
})

/* ---- The opened body's new ground keeps the caption it inherited ------------ */

test('a row\'s caption on the opened body\'s patch reads no worse than the same caption on the page\'s base', () => {
  /* The opened body lays a darker patch under the rows it was folded over, and the moment each row
   * carries is the panel's caption ink: moving the same ink onto a darker surface quietly costs
   * contrast. What is locked is the relation, not a colour and not the token that answers it —
   * whatever ink the sheet spends on the patch, it must stand at least as far off that patch as the
   * panel's caption stands off the page's own base. */
  const onBase = inkOf('.superworker-rowtime', 'color', '--dsw-alias-bg-base')
  const onPatch = inkOf('.superworker-chron-rows .superworker-rowtime', 'color', '--dsw-alias-bg-base')
  const patch = 'color-mix(in srgb, var(--dsw-alias-bg-mask-1) 25%, var(--dsw-alias-bg-layer-1))'
  for (const palette of ['light', 'dark']) {
    const here = inkOnGround(onPatch.value, patch, palettes[palette], 'var(--dsw-alias-bg-layer-1)')
    const there = inkOnGround(onBase.value, 'var(--dsw-alias-bg-base)', palettes[palette])
    assert.notEqual(here, undefined, `the caption on the patch resolves in the ${palette} palette`)
    assert.notEqual(there, undefined, `the caption on the page's base resolves in the ${palette} palette`)
    assert.ok(here.ratio >= there.ratio,
      `the ${palette} palette keeps the caption at least as readable on the patch: ${here.ratio.toFixed(2)}:1 >= ${there.ratio.toFixed(2)}:1`)
  }
})
