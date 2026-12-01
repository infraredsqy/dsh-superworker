/* The word layer, held without a DOM: which word each instruction card's foot wears, and how the
 * board's shared time reading composes.
 *
 * A sentence bound to a line names the line by the record's own id — a record word, shown
 * verbatim in every language. A cycle row whose binding line is gone (the record carries no
 * `cycle` to name) reads in the unnamed bucket's word — the same word an ungrouped workspace
 * wears — so no card ever prints a blank where its scope should be. Every row that is not a
 * cycle binding reads with the globals. The stamp reading says how long ago the card's moment
 * happened and which transition it was: the model judged both, and the word tables only say
 * them — the age phrase leads in Chinese and trails the verb in English. The words come through
 * the real word tables, so a broken key fails here rather than on a reader's screen.
 *
 *   node --test tests/client-words.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readInstructions, readProject } from '../src/model/index.ts'
import { gateTitle, gateWord, instructionScopeWord, momentTitle, rowTitle, stampOf } from '../src/client/words.ts'
import { zh } from '../src/client/locales/zh.ts'
import { en } from '../src/client/locales/en.ts'
import { AT, instruction, node, cycle, record } from './helpers/record-fixtures.mjs'

/** The translator the words are read through: a lookup into the record's own word table, with the
 * `{name}` placeholders substituted the way the real `Translate` does. */
const say = (table) => (key, params) => {
  const word = table[key]
  if (params === undefined) return word
  return word.replace(/\{([A-Za-z0-9_]+)\}/gu, (whole, name) => (name in params ? String(params[name]) : whole))
}
const t = say(zh)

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
const tEn = say(en)
const readingOf = (fields, cycles = []) =>
  readProject(record({ nodes: { n: node(fields) }, cycles, at })).nodeById.n

test('under a minute the age carries no number: 刚刚, and the verb still says which turn', () => {
  const fresh = readingOf({ created_at: '2026-03-10T11:59:30.000Z' })
  assert.equal(stampOf(t, fresh, at), '刚刚加入')
  assert.equal(stampOf(tEn, fresh, at), 'added just now')
})

test('each turn reads with the age phrase in its language\'s own order, from the same reading', () => {
  const started = readingOf({}, [cycle({ holding: [{ id: 'n', since: '2026-03-10T11:55:00.000Z' }] })])
  assert.equal(stampOf(t, started, at), '5分钟前开始', 'the phrase leads in Chinese')
  assert.equal(stampOf(tEn, started, at), 'started 5 minutes ago', 'the verb leads in English')

  const delivered = readingOf(
    { created_at: '2026-03-01T00:00:00.000Z', status: 'completed', completed_at: '2026-03-10T09:00:00.000Z' },
    [cycle({ path: [{ node: 'n', started_at: '2026-03-10T08:00:00.000Z', ended_at: '2026-03-08T12:00:00.000Z', result: 'completed' }] })],
  )
  assert.equal(stampOf(t, delivered, at), '2天前交付')
  assert.equal(stampOf(tEn, delivered, at), 'delivered 2 days ago')

  const shelved = readingOf(
    { created_at: '2026-03-01T00:00:00.000Z', status: 'shelved', updated_at: '2026-03-10T11:00:00.000Z' },
    [cycle({ path: [{ node: 'n', started_at: '2026-01-24T11:30:00.000Z', ended_at: '2026-01-24T12:00:00.000Z', result: 'failed' }] })],
  )
  assert.equal(stampOf(t, shelved, at), '1个月前挂起', '45 days read as one month, thirty days to the month')
  assert.equal(stampOf(tEn, shelved, at), 'shelved 1 month ago')
})

test('a cell with no moment at all says nothing, and the caller draws no reading', () => {
  const blank = readingOf({})
  assert.equal(stampOf(t, blank, at), '', 'no moment is no sentence — an empty string, never a bare verb')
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
