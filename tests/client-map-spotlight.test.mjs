/* The map's line tags and the band's quick items, on the built panel: the unclaimed cell wears the
 * dashed frame's class, and pointing at a line — resting on a card's line tag, reaching a tagged
 * card itself by keyboard, or a running line's quick item — holds the spotlight on exactly that
 * line's cells and wires, leaving when the pointer or the focus does. The spotlight is the same ink
 * the scope reads (`emphasisOf`), so what is pinned here is which cards wear it and when it leaves,
 * never the paint itself. The copy is read off the locale table where a word is needed at all.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 *   node --test tests/client-map-spotlight.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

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

/** Open the node page on its map. */
async function boardMap(record) {
  const mounted = await mountBuiltPanel({ record })
  const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
  assert.notEqual(tab, undefined, 'the board tab is not in the tab strip')
  await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  assert.equal(mounted.container.querySelector('#node-mode-map').getAttribute('aria-pressed'), 'true', 'the board opens on the map')
  return mounted
}

/** The ids of the cards wearing the ink, sorted. */
const litIds = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mnode.is-lit[data-id]')]
  .map((card) => card.getAttribute('data-id')).sort()

/** The lit wires, as the pairs of ends the drawing names. */
const litWires = (container) => [...container.querySelectorAll('#pane-nodes .superworker-mwire.is-lit')]
  .map((wire) => `${wire.getAttribute('data-from')}→${wire.getAttribute('data-to')}`).sort()

/** A card's line tag — the one the drawing prints for the cell's owners. */
const ownersTag = (container, id) => container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"] .superworker-mtag`)

/** Point at an element the way a reader's pointer arrives, and let the redraw land. */
const hover = async (mounted, element) => {
  await mounted.act(async () => { element.dispatchEvent(new mounted.window.MouseEvent('mouseover', { bubbles: true })) })
  await mounted.settle()
}

/** Take the pointer off again. */
const unhover = async (mounted, element) => {
  await mounted.act(async () => { element.dispatchEvent(new mounted.window.MouseEvent('mouseout', { bubbles: true })) })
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
  const mounted = await boardMap(record())
  try {
    const wears = (id) => mounted.container.querySelector(`#pane-nodes .superworker-mnode[data-id="${id}"]`).classList.contains('is-unassigned')
    assert.ok(wears('freeTodo'), 'no line colors it in, none holds it, not delivered: the frame says adrift')
    assert.ok(!wears('doneFree'), 'delivered: the record placed it, whatever its ownership')
    assert.ok(!wears('ownedTodo') && !wears('partner'), 'a line colors these in')
    assert.ok(!wears('heldTodo'), 'a line holds this one — the tag on its card names the holder, so it is not adrift')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('pointing at a card\'s line tag holds the spotlight on that line; leaving, blurring, and the source tag leave the page alone', { skip: bundleSkip }, async () => {
  const mounted = await boardMap(record())
  try {
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'],
      'at rest the ink is the head and its first follower')

    await hover(mounted, ownersTag(mounted.container, 'ownedTodo'))
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'],
      'the line the tag names takes the ink; the holding line\'s cells step back')
    assert.deepEqual(litWires(mounted.container), ['ownedTodo→partner'],
      'only the wire whose both ends belong to the line stays in ink')

    await unhover(mounted, ownersTag(mounted.container, 'ownedTodo'))
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'the pointer leaves, the resting reading returns')

    const taggedCard = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="ownedTodo"]')
    assert.equal(ownersTag(mounted.container, 'ownedTodo').hasAttribute('tabindex'), false,
      'the tag is where the pointer rests, not a tab stop of its own — the card is the tab stop')
    await keyboard(mounted, taggedCard, 'focusin')
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'], 'the keyboard reaches the card, and its line takes the ink')
    await keyboard(mounted, taggedCard, 'focusout')
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'the focus leaves, the spotlight goes with it')

    const sourceTag = mounted.container.querySelector('#pane-nodes .superworker-mnode[data-id="partner"]')
      .querySelectorAll('.superworker-mtag')[1]
    assert.notEqual(sourceTag, undefined, 'the laid cell wears a source tag beside its line tag')
    await hover(mounted, sourceTag)
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'], 'a source tag is a reading, not a pointing hand')
    await unhover(mounted, sourceTag)
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a pointer\'s press is not the keyboard\'s travel: a click focus holds no spotlight, and the press hands the pointing back', { skip: bundleSkip }, async () => {
  const mounted = await boardMap(record())
  try {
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
    await hover(mounted, ownersTag(mounted.container, 'ownedTodo'))
    assert.deepEqual(litIds(mounted.container), ['ownedTodo', 'partner'], 'the pointer rests on the tag, and the line holds the ink')
    /* The press is the whole gesture: the button takes the pointer down, then the click lands. */
    await mounted.act(async () => {
      taggedCard.dispatchEvent(new mounted.window.MouseEvent('mousedown', { bubbles: true }))
      taggedCard.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(litIds(mounted.container), ['freeTodo', 'ownedTodo', 'partner'],
      'the press takes the pointing back: the pressed card and its followers stand in ink')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a running line stands as a band quick item: pointing at it lights the whole line, pressing reads it as the scope', { skip: bundleSkip }, async () => {
  const mounted = await boardMap(record())
  try {
    const group = mounted.container.querySelector('#pane-nodes .superworker-band .superworker-running')
    assert.notEqual(group, null, 'a line is holding work, so the quick items stand')
    const items = [...group.querySelectorAll('button[data-cycle]')]
    assert.deepEqual(items.map((one) => one.getAttribute('data-cycle')), ['c2'],
      'one item per running line; the idle line takes none')

    await hover(mounted, items[0])
    assert.deepEqual(litIds(mounted.container), ['heldFar', 'heldNext', 'heldTodo'],
      'the whole held line lights — the follower two steps down too, which the resting ink did not carry')
    assert.equal(litWires(mounted.container).length, 2, 'both wires of the line run through lit ends')

    await mounted.act(async () => { items[0].dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    assert.equal(mounted.container.querySelector('#node-scope').value, 'c2', 'the press is the scope control\'s own answer')
    const drawn = [...mounted.container.querySelectorAll('#pane-nodes .superworker-mnode[data-id]')]
      .map((card) => card.getAttribute('data-id')).sort()
    assert.deepEqual(drawn, ['heldFar', 'heldNext', 'heldTodo'], 'the page reads that line: only its cells are drawn')

    await unhover(mounted, items[0])
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the quick items are the global map\'s hand: the list and a picked line take none', { skip: bundleSkip }, async () => {
  const mounted = await boardMap(record())
  try {
    const group = () => mounted.container.querySelector('#pane-nodes .superworker-band .superworker-running')
    assert.notEqual(group(), null, 'the global map is the drawing in front, and a line holds work: the quick items stand')

    await mounted.act(async () => {
      mounted.container.querySelector('#node-mode-detail').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
    })
    await mounted.settle()
    assert.equal(group(), null, 'the list is in front: the pointing hand is not on the page')

    await mounted.act(async () => {
      mounted.container.querySelector('#node-mode-map').dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true }))
    })
    await mounted.settle()
    assert.notEqual(group(), null, 'the map is back in front, and the hand with it')

    const item = group()?.querySelector('button[data-cycle="c2"]')
    assert.notEqual(item, undefined, 'the running line\'s own quick item')
    await mounted.act(async () => { item.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    assert.equal(mounted.container.querySelector('#node-scope').value, 'c2', 'the press reads the line as the scope')
    assert.equal(group(), null, 'the page now reads that line: no shortcut to it beside the control that says it')

    /* The press took the pointing with it: back on the whole workspace the resting ink is the
     * head and its follower again, not the line a gone hand pointed at. */
    const select = mounted.container.querySelector('#node-scope')
    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(select, '')
      select.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
    })
    await mounted.settle()
    assert.deepEqual(litIds(mounted.container), ['heldNext', 'heldTodo'],
      'back on the global map the resting ink is the resting reading, not a line held by a gone hand')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('no line holding work: no quick items stand', { skip: bundleSkip }, async () => {
  const quiet = () => ({
    ...record(),
    '.superworker/state.json': json({
      cycles: [
        { id: 'c1', title: 'line one', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-05T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: ['ownedTodo', 'partner'], holding: [], path: [] },
        { id: 'c2', title: 'line two', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-06T00:00:00.000Z', policies: { issue_pool_weight_limit: 8 }, nodes: [], holding: [], path: [] },
      ],
    }),
  })
  const mounted = await boardMap(quiet())
  try {
    assert.equal(mounted.container.querySelector('#pane-nodes .superworker-band .superworker-running'), null,
      'nothing is holding work, so there is nothing to shortcut — no empty group')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
