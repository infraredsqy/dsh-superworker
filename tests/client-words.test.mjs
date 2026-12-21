/* The word layer, held without a DOM: which word each instruction card's foot wears, and how the
 * board's shared time reading composes.
 *
 * A sentence bound to a line names the line by the record's own id — a record word, shown
 * verbatim in every language. A cycle row whose binding line is gone (the record carries no
 * `cycle` to name) reads in the unnamed bucket's word — the same word an ungrouped workspace
 * wears — so no card ever prints a blank where its scope should be. Every row that is not a
 * cycle binding reads with the globals. The stamp reading says how long ago the card's moment
 * happened and which transition it was: the model judged both, and the word tables only say them.
 * The words come through
 * the real word tables, so a broken key fails here rather than on a reader's screen.
 *
 *   node --test tests/client-words.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readInstructions, readProject } from '../src/model/index.ts'
import { cardStatusWord, gateTitle, gateWord, instructionScopeWord, momentTitle, rowTitle, stampOf } from '../src/client/shared/words.ts'
import { createLocalePort, localeOf } from '../src/client/seams/locale.ts'
import { AT, instruction, node, cycle, record } from './helpers/record-fixtures.mjs'

/** The translators the words are read through — the locale port's own reading, the road the panel
 * actually draws with. The bundled table speaks with no service attached; the English reading
 * arrives through a service that says which language it is in but cannot bind a translator, which
 * is exactly the case the bundled table stands behind. */
const t = localeOf(createLocalePort()).t
const tEn = (() => {
  const port = createLocalePort()
  port.attach({
    register: () => undefined,
    bind: () => { throw new Error('this stand-in cannot bind') },
    getLocale: () => ({ active: 'en' }),
  })
  return localeOf(port).t
})()

test('a card bound to a line names the line by its own id, verbatim', () => {
  const [entry] = readInstructions([instruction({ id: 'bound', scope: 'cycle', cycle: 'c1' })], {}, AT)
  assert.equal(instructionScopeWord(t, entry), 'c1')
})

test('a cycle row whose binding line is gone reads in the unnamed bucket\'s word, never a blank', () => {
  assert.equal(typeof t('workspace.ungrouped'), 'string', 'the unnamed bucket has a word of its own')
  for (const cycle of [null, '']) {
    const [entry] = readInstructions([instruction({ id: 'orphan', scope: 'cycle', cycle })], {}, AT)
    assert.equal(instructionScopeWord(t, entry), t('workspace.ungrouped'))
  }
})

test('every row that is not a cycle binding reads with the globals', () => {
  assert.equal(typeof t('common.global'), 'string', 'the globals have a word of their own')
  const [entry] = readInstructions([instruction({ id: 'plain' })], {}, AT)
  assert.equal(instructionScopeWord(t, entry), t('common.global'))
})

/* ---- The stamp: how long ago, and which turn ------------------------------- */

const at = new Date(Date.UTC(2026, 2, 10, 12, 0, 0))
const readingOf = (fields, cycles = []) =>
  readProject(record({ nodes: { n: node(fields) }, cycles, at })).nodeById.n

test('a cell with no moment at all says nothing, and the caller draws no reading', () => {
  const blank = readingOf({})
  assert.equal(stampOf(t, blank, at), '', 'no moment is no sentence — an empty string, never a bare verb')
})

test('the stamp says the turn with the table\'s own verb, in the age\'s own tier: no number under a minute, one against other, thirty days to the month', () => {
  /* Under a minute: the now tier's word, and no number at all — the card may not claim a minute that
   * has not run. */
  const fresh = readingOf({ created_at: '2026-03-10T11:59:30.000Z' })
  assert.equal(stampOf(t, fresh, at), t('stamp.added', { when: t('age.now') }), 'the plan\'s own turn, in the no-number tier')
  assert.equal(/\d/u.test(stampOf(t, fresh, at)), false, 'an age under a minute carries no number')

  /* Exactly one minute takes the singular tier; the two tiers are two different words in English, so
   * this cell can tell the branch apart (they read alike in Chinese). */
  const minute = readingOf({ created_at: '2026-03-10T11:59:00.000Z' })
  assert.notEqual(tEn('age.minutes.one', { count: 1 }), tEn('age.minutes.other', { count: 1 }), 'the singular and plural tiers are two words')
  assert.equal(stampOf(tEn, minute, at), tEn('stamp.added', { when: tEn('age.minutes.one', { count: 1 }) }), 'one minute walks the singular tier')

  /* The line's turn: a started card wears its own verb, and five minutes walk the plural tier. */
  const started = readingOf({}, [cycle({ holding: [{ id: 'n', since: '2026-03-10T11:55:00.000Z' }] })])
  assert.equal(stampOf(tEn, started, at), tEn('stamp.started', { when: tEn('age.minutes.other', { count: 5 }) }), 'the line\'s own turn, five minutes in the plural tier')

  /* Delivered: its own verb again, and the days tier the moment really falls in. */
  const delivered = readingOf(
    { created_at: '2026-03-01T00:00:00.000Z', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' },
    [cycle({ path: [{ node: 'n', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-08T12:00:00.000Z', result: 'completed' }] })],
  )
  assert.equal(stampOf(tEn, delivered, at), tEn('stamp.delivered', { when: tEn('age.days.other', { count: 2 }) }), 'the delivered turn, two days in the plural tier')

  /* Parked: its own verb, and forty-five days read as one month — thirty days to the month, so the
   * months tier's singular spelling. */
  const shelved = readingOf(
    { created_at: '2026-03-01T00:00:00.000Z', status: 'shelved', updated_at: '2026-03-10T11:00:00.000Z' },
    [cycle({ path: [{ node: 'n', started_at: '2026-01-24T11:30:00.000Z', ended_at: '2026-01-24T12:00:00.000Z', result: 'failed' }] })],
  )
  assert.equal(stampOf(t, shelved, at), t('stamp.shelved', { when: t('age.months.one', { count: 1 }) }), 'the parked turn, forty-five days read as one month')
})

/* ---- The row's hover title: the exact hour, gated or not ------------------- */

/** One step of a line's walk: the model reads a manual cell's gate moment off the step that took it. */
const stepOf = (node, started, ended, result) => ({ node, started_at: started, ended_at: ended, result })

test('a gate with no moment still names the cell\'s exact hour, after the gate\'s word', () => {
  const manual = readingOf({ mode: 'manual', created_at: '2026-03-01T08:00:00.000Z' })
  assert.equal(manual.gate.kind, 'manual', 'the fixture stands a manual gate')
  assert.equal(manual.gate.since, null, 'the fixture gate names no moment')
  assert.equal(momentTitle(t, manual, at).length > 0, true, 'the cell itself has a moment to name')

  const title = rowTitle(t, manual, at, false)
  assert.equal(title, `${gateWord(t, manual.gate)} · ${momentTitle(t, manual, at)}`, 'the gate word leads, the cell\'s own clock follows')
  assert.match(title, /\d{2}:\d{2}/u, 'the hover title carries the exact clock the card\'s face carries')
})

test('a gate that names its own moment says that clock once, and it is the same moment', () => {
  const manual = readingOf(
    { mode: 'manual' },
    [cycle({ path: [stepOf('n', '2026-03-10T11:55:00.000Z', null, null)] })],
  )
  assert.equal(manual.gate.since?.getTime(), Date.parse('2026-03-10T11:55:00.000Z'), 'the gate names the moment the step took the cell')
  const title = rowTitle(t, manual, at, false)
  assert.equal(title, gateTitle(t, manual, at), 'the gate\'s title already says the moment: it is the whole reading')
  assert.equal(title.match(/\d{2}:\d{2}/gu)?.length, 1, 'the gate\'s moment is not said twice')
})

/* ---- The map card's one status word: the rank the foot says ---------------- */

/** The word each reading's foot says, through the zh table. */
const wordOf = (reading, fault, dead) => cardStatusWord(t, reading, fault, dead)

/** A relay fault reading: only the code the label reads off matters here. */
const fault = { code: 'host-offline', count: 2, at: null }

test('the foot says the unstarted cell\'s own kind of not-yet: ready when nothing is owed, next while it is', () => {
  assert.deepEqual(wordOf(readingOf({}), undefined, null), { kind: 'readiness', word: t('state.ready') }, 'a cell with every dependency met is ready to start')
  const owed = readProject(record({ nodes: { n: node(), owed: node({ dependencies: ['n'] }) }, cycles: [], at })).nodeById.owed
  assert.deepEqual(cardStatusWord(t, owed, undefined, null), { kind: 'readiness', word: t('state.next') }, 'a cell still owed a prerequisite has not earned "ready"')
})

test('the foot is silent for a cell whose frame already says everything: in hand, or delivered', () => {
  const held = readingOf({}, [cycle({ holding: [{ id: 'n', since: '2026-03-10T08:00:00.000Z' }] })])
  assert.equal(wordOf(held, undefined, null), null, 'the running card needs no word')
  const done = readingOf({ status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' })
  assert.equal(wordOf(done, undefined, null), null, 'the delivered card needs no word')
})

test('the foot\'s rank: the gate outranks the fault, the fault outranks the stranded claim, the checkpoint\'s promise comes after, and the readiness word last', () => {
  const gate = readingOf({ mode: 'manual' })
  assert.deepEqual(wordOf(gate, fault, 'c1'), { kind: 'gate', word: t('gate.manual') }, 'a person\'s gate is the word, whatever else the cell carries')
  const plain = readingOf({})
  assert.deepEqual(wordOf(plain, fault, 'c1'), { kind: 'fault' }, 'a relay fault is the fault chip: the kind rides along, the label is the chip\'s own')
  assert.deepEqual(wordOf(plain, undefined, 'c1'), { kind: 'stranded', word: t('state.stranded') }, 'the stranded claim\'s word, when no louder fact stands beside it')
  const ahead = readingOf({ mode: 'checkpoint' })
  assert.equal(ahead.checkpointAhead, true, 'the fixture stands a checkpoint the line has not reached yet')
  assert.deepEqual(wordOf(ahead, undefined, null), { kind: 'checkpoint', word: t('gate.checkpoint') }, 'the unreached checkpoint is a promise, not a wait')
  assert.deepEqual(wordOf(ahead, undefined, 'c1'), { kind: 'stranded', word: t('state.stranded') }, 'the stranded claim outranks the promise: a vanished session is news now')
})
