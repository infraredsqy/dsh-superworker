/* The tab row under a measured width: the door's room against unpinned views, the pin action a
 * folded view is owed, and where focus lands when the view picked makes the door fold away.
 *
 * jsdom lays nothing out, so the case hands the row a box through a stand-in ResizeObserver and
 * the stops the widths the sheet gives them; the fold arithmetic and the focus outcome are the
 * panel's own, read off the built bundle.
 *
 * Needs `lib/client.js`; `npm test` builds it first, and this file is slow (whole bundle) so only
 * the explicitly named run or `SW_SLOW=1` takes it.
 *
 *   SW_SLOW=1 node --test tests/client-tab-row.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, withMountedPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { json } from './helpers/record-fixtures.mjs'

/** A record with a line-less cell: enough for the panel to mount with its tab row. */
const record = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'a cell', mode: 'manual', status: 'todo', created_at: '2026-01-01T00:00:00.000Z', dependencies: [] },
    },
  }),
  '.superworker/state.json': json({ cycles: [] }),
})

/** The drawn widths the row's own sheet would give each stop, and the trigger's door. */
const STOP_WIDTH = { overview: 26, nodes: 26, wins: 26, issue: 44, notes: 44, spark: 44 }
const DOOR_WIDTH = 40
const box = (width) => ({ left: 0, right: width, top: 0, bottom: 20, width, height: 20, x: 0, y: 0, toJSON: () => ({}) })

/**
 * Give the row a measured width and every stop its drawn width for the length of one case: the
 * ResizeObserver stand-in feeds the row's budget, and the element boxes answer the fold's reads.
 */
async function measured(options, run) {
  const previousObserver = globalThis.ResizeObserver
  const instances = []
  class StandInResizeObserver {
    constructor(callback) { this.callback = callback; this.targets = new Set(); instances.push(this) }
    observe(target) { this.targets.add(target) }
    unobserve(target) { this.targets.delete(target) }
    disconnect() { this.targets.clear() }
  }
  globalThis.ResizeObserver = StandInResizeObserver
  try {
    await withMountedPanel(options, async (mounted) => {
      const proto = mounted.window.HTMLElement.prototype
      const original = proto.getBoundingClientRect
      proto.getBoundingClientRect = function () {
        if (this.classList?.contains('superworker-tabwrap')) return box(STOP_WIDTH[this.getAttribute('data-view')] ?? 30)
        if (this.classList?.contains('superworker-more-trigger')) return box(DOOR_WIDTH)
        return original.call(this)
      }
      /** Feed the row's own observer a new budget, without opening a commit of its own. */
      const feed = (value) => {
        for (const watcher of instances) {
          if (![...watcher.targets].some((target) => target.classList?.contains('superworker-tabs'))) continue
          watcher.callback([...watcher.targets].map((target) => ({ target, contentRect: { width: value } })))
        }
      }
      /** Feed a new budget and let the fold it causes land. */
      const width = async (value) => {
        await mounted.act(async () => { feed(value) })
        await mounted.settle()
      }
      try {
        await run(mounted, { width, feed })
      } finally {
        proto.getBoundingClientRect = original
      }
    })
  } finally {
    if (previousObserver === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = previousObserver
  }
}

test('a view pinned nowhere keeps the door off the tools, and folded views offer no pin action', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({ pinnedTabs: ['overview', 'nodes', 'wins'] })
  await measured({ record: record(), settingsForm: form }, async (mounted, { width }) => {
    const { window, act, container } = mounted
    const standing = () => [...container.querySelectorAll('.superworker-tabwrap')].map((one) => one.getAttribute('data-view'))
    const trigger = () => container.querySelector('.superworker-more-trigger')
    const item = (id) => container.querySelector(`.superworker-more-item[data-view="${id}"]`)
    const press = async (element) => {
      assert.notEqual(element, null, 'the control this press needs is on the page')
      await act(async () => { element.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    }

    /* 200px holds the three anchors (78 + 2×36) but not them plus the door's gap and press box
     * (226): the old arithmetic kept all three and let the door sit on the tools. */
    await width(200)
    assert.deepEqual(standing(), ['overview', 'nodes'], 'the tail folds so the door keeps its own room')
    assert.notEqual(trigger(), null, 'the door stands because three views wait behind it')

    await press(trigger())
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-more-item')].map((one) => one.getAttribute('data-view')),
      ['wins', 'issue', 'notes', 'spark'],
      'the folded and the unpinned views all wait under the door',
    )
    assert.equal(item('wins').querySelector('.superworker-more-pin'), null,
      'a view already pinned wears no pin action just because the row folded it')
    assert.equal(item('wins').querySelector('.superworker-more-pick')?.getAttribute('aria-controls'), 'pane-wins',
      'the folded view itself is still one press away')
    for (const id of ['issue', 'notes', 'spark']) {
      assert.notEqual(item(id).querySelector('.superworker-more-pin'), null, `${id} is pinned nowhere and can be pinned`)
    }

    /* One more pixel of room per the door's arithmetic: all three anchors stand again and the
     * menu holds only the views pinned nowhere. */
    await width(226)
    assert.deepEqual(standing(), ['overview', 'nodes', 'wins'], 'the anchor that was folded unfolds at its width')
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-more-item')].map((one) => one.getAttribute('data-view')),
      ['issue', 'notes', 'spark'],
    )
    assert.notEqual(trigger(), null, 'the door stays for the views pinned nowhere')

    /* Pinning a waiting view records it; at this width it still folds, so it stays in the menu —
     * without the pin action that is now a lie — and focus follows it to its pick. */
    item('spark').querySelector('.superworker-more-pin').focus()
    assert.equal(window.document.activeElement, item('spark').querySelector('.superworker-more-pin'),
      'the keyboard stands on the pin it is about to press')
    await press(item('spark').querySelector('.superworker-more-pin'))
    await mounted.settle()
    assert.deepEqual(form.document().pinnedTabs, ['overview', 'nodes', 'wins', 'spark'], 'the pin was written')
    assert.equal(item('spark').querySelector('.superworker-more-pin'), null, 'a folded pinned view wears no pin action')
    assert.equal(window.document.activeElement, item('spark').querySelector('.superworker-more-pick'),
      'the view that lost its pin action keeps focus on its own pick')
  })
})

test('picking a view that makes the door fold away hands focus to that view\'s tab', { skip: bundleSkip }, async () => {
  /* Every view pinned, the row narrow: the row folds four views under the door. The reader picks
   * one from the menu; the target page's toolbox gives the row its width back, the picked view
   * stands in the row, and the door that used to represent it is gone. Focus must land on the
   * view's own tab, not on the removed item and not on the body. */
  const form = fakeSettingsForm({ pinnedTabs: ['overview', 'nodes', 'wins', 'issue', 'notes', 'spark'] })
  await measured({ record: record(), settingsForm: form }, async (mounted, { width, feed }) => {
    const { window, act, container } = mounted
    const trigger = () => container.querySelector('.superworker-more-trigger')
    await width(200)
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-tabwrap')].map((one) => one.getAttribute('data-view')),
      ['overview', 'nodes'],
      'the narrow row keeps two anchors and folds the rest',
    )
    assert.equal(container.querySelectorAll('.superworker-more-pin').length, 0,
      'no folded view is offered a pin action: every one of them is already pinned')

    await act(async () => { trigger().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const menu = container.querySelector('.superworker-more-menu')
    assert.notEqual(menu, null, 'the door opens its menu')
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-more-item')].map((one) => one.getAttribute('data-view')),
      ['wins', 'issue', 'notes', 'spark'],
      'every folded view waits under the door',
    )
    for (const one of container.querySelectorAll('.superworker-more-item')) {
      assert.equal(one.querySelector('.superworker-more-pin'), null,
        `${one.getAttribute('data-view')} is pinned, so it carries no pin action`)
    }

    const pick = container.querySelector('.superworker-more-item[data-view="issue"] .superworker-more-pick')
    pick.focus()
    assert.equal(window.document.activeElement, pick, 'the keyboard stands on the view it is about to pick')
    /* The pick and the row's new room arrive together: the target page's toolbox leaves, so the
     * row budget grows enough for all six stops and the door is no longer drawn. */
    await act(async () => {
      pick.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
      feed(440)
    })
    await mounted.settle()
    assert.equal(trigger(), null, 'the door is drawn no more: the row has room for every view')
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-tabwrap')].map((one) => one.getAttribute('data-view')),
      ['overview', 'nodes', 'wins', 'issue', 'notes', 'spark'],
      'the picked view stands in the row with the rest',
    )
    assert.equal(window.document.activeElement, container.querySelector('#tab-issue'),
      'focus lands on the picked view\'s tab, the control that represents it now')
    assert.equal(container.querySelector('#pane-issue')?.hidden, false, 'and the picked view is the one shown')
  })
})

test('focus leaves the door for the picked tab when the row only widens after the pick', { skip: bundleSkip }, async () => {
  /* The browser's order for a menu pick: the menu closes and the door takes focus first; the picked
   * view's own tools then leave the header, and the row's observer reports the wider budget a beat
   * later. The door retires on that later commit — after it held focus — so the focus has to land
   * on the picked view's tab rather than falling to the page body. */
  const form = fakeSettingsForm({ pinnedTabs: ['overview', 'nodes', 'wins', 'issue', 'notes', 'spark'] })
  await measured({ record: record(), settingsForm: form }, async (mounted, { width, feed }) => {
    const { window, act, container } = mounted
    const trigger = () => container.querySelector('.superworker-more-trigger')
    await width(200)
    assert.deepEqual(
      [...container.querySelectorAll('.superworker-tabwrap')].map((one) => one.getAttribute('data-view')),
      ['overview', 'nodes'],
      'the narrow row folds four views under the door',
    )

    await act(async () => { trigger().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const pick = container.querySelector('.superworker-more-item[data-view="issue"] .superworker-more-pick')
    pick.focus()
    await act(async () => { pick.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    assert.notEqual(trigger(), null, 'the door still stands while the row keeps its old width')
    assert.equal(window.document.activeElement, trigger(), 'a view still waiting leaves focus on the door')

    await width(440)
    assert.equal(trigger(), null, 'the row now has room for every view and the door retires')
    assert.equal(window.document.activeElement, container.querySelector('#tab-issue'),
      'focus follows the view that replaced the door, not the page body')
  })
})
