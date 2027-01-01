/* The browser-half settings pathway. The panel's preferences come from a settings document
 * whose schema the host builds from the field table in `src/host/settings-fields.ts`; this
 * file pins the document read, the write-back revision, and the store's snapshot stability
 * (no change means no subscriber wake-up — `useSyncExternalStore` depends on it; a fresh
 * object per read would re-render forever), then `buildConfig` itself against a recording
 * schemastery stand-in.
 *
 *   node --test tests/
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { buildConfig } from '../src/host/config.ts'
import {
  ANCHOR_VIEW_IDS,
  LEGACY_LAST_TABS,
  LEGACY_NODE_MODES,
  MAP_LENS_BASES,
  MAP_STYLE_MODES,
  NODE_MODES,
  PANEL_PREF_DEFAULTS,
  PANEL_PREF_FIELDS,
  PLUGGABLE_PLUGIN_IDS,
  TAB_VIEW_IDS,
  VIEW_IDS,
  disabledViewsOf,
} from '../src/host/settings-fields.ts'
import {
  CORE_GUIDE_ID,
  CORE_GUIDE_VERSION,
  createPrefsSource,
  DEFAULT_PREFS,
  guideVersionOf,
  prefsFromSection,
  prefsWriteOp,
  VIEW_WORDS,
} from '../src/client/seams/prefs.ts'
import { moveView, pinView, pinnedOrder, unpinView, unpinnedViews } from '../src/client/shared/tabs.ts'
import { createLocalePort } from '../src/client/seams/locale.ts'
import { en, zh } from '../src/client/locales/index.ts'
import { fakeSettingsForm } from './helpers/dsh-standins.mjs'

/* The shared settings-document stand-in, with this file's extra face switched on: every case here
 * reads the write log (and notify / bump) the option adds. */
const fakeForm = (initial) => fakeSettingsForm(initial, { writeLog: true })

test('the three token-spending inspections start uninstalled, and the factory list names plugins that exist', () => {
  /* The acceptance review, the file split and the test audit each insert nodes on their own at a
   * close or a drain — work the reader pays for without asking. They start off, and the one place
   * that says so is this document, which every workspace shares: switching one on in the drawer
   * installs it everywhere at once. The three workspace plugins stay installed, the issue pool among
   * them (its view and its command are read-only, and the repair insertion has a switch of its own). */
  assert.deepEqual([...PANEL_PREF_DEFAULTS.disabledPlugins], ['review', 'file-split', 'test-audit'])
  for (const id of PANEL_PREF_DEFAULTS.disabledPlugins) {
    assert.ok(PLUGGABLE_PLUGIN_IDS.includes(id), `${id}: the factory states a plugin the panel really has`)
  }
  /* The other direction, so a new pluggable module cannot arrive installed by omission: every id
   * outside the three is the factory set. */
  assert.deepEqual(
    PLUGGABLE_PLUGIN_IDS.filter((id) => !PANEL_PREF_DEFAULTS.disabledPlugins.includes(id)),
    ['issue', 'instruction', 'spark'],
  )
  /* The browser half reads this table rather than a copy of it. */
  assert.deepEqual([...DEFAULT_PREFS.disabledPlugins], [...PANEL_PREF_DEFAULTS.disabledPlugins])
})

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
    guideSeen: true,
    guideVersions: { core: 2, issue: 1, bad: -1, nope: '2', frac: 1.5 },
    lastTab: 'nodes',
    pinnedTabs: ['nodes', 'overview', 'issue', 'spark'],
    nodeMode: 'detail',
    mapLens: 'all',
    mapStyle: 'plain',
    overviewMode: 'brief',
    showArchived: true,
    showOtherStates: true,
    showClosedSparks: true,
    injectInstructions: false,
    configWidth: 1024,
    inboundDoor: false,
    requireExplicitModel: false,
    dispatchHost: 'antigravity',
    checkUpdates: false,
    updateChannel: 'alpha',
    updateDismissedVersion: '0.2.0-alpha.3',
  })
  assert.deepEqual(prefs, {
    pinned: ['nodes', 'overview', 'issue', 'spark', 'wins'],
    mapStyle: 'plain',
    injectInstructions: false,
    disabledPlugins: DEFAULT_PREFS.disabledPlugins,
    guideSeen: true,
    guideVersions: { core: 2, issue: 1 },
    inboundDoor: false,
    requireExplicitModel: false,
    dispatchHost: 'antigravity',
    checkUpdates: false,
    updateChannel: 'alpha',
    updateDismissedVersion: '0.2.0-alpha.3',
  })
  /* The dismissal is memory, not a gate: an empty string or a non-string reads as "nothing dismissed",
   * so a word this build cannot understand never suppresses an update notice. */
  assert.equal(prefsFromSection({ updateDismissedVersion: '' }).updateDismissedVersion, null)
  assert.equal(prefsFromSection({ updateDismissedVersion: 7 }).updateDismissedVersion, null)
  /* The map's look: both known words read back verbatim; a word this build cannot spell, and a
   * missing one, draw the factory flow skin. */
  assert.equal(prefsFromSection({ mapStyle: 'glow' }).mapStyle, 'glow')
  assert.equal(prefsFromSection({ mapStyle: 'plain' }).mapStyle, 'plain')
  assert.equal(prefsFromSection({ mapStyle: 'neon' }).mapStyle, PANEL_PREF_DEFAULTS.mapStyle)
  assert.equal(prefsFromSection({ mapStyle: 7 }).mapStyle, PANEL_PREF_DEFAULTS.mapStyle)
  assert.equal(prefsFromSection({}).mapStyle, PANEL_PREF_DEFAULTS.mapStyle)
  assert.equal(PANEL_PREF_DEFAULTS.mapStyle, 'glow')
})

test('sections that cannot be read fall back to the factory ones, the rest read through', () => {
  /* A fresh document records nothing, so the panel lands on the overview. */
  assert.deepEqual(prefsFromSection(undefined), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection(null), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection('not a document'), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection({}), DEFAULT_PREFS)
  /* Stored records may still hold words written by older versions: unrecognized ones each fall back, the rest read through. */
  assert.deepEqual(prefsFromSection({ lastTab: 'nope', showArchived: 'yes', nodeMode: 'grid' }), DEFAULT_PREFS)
  /* A key this version has no field for reads as nothing, so an old document cannot pin where the panel lands. */
  assert.deepEqual(prefsFromSection({ defaultTab: 'map' }), DEFAULT_PREFS)
  /* The old view fields are ignored outright: no migration, no value in the model. */
  const oldView = prefsFromSection({
    lastTab: 'issue',
    nodeMode: 'detail',
    overviewMode: 'brief',
    mapLens: 'all',
    showArchived: true,
    showOtherStates: true,
    showClosedSparks: true,
    configWidth: 1024,
  })
  assert.deepEqual(oldView, DEFAULT_PREFS)
  for (const field of ['tab', 'nodeMode', 'overviewMode', 'mapLens', 'archived', 'otherStates', 'closedSparks', 'configWidth']) {
    assert.equal(field in oldView, false, `${field} no longer belongs to the settings-backed prefs model`)
  }
  /* `autoRelay` is dead weight in an old document, a stored `false` included: the relay is the line's own work, and no old value may stall it. */
  assert.deepEqual(prefsFromSection({ autoRelay: false }), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection({ autoRelay: true }), DEFAULT_PREFS)
  /* Same shape and default: a document that never named it keeps carrying the instructions, and an unreadable value reads as on. */
  assert.deepEqual(prefsFromSection({ injectInstructions: false }).injectInstructions, false)
  assert.deepEqual(prefsFromSection({ injectInstructions: 'off' }).injectInstructions, true)
  /* The explicit-model switch is on by default and any unreadable value stays on the safe side. */
  assert.equal(prefsFromSection({}).requireExplicitModel, true)
  assert.equal(prefsFromSection({ requireExplicitModel: false }).requireExplicitModel, false)
  assert.equal(prefsFromSection({ requireExplicitModel: 'off' }).requireExplicitModel, true)
  /* The relay's own switch reads through under its own gate: both words it spells, the factory
   * for a word it does not and for a missing one — the plan side reads the same field the relay
   * itself reads, and never widens it. */
  assert.equal(prefsFromSection({ dispatchHost: 'dsh' }).dispatchHost, 'dsh')
  assert.equal(prefsFromSection({ dispatchHost: 'antigravity' }).dispatchHost, 'antigravity')
  assert.equal(prefsFromSection({ dispatchHost: 'codex' }).dispatchHost, PANEL_PREF_DEFAULTS.dispatchHost)
  assert.equal(prefsFromSection({ dispatchHost: 7 }).dispatchHost, PANEL_PREF_DEFAULTS.dispatchHost)
  assert.equal(prefsFromSection({}).dispatchHost, PANEL_PREF_DEFAULTS.dispatchHost)
  assert.equal(PANEL_PREF_DEFAULTS.dispatchHost, 'dsh')
  /* Legacy keys (`infoLevel`, `showMilestones`) are dead weight in an old document: they read as nothing rather than as a bad value. */
  assert.deepEqual(prefsFromSection({ infoLevel: 'lean' }), DEFAULT_PREFS)
  assert.deepEqual(prefsFromSection({ showMilestones: true }), DEFAULT_PREFS)
})

test('an old document\'s pin list is still repaired, while its old view fields stay ignored', () => {
  assert.deepEqual(prefsFromSection({ lastTab: 'milestones', pinnedTabs: ['milestones', 'overview'] }).pinned, [...ANCHOR_VIEW_IDS])
  assert.deepEqual(prefsFromSection({ pinnedTabs: ['overview', 'config', 'issue'] }).pinned, ['overview', 'issue', 'nodes', 'wins'])
})

/* ---- the row's arrangement ------------------------------------------------
 *
 * Three invariants hold for every document, whatever it holds: the anchors are in the row, the
 * configuration page never is, and nothing stands twice. They are asserted through the pure
 * functions rather than the panel, because the panel's drawing is not what these facts are about —
 * and because the same functions are what a hand-edited document meets first.
 */
test('the row opens on every view it can hold, and an unrecorded document reads as exactly those', () => {
  assert.deepEqual(DEFAULT_PREFS.pinned, [...TAB_VIEW_IDS])
  assert.deepEqual(prefsFromSection({}).pinned, [...TAB_VIEW_IDS])
  assert.deepEqual(prefsFromSection(undefined).pinned, [...TAB_VIEW_IDS])
  assert.deepEqual(pinnedOrder(undefined), [...TAB_VIEW_IDS])
  assert.deepEqual(pinnedOrder([]), [...TAB_VIEW_IDS])
})

test('the row keeps the reader\'s order, repairs what it cannot stand, and never loses an anchor', () => {
  assert.deepEqual(pinnedOrder(['issue', 'overview', 'nodes']), ['issue', 'overview', 'nodes', 'wins'])
  assert.deepEqual(pinnedOrder(['overview', 'config', 'nodes', 'issue']), ['overview', 'nodes', 'issue', 'wins'])
  assert.deepEqual(pinnedOrder(['nodes', 'nope', 'nodes', 'overview', 'issue']), ['nodes', 'overview', 'issue', 'wins'])
  /* An anchor the document dropped rejoins at the end: the reader's arrangement stays put, and the
   * page they need is one press away rather than silently gone. */
  assert.deepEqual(pinnedOrder(['spark', 'notes']), ['spark', 'notes', 'overview', 'nodes', 'wins'])
  assert.deepEqual(pinnedOrder('overview'), [...TAB_VIEW_IDS])
  assert.deepEqual(pinnedOrder({ 0: 'spark' }), [...TAB_VIEW_IDS])
})

test('pinning appends, folding removes only what the row may lose, and a drag lands on the side asked for', () => {
  const row = ['overview', 'nodes', 'issue']
  assert.deepEqual(pinView(row, 'spark'), ['overview', 'nodes', 'issue', 'spark'], 'a pinned view joins at the end')
  assert.equal(pinView(row, 'overview'), row, 'pinning one already in the row is not a second copy')
  assert.equal(pinView(row, 'config'), row, 'the configuration page is in no list')
  assert.deepEqual(unpinView([...row, 'spark'], 'spark'), row, 'a folded view leaves the row')
  assert.deepEqual(unpinView([...row, 'spark'], 'nodes'), [...row, 'spark'], 'an anchor stays: the row never loses one')
  /* The drop lands where the line was drawn: on the half of the target the pointer was over. */
  assert.deepEqual(moveView([...row, 'spark'], 'spark', 'overview', 'before'), ['spark', 'overview', 'nodes', 'issue'])
  assert.deepEqual(moveView([...row, 'spark'], 'spark', 'overview', 'after'), ['overview', 'spark', 'nodes', 'issue'])
  assert.deepEqual(moveView([...row, 'spark'], 'overview', 'issue', 'after'), ['nodes', 'issue', 'overview', 'spark'])
  /* A drag that names an end not in the row is no move: the list stands exactly as it was. */
  const held = [...row, 'spark']
  assert.equal(moveView(held, 'notes', 'overview', 'before'), held)
  assert.equal(moveView(held, 'overview', 'notes', 'before'), held)
})

test('what waits under the menu is every row-view the row is not holding, in the row\'s own order', () => {
  /* The menu holds the unpinned row views in the row's own order: the working anchors first, then
   * the three tools the reader has not pinned yet (issue, instructions, sparks). */
  assert.deepEqual(unpinnedViews([...ANCHOR_VIEW_IDS]), ['issue', 'notes', 'spark'])
  assert.deepEqual(unpinnedViews(['overview', 'nodes', 'wins', 'spark']), ['issue', 'notes'])
  /* Every row-view pinned: nothing waits, which is what folds the trigger away. */
  assert.deepEqual(unpinnedViews([...TAB_VIEW_IDS]), [])
})

test('the write is one top-level set, its path the field table\'s own word', () => {
  assert.deepEqual(prefsWriteOp(PANEL_PREF_FIELDS.pinnedTabs, ['overview']), {
    op: 'set',
    path: ['pinnedTabs'],
    value: ['overview'],
  })
  assert.deepEqual(prefsWriteOp(PANEL_PREF_FIELDS.disabledPlugins, ['review']), {
    op: 'set',
    path: ['disabledPlugins'],
    value: ['review'],
  })
  /* A fresh object per call: callers mutating it must not leak elsewhere. */
  assert.notEqual(prefsWriteOp(PANEL_PREF_FIELDS.inboundDoor, true), prefsWriteOp(PANEL_PREF_FIELDS.inboundDoor, true))
})

test('the settings service has not arrived: the factory values, and the write does not count', async () => {
  const source = createPrefsSource()
  assert.deepEqual(source.getSnapshot(), {
    prefs: DEFAULT_PREFS,
    status: 'unavailable',
    /* Nothing has looked for a form yet: the assembly has not settled, so "no document" is not a
     * fact a caller may act on (the quick start waits for it). */
    settled: false,
    revision: undefined,
    writable: false,
    refused: false,
  })
  assert.equal(await source.write(PANEL_PREF_FIELDS.inboundDoor, false), false)
})

test('the assembly settled with no form: the silence becomes a fact, and stays one', () => {
  const source = createPrefsSource()
  source.settle()
  assert.equal(source.getSnapshot().settled, true, 'the wiring looked and found nothing: no document is coming')
  assert.equal(source.getSnapshot().status, 'unavailable', 'and it is still a seat with no document to read')
  const held = source.getSnapshot()
  source.settle()
  assert.equal(source.getSnapshot(), held)
})

test('a form that attaches settles the port, whatever its own word is', () => {
  const source = createPrefsSource()
  source.attach(fakeForm({}))
  assert.equal(source.getSnapshot().settled, true, 'a form is attached, so nothing is still on its way')
  assert.equal(source.getSnapshot().status, 'ready')
})

test('once the form is attached the reading is that section, revision and all', () => {
  const form = fakeForm({ nodeMode: 'detail', lastTab: 'issue', showArchived: true, inboundDoor: false })
  const source = createPrefsSource()
  source.attach(form)
  const snapshot = source.getSnapshot()
  assert.deepEqual(snapshot.prefs, { ...DEFAULT_PREFS, inboundDoor: false })
  assert.equal(snapshot.status, 'ready')
  assert.equal(snapshot.revision, 1)
  assert.equal(snapshot.writable, true)
})

test('the write carries the revision it read; the second carries the latest one', async () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  source.attach(form)

  assert.equal(await source.write(PANEL_PREF_FIELDS.inboundDoor, false), true)
  assert.deepEqual(form.writes[0], {
    ops: [{ op: 'set', path: ['inboundDoor'], value: false }],
    expected: 1,
  })
  assert.equal(source.getSnapshot().revision, 2)

  assert.equal(await source.write(PANEL_PREF_FIELDS.inboundDoor, true), true)
  assert.deepEqual(form.writes[1], {
    ops: [{ op: 'set', path: ['inboundDoor'], value: true }],
    expected: 2,
  })
  assert.equal(form.document().inboundDoor, true)
})

test('the second write in one round trip: the first is refused with a stale revision, and without the fence it lands on the retry', async () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  source.attach(form)
  /* Someone else bumped the document first; this side still holds 1. */
  form.bump()

  assert.equal(await source.write(PANEL_PREF_FIELDS.inboundDoor, false), true)
  assert.equal(form.writes.length, 2)
  assert.deepEqual(form.writes[0], {
    ops: [{ op: 'set', path: ['inboundDoor'], value: false }],
    expected: 1,
  })
  /* After the rejection this write carries no fence: the controller picks up the latest revision itself. */
  assert.deepEqual(form.writes[1], {
    ops: [{ op: 'set', path: ['inboundDoor'], value: false }],
    expected: undefined,
  })
  assert.equal(form.document().inboundDoor, false)
  assert.equal(source.getSnapshot().refused, false)
  assert.equal(source.getSnapshot().prefs.inboundDoor, false)
})

test('two attempts, neither accepted: not silent — the reading says refused, and the next successful write takes it back', async () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  source.attach(form)
  form.refuse()

  assert.equal(await source.write(PANEL_PREF_FIELDS.inboundDoor, false), false)
  assert.equal(form.writes.length, 2)
  assert.equal(form.writes[1].expected, undefined)
  /* A fact, not a sentence: wording the refusal is the panel's business, the language the reader's. */
  assert.equal(source.getSnapshot().refused, true, 'two failed attempts must show in the reading, not stay silent')
  assert.equal(source.getSnapshot().failure, undefined, 'the reading carries the fact of refusal, not a sentence')

  /* A successful write clears it: the fact is about "the previous write did not land". */
  form.refuse(false)
  assert.equal(await source.write(PANEL_PREF_FIELDS.inboundDoor, false), true)
  assert.equal(source.getSnapshot().refused, false)
  assert.equal(source.getSnapshot().prefs.inboundDoor, false)
})

test('a row flipped elsewhere: subscribers get the new reading at once', () => {
  const form = fakeForm({})
  const source = createPrefsSource()
  let rounds = 0
  source.attach(form)
  source.subscribe(() => { rounds += 1 })

  form.mutate([prefsWriteOp(PANEL_PREF_FIELDS.inboundDoor, false)], undefined)
  assert.equal(source.getSnapshot().prefs.inboundDoor, false)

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
  const first = fakeForm({ inboundDoor: false })
  const second = fakeForm({ inboundDoor: true, pinnedTabs: ['overview', 'nodes', 'wins', 'issue', 'spark'] })
  const source = createPrefsSource()
  const off = source.attach(first)
  assert.equal(source.getSnapshot().prefs.inboundDoor, false)

  source.attach(second)
  assert.equal(source.getSnapshot().prefs.inboundDoor, true)
  assert.deepEqual(source.getSnapshot().prefs.pinned, ['overview', 'nodes', 'wins', 'issue', 'spark'])
  first.notify()
  assert.deepEqual(source.getSnapshot().prefs.pinned, ['overview', 'nodes', 'wins', 'issue', 'spark'])

  off()
  /* `off` means "detach only if it is still my instance"; the second form is the one attached now, so the reading stays. */
  assert.deepEqual(source.getSnapshot().prefs.pinned, ['overview', 'nodes', 'wins', 'issue', 'spark'])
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
      /* Recorded so a case can see `loose` was asked for, without modeling what a schema does with it. */
      loose() { this.marks.push('loose'); return this },
    }
    made.push(node)
    return node
  }
  return {
    made,
    boolean: () => field('boolean'),
    number: () => field('number'),
    string: () => field('string'),
    union: (values) => field('union', { values: [...values] }),
    /* Judges nothing: it is the list's item schema, so a case can see the field carries no candidate list of its own. */
    any: () => field('any'),
    /* The inner schema is kept as handed, so a case can read what the host told the form the list may hold. */
    array: (inner) => field('array', { inner }),
    dict: (inner) => field('dict', { inner }),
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

  /* The retired tab words ride in the same union so an old document left on one still loads —
   * the reader that maps them (`LEGACY_TABS` in `src/client/seams/prefs.ts`) only runs if the schema let the line start. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.lastTab), {
    kind: 'union',
    defaults: [PANEL_PREF_DEFAULTS.lastTab],
    extra: { values: [...VIEW_IDS, ...LEGACY_LAST_TABS] },
  })
  /* A list with no candidate words of its own: which entries the row can stand is `pinnedOrder`'s
   * call, so the schema must not refuse a document by its contents — that would take the whole line
   * down before the reader ran, the panel gone instead of the anchors repaired. `loose` covers a
   * scalar where a list belongs by standing the default in. */
  const pinned = read(PANEL_PREF_FIELDS.pinnedTabs)
  assert.equal(pinned.kind, 'array', 'the remembered arrangement is a list')
  assert.deepEqual(pinned.defaults, [[...PANEL_PREF_DEFAULTS.pinnedTabs]], 'its default is the anchor set')
  assert.equal(pinned.extra.inner.kind, 'any', 'the list judges no item: the reading repairs them')
  assert.equal(pinned.extra.inner.extra.values, undefined, 'no candidate list rides on the item schema')
  assert.equal(dict[PANEL_PREF_FIELDS.pinnedTabs].marks.includes('loose'), true, 'an unreadable value falls back instead of taking the line down')
  /* The node page's drawings: the same union shape over the table's own list. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.nodeMode), {
    kind: 'union',
    defaults: [PANEL_PREF_DEFAULTS.nodeMode],
    extra: { values: [...NODE_MODES, ...LEGACY_NODE_MODES] },
  })
  /* The recent lens is the factory default: the page opens on what is still moving, never on the record whole. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.mapLens), {
    kind: 'union',
    defaults: [PANEL_PREF_DEFAULTS.mapLens],
    extra: { values: [...MAP_LENS_BASES] },
  })
  /* The map's two looks: the same union shape over the field table's own list, the flow skin the
   * factory word. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.mapStyle), {
    kind: 'union',
    defaults: [PANEL_PREF_DEFAULTS.mapStyle],
    extra: { values: [...MAP_STYLE_MODES] },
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
  /* The default keeps the closed history off the page until a reader asks for it. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.showClosedSparks), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.showClosedSparks],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.showClosedSparks, false)
  /* `showMilestones` has no field: a document naming it holds a word this version does not know. */
  assert.equal(dict.showMilestones, undefined, 'the retired switch is no field of this schema')
  /* Likewise no `autoRelay` field: a stored value, `false` included, is a word this version does not know. */
  assert.equal(dict.autoRelay, undefined, 'the retired relay switch is no field of this schema')
  /* Deliberately defaults to on: nobody has to visit the settings page before standing constraints are carried. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.injectInstructions), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.injectInstructions],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.injectInstructions, true)
  /* The Antigravity launch command is free text the person spells whole; the factory is the empty
   * string — "never launch" — and the schema judges nothing but that it is a string. */
  assert.deepEqual(read(PANEL_PREF_FIELDS.antigravityLaunchCommand), {
    kind: 'string',
    defaults: [PANEL_PREF_DEFAULTS.antigravityLaunchCommand],
    extra: {},
  })
  assert.equal(PANEL_PREF_DEFAULTS.antigravityLaunchCommand, '')
  assert.equal(PANEL_PREF_DEFAULTS.requireExplicitModel, true, 'an external open must name its model unless the user turns the refusal off')
  assert.deepEqual(read(PANEL_PREF_FIELDS.requireExplicitModel), {
    kind: 'boolean',
    defaults: [PANEL_PREF_DEFAULTS.requireExplicitModel],
    extra: {},
  })
  assert.equal(dict[PANEL_PREF_FIELDS.guideVersions].kind, 'dict', 'guideVersions is a dictionary keyed by guide id')
})

test('guideVersionOf resolves fresh, legacy v1, and per-plugin guide versions independently', () => {
  assert.equal(guideVersionOf({ guideSeen: false, guideVersions: {} }, CORE_GUIDE_ID), 0)
  assert.equal(guideVersionOf({ guideSeen: true, guideVersions: {} }, CORE_GUIDE_ID), 1)
  assert.equal(guideVersionOf({ guideSeen: true, guideVersions: { [CORE_GUIDE_ID]: CORE_GUIDE_VERSION } }, CORE_GUIDE_ID), CORE_GUIDE_VERSION)
  assert.equal(guideVersionOf({ guideSeen: true, guideVersions: { [CORE_GUIDE_ID]: CORE_GUIDE_VERSION } }, 'issue'), 0)
  assert.equal(guideVersionOf({ guideSeen: true, guideVersions: { [CORE_GUIDE_ID]: CORE_GUIDE_VERSION, issue: 1 } }, 'issue'), 1)
})

test('samePrefs compares guideVersions by value so identical snapshots do not trigger extra notifications', () => {
  const form = fakeForm({ guideVersions: { core: 2 } })
  const source = createPrefsSource()
  source.attach(form)
  let notifications = 0
  const unsub = source.subscribe(() => { notifications += 1 })
  form.notify()
  unsub()
  assert.equal(notifications, 0)
})

test('the row\'s own words exist in both languages, and both tables carry the same keys', () => {
  /* Three words the row needs and nothing else states: the menu the folded views wait in, and the two
   * moves that put one there or take it back. Their absence would draw a lookup name on a control. */
  const t = createLocalePort().getSnapshot().t
  for (const key of ['tabs.row.aria', 'tabs.more', 'tabs.more.aria', 'tabs.pin', 'tabs.pin.aria', 'tabs.unpin', 'tabs.unpin.aria']) {
    assert.equal(typeof zh[key], 'string', `zh is missing ${key}`)
    assert.equal(typeof en[key], 'string', `en is missing ${key}`)
    assert.notEqual(t(key, { view: 'x' }), key, `${key} resolves to a word, not its own name`)
  }
  /* The key sets are compile-checked identical; this is the same claim at runtime, so a table edited
   * in one language alone fails here rather than at the next build. */
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  /* The mark the drawer puts on an inspection whose shape is still moving is a word of the reader's
   * language, so each table names the state for itself: what is pinned here is that the two are two
   * words, not the English term drawn twice. */
  assert.notEqual(zh['settings.plugin.experimental'], en['settings.plugin.experimental'])
})

test('prefs no longer carries POLICY_KEYS: no second policy-key list on the panel side', async () => {
  const prefs = await import('../src/client/seams/prefs.ts')

  assert.equal(prefs.POLICY_KEYS, undefined, 'the panel keeps no policy-key list of its own: whether a key is writable is the tool\'s call')
})

/* ---- the field through the REAL host machinery ----------------------------
 *
 * Everything above asks `buildConfig` through a stand-in. The stand-in answers "which node did the
 * caller build"; it cannot answer "would the host have refused the whole line", and that second
 * question is the one a document can answer wrongly: cordis validates a plugin's `Config` before the
 * plugin's callback runs and throws on the issues, so a schema that judges the stored words takes the
 * panel off the workspace entirely — the panel's own reader never gets the value to repair. These two
 * cases therefore run the real schemastery and the real cordis, and skip themselves where the peers
 * are not installed (they are peers here, not dependencies).
 *
 *   node --test tests/client-prefs.test.mjs
 */
const peers = await Promise.all([
  import('@deepseek-ai/schemastery').then((module) => module.default, () => false),
  import('@deepseek-ai/cordis').then((module) => module.Context, () => false),
])
const [realSchemastery, RealContext] = peers
const peerSkip = realSchemastery === false || RealContext === false
  ? 'the host (schemastery / cordis) is not installed here'
  : false

/** A document, as the settings service would hand it to the line. */
const DOCUMENTS = [
  ['an old document that names no such field', {}],
  ['a legal list', { pinnedTabs: ['overview', 'nodes', 'issue', 'spark'] }],
  ['a scalar where a list belongs', { pinnedTabs: 'overview' }],
  ['a list with a word no view answers to', { pinnedTabs: ['overview', 'nope', 'issue'] }],
  ['a list that names the settings page', { pinnedTabs: ['overview', 'config', 'issue'] }],
  ['a list with repeats and then nothing', { pinnedTabs: ['overview', 'overview', 'issue'] }],
  ['an empty list', { pinnedTabs: [] }],
  /* A retired view word must still load: a schema that refused one would take the whole line down
   * before any panel code ran, even though the client now ignores these fields. */
  ['a document left on a drawing that became the overview', { lastTab: 'map', nodeMode: 'map' }],
  ['a document left on the other drawing', { lastTab: 'detail', nodeMode: 'detail' }],
  ['a document left on the retired achievements page', { lastTab: 'milestones', nodeMode: 'map', pinnedTabs: ['milestones', 'notes'] }],
]

test('the remembered row never refuses the line: every document a reader can store still loads', { skip: peerSkip }, async () => {
  const Config = buildConfig(realSchemastery)
  const load = async (config) => {
    const ctx = new RealContext()
    const ran = []
    const plugin = (_inner, received) => { ran.push(received) }
    plugin.Config = Config
    ctx.plugin(plugin, config)
    /* Cordis starts the callback on its own queue; turns, not a timer. */
    for (let turn = 0; turn < 200 && ran.length === 0; turn += 1) await Promise.resolve()
    return ran.length > 0
  }

  for (const [label, document] of DOCUMENTS) {
    assert.equal(await load(document), true, `the line did not load with ${label}`)
  }
})

test('a stored row the schema let through reads back as a row that is anchored, legal and repeat-free', { skip: peerSkip }, async () => {
  const Config = buildConfig(realSchemastery)
  /* A volatile field arrives wrapped (a `Volatile` with `.get()`), the exact shape the settings service hands the panel. */
  const unwrap = (value) => (value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value)
  for (const [label, document] of DOCUMENTS) {
    const handed = Config(document)
    const section = {
      lastTab: unwrap(handed.lastTab),
      nodeMode: unwrap(handed.nodeMode),
      pinnedTabs: unwrap(handed.pinnedTabs),
    }
    const prefs = prefsFromSection(section)
    const row = prefs.pinned
    assert.deepEqual([...ANCHOR_VIEW_IDS].filter((id) => !row.includes(id)), [], `${label}: an anchor is missing`)
    assert.deepEqual(row.filter((id) => !TAB_VIEW_IDS.includes(id)), [], `${label}: a view the row cannot hold stands in it`)
    assert.equal(new Set(row).size, row.length, `${label}: the row holds a view twice`)
    assert.equal('tab' in prefs, false, `${label}: the old view fields do not enter the client model`)
    assert.equal('nodeMode' in prefs, false, `${label}: the old drawing field does not enter the client model`)
  }
})

test('disabledPlugins parses, deduplicates, filters unknown entries, and hides corresponding views', () => {
  const parsed = prefsFromSection({
    disabledPlugins: ['spark', 'unknown-plugin', 'issue', 'spark', 42],
  })
  assert.deepEqual(parsed.disabledPlugins, ['issue', 'spark'])
  assert.ok(PLUGGABLE_PLUGIN_IDS.includes('instruction'))

  const hidden = disabledViewsOf(['issue', 'instruction', 'review'])
  assert.equal(hidden.has('issue'), true)
  assert.equal(hidden.has('notes'), true)
  assert.equal(hidden.has('spark'), false)
  assert.deepEqual(pinnedOrder(['overview', 'nodes', 'issue', 'notes'], hidden), ['overview', 'nodes', 'wins'])
  assert.deepEqual(unpinnedViews(['overview', 'nodes'], hidden), ['wins', 'spark'])
})
