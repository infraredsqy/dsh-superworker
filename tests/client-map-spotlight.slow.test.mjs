/* The map's line legend and the band's quick items, on the built panel: the unclaimed cell wears the
 * dashed frame's class, and pointing at a line in the numbered legend — or reaching a tagged card
 * itself by keyboard — holds the spotlight on exactly that line's cells and wires, leaving when the
 * pointer or the focus does. The spotlight is the same ink the scope reads (`emphasisOf`), so what
 * is pinned here is which cards wear it and when it leaves, never the paint itself. The copy is read
 * off the locale table where a word is needed at all.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-map-spotlight.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, openBoardPane } from './helpers/client-shell.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { zh } from '../src/client/locales/zh.ts'

/**
 * One line (`c1`) coloring two cells in, one line (`c2`) holding three — no cell colored in by the
 * holding line, so `heldBy` is the whole of its membership — one unclaimed cell still to do, one
 * unclaimed cell delivered. The record lists a held cell first, so the triage's head is `c2`'s own
 * and the resting ink is that line's head and its first follower: what the spotlight adds or takes
 * away is readable against it.
 */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      heldTodo: { title: 'held first', mode: 'auto', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] },
      heldNext: { title: 'held next', mode: 'auto', status: 'todo', created_at: '2026-01-02T00:00:00.000Z', dependencies: ['heldTodo'] },
      heldFar: { title: 'held far', mode: 'auto', status: 'todo', created_at: '2026-01-03T00:00:00.000Z', dependencies: ['heldNext'] },
      ownedTodo: { title: 'owned', mode: 'auto', status: 'todo', created_at: '2026-01-04T00:00:00.000Z', dependencies: [] },
      partner: { title: 'same line', mode: 'auto', status: 'todo', created_at: '2026-01-05T00:00:00.000Z', dependencies: ['ownedTodo'], inserted_by: 'review' },
      freeTodo: { title: 'adrift', mode: 'auto', status: 'todo', created_at: '2026-01-06T00:00:00.000Z', dependencies: ['ownedTodo'] },
      doneFree: { title: 'adrift but delivered', mode: 'auto', status: 'completed', created_at: '2026-01-07T00:00:00.000Z', completed_at: '2026-01-08T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c1', title: 'line one', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: ['ownedTodo', 'partner'], holding: [], path: [] },
      { id: 'c2', title: 'line two', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-06T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: [], holding: [
        { id: 'heldTodo', since: '2026-01-06T00:00:00.000Z' },
        { id: 'heldNext', since: '2026-01-06T00:00:00.000Z' },
        { id: 'heldFar', since: '2026-01-06T00:00:00.000Z' },
      ], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({
    instructions: [{ id: 'i1', text: 'a sentence', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-01T00:00:00.000Z' }],
  }),
  '.superworker/issues/issues.json': json({ issues: {} }),
})

/** The ids of the cards wearing the ink, sorted. */
const litIds = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode.is-lit[data-id]')]
  .map((card) => card.getAttribute('data-id')).sort()

/** The lit wires, as the pairs of ends the drawing names. */
const litWires = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mwire.is-lit')]
  .map((wire) => `${wire.getAttribute('data-from')}→${wire.getAttribute('data-to')}`).sort()

/** One row of the numbered multi-line legend, by its place in the drawing. */
const legendOf = (container, index) => container.querySelectorAll('#pane-nodes .superworker-mcycles .superworker-mcycle')[index] ?? null

/** The line numbers a card prints as its owners. */
const cycleRefsOf = (container, id) => [...container.querySelectorAll(`#pane-nodes .superworker-mnode[data-id="${id}"] .superworker-mcyc b`)]
  .map((number) => number.textContent)

/** Point at an element the way a reader's pointer arrives, and let the redraw land. */
const hover = async (mounted, element) => {
  await mounted.act(async () => {
    const event = new mounted.window.MouseEvent('pointerover', { bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: 'mouse' })
    element.dispatchEvent(event)
  })
  await mounted.settle()
}

/** Take the pointer off again. */
const unhover = async (mounted, element) => {
  await mounted.act(async () => {
    const event = new mounted.window.MouseEvent('pointerout', { bubbles: true })
    Object.defineProperty(event, 'pointerType', { value: 'mouse' })
    element.dispatchEvent(event)
  })
  await mounted.settle()
}

/** The map's field, the region a travel key inside the drawing passes through. */
const fieldOf = (mounted) => mounted.container.querySelector('#pane-nodes .superworker-field')

/** Reach an element by keyboard, and leave it, the way focus actually travels: the travel key
 * passes the map first (from wherever focus was), then the focus lands. */
const keyboard = async (mounted, element, kind) => {
  await mounted.act(async () => {
    if (kind === 'focusin') fieldOf(mounted).dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    element.dispatchEvent(new mounted.window.FocusEvent(kind, { bubbles: true }))
  })
  await mounted.settle()
}

test('an unclaimed, undelivered cell wears the adrift class — and nothing else does', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const wears = (id) => mounted.container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`).classList.contains('is-unassigned')
    assert.ok(wears('freeTodo'), 'no line colors it in, none holds it, not delivered: the frame says adrift')
    assert.ok(!wears('ownedTodo') && !wears('partner'), 'a line colors these in')
    assert.ok(!wears('heldTodo'), 'a line holds this one — the tag on its card names the holder, so it is not adrift')
    /* The recent lens stands on the day's work: a delivered cell no line owns is history, and it
     * waits for the all view rather than taking a card of the page's own. */
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="doneFree"]'), null,
      'a delivered adrift cell is not on the recent page at all')
  })
})

test('pointing at a line in the legend holds the spotlight on that line; leaving, blurring, and the source tag leave the page alone', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'],
      'at rest the ink is the head and its first follower')

    const legend = legendOf(mounted.container, 0)
    assert.notEqual(legend, null, 'two lines on the page draw the numbered legend')
    await hover(mounted, legend)
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'],
      'the line the legend names takes the ink; the holding line\'s cells step back')
    assert.deepEqual(litWires(mounted.container), ['ownedTodo→partner'],
      'only the wire whose both ends belong to the line stays in ink')

    await unhover(mounted, legend)
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'the pointer leaves, the resting reading returns')

    const taggedCard = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="ownedTodo"]')
    assert.equal(legend.getAttribute('type'), 'button',
      'the legend row is a real button: a tab stop of its own, unlike the retired owner tag')
    await keyboard(mounted, taggedCard, 'focusin')
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'], 'the keyboard reaches the card, and its line takes the ink')
    await keyboard(mounted, taggedCard, 'focusout')
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'the focus leaves, the spotlight goes with it')

    const sourceTag = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="partner"]')
      .querySelector('.superworker-msource')
    assert.notEqual(sourceTag, null, 'the laid cell wears a source tag beside its line numbers')
    await hover(mounted, sourceTag)
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'a source tag is a reading, not a pointing hand')
    await unhover(mounted, sourceTag)
  })
})

test('a pointer\'s press is not the keyboard\'s travel: a click focus holds no spotlight, and the press hands the pointing back', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const taggedCard = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="ownedTodo"]')
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'at rest the ink is the head and its first follower')

    /* The focus a pointer's press lands arrives as the press does: the button takes the pointer
     * down, then the focus lands. The press is the pointer's own claim on that focus, so it holds
     * no spotlight — the page keeps its own reading instead of locking into a line's. */
    await mounted.act(async () => {
      taggedCard.dispatchEvent(new mounted.window.MouseEvent('mousedown', { bubbles: true }))
      taggedCard.dispatchEvent(new mounted.window.FocusEvent('focusin', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'],
      'a press\'s focus is the pointer\'s, not the keyboard\'s travel: the resting ink stays')

    /* The keyboard's own travel still holds the line in ink, and leaving the focus takes it off. */
    await keyboard(mounted, taggedCard, 'focusin')
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'], 'the keyboard reaches the card, and its line takes the ink')
    await keyboard(mounted, taggedCard, 'focusout')
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'the focus leaves, the spotlight goes with it')

    /* A press answers with the pressed card's own reading even while a pointing hand is out: the
     * pointer rests on the tag, the line holds the ink — then the press takes the pointing back,
     * and the card and the future it leads read, not the line alone. */
    await hover(mounted, legendOf(mounted.container, 0))
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'], 'the pointer rests on the legend, and the line holds the ink')
    /* The press is the whole gesture: the button takes the pointer down, then the click lands. */
    await mounted.act(async () => {
      taggedCard.dispatchEvent(new mounted.window.MouseEvent('mousedown', { bubbles: true }))
      taggedCard.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(litIds(mounted.container), ['freeTodo', 'ownedTodo', 'partner'],
      'the press takes the pointing back: the pressed card and its followers stand in ink')
  })
})

test('a shared card prints one number per line, an unclaimed card says unassigned, and the legend lists the lines in order', { skip: bundleSkip }, async () => {
  await openBoardPane({ record: record(), mode: 'map' }, async (mounted) => {
    const legend = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mcycles .superworker-mcycle')]
    assert.deepEqual(legend.map((row) => row.querySelector('.superworker-mcyc b')?.textContent), ['1', '2'],
      'the legend numbers the lines in the drawing\'s own order')
    assert.deepEqual(legend.map((row) => row.querySelector('.superworker-mcycle-name')?.textContent), ['line one', 'line two'])
    assert.deepEqual(legend.map((row) => row.getAttribute('aria-pressed')), ['false', 'false'])
    assert.deepEqual(cycleRefsOf(mounted.container, 'ownedTodo'), ['1'])
    assert.deepEqual(cycleRefsOf(mounted.container, 'heldTodo'), ['2'])
    assert.deepEqual(cycleRefsOf(mounted.container, 'freeTodo'), [], 'a cell no line owns prints no line number')
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="freeTodo"] .superworker-munowned')?.textContent, zh['map.cycle.unassigned'],
      'the unclaimed cell says so in the same slot the numbers take')
  })
})
