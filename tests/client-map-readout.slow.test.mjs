/* The focused card's full-title readout, on the built panel: the plate is page content while the
 * camera stands close enough to read at all — visible on the focused card at the mid and full
 * tiers, gone at the dot tier and when no card is focused — it carries the card's own whole text,
 * and it is the drawing's own layer: a wheel landing on it belongs to the plate, so the camera
 * stands while the plate answers. The plate holds no tab stop of its own; the cards keep the
 * keyboard.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/` without that build
 * and this file skips itself, saying so.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-readout.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

/** A long Chinese title the card's own two lines must shorten, and the readout must not. */
const LONG_TITLE = '这是一条故意写得很长的节点标题，用来验证卡片上的两行截断与读数里的完整文本，绝不因为折行而少一个字。'

/** Two open cells on one chain, the later one carrying the long title. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the first cell', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] },
      n2: { title: LONG_TITLE, mode: 'auto', status: 'todo', created_at: '2026-01-02T00:00:00.000Z', dependencies: ['n1'] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      /* The line holds the long-titled cell, so the triage's head — the card the pane opens
       * focused on — is the one the plate must read whole. */
      { id: 'c1', updated_at: '2026-01-03T00:00:00.000Z', holding: [{ id: 'n2', since: '2026-01-03T00:00:00.000Z' }], path: [] },
    ],
  }),
})

/** Open the node page on its map, the way the board opens it. */
async function boardMap() {
  const mounted = await mountBuiltPanel({ record: record() })
  const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
  assert.notEqual(tab, undefined, 'the board tab is not in the tab strip')
  await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  return mounted
}

const readoutOf = (container) => container.querySelector('#pane-nodes .superworker-readout')
const canvasOf = (container) => {
  const canvas = container.querySelector('#pane-nodes .superworker-canvas')
  assert.notEqual(canvas, null, 'the map canvas is missing')
  return canvas
}

test('the focused card reads whole: the plate carries the card\'s own text, word for word', { skip: bundleSkip }, async () => {
  const mounted = await boardMap()
  try {
    const readout = readoutOf(mounted.container)
    assert.notEqual(readout, null, 'the readout plate is missing')
    assert.equal(readout.hasAttribute('hidden'), false, 'the pane opens on the focus at a reading scale, so the plate stands')
    assert.equal(readout.getAttribute('aria-live'), 'polite', 'the plate is a live region, the way the prototype reads it')
    assert.equal(readout.querySelector('.superworker-readout-label')?.textContent, zh['map.readout.label'], 'the plate says what the text is, in the reader\'s own word')
    const said = readout.querySelector('.superworker-readout-title')?.textContent ?? ''
    assert.equal(said, LONG_TITLE, 'the plate carries the whole title, not a shortened one')
    const card = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="n2"]')
    assert.notEqual(card, null, 'the focused card is on the page')
    assert.equal(card.querySelector('.superworker-mtitle')?.textContent, said, 'the plate says the card\'s own text: one title, two places')
    assert.equal(readout.querySelector('button, [tabindex]'), null, 'the plate asks for no focus of its own')
  } finally {
    await mounted.unmount()
  }
})

test('a wheel over the plate belongs to the plate: not prevented, and the camera stands', { skip: bundleSkip }, async () => {
  const mounted = await boardMap()
  try {
    const readout = readoutOf(mounted.container)
    assert.notEqual(readout, null, 'the readout plate is missing')
    const canvas = canvasOf(mounted.container)
    const before = canvas.style.transform
    let passed
    await mounted.act(async () => {
      passed = readout.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.equal(passed, true, 'the plate\'s wheel was prevented (preventDefault called): a title the reader could not scroll')
    assert.equal(canvas.style.transform, before, 'a wheel over the plate moved the camera anyway')
  } finally {
    await mounted.unmount()
  }
})

test('at the dot tier the drawing has every word gone, the plate with them; no focus, no plate', { skip: bundleSkip }, async () => {
  const mounted = await boardMap()
  try {
    const readout = readoutOf(mounted.container)
    const canvas = canvasOf(mounted.container)
    assert.equal(readout.hasAttribute('hidden'), false, 'the plate stands at the reading scale')
    /* One deep wheel-out lands the camera below the title threshold: the dot tier. */
    const field = mounted.container.querySelector('#pane-nodes .superworker-field')
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 2000 }))
    })
    await mounted.settle()
    const camera = /scale\(([\d.]+)\)/.exec(canvas.style.transform)
    assert.ok(camera !== null && Number(camera[1]) < 0.32, 'the wheel landed the camera at the dot tier')
    assert.equal(readout.hasAttribute('hidden'), true, 'the dot tier hides the plate: the drawing with every word gone')
    assert.equal(readout.querySelector('.superworker-readout-title'), null, 'and the plate carries no text while it is hidden')
  } finally {
    await mounted.unmount()
  }
})
