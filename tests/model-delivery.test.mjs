/* The record's delivered end state (src/model/delivery.ts): whether the record whole is delivered,
 * which cell delivered last, and which cells several prerequisites flow into. Pure derivation off
 * one reading — the cases pin the judgment and its boundaries (empty, partial, gates, missing
 * moments, ties, ghost and repeated dependencies), never a drawing. The drawing's wear of these
 * facts is the client half's own (`client-map-delivered.slow.test.mjs`).
 *
 *   node --test tests/model-delivery.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { deliveryOf, lensNodesOf, readProject } from '../src/model/index.ts'
import { node, record } from './helpers/record-fixtures.mjs'

/** The reading a case starts from, cut at the fixture's moment. */
function readingOf(parts) {
  return readProject(record(parts))
}

test('an empty record is not a delivered one, and says no latest and no join', () => {
  const delivery = deliveryOf(readingOf({ nodes: {} }))

  assert.equal(delivery.whole, false, '「没有节点却已交付」is not a state the record can be in')
  assert.equal(delivery.latestId, null)
  assert.equal(delivery.joins.size, 0)
})

test('every cell delivered: the record is delivered, the newest completion leads, two roads in make a join', () => {
  const delivery = deliveryOf(readingOf({
    nodes: {
      root: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
      left: node({ status: 'completed', completed_at: '2026-03-01T09:00:00.000Z', dependencies: ['root'] }),
      right: node({ status: 'completed', completed_at: '2026-03-01T09:30:00.000Z', dependencies: ['root'] }),
      last: node({ status: 'completed', completed_at: '2026-03-01T10:00:00.000Z', dependencies: ['left', 'right'] }),
    },
  }))

  assert.equal(delivery.whole, true)
  assert.equal(delivery.latestId, 'last', 'the newest actual completion moment is the anchor')
  assert.deepEqual([...delivery.joins].sort(), ['last'], 'two distinct existing prerequisites flow into one cell')
})

test('one cell still owed, parked, in hand or waiting on a person: no delivered end state', () => {
  const owed = readingOf({
    nodes: {
      done: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
      todo: node(),
    },
  })
  assert.equal(deliveryOf(owed).whole, false)
  assert.equal(deliveryOf(owed).latestId, null, 'the anchor belongs to the end state alone, never to a partial record')

  const parked = readingOf({
    nodes: {
      done: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
      parked: node({ status: 'shelved' }),
    },
  })
  assert.equal(deliveryOf(parked).whole, false, 'a shelved verdict is a wait, not a delivery')

  const held = readingOf({
    nodes: { done: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }), inhand: node() },
    cycles: [{ id: 'w', holding: [{ id: 'inhand', since: '2026-03-01T09:00:00.000Z' }], path: [] }],
  })
  assert.equal(deliveryOf(held).whole, false, 'a cell in someone\'s hands is work, not history')

  /* Completed, but the checkpoint on it has been walked past by nobody: the gate stands, so the
   * cell still wants a person and the record still wants its ending. */
  const gated = readingOf({
    nodes: {
      done: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
      held: node({ mode: 'checkpoint', status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
    },
  })
  assert.equal(deliveryOf(gated).whole, false, 'a delivery a person has not cleared is not a delivery')
})

test('the join fact stands whatever the end state is; the presentation gates it', () => {
  const delivery = deliveryOf(readingOf({
    nodes: {
      root: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
      other: node({ status: 'completed', completed_at: '2026-03-01T08:30:00.000Z' }),
      joiner: node({ dependencies: ['root', 'other'] }),
      repeated: node({ dependencies: ['root', 'root'] }),
    },
  }))

  assert.equal(delivery.whole, false, 'the record is not delivered')
  assert.equal(delivery.joins.has('joiner'), true, 'two real roads in are a join, delivered end state or not')
  assert.equal(delivery.joins.has('repeated'), false, 'the same road named twice is one road: no join')
})

test('joins: distinct and existing is the whole rule — ghosts and repeats never make a second road', () => {
  const delivery = deliveryOf(readingOf({
    nodes: {
      p: node(),
      q: node(),
      both: node({ dependencies: ['p', 'q'] }),
      repeated: node({ dependencies: ['p', 'p', 'q', 'q'] }),
      ghost: node({ dependencies: ['p', 'vanished'] }),
    },
  }))

  assert.deepEqual([...delivery.joins].sort(), ['both', 'repeated'],
    'four names over two cells are two roads; a ghost dependency counts not at all')
})

test('the newest completion: ties keep the record\'s first, and a cell with no moment never borrows one', () => {
  const tie = deliveryOf(readingOf({
    nodes: {
      first: node({ status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
      second: node({ status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
      older: node({ status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
    },
  }))
  assert.equal(tie.latestId, 'first', 'the same moment stands in the record\'s own order, not a sort\'s')

  /* Delivered by the record's own word, with the completion moment never written: the cell is
   * delivered, but it cannot claim the anchor off a moment it does not have. */
  const wordless = deliveryOf(readingOf({
    nodes: {
      one: node({ status: 'completed', updated_at: '2026-03-01T09:00:00.000Z' }),
      two: node({ status: 'completed', updated_at: '2026-03-01T08:00:00.000Z' }),
    },
  }))
  assert.equal(wordless.whole, true, 'the record\'s own word delivers, even without the moment')
  assert.equal(wordless.latestId, null, 'no moment anywhere, no anchor anywhere')

  const mixed = deliveryOf(readingOf({
    nodes: {
      momented: node({ status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
      wordless: node({ status: 'completed', updated_at: '2026-03-01T09:30:00.000Z' }),
    },
  }))
  assert.equal(mixed.latestId, 'momented', 'the stamp moment (newer here) is not the completion moment: only the real one races')
})

test('the judgment covers the record whole, whatever the lens would stand on the page', () => {
  const reading = readingOf({
    nodes: {
      owned: node({ id: 'owned', status: 'completed', completed_at: '2026-03-01T09:00:00.000Z' }),
      orphan: node({ id: 'orphan', status: 'completed', completed_at: '2026-03-01T08:00:00.000Z' }),
    },
    cycles: [{ id: 'w', nodes: ['owned'], holding: [], path: [] }],
  })

  assert.ok(lensNodesOf(reading, 'recent', null).length < reading.nodes.length,
    'the recent lens stands a part of the record on the page')
  const delivery = deliveryOf(reading)
  assert.equal(delivery.whole, true, 'the page shows a part; the record whole is delivered')
  assert.equal(delivery.latestId, 'owned', 'and the anchor is read off the record, not off the drawn set')
})
