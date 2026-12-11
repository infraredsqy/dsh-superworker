/* The band ride the phone's header takes: the page says `data-shell-band` exactly while DSH's frame
 * says the drawer band is above it, and the stylesheet's band rules hang off that attribute alone.
 *
 * What is pinned: the page asks its ancestors instead of a width, the attribute arrives when both
 * halves of the condition are there (a drawer frame, and this cell being the global panel), and it
 * leaves when either half goes. The reading follows the attributes themselves — the frame writes
 * them a commit after the viewport change that decided them, which is why a resize listener would
 * read the state on its way out and never look again.
 *
 * What is not pinned: the geometry. jsdom has no layout engine; the band's own measurements are the
 * hand pass's business.
 *
 * Needs `lib/client.js`; `npm test` builds it first. Run `node --test tests/` without that build and
 * this file skips itself, saying so.
 *
 * Whole-file slow: the one case here mounts the whole built panel (jsdom + the bundle), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is the
 * one tier that runs it — the `{ skip: bundleSkip || !SLOW }` gate stays for a direct run.
 *
 *   SW_SLOW=1 node --test tests/client-band.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { drainFor, until } from './helpers/wait.mjs'
import { SLOW } from './helpers/slow.mjs'

test('the band attribute follows the frame', { skip: bundleSkip || !SLOW }, async (t) => {
  /* The record is empty on purpose: the header is drawn in every state, so nothing about the band
   * depends on one. */
  const mounted = await mountBuiltPanel({ record: {} })
  t.after(() => mounted.unmount())

  const { window, container } = mounted
  const body = window.document.body
  const page = () => container.querySelector('.superworker-page')

  assert.equal(page().hasAttribute('data-shell-band'), false, 'a frame with no drawer holds no band')

  body.setAttribute('data-sidebar-drawer', '')
  body.setAttribute('data-global-panel', '')
  await until(() => page().hasAttribute('data-shell-band'), 'the page to ride the band')

  /* A drawer whose centre cell is a session reserves nothing above the page, so there is no band to
   * ride in — and a state that stops being true is a stretch to drain, not a fact to await. */
  body.removeAttribute('data-global-panel')
  await drainFor()
  assert.equal(page().hasAttribute('data-shell-band'), false, 'a drawer with no global panel holds no band')

  /* And back: the reading follows the frame, it is not a latch remembered from the first look. */
  body.setAttribute('data-global-panel', '')
  await until(() => page().hasAttribute('data-shell-band'), 'the band to come back')
})
