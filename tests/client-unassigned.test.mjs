/* The node board's one gate: the cells no line owns. It stands only while there are such cells — a
 * figure for them and the two targets the record's own words offer (a line already on the record, or
 * the reader's name for a new one) — and at zero it is not drawn at all: no empty shell, no "none
 * yet".
 *
 * The copy is deliberately not read here: the panel's wording moves far more often than the rule, and
 * this suite pins the rule. What is read is the figure (a number, not a word) and the controls.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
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

test('a cell no line owns stands the board\'s gate: the figure, the two targets, and no prose', { skip: bundleSkip }, async () => {
  const { mounted, gate } = await boardGate(recordWith({ free: true }))
  try {
    assert.notEqual(gate, null, 'the gate stands over the band')
    assert.equal(gate.querySelector('.superworker-unassigned-figs .superworker-num')?.textContent, '1',
      'the figure is the count of the unowned cells, not a word')
    assert.equal(gate.querySelectorAll('button.superworker-mini').length, 2, 'two targets, each press on its own control')
    assert.equal(gate.querySelectorAll('select').length, 1, 'a line already on the record is one target')
    assert.equal(gate.querySelector('select option')?.textContent, 'a named line',
      'the picker names the line by its record title — the id rides the value, which is what the write takes')
    assert.equal(gate.querySelectorAll('input[type="text"]').length, 1, 'and the reader\'s own name for a new line is the other')
    assert.equal(gate.querySelectorAll('button:disabled').length, 1,
      'the new line\'s press waits for words: there is nothing to name yet, and the other press does not wait')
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

test('a record with no line yet: only the words target stands, because there is no line to take them', { skip: bundleSkip }, async () => {
  const { mounted, gate } = await boardGate(recordWith({ free: true, lines: [] }))
  try {
    assert.notEqual(gate, null, 'the gate still stands: the cells are unowned whatever the lines are')
    assert.equal(gate.querySelectorAll('select').length, 0, 'no line on the record means no line to pick — an empty picker is not drawn')
    assert.equal(gate.querySelectorAll('button.superworker-mini').length, 1, 'one press, on the control it acts on')
    assert.equal(gate.querySelectorAll('input[type="text"]').length, 1)
  } finally {
    await mounted.unmount()
  }
})

test('a new line in flight holds its words box still; a landed call clears it', { skip: bundleSkip }, async () => {
  const mounted = await mountBuiltPanel({ record: recordWith({ free: true, lines: [] }) })
  try {
    const tab = mounted.tabs().find((one) => one.getAttribute('aria-controls') === 'pane-nodes')
    await mounted.act(async () => { tab.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    await mounted.settle()
    const gate = mounted.container.querySelector('#pane-nodes .superworker-unassigned')
    const input = gate.querySelector('input[type="text"]')
    const press = gate.querySelector('button.superworker-mini')
    // Type the reader's words the way a real keypress lands: the native setter, then the input event.
    const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLInputElement.prototype, 'value').set
    await mounted.act(async () => {
      setValue.call(input, 'a fresh line')
      input.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
    })
    // Hold the write open: the box and its press hold still while the call is in flight.
    let land
    mounted.port.adoptNodes = () => new Promise((resolve) => { land = resolve })
    await mounted.act(async () => { press.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
    assert.equal(input.disabled, true, 'the words box does not take edits while the call is in flight')
    assert.equal(press.disabled, true, 'the press does not fire twice')
    // The call lands: the reader's words were taken in, so the box empties and takes edits again.
    await mounted.act(async () => { land({ ok: true, text: '' }) })
    assert.equal(input.value, '', 'a landed call clears the box')
    assert.equal(input.disabled, false, 'the box takes edits again once the call has landed')
  } finally {
    await mounted.unmount()
  }
})
