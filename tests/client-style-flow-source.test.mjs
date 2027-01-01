/* The flow layer's one source, read off the shipped sheets: the sweep is registered and keyed
 * once (the layer's own angle and turn), every surface that paints running work as light reads
 * the same flow family — the cycle, the wash, the halo, the gleam — with no per-surface copy of
 * any of them left behind, the travellers wear the family's gleam, and the dotted ground's
 * radii are the layer's alone. The values are the design's to move; what is locked here is that
 * the sources stay single. A surface adding a *new* flow drawing states only its own geometry
 * and reads the family — a second `@property`, a second sweep keyframes, or a restated wash,
 * halo, cycle or gleam is the drift this file refuses.
 *
 *   node --test tests/client-style-flow-source.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { sheetSource } from '../tools/lib/sheet-source.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const sheetText = (name) => sheetSource(repoRoot, name)
const LAYER = 'tokens.css'
const FLOW_SHEETS = ['map/flow.css', 'overview/windows.css', 'overview/stage.css']

test('the sweep is registered once, on the layer', () => {
  const layer = sheetText(LAYER)
  assert.equal([...layer.matchAll(/@property --superworker-flow-angle/gu)].length, 1,
    'the angle is registered once')
  assert.equal([...layer.matchAll(/@keyframes superworker-flow-sweep/gu)].length, 1,
    'the turn is keyed once')
  for (const name of FLOW_SHEETS) {
    const text = sheetText(name)
    assert.ok(!text.includes('@property --superworker-flow-angle'), `${name} registers no angle of its own`)
    assert.ok(!text.includes('@keyframes superworker-flow-sweep'), `${name} keys no sweep of its own`)
  }
})

test('no surface carries a flow family member of its own', () => {
  const retired = [
    '--superworker-map-flow-shine', '--superworker-map-flow-wash', '--superworker-map-flow-halo',
    '--superworker-map-flow-cycle', '--superworker-map-flow-angle', '--superworker-map-sweep',
    '--superworker-opane-wash-strength', '--superworker-opane-halo', '--superworker-opane-shine',
    '--superworker-opane-angle', '--superworker-opane-sweep',
  ]
  for (const name of [LAYER, ...FLOW_SHEETS]) {
    const text = sheetText(name)
    for (const one of retired) {
      assert.ok(!text.includes(one), `${name} carries no per-surface copy (${one})`)
    }
  }
})

test('the flow surfaces read the shared family', () => {
  for (const name of ['map/flow.css', 'overview/windows.css']) {
    const text = sheetText(name)
    for (const member of ['--superworker-flow-wash', '--superworker-flow-halo', '--superworker-flow-cycle', '--superworker-flow-gleam']) {
      assert.ok(text.includes(`var(${member})`), `${name} reads ${member}`)
    }
  }
})

test('the sweep and the travellers ride the shared clock, not a private one', () => {
  const cycle = sheetText(LAYER).match(/--superworker-flow-cycle:\s*([^;]+);/u)?.[1]?.trim()
  assert.ok(cycle && cycle.endsWith('s'), 'the layer states the cycle')
  for (const name of FLOW_SHEETS) {
    for (const line of sheetText(name).split('\n')) {
      if (!/animation:/u.test(line)) continue
      assert.ok(!line.includes(cycle) || line.includes('var(--superworker-flow-cycle)'),
        `${name} states the cycle's value only through the token: ${line.trim()}`)
    }
  }
  const riders = ['map/flow.css', 'overview/stage.css']
  for (const name of riders) {
    const clocks = [...sheetText(name).matchAll(/animation:\s*[\w-]+\s+([^;]+);/gu)].map((m) => m[1])
    assert.ok(clocks.some((clock) => clock.includes('var(--superworker-flow-cycle)')),
      `${name} rides the shared cycle on its traveller`)
  }
})

test('the travellers wear the family\'s gleam', () => {
  assert.ok(sheetText('map/flow.css').includes('stop-color: var(--superworker-flow-gleam)'),
    'the map\'s wire glint reads the gleam')
  assert.ok(sheetText('overview/stage.css').includes('fill: var(--superworker-flow-gleam)'),
    'the stage\'s walking light reads the gleam')
})

test('the dotted ground\'s radii are the layer\'s alone', () => {
  const layer = sheetText(LAYER)
  assert.equal([...layer.matchAll(/--superworker-dots-dot:\s*0\.8px/gu)].length, 1,
    'the dot radius is stated once, in the layer')
  for (const name of ['map/flow.css', 'overview/celebration.css']) {
    const text = sheetText(name)
    assert.ok(text.includes('var(--superworker-dots-dot)'), `${name} draws its dots through the shared radii`)
    assert.ok(!/radial-gradient\([^)]*0\.8px/u.test(text), `${name} states no dot radius of its own`)
  }
})
