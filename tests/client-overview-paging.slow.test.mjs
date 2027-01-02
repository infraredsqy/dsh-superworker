/* The overview's children page, over the built panel:
 * - two children to a page, the pager naming the range and the whole reading's total, with the
 *   first/last controls disabled where there is nowhere to go;
 * - a page belongs to one main conversation: switching the rail's step returns to the first page,
 *   and a shrinking children list clamps a page that no longer exists instead of drawing it empty;
 * - only the visible children are boxed, counted into rows and tied to the main window, and the
 *   cap of five windows is the total the pager names;
 * - the rail is the line's, not the children's: its buttons, highlight and fixed bar lengths stay
 *   put while children come and go;
 * - the narrow stage's scroll frame starts below the rail band, and its children keep the stacked
 *   inset. The hosts hand-over (`OverviewPane.hosts`) is the shell's to wire; its meta order is
 *   pinned by the pure test beside this file.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 *   SW_SLOW=1 node --test tests/client-overview-paging.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { stageAt } from './helpers/client-interact.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { NARROW_PAD_X, NARROW_SCENE_INSET, RAIL_TOP_BAND, STACK_CHILD_INDENT } from '../src/client/views/overview-geom.ts'

/** Two held steps of one line, each with its own conversation and launch note. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      nA: { title: 'alpha leg', mode: 'auto', status: 'todo', created_at: '2026-01-08T00:00:00.000Z', dependencies: [] },
      nB: { title: 'beta leg', mode: 'auto', status: 'todo', created_at: '2026-01-08T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      {
        id: 'c0',
        title: 'a line',
        created_at: '2026-01-08T00:00:00.000Z',
        updated_at: '2026-01-08T00:00:00.000Z',
        policies: {},
        holding: [
          { id: 'nA', since: '2026-01-08T00:00:00.000Z' },
          { id: 'nB', since: '2026-01-08T00:00:00.000Z' },
        ],
        path: [],
      },
    ],
  }),
  '.superworker/instructions.json': json({ instructions: [] }),
  '.superworker/issues/issues.json': json({ version: 1, issues: {} }),
  '.superworker/meta/sessions/nA.json': json({ run: [{ session: 'mA', at: '2026-01-08T00:00:00.000Z' }] }),
  '.superworker/meta/sessions/nB.json': json({ run: [{ session: 'mB', at: '2026-01-08T00:00:00.000Z' }] }),
  '.superworker/meta/launch/c0/nA/prompt.txt': 'go\n',
  '.superworker/meta/launch/c0/nA/started': '2026-01-08T00:00:00.000Z',
  '.superworker/meta/launch/c0/nB/prompt.txt': 'go\n',
  '.superworker/meta/launch/c0/nB/started': '2026-01-08T00:00:00.000Z',
})

/**
 * The session list: the two held steps' conversations, and the children the caller names under
 * each one. Ids keep the arrival order, so a capped reading drops the oldest children first.
 */
const snapshotOf = (alphaChildren, betaChildren = ['d1', 'd2', 'd3']) => {
  const kids = [
    ...alphaChildren.map((id) => ({ id, parent: 'mA' })),
    ...betaChildren.map((id) => ({ id, parent: 'mB' })),
  ]
  return {
    ids: ['mA', 'mB', ...kids.map((one) => one.id)],
    byId: {
      mA: { id: 'mA', running: true, displayTitle: 'the alpha conversation' },
      mB: { id: 'mB', running: true, displayTitle: 'the beta conversation' },
      ...Object.fromEntries(kids.map(({ id, parent }) => [
        id,
        { id, running: true, parentId: parent, displayTitle: `the ${id} child` },
      ])),
    },
  }
}

/** How many rows the child's own conversation puts in its feed. */
const ROW_COUNTS = { c1: 1, c2: 1, c3: 3, c4: 3, c5: 5, c6: 5, d1: 1, d2: 1, d3: 3 }

const read = (path, time) => ({ type: 'tool/call', time, data: { name: 'read', callId: `r${time}`, arguments: JSON.stringify({ file_path: path }) } })
const said = (text, time) => ({ type: 'assistant/message', time, data: { message: { content: [{ type: 'text', text }] } } })

/** A stand-in for DSH's sessions service: retaining opens the event window, `set` moves its tail. */
function fakeSessionsService() {
  const windows = new Map()
  const stateOf = (id) => {
    let state = windows.get(id)
    if (state === undefined) {
      state = { entries: [], listeners: new Set() }
      windows.set(id, state)
    }
    return state
  }
  return {
    windows,
    retain(id) {
      const state = stateOf(id)
      const source = {
        getSnapshot: () => ({ entries: state.entries, hasMore: false, revision: 0, change: { kind: 'replace', entries: state.entries } }),
        subscribe(listener) {
          state.listeners.add(listener)
          return () => state.listeners.delete(listener)
        },
      }
      return { sessionId: id, binding: { eventSource: source }, ready: Promise.resolve({}), release() {} }
    },
    set(id, events) {
      const state = stateOf(id)
      state.entries = events.map((event) => ({ type: 'event', event }))
      for (const listener of [...state.listeners]) listener()
    },
  }
}

/** All the conversations this file names, loaded with their rows before the panel mounts. */
function serviceWithRows() {
  const service = fakeSessionsService()
  service.set('mA', [said('working alpha', 100)])
  service.set('mB', [said('working beta', 100)])
  for (const [id, count] of Object.entries(ROW_COUNTS)) {
    service.set(id, Array.from({ length: count }, (_, i) => read(`${id}-${i}.ts`, 100 * (i + 1))))
  }
  return service
}

const childIds = (container) =>
  [...container.querySelectorAll('[data-window].is-child:not(.is-leave)')].map((one) => one.getAttribute('data-window'))
const windowOf = (container, id) => container.querySelector(`[data-window="${id}"]`)
const rowCountOf = (container, id) => windowOf(container, id)?.querySelectorAll('.superworker-orow').length ?? -1
const pagerDigits = (container) => {
  const label = container.querySelector('.superworker-ochildnav-label')
  return label === null ? null : (label.textContent.match(/\d+/g) ?? []).map(Number)
}
const pagerSteps = (container) => [...container.querySelectorAll('.superworker-ochildnav-step')]

const clickIn = async (mounted, element) => {
  assert.notEqual(element, null, 'the control to press is not on the page')
  await mounted.act(async () => {
    element.click()
  })
  await mounted.settle()
}

const mountedPage = async (mounted, width = 1024, height = 720) => {
  await stageAt(mounted, width, height)
  await mounted.settle()
}

test('children page two at a time, the pager names from-to and the reading total, and its ends disable', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  let snap = snapshotOf(['c1', 'c2', 'c3', 'c4', 'c5'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    await mountedPage(mounted)

    assert.deepEqual(childIds(container), ['c1', 'c2'], `the first page drew ${childIds(container).join(', ')}`)
    assert.deepEqual(pagerDigits(container), [1, 2, 5], 'the first page\'s pager does not name 1-2 of 5')
    let steps = pagerSteps(container)
    assert.equal(steps.length, 2, `the pager offers ${steps.length} step controls`)
    assert.equal(steps[0].disabled, true, 'the previous control was enabled on the first page')
    assert.equal(steps[1].disabled, false, 'the next control was disabled with pages ahead')

    await clickIn(mounted, steps[1])
    assert.deepEqual(childIds(container), ['c3', 'c4'], `the second page drew ${childIds(container).join(', ')}`)
    assert.deepEqual(pagerDigits(container), [3, 4, 5], 'the second page\'s pager does not name 3-4 of 5')
    steps = pagerSteps(container)
    assert.equal(steps[0].disabled, false, 'the previous control was disabled on a middle page')
    assert.equal(steps[1].disabled, false, 'the next control was disabled with a page ahead')

    await clickIn(mounted, steps[1])
    assert.deepEqual(childIds(container), ['c5'], `the last page drew ${childIds(container).join(', ')}`)
    assert.deepEqual(pagerDigits(container), [5, 5, 5], 'the last page\'s pager does not name 5 of 5')
    steps = pagerSteps(container)
    assert.equal(steps[0].disabled, false, 'the previous control was disabled on the last page')
    assert.equal(steps[1].disabled, true, 'the next control was enabled on the last page')

    await clickIn(mounted, steps[0])
    assert.deepEqual(childIds(container), ['c3', 'c4'], 'the previous control did not return to the middle page')
    assert.deepEqual(pagerDigits(container), [3, 4, 5], 'returning to the middle page lost its range')
  })
})

test('a page belongs to its own main step: switching the rail returns to the first page', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  let snap = snapshotOf(['c1', 'c2', 'c3', 'c4', 'c5'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    await mountedPage(mounted)

    await clickIn(mounted, pagerSteps(container)[1])
    assert.deepEqual(childIds(container), ['c3', 'c4'], 'the alpha page did not advance')

    const railOf = (title) => [...container.querySelectorAll('.superworker-orail button')].find((one) => one.getAttribute('title') === title)
    await clickIn(mounted, railOf('beta leg'))
    assert.ok(windowOf(container, 'mB')?.className.includes('is-main'), 'the rail did not move the stage to the beta step')
    assert.deepEqual(childIds(container), ['d1', 'd2'], 'the beta step opened on a page other than its first')
    assert.deepEqual(pagerDigits(container), [1, 2, 3], 'the beta step\'s first page does not name 1-2 of 3')

    await clickIn(mounted, pagerSteps(container)[1])
    assert.deepEqual(childIds(container), ['d3'], 'the beta step did not advance to its last page')

    await clickIn(mounted, railOf('alpha leg'))
    assert.ok(windowOf(container, 'mA')?.className.includes('is-main'), 'the rail did not move the stage back to the alpha step')
    assert.deepEqual(childIds(container), ['c1', 'c2'], 'returning to the alpha step did not return to its first page')
    assert.deepEqual(pagerDigits(container), [1, 2, 5], 'returning to the alpha step lost its first page\'s range')
  })
})

test('a shrinking children list clamps the page, and a list that fits one page draws no pager', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  let snap = snapshotOf(['c1', 'c2', 'c3', 'c4', 'c5'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    await mountedPage(mounted)

    await clickIn(mounted, pagerSteps(container)[1])
    await clickIn(mounted, pagerSteps(container)[1])
    assert.deepEqual(childIds(container), ['c5'], 'the alpha page did not reach its last child')

    /* Three children left: the third page no longer exists, so the page clamps onto the last one
     * that does — c3 stands alone rather than a blank stage. */
    snap = snapshotOf(['c1', 'c2', 'c3'])
    await mounted.rerender()
    assert.deepEqual(childIds(container), ['c3'], `the clamped page drew ${childIds(container).join(', ')}`)
    assert.deepEqual(pagerDigits(container), [3, 3, 3], 'the clamped page does not name 3 of 3')

    /* Two children fit one page: the pager stands down and both children stand. */
    snap = snapshotOf(['c1', 'c2'])
    await mounted.rerender()
    assert.deepEqual(childIds(container), ['c1', 'c2'], 'the single page lost its children')
    assert.equal(container.querySelector('.superworker-ochildnav'), null, 'two children still drew a pager')

    /* None left: no children and still no pager. */
    snap = snapshotOf([])
    await mounted.rerender()
    assert.deepEqual(childIds(container), [], 'a stage with no children kept a child window')
    assert.equal(container.querySelector('.superworker-ochildnav'), null, 'a stage with no children drew a pager')
  })
})

test('only the visible page is boxed, counted into rows and tied to the main window', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  const snap = snapshotOf(['c1', 'c2', 'c3', 'c4', 'c5'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    await mountedPage(mounted)

    /* Five children in the reading, two on the stage: the rest are neither boxed nor rowed nor tied. */
    assert.deepEqual(childIds(container), ['c1', 'c2'], `the first page drew ${childIds(container).join(', ')}`)
    assert.equal(rowCountOf(container, 'c1'), 1, 'c1 did not draw its own single row')
    assert.equal(rowCountOf(container, 'c2'), 1, 'c2 did not draw its own single row')
    assert.equal(container.querySelectorAll('.superworker-olinks g').length, 2, 'the first page drew a tie for a child off the page')
    const c1Height = parseFloat(windowOf(container, 'c1').style.height)
    const c2Height = parseFloat(windowOf(container, 'c2').style.height)
    assert.ok(c1Height > 0 && Number.isFinite(c1Height), 'the first page child has no boxed height')
    assert.equal(c1Height, c2Height, 'two children with the same row count were boxed to different heights')

    await clickIn(mounted, pagerSteps(container)[1])
    assert.deepEqual(childIds(container), ['c3', 'c4'], `the second page drew ${childIds(container).join(', ')}`)
    assert.equal(rowCountOf(container, 'c3'), 3, 'c3 did not draw the three rows of its own conversation')
    assert.equal(rowCountOf(container, 'c4'), 3, 'c4 did not draw the three rows of its own conversation')
    /* The page's own two children are the ones boxed for its rows; the old page's ties and boxes are
     * the fold's business (pinned by the leaving-pane case next door), never the new page's. */
    const c3Height = parseFloat(windowOf(container, 'c3').style.height)
    const c4Height = parseFloat(windowOf(container, 'c4').style.height)
    assert.ok(c3Height > 0, 'the second page child has no boxed height')
    assert.equal(c3Height, c4Height, 'two children with the same row count were boxed to different heights')
  })
})

test('the rail keeps its buttons, highlight and fixed bar lengths while children come and go', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  let snap = snapshotOf(['c1', 'c2'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    await mountedPage(mounted)

    const railNow = () => [...container.querySelectorAll('.superworker-orail button')].map((button) => ({
      title: button.getAttribute('title'),
      current: button.getAttribute('aria-current'),
      disabled: button.disabled,
      bar: parseFloat(button.querySelector('b')?.style.width ?? ''),
    }))
    const before = railNow()
    assert.equal(before.length, 2, `two legs drew ${before.length} rail buttons`)
    assert.equal(before[0].title, 'alpha leg', 'the first rail button is not the first step')
    assert.equal(before[0].current, 'true', 'the step being read is not the lit rail button')
    for (const one of before) {
      assert.ok(Number.isFinite(one.bar) && one.bar > 0, `rail button "${one.title}" has no fixed bar length`)
    }
    assert.equal(new Set(before.map((one) => one.bar)).size, 2, 'the lit and idle rail bars are the same length')
    assert.ok(before[0].bar > before[1].bar, 'the lit rail bar is not longer than the idle one')

    /* Two more children join the alpha conversation: the rail's line did not change, so nothing on
     * the rail may move or change length. */
    snap = snapshotOf(['c1', 'c2', 'c3', 'c4'])
    await mounted.rerender()
    assert.deepEqual(railNow(), before, 'the rail changed when children were added')

    /* Every child leaves: the children column stands empty and the rail is still the line's own. */
    snap = snapshotOf([])
    await mounted.rerender()
    assert.deepEqual(railNow(), before, 'the rail changed when the children left')
    assert.ok(container.querySelector('.superworker-orail')?.className.includes('superworker-orail'), 'the rail disappeared with the children')

    /* The route back also leaves the rail alone. */
    snap = snapshotOf(['c1', 'c2', 'c3', 'c4', 'c5'])
    await mounted.rerender()
    assert.deepEqual(railNow(), before, 'the rail changed when children returned')
  })
})

test('the narrow stage starts its scroll below the rail band and preserves the stacked inset', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  const snap = snapshotOf(['c1', 'c2', 'c3'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    const scroller = () => container.querySelector('.superworker-oscroll')
    const field = () => container.querySelector('.superworker-ofield')
    const rail = () => container.querySelector('.superworker-orail')

    await mountedPage(mounted, 1024, 720)
    assert.equal(scroller().style.top, '', 'the wide stage shifted its scroll frame down as if a rail stood over it')
    assert.equal(field().style.marginTop, '', 'the wide stage pulled its field up as if a rail stood over it')
    assert.ok(!rail().className.includes('is-top'), 'the wide stage put its rail in the top row')

    await stageAt(mounted, 480, 760)
    await mounted.settle()
    assert.ok(rail().className.includes('is-top'), 'the narrow stage left its rail in the side lane')
    assert.equal(scroller().style.top, `${RAIL_TOP_BAND}px`, 'the narrow scroll frame does not start below the rail band')
    assert.equal(field().style.marginTop, `-${RAIL_TOP_BAND}px`, 'the narrow field is not shifted up by exactly the band it sits under')
    assert.ok(parseFloat(field().style.height) >= 760 - RAIL_TOP_BAND, `the narrow field is ${field().style.height}, shorter than the ${760 - RAIL_TOP_BAND}px left below the band`)
    const main = windowOf(container, 'mA')
    const kid = windowOf(container, 'c1')
    assert.ok(parseFloat(main.style.top) >= RAIL_TOP_BAND, 'the narrow main window stands inside the rail band')
    assert.equal(parseFloat(main.style.width), 480 - NARROW_PAD_X * 2 - NARROW_SCENE_INSET * 2, 'the narrow main window is not the stage less its insets')
    assert.equal(parseFloat(kid.style.width), parseFloat(main.style.width) - STACK_CHILD_INDENT, 'the narrow child is not the main window less the inset')
    assert.equal(parseFloat(kid.style.left), parseFloat(main.style.left) + STACK_CHILD_INDENT, 'the narrow child is not indented from the main window')
    assert.ok(parseFloat(kid.style.top) > parseFloat(main.style.top) + parseFloat(main.style.height), 'the narrow child did not stand below the main window')

    /* Back to the stacked width: the rail returns to the side lane and the scroll frame to the top. */
    await stageAt(mounted, 760, 760)
    await mounted.settle()
    assert.ok(!rail().className.includes('is-top'), 'the stacked stage kept the rail in the top row')
    assert.equal(scroller().style.top, '', 'the stacked stage kept its scroll frame shifted down')
    assert.equal(field().style.marginTop, '', 'the stacked stage kept its field pulled up')
  })
})

test('the pager total stops at the five-window cap even when the session list names more children', { skip: bundleSkip }, async () => {
  const service = serviceWithRows()
  const snap = snapshotOf(['c1', 'c2', 'c3', 'c4', 'c5', 'c6'])
  await withMountedPanel({
    record: record(),
    sessionsService: service,
    sessionId: 'mA',
    useSessions: (select) => select(snap),
  }, async (mounted) => {
    const { container } = mounted
    await mountedPage(mounted)

    assert.deepEqual(pagerDigits(container), [1, 2, 5], 'six named children did not page against the cap of five')
    const seen = []
    for (;;) {
      const here = childIds(container)
      assert.ok(here.length >= 1 && here.length <= 2, `a page drew ${here.length} children`)
      seen.push(...here)
      const next = pagerSteps(container)?.[1]
      assert.notEqual(next, undefined, 'the pager disappeared before the cap\'s pages ran out')
      if (next.disabled) break
      await clickIn(mounted, next)
      assert.ok(seen.length <= 5, 'the pager walked more children than the cap holds')
    }
    assert.equal(pagerDigits(container)?.[2], 5, 'the last page\'s total is not the cap of five')
    assert.equal(seen.length, 5, `the pages walked ${seen.length} children instead of the cap of five`)
    assert.equal(new Set(seen).size, 5, 'the pages drew the same child twice')
    assert.deepEqual(childIds(container).length, 1, 'five children over pages of two did not end with one child')
  })
})
