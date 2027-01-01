/* The instruction ledger's own pure judgments, held without a DOM: state counts, scope grouping
 * and missing-pipeline classification, multi-term search without reordering the model's order,
 * long-text clamping thresholds, focus stability, and group expansion rules.
 *
 *   node --test tests/client-notes-rows.test.mjs
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readInstructions, readProject } from '../src/model/index.ts'
import {
  LONG_NOTE_CHARS,
  filterInstructionGroups,
  isLongNote,
  isNoteGroupExpanded,
  noteActionSnippet,
  noteCountsOf,
  noteGroupKeyOf,
  noteGroupMeta,
  notesSearchTokens,
  resolveNoteFocusId,
  visibleInstructions,
} from '../src/client/views/notes-rows.ts'
import { AT, cycle, instruction, record } from './helpers/record-fixtures.mjs'

const PROJECT = readProject(record({
  cycles: [
    cycle({ id: 'c-live', title: 'Active Line', holding: [{ id: 'n1', since: '2026-03-01T00:00:00.000Z' }] }),
    cycle({ id: 'c-archived', title: 'Done Line', nodes: [], holding: [], path: [] }),
  ],
  instructions: [
    instruction({ id: 'g-live', text: 'Keep user font size and line height', scope: 'global', state: 'live', at: '2026-03-01T00:00:00.000Z' }),
    instruction({ id: 'g-arch', text: 'Old deprecated rule', note: 'replaced by v2', scope: 'global', state: 'withdrawn', at: '2026-03-02T00:00:00.000Z', resolved_at: '2026-03-03T00:00:00.000Z' }),
    instruction({ id: 'c-live-1', text: 'Prefer dark theme screenshots', scope: 'cycle', cycle: 'c-live', state: 'live', at: '2026-03-04T00:00:00.000Z' }),
    instruction({ id: 'c-arch-1', text: 'Freeze archive copy', scope: 'cycle', cycle: 'c-archived', state: 'live', at: '2026-03-03T00:00:00.000Z' }),
    instruction({ id: 'c-missing-1', text: 'Orphan pipeline rule', scope: 'cycle', cycle: 'c-gone', state: 'live', at: '2026-03-02T00:00:00.000Z' }),
  ],
  at: AT,
}))

test('noteCountsOf separates standing, in-force, out-of-scope, and archived without inventing zeros', () => {
  const counts = noteCountsOf(PROJECT.instructions)
  assert.equal(counts.total, 5)
  assert.equal(counts.standing, 4)
  assert.equal(counts.archived, 1)
  assert.equal(counts.inForce + counts.outOfScope, counts.standing)
  assert.deepEqual(noteCountsOf([]), { total: 0, standing: 0, archived: 0, inForce: 0, outOfScope: 0 })
})

test('visibleInstructions holds back archived entries by default and keeps record order', () => {
  assert.deepEqual(visibleInstructions(PROJECT.instructions, false).map((one) => one.id), [
    'g-live', 'c-live-1', 'c-arch-1', 'c-missing-1',
  ])
  assert.deepEqual(visibleInstructions(PROJECT.instructions, true).map((one) => one.id), [
    'g-live', 'g-arch', 'c-live-1', 'c-arch-1', 'c-missing-1',
  ])
})

test('filterInstructionGroups preserves model bucket order and supports multi-term search across fields', () => {
  assert.deepEqual(notesSearchTokens('   '), [])
  assert.deepEqual(notesSearchTokens('Font  HEIGHT'), ['font', 'height'])

  const liveGroups = filterInstructionGroups(PROJECT.cycles, PROJECT.instructions, { query: '', showArchived: false })
  assert.deepEqual(liveGroups.map((g) => g.key), ['global', 'cycle:c-live', 'cycle:c-archived', 'cycle:c-gone'])

  const hitByText = filterInstructionGroups(PROJECT.cycles, PROJECT.instructions, { query: 'font height', showArchived: false })
  assert.deepEqual(hitByText.flatMap((g) => g.entries.map((e) => e.id)), ['g-live'])

  const hitByNote = filterInstructionGroups(PROJECT.cycles, PROJECT.instructions, { query: 'replaced v2', showArchived: true })
  assert.deepEqual(hitByNote.flatMap((g) => g.entries.map((e) => e.id)), ['g-arch'])

  const hitHiddenWhenLean = filterInstructionGroups(PROJECT.cycles, PROJECT.instructions, { query: 'replaced v2', showArchived: false })
  assert.deepEqual(hitHiddenWhenLean, [])

  const hitByMissingId = filterInstructionGroups(PROJECT.cycles, PROJECT.instructions, { query: 'c-gone', showArchived: false })
  assert.deepEqual(hitByMissingId.flatMap((g) => g.entries.map((e) => e.id)), ['c-missing-1'])

  const hitByExtra = filterInstructionGroups(
    PROJECT.cycles,
    PROJECT.instructions,
    { query: 'active', showArchived: false },
    (entry) => (entry.cycleId === 'c-live' ? 'Active Line' : ''),
  )
  assert.deepEqual(hitByExtra.flatMap((g) => g.entries.map((e) => e.id)), ['c-live-1'])
})

test('noteGroupMeta classifies global, live/known cycle, missing cycle, and ungrouped keys', () => {
  assert.deepEqual(noteGroupMeta('global', PROJECT.cycles).kind, 'global')
  assert.deepEqual(noteGroupMeta('cycle:', PROJECT.cycles).kind, 'ungrouped')
  const known = noteGroupMeta('cycle:c-live', PROJECT.cycles)
  assert.equal(known.kind, 'cycle')
  assert.equal(known.cycle?.title, 'Active Line')
  const missing = noteGroupMeta('cycle:c-gone', PROJECT.cycles)
  assert.equal(missing.kind, 'missing')
  assert.equal(missing.cycleId, 'c-gone')
})

test('isLongNote triggers on character length or multiline text', () => {
  const [short] = readInstructions([instruction({ id: 's', text: 'short sentence' })], {}, AT)
  const [longChars] = readInstructions([instruction({ id: 'l', text: 'x'.repeat(LONG_NOTE_CHARS + 1) })], {}, AT)
  const [longLines] = readInstructions([instruction({ id: 'm', text: 'a\nb\nc\nd\ne' })], {}, AT)
  assert.equal(isLongNote(short), false)
  assert.equal(isLongNote(longChars), true)
  assert.equal(isLongNote(longLines), true)
})

test('resolveNoteFocusId, noteGroupKeyOf, and isNoteGroupExpanded keep focus and search results reachable', () => {
  const groups = filterInstructionGroups(PROJECT.cycles, PROJECT.instructions, { query: '', showArchived: false })
  assert.equal(resolveNoteFocusId(groups, 'c-live-1'), 'c-live-1')
  assert.equal(resolveNoteFocusId(groups, 'missing-id'), 'g-live')
  assert.equal(resolveNoteFocusId([], 'g-live'), null)
  assert.equal(noteGroupKeyOf(groups, 'c-live-1'), 'cycle:c-live')
  assert.equal(noteGroupKeyOf(groups, null), null)

  assert.equal(isNoteGroupExpanded(false, { isFiltering: true, hasFocus: false }), true)
  assert.equal(isNoteGroupExpanded(false, { isFiltering: false, hasFocus: true }), false)
  assert.equal(isNoteGroupExpanded(undefined, { isFiltering: false, hasFocus: false }), true)
})

test('noteActionSnippet collapses whitespace and caps long text cleanly', () => {
  const [entry] = readInstructions([instruction({ id: 'n', text: '  alpha\n\n  beta gamma delta epsilon zeta eta theta  ' })], {}, AT)
  assert.equal(noteActionSnippet(entry, 12), 'alpha beta g…')
  assert.equal(noteActionSnippet(entry, 80), 'alpha beta gamma delta epsilon zeta eta theta')
})
