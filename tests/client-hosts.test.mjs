/* The host identity projection: which known platform a record's host spelling names, and the
 * viewer question that must never re-answer the readings.
 *
 * The records spell a host any way their writer did; the display needs one answer to "which
 * platform is this word" and one answer to "is it mine", asked at draw time and nowhere inside
 * the readings. This file pins the matching and the mark each word draws as — three known
 * platforms, three distinct marks, an unknown word carried under its own letter.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { KNOWN_HOSTS, hostMarkKind, isOwnHost, knownHostOf } from '../src/client/shared/hosts.ts'

test('the three platforms the panel spells, and a record\'s spelling folds onto them by word', () => {
  assert.deepEqual([...KNOWN_HOSTS], ['dsh', 'antigravity', 'codex'])
  assert.equal(knownHostOf('dsh'), 'dsh')
  assert.equal(knownHostOf('DSH'), 'dsh')
  assert.equal(knownHostOf('  Codex  '), 'codex')
  assert.equal(knownHostOf('Antigravity'), 'antigravity')
})

test('a word the vocabulary does not spell stays outside it: no second brand is invented', () => {
  assert.equal(knownHostOf('somewhere-else'), undefined)
  assert.equal(knownHostOf(''), undefined)
  assert.equal(knownHostOf('   '), undefined)
  assert.equal(knownHostOf(undefined), undefined)
})

test('each known platform draws its own mark, and the three are never one mark', () => {
  assert.equal(hostMarkKind('dsh'), 'dsh')
  assert.equal(hostMarkKind('antigravity'), 'antigravity')
  assert.equal(hostMarkKind('codex'), 'codex')
  assert.notEqual(hostMarkKind('dsh'), hostMarkKind('codex'))
  assert.notEqual(hostMarkKind('dsh'), hostMarkKind('antigravity'))
  assert.notEqual(hostMarkKind('codex'), hostMarkKind('antigravity'))
  /* An unknown word draws as "other" — its own letter, never a borrowed brand. */
  assert.equal(hostMarkKind('somewhere-else'), 'other')
  assert.equal(hostMarkKind(undefined), 'other')
})

test('the viewer question is the display\'s own: switching the viewer re-answers it and nothing else', () => {
  /* 本机切换只影响显示: the same host word reads own on its machine and not-own on another,
     and the word itself never moves — this is the whole change a viewer switch may make. */
  assert.equal(isOwnHost('dsh', 'dsh'), true)
  assert.equal(isOwnHost('DSH', 'dsh'), true)
  assert.equal(isOwnHost('antigravity', 'dsh'), false)
  assert.equal(isOwnHost('dsh', 'antigravity'), false)
  /* An absent host is not provably one's own: unclassified, not away-by-knowledge. */
  assert.equal(isOwnHost(undefined, 'dsh'), false)
  assert.equal(isOwnHost('   ', 'dsh'), false)
})
