/* The instruction card's scope word, held without a DOM: which word each card's foot wears.
 *
 * A sentence bound to a line names the line by the record's own id — a record word, shown
 * verbatim in every language. A cycle row whose binding line is gone (the record carries no
 * `cycle` to name) reads in the unnamed bucket's word — the same word an ungrouped workspace
 * wears — so no card ever prints a blank where its scope should be. Every row that is not a
 * cycle binding reads with the globals. The words come through the real word table, so a
 * broken key fails here rather than on a reader's screen.
 *
 *   node --test tests/client-words.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readInstructions } from '../src/model/index.ts'
import { instructionScopeWord } from '../src/client/words.ts'
import { zh } from '../src/client/locales/zh.ts'
import { AT, instruction } from './helpers/record-fixtures.mjs'

/** The translator the words are read through: a lookup into the record's own word table. */
const t = (key) => zh[key]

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
