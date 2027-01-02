/* The map's press grammar, on the built panel: one press selects a card, a press on the card already
 * selected answers nothing, a press on the ground lets the card go, and the way into a session is a
 * held press (or the keyboard's activation on the card in hand) — a second press is never a way in.
 * The card's quick config entry is the only way into the inspector: it shows for the selected
 * card, a resting desk pointer, the keyboard's travel and a card with a real local override, opens
 * the panel straight onto its card, and never shows for a touch; the panel closes by × or Escape
 * while the selection stays, and a press on the ground lets both go.
 * The press on the entry itself hands the focus over between its own halves, and that hand-over
 * never puts the entry down; with no card in hand the entry still stands for a hovered card.
 *
 * What is pinned here is which card the page is reading and when a session is asked for — never the
 * paint of either. The hold is read off a real clock, so this file carries the `.slow` suffix:
 * `npm test` holds it out of the fast lane and `SW_SLOW=1 npm test` runs it.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 *   SW_SLOW=1 node --test tests/client-map-select.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'
import { drainFor, until } from './helpers/wait.mjs'

/** Three cells on one chain, each born in a session this machine holds: three cards to move between. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the first cell', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [], dsh_session: 's-one' },
      n2: { title: 'the second cell', mode: 'auto', status: 'todo', created_at: '2026-01-02T00:00:00.000Z', dependencies: ['n1'], dsh_session: 's-two' },
      n3: { title: 'the third cell', mode: 'auto', status: 'todo', created_at: '2026-01-03T00:00:00.000Z', dependencies: ['n2'], dsh_session: 's-three' },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c1', updated_at: '2026-01-04T00:00:00.000Z', nodes: ['n1', 'n2', 'n3'], holding: [], path: [] },
    ],
  }),
})

/** The sessions the machine holds, which is what admits a card's press at all. */
const sessionsOf = (ids) => (select) => select({
  ids,
  byId: Object.fromEntries(ids.map((id) => [id, { id, retainedBy: { mainView: 1 } }])),
})

/** The session each fixture cell was born in: a card's press asks for exactly this one. */
const SESSION_OF = { n1: 's-one', n2: 's-two', n3: 's-three' }

const cards = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
/** The card the page is reading: the one whose frame carries the press's outline. */
const selectedId = (container) => cards(container).find((card) => card.classList.contains('is-focused'))?.getAttribute('data-id') ?? null
const fieldOf = (container) => container.querySelector('#pane-nodes .superworker-field')
const canvasOf = (container) => container.querySelector('#pane-nodes .superworker-canvas')
/** The quick config entry of one card: the card's sibling, never a control inside its press. A
 * seat that renders no entry (the next card stands beside this one) reads as none, never as the
 * neighbour masquerading as one. */
const quickOf = (container, id) => {
  const beside = cardOf(container, id)?.nextElementSibling ?? null
  return beside !== null && beside.classList.contains('superworker-mquick') ? beside : null
}
const panelOf = (container) => container.querySelector('#pane-nodes aside.superworker-inspector')
/** A camera that has stood still across consecutive frames: a spring's next frame still moves it,
 * even when the overloaded runner has stretched the gap between those frames. */
const stillCamera = async (mounted, canvas) => {
  let seen = canvas.getAttribute('style')
  let still = 0
  for (let frame = 0; frame < 600; frame += 1) {
    await mounted.act(async () => {
      await new Promise((resolve) => mounted.window.requestAnimationFrame(() => { resolve() }))
    })
    const next = canvas.getAttribute('style')
    still = next === seen ? still + 1 : 0
    seen = next
    if (still >= 3) return seen
  }
  throw Error('the camera never held one frame across four consecutive turns')
}
/** The retired full-title plate and fixed corner entry stay gone: neither has a place on the map. */
const assertRetiredOverlaysGone = (container) => {
  assert.equal(container.querySelector('#pane-nodes .superworker-readout'), null, 'the map carries no full-title plate')
  assert.equal(container.querySelector('#pane-nodes .superworker-inspector-open'), null, 'the map carries no fixed corner config entry')
}

/** A desk pointer resting on a card, the way the engine sends it: `pointerType` is what the entry reads. */
const hover = async (mounted, element, pointerType) => {
  await mounted.act(async () => {
    const event = new mounted.window.MouseEvent('pointerover', { bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: pointerType })
    element.dispatchEvent(event)
  })
  await mounted.settle()
}

/** Reach an element by keyboard, the way the travel key does: the map hears the Tab first. */
const keyboardTo = async (mounted, element) => {
  await mounted.act(async () => {
    fieldOf(mounted.container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    element.dispatchEvent(new mounted.window.FocusEvent('focusin', { bubbles: true }))
  })
  await mounted.settle()
}

/** Wait through a span with the act environment stood down, the way a real-clock mark runs. */
const acrossSpan = async (ms) => {
  const actEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  try { await drainFor(ms) } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = actEnvironment }
}

/** The hold's own span, read off the card the sheet dresses it on. */
const holdSpanOf = (card) => Number(/--map-hold:\s*([\d.]+)ms/.exec(card.getAttribute('style') ?? '')?.[1] ?? 0)

/** A touch's finger, and the touch event that carries it — the plain event with the lists added. */
const touchEvent = (mounted, type, touches, changed) => {
  const event = new mounted.window.Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'touches', { value: touches })
  Object.defineProperty(event, 'changedTouches', { value: changed })
  return event
}

test('one press selects a card and its focused frame says so; a press on the selected card answers nothing', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    assert.notEqual(first, null, 'the pane opens on a card: the triage puts one in the reader\'s hand')
    const card = cardOf(mounted.container, first)
    assert.equal(card.classList.contains('is-focused'), true, 'the selected card wears the focused frame')
    assert.equal(card.querySelector('.superworker-mtitle')?.textContent, 'the first cell')
    assertRetiredOverlaysGone(mounted.container)
    const camera = canvasOf(mounted.container).getAttribute('style')

    /* The card already in hand: it is already the answer, so neither the selection nor the camera
     * moves, and no session is asked for — not even when the press is the second of a pair. */
    await press(mounted, card, { x: 120, y: 90 })
    await press(mounted, card, { x: 120, y: 90 })
    assert.equal(selectedId(mounted.container), first, 'the selected card stays selected')
    assert.equal(canvasOf(mounted.container).getAttribute('style'), camera, 'a press on the selected card moves no camera')
    assert.deepEqual(opened, [], 'no press on the selected card opens a session, however quick the two land')

    /* A different card: the press takes the selection, the focused frame follows it, and no
     * session is asked for. */
    const second = first === 'n1' ? 'n2' : 'n1'
    await press(mounted, cardOf(mounted.container, second), { x: 420, y: 90 })
    assert.equal(selectedId(mounted.container), second, 'the press takes the selection')
    assert.equal(cardOf(mounted.container, first).classList.contains('is-focused'), false, 'the card before it lets go')
    assert.equal(cardOf(mounted.container, second).classList.contains('is-focused'), true,
      'the pressed card wears the focused frame')
    assert.equal(selectedId(mounted.container), second, 'exactly the pressed card is selected')
    assert.deepEqual(opened, [], 'selecting a card is not opening its session')
  })
})

test('a double press is not a way in: a quick second press at the card\'s old place is the ground letting the card go', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n2' : 'n1'
    const card = cardOf(mounted.container, other)
    const at = { x: 300, y: 140 }
    /* The first press selects the card and re-aims the camera: in the page, the card no longer
     * stands where the pointer does. */
    await press(mounted, card, at)
    assert.equal(selectedId(mounted.container), other, 'the first press selected the card')
    /* The second press lands on the ground where the card used to stand: with the double press gone,
     * it is the ground's own press, and the card it finds there is let go. */
    await press(mounted, fieldOf(mounted.container), at)
    assert.equal(selectedId(mounted.container), null, 'the press that lands on the ground lets the card go')
    assert.deepEqual(opened, [], 'no second press ever opens a session')
  })
})

test('the keyboard has no hold, so one activation on the card in hand goes to its session', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const other = first === 'n2' ? 'n1' : 'n2'
    /* A keyboard's activation is the engine's own click with no pointer behind it: `detail` counts
     * the presses a pointer made, and a keyboard's is zero. */
    const activate = async (card) => {
      await mounted.act(async () => {
        card.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 0 }))
      })
      await mounted.settle()
    }

    /* The first activation closes on the card, the way a lone press does. */
    await activate(cardOf(mounted.container, other))
    assert.equal(selectedId(mounted.container), other, 'the keyboard selects the card it reached')
    assert.deepEqual(opened, [], 'the first activation asks for no session')

    /* The second goes to it: asking twice is the keyboard's whole way in. */
    await activate(cardOf(mounted.container, other))
    assert.deepEqual(opened, [SESSION_OF[other]],
      'the card already in hand answers the keyboard with its session')
  })
})

test('a press on the ground lets the card go: nothing stays selected, and the camera is not moved', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const before = selectedId(mounted.container)
    assert.notEqual(before, null, 'a card is in hand to let go of')
    const camera = canvasOf(mounted.container).getAttribute('style')
    assert.equal(cardOf(mounted.container, before).classList.contains('is-focused'), true,
      'the card in hand wears the focused frame')
    assertRetiredOverlaysGone(mounted.container)

    await press(mounted, fieldOf(mounted.container))
    assert.equal(selectedId(mounted.container), null, 'the ground holds no card, so nothing is selected')
    assert.equal(mounted.container.querySelectorAll('#pane-nodes .superworker-mnode.is-focused').length, 0,
      'no card in hand, no focused frame')
    assertRetiredOverlaysGone(mounted.container)
    assert.equal(canvasOf(mounted.container).getAttribute('style'), camera, 'letting go of a card is not asking for the overview: the camera stood still')
    assert.deepEqual(opened, [], 'a press on the ground opens no session')
  })
})

test('a drag that ends on the ground and a wheel that zooms both leave the card in hand', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    /* The gestures are judged on a card the reader chose, not on the one the pane opened with: a
     * choice the drawing hands back on its own would be invisible against the opening card. */
    const first = selectedId(mounted.container)
    const inHand = first === 'n1' ? 'n2' : 'n1'
    await press(mounted, cardOf(mounted.container, inHand), { x: 420, y: 90 })
    assert.equal(selectedId(mounted.container), inHand, 'the reader\'s own press put the card in hand')

    /* The press that pans: it comes down on the ground, wanders past the pan's own tolerance, and
     * its click lands back on the ground it ended over. That click is the drag's own trail, not a
     * press on the ground — the card stays in hand. */
    const field = fieldOf(mounted.container)
    const cameraBefore = canvasOf(mounted.container).getAttribute('style')
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 140 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, clientX: 380, clientY: 220 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, clientX: 380, clientY: 220 }))
      field.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, clientX: 380, clientY: 220, detail: 1 }))
    })
    await mounted.settle()
    assert.notEqual(canvasOf(mounted.container).getAttribute('style'), cameraBefore, 'the press really panned: the camera moved')
    assert.equal(selectedId(mounted.container), inHand, 'a drag that ends on the ground does not let the card go')

    /* The wheel zooms around the pointer: the camera turns, and the card it was reading is still
     * the card in hand — a zoom is not the ground's press. */
    const cameraZoomed = canvasOf(mounted.container).getAttribute('style')
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.notEqual(canvasOf(mounted.container).getAttribute('style'), cameraZoomed, 'the wheel really zoomed: the camera moved')
    assert.equal(selectedId(mounted.container), inHand, 'a zoom leaves the card in hand')
    assert.equal(cardOf(mounted.container, inHand).classList.contains('is-focused'), true,
      'the card in hand keeps its focused frame through both gestures')
    assert.deepEqual(opened, [], 'neither gesture asks for a session')
  })
})

test('opening the selected card\'s inspector after a manual pan moves neither camera nor selection', { skip: bundleSkip }, async () => {
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: () => {},
    mode: 'map',
  }, async (mounted) => {
    const { container } = mounted
    const first = selectedId(container)
    const inHand = first === 'n1' ? 'n2' : 'n1'
    await press(mounted, cardOf(container, inHand), { x: 420, y: 90 })
    assert.equal(selectedId(container), inHand, 'the card in hand first')

    /* Stand the drawing on its overview first. There the field has room on every side, so the
     * hand's own travel below stays inside the pan bounds and never starts a rubber-band spring.
     * A spring belongs to the viewport's real clock, not to the inspector's answer. */
    const field = fieldOf(container)
    const canvas = canvasOf(container)
    await press(mounted, container.querySelector('#pane-nodes #map-zoom-fit'))
    assert.equal(selectedId(container), inHand, 'the overview keeps the card in hand')
    const cameraBefore = await stillCamera(mounted, canvas)

    /* Move the drawing by hand: the camera leaves its focus seat, while the selected card stays
     * in hand. */
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 140 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, clientX: 318, clientY: 154 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, clientX: 318, clientY: 154 }))
      field.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, clientX: 318, clientY: 154, detail: 1 }))
    })
    const cameraPanned = await stillCamera(mounted, canvas)
    assert.notEqual(cameraPanned, cameraBefore, 'the press really panned: the camera moved')
    assert.equal(selectedId(container), inHand, 'the manual pan keeps the card in hand')

    /* The selected card's own entry opens the inspector as a layer on this drawing, not as a
     * second focus answer: the hand-moved camera and its selection both stand exactly where they
     * were. Closing the panel sends the focus back to that entry and keeps the selection. */
    const quick = quickOf(container, inHand)
    assert.notEqual(quick, null, 'the selected card carries its quick entry')
    assert.equal(quick.classList.contains('is-shown'), true, 'the selected entry stands up')
    await press(mounted, quick)
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), inHand, 'the panel opens on the selected card')
    assert.equal(selectedId(container), inHand, 'opening the panel changes no selection')
    assert.equal(canvasOf(container).getAttribute('style'), cameraPanned, 'opening the panel moves no camera')
    await mounted.act(async () => {
      panelOf(container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(panelOf(container), null, 'Escape closes the panel')
    assert.equal(mounted.window.document.activeElement, quick, 'Escape hands the keyboard back to the entry')
    assert.equal(selectedId(container), inHand, 'closing the panel keeps the selection')
  })
})

test('a press held on a card closes its ring and takes that card\'s session; letting go early takes the session away with the ring', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n3' : 'n1'
    const card = cardOf(mounted.container, other)

    /* A hold that is let go of before its span: the ring comes off and the release is the lone press
     * it always was, so the card is selected and nothing else happens. */
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
    })
    assert.equal(card.classList.contains('is-held'), true, 'the held card wears its closing ring')
    assert.equal(mounted.container.querySelectorAll('#pane-nodes .superworker-mnode.is-held').length, 1,
      'one press, one ring: no other card is counted')
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true }))
      card.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    await mounted.settle()
    assert.equal(card.classList.contains('is-held'), false, 'letting go early takes the ring off')
    assert.equal(selectedId(mounted.container), other, 'the press is still a press: the card is selected')
    assert.deepEqual(opened, [], 'a press let go of early opens nothing')

    /* A hold run to its end: the session answers the ring closing, once. The span is the one the
     * sheet is handed, so the case reads it off the card rather than guessing a number — and it
     * waits on the answer itself, not on a sleep beside it. */
    const span = holdSpanOf(card)
    assert.ok(span > 0, `the card carries the hold's own span: ${card.getAttribute('style') ?? '(none)'}`)
    /* The timer is real clock time and the drawing it schedules is production work, so the wait runs
     * inside one act: the session landing and the ring coming off are the same commit. */
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
      await until(() => opened.length > 0, 'a held press took its card\'s session')
    })
    assert.equal(card.classList.contains('is-held'), false, 'the ring has run its turn')
    assert.deepEqual(opened, [SESSION_OF[other]],
      'the hold ran out and took that card\'s session')
    /* The release that follows the answered hold is its trail, not a second press: no other session,
     * and the click the engine synthesizes for it lands nowhere. */
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true }))
      card.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    await mounted.settle()
    assert.deepEqual(opened, [SESSION_OF[other]], 'a hold triggers once: the trail opens nothing further')
  })
})

test('a hold that drags off its card, is cancelled, or meets a second finger never opens the session', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const span = holdSpanOf(cardOf(mounted.container, first))
    assert.ok(span > 0, 'the card carries the hold\'s own span')
    /* Three cards, one per gesture: a leak names the session of exactly the card whose hold fired. */
    const [dragCard, cancelCard, pinchCard] = ['n1', 'n2', 'n3'].map((id) => cardOf(mounted.container, id))
    assert.ok(dragCard !== null && cancelCard !== null && pinchCard !== null, 'three cards to gesture on')

    /* The press wanders past the hold's own tolerance with the page: the ring is put down and the
     * span runs out to nothing. */
    await mounted.act(async () => {
      dragCard.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
      dragCard.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, clientX: 260, clientY: 80 }))
    })
    assert.equal(dragCard.classList.contains('is-held'), false, 'the wandering press is a drag: the ring is off')

    /* The engine cancels the pointer out from under the press: the same quiet end. */
    await mounted.act(async () => {
      cancelCard.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
    })
    assert.equal(cancelCard.classList.contains('is-held'), true, 'a fresh press counts again')
    await mounted.act(async () => {
      cancelCard.dispatchEvent(new mounted.window.MouseEvent('pointercancel', { bubbles: true }))
    })
    assert.equal(cancelCard.classList.contains('is-held'), false, 'a cancelled press puts the ring down')

    /* A second finger joins a hold on the touch road: the two fingers are a pinch, never a session. */
    const fingerAt = (id, x, y) => ({ identifier: id, clientX: x, clientY: y })
    await mounted.act(async () => {
      pinchCard.dispatchEvent(touchEvent(mounted, 'touchstart', [fingerAt(7, 40, 40)], [fingerAt(7, 40, 40)]))
    })
    assert.equal(pinchCard.classList.contains('is-held'), true, 'a touch resting on the card counts its hold too')
    await mounted.act(async () => {
      pinchCard.dispatchEvent(touchEvent(mounted, 'touchstart', [fingerAt(7, 40, 40), fingerAt(8, 120, 60)], [fingerAt(8, 120, 60)]))
    })
    assert.equal(pinchCard.classList.contains('is-held'), false, 'the joining finger is a pinch: the ring is off')
    /* One span, run out over all three gestures: a leak would name the card whose hold fired. */
    await acrossSpan(span + 150)
    assert.deepEqual(opened, [], 'a drag, a cancel and a second finger never open a session')
  })
})

test('a card this machine cannot reach grows no ring at all: the hold never promises a session', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const unreachable = first === 'n2' ? 'n3' : 'n2'
    const card = cardOf(mounted.container, unreachable)
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
    })
    await acrossSpan(holdSpanOf(card) + 150)
    assert.equal(card.classList.contains('is-held'), false, 'no session to take, no ring')
    assert.deepEqual(opened, [], 'and no session asked for either')
  })
})

test('the quick entry shows for a resting desk pointer or the keyboard, and one press selects and opens the panel', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n2' : 'n1'
    const card = cardOf(mounted.container, other)
    const quick = quickOf(mounted.container, other)
    assert.notEqual(quick, null, 'the card carries its quick entry beside it')
    assert.equal(card.contains(quick), false, 'the entry is the card\'s sibling, never a control inside its press')
    assert.equal(quick.classList.contains('is-shown'), false, 'at rest the entry stands down')

    await hover(mounted, card, 'touch')
    assert.equal(quick.classList.contains('is-shown'), false, 'a touch never shows the entry')
    await hover(mounted, card, 'mouse')

    /* One press on the entry: the card is selected and its configuration panel is open — no session
     * asked, and the entry is named for the card it serves. */
    await press(mounted, quick)
    assert.equal(selectedId(mounted.container), other, 'the entry selects its card')
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), other, 'the panel is open on that card')
    assert.deepEqual(opened, [], 'the entry is a way into the configuration, not into a session')
    assert.ok((quick.getAttribute('aria-label') ?? '').includes(card.querySelector('.superworker-mtitle')?.textContent ?? ''),
      'the entry is announced by the node it opens')

    /* The keyboard reaches the entry by way of the card: the travel stands it up the same way. */
    await keyboardTo(mounted, card)
    assert.equal(quick.classList.contains('is-shown'), true, 'the keyboard standing on the card stands the entry up too')
  })
})

test('the press on the entry carries the focus hand-over: the entry keeps its seat and one press opens the panel', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n2' : 'n1'
    const card = cardOf(mounted.container, other)
    const quick = quickOf(mounted.container, other)

    /* The tap that selects leaves the card holding the page's focus, the way the engine's own
     * mousedown does: the field reads a pointer's press, and the focus lands on the card. */
    await press(mounted, card, { x: 420, y: 90 })
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('mousedown', { bubbles: true }))
      card.dispatchEvent(new mounted.window.FocusEvent('focusin', { bubbles: true }))
    })
    await mounted.settle()

    /* The desk pointer rests on the card, then travels to the entry beside it. */
    await hover(mounted, card, 'mouse')
    assert.equal(quick.classList.contains('is-shown'), true, 'the entry stands under the resting pointer')

    /* The press itself hands the focus over — the engine moves it from the card onto the entry
     * between the press's own halves — and neither half may find the entry gone. */
    await mounted.act(async () => {
      quick.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
      card.dispatchEvent(new mounted.window.FocusEvent('focusout', { bubbles: true, relatedTarget: quick }))
      quick.dispatchEvent(new mounted.window.FocusEvent('focusin', { bubbles: true }))
      quick.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true }))
      quick.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, detail: 1 }))
    })
    await mounted.settle()
    assert.equal(quick.classList.contains('is-shown'), true, 'the focus hand-over never put the entry down')
    assert.equal(selectedId(mounted.container), other, 'the press left the card selected')
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), other, 'the panel opened on that card in one press')
    assert.deepEqual(opened, [], 'and asked for no session')
  })
})

test('with no card in hand the entry still stands for a hovered card and opens it straight away', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const a = first === 'n1' ? 'n2' : 'n1'
    const b = a === 'n1' ? 'n3' : 'n1'

    /* The ground takes the card the page opened with: nothing selected, and neither retired
     * corner overlay is there. */
    await press(mounted, fieldOf(mounted.container))
    assert.equal(selectedId(mounted.container), null, 'the ground let the card go')
    assertRetiredOverlaysGone(mounted.container)

    /* Hovering any card still stands its own entry up, and one press opens that card's panel —
     * taking the card in hand and aiming the panel at it in the same press. */
    await hover(mounted, cardOf(mounted.container, a), 'mouse')
    const quickA = quickOf(mounted.container, a)
    assert.equal(quickA.classList.contains('is-shown'), true, 'the entry stands for a card nobody holds')
    await press(mounted, quickA)
    assert.equal(selectedId(mounted.container), a, 'the entry took the card in hand')
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), a, 'the panel opened on it')

    /* Another card's entry moves the open panel over whole: selection and panel agree again. */
    await hover(mounted, cardOf(mounted.container, b), 'mouse')
    await press(mounted, quickOf(mounted.container, b))
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), b, 'another card\'s entry moves the panel over')
    assert.equal(selectedId(mounted.container), b, 'and the selection goes with it')
    assert.deepEqual(opened, [], 'no entry ever asks for a session')
  })
})

test('picking a model and effort through the inspector portal keeps the map node selected', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const { container, port } = mounted
    const writes = []
    const model = { value: null, layer: 'builtin', sources: {}, layers: ['node', 'cycle', 'project'] }
    port.readNodeConfig = async (_session, workspaceRoot) => ({
      workspaceRoot, ok: true, text: '', refusal: null, entries: { model: { ...model } },
      routes: [{ provider: 'demo', model: 'flash', name: 'Flash', efforts: ['low', 'high'], defaultEffort: 'low' }],
    })
    port.setNodeConfig = async (_session, _root, id, key, value) => {
      const route = JSON.parse(value)
      writes.push([id, key, route])
      Object.assign(model, { value: route, layer: 'node', sources: { dsh: 'node' } })
      return { ok: true, text: '' }
    }
    await hover(mounted, cardOf(container, 'n2'), 'mouse')
    await press(mounted, quickOf(container, 'n2'))
    const camera = canvasOf(container).getAttribute('style')
    const openRow = async (kind) => {
      const trigger = panelOf(container).querySelector('.superworker-mdlg-trigger')
      await press(mounted, trigger)
      const menu = mounted.window.document.getElementById(trigger.getAttribute('aria-controls'))
      assert.ok(!fieldOf(container).contains(menu), 'the popup is outside the map DOM')
      await press(mounted, menu.querySelector(`[data-kind="${kind}"] .superworker-mdlg-state`))
      assert.equal(selectedId(container), 'n2', 'opening the submenu keeps the map selection')
      assert.equal(panelOf(container)?.dataset.nodeId, 'n2')
      assert.equal(canvasOf(container).getAttribute('style'), camera, 'opening the submenu moves no camera')
      return menu
    }
    const models = await openRow('model')
    assert.ok(models.querySelector('input[role="combobox"]'))
    await press(mounted, models.querySelector('[title="demo/flash"]'))
    const levels = await openRow('effort')
    await press(mounted, levels.querySelector('[data-effort="high"]'))
    assert.deepEqual(writes, [
      ['n2', 'model', { dsh: 'demo/flash' }],
      ['n2', 'model', { dsh: { model: 'demo/flash', effort: 'high' } }],
    ])
    assert.equal(selectedId(container), 'n2')
    assert.equal(canvasOf(container).getAttribute('style'), camera, 'choosing a model and effort moves no camera')
    await press(mounted, fieldOf(container))
    assert.equal(selectedId(container), null)
    assert.equal(panelOf(container), null)
  })
})

test('the panel closes by × and by Escape and keeps the selection; a press on the ground lets both go', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n3' : 'n1'
    const card = cardOf(mounted.container, other)

    /* Opened from the selected card's quick entry, the panel closes by ×: the selection, the
     * focused frame and the camera all stay exactly where they were. */
    await press(mounted, card)
    assert.equal(selectedId(mounted.container), other, 'the card in hand first')
    await press(mounted, quickOf(mounted.container, other))
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), other, 'the quick entry opens the card in hand')
    assertRetiredOverlaysGone(mounted.container)
    const camera = canvasOf(mounted.container).getAttribute('style')
    await press(mounted, panelOf(mounted.container).querySelector('.superworker-inspector-close'))
    assert.equal(panelOf(mounted.container), null, '× closes the panel')
    assert.equal(selectedId(mounted.container), other, 'the selection stays with the panel away')
    assert.equal(selectedId(mounted.container), other, 'the focused frame stays with the card in hand')
    assert.equal(canvasOf(mounted.container).getAttribute('style'), camera, 'closing the panel moves no camera')

    /* Escape inside the panel closes it the same way. */
    await press(mounted, quickOf(mounted.container, other))
    await mounted.act(async () => {
      panelOf(mounted.container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(panelOf(mounted.container), null, 'Escape closes the panel too')
    assert.equal(selectedId(mounted.container), other, 'and the selection stays')

    /* Escape while an IME holds the composition goes to the IME: the panel stays. */
    await press(mounted, quickOf(mounted.container, other))
    await mounted.act(async () => {
      panelOf(mounted.container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }))
    })
    await mounted.settle()
    assert.notEqual(panelOf(mounted.container), null, 'a composing Escape never closes the panel')

    /* A press on the ground lets the panel, the entries and the selection all go at once. */
    await press(mounted, fieldOf(mounted.container))
    assert.equal(panelOf(mounted.container), null, 'the ground takes the panel with the card')
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-inspector-open'), null, 'and no fixed corner entry appears')
    assert.equal(selectedId(mounted.container), null, 'nothing stays selected')
    assertRetiredOverlaysGone(mounted.container)
  })
})

test('the panel is the switch it says: re-pressing the card in hand answers nothing, another card moves it over', { skip: bundleSkip }, async () => {
  const opened = []
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const first = selectedId(mounted.container)
    const a = first === 'n1' ? 'n2' : 'n1'
    const b = a === 'n1' ? 'n3' : 'n1'
    await press(mounted, cardOf(mounted.container, a))
    await press(mounted, quickOf(mounted.container, a))
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), a, 'the panel is open on the first card')

    /* The card the panel is already on answers nothing: no toggle, no close, no reopen. */
    await press(mounted, cardOf(mounted.container, a))
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), a, 'a press on the same card switches nothing')
    assert.deepEqual(opened, [], 'and asks for no session')

    /* Another card takes the panel over: the open panel stays open and moves to the card pressed. */
    await press(mounted, cardOf(mounted.container, b))
    assert.equal(panelOf(mounted.container)?.getAttribute('data-node-id'), b, 'a press on another card moves the open panel over')
    assert.equal(selectedId(mounted.container), b, 'and the selection goes with it')
  })
})

test('the lens list and the panel layer their Escapes: the transient folds first, the panel its own turn', { skip: bundleSkip }, async () => {
  await openBoardPane({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { opened.push(target) },
    mode: 'map',
  }, async (mounted) => {
    const opener = selectedId(mounted.container)
    await press(mounted, quickOf(mounted.container, opener))
    assert.notEqual(panelOf(mounted.container), null, 'the panel is open')

    /* The lens list stands beside the open panel — both are the field's own layers. */
    const pill = mounted.container.querySelector('#pane-nodes #map-lens')
    assert.notEqual(pill, null, 'the lens pill is on the field')
    await press(mounted, pill)
    assert.equal(pill.getAttribute('aria-expanded'), 'true', 'the lens list stands open beside the panel')

    /* An Escape that comes from the drawing under both (a card holds no way out of its own): the
     * list — the pick that stands open for a moment — folds first, and the panel keeps its seat. */
    const card = cardOf(mounted.container, selectedId(mounted.container))
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(pill.getAttribute('aria-expanded'), 'false', 'the list folded first')
    assert.notEqual(panelOf(mounted.container), null, 'the panel waited its turn')

    /* The panel's own Escape closes the panel, and the list it outlived stays folded. */
    await mounted.act(async () => {
      panelOf(mounted.container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(panelOf(mounted.container), null, 'then the panel folded on its own Escape')
    assert.equal(pill.getAttribute('aria-expanded'), 'false', 'and the list stayed folded')
  })
})

test('an open inspector survives zoom, a drag and a press on another card, staying on the selected node', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const { container, port } = mounted
    port.readNodeConfig = async (_session, workspaceRoot) => ({
      workspaceRoot, ok: true, text: '', refusal: null, entries: {}, routes: [],
    })
    const first = selectedId(container)
    const other = first === 'n1' ? 'n2' : 'n1'
    await press(mounted, cardOf(container, first))
    await press(mounted, quickOf(container, first))
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), first, 'the panel opened on the selected card')

    /* The zoom hands step the camera while the panel stands: neither the panel nor its subject moves. */
    const before = canvasOf(container).getAttribute('style')
    await press(mounted, container.querySelector('#pane-nodes #map-zoom-in'))
    assert.notEqual(canvasOf(container).getAttribute('style'), before, 'the zoom hand stepped the camera')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), first, 'zoom keeps the panel on its node')
    assert.equal(selectedId(container), first, 'zoom keeps the card selected')

    /* The wheel zooms around the pointer; the panel stays. */
    const wheeled = canvasOf(container).getAttribute('style')
    await mounted.act(async () => {
      fieldOf(container).dispatchEvent(new mounted.window.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120 }))
    })
    await mounted.settle()
    assert.notEqual(canvasOf(container).getAttribute('style'), wheeled, 'the wheel zoomed the drawing')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), first, 'a wheel while the panel stands never closes it')

    /* A drag on the ground pans the camera; the panel and the card in hand stay. */
    const panned = canvasOf(container).getAttribute('style')
    await mounted.act(async () => {
      const field = fieldOf(container)
      field.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, clientX: 300, clientY: 140 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, clientX: 360, clientY: 200 }))
      field.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, clientX: 360, clientY: 200 }))
      field.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true, clientX: 360, clientY: 200, detail: 1 }))
    })
    await mounted.settle()
    assert.notEqual(canvasOf(container).getAttribute('style'), panned, 'the drag truly panned the camera')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), first, 'a drag while the panel stands never closes or rewrites it')
    assert.equal(selectedId(container), first, 'a drag leaves the card in hand')

    /* Another card pressed on the map takes over the open panel; closing then hands the keyboard
     * back to that card's own entry, not the entry that opened the panel on the card before. */
    await press(mounted, cardOf(container, other), { x: 420, y: 90 })
    assert.equal(selectedId(container), other, 'the other card is selected on the map')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), other, 'the open panel followed the other card')
    await mounted.act(async () => {
      panelOf(container).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await mounted.settle()
    assert.equal(panelOf(container), null, 'Escape closed the panel')
    assert.equal(selectedId(container), other, 'closing keeps the card the reader moved to')
    assert.equal(mounted.window.document.activeElement, quickOf(container, other),
      'closing hands the keyboard to the selected card\'s own entry')
  })
})

test('the model layer\'s inherit choice and the row restore keep the map node, selection and camera', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const { container, port } = mounted
    const calls = []
    const model = {
      value: { dsh: { model: 'demo/flash', effort: 'low' } }, layer: 'node', sources: { dsh: 'node' },
      layers: ['node', 'cycle', 'project'],
    }
    port.readNodeConfig = async (_session, workspaceRoot) => ({
      workspaceRoot, ok: true, text: '', refusal: null, entries: { model: { ...model } },
      routes: [{ provider: 'demo', model: 'flash', name: 'Flash', providerName: 'Demo', efforts: ['low', 'high'], defaultEffort: 'low' }],
    })
    port.unsetNodeConfig = async (_session, _root, id, key, host) => {
      calls.push(['unset', id, key, host])
      return { ok: true, text: '' }
    }
    port.setNodeConfig = async (_session, _root, id, key, value) => {
      calls.push(['set', id, key, value])
      return { ok: true, text: '' }
    }
    await press(mounted, cardOf(container, 'n2'), { x: 420, y: 90 })
    await press(mounted, quickOf(container, 'n2'))
    const trigger = () => panelOf(container).querySelector('.superworker-cfgrow[data-key="model"] .superworker-mdlg-trigger')
    await press(mounted, trigger())
    const camera = canvasOf(container).getAttribute('style')
    const menu = mounted.window.document.getElementById(trigger().getAttribute('aria-controls'))
    await press(mounted, menu.querySelector('[data-kind="model"] .superworker-mdlg-state'))
    const rows = [...menu.querySelectorAll('[role="option"]')]
    assert.ok(rows.length >= 2, 'the model list stands with its inherit row and the catalogue')
    await press(mounted, rows[0])
    assert.deepEqual(calls.at(-1), ['unset', 'n2', 'model', 'dsh'],
      'the inherit row clears this host\'s node-layer entry')
    assert.equal(selectedId(container), 'n2', 'the inherit pick keeps the map selection')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), 'n2', 'the inherit pick keeps the panel on its node')
    assert.equal(canvasOf(container).getAttribute('style'), camera, 'the inherit pick moves no camera')

    /* The row\'s own restore press is the same road and keeps the same three readings. */
    const restore = panelOf(container).querySelector('[data-key="model"] .superworker-cfgreset')
    assert.notEqual(restore, null, 'a custom node row offers its restore press')
    await press(mounted, restore)
    assert.deepEqual(calls.at(-1), ['unset', 'n2', 'model', 'dsh'], 'the restore press clears the same node-layer entry')
    assert.equal(selectedId(container), 'n2', 'the restore press keeps the map selection')
    assert.equal(panelOf(container)?.getAttribute('data-node-id'), 'n2', 'the restore press keeps the panel on its node')
    assert.equal(canvasOf(container).getAttribute('style'), camera, 'the restore press moves no camera')
    assert.deepEqual(calls.filter((call) => call[0] === 'set'), [], 'nothing here rewrote a model binding')
  })
})
