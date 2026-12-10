/* The node board's one gate: the cells no line owns. It stands only while there are such cells — a
 * figure for them and a single button that hands classification to an agent consult session — and at
 * zero it is not drawn at all: no empty shell, no "none yet".
 *
 * The copy is deliberately not read here: the panel's wording moves far more often than the rule, and
 * this suite pins the rule. What is read is the figure (a number, not a word) and the single control.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (the built bundle + jsdom), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/**
 * A record with one cell a line colors in, plus — when `free` — one cell no line colors in and nobody
 * holds. `lines` lays the lines down (none at all when empty). Every source carries something, so the
 * panel draws its board rather than a "nothing here".
 */
function recordWith({ free, lines = [{ id: 'line', title: 'a named line', nodes: ['owned'], holding: [], path: [] }] }) {
  return {
    '.superworker/ideas.json': json({
      nodes: {
        owned: { title: 'owned', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
        ...(free
          ? { free: { title: 'free', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-02T00:00:00.000Z' } }
          : {}),
      },
    }),
    '.superworker/state.json': json({
      cycles: lines.map((line) => ({ created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...line })),
    }),
    '.superworker/instructions.json': json({
      instructions: [{ id: 'i1', text: 'a sentence', scope: 'global', target: 'stage', state: 'live', cycle: null, node: null, at: '2026-01-01T00:00:00.000Z' }],
    }),
    '.superworker/issues/issues.json': json({ issues: {} }),
  }
}

/** Open the board and hand the gate it drew, or `null` when it drew none. */
async function boardGate(record) {
  const mounted = await mountBuiltPanel({ record })
  const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
  assert.notEqual(tab, undefined, 'the board tab is not in the tab strip')
  await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
  return { mounted, gate: mounted.container.querySelector('#pane-nodes .superworker-unassigned') }
}

test('a cell no line owns stands the board\'s gate: the figure, a single consult button, and no form', { skip: bundleSkip }, async () => {
  const { mounted, gate } = await boardGate(recordWith({ free: true }))
  try {
    assert.notEqual(gate, null, 'the gate stands over the band')
    assert.equal(gate.querySelector('.superworker-unassigned-figs .superworker-num')?.textContent, '1',
      'the figure is the count of the unowned cells, not a word')
    assert.equal(gate.querySelectorAll('button.superworker-mini').length, 1, 'a single button hands classification to the agent')
    assert.equal(gate.querySelectorAll('select').length, 0, 'no cycle picker in the gate')
    assert.equal(gate.querySelectorAll('input[type="text"]').length, 0, 'no cycle name input in the gate')
    assert.equal(gate.querySelector('button.superworker-mini')?.disabled, false, 'the consult button is enabled at rest')
  } finally {
    await mounted.unmount()
  }
})

test('no cell unowned: the gate is not drawn at all — no empty shell and no zero', { skip: bundleSkip }, async () => {
  const { mounted, gate } = await boardGate(recordWith({ free: false }))
  try {
    assert.equal(gate, null, 'nothing is drawn for what the record does not have')
  } finally {
    await mounted.unmount()
  }
})

test('pressing the unassigned consult button calls consultUnassigned and disables it while in flight', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: recordWith({ free: true, lines: [] }) })
  try {
    const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
    await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    const gate = mounted.container.querySelector('#pane-nodes .superworker-unassigned')
    const press = gate.querySelector('button.superworker-mini')
    let land
    let called = 0
    mounted.port.consultUnassigned = () => {
      called += 1
      return new Promise((resolve) => { land = resolve })
    }
    await mounted.act(async () => { press.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(called, 1, 'clicking the button calls port.consultUnassigned')
    assert.equal(press.disabled, true, 'the button disables while the consult open is in flight')
    await mounted.act(async () => { land({ ok: true, text: '', session: 's-new' }) })
    assert.equal(press.disabled, false, 'the button re-enables once the call settles')
  } finally {
    await mounted.unmount()
  }
})
