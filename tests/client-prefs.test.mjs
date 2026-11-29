/* The browser-half settings pathway: locks in a few invariants.
 *
 * The panel's own preferences come from a settings document (the field table in
 * `src/host/settings-fields.ts`, with the host building the schema from it). This file measures
 * three things: a settings document reads into the panel's values, the write-back op handed to
 * the settings service carries the right revision, and the source's readings before/after the
 * settings service arrives (no change means no subscriber wake-up — `useSyncExternalStore`
 * depends on it; breaking that means the panel re-renders forever).
 *
 * A second set asks `buildConfig` directly: every field present in the host schema, each
 * marked volatile, and the factory defaults and bounds matching the field table's numbers. A
 * field missing the volatile mark simply never appears on the settings page, with no error
 * either — so a stand-in that records every call stands in for schemastery to press that
 * question to the end.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { buildConfig } from '../src/host/config.ts'
import {
  NODE_MODES,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
  VIEW_IDS,
} from '../src/host/settings-fields.ts'
import {
  createPrefsSource,
  DEFAULT_PREFS,
  prefsFromSection,
  prefsWriteOp,
  VIEW_WORDS,
} from '../src/client/prefs.ts'
import { createLocalePort } from '../src/client/locale.ts'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'

/* The shared settings-document stand-in, with this file's extra face switched on: every case here
 * reads the write log (and notify / bump) the option adds. */
const fakeForm = (initial) => fakeSettingsForm(initial, { writeLog: true })

test('the field table is exactly those keys, and the factory defaults line up item by item with the browser side', () => {
  assert.deepEqual(Object.keys(PANEL_PREF_DEFAULTS).sort(), Object.values(PANEL_PREF_FIELDS).sort())
  /* The words printed on the settings page and the panel: one entry per view. The table holds
   * KEYS, so what has to line up is the key set. */
  assert.deepEqual(Object.keys(VIEW_WORDS).sort(), [...VIEW_IDS].sort())

  /* Each entry RESOLVES to a word through the lookup table: every view still has something to
   * print, and it is the lookup table in force that says it. */
  const t = createLocalePort().getSnapshot().t
  for (const entry of Object.values(VIEW_WORDS)) {
    assert.equal(typeof t(entry), 'string', `${entry} has no word in the bundled dictionary`)
    assert.notEqual(t(entry), entry, `${entry} should resolve to a word, not draw the key itself`)
  }

  /* What the table holds is the KEY, not the word: the settings row and the tab row both render it
   * through the same translator, so the two cannot drift apart. */
  assert.notEqual(VIEW_WORDS.nodes, t(VIEW_WORDS.nodes))
})

test('a fully written settings document reads as those panel values', () => {
  const prefs = prefsFromSection({
    lastTab: 'nodes',
    nodeMode: 'detail',
    overviewMode: 'brief',
    showArchived: true,
    showOtherStates: true,
    showClosedSparks: true,
    showMilestones: true,
    autoRelay: false,
    injectInstructions: false,
  })
  assert.deepEqual(prefs, { tab: 'nodes', nodeMode: 'detail', overviewMode: 'brief', archived: true, otherStates: true, closedSparks: true, milestones: true, autoRelay: false, injectInstructions: false })
})

test('sections that cannot be read fall back to the factory ones, the rest read through', () => {
  /* A fresh document records nothing, so the panel lands on the overview. */
  assert.deepEqual(prefsFromSection(undefined), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection(null), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection('not a document'), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection({}), DEFAULT_PREFS)
  assert.equal(prefsFromSection({}).tab, 'overview')
  /* A page recorded earlier reads back as itself, the overview among them. */
  assert.equal(prefsFromSection({ lastTab: 'nodes' }).tab, 'nodes')
  assert.equal(prefsFromSection({ lastTab: 'milestones' }).tab, 'milestones')
  assert.equal(prefsFromSection({ lastTab: 'overview' }).tab, 'overview')
  /* The downgrade road, guarded: a word no view answers to is unreadable and
   * the panel lands on the overview. The sample may be renamed; this
   * assertion stays. */
  assert.equal(prefsFromSection({ lastTab: 'nope' }).tab, 'overview')
  /* Stored records may still hold words written by older versions: unrecognized ones each fall back, the rest read through. */
  assert.deepEqual(
    prefsFromSection({ lastTab: 'nope', showArchived: 'yes', nodeMode: 'grid' }),
    DEFAULT_PREFS,
  )
  /* A key this version has no field for is dead weight in an old document: it
   * reads as nothing rather than as a bad value, so what an old document
   * stored there cannot pin where the panel lands. */
  assert.deepEqual(prefsFromSection({ defaultTab: 'map' }), DEFAULT_PREFS)
  assert.deepEqual(
    prefsFromSection({ lastTab: 'issue', showArchived: 1, showOtherStates: 0 }),
    { tab: 'issue', nodeMode: DEFAULT_PREFS.nodeMode, overviewMode: DEFAULT_PREFS.overviewMode, archived: false, otherStates: false, closedSparks: false, milestones: false, autoRelay: true, injectInstructions: true },
  )
  /* The spark filter is off unless the document says exactly `true`: an older document never named
   * it, and a value nobody can read (a hand edit, a string) does not put the closed history on the page. */
  assert.equal(prefsFromSection({}).closedSparks, false)
  assert.equal(prefsFromSection({ showClosedSparks: true }).closedSparks, true)
  assert.equal(prefsFromSection({ showClosedSparks: 'yes' }).closedSparks, false)
  assert.equal(prefsFromSection({ showClosedSparks: 1 }).closedSparks, false)
  /* The milestone switch reads the same way and starts off: a document that never named it opens
   * the map on the work still in play, and a value nobody can read does not put the past back. */
  assert.equal(prefsFromSection({}).milestones, false)
  assert.equal(prefsFromSection({ showMilestones: true }).milestones, true)
  assert.equal(prefsFromSection({ showMilestones: 'yes' }).milestones, false)
  assert.equal(prefsFromSection({ showMilestones: 1 }).milestones, false)
  /* The relay switch reads `false` when the document says false; a value that is not a boolean
     (an older document, a hand edit) falls back to the factory default, which is on. */
  assert.deepEqual(prefsFromSection({ autoRelay: true }).autoRelay, true)
  assert.deepEqual(prefsFromSection({ autoRelay: 'no' }).autoRelay, true)
  /* The injection switch has the same shape and the same default: an older document that never
     named it keeps carrying the instructions, and a value nobody can read reads as on. */
  assert.deepEqual(prefsFromSection({ injectInstructions: false }).injectInstructions, false)
  assert.deepEqual(prefsFromSection({ injectInstructions: 'off' }).injectInstructions, true)
  /* A field this version no longer has (`infoLevel`, the old cards-per-column tier) is dead weight
   * in an old document: it reads as nothing rather than as a bad value. */
  assert.deepEqual(prefsFromSection({ infoLevel: 'lean' }), DEFAULT_PREFS)
})

test('the two views that became one page: an old document still lands where the reader left off', () => {
  /* The map and the list were tabs of their own before they were one page's two drawings. A
   * document that remembers one of them as the tab it was left on reads as that page — and the
   * drawing they were reading rides along, so nothing about the pick is lost. */
  assert.equal(prefsFromSection({ lastTab: 'map' }).tab, 'nodes')
  assert.equal(prefsFromSection({ lastTab: 'map' }).nodeMode, 'map')
  assert.equal(prefsFromSection({ lastTab: 'detail' }).tab, 'nodes')
  assert.equal(prefsFromSection({ lastTab: 'detail' }).nodeMode, 'detail')
  /* The drawing the document states itself leads the old word: a document that names both was
   * written by this version, and its own field is the newer fact. */
  assert.equal(prefsFromSection({ lastTab: 'detail', nodeMode: 'map' }).nodeMode, 'map')
  /* No such word anywhere: the page's own default, and the overview's. */
  assert.equal(prefsFromSection({}).nodeMode, 'map')
  assert.equal(prefsFromSection({ nodeMode: 'grid' }).nodeMode, 'map')
})

test('the overview\'s own drawing reads through, and a word no drawing answers to falls back to the full one', () => {
  assert.equal(prefsFromSection({ overviewMode: 'brief' }).overviewMode, 'brief')
  assert.equal(prefsFromSection({ overviewMode: 'full' }).overviewMode, 'full')
  /* A document written by a version that spelled it otherwise — or by hand — is no drawing at all. */
  assert.equal(prefsFromSection({ overviewMode: 'compact' }).overviewMode, 'full')
  assert.equal(prefsFromSection({}).overviewMode, 'full')
})

test('the write is one top-level set, its path the field table\'s own word', () => {
  assert.deepEqual(prefsWriteOp(PANEL_PREF_FIELDS.lastTab, 'nodes'), {
    op: 'set',
    path: ['lastTab'],
    value: 'nodes',
  })
  assert.deepEqual(prefsWriteOp(PANEL_PREF_FIELDS.nodeMode, 'detail'), {
    op: 'set',
    path: ['nodeMode'],
    value: 'detail',
  })
  /* The milestone switch writes the one top-level field it is, spelled by the field table. */
  assert.deepEqual(prefsWriteOp(PANEL_PREF_FIELDS.showMilestones, true), {
    op: 'set',
    path: ['showMilestones'],
    value: true,
  })
  /* A fresh object per call: callers mutating it must not leak elsewhere. */
  assert.notEqual(prefsWriteOp(PANEL_PREF_FIELDS.showArchived, true), prefsWriteOp(PANEL_PREF_FIELDS.showArchived, true))
})

test('the settings service has not arrived: the factory values, and the write does not count', async () => {
  const source = createPrefsSource()
  assert.deepEqual(source.getSnapshot(), {
    prefs: DEFAULT_PREFS,
    status: 'unavailable',
    revision: undefined,
    writable: false,
    refused: false,
  })
  assert.equal(await source.write(PANEL_PREF_FIELDS.lastTab, 'nodes'), false)
})

test('once the form is attached the reading is that section, revision and all', () => {
  const form = fakeForm({ nodeMode: 'detail', lastTab: 'issue', showArchived: true })
  const source = createPrefsSource()
  source.attach(form)
  const snapshot = source.getSnapshot()
  assert.deepEqual(snapshot.prefs, { tab: 'issue', nodeMode: 'detail', overviewMode: 'full', archived: true, otherStates: false, closedSparks: false, milestones: false, autoRelay: true, injectInstructions: true })
  assert.equal(snapshot.status, 'ready')
  assert.equal(snapshot.revision, 1)
  assert.equal(snapshot.writable, true)
})

test('the write carries the revision it read; the second carries the latest one', async () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  source.attach(form)

  assert.equal(await source.write(PANEL_PREF_FIELDS.lastTab, 'nodes'), true)
  assert.deepEqual(form.writes[0], {
    ops: [{ op: 'set', path: ['lastTab'], value: 'nodes' }],
    expected: 1,
  })
  assert.equal(source.getSnapshot().revision, 2)

  assert.equal(await source.write(PANEL_PREF_FIELDS.lastTab, 'notes'), true)
  assert.deepEqual(form.writes[1], {
    ops: [{ op: 'set', path: ['lastTab'], value: 'notes' }],
    expected: 2,
  })
  assert.equal(form.document().lastTab, 'notes')
})

test('the second write in one round trip: the first is refused with a stale revision, and without the fence it lands on the retry', async () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  source.attach(form)
  /* Someone else bumped the document first; this side still holds 1. */
  form.bump()

  assert.equal(await source.write(PANEL_PREF_FIELDS.showArchived, true), true)
  assert.equal(form.writes.length, 2)
  assert.deepEqual(form.writes[0], {
    ops: [{ op: 'set', path: ['showArchived'], value: true }],
    expected: 1,
  })
  /* After the rejection this write carries no fence: the controller picks up the latest revision itself. */
  assert.deepEqual(form.writes[1], {
    ops: [{ op: 'set', path: ['showArchived'], value: true }],
    expected: undefined,
  })
  assert.equal(form.document().showArchived, true)
  assert.equal(source.getSnapshot().refused, false)
  assert.equal(source.getSnapshot().prefs.archived, true)
})

test('two attempts, neither accepted: not silent — the reading says refused, and the next successful write takes it back', async () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  source.attach(form)
  form.refuse()

  assert.equal(await source.write(PANEL_PREF_FIELDS.showOtherStates, true), false)
  assert.equal(form.writes.length, 2)
  assert.equal(form.writes[1].expected, undefined)
  /* Two attempts, neither accepted: the reading says so. A fact, not a sentence — which words say
   * it is the panel's business, because the language is the reader's. */
  assert.equal(source.getSnapshot().refused, true, 'two failed attempts must show in the reading, not stay silent')
  assert.equal(source.getSnapshot().failure, undefined, 'the reading carries the fact of refusal, not a sentence')

  /* A successful write clears it: the fact is about "the previous write did not land". */
  form.refuse(false)
  assert.equal(await source.write(PANEL_PREF_FIELDS.showOtherStates, true), true)
  assert.equal(source.getSnapshot().refused, false)
})

test('a row flipped elsewhere: subscribers get the new reading at once', () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  let rounds = 0
  source.attach(form)
  source.subscribe(() => { rounds += 1 })

  form.mutate([prefsWriteOp(PANEL_PREF_FIELDS.showArchived, true)], undefined)
  assert.equal(source.getSnapshot().prefs.archived, true)

  /* One wake-up with the value untouched: the snapshot is not replaced and no further notification
   * happens — `useSyncExternalStore` compares it across reads; a fresh object per read would make
   * the panel re-render forever. */
  const held = source.getSnapshot()
  const before = rounds
  form.notify()
  assert.equal(source.getSnapshot(), held)
  assert.equal(rounds, before)
})

test('a form swapped or taken back: the reading follows, and taking it back returns to the factory values', () => {
  const first = fakeForm({ lastTab: 'nodes' })
  const second = fakeForm({ lastTab: 'notes', showOtherStates: true })
  const source = createPrefsSource()
  const off = source.attach(first)
  assert.equal(source.getSnapshot().prefs.tab, 'nodes')

  source.attach(second)
  assert.equal(source.getSnapshot().prefs.tab, 'notes')
  assert.equal(source.getSnapshot().prefs.otherStates, true)
  first.notify()
  assert.equal(source.getSnapshot().prefs.tab, 'notes')

  off()
  /* `off` means "detach only if it is still my instance"; the second form is the one attached now, so the reading stays. */
  assert.equal(source.getSnapshot().prefs.tab, 'notes')
  source.attach(null)
  assert.deepEqual(source.getSnapshot().prefs, DEFAULT_PREFS)
  assert.equal(source.getSnapshot().status, 'unavailable')
})

function fakeSchemastery() {
  const made = []
  const field = (kind, extra = {}) => {
    const node = {
      kind,
      extra,
      marks: [],
      defaults: [],
      volatile() { this.marks.push('volatile'); return this },
      default(value) { this.defaults.push(value); return this },
      min(value) { this.extra.min = value; return this },
      max(value) { this.extra.max = value; return this },
    }
    made.push(node)
    return node
  }
  return {
    made,
    boolean: () => field('boolean'),
    number: () => field('number'),
    union: (values) => field('union', { values: [...values] }),
    object: (dict) => ({ kind: 'object', dict }),
  }
}

test('the host schema: every field is there, each marked volatile', () => {
  const z = fakeSchemastery()
  const schema = buildConfig(z)
  assert.deepEqual(Object.keys(schema.dict), Object.values(PANEL_PREF_FIELDS))
  /* Asked one by one: a field missing the volatile mark never appears on the settings page, and the page raises no error either. */
  for (const [name, node] of Object.entries(schema.dict)) {
    assert.ok(node.marks.includes('volatile'), `${name} is missing its volatile mark`)
  }
})

test('the host schema: kinds, factory defaults and bounds are the field table\'s own numbers', () => {
  const z = fakeSchemastery()
  const dict = buildConfig(z).dict
  const read = (name) => {
    const node = dict[name]
    return { kind: node.kind, defaults: node.defaults, extra: node.extra }
  }

  assert.deepEqual(read(PANEL_PREF_FIELDS.lastTab), {
    kind: 'union',
    defaults: [PANEL_PREF_DEFAULTS.lastTab],
    extra: { values: [...VIEW_IDS] },
  })
  /* The node page's two drawings: the tab's own kind of memory, so the same shape — a union over
   * the table's own list, and nothing about it in this file. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.nodeMode), {
    kind: 'union',
    defaults: [PANEL_PREF_DEFAULTS.nodeMode],
    extra: { values: [...NODE_MODES] },
  })
  assert.deepEqual(read(PANEL_PREF_FIELDS.showArchived), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.showArchived],
    extra: {},
  })
  assert.deepEqual(read(PANEL_PREF_FIELDS.showOtherStates), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.showOtherStates],
    extra: {},
  })
  /* The spark filter: the same boolean shape, and the default that keeps the closed history off
   * the page until a reader asks for it. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.showClosedSparks), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.showClosedSparks],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.showClosedSparks, false)
  /* The milestone switch: the same boolean shape, and the default that keeps the map on the work
   * still in play until a reader asks for the history. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.showMilestones), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.showMilestones],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.showMilestones, false)
  assert.equal(DEFAULT_PREFS.milestones, false, 'the panel\'s own defaults carry the same answer, so an unwritten document cannot open the map on the past')
  /* The relay switch defaults to on: an untouched row must not silently turn the relay off. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.autoRelay), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.autoRelay],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.autoRelay, true)
  /* The injection switch is the second one that defaults to on, for the same reason: nobody has to
   * visit the settings page before a workspace's standing constraints start being carried. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.injectInstructions), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.injectInstructions],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.injectInstructions, true)
})

test('prefs no longer carries POLICY_KEYS: no second policy-key list on the panel side', async () => {
  const prefs = await import('../src/client/prefs.ts')

  assert.equal(prefs.POLICY_KEYS, undefined, 'the panel keeps no policy-key list of its own: whether a key is writable is the tool\'s call')
})