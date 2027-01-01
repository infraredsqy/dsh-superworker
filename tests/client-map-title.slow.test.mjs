/* The card's title, on the built panel: there is no full-title plate floating over the drawing
 * any more, and no hover tooltip repeating the title. The card itself carries the whole title in
 * its own text and accessible name (the near face shortens it with CSS, never by dropping words),
 * and the three semantic-zoom tiers are named far / mid / near on the field.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-title.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'

/** A long Chinese title the near card's two lines shorten with CSS, never by losing words. */
const LONG_TITLE = '这是一条故意写得很长的节点标题，用来验证卡片上的两行截断与完整文本，绝不因为折行而少一个字。'

/** Two open cells on one chain, the later one carrying the long title and opening in hand. */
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
       * focused on — is the one whose title the case judges. */
      { id: 'c1', updated_at: '2026-01-03T00:00:00.000Z', holding: [{ id: 'n2', since: '2026-01-03T00:00:00.000Z' }], path: [] },
    ],
  }),
})

const fieldOf = (container) => {
  const field = container.querySelector('#pane-nodes .superworker-field')
  assert.notEqual(field, null, 'the map field is missing')
  return field
}
const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)

test('the whole title lives on the card itself: no readout plate, no title tooltip, full text and accessible name everywhere', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record() }, async (mounted) => {
    const { container } = mounted
    assert.equal(container.querySelector('#pane-nodes .superworker-readout'), null,
      'no full-title plate floats over the drawing any more')
    const card = cardOf(container, 'n2')
    assert.notEqual(card, null, 'the focused card is on the page')
    assert.equal(card.hasAttribute('title'), false, 'the card carries no hover tooltip that would truncate or duplicate the title')
    assert.equal(card.querySelector('.superworker-mtitle')?.textContent, LONG_TITLE,
      'the card text holds the whole title; the stylesheet, not the DOM, shortens it')
    assert.ok((card.getAttribute('aria-label') ?? '').includes(LONG_TITLE),
      'the accessible name carries the whole title')
  })
})

test('the field names the three semantic-zoom tiers far, mid and near as the camera moves', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record() }, async (mounted) => {
    const { container } = mounted
    const field = fieldOf(container)
    const canvas = container.querySelector('#pane-nodes .superworker-canvas')
    assert.notEqual(canvas, null, 'the map canvas is missing')
    const tier = () => ['far', 'mid', 'near'].find((name) => field.classList.contains(`is-lod-${name}`))
    assert.notEqual(tier(), undefined, 'the field names its tier')

    /* One deep wheel-out lands the camera below the title threshold: the far tier. */
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 2000 }))
    })
    await mounted.settle()
    const camera = /scale\(([\d.]+)\)/.exec(canvas.style.transform)
    assert.ok(camera !== null && Number(camera[1]) < 0.32, 'the wheel landed the camera below the far threshold')
    assert.equal(tier(), 'far', 'below the title threshold the field wears the far tier')
    assert.equal(cardOf(container, 'n2').querySelector('.superworker-mtitle')?.textContent, LONG_TITLE,
      'the far tier hides the title with CSS, never by deleting its words')

    /* The two hands step the camera: the walking passes the mid tier (title visible, foot gone),
     * and from 70% on the field says near. */
    let sawMid = false
    for (let press = 0; press < 40 && tier() !== 'near'; press += 1) {
      const zoomIn = container.querySelector('#pane-nodes #map-zoom-in')
      assert.notEqual(zoomIn, null, 'the zoom-in hand is on the field')
      await mounted.act(async () => { zoomIn.click() })
      await mounted.settle()
      if (tier() === 'mid') sawMid = true
    }
    assert.equal(tier(), 'near', 'the in hand walked the camera back to the near tier')
    assert.equal(sawMid, true, 'the walk from far to near passed through mid')
    const percent = Number.parseInt(container.querySelector('#pane-nodes .superworker-mapzoom-scale')?.textContent ?? '', 10)
    assert.ok(percent >= 70, `the near tier starts at 70% (control reads ${String(percent)}%)`)
  })
})
