/* The map's camera on the built panel after a host change or a keyboard travel: a host sidebar may
 * hand the drawing a new width with no window resize of its own, keyboard focus may leave the
 * viewport without the field scrolling its own overlays away, and the 100% reset may land on a
 * selected card that a fitted overview left near an edge. What is pinned here is where the camera
 * stands and which card stays in the reader's hand — never the paint of the drawing.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane and `SW_SLOW=1 npm test` runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-focus.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'
import { CARD_H, CARD_W } from '../src/client/views/map-layout.ts'

/** One open line over a chain of cells: a drawing wider than a narrow field, with one card in hand. */
const chain = (count) => ({
  '.superworker/ideas.json': json({
    nodes: Object.fromEntries(Array.from({ length: count }, (_, index) => {
      const at = index + 1
      return [`n${String(at)}`, {
        title: `the cell number ${String(at)}`,
        mode: 'auto',
        status: 'todo',
        created_at: `2026-01-${String(at).padStart(2, '0')}T00:00:00.000Z`,
        dependencies: at === 1 ? [] : [`n${String(at - 1)}`],
      }]
    })),
  }),
  '.superworker/state.json': json({
    cycles: [{
      id: 'c1',
      updated_at: '2026-01-10T00:00:00.000Z',
      nodes: Array.from({ length: count }, (_, index) => `n${String(index + 1)}`),
      holding: [],
      path: [],
    }],
  }),
})

const fieldOf = (container) => container.querySelector('#pane-nodes .superworker-field')
const canvasOf = (container) => container.querySelector('#pane-nodes .superworker-canvas')
const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
const quickOf = (container, id) => {
  const beside = cardOf(container, id)?.nextElementSibling ?? null
  return beside !== null && beside.classList.contains('superworker-mquick') ? beside : null
}
const selectedId = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode.is-focused[data-id]')]
  .map((card) => card.getAttribute('data-id'))[0] ?? null
const panelOf = (container) => container.querySelector('#pane-nodes aside.superworker-inspector')
/** The camera the canvas carries: `translate(tx, ty) scale(s)`, in the field's own coordinates. */
const cameraOf = (canvas) => {
  const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(canvas.style.transform)
  assert.notEqual(found, null, `the canvas carries no camera: ${canvas.style.transform}`)
  return { tx: Number(found[1]), ty: Number(found[2]), s: Number(found[3]) }
}
/** One card's whole box on screen: its style centre is the canvas point the camera projects. */
const boxOf = (camera, card) => {
  const x = Number.parseFloat(card.style.left)
  const y = Number.parseFloat(card.style.top)
  return {
    left: camera.tx + (x - CARD_W / 2) * camera.s,
    right: camera.tx + (x + CARD_W / 2) * camera.s,
    top: camera.ty + (y - CARD_H / 2) * camera.s,
    bottom: camera.ty + (y + CARD_H / 2) * camera.s,
  }
}
const wholeIn = (box, width, height) =>
  box.left >= -1e-6 && box.right <= width + 1e-6 && box.top >= -1e-6 && box.bottom <= height + 1e-6

/** The field's box, laid out where a real page holds it; `size` is mutated by a host that resizes. */
function layOut(field, size) {
  field.getBoundingClientRect = () => ({
    left: 0, top: 0, width: size.w, height: size.h, right: size.w, bottom: size.h, x: 0, y: 0,
    toJSON: () => ({}),
  })
}

/** A host that hands the drawing a new width without a window resize: one observable box. */
async function resizeField(mounted, field, size, width, height) {
  size.w = width
  size.h = height
  await mounted.act(async () => {
    mounted.window.dispatchEvent(new mounted.window.Event('resize'))
  })
  await mounted.settle()
  layOut(field, size)
  return size
}

test('the percent hand\'s reset to 100% keeps the selected card whole after an overview left it near an edge', { skip: bundleSkip }, async () => {
  const size = { w: 1160, h: 849 }
  await openBoardPane({
    record: chain(6),
    mode: 'map',
    before: (mounted) => { layOut(fieldOf(mounted.container), size) },
  }, async (mounted) => {
    const { container } = mounted
    const canvas = canvasOf(container)
    const field = fieldOf(container)
    await resizeField(mounted, field, size, size.w, size.h)
    const inHand = selectedId(container)
    assert.notEqual(inHand, null, 'the pane opens with a card in hand')
    const card = cardOf(container, inHand)

    await press(mounted, container.querySelector('#pane-nodes #map-zoom-fit'))
    const overview = cameraOf(canvas)
    assert.ok(overview.s < 1, 'the fit hand stood the camera on the overview')

    await press(mounted, container.querySelector('#pane-nodes #map-zoom-scale'))
    const reset = cameraOf(canvas)
    assert.equal(reset.s, 1, 'the percent hand restored 100%')
    assert.equal(selectedId(container), inHand, 'the reset kept the selected card in hand')
    assert.equal(wholeIn(boxOf(reset, card), size.w, size.h), true,
      'the selected card stands whole in the field after the reset — the old camera left it hanging off the edge')
  })
})

test('keyboard travel keeps the focused seat and the selected card whole, and Enter selects the far card it reached', { skip: bundleSkip }, async () => {
  const size = { w: 1160, h: 849 }
  await openBoardPane({
    record: chain(8),
    mode: 'map',
    before: (mounted) => { layOut(fieldOf(mounted.container), size) },
  }, async (mounted) => {
    const { container } = mounted
    const canvas = canvasOf(container)
    const field = fieldOf(container)
    await resizeField(mounted, field, size, size.w, size.h)
    const inHand = selectedId(container)
    assert.notEqual(inHand, null, 'the pane opens with a card in hand')
    const selectedCard = cardOf(container, inHand)
    const nearCard = cardOf(container, 'n2')
    const farCard = cardOf(container, 'n5')
    assert.notEqual(nearCard, null, 'a near card to travel to')
    assert.notEqual(farCard, null, 'a far card to travel to')

    const travel = async (seat) => {
      await mounted.act(async () => {
        field.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
        seat.focus()
      })
      await mounted.settle()
    }

    await travel(nearCard)
    assert.equal(mounted.window.document.activeElement, nearCard, 'the keyboard landed on the near card')
    let camera = cameraOf(canvas)
    assert.equal(selectedId(container), inHand, 'keyboard travel does not change the selection')
    assert.equal(wholeIn(boxOf(camera, nearCard), size.w, size.h), true, 'the focused card stands whole')
    assert.equal(wholeIn(boxOf(camera, selectedCard), size.w, size.h), true, 'the selected card stays whole')

    const nearQuick = quickOf(container, 'n2')
    assert.notEqual(nearQuick, null, 'the near card carries its quick config entry')
    await travel(nearQuick)
    assert.equal(mounted.window.document.activeElement, nearQuick, 'the keyboard landed on the quick entry')
    camera = cameraOf(canvas)
    assert.equal(selectedId(container), inHand, 'resting on a quick entry does not change the selection')
    assert.equal(wholeIn(boxOf(camera, nearCard), size.w, size.h), true, 'the entry’s card stands whole')
    assert.equal(wholeIn(boxOf(camera, selectedCard), size.w, size.h), true, 'and the selected card stays whole')

    await travel(farCard)
    assert.equal(mounted.window.document.activeElement, farCard, 'the keyboard landed on the far card')
    camera = cameraOf(canvas)
    assert.equal(selectedId(container), inHand, 'the far card is not selected before activation')
    assert.equal(wholeIn(boxOf(camera, farCard), size.w, size.h), true, 'the far card the keyboard reached stands whole')
    assert.equal(wholeIn(boxOf(camera, selectedCard), size.w, size.h), true, 'the selected card is still whole beside it')

    await mounted.act(async () => {
      farCard.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    await mounted.settle()
    assert.equal(selectedId(container), 'n5', 'Enter selected the far card the keyboard reached')
    camera = cameraOf(canvas)
    assert.equal(wholeIn(boxOf(camera, farCard), size.w, size.h), true, 'the selected card is whole after activation')
    assert.equal(field.scrollLeft, 0, 'the field did not scroll under the keyboard')

    const farQuick = quickOf(container, 'n5')
    assert.equal(farQuick?.classList.contains('is-shown'), true, 'the selected card stands its quick entry up')
    await travel(farQuick)
    await mounted.act(async () => {
      farQuick.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    await mounted.settle()
    assert.notEqual(panelOf(container), null, 'the keyboard opened the configuration panel from the quick entry')

    await mounted.act(async () => {
      panelOf(container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(panelOf(container), null, 'Escape closed the panel')
    assert.equal(mounted.window.document.activeElement, farQuick, 'Escape handed the keyboard back to the entry that opened the panel')
    await mounted.act(async () => {
      farQuick.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    await mounted.settle()
    assert.notEqual(panelOf(container), null, 'the focus left behind is usable: the entry opens the panel again')
  })
})

test('a host width change with no window resize re-aims the focus at the selected card', { skip: bundleSkip }, async () => {
  const observers = []
  class ObservableField {
    constructor(callback) {
      this.callback = callback
      observers.push(this)
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const size = { w: 1160, h: 849 }
  await openBoardPane({
    record: chain(8),
    mode: 'map',
    beforeMount: (window) => { window.ResizeObserver = ObservableField },
    before: (mounted) => { layOut(fieldOf(mounted.container), size) },
  }, async (mounted) => {
    const { container } = mounted
    const canvas = canvasOf(container)
    const field = fieldOf(container)
    const report = async () => {
      assert.ok(observers.length > 0, 'the drawing observes its own field')
      await mounted.act(async () => {
        for (const observer of observers) observer.callback([], observer)
      })
      await mounted.settle()
    }
    const inHand = selectedId(container)
    const card = cardOf(container, inHand)

    await report()
    let camera = cameraOf(canvas)
    assert.ok(Math.abs(camera.tx + Number.parseFloat(card.style.left) * camera.s - size.w / 2) < 0.5,
      'the focus stands in the middle of the host’s current width')

    /* The host folds its sidebar away: the field gets its new box, and no window resize arrives. */
    size.w = 480
    size.h = 643
    layOut(field, size)
    await report()
    camera = cameraOf(canvas)
    assert.equal(selectedId(container), inHand, 'the geometry change never changes the selected object')
    assert.ok(Math.abs(camera.tx + Number.parseFloat(card.style.left) * camera.s - 240) < 0.5,
      'the focus re-aimed at the middle of the new 480px field without a second window resize')
    assert.ok(Math.abs(camera.ty + Number.parseFloat(card.style.top) * camera.s - 321.5) < 0.5,
      'and at the middle of the new field height')
  })
})

/** Stub the inspector's measured box the way a laid-out browser answers it. */
function layOutPanel(panel, box) {
  panel.getBoundingClientRect = () => ({
    left: box.left, top: box.top, width: box.width, height: box.height,
    right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top,
    toJSON: () => ({}),
  })
}

test('an open inspector shrinks the camera room: the selected card is panned clear, closing moves nothing, and another card centres beside the panel', { skip: bundleSkip }, async () => {
  const size = { w: 1160, h: 849 }
  await openBoardPane({
    record: chain(8),
    mode: 'map',
    before: (mounted) => { layOut(fieldOf(mounted.container), size) },
  }, async (mounted) => {
    const { container } = mounted
    const canvas = canvasOf(container)
    const field = fieldOf(container)
    await resizeField(mounted, field, size, size.w, size.h)
    const inHand = selectedId(container)
    assert.notEqual(inHand, null, 'the pane opens with a card in hand')
    const first = cameraOf(canvas)
    assert.equal(first.s, 1, 'the focus camera stands at 100% on a drawing too wide to fit with titles')

    await press(mounted, quickOf(container, inHand))
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), inHand, 'the inspector opened on the selected card')
    const panel = panelOf(container)
    assert.notEqual(panel, null)
    /* The panel is laid out at the right edge of the 1160 field, from 741 to 1147. */
    layOutPanel(panel, { left: 741, top: 48, width: 406, height: 780 })
    size.w = 1159
    await mounted.act(async () => { mounted.window.dispatchEvent(new mounted.window.Event('resize')) })
    await mounted.settle()

    const revealed = cameraOf(canvas)
    const room = { w: 741 - 12, h: size.h }
    assert.equal(revealed.s, first.s, 'opening the inspector keeps the camera scale')
    assert.ok(revealed.tx < first.tx, 'the card under the panel seat was panned left')
    const card = cardOf(container, inHand)
    assert.equal(wholeIn(boxOf(revealed, card), room.w, room.h), true,
      'the selected card stands whole in the room beside the panel')
    assert.equal(cardOf(container, inHand).classList.contains('is-focused'), true, 'the selection stays the card it was')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), inHand, 'the panel stays on that card')

    /* Closing the panel is not a second camera answer: the camera the reader sees stays put. */
    await mounted.act(async () => {
      panelOf(container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(panelOf(container), null, 'Escape closed the panel')
    assert.deepEqual(cameraOf(canvas), revealed, 'closing the inspector moves no camera')

    /* Reopen and press another card: the panel stays, follows the selection, and the new card is
     * centred in the room beside the panel rather than in the whole field. */
    await press(mounted, quickOf(container, inHand))
    layOutPanel(panelOf(container), { left: 741, top: 48, width: 406, height: 780 })
    size.w = 1160
    await mounted.act(async () => { mounted.window.dispatchEvent(new mounted.window.Event('resize')) })
    await mounted.settle()
    const other = inHand === 'n1' ? 'n2' : 'n1'
    await press(mounted, cardOf(container, other), { x: 420, y: 90 })
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), other, 'the open panel followed the new selection')
    assert.equal(selectedId(container), other, 'the pressed card is in hand')
    const centred = cameraOf(canvas)
    assert.equal(centred.s, 1, 'the new card is read at 100%')
    const box = boxOf(centred, cardOf(container, other))
    assert.ok(Math.abs((box.left + box.right) / 2 - 729 / 2) < 1, 'the new card centres in the room, not under the panel')
    assert.equal(wholeIn(box, 729, size.h), true, 'the new card stands whole beside the panel')

    /* The fit hand fits the drawing into the room the panel leaves, and keeps the panel open. */
    await press(mounted, container.querySelector('#pane-nodes #map-zoom-fit'))
    const fitted = cameraOf(canvas)
    assert.ok(fitted.s < 1, 'the overview steps back')
    for (const card of [...container.querySelectorAll('#pane-nodes .superworker-mnode')]) {
      assert.equal(wholeIn(boxOf(fitted, card), 729, size.h), true, 'every drawn card fits in the room beside the panel')
    }
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), other, 'the fit hand leaves the panel and selection standing')
  })
})

test('a foot-docked inspector leaves the card room above it, and the open layer keeps its node through zoom and pan', { skip: bundleSkip }, async () => {
  const size = { w: 480, h: 643 }
  await openBoardPane({
    record: chain(4),
    mode: 'map',
    before: (mounted) => { layOut(fieldOf(mounted.container), size) },
  }, async (mounted) => {
    const { container } = mounted
    const canvas = canvasOf(container)
    const field = fieldOf(container)
    await resizeField(mounted, field, size, size.w, size.h)
    const inHand = selectedId(container)
    await press(mounted, quickOf(container, inHand))
    const panel = panelOf(container)
    assert.notEqual(panel, null, 'the inspector opened')
    /* A bottom-docked panel sitting on the field's foot, 53% tall: 18..359 of the 643 high room. */
    layOutPanel(panel, { left: 12, top: 281, width: 456, height: 350 })
    size.h = 644
    await mounted.act(async () => { mounted.window.dispatchEvent(new mounted.window.Event('resize')) })
    await mounted.settle()
    const revealed = cameraOf(canvas)
    const room = { w: size.w, h: 281 - 12 }
    assert.equal(wholeIn(boxOf(revealed, cardOf(container, inHand)), room.w, room.h), true,
      'the selected card stands whole above the foot-docked panel')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), inHand)

    /* The zoom hand and a drag while the panel is open change the camera, never the panel or its subject. */
    await press(mounted, container.querySelector('#pane-nodes #map-zoom-in'))
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), inHand, 'zoom keeps the panel on its node')
    assert.equal(selectedId(container), inHand, 'zoom keeps the card selected')
    const zoomed = cameraOf(canvas)
    assert.notEqual(zoomed.s, revealed.s, 'the zoom hand really stepped the camera')
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 80 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, clientX: 230, clientY: 96 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, clientX: 230, clientY: 96 }))
      field.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, clientX: 230, clientY: 96, detail: 1 }))
    })
    await mounted.settle()
    assert.notDeepEqual(cameraOf(canvas), zoomed, 'the drag really moved the camera')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), inHand, 'a drag while the panel stands never closes or rewrites it')
    assert.equal(selectedId(container), inHand, 'a drag leaves the card in hand')
  })
})
