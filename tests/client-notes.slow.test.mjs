/* The instruction book: one card per sentence, and the record-one form in the pane's own corner.
 *
 * The pane itself, on the built panel: the view opens with its cards and no entry row at the top —
 * the compact form lives behind the round `+` in the pane's bottom-right corner, the same shared
 * disc the `当前` page hangs its standing doors on, and the `灵感` page hangs its own form on. Enter
 * sends the sentence with the scope the picker holds; a landed write clears the field and folds the
 * corner back, a refused one keeps the reader's words with the corner standing. The cards open with
 * their sentences (never clamped), keep the ledger's own order — counting sentences first within a
 * scope, globals before a line's — and fold scope, state and day into the foot beside the archive
 * and delete hands; the archived join only when the band's own full segment is pressed, and only
 * while there is history for the band to stand over.
 *
 * Needs `lib/client.js`; `npm test` builds it first.
 *
 * Whole-file slow: every case mounts the whole built panel (jsdom + the 693KB bundle), so `npm test`
 * holds this file out of the fast lane (the `.slow.test.mjs` suffix) and `SW_SLOW=1 npm test` is
 * the one tier that runs it.
 *
 *   SW_SLOW=1 node --test tests/client-notes.slow.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bundleSkip, mountBuiltPanel } from './helpers/client-shell.mjs'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'

const json = (value) => JSON.stringify(value, null, 2) + '\n'

/**
 * One line holding two cells, with a ledger to read: a global sentence in force, a newer one bound
 * to the line, and an archived global one the settings switch holds back by default.
 */
const paneRecord = () => ({
  '.superworker/ideas.json': json({
    nodes: {
      n1: { title: 'the first cell', mode: 'auto', status: 'todo', dependencies: [], created_at: '2026-01-01T00:00:00.000Z' },
      n2: { title: 'the held cell', mode: 'auto', status: 'todo', dependencies: ['n1'], created_at: '2026-01-02T00:00:00.000Z', dsh_session: 'session-run' },
    },
  }),
  '.superworker/state.json': json({
    cycles: [
      { id: 'c1', title: 'line one', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-06T00:00:00.000Z', nodes: ['n1', 'n2'], holding: [{ id: 'n2', since: '2026-01-06T00:00:00.000Z' }], path: [] },
    ],
  }),
  '.superworker/instructions.json': json({
    instructions: [
      { id: 'i-live-global', text: 'the standing sentence', scope: 'global', state: 'live', cycle: null, at: '2026-01-01T00:00:00.000Z' },
      { id: 'i-live-cycle', text: 'the line-bound sentence', scope: 'cycle', state: 'live', cycle: 'c1', at: '2026-01-04T00:00:00.000Z' },
      { id: 'i-archived', text: 'the archived sentence', scope: 'global', state: 'withdrawn', cycle: null, at: '2026-01-02T00:00:00.000Z' },
    ],
  }),
  '.superworker/issues/issues.json': json({ issues: {} }),
  '.superworker/sparks.json': json({ version: 1, sparks: {} }),
})

/** Open the instruction view and let it settle. */
async function notesPane(options = {}) {
  const mounted = await mountBuiltPanel({ record: paneRecord(), ...options })
  const opened = await mounted.openView('pane-notes')
  assert.notEqual(opened, undefined, 'the instruction view is reachable from the row or its menu')
  return mounted
}

const pane = (mounted) => mounted.container.querySelector('#pane-notes')

/** Type into a field the way a real keypress lands: the native setter, then the input event. */
const type = async (mounted, field, words) => {
  const proto = field.tagName === 'TEXTAREA'
    ? mounted.window.HTMLTextAreaElement.prototype
    : mounted.window.HTMLInputElement.prototype
  const setValue = Object.getOwnPropertyDescriptor(proto, 'value').set
  await mounted.act(async () => {
    setValue.call(field, words)
    field.dispatchEvent(new mounted.window.Event('input', { bubbles: true }))
  })
}

const press = async (mounted, control) => {
  await mounted.act(async () => { control.dispatchEvent(new mounted.window.MouseEvent('click', { bubbles: true })) })
  await mounted.settle()
}

/** Pick one scope on the picker the way a real change lands: the native setter, then the change event. */
const pick = async (mounted, field, value) => {
  const setValue = Object.getOwnPropertyDescriptor(mounted.window.HTMLSelectElement.prototype, 'value').set
  await mounted.act(async () => {
    setValue.call(field, value)
    field.dispatchEvent(new mounted.window.Event('change', { bubbles: true }))
  })
}

/**
 * The record-one form, unfolded out of the pane's own corner: the disc pressed, the form it holds
 * read off the pane.
 */
async function openedNotesForm(mounted) {
  const paneEl = pane(mounted)
  await press(mounted, paneEl.querySelector('.superworker-ofab-pin'))
  return {
    corner: paneEl.querySelector('.superworker-ofab'),
    field: paneEl.querySelector('.superworker-ofab-form textarea'),
    scope: paneEl.querySelector('.superworker-ofab-form select'),
    submit: paneEl.querySelector('.superworker-ofab-form .superworker-btn'),
    cancel: paneEl.querySelector('.superworker-ofab-form .superworker-mini'),
  }
}

test('the instruction view opens with its cards and no entry row: the record-one form lives behind the corner disc', { skip: bundleSkip }, async () => {
  const mounted = await notesPane()
  try {
    const paneEl = pane(mounted)
    assert.equal(paneEl.querySelector('.superworker-add'), null, 'the full-width entry row is gone from the top of the view')
    const pins = paneEl.querySelectorAll('.superworker-ofab-pin')
    assert.equal(pins.length, 1, 'the pane carries exactly one corner disc')
    assert.notEqual(paneEl.querySelector('.superworker-ins-stack .superworker-ins'), null, 'the cards stand in the reading column')

    const { corner, field, scope, submit, cancel } = await openedNotesForm(mounted)
    assert.equal(corner.classList.contains('is-open'), true, 'the disc unfolds its form')
    assert.notEqual(scope, null, 'the form names what the sentence governs')
    assert.notEqual(field, null, 'the form holds the sentence itself')
    assert.notEqual(submit, null, 'and the press that sends it')

    await press(mounted, cancel)
    assert.equal(corner.classList.contains('is-open'), false, 'cancel folds the corner back')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('record one through the corner: Enter sends with the picked scope; a landed write clears and folds, a refused one keeps the words', { skip: bundleSkip }, async () => {
  const mounted = await notesPane()
  try {
    const { corner, field, scope } = await openedNotesForm(mounted)
    await type(mounted, field, '  read the record first  ')

    const said = []
    let land
    mounted.port.say = (...values) => {
      said.push(values)
      return new Promise((resolve) => { land = resolve })
    }
    await mounted.act(async () => {
      field.dispatchEvent(new mounted.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await mounted.settle()
    /* No workspace was picked in this boot, so the write carries the empty root: the session's own. */
    assert.deepEqual(said, [['render-check-session', '', 'read the record first', 'global', '']],
      'Enter sends the sentence trimmed, with the picker\'s scope')
    assert.equal(corner.classList.contains('is-open'), true, 'the corner stands while the call is out')

    await mounted.act(async () => { land({ ok: true, text: 'Instruction recorded' }) })
    await mounted.settle()
    assert.equal(field.value, '', 'a landed write clears the sentence')
    assert.equal(corner.classList.contains('is-open'), false, 'and folds its own corner back')

    /* The line's own scope: the picker names it, and the write carries it. */
    await press(mounted, corner.querySelector('.superworker-ofab-pin'))
    await pick(mounted, scope, 'cycle:c1')
    await type(mounted, field, 'a sentence for this line only')
    mounted.port.say = async () => ({ ok: false, code: 'tool-refused', detail: 'the record said no' })
    await press(mounted, corner.querySelector('.superworker-ofab-form .superworker-btn'))
    assert.equal(field.value, 'a sentence for this line only', 'a refused write keeps the reader\'s words for revision')
    assert.equal(corner.classList.contains('is-open'), true, 'and the corner stands so the words can be revised')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('a write through the corner lands with the scope the picker holds, not the one it opened with', { skip: bundleSkip }, async () => {
  const mounted = await notesPane()
  try {
    const { corner, field, scope } = await openedNotesForm(mounted)
    await pick(mounted, scope, 'cycle:c1')
    assert.equal([...scope.querySelectorAll('option')].find((one) => one.value === 'cycle:c1')?.textContent, 'line one',
      'the picker names the line by its record title — the id stays in the value, which is what the write carries')
    await type(mounted, field, 'bound to the line')
    const said = []
    mounted.port.say = (...values) => { said.push(values); return Promise.resolve({ ok: true, text: '' }) }
    await press(mounted, corner.querySelector('.superworker-ofab-form .superworker-btn'))
    assert.deepEqual(said, [['render-check-session', '', 'bound to the line', 'cycle', 'c1']],
      'the write carries the line\'s own scope and its id')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the cards keep the ledger\'s own order, and the archived join only with the band', { skip: bundleSkip }, async () => {
  const sentences = (mounted) => [...pane(mounted).querySelectorAll('.superworker-ins-text')].map((one) => one.textContent)
  const mounted = await notesPane()
  try {
    assert.deepEqual(sentences(mounted), ['the standing sentence', 'the line-bound sentence'],
      'the counting sentences stand, globals before a line\'s; the archived one is held back')

    const cycleCard = [...pane(mounted).querySelectorAll('.superworker-ins')]
      .find((card) => card.textContent.includes('the line-bound sentence'))
    assert.notEqual(cycleCard.querySelector('.superworker-tag'), null, 'the foot names what the sentence governs')
    assert.equal(cycleCard.querySelector('.superworker-tag').textContent, 'line one',
      'a line-bound card names the line the record\'s way — its title, the same word the scope picker offers, not the raw id')
    assert.notEqual(cycleCard.querySelector('.superworker-ins-acts .superworker-mini'), null, 'the foot carries the hands')
    assert.equal(cycleCard.classList.contains('is-out'), false, 'a counting card is not drawn as out')
  } finally {
    await mounted.unmount()
  }

  const withHistory = await notesPane({ settingsForm: fakeSettingsForm({ showArchived: true }) })
  try {
    assert.deepEqual(sentences(withHistory), ['the standing sentence', 'the archived sentence', 'the line-bound sentence'],
      'with the filter on the archived joins its scope\'s bucket, counting first')
    const archived = [...pane(withHistory).querySelectorAll('.superworker-ins')]
      .find((card) => card.textContent.includes('the archived sentence'))
    assert.equal(archived.classList.contains('is-out'), true, 'the archived card reads as out')
    const words = archived.querySelector('.superworker-mini')
    assert.notEqual(words, null, 'the archived card still carries a hand')
  } finally {
    await withHistory.unmount()
  }
})

test('the band over the column is the page\'s one filter: the full segment brings the history in, and the answer is written back', { skip: bundleSkip }, async () => {
  const form = fakeSettingsForm({}, { writeLog: true })
  const mounted = await notesPane({ settingsForm: form })
  try {
    const segments = [...pane(mounted).querySelectorAll('.superworker-band .superworker-segbtn')]
    assert.equal(segments.length, 2, 'two levels, both named')
    assert.equal(segments[0].getAttribute('aria-pressed'), 'true', 'the page opens on what is still in force')
    assert.equal(pane(mounted).querySelector('.superworker-ins.is-out'), null, 'the archived sentence is held back')
    /* The band counts the same two buckets in either level: what is in force, and what is archived. */
    assert.deepEqual(
      [...pane(mounted).querySelectorAll('.superworker-band .superworker-pill')].map((pill) => pill.title),
      ['生效', '已归档'],
      'the band counts the two buckets the filter separates',
    )

    await press(mounted, segments[1])
    assert.equal(segments[1].getAttribute('aria-pressed'), 'true', 'the press puts the filter in the other level')
    assert.notEqual(pane(mounted).querySelector('.superworker-ins.is-out'), null, 'the archived sentence joins the column')
    assert.ok(form.writes.some((write) => write.ops.some((op) => op.path[0] === 'showArchived' && op.value === true)),
      'the same change is written back to the settings document')

    await press(mounted, segments[0])
    assert.equal(pane(mounted).querySelector('.superworker-ins.is-out'), null, 'the history is held back again')
    assert.ok(form.writes.some((write) => write.ops.some((op) => op.path[0] === 'showArchived' && op.value === false)),
      'and the filter back is written back too')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

/** The same record with every sentence still in force: no archived history for the band to stand over. */
const noHistoryRecord = () => {
  const full = paneRecord()
  full['.superworker/instructions.json'] = json({
    instructions: [
      { id: 'i-live-global', text: 'the standing sentence', scope: 'global', state: 'live', cycle: null, at: '2026-01-01T00:00:00.000Z' },
    ],
  })
  return full
}

test('no archived history, no band: the column opens without a lean/full pair it cannot offer', { skip: bundleSkip }, async () => {
  const mounted = await notesPane({ record: noHistoryRecord() })
  try {
    assert.equal(pane(mounted).querySelector('.superworker-band'), null, 'no history, no lean/full pair and no count row')
    assert.notEqual(pane(mounted).querySelector('.superworker-ins-stack .superworker-ins'), null, 'the sentences in force are on the page')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the foot\'s hands go up through the shell: archive lands on the record, delete opens the confirm modal', { skip: bundleSkip }, async () => {
  const mounted = await notesPane()
  try {
    const card = [...pane(mounted).querySelectorAll('.superworker-ins')]
      .find((one) => one.textContent.includes('the standing sentence'))
    const writes = []
    mounted.port.write = (...values) => { writes.push(values); return Promise.resolve({ ok: true, text: '' }) }
    const [archive, del] = [...card.querySelectorAll('.superworker-ins-acts .superworker-mini')]
    await press(mounted, archive)
    assert.deepEqual(writes, [['archive', 'render-check-session', '', 'i-live-global']],
      'the archive hand names the operation, the session, the root and the entry')

    await press(mounted, del)
    const modal = mounted.container.querySelector('.superworker-modal')
    assert.notEqual(modal, null, 'the delete hand opens the shell\'s confirm modal, and deletes from there')
    await press(mounted, [...modal.querySelectorAll('.superworker-mini')][0])
    assert.equal(mounted.container.querySelector('.superworker-modal'), null, 'cancel closes the modal without deleting')
    assert.equal(writes.length, 1, 'and no remove was written')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})

test('the shared corner stands on all three views: the doors, the instruction form, the park-one form', { skip: bundleSkip }, async () => {
  const mounted = await notesPane()
  try {
    for (const [id, name] of [['pane-overview', '当前'], ['pane-notes', '指令'], ['pane-spark', '灵感']]) {
      await mounted.openView(id)
      const pins = mounted.container.querySelectorAll(`#${id} .superworker-ofab-pin`)
      assert.equal(pins.length, 1, `${name}: exactly one corner disc`)
      assert.equal(mounted.container.querySelector(`#${id} .superworker-add`), null, `${name}: no entry row at the top of the view`)
    }

    /* The overview's fold still holds the two doors, each wearing the invocation it opens with. */
    await mounted.openView('pane-overview')
    await press(mounted, mounted.container.querySelector('#pane-overview .superworker-ofab-pin'))
    const doors = [...mounted.container.querySelectorAll('#pane-overview .superworker-ofab-door')]
    assert.deepEqual(doors.map((one) => one.textContent.trim()), ['/sw-route', '/sw-conduct'],
      'the doors wear their invocations, before the press')
    assert.deepEqual(mounted.consoleErrors, [], 'there is an error in the console')
  } finally {
    await mounted.unmount()
  }
})
