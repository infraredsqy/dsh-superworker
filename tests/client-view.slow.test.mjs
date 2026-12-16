/* The view the panel shows: which tab is on, and who is allowed to move it.
 *
 * The view is the screen's own state, remembered per browser tab in `sessionStorage`; no settings
 * round trip can move it back. The first two cases read that memory back across mounts.
 *
 * The third is the row's own arrangement: the row opens on the three anchors and the rest waits
 * under the menu; pinning one puts it in the row, and a fresh mount reads that back too. The entry
 * sequence that holds a settings page in front of its write is the first case's technique.
 *
 * The fourth is that arrangement's one-way road, which is the same road as the view's and the reason
 * a burst of pins does not snap back: three pins issued before any write lands, then the echoes
 * answered one at a time, each still carrying the arrangement from before it. The row must read as
 * the reader left it after every one of them. The last two cases are the menu's keyboard exit: the
 * items it draws are the only stops under the trigger, so the closes that remove them hand focus
 * back rather than leave it on a node that is gone.
 *
 * Needs `lib/client.js`; run `npm run bundle:client` first, or this file skips itself with the reason.
 *
 * Whole-file slow: every case mounts the whole built panel (jsdom + the 693KB bundle), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-view.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'
import { flush } from './helpers/wait.mjs'
import { zh } from '../src/client/locales/zh.ts'
import { VIEW_MEMORY_KEY } from '../src/client/seams/view-memory.ts'

/** The word the locale table gives a key, so the copy is never pinned twice. */
const word = (key) => zh[key]

/** Seed one browser-tab view memory (the mount helper takes raw sessionStorage entries). */
const viewSeed = (values) => ({ [VIEW_MEMORY_KEY]: JSON.stringify(values) })

/** A record with a cell and its line: enough for the panes to draw, so the tab row is on the page. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: {
        title: 'a cell',
        mode: 'manual',
        status: 'todo',
        created_at: '2026-01-01T00:00:00.000Z',
        dependencies: [],
      },
    },
  }),
  '.superworker/state.json': json({ cycles: [] }),
})

/**
 * Answer the queued writes inside an act, then let the continuations they started run: the panel's
 * `write` resolves in a microtask, and a refused write queues its retry in another one. `flush` is
 * the shared settle (the loop turns over), not a timed wait.
 */
async function land(act, form, count) {
  await act(async () => {
    assert.ok(form.land(count) > 0, 'there is a write to answer')
    await flush()
  })
}

/** Which pane's tab says it is the shown one. */
const shown = (container) => container.querySelector('.superworker-tab[aria-selected="true"]')?.getAttribute('aria-controls')

const tabOf = (container, pane) => {
  const found = container.querySelector(`.superworker-tab[aria-controls="${pane}"]`)
  assert.notEqual(found, null, `the ${pane} tab is not in the row`)
  return found
}

test('view picks stay on the screen and land in the browser tab, never in the settings document', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, act, container } = mounted

  const press = async (pane) => {
    await act(async () => { tabOf(container, pane).dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  }

  /* Nothing is remembered yet: the panel comes up on the factory landing. */
  assert.equal(shown(container), 'pane-overview', 'with nothing recorded the panel lands on the overview')

  await press('pane-nodes')
  assert.equal(shown(container), 'pane-nodes', 'pressing the board tab shows the board')
  assert.deepEqual(JSON.parse(window.sessionStorage.getItem(VIEW_MEMORY_KEY)).lastTab, 'nodes',
    'the tab remembers the picked view')

  await press('pane-overview')
  assert.equal(shown(container), 'pane-overview', 'pressing the overview tab shows the overview')
  assert.equal(JSON.parse(window.sessionStorage.getItem(VIEW_MEMORY_KEY)).lastTab, 'overview',
    'the second pick replaces only that remembered field')
  assert.equal(form.writes.length, 0, 'view picks issue no settings write')
  assert.equal('lastTab' in form.document(), false, 'and no view field reaches the settings document')

  await mounted.unmount()
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('the view memory still works across mounts, and a tab with no storage always starts from defaults', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  const first = await mountBuiltPanel({ record: record(), settingsForm: form })
  await first.act(async () => {
    tabOf(first.container, 'pane-nodes').dispatchEvent(new first.window.MouseEvent('click', { bubbles: true }))
  })
  const remembered = first.window.sessionStorage.getItem(VIEW_MEMORY_KEY)
  assert.equal(JSON.parse(remembered).lastTab, 'nodes', 'the pick landed in the tab memory before unmount')
  await first.unmount()

  const second = await mountBuiltPanel({
    record: record(),
    settingsForm: form,
    sessionStorageSeed: { [VIEW_MEMORY_KEY]: remembered },
  })
  assert.equal(shown(second.container), 'pane-nodes', 'a fresh mount lands on the view the reader left')
  await second.unmount()
  assert.deepEqual(second.consoleErrors, [], 'there is an error in the console')

  const noMemory = await mountBuiltPanel({
    record: record(),
    settingsForm: form,
    sessionStorageSeed: { [VIEW_MEMORY_KEY]: remembered },
    sessionStorage: false,
  })
  assert.equal(shown(noMemory.container), 'pane-overview', 'storage unavailable means no memory at all')
  await noMemory.unmount()
  assert.deepEqual(noMemory.consoleErrors, [], 'there is an error in the console')
})

test('the settings document\'s old view fields are ignored, and an unavailable remembered view falls back to the overview', { skip: bundleSkip }, async () => {
  const old = fakeSettingsForm({
    guideSeen: true,
    guideVersions: { core: 2 },
    lastTab: 'nodes',
    nodeMode: 'detail',
    overviewMode: 'brief',
    mapLens: 'all',
    showArchived: true,
    showClosedSparks: true,
    configWidth: 1200,
  }, { writeLog: true })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: old })
  try {
    assert.equal(shown(mounted.container), 'pane-overview', 'old settings view fields do not seed the view')
    assert.equal(mounted.window.sessionStorage.getItem(VIEW_MEMORY_KEY), null, 'and nothing is written into tab memory by them')
    assert.equal(old.writes.length, 0, 'and the panel writes none of them back')
  } finally {
    await mounted.unmount()
  }

  const disabled = fakeSettingsForm({
    guideSeen: true,
    guideVersions: { core: 2 },
    disabledPlugins: ['issue'],
  }, { writeLog: true })
  const falling = await mountBuiltPanel({
    record: record(),
    settingsForm: disabled,
    sessionStorageSeed: viewSeed({ lastTab: 'issue' }),
  })
  try {
    assert.equal(shown(falling.container), 'pane-overview', 'a remembered view whose plugin is disabled falls back to the overview')
    assert.equal(JSON.parse(falling.window.sessionStorage.getItem(VIEW_MEMORY_KEY)).lastTab, 'overview',
      'and the fallback is written into the tab memory so the unavailable id cannot resurface')
    assert.equal(disabled.writes.length, 0, 'the fallback never writes the settings document')
  } finally {
    await falling.unmount()
  }
})

test('the remembered board drawing seeds the board', { skip: bundleSkip }, async () => {
  const board = await mountBuiltPanel({
    record: record(),
    sessionStorageSeed: viewSeed({ lastTab: 'nodes', nodeMode: 'milestones' }),
  })
  try {
    assert.equal(shown(board.container), 'pane-nodes', 'the remembered board is in front')
    assert.equal(board.container.querySelector('#node-mode-milestones')?.getAttribute('aria-pressed'), 'true',
      'the remembered board drawing is the one pressed')
  } finally {
    await board.unmount()
  }
})

/* A drag, synthesised the way jsdom allows: there is no `DragEvent` and no `DataTransfer` there, so a
 * plain bubbling event of the right type carries a stubbed carrier. What the case judges is the
 * behaviour — the view moved to the side the pointer was over, and the arrangement was remembered —
 * never the carrier itself. */
const dragEvent = (window, type, { clientX = 0 } = {}) => {
  const event = new window.Event(type, { bubbles: true })
  Object.defineProperty(event, 'clientX', { value: clientX, configurable: true })
  Object.defineProperty(event, 'dataTransfer', {
    value: { setData: () => undefined, dropEffect: '', effectAllowed: '' },
    configurable: true,
  })
  return event
}

/** Give one element a box to measure, since jsdom reports every element as 0×0 at the origin. */
const box = (element, left, width) => {
  element.getBoundingClientRect = () => ({
    left, right: left + width, top: 0, bottom: 20, width, height: 20, x: left, y: 0, toJSON: () => ({}),
  })
}

test('a dragged stop lands on the side the pointer was over, and the row remembers it', { skip: bundleSkip }, async () => {
  /* A document that answers each write as it arrives: this case judges where a drag lands and what
   * the document then holds, not the refusal/retry road a burst of writes takes (`client-prefs`
   * measures that one). */
  const form = fakeSettingsForm({}, { writeLog: true })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, act, container } = mounted
  const row = () => [...container.querySelectorAll('.superworker-tabwrap')].map((one) => one.getAttribute('data-view'))
  const wrapOf = (id) => {
    const found = container.querySelector(`.superworker-tabwrap[data-view="${id}"]`)
    assert.notEqual(found, null, `the ${id} stop is not in the row`)
    return found
  }

  /* The row opens on the anchors, in the document's own order. */
  assert.deepEqual(row(), ['overview', 'nodes', 'issue'])

  /* Carry the last stop to the front: over the left half of the first one. The line follows the
   * half the pointer is in, and the drop lands on that side — the same side the reader saw. */
  box(wrapOf('overview'), 100, 60)
  await act(async () => { wrapOf('issue').dispatchEvent(dragEvent(window, 'dragstart')) })
  await act(async () => { wrapOf('overview').dispatchEvent(dragEvent(window, 'dragover', { clientX: 110 })) })
  assert.equal(wrapOf('overview').classList.contains('is-drop-before'), true, 'the insertion line stands on the half the pointer is in')
  await act(async () => { wrapOf('overview').dispatchEvent(dragEvent(window, 'drop', { clientX: 110 })) })
  assert.deepEqual(row(), ['issue', 'overview', 'nodes'], 'the dropped stop lands before its target')

  /* The other half puts it after: the same gesture, the other side of the same word. */
  box(wrapOf('nodes'), 300, 60)
  await act(async () => { wrapOf('issue').dispatchEvent(dragEvent(window, 'dragstart')) })
  await act(async () => { wrapOf('nodes').dispatchEvent(dragEvent(window, 'dragover', { clientX: 350 })) })
  await act(async () => { wrapOf('nodes').dispatchEvent(dragEvent(window, 'drop', { clientX: 350 })) })
  assert.deepEqual(row(), ['overview', 'nodes', 'issue'], 'the dropped stop lands after its target')

  await mounted.settle()
  assert.deepEqual(form.document().pinnedTabs, ['overview', 'nodes', 'issue'],
    'every reorder was written back, the last one last')
  assert.deepEqual(
    form.writes.map((write) => write.ops[0].value),
    [['issue', 'overview', 'nodes'], ['overview', 'nodes', 'issue']],
    'each drag went out as its own write, carrying the whole row',
  )
  await mounted.unmount()
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('the settings door stands at the header\'s right end, lights while its page is shown, and a second press comes back', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { deferred: true })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, act, container } = mounted
  const gear = () => container.querySelector('#superworker-settings-door')
  assert.notEqual(gear(), null, 'the settings door is drawn')
  assert.equal(gear().getAttribute('aria-controls'), 'pane-config')
  /* It takes no place in the row: the door is not a stop a reader drags or pins. */
  assert.equal(mounted.tabs().some((tab) => tab.getAttribute('aria-controls') === 'pane-config'), false,
    'the settings page is not a word in the row')

  const shown = () => [...container.querySelectorAll('.superworker-pane')].find((one) => one.hidden !== true)?.getAttribute('id')
  assert.equal(shown(), 'pane-overview', 'the panel opens on the overview')

  await act(async () => { gear().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.equal(shown(), 'pane-config', 'the door opens the settings page')
  assert.equal(gear().getAttribute('aria-pressed'), 'true', 'and says it is the page standing')

  /* A second press hands the reader back the view they came from — not the factory landing. */
  await act(async () => { gear().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.equal(shown(), 'pane-overview', 'a second press comes back to where the reader was')
  assert.equal(gear().getAttribute('aria-pressed'), 'false', 'and the door is dark again')

  /* From another view the door still remembers the one it was pressed from. */
  await act(async () => { container.querySelector('.superworker-tab[aria-controls="pane-issue"]').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  await act(async () => { gear().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.equal(shown(), 'pane-config', 'the door opens from wherever the reader is')
  await act(async () => { gear().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.equal(shown(), 'pane-issue', 'and hands back that view')

  assert.equal(form.queued(), 0, 'opening and closing the settings page writes no settings preference')
  await mounted.unmount()
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('every auxiliary view pinned: the trigger folds away, and the row holds them all', { skip: bundleSkip }, async () => {
  /* A document that already pinned everything: nothing waits under the menu, so the trigger that
   * only exists to open it is not drawn. The law is "draw nothing that is not there" — a trigger
   * standing over an empty menu would be furniture. */
  const form = fakeSettingsForm({ pinnedTabs: ['overview', 'nodes', 'issue', 'notes', 'spark'] })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  try {
    assert.deepEqual(
      mounted.tabs().map((tab) => tab.getAttribute('aria-controls')),
      ['pane-overview', 'pane-nodes', 'pane-issue', 'pane-notes', 'pane-spark'],
      'the row holds every view the document pinned, in its order',
    )
    assert.equal(mounted.container.querySelector('.superworker-more-trigger'), null,
      'with nothing waiting, the trigger is not drawn')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a pinned view folds back out of the row, and the fold is remembered', { skip: bundleSkip }, async () => {
  /* The fold control beside a row view is the second half of spec requirement 3: pinning is measured
   * above, and this is the way back. What is judged is the move, not the glyph: the view leaves the
   * row, joins the menu, and a fresh mount reads the same arrangement off the document. */
  const form = fakeSettingsForm({ pinnedTabs: ['overview', 'nodes', 'issue', 'notes'] }, { deferred: true })
  const first = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { act, container } = first

  assert.deepEqual(
    first.tabs().map((tab) => tab.getAttribute('aria-controls')),
    ['pane-overview', 'pane-nodes', 'pane-issue', 'pane-notes'],
    'the document\'s fourth view stands in the row',
  )
  const stop = container.querySelector('.superworker-tabwrap[data-view="notes"]')
  const fold = stop.querySelector('.superworker-tab-unpin')
  assert.notEqual(fold, null, 'a view the reader may fold away carries the mark that folds it')
  /* The anchors carry no fold mark: they are the three the row cannot lose, and a cross beside them
   * would claim otherwise. */
  assert.equal(container.querySelector('.superworker-tabwrap[data-view="overview"] .superworker-tab-unpin'), null,
    'an anchor carries no fold mark')

  await act(async () => { fold.dispatchEvent(new first.window.MouseEvent('click', { bubbles: true })) })
  await land(act, form)

  assert.deepEqual(
    first.tabs().map((tab) => tab.getAttribute('aria-controls')),
    ['pane-overview', 'pane-nodes', 'pane-issue'],
    'the folded view leaves the row',
  )
  const menuItem = container.querySelector('.superworker-more-item[data-view="notes"]')
  assert.equal(menuItem, null, 'the menu has not been opened, so nothing under it is drawn')
  assert.deepEqual(form.document().pinnedTabs, ['overview', 'nodes', 'issue'],
    'the fold was written to the settings document')
  await first.unmount()

  /* A fresh mount reads the same arrangement: the fold is the reader's, not this screen's. And the
   * folded view really waits under the menu rather than being lost. */
  const second = await mountBuiltPanel({ record: record(), settingsForm: form })
  try {
    assert.deepEqual(
      second.tabs().map((tab) => tab.getAttribute('aria-controls')),
      ['pane-overview', 'pane-nodes', 'pane-issue'],
      'a fresh mount reads the folded row back',
    )
    await second.act(async () => {
      second.container.querySelector('.superworker-more-trigger').dispatchEvent(new second.window.MouseEvent('click', { bubbles: true }))
    })
    assert.notEqual(second.container.querySelector('.superworker-more-item[data-view="notes"]'), null,
      'the folded view waits under the menu, one press away')
  } finally {
    await second.unmount()
  }
  assert.deepEqual(second.consoleErrors, [], 'there is an error in the console')
})

test('folding the last waiting view away and one back does not leave a menu open nobody opened', { skip: bundleSkip }, async () => {
  /* The trigger is drawn only while something waits, and the menu is the trigger's own state: pin
   * every waiting view while the menu is open and the trigger unmounts carrying that state. The
   * fact judged here is the state after the round trip: the trigger is back, dark, and nothing
   * hangs under it. */
  const form = fakeSettingsForm({})
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, act, container } = mounted
  const press = async (element) => {
    await act(async () => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  }
  const trigger = () => container.querySelector('.superworker-more-trigger')
  const menu = () => container.querySelector('.superworker-more-menu')

  await press(trigger())
  assert.notEqual(menu(), null, 'the press opens the menu')

  for (const id of ['notes', 'spark']) {
    const item = container.querySelector(`.superworker-more-item[data-view="${id}"]`)
    await press(item.querySelector('.superworker-more-pin'))
    await mounted.settle()
  }
  assert.equal(trigger(), null, 'with every view pinned the trigger is not drawn')

  /* Fold one back out of the row: the trigger returns, and it must return shut. */
  await press(container.querySelector('.superworker-tabwrap[data-view="notes"] .superworker-tab-unpin'))
  await mounted.settle()

  assert.notEqual(trigger(), null, 'the fold brings the trigger back')
  assert.equal(trigger().getAttribute('aria-expanded'), 'false', 'the trigger comes back closed')
  assert.equal(menu(), null, 'no menu is drawn without a press')
  assert.deepEqual(
    [...container.querySelectorAll('.superworker-more-item')].map((one) => one.getAttribute('data-view')),
    [],
    'and the closed menu draws no item',
  )

  await mounted.unmount()
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('the tab role belongs to the row of tabs, and the menu door stands outside it', { skip: bundleSkip }, async () => {
  /* A tablist's tabs are its own children. The wrappers carry drag and the insertion line, so they
   * are presentational; the overflow trigger (the `tabs.more` copy) is a door rather than a stop
   * in the row, so it stands beside the strip instead of inside it. The fact judged is the
   * ownership, not the layout. */
  const form = fakeSettingsForm({ pinnedTabs: ['overview', 'nodes', 'issue', 'spark'] })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  try {
    const strip = mounted.container.querySelector('[role="tablist"]')
    assert.notEqual(strip, null, 'the row carries one tablist')
    const owned = [...strip.querySelectorAll('[role="tab"]')]
    assert.deepEqual(
      owned.map((tab) => tab.getAttribute('aria-controls')),
      ['pane-overview', 'pane-nodes', 'pane-issue', 'pane-spark'],
      'the row\'s tabs are the tablist\'s own',
    )
    /* Direct children, not merely descendants: a wrapper that kept its own role would put the tabs
     * one level down and leave the tablist owning nothing. */
    for (const tab of owned) {
      assert.equal(tab.parentElement.getAttribute('role'), 'presentation',
        'the tab\'s wrapper is presentational, so the tab is what the tablist owns')
    }
    const trigger = mounted.container.querySelector('.superworker-more-trigger')
    assert.notEqual(trigger, null, 'a view still waits under the menu')
    assert.equal(strip.contains(trigger), false, 'the menu door is not one of the row\'s tabs')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a view the reader is on that waits under the menu speaks through the trigger', { skip: bundleSkip }, async () => {
  /* The document remembers the spark view as the last one left, and the spark view is not pinned:
   * the row still has to answer "where am I", so the trigger wears that view's own word and the
   * row's active mark rather than saying the overflow tab's word (`tabs.more`) over a page nobody
   * can name. */
  const mounted = await mountBuiltPanel({
    record: record(),
    settingsForm: fakeSettingsForm({}),
    sessionStorageSeed: viewSeed({ lastTab: 'spark' }),
  })
  try {
    const trigger = mounted.container.querySelector('.superworker-more-trigger')
    assert.notEqual(trigger, null, 'the trigger stands: the row is not holding every view')
    assert.equal(trigger.hasAttribute('data-current'), true, 'the trigger says the shown view waits here')
    /* And it says that view's word rather than the menu's own: a trigger reading the overflow
     * tab's word (`tabs.more`) while showing the spark page would tell the reader nothing about
     * where they are. The word it must print is the one the pane underneath is labelled with, read
     * off the panel rather than spelled here. */
    const sparkPane = mounted.container.querySelector('#pane-spark')
    assert.equal(sparkPane.hidden, false, 'the spark view is the one standing')
    assert.equal(trigger.querySelector('.superworker-more-word').textContent, sparkPane.getAttribute('aria-label'),
      'the trigger prints the shown view\'s own word')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('every view is represented once, and every pane names a thing that exists', { skip: bundleSkip }, async () => {
  /* A view's `tab-<id>` element is whichever surface represents it this moment — the row, or an item
   * under the menu. The silent break is a view represented twice: two elements claiming one id
   * leaves `aria-controls` and the pane's own label pointing at whichever the browser found first.
   * Read off the drawn page, both with the menu closed and open, because the open menu is when both
   * surfaces are on the page at once. */
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, act, container } = mounted
  const repeats = () => {
    const counts = new Map()
    for (const element of container.querySelectorAll('[id]')) {
      const id = element.getAttribute('id')
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    return [...counts].filter(([, count]) => count > 1).map(([id]) => id)
  }

  try {
    assert.deepEqual(repeats(), [], 'the row owns one element per view')
    await act(async () => {
      container.querySelector('.superworker-more-trigger').dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })
    assert.notEqual(container.querySelector('.superworker-more-menu'), null, 'the menu stands for this reading')
    assert.deepEqual(repeats(), [], 'the open menu puts no second copy of a view on the page')

    /* Every pane is labelled with a word — never with a reference to an element that may not be
     * drawn — and every `aria-controls` names a pane that is really there. */
    for (const pane of container.querySelectorAll('.superworker-pane')) {
      const label = pane.getAttribute('aria-label')
      assert.ok((label ?? '').length > 0, `${pane.getAttribute('id')} carries no label`)
    }
    const dangling = [...container.querySelectorAll('[aria-controls]')]
      .map((one) => one.getAttribute('aria-controls'))
      .filter((id) => container.querySelector(`#${id}`) === null)
    assert.deepEqual(dangling, [], 'no control points at an element that is not on the page')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('the row opens on its three anchors and the menu holds the rest; a pinned view joins the row and is remembered', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { deferred: true })
  const first = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { act, container } = first

  /* The row opens on the working set: the three anchors, in the settings document's own order, and
   * no fourth word. The delivered past is a between-tasks page, so it waits under the trigger. */
  assert.deepEqual(
    first.tabs().map((tab) => tab.getAttribute('aria-controls')),
    ['pane-overview', 'pane-nodes', 'pane-issue'],
    'the row opens on the working set and nothing else',
  )
  const trigger = container.querySelector('.superworker-more-trigger')
  assert.notEqual(trigger, null, 'the views the row is not holding wait under one trigger')

  /* Pinning is the reader's own move: open the menu, press the mark beside one view. The row takes
   * the view at its end, and the pin is written back to the settings document. */
  await act(async () => { trigger.dispatchEvent(new first.window.MouseEvent('click', { bubbles: true })) })
  const item = container.querySelector('.superworker-more-item[data-view="notes"]')
  assert.notEqual(item, null, 'the notes view waits in the menu')
  await act(async () => {
    item.querySelector('.superworker-more-pin').dispatchEvent(new first.window.MouseEvent('click', { bubbles: true }))
  })
  await land(act, form)

  assert.deepEqual(
    first.tabs().map((tab) => tab.getAttribute('aria-controls')),
    ['pane-overview', 'pane-nodes', 'pane-issue', 'pane-notes'],
    'the pinned view joins the row at its end',
  )
  assert.deepEqual(form.document().pinnedTabs, ['overview', 'nodes', 'issue', 'notes'],
    'the arrangement was written to the settings document')

  /* And it is a stop like any other: pressing it shows its pane. */
  await act(async () => { tabOf(container, 'pane-notes').dispatchEvent(new first.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(shown(container), 'pane-notes', 'pressing the pinned tab shows its pane')
  const remembered = first.window.sessionStorage.getItem(VIEW_MEMORY_KEY)
  assert.equal(JSON.parse(remembered).lastTab, 'notes', 'the pick landed in the browser tab')
  await first.unmount()

  /* A fresh mount lands where the reader left, and the pinned view is still in the row. */
  const second = await mountBuiltPanel({
    record: record(),
    settingsForm: form,
    sessionStorageSeed: { [VIEW_MEMORY_KEY]: remembered },
  })
  assert.equal(shown(second.container), 'pane-notes', 'a fresh mount lands on the view the reader left')
  assert.deepEqual(
    second.tabs().map((tab) => tab.getAttribute('aria-controls')),
    ['pane-overview', 'pane-nodes', 'pane-issue', 'pane-notes'],
    'the arrangement a reader made survives the read-back',
  )
  await second.unmount()
  assert.deepEqual(second.consoleErrors, [], 'there is an error in the console')
})

test('a burst of pins is not snapped back by the echoes of its own writes', { skip: bundleSkip }, async () => {
  /* The row's arrangement takes the same one-way road as the view: the settings document
   * seeds it until the reader changes something, and is a sink from then on. The reader makes several
   * changes in a row here — pin one view after another, before any write has landed — and each write
   * is answered by a document read-back that still carries the arrangement from **before** it. A
   * two-way mirror adopts those, and the row snaps back under the reader's hand mid-gesture, one
   * arrival at a time; a sink does not, so the row reads as the reader left it after every echo.
   *
   * The echoes are answered one at a time on purpose: the point is what each separate arrival does,
   * not what the last one leaves behind. And the assertion is cumulative — after every echo the row
   * must be the six the reader pressed, not merely "not shorter than before". */
  const form = fakeSettingsForm({}, { deferred: true })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, act, container } = mounted
  const row = () => [...container.querySelectorAll('.superworker-tabwrap')].map((one) => one.getAttribute('data-view'))
  const press = async (element) => {
    assert.notEqual(element, null, 'the control this press needs is on the page')
    await act(async () => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  }
  const pinOf = (id) => container.querySelector(`.superworker-more-item[data-view="${id}"] .superworker-more-pin`)

  assert.deepEqual(row(), ['overview', 'nodes', 'issue'], 'the row opens on its three anchors')
  await press(container.querySelector('.superworker-more-trigger'))

  /* Two pins, in a burst: nothing is answered until the first `land` below. */
  for (const id of ['notes', 'spark']) await press(pinOf(id))
  const wanted = ['overview', 'nodes', 'issue', 'notes', 'spark']
  assert.deepEqual(row(), wanted, 'the row takes each pinned view as it is pressed')
  assert.equal(form.queued(), 2, 'two writes are in flight and none has landed')

  /* Answer them in issue order. Each echo pushes a document still carrying the arrangement from
   * before that write — exactly what the panel's own earlier echo looks like when it lands. */
  await land(act, form, 1)
  assert.deepEqual(row(), wanted, 'the first echo, still carrying one pin, does not shorten the row')
  /* The second write was fenced on the revision the first moved: it is refused, and the retry
   * lands after it. Drain the rest the same way, judging the row after each arrival. */
  let rounds = 0
  while (form.queued() > 0 && rounds < 8) {
    await land(act, form)
    rounds += 1
    assert.deepEqual(row(), wanted, `the row still reads as the reader left it after drain ${rounds}`)
  }
  assert.ok(rounds > 0, 'the refused write and its retry were answered, so the drain really ran')
  assert.deepEqual(form.document().pinnedTabs, wanted, 'and the document ended up carrying every pin')
  assert.deepEqual(row(), wanted, 'the row reads as the reader left it once every echo has landed')

  await mounted.unmount()
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('the menu hands focus back to its trigger on Escape, so a keyboard reader is not left on nothing', { skip: bundleSkip }, async () => {
  /* The menu's items are the only stops under the trigger, and the fold removes them. Escape closes
   * the menu from inside it, so without a hand-back the reader's focus dies with the item it was on:
   * the next Tab starts from the top of the document, and "where in the row am I" has no answer. The
   * fact judged is where focus stands after the fold. */
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, act, container } = mounted
  const trigger = () => container.querySelector('.superworker-more-trigger')

  try {
    await act(async () => { trigger().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const menu = container.querySelector('.superworker-more-menu')
    assert.notEqual(menu, null, 'the press opens the menu')

    /* Stand on an item the way a keyboard reader would, then press Escape there. */
    const item = menu.querySelector('.superworker-more-pick')
    item.focus()
    assert.equal(window.document.activeElement, item, 'the item under the menu holds focus')
    await act(async () => {
      window.document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })

    assert.equal(container.querySelector('.superworker-more-menu'), null, 'Escape folds the menu')
    assert.equal(trigger().getAttribute('aria-expanded'), 'false', 'and the trigger says it is shut')
    assert.equal(window.document.activeElement, trigger(), 'and focus is back on the door it was opened from')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('pressing an item folds the menu with focus handed back to the trigger, not left on a removed node', { skip: bundleSkip }, async () => {
  /* The other keyboard exit: the reader stands on an item and presses it. The press picks the view
   * and folds the menu, so the control it was made on is gone — focus must land somewhere that still
   * exists, and the door they came in by is that place. */
  const mounted = await mountBuiltPanel({ record: record() })
  const { window, act, container } = mounted
  const trigger = () => container.querySelector('.superworker-more-trigger')

  try {
    await act(async () => { trigger().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const pick = container.querySelector('.superworker-more-menu .superworker-more-pick')
    pick.focus()
    await act(async () => {
      window.document.activeElement.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
    })

    assert.equal(container.querySelector('.superworker-more-menu'), null, 'the press folds the menu')
    assert.equal(pick.isConnected, false, 'the control the press was made on is off the page')
    assert.equal(window.document.activeElement, trigger(), 'so focus stands on the trigger, which is still there')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('first-run Quick Start tour opens once, walks to its last screen, and starts from there', { skip: bundleSkip }, async () => {
  /* The seat carries the workspace list the real deployment hands the panel: this session sits in
   * one workspace, so the tour's Start has a root to name (a seat with no list stands Start down —
   * that road is the tour-preset file's). */
  const workspaceSnapshot = {
    items: [{ workspaceId: 'w-render-check', path: 'C:\\workspace-for-the-render-check', title: 'the render-check workspace', sessionIds: ['render-check-session'] }],
  }
  const consulted = []
  const mounted = await mountBuiltPanel({
    record: record(),
    guideSeen: false,
    onConsult: (call) => { consulted.push(call); return { ok: true, session: 's-guide' } },
    workspaces: { getSnapshot: () => workspaceSnapshot, subscribe: () => () => undefined },
  })
  const { window, act, container } = mounted
  const door = () => container.querySelector('#superworker-guide-door')
  const modal = () => container.querySelector('.superworker-tour')

  try {
    assert.notEqual(door(), null, 'the ? door is rendered in the header')
    assert.notEqual(modal(), null, 'first-run opens the Quick Start tour automatically')
    assert.equal(modal().querySelector('.superworker-mini'), null, 'no redundant top-right close button')

    const skipBtn = modal().querySelector('.superworker-tour-skip')
    await act(async () => { skipBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(modal(), null, 'Skip closes the tour')
    await mounted.settle()
    assert.equal(mounted.form.document().guideVersions?.core, 2, 'Skip records core guide version 2 in the settings document')
    assert.equal(window.localStorage.getItem('dsh-superworker.guide.seen'), null, 'the panel kept a second memory channel beside the settings document')

    await act(async () => { door().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.notEqual(modal(), null, 'pressing ? reopens the Quick Start tour')

    /* The action lives on the last screen — the tour wants the loop told before it offers to run
     * one — so the reader reaches it through the pager. */
    const dots = [...modal().querySelectorAll('.superworker-tour-dot')]
    await act(async () => { dots[dots.length - 1].dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(modal().querySelector('.superworker-tour-skip').textContent, word('tour.skip.last'),
      'the last screen offers "later", not "skip"')

    const startBtn = modal().querySelector('.superworker-tour-btn.is-primary')
    await act(async () => { startBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    assert.equal(modal(), null, 'Start closes the tour')
    assert.equal(consulted.length, 1, 'Start triggers /sw-route consult')
    assert.equal(consulted[0].door, 'route')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

/**
 * A settings document that answers late, the way the real one does: the form is `loading` for the first
 * commits — with no value to read yet — and only then states what it holds.
 */
function lateSettingsForm(initial = {}) {
  const form = fakeSettingsForm(initial, { writeLog: true })
  let status = 'loading'
  form.getSnapshot = () => ({
    status,
    value: status === 'ready' ? form.document() : undefined,
    base: undefined,
    user: undefined,
    revision: 1,
    writable: true,
  })
  return {
    form,
    answer: () => {
      status = 'ready'
      form.notify()
    },
  }
}

/** Watch the page for a modal being put into it and taken back out: the flash a settled DOM cannot show. */
function watchModals(window, container) {
  const added = []
  const observer = new window.MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue
        if (node.matches('.superworker-tour') || node.querySelector('.superworker-tour') !== null) added.push(node)
      }
    }
  })
  observer.observe(container, { childList: true, subtree: true })
  return { added, stop: () => { observer.disconnect() } }
}

test('the first-run modal does not stand on the commit the settings document answers', { skip: bundleSkip }, async () => {
  /* On a real host the document is `loading` for the first commits and only then says whether the guide
   * was seen. The automatic open has to wait for that answer: read off the panel's local mirror, the
   * ready commit drew the modal for a frame and the next effect took it back — the flash this case
   * measures through the MutationObserver, since the settled DOM shows nothing. */
  const { form, answer } = lateSettingsForm({ guideSeen: true, guideVersions: { core: 2 } })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, container, act } = mounted
  const watch = watchModals(window, container)
  try {
    assert.equal(container.querySelector('.superworker-tour'), null, 'a loading document opens nothing')
    await act(async () => {
      answer()
      await flush()
    })
    await mounted.settle()
    /* The observer's own delivery is a microtask behind the mutation: let the loop turn once more so
     * the records are in hand before they are judged, rather than after the watch is stopped. */
    await flush()
    watch.stop()
    assert.equal(watch.added.length, 0, `the ready commit drew no modal to take back (${String(watch.added.length)} were drawn)`)
    assert.equal(container.querySelector('.superworker-tour'), null, 'and no modal stands on the settled page either')
    assert.equal(form.document().guideVersions?.core, 2, 'the document still says core guide v2 was seen')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a settings service that is never served still settles the assembly, and the first run opens the guide', { skip: bundleSkip }, async () => {
  /* Cordis runs an injection callback only once every name the call declares is served, so an
   * assembly that *waited* for `configForms` never hears back on a host that serves no settings
   * service. The fact the port settles on is the round's own completion: the assembly asks for
   * `slots`, the round runs, and the form it does not find is a form this host does not serve rather
   * than one still coming. The stand-in fires an injection only when its names are served, so a
   * wiring that waits on `configForms` leaves `settled` false here and the guide shut. */
  const mounted = await mountBuiltPanel({ record: record(), withConfigForms: false })
  try {
    assert.equal(mounted.panel.prefs.getSnapshot().settled, true,
      'the assembly never settled: it is waiting for a callback that a service nobody serves never fires')
    assert.equal(mounted.panel.prefs.getSnapshot().status, 'unavailable', 'and the seat has no document to read')
    assert.notEqual(mounted.container.querySelector('.superworker-tour'), null,
      'a first run on a host with no settings service was never shown the guide')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a settings form that arrives after the assembly settled takes the quick start back', { skip: bundleSkip }, async () => {
  /* The other side of the rule above, and the trade it makes: the round's completion is the settle
   * signal, so a document that was not on the host for that round is read as "no document" — the
   * factory default opens the guide on the first screen — and the document that lands afterwards
   * states its own answer and takes the guide back. What the arriving form must still do is be
   * *read*: the panel's reading moves onto it, so the answer it holds is the answer the seat keeps
   * from then on. */
  const form = fakeSettingsForm({ guideSeen: true, guideVersions: { core: 2 } }, { writeLog: true })
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form, lateConfigForms: true })
  const { container } = mounted
  try {
    assert.equal(mounted.panel.prefs.getSnapshot().settled, true, 'the round completed: the assembly has looked and settled')
    assert.notEqual(container.querySelector('.superworker-tour'), null,
      'the first screen opened the guide on the factory default it settled on')
    await mounted.deliverConfigForms()
    await mounted.settle()
    assert.equal(container.querySelector('.superworker-tour'), null, 'the arriving document takes the guide back')
    assert.equal(form.document().guideVersions?.core, 2, 'the document still says core guide v2 was seen')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a reader who dismissed v1 under the old build sees the v2 tour once, and old localStorage migrates to v1 then clears', { skip: bundleSkip }, async () => {
  /* The v1 memory lives in `localStorage`; migrating it writes `core: 1` so the v2 tour still opens
   * once for upgrading users, and the stale key is removed once persisted. */
  const { form, answer } = lateSettingsForm({})
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  const { window, container, act } = mounted
  try {
    window.localStorage.setItem('dsh-superworker.guide.seen', '1')
    await act(async () => {
      answer()
      await flush()
    })
    await mounted.settle()
    await flush()
    assert.equal(form.document().guideVersions?.core, 1, 'the old v1 answer is migrated as core=1')
    assert.equal(window.localStorage.getItem('dsh-superworker.guide.seen'), null, 'and the old key is gone')
    assert.notEqual(container.querySelector('.superworker-tour'), null, 'v2 tour opens for the v1 user')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')

  /* A document that already recorded v2 keeps its answer and still clears the stale key. */
  const stale = lateSettingsForm({ guideSeen: true, guideVersions: { core: 2 } })
  const seenMounted = await mountBuiltPanel({ record: record(), settingsForm: stale.form })
  try {
    seenMounted.window.localStorage.setItem('dsh-superworker.guide.seen', '1')
    await seenMounted.act(async () => {
      stale.answer()
      await flush()
    })
    await seenMounted.settle()
    await flush()
    assert.equal(seenMounted.container.querySelector('.superworker-tour'), null, 'the document that says v2 seen keeps its answer')
    assert.equal(seenMounted.window.localStorage.getItem('dsh-superworker.guide.seen'), null, 'the stale key leaves either way')
  } finally {
    await seenMounted.unmount()
  }
  assert.deepEqual(seenMounted.consoleErrors, [], 'there is an error in the console')

  const fresh = fakeSettingsForm({}, { writeLog: true })
  const freshMounted = await mountBuiltPanel({ record: record(), settingsForm: fresh })
  try {
    await freshMounted.settle()
    assert.notEqual(freshMounted.container.querySelector('.superworker-tour'), null,
      'a first-run reader with no memory anywhere is still shown the guide')
  } finally {
    await freshMounted.unmount()
  }
  assert.deepEqual(freshMounted.consoleErrors, [], 'there is an error in the console')
})

test('a refused hand-over keeps the old key: the memory is never lost on both sides at once', { skip: bundleSkip }, async () => {
  /* The upgraded reader's answer lives in the old key, and the document refuses every write. Taking
   * the key on the read would leave the document holding nothing and the old memory gone — the next
   * visit shows the first-run modal again with nothing left to recover the answer from. So the key
   * leaves only once the document says the guide was seen, and a refusal leaves it where it is.
   *
   * The document answers late on purpose: the key has to be there when the hand-over runs, and on a
   * real host that is a beat after the panel is already drawing. */
  const { form, answer } = lateSettingsForm({})
  form.refuse(true)
  const mounted = await mountBuiltPanel({ record: record(), settingsForm: form })
  try {
    mounted.window.localStorage.setItem('dsh-superworker.guide.seen', '1')
    await mounted.act(async () => {
      answer()
      await flush()
    })
    await mounted.settle()
    assert.notEqual(mounted.container.querySelector('.superworker-tour'), null, 'the v2 tour still opens for a migrated v1 reader')
    assert.equal(mounted.window.localStorage.getItem('dsh-superworker.guide.seen'), '1',
      'a refused write kept the old copy of the reader\'s answer')
    assert.equal(form.writes.some((write) => write.ops[0]?.path?.[0] === 'guideVersions' && write.ops[0]?.value?.core === 1), true,
      'the hand-over asked the document to remember core=1')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a seat with no settings service still opens the quick start on its first run', { skip: bundleSkip }, async () => {
  /* A seat that mounts the panel without a prefs source (`props.prefs === undefined`) has no document
   * to ask, and its status never leaves `unavailable`. The factory default is its whole answer: not
   * seen, so the first run opens it. */
  const mounted = await mountBuiltPanel({ record: record(), withPrefs: false })
  try {
    assert.notEqual(mounted.container.querySelector('.superworker-tour'), null,
      'a host with no settings service was never shown the guide')
    const [skipBtn] = [...mounted.container.querySelectorAll('.superworker-tour-skip')]
    await mounted.act(async () => { skipBtn.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(mounted.container.querySelector('.superworker-tour'), null, 'Skip still closes it on such a host')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('a host that hands a prefs store but never a settings form still opens the quick start on its first run', { skip: bundleSkip }, async () => {
  /* This is the shape a settingsless host really has in the product: the mount point always hands the
   * panel its prefs store (`src/client/mount.ts`), and what such a host does not have is the form —
   * `configForms` never arrives, so `store.attach` never runs and the reading stays `unavailable`.
   *
   * With no writable document the reader has answered nothing: the factory default applies and the
   * quick start opens by itself. The answer given here lives on this screen only, so a fresh mount
   * shows the guide again — the accepted degradation, not a memory that silently disappeared. */
  const again = await mountBuiltPanel({ record: record(), withConfigForms: false })
  try {
    assert.notEqual(again.container.querySelector('.superworker-tour'), null,
      'with no document to remember it, the next mount is a first run again')
  } finally {
    await again.unmount()
  }
  assert.deepEqual(again.consoleErrors, [], 'there is an error in the console')
})

test('noRecord empty state offers a Quick Start /sw-route button and the standing + launcher', { skip: bundleSkip }, async () => {
  const consulted = []
  const mounted = await mountBuiltPanel({
    record: {},
    onConsult: (call) => { consulted.push(call); return { ok: true, session: 's-empty' } },
  })
  const { window, act, container } = mounted

  try {
    const startBtn = container.querySelector('.superworker-none > .superworker-btn')
    assert.notEqual(startBtn, null, 'noRecord shows the Quick Start button')
    assert.notEqual(container.querySelector('.superworker-none .superworker-ofab'), null, 'noRecord keeps the + launcher')

    await act(async () => { startBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    assert.equal(consulted.length, 1)
    assert.equal(consulted[0].door, 'route')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})

test('notice door opens DeepSeek Harness usage notice and closes on button or Escape; tour embeds it at step 3', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: record(), guideSeen: true })
  const { window, act, container } = mounted
  const noticeDoor = () => container.querySelector('#superworker-notice-door')
  const guideDoor = () => container.querySelector('#superworker-guide-door')
  const noticeModal = () => container.querySelector('.superworker-tour.is-notice')

  try {
    const rightButtons = [...container.querySelectorAll('.superworker-head-right > button')]
    assert.equal(rightButtons[0]?.id, 'superworker-notice-door', 'i button sits left of ?')
    assert.equal(rightButtons[1]?.id, 'superworker-guide-door')

    await act(async () => { noticeDoor().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.notEqual(noticeModal(), null, 'pressing i opens the usage notice dialog')
    assert.equal(noticeDoor().getAttribute('aria-pressed'), 'true')
    assert.equal(noticeModal().querySelector('.superworker-notice-stage')?.getAttribute('data-host'), 'dsh')
    assert.equal(noticeModal().querySelector('.superworker-notice-name')?.textContent, 'DeepSeek Harness')
    const grid = noticeModal().querySelector('.superworker-notice-grid')
    assert.equal(grid?.getAttribute('data-count'), '2')
    assert.equal(noticeModal().querySelectorAll('.superworker-notice-item').length, 2)

    await act(async () => { window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    assert.equal(noticeModal(), null, 'Escape closes the usage notice dialog')
    assert.equal(noticeDoor().getAttribute('aria-pressed'), 'false')

    await act(async () => { noticeDoor().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.notEqual(noticeModal(), null)
    await act(async () => { noticeModal().querySelector('.superworker-tour-btn.is-primary').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(noticeModal(), null, 'primary button closes the usage notice dialog')

    await act(async () => { guideDoor().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const tour = container.querySelector('.superworker-tour')
    assert.notEqual(tour, null)
    const dots = [...tour.querySelectorAll('.superworker-tour-dot')]
    assert.equal(dots.length, 7, 'Quick Start tour has 7 screens')
    await act(async () => { dots[2].dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(tour.querySelector('.superworker-tour-scene.is-on .superworker-notice-stage')?.getAttribute('data-host'), 'dsh')
  } finally {
    await mounted.unmount()
  }
  assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
})
