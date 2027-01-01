/* The map's gesture wiring (src/client/views/map.tsx): one finger on the field pans the drawing and holds
 * the gesture; two fingers pinch — the camera scales around the midpoint and rides its travel.
 *
 * Rendered from the built panel, then the map pane is opened and the field and the canvas are read
 * off it: this is the map's touch road, and it is judged by small readings only — the move is
 * prevented (an unprevented move is the browser handing the finger to its own scroll or page zoom,
 * which is how a pan dies mid-drag on iPad Safari), the camera actually moved, and the dotted ground
 * rides that same translation so a drag carries it with the drawing. A tap sends no touchmove, so
 * pressing a card stays a press; that road is walked by hand on a real touch screen. What the
 * drawing says is `map-layout`'s business, not this file's.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/` without that build and
 * this file skips itself, saying so.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'

/** Two cells on one line, the first delivered: a drawing to pan and pinch. */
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

/** One touch event carrying the given fingers (`[identifier, [x, y]]` each), the way a browser announces a touch. */
function touchAt(window, type, fingers) {
  const event = new window.Event(type, { bubbles: true, cancelable: true })
  const at = (identifier, [x, y]) => ({ identifier, clientX: x, clientY: y })
  const touches = fingers.map(([identifier, point]) => at(identifier, point))
  Object.defineProperty(event, 'touches', { value: touches })
  Object.defineProperty(event, 'changedTouches', { value: type === 'touchmove' ? [] : touches })
  return event
}

/** The map's two surfaces: the field the gestures land on, and the canvas they move. */
function surfaces(mounted) {
  const field = mounted.container.querySelector('.superworker-field')
  const canvas = mounted.container.querySelector('.superworker-canvas')
  assert.notEqual(field, null, 'the map field is missing')
  assert.notEqual(canvas, null, 'the map canvas is missing')
  return { field, canvas }
}

test('a one-finger drag: the drawing follows and the move is prevented', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record() }, async (mounted) => {
    const { field, canvas } = surfaces(mounted)
    const cameraBefore = canvas.style.transform
    const dotsBefore = field.style.getPropertyValue('--map-dot-shift')

    /* A drag carries the drawing and holds the gesture: the touchmove is prevented, which is what
     * keeps iPad Safari from handing the same finger to its own scroll and cancelling the pan a few
     * moves in. */
    let gestureHeld
    await mounted.act(async () => {
      field.dispatchEvent(touchAt(mounted.window, 'touchstart', [[7, [40, 40]]]))
      gestureHeld = field.dispatchEvent(touchAt(mounted.window, 'touchmove', [[7, [160, 40]]]))
      field.dispatchEvent(touchAt(mounted.window, 'touchend', [[7, [160, 40]]]))
    })
    assert.equal(gestureHeld, false, 'touchmove was not prevented (preventDefault not called): the browser gesture takes the finger mid-drag')
    assert.notEqual(canvas.style.transform, cameraBefore, 'a touch drag happened but the canvas did not move')
    const camera = cameraOf(canvas)
    assert.notEqual(field.style.getPropertyValue('--map-dot-shift'), dotsBefore, 'the dot ground stayed put while the drawing was dragged')
    assert.equal(field.style.getPropertyValue('--map-dot-shift'), `${String(camera.tx)}px ${String(camera.ty)}px`, 'the dot ground must ride the camera translation, so a drag carries it with the drawing')
  })
})

/**
 * Lay the field out where a real page holds it. jsdom measures every element as a zero box, and this
 * drawing is not at the page's corner: the page's own gutter stands to its left, so a field laid out
 * here is the everyday iPad case, and the one a pinch has to answer to.
 */
function laidOut(field, { left, top, width = 800, height = 600 }) {
  const box = { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }
  field.getBoundingClientRect = () => box
}

/** The camera the canvas is carrying: `translate(tx, ty) scale(s)`, in the field's own coordinates. */
function cameraOf(canvas) {
  const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(canvas.style.transform)
  assert.notEqual(found, null, `the canvas carries no camera: ${canvas.style.transform}`)
  return { tx: Number(found[1]), ty: Number(found[2]), s: Number(found[3]) }
}

test('a pinch pivots on the fingers wherever the field stands on the page', { skip: bundleSkip }, async () => {
  /* The camera holds the drawing from the field's own origin, so the fingers have to be read there
   * too. Read in the page's coordinates instead — the field's `left` left in — and the pivot lands a
   * field-offset away from the fingers: the drawing slides out from under the pinch as it opens,
   * which is the whole of "the zoom is not centred on my fingers". */
  /* Laid out before the tab is pressed: the drawing measures itself when it becomes the visible
   * one. The 194 is the page's gutter plus the canvas's own inset; any non-zero left is the point,
   * and this one is the everyday width. */
  const fieldBox = { left: 194, top: 72 }
  await openBoardPane({
    record: record(),
    before: (mounted) => {
      const field = mounted.container.querySelector('.superworker-field')
      assert.notEqual(field, null, 'the map field is missing')
      laidOut(field, fieldBox)
    },
  }, async (mounted) => {
    const canvas = mounted.container.querySelector('.superworker-canvas')
    const field = mounted.container.querySelector('.superworker-field')
    assert.notEqual(field, null, 'the map field is missing')

    const before = cameraOf(canvas)
    assert.ok(before.s > 0, 'the pane opened with no camera')
    /* The fingers' midpoint, and the ground of the drawing that stands under it, both in the page's
     * coordinates — the one frame in which "under the fingers" means anything. The midpoint stands
     * where the doubled camera's rest is inside the pan bounds: past it the pinch is exact but the
     * rest is clamped, and this case reads the pivot, not the clamp. */
    const mid = { x: 554, y: 372 }
    const under = (mid.x - fieldBox.left - before.tx) / before.s

    await mounted.act(async () => {
      field.dispatchEvent(touchAt(mounted.window, 'touchstart', [[3, [454, 372]], [4, [654, 372]]]))
      field.dispatchEvent(touchAt(mounted.window, 'touchmove', [[3, [354, 372]], [4, [754, 372]]]))
      field.dispatchEvent(touchAt(mounted.window, 'touchend', [[3, [354, 372]], [4, [754, 372]]]))
    })
    const after = cameraOf(canvas)
    assert.ok(after.s > before.s, `the spread did not zoom in: ${String(before.s)} → ${String(after.s)}`)

    /* The same ground, where the camera puts it now: it must still be under the fingers. The axis
     * pinned here is the horizontal one — the one the field's own left edge offsets, and the one
     * every iPad session has — because at this drawing's size the camera's own bounds hold the
     * vertical one still. */
    const landed = fieldBox.left + under * after.s + after.tx
    assert.ok(Math.abs(landed - mid.x) < 0.5, `the zoom pivoted ${(landed - mid.x).toFixed(1)}px off the fingers: the ground they pinched slid sideways`)
  })
})

test('a two-finger spread: the camera scales around the midpoint and the move is prevented', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record() }, async (mounted) => {
    const { field, canvas } = surfaces(mounted)
    const cameraBefore = canvas.style.transform

    let spreadHeld
    await mounted.act(async () => {
      field.dispatchEvent(touchAt(mounted.window, 'touchstart', [[3, [200, 200]], [4, [280, 200]]]))
      spreadHeld = field.dispatchEvent(touchAt(mounted.window, 'touchmove', [[3, [160, 200]], [4, [320, 200]]]))
      field.dispatchEvent(touchAt(mounted.window, 'touchend', [[3, [160, 200]], [4, [320, 200]]]))
    })
    assert.equal(spreadHeld, false, 'the pinch touchmove was not prevented: the browser page zoom would take it')
    assert.notEqual(canvas.style.transform, cameraBefore, 'a two-finger spread happened but the camera did not scale')
  })
})

test('a wheel over the lens control belongs to the lens: the wheel stays the list\'s road and the camera stands', { skip: bundleSkip }, async () => {
  /* The lens is the field's own layer: a wheel over it is the list's scroll, so the field's zoom
   * gate must let it pass unprevented — preventDefault is what would keep a list under the pointer
   * from scrolling its own rows — and leave the camera exactly where it stood. The field's own
   * wheel first shows the zoom road alive, so the gate below is judged against a demonstrably
   * moving camera rather than a dead one. */
  await openBoardPane({ record: record() }, async (mounted) => {
    const { field, canvas } = surfaces(mounted)
    const lens = mounted.container.querySelector('#pane-nodes .superworker-lens')
    assert.notEqual(lens, null, 'the lens control is missing')

    /* The wheel on the drawing itself zooms: one turn of the road the lens wheel must not take. */
    const before = cameraOf(canvas)
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    const zoomed = cameraOf(canvas)
    assert.ok(zoomed.s > before.s, 'the field\'s own wheel did not zoom: the lens gate below would be judging a dead road')

    /* The same wheel aimed at the lens: not prevented, and the camera stands where the field's
     * wheel left it. */
    const cameraBefore = canvas.style.transform
    let passed
    await mounted.act(async () => {
      passed = lens.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.equal(passed, true, 'the lens wheel was prevented (preventDefault called): the list would lose its own scroll')
    assert.equal(canvas.style.transform, cameraBefore, 'a wheel over the lens moved the camera anyway')
  })
})

test('a wheel or a press on the open panel belongs to the panel: the camera stands and the card stays in hand', { skip: bundleSkip }, async () => {
  /* The panel is the field's own layer too: its body is the one thing on the page that scrolls
   * while the drawing stands under it, so a wheel over the panel must pass unprevented (its list
   * keeps its own scroll) and a press that starts on it must never read as a pan or a ground's
   * let-go. The field's own wheel runs first, so the gate below is judged against a demonstrably
   * moving camera. */
  await openBoardPane({ record: record() }, async (mounted) => {
    const { field, canvas } = surfaces(mounted)
    const focused = mounted.container.querySelector('#pane-nodes .superworker-mnode.is-focused')
    assert.notEqual(focused, null, 'the pane opens on a selected card')
    const entry = focused.nextElementSibling
    assert.equal(entry?.classList.contains('superworker-mquick'), true, 'the selected card carries its quick config entry')
    await mounted.act(async () => { entry.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    const panel = mounted.container.querySelector('#pane-nodes aside.superworker-inspector')
    assert.notEqual(panel, null, 'the panel is open')

    const before = cameraOf(canvas)
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.notEqual(cameraOf(canvas).s, before.s, 'the field\'s own wheel did not zoom: the panel gate below would be judging a dead road')

    const camera = canvas.style.transform
    const inHand = mounted.container.querySelector('#pane-nodes .superworker-mnode.is-focused')?.getAttribute('data-id') ?? null
    let passed
    await mounted.act(async () => {
      passed = panel.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.equal(passed, true, 'the panel wheel was prevented: its body would lose its own scroll')
    assert.equal(canvas.style.transform, camera, 'a wheel over the panel moved the camera')

    /* A press that comes down on the panel and wanders off it is the panel's gesture: no pan, no
     * deselect, and the panel still stands after it. */
    const at = { bubbles: true, cancelable: true, clientX: 24, clientY: 24 }
    await mounted.act(async () => {
      panel.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { ...at, buttons: 1 }))
      panel.dispatchEvent(new mounted.window.MouseEvent('pointermove', { ...at, clientX: 240, clientY: 240, buttons: 1 }))
      panel.dispatchEvent(new mounted.window.MouseEvent('pointerup', { ...at, clientX: 240, clientY: 240 }))
      panel.dispatchEvent(new mounted.window.MouseEvent('click', { ...at, clientX: 240, clientY: 240, detail: 1 }))
    })
    await mounted.settle()
    assert.equal(canvas.style.transform, camera, 'a press-drag through the panel panned the drawing')
    assert.equal(
      mounted.container.querySelector('#pane-nodes .superworker-mnode.is-focused')?.getAttribute('data-id') ?? null,
      inHand,
      'the press through the panel let the card go',
    )
    assert.notEqual(mounted.container.querySelector('#pane-nodes aside.superworker-inspector'), null, 'the press closed the panel')
  })
})
