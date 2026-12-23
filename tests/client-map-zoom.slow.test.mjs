/* The map's zoom control (src/client/views/map.tsx), on the built panel: the strip at the field's
 * foot says the camera's scale and holds it — the two hands step the reading, the percent reading
 * itself restores 100%, and the door at the end goes to the overview or back to the focus, named
 * and drawn for whichever of the two it leads to. The reading follows the camera whatever moved
 * it — a wheel, two fingers, or a hand — and the strip is the field's own layer: a press or a
 * wheel on it answers for the camera alone, never a pan, a selection or a session.
 *
 * What is pinned here is which camera the page stands on and which words the strip says — never
 * the paint of it. The steps are read off the camera the drawing itself carries. The mounts run a
 * real page, so this file carries the `.slow` suffix: `npm test` holds it out of the fast lane
 * and `SW_SLOW=1 npm test` runs it.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 *   SW_SLOW=1 node --test tests/client-map-zoom.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'
import { zh } from '../src/client/locales/zh.ts'

/** Two cells on one chain, the first delivered: a drawing to stand the camera on. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: {
        title: 'the starting cell',
        mode: 'auto',
        status: 'completed',
        created_at: '2026-01-01T00:00:00.000Z',
        completed_at: '2026-01-02T00:00:00.000Z',
        dependencies: [],
      },
      n2: {
        title: 'the cell waiting on it',
        mode: 'auto',
        status: 'todo',
        created_at: '2026-01-04T00:00:00.000Z',
        dependencies: ['n1'],
      },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c1',
        updated_at: '2026-01-06T00:00:00.000Z',
        holding: [],
        path: [{ node: 'n1', started_at: '2026-01-01T00:00:00.000Z', ended_at: '2026-01-02T00:00:00.000Z', result: 'delivered' }],
      },
    ],
  }),
})

/** Eight open cells on one chain: a drawing far wider than the viewport, so the overview and the
 * focus are two different cameras. */
const wideRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((at) => [
      `n${String(at)}`,
      {
        title: `the cell number ${String(at)}`,
        mode: 'auto',
        status: 'todo',
        created_at: `2026-01-${String(at).padStart(2, '0')}T00:00:00.000Z`,
        dependencies: at === 1 ? [] : [`n${String(at - 1)}`],
      },
    ])),
  }),
  '.superworker/state.json': json({ cycles: [] }),
})

const barOf = (container) => container.querySelector('#pane-nodes .superworker-mapzoom')
const handOf = (container, id) => container.querySelector(`#pane-nodes #map-zoom-${id}`)
const percentHandOf = (container) => handOf(container, 'scale')
/** The percent the strip prints right now. */
const percentSaid = (container) => percentHandOf(container)?.textContent ?? ''
const fieldOf = (container) => container.querySelector('#pane-nodes .superworker-field')
const canvasOf = (container) => {
  const canvas = container.querySelector('#pane-nodes .superworker-canvas')
  assert.notEqual(canvas, null, 'the map canvas is missing')
  return canvas
}
/** The camera the canvas carries: `translate(tx, ty) scale(s)`, in the field's own coordinates. */
const cameraOf = (canvas) => {
  const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(canvas.style.transform)
  assert.notEqual(found, null, `the canvas carries no camera: ${canvas.style.transform}`)
  return { tx: Number(found[1]), ty: Number(found[2]), s: Number(found[3]) }
}
const selectedId = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
  .find((card) => card.classList.contains('is-focused'))?.getAttribute('data-id') ?? null

/** Lay the field out where a real page holds it, the way a pinch's fingers have to be read. */
function laidOut(field, { left, top, width = 800, height = 600 }) {
  const box = { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }
  field.getBoundingClientRect = () => box
}

/** One touch event carrying the given fingers (`[identifier, [x, y]]` each), the way a browser announces a touch. */
function touchAt(window, type, fingers) {
  const event = new window.Event(type, { bubbles: true, cancelable: true })
  const at = (identifier, [x, y]) => ({ identifier, clientX: x, clientY: y })
  const touches = fingers.map(([identifier, point]) => at(identifier, point))
  Object.defineProperty(event, 'touches', { value: touches })
  Object.defineProperty(event, 'changedTouches', { value: type === 'touchmove' ? [] : touches })
  return event
}

test('the strip stands at the foot with its four hands, and the fixed entries keep their seats', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const bar = barOf(mounted.container)
    assert.notEqual(bar, null, 'the zoom strip is missing')
    assert.equal(bar.getAttribute('role'), 'group', 'the strip is one group')
    assert.equal(bar.getAttribute('aria-label'), zh['map.zoom.group.aria'], 'the strip names itself for the reader')

    assert.equal(handOf(mounted.container, 'out').getAttribute('aria-label'), zh['map.zoom.out.aria'])
    assert.equal(handOf(mounted.container, 'in').getAttribute('aria-label'), zh['map.zoom.in.aria'])
    assert.equal(percentHandOf(mounted.container).getAttribute('aria-label'), zh['map.zoom.reset.aria'])
    assert.equal(percentHandOf(mounted.container).classList.contains('superworker-mapzoom-scale'), true,
      'the reading wears its own class: the stylesheet\'s numeric face and width land on the button')
    assert.equal(percentHandOf(mounted.container).textContent, '100%', 'the pane opens at the focus, and the focus is the card\'s own size')
    /* The overview hand points where a press leads: the page opens at the focus, so the door
     * offers the overview. */
    assert.equal(handOf(mounted.container, 'fit').getAttribute('aria-label'), zh['map.zoom.fit.aria'])

    const rail = [...mounted.container.querySelectorAll('#pane-nodes .superworker-tools button')]
    assert.equal(rail.some((one) => one.id === 'map-refresh'), true, 'the refresh keeps its seat on the rail')
    assert.equal(rail.every((one) => one.id === 'map-refresh' || one.classList.contains('superworker-inspector-open')), true,
      'the rail holds the refresh and the fixed entry alone: no second magnifier anywhere')
    assert.equal(mounted.container.querySelector('#pane-nodes #map-fit'), null, 'the old magnifier is gone')
  })
})

test('the reading follows the camera, whatever moves it: a wheel, two fingers, a hand', { skip: bundleSkip }, async () => {
  const fieldBox = { left: 194, top: 72 }
  await openBoardPane({
    record: record(),
    mode: 'map',
    before: (mounted) => {
      const field = fieldOf(mounted.container)
      assert.notEqual(field, null, 'the map field is missing')
      laidOut(field, fieldBox)
    },
  }, async (mounted) => {
    const canvas = canvasOf(mounted.container)

    /* A wheel over the drawing: the printed reading is the camera the wheel left. */
    await mounted.act(async () => {
      fieldOf(mounted.container).dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.equal(percentSaid(mounted.container), `${String(Math.round(cameraOf(canvas).s * 100))}%`,
      'the strip prints the scale the wheel left, not a stale one')

    /* Two fingers: the pinch scales the camera, and the reading rides it. */
    await mounted.act(async () => {
      const field = fieldOf(mounted.container)
      field.dispatchEvent(touchAt(mounted.window, 'touchstart', [[3, [454, 372]], [4, [654, 372]]]))
      field.dispatchEvent(touchAt(mounted.window, 'touchmove', [[3, [354, 372]], [4, [754, 372]]]))
      field.dispatchEvent(touchAt(mounted.window, 'touchend', [[3, [354, 372]], [4, [754, 372]]]))
    })
    await mounted.settle()
    const pinched = cameraOf(canvas).s
    assert.equal(percentSaid(mounted.container), `${String(Math.round(pinched * 100))}%`, 'the pinch moved the reading too')

    /* A hand: the step is ten points of the reading, down and back up. */
    await press(mounted, handOf(mounted.container, 'out'))
    const stepped = cameraOf(canvas).s
    assert.equal(Math.round(stepped * 100) - Math.round(pinched * 100), -10, 'one press down reads ten points lower')
    assert.equal(percentSaid(mounted.container), `${String(Math.round(stepped * 100))}%`)
    await press(mounted, handOf(mounted.container, 'in'))
    assert.equal(Math.round(cameraOf(canvas).s * 100) - Math.round(stepped * 100), 10, 'one press up reads ten points higher')
  })
})

test('the bounds hold their own hands down, and the percent hand restores the reading', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const canvas = canvasOf(mounted.container)
    const field = fieldOf(mounted.container)
    const wheel = (deltaY, times) => mounted.act(async () => {
      for (let round = 0; round < times; round += 1) {
        field.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY }))
      }
    })

    /* The ceiling: zoomed all the way in, the up hand stands down and the down hand stays up. */
    await wheel(-240, 8)
    await mounted.settle()
    assert.equal(cameraOf(canvas).s, 2.4, 'the wheel ran into the camera\'s own ceiling')
    assert.equal(percentSaid(mounted.container), '240%')
    assert.equal(handOf(mounted.container, 'in').disabled, true, 'the ceiling holds its own hand down')
    assert.equal(handOf(mounted.container, 'out').disabled, false)

    /* The floor: zoomed all the way out, the down hand stands down. */
    await wheel(240, 14)
    await mounted.settle()
    assert.equal(cameraOf(canvas).s, 0.1, 'and the camera\'s own floor')
    assert.equal(percentSaid(mounted.container), '10%')
    assert.equal(handOf(mounted.container, 'out').disabled, true, 'the floor holds its own hand down')
    assert.equal(handOf(mounted.container, 'in').disabled, false)

    /* The percent hand's answer: the reading, and the camera with it, back at one. */
    await press(mounted, percentHandOf(mounted.container))
    assert.equal(cameraOf(canvas).s, 1, 'the percent hand stood the camera back at one')
    assert.equal(percentSaid(mounted.container), '100%')
  })
})

test('a step anchors on the selected card while its projection is on screen: the card holds its place', { skip: bundleSkip }, async () => {
  const fieldBox = { left: 194, top: 72 }
  await openBoardPane({
    record: wideRecord(),
    mode: 'map',
    before: (mounted) => {
      laidOut(fieldOf(mounted.container), fieldBox)
    },
  }, async (mounted) => {
    const inHand = selectedId(mounted.container)
    assert.notEqual(inHand, null, 'the pane opens with a card in hand')
    const canvas = canvasOf(mounted.container)
    /* The selected card's own point on the page: the canvas carries the camera, the card's
     * style carries its place on the drawing. */
    const card = mounted.container.querySelector(`#pane-nodes .superworker-mnode[data-id="${inHand}"]`)
    assert.notEqual(card, null, 'the selected card is drawn')
    const projectionOf = () => {
      const camera = cameraOf(canvas)
      return {
        x: camera.tx + Number.parseFloat(card.style.left) * camera.s,
        y: camera.ty + Number.parseFloat(card.style.top) * camera.s,
      }
    }

    /* A wheel over the ground first: the camera the reader arrives from is not a placed camera,
     * and the card it leaves the selection on is not the viewport's centre. */
    await mounted.act(async () => {
      fieldOf(mounted.container).dispatchEvent(
        new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: 844, clientY: 222 }),
      )
    })
    await mounted.settle()
    const before = projectionOf()
    const percentBefore = Number.parseInt(percentSaid(mounted.container), 10)
    assert.ok(before.x > 0 && before.x < 800 && before.y > 0 && before.y < 600, 'the case is the one it names: the selected card\'s projection is on screen')
    assert.ok(Math.abs(before.x - 400) > 1 || Math.abs(before.y - 300) > 1, 'and it is not the viewport\'s centre — the old centre anchor would move it')

    /* One press up: the reading steps, the card does not slide. */
    await press(mounted, handOf(mounted.container, 'in'))
    const after = projectionOf()
    assert.equal(Math.round(cameraOf(canvas).s * 100), percentBefore + 10, 'the press stepped the reading ten points up')
    assert.ok(Math.abs(after.x - before.x) < 0.5 && Math.abs(after.y - before.y) < 0.5, 'the selected card kept its place on the page')
    assert.equal(selectedId(mounted.container), inHand, 'and the selection stayed in hand')
  })
})

test('the overview and the focus are two named doors: one hand, a word and a drawing for each', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: wideRecord(), mode: 'map' }, async (mounted) => {
    const canvas = canvasOf(mounted.container)
    const fit = () => handOf(mounted.container, 'fit')

    /* The page opens at the focus, so the door offers the overview. */
    assert.equal(fit().getAttribute('aria-label'), zh['map.zoom.fit.aria'])
    assert.equal(fit().getAttribute('title'), zh['map.zoom.fit.aria'])
    assert.equal(fit().classList.contains('is-on'), false)
    const focusCamera = canvas.style.transform
    const focusIcon = fit().querySelector('svg')?.innerHTML

    await press(mounted, fit())
    assert.notEqual(canvas.style.transform, focusCamera, 'the overview hand moved the camera')
    assert.equal(fit().getAttribute('aria-label'), zh['map.zoom.refocus.aria'], 'at the overview the same hand speaks of the focus')
    assert.equal(fit().getAttribute('title'), zh['map.zoom.refocus.aria'])
    assert.equal(fit().classList.contains('is-on'), true, 'the overview wears the door\'s own lit face')
    assert.notEqual(fit().querySelector('svg')?.innerHTML, focusIcon, 'and the door is drawn for the way back')

    await press(mounted, fit())
    assert.equal(canvas.style.transform, focusCamera, 'the second press stood the camera back on the focus')
    assert.equal(fit().getAttribute('aria-label'), zh['map.zoom.fit.aria'], 'and the door offers the overview again')
  })
})

test('a press or a wheel on the strip answers for the camera alone: no pan, no deselect, no session', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    mode: 'map',
    openSession: (target) => { opened.push(target) },
  }, async (mounted) => {
    const inHand = selectedId(mounted.container)
    assert.notEqual(inHand, null, 'the pane opens with a card in hand to protect')
    const canvas = canvasOf(mounted.container)
    const bar = barOf(mounted.container)

    /* A hand press on the strip: the camera is the answer, and the card stays in hand. */
    await press(mounted, handOf(mounted.container, 'out'))
    assert.equal(selectedId(mounted.container), inHand, 'a press on the strip did not let the card go')
    assert.deepEqual(opened, [], 'and it asked for no session')

    /* A wheel over the strip is the strip's own: not prevented, and the camera stands. */
    const cameraBefore = canvas.style.transform
    let passed
    await mounted.act(async () => {
      passed = bar.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.equal(passed, true,
      'the strip\'s wheel stayed the strip\'s own (dispatchEvent true: no preventDefault, and the camera under it must not zoom)')
    assert.equal(canvas.style.transform, cameraBefore, 'a wheel over the strip moved the camera anyway')

    /* A press that lands on the strip and moves is not a pan: the drawing never follows it. */
    await mounted.act(async () => {
      bar.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 540 }))
      bar.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, clientX: 140, clientY: 460 }))
      bar.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, clientX: 140, clientY: 460 }))
      bar.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, clientX: 140, clientY: 460, detail: 1 }))
    })
    await mounted.settle()
    assert.equal(canvas.style.transform, cameraBefore, 'a drag across the strip panned the drawing')
    assert.equal(selectedId(mounted.container), inHand, 'and it never put the card down either')
  })
})
