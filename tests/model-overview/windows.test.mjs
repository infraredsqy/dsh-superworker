/* Which sessions stand a window up: the alive bit, the five-window cap, the window that can say
 * nothing, and the ids the panel watches.
 *
 *   node --test tests/model-overview/windows.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readOverview } from '../../src/model/index.ts'
import { MAIN, snapshot, mainRow, childRow, mainAlone, said } from './helpers.mjs'

/* ---- which sessions stand a window up: the alive bit ---------------------
 *
 * A child is a window only while the list says it is running. One that ended is
 * not drawn and not counted: the window it had is taken off the page by the
 * client's leave animation, so the reading never carries a finished child — a
 * finished child's dispatch row still being on the screen stands nothing up.
 * Which facts a window carries is the next section's business.
 */

test('a child that is no longer running is no window; running again it is one again', () => {
  const ended = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, false) }),
  })
  assert.deepEqual(ended.children, [])

  const back = readOverview({
    sessions: snapshot([MAIN, 'c-1'], { [MAIN]: mainRow(MAIN), 'c-1': childRow('c-1', MAIN, true) }),
  })
  assert.deepEqual(back.children.map((w) => w.id), ['c-1'])
})

test('six alive children: the latter five, the first not pinned', () => {
  const ids = ['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6']
  const byId = { [MAIN]: mainRow(MAIN), ...Object.fromEntries(ids.map((id) => [id, childRow(id, MAIN)])) }
  const reading = readOverview({ sessions: snapshot([MAIN, ...ids], byId) })
  assert.deepEqual(reading.children.map((w) => w.id), ['c-2', 'c-3', 'c-4', 'c-5', 'c-6'])
})

test('the cap counts what it folded away: six alive children draw five, and one is counted', () => {
  const ids = ['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6']
  const byId = { [MAIN]: mainRow(MAIN), ...Object.fromEntries(ids.map((id) => [id, childRow(id, MAIN)])) }
  const six = readOverview({ sessions: snapshot([MAIN, ...ids], byId) })
  assert.equal(six.children.length, 5, `six alive children drew ${six.children.length} windows`)
  /* Counted off the alive list, never off the five the cap kept: that one is already five, and a
     count taken from it would always read 0. */
  assert.equal(six.hiddenChildren, 1, `the count reads ${six.hiddenChildren} with six alive children`)

  const seven = readOverview({
    sessions: snapshot([MAIN, ...ids, 'c-7'], { ...byId, 'c-7': childRow('c-7', MAIN) }),
  })
  assert.equal(seven.children.length, 5, `seven alive children drew ${seven.children.length} windows`)
  assert.equal(seven.hiddenChildren, 2, `the count reads ${seven.hiddenChildren} with seven alive children`)

  /* Five or fewer: nothing is folded away, and the count is 0 — a number, not an absence. */
  const five = ids.slice(0, 5)
  const fiveById = { [MAIN]: mainRow(MAIN), ...Object.fromEntries(five.map((id) => [id, childRow(id, MAIN)])) }
  assert.equal(readOverview({ sessions: snapshot([MAIN, ...five], fiveById) }).hiddenChildren, 0, 'five alive children were counted as hidden')
  assert.equal(mainAlone().hiddenChildren, 0, 'a window with no children counted hidden ones')
})

/* ---- a window that can say nothing is no window ---------------------------
 *
 * The list's running bit alone never stands a window up: a session with no
 * nameplate word (no node the notes name, no label the list spells) and no row
 * its own events fold into would draw as a bordered box with an empty head —
 * the one thing this panel must never invent. One readable half is enough,
 * either half: a label names the window, rows say what it is doing.
 */

test('a running session with no readable head and no readable events is a box, not a window', () => {
  const speechless = readOverview({
    sessions: snapshot([MAIN, 'c-1', 'c-2'], {
      [MAIN]: mainRow(MAIN),
      'c-1': { id: 'c-1', running: true, parentId: MAIN, retainedBy: {} },
      'c-2': childRow('c-2', MAIN),
    }),
  })
  assert.deepEqual(speechless.children.map((w) => w.id), ['c-2'], 'a headless, eventless box was drawn as a window')
  assert.equal(speechless.hiddenChildren, 0, 'the box was counted as a window the cap folded away')

  const titled = readOverview({
    sessions: snapshot([MAIN, 'c-1'], {
      [MAIN]: mainRow(MAIN),
      'c-1': { id: 'c-1', running: true, parentId: MAIN, displayTitle: 'the label the list spells', retainedBy: {} },
    }),
  })
  assert.deepEqual(titled.children.map((w) => w.id), ['c-1'], 'a running session with a label but no rows lost its window')

  const spoken = readOverview({
    sessions: snapshot([MAIN, 'c-1'], {
      [MAIN]: mainRow(MAIN),
      'c-1': { id: 'c-1', running: true, parentId: MAIN, retainedBy: {} },
    }),
    events: { 'c-1': [said(1, undefined, '它干了什么')] },
  })
  assert.deepEqual(spoken.children.map((w) => w.id), ['c-1'], 'a running session with rows but no label lost its window')
})

/* ---- what the panel watches ----------------------------------------------
 *
 * The reading carries the main's parented children **before** the five-window
 * cap: a seat's admission is decided off the child's own log, so the log has to
 * stay open even for a child no seat keeps. The ids are the panel's watch list;
 * the snapshot shape is read once, here.
 */

test('mainChildIds is the parented set untruncated: the ended ones in, the cap not applied', () => {
  const ids = ['c-1', 'c-2', 'c-3', 'c-4', 'c-5', 'c-6']
  const byId = { [MAIN]: mainRow(MAIN), ...Object.fromEntries(ids.map((id) => [id, childRow(id, MAIN)])) }
  const reading = readOverview({ sessions: snapshot([MAIN, ...ids], byId) })
  assert.equal(reading.children.length, 5, 'the cap stopped keeping five windows')
  assert.deepEqual(reading.mainChildIds, ids, 'the parented set was folded by the cap or lost a child')

  /* A child that ended keeps its id in the set — its own log decides whether its
     seat comes back, so its window stays open while no seat is kept. */
  const ended = readOverview({
    sessions: snapshot([MAIN, ...ids], { ...byId, 'c-1': childRow('c-1', MAIN, false) }),
  })
  assert.equal(ended.children.some((one) => one.id === 'c-1'), false, 'the ended child drew a window')
  assert.equal(ended.mainChildIds.includes('c-1'), true, 'the ended child left the watch set')

  /* And with no main window there is no set: an orphaned list names nobody. */
  const orphan = readOverview({
    sessions: snapshot(ids, Object.fromEntries(ids.map((id) => [id, childRow(id, 'session-elsewhere')]))),
  })
  assert.deepEqual(orphan.mainChildIds, [], 'a reading with no main window still named children')
})
