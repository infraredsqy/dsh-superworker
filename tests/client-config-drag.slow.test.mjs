/* The settings column's edges, on the built panel: a grip stands on each side of the column, a
 * drag moves the width live while the pointer moves and the document hears nothing until the
 * reader lets go — one edge moving Δ widens by 2Δ, the overshoot stops at the ceiling, and the
 * release is the one write into the tab's own memory (never the settings document). The edges
 * answer the keyboard the same way (each edge travels the way it is pushed, Shift takes the big
 * step, Home and End land the floor and the ceiling), and a double-click returns the column to
 * its starting width and unremembers it.
 *
 * jsdom has no pointer capture, so a case makes the grip "grabbable" by hand; the width is read
 * off the column's own custom property and out of the tab's session memory.
 *
 * The fixtures and the door are `tests/config-picker.helpers.mjs`'s, shared by the
 * `client-config-*` theme files this family was split into.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (693KB bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-config-drag.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'
import { VIEW_MEMORY_KEY } from '../src/client/seams/view-memory.ts'
import { openSettings, pane } from './config-picker.helpers.mjs'

/* ── The column's edges: the width follows the drag, and only the settled value is written ──── */

/** jsdom has no pointer capture: the Grip reads these three to decide a move is a drag. */
function grabbable(mounted, grip) {
  grip.setPointerCapture = () => {}
  grip.hasPointerCapture = () => true
  grip.releasePointerCapture = () => {}
  return grip
}

/** The width the browser tab remembers right now. */
const rememberedWidth = (mounted) => {
  const raw = mounted.window.sessionStorage.getItem(VIEW_MEMORY_KEY)
  return raw === null ? undefined : JSON.parse(raw).configWidth
}

const dragTo = async (mounted, grip, from, to) => {
  await mounted.act(async () => {
    grip.dispatchEvent(new mounted.window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: from }))
    grip.dispatchEvent(new mounted.window.MouseEvent('pointermove', { bubbles: true, cancelable: true, clientX: to }))
  })
  await mounted.settle()
}

const release = async (mounted, grip, at) => {
  await mounted.act(async () => {
    grip.dispatchEvent(new mounted.window.MouseEvent('pointerup', { bubbles: true, cancelable: true, clientX: at }))
  })
  await mounted.settle()
  /* The document's echo rides one beat behind the release: the store's kick is a microtask, and the
   * pane's sync-to-document effect lands in the act after it. Draining it here is what makes the
   * next drag start from the settled value instead of being overwritten mid-drag. */
  await mounted.act(async () => { await Promise.resolve() })
  await mounted.settle()
}

test('the column has an edge on each side; a drag moves the width live and the tab remembers it once on release', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  await openSettings({ settingsForm: form }, async ({ mounted }) => {
    const stage = pane(mounted).querySelector('.superworker-cfgstage')
    const column = stage.querySelector('.superworker-cfg')
    const edges = [...stage.querySelectorAll('.superworker-grip')]
    assert.equal(edges.length, 2, 'one edge stands on each side of the column')
    const [left, right] = edges.map((grip) => grabbable(mounted, grip))
    const width = () => column.style.getPropertyValue('--superworker-cfg-w')
    assert.equal(width(), '920px', 'a tab that remembers nothing starts the column at the factory width')

    /* The right edge dragged outward: the width follows while the pointer moves, and the document
     * hears nothing until the reader lets go. */
    await dragTo(mounted, right, 400, 440)
    assert.equal(width(), '1000px', 'the column follows the drag live: one edge moving Δ widens it by 2Δ')
    assert.equal(right.getAttribute('aria-valuenow'), '1000', 'the edge reports the width it is at')
    assert.equal(rememberedWidth(mounted), undefined, 'the tab has not heard of the drag yet')
    await release(mounted, right, 440)
    assert.equal(rememberedWidth(mounted), 1000, 'the release is what lands in the tab')
    assert.equal(form.writes.length, 0, 'the width never writes the settings document')

    /* The left edge dragged outward widens too: the same pair, mirrored. */
    await dragTo(mounted, left, 400, 380)
    assert.equal(width(), '1040px', 'the left edge moving outward widens the column')
    await release(mounted, left, 380)
    assert.equal(rememberedWidth(mounted), 1040, 'the mirrored drag lands the same way')

    /* Overshooting the drag stops at the column's ceiling, and one write carries the settled value. */
    await dragTo(mounted, right, 400, 700)
    assert.equal(width(), '1200px', 'the drag stops at the column\'s ceiling')
    await release(mounted, right, 700)
    assert.equal(rememberedWidth(mounted), 1200, 'the clamped value is what is remembered')
  })
})

test('the edges answer the keyboard, and a double-click returns the column to its starting width', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  await openSettings({
    settingsForm: form,
    sessionStorageSeed: { [VIEW_MEMORY_KEY]: JSON.stringify({ configWidth: 920 }) },
  }, async ({ mounted }) => {
    const stage = pane(mounted).querySelector('.superworker-cfgstage')
    const column = stage.querySelector('.superworker-cfg')
    const [left, right] = [...stage.querySelectorAll('.superworker-grip')].map((grip) => grabbable(mounted, grip))
    const width = () => column.style.getPropertyValue('--superworker-cfg-w')
    const key = async (grip, name, shift = false) => {
      await mounted.act(async () => {
        grip.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, shiftKey: shift }))
      })
      await mounted.settle()
    }

    /* The arrows move the edge the grip stands on: pressing right on the right edge widens, on the
     * left edge narrows — each edge travels the way it is pushed. */
    await key(right, 'ArrowRight')
    assert.equal(width(), '944px', 'one step on the right edge widens the column')
    await key(left, 'ArrowRight')
    assert.equal(width(), '920px', 'the same press on the left edge moves that edge: the column narrows back')
    await key(right, 'ArrowRight', true)
    assert.equal(width(), '968px', 'Shift takes the big step')

    await key(right, 'Home')
    assert.equal(width(), '480px', 'Home lands the column at its floor')
    await key(right, 'End')
    assert.equal(width(), '1200px', 'End lands the column at its ceiling')

    await release(mounted, right, 0)
    assert.equal(rememberedWidth(mounted), 1200, 'the keyboard settles like a drag does')

    await mounted.act(async () => {
      right.dispatchEvent(new mounted.window.MouseEvent('dblclick', { bubbles: true, cancelable: true }))
    })
    await mounted.settle()
    assert.equal(width(), '920px', 'a double-click returns the column to the factory width')
    assert.equal(rememberedWidth(mounted), 920, 'and that return is remembered')
    assert.equal(form.writes.length, 0, 'the width never writes the settings document')
  })
})
