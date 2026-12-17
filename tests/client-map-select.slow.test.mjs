/* The map's press grammar, on the built panel: one press selects a card, a press on the card already
 * selected answers nothing, a press on the ground lets the card go, and the way into a session is a
 * double press or a held press.
 *
 * What is pinned here is which card the page is reading and when a session is asked for — never the
 * paint of either. The pair and the hold are both read off real clocks, so this file carries the
 * `.slow` suffix: `npm test` holds it out of the fast lane and `SW_SLOW=1 npm test` runs it.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 *   SW_SLOW=1 node --test tests/client-map-select.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { press } from './helpers/client-interact.mjs'
import { until } from './helpers/wait.mjs'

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

/** Open the node page on its map with a gateway that records every session it is sent to. */
async function boardMap(openSessions = []) {
  const mounted = await mountBuiltPanel({
    record: record(),
    useSessions: sessionsOf(['s-one', 's-two', 's-three']),
    openSession: (target) => { openSessions.push(target) },
  })
  const control = await mounted.openView('pane-nodes')
  assert.notEqual(control, undefined, 'the board pane did not open')
  assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'the board opens on the map')
  return mounted
}

const cards = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
const cardOf = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`)
/** The card the page is reading: the one whose frame carries the press's outline. */
const selectedId = (container) => cards(container).find((card) => card.classList.contains('is-focused'))?.getAttribute('data-id') ?? null
const readoutTitle = (container) => container.querySelector('#pane-nodes .superworker-readout .superworker-readout-title')?.textContent ?? null
const fieldOf = (container) => container.querySelector('#pane-nodes .superworker-field')

test('one press selects a card and names it in the readout; a press on the selected card answers nothing', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await boardMap(opened)
  try {
    const first = selectedId(mounted.container)
    assert.notEqual(first, null, 'the pane opens on a card: the triage puts one in the reader\'s hand')
    const card = cardOf(mounted.container, first)
    assert.equal(readoutTitle(mounted.container), card.querySelector('.superworker-mtitle')?.textContent,
      'the readout carries the selected card\'s own title')
    const canvas = mounted.container.querySelector('#pane-nodes .superworker-canvas')
    const camera = canvas.getAttribute('style')

    /* The card already in hand, with no pair behind the press: it is already the answer, so neither
     * the selection nor the camera moves, and no session is asked for. */
    await press(mounted, card, { x: 120, y: 90 })
    assert.equal(selectedId(mounted.container), first, 'the selected card stays selected')
    assert.equal(canvas.getAttribute('style'), camera, 'a press on the selected card moves no camera')
    assert.deepEqual(opened, [], 'a press on the selected card opens no session')

    /* A different card, at a different point on the page: the press is its own, so it takes the
     * selection, the readout follows it, and no session is asked for. The two points are the pair's
     * own tell — two presses on one point within the window would be a double press instead. */
    const second = first === 'n1' ? 'n2' : 'n1'
    await press(mounted, cardOf(mounted.container, second), { x: 420, y: 90 })
    assert.equal(selectedId(mounted.container), second, 'the press takes the selection')
    assert.equal(cardOf(mounted.container, first).classList.contains('is-focused'), false, 'the card before it lets go')
    assert.equal(readoutTitle(mounted.container), cardOf(mounted.container, second).querySelector('.superworker-mtitle')?.textContent,
      'the readout names the card now selected')
    assert.deepEqual(opened, [], 'selecting a card is not opening its session')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the keyboard has no pair and no hold, so one activation on the card in hand goes to its session', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await boardMap(opened)
  try {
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

    /* The second goes to it: the keyboard has no pair to give, and asking twice is the whole way in. */
    await activate(cardOf(mounted.container, other))
    assert.deepEqual(opened, [`s-${other === 'n1' ? 'one' : other === 'n2' ? 'two' : 'three'}`],
      'the card already in hand answers the keyboard with its session')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a press on the ground lets the card go: nothing stays selected, and the camera is not moved', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await boardMap(opened)
  try {
    const before = selectedId(mounted.container)
    assert.notEqual(before, null, 'a card is in hand to let go of')
    const canvas = mounted.container.querySelector('#pane-nodes .superworker-canvas')
    const camera = canvas.getAttribute('style')
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-readout').hasAttribute('hidden'), false,
      'the readout stands while a card is in hand')

    await press(mounted, fieldOf(mounted.container))
    assert.equal(selectedId(mounted.container), null, 'the ground holds no card, so nothing is selected')
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-readout').hasAttribute('hidden'), true,
      'no card in hand, no readout')
    assert.equal(canvas.getAttribute('style'), camera, 'letting go of a card is not asking for the overview: the camera stood still')
    assert.deepEqual(opened, [], 'a press on the ground opens no session')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a double press on a card goes to its session, whether or not the page was already reading it', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await boardMap(opened)
  try {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n2' : 'n1'
    const card = cardOf(mounted.container, other)
    await press(mounted, card)
    await press(mounted, card)
    assert.equal(selectedId(mounted.container), other, 'the pair leaves the card it pressed in hand')
    assert.deepEqual(opened, [`s-${other === 'n1' ? 'one' : other === 'n2' ? 'two' : 'three'}`],
      'the pair goes to that card\'s session, and to nothing else')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the pair counts where the press landed, even after the camera moved the card away', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await boardMap(opened)
  try {
    const first = selectedId(mounted.container)
    const other = first === 'n1' ? 'n2' : 'n1'
    const card = cardOf(mounted.container, other)
    const at = { x: 300, y: 140 }
    /* The first half selects the card and re-aims the camera: in the page, the card no longer stands
     * where the pointer does. The second half is where a double press really lands. */
    await press(mounted, card, at)
    assert.equal(selectedId(mounted.container), other, 'the first half selected the card')
    await press(mounted, fieldOf(mounted.container), at)
    assert.equal(selectedId(mounted.container), other, 'the second half leaves the card in hand')
    assert.deepEqual(opened, [`s-${other === 'n1' ? 'one' : other === 'n2' ? 'two' : 'three'}`],
      'the press that lands where the card used to stand is still the pair')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a press held on a card closes its ring and takes that card\'s session; letting go early takes the session away with the ring', { skip: bundleSkip }, async () => {
  const opened = []
  const mounted = await boardMap(opened)
  try {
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

    /* A hold run to its end: the session answers the ring closing. The span is the one the sheet is
     * handed, so the case reads it off the card rather than guessing a number — and it waits on the
     * answer itself, not on a sleep beside it. */
    const span = Number(/--map-hold:\s*([\d.]+)ms/.exec(card.getAttribute('style') ?? '')?.[1] ?? 0)
    assert.ok(span > 0, `the card carries the hold's own span: ${card.getAttribute('style') ?? '(none)'}`)
    /* The timer is real clock time and the drawing it schedules is production work, so the wait runs
     * inside one act: the session landing and the ring coming off are the same commit. */
    await mounted.act(async () => {
      card.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true }))
      await until(() => opened.length > 0, 'a held press took its card\'s session')
    })
    assert.equal(card.classList.contains('is-held'), false, 'the ring has run its turn')
    assert.deepEqual(opened, [`s-${other === 'n1' ? 'one' : other === 'n2' ? 'two' : 'three'}`],
      'the hold ran out and took that card\'s session')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
