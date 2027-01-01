/* The two-row navigation's own arithmetic, held without a DOM: the view set and its anchors, the
 * old records that must enter the new structure, the row's measured fold, and the toolbox registry
 * a page's switch hangs through.
 *
 *   node --test tests/client-nav.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ANCHOR_VIEW_IDS,
  AUX_VIEW_IDS,
  CONFIG_VIEW_ID,
  TAB_VIEW_IDS,
  VIEW_IDS,
} from '../src/client/shared/view-rows.ts'
import { LEGACY_NODE_MODES, NODE_MODES } from '../src/host/settings-fields.ts'
import {
  fittingCount,
  moveView,
  pinView,
  pinnedOrder,
  unpinView,
  unpinnedViews,
} from '../src/client/shared/tabs.ts'
import {
  VIEW_MEMORY_DEFAULTS,
  VIEW_MEMORY_KEY,
  readViewMemory,
  rememberView,
} from '../src/client/seams/view-memory.ts'
import { VIEW_WORDS, prefsFromSection } from '../src/client/seams/prefs.ts'
import { createPaneToolsRegistry } from '../src/client/shared/pane-tools.ts'
import { en, zh } from '../src/client/locales/index.ts'

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial))
  const writes = []
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      writes.push([key, value])
      map.set(key, value)
    },
    writes,
    document: () => (map.has(VIEW_MEMORY_KEY) ? JSON.parse(map.get(VIEW_MEMORY_KEY)) : undefined),
  }
}

test('the views: the delivered past is a place of its own, and the working anchors name it', () => {
  assert.deepEqual([...VIEW_IDS], ['overview', 'nodes', 'wins', 'issue', 'notes', 'spark', 'config'])
  assert.deepEqual([...ANCHOR_VIEW_IDS], ['overview', 'nodes', 'wins'])
  assert.deepEqual([...AUX_VIEW_IDS], ['issue', 'notes', 'spark'])
  assert.equal(TAB_VIEW_IDS.includes(CONFIG_VIEW_ID), false)
  for (const anchor of ANCHOR_VIEW_IDS) assert.equal(TAB_VIEW_IDS.includes(anchor), true, `${anchor} is a row view`)
  for (const id of VIEW_IDS) {
    const key = VIEW_WORDS[id]
    assert.equal(typeof key, 'string', `${id} has a word key`)
    assert.equal(typeof zh[key], 'string', `${id} is spelled in Chinese`)
    assert.equal(typeof en[key], 'string', `${id} is spelled in English`)
  }
  assert.deepEqual([...NODE_MODES], ['map', 'detail'], 'the board draws two things; the past is not one of them')
  assert.deepEqual([...LEGACY_NODE_MODES], ['milestones'], 'the retired third drawing stays loadable, not selectable')
})

test('an old record enters the new structure without losing the reader', () => {
  assert.deepEqual(prefsFromSection({ pinnedTabs: ['milestones', 'spark'] }).pinned, ['spark', 'overview', 'nodes', 'wins'])
  assert.deepEqual(pinnedOrder(['spark', 'overview']), ['spark', 'overview', 'nodes', 'wins'])
  assert.deepEqual(unpinView(['overview', 'nodes', 'wins', 'spark'], 'wins'), ['overview', 'nodes', 'wins', 'spark'],
    'the delivered past is an anchor: folding never takes it out of the row')
  assert.deepEqual(pinView(['overview', 'nodes', 'wins'], 'issue'), ['overview', 'nodes', 'wins', 'issue'])
  assert.deepEqual(unpinnedViews(['overview', 'nodes', 'wins']), ['issue', 'notes', 'spark'])
  assert.deepEqual(moveView(['overview', 'nodes', 'wins', 'spark'], 'spark', 'wins', 'before'),
    ['overview', 'nodes', 'spark', 'wins'])
})

test('the tab memory: a retired past word lands on the past view, and other places stay put', () => {
  const read = (value) => readViewMemory(memoryStorage({ [VIEW_MEMORY_KEY]: JSON.stringify(value) }))
  assert.equal(read({ lastTab: 'milestones' }).lastTab, 'wins')
  assert.equal(read({ lastTab: 'nodes', nodeMode: 'milestones' }).lastTab, 'wins')
  assert.equal(read({ lastTab: 'nodes', nodeMode: 'map' }).lastTab, 'nodes')
  assert.equal(read({ lastTab: 'issue', nodeMode: 'milestones' }).lastTab, 'issue',
    'a tab that merely held the board mode while reading another page is not moved')
  assert.equal(read({ lastTab: 'nodes', nodeMode: 'milestones' }).nodeMode, VIEW_MEMORY_DEFAULTS.nodeMode,
    'the retired drawing word falls back to the remaining factory drawing')
  assert.equal(read({ lastTab: 'nope' }).lastTab, VIEW_MEMORY_DEFAULTS.lastTab)
})

test('a later pick on a stored old tab normalises the pair, so the migration cannot be undone', () => {
  const storage = memoryStorage({
    [VIEW_MEMORY_KEY]: JSON.stringify({ lastTab: 'nodes', nodeMode: 'milestones', overviewMode: 'brief' }),
  })
  rememberView('nodeMode', 'detail', storage)
  const held = storage.document()
  assert.equal(held.lastTab, 'wins', 'the stored pair names the past view, not the old board mode')
  assert.equal(held.nodeMode, 'detail')
  assert.equal(held.overviewMode, 'brief', 'unrelated fields are left alone')
  assert.equal(readViewMemory(storage).lastTab, 'wins')
  assert.equal(storage.writes.length, 1)

  const unchanged = memoryStorage({ [VIEW_MEMORY_KEY]: JSON.stringify({ lastTab: 'milestones' }) })
  rememberView('lastTab', 'wins', unchanged)
  assert.equal(unchanged.writes.length, 0, 'writing the migrated landing is not a change on disk')
})

test('the row fold: unmeasured stops never fold, and measured tails fold with room for the door', () => {
  const gap = 36
  const door = 72
  assert.equal(fittingCount([100, 100, 100], 0, gap, door), 3, 'no measured budget folds nothing')
  assert.equal(fittingCount([100, undefined, 100], 150, gap, door), 3, 'an unmeasured stop keeps the row whole')
  assert.equal(fittingCount([100, 100, 100], 372, gap, door), 3, 'exactly the three stops and their gaps')
  assert.equal(fittingCount([100, 100, 100], 371, gap, door), 2, 'one pixel short folds the tail and leaves the door room')
  assert.equal(fittingCount([100, 100, 100], 344, gap, door), 2, 'two stops plus the door fit here')
  assert.equal(fittingCount([100, 100, 100], 343, gap, door), 1)
  assert.equal(fittingCount([100, 100, 100], 10, gap, door), 1, 'the row is never left without a stop')
  assert.equal(fittingCount([], 300, gap, door), 0)
  const wide = fittingCount([90, 80, 70, 60], 250, gap, door)
  const wider = fittingCount([90, 80, 70, 60], 450, gap, door)
  assert.ok(wider >= wide, 'a wider row never shows fewer stops than a narrower one')
})

test('the row fold keeps the door\'s room when a view waits pinned nowhere', () => {
  const gap = 36
  const door = 72
  /* Two stops fit without a door. A third view pinned nowhere keeps the door on the row, so the
   * fold has to give up a stop the old arithmetic would have kept — and the door can never sit on
   * top of the tools beside the row. */
  assert.equal(fittingCount([100, 100], 250, gap, door), 2, 'nothing waits: no door to reserve')
  assert.equal(fittingCount([100, 100], 250, gap, door, true), 1, 'a view pinned nowhere spends the door\'s room')
  assert.equal(fittingCount([100, 100], 344, gap, door, true), 2, 'both stops and the door fit: none folds')
  assert.equal(fittingCount([100, 100], 343, gap, door, true), 1, 'one pixel short folds the tail, not the door')
  assert.equal(fittingCount([100, undefined], 250, gap, door, true), 2, 'an unmeasured stop still never folds')
  assert.equal(fittingCount([], 250, gap, door, true), 0, 'no stops, no door')
})

test('the toolbox registry: mounts are per view, ordered, observable, and removable once', () => {
  const registry = createPaneToolsRegistry()
  let beats = 0
  const off = registry.subscribe(() => { beats += 1 })
  assert.deepEqual(registry.render('issue'), [])
  assert.equal(registry.snapshot(), 0)

  const first = registry.register('issue', () => 'first')
  const otherView = registry.register('overview', () => 'elsewhere')
  const second = registry.register('issue', () => 'second')
  assert.deepEqual(registry.render('issue'), ['first', 'second'], 'mounted in registration order')
  assert.deepEqual(registry.render('overview'), ['elsewhere'])
  assert.equal(registry.snapshot(), 3)
  assert.equal(beats, 3)

  first()
  first()
  assert.deepEqual(registry.render('issue'), ['second'])
  assert.equal(registry.snapshot(), 4, 'a repeated remove is a no-op, not a second change')
  second()
  assert.deepEqual(registry.render('issue'), [], 'removing the last mount leaves the slot empty, never a blank item')
  otherView()
  assert.deepEqual(registry.render('overview'), [])
  off()
  registry.register('notes', () => 'late')
  assert.equal(beats, 6, 'an unsubscribed listener stops hearing changes')
})
