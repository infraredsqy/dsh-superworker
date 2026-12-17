/* The mounted-panel interaction tools the client slow-tier files share — one copy of the way a case
 * types, presses, picks, pins the stage's box, and waits across a real-clock span.
 *
 * Every tool here is a pure function of the `mounted` object `client-shell.mjs` hands back: nothing
 * about the panel is imported, so a file that runs the panel's own modules over a bare jsdom page
 * (`client-timed-marks`) can use the same tools as the files that boot the built panel. What a file
 * keeps for itself is its page objects — the selectors, the records and the open-ors of its own
 * panes; the hands on the page are these. (The record-dict serializer a fixture file is written
 * with lives in `record-fixtures.mjs`, shared with the host side.)
 */
import { until } from './wait.mjs'

/**
 * Type into a field the way a real keypress lands: the native setter, then the input event. The
 * field's own tag picks the prototype, so a textarea and an input take the same hand.
 */
export const type = async (mounted, field, words) => {
  const proto = field.tagName === 'TEXTAREA'
    ? mounted.window.HTMLTextAreaElement.prototype
    : mounted.window.HTMLInputElement.prototype
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value').set
  await mounted.act(async () => {
    setValue.call(field, words)
    field.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
  })
}

/**
 * Press a control the way a pointer does, and let every read the press started land before the judge.
 *
 * The down and the up are part of the press, not decoration: a control that reads a press as a
 * gesture (the map's cards count a held press) has to see the whole thing, and the click alone is
 * what a keyboard's activation looks like — a different hand answering a different question. `at`
 * is the point on the page the pointer stood at; a control that tells two presses apart by where
 * they landed (the map's cards read their double press from the pointer's point) needs it.
 */
export const press = async (mounted, control, at = null) => {
  const init = at === null ? { bubbles: true } : { bubbles: true, clientX: at.x, clientY: at.y }
  await mounted.act(async () => {
    control.dispatchEvent(new mounted.window.MouseEvent('pointerdown', init))
    control.dispatchEvent(new mounted.window.MouseEvent('pointerup', init))
    /* `detail` is the press count the engine itself reports on a pointer's click, and it is how a
     * control tells a pointer's press from a keyboard's activation — which arrives as the same click
     * with none behind it. */
    control.dispatchEvent(new mounted.window.MouseEvent('click', { ...init, detail: 1 }))
  })
  await mounted.settle()
}

/** Pick one value on a select the way a real change lands: the native setter, then the change event. */
export const pick = async (mounted, field, value) => {
  const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
  await mounted.act(async () => {
    setValue.call(field, value)
    field.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
  })
}

/**
 * The stage the overview pane measures: jsdom has no layout engine, so the box is pinned per case,
 * then the pane redraws at it.
 */
export const stageAt = async (mounted, width, height) => {
  const body = mounted.container.querySelector('.superworker-overview')
  Object.defineProperty(body, 'clientWidth', { value: width, configurable: true })
  Object.defineProperty(body, 'clientHeight', { value: height, configurable: true })
  await mounted.rerender()
}

/**
 * Wait through a mark's span the way the reader lives it: the shed timer fires in real time and the
 * draw it asks for lands. While it happens the flag that names this a test-only act environment
 * stands down — an update the pane's own timer schedules is production work, not an act, and the
 * act queue would otherwise hold the shed's render behind the wait (the shed never reaches the
 * drawing inside one).
 */
export const across = async (check, what) => {
  const actEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT
  globalThis.IS_REACT_ACT_ENVIRONMENT = false
  try {
    await until(check, what)
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = actEnvironment
  }
}
